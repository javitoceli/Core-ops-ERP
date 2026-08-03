'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import type { CostType } from '@/types';
import { COST_TYPES, REVISION_LOCKED_STATUSES } from '@/lib/constants';
import { perfStart } from '@/lib/perf';
import { normalizeIdentity } from '@/lib/textSearch';
// Tanda 4 (Solicitudes) — cancelar globo/ítem desde la vista de OT reusa la
// lógica de Compras A (DB ops + rollup de cabecera + RLS member-all). §7 lógica
// compartida: no se duplica el rollup; sólo se agrega revalidate del path de OT.
import {
  cancelPriceRequest,
  cancelPriceRequestItem,
  refreshPriceRequestStatus,
} from '@/app/dashboard/compras-a/actions';
import { formatCancelRequestMessage } from '@/lib/priceRequests';

// ── Helpers privados para promoción a Varios family ──────────────────────────

/** UUID v4 regex — distingue subcategoryKeys nuevos (category UUID) de claves legacy. */
const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/**
 * Comparación conservadora de strings — trim + collapse spaces + lowercase.
 * Usada en `criticalChanged` (V1.2.1) para evitar que cambios cosméticos
 * (typo, espacio extra, mayúscula) disparen la derivación de un oficial.
 */
function normEq(a: string | null | undefined, b: string | null | undefined): boolean {
  return normalizeIdentity(a) === normalizeIdentity(b);
}

// ── syncManualOtPrice ─────────────────────────────────────────────────────
// Sincroniza un supplier_price con source='manual_ot' para reflejar el precio
// que OT cargó a mano. Idempotente: 1 manual_ot activo por catalog_item.
// Si existe → update unit_price/brand/fecha. Si no → insert.
// El supplier_id queda null y validated_at queda null hasta que Compras valide.
//
// Este precio NUNCA gana is_min_price (trigger filtra source='oficial' desde
// migración 020). No contamina "mejor precio" del catálogo.
//
// No-blocking: errores acá no cancelan el guardado del budget_item.
async function syncManualOtPrice(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  catalogItemId: string,
  budgetItemId: string,
  unitPrice: number,
  brand: string | null,
  itemNotes: string | null,
): Promise<string | null> {
  try {
    const today = new Date().toISOString().slice(0, 10);
    const { data: existing } = await supabase
      .from('supplier_prices')
      .select('id')
      .eq('organization_id', orgId)
      .eq('catalog_item_id', catalogItemId)
      .eq('source', 'manual_ot')
      .eq('active', true)
      .maybeSingle();

    if (existing) {
      await supabase
        .from('supplier_prices')
        .update({
          unit_price: unitPrice,
          brand,
          price_date: today,
          discount_pct: 0,
          // Copiamos la observación del budget_item para que Compras la vea
          // en Pendientes (ej: "Debe ser Schneider por pliego").
          notes: itemNotes,
        })
        .eq('id', existing.id);
      // Re-vincular budget_item al manual_ot existente (idempotente).
      await supabase
        .from('budget_items')
        .update({ supplier_price_id: existing.id })
        .eq('id', budgetItemId);
      return existing.id;
    }

    const { data: newPrice } = await supabase
      .from('supplier_prices')
      .insert({
        organization_id: orgId,
        catalog_item_id: catalogItemId,
        supplier_id: null,
        brand,
        unit_price: unitPrice,
        discount_pct: 0,
        currency: 'ARS',
        price_date: today,
        source: 'manual_ot',
        validated_at: null,
        validated_by: null,
        notes: itemNotes,
      })
      .select('id')
      .single();
    if (newPrice) {
      await supabase
        .from('budget_items')
        .update({ supplier_price_id: newPrice.id })
        .eq('id', budgetItemId);
      return newPrice.id;
    }
  } catch {
    /* no-blocking */
  }
  return null;
}


// ── addRevisionComputeSection ────────────────────────────────────────────────
// Agrega manualmente una sección a la revisión (categoría real del catálogo).
// Falla si ya existe una sección con esa categoría (unique constraint en DB).

export async function addRevisionComputeSection(
  projectId: string,
  revisionId: string,
  formData: FormData,
  opts?: { skipRevalidate?: boolean },
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: revision } = await supabase
    .from('budget_revisions')
    .select('id')
    .eq('id', revisionId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!revision) return { error: 'Revisión no encontrada' };

  const categoryId = (formData.get('catalog_category_id') as string)?.trim();
  if (!categoryId) return { error: 'Categoría requerida' };

  const costType = (formData.get('cost_type') as string) ?? 'material';
  if (!COST_TYPES.includes(costType as CostType))
    return { error: 'Tipo de costo inválido' };

  // Verificar que la categoría pertenece a la org
  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('id')
    .eq('id', categoryId)
    .eq('organization_id', orgId)
    .eq('active', true)
    .maybeSingle();
  if (!cat) return { error: 'Categoría no encontrada o inactiva' };

  // display_order = max + 1
  const { data: last } = await supabase
    .from('budget_revision_compute_sections')
    .select('display_order')
    .eq('revision_id', revisionId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  // Aditivo: devolvemos el id de la sección creada para que el alta optimista
  // del omnibar pueda construir la sección temporal con su sectionId real
  // (Tanda 4). No cambia el comportamiento ni la firma de entrada.
  const { data: createdSection, error } = await supabase
    .from('budget_revision_compute_sections')
    .insert({
      organization_id: orgId,
      revision_id: revisionId,
      catalog_category_id: categoryId,
      cost_type: costType,
      display_order: last ? last.display_order + 1 : 0,
      // Default 15% Varios para material, 0 para resto.
      varios_pct: costType === 'material' ? 0.15 : 0,
    })
    .select('id')
    .single();

  if (error) {
    if (error.code === '23505')
      return { error: 'Esa categoría ya está agregada a la revisión' };
    return { error: error.message };
  }

  // C5 — el omnibar pide skipRevalidate para el alta optimista de categoría
  // nueva: el revalidate refrescaría props ANTES de que exista el ítem y borraría
  // su fila optimista (B16). El createBudgetItem del ítem revalida después, con
  // sección + ítem ya en DB.
  if (!opts?.skipRevalidate) {
    revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  }
  return { success: true, sectionId: createdSection.id as string };
}

// ── updateSectionVariosPct ───────────────────────────────────────────────────
// Actualiza el % "Varios" de una sección de cómputo. pct viene como número
// 0..1 (ej: 0.15 = 15%). Bloqueado si la revisión está cerrada.

export async function updateSectionVariosPct(
  projectId: string,
  revisionId: string,
  sectionId: string,
  pct: number,
) {
  const t = perfStart('action:updateSectionVariosPct');
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  t.lap('auth+org');

  if (!Number.isFinite(pct) || pct < 0 || pct > 1) {
    return { error: 'Porcentaje fuera de rango (0..1)' };
  }

  const rounded = Math.round(pct * 10000) / 10000;

  const { error } = await supabase
    .from('budget_revision_compute_sections')
    .update({ varios_pct: rounded })
    .eq('id', sectionId)
    .eq('revision_id', revisionId)
    .eq('organization_id', orgId);
  t.lap('update');

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  t.end();
  return { success: true };
}

// ── postRevisionItemMessage (hilo de consulta por ítem, lado OT) ─────────────
// OT responde una consulta de Compras sobre un ítem de la solicitud. author_role
// = 'ot' (esta superficie). Misma tabla/RLS que el lado Compras (mig 052). Sin push;
// la UI refleja el envío de forma optimista (no requiere revalidate de ruta).
export async function postRevisionItemMessage(
  requestItemId: string,
  body: string,
): Promise<
  | { error: string }
  | { success: true; message: { id: string; authorRole: 'ot'; body: string; createdAt: string } }
> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, user, orgId } = ctx;
  const text = body.trim();
  if (!text) return { error: 'El mensaje está vacío' };
  const { data, error } = await supabase
    .from('price_request_item_messages')
    .insert({
      organization_id: orgId,
      request_item_id: requestItemId,
      author_role: 'ot',
      author_id: user.id,
      body: text,
    })
    .select('id, created_at')
    .single();
  if (error) return { error: error.message };
  return {
    success: true,
    message: { id: data.id, authorRole: 'ot', body: text, createdAt: data.created_at },
  };
}

// ── Hilo por línea de Compras B (Tanda 3 Compras B, mig 062) ────────────────
// OT responde desde la pestaña espejo de la revisión las consultas que Compras B
// hace parado en una línea de su planilla congelada. Realtime publicado.

export async function postComprasBLineMessage(
  lineId: string,
  body: string,
): Promise<
  | { error: string }
  | { success: true; message: { id: string; caseId: string; lineId: string; authorRole: 'ot'; body: string; createdAt: string } }
> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, user, orgId } = ctx;
  const text = body.trim();
  if (!text) return { error: 'El mensaje está vacío' };

  const { data: line } = await supabase
    .from('purchase_case_lines')
    .select('id, case_id')
    .eq('id', lineId).eq('organization_id', orgId).maybeSingle();
  if (!line) return { error: 'Línea de Compras B no encontrada' };

  const { data, error } = await supabase
    .from('purchase_line_messages')
    .insert({
      organization_id: orgId,
      case_id: line.case_id,
      line_id: lineId,
      author_role: 'ot',
      author_id: user.id,
      body: text,
    })
    .select('id, created_at')
    .single();
  if (error) return { error: error.message };
  // Escribir sella la lectura propia del lado OT.
  await supabase.from('purchase_case_lines')
    .update({ last_read_ot_at: new Date().toISOString() })
    .eq('id', lineId).eq('organization_id', orgId);
  return {
    success: true,
    message: { id: data.id, caseId: line.case_id, lineId, authorRole: 'ot', body: text, createdAt: data.created_at },
  };
}

/** OT leyó el hilo de una línea de Compras B: sella la lectura (contador a 0).
 *  Sin revalidate: leer no cambia datos para otros; el cliente apaga optimista. */
export async function markComprasBLinesRead(lineIds: string[]): Promise<{ error: string } | { success: true }> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  if (lineIds.length === 0) return { success: true };
  const { error } = await supabase
    .from('purchase_case_lines')
    .update({ last_read_ot_at: new Date().toISOString() })
    .in('id', lineIds).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

// ── updateBudgetItemRecipe (Fase 2.B) ────────────────────────────────────────
// Cambia el pin de receta de un budget_item compuesto. Validaciones:
//   · el budget_item debe pertenecer a la org y a la revisión.
//   · el catalog_item del budget_item debe ser kind='composite'.
//   · la receta nueva debe pertenecer al mismo compuesto.
//   · la receta nueva debe estar en state IN ('pendiente','listo').
// El trigger DB de mig 034 hace estas mismas validaciones como segunda
// línea de defensa; las repetimos acá para devolver mensaje accionable
// en vez de error opaco de constraint.
export async function updateBudgetItemRecipe(
  projectId: string,
  revisionId: string,
  budgetItemId: string,
  newRecipeId: string,
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Cargar budget_item + catalog_item.
  const { data: bi } = await supabase
    .from('budget_items')
    .select('id, catalog_item_id, recipe_id, typology_id')
    .eq('id', budgetItemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!bi) return { error: 'Ítem no encontrado' };
  if (!bi.catalog_item_id) {
    return { error: 'El ítem no apunta al catálogo y no tiene composición para pinear.' };
  }

  const { data: ci } = await supabase
    .from('catalog_items')
    .select('kind')
    .eq('id', bi.catalog_item_id)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (ci?.kind !== 'composite') {
    return { error: 'El ítem no es compuesto: no aplica cambio de composición.' };
  }

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('id, composite_item_id, state')
    .eq('id', newRecipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec || rec.composite_item_id !== bi.catalog_item_id) {
    return { error: 'La composición indicada no pertenece a este compuesto.' };
  }
  if (!['pendiente', 'listo'].includes(rec.state)) {
    return { error: 'La composición indicada está en borrador y no se puede usar en cómputo.' };
  }

  // Fase 2.B — recomputar unit_price con la receta nueva.
  const { data: pr } = await supabase.rpc('compute_recipe_unit_price', {
    p_recipe_id: newRecipeId,
  });
  const row = (Array.isArray(pr) ? pr[0] : pr) as { total?: number | string } | null;
  const newUnitPrice = row?.total != null ? Number(row.total) : null;

  const { error } = await supabase
    .from('budget_items')
    .update({ recipe_id: newRecipeId, unit_price: newUnitPrice })
    .eq('id', budgetItemId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

// ── removeRevisionComputeSection ─────────────────────────────────────────────
// Quita una sección de la revisión. Los items con subcategory_key igual a la
// categoría quedan huérfanos (visibles en _unclassified).

export async function removeRevisionComputeSection(
  projectId: string,
  revisionId: string,
  sectionId: string,
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { error } = await supabase
    .from('budget_revision_compute_sections')
    .delete()
    .eq('id', sectionId)
    .eq('revision_id', revisionId)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function createLevel(
  projectId: string,
  revisionId: string,
  formData: FormData
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: revision } = await supabase
    .from('budget_revisions')
    .select('id')
    .eq('id', revisionId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!revision) return { error: 'Revisión no encontrada' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { data: last } = await supabase
    .from('budget_levels')
    .select('display_order')
    .eq('revision_id', revisionId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from('budget_levels').insert({
    organization_id: orgId,
    revision_id: revisionId,
    name,
    description,
    multiplier,
    display_order: last !== null ? last.display_order + 1 : 0,
  });

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function createBudgetItem(
  projectId: string,
  revisionId: string,
  typologyId: string,
  subcategoryKey: string,
  formData: FormData
) {
  const t = perfStart('action:createBudgetItem');
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  t.lap('auth+org');

  const { data: typology } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', typologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!typology) return { error: 'Tipología no encontrada' };
  t.lap('check-typology');

  const free_description = (formData.get('free_description') as string)?.trim();
  if (!free_description) return { error: 'La designación es obligatoria' };

  const family_code       = (formData.get('family_code')       as string)?.trim() || null;
  const brand             = (formData.get('brand')             as string)?.trim() || null;
  const unit_symbol       = (formData.get('unit_symbol')       as string)?.trim() || null;
  const notes             = (formData.get('notes')             as string)?.trim() || null;
  const catalog_item_id   = (formData.get('catalog_item_id')   as string)?.trim() || null;
  const supplier_price_id = (formData.get('supplier_price_id') as string)?.trim() || null;
  // V2.6 — derivación al crear: el cliente envía estos cuando detectó que
  // el usuario auto-completó desde una opción oficial y luego tipeó manual.
  const derived_from_catalog_item_id   = (formData.get('derived_from_catalog_item_id')   as string)?.trim() || null;
  const derived_from_supplier_price_id = (formData.get('derived_from_supplier_price_id') as string)?.trim() || null;

  const quantity_base = parseFloat(formData.get('quantity_base') as string) || 0;
  const unit_price_raw = formData.get('unit_price') as string | null;
  let unit_price: number | null =
    unit_price_raw == null || unit_price_raw === '' ? null : parseFloat(unit_price_raw);

  // ── Fase 2.B: recipe_id como pin explícito (mig 035) ──────────────────
  // Si el catalog_item es composite:
  //   · si el cliente envió recipe_id en el form, validar que pertenezca al
  //     mismo compuesto y esté en state usable; usarlo.
  //   · si no envió, resolver la receta is_default usable y pinearla.
  //   · si no hay ninguna receta usable, rechazar con mensaje accionable.
  let resolved_recipe_id: string | null = null;
  if (catalog_item_id) {
    const { data: ci } = await supabase
      .from('catalog_items')
      .select('kind')
      .eq('id', catalog_item_id)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (ci?.kind === 'composite') {
      const client_recipe_id = (formData.get('recipe_id') as string)?.trim() || null;
      if (client_recipe_id) {
        const { data: pick } = await supabase
          .from('catalog_item_recipes')
          .select('id, composite_item_id, state')
          .eq('id', client_recipe_id)
          .eq('organization_id', orgId)
          .maybeSingle();
        if (!pick || pick.composite_item_id !== catalog_item_id) {
          return { error: 'La composición indicada no pertenece a este compuesto.' };
        }
        if (!['pendiente', 'listo'].includes(pick.state)) {
          return { error: 'La composición indicada está en borrador y no se puede usar en cómputo.' };
        }
        resolved_recipe_id = pick.id;
      } else {
        const { data: defaultRecipe } = await supabase
          .from('catalog_item_recipes')
          .select('id')
          .eq('composite_item_id', catalog_item_id)
          .eq('is_default', true)
          .in('state', ['pendiente', 'listo'])
          .maybeSingle();
        if (!defaultRecipe) {
          return {
            error:
              "Este ítem compuesto todavía no tiene composiciones publicadas. Terminá de armar al menos una composición en el módulo de Composiciones y publicala con 'Crear y solicitar precios'.",
          };
        }
        resolved_recipe_id = defaultRecipe.id;
      }
    }
  }

  // Fase 2.B — para composites, unit_price se calcula server-side desde
  // compute_recipe_unit_price(recipe_id). Cualquier valor manual del form
  // se ignora: el precio del compuesto NO es editable por OT.
  if (resolved_recipe_id) {
    const { data: pr } = await supabase.rpc('compute_recipe_unit_price', {
      p_recipe_id: resolved_recipe_id,
    });
    const row = (Array.isArray(pr) ? pr[0] : pr) as { total?: number | string } | null;
    unit_price = row?.total != null ? Number(row.total) : null;
  }

  const { data: last } = await supabase
    .from('budget_items')
    .select('display_order')
    .eq('typology_id', typologyId)
    .eq('subcategory_key', subcategoryKey)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  // .select(...).single() devuelve la fila recién insertada para que el
  // cliente pueda hacer update local sin router.refresh().
  const { data: insertedRow, error } = await supabase
    .from('budget_items')
    .insert({
      organization_id: orgId,
      typology_id: typologyId,
      subcategory_key: subcategoryKey,
      free_description,
      family_code,
      brand,
      unit_symbol,
      quantity_base,
      unit_price,
      notes,
      catalog_item_id,
      supplier_price_id,
      derived_from_catalog_item_id,
      derived_from_supplier_price_id,
      recipe_id: resolved_recipe_id,
      display_order: last !== null ? last.display_order + 1 : 0,
    })
    .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order, catalog_item_id, derived_from_catalog_item_id, derived_from_supplier_price_id, supplier_price_id, recipe_id')
    .single();
  t.lap('insert');

  if (error || !insertedRow) return { error: error?.message ?? 'No se pudo insertar el ítem' };

  let row = insertedRow;

  // ── Promover a Varios <categoría> ────────────────────────────────────────
  // Solo para ítems manuales (catalog_item_id null) en secciones de la
  // arquitectura nueva (subcategoryKey = UUID de catalog_category).
  // No-blocking: cualquier fallo aquí no cancela el guardado del ítem.
  type CatalogItemSlim = { id: string; designation: string; family_id: string | null; unit_id: string | null; category_id: string | null };
  let newCatalogItem: CatalogItemSlim | null = null;

  // V2.6 — derivados (catalog_item_id null + derived_from_catalog_item_id set)
  // NO van a Varios: son variantes manuales de un oficial existente y tienen
  // traza propia. Solo promovemos a Varios los ítems libres (sin link ni
  // derivación).
  if (!catalog_item_id && !derived_from_catalog_item_id && UUID_RE.test(subcategoryKey)) {
    try {
      // 1. Buscar familia Varios para esta categoría
      const { data: variosFam } = await supabase
        .from('catalog_families')
        .select('id, name')
        .eq('organization_id', orgId)
        .eq('category_id', subcategoryKey)
        .eq('kind', 'varios')
        .maybeSingle();

      if (variosFam) {
        const normDesc = normalizeIdentity(free_description);
        // El ítem manual cae en la familia "Varios <categoría>": snapshoteamos su
        // nombre en family_code para que el cómputo lo muestre. Respetamos un
        // family_code que OT haya tipeado a mano (no lo pisamos).
        const variosFamilyCode = (family_code && family_code.trim()) ? family_code : variosFam.name;

        // 2. Resolver unit_id antes del dedup para poder incluirlo en la comparación
        let unit_id_resolved: string | null = null;
        if (unit_symbol) {
          const { data: unitRow } = await supabase
            .from('catalog_units')
            .select('id')
            .eq('organization_id', orgId)
            .eq('symbol', unit_symbol)
            .maybeSingle();
          unit_id_resolved = unitRow?.id ?? null;
        }

        // 3. Buscar ítem existente: misma designación normalizada + misma unidad (si aplica).
        // Dedup conservador: si el nuevo ítem tiene unidad, exige que coincida.
        const { data: existingItems } = await supabase
          .from('catalog_items')
          .select('id, designation, family_id, unit_id, category_id')
          .eq('organization_id', orgId)
          .eq('family_id', variosFam.id);

        const match = (existingItems ?? []).find((i) => {
          const sameDesig = normalizeIdentity(i.designation) === normDesc;
          const sameUnit  = unit_id_resolved ? i.unit_id === unit_id_resolved : true;
          return sameDesig && sameUnit;
        });

        if (match) {
          // Reutilizar: vincular budget_item al catalog_item existente + snapshot
          // de la familia Varios (reflejo optimista de "Varios <categoría>").
          await supabase
            .from('budget_items')
            .update({ catalog_item_id: match.id, family_code: variosFamilyCode })
            .eq('id', row.id);
          row = { ...row, catalog_item_id: match.id, family_code: variosFamilyCode };
          // No retornar como newCatalogItem — ya está en catalogData del loader
        } else {
          // 4. Resolver subcategory_id para la familia Varios
          const { data: sf } = await supabase
            .from('catalog_subcategory_families')
            .select('subcategory_id')
            .eq('family_id', variosFam.id)
            .limit(1)
            .maybeSingle();

          if (sf?.subcategory_id) {
            // 5. Crear catalog_item provisional en familia Varios
            const { data: createdItem } = await supabase
              .from('catalog_items')
              .insert({
                organization_id: orgId,
                designation: free_description,
                category_id: subcategoryKey,
                family_id: variosFam.id,
                subcategory_id: sf.subcategory_id,
                unit_id: unit_id_resolved,
                cost_type: 'material',
                status: 'sin_precio',
              })
              .select('id, designation, family_id, unit_id, category_id')
              .single();

            if (createdItem) {
              // 6. Vincular budget_item al nuevo catalog_item + snapshot de la
              //    familia Varios (reflejo optimista de "Varios <categoría>").
              await supabase
                .from('budget_items')
                .update({ catalog_item_id: createdItem.id, family_code: variosFamilyCode })
                .eq('id', row.id);
              row = { ...row, catalog_item_id: createdItem.id, family_code: variosFamilyCode };
              newCatalogItem = createdItem;
            }
          }
        }
      }
    } catch {
      // No-blocking: la promoción a Varios no cancela el guardado del ítem.
    }
  }
  t.lap('varios-promote');

  // ── Sincronizar manual_ot supplier_price ──────────────────────────────────
  // Si el ítem quedó vinculado a un catalog_item y OT cargó precio, reflejarlo
  // como supplier_price source='manual_ot' (no validado, pendiente de Compras).
  // notes (observación) viaja para que Compras vea restricciones técnicas
  // (ej: "Debe ser Schneider por pliego").
  // V1.2.4 — si el usuario eligió una opción oficial (supplier_price_id set),
  // NO creamos manual_ot: el precio ya está validado por Compras.
  if (row.catalog_item_id && unit_price != null && unit_price > 0 && !supplier_price_id) {
    await syncManualOtPrice(
      supabase, orgId, row.catalog_item_id, row.id, unit_price, brand, notes,
    );
  }
  t.lap('manual-ot-price');

  // revalidatePath: invalida el cache del segmento para que la PRÓXIMA
  // visita server-side traiga datos frescos. NO dispara nada ahora — el
  // cliente ya recibe la fila y actualiza state local sin refresh.
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  t.end();
  return { success: true, row, newCatalogItem: newCatalogItem ?? undefined };
}

export async function updateLevel(
  projectId: string,
  revisionId: string,
  levelId: string,
  formData: FormData
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: level } = await supabase
    .from('budget_levels')
    .select('id')
    .eq('id', levelId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!level) return { error: 'Nivel no encontrado' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { error } = await supabase
    .from('budget_levels')
    .update({ name, description, multiplier })
    .eq('id', levelId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function updateTypology(
  projectId: string,
  revisionId: string,
  typologyId: string,
  formData: FormData
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: typology } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', typologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!typology) return { error: 'Tipología no encontrada' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { error } = await supabase
    .from('budget_typologies')
    .update({ name, description, multiplier })
    .eq('id', typologyId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function updateBudgetItem(
  projectId: string,
  revisionId: string,
  itemId: string,
  formData: FormData
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: item } = await supabase
    .from('budget_items')
    .select('id, catalog_item_id, supplier_price_id, free_description, brand, unit_symbol, unit_price')
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!item) return { error: 'Ítem no encontrado' };

  const free_description = (formData.get('free_description') as string)?.trim();
  if (!free_description) return { error: 'La designación es obligatoria' };

  const family_code = (formData.get('family_code') as string)?.trim() || null;
  const brand = (formData.get('brand') as string)?.trim() || null;
  const unit_symbol = (formData.get('unit_symbol') as string)?.trim() || null;
  const notes = (formData.get('notes') as string)?.trim() || null;
  const quantity_base = parseFloat(formData.get('quantity_base') as string) || 0;
  const unit_price_raw = formData.get('unit_price') as string | null;
  const unit_price =
    unit_price_raw == null || unit_price_raw === '' ? null : parseFloat(unit_price_raw);

  // ── Detección de modificación de oficial ─────────────────────────────────
  // Regla 3 V1.2: si el ítem estaba vinculado a un catalog_item NO-Varios
  // (oficial) y OT modifica designación / unidad / marca / precio, NO
  // mutamos el catálogo: convertimos el budget_item en variante manual
  // trazable (catalog_item_id ← null, derived_from_* ← origen).
  type ItemSlim = {
    id: string; catalog_item_id: string | null; supplier_price_id: string | null;
    free_description: string | null; brand: string | null; unit_symbol: string | null;
    unit_price: number | null;
  };
  const itemTyped = item as ItemSlim;
  const linkedCatalogItemId = itemTyped.catalog_item_id;

  let isOfficialKind = false;
  if (linkedCatalogItemId) {
    const { data: linkedFam } = await supabase
      .from('catalog_items')
      .select('family_id, catalog_families(kind)')
      .eq('id', linkedCatalogItemId)
      .maybeSingle();
    type FamSlim = { catalog_families: { kind: string }[] | { kind: string } | null } | null;
    const fam = (linkedFam as FamSlim)?.catalog_families;
    const kind = Array.isArray(fam) ? fam[0]?.kind : fam?.kind;
    isOfficialKind = kind === 'normal'; // Varios o sin family → no es oficial
  }

  // V1.2.1 — comparación conservadora: cambios cosméticos (typo, espacio,
  // mayúscula) NO derivan. Para unit_price exigimos diferencia > 0.01 ARS.
  const criticalChanged =
    !normEq(itemTyped.free_description, free_description) ||
    !normEq(itemTyped.brand, brand) ||
    !normEq(itemTyped.unit_symbol, unit_symbol) ||
    Math.abs(Number(itemTyped.unit_price ?? 0) - Number(unit_price ?? 0)) > 0.01;

  // V1.2.4 — supplier_price_id: el cliente puede pinear una opción oficial.
  //   · key ausente   → undefined → no cambiar (compat legacy).
  //   · string vacío  → null      → limpiar pin (modo manual → derivar).
  //   · string id     → validar contra DB: si es oficial activo del mismo
  //                     catalog_item, es un "valid official pick" y SUPRIME
  //                     la derivación aunque haya criticalChanged.
  const supplierPriceIdRaw = formData.get('supplier_price_id');
  let newSupplierPriceId: string | null | undefined;
  if (supplierPriceIdRaw == null) {
    newSupplierPriceId = undefined;
  } else {
    const v = String(supplierPriceIdRaw).trim();
    newSupplierPriceId = v || null;
  }

  // Á2.1 — re-link explícito: el selector de ítem por fila cambia el vínculo
  // del budget_item a OTRO catalog_item (conservando cantidad). NO es una
  // derivación: el usuario eligió un ítem real del catálogo; se limpia el
  // rastro derived_from_* y el pin pasa a validarse contra el ítem nuevo.
  const relinkRaw = formData.get('relink_catalog_item_id');
  let relinkCatalogItemId: string | null = null;
  if (relinkRaw != null && String(relinkRaw).trim()) {
    const rid = String(relinkRaw).trim();
    if (rid !== linkedCatalogItemId) {
      const { data: target } = await supabase
        .from('catalog_items')
        .select('id, kind')
        .eq('id', rid)
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!target) return { error: 'Ítem de catálogo no encontrado' };
      if ((target as { kind?: string | null }).kind === 'composite') {
        return { error: 'Para cambiar a un ítem compuesto, usá la fila de carga' };
      }
      relinkCatalogItemId = rid;
    }
  }
  const pinTargetCatalogItemId = relinkCatalogItemId ?? linkedCatalogItemId;

  let validOfficialPick = false;
  if (newSupplierPriceId && pinTargetCatalogItemId) {
    const { data: sp } = await supabase
      .from('supplier_prices')
      .select('id, catalog_item_id, source, active')
      .eq('id', newSupplierPriceId)
      .eq('organization_id', orgId)
      .maybeSingle();
    validOfficialPick = !!sp
      && sp.catalog_item_id === pinTargetCatalogItemId
      && sp.source === 'oficial'
      && sp.active === true;
  }

  // V1.2.4 — solo derivar si el cambio crítico NO se apoya en una opción
  // oficial válida del mismo catalog_item. Elegir otra marca oficial = no
  // es oficial modificado. Un re-link explícito tampoco deriva jamás.
  const shouldDerive = !relinkCatalogItemId && isOfficialKind && criticalChanged && !validOfficialPick;

  const updatePayload: Record<string, unknown> = {
    free_description, family_code, brand, unit_symbol, notes, quantity_base, unit_price,
  };
  if (relinkCatalogItemId) {
    // Re-link: vincular al ítem nuevo, limpiar derivación y receta; el pin
    // viejo pertenecía al ítem anterior → sólo se conserva el declarado ahora.
    updatePayload.catalog_item_id = relinkCatalogItemId;
    updatePayload.derived_from_catalog_item_id = null;
    updatePayload.derived_from_supplier_price_id = null;
    updatePayload.recipe_id = null;
    updatePayload.supplier_price_id = newSupplierPriceId !== undefined ? newSupplierPriceId : null;
  } else if (shouldDerive) {
    updatePayload.catalog_item_id = null;
    updatePayload.derived_from_catalog_item_id = linkedCatalogItemId;
    updatePayload.derived_from_supplier_price_id = itemTyped.supplier_price_id;
    updatePayload.supplier_price_id = null;
  } else if (newSupplierPriceId !== undefined) {
    // El cliente declaró explícitamente un pin (válido o null). Aplicarlo.
    updatePayload.supplier_price_id = newSupplierPriceId;
  }

  const { data: row, error } = await supabase
    .from('budget_items')
    .update(updatePayload)
    .eq('id', itemId)
    .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order, catalog_item_id, derived_from_catalog_item_id, derived_from_supplier_price_id, supplier_price_id, recipe_id')
    .single();

  if (error) return { error: error.message };

  // ── Actualizar catalog_item provisional si el ítem está vinculado a uno de Varios ──
  // No-blocking: cualquier fallo aquí no cancela el guardado del budget_item.
  type CatalogItemSlim = { id: string; designation: string; family_id: string | null; unit_id: string | null; category_id: string | null };
  let updatedCatalogItem: CatalogItemSlim | null = null;

  // Si convertimos a derivada, el linked oficial original ya NO se toca. La
  // rama de Varios sigue funcionando para los manuales que ya estaban en Varios.
  // Á2.1 — con re-link tampoco: la fila ya no describe al provisional viejo.
  if (linkedCatalogItemId && !shouldDerive && !relinkCatalogItemId) {
    try {
      const { data: catItem } = await supabase
        .from('catalog_items')
        .select('id, family_id, category_id')
        .eq('id', linkedCatalogItemId)
        .maybeSingle();

      if (catItem?.family_id) {
        const { data: fam } = await supabase
          .from('catalog_families')
          .select('kind')
          .eq('id', catItem.family_id)
          .maybeSingle();

        if (fam?.kind === 'varios') {
          // Solo actualizamos ítems provisionales (kind='varios')
          let unit_id_resolved: string | null = null;
          if (unit_symbol) {
            const { data: unitRow } = await supabase
              .from('catalog_units')
              .select('id')
              .eq('organization_id', orgId)
              .eq('symbol', unit_symbol)
              .maybeSingle();
            unit_id_resolved = unitRow?.id ?? null;
          }
          const { data: updated } = await supabase
            .from('catalog_items')
            .update({ designation: free_description, unit_id: unit_id_resolved })
            .eq('id', linkedCatalogItemId)
            .select('id, designation, family_id, unit_id, category_id')
            .single();
          if (updated) updatedCatalogItem = updated;
        }
      }
    } catch { /* non-blocking */ }
  }

  // Sincronizar manual_ot supplier_price (mismo helper que createBudgetItem).
  // Ojo: usamos el catalog_item_id POST-update — si convertimos a derivada,
  // queda null y NO sincronizamos contra el oficial original (eso lo
  // contaminaría con un manual_ot bajo el oficial).
  // V1.2.4 — además, si el usuario eligió una opción oficial válida, NO
  // creamos un manual_ot redundante: el precio ya está validado.
  const postCatalogItemId = (row as { catalog_item_id: string | null }).catalog_item_id;
  if (postCatalogItemId && unit_price != null && unit_price > 0 && !validOfficialPick) {
    await syncManualOtPrice(
      supabase, orgId, postCatalogItemId, itemId, unit_price, brand, notes,
    );
  }

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true, row, updatedCatalogItem: updatedCatalogItem ?? undefined };
}

export async function deleteBudgetItem(
  projectId: string,
  revisionId: string,
  itemId: string
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: item } = await supabase
    .from('budget_items')
    .select('id')
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!item) return { error: 'Ítem no encontrado' };

  const { error } = await supabase.from('budget_items').delete().eq('id', itemId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true, id: itemId };
}

export async function createTypology(
  projectId: string,
  revisionId: string,
  levelId: string,
  formData: FormData
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: level } = await supabase
    .from('budget_levels')
    .select('id')
    .eq('id', levelId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!level) return { error: 'Nivel no encontrado' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { data: last } = await supabase
    .from('budget_typologies')
    .select('display_order')
    .eq('level_id', levelId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from('budget_typologies').insert({
    organization_id: orgId,
    level_id: levelId,
    name,
    description,
    multiplier,
    display_order: last !== null ? last.display_order + 1 : 0,
  });

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

// ── duplicateTypology ─────────────────────────────────────────────────────
// Crea una tipología nueva en `levelId` y copia los budget_items de
// `sourceTypologyId` con quantity_base = 0 (el usuario recarga cantidades).
// Conserva todos los vínculos vivos (catálogo, receta, derivadas, marca, unidad,
// precio, observación). NO toca schema/RLS/precios/estados (§11). Sigue el
// patrón de createTypology + insert de budget_items.
export async function duplicateTypology(
  projectId: string,
  revisionId: string,
  levelId: string,
  sourceTypologyId: string,
  formData: FormData,
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Validar nivel y tipología origen pertenecen a la org.
  const { data: level } = await supabase
    .from('budget_levels')
    .select('id')
    .eq('id', levelId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!level) return { error: 'Nivel no encontrado' };

  const { data: source } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', sourceTypologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!source) return { error: 'Tipología de origen no encontrada' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };
  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;
  // F1 — cantidades de la copia: 'empty' (default, en 0) o 'same' (iguales al origen).
  const quantityMode = (formData.get('quantity_mode') as string) === 'same' ? 'same' : 'empty';

  const { data: last } = await supabase
    .from('budget_typologies')
    .select('display_order')
    .eq('level_id', levelId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: created, error: insErr } = await supabase
    .from('budget_typologies')
    .insert({
      organization_id: orgId,
      level_id: levelId,
      name,
      description,
      multiplier,
      display_order: last !== null ? last.display_order + 1 : 0,
    })
    .select('id')
    .single();
  if (insErr || !created) return { error: insErr?.message ?? 'No se pudo crear la tipología' };

  // Copiar líneas de la origen con cantidades en 0.
  const { data: srcItems } = await supabase
    .from('budget_items')
    .select(
      'subcategory_key, family_code, free_description, brand, unit_symbol, unit_price, notes, display_order, catalog_item_id, derived_from_catalog_item_id, derived_from_supplier_price_id, supplier_price_id, recipe_id, quantity_base',
    )
    .eq('typology_id', sourceTypologyId)
    .order('display_order', { ascending: true });

  if (srcItems && srcItems.length > 0) {
    const rows = srcItems.map((it) => ({
      organization_id: orgId,
      typology_id: created.id,
      // F1 — 'same' copia las cantidades del origen; 'empty' (default) las deja en 0.
      quantity_base: quantityMode === 'same' ? (it.quantity_base ?? 0) : 0,
      subcategory_key: it.subcategory_key,
      family_code: it.family_code,
      free_description: it.free_description,
      brand: it.brand,
      unit_symbol: it.unit_symbol,
      unit_price: it.unit_price,
      notes: it.notes,
      display_order: it.display_order,
      catalog_item_id: it.catalog_item_id,
      derived_from_catalog_item_id: it.derived_from_catalog_item_id,
      derived_from_supplier_price_id: it.derived_from_supplier_price_id,
      supplier_price_id: it.supplier_price_id,
      recipe_id: it.recipe_id,
    }));
    const { error: copyErr } = await supabase.from('budget_items').insert(rows);
    if (copyErr) return { error: `Tipología creada pero falló la copia de ítems: ${copyErr.message}` };
  }

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true, typologyId: created.id };
}

// ── createPriceReviewRequest (V1.2.1) ─────────────────────────────────────
// Solicitud OT → Compras A. Delegado en RPC SQL transaccional (mig 026):
//   · Atómico: header + items en una operación, sin huérfanos.
//   · Guard: rechaza si la revisión está en estado locked.
//   · Dedup: omite silenciosamente budget_items con request abierta previa
//     en la MISMA revisión; si todo era dup, rollback + error claro.
//   · Variante derivada: si OT seleccionó un ítem con catalog_item_id=null
//     pero derived_from_catalog_item_id presente, viajamos el original como
//     request_item.catalog_item_id (para que el trigger DB resuelva en
//     cascada al llegar oficial), conservando derived_from_* informativo.
//
// Retorna { success, requestId, inserted, skipped } para que el cliente
// avise al usuario cuántos ítems quedaron afuera por duplicado.

type PriceRequestItemInput = {
  catalogItemId: string | null;
  budgetItemId: string | null;
  designation: string;
  categoryName: string | null;
  familyCode: string | null;
  unitSymbol: string | null;
  // V2.1: marca pedida por OT al momento de la solicitud. Compras la muestra
  // y, si es derivada, la compara contra la marca original del oficial.
  brand?: string | null;
  currentSource: 'oficial' | 'manual_ot' | 'proyectado' | 'desactualizado' | 'sugerido' | 'sin_precio';
  currentPriceArs: number | null;
  estimatedImpactArs: number | null;
  otNote: string | null;
  // V1.2: si el ítem viene de un oficial modificado (variante derivada), OT
  // pasa el origen para que Compras lo vea en la solicitud y decida si carga
  // el precio en el oficial original o en el catalog_item actual / Varios.
  derivedFromCatalogItemId?: string | null;
  derivedFromSupplierPriceId?: string | null;
  // Fase 2.D.3 — compuestos. Si isComposite, el item NO se manda como ítem
  // suelto: se expande recursivamente a request_items de sus componentes hoja
  // pendientes (catalog_item_id=componente, budget_item_id=el compuesto), para
  // que Compras los atienda inline desde el mismo globo de revisión.
  recipeId?: string | null;
  isComposite?: boolean;
};

// Fase 2.D.3 — componente hoja (simple) sin precio oficial vigente, recolectado
// recursivamente desde una receta (baja por compuestos anidados hasta el simple).
type LeafPending = {
  component_item_id: string;
  designation: string;
  brand_locked: boolean;
  brand_text: string | null;
  supplier_locked: boolean;
};

async function collectLeafPendingComponents(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  recipeId: string,
  depth: number,
  acc: Map<string, LeafPending>,
  seen: Set<string>,
): Promise<void> {
  if (depth > 5 || seen.has(recipeId)) return;
  seen.add(recipeId);

  const { data: comps } = await supabase
    .from('catalog_item_components')
    .select('component_item_id, brand_locked, brand_text, supplier_locked, selected_recipe_id, catalog_items!inner(id, kind, designation)')
    .eq('recipe_id', recipeId)
    .eq('organization_id', orgId);

  for (const c of (comps ?? []) as Array<{
    component_item_id: string;
    brand_locked: boolean;
    brand_text: string | null;
    supplier_locked: boolean;
    selected_recipe_id: string | null;
    catalog_items: { id: string; kind: string; designation: string } | { id: string; kind: string; designation: string }[];
  }>) {
    const item = Array.isArray(c.catalog_items) ? c.catalog_items[0] : c.catalog_items;
    if (!item) continue;

    if (item.kind === 'composite') {
      // Bajar por la receta ELEGIDA (selected_recipe_id válida) ?? is_default,
      // mismo criterio que la RPC 046 / _compute_recipe_impl. Antes ignoraba la
      // elegida y recorría siempre la default → cotizaba un árbol distinto al que
      // computa el precio para esa fila.
      let chosenRecipe: string | null = null;
      if (c.selected_recipe_id) {
        const { data: chosen } = await supabase
          .from('catalog_item_recipes')
          .select('id')
          .eq('organization_id', orgId)
          .eq('id', c.selected_recipe_id)
          .eq('composite_item_id', item.id)
          .maybeSingle();
        chosenRecipe = chosen?.id ?? null;
      }
      if (!chosenRecipe) {
        const { data: def } = await supabase
          .from('catalog_item_recipes')
          .select('id')
          .eq('organization_id', orgId)
          .eq('composite_item_id', item.id)
          .eq('is_default', true)
          .maybeSingle();
        chosenRecipe = def?.id ?? null;
      }
      if (chosenRecipe) await collectLeafPendingComponents(supabase, orgId, chosenRecipe, depth + 1, acc, seen);
      continue;
    }

    // Hoja simple. Si ya está en acc, saltar (dedup por componente).
    if (acc.has(item.id)) continue;
    // ¿Tiene oficial vigente DE LA MARCA FIJA? Si OT fijó marca, sólo cuenta el
    // oficial de ESA marca (mismo criterio que el trigger 029 / compute_composite
    // _cascade). Antes la query no filtraba por marca → un componente con marca
    // fija X sin oficial de X pero con oficial de otra marca quedaba "no pendiente"
    // → bloqueaba la solicitud aunque legítimamente faltara el oficial de X.
    let offQ = supabase
      .from('supplier_prices')
      .select('id')
      .eq('organization_id', orgId)
      .eq('catalog_item_id', item.id)
      .eq('source', 'oficial')
      .eq('active', true);
    if (c.brand_locked && c.brand_text && c.brand_text.trim()) {
      offQ = offQ.ilike('brand', c.brand_text.trim());
    }
    const { data: off } = await offQ.limit(1).maybeSingle();
    if (off?.id) continue;

    acc.set(item.id, {
      component_item_id: item.id,
      designation: item.designation,
      brand_locked: c.brand_locked,
      brand_text: c.brand_text,
      supplier_locked: c.supplier_locked,
    });
  }
}

export async function createPriceReviewRequest(args: {
  projectId: string;
  revisionId: string;
  note: string | null;
  targetDate?: string | null;
  items: PriceRequestItemInput[];
}) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  if (!args.items?.length) return { error: 'Seleccioná al menos un ítem' };

  // Fase 2.D.3 — particionar: ítems simples (ruta RPC transaccional con dedup
  // por budget_item) vs compuestos (se expanden a request_items de sus
  // componentes hoja pendientes, insertados directo con budget_item_id=el
  // compuesto, para atenderse inline en el mismo globo de revisión).
  const simples    = args.items.filter((it) => !it.isComposite);
  const composites = args.items.filter((it) => it.isComposite && it.recipeId && it.budgetItemId);

  let requestId: string | null = null;
  let inserted = 0;
  let skipped  = 0;

  // 1. Simples → RPC transaccional (mig 026).
  if (simples.length > 0) {
    const itemsPayload = simples.map((it) => ({
      catalog_item_id:
        it.catalogItemId ?? it.derivedFromCatalogItemId ?? null,
      budget_item_id:                  it.budgetItemId,
      designation_snapshot:            it.designation,
      category_name_snapshot:          it.categoryName,
      family_code_snapshot:            it.familyCode,
      unit_symbol_snapshot:            it.unitSymbol,
      brand_snapshot:                  it.brand ?? null,
      current_source:                  it.currentSource,
      current_price_ars:               it.currentPriceArs,
      estimated_impact_ars:            it.estimatedImpactArs,
      ot_note:                         it.otNote,
      derived_from_catalog_item_id:    it.derivedFromCatalogItemId ?? null,
      derived_from_supplier_price_id:  it.derivedFromSupplierPriceId ?? null,
    }));

    const { data, error } = await supabase.rpc('create_price_review_request_atomic', {
      p_project_id:  args.projectId,
      p_revision_id: args.revisionId,
      p_note:        args.note,
      p_target_date: args.targetDate ?? null,
      p_items:       itemsPayload,
    });
    if (error) return { error: error.message };
    const result = (data ?? {}) as { request_id?: string; inserted?: number; skipped?: number };
    requestId = result.request_id ?? null;
    inserted += result.inserted ?? 0;
    skipped  += result.skipped  ?? 0;
  }

  // 2. Compuestos → expandir a componentes hoja pendientes.
  if (composites.length > 0) {
    const { data: orgRow } = await supabase
      .from('organization_members')
      .select('organization_id')
      .eq('user_id', user.id)
      .maybeSingle();
    const orgId = orgRow?.organization_id as string | undefined;
    if (!orgId) return { error: 'Sin organización' };

    const { data: rev } = await supabase
      .from('budget_revisions')
      .select('status, project_id')
      .eq('id', args.revisionId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!rev) return { error: 'Revisión inválida' };
    if (rev.project_id !== args.projectId) return { error: 'Revisión no pertenece al proyecto' };
    if (REVISION_LOCKED_STATUSES.includes(rev.status as never)) {
      return { error: 'La revisión está cerrada — no acepta nuevas solicitudes' };
    }

    // Header si todavía no existe (caso: sólo compuestos seleccionados).
    if (!requestId) {
      const { data: hdr, error: hErr } = await supabase
        .from('price_review_requests')
        .insert({
          organization_id: orgId,
          project_id:      args.projectId,
          revision_id:     args.revisionId,
          requested_by:    user.id,
          note:            args.note,
          target_date:     args.targetDate ?? null,
          status:          'open',
          request_type:    'revision',
        })
        .select('id')
        .single();
      if (hErr || !hdr) return { error: hErr?.message ?? 'No se pudo crear la solicitud' };
      requestId = hdr.id;
    }
    const reqId = requestId;

    // Arreglo A — al enviar a Compras, los componentes quedan "avisados": juntamos
    // las recetas recorridas (raíz + anidadas) para apagar su has_unsent_changes
    // al final. El flag lo prende el trigger en CADA insert de componente (mig 038)
    // y, sin apagarlo acá, un aviso posterior por editar UN componente trataría
    // como "cambiados" a TODOS los ya enviados (incl. los ya resueltos), generando
    // request_items duplicados. Mismo criterio que publishCompositionForPricing.
    const sentRecipeIds = new Set<string>();
    for (const comp of composites) {
      const acc = new Map<string, LeafPending>();
      const seenRecipes = new Set<string>();
      await collectLeafPendingComponents(supabase, orgId, comp.recipeId!, 0, acc, seenRecipes);
      for (const r of seenRecipes) sentRecipeIds.add(r);
      if (acc.size === 0) continue; // todos los componentes ya oficiales

      // Dedup: componentes de este compuesto con request_item abierto en esta revisión.
      const { data: openItems } = await supabase
        .from('price_request_items')
        .select('catalog_item_id, price_review_requests!inner(revision_id, status)')
        .eq('organization_id', orgId)
        .eq('budget_item_id', comp.budgetItemId!)
        .eq('status', 'open')
        .eq('price_review_requests.revision_id', args.revisionId)
        .in('price_review_requests.status', ['open', 'in_progress']);
      const alreadyOpen = new Set(
        (openItems ?? []).map((r: { catalog_item_id: string | null }) => r.catalog_item_id),
      );

      const rows = Array.from(acc.values())
        .filter((leaf) => !alreadyOpen.has(leaf.component_item_id))
        .map((leaf) => ({
          organization_id:          orgId,
          request_id:               reqId,
          catalog_item_id:          leaf.component_item_id,
          budget_item_id:           comp.budgetItemId,
          designation_snapshot:     leaf.designation,
          brand_snapshot:           leaf.brand_locked ? (leaf.brand_text ?? null) : null,
          brand_locked_snapshot:    leaf.brand_locked,
          supplier_locked_snapshot: leaf.supplier_locked,
          current_source:           'sin_precio',
          ot_note:                  comp.otNote,
          status:                   'open',
          // Mig 047 — congelar la receta pedida. Si OT cambia la receta del
          // compuesto después de solicitar, el árbol del pedido en Compras
          // sigue mostrando la receta original (no se mezclan estados).
          recipe_id_snapshot:       comp.recipeId,
        }));

      if (rows.length === 0) { skipped += acc.size; continue; }
      const { error: insErr } = await supabase.from('price_request_items').insert(rows);
      if (insErr) return { error: insErr.message };
      inserted += rows.length;
      skipped  += acc.size - rows.length;
    }

    // Arreglo A — apagar has_unsent_changes en todos los componentes de las recetas
    // enviadas (raíz + anidadas). A partir de acá, sólo las ediciones POSTERIORES
    // re-prenden el flag, así "avisar" sólo re-cotiza lo realmente cambiado.
    if (sentRecipeIds.size > 0) {
      await supabase
        .from('catalog_item_components')
        .update({ has_unsent_changes: false })
        .in('recipe_id', Array.from(sentRecipeIds))
        .eq('organization_id', orgId);
    }

    // Header manual que quedó vacío (todo ya oficial / duplicado) → limpiar.
    if (inserted === 0 && simples.length === 0 && requestId) {
      await supabase.from('price_review_requests').delete()
        .eq('id', requestId).eq('organization_id', orgId);
      return { error: 'Los compuestos seleccionados ya tienen sus componentes oficiales o con solicitud abierta.' };
    }
  }

  revalidatePath(`/dashboard/oficina-tecnica/${args.projectId}/revisiones/${args.revisionId}`);
  revalidatePath('/dashboard/compras-a/precios');
  return { success: true, requestId, inserted, skipped };
}

// ── cancelRevisionRequest / cancelRevisionRequestItem (Tanda 4) ───────────────
// Cancelar desde la pestaña "Solicitudes" de OT. Wrappers finos sobre las
// actions de Compras A (fuente única del rollup y del control de acceso por
// organización). Sólo agregan el revalidate del path de OT para que la próxima
// visita server-side de la revisión traiga el estado fresco. El ítem cancelado
// vuelve al dashboard de Análisis (cancelled = fila libre en computeDupStates).

export async function cancelRevisionRequest(
  projectId: string,
  revisionId: string,
  requestId: string,
) {
  const res = await cancelPriceRequest(requestId);
  if ('error' in res) return res;
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return res;
}

// ── requestRevisionCancellation (Pulido nº1 · sub-tanda D) ───────────────────
// OT NO cancela el pedido directamente: emite una SEÑAL de "solicito cancelar" que
// Compras ve y decide (puede que ya haya cargado precios y quiera cerrar igual).
// Sin migración: la intención viaja como un mensaje estructurado del hilo de
// consulta (mig 052), autoría 'ot', con el marcador CANCEL_REQUEST_MARKER, anclado
// al primer ítem de la solicitud. Compras deriva el flag y resuelve con su propia
// cancelación (que sí frena en la etapa real). Idempotente a efectos prácticos:
// reemitir sólo agrega otro mensaje-marcador (Compras igual ve la señal).
export async function requestRevisionCancellation(
  projectId: string,
  revisionId: string,
  requestId: string,
  reason?: string | null,
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, user, orgId } = ctx;

  const { data: items, error: readErr } = await supabase
    .from('price_request_items')
    .select('id')
    .eq('request_id', requestId)
    .eq('organization_id', orgId)
    .limit(1);
  if (readErr) return { error: readErr.message };
  const anchor = items?.[0]?.id;
  if (!anchor) return { error: 'La solicitud no tiene ítems' };

  const { error } = await supabase
    .from('price_request_item_messages')
    .insert({
      organization_id: orgId,
      request_item_id: anchor,
      author_role: 'ot',
      author_id: user.id,
      body: formatCancelRequestMessage(reason),
    });
  if (error) return { error: error.message };
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function cancelRevisionRequestItem(
  projectId: string,
  revisionId: string,
  requestId: string,
  itemId: string,
) {
  const res = await cancelPriceRequestItem(itemId);
  if ('error' in res) return res;
  // cancelPriceRequestItem no recomputa la cabecera; el rollup la deja coherente
  // (p. ej. si era el último ítem abierto → la solicitud pasa a Realizada/Cancelada).
  await refreshPriceRequestStatus(requestId);
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return res;
}

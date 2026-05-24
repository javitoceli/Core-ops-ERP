'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { RecipeState } from '@/types';

const REVALIDATE_ROOT = '/dashboard/oficina-tecnica/recetas';

async function getOrgId(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.organization_id ?? null;
}

async function getAuth() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' as const };
  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' as const };
  return { supabase, user, orgId };
}

// ── Compuesto (catalog_items kind='composite') ──────────────────────────────

/** Crea un catalog_item con kind='composite' + receta vacía is_default. */
export async function createCompositeItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  let family_id     = (formData.get('family_id') as string)?.trim() || null;
  const unit_id     = (formData.get('unit_id') as string)?.trim() || null;

  // Fase 2.F (B2) — sin familia explícita: caer en la familia "Varios <cat>"
  // (kind='varios') para que el compuesto aparezca en cómputo. Coherente con
  // createManualSimpleItem. Antes quedaba family_id=null → "sin familia" → no
  // se listaba en el cómputo.
  if (!family_id) {
    const { data: varios } = await supabase
      .from('catalog_families')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .eq('kind', 'varios')
      .maybeSingle();
    family_id = varios?.id ?? null;
  }

  // Resolver subcategory_id desde la familia, o la primera subcat de la categoría.
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    const { data: anySub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = anySub?.id ?? null;
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría' };

  const { data: composite, error: insErr } = await supabase
    .from('catalog_items')
    .insert({
      organization_id: orgId,
      category_id,
      subcategory_id,
      family_id,
      designation,
      unit_id,
      cost_type: 'material',
      status: 'sin_precio',
      kind: 'composite',
    })
    .select('id')
    .single();

  if (insErr || !composite) return { error: insErr?.message ?? 'No se pudo crear el compuesto' };

  // Receta vacía default 'Default' (el trigger auto_default_first_recipe la marca como is_default).
  const { error: recErr } = await supabase
    .from('catalog_item_recipes')
    .insert({
      organization_id: orgId,
      composite_item_id: composite.id,
      name: 'Default',
      state: 'borrador',
    });
  if (recErr) return { error: `Compuesto creado pero falló la receta inicial: ${recErr.message}` };

  revalidatePath(REVALIDATE_ROOT);
  return { success: true, compositeId: composite.id };
}

/** Actualiza designación / unidad del compuesto. */
export async function updateCompositeItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const id = (formData.get('id') as string)?.trim();
  if (!id) return { error: 'Falta id' };
  const designation = (formData.get('designation') as string)?.trim();
  const unit_id     = (formData.get('unit_id') as string)?.trim() || null;

  const patch: Record<string, unknown> = {};
  if (designation) patch.designation = designation;
  patch.unit_id = unit_id;

  const { error } = await supabase
    .from('catalog_items')
    .update(patch)
    .eq('id', id)
    .eq('organization_id', orgId)
    .eq('kind', 'composite');

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE_ROOT);
  revalidatePath(`${REVALIDATE_ROOT}/${id}`);
  return { success: true };
}

// ── Recetas (catalog_item_recipes) ──────────────────────────────────────────

export async function createRecipe(compositeId: string, name: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const trimmed = name.trim();
  if (!trimmed) return { error: 'Nombre obligatorio' };

  const { data, error } = await supabase
    .from('catalog_item_recipes')
    .insert({
      organization_id: orgId,
      composite_item_id: compositeId,
      name: trimmed,
      state: 'borrador',
    })
    .select('id')
    .single();
  if (error) return { error: error.code === '23505' ? 'Ya existe una composición con ese nombre' : error.message };

  revalidatePath(`${REVALIDATE_ROOT}/${compositeId}`);
  return { success: true, recipeId: data!.id };
}

export async function renameRecipe(recipeId: string, name: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const trimmed = name.trim();
  if (!trimmed) return { error: 'Nombre obligatorio' };

  const { data, error } = await supabase
    .from('catalog_item_recipes')
    .update({ name: trimmed })
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .select('composite_item_id')
    .single();
  if (error) return { error: error.code === '23505' ? 'Ya existe una composición con ese nombre' : error.message };

  revalidatePath(`${REVALIDATE_ROOT}/${data!.composite_item_id}`);
  return { success: true };
}

export async function setDefaultRecipe(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  // Buscar el compuesto.
  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Composición no encontrada' };

  // Quitar default actual + setear nueva. Dos UPDATEs porque el partial unique
  // se evalúa al final de cada statement (no del trasaction).
  const { error: e1 } = await supabase
    .from('catalog_item_recipes')
    .update({ is_default: false })
    .eq('composite_item_id', rec.composite_item_id)
    .eq('organization_id', orgId);
  if (e1) return { error: e1.message };

  const { error: e2 } = await supabase
    .from('catalog_item_recipes')
    .update({ is_default: true })
    .eq('id', recipeId)
    .eq('organization_id', orgId);
  if (e2) return { error: e2.message };

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  return { success: true };
}

/**
 * Crea una receta nueva en el mismo compuesto que la receta origen, copiando
 * todos sus componentes (cantidad, brand_text, brand_locked, notes,
 * display_order). La receta nueva arranca en 'borrador' y NO es default.
 * La receta origen no se toca. Si falla la copia de componentes, se
 * rollbackea la receta nueva.
 */
export async function replicateRecipe(sourceRecipeId: string, newName: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const trimmed = newName.trim();
  if (!trimmed) return { error: 'Nombre obligatorio' };

  const { data: source } = await supabase
    .from('catalog_item_recipes')
    .select('id, composite_item_id')
    .eq('id', sourceRecipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!source) return { error: 'Composición origen no encontrada' };

  const { data: newRec, error: e1 } = await supabase
    .from('catalog_item_recipes')
    .insert({
      organization_id: orgId,
      composite_item_id: source.composite_item_id,
      name: trimmed,
      state: 'borrador',
    })
    .select('id')
    .single();
  if (e1 || !newRec) {
    return { error: e1?.code === '23505'
      ? 'Ya existe una receta con ese nombre'
      : (e1?.message ?? 'No se pudo crear la composición') };
  }

  const { data: srcComps } = await supabase
    .from('catalog_item_components')
    .select('component_item_id, quantity, brand_text, brand_locked, notes, display_order')
    .eq('recipe_id', sourceRecipeId)
    .eq('organization_id', orgId)
    .order('display_order');

  if (srcComps && srcComps.length > 0) {
    const newRows = srcComps.map((c) => ({
      organization_id: orgId,
      recipe_id: newRec.id,
      component_item_id: c.component_item_id,
      quantity: c.quantity,
      brand_text: c.brand_text,
      brand_locked: c.brand_locked,
      supplier_locked: false,
      supplier_id: null,
      notes: c.notes,
      display_order: c.display_order,
    }));
    const { error: e2 } = await supabase
      .from('catalog_item_components')
      .insert(newRows);
    if (e2) {
      // Rollback manual: borrar receta nueva.
      await supabase
        .from('catalog_item_recipes')
        .delete()
        .eq('id', newRec.id)
        .eq('organization_id', orgId);
      return { error: `No se pudieron copiar los componentes: ${e2.message}` };
    }
  }

  revalidatePath(`${REVALIDATE_ROOT}/${source.composite_item_id}`);
  return { success: true, recipeId: newRec.id };
}

/**
 * Fase 2.B — devuelve el uso actual de una receta en revisiones existentes.
 * Cada entry: { projectId, projectName, revisionId, revisionLabel,
 * revisionStatus, itemCount }. Vacío = receta segura de borrar.
 *
 * Fase 2.D: las revisiones 'enviada_cliente' / 'aceptada_cliente' se excluyen
 * del conteo — tienen snapshot congelado en catalog_recipe_snapshots y no
 * dependen de la receta viva, así que no bloquean su borrado.
 */
export async function getRecipeUsage(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  type ItemRow = {
    id: string;
    typology_id: string;
    budget_typologies: {
      level_id: string;
      budget_levels: {
        revision_id: string;
        budget_revisions: unknown;
      } | unknown[] | null;
    } | unknown[] | null;
  };

  // Anidamiento: budget_items → typology → level → revision → project.
  const { data, error } = await supabase
    .from('budget_items')
    .select(`
      id,
      typology_id,
      budget_typologies!inner(
        level_id,
        budget_levels!inner(
          revision_id,
          budget_revisions!inner(
            id, revision_number, name, status, project_id,
            projects!inner(id, name)
          )
        )
      )
    `)
    .eq('organization_id', orgId)
    .eq('recipe_id', recipeId);

  if (error) return { error: error.message };

  // Agrupar por revisión y contar items.
  type UsageEntry = {
    projectId: string;
    projectName: string;
    revisionId: string;
    revisionLabel: string;
    revisionStatus: string;
    itemCount: number;
  };
  const byRevision = new Map<string, UsageEntry>();

  for (const r of (data ?? []) as unknown as ItemRow[]) {
    const t = Array.isArray(r.budget_typologies)
      ? (r.budget_typologies[0] as ItemRow['budget_typologies'])
      : r.budget_typologies;
    if (!t || Array.isArray(t)) continue;
    const lvl = Array.isArray(t.budget_levels)
      ? (t.budget_levels[0] as typeof t.budget_levels)
      : t.budget_levels;
    if (!lvl || Array.isArray(lvl)) continue;
    const lvlObj = lvl as { revision_id: string; budget_revisions: unknown };
    const rev = Array.isArray(lvlObj.budget_revisions)
      ? lvlObj.budget_revisions[0]
      : lvlObj.budget_revisions;
    if (!rev) continue;
    const r2 = rev as {
      id: string; revision_number: number; name: string | null; status: string; project_id: string;
      projects: { id: string; name: string } | { id: string; name: string }[] | null;
    };
    const proj = Array.isArray(r2.projects) ? r2.projects[0] : r2.projects;
    if (!proj) continue;

    // Fase 2.D — excluir revisiones enviadas/aceptadas: ya tienen snapshot
    // congelado y no dependen del catálogo vivo, así que la receta puede
    // borrarse aunque figure en ellas.
    if (r2.status === 'enviada_cliente' || r2.status === 'aceptada_cliente') continue;

    const existing = byRevision.get(r2.id);
    if (existing) {
      existing.itemCount += 1;
    } else {
      byRevision.set(r2.id, {
        projectId: proj.id,
        projectName: proj.name,
        revisionId: r2.id,
        revisionLabel: r2.name ?? `Rev ${String(r2.revision_number).padStart(2, '0')}`,
        revisionStatus: r2.status,
        itemCount: 1,
      });
    }
  }

  return { success: true, usage: Array.from(byRevision.values()) };
}

export async function deleteRecipe(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id, is_default')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Composición no encontrada' };

  if (rec.is_default) {
    // Verificar que hay otra receta para promover.
    const { data: others } = await supabase
      .from('catalog_item_recipes')
      .select('id')
      .eq('composite_item_id', rec.composite_item_id)
      .eq('organization_id', orgId)
      .neq('id', recipeId)
      .limit(1);
    if (!others || others.length === 0) {
      return { error: 'No se puede borrar la única composición del compuesto. Borrá el compuesto entero o creá otra composición primero.' };
    }
    // Promover la primera.
    await supabase
      .from('catalog_item_recipes')
      .update({ is_default: true })
      .eq('id', others[0].id)
      .eq('organization_id', orgId);
  }

  const { error } = await supabase
    .from('catalog_item_recipes')
    .delete()
    .eq('id', recipeId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  return { success: true };
}

export async function transitionRecipeState(recipeId: string, toState: RecipeState) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  // Transición manual: borrador ↔ pendiente. 'listo' lo setea el trigger
  // automático al cargar todos los precios. Si el usuario fuerza 'listo'
  // sin precios, recompute lo va a bajar a 'pendiente' al primer cambio.
  if (toState === 'listo') {
    return { error: "No se puede forzar 'listo': el sistema lo ajusta automáticamente cuando todos los componentes tienen precio." };
  }

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id, state')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Composición no encontrada' };

  if (toState === 'pendiente') {
    // Requiere al menos un componente.
    const { count } = await supabase
      .from('catalog_item_components')
      .select('id', { count: 'exact', head: true })
      .eq('recipe_id', recipeId);
    if (!count || count === 0) {
      return { error: 'La composición no tiene componentes; agregá al menos uno antes de enviarla.' };
    }
  }

  const { error } = await supabase
    .from('catalog_item_recipes')
    .update({ state: toState })
    .eq('id', recipeId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  // Al pasar a pendiente, el trigger recompute_recipe_state lo va a evaluar
  // (y posiblemente subir a 'listo' si ya hay precios). Le damos una vuelta
  // adicional manual por si acaso.
  if (toState === 'pendiente') {
    await supabase.rpc('recompute_recipe_state', { p_recipe_id: recipeId });
  }

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  return { success: true };
}

// ── publishCompositionForPricing (Fase 2.C) ─────────────────────────────────
// Reemplaza al simple transitionRecipeState('pendiente') detrás del botón
// "Crear y solicitar precios" del editor de composiciones.
//
// Flujo:
//   1. Valida que la composición tenga componentes y la pasa a 'pendiente'.
//   2. recompute_recipe_state (puede subirla a 'listo' si ya hay precios).
//   3. compute_recipe_unit_price para saber qué componentes NO tienen oficial.
//   4. Si is_ready (todos oficial) → publicada, NO se crea solicitud.
//   5. Idempotencia: si ya hay una solicitud de composición abierta para esta
//      receta, no se crea otra.
//   6. Crea price_review_request (request_type='composition') + un
//      price_request_item por cada componente con price_state != 'oficial'.
//
// Devuelve un resultado discriminado para que la UI muestre el mensaje justo:
//   { success, published, requested, message }
type ComponentResolvedJson = {
  component_item_id: string;
  designation: string;
  brand_locked: boolean;
  brand_text: string | null;
  supplier_locked: boolean;
  supplier_id: string | null;
  unit_price_ars: number | null;
  price_state: 'oficial' | 'manual' | 'proyectado' | 'sugerido' | 'sin_precio';
};

export async function publishCompositionForPricing(recipeId: string, note?: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, user, orgId } = auth;

  // 1. Cargar receta + validar componentes.
  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('id, composite_item_id, state')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Composición no encontrada' };

  const { count: compCount } = await supabase
    .from('catalog_item_components')
    .select('id', { count: 'exact', head: true })
    .eq('recipe_id', recipeId);
  if (!compCount || compCount === 0) {
    return { error: 'La composición no tiene componentes; agregá al menos uno antes de publicarla.' };
  }

  // 2. Pasar a pendiente + recompute (puede subir a listo si ya hay precios).
  if (rec.state === 'borrador') {
    const { error: stErr } = await supabase
      .from('catalog_item_recipes')
      .update({ state: 'pendiente' })
      .eq('id', recipeId)
      .eq('organization_id', orgId);
    if (stErr) return { error: stErr.message };
  }
  await supabase.rpc('recompute_recipe_state', { p_recipe_id: recipeId });

  // Fase 2.D — al publicar, los cambios quedan "avisados": apagamos el flag
  // de tracking en todos los componentes para que el banner no aparezca
  // inmediatamente después de publicar.
  await supabase
    .from('catalog_item_components')
    .update({ has_unsent_changes: false })
    .eq('recipe_id', recipeId)
    .eq('organization_id', orgId);

  // 3. Resolver precios de los componentes.
  const { data: pr } = await supabase.rpc('compute_recipe_unit_price', {
    p_recipe_id: recipeId,
  });
  const row = (Array.isArray(pr) ? pr[0] : pr) as
    | { components_resolved?: unknown; is_ready?: boolean }
    | null;
  const resolved = (Array.isArray(row?.components_resolved)
    ? row!.components_resolved
    : []) as ComponentResolvedJson[];
  const isReady = !!row?.is_ready;

  // 4. Todo oficial → publicada, sin solicitud.
  if (isReady) {
    revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
    revalidatePath('/dashboard/compras-a');
    return {
      success: true as const,
      published: true as const,
      requested: false as const,
      message: 'Composición publicada, no requiere precios pendientes.',
    };
  }

  // 5. Idempotencia: solicitud de composición ya abierta para esta receta.
  const { data: existing } = await supabase
    .from('price_review_requests')
    .select('id')
    .eq('organization_id', orgId)
    .eq('recipe_id', recipeId)
    .eq('request_type', 'composition')
    .in('status', ['open', 'in_progress'])
    .limit(1)
    .maybeSingle();
  if (existing) {
    revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
    return {
      success: true as const,
      published: true as const,
      requested: false as const,
      message: 'Ya hay una solicitud de precios abierta para esta composición.',
    };
  }

  // 6. Componentes a solicitar: los que no están en oficial.
  const pending = resolved.filter((c) => c.price_state !== 'oficial');
  if (pending.length === 0) {
    // Defensa: is_ready=false pero ningún componente pendiente (no debería
    // pasar). Tratamos como publicada sin solicitud.
    revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
    return {
      success: true as const,
      published: true as const,
      requested: false as const,
      message: 'Composición publicada, no requiere precios pendientes.',
    };
  }

  // Metadata de catálogo de los componentes pendientes (categoría / familia /
  // unidad) para los snapshots del request_item.
  const itemIds = Array.from(new Set(pending.map((c) => c.component_item_id)));
  const { data: itemsMeta } = await supabase
    .from('catalog_items')
    .select('id, category_id, family_id, unit_id')
    .eq('organization_id', orgId)
    .in('id', itemIds);
  const metaById = new Map(
    (itemsMeta ?? []).map((m) => [m.id as string, m]),
  );

  const catIds = Array.from(new Set((itemsMeta ?? []).map((m) => m.category_id).filter(Boolean))) as string[];
  const famIds = Array.from(new Set((itemsMeta ?? []).map((m) => m.family_id).filter(Boolean))) as string[];
  const unitIds = Array.from(new Set((itemsMeta ?? []).map((m) => m.unit_id).filter(Boolean))) as string[];

  const [{ data: cats }, { data: fams }, { data: unitsRows }] = await Promise.all([
    catIds.length
      ? supabase.from('catalog_categories').select('id, name').in('id', catIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    famIds.length
      ? supabase.from('catalog_families').select('id, name').in('id', famIds)
      : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    unitIds.length
      ? supabase.from('catalog_units').select('id, symbol').in('id', unitIds)
      : Promise.resolve({ data: [] as { id: string; symbol: string }[] }),
  ]);
  const catName = new Map((cats ?? []).map((c) => [c.id as string, c.name as string]));
  const famName = new Map((fams ?? []).map((f) => [f.id as string, f.name as string]));
  const unitSym = new Map((unitsRows ?? []).map((u) => [u.id as string, u.symbol as string]));

  // 7. Crear cabecera de solicitud de composición.
  const { data: reqRow, error: reqErr } = await supabase
    .from('price_review_requests')
    .insert({
      organization_id: orgId,
      request_type: 'composition',
      recipe_id: recipeId,
      revision_id: null,
      project_id: null,
      requested_by: user.id,
      status: 'open',
      note: note?.trim() || null,
      target_date: null,
    })
    .select('id')
    .single();
  if (reqErr || !reqRow) {
    return { error: reqErr?.message ?? 'No se pudo crear la solicitud de composición' };
  }

  // 8. Crear los items pendientes.
  // brand_snapshot: solo si la marca está lockeada (así el trigger 029 exige
  // match exacto). Si no está lockeada, vacío → cualquier oficial cierra.
  const itemsToInsert = pending.map((c) => {
    const meta = metaById.get(c.component_item_id);
    const stateToSource: Record<ComponentResolvedJson['price_state'], string> = {
      oficial: 'oficial',
      manual: 'manual_ot',
      proyectado: 'proyectado',
      sugerido: 'sugerido',
      sin_precio: 'sin_precio',
    };
    return {
      organization_id: orgId,
      request_id: reqRow.id,
      catalog_item_id: c.component_item_id,
      budget_item_id: null,
      designation_snapshot: c.designation,
      category_name_snapshot: meta?.category_id ? (catName.get(meta.category_id) ?? null) : null,
      family_code_snapshot: meta?.family_id ? (famName.get(meta.family_id) ?? null) : null,
      unit_symbol_snapshot: meta?.unit_id ? (unitSym.get(meta.unit_id) ?? null) : null,
      brand_snapshot: c.brand_locked ? (c.brand_text ?? null) : null,
      brand_locked_snapshot: c.brand_locked,
      supplier_locked_snapshot: c.supplier_locked,
      current_source: stateToSource[c.price_state],
      current_price_ars: c.unit_price_ars,
      status: 'open',
    };
  });
  const { error: itemsErr } = await supabase
    .from('price_request_items')
    .insert(itemsToInsert);
  if (itemsErr) {
    // Rollback de la cabecera para no dejar una solicitud vacía.
    await supabase.from('price_review_requests').delete().eq('id', reqRow.id);
    return { error: `No se pudieron crear los items de la solicitud: ${itemsErr.message}` };
  }

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  revalidatePath('/dashboard/compras-a');
  return {
    success: true as const,
    published: true as const,
    requested: true as const,
    requestId: reqRow.id as string,
    pendingCount: pending.length,
    message: `Composición enviada a Compras: ${pending.length} componente${pending.length === 1 ? '' : 's'} sin precio.`,
  };
}

// ── supersedeRevisionRequestsForRecipe (Fase 2.D.3 — B) ─────────────────────
// Cuando OT edita la composición de un compuesto que está en solicitudes de
// REVISIÓN abiertas (type='revision'), propaga el cambio a sus request_items de
// componentes: cancela los que se dieron de baja, supersedea los que cambiaron
// estructuralmente y suma los nuevos. Sólo hojas simples (las que viven como
// request_item en el árbol de revisión). Reusa el modelo superseded/cancelled
// de 2.D — no toca el schema.
type ChangedComponent = {
  id: string;
  component_item_id: string;
  brand_locked: boolean;
  brand_text: string | null;
  supplier_locked: boolean;
  supplier_id: string | null;
  pending_delete: boolean;
  has_unsent_changes: boolean;
};

async function supersedeRevisionRequestsForRecipe(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  recipeId: string,
  changed: ChangedComponent[],
  now: string,
  reason: string | null,
): Promise<void> {
  if (changed.length === 0) return;

  // Fase 2.D.4 — propagación transitiva: un compuesto es UNO solo viva donde
  // viva. El conjunto de recetas afectadas = la editada + todas las que la
  // contienen directa o transitivamente (mig 042, CTE recursiva hacia arriba,
  // cap 5). Así el supersede alcanza solicitudes cuyo budget_item pinnea un
  // compuesto raíz que contiene al anidado editado, no sólo las que pinnean la
  // receta editada directamente.
  const { data: depData, error: depErr } = await supabase
    .rpc('recipes_dependent_on', { p_recipe_id: recipeId });
  const dependentIds = (!depErr && Array.isArray(depData) && depData.length > 0)
    ? (depData as string[])
    : [recipeId]; // defensa: sin RPC, comportamiento directo de un solo nivel.

  // budget_items que pinnean cualquiera de las recetas afectadas (compuestos en
  // revisiones). Guardamos su recipe_id para distinguir raíz/anidado en el motivo.
  const { data: bis } = await supabase
    .from('budget_items')
    .select('id, recipe_id')
    .eq('organization_id', orgId)
    .in('recipe_id', dependentIds);
  const biIds = (bis ?? []).map((b) => b.id as string);
  if (biIds.length === 0) return;
  const recipeByBudgetItem = new Map<string, string>(
    (bis ?? []).map((b) => [b.id as string, b.recipe_id as string]),
  );

  // Nombre del compuesto por receta afectada (para el motivo "anidado dentro de…").
  const { data: depRecipes } = await supabase
    .from('catalog_item_recipes')
    .select('id, composite_item_id')
    .in('id', dependentIds)
    .eq('organization_id', orgId);
  const compositeIds = Array.from(new Set((depRecipes ?? []).map((r) => r.composite_item_id as string)));
  const { data: compositeRows } = compositeIds.length
    ? await supabase.from('catalog_items').select('id, designation').in('id', compositeIds)
    : { data: [] as Array<{ id: string; designation: string }> };
  const designationByComposite = new Map(
    (compositeRows ?? []).map((c) => [c.id as string, c.designation as string]),
  );
  const compositeNameByRecipe = new Map<string, string>(
    (depRecipes ?? []).map((r) => [
      r.id as string,
      designationByComposite.get(r.composite_item_id as string) ?? '—',
    ]),
  );
  const editedCompositeName = compositeNameByRecipe.get(recipeId) ?? '—';

  // Motivo por target: si el budget_item pinnea la receta editada → motivo crudo
  // de OT (compat). Si pinnea un compuesto raíz que la contiene (anidado) →
  // se antepone el contexto de anidación para que Compras sepa QUÉ se modificó.
  const reasonForTarget = (budgetItemRecipeId: string): string | null => {
    if (budgetItemRecipeId === recipeId) return reason;
    const parentName = compositeNameByRecipe.get(budgetItemRecipeId) ?? '—';
    const note = `Compuesto «${editedCompositeName}» (anidado en «${parentName}») modificado por OT`;
    return reason ? `${note}. ${reason}` : note;
  };

  // request_items abiertos de type='revision' para esos budget_items.
  const { data: revItems } = await supabase
    .from('price_request_items')
    .select('id, request_id, budget_item_id, catalog_item_id, superseded_at, cancelled_at, price_review_requests!inner(request_type, status)')
    .in('budget_item_id', biIds)
    .eq('organization_id', orgId)
    .eq('status', 'open')
    .eq('price_review_requests.request_type', 'revision')
    .in('price_review_requests.status', ['open', 'in_progress']);
  const live = (revItems ?? []).filter(
    (it: { superseded_at: string | null; cancelled_at: string | null }) =>
      !it.superseded_at && !it.cancelled_at,
  ) as Array<{ id: string; request_id: string; budget_item_id: string; catalog_item_id: string }>;
  if (live.length === 0) return;

  // kind + designación de los componentes cambiados (sólo simples se tratan como hoja).
  const compIds = Array.from(new Set(changed.map((c) => c.component_item_id)));
  const { data: meta } = await supabase
    .from('catalog_items')
    .select('id, kind, designation')
    .in('id', compIds);
  const metaById = new Map(
    (meta ?? []).map((m) => [m.id as string, m as { id: string; kind: string; designation: string }]),
  );

  // Index de items vivos + targets (request_id, budget_item_id) activos.
  const liveByKey = new Map<string, string>(); // `${req}|${bi}|${catalog}` → itemId
  const targets = new Map<string, { requestId: string; budgetItemId: string; budgetItemRecipeId: string }>();
  for (const it of live) {
    liveByKey.set(`${it.request_id}|${it.budget_item_id}|${it.catalog_item_id}`, it.id);
    targets.set(`${it.request_id}|${it.budget_item_id}`, {
      requestId: it.request_id, budgetItemId: it.budget_item_id,
      budgetItemRecipeId: recipeByBudgetItem.get(it.budget_item_id) ?? recipeId,
    });
  }

  const touchedRequests = new Set<string>();

  for (const c of changed) {
    const m = metaById.get(c.component_item_id);
    const isSimple = m?.kind !== 'composite';
    for (const t of targets.values()) {
      const existingId = liveByKey.get(`${t.requestId}|${t.budgetItemId}|${c.component_item_id}`);
      const targetReason = reasonForTarget(t.budgetItemRecipeId);

      if (c.pending_delete) {
        if (existingId) {
          await supabase
            .from('price_request_items')
            .update({ cancelled_at: now, change_reason: targetReason, status: 'cancelled' })
            .eq('id', existingId)
            .eq('organization_id', orgId);
          touchedRequests.add(t.requestId);
        }
        continue;
      }

      if (!isSimple) continue; // sólo hojas simples se agregan/superseden en el árbol

      const { data: newItem } = await supabase
        .from('price_request_items')
        .insert({
          organization_id: orgId,
          request_id: t.requestId,
          catalog_item_id: c.component_item_id,
          budget_item_id: t.budgetItemId,
          designation_snapshot: m?.designation ?? '—',
          brand_snapshot: c.brand_locked ? (c.brand_text ?? null) : null,
          brand_locked_snapshot: c.brand_locked,
          supplier_locked_snapshot: c.supplier_locked,
          current_source: 'sin_precio',
          change_reason: targetReason,
          status: 'open',
        })
        .select('id')
        .single();
      if (existingId && newItem) {
        await supabase
          .from('price_request_items')
          .update({ superseded_at: now, superseded_by: newItem.id })
          .eq('id', existingId)
          .eq('organization_id', orgId);
      }
      if (newItem) touchedRequests.add(t.requestId);
    }
  }

  // Re-rollup de las cabeceras tocadas (open ↔ in_progress según items vivos).
  // Reusa refreshPriceRequestStatus vía recálculo manual liviano.
  for (const rid of touchedRequests) {
    const { data: its } = await supabase
      .from('price_request_items')
      .select('status, superseded_at, cancelled_at')
      .eq('request_id', rid)
      .eq('organization_id', orgId);
    const liveIts = (its ?? []).filter((i) => !i.superseded_at && !i.cancelled_at);
    const open = liveIts.filter((i) => i.status === 'open').length;
    const resolved = liveIts.filter((i) => i.status === 'resolved').length;
    const next = open > 0 ? (resolved > 0 ? 'in_progress' : 'open') : (resolved > 0 ? 'resolved' : 'open');
    await supabase
      .from('price_review_requests')
      .update({ status: next, resolved_at: next === 'resolved' ? now : null })
      .eq('id', rid)
      .eq('organization_id', orgId);
  }
}

// ── notifyCompositionUpdate (Fase 2.D) ──────────────────────────────────────
// "Avisar actualización": OT revisó una composición ya enviada a Compras y
// quiere comunicar los cambios estructurales (marca/lock/alta/baja de
// componentes). Supersede/cancela los price_request_items afectados y crea
// los nuevos.
//
// Reglas:
//  · Sin request activo → delega en publishCompositionForPricing (crea uno
//    nuevo si hay componentes sin oficial; si no, mensaje neutral).
//  · Con request activo, por cada componente con has_unsent_changes:
//     - pending_delete → cancela el item del request (cancelled_at) y borra
//       la fila del componente.
//     - tenía item activo → supersede el viejo (superseded_at + superseded_by)
//       y crea uno nuevo con los datos actuales.
//     - sin item (componente nuevo) → crea item nuevo.
//  · Apaga has_unsent_changes en todos los componentes.
//  · Idempotente: sin cambios → mensaje neutral, no toca nada.
export async function notifyCompositionUpdate(recipeId: string, motivo?: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('id, composite_item_id, state')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Composición no encontrada' };

  // Componentes con cambios sin avisar (capturados antes de cualquier mutación).
  const { data: comps } = await supabase
    .from('catalog_item_components')
    .select('id, component_item_id, brand_locked, brand_text, supplier_locked, supplier_id, pending_delete, has_unsent_changes')
    .eq('recipe_id', recipeId)
    .eq('organization_id', orgId);
  const changed = (comps ?? []).filter((c) => c.has_unsent_changes);

  const now = new Date().toISOString();
  const reason = motivo?.trim() || null;

  // B (Fase 2.D.3) — propagar supersede a solicitudes de REVISIÓN abiertas que
  // incluyan componentes de este compuesto. Independiente del request de
  // composición; reusa el modelo superseded/cancelled de 2.D.
  await supersedeRevisionRequestsForRecipe(supabase, orgId, recipeId, changed, now, reason);

  // ¿Solicitud de composición activa?
  const { data: req } = await supabase
    .from('price_review_requests')
    .select('id')
    .eq('organization_id', orgId)
    .eq('recipe_id', recipeId)
    .eq('request_type', 'composition')
    .in('status', ['open', 'in_progress'])
    .limit(1)
    .maybeSingle();

  // Sin request de composición → comportarse como publish (crea uno si hace
  // falta; resetea has_unsent_changes). El supersede de revisión ya corrió.
  if (!req) {
    return await publishCompositionForPricing(recipeId, motivo);
  }

  if (changed.length === 0) {
    return { success: true as const, message: 'Sin cambios pendientes para avisar.' };
  }

  // Items vivos del request por catalog_item_id (no superseded ni cancelled).
  const { data: reqItems } = await supabase
    .from('price_request_items')
    .select('id, catalog_item_id, superseded_at, cancelled_at')
    .eq('request_id', req.id)
    .eq('organization_id', orgId);
  const activeItemByCatalog = new Map<string, string>();
  for (const it of reqItems ?? []) {
    if (it.superseded_at || it.cancelled_at || !it.catalog_item_id) continue;
    activeItemByCatalog.set(it.catalog_item_id as string, it.id as string);
  }

  // Metadata de catálogo de los componentes que crean item (no los borrados).
  const addIds = Array.from(new Set(changed.filter((c) => !c.pending_delete).map((c) => c.component_item_id)));
  const { data: itemsMeta } = addIds.length
    ? await supabase.from('catalog_items').select('id, designation, category_id, family_id, unit_id').in('id', addIds)
    : { data: [] as Array<{ id: string; designation: string; category_id: string; family_id: string | null; unit_id: string | null }> };
  const metaById = new Map((itemsMeta ?? []).map((m) => [m.id as string, m]));
  const catIds = Array.from(new Set((itemsMeta ?? []).map((m) => m.category_id).filter(Boolean))) as string[];
  const famIds = Array.from(new Set((itemsMeta ?? []).map((m) => m.family_id).filter(Boolean))) as string[];
  const unitIds = Array.from(new Set((itemsMeta ?? []).map((m) => m.unit_id).filter(Boolean))) as string[];
  const [{ data: cats }, { data: fams }, { data: unitsRows }] = await Promise.all([
    catIds.length ? supabase.from('catalog_categories').select('id, name').in('id', catIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    famIds.length ? supabase.from('catalog_families').select('id, name').in('id', famIds) : Promise.resolve({ data: [] as { id: string; name: string }[] }),
    unitIds.length ? supabase.from('catalog_units').select('id, symbol').in('id', unitIds) : Promise.resolve({ data: [] as { id: string; symbol: string }[] }),
  ]);
  const catName = new Map((cats ?? []).map((c) => [c.id as string, c.name as string]));
  const famName = new Map((fams ?? []).map((f) => [f.id as string, f.name as string]));
  const unitSym = new Map((unitsRows ?? []).map((u) => [u.id as string, u.symbol as string]));

  for (const c of changed) {
    const existingItemId = activeItemByCatalog.get(c.component_item_id);

    // Baja de componente: cancelar item del request (si había) + borrar fila.
    if (c.pending_delete) {
      if (existingItemId) {
        await supabase
          .from('price_request_items')
          .update({ cancelled_at: now, change_reason: reason, status: 'cancelled' })
          .eq('id', existingItemId)
          .eq('organization_id', orgId);
      }
      await supabase
        .from('catalog_item_components')
        .delete()
        .eq('id', c.id)
        .eq('organization_id', orgId);
      continue;
    }

    // Alta o cambio estructural: crear item nuevo con datos actuales.
    const meta = metaById.get(c.component_item_id);
    const { data: newItem, error: insErr } = await supabase
      .from('price_request_items')
      .insert({
        organization_id: orgId,
        request_id: req.id,
        catalog_item_id: c.component_item_id,
        budget_item_id: null,
        designation_snapshot: meta?.designation ?? '—',
        category_name_snapshot: meta?.category_id ? (catName.get(meta.category_id) ?? null) : null,
        family_code_snapshot: meta?.family_id ? (famName.get(meta.family_id) ?? null) : null,
        unit_symbol_snapshot: meta?.unit_id ? (unitSym.get(meta.unit_id) ?? null) : null,
        brand_snapshot: c.brand_locked ? (c.brand_text ?? null) : null,
        brand_locked_snapshot: c.brand_locked,
        supplier_locked_snapshot: c.supplier_locked,
        current_source: 'sin_precio',
        change_reason: reason,
        status: 'open',
      })
      .select('id')
      .single();
    if (insErr || !newItem) {
      return { error: `No se pudo crear el item de revisión: ${insErr?.message ?? 'desconocido'}` };
    }
    // Supersede el viejo (si había), apuntando al nuevo.
    if (existingItemId) {
      await supabase
        .from('price_request_items')
        .update({ superseded_at: now, superseded_by: newItem.id })
        .eq('id', existingItemId)
        .eq('organization_id', orgId);
    }
  }

  // Apagar el flag en todos los componentes de la receta.
  await supabase
    .from('catalog_item_components')
    .update({ has_unsent_changes: false })
    .eq('recipe_id', recipeId)
    .eq('organization_id', orgId);

  // Re-evaluar estado de la receta (los cambios pueden haberla bajado a pendiente).
  await supabase.rpc('recompute_recipe_state', { p_recipe_id: recipeId });

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  revalidatePath('/dashboard/compras-a');
  return { success: true as const, message: 'Cambios avisados a Compras.' };
}

// ── Componentes (catalog_item_components) ──────────────────────────────────

export async function addComponent(
  recipeId: string,
  componentItemId: string,
  quantity: number,
) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { error: 'Cantidad debe ser > 0' };
  }

  // display_order = max + 1 dentro de la receta.
  const { data: last } = await supabase
    .from('catalog_item_components')
    .select('display_order')
    .eq('recipe_id', recipeId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await supabase
    .from('catalog_item_components')
    .insert({
      organization_id: orgId,
      recipe_id: recipeId,
      component_item_id: componentItemId,
      quantity,
      brand_locked: false,
      supplier_locked: false,
      display_order: (last?.display_order ?? -1) + 1,
    })
    .select('id, recipe_id')
    .single();

  if (error) return { error: error.message };

  // Buscar composite para revalidate path.
  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', data!.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true, componentId: data!.id };
}

type ComponentPatch = {
  quantity?: number;
  brand_locked?: boolean;
  brand_text?: string | null;
  supplier_locked?: boolean;
  supplier_id?: string | null;
  notes?: string | null;
  display_order?: number;
};

export async function updateComponent(componentId: string, patch: ComponentPatch) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  if (patch.quantity != null && (!Number.isFinite(patch.quantity) || patch.quantity <= 0)) {
    return { error: 'Cantidad debe ser > 0' };
  }

  const { data, error } = await supabase
    .from('catalog_item_components')
    .update(patch)
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .select('recipe_id')
    .single();
  if (error) return { error: error.message };

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', data!.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true };
}

export async function removeComponent(componentId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  // Buscar recipe + composite para revalidate.
  const { data: cmp } = await supabase
    .from('catalog_item_components')
    .select('recipe_id')
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!cmp) return { error: 'Componente no encontrado' };

  // Fase 2.D — soft-delete si hay una solicitud de composición activa: no se
  // borra la fila todavía, se marca pending_delete (el trigger prende
  // has_unsent_changes). notifyCompositionUpdate cancela el price_request_item
  // y recién ahí borra la fila. Sin request activo → hard-delete (como antes).
  const { data: req } = await supabase
    .from('price_review_requests')
    .select('id')
    .eq('organization_id', orgId)
    .eq('recipe_id', cmp.recipe_id)
    .eq('request_type', 'composition')
    .in('status', ['open', 'in_progress'])
    .limit(1)
    .maybeSingle();

  if (req) {
    const { error } = await supabase
      .from('catalog_item_components')
      .update({ pending_delete: true })
      .eq('id', componentId)
      .eq('organization_id', orgId);
    if (error) return { error: error.message };
  } else {
    const { error } = await supabase
      .from('catalog_item_components')
      .delete()
      .eq('id', componentId)
      .eq('organization_id', orgId);
    if (error) return { error: error.message };
  }

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', cmp.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true, softDeleted: !!req };
}

// Fase 2.F (B7/B1) — fija (o limpia) el supplier_price elegido para un
// componente de la receta. NULL = volver al más barato (default). El trigger
// 043/041 recalcula la receta y propaga a budget_items. Espejo OT de la acción
// homónima de Compras (misma operación; sólo cambia el path de revalidación).
export async function selectComponentPrice(componentId: string, supplierPriceId: string | null) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const { data: comp } = await supabase
    .from('catalog_item_components')
    .select('id, component_item_id, recipe_id')
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!comp) return { error: 'Componente no encontrado' };

  if (supplierPriceId) {
    const { data: sp } = await supabase
      .from('supplier_prices')
      .select('id')
      .eq('id', supplierPriceId)
      .eq('organization_id', orgId)
      .eq('catalog_item_id', comp.component_item_id)
      .eq('active', true)
      .maybeSingle();
    if (!sp) return { error: 'El precio elegido no pertenece a este componente o no está activo' };
  }

  const { error } = await supabase
    .from('catalog_item_components')
    .update({ selected_supplier_price_id: supplierPriceId })
    .eq('id', componentId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', comp.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  revalidatePath('/dashboard/compras-a');
  return { success: true };
}

// ── selectComponentRecipe (Fase 2.G — B9) ───────────────────────────────────
// Fija (o limpia) qué receta de un compuesto ANIDADO usa este componente.
// NULL = receta is_default del anidado (default). Un solo nivel: sólo elige la
// receta del componente directo. El trigger 044/041 recalcula y propaga.
export async function selectComponentRecipe(componentId: string, recipeId: string | null) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const { data: comp } = await supabase
    .from('catalog_item_components')
    .select('id, component_item_id, recipe_id')
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!comp) return { error: 'Componente no encontrado' };

  // El componente debe ser un compuesto.
  const { data: item } = await supabase
    .from('catalog_items')
    .select('id, kind')
    .eq('id', comp.component_item_id)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!item || item.kind !== 'composite') {
    return { error: 'Sólo se puede elegir receta para un componente compuesto' };
  }

  // La receta elegida debe pertenecer a ESE compuesto.
  if (recipeId) {
    const { data: rcp } = await supabase
      .from('catalog_item_recipes')
      .select('id')
      .eq('id', recipeId)
      .eq('organization_id', orgId)
      .eq('composite_item_id', comp.component_item_id)
      .maybeSingle();
    if (!rcp) return { error: 'La receta elegida no pertenece a este compuesto' };
  }

  const { error } = await supabase
    .from('catalog_item_components')
    .update({ selected_recipe_id: recipeId })
    .eq('id', componentId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', comp.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  revalidatePath('/dashboard/compras-a');
  return { success: true };
}

export async function reorderComponents(recipeId: string, orderedIds: string[]) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  for (let i = 0; i < orderedIds.length; i++) {
    await supabase
      .from('catalog_item_components')
      .update({ display_order: i })
      .eq('id', orderedIds[i])
      .eq('organization_id', orgId);
  }

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', recipeId)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true };
}

// ── Crear ítem simple manual (desde combobox de componentes) ───────────────

/**
 * Crea un catalog_item simple en la familia "Varios" de la categoría dada,
 * o en la familia especificada. Usado por el combobox de componentes cuando
 * el usuario no encuentra el ítem y quiere agregarlo.
 */
export async function createManualSimpleItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const unit_id = (formData.get('unit_id') as string)?.trim() || null;

  let family_id: string | null = (formData.get('family_id') as string)?.trim() || null;

  // Si no se pasó familia, usar la "Varios" de la categoría.
  if (!family_id) {
    const { data: varios } = await supabase
      .from('catalog_families')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .eq('kind', 'varios')
      .maybeSingle();
    family_id = varios?.id ?? null;
  }

  // Resolver subcategory_id.
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    const { data: anySub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = anySub?.id ?? null;
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría' };

  const { data, error } = await supabase
    .from('catalog_items')
    .insert({
      organization_id: orgId,
      category_id,
      subcategory_id,
      family_id,
      designation,
      unit_id,
      cost_type: 'material',
      status: 'sin_precio',
      kind: 'simple',
    })
    .select('id')
    .single();

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE_ROOT);
  return { success: true, itemId: data!.id };
}

/**
 * Actualiza un ítem simple creado manualmente desde el editor de recetas.
 * Vive en una familia kind='varios' (convención: items creados por OT desde
 * el HierarchicalComponentSelector). Permite corregir designación,
 * categoría/familia y unidad sin ir al catálogo principal.
 *
 * Restricciones:
 * - Solo aplica a catalog_items con kind='simple'.
 * - Resuelve subcategory_id automáticamente desde la nueva familia o categoría.
 */
export async function updateManualSimpleItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const id = (formData.get('id') as string)?.trim();
  if (!id) return { error: 'Falta id del ítem' };

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const family_id_raw = (formData.get('family_id') as string)?.trim();
  const family_id: string | null = family_id_raw || null;
  const unit_id   = (formData.get('unit_id') as string)?.trim() || null;

  const { data: existing } = await supabase
    .from('catalog_items')
    .select('id, kind')
    .eq('id', id)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!existing) return { error: 'Ítem no encontrado' };
  if (existing.kind !== 'simple') {
    return { error: 'Sólo se pueden editar ítems simples desde este editor' };
  }

  // Resolver subcategory_id desde family_id (o desde category_id si no hay familia).
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    const { data: anySub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = anySub?.id ?? null;
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría' };

  const { error } = await supabase
    .from('catalog_items')
    .update({
      designation,
      category_id,
      subcategory_id,
      family_id,
      unit_id,
    })
    .eq('id', id)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE_ROOT);
  return { success: true };
}

// ── Helpers de lectura (RPC compute_recipe_unit_price) ─────────────────────

export async function computeRecipePrice(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase } = auth;

  const { data, error } = await supabase.rpc('compute_recipe_unit_price', {
    p_recipe_id: recipeId,
  });
  if (error) return { error: error.message };
  // RPC retorna SETOF; data es array.
  const row = Array.isArray(data) ? data[0] : data;
  return { success: true, result: row };
}

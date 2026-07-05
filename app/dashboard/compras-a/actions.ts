'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import { REVISION_LOCKED_STATUSES } from '@/lib/constants';
import { netPriceArs, perBasePriceArs } from '@/lib/money';
import { normalizeIdentity } from '@/lib/textSearch';
import { rollupRequestStatus } from '@/lib/priceRequests';
import { findOrCreateSubcategory } from '@/lib/catalogHelpers';
import { recordWeeklyMin, getWeeklyHistory } from '@/lib/priceHistory';
import { getLiveUsdRate } from '@/lib/usdRateLive';

// La pantalla de carga/visualización de precios vive en /dashboard/compras-a/precios
// (Inicio del área es un placeholder sin datos). El revalidate apunta a la ruta
// que efectivamente renderiza los precios.
const REVALIDATE = '/dashboard/compras-a/precios';
// Layout-level revalidate para invalidar cualquier ruta de OT.
// Sirve para que cuando Compras carga oficial desde una solicitud, la próxima
// visita de OT a la revisión solicitante traiga datos frescos (precio nuevo,
// bestPrices actualizado, badge de madurez recalculado).
const REVALIDATE_OT_LAYOUT = '/dashboard/oficina-tecnica';

// Columnas del supplier_price que consume el cliente (espejo del SELECT de
// page.tsx). add/updateSupplierPrice devuelven la fila con estas columnas para
// que el cliente refleje el cambio en su estado local SIN router.refresh global.
const SUPPLIER_PRICE_COLS =
  'id, catalog_item_id, supplier_id, brand, unit_price, discount_pct, net_price, currency, usd_rate, price_date, is_min_price, notes, source, validated_at, pack_size_label, pack_quantity, pack_unit_id';
export type SupplierPriceRow = {
  id: string; catalog_item_id: string; supplier_id: string | null; brand: string | null;
  unit_price: number; discount_pct: number; net_price: number | null; currency: string;
  usd_rate: number | null; price_date: string; is_min_price: boolean; notes: string | null;
  source: string | null; validated_at: string | null; pack_size_label: string | null;
  pack_quantity: number | null; pack_unit_id: string | null;
};

// Desanida un embed de PostgREST que puede venir como objeto o como array de 1
// elemento (la cardinalidad detectada varía según el FK). Devuelve null si no hay.
function unwrapOne(v: unknown): unknown {
  return Array.isArray(v) ? (v[0] ?? null) : (v ?? null);
}

// ── pinPriceToBudgetItem ────────────────────────────────────────────────────
// Helper V1.2.1 / V2.5: propaga un supplier_price a un budget_item respetando
// LA UNIDAD del budget_item (no asume per-base siempre).
//
// Regla V2.5:
//   · Si budget_item.unit_symbol == packUnitSymbol → unit_price = netArsAbsolute
//     (precio del pack completo: la fila está en formato pack, ej. rollo100).
//   · Si no (la fila está en unidad base o en algo no-pack) → unit_price = perBaseArs.
//
// No-blocking: revisión locked / no resoluble → return false.
async function pinPriceToBudgetItem(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  budgetItemId: string,
  priceInfo: {
    id: string;
    netArsAbsolute: number;        // precio neto del pack en ARS
    perBaseArs: number;            // precio por unidad base en ARS
    packUnitSymbol: string | null; // símbolo del pack_unit (null = sin pack)
    brand: string | null;
  },
): Promise<boolean> {
  try {
    // P5/A4 — un solo nested-join (FK budget_items → typology → level → revision)
    // en lugar de 4 queries seriales por ítem. Mismo patrón de embed !inner que
    // usa getRecipeUsage en recetas/actions.ts.
    const { data: bi } = await supabase
      .from('budget_items')
      .select(`
        id, typology_id, unit_symbol, recipe_id,
        budget_typologies!inner(
          budget_levels!inner(
            budget_revisions!inner(status)
          )
        )
      `)
      .eq('id', budgetItemId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!bi?.typology_id) return false;
    // Fase 2.D.3 — guard: un budget_item compuesto (recipe_id set) NUNCA recibe
    // un supplier_price directo. Su unit_price lo resuelven los triggers de
    // recompute (039/040/041) a partir del precio vivo de la receta. Pinear el
    // precio de UN componente acá pisaría el precio del compuesto entero.
    if ((bi as { recipe_id?: string | null }).recipe_id) return false;

    // Status de la revisión desde el embed (PostgREST puede devolver objeto o
    // array según la cardinalidad detectada → desanidar defensivo).
    const typ = unwrapOne((bi as { budget_typologies?: unknown }).budget_typologies);
    const lvl = unwrapOne((typ as { budget_levels?: unknown } | null)?.budget_levels);
    const rev = unwrapOne((lvl as { budget_revisions?: unknown } | null)?.budget_revisions);
    const revStatus = (rev as { status?: string } | null)?.status ?? null;
    if (!revStatus) return false;
    if (REVISION_LOCKED_STATUSES.includes(revStatus as never)) return false;

    // V2.5 — decidir precio según unidad efectiva del budget_item.
    const biUnitNorm = ((bi as { unit_symbol: string | null }).unit_symbol ?? '')
      .trim().toLowerCase();
    const packSymNorm = (priceInfo.packUnitSymbol ?? '').trim().toLowerCase();
    const priceToUse = packSymNorm && biUnitNorm === packSymNorm
      ? priceInfo.netArsAbsolute   // fila en formato pack → precio del pack
      : priceInfo.perBaseArs;      // fila en base → per-unidad-base

    await supabase
      .from('budget_items')
      .update({
        unit_price: Math.round(priceToUse * 100) / 100,
        supplier_price_id: priceInfo.id,
        brand: priceInfo.brand,
      })
      .eq('id', budgetItemId)
      .eq('organization_id', orgId);
    return true;
  } catch (e) {
    // E6 — no tragar el error en silencio: dejar rastro en el log del server.
    console.error('[pinPriceToBudgetItem] no se pudo pinear el precio', { budgetItemId, error: e });
    return false;
  }
}

export async function createSupplier(formData: FormData) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const name    = (formData.get('name')    as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };
  const contact = (formData.get('contact') as string)?.trim() || null;

  const { error } = await supabase
    .from('suppliers')
    .insert({ organization_id: orgId, name, contact });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/**
 * Crea un ítem de catálogo dentro de la familia y categoría seleccionadas.
 * Revalida también /dashboard/catalogo para mantener consistencia.
 */
export async function createPurchaseItem(formData: FormData) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const family_id  = (formData.get('family_id')  as string)?.trim() || null;
  const unit_id    = (formData.get('unit_id')    as string)?.trim() || null;
  const cost_type  = (formData.get('cost_type')  as string)?.trim() || 'material';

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
    subcategory_id = await findOrCreateSubcategory(supabase, orgId, category_id);
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría interna' };

  const { data: createdItem, error } = await supabase.from('catalog_items').insert({
    organization_id: orgId,
    designation,
    category_id,
    subcategory_id,
    family_id,
    unit_id,
    cost_type,
    status: 'sin_precio',
  })
    .select('id, designation, category_id, family_id, unit_id, cost_type, kind')
    .single();

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  revalidatePath('/dashboard/catalogo');
  // Devolvemos la fila para que el cliente la refleje en su estado local sin
  // router.refresh global (que re-corría los 31 compuestos).
  return { success: true as const, item: createdItem as CreatedItemRow };
}

export type CreatedItemRow = {
  id: string; designation: string; category_id: string;
  family_id: string | null; unit_id: string | null;
  cost_type: string; kind: 'simple' | 'composite';
};

export async function addSupplierPrice(formData: FormData) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const catalog_item_id = (formData.get('catalog_item_id') as string)?.trim();
  if (!catalog_item_id) return { error: 'Ítem requerido' };

  // Fase 2.E (B7) — un compuesto NUNCA recibe un precio simple. Su precio sale
  // de la receta (componentes). Guard defensivo además del bloqueo de UI.
  const { data: ciKind } = await supabase
    .from('catalog_items')
    .select('kind')
    .eq('id', catalog_item_id)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (ciKind?.kind === 'composite') {
    return { error: 'Un compuesto no recibe precio simple; cargá los precios de sus componentes desde "Ver/Editar composiciones".' };
  }

  const unit_price_raw = parseFloat(formData.get('unit_price') as string);
  if (isNaN(unit_price_raw) || unit_price_raw < 0) return { error: 'Precio inválido' };

  const supplier_id  = (formData.get('supplier_id')  as string)?.trim() || null;
  const brand        = (formData.get('brand')         as string)?.trim() || null;
  const currency     = (formData.get('currency')      as string)?.trim() || 'ARS';
  const discount_pct = parseFloat(formData.get('discount_pct') as string) || 0;
  const price_date   = (formData.get('price_date')   as string)?.trim()
    || new Date().toISOString().slice(0, 10);
  const notes        = (formData.get('notes')         as string)?.trim() || null;

  // V2 base — variante comercial / formato de venta (opcional).
  //   · pack_unit_id (V2.1, mig 028): FK a catalog_units, fuente de verdad.
  //   · pack_size_label: legacy fallback (texto). Sólo se guarda si vino del form.
  //   · pack_quantity:   cantidad en unidad base por pack. Null/<=0 → 1 (sin equivalencia).
  const pack_unit_id = (formData.get('pack_unit_id') as string)?.trim() || null;
  const pack_size_label = (formData.get('pack_size_label') as string)?.trim() || null;
  const pack_quantity_raw = formData.get('pack_quantity') as string | null;
  const pack_quantity = pack_quantity_raw && pack_quantity_raw.trim() !== ''
    ? parseFloat(pack_quantity_raw.replace(',', '.'))
    : null;
  if (pack_quantity !== null && (!Number.isFinite(pack_quantity) || pack_quantity <= 0)) {
    return { error: 'Cantidad por pack inválida (debe ser > 0 o vacío)' };
  }

  // Si el form viene desde el detalle de una solicitud, este id permite:
  //   · pinear ese precio al budget_item solicitante (regla 2 — variante
  //     específica gana sobre is_min_price global),
  //   · saber qué revisión necesita revalidación inmediata.
  const fromRequestItemId = (formData.get('request_item_id') as string)?.trim() || null;
  // 2.K — Variante: Compras tildó "Asignar variante" en el form (sólo posible
  // para solicitudes de ítems SIMPLES, no componentes de receta). El precio se
  // carga con OTRA marca, distinta a la pedida por OT. El trigger 029 NO va a
  // resolver el `fromRequestItemId` (la marca no matchea brand_snapshot); por
  // eso el path variant lo resuelve manualmente + propaga a budget_items
  // hermanos de la misma revisión que pedían la marca original.
  const variant = (formData.get('variant') as string) === 'true';
  if (variant && !brand) return { error: 'Marca requerida cuando asignás variante' };
  if (variant && !fromRequestItemId) return { error: 'Variante sólo aplica a una solicitud' };

  // 058 — la cotización NO viene del form: se toma la oficial VIVA server-side
  // (getLiveUsdRate: fuente 1h-cache → fallback a la última guardada en
  // org_usd_rate). Se persiste en usd_rate SOLO como referencia histórica del
  // momento de carga; toda conversión a pesos usa la tasa vigente.
  let usd_rate: number | null = null;
  if (currency === 'USD') {
    const live = await getLiveUsdRate(supabase, orgId);
    if (!live.available || !live.rate || live.rate <= 0)
      return { error: 'No hay cotización USD oficial disponible (fuente caída y sin valor guardado). Reintentá más tarde.' };
    usd_rate = live.rate;
  }

  // Idempotencia (anti doble-fire / reintento): si ya existe una fila idéntica
  // activa creada en los últimos ~10s, reusamos esa en vez de insertar otra.
  // Ventana corta → no bloquea recotizar legítimo más tarde. Defensa server-side
  // además del guard de cliente (botón disabled mientras guarda).
  {
    const dedupSince = new Date(Date.now() - 10_000).toISOString();
    const { data: recentRows } = await supabase
      .from('supplier_prices')
      .select(`${SUPPLIER_PRICE_COLS}, created_at`)
      .eq('organization_id', orgId)
      .eq('catalog_item_id', catalog_item_id)
      .eq('active', true)
      .gte('created_at', dedupSince);
    const sameNorm = (a: string | null, b: string | null) =>
      (a ?? '').trim().toLowerCase() === (b ?? '').trim().toLowerCase();
    const dupe = (recentRows ?? []).find((p) =>
      ((p.supplier_id as string | null) ?? null) === supplier_id &&
      sameNorm(p.brand as string | null, brand) &&
      ((p.pack_unit_id as string | null) ?? null) === pack_unit_id &&
      (((p.currency as string) ?? 'ARS')) === currency &&
      Number(p.unit_price) === unit_price_raw &&
      Number(p.discount_pct) === discount_pct &&
      Number(p.pack_quantity ?? 0) === Number(pack_quantity ?? 0),
    );
    if (dupe) {
      const { data: touchedDupe } = await supabase
        .from('price_request_items')
        .select('id')
        .eq('resolved_supplier_price_id', dupe.id as string)
        .eq('organization_id', orgId);
      return {
        success: true as const,
        resolvedItemIds: (touchedDupe ?? []).map((t) => t.id as string),
        price: dupe as unknown as SupplierPriceRow,
      };
    }
  }

  const { data: inserted, error } = await supabase
    .from('supplier_prices')
    .insert({
      organization_id: orgId,
      catalog_item_id,
      supplier_id,
      brand,
      currency,
      unit_price:    unit_price_raw,
      discount_pct,
      price_date,
      notes,
      usd_rate,
      pack_size_label,
      pack_quantity,
      pack_unit_id,
    })
    .select(SUPPLIER_PRICE_COLS)
    .single();

  if (error) return { error: error.message };

  // V1.2.1 — Pin en cascada + rollup de cabeceras.
  //
  // El trigger DB (mig 023) cerró TODOS los price_request_items abiertos del
  // mismo catalog_item con resolved_supplier_price_id = inserted.id (incluye
  // múltiples revisiones distintas pidiendo el mismo ítem).
  //
  // Acá:
  //   1. Pinneamos el precio en TODOS los budget_items vinculados a esos
  //      request_items, no solo al "fromRequestItemId". Respeta locked.
  //   2. Roleamos la cabecera de cada request tocado.
  //
  // fromRequestItemId queda como "hint" para devolver mensajes amistosos al
  // usuario, pero el pin no depende ya de ese parámetro.
  // Fase 2.J (fix espejo) — ids de los price_request_items que el TRIGGER 029
  // resolvió con este precio (match estricto: catalog_item + unidad + marca).
  // Se devuelven al cliente para que el optimistic refleje EXACTAMENTE lo que
  // pasó en DB (ni de más → no falso "resuelto"+rollback; ni de menos).
  let resolvedItemIds: string[] = [];
  if (inserted?.id) {
    const { data: touched } = await supabase
      .from('price_request_items')
      .select('id, request_id, budget_item_id')
      .eq('resolved_supplier_price_id', inserted.id)
      .eq('organization_id', orgId);
    resolvedItemIds = (touched ?? []).map((t) => t.id as string);

    // 1. Pin en cascada (todos los budget_items afectados).
    // V2.5 — pasamos AMBOS precios al helper para que decida por unit_symbol
    // del budget_item: pack-format → netArsAbsolute; base → perBaseArs.
    const effectiveCurrency = inserted.currency ?? currency;
    const effectiveUsdRate  = inserted.usd_rate != null ? Number(inserted.usd_rate) : usd_rate;
    const effectivePackQty  = inserted.pack_quantity != null ? Number(inserted.pack_quantity) : pack_quantity;
    const netArsAbsolute = netPriceArs({
      unitPrice: unit_price_raw, discountPct: discount_pct,
      currency: effectiveCurrency, usdRate: effectiveUsdRate,
    });
    const perBaseArs = perBasePriceArs({
      unitPrice: unit_price_raw, discountPct: discount_pct,
      currency: effectiveCurrency, usdRate: effectiveUsdRate, packQuantity: effectivePackQty,
    });
    // packUnitSymbol del nuevo precio (si tiene pack_unit_id).
    let packUnitSymbol: string | null = null;
    if (pack_unit_id) {
      const { data: u } = await supabase
        .from('catalog_units')
        .select('symbol')
        .eq('id', pack_unit_id)
        .eq('organization_id', orgId)
        .maybeSingle();
      packUnitSymbol = u?.symbol ?? null;
    }
    for (const t of touched ?? []) {
      if (!t.budget_item_id) continue;
      await pinPriceToBudgetItem(supabase, orgId, t.budget_item_id, {
        id:              inserted.id,
        netArsAbsolute,
        perBaseArs,
        packUnitSymbol,
        brand,
      });
    }

    // 1.b — Variante: Compras tildó "Asignar variante" en el form. El trigger
    // 029 NO resolvió `fromRequestItemId` (la marca nueva no matchea el
    // brand_snapshot pedido). Lo resolvemos manualmente y propagamos el pin
    // a los hermanos de la revisión que pedían la marca original. NO toca
    // derived_from_*, NO toca schema, NO toca el trigger 029.
    let variantRequestId: string | null = null;
    if (variant && fromRequestItemId) {
      const alreadyResolved = (touched ?? []).some((t) => t.id === fromRequestItemId);
      if (!alreadyResolved) {
        const { data: reqItem } = await supabase
          .from('price_request_items')
          .select('id, request_id, budget_item_id, designation_snapshot, brand_snapshot, status')
          .eq('id', fromRequestItemId)
          .eq('organization_id', orgId)
          .maybeSingle();

        if (reqItem && reqItem.status === 'open' && reqItem.budget_item_id) {
          // 1.b.1 — Resolver el price_request_item solicitante.
          const { error: resErr } = await supabase
            .from('price_request_items')
            .update({
              status: 'resolved',
              resolved_supplier_price_id: inserted.id,
              resolved_at: new Date().toISOString(),
            })
            .eq('id', fromRequestItemId)
            .eq('organization_id', orgId)
            .eq('status', 'open'); // defensa: no pisar cierre concurrente
          if (!resErr) {
            resolvedItemIds = Array.from(new Set([...resolvedItemIds, fromRequestItemId]));
            variantRequestId = (reqItem.request_id as string) ?? null;

            // 1.b.2 — Pin al budget_item solicitante (con marca variante).
            await pinPriceToBudgetItem(supabase, orgId, reqItem.budget_item_id as string, {
              id:              inserted.id,
              netArsAbsolute,
              perBaseArs,
              packUnitSymbol,
              brand,
            });

            // 1.b.3 — Hermanos: misma revisión + designación normalizada igual
            // + marca actual = brand_snapshot original. Reusa la cadena
            // budget_item → typology → level → revision (igual que pin*).
            const designationNorm = normalizeIdentity(reqItem.designation_snapshot as string | null);
            const brandOrigNorm = normalizeIdentity(reqItem.brand_snapshot as string | null);
            if (designationNorm && brandOrigNorm) {
              const { data: bi } = await supabase
                .from('budget_items')
                .select('id, typology_id')
                .eq('id', reqItem.budget_item_id as string)
                .eq('organization_id', orgId)
                .maybeSingle();
              if (bi?.typology_id) {
                const { data: typ } = await supabase
                  .from('budget_typologies')
                  .select('id, level_id')
                  .eq('id', bi.typology_id as string)
                  .eq('organization_id', orgId)
                  .maybeSingle();
                if (typ?.level_id) {
                  const { data: lvl } = await supabase
                    .from('budget_levels')
                    .select('id, revision_id')
                    .eq('id', typ.level_id as string)
                    .eq('organization_id', orgId)
                    .maybeSingle();
                  if (lvl?.revision_id) {
                    // Todos los typologies de la revisión, en 1 query.
                    const { data: levels } = await supabase
                      .from('budget_levels')
                      .select('id, budget_typologies(id)')
                      .eq('revision_id', lvl.revision_id as string)
                      .eq('organization_id', orgId);
                    const allTypIds = (levels ?? []).flatMap(
                      (l: { budget_typologies: { id: string }[] | null }) =>
                        (l.budget_typologies ?? []).map((t) => t.id),
                    );
                    if (allTypIds.length > 0) {
                      const { data: candidates } = await supabase
                        .from('budget_items')
                        .select('id, free_description, brand')
                        .in('typology_id', allTypIds)
                        .eq('organization_id', orgId);
                      const siblings = (candidates ?? []).filter((c) =>
                        c.id !== reqItem.budget_item_id &&
                        normalizeIdentity(c.free_description as string | null) === designationNorm &&
                        normalizeIdentity(c.brand as string | null) === brandOrigNorm,
                      );
                      for (const s of siblings) {
                        await pinPriceToBudgetItem(supabase, orgId, s.id as string, {
                          id:              inserted.id,
                          netArsAbsolute,
                          perBaseArs,
                          packUnitSymbol,
                          brand,
                        });
                      }
                    }
                  }
                }
              }
            }
          }
        }
      }
    }

    // 2. Rollup de cabeceras (idempotente). Incluye request_id del variant si lo hubo.
    const requestIdsSet = new Set<string>(
      (touched ?? []).map((t) => t.request_id as string).filter(Boolean),
    );
    if (variantRequestId) requestIdsSet.add(variantRequestId);
    for (const rid of requestIdsSet) {
      await rollupRequestStatus({ supabase, orgId, requestId: rid });
    }
  }

  // Hint: si vino fromRequestItemId pero el trigger no resolvió este request
  // (caso borde: catalog_item_id del request null y supplier_price con otro
  // catalog_item), no hacemos nada extra — el caller ya cargó precio igual.
  void fromRequestItemId;

  // Historial semanal (best-effort): congela el menor comparable de la semana en
  // curso para este ítem. No lanza (try/catch interno) ni cambia el return; si la
  // tabla 050 no está aplicada, no hace nada.
  await recordWeeklyMin(supabase, orgId, catalog_item_id);

  revalidatePath(REVALIDATE);
  // Layout-level: la próxima visita a cualquier revisión OT trae datos frescos.
  revalidatePath(REVALIDATE_OT_LAYOUT, 'layout');
  return { success: true as const, resolvedItemIds, price: inserted as SupplierPriceRow };
}

// ── updateSupplierPrice ─────────────────────────────────────────────────────
// Edita un precio activo. Permite corregir precio, descuento, marca, proveedor,
// moneda, fecha y observación.
//
// Regla de fecha (price_date):
//   · Si cambian unit_price / discount_pct / currency / usd_rate → se asume
//     un dato económico nuevo: si el caller no especificó price_date, lo
//     refrescamos a hoy.
//   · Si solo cambia metadata (marca, proveedor, notes) → mantenemos
//     price_date original (no inflamos vigencia artificialmente).
//
// El trigger refresh_min_price_for_item se reactiva por el update y reasigna
// is_min_price si la edición vuelve este precio el más barato oficial.
//
// Deuda V1: no estamos guardando histórico de la edición (audit log). Si en
// el futuro hace falta, conviene un trigger genérico de auditoría.

export async function updateSupplierPrice(priceId: string, formData: FormData) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const { data: existing, error: lookupErr } = await supabase
    .from('supplier_prices')
    .select('id, catalog_item_id, unit_price, discount_pct, currency, usd_rate, price_date, brand, supplier_id, notes, pack_size_label, pack_quantity')
    .eq('id', priceId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (lookupErr) return { error: lookupErr.message };
  if (!existing) return { error: 'Precio no encontrado' };

  const unit_price_raw = parseFloat(formData.get('unit_price') as string);
  if (isNaN(unit_price_raw) || unit_price_raw < 0) return { error: 'Precio inválido' };

  const supplier_id  = (formData.get('supplier_id')  as string)?.trim() || null;
  const brand        = (formData.get('brand')         as string)?.trim() || null;
  const currency     = (formData.get('currency')      as string)?.trim() || 'ARS';
  const discount_pct = parseFloat(formData.get('discount_pct') as string) || 0;
  const notes        = (formData.get('notes')         as string)?.trim() || null;
  const price_date_raw = (formData.get('price_date') as string)?.trim() || null;

  // V2 base / V2.1 — variante: leer pack fields y validar.
  const pack_unit_id = (formData.get('pack_unit_id') as string)?.trim() || null;
  const pack_size_label = (formData.get('pack_size_label') as string)?.trim() || null;
  const pack_quantity_raw = formData.get('pack_quantity') as string | null;
  const pack_quantity = pack_quantity_raw && pack_quantity_raw.trim() !== ''
    ? parseFloat(pack_quantity_raw.replace(',', '.'))
    : null;
  if (pack_quantity !== null && (!Number.isFinite(pack_quantity) || pack_quantity <= 0)) {
    return { error: 'Cantidad por pack inválida (debe ser > 0 o vacío)' };
  }

  // Detectar si el cambio toca dato económico vs solo metadata.
  // V2 base — cambios en pack_quantity también son económicos: alteran el
  // per-base-ars y por tanto el cascade pin a budget_items.
  // 058 — usd_rate ya NO participa: la cotización no es un input del form y el
  // movimiento del dólar no constituye "actualizar el precio" (no reinicia el
  // reloj de antigüedad; el peso sigue solo a la tasa viva).
  const existingPackQty = existing.pack_quantity != null ? Number(existing.pack_quantity) : null;
  const economicChanged =
    Number(existing.unit_price) !== unit_price_raw ||
    Number(existing.discount_pct) !== discount_pct ||
    existing.currency !== currency ||
    (existingPackQty ?? 0) !== (pack_quantity ?? 0);

  // 058 — usd_rate = referencia histórica del momento de carga/edición del
  // monto. Se refresca a la tasa oficial viva sólo cuando hay cambio económico
  // (o la fila USD no tenía referencia); en ediciones de metadata se conserva.
  let usd_rate: number | null =
    currency === 'USD' && existing.currency === 'USD' && existing.usd_rate != null
      ? Number(existing.usd_rate)
      : null;
  if (currency === 'USD' && (economicChanged || usd_rate == null)) {
    const live = await getLiveUsdRate(supabase, orgId);
    if (!live.available || !live.rate || live.rate <= 0)
      return { error: 'No hay cotización USD oficial disponible (fuente caída y sin valor guardado). Reintentá más tarde.' };
    usd_rate = live.rate;
  }

  // Si el caller mandó fecha, respetarla. Si no, refrescar solo cuando hay
  // cambio económico real.
  const today = new Date().toISOString().slice(0, 10);
  const price_date = price_date_raw
    ? price_date_raw
    : economicChanged ? today : existing.price_date;

  const { data: updated, error } = await supabase
    .from('supplier_prices')
    .update({
      unit_price: unit_price_raw,
      discount_pct,
      currency,
      usd_rate,
      brand,
      supplier_id,
      notes,
      price_date,
      pack_size_label,
      pack_quantity,
      pack_unit_id,
    })
    .eq('id', priceId)
    .eq('organization_id', orgId)
    .select(SUPPLIER_PRICE_COLS)
    .single();
  if (error) return { error: error.message };

  // V1.2.1 — re-pin a budget_items vinculados (solo si hubo cambio económico).
  // V2.5 — pasamos AMBOS precios al helper para que decida por unit_symbol.
  if (economicChanged) {
    const { data: pinned } = await supabase
      .from('budget_items')
      .select('id')
      .eq('organization_id', orgId)
      .eq('supplier_price_id', priceId);

    if (pinned && pinned.length > 0) {
      const netArsAbsolute = netPriceArs({ unitPrice: unit_price_raw, discountPct: discount_pct, currency, usdRate: usd_rate });
      const perBaseArs     = perBasePriceArs({ unitPrice: unit_price_raw, discountPct: discount_pct, currency, usdRate: usd_rate, packQuantity: pack_quantity });
      let packUnitSymbol: string | null = null;
      if (pack_unit_id) {
        const { data: u } = await supabase
          .from('catalog_units')
          .select('symbol')
          .eq('id', pack_unit_id)
          .eq('organization_id', orgId)
          .maybeSingle();
        packUnitSymbol = u?.symbol ?? null;
      }
      for (const bi of pinned) {
        await pinPriceToBudgetItem(supabase, orgId, bi.id, {
          id:              priceId,
          netArsAbsolute,
          perBaseArs,
          packUnitSymbol,
          brand,
        });
      }
    }
  }

  // Historial semanal (best-effort): el menor comparable del ítem pudo cambiar
  // con esta edición → re-congelar el punto de la semana en curso.
  await recordWeeklyMin(supabase, orgId, existing.catalog_item_id as string);

  revalidatePath(REVALIDATE);
  revalidatePath(REVALIDATE_OT_LAYOUT, 'layout');
  return { success: true as const, price: updated as SupplierPriceRow };
}

export async function deactivatePrice(priceId: string) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  // Capturamos el catalog_item_id ANTES de desactivar para registrar el
  // historial semanal (desactivar puede cambiar el "mejor" del ítem).
  const { data: deactRow } = await supabase
    .from('supplier_prices')
    .select('catalog_item_id')
    .eq('id', priceId)
    .eq('organization_id', orgId)
    .maybeSingle();

  const { error } = await supabase
    .from('supplier_prices')
    .update({ active: false })
    .eq('id', priceId)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };

  // Historial semanal (best-effort): re-congelar el menor comparable del ítem.
  if (deactRow?.catalog_item_id) {
    await recordWeeklyMin(supabase, orgId, deactRow.catalog_item_id as string);
  }

  revalidatePath(REVALIDATE);
  return { success: true };
}

// ── getCatalogItemUsage (Fase 2.H — B12) ────────────────────────────────────
// Cuántas veces se usa un ítem de catálogo: en recetas (componentes) y en
// budget_items (revisiones). Para avisar, al editar su precio/marca, que el
// cambio impacta en todos lados (el precio vive en el catálogo, no por uso).
export async function getCatalogItemUsage(catalogItemId: string) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { recipes: 0, budgetItems: 0 };
  const { supabase, orgId } = ctx;
  const [{ count: recipes }, { count: budgetItems }] = await Promise.all([
    supabase.from('catalog_item_components').select('*', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('component_item_id', catalogItemId),
    supabase.from('budget_items').select('*', { count: 'exact', head: true })
      .eq('organization_id', orgId).eq('catalog_item_id', catalogItemId),
  ]);
  return { recipes: recipes ?? 0, budgetItems: budgetItems ?? 0 };
}

// ── deletePrice (Fase 2.H — B5) ─────────────────────────────────────────────
// Elimina DE VERDAD un supplier_price (no lo deja active=false). Todas las FK a
// supplier_prices son ON DELETE SET NULL, así que borrar es referencialmente
// seguro: los budget_items pinneados pierden el link (no se rompe el cómputo).
// PERO: si el precio está pinneado en revisiones, NO se borra silenciosamente —
// se devuelve la lista para que la UI muestre la alerta y ofrezca alternativas.
export async function deletePrice(priceId: string, opts?: { force?: boolean }) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  // Capturamos el catalog_item_id ANTES del borrado (después ya no existe la
  // fila) para registrar el historial semanal tras un borrado REAL.
  const { data: delRow } = await supabase
    .from('supplier_prices')
    .select('catalog_item_id')
    .eq('id', priceId)
    .eq('organization_id', orgId)
    .maybeSingle();
  const deletedItemId = (delRow?.catalog_item_id ?? null) as string | null;

  const { data: pinned } = await supabase
    .from('budget_items')
    .select('id, typology_id')
    .eq('organization_id', orgId)
    .eq('supplier_price_id', priceId);

  if (pinned && pinned.length > 0 && !opts?.force) {
    // Resolver etiquetas de revisión (best-effort) para la alerta.
    const typIds = Array.from(new Set(pinned.map((p) => p.typology_id).filter(Boolean))) as string[];
    const { data: typs } = typIds.length
      ? await supabase.from('budget_typologies').select('id, level_id').in('id', typIds)
      : { data: [] as { id: string; level_id: string }[] };
    const levelIds = Array.from(new Set((typs ?? []).map((t) => t.level_id).filter(Boolean))) as string[];
    const { data: lvls } = levelIds.length
      ? await supabase.from('budget_levels').select('id, revision_id').in('id', levelIds)
      : { data: [] as { id: string; revision_id: string }[] };
    const revIds = Array.from(new Set((lvls ?? []).map((l) => l.revision_id).filter(Boolean))) as string[];
    const { data: revs } = revIds.length
      ? await supabase.from('budget_revisions').select('id, revision_number, name').in('id', revIds)
      : { data: [] as { id: string; revision_number: number; name: string | null }[] };
    const revisions = (revs ?? []).map((r) =>
      `Rev.${String(r.revision_number).padStart(2, '0')}${r.name ? ` · ${r.name}` : ''}`);
    return { inUse: true as const, count: pinned.length, revisions };
  }

  const { error } = await supabase
    .from('supplier_prices')
    .delete()
    .eq('id', priceId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  // Historial semanal (best-effort): SÓLO tras un borrado real (no en la rama
  // inUse). Re-congela el menor comparable del ítem que perdió este precio.
  if (deletedItemId) {
    await recordWeeklyMin(supabase, orgId, deletedItemId);
  }

  revalidatePath(REVALIDATE);
  return { success: true as const, deleted: true as const };
}

// ── getItemPriceHistory (Tanda 5b-2) ────────────────────────────────────────
// Serie de semanas PASADAS (congeladas) del menor precio comparable de un ítem,
// para el chart de "Historial" del gadget de Compras A. La semana EN CURSO la
// computa el cliente desde su estado local (latencia cero); acá sólo viajan las
// semanas ya cerradas. DEFENSIVA: [] si no hay ctx; getWeeklyHistory ya es
// try/catch (tabla 050 ausente → []).
export async function getItemPriceHistory(
  catalogItemId: string,
): Promise<{ ars: number; provider: string; date: string }[]> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return [];
  const { supabase, orgId } = ctx;
  return getWeeklyHistory(supabase, orgId, catalogItemId);
}

// NOTA: la antigua action `acceptCatalogItem` fue eliminada (migración 022).
// La normalización ocurre cuando Compras carga un precio oficial vía
// addSupplierPrice — el acto de cargar oficial ES la aceptación operativa.

// ── cancelPriceRequest / cancelPriceRequestItem ─────────────────────────────
// Permiten cerrar una solicitud (cabecera) o un item individual sin trabajarlo.

export async function cancelPriceRequestItem(itemId: string) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  // A10: sellar cancelled_at además del status para que el rollup (que excluye
  // los ítems con cancelled_at del conjunto "vivo") lo cuente como no-vivo.
  const { error } = await supabase
    .from('price_request_items')
    .update({ status: 'cancelled', cancelled_at: new Date().toISOString() })
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .eq('status', 'open');
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function cancelPriceRequest(requestId: string, reason?: string | null) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const now = new Date().toISOString();
  const reasonText = reason?.trim() ? reason.trim() : null;

  // Sella resolved_at (fecha de cierre, para mostrar "Cancelado · fecha").
  const { error } = await supabase
    .from('price_review_requests')
    .update({ status: 'cancelled', resolved_at: now })
    .eq('id', requestId)
    .eq('organization_id', orgId)
    .in('status', ['open', 'in_progress']);
  if (error) return { error: error.message };

  // Cancelar items abiertos en cascada (idempotente). El motivo se guarda en
  // change_reason de los ítems (no hay columna de motivo en la cabecera — §6).
  await supabase
    .from('price_request_items')
    .update({ status: 'cancelled', cancelled_at: now, change_reason: reasonText })
    .eq('request_id', requestId)
    .eq('organization_id', orgId)
    .eq('status', 'open');

  revalidatePath(REVALIDATE);
  return { success: true };
}

// ── refreshPriceRequestStatus ───────────────────────────────────────────────
// Wrapper con auth (getActionCtx) + revalidate alrededor de la fuente única de
// rollup (lib/priceRequests.rollupRequestStatus). El trigger DB cierra items
// individuales al insertar oficial; esta función rolea la cabecera. La decisión
// de estado (open/in_progress/resolved/cancelled, filtrando superseded/cancelled)
// vive en lib/priceRequests; acá sólo se resuelve auth y se revalida la ruta.
export async function refreshPriceRequestStatus(requestId: string) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  // Fuente única (§7): el rollup vive en lib/priceRequests y filtra los ítems
  // superseded/cancelled (antes esta versión contaba sólo por status → bug A2).
  const status = await rollupRequestStatus({ supabase, orgId, requestId });
  revalidatePath(REVALIDATE);
  return { success: true, status };
}

// ── promoteManualItemToVarios ────────────────────────────────────────────────
// Toma un budget_item manual (sin catalog_item_id) cargado en OT, y crea su
// equivalente normalizado en la familia "Varios <categoría>" del catálogo.
// Pasos:
//   1. Resolver categoría desde budget_items.subcategory_key (= catalog_category_id).
//   2. Resolver / crear la familia Varios para esa categoría (idempotente).
//   3. Resolver subcategoría interna y unidad.
//   4. Insertar catalog_item con kind='sin_precio'.
//   5. (Opcional) si vienen unit_price + supplier_id, agregar supplier_price.
//   6. Backlinkear el budget_item al nuevo catalog_item (catalog_item_id).
//
// Si el ítem ya tiene catalog_item_id, no hace nada (idempotente).
//
// El llamador puede pasar `designation` / `unit_symbol` / `brand` distintos
// a los del budget_item original — esto cubre la "normalización" que
// pide la regla 2 de Compras A (designación profesional, unidad, marca).

type PromoteArgs = {
  budgetItemId: string;
  designation: string;
  unitSymbol?: string | null;
  brand?: string | null;
  costType?: 'material' | 'labor' | 'service' | 'equipment' | 'subcontract';
  // Precio oficial opcional. Si se completa, se inserta en supplier_prices.
  unitPrice?: number | null;
  supplierId?: string | null;
  currency?: 'ARS' | 'USD';
  usdRate?: number | null;
  notes?: string | null;
};

export async function promoteManualItemToVarios(args: PromoteArgs) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const designation = args.designation?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  // 1. Cargar budget_item y validar
  const { data: bi, error: biErr } = await supabase
    .from('budget_items')
    .select('id, organization_id, subcategory_key, catalog_item_id, unit_symbol, brand')
    .eq('id', args.budgetItemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (biErr) return { error: biErr.message };
  if (!bi) return { error: 'Ítem manual no encontrado' };
  if (bi.catalog_item_id) return { error: 'Este ítem ya está vinculado al catálogo' };

  const categoryId = bi.subcategory_key;
  if (!categoryId) return { error: 'El ítem no tiene categoría asignada (subcategory_key vacío)' };

  // 2. Verificar/cargar categoría
  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('id, name')
    .eq('id', categoryId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!cat) return { error: 'Categoría no encontrada en el catálogo' };

  // 3. Resolver familia Varios (debe existir por migración 019; si no, fallback crea)
  let { data: variosFam } = await supabase
    .from('catalog_families')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', categoryId)
    .eq('kind', 'varios')
    .maybeSingle();

  // 4. Resolver subcategoría interna (la primera de la categoría)
  let subcategoryId: string | null = null;
  {
    const { data: sub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', categoryId)
      .order('display_order')
      .limit(1)
      .maybeSingle();
    subcategoryId = sub?.id ?? null;
    if (!subcategoryId) {
      const { data: newSub } = await supabase
        .from('catalog_subcategories')
        .insert({
          organization_id: orgId,
          category_id: categoryId,
          name: cat.name,
          display_order: 0,
        })
        .select('id')
        .single();
      subcategoryId = newSub?.id ?? null;
    }
  }
  if (!subcategoryId) return { error: 'No se pudo resolver subcategoría interna' };

  // 5. Si la Varios family no existía (org pre-migración o categoría nueva sin
  //    backfill), crearla acá. Mig 031: ya no hay code; unicidad la garantiza
  //    el partial index ux_catalog_families_varios_per_category (org, category_id)
  //    where kind='varios'.
  if (!variosFam) {
    const { data: newFam, error: famErr } = await supabase
      .from('catalog_families')
      .insert({
        organization_id: orgId,
        name: `Varios ${cat.name}`,
        kind: 'varios',
        category_id: categoryId,
        active: true,
      })
      .select('id')
      .single();
    if (famErr || !newFam) return { error: famErr?.message ?? 'No se pudo crear la familia Varios' };
    variosFam = newFam;
    // Linkear a subcategoría (idempotente)
    await supabase
      .from('catalog_subcategory_families')
      .insert({ organization_id: orgId, subcategory_id: subcategoryId, family_id: newFam.id });
  }

  // 6. Resolver unit_id desde unitSymbol (si vino)
  let unit_id: string | null = null;
  const symbol = (args.unitSymbol ?? bi.unit_symbol ?? '').trim();
  if (symbol) {
    const { data: u } = await supabase
      .from('catalog_units')
      .select('id')
      .eq('organization_id', orgId)
      .eq('symbol', symbol)
      .maybeSingle();
    unit_id = u?.id ?? null;
  }

  const cost_type = args.costType ?? 'material';

  // 7. Insertar catalog_item
  const { data: newItem, error: itemErr } = await supabase
    .from('catalog_items')
    .insert({
      organization_id: orgId,
      category_id: categoryId,
      subcategory_id: subcategoryId,
      family_id: variosFam.id,
      designation,
      unit_id,
      cost_type,
      status: 'sin_precio',
      notes: args.notes ?? null,
    })
    .select('id')
    .single();
  if (itemErr || !newItem) return { error: itemErr?.message ?? 'No se pudo crear el ítem' };

  // 8. Si vino precio, registrar supplier_price
  if (args.unitPrice != null && Number.isFinite(args.unitPrice) && args.unitPrice >= 0) {
    const currency = args.currency ?? 'ARS';
    // 058 — cotización oficial viva (referencia histórica); args.usdRate queda
    // como último fallback de compatibilidad si la fuente y la tabla fallan.
    let usd_rate: number | null = null;
    if (currency === 'USD') {
      const live = await getLiveUsdRate(supabase, orgId);
      usd_rate = live.available && live.rate && live.rate > 0 ? live.rate : (args.usdRate ?? null);
      if (!usd_rate || usd_rate <= 0) {
        return { error: 'Precio USD requiere cotización oficial disponible' };
      }
    }
    const { error: priceErr } = await supabase
      .from('supplier_prices')
      .insert({
        organization_id: orgId,
        catalog_item_id: newItem.id,
        supplier_id: args.supplierId ?? null,
        brand: args.brand ?? bi.brand ?? null,
        unit_price: args.unitPrice,
        discount_pct: 0,
        currency,
        usd_rate,
        price_date: new Date().toISOString().slice(0, 10),
      });
    if (priceErr) return { error: `Ítem creado pero precio falló: ${priceErr.message}`, catalogItemId: newItem.id };
  }

  // 9. Backlinkear el budget_item al nuevo catalog_item para reutilización
  const { error: linkErr } = await supabase
    .from('budget_items')
    .update({ catalog_item_id: newItem.id })
    .eq('id', args.budgetItemId)
    .eq('organization_id', orgId);
  if (linkErr) {
    // El ítem se creó pero no pudimos vincular: no es crítico. Avisar pero ok.
    return { warning: `Ítem creado pero no se pudo vincular al manual original: ${linkErr.message}`, catalogItemId: newItem.id };
  }

  revalidatePath(REVALIDATE);
  revalidatePath('/dashboard/catalogo');
  return { success: true, catalogItemId: newItem.id };
}

// ── duplicateRecipeForPricing (Fase 2.E — B8, modo Compras) ─────────────────
// Compras duplica una composición existente con estructura IDÉNTICA (mismos
// componentes y cantidades) para cargarle precios/marcas de otra marca. La
// estructura es readonly desde este contexto: Compras NO agrega/quita
// componentes ni cambia cantidades (sólo copia). La receta nueva nace
// 'pendiente' (visible/usable para OT, sin flujo de aprobación) y NO default,
// para que OT la encuentre como composición alternativa al computar.
export async function duplicateRecipeForPricing(sourceRecipeId: string, newName: string) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const trimmed = (newName ?? '').trim();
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
      state: 'pendiente',
      is_default: false,
      // Fase 2.H (B2/B8) — variante de Compras: estructura congelada + autoría.
      created_by_role: 'compras',
    })
    .select('id')
    .single();
  if (e1 || !newRec) {
    return { error: e1?.code === '23505' ? 'Ya existe una composición con ese nombre' : (e1?.message ?? 'No se pudo crear la composición') };
  }

  const { data: srcComps } = await supabase
    .from('catalog_item_components')
    .select('component_item_id, quantity, brand_text, brand_locked, supplier_locked, supplier_id, notes, display_order, selected_supplier_price_id, selected_recipe_id')
    .eq('recipe_id', sourceRecipeId)
    .eq('organization_id', orgId)
    .order('display_order');

  if (srcComps && srcComps.length > 0) {
    // Estructura congelada (created_by_role='compras'), marcas DESBLOQUEADAS
    // (brand_locked=false): el propósito del duplicar de Compras es cambiar marcas.
    //
    // Resolución al liberar el lock (regla del duplicar, por componente):
    //   1. Brand fija CON precio en source → freezar marca + ese precio (el que
    //      _compute estaría usando: el selected si matchea los locks, sino el más
    //      barato de la marca).
    //   2a. Brand fija SIN precio + otras marcas con precio → más barato overall.
    //   2b/3. Ningún precio en absoluto → sin precio (selected null, brand limpia).
    //   Sin lock en source → copiar tal cual.
    //
    // No copiar selected_supplier_price_id "ciegamente": en el source, si no
    // matcheaba el brand_lock, _compute lo ignoraba (estaba dormido). En la copia
    // (brand_locked=false) lo honraría → marca arbitraria. Por eso re-resolvemos.
    //
    // Precarga: TODOS los precios candidatos de los componentes en 1 round-trip
    // (mismo set de sources que _compute_recipe_impl + active).
    const componentItemIds = Array.from(new Set(srcComps.map((c) => c.component_item_id)));
    const { data: candidatePrices } = await supabase
      .from('supplier_prices')
      .select('id, catalog_item_id, supplier_id, brand, source, currency, usd_rate, net_price, pack_quantity, price_date')
      .eq('organization_id', orgId)
      .in('catalog_item_id', componentItemIds)
      .eq('active', true)
      .in('source', ['oficial', 'manual_ot', 'proyectado', 'sugerido']);
    type PriceRow = {
      id: string; catalog_item_id: string; supplier_id: string | null; brand: string | null;
      source: string; currency: string; usd_rate: number | null;
      net_price: number | null; pack_quantity: number | null; price_date: string | null;
    };
    const pricesByItem = new Map<string, PriceRow[]>();
    for (const p of (candidatePrices ?? []) as PriceRow[]) {
      const arr = pricesByItem.get(p.catalog_item_id) ?? [];
      arr.push(p);
      pricesByItem.set(p.catalog_item_id, arr);
    }
    // Mismo criterio que _compute_recipe_impl: prioridad oficial > manual_ot >
    // proyectado > sugerido, luego per-base ARS ASC, luego price_date DESC. No
    // inventamos nada — espejamos la resolución del cálculo de precio para que el
    // valor frozen en la copia coincida con el que computaría el server.
    const SRC_RANK: Record<string, number> = { oficial: 1, manual_ot: 2, proyectado: 3, sugerido: 4 };
    // 058 — comparación con la tasa oficial viva (fallback snapshot de la fila),
    // espejo de la conversión de _compute_recipe_impl.
    const liveUsd = await getLiveUsdRate(supabase, orgId);
    const liveRate = liveUsd.available && liveUsd.rate && liveUsd.rate > 0 ? liveUsd.rate : null;
    const perBaseArs = (p: PriceRow): number => {
      const net = Number(p.net_price ?? 0);
      const arsNet = p.currency === 'USD' ? net * Number(liveRate ?? p.usd_rate ?? 1) : net;
      const pq = Number(p.pack_quantity ?? 0);
      return pq > 0 ? arsNet / pq : arsNet;
    };
    const norm = (s: string | null | undefined) => (s ?? '').trim().toLowerCase();
    const cheapest = (prices: PriceRow[]): PriceRow | null => {
      if (prices.length === 0) return null;
      return [...prices].sort((a, b) => {
        const ra = SRC_RANK[a.source] ?? 5;
        const rb = SRC_RANK[b.source] ?? 5;
        if (ra !== rb) return ra - rb;
        const pa = perBaseArs(a);
        const pb = perBaseArs(b);
        if (pa !== pb) return pa - pb;
        return (b.price_date ?? '').localeCompare(a.price_date ?? '');
      })[0];
    };

    const rows = srcComps.map((c) => {
      const itemPrices = pricesByItem.get(c.component_item_id) ?? [];
      const lockedBrand = c.brand_locked && c.brand_text && c.brand_text.trim()
        ? c.brand_text
        : null;
      const lockedSupplier = c.supplier_locked && c.supplier_id ? c.supplier_id : null;

      let copyBrandText: string | null = c.brand_text;
      let copySelectedSpId: string | null = c.selected_supplier_price_id;

      if (lockedBrand) {
        // Source con brand fija: resolver el efectivo del source (espejo de _compute).
        const matchesLocks = (p: PriceRow): boolean =>
          norm(p.brand) === norm(lockedBrand) &&
          (!lockedSupplier || p.supplier_id === lockedSupplier);
        let effective: PriceRow | null = null;
        if (c.selected_supplier_price_id) {
          const sel = itemPrices.find((p) => p.id === c.selected_supplier_price_id);
          if (sel && matchesLocks(sel)) effective = sel;
        }
        if (!effective) effective = cheapest(itemPrices.filter(matchesLocks));

        if (effective) {
          // Caso 1: brand fija CON precio → conservar marca + ese precio frozen.
          copyBrandText = c.brand_text;
          copySelectedSpId = effective.id;
        } else {
          // Caso 2/3: brand fija SIN precio → liberar marca + más barato overall.
          copyBrandText = null; // la brand sugerida no aplica más
          const overall = cheapest(itemPrices);
          copySelectedSpId = overall ? overall.id : null;
        }
      }
      // Source sin brand_locked → copiar tal cual (preserva la elección del source).

      return {
        organization_id: orgId,
        recipe_id: newRec.id,
        component_item_id: c.component_item_id,
        quantity: c.quantity,
        brand_text: copyBrandText,
        brand_locked: false,           // siempre liberada en la copia de Compras
        supplier_locked: false,
        supplier_id: c.supplier_id,
        notes: c.notes,
        display_order: c.display_order,
        selected_supplier_price_id: copySelectedSpId,
        selected_recipe_id: c.selected_recipe_id, // receta de anidados se preserva
      };
    });
    const { error: e2 } = await supabase.from('catalog_item_components').insert(rows);
    if (e2) {
      await supabase.from('catalog_item_recipes').delete().eq('id', newRec.id).eq('organization_id', orgId);
      return { error: `No se pudieron copiar los componentes: ${e2.message}` };
    }
  }

  await supabase.rpc('recompute_recipe_state', { p_recipe_id: newRec.id });

  revalidatePath(REVALIDATE);
  revalidatePath(REVALIDATE_OT_LAYOUT);
  revalidatePath(`/dashboard/oficina-tecnica/recetas/${source.composite_item_id}`);
  return { success: true, recipeId: newRec.id };
}

// ── getRecipeCascade ────────────────────────────────────────────────────────
// Devuelve el árbol anotado (estructura + isOfficial por hoja simple) + total +
// madurez de UNA receta, en UN solo round-trip vía la RPC compute_composite_cascade
// (mig 046). Reemplaza el walk N+1 serial anterior (~32 round-trips → 1). El
// PRECIO de display de cada hoja lo sigue calculando el cliente desde pricesByItem
// (más barato por ARS), para mantener el comportamiento visual idéntico. La RLS de
// la sesión (member-rw) garantiza el aislamiento por organización dentro de la RPC.
type CascadeRpcNode = {
  catalogItemId: string;
  designation: string;
  kind: 'simple' | 'composite';
  quantity: number;
  isOfficial?: boolean;
  recipeId?: string | null;
  children?: CascadeRpcNode[];
  unitId?: string | null;
  brandLocked?: boolean;
  brandText?: string | null;
  componentId?: string;
  selectedSupplierPriceId?: string | null;
};

export async function getRecipeCascade(recipeId: string) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase } = ctx;
  const { data, error } = await supabase.rpc('compute_composite_cascade', { p_recipe_id: recipeId });
  if (error) return { error: error.message };
  const res = data as {
    recipeId: string; recipeName: string | null; total: number | string;
    maturity: string; nodes: CascadeRpcNode[];
  } | null;
  if (!res) return { error: 'Composición no encontrada' };
  return {
    success: true as const,
    recipeId: res.recipeId,
    recipeName: res.recipeName,
    total: Number(res.total ?? 0),
    maturity: res.maturity,
    nodes: (res.nodes ?? []) as CascadeRpcNode[],
  };
}

// ── selectComponentPrice (Fase 2.F — B1) ────────────────────────────────────
// Fija (o limpia) el supplier_price elegido para un componente de una receta.
// NULL = volver al más barato (default). El trigger 043/041 recalcula la receta
// y propaga a budget_items. Vale tanto desde la cascada de Compras como desde el
// editor de OT (sólo cambia el precio del componente, no la estructura).
export async function selectComponentPrice(componentId: string, supplierPriceId: string | null) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: 'No autenticado' };
  const { supabase, orgId } = ctx;

  const { data: comp } = await supabase
    .from('catalog_item_components')
    .select('id, component_item_id')
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!comp) return { error: 'Componente no encontrado' };

  if (supplierPriceId) {
    // El precio elegido debe pertenecer a ESE componente y estar activo.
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

  revalidatePath(REVALIDATE);
  revalidatePath(REVALIDATE_OT_LAYOUT);
  return { success: true };
}

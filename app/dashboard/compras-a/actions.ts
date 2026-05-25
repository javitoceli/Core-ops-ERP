'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { REVISION_LOCKED_STATUSES } from '@/lib/constants';

const REVALIDATE = '/dashboard/compras-a';
// Layout-level revalidate para invalidar cualquier ruta de OT.
// Sirve para que cuando Compras carga oficial desde una solicitud, la próxima
// visita de OT a la revisión solicitante traiga datos frescos (precio nuevo,
// bestPrices actualizado, badge de madurez recalculado).
const REVALIDATE_OT_LAYOUT = '/dashboard/oficina-tecnica';

async function getCtx() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, orgId: null };
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  return { supabase, user, orgId: data?.organization_id ?? null };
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
    const { data: bi } = await supabase
      .from('budget_items')
      .select('id, typology_id, unit_symbol, recipe_id')
      .eq('id', budgetItemId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!bi?.typology_id) return false;
    // Fase 2.D.3 — guard: un budget_item compuesto (recipe_id set) NUNCA recibe
    // un supplier_price directo. Su unit_price lo resuelven los triggers de
    // recompute (039/040/041) a partir del precio vivo de la receta. Pinear el
    // precio de UN componente acá pisaría el precio del compuesto entero.
    if ((bi as { recipe_id?: string | null }).recipe_id) return false;

    const { data: typ } = await supabase
      .from('budget_typologies')
      .select('id, level_id')
      .eq('id', bi.typology_id)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!typ?.level_id) return false;

    const { data: lvl } = await supabase
      .from('budget_levels')
      .select('id, revision_id')
      .eq('id', typ.level_id)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!lvl?.revision_id) return false;

    const { data: rev } = await supabase
      .from('budget_revisions')
      .select('id, status')
      .eq('id', lvl.revision_id)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (!rev) return false;
    if (REVISION_LOCKED_STATUSES.includes(rev.status as never)) return false;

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
  } catch {
    return false;
  }
}

/** Calcula precio neto en ARS desde una fila de supplier_prices.
 *  ABSOLUTO: no divide por pack_quantity. Es el precio del PACK completo. */
function computeNetArs(
  unitPrice: number,
  discountPct: number,
  currency: string,
  usdRate: number | null,
): number {
  const net = unitPrice * (1 - (discountPct || 0) / 100);
  if (currency === 'USD' && usdRate && usdRate > 0) return net * usdRate;
  return net;
}

/**
 * V2 base — precio neto ARS dividido por pack_quantity (equivalente por
 * unidad base). Si packQuantity es null o <=0, devuelve el neto absoluto.
 * Este es el valor que va a budget_items.unit_price, porque la cantidad del
 * budget_item está expresada en unidades BASE (ej: metros), no en packs.
 */
function computePerBaseArs(
  unitPrice: number,
  discountPct: number,
  currency: string,
  usdRate: number | null,
  packQuantity: number | null,
): number {
  const absArs = computeNetArs(unitPrice, discountPct, currency, usdRate);
  if (packQuantity && packQuantity > 0) return absArs / packQuantity;
  return absArs;
}

/** Busca o crea la subcategoría interna de una categoría (igual que en catálogo). */
async function findOrCreateSubcat(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  categoryId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from('catalog_subcategories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', categoryId)
    .limit(1)
    .maybeSingle();
  if (data) return data.id;

  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('name')
    .eq('id', categoryId)
    .maybeSingle();
  const { data: sub } = await supabase
    .from('catalog_subcategories')
    .insert({
      organization_id: orgId,
      category_id: categoryId,
      name: cat?.name ?? 'General',
      display_order: 0,
    })
    .select('id')
    .single();
  return sub?.id ?? null;
}

export async function createSupplier(formData: FormData) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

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
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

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
    subcategory_id = await findOrCreateSubcat(supabase, orgId, category_id);
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría interna' };

  const { error } = await supabase.from('catalog_items').insert({
    organization_id: orgId,
    designation,
    category_id,
    subcategory_id,
    family_id,
    unit_id,
    cost_type,
    status: 'sin_precio',
  });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  revalidatePath('/dashboard/catalogo');
  return { success: true };
}

export async function addSupplierPrice(formData: FormData) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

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

  // Cotización para precios USD — requerida para comparación correcta vs ARS
  const usd_rate_raw = currency === 'USD'
    ? parseFloat(formData.get('usd_rate') as string)
    : null;
  if (currency === 'USD' && (isNaN(usd_rate_raw!) || usd_rate_raw! <= 0))
    return { error: 'La cotización USD es requerida para precios en dólares' };
  const usd_rate = usd_rate_raw ?? null;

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
    .select('id, net_price, currency, usd_rate, pack_quantity')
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
    const netArsAbsolute = computeNetArs(
      unit_price_raw, discount_pct, effectiveCurrency, effectiveUsdRate,
    );
    const perBaseArs = computePerBaseArs(
      unit_price_raw, discount_pct, effectiveCurrency, effectiveUsdRate, effectivePackQty,
    );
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

    // 2. Rollup de cabeceras (idempotente)
    const requestIds = Array.from(new Set((touched ?? []).map((t) => t.request_id)));
    for (const rid of requestIds) {
      await rollupPriceRequest(supabase, orgId, rid);
    }
  }

  // Hint: si vino fromRequestItemId pero el trigger no resolvió este request
  // (caso borde: catalog_item_id del request null y supplier_price con otro
  // catalog_item), no hacemos nada extra — el caller ya cargó precio igual.
  void fromRequestItemId;

  revalidatePath(REVALIDATE);
  // Layout-level: la próxima visita a cualquier revisión OT trae datos frescos.
  revalidatePath(REVALIDATE_OT_LAYOUT, 'layout');
  return { success: true as const, resolvedItemIds };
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
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const { data: existing, error: lookupErr } = await supabase
    .from('supplier_prices')
    .select('id, unit_price, discount_pct, currency, usd_rate, price_date, brand, supplier_id, notes, pack_size_label, pack_quantity')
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

  const usd_rate_raw = currency === 'USD'
    ? parseFloat(formData.get('usd_rate') as string)
    : null;
  if (currency === 'USD' && (isNaN(usd_rate_raw!) || usd_rate_raw! <= 0))
    return { error: 'La cotización USD es requerida para precios en dólares' };
  const usd_rate = usd_rate_raw ?? null;

  // Detectar si el cambio toca dato económico vs solo metadata.
  // V2 base — cambios en pack_quantity también son económicos: alteran el
  // per-base-ars y por tanto el cascade pin a budget_items.
  const existingPackQty = existing.pack_quantity != null ? Number(existing.pack_quantity) : null;
  const economicChanged =
    Number(existing.unit_price) !== unit_price_raw ||
    Number(existing.discount_pct) !== discount_pct ||
    existing.currency !== currency ||
    Number(existing.usd_rate ?? 0) !== Number(usd_rate ?? 0) ||
    (existingPackQty ?? 0) !== (pack_quantity ?? 0);

  // Si el caller mandó fecha, respetarla. Si no, refrescar solo cuando hay
  // cambio económico real.
  const today = new Date().toISOString().slice(0, 10);
  const price_date = price_date_raw
    ? price_date_raw
    : economicChanged ? today : existing.price_date;

  const { error } = await supabase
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
    .eq('organization_id', orgId);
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
      const netArsAbsolute = computeNetArs(unit_price_raw, discount_pct, currency, usd_rate);
      const perBaseArs     = computePerBaseArs(unit_price_raw, discount_pct, currency, usd_rate, pack_quantity);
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

  revalidatePath(REVALIDATE);
  revalidatePath(REVALIDATE_OT_LAYOUT, 'layout');
  return { success: true };
}

// Helper interno (mismo módulo) para rollup sin volver a chequear auth.
async function rollupPriceRequest(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  requestId: string,
) {
  const { data: items } = await supabase
    .from('price_request_items')
    .select('status, superseded_at, cancelled_at')
    .eq('request_id', requestId)
    .eq('organization_id', orgId);
  // Fase 2.D — los items superseded o cancelled NO cuentan como pendientes:
  // son historia de una revisión. Solo los "vivos" definen el estado de la
  // cabecera. Un request con todos los vivos resueltos pasa a 'resolved'
  // aunque haya items viejos archivados.
  const live = (items ?? []).filter((i) => !i.superseded_at && !i.cancelled_at);
  const open      = live.filter((i) => i.status === 'open').length      ?? 0;
  const resolved  = live.filter((i) => i.status === 'resolved').length  ?? 0;
  const cancelled = (items ?? []).filter((i) => i.status === 'cancelled' || i.cancelled_at).length ?? 0;
  let nextStatus: 'open' | 'in_progress' | 'resolved' | 'cancelled' = 'open';
  if (open === 0 && resolved > 0) nextStatus = 'resolved';
  else if (open === 0 && cancelled > 0 && resolved === 0) nextStatus = 'cancelled';
  else if (resolved > 0 && open > 0) nextStatus = 'in_progress';
  const update: Record<string, string | null> = { status: nextStatus };
  update.resolved_at = (nextStatus === 'resolved' || nextStatus === 'cancelled')
    ? new Date().toISOString()
    : null;
  await supabase
    .from('price_review_requests')
    .update(update)
    .eq('id', requestId)
    .eq('organization_id', orgId);
}

export async function deactivatePrice(priceId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const { error } = await supabase
    .from('supplier_prices')
    .update({ active: false })
    .eq('id', priceId)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

// ── getCatalogItemUsage (Fase 2.H — B12) ────────────────────────────────────
// Cuántas veces se usa un ítem de catálogo: en recetas (componentes) y en
// budget_items (revisiones). Para avisar, al editar su precio/marca, que el
// cambio impacta en todos lados (el precio vive en el catálogo, no por uso).
export async function getCatalogItemUsage(catalogItemId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { recipes: 0, budgetItems: 0 };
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
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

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
  revalidatePath(REVALIDATE);
  return { success: true as const, deleted: true as const };
}

// NOTA: la antigua action `acceptCatalogItem` fue eliminada (migración 022).
// La normalización ocurre cuando Compras carga un precio oficial vía
// addSupplierPrice — el acto de cargar oficial ES la aceptación operativa.

// ── cancelPriceRequest / cancelPriceRequestItem ─────────────────────────────
// Permiten cerrar una solicitud (cabecera) o un item individual sin trabajarlo.

export async function cancelPriceRequestItem(itemId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const { error } = await supabase
    .from('price_request_items')
    .update({ status: 'cancelled' })
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .eq('status', 'open');
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function cancelPriceRequest(requestId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const { error } = await supabase
    .from('price_review_requests')
    .update({ status: 'cancelled' })
    .eq('id', requestId)
    .eq('organization_id', orgId)
    .in('status', ['open', 'in_progress']);
  if (error) return { error: error.message };

  // Cancelar items abiertos en cascada (idempotente).
  await supabase
    .from('price_request_items')
    .update({ status: 'cancelled' })
    .eq('request_id', requestId)
    .eq('organization_id', orgId)
    .eq('status', 'open');

  revalidatePath(REVALIDATE);
  return { success: true };
}

// ── refreshPriceRequestStatus ───────────────────────────────────────────────
// Recalcula el estado de la cabecera según los items. El trigger DB cierra
// items individuales al insertar oficial; esta función rolea la cabecera.
//
//   · open         → todos los items abiertos
//   · in_progress  → algún resuelto + algún abierto
//   · resolved     → ningún abierto, al menos uno resuelto
//   · cancelled    → todos cancelados, sin resueltos ni abiertos
export async function refreshPriceRequestStatus(requestId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const { data: items } = await supabase
    .from('price_request_items')
    .select('status')
    .eq('request_id', requestId)
    .eq('organization_id', orgId);

  const open      = items?.filter((i) => i.status === 'open').length      ?? 0;
  const resolved  = items?.filter((i) => i.status === 'resolved').length  ?? 0;
  const cancelled = items?.filter((i) => i.status === 'cancelled').length ?? 0;

  let nextStatus: 'open' | 'in_progress' | 'resolved' | 'cancelled' = 'open';
  if (open === 0 && resolved > 0) nextStatus = 'resolved';
  else if (open === 0 && cancelled > 0 && resolved === 0) nextStatus = 'cancelled';
  else if (resolved > 0 && open > 0) nextStatus = 'in_progress';

  const update: Record<string, string | null> = { status: nextStatus };
  if (nextStatus === 'resolved' || nextStatus === 'cancelled') {
    update.resolved_at = new Date().toISOString();
  } else {
    update.resolved_at = null;
  }
  const { error } = await supabase
    .from('price_review_requests')
    .update(update)
    .eq('id', requestId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true, status: nextStatus };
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
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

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
    const usd_rate = currency === 'USD' ? (args.usdRate ?? null) : null;
    if (currency === 'USD' && (!usd_rate || usd_rate <= 0)) {
      return { error: 'Precio USD requiere cotización válida' };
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
  const { supabase, user, orgId } = await getCtx();
  if (!user) return { error: 'No autenticado' };
  if (!orgId) return { error: 'Sin organización' };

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
    // Fase 2.J (B) — la copia trae las MISMAS marcas/precios de la receta elegida
    // (brand_text + precio elegido + receta de anidados como valores iniciales),
    // pero con las marcas DESBLOQUEADAS (brand_locked=false): el propósito del
    // duplicar de Compras es cambiar marcas. La estructura sigue congelada
    // (created_by_role='compras'); la receta original de OT no se toca.
    const rows = srcComps.map((c) => ({
      organization_id: orgId,
      recipe_id: newRec.id,
      component_item_id: c.component_item_id,
      quantity: c.quantity,
      brand_text: c.brand_text,   // valor inicial (sugerido), pero…
      brand_locked: false,        // …editable en la copia (marca liberada)
      supplier_locked: false,
      supplier_id: c.supplier_id,
      notes: c.notes,
      display_order: c.display_order,
      selected_supplier_price_id: c.selected_supplier_price_id, // mismo precio elegido…
      selected_recipe_id: c.selected_recipe_id,                 // …y receta de anidados
    }));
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

// ── getRecipeCascade (Fase 2.F — B6) ────────────────────────────────────────
// Devuelve el árbol (componentes + anidados + hojas) de UNA receta cualquiera de
// un compuesto, más su total y madurez. Permite que la cascada de Compras muestre
// y edite recetas alternativas (p.ej. una duplicada por Compras) sin recargar la
// página entera. Estructura readonly; lo editable son precios/marcas/selección.
type CascadeNodeDTO = {
  catalogItemId: string;
  designation: string;
  kind: 'simple' | 'composite';
  quantity: number;
  isOfficial?: boolean;
  recipeId?: string | null;
  children?: CascadeNodeDTO[];
  unitId?: string | null;
  brandLocked?: boolean;
  brandText?: string | null;
  componentId?: string;
  selectedSupplierPriceId?: string | null;
};

async function buildCascade(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string, recipeId: string, depth: number, seen: Set<string>,
): Promise<CascadeNodeDTO[]> {
  if (depth > 5 || seen.has(recipeId)) return [];
  seen.add(recipeId);
  const { data: comps } = await supabase
    .from('catalog_item_components')
    .select('id, component_item_id, quantity, display_order, brand_locked, brand_text, selected_supplier_price_id, selected_recipe_id, catalog_items!inner(id, kind, designation, unit_id)')
    .eq('recipe_id', recipeId)
    .eq('organization_id', orgId)
    .order('display_order');
  const nodes: CascadeNodeDTO[] = [];
  for (const c of (comps ?? []) as Array<{
    id: string; component_item_id: string; quantity: number; brand_locked: boolean; brand_text: string | null;
    selected_supplier_price_id: string | null; selected_recipe_id: string | null;
    catalog_items: { id: string; kind: string; designation: string; unit_id: string | null } | { id: string; kind: string; designation: string; unit_id: string | null }[];
  }>) {
    const item = Array.isArray(c.catalog_items) ? c.catalog_items[0] : c.catalog_items;
    if (!item) continue;
    if (item.kind === 'composite') {
      // Fase 2.G (B9) — descender por la receta elegida del anidado si está set.
      let chosenRecipe: string | null = c.selected_recipe_id ?? null;
      if (!chosenRecipe) {
        const { data: def } = await supabase
          .from('catalog_item_recipes').select('id')
          .eq('organization_id', orgId).eq('composite_item_id', item.id).eq('is_default', true).maybeSingle();
        chosenRecipe = def?.id ?? null;
      }
      const children = chosenRecipe ? await buildCascade(supabase, orgId, chosenRecipe, depth + 1, new Set(seen)) : [];
      nodes.push({ catalogItemId: item.id, designation: item.designation, kind: 'composite', quantity: Number(c.quantity), recipeId: chosenRecipe, children });
    } else {
      // Fase 2.I (B1) — "Actualizado" sólo si hay oficial DE LA MARCA FIJA. Con
      // marca fija y sin oficial de esa marca → no es oficial (queda sin precio).
      let offQ = supabase
        .from('supplier_prices').select('id')
        .eq('organization_id', orgId).eq('catalog_item_id', item.id).eq('source', 'oficial').eq('active', true);
      if (c.brand_locked && c.brand_text && c.brand_text.trim()) {
        offQ = offQ.ilike('brand', c.brand_text.trim());
      }
      const { data: off } = await offQ.limit(1).maybeSingle();
      nodes.push({
        catalogItemId: item.id, designation: item.designation, kind: 'simple', quantity: Number(c.quantity),
        isOfficial: !!off?.id, unitId: item.unit_id ?? null, brandLocked: !!c.brand_locked, brandText: c.brand_text ?? null,
        componentId: c.id, selectedSupplierPriceId: c.selected_supplier_price_id ?? null,
      });
    }
  }
  return nodes;
}

const _MAT_RANK: Record<string, number> = { oficial: 0, manual_ot: 1, proyectado: 2, sugerido: 3, sin_precio: 4 };
const _COMP_STATE_TO_MAT: Record<string, string> = { oficial: 'oficial', manual: 'manual_ot', proyectado: 'proyectado', sugerido: 'sugerido', sin_precio: 'sin_precio' };

export async function getRecipeCascade(recipeId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };
  const { data: rec } = await supabase
    .from('catalog_item_recipes').select('id, name').eq('id', recipeId).eq('organization_id', orgId).maybeSingle();
  if (!rec) return { error: 'Composición no encontrada' };
  const { data: pr } = await supabase.rpc('compute_recipe_unit_price', { p_recipe_id: recipeId });
  const row = (Array.isArray(pr) ? pr[0] : pr) as { total?: number | string; components_resolved?: unknown } | null;
  const comps = (Array.isArray(row?.components_resolved) ? row!.components_resolved : []) as Array<{ price_state?: string; missing?: boolean }>;
  let maturity = 'oficial';
  if (comps.length === 0) maturity = 'sin_precio';
  else for (const c of comps) {
    const m = c.missing ? 'sin_precio' : (_COMP_STATE_TO_MAT[c.price_state ?? ''] ?? 'sin_precio');
    if ((_MAT_RANK[m] ?? 4) > (_MAT_RANK[maturity] ?? 0)) maturity = m;
  }
  const nodes = await buildCascade(supabase, orgId, recipeId, 0, new Set());
  return { success: true as const, recipeId: rec.id, recipeName: rec.name, total: Number(row?.total ?? 0), maturity, nodes };
}

// ── selectComponentPrice (Fase 2.F — B1) ────────────────────────────────────
// Fija (o limpia) el supplier_price elegido para un componente de una receta.
// NULL = volver al más barato (default). El trigger 043/041 recalcula la receta
// y propaga a budget_items. Vale tanto desde la cascada de Compras como desde el
// editor de OT (sólo cambia el precio del componente, no la estructura).
export async function selectComponentPrice(componentId: string, supplierPriceId: string | null) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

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

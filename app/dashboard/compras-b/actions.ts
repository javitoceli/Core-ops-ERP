'use server';

import { randomUUID } from 'crypto';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import { dbError } from '@/lib/dbError';
import { netPriceArs } from '@/lib/money';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import {
  ORDER_INVOICE_BUCKET, ORDER_INVOICE_MIME, ORDER_INVOICE_MAX_BYTES, ORDER_INVOICE_MAX_LABEL,
  ORDER_INVOICE_EXT_BY_MIME, signOrderInvoiceUrl,
} from '@/lib/orderInvoices';
import {
  CONSULTA_BUCKET, CONSULTA_MIME, CONSULTA_MAX_BYTES, CONSULTA_MAX_LABEL, CONSULTA_EXT_BY_MIME,
  COMPRAS_B_ATTACHMENTS_EMBED,
} from '@/lib/consultaAttachments';
import {
  monthKey, resolveCoefficient, DEFAULT_INDEX_CODE, DEFAULT_INDEX_MODE,
  type PriceIndexPoint,
} from '@/lib/priceIndex';
import { freezeCaseLines } from './caseFreeze';
import type {
  CaseRow, CaseLineRow, CaseLineOriginRow, QuoteOptionRow, SelectionRow,
  ApprovedItemRow, ConsultationRow, OrderRow, OrderItemRow, OrderArrivalRow,
  OrderInvoiceRow, LineMessageRow, LineMessageAttachmentRow,
  ApprovalRow, ApprovalLineRow, PriceIndexValueRow, SegmentRow, RepriceReasonCode,
  SegmentCompositeShareRow,
} from './types';
import type { SupabaseClient } from '@supabase/supabase-js';

// Reestructura B1 (mig 065): la unidad de aprobación es la ORDEN DE COMPRA
// (purchase_approvals) — aprobación PARCIAL de un subconjunto de líneas. Las
// líneas de órdenes en revisión o aprobadas quedan LOCKEADAS para edición de
// selección (siguen vivas para chat); el resto de la solicitud sigue editable.

/** TRAMOS lockeados de un caso (mig 069): los de órdenes en revisión o
 *  aprobadas, más los RETENIDOS por una orden devuelta sin retomar (mig 081 —
 *  esas cantidades no están disponibles para asignar ni cotizar hasta que se
 *  retome la orden o se elimine su registro). El lock dejó de ser por línea —
 *  una misma línea puede tener un tramo cerrado y otro en cotización a la vez.
 *  excludeApprovalId permite a Gerencia operar el subconjunto que revisa. */
async function lockedSegmentIds(
  supabase: SupabaseClient,
  orgId: string,
  caseId: string,
  excludeApprovalId?: string,
): Promise<Set<string>> {
  const { data: approvals } = await supabase
    .from('purchase_approvals')
    .select('id, status, resumed_at')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .in('status', ['review', 'approved', 'returned']);
  const ids = (approvals ?? [])
    .filter((a) => a.id !== excludeApprovalId)
    .filter((a) => a.status !== 'returned' || !a.resumed_at)
    .map((a) => a.id);
  if (ids.length === 0) return new Set();
  const { data: lines } = await supabase
    .from('purchase_approval_lines')
    .select('segment_id')
    .in('approval_id', ids);
  return new Set(
    (lines ?? []).map((l) => l.segment_id as string | null).filter((v): v is string => !!v),
  );
}

/** Predicado de elegibilidad para las reglas automáticas, POR TRAMO: con
 *  scopeApprovalId (Gerencia sobre la orden EN REVISIÓN) el subconjunto se
 *  deriva SERVER-SIDE de purchase_approval_lines (guardian: el cliente no
 *  define el scope — sin puerta lateral hacia tramos de órdenes aprobadas);
 *  sin scope, todos los tramos de la solicitud salvo los lockeados. */
async function eligibleSegmentFilter(
  supabase: SupabaseClient,
  orgId: string,
  caseId: string,
  scopeApprovalId?: string,
): Promise<{ error: string } | ((segmentId: string) => boolean)> {
  if (scopeApprovalId) {
    const { data: ap } = await supabase
      .from('purchase_approvals')
      .select('id, case_id, status')
      .eq('id', scopeApprovalId).eq('organization_id', orgId).maybeSingle();
    if (!ap || ap.case_id !== caseId) return { error: 'Orden no encontrada' };
    if (ap.status !== 'review') return { error: 'La orden no está en revisión' };
    const { data: apLines } = await supabase
      .from('purchase_approval_lines')
      .select('segment_id')
      .eq('approval_id', scopeApprovalId).eq('organization_id', orgId);
    const scope = new Set(
      (apLines ?? []).map((l) => l.segment_id as string | null).filter((v): v is string => !!v),
    );
    return (id) => scope.has(id);
  }
  const locked = await lockedSegmentIds(supabase, orgId, caseId);
  return (id) => !locked.has(id);
}

// ── TRAMOS (mig 069) ────────────────────────────────────────────────────────

/** Columnas completas del tramo (mig 069 + sellado 070 + stock 072 + reserva 075). */
const SEGMENT_COLS = 'id, case_id, line_id, seq, qty_stock, qty_buy, index_code, index_mode, index_coefficient, index_base_month, index_applied_month, index_base_value, index_applied_value, index_sealed_at, stock_unit_value_ars, stock_reserved_at, stock_delivered_at, stock_reserve_note, quoted_at, created_at';
/** Columnas completas de la cotización (mig 069 + herencia 071). */
const OPTION_COLS = 'id, case_id, line_id, segment_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date, inherited_pending';
/** Columnas del reparto por compuesto (mig 076). */
const SHARE_COLS = 'id, case_id, segment_id, composite_key, composite_catalog_item_id, composite_designation, qty';

/** Datos mínimos de un tramo para validar y escribir. */
type SegmentLite = { id: string; case_id: string; line_id: string; qty_stock: number; qty_buy: number; index_coefficient: number | null };

async function loadSegment(
  supabase: SupabaseClient, orgId: string, segmentId: string,
): Promise<SegmentLite | null> {
  const { data } = await supabase
    .from('purchase_case_line_segments')
    .select('id, case_id, line_id, qty_stock, qty_buy, index_coefficient')
    .eq('id', segmentId).eq('organization_id', orgId).maybeSingle();
  return (data as SegmentLite | null) ?? null;
}

/** A.0.2 — SELLA el coeficiente de índice de los tramos al ENVIARLOS a
 *  aprobación (no al cotizar: mientras el tramo está en cotización el
 *  coeficiente es VIVO y no se persiste). Gerencia revisa un número que no se
 *  mueve. El registro sellado incluye código, modo, meses y el VALOR de índice
 *  de ambos extremos (alimenta el resumen de la solicitud).
 *  T5 — en la MISMA transición se sella la valorización del STOCK
 *  (`stock_unit_value_ars` = precio del proveedor elegido al momento del
 *  envío): misma vida que el coeficiente, se descarta junto con él.
 *  Best-effort: si algo falla el tramo queda sin sello y la UI cae al vivo —
 *  nunca bloquea el envío. */
async function sealSegmentIndex(
  supabase: SupabaseClient, orgId: string, caseId: string, segmentIds: string[],
  globalUsdRate?: number | null,
): Promise<void> {
  if (segmentIds.length === 0) return;
  try {
    const { data: pc } = await supabase
      .from('purchase_cases')
      .select('base_index_month, index_code, index_mode, applied_index_month')
      .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
    if (!pc) return;
    const code = (pc.index_code as string | null) ?? DEFAULT_INDEX_CODE;
    const mode = ((pc.index_mode as string | null) ?? DEFAULT_INDEX_MODE) as 'auto' | 'manual';
    const { data: values } = await supabase
      .from('price_index_values')
      .select('index_code, period_month, value, source, published_at, note')
      .eq('organization_id', orgId).eq('index_code', code);
    const points: PriceIndexPoint[] = (values ?? []).map((v) => ({
      indexCode: v.index_code as string,
      periodMonth: monthKey(v.period_month as string),
      value: Number(v.value),
      source: v.source as 'auto' | 'manual',
      publishedAt: (v.published_at as string | null) ?? null,
      note: (v.note as string | null) ?? null,
    }));
    // Mig 076 — el mes aplicado elegido en la tarjeta gobierna también el
    // sello (mismo mes que el coeficiente vivo); sin elección, mes corriente.
    const applied = pc.applied_index_month
      ? monthKey(pc.applied_index_month as string)
      : monthKey(new Date());
    const coef = resolveCoefficient({
      points, code, baseMonth: pc.base_index_month as string | null, appliedMonth: applied, mode,
    });
    const sealPatch = {
      index_code: code,
      index_mode: mode,
      index_coefficient: coef.coefficient,
      index_base_month: coef.baseMonth,
      index_applied_month: coef.appliedPoint?.periodMonth ?? applied,
      index_base_value: coef.basePoint?.value ?? null,
      index_applied_value: coef.appliedPoint?.value ?? null,
      index_sealed_at: new Date().toISOString(),
    };

    // T5 — valor unitario del stock por tramo: el precio efectivo del
    // proveedor elegido (misma semántica USD que approveOrder: override manual
    // usa su rate stored; los que siguen al global usan el rate del momento).
    const { data: segs } = await supabase
      .from('purchase_case_line_segments')
      .select('id, qty_stock')
      .in('id', segmentIds).eq('organization_id', orgId);
    const withStock = (segs ?? []).filter((s) => Number(s.qty_stock) > 0).map((s) => s.id as string);
    const stockValueById = new Map<string, number>();
    if (withStock.length > 0) {
      const { data: sels } = await supabase
        .from('purchase_item_selections')
        .select('segment_id, selected_option_id')
        .eq('organization_id', orgId).in('segment_id', withStock)
        .not('selected_option_id', 'is', null);
      const optIds = (sels ?? []).map((s) => s.selected_option_id as string);
      const { data: opts } = optIds.length > 0
        ? await supabase.from('purchase_quote_options')
            .select('id, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source')
            .in('id', optIds)
        : { data: [] };
      const optMap = new Map((opts ?? []).map((o) => [o.id as string, o]));
      for (const s of sels ?? []) {
        const o = optMap.get(s.selected_option_id as string);
        if (!o) continue;
        let eff: number = Number(o.net_price_ars ?? 0);
        if (o.currency === 'USD' && o.usd_rate_source !== 'manual'
          && typeof globalUsdRate === 'number' && Number.isFinite(globalUsdRate)) {
          eff = netPriceArs({
            unitPrice: Number(o.unit_price ?? 0), discountPct: Number(o.discount_pct ?? 0),
            currency: 'USD', usdRate: globalUsdRate,
          });
        }
        if (eff > 0) stockValueById.set(s.segment_id as string, eff);
      }
    }

    const plain = segmentIds.filter((id) => !stockValueById.has(id));
    if (plain.length > 0) {
      await supabase
        .from('purchase_case_line_segments')
        .update(sealPatch)
        .in('id', plain).eq('organization_id', orgId)
        .is('index_coefficient', null);
    }
    for (const [id, value] of stockValueById) {
      await supabase
        .from('purchase_case_line_segments')
        .update({ ...sealPatch, stock_unit_value_ars: value })
        .eq('id', id).eq('organization_id', orgId)
        .is('index_coefficient', null);
    }
  } catch {
    // Sin sello: la UI cae al vivo de la solicitud.
  }
}

/** A.0.3 / A.0.5 — DESCARTA el sello de índice de los tramos que una orden
 *  devuelta o anulada libera: vuelven a vivos y el coeficiente vigente los
 *  gobierna de nuevo (se re-sella en el próximo envío). Si falla, el caller
 *  lo reporta inline: un tramo liberado con sello viejo no seguiría al vigente
 *  y quedaría en un limbo silencioso. */
async function discardSegmentIndex(
  supabase: SupabaseClient, orgId: string, segmentIds: string[],
): Promise<{ error?: string }> {
  if (segmentIds.length === 0) return {};
  const { error } = await supabase
    .from('purchase_case_line_segments')
    .update({
      index_code: null, index_mode: null, index_coefficient: null,
      index_base_month: null, index_applied_month: null,
      index_base_value: null, index_applied_value: null,
      index_sealed_at: null, stock_unit_value_ars: null, quoted_at: null,
    })
    .in('id', segmentIds).eq('organization_id', orgId);
  if (error) {
    return dbError('Los tramos se liberaron pero no se pudo descartar su sello de índice', error);
  }
  return {};
}

/** B.5 — FUSIÓN del paquete en armado. Hay UN solo paquete por solicitud: si
 *  al liberarse tramos (orden devuelta o anulada) una línea queda con más de
 *  un tramo EN COTIZACIÓN (el devuelto + el que se estaba armando), se
 *  fusionan en UNO. Sobrevive el tramo con más cotizaciones (empate: menor
 *  seq); absorbe las cantidades de los otros, que se eliminan (sus
 *  cotizaciones —típicamente copias heredadas del sobreviviente— caen por FK
 *  cascade). El envío siguiente lleva todo junto.
 *  `preferIds` fuerza qué tramo sobrevive: al RETOMAR una orden devuelta
 *  (mig 081) tiene que sobrevivir el tramo liberado, porque es el que trae los
 *  proveedores y la elección con los que se había enviado — y porque su fila
 *  de `purchase_approval_lines` (el contenido del registro de la devolución)
 *  cae por cascade si el tramo se borra. */
async function mergeQuotingSiblings(
  supabase: SupabaseClient, orgId: string, caseId: string, freedIds: string[],
  preferIds?: Set<string>,
): Promise<{ error?: string }> {
  if (freedIds.length === 0) return {};
  const { data: freedSegs } = await supabase
    .from('purchase_case_line_segments')
    .select('id, line_id')
    .in('id', freedIds).eq('organization_id', orgId);
  const lineIds = Array.from(new Set((freedSegs ?? []).map((s) => s.line_id as string)));
  if (lineIds.length === 0) return {};

  const [{ data: segs }, locked] = await Promise.all([
    supabase
      .from('purchase_case_line_segments')
      .select('id, line_id, seq, qty_stock, qty_buy')
      .in('line_id', lineIds).eq('organization_id', orgId),
    lockedSegmentIds(supabase, orgId, caseId),
  ]);
  const quotingByLine = new Map<string, { id: string; seq: number; qty_stock: number; qty_buy: number }[]>();
  for (const s of segs ?? []) {
    if (locked.has(s.id as string)) continue;
    const lid = s.line_id as string;
    if (!quotingByLine.has(lid)) quotingByLine.set(lid, []);
    quotingByLine.get(lid)!.push({ id: s.id as string, seq: Number(s.seq), qty_stock: Number(s.qty_stock), qty_buy: Number(s.qty_buy) });
  }
  const conflicted = Array.from(quotingByLine.values()).filter((list) => list.length > 1);
  if (conflicted.length === 0) return {};

  const allIds = conflicted.flat().map((s) => s.id);
  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('segment_id')
    .in('segment_id', allIds).eq('organization_id', orgId);
  const optCount = new Map<string, number>();
  for (const o of opts ?? []) {
    const id = o.segment_id as string;
    optCount.set(id, (optCount.get(id) ?? 0) + 1);
  }

  for (const list of conflicted) {
    const survivor = list.reduce((a, b) => {
      const pa = preferIds?.has(a.id) ?? false;
      const pb = preferIds?.has(b.id) ?? false;
      if (pa !== pb) return pb ? b : a;
      const ca = optCount.get(a.id) ?? 0;
      const cb = optCount.get(b.id) ?? 0;
      if (cb !== ca) return cb > ca ? b : a;
      return b.seq < a.seq ? b : a;
    });
    const absorbed = list.filter((s) => s.id !== survivor.id);
    const qtyStock = list.reduce((s, x) => s + x.qty_stock, 0);
    const qtyBuy = list.reduce((s, x) => s + x.qty_buy, 0);
    const { error: upErr } = await supabase
      .from('purchase_case_line_segments')
      .update({ qty_stock: qtyStock, qty_buy: qtyBuy })
      .eq('id', survivor.id).eq('organization_id', orgId);
    if (upErr) return dbError('Los tramos se liberaron pero no se pudo fusionar el paquete en armado', upErr);
    // Mig 076 — el reparto por compuesto de los absorbidos pasa al
    // sobreviviente (sumando por compuesto) antes de que caigan por cascade.
    const { data: mergedShares } = await supabase
      .from('purchase_case_segment_composite_shares')
      .select(SHARE_COLS)
      .in('segment_id', list.map((s) => s.id)).eq('organization_id', orgId);
    const byKey = new Map<string, SegmentCompositeShareRow>();
    for (const sh of (mergedShares ?? []) as SegmentCompositeShareRow[]) {
      const cur = byKey.get(sh.composite_key);
      if (cur) cur.qty = Number(cur.qty) + Number(sh.qty);
      else byKey.set(sh.composite_key, { ...sh, qty: Number(sh.qty) });
    }
    for (const sh of byKey.values()) {
      const { error: shErr } = await supabase
        .from('purchase_case_segment_composite_shares')
        .upsert({
          organization_id: orgId, case_id: caseId, segment_id: survivor.id,
          composite_key: sh.composite_key,
          composite_catalog_item_id: sh.composite_catalog_item_id,
          composite_designation: sh.composite_designation,
          qty: sh.qty,
        }, { onConflict: 'segment_id,composite_key' });
      if (shErr) return dbError('Los tramos se liberaron pero no se pudo fusionar el paquete en armado', shErr);
    }
    const { error: delErr } = await supabase
      .from('purchase_case_line_segments')
      .delete().in('id', absorbed.map((s) => s.id)).eq('organization_id', orgId);
    if (delErr) return dbError('Los tramos se liberaron pero no se pudo fusionar el paquete en armado', delErr);
  }
  return {};
}


/** A.1 — capacidad SUELTA de una línea: la porción directa (qty_total menos el
 *  aporte de compuestos) y cuánto de ella ya está en tramos. La parte que
 *  proviene de compuestos NO se asigna desde la fila: se asigna asignando el
 *  compuesto (`bagAssignComposite`). Fuente única server-side del techo que la
 *  UI también aplica vía `lineBalance` (segments.ts). */
async function lineDirectCapacity(
  supabase: SupabaseClient,
  orgId: string,
  caseId: string,
  lineId: string,
  qtyTotal: number,
): Promise<{ directTotal: number; looseBySegment: Map<string, number> }> {
  const [{ data: origins }, { data: segs }] = await Promise.all([
    fetchAllRows<{ qty: number }>(() =>
      supabase.from('purchase_case_line_origins')
        .select('qty')
        .eq('organization_id', orgId).eq('case_id', caseId)
        .eq('line_id', lineId).eq('origin_kind', 'component')),
    fetchAllRows<{ id: string; qty_stock: number; qty_buy: number }>(() =>
      supabase.from('purchase_case_line_segments')
        .select('id, qty_stock, qty_buy')
        .eq('organization_id', orgId).eq('line_id', lineId)),
  ]);
  const compositeQty = (origins ?? []).reduce((a, o) => a + Number(o.qty), 0);
  const segIds = (segs ?? []).map((x) => x.id);
  const { data: shares } = segIds.length > 0
    ? await fetchAllRows<{ segment_id: string; qty: number }>(() =>
        supabase.from('purchase_case_segment_composite_shares')
          .select('segment_id, qty')
          .eq('organization_id', orgId).in('segment_id', segIds))
    : { data: [] as { segment_id: string; qty: number }[] };
  const shareSum = new Map<string, number>();
  for (const sh of shares ?? []) {
    shareSum.set(sh.segment_id, (shareSum.get(sh.segment_id) ?? 0) + Number(sh.qty));
  }
  // B.3 — lo CANCELADO/DEVUELTO de un tramo no ocupa la línea: vuelve al
  // saldo (el material no está; con o sin devolución del dinero).
  const { data: cancelledRows } = segIds.length > 0
    ? await fetchAllRows<{ segment_id: string | null; qty_ordered: number }>(() =>
        supabase.from('purchase_order_items')
          .select('segment_id, qty_ordered')
          .eq('organization_id', orgId).in('segment_id', segIds)
          .not('cancelled_at', 'is', null))
    : { data: [] as { segment_id: string | null; qty_ordered: number }[] };
  const cancelledBySeg = new Map<string, number>();
  for (const c of cancelledRows ?? []) {
    if (!c.segment_id) continue;
    cancelledBySeg.set(c.segment_id, (cancelledBySeg.get(c.segment_id) ?? 0) + Number(c.qty_ordered));
  }
  const looseBySegment = new Map<string, number>();
  for (const x of segs ?? []) {
    const occupied = Math.max(
      0,
      Number(x.qty_stock) + Number(x.qty_buy) - (cancelledBySeg.get(x.id) ?? 0),
    );
    // Atribución espejo de segmentEffectiveSplit: lo cancelado come primero
    // la parte suelta (el share efectivo se acota a lo ocupado).
    const shareEff = Math.min(shareSum.get(x.id) ?? 0, occupied);
    looseBySegment.set(x.id, Math.max(0, occupied - shareEff));
  }
  return {
    directTotal: Math.max(0, Number(qtyTotal) - compositeQty),
    looseBySegment,
  };
}

/** Abre un TRAMO nuevo sobre una línea con saldo sin asignar. La cantidad por
 *  defecto es todo lo que queda libre; nunca puede exceder ese remanente.
 *  C.1 (T4) — HERENCIA: si la línea ya tuvo tramos, el nuevo trae los
 *  proveedores Y sus precios del tramo anterior en estado 'heredado sin
 *  validar'. La SELECCIÓN no se hereda (la decisión de compra ES la decisión
 *  del tramo). price_date viaja INTACTO: la antigüedad visible se cuenta desde
 *  que el precio se cargó, no desde que se heredó. */
export async function openSegment(input: {
  caseId: string; lineId: string; qtyBuy?: number; qtyStock?: number;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: line } = await supabase
    .from('purchase_case_lines')
    .select('id, case_id, qty_total')
    .eq('id', input.lineId).eq('case_id', input.caseId).eq('organization_id', orgId).maybeSingle();
  if (!line) return { error: 'Ítem no encontrado' };

  const { data: segs } = await supabase
    .from('purchase_case_line_segments')
    .select('id, seq, qty_stock, qty_buy')
    .eq('line_id', input.lineId).eq('organization_id', orgId);
  // A.1 — lo asignable desde la fila es la porción DIRECTA de la línea.
  const cap = await lineDirectCapacity(supabase, orgId, input.caseId, input.lineId, Number(line.qty_total));
  const directAssigned = (segs ?? []).reduce((s, x) => s + (cap.looseBySegment.get(x.id) ?? 0), 0);
  const free = cap.directTotal - directAssigned;
  if (free <= 1e-9) return { error: 'El ítem no tiene cantidad libre para abrir otro tramo' };

  const qtyStock = Math.max(0, Number(input.qtyStock ?? 0));
  const qtyBuy = input.qtyBuy != null ? Math.max(0, Number(input.qtyBuy)) : free - qtyStock;
  const total = qtyStock + qtyBuy;
  if (total <= 0) return { error: 'La cantidad del tramo debe ser mayor que cero' };
  if (total > free + 1e-9) return { error: 'La cantidad supera el saldo sin asignar del ítem' };

  const nextSeq = (segs ?? []).reduce((m, x) => Math.max(m, Number(x.seq)), 0) + 1;
  const { data, error } = await supabase
    .from('purchase_case_line_segments')
    .insert({
      organization_id: orgId, case_id: input.caseId, line_id: input.lineId,
      seq: nextSeq, qty_stock: qtyStock, qty_buy: qtyBuy, created_by: user.id,
    })
    .select(SEGMENT_COLS)
    .single();
  if (error) return dbError('No se pudo abrir el tramo', error);

  // C.1 (T4) — herencia de proveedores del último tramo con cotizaciones.
  const inheritedOptions = await inheritOptionsInto(
    supabase, orgId, input.caseId, input.lineId, (data as SegmentRow).id,
    (segs ?? []).map((s) => ({ id: s.id as string, seq: Number(s.seq) })),
  );
  return { success: true as const, segment: data as SegmentRow, inheritedOptions };
}

/** C.1 (T4) — copia al tramo nuevo las cotizaciones del ÚLTIMO tramo (mayor
 *  seq) que tenga alguna, en estado 'heredado sin validar'. Best-effort: si la
 *  copia falla el tramo queda abierto sin herencia (ahorra tipeo, no es
 *  condición del tramo). price_date viaja INTACTO (antigüedad real). */
async function inheritOptionsInto(
  supabase: SupabaseClient, orgId: string, caseId: string, lineId: string,
  targetSegmentId: string, prevSegs: { id: string; seq: number }[],
): Promise<QuoteOptionRow[]> {
  if (prevSegs.length === 0) return [];
  const { data: prevOpts } = await supabase
    .from('purchase_quote_options')
    .select(OPTION_COLS)
    .eq('organization_id', orgId).eq('line_id', lineId)
    .in('segment_id', prevSegs.map((s) => s.id));
  const seqById = new Map(prevSegs.map((s) => [s.id, s.seq]));
  let srcSegId: string | null = null;
  for (const o of (prevOpts ?? []) as QuoteOptionRow[]) {
    if (!o.segment_id) continue;
    if (srcSegId == null || (seqById.get(o.segment_id) ?? 0) > (seqById.get(srcSegId) ?? 0)) {
      srcSegId = o.segment_id;
    }
  }
  const src = ((prevOpts ?? []) as QuoteOptionRow[]).filter((o) => o.segment_id === srcSegId);
  if (src.length === 0) return [];
  const rows = src.map((o) => ({
    organization_id: orgId, case_id: caseId, line_id: lineId,
    segment_id: targetSegmentId, slot: o.slot,
    supplier_id: o.supplier_id, supplier_name_snapshot: o.supplier_name_snapshot,
    brand: o.brand, alt_brand: o.alt_brand,
    currency: o.currency, unit_price: o.unit_price, discount_pct: o.discount_pct,
    net_price_ars: o.net_price_ars, usd_rate: o.usd_rate, usd_rate_source: o.usd_rate_source,
    lead_time_days: o.lead_time_days, availability: o.availability, notes: o.notes,
    price_date: o.price_date,
    inherited_pending: true,
  }));
  const { data: created } = await supabase
    .from('purchase_quote_options')
    .insert(rows)
    .select(OPTION_COLS);
  return (created ?? []) as QuoteOptionRow[];
}

/** Punto 2 — al DORMIR un tramo (cantidad a cero) el trabajo NO se pierde:
 *  sus cotizaciones quedan marcadas como HEREDADAS sin validar (al re-asignar
 *  reaparecen con su antigüedad, igual que la herencia entre tramos) y la
 *  selección se limpia (la decisión de compra es la decisión del tramo). */
async function parkSegmentWork(
  supabase: SupabaseClient, orgId: string, segmentIds: string[],
): Promise<void> {
  if (segmentIds.length === 0) return;
  await supabase
    .from('purchase_quote_options')
    .update({ inherited_pending: true })
    .in('segment_id', segmentIds).eq('organization_id', orgId);
  await supabase
    .from('purchase_item_selections')
    .update({ selected_option_id: null, fixed_manually: false, reason: null, reason_text: null, fixed_by: null, fixed_at: null })
    .in('segment_id', segmentIds).eq('organization_id', orgId);
}

/** Cantidad del tramo → 0: si tiene cotizaciones queda DURMIENTE (qty 0,
 *  precios preservados como heredados); sin cotizaciones se elimina (no hay
 *  trabajo que preservar). Devuelve qué pasó para el reflejo optimista. */
async function zeroOrDeleteSegment(
  supabase: SupabaseClient, orgId: string, segmentId: string,
): Promise<{ error?: string; kept?: boolean }> {
  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id').eq('segment_id', segmentId).eq('organization_id', orgId).limit(1);
  if ((opts ?? []).length > 0) {
    const { error } = await supabase
      .from('purchase_case_line_segments')
      .update({ qty_stock: 0, qty_buy: 0 })
      .eq('id', segmentId).eq('organization_id', orgId);
    if (error) return dbError('No se pudo guardar la cantidad del tramo', error);
    await parkSegmentWork(supabase, orgId, [segmentId]);
    // El reparto por compuesto de un durmiente también queda en cero.
    await supabase.from('purchase_case_segment_composite_shares')
      .delete().eq('segment_id', segmentId).eq('organization_id', orgId);
    return { kept: true };
  }
  const { error } = await supabase
    .from('purchase_case_line_segments')
    .delete().eq('id', segmentId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo eliminar el tramo', error);
  return { kept: false };
}

/** Reparte la cantidad de un tramo EN COTIZACIÓN entre stock y compra. La
 *  partición ocurre acá, ANTES de cotizar — nunca después de aprobar.
 *  Punto 2: total 0 NO destruye los precios cargados — el tramo queda
 *  durmiente (o se elimina si no tenía cotizaciones). */
export async function setSegmentQty(input: {
  segmentId: string; qtyStock: number; qtyBuy: number;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const seg = await loadSegment(supabase, orgId, input.segmentId);
  if (!seg) return { error: 'Tramo no encontrado' };
  const locked = await lockedSegmentIds(supabase, orgId, seg.case_id);
  if (locked.has(seg.id)) return { error: 'El tramo está en una orden de compra — su cantidad quedó congelada' };

  const qtyStock = Math.max(0, Number(input.qtyStock ?? 0));
  const qtyBuy = Math.max(0, Number(input.qtyBuy ?? 0));
  const total = qtyStock + qtyBuy;
  if (total <= 1e-9) {
    const r = await zeroOrDeleteSegment(supabase, orgId, seg.id);
    if (r.error) return { error: r.error };
    return { success: true as const, kept: r.kept };
  }

  const { data: line } = await supabase
    .from('purchase_case_lines').select('qty_total').eq('id', seg.line_id).maybeSingle();
  // A.1 — el techo del tramo es: lo que aportan los compuestos a ESTE tramo
  // (su piso, intocable desde la fila) + la porción directa que quede libre.
  const capInfo = await lineDirectCapacity(
    supabase, orgId, seg.case_id, seg.line_id, Number(line?.qty_total ?? 0),
  );
  let otherLoose = 0;
  for (const [segId, loose] of capInfo.looseBySegment) {
    if (segId !== seg.id) otherLoose += loose;
  }
  const myShareFloor = Math.max(
    0,
    Number(seg.qty_stock) + Number(seg.qty_buy) - (capInfo.looseBySegment.get(seg.id) ?? 0),
  );
  const cap = myShareFloor + Math.max(0, capInfo.directTotal - otherLoose);
  if (total > cap + 1e-9) return { error: 'La cantidad supera lo que queda del ítem' };

  const { error } = await supabase
    .from('purchase_case_line_segments')
    .update({ qty_stock: qtyStock, qty_buy: qtyBuy })
    .eq('id', seg.id).eq('organization_id', orgId);
  if (error) return dbError('No se pudo guardar la cantidad del tramo', error);

  // Guardian (MP §8) — el reparto por compuesto nunca puede superar la
  // cantidad del tramo: si la reducción dejó Σ shares > total, se escala cada
  // share proporcionalmente (espejo server-side del piso que aplica la UI).
  const { data: segShares } = await supabase
    .from('purchase_case_segment_composite_shares')
    .select('id, qty')
    .eq('segment_id', seg.id).eq('organization_id', orgId);
  const shareSum = (segShares ?? []).reduce((acc, x) => acc + Number(x.qty), 0);
  if (shareSum > total + 1e-9 && shareSum > 0) {
    const factor = total / shareSum;
    for (const sh of segShares ?? []) {
      await supabase
        .from('purchase_case_segment_composite_shares')
        .update({ qty: Number(sh.qty) * factor })
        .eq('id', sh.id).eq('organization_id', orgId);
    }
  }
  return { success: true as const, kept: true };
}

/** B.2 — atajos por categoría de la pestaña Solicitud. 'all' asigna el saldo
 *  completo de cada ítem de la categoría (absorbe el saldo libre en su tramo
 *  en cotización, creándolo si no existe — con herencia T4); 'none' quita la
 *  asignación SUELTA (directa) de la categoría SIN destruir precios (punto 2):
 *  cada tramo baja hasta su piso de reparto por compuesto; sin compuesto ni
 *  cotizaciones se elimina, con cotizaciones queda durmiente. */
async function bagAssignLines(
  supabase: SupabaseClient,
  userId: string,
  orgId: string,
  caseId: string,
  /** null = toda la solicitud; { name } = una categoría (name null = sin categoría). */
  category: { name: string | null } | null,
  mode: 'all' | 'none',
): Promise<{ error?: string; affected?: number }> {
  let linesQ = supabase
    .from('purchase_case_lines')
    .select('id, qty_total')
    .eq('case_id', caseId).eq('organization_id', orgId);
  if (category) {
    linesQ = category.name == null ? linesQ.is('category_name', null) : linesQ.eq('category_name', category.name);
  }
  const { data: lines } = await fetchAllRows<{ id: string; qty_total: number }>(() => linesQ);
  if (!lines || lines.length === 0) {
    return category ? { error: 'Categoría sin ítems' } : { affected: 0 };
  }
  const lineIds = lines.map((l) => l.id);

  const [{ data: segs }, locked, { data: compOrigins }] = await Promise.all([
    fetchAllRows<{ id: string; line_id: string; seq: number; qty_stock: number; qty_buy: number }>(() =>
      supabase
        .from('purchase_case_line_segments')
        .select('id, line_id, seq, qty_stock, qty_buy')
        .eq('organization_id', orgId).in('line_id', lineIds)),
    lockedSegmentIds(supabase, orgId, caseId),
    // A.1 — aporte de COMPUESTOS por línea: NO es cantidad asignable como
    // suelta (se asigna asignando el compuesto). Sin esto, "asignar todo"
    // cargaba el aporte del compuesto como suelto y los componentes aparecían
    // explotados en la planilla sin compuesto asignado.
    fetchAllRows<{ line_id: string; qty: number }>(() =>
      supabase.from('purchase_case_line_origins')
        .select('line_id, qty')
        .eq('organization_id', orgId).eq('case_id', caseId)
        .eq('origin_kind', 'component')),
  ]);
  const compositeQtyByLine = new Map<string, number>();
  for (const o of compOrigins ?? []) {
    compositeQtyByLine.set(o.line_id, (compositeQtyByLine.get(o.line_id) ?? 0) + Number(o.qty));
  }
  const segsByLine = new Map<string, { id: string; line_id: string; seq: number; qty_stock: number; qty_buy: number }[]>();
  for (const s of segs ?? []) {
    if (!segsByLine.has(s.line_id)) segsByLine.set(s.line_id, []);
    segsByLine.get(s.line_id)!.push(s);
  }
  // Reparto por compuesto de TODOS los tramos del alcance: la parte suelta de
  // un tramo es su total menos lo que aportan los compuestos.
  const allSegIds = (segs ?? []).map((s) => s.id);
  const { data: allShares } = allSegIds.length > 0
    ? await fetchAllRows<{ segment_id: string; qty: number }>(() =>
        supabase.from('purchase_case_segment_composite_shares')
          .select('segment_id, qty')
          .eq('organization_id', orgId).in('segment_id', allSegIds))
    : { data: [] as { segment_id: string; qty: number }[] };
  const shareSumBySeg = new Map<string, number>();
  for (const sh of allShares ?? []) {
    shareSumBySeg.set(sh.segment_id, (shareSumBySeg.get(sh.segment_id) ?? 0) + Number(sh.qty));
  }
  // B.3 — lo cancelado/devuelto vuelve al saldo también en la asignación masiva.
  const { data: cancelledRows } = allSegIds.length > 0
    ? await fetchAllRows<{ segment_id: string | null; qty_ordered: number }>(() =>
        supabase.from('purchase_order_items')
          .select('segment_id, qty_ordered')
          .eq('organization_id', orgId).in('segment_id', allSegIds)
          .not('cancelled_at', 'is', null))
    : { data: [] as { segment_id: string | null; qty_ordered: number }[] };
  const cancelledBySeg = new Map<string, number>();
  for (const c of cancelledRows ?? []) {
    if (!c.segment_id) continue;
    cancelledBySeg.set(c.segment_id, (cancelledBySeg.get(c.segment_id) ?? 0) + Number(c.qty_ordered));
  }
  const looseOf = (s: { id: string; qty_stock: number; qty_buy: number }) => {
    const occupied = Math.max(
      0, Number(s.qty_stock) + Number(s.qty_buy) - (cancelledBySeg.get(s.id) ?? 0));
    return Math.max(0, occupied - Math.min(shareSumBySeg.get(s.id) ?? 0, occupied));
  };

  if (mode === 'none') {
    const openIds = (segs ?? []).filter((s) => !locked.has(s.id)).map((s) => s.id);
    if (openIds.length === 0) return { affected: 0 };
    // Piso por reparto de compuesto: quitar la categoría sólo libera lo suelto.
    const { data: shareRows } = await fetchAllRows<{ segment_id: string; qty: number }>(() =>
      supabase.from('purchase_case_segment_composite_shares')
        .select('segment_id, qty')
        .eq('organization_id', orgId).in('segment_id', openIds));
    const shareFloor = new Map<string, number>();
    for (const sh of shareRows ?? []) {
      shareFloor.set(sh.segment_id, (shareFloor.get(sh.segment_id) ?? 0) + Number(sh.qty));
    }
    let affected = 0;
    for (const s of segs ?? []) {
      if (locked.has(s.id)) continue;
      const floor = shareFloor.get(s.id) ?? 0;
      const total = Number(s.qty_stock) + Number(s.qty_buy);
      if (total <= floor + 1e-9 && total > 1e-9) continue; // ya está en el piso
      if (floor > 1e-9) {
        const { error } = await supabase
          .from('purchase_case_line_segments')
          .update({ qty_stock: 0, qty_buy: floor })
          .eq('id', s.id).eq('organization_id', orgId);
        if (error) return dbError('No se pudo quitar la asignación de la categoría', error);
      } else {
        const r = await zeroOrDeleteSegment(supabase, orgId, s.id);
        if (r.error) return { error: r.error };
      }
      affected++;
    }
    return { affected };
  }

  let affected = 0;
  for (const l of lines) {
    const own = segsByLine.get(l.id) ?? [];
    // A.1 — el techo de la asignación SUELTA es la porción directa de la
    // línea (qty_total − aporte de compuestos), y lo ya asignado se cuenta
    // sólo por su parte suelta.
    const directTotal = Math.max(0, Number(l.qty_total) - (compositeQtyByLine.get(l.id) ?? 0));
    const directAssigned = own.reduce((s, x) => s + looseOf(x), 0);
    const free = directTotal - directAssigned;
    if (free <= 1e-9) continue;
    const open = own.find((s) => !locked.has(s.id)) ?? null;
    if (open) {
      const { error } = await supabase
        .from('purchase_case_line_segments')
        .update({ qty_buy: Number(open.qty_buy) + free })
        .eq('id', open.id).eq('organization_id', orgId);
      if (error) return dbError('No se pudo asignar el saldo de la categoría', error);
    } else {
      const nextSeq = own.reduce((m, x) => Math.max(m, Number(x.seq)), 0) + 1;
      const { data: created, error } = await supabase
        .from('purchase_case_line_segments')
        .insert({
          organization_id: orgId, case_id: caseId, line_id: l.id,
          seq: nextSeq, qty_stock: 0, qty_buy: free, created_by: userId,
        })
        .select('id').single();
      if (error) return dbError('No se pudo asignar el saldo de la categoría', error);
      await inheritOptionsInto(
        supabase, orgId, caseId, l.id, created.id,
        own.map((s) => ({ id: s.id, seq: Number(s.seq) })),
      );
    }
    affected++;
  }
  return { affected };
}

/** B.2 — asignación de la bolsa EN BLOQUE (global o por categoría), con los
 *  COMPUESTOS incluidos. 'all' asigna primero cada compuesto del alcance a su
 *  máximo (el reparto queda atribuido al compuesto) y después el saldo suelto
 *  de cada línea; 'none' revierte en el mismo orden (los compuestos liberan su
 *  piso y lo suelto termina de vaciar; punto 2 — sin destruir precios). */
export async function setBagAssignment(
  caseId: string,
  mode: 'all' | 'none',
  /** Sin argumento = toda la solicitud; { name } = una categoría. */
  category?: { name: string | null },
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  // Compuestos del alcance (mig 077 — la categoría del compuesto viaja en el origen).
  let originsQ = supabase
    .from('purchase_case_line_origins')
    .select('composite_catalog_item_id, composite_designation, composite_category_name')
    .eq('organization_id', orgId).eq('case_id', caseId)
    .eq('origin_kind', 'component');
  if (category) {
    originsQ = category.name == null
      ? originsQ.is('composite_category_name', null)
      : originsQ.eq('composite_category_name', category.name);
  }
  const { data: comps } = await fetchAllRows<{
    composite_catalog_item_id: string | null;
    composite_designation: string | null;
    composite_category_name: string | null;
  }>(() => originsQ);
  const keys = Array.from(new Set(
    (comps ?? []).map((o) => o.composite_catalog_item_id ?? o.composite_designation ?? 'compuesto'),
  ));

  for (const key of keys) {
    const r = await bagAssignComposite(supabase, user.id, orgId, caseId, key, mode === 'all' ? 'max' : 0);
    if (r.error) return { error: r.error };
  }
  const r = await bagAssignLines(supabase, user.id, orgId, caseId, category ?? null, mode);
  if (r.error) return { error: r.error };
  return { success: true as const };
}

// ── Punto 6 — asignación por COMPUESTO en la bolsa (mig 076) ────────────────

/** Asigna la cantidad de un COMPUESTO armado (paso 1): reparte A × cantidad
 *  por unidad a cada línea componente (sobre su tramo en cotización, creándolo
 *  o despertándolo si hace falta) y registra el reparto exacto en
 *  purchase_case_segment_composite_shares. Poner 0 libera lo aportado por el
 *  compuesto SIN destruir precios (los tramos que quedan en 0 duermen). */
export async function setCompositeAssignment(input: {
  caseId: string;
  compositeKey: string;
  qty: number;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const r = await bagAssignComposite(
    supabase, user.id, orgId, input.caseId, input.compositeKey,
    Math.max(0, Number(input.qty) || 0),
  );
  if (r.error) return { error: r.error };
  return { success: true as const, applied: r.applied };
}

async function bagAssignComposite(
  supabase: SupabaseClient,
  userId: string,
  orgId: string,
  caseId: string,
  compositeKey: string,
  /** 'max' = asignar todo lo que los saldos de los componentes permitan. */
  target: number | 'max',
): Promise<{ error?: string; applied?: number }> {
  const { data: origins } = await fetchAllRows<CaseLineOriginRow>(() =>
    supabase.from('purchase_case_line_origins')
      .select('id, case_id, line_id, budget_item_id, origin_kind, composite_catalog_item_id, composite_designation, composite_category_name, composite_qty, per_unit_qty, qty, ref_unit_price_ars')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .eq('origin_kind', 'component'));
  const mine = (origins ?? []).filter(
    (o) => (o.composite_catalog_item_id ?? o.composite_designation ?? '') === compositeKey,
  );
  if (mine.length === 0) return { error: 'Compuesto no encontrado en la solicitud' };

  // Unidades pedidas del compuesto (una vez por budget_item) y aporte por línea.
  const seenBudget = new Set<string>();
  let compositeQty = 0;
  for (const o of mine) {
    const bid = o.budget_item_id ?? o.id;
    if (seenBudget.has(bid)) continue;
    seenBudget.add(bid);
    compositeQty += Number(o.composite_qty ?? 0);
  }
  if (compositeQty <= 1e-9) return { error: 'El compuesto no tiene cantidad pedida' };
  const qtyByLine = new Map<string, number>();
  for (const o of mine) {
    qtyByLine.set(o.line_id, (qtyByLine.get(o.line_id) ?? 0) + Number(o.qty));
  }
  const perUnitByLine = new Map<string, number>();
  for (const [lineId, q] of qtyByLine) perUnitByLine.set(lineId, q / compositeQty);
  const lineIds = Array.from(perUnitByLine.keys());

  const [{ data: lines }, { data: segs }, locked] = await Promise.all([
    fetchAllRows<{ id: string; qty_total: number }>(() =>
      supabase.from('purchase_case_lines')
        .select('id, qty_total')
        .eq('organization_id', orgId).in('id', lineIds)),
    fetchAllRows<{ id: string; line_id: string; seq: number; qty_stock: number; qty_buy: number }>(() =>
      supabase.from('purchase_case_line_segments')
        .select('id, line_id, seq, qty_stock, qty_buy')
        .eq('organization_id', orgId).in('line_id', lineIds)),
    lockedSegmentIds(supabase, orgId, caseId),
  ]);
  const lineQtyTotal = new Map((lines ?? []).map((l) => [l.id, Number(l.qty_total)]));
  const segsByLine = new Map<string, { id: string; line_id: string; seq: number; qty_stock: number; qty_buy: number }[]>();
  for (const s of segs ?? []) {
    if (!segsByLine.has(s.line_id)) segsByLine.set(s.line_id, []);
    segsByLine.get(s.line_id)!.push(s);
  }
  const openByLine = new Map<string, { id: string; line_id: string; seq: number; qty_stock: number; qty_buy: number }>();
  for (const [lineId, own] of segsByLine) {
    const open = own.find((s) => !locked.has(s.id));
    if (open) openByLine.set(lineId, open);
  }
  const openIds = Array.from(openByLine.values()).map((s) => s.id);
  const { data: shareRows } = openIds.length > 0
    ? await fetchAllRows<SegmentCompositeShareRow>(() =>
        supabase.from('purchase_case_segment_composite_shares')
          .select(SHARE_COLS)
          .eq('organization_id', orgId).in('segment_id', openIds))
    : { data: [] as SegmentCompositeShareRow[] };
  const myShareBySegment = new Map<string, number>();
  for (const sh of shareRows ?? []) {
    if (sh.composite_key === compositeKey) {
      myShareBySegment.set(sh.segment_id, Number(sh.qty));
    }
  }

  // Tope real: lo que el saldo de CADA componente permite (el share actual se
  // libera al recalcular) y las unidades pedidas del compuesto.
  let maxAssignable = compositeQty;
  for (const [lineId, perUnit] of perUnitByLine) {
    if (perUnit <= 1e-12) continue;
    const own = segsByLine.get(lineId) ?? [];
    const assigned = own.reduce((s, x) => s + Number(x.qty_stock) + Number(x.qty_buy), 0);
    const open = openByLine.get(lineId);
    const currentShare = open ? (myShareBySegment.get(open.id) ?? 0) : 0;
    const capacity = (lineQtyTotal.get(lineId) ?? 0) - assigned + currentShare;
    maxAssignable = Math.min(maxAssignable, capacity / perUnit);
  }
  const applied = Math.max(0, Math.min(target === 'max' ? Infinity : target, Math.max(0, maxAssignable)));

  const meta = mine[0];
  for (const [lineId, perUnit] of perUnitByLine) {
    const share = applied * perUnit;
    let open = openByLine.get(lineId) ?? null;
    const currentShare = open ? (myShareBySegment.get(open.id) ?? 0) : 0;
    const delta = share - currentShare;
    if (Math.abs(delta) < 1e-9) continue;

    if (!open) {
      const own = segsByLine.get(lineId) ?? [];
      const nextSeq = own.reduce((m, x) => Math.max(m, Number(x.seq)), 0) + 1;
      const { data: created, error } = await supabase
        .from('purchase_case_line_segments')
        .insert({
          organization_id: orgId, case_id: caseId, line_id: lineId,
          seq: nextSeq, qty_stock: 0, qty_buy: 0, created_by: userId,
        })
        .select('id, line_id, seq, qty_stock, qty_buy').single();
      if (error) return dbError('No se pudo asignar el compuesto', error);
      open = created as { id: string; line_id: string; seq: number; qty_stock: number; qty_buy: number };
      await inheritOptionsInto(
        supabase, orgId, caseId, lineId, created.id,
        own.map((s) => ({ id: s.id, seq: Number(s.seq) })),
      );
    }

    const total = Number(open!.qty_stock) + Number(open!.qty_buy) + delta;
    const newTotal = Math.max(0, total);
    const newStock = Math.min(Number(open!.qty_stock), newTotal);
    const newBuy = newTotal - newStock;
    if (newTotal <= 1e-9) {
      const r = await zeroOrDeleteSegment(supabase, orgId, open!.id);
      if (r.error) return { error: r.error };
      continue; // el share cayó con el tramo (delete/limpieza del durmiente)
    }
    const { error: upErr } = await supabase
      .from('purchase_case_line_segments')
      .update({ qty_stock: newStock, qty_buy: newBuy })
      .eq('id', open!.id).eq('organization_id', orgId);
    if (upErr) return dbError('No se pudo asignar el compuesto', upErr);

    if (share <= 1e-9) {
      await supabase.from('purchase_case_segment_composite_shares')
        .delete().eq('segment_id', open!.id).eq('composite_key', compositeKey)
        .eq('organization_id', orgId);
    } else {
      const { error: shErr } = await supabase
        .from('purchase_case_segment_composite_shares')
        .upsert({
          organization_id: orgId, case_id: caseId, segment_id: open!.id,
          composite_key: compositeKey,
          composite_catalog_item_id: meta.composite_catalog_item_id,
          composite_designation: meta.composite_designation,
          qty: share,
        }, { onConflict: 'segment_id,composite_key' });
      if (shErr) return dbError('No se pudo asignar el compuesto', shErr);
    }
  }
  return { applied };
}

/** B.6 — reserva de la porción de STOCK de un tramo (Seguimiento): sellos
 *  reservada / entregada + observación corta opcional (mig 080). Seguimiento
 *  puro: no toca precios ni cantidades congeladas, por eso también opera
 *  sobre tramos ya aprobados/pagados. */
export async function setSegmentStockReserve(
  segmentId: string,
  patch: { reserved?: boolean; delivered?: boolean; note?: string | null },
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const seg = await loadSegment(supabase, orgId, segmentId);
  if (!seg) return { error: 'Tramo no encontrado' };
  if (Number(seg.qty_stock) <= 1e-9) return { error: 'El tramo no tiene stock declarado' };

  const update: Record<string, string | null> = {};
  const now = new Date().toISOString();
  if (patch.reserved !== undefined) update.stock_reserved_at = patch.reserved ? now : null;
  if (patch.delivered !== undefined) update.stock_delivered_at = patch.delivered ? now : null;
  if (patch.note !== undefined) update.stock_reserve_note = patch.note?.trim().slice(0, 200) || null;
  if (Object.keys(update).length === 0) return { success: true as const };

  const { error } = await supabase
    .from('purchase_case_line_segments')
    .update(update)
    .eq('id', segmentId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo actualizar la reserva de stock', error);
  return { success: true as const };
}

// Tanda C — Optimistic UI: las mutaciones NO hacen revalidatePath global.
// El cliente refleja la mutación de forma optimista y reconcilia con
// getCaseData() (reload acotado al caso afectado). La DB es la fuente de verdad.
//
// Tanda 1 (mig 059) — la unidad de trabajo del caso es la LÍNEA de la planilla
// congelada (purchase_case_lines): opciones, selecciones y aprobados cuelgan de
// line_id. La agrupación V1.3 por siblings desaparece (la consolidación es real).

// ── Casos ────────────────────────────────────────────────────────────────────

/** Crea (o devuelve) el caso de compra para una revisión aceptada y congela su
 *  planilla (explosión de compuestos + consolidación + referencia cotizada). */
export async function ensurePurchaseCase(projectId: string, revisionId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: rev } = await supabase
    .from('budget_revisions')
    .select('id, project_id, status, organization_id, emitted_at')
    .eq('id', revisionId).eq('organization_id', orgId).maybeSingle();
  if (!rev) return { error: 'Revisión no encontrada' };
  if (rev.project_id !== projectId) return { error: 'Revisión no pertenece al proyecto' };
  const ALLOWED = ['aceptada_cliente', 'aceptado'];
  if (!ALLOWED.includes(rev.status))
    return { error: 'La revisión no está habilitada para Compras B (sólo revisiones aceptadas por el cliente)' };

  // T1 (mig 068) — MES BASE de la indexación: mes del congelamiento de la
  // cotización al ENVIARLA al cliente. `emitted_at` se reescribe en cada envío,
  // así que es el mes del ÚLTIMO envío congelado, que es lo que pide el modelo.
  // Sin emitted_at queda null: sin mes base no hay indexación y la UI lo dice
  // (nunca se adivina un mes).
  const baseIndexMonth = rev.emitted_at ? monthKey(new Date(rev.emitted_at)) : null;

  let caseId: string;
  const { data: existing } = await supabase
    .from('purchase_cases')
    .select('id, base_index_month')
    .eq('revision_id', revisionId).maybeSingle();
  if (existing) {
    caseId = existing.id;
    // Idempotente: completa el mes base de casos creados antes de la mig 068
    // (o de revisiones que se enviaron después de crearse el caso). Sólo
    // escribe donde está vacío — nunca pisa un mes base editado a mano.
    if (!existing.base_index_month && baseIndexMonth) {
      await supabase.from('purchase_cases')
        .update({ base_index_month: baseIndexMonth, base_index_month_source: 'cotizacion' })
        .eq('id', caseId).eq('organization_id', orgId);
    }
  } else {
    const { data: created, error } = await supabase
      .from('purchase_cases')
      .insert({
        organization_id: orgId,
        project_id: projectId,
        revision_id: revisionId,
        status: 'pending_pricing',
        created_by: user.id,
        base_index_month: baseIndexMonth,
        base_index_month_source: baseIndexMonth ? 'cotizacion' : null,
      })
      .select('id').single();
    if (error) return dbError('No se pudo crear la solicitud de compra', error);
    caseId = created.id;
  }

  // Congelar la planilla si aún no existe (idempotente). Cubre también los
  // casos creados antes de la mig 059.
  const frozen = await freezeCaseLines(supabase, orgId, caseId, revisionId);
  if (frozen.error) return { error: `No se pudo congelar la planilla: ${frozen.error}` };

  return { success: true, caseId };
}

/** Autorización urgente: permite trabajar tracking sin OK Gerencia formal. */
export async function setUrgentAuthorization(caseId: string, note: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const { error } = await supabase.from('purchase_cases')
    .update({
      urgent_authorization_at: new Date().toISOString(),
      urgent_authorization_by: user.id,
      urgent_authorization_note: note?.trim() || null,
    })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo guardar la autorización urgente', error);
  return { success: true };
}

/** B1 — Solicita a Gerencia la aprobación de una ORDEN: el subconjunto de
 *  líneas con selección que aún no está en otra orden. Crea la aprobación en
 *  'review' y lockea esas líneas; el resto de la solicitud sigue editable.
 *  Mig 080: pueden convivir VARIAS órdenes en revisión por solicitud — la
 *  protección contra el doble envío es el lock por tramo (un tramo en una
 *  orden en revisión o aprobada no vuelve a la mesa), no un bloqueo global.
 *  C3 — scopeSegmentIds (selección por switches de Estrategia): la orden se
 *  genera SOLO con esos tramos; todos deben estar vivos y con selección de
 *  proveedor (si alguno tildado no tiene selección, error legible). */
export async function requestOrderApproval(
  caseId: string,
  scopeSegmentIds?: string[],
  /** T5 — dólar global del momento: sella la valorización del stock de los
   *  slots USD que siguen al global (los override usan su rate propio). */
  globalUsdRate?: number | null,
  /** Mig 081 — con una devolución RETOMADA activa, el envío puede salir como
   *  CORRECCIÓN de esa orden devuelta (Gerencia la ve marcada como tal) o como
   *  orden nueva sin vínculo. Debe ser la devolución retomada activa del caso. */
  correctsApprovalId?: string | null,
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status')
    .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Solicitud no encontrada' };
  if (pc.status === 'closed' || pc.status === 'superseded') {
    return { error: 'La solicitud está cerrada' };
  }

  const locked = await lockedSegmentIds(supabase, orgId, caseId);
  // fetchAllRows (§13): los tramos del caso pueden superar el cap de 1000 filas
  // de PostgREST — truncarlos rechazaría scopes válidos o dejaría stock afuera.
  const [{ data: sels }, { data: caseSegRows }] = await Promise.all([
    supabase
      .from('purchase_item_selections')
      .select('segment_id, selected_option_id')
      .eq('case_id', caseId).eq('organization_id', orgId)
      .not('segment_id', 'is', null)
      .not('selected_option_id', 'is', null),
    fetchAllRows<{ id: string; line_id: string; qty_buy: number; qty_stock: number }>(() => supabase
      .from('purchase_case_line_segments')
      .select('id, line_id, qty_buy, qty_stock')
      .eq('case_id', caseId).eq('organization_id', orgId)),
  ]);
  // Mig 076 — un tramo DURMIENTE (cantidad total 0, sólo retiene precios) no
  // participa del envío: ni como tildado ni como enteramente-de-stock.
  const dormant = new Set(
    (caseSegRows ?? [])
      .filter((s) => Number(s.qty_buy) + Number(s.qty_stock) <= 1e-9)
      .map((s) => s.id as string),
  );
  const selectedLive = new Set(
    (sels ?? [])
      .map((s) => s.segment_id as string)
      .filter((id) => !locked.has(id) && !dormant.has(id)),
  );
  const buyQtyById = new Map((caseSegRows ?? []).map((s) => [s.id as string, Number(s.qty_buy)]));
  const lineBySegment = new Map((caseSegRows ?? []).map((s) => [s.id as string, s.line_id as string]));
  // T6.A — un tramo enteramente de STOCK (qty_buy = 0, con stock declarado) se
  // envía SIN proveedor: no se gasta plata; sin elegido, el stock se valoriza
  // a la referencia indexada. Con cantidad a comprar > 0 el proveedor sigue
  // siendo obligatorio.
  const stockOnlyLive = (caseSegRows ?? [])
    .filter((s) => Number(s.qty_buy) <= 1e-9 && Number(s.qty_stock) > 1e-9 && !locked.has(s.id as string))
    .map((s) => s.id as string);
  let subset: string[];
  if (scopeSegmentIds && scopeSegmentIds.length > 0) {
    // C3 — el subconjunto lo define la selección de switches. Validaciones:
    // ningún tramo tildado puede estar lockeado, y los que COMPRAN necesitan
    // selección de proveedor (los enteramente de stock, no — T6.A).
    const scoped = Array.from(new Set(scopeSegmentIds));
    // Pertenencia al caso (no se confía el scope del cliente).
    if (scoped.some((id) => !buyQtyById.has(id))) {
      return { error: 'Algún tramo tildado no pertenece a la solicitud' };
    }
    const lockedTicked = scoped.filter((id) => locked.has(id));
    if (lockedTicked.length > 0) {
      return { error: 'Hay tramos tildados que ya están en órdenes — destildalos y volvé a intentar' };
    }
    const dormantTicked = scoped.filter((id) => dormant.has(id));
    if (dormantTicked.length > 0) {
      return { error: 'Hay tramos sin cantidad asignada en el envío — asignales cantidad en «1. Solicitud»' };
    }
    const withoutSel = scoped.filter(
      (id) => !selectedLive.has(id) && (buyQtyById.get(id) ?? 0) > 1e-9,
    );
    if (withoutSel.length > 0) {
      return { error: `Hay ${withoutSel.length} tramo${withoutSel.length !== 1 ? 's' : ''} tildado${withoutSel.length !== 1 ? 's' : ''} sin proveedor seleccionado — elegí proveedor o destildalos` };
    }
    subset = scoped;
  } else {
    subset = Array.from(new Set([...selectedLive, ...stockOnlyLive]));
  }
  if (subset.length === 0) {
    return { error: 'No hay tramos listos para enviar fuera de órdenes — elegí proveedor (o declará stock) primero' };
  }

  // C.2 (T4) — un precio heredado sin validar NO es cotización válida: mientras
  // exista alguno en el subconjunto, el tramo no puede enviarse a aprobación.
  const { data: inh } = await supabase
    .from('purchase_quote_options')
    .select('segment_id')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .eq('inherited_pending', true)
    .in('segment_id', subset);
  if ((inh ?? []).length > 0) {
    const nSegs = new Set((inh ?? []).map((o) => o.segment_id as string)).size;
    return { error: `Hay precios heredados sin validar en ${nSegs} tramo${nSegs !== 1 ? 's' : ''} — confirmalos, reescribilos o eliminá esas líneas antes de enviar` };
  }

  // Mig 081 — el vínculo de CORRECCIÓN sólo vale contra la devolución retomada
  // activa del caso: cualquier otra referencia se ignora (se envía como nueva).
  let correctsId: string | null = null;
  if (correctsApprovalId) {
    const active = await activeResumedReturn(supabase, orgId, caseId);
    if (!active || active.id !== correctsApprovalId) {
      return { error: 'La orden devuelta que se quiere corregir ya no está retomada — reintentá el envío' };
    }
    correctsId = active.id;
  }

  const { data: approval, error: apErr } = await supabase
    .from('purchase_approvals')
    .insert({
      organization_id: orgId, case_id: caseId,
      status: 'review', requested_by: user.id,
      corrects_approval_id: correctsId,
    })
    .select('id, case_id, order_number, status, requested_at, approved_at, usd_rate_at_approval, return_comment, annul_reason, resumed_at, corrects_approval_id, authorization_channel, authorization_note, created_at')
    .single();
  if (apErr) return dbError('No se pudo enviar la orden a aprobación', apErr);

  // La línea de la orden se identifica por TRAMO; line_id viaja como identidad
  // del ítem (una orden puede llevar dos tramos de la misma línea) —
  // lineBySegment ya se construyó arriba con los tramos del caso.
  const { error: lnErr } = await supabase
    .from('purchase_approval_lines')
    .insert(subset.map((segmentId) => ({
      organization_id: orgId, case_id: caseId,
      approval_id: approval.id,
      line_id: lineBySegment.get(segmentId)!,
      segment_id: segmentId,
    })));
  if (lnErr) {
    // No dejar la aprobación vacía colgada.
    await supabase.from('purchase_approvals').delete().eq('id', approval.id);
    return dbError('No se pudo enviar la orden a aprobación', lnErr);
  }

  // A.0.2 / T5 — el coeficiente Y la valorización del stock se SELLAN en la
  // transición de ENVÍO (no al cotizar): Gerencia revisa números quietos.
  await sealSegmentIndex(supabase, orgId, caseId, subset, globalUsdRate);
  return { success: true, approval: approval as ApprovalRow, lineCount: subset.length, segmentIds: subset };
}

// ── Opciones de proveedor (3 slots por línea) ───────────────────────────────

type SaveOptionInput = {
  caseId: string;
  /** Tramo al que pertenece la cotización (mig 069). */
  segmentId: string;
  slot: number;
  supplierId?: string | null;
  supplierName?: string;
  brand?: string;
  altBrand?: string;
  currency: 'ARS' | 'USD';
  unitPrice: number;
  discountPct: number;
  usdRate?: number | null;
  usdRateSource?: 'auto' | 'manual' | null;
  leadTimeDays?: number | null;
  availability?: string;
  notes?: string;
  priceDate?: string;  // ISO date
};

export async function saveQuoteOption(input: SaveOptionInput) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  if (input.slot < 1 || input.slot > 3) return { error: 'slot inválido (1-3)' };

  const segment = await loadSegment(supabase, orgId, input.segmentId);
  if (!segment || segment.case_id !== input.caseId) return { error: 'Tramo no encontrado' };

  // Guardian/MP §8 — un TRAMO dentro de una orden (en revisión o aprobada)
  // congeló su contexto de precios: el slot no se edita ni server-side (si no,
  // Gerencia aprobaría un número distinto del que está mirando). El resto de
  // los tramos de la misma línea sigue editable.
  const locked = await lockedSegmentIds(supabase, orgId, input.caseId);
  if (locked.has(input.segmentId)) {
    return { error: 'El tramo está en una orden de compra — sus precios quedaron congelados' };
  }

  const usdRate = input.currency === 'USD' ? (input.usdRate ?? null) : null;
  const netArs  = netPriceArs({ currency: input.currency, unitPrice: input.unitPrice, discountPct: input.discountPct, usdRate });

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    line_id: segment.line_id,
    segment_id: input.segmentId,
    slot: input.slot,
    supplier_id: input.supplierId || null,
    supplier_name_snapshot: input.supplierName?.trim() || null,
    brand: input.brand?.trim() || null,
    alt_brand: input.altBrand?.trim() || null,
    currency: input.currency,
    unit_price: input.unitPrice,
    discount_pct: input.discountPct,
    net_price_ars: netArs,
    usd_rate: usdRate,
    usd_rate_source: input.currency === 'USD' ? (input.usdRateSource ?? 'manual') : null,
    lead_time_days: input.leadTimeDays ?? null,
    availability: input.availability?.trim() || null,
    notes: input.notes?.trim() || null,
    price_date: input.priceDate ?? new Date().toISOString().slice(0, 10),
    // C.2 — escribir un precio encima de un heredado LO VALIDA: pasa a ser
    // cotización de este tramo. (Cotizar ya NO sella el índice — A.0.1: el
    // coeficiente del tramo vivo es vivo; se sella recién al ENVIAR.)
    inherited_pending: false,
  };

  const { error } = await supabase
    .from('purchase_quote_options')
    .upsert(payload, { onConflict: 'case_id,segment_id,slot' });
  if (error) return dbError('No se pudo guardar el precio', error);
  return { success: true };
}

/** C.2 (T4) — VALIDA un precio heredado sin tocarlo: pasa a contar como
 *  cotización de este tramo. La vía equivalente es escribir un precio encima
 *  (saveQuoteOption limpia el flag). price_date NO se toca: sigue siendo la
 *  fecha en que ese precio se cargó originalmente. */
export async function confirmInheritedOption(optionId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: opt } = await supabase
    .from('purchase_quote_options')
    .select('id, case_id, segment_id, inherited_pending')
    .eq('id', optionId).eq('organization_id', orgId).maybeSingle();
  if (!opt) return { error: 'Opción no encontrada' };
  if (!opt.inherited_pending) return { success: true as const };
  if (opt.segment_id) {
    const locked = await lockedSegmentIds(supabase, orgId, opt.case_id);
    if (locked.has(opt.segment_id)) {
      return { error: 'El tramo está en una orden de compra — sus precios quedaron congelados' };
    }
  }

  const { error } = await supabase
    .from('purchase_quote_options')
    .update({ inherited_pending: false })
    .eq('id', optionId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo validar el precio heredado', error);
  return { success: true as const };
}

export async function deleteQuoteOption(optionId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Guardian/MP §8 — mismo lock que saveQuoteOption (la opción de un tramo
  // en órdenes no se borra: es el contexto congelado de la aprobación).
  const { data: opt } = await supabase.from('purchase_quote_options')
    .select('id, case_id, segment_id')
    .eq('id', optionId).eq('organization_id', orgId).maybeSingle();
  if (!opt) return { error: 'Opción no encontrada' };
  if (opt.segment_id) {
    const locked = await lockedSegmentIds(supabase, orgId, opt.case_id);
    if (locked.has(opt.segment_id)) {
      return { error: 'El tramo está en una orden de compra — sus precios quedaron congelados' };
    }
  }

  const { error } = await supabase.from('purchase_quote_options')
    .delete().eq('id', optionId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo borrar el precio', error);
  return { success: true };
}

// ── Selección por línea ─────────────────────────────────────────────────────

export async function setItemSelection(input: {
  caseId: string;
  /** Tramo sobre el que se elige proveedor (mig 069). */
  segmentId: string;
  optionId: string | null;
  fixedManually: boolean;
  reason?: string | null;
  reasonText?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const VALID_REASONS = [
    'marca_obligatoria','mejor_plazo','proveedor_confiable',
    'urgencia','reemplazo_aprobado','promo_valida','otro',
  ];
  const reason = input.reason && VALID_REASONS.includes(input.reason) ? input.reason : null;

  const segment = await loadSegment(supabase, orgId, input.segmentId);
  if (!segment || segment.case_id !== input.caseId) return { error: 'Tramo no encontrado' };

  // B1 — un tramo dentro de una orden (en revisión o aprobada) no se re-elige.
  const locked = await lockedSegmentIds(supabase, orgId, input.caseId);
  if (locked.has(input.segmentId)) {
    return { error: 'El tramo ya está incluido en una orden de compra — no se puede re-seleccionar' };
  }

  // A1 (mig 064) — quién/cuándo fijó, automático: se estampa al PASAR a fijado
  // y se preserva mientras siga fijado (cargar el motivo después no re-sella);
  // al soltar el fijado se limpia.
  let fixedBy: string | null = null;
  let fixedAt: string | null = null;
  if (input.fixedManually) {
    const { data: prev } = await supabase
      .from('purchase_item_selections')
      .select('fixed_manually, fixed_by, fixed_at')
      .eq('case_id', input.caseId).eq('segment_id', input.segmentId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (prev?.fixed_manually && prev.fixed_at) {
      fixedBy = prev.fixed_by ?? user.id;
      fixedAt = prev.fixed_at;
    } else {
      fixedBy = user.id;
      fixedAt = new Date().toISOString();
    }
  }

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    line_id: segment.line_id,
    segment_id: input.segmentId,
    selected_option_id: input.optionId,
    fixed_manually: !!input.fixedManually,
    reason,
    reason_text: input.reasonText?.trim() || null,
    fixed_by: fixedBy,
    fixed_at: fixedAt,
  };
  const { error } = await supabase
    .from('purchase_item_selections')
    .upsert(payload, { onConflict: 'case_id,segment_id' });
  if (error) return dbError('No se pudo guardar la selección', error);
  return { success: true };
}

/** 4.c — FIJAR una elección (columna propia de Estrategia): protege la
 *  selección actual de los botones automáticos. Elegir a mano NO fija (es una
 *  prueba); fijar es un gesto aparte. El motivo es opcional. */
export async function setSelectionFixed(input: {
  caseId: string;
  segmentId: string;
  fixed: boolean;
  reason?: string | null;
  reasonText?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const segment = await loadSegment(supabase, orgId, input.segmentId);
  if (!segment || segment.case_id !== input.caseId) return { error: 'Tramo no encontrado' };
  const locked = await lockedSegmentIds(supabase, orgId, input.caseId);
  if (locked.has(input.segmentId)) {
    return { error: 'El tramo ya está incluido en una orden de compra — su selección quedó congelada' };
  }

  const { data: sel } = await supabase
    .from('purchase_item_selections')
    .select('id, selected_option_id, fixed_manually, fixed_by, fixed_at')
    .eq('case_id', input.caseId).eq('segment_id', input.segmentId)
    .eq('organization_id', orgId).maybeSingle();
  if (input.fixed && !sel?.selected_option_id) {
    return { error: 'Elegí un proveedor antes de fijarlo' };
  }
  if (!sel) return { success: true as const };

  const patch: Record<string, unknown> = { fixed_manually: input.fixed };
  if (input.fixed) {
    patch.fixed_by = sel.fixed_manually ? (sel.fixed_by ?? user.id) : user.id;
    patch.fixed_at = sel.fixed_manually ? (sel.fixed_at ?? new Date().toISOString()) : new Date().toISOString();
    if (input.reason !== undefined) patch.reason = input.reason;
    if (input.reasonText !== undefined) patch.reason_text = input.reasonText?.trim() || null;
  } else {
    patch.fixed_by = null;
    patch.fixed_at = null;
    patch.reason = null;
    patch.reason_text = null;
  }
  const { error } = await supabase
    .from('purchase_item_selections')
    .update(patch)
    .eq('id', sel.id).eq('organization_id', orgId);
  if (error) return dbError('No se pudo guardar el fijado', error);
  return { success: true as const };
}

/** 4.c — «desfijar todo» de la cabecera de la columna Fijar: suelta todos los
 *  fijados vivos de la solicitud (las selecciones quedan, sólo se desprotegen).
 *  Los tramos en órdenes no se tocan. */
export async function unfixAllSelections(caseId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const locked = await lockedSegmentIds(supabase, orgId, caseId);
  let q = supabase
    .from('purchase_item_selections')
    .update({ fixed_manually: false, fixed_by: null, fixed_at: null, reason: null, reason_text: null })
    .eq('case_id', caseId).eq('organization_id', orgId)
    .eq('fixed_manually', true);
  if (locked.size > 0) {
    q = q.not('segment_id', 'in', `(${Array.from(locked).join(',')})`);
  }
  const { error } = await q;
  if (error) return dbError('No se pudo desfijar', error);
  return { success: true as const };
}

/** Aplica regla automática (menor precio o menor plazo) salvo líneas fijadas.
 *  V1.5: acepta globalUsdRate para recomputar net efectivo de slots USD que
 *  siguen al global (source='auto'); los override (source='manual') usan el
 *  rate stored. Si no se pasa globalUsdRate, cae al stored net_price_ars.
 *  B1: nunca toca líneas dentro de órdenes (locked); scopeApprovalId acota la
 *  regla a la orden EN REVISIÓN (subconjunto derivado server-side). */
export async function applyAutoRule(
  caseId: string,
  rule: 'min_price' | 'min_lead',
  globalUsdRate?: number | null,
  scopeApprovalId?: string,
  scopeSegmentIds?: string[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const base = await eligibleSegmentFilter(supabase, orgId, caseId, scopeApprovalId);
  if (typeof base !== 'function') return base;
  // C3 — la selección por switches ACOTA (nunca amplía: se intersecta con la
  // elegibilidad server-side, los tramos lockeados siguen afuera).
  const scopeSet = scopeSegmentIds && scopeSegmentIds.length > 0 ? new Set(scopeSegmentIds) : null;
  const eligible = scopeSet ? (id: string) => base(id) && scopeSet.has(id) : base;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, line_id, segment_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source, inherited_pending')
    .eq('case_id', caseId).eq('organization_id', orgId).not('segment_id', 'is', null);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('segment_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  // A1 — fijado = fixed_manually (el motivo es opcional): la regla no lo pisa.
  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.segment_id)
      .map((s) => s.segment_id as string)
  );
  function effNet(o: { currency: string; unit_price: number; discount_pct: number; net_price_ars: number; usd_rate: number | null; usd_rate_source: string | null }): number {
    if (o.currency !== 'USD') return o.net_price_ars ?? 0;
    if (o.usd_rate_source === 'manual') return o.net_price_ars ?? 0; // override
    if (globalUsdRate == null) return o.net_price_ars ?? 0;
    // A12 — fuente única (§7): misma conversión USD que netPriceArs (redondea a centavos).
    return netPriceArs({ unitPrice: o.unit_price ?? 0, discountPct: o.discount_pct, currency: 'USD', usdRate: globalUsdRate });
  }
  const bySegment: Record<string, { lineId: string; list: { id: string; net: number; lead: number | null }[] }> = {};
  for (const o of opts ?? []) {
    // C.2 (T4) — un precio heredado sin validar no es cotización válida: la
    // regla automática no lo elige (validarlo o reescribirlo lo habilita).
    if (o.inherited_pending) continue;
    const key = o.segment_id as string;
    if (!bySegment[key]) bySegment[key] = { lineId: o.line_id as string, list: [] };
    bySegment[key].list.push({ id: o.id, net: effNet(o), lead: o.lead_time_days });
  }

  // P9 — un solo upsert batcheado (todo-o-nada, ver nota histórica).
  const rows: {
    organization_id: string; case_id: string; line_id: string; segment_id: string;
    selected_option_id: string; fixed_manually: boolean;
    reason: null; reason_text: null; fixed_by: null; fixed_at: null;
  }[] = [];
  for (const [segmentId, { lineId, list }] of Object.entries(bySegment)) {
    if (!eligible(segmentId)) continue;
    if (fixed.has(segmentId)) continue;
    if (list.length === 0) continue;
    let pick = list[0];
    if (rule === 'min_price') {
      pick = list.reduce((a, b) => (b.net > 0 && (a.net <= 0 || b.net < a.net) ? b : a));
    } else {
      pick = list.reduce((a, b) => {
        if (a.lead == null) return b;
        if (b.lead == null) return a;
        return b.lead < a.lead ? b : a;
      });
    }
    rows.push({
      organization_id: orgId,
      case_id: caseId,
      line_id: lineId,
      segment_id: segmentId,
      selected_option_id: pick.id,
      fixed_manually: false,
      reason: null,
      reason_text: null,
      fixed_by: null,
      fixed_at: null,
    });
  }
  if (rows.length > 0) {
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert(rows, { onConflict: 'case_id,segment_id' });
    if (error) return dbError('No se pudo aplicar la regla automática', error);
  }
  return { success: true, updated: rows.length };
}

/** V1.6: Equilibrio simple — elige menor precio salvo que la opción más rápida
 *  ahorre más de `thresholdDays` días vs la más barata. Sin scoring complejo.
 *  B1: mismo scope/lock que applyAutoRule. */
export async function applyEquilibrioRule(
  caseId: string,
  thresholdDays: number,
  globalUsdRate?: number | null,
  scopeApprovalId?: string,
  scopeSegmentIds?: string[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const base = await eligibleSegmentFilter(supabase, orgId, caseId, scopeApprovalId);
  if (typeof base !== 'function') return base;
  // C3 — mismo scope por switches que applyAutoRule (acota, nunca amplía).
  const scopeSet = scopeSegmentIds && scopeSegmentIds.length > 0 ? new Set(scopeSegmentIds) : null;
  const eligible = scopeSet ? (id: string) => base(id) && scopeSet.has(id) : base;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, line_id, segment_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source, inherited_pending')
    .eq('case_id', caseId).eq('organization_id', orgId).not('segment_id', 'is', null);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('segment_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  // A1 — fijado = fixed_manually (el motivo es opcional): la regla no lo pisa.
  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.segment_id)
      .map((s) => s.segment_id as string)
  );
  function effNet(o: { currency: string; unit_price: number; discount_pct: number; net_price_ars: number; usd_rate: number | null; usd_rate_source: string | null }): number {
    if (o.currency !== 'USD') return o.net_price_ars ?? 0;
    if (o.usd_rate_source === 'manual') return o.net_price_ars ?? 0;
    if (globalUsdRate == null) return o.net_price_ars ?? 0;
    return netPriceArs({ unitPrice: o.unit_price ?? 0, discountPct: o.discount_pct, currency: 'USD', usdRate: globalUsdRate });
  }
  const bySegment: Record<string, { lineId: string; list: { id: string; net: number; lead: number | null }[] }> = {};
  for (const o of opts ?? []) {
    // C.2 (T4) — un precio heredado sin validar no es cotización válida: la
    // regla automática no lo elige (validarlo o reescribirlo lo habilita).
    if (o.inherited_pending) continue;
    const key = o.segment_id as string;
    if (!bySegment[key]) bySegment[key] = { lineId: o.line_id as string, list: [] };
    bySegment[key].list.push({ id: o.id, net: effNet(o), lead: o.lead_time_days });
  }

  const thr = Math.max(0, thresholdDays | 0);
  const rows: {
    organization_id: string; case_id: string; line_id: string; segment_id: string;
    selected_option_id: string; fixed_manually: boolean;
    reason: null; reason_text: null; fixed_by: null; fixed_at: null;
  }[] = [];
  for (const [segmentId, { lineId, list }] of Object.entries(bySegment)) {
    if (!eligible(segmentId)) continue;
    if (fixed.has(segmentId)) continue;
    if (list.length === 0) continue;
    const cheapest = list.reduce((a, b) => (b.net > 0 && (a.net <= 0 || b.net < a.net) ? b : a));
    const withLead = list.filter((x) => x.lead != null);
    const fastest = withLead.length > 0
      ? withLead.reduce((a, b) => ((b.lead as number) < (a.lead as number) ? b : a))
      : null;
    let pick = cheapest;
    if (fastest && cheapest.lead != null && fastest.lead != null) {
      const daysSaved = (cheapest.lead as number) - (fastest.lead as number);
      if (daysSaved > thr) pick = fastest;
    }
    rows.push({
      organization_id: orgId,
      case_id: caseId,
      line_id: lineId,
      segment_id: segmentId,
      selected_option_id: pick.id,
      fixed_manually: false,
      reason: null,
      reason_text: null,
      fixed_by: null,
      fixed_at: null,
    });
  }
  if (rows.length > 0) {
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert(rows, { onConflict: 'case_id,segment_id' });
    if (error) return dbError('No se pudo aplicar la regla de equilibrio', error);
  }
  return { success: true, updated: rows.length };
}

/** Á3.9 — limpia las selecciones del caso. respectFixed=true conserva los
 *  ítems fijados manualmente (A1: fixed_manually, motivo opcional — misma
 *  definición que las reglas automáticas); false limpia todo, incluidos
 *  fijados. 4.b — scopeSegmentIds acota la limpieza (des-aplicar un botón
 *  automático limpia sólo las filas sobre las que operó). */
export async function clearCaseSelections(
  caseId: string,
  respectFixed: boolean,
  scopeSegmentIds?: string[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // B1 — los tramos dentro de órdenes (en revisión/aprobadas) no se limpian:
  // su selección quedó congelada con la orden.
  const locked = await lockedSegmentIds(supabase, orgId, caseId);

  let q = supabase
    .from('purchase_item_selections')
    .update({ selected_option_id: null, fixed_manually: false, reason: null, reason_text: null, fixed_by: null, fixed_at: null })
    .eq('case_id', caseId)
    .eq('organization_id', orgId);
  if (scopeSegmentIds && scopeSegmentIds.length > 0) {
    q = q.in('segment_id', scopeSegmentIds);
  }
  if (locked.size > 0) {
    q = q.not('segment_id', 'in', `(${Array.from(locked).join(',')})`);
  }
  if (respectFixed) {
    // A1 — fijado = fixed_manually (igual que applyAutoRule): se limpia sólo
    // lo NO fijado.
    q = q.eq('fixed_manually', false);
  }
  const { error } = await q;
  if (error) return dbError('No se pudo limpiar la selección', error);
  return { success: true };
}

// ── Aprobación de ORDEN → snapshot inmutable del subconjunto ───────────────

/** B1 — Aprueba una ORDEN en revisión: congela el snapshot por LÍNEA de su
 *  subconjunto (cantidad = qty_total, multiplicadores incluidos), le asigna
 *  el Nº de orden ("al aprobarse se crea la Orden 01") y estampa el dólar del
 *  momento. NO toca las órdenes previas ni el resto de la solicitud. */
const VALID_AUTH_CHANNELS = ['mail', 'whatsapp', 'llamada', 'otro'];

export async function approveOrder(
  approvalId: string,
  globalUsdRate?: number | null,
  /** F.3 (mig 078) — AUTORIZACIÓN DIRECTA desde «4. Órdenes de compra»: se
   *  OFRECE registrar por qué medio llegó el OK de Gerencia y una nota de
   *  respaldo. Nunca es obligatorio: sin datos, la aprobación procede igual. */
  authorization?: { channel?: string | null; note?: string | null },
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'review') return { error: 'La orden no está en revisión de Gerencia' };
  const caseId = ap.case_id;

  const { data: apLines } = await supabase
    .from('purchase_approval_lines')
    .select('segment_id')
    .eq('approval_id', approvalId).eq('organization_id', orgId);
  const subsetIds = (apLines ?? [])
    .map((l) => l.segment_id as string | null)
    .filter((v): v is string => !!v);
  if (subsetIds.length === 0) return { error: 'La orden no tiene tramos' };

  // T6.A — hace falta saber si la orden COMPRA algo antes de exigir selección:
  // una orden enteramente de stock puede no tener ninguna (se aprueba con caja
  // 0 y sin snapshot de compra). fetchAllRows (§13): la orden puede ser grande.
  const { data: subsetSegs } = await fetchAllRows<{ id: string; qty_buy: number }>(() =>
    supabase
      .from('purchase_case_line_segments')
      .select('id, qty_buy')
      .in('id', subsetIds).eq('organization_id', orgId));
  const hasBuy = (subsetSegs ?? []).some((s) => Number(s.qty_buy) > 1e-9);

  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('segment_id, selected_option_id, reason, reason_text')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .in('segment_id', subsetIds);
  const valid = (sels ?? []).filter((s) => s.selected_option_id && s.segment_id);
  if (valid.length === 0 && hasBuy) return { error: 'No hay tramos con selección en la orden' };
  // Endurecimiento por-tramo (mismo criterio que el gate de envío): ningún
  // tramo que COMPRA puede aprobarse sin selección — si alguno la perdió,
  // la orden se devuelve en vez de aprobar un hueco.
  const validSegIds = new Set(valid.map((s) => s.segment_id as string));
  const buyingWithoutSel = (subsetSegs ?? [])
    .filter((s) => Number(s.qty_buy) > 1e-9 && !validSegIds.has(s.id as string)).length;
  if (buyingWithoutSel > 0) {
    return { error: `Hay ${buyingWithoutSel} tramo${buyingWithoutSel !== 1 ? 's' : ''} que compra${buyingWithoutSel !== 1 ? 'n' : ''} sin selección en la orden — devolvela a Compras` };
  }

  let rows: Record<string, unknown>[] = [];
  if (valid.length > 0) {
  const optIds = valid.map((s) => s.selected_option_id!) as string[];
  const [{ data: opts }, { data: segs }] = await Promise.all([
    supabase.from('purchase_quote_options')
      .select('id, supplier_id, supplier_name_snapshot, brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days')
      .in('id', optIds),
    supabase.from('purchase_case_line_segments')
      .select('id, line_id, qty_buy, purchase_case_lines(id, catalog_item_id, designation, family_code, category_name, unit_symbol)')
      .in('id', valid.map((s) => s.segment_id!) as string[]),
  ]);

  const optMap = new Map((opts ?? []).map((o) => [o.id, o]));
  type SegJoin = {
    id: string; line_id: string; qty_buy: number;
    purchase_case_lines: { id: string; catalog_item_id: string | null; designation: string; family_code: string | null; category_name: string | null; unit_symbol: string | null } | null;
  };
  const segMap = new Map(((segs ?? []) as unknown as SegJoin[]).map((s) => [s.id, s]));

  rows = valid.map((s) => {
    const o = optMap.get(s.selected_option_id!);
    const seg = segMap.get(s.segment_id!);
    const ln = seg?.purchase_case_lines ?? null;
    if (!o || !seg || !ln) return null;
    // El snapshot congela la cantidad DEL TRAMO que sale a comprar (qty_buy),
    // no la línea entera: la partición ya ocurrió al armar el tramo.
    if (Number(seg.qty_buy) <= 0) return null;
    // Rate efectivo (semántica V1.5): 'manual' = override → rate stored;
    // 'auto'/null = sigue al global vivo → globalUsdRate, fallback stored.
    let effectiveRate: number | null = null;
    let effectiveNetArs: number = o.net_price_ars ?? 0;
    if (o.currency === 'USD') {
      if (o.usd_rate_source === 'manual') {
        effectiveRate = o.usd_rate ?? null;
      } else {
        effectiveRate = (typeof globalUsdRate === 'number' && Number.isFinite(globalUsdRate))
          ? globalUsdRate
          : (o.usd_rate ?? null);
      }
      if (effectiveRate != null) {
        // §7 — fuente única (lib/money), mismo redondeo a centavos.
        effectiveNetArs = netPriceArs({
          unitPrice: o.unit_price ?? 0,
          discountPct: o.discount_pct,
          currency: 'USD',
          usdRate: effectiveRate,
        });
      }
    }
    return {
      organization_id: orgId,
      case_id: caseId,
      approval_id: approvalId,
      line_id: ln.id,
      segment_id: seg.id,
      budget_item_id: null,
      catalog_item_id: ln.catalog_item_id ?? null,
      designation_snapshot: ln.designation,
      family_code_snapshot: ln.family_code ?? null,
      category_name_snapshot: ln.category_name ?? null,
      unit_symbol_snapshot: ln.unit_symbol ?? null,
      quantity_approved: seg.qty_buy,
      supplier_id_snapshot: o.supplier_id ?? null,
      supplier_name_snapshot: o.supplier_name_snapshot ?? null,
      brand_snapshot: o.brand ?? null,
      currency: o.currency,
      unit_price_approved: o.unit_price,
      discount_pct_approved: o.discount_pct,
      net_price_ars_approved: effectiveNetArs,
      usd_rate_used: effectiveRate,
      lead_time_days_approved: o.lead_time_days ?? null,
      approved_at: new Date().toISOString(),
      approved_by: user.id,
      reason: s.reason ?? null,
      reason_text: s.reason_text ?? null,
      tracking_status: 'a_comprar' as const,
      purchase_kind: 'compra_inicial' as const,
    };
  }).filter(Boolean) as Record<string, unknown>[];

  // T5 — un tramo enteramente de stock no genera snapshot (no hay compra que
  // congelar: su caja es cero) y la orden puede aprobarse igual con caja 0 —
  // mismo circuito, sin ramas por composición. El error sólo aplica si HABÍA
  // cantidad a comprar y aun así no se pudo preparar ningún snapshot.
  const buyCount = valid.filter((s) => Number(segMap.get(s.segment_id!)?.qty_buy ?? 0) > 0).length;
  if (rows.length === 0 && buyCount > 0) return { error: 'No se pudieron preparar snapshots' };
  }

  // Nº de orden = siguiente entre las ya aprobadas del caso.
  const { data: lastNum } = await supabase
    .from('purchase_approvals')
    .select('order_number')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .not('order_number', 'is', null)
    .order('order_number', { ascending: false })
    .limit(1).maybeSingle();
  const orderNumber = (lastNum?.order_number ?? 0) + 1;

  // Snapshot de ESTA orden (por robustez, limpiar restos de un intento previo
  // de la misma aprobación; las órdenes previas NO se tocan).
  await supabase.from('purchase_approved_items').delete().eq('approval_id', approvalId);
  if (rows.length > 0) {
    const { error: insErr } = await supabase.from('purchase_approved_items').insert(rows);
    if (insErr) return dbError('No se pudo aprobar la orden', insErr);
  }

  const effectiveGlobal = typeof globalUsdRate === 'number' && Number.isFinite(globalUsdRate)
    ? globalUsdRate : null;
  const nowIso = new Date().toISOString();
  const { error: apErr } = await supabase
    .from('purchase_approvals')
    .update({
      status: 'approved', order_number: orderNumber,
      approved_at: nowIso, approved_by: user.id,
      usd_rate_at_approval: effectiveGlobal,
      // F.3 — respaldo de la autorización directa (opcional siempre).
      authorization_channel: VALID_AUTH_CHANNELS.includes(authorization?.channel ?? '')
        ? authorization?.channel : null,
      authorization_note: authorization?.note?.trim() || null,
    })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (apErr) return dbError('No se pudo aprobar la orden', apErr);

  // La solicitud con ≥1 orden aprobada queda en seguimiento (el resto de sus
  // líneas sigue vivo y editable — el lock es POR LÍNEA, no global).
  const { error: updErr } = await supabase.from('purchase_cases')
    .update({ status: 'tracking', approved_at: nowIso, approved_by: user.id })
    .eq('id', caseId).eq('organization_id', orgId)
    .not('status', 'in', '(closed,superseded)');
  if (updErr) return dbError('No se pudo aprobar la orden', updErr);
  return { success: true, count: rows.length, orderNumber };
}

/** G.3 — elimina una orden DEVUELTA cuando su registro ya no se necesita (se
 *  pierde el comentario de Gerencia — la UI lo advierte). Sólo status
 *  'returned'. Mig 081: si todavía RETENÍA sus tramos, eliminarla los LIBERA
 *  (descarta el sello de índice y fusiona con lo que se esté armando), igual
 *  que retomarla pero sin plasmar la elección; si ya estaba retomada, sus
 *  tramos hace rato están en la mesa y no se tocan. Las anuladas NO se
 *  eliminan: son historial con snapshot. */
export async function deleteReturnedApproval(approvalId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status, resumed_at')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'returned') return { error: 'Sólo se puede eliminar una orden devuelta' };

  const retainedIds = ap.resumed_at
    ? []
    : await approvalSegmentIds(supabase, orgId, approvalId);

  const { error } = await supabase
    .from('purchase_approvals')
    .delete().eq('id', approvalId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo eliminar la orden devuelta', error);

  if (retainedIds.length > 0) {
    const disc = await discardSegmentIndex(supabase, orgId, retainedIds);
    if (disc.error) return { error: disc.error };
    const merge = await mergeQuotingSiblings(supabase, orgId, ap.case_id, retainedIds);
    if (merge.error) return { error: merge.error };
  }
  return { success: true as const };
}

/** Tramos de una orden (sus `purchase_approval_lines` con tramo). */
async function approvalSegmentIds(
  supabase: SupabaseClient, orgId: string, approvalId: string,
): Promise<string[]> {
  const { data } = await supabase
    .from('purchase_approval_lines')
    .select('segment_id')
    .eq('approval_id', approvalId).eq('organization_id', orgId);
  return (data ?? [])
    .map((l) => l.segment_id as string | null)
    .filter((v): v is string => !!v);
}

/** Mig 081 — la DEVOLUCIÓN RETOMADA ACTIVA de una solicitud: la orden devuelta
 *  que ya se retomó y todavía no fue corregida (ninguna otra orden la declara
 *  como corregida). Se trabaja UNA por vez. */
async function activeResumedReturn(
  supabase: SupabaseClient, orgId: string, caseId: string,
): Promise<{ id: string; requestedAt: string } | null> {
  const { data: approvals } = await supabase
    .from('purchase_approvals')
    .select('id, status, resumed_at, corrects_approval_id, requested_at')
    .eq('case_id', caseId).eq('organization_id', orgId);
  const rows = approvals ?? [];
  const corrected = new Set(
    rows.map((a) => a.corrects_approval_id as string | null).filter((v): v is string => !!v),
  );
  const active = rows.find(
    (a) => a.status === 'returned' && !!a.resumed_at && !corrected.has(a.id as string));
  return active
    ? { id: active.id as string, requestedAt: active.requested_at as string }
    : null;
}

/** Mig 081 — RETOMAR una orden devuelta: SE APRIETA UNA SOLA VEZ. Libera sus
 *  tramos retenidos hacia la mesa de trabajo tal como se habían enviado
 *  (cantidades, proveedores y elección viven en el propio tramo, así que
 *  alcanza con soltarlo), descarta su sello de índice —vuelve a seguir el
 *  coeficiente vigente— y fusiona con lo que se esté armando en la misma línea
 *  (el tramo liberado es el que sobrevive: es el que trae el trabajo enviado).
 *  Deja el sello `resumed_at`: el botón desaparece y la orden queda como
 *  registro. Se trabaja UNA devolución por vez. */
export async function resumeReturnedOrder(approvalId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status, resumed_at')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'returned') return { error: 'Sólo se puede retomar una orden devuelta' };
  if (ap.resumed_at) {
    return { error: 'Esta orden ya fue retomada — sus ítems están en la mesa de trabajo' };
  }
  if (await activeResumedReturn(supabase, orgId, ap.case_id)) {
    return { error: 'Ya hay una devolución retomada sin resolver — enviá esa corrección (o eliminá su registro) antes de retomar otra' };
  }

  const segmentIds = await approvalSegmentIds(supabase, orgId, approvalId);
  const { error } = await supabase
    .from('purchase_approvals')
    .update({ resumed_at: new Date().toISOString() })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo retomar la orden devuelta', error);

  if (segmentIds.length === 0) return { success: true as const, segmentIds: [], lineIds: [] };

  const disc = await discardSegmentIndex(supabase, orgId, segmentIds);
  if (disc.error) return { error: disc.error };
  const merge = await mergeQuotingSiblings(
    supabase, orgId, ap.case_id, segmentIds, new Set(segmentIds));
  if (merge.error) return { error: merge.error };

  // Los tramos vivos tras la fusión (los liberados) y sus líneas: con eso la
  // UI tilda exactamente lo retomado al aterrizar en «3. Estrategia».
  const { data: alive } = await supabase
    .from('purchase_case_line_segments')
    .select('id, line_id')
    .in('id', segmentIds)
    .eq('organization_id', orgId);
  return {
    success: true as const,
    segmentIds: (alive ?? []).map((s) => s.id as string),
    lineIds: Array.from(new Set((alive ?? []).map((s) => s.line_id as string))),
  };
}

/** B1 — Gerencia devuelve una ORDEN en revisión con comentario obligatorio:
 *  status 'returned' (libera sus líneas para seguir trabajando) + traza en las
 *  notas de la solicitud. La solicitud no cambia de estado. */
export async function returnOrder(approvalId: string, comment: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const trimmed = (comment ?? '').trim();
  if (!trimmed) return { error: 'El comentario es obligatorio' };

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'review') return { error: 'Sólo se puede devolver una orden en revisión' };

  const { error } = await supabase
    .from('purchase_approvals')
    .update({ status: 'returned', return_comment: trimmed })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo devolver la orden', error);

  // Mig 081 — devolver NO libera nada: la orden RETIENE sus tramos (con su
  // sello de índice intacto) hasta que Compras B la retome explícitamente o
  // elimine su registro. Así la corrección no se mezcla sola con el paquete
  // que se esté armando en paralelo.

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, notes')
    .eq('id', ap.case_id).eq('organization_id', orgId).maybeSingle();
  if (pc) {
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const traceLine = `[${stamp}] Orden devuelta por Gerencia (${user.id}): ${trimmed}`;
    await supabase.from('purchase_cases')
      .update({ notes: pc.notes ? `${pc.notes}\n${traceLine}` : traceLine })
      .eq('id', pc.id).eq('organization_id', orgId);
  }
  return { success: true };
}

/** D2 — Anula una ORDEN aprobada (reemplaza al reopenStrategy global): sólo
 *  si no tiene pedidos; exige motivo; devuelve sus líneas a vivas (el lock se
 *  deriva de status 'approved'/'review', así que basta el cambio de status).
 *  El snapshot queda como historial (los consumidores filtran por órdenes
 *  aprobadas); trazabilidad en notas + purchase_tracking_events. */
export async function annulOrder(approvalId: string, reason: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const trimmed = (reason ?? '').trim();
  if (!trimmed) return { error: 'El motivo de anulación es obligatorio' };

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status, order_number')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'approved') return { error: 'Sólo se puede anular una orden aprobada' };

  const { data: linkedOrders } = await supabase
    .from('purchase_orders')
    .select('id')
    .eq('approval_id', approvalId).eq('organization_id', orgId)
    .limit(1);
  if ((linkedOrders ?? []).length > 0) {
    return { error: 'La orden tiene pedidos generados — eliminá los pedidos antes de anularla' };
  }

  const { error } = await supabase
    .from('purchase_approvals')
    .update({ status: 'annulled', annul_reason: trimmed })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo anular la orden', error);

  // A.0.5 — el tramo vuelve al saldo y su sello de índice SE DESCARTA: vuelve
  // a vivo y se re-sella con el índice del momento del próximo envío.
  const { data: freed } = await supabase
    .from('purchase_approval_lines')
    .select('segment_id')
    .eq('approval_id', approvalId).eq('organization_id', orgId);
  const freedIdsA = (freed ?? [])
    .map((l) => l.segment_id as string | null)
    .filter((v): v is string => !!v);
  const discA = await discardSegmentIndex(supabase, orgId, freedIdsA);
  if (discA.error) return { error: discA.error };
  // B.5 — mismo criterio que la devolución: el paquete en armado es UNO.
  const mergeA = await mergeQuotingSiblings(supabase, orgId, ap.case_id, freedIdsA);
  if (mergeA.error) return { error: mergeA.error };

  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const traceLine = `[${stamp}] Orden ${ap.order_number != null ? String(ap.order_number).padStart(2, '0') : '—'} ANULADA por ${user.id}: ${trimmed}`;
  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status, notes')
    .eq('id', ap.case_id).eq('organization_id', orgId).maybeSingle();
  if (pc) {
    // Si era la única orden aprobada, la solicitud vuelve a carga de precios.
    const { data: remaining } = await supabase
      .from('purchase_approvals')
      .select('id')
      .eq('case_id', ap.case_id).eq('organization_id', orgId)
      .eq('status', 'approved')
      .limit(1);
    const patch: Record<string, unknown> = { notes: pc.notes ? `${pc.notes}\n${traceLine}` : traceLine };
    if ((remaining ?? []).length === 0 && pc.status === 'tracking') {
      patch.status = 'pending_pricing';
      patch.approved_at = null;
      patch.approved_by = null;
    }
    await supabase.from('purchase_cases')
      .update(patch)
      .eq('id', pc.id).eq('organization_id', orgId);
  }

  // Best-effort: evento por approved_item de la orden (trazabilidad operativa).
  const { data: items } = await supabase
    .from('purchase_approved_items')
    .select('id')
    .eq('approval_id', approvalId).eq('organization_id', orgId);
  if (items && items.length > 0) {
    await supabase.from('purchase_tracking_events').insert(items.map((a) => ({
      organization_id: orgId,
      approved_item_id: a.id,
      status_to: null,
      event_date: new Date().toISOString().slice(0, 10),
      invoice_number: null,
      invoiced_price_ars: null,
      difference_ars: null,
      difference_reason: null,
      notes: `Orden anulada: ${trimmed}`,
      created_by: user.id,
    })));
  }
  return { success: true };
}

// ── Consultas (eje Gerencia↔Compras B; el hilo por ítem a OT llega en Tanda 3) ─

export async function createConsultation(input: {
  caseId: string;
  target: 'gerencia' | 'oficina_tecnica';
  consultationType?: string;
  message: string;
  budgetItemIds?: string[];
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  if (!input.message?.trim()) return { error: 'El mensaje es obligatorio' };

  const { error } = await supabase.from('purchase_consultations').insert({
    organization_id: orgId,
    case_id: input.caseId,
    target: input.target,
    consultation_type: input.consultationType?.trim() || null,
    message: input.message.trim(),
    budget_item_ids: input.budgetItemIds ?? [],
    created_by: user.id,
  });
  if (error) return dbError('No se pudo crear la consulta', error);
  return { success: true };
}

export async function updateConsultationStatus(id: string, status: 'abierta' | 'respondida' | 'cerrada', response?: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const updates: Record<string, unknown> = { status };
  if (status !== 'abierta') {
    updates.resolved_at = new Date().toISOString();
    updates.resolved_by = user.id;
    if (response) updates.response = response.trim();
  }
  const { error } = await supabase.from('purchase_consultations')
    .update(updates).eq('id', id).eq('organization_id', orgId);
  if (error) return dbError('No se pudo actualizar la consulta', error);
  return { success: true };
}

// ── Órdenes de compra (Tanda 2, mig 061) ────────────────────────────────────
// Reglas: los campos opcionales NUNCA bloquean; las llegadas restan del
// pendiente y son SIEMPRE reversibles (delete de la fila); el estado de la
// orden es derivado en la app. La alerta de proveedor distinto al aprobado es
// puro display (no se persiste).

const ORDER_OPERATIVE_STATUSES = ['strategy_approved', 'tracking'];

/** Punto 10 — generación AUTOMÁTICA de pedidos de una orden aprobada. Dos
 *  modos, sin selección ítem por ítem:
 *    · 'por_proveedor' (acción principal): un pedido por cada proveedor con
 *      pendiente, con todos sus ítems.
 *    · 'unico': un solo pedido con todos los proveedores juntos.
 *  Cada ítem va por su pendiente COMPLETO (aprobado − ya pedido), calculado
 *  server-side — lo aprobado se compra completo (B.1/T6). */
export async function generatePurchaseOrders(input: {
  caseId: string;
  approvalId: string;
  mode: 'por_proveedor' | 'unico';
  expectedDate?: string | null;
  notes?: string;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status')
    .eq('id', input.caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Solicitud no encontrada' };
  if (!ORDER_OPERATIVE_STATUSES.includes(pc.status)) {
    return { error: 'Los pedidos se generan sobre órdenes de compra aprobadas' };
  }
  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status')
    .eq('id', input.approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap || ap.case_id !== input.caseId) return { error: 'Orden no encontrada' };
  if (ap.status !== 'approved') return { error: 'La orden no está aprobada' };

  const { data: items } = await fetchAllRows<{
    id: string; line_id: string | null; segment_id: string | null;
    quantity_approved: number; supplier_name_snapshot: string | null;
  }>(() => supabase
    .from('purchase_approved_items')
    .select('id, line_id, segment_id, quantity_approved, supplier_name_snapshot')
    .eq('approval_id', input.approvalId).eq('case_id', input.caseId).eq('organization_id', orgId));
  const approvedIds = (items ?? []).map((a) => a.id);
  const { data: existing } = approvedIds.length > 0
    ? await fetchAllRows<{ approved_item_id: string; qty_ordered: number }>(() =>
        supabase.from('purchase_order_items')
          .select('approved_item_id, qty_ordered')
          .in('approved_item_id', approvedIds).eq('organization_id', orgId))
    : { data: [] };
  const ordered = new Map<string, number>();
  for (const e of existing ?? []) {
    ordered.set(e.approved_item_id, (ordered.get(e.approved_item_id) ?? 0) + Number(e.qty_ordered));
  }
  const pendientes = (items ?? [])
    .map((a) => ({ ...a, pending: Number(a.quantity_approved) - (ordered.get(a.id) ?? 0) }))
    .filter((a) => a.pending > 1e-9);
  if (pendientes.length === 0) return { error: 'No queda nada pendiente de pedir en esta orden' };

  // Grupos: uno por proveedor aprobado, o uno solo con todo.
  const groups = new Map<string, typeof pendientes>();
  if (input.mode === 'por_proveedor') {
    for (const a of pendientes) {
      const key = a.supplier_name_snapshot ?? '— sin proveedor';
      if (!groups.has(key)) groups.set(key, []);
      groups.get(key)!.push(a);
    }
  } else {
    groups.set('*', pendientes);
  }

  // F.1 (mig 079) — la numeración de pedidos se reinicia EN CADA ORDEN:
  // Orden 01 → Pedido 01, 02…; Orden 02 → Pedido 01… El identificador
  // completo de display es «Orden 0X · Pedido 0Y».
  const { data: last } = await supabase
    .from('purchase_orders')
    .select('order_number')
    .eq('approval_id', input.approvalId).eq('organization_id', orgId)
    .order('order_number', { ascending: false })
    .limit(1).maybeSingle();
  let nextNumber = (last?.order_number ?? 0) + 1;

  let created = 0;
  for (const groupItems of groups.values()) {
    const { data: order, error: ordErr } = await supabase
      .from('purchase_orders')
      .insert({
        organization_id: orgId,
        case_id: input.caseId,
        order_number: nextNumber,
        approval_id: input.approvalId,
        supplier_id: null,
        supplier_name: null,           // B4: el pedido se nombra por su contenido
        expected_date: input.expectedDate || null,
        notes: input.notes?.trim() || null,
        created_by: user.id,
      })
      .select('id').single();
    if (ordErr) return dbError('No se pudo generar el pedido', ordErr);
    const { error: itErr } = await supabase.from('purchase_order_items').insert(
      groupItems.map((a) => ({
        organization_id: orgId,
        order_id: order.id,
        approved_item_id: a.id,
        line_id: a.line_id,
        segment_id: a.segment_id,
        qty_ordered: a.pending,
      })),
    );
    if (itErr) {
      await supabase.from('purchase_orders').delete().eq('id', order.id);
      return dbError('No se pudo generar el pedido', itErr);
    }
    nextNumber++;
    created++;
  }
  // El primer pedido pasa la solicitud a 'tracking' (compra en curso) — espejo
  // exacto del optimista del cliente (MP §6).
  if (pc.status === 'strategy_approved') {
    await supabase.from('purchase_cases')
      .update({ status: 'tracking' })
      .eq('id', input.caseId).eq('organization_id', orgId);
  }
  return { success: true as const, created };
}

/** F.3 (mig 079) — CONTINUAR SIN FACTURA: registra que el usuario eligió
 *  avanzar a Envío sin comprobante (la UI confirma antes). La factura sigue
 *  siendo lo esperado — cargarla después no borra el sello (ya no gobierna). */
export async function setOrderInvoiceSkipped(orderId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('purchase_orders')
    .update({ invoice_skipped_at: new Date().toISOString() })
    .eq('id', orderId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo registrar el avance sin factura', error);
  return { success: true as const };
}

/** Edita los campos opcionales del pedido (fecha esperada, notas, total real
 *  legacy y — D3 — el "proveedor real"). Nunca bloquean; vacío = null. */
export async function updateOrderMeta(orderId: string, patch: {
  expectedDate?: string | null;
  notes?: string | null;
  realTotalArs?: number | null;
  realSupplierId?: string | null;
  realSupplierName?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const updates: Record<string, unknown> = {};
  if ('expectedDate' in patch) updates.expected_date = patch.expectedDate || null;
  if ('notes' in patch) updates.notes = patch.notes?.trim() || null;
  if ('realTotalArs' in patch) {
    updates.real_total_ars = (patch.realTotalArs != null && Number.isFinite(patch.realTotalArs))
      ? patch.realTotalArs : null;
  }
  // D3 — proveedor REAL opcional del pedido (editable después de crear; si
  // difiere del aprobado, la UI lo señaliza — misma alerta consciente).
  if ('realSupplierId' in patch) updates.real_supplier_id = patch.realSupplierId || null;
  if ('realSupplierName' in patch) updates.real_supplier_name = patch.realSupplierName?.trim() || null;
  if (Object.keys(updates).length === 0) return { success: true };
  const { error } = await supabase.from('purchase_orders')
    .update(updates).eq('id', orderId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo guardar el pedido', error);
  return { success: true };
}

/** B6 — evento de PAGO del pedido (no derivable de llegadas). Reversible:
 *  paid=false lo desmarca (los precios reales cargados se conservan —
 *  campos corregibles, sin bloqueos duros). */
export async function setOrderPaid(orderId: string, paid: boolean) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const { error } = await supabase.from('purchase_orders')
    .update(paid
      ? { paid_at: new Date().toISOString(), paid_by: user.id }
      : { paid_at: null, paid_by: null })
    .eq('id', orderId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo registrar el pago', error);
  return { success: true };
}

/** T7 — registro de DESVÍO al pagar, por ítem del pedido: precio unitario
 *  realmente pagado (null = se respetó el aprobado), proveedor real (null =
 *  igual al aprobado) y motivo OPCIONAL (lista corta + texto libre; el pago
 *  NUNCA se bloquea por falta de motivo). No toca el snapshot aprobado ni el
 *  tramo (el sello sigue inmutable): el desvío vive en el ítem del pedido.
 *  Batcheado: sólo se actualizan los ítems cuyo registro cambió, en paralelo
 *  (deuda §5.3 #14 saldada). Valida que los ítems pertenezcan al pedido. */
// Type-checkeado contra la unión de types.ts (un código inválido acá no compila).
const REPRICE_REASON_CODES: readonly RepriceReasonCode[] = ['aumento_proveedor', 'cambio_proveedor', 'otro'];
const REPRICE_REASONS = new Set<string>(REPRICE_REASON_CODES);

export async function saveOrderReprices(
  orderId: string,
  rows: {
    orderItemId: string;
    realUnitPriceArs: number | null;
    realSupplierName?: string | null;
    repriceReason?: string | null;
    repriceReasonText?: string | null;
  }[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (rows.length === 0) return { success: true };

  const { data: items } = await supabase
    .from('purchase_order_items')
    .select('id, real_unit_price_ars, real_supplier_name, reprice_reason, reprice_reason_text')
    .eq('order_id', orderId).eq('organization_id', orgId);
  const current = new Map((items ?? []).map((i) => [i.id, i]));
  for (const r of rows) {
    if (!current.has(r.orderItemId)) return { error: 'Ítem no pertenece al pedido' };
    const v = r.realUnitPriceArs;
    if (v != null && (!Number.isFinite(v) || v < 0)) return { error: 'Precio real inválido' };
    if (r.repriceReason != null && !REPRICE_REASONS.has(r.repriceReason)) {
      return { error: 'Motivo de desvío inválido' };
    }
  }
  const updates = rows.flatMap((r) => {
    const cur = current.get(r.orderItemId)!;
    const patch: Record<string, unknown> = { real_unit_price_ars: r.realUnitPriceArs };
    if ('realSupplierName' in r) patch.real_supplier_name = r.realSupplierName?.trim() || null;
    if ('repriceReason' in r) patch.reprice_reason = r.repriceReason || null;
    if ('repriceReasonText' in r) patch.reprice_reason_text = r.repriceReasonText?.trim() || null;
    // Batcheo: un ítem sin cambios no genera update (el camino rápido "se
    // respetó lo aprobado" no escribe nada por ítem).
    const changed = Object.entries(patch).some(([k, v]) => (cur as Record<string, unknown>)[k] !== v);
    if (!changed) return [];
    return [supabase.from('purchase_order_items').update(patch)
      .eq('id', r.orderItemId).eq('organization_id', orgId)];
  });
  const results = await Promise.all(updates);
  for (const { error } of results) {
    if (error) return dbError('No se pudo registrar el desvío de pago', error);
  }
  return { success: true };
}

/** C6 — días de entrega editables por ítem del pedido (null = usar el plazo
 *  del proveedor aprobado). Nunca bloquea. */
export async function setOrderItemDelivery(orderItemId: string, deliveryDays: number | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (deliveryDays != null && (!Number.isInteger(deliveryDays) || deliveryDays < 0)) {
    return { error: 'Días de entrega inválidos' };
  }
  const { error } = await supabase
    .from('purchase_order_items')
    .update({ delivery_days: deliveryDays })
    .eq('id', orderItemId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo guardar el plazo de entrega', error);
  return { success: true };
}

/** 11.c — plazo de entrega del PROVEEDOR: aplica los mismos días a un lote de
 *  ítems del pedido en una sola action (sin aplicación parcial por ítem). */
export async function setOrderItemsDelivery(orderItemIds: string[], deliveryDays: number | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (orderItemIds.length === 0) return { success: true as const };
  if (deliveryDays != null && (!Number.isInteger(deliveryDays) || deliveryDays < 0)) {
    return { error: 'Días de entrega inválidos' };
  }
  const { error } = await supabase
    .from('purchase_order_items')
    .update({ delivery_days: deliveryDays })
    .in('id', orderItemIds).eq('organization_id', orgId);
  if (error) return dbError('No se pudo guardar el plazo del proveedor', error);
  return { success: true as const };
}

/** C6/T7 — resolución sin entrega de un ítem del pedido: 'cancelado' o
 *  'devuelto' con nota opcional (kind=null la deshace). T7: se pregunta UNA
 *  sola cosa — ¿hubo devolución del dinero? (true = deja de sumar al costo
 *  real; false = sigue sumando). No afecta los cálculos del resto; habilita
 *  el cierre del pedido (etapa Listo). */
export async function setOrderItemResolution(
  orderItemId: string,
  kind: 'cancelado' | 'devuelto' | null,
  note?: string,
  refunded?: boolean,
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('purchase_order_items')
    .update(kind
      ? {
          cancelled_at: new Date().toISOString(), cancel_kind: kind,
          cancel_note: note?.trim() || null, cancel_refunded: refunded ?? false,
        }
      : { cancelled_at: null, cancel_kind: null, cancel_note: null, cancel_refunded: null })
    .eq('id', orderItemId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo actualizar el estado del ítem', error);
  return { success: true };
}

/** Elimina una orden completa: sus ítems vuelven al pendiente (cascade borra
 *  ítems/llegadas/facturas; los archivos del bucket se limpian primero). */
export async function deletePurchaseOrder(orderId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Guardian — un pedido PAGADO no se elimina (borraría el evento de pago y
  // los reprecios que alimentan el Resumen de compra): deshacer el pago antes.
  const { data: ord } = await supabase
    .from('purchase_orders')
    .select('id, paid_at')
    .eq('id', orderId).eq('organization_id', orgId).maybeSingle();
  if (!ord) return { error: 'Pedido no encontrado' };
  if (ord.paid_at) {
    return { error: 'El pedido está pagado — deshacé el pago antes de eliminarlo' };
  }

  const { data: invoices } = await supabase
    .from('purchase_order_invoices')
    .select('storage_path')
    .eq('order_id', orderId).eq('organization_id', orgId);
  const paths = (invoices ?? []).map((i) => i.storage_path).filter(Boolean);
  if (paths.length > 0) {
    await supabase.storage.from(ORDER_INVOICE_BUCKET).remove(paths);
  }

  const { error } = await supabase.from('purchase_orders')
    .delete().eq('id', orderId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo eliminar el pedido', error);
  return { success: true };
}

/** Registra una llegada (resta del pendiente del ítem de orden). Valida contra
 *  lo que falta llegar; la fecha es opcional (default hoy). */
export async function addOrderArrival(input: {
  orderItemId: string;
  qty: number;
  arrivedOn?: string | null;
  note?: string;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  if (!(input.qty > 0)) return { error: 'La cantidad llegada debe ser mayor a 0' };

  const [{ data: item }, { data: arrivals }] = await Promise.all([
    supabase.from('purchase_order_items')
      .select('id, qty_ordered')
      .eq('id', input.orderItemId).eq('organization_id', orgId).maybeSingle(),
    supabase.from('purchase_order_arrivals')
      .select('qty_arrived')
      .eq('order_item_id', input.orderItemId).eq('organization_id', orgId),
  ]);
  if (!item) return { error: 'Ítem de orden no encontrado' };
  const got = (arrivals ?? []).reduce((s, a) => s + Number(a.qty_arrived), 0);
  const missing = Number(item.qty_ordered) - got;
  if (input.qty > missing + 1e-9) {
    return { error: `La llegada supera lo pendiente de la orden (${missing})` };
  }

  const { data: row, error } = await supabase
    .from('purchase_order_arrivals')
    .insert({
      organization_id: orgId,
      order_item_id: input.orderItemId,
      qty_arrived: input.qty,
      arrived_on: input.arrivedOn || new Date().toISOString().slice(0, 10),
      note: input.note?.trim() || null,
      created_by: user.id,
    })
    .select('id, order_item_id, qty_arrived, arrived_on, note, created_at')
    .single();
  if (error) return dbError('No se pudo registrar la llegada', error);
  return { success: true, arrival: row as OrderArrivalRow };
}

/** Deshace una llegada (SIEMPRE reversible): el pendiente se restituye. */
export async function deleteOrderArrival(arrivalId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase.from('purchase_order_arrivals')
    .delete().eq('id', arrivalId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo borrar la llegada', error);
  return { success: true };
}

/** Adjunta una o más facturas (imagen/PDF ≤ 4 MB) a un pedido. El número de
 *  factura es opcional y aplica a los archivos de esta subida. C6 — el adjunto
 *  puede asociarse a un ítem específico del pedido (orderItemId; vacío = al
 *  pedido entero). */
export async function uploadOrderInvoice(formData: FormData): Promise<
  { error: string } | { success: true; invoices: OrderInvoiceRow[] }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, user, orgId } = ctx;

  const orderId = String(formData.get('orderId') ?? '');
  if (!orderId) return { error: 'Falta la orden' };
  const invoiceNumber = String(formData.get('invoiceNumber') ?? '').trim() || null;
  const orderItemId = String(formData.get('orderItemId') ?? '').trim() || null;
  const files = formData.getAll('files').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  if (files.length === 0) return { error: 'Adjuntá al menos un archivo' };
  for (const f of files) {
    if (!ORDER_INVOICE_MIME.has(f.type)) return { error: `Tipo no permitido: ${f.name} (sólo imagen o PDF)` };
    if (f.size > ORDER_INVOICE_MAX_BYTES) return { error: `"${f.name}" supera el máximo de ${ORDER_INVOICE_MAX_LABEL}` };
  }

  const { data: order } = await supabase
    .from('purchase_orders')
    .select('id')
    .eq('id', orderId).eq('organization_id', orgId).maybeSingle();
  if (!order) return { error: 'Orden no encontrada' };

  // C6 — el ítem asociado debe pertenecer al pedido (no se confía el par).
  if (orderItemId) {
    const { data: item } = await supabase
      .from('purchase_order_items')
      .select('id, order_id')
      .eq('id', orderItemId).eq('organization_id', orgId).maybeSingle();
    if (!item || item.order_id !== orderId) return { error: 'El ítem asociado no pertenece al pedido' };
  }

  const inserted: OrderInvoiceRow[] = [];
  for (const f of files) {
    const ext = ORDER_INVOICE_EXT_BY_MIME[f.type] ?? 'bin';
    const path = `${orgId}/${orderId}/${randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(ORDER_INVOICE_BUCKET)
      .upload(path, f, { contentType: f.type, upsert: false });
    if (upErr) return dbError(`No se pudo subir ${f.name}`, upErr);
    const { data: row, error: rowErr } = await supabase
      .from('purchase_order_invoices')
      .insert({
        organization_id: orgId, order_id: orderId, order_item_id: orderItemId,
        storage_path: path,
        file_name: f.name, mime_type: f.type, size_bytes: f.size,
        invoice_number: invoiceNumber, created_by: user.id,
      })
      .select('id, order_id, order_item_id, storage_path, file_name, mime_type, size_bytes, invoice_number, created_at')
      .single();
    if (rowErr) return dbError('No se pudo registrar la factura', rowErr);
    inserted.push(row as OrderInvoiceRow);
  }
  return { success: true, invoices: inserted };
}

/** Quita una factura adjunta (fila + archivo del bucket). */
export async function deleteOrderInvoice(invoiceId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { data: inv } = await supabase
    .from('purchase_order_invoices')
    .select('id, storage_path')
    .eq('id', invoiceId).eq('organization_id', orgId).maybeSingle();
  if (!inv) return { error: 'Factura no encontrada' };
  if (inv.storage_path) {
    await supabase.storage.from(ORDER_INVOICE_BUCKET).remove([inv.storage_path]);
  }
  const { error } = await supabase.from('purchase_order_invoices')
    .delete().eq('id', invoiceId).eq('organization_id', orgId);
  if (error) return dbError('No se pudo borrar la factura', error);
  return { success: true };
}

/** URL firmada (1 h) de una factura — carga perezosa al tocar el chip. */
export async function getOrderInvoiceUrl(invoiceId: string): Promise<
  { error: string } | { success: true; url: string }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;
  const { data: inv } = await supabase
    .from('purchase_order_invoices')
    .select('storage_path')
    .eq('id', invoiceId).eq('organization_id', orgId).maybeSingle();
  if (!inv) return { error: 'Factura no encontrada' };
  const url = await signOrderInvoiceUrl(supabase, inv.storage_path);
  if (!url) return { error: 'No se pudo firmar la URL de la factura' };
  return { success: true, url };
}

// ── Hilo por línea Compras B ↔ OT (Tanda 3, mig 062) ────────────────────────
// Compras B pregunta parado en la línea de la planilla; OT responde desde la
// pestaña espejo de la revisión. Texto solo (los adjuntos del hilo 052 se
// suman si el uso lo pide). Realtime publicado — el otro lado lo ve en vivo.

/** Compras B escribe un mensaje en el hilo de una línea. El case_id se deriva
 *  de la línea (no se confía el par del cliente — mismo criterio que el lado OT). */
/** A4 (mig 064) — mensaje del hilo por línea con adjuntos opcionales (imagen/
 *  PDF ≤ 4 MB, bucket compartido `consulta-adjuntos`, patrón postConsultaMessage
 *  de Compras A). FormData: caseId, lineId, body, files[]. Devuelve el mensaje
 *  con los adjuntos y sus URLs firmadas listas para mostrar. */
export async function postCaseLineMessage(formData: FormData): Promise<
  { error: string } | { success: true; message: LineMessageRow }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, user, orgId } = ctx;

  const caseId = String(formData.get('caseId') ?? '');
  const lineId = String(formData.get('lineId') ?? '');
  if (!caseId || !lineId) return { error: 'Falta la línea de la consulta' };
  const text = String(formData.get('body') ?? '').trim();
  const files = formData.getAll('files').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  if (!text && files.length === 0) return { error: 'Escribí un mensaje o adjuntá un archivo' };
  for (const f of files) {
    if (!CONSULTA_MIME.has(f.type)) return { error: `Tipo no permitido: ${f.name} (sólo imagen o PDF)` };
    if (f.size > CONSULTA_MAX_BYTES) return { error: `"${f.name}" supera el máximo de ${CONSULTA_MAX_LABEL}` };
  }

  const { data: line } = await supabase
    .from('purchase_case_lines')
    .select('id, case_id')
    .eq('id', lineId).eq('organization_id', orgId).maybeSingle();
  if (!line) return { error: 'Línea no encontrada' };
  if (line.case_id !== caseId) return { error: 'La línea no pertenece al caso' };

  const { data: row, error } = await supabase
    .from('purchase_line_messages')
    .insert({
      organization_id: orgId, case_id: line.case_id, line_id: lineId,
      author_role: 'compras_b', author_id: user.id, body: text,
    })
    .select('id, case_id, line_id, author_role, body, created_at')
    .single();
  if (error) return dbError('No se pudo enviar el mensaje', error);

  const attachments: LineMessageAttachmentRow[] = [];
  for (const f of files) {
    const ext = CONSULTA_EXT_BY_MIME[f.type] ?? 'bin';
    const path = `${orgId}/${row.id}/${randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(CONSULTA_BUCKET)
      .upload(path, f, { contentType: f.type, upsert: false });
    if (upErr) return dbError(`No se pudo subir ${f.name}`, upErr);
    const { data: att, error: attErr } = await supabase
      .from('purchase_line_message_attachments')
      .insert({
        organization_id: orgId, message_id: row.id, storage_path: path,
        file_name: f.name, mime_type: f.type, size_bytes: f.size,
      })
      .select('id')
      .single();
    if (attErr) return dbError('No se pudo adjuntar el archivo', attErr);
    const { data: signed } = await supabase.storage.from(CONSULTA_BUCKET).createSignedUrl(path, 3600);
    attachments.push({
      id: att.id, file_name: f.name, mime_type: f.type, storage_path: path,
      url: signed?.signedUrl ?? null,
    });
  }

  // Escribir también sella la lectura propia (lo propio nunca cuenta como no-leído).
  await supabase.from('purchase_case_lines')
    .update({ last_read_compras_b_at: new Date().toISOString() })
    .eq('id', lineId).eq('organization_id', orgId);
  return { success: true, message: { ...(row as LineMessageRow), attachments } };
}

/** URL firmada (1 h) de un adjunto ya guardado del hilo por línea — carga
 *  perezosa al tocar el chip. La consumen ambos lados (Compras B y OT). */
export async function getLineAttachmentUrl(attachmentId: string): Promise<
  { error: string } | { success: true; url: string }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;
  const { data, error } = await supabase
    .from('purchase_line_message_attachments')
    .select('storage_path')
    .eq('id', attachmentId)
    .eq('organization_id', orgId)
    .single();
  if (error || !data) return { error: error?.message ?? 'Adjunto no encontrado' };
  const { data: signed, error: sErr } = await supabase.storage
    .from(CONSULTA_BUCKET)
    .createSignedUrl(data.storage_path, 3600);
  if (sErr || !signed) return { error: sErr?.message ?? 'No se pudo generar el enlace' };
  return { success: true, url: signed.signedUrl };
}

/** Compras B leyó el hilo de una línea: sella la lectura (contador a 0).
 *  Sin revalidate: leer no cambia datos para otros; el cliente apaga optimista. */
export async function markLineReadComprasB(lineIds: string[]) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (lineIds.length === 0) return { success: true };
  const { error } = await supabase
    .from('purchase_case_lines')
    .update({ last_read_compras_b_at: new Date().toISOString() })
    .in('id', lineIds).eq('organization_id', orgId);
  if (error) return dbError('No se pudo marcar como leído', error);
  return { success: true };
}

// ── Reload acotado del caso (Tanda C) ──────────────────────────────────────
// Devuelve TODO lo scoped a un caso para que el cliente reconcilie su espejo
// local tras una mutación, sin recargar la página completa.

export type CaseDataBundle = {
  case: CaseRow | null;
  lines: CaseLineRow[];
  origins: CaseLineOriginRow[];
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];
  /** TRAMOS del caso (mig 069) — la unidad de compra. */
  segments: SegmentRow[];
  /** Reparto por compuesto de cada tramo (mig 076). */
  segmentCompositeShares: SegmentCompositeShareRow[];
  consultations: ConsultationRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  orderArrivals: OrderArrivalRow[];
  orderInvoices: OrderInvoiceRow[];
  lineMessages: LineMessageRow[];
  /** Serie de índice de la organización (mig 068). No es del caso, pero viaja
   *  en el mismo reload para que la tarjeta de índice se reconcilie sin F5. */
  priceIndexValues: PriceIndexValueRow[];
};

export async function getCaseData(
  caseId: string,
): Promise<{ error: string } | { success: true; data: CaseDataBundle }> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;

  // fetchAllRows en las colecciones que pueden superar el cap de 1000 filas de
  // PostgREST (CLAUDE.md §13): lines/origins crecen con la explosión de compuestos.
  const [
    { data: caseRow },
    { data: lines },
    { data: origins },
    { data: options },
    { data: selections },
    { data: approvals },
    { data: approvalLines },
    { data: approved },
    { data: consultations },
    { data: priceIndexValues },
    { data: segments },
    { data: segmentCompositeShares },
  ] = await Promise.all([
    supabase.from('purchase_cases')
      .select('id, project_id, revision_id, status, request_number, urgent_authorization_at, urgent_authorization_note, approved_at, notes, base_index_month, base_index_month_source, index_code, index_mode, applied_index_month')
      .eq('id', caseId).eq('organization_id', orgId).maybeSingle(),
    fetchAllRows<CaseLineRow>(() => supabase.from('purchase_case_lines')
      .select('id, case_id, catalog_item_id, designation, family_code, category_id, category_name, unit_symbol, brand, brand_locked, qty_total, ref_unit_price_ars, ref_maturity, ref_supplier_name, ref_currency, ref_unit_price_usd, ref_usd_rate, ref_price_date, is_component, display_order, notes, last_read_compras_b_at, last_read_ot_at')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<CaseLineOriginRow>(() => supabase.from('purchase_case_line_origins')
      .select('id, case_id, line_id, budget_item_id, origin_kind, composite_catalog_item_id, composite_designation, composite_category_name, composite_qty, per_unit_qty, qty, ref_unit_price_ars')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<QuoteOptionRow>(() => supabase.from('purchase_quote_options')
      .select(OPTION_COLS)
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<SelectionRow>(() => supabase.from('purchase_item_selections')
      .select('id, case_id, line_id, segment_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text, fixed_by, fixed_at')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    supabase.from('purchase_approvals')
      .select('id, case_id, order_number, status, requested_at, approved_at, usd_rate_at_approval, return_comment, annul_reason, resumed_at, corrects_approval_id, authorization_channel, authorization_note, created_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: true }),
    fetchAllRows<ApprovalLineRow>(() => supabase.from('purchase_approval_lines')
      .select('id, case_id, approval_id, line_id, segment_id')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<ApprovedItemRow>(() => supabase.from('purchase_approved_items')
      .select('id, case_id, approval_id, line_id, segment_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_kind')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('approved_at', { ascending: false })),
    supabase.from('purchase_consultations')
      .select('id, case_id, target, consultation_type, message, budget_item_ids, status, response, created_at, resolved_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: false }),
    supabase.from('price_index_values')
      .select('id, index_code, period_month, value, source, source_ref, published_at, note, loaded_at')
      .eq('organization_id', orgId)
      .order('period_month', { ascending: true }),
    fetchAllRows<SegmentRow>(() => supabase.from('purchase_case_line_segments')
      .select(SEGMENT_COLS)
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<SegmentCompositeShareRow>(() => supabase.from('purchase_case_segment_composite_shares')
      .select(SHARE_COLS)
      .eq('organization_id', orgId).eq('case_id', caseId)),
  ]);

  // Hilo por línea (Tanda 3, mig 062) + adjuntos embebidos (A4, mig 064).
  const { data: lineMessages } = await fetchAllRows<LineMessageRow>(() =>
    supabase.from('purchase_line_messages')
      .select(`id, case_id, line_id, author_role, body, created_at, ${COMPRAS_B_ATTACHMENTS_EMBED}`)
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: true }));

  // Órdenes (Tanda 2): llegadas/facturas se scopean vía los ids de las órdenes
  // del caso (no llevan case_id propio). fetchAllRows (§13): las colecciones
  // por caso son acumulativas (órdenes/llegadas no se borran al completarse).
  const { data: orders } = await fetchAllRows<OrderRow>(() =>
    supabase.from('purchase_orders')
      .select('id, case_id, order_number, approval_id, supplier_id, supplier_name, expected_date, notes, real_total_ars, paid_at, invoice_skipped_at, real_supplier_id, real_supplier_name, created_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('order_number', { ascending: true }));
  const orderIds = (orders ?? []).map((o) => o.id);
  const { data: orderItems } = orderIds.length
    ? await fetchAllRows<OrderItemRow>(() =>
        supabase.from('purchase_order_items')
          .select('id, order_id, approved_item_id, line_id, segment_id, qty_ordered, real_unit_price_ars, real_supplier_name, reprice_reason, reprice_reason_text, delivery_days, cancelled_at, cancel_kind, cancel_note, cancel_refunded')
          .eq('organization_id', orgId).in('order_id', orderIds))
    : { data: [] as OrderItemRow[] };
  const orderItemIds = (orderItems ?? []).map((i) => i.id);
  const [{ data: orderArrivals }, { data: orderInvoices }] = await Promise.all([
    orderItemIds.length
      ? fetchAllRows<OrderArrivalRow>(() =>
          supabase.from('purchase_order_arrivals')
            .select('id, order_item_id, qty_arrived, arrived_on, note, created_at')
            .eq('organization_id', orgId).in('order_item_id', orderItemIds)
            .order('created_at', { ascending: true }))
      : Promise.resolve({ data: [] as OrderArrivalRow[] }),
    orderIds.length
      ? fetchAllRows<OrderInvoiceRow>(() =>
          supabase.from('purchase_order_invoices')
            .select('id, order_id, order_item_id, storage_path, file_name, mime_type, size_bytes, invoice_number, created_at')
            .eq('organization_id', orgId).in('order_id', orderIds)
            .order('created_at', { ascending: true }))
      : Promise.resolve({ data: [] as OrderInvoiceRow[] }),
  ]);

  const data: CaseDataBundle = {
    case: (caseRow ?? null) as CaseRow | null,
    lines: (lines ?? []) as CaseLineRow[],
    origins: (origins ?? []) as CaseLineOriginRow[],
    options: (options ?? []) as QuoteOptionRow[],
    selections: (selections ?? []) as SelectionRow[],
    approvals: (approvals ?? []) as ApprovalRow[],
    approvalLines: (approvalLines ?? []) as ApprovalLineRow[],
    approved: (approved ?? []) as ApprovedItemRow[],
    consultations: (consultations ?? []) as ConsultationRow[],
    orders: (orders ?? []) as OrderRow[],
    orderItems: (orderItems ?? []) as OrderItemRow[],
    orderArrivals: (orderArrivals ?? []) as OrderArrivalRow[],
    orderInvoices: (orderInvoices ?? []) as OrderInvoiceRow[],
    lineMessages: (lineMessages ?? []) as LineMessageRow[],
    priceIndexValues: (priceIndexValues ?? []) as PriceIndexValueRow[],
    segments: (segments ?? []) as SegmentRow[],
    segmentCompositeShares: (segmentCompositeShares ?? []) as SegmentCompositeShareRow[],
  };
  return { success: true as const, data };
}

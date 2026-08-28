// ── resumen — derivación PURA de la radiografía de la solicitud (T8) ────────
// EL RESUMEN REGISTRA LA PLATA QUE YA SALIÓ (regla de universo): un renglón por
// tramo del que YA SE PAGÓ la compra, más la porción de STOCK ya RESERVADA en
// Seguimiento. Un tramo aprobado pero sin pagar NO aparece — se confirma el
// pago en el pedido (paso 5) y recién ahí entra acá. Los renglones se agrupan
// bajo su ítem en orden cronológico y los totales al pie miden ese MISMO
// universo. 100 % derivado de las colecciones del caso — sin tablas nuevas,
// sin estado persistido (MP §8).
//
// Este módulo es también el DATO TIPADO para Gerencia (T8 §5): cuando Gerencia
// se diseñe, consume `deriveCaseResumen` (o sus piezas) sin depender de la UI
// de Compras B. Reglas canónicas que encapsula (MP §5):
//   · DESEMPEÑO DE COMPRA: por tramo, precio APROBADO vs referencia INDEXADA
//     con el coeficiente SELLADO del tramo (los cerrados no se re-indexan),
//     medido sobre la cantidad a COMPRA (el stock no gasta caja). Positivo =
//     sobrecosto; negativo = mejora.
//   · DESVÍO DE PAGO (T7): línea propia, separada — jamás sumada al desempeño.
//   · CAJA vs VALOR (T5): el stock aporta cero a caja; su valor va aparte y
//     nunca se suma.
//   · Devuelto/cancelado CON devolución del dinero no suma al costo real; sin
//     devolución (o legacy null) sigue sumando.

import { indexedRefArs } from '@/lib/priceIndex';
import { deriveSegmentContext, stockUnitValueArs } from './segments';
import { countsInRealCost, orderRealTotal, orderDeviationTotal } from './ordersShared';
import type {
  CaseLineRow, SegmentRow, ApprovalRow, ApprovalLineRow, ApprovedItemRow,
  OrderRow, OrderItemRow, RepriceReasonCode, SegmentCompositeShareRow,
} from './types';

/** Desglose de PROCEDENCIA de la cantidad de un tramo (mig 076): qué parte se
 *  pidió directamente en la fila del ítem y qué parte la aportó cada
 *  compuesto. El Resumen registra lo EFECTIVAMENTE comprado (el total del
 *  tramo); esto sólo explica de dónde salió. null = sin aporte de compuestos. */
export type TramoProcedencia = {
  direct: number;
  composites: { designation: string; qty: number }[];
};

export function tramoProcedencia(
  qtyTotal: number,
  shares: Pick<SegmentCompositeShareRow, 'composite_designation' | 'qty'>[],
): TramoProcedencia | null {
  const comps = shares
    .map((s) => ({ designation: s.composite_designation ?? 'compuesto', qty: Number(s.qty) }))
    .filter((c) => c.qty > 1e-9);
  if (comps.length === 0) return null;
  const shareSum = comps.reduce((s, c) => s + c.qty, 0);
  return { direct: Math.max(0, qtyTotal - shareSum), composites: comps };
}

/** Texto del desglose: «5 directas + 1 de Llave Combinación». */
export function fmtProcedencia(p: TramoProcedencia, qty: (v: number) => string): string {
  const parts: string[] = [];
  if (p.direct > 1e-9) parts.push(`${qty(p.direct)} directa${p.direct !== 1 ? 's' : ''}`);
  for (const c of p.composites) parts.push(`${qty(c.qty)} de ${c.designation}`);
  return parts.join(' + ');
}

export type ResumenTramo = {
  segmentId: string;
  seq: number;
  /** Nº de orden de compra en la que se resolvió (null sólo legacy). */
  orderNumber: number | null;
  /** Fecha en que se resolvió = aprobación de su orden. */
  resolvedOn: string | null;
  /** Fecha de pago del pedido. Null sólo en un renglón que entró por su STOCK
   *  reservado (sin compra pagada). */
  paidOn: string | null;
  /** Fecha en que se reservó el stock (null = el tramo no aporta stock). */
  stockReservedOn: string | null;
  /** Cantidad de stock RESERVADA (0 si la reserva sigue pendiente). */
  qtyStock: number;
  /** Cantidad comprada y PAGADA (0 si el renglón entró sólo por su stock). */
  qtyBuy: number;
  /** Procedencia de la cantidad (directa + aportes de compuestos); null si el
   *  tramo es enteramente directo. */
  procedencia: TramoProcedencia | null;
  /** Proveedor elegido; null = enteramente stock valorizado a referencia. */
  supplierName: string | null;
  /** Neto unitario aprobado (null si no hubo proveedor — tramo de stock). */
  approvedUnit: number | null;
  /** Referencia contra la que se comparó. */
  refUnitOriginal: number | null;
  coefficient: number | null;      // sellado en el tramo
  refUnitIndexed: number | null;   // original × coeficiente sellado
  indexCode: string | null;
  indexMode: 'auto' | 'manual' | null;
  baseMonth: string | null;
  appliedMonth: string | null;
  /** Desempeño del tramo: qty_buy × (aprobado − ref indexada). null = sin
   *  compra o sin referencia. Positivo = sobrecosto. */
  performance: number | null;
  /** Desvío de pago (T7): Σ qty pagada × (real − aprobado); null = sin desvío. */
  deviation: number | null;
  deviationReason: RepriceReasonCode | null;
  deviationReasonText: string | null;
  realSupplierName: string | null;
  /** Resolución sin entrega del ítem del pedido, si la hubo. */
  cancelled: { kind: 'cancelado' | 'devuelto'; refunded: boolean | null; note: string | null } | null;
  /** Monto a caja del tramo (qty_buy × aprobado; 0 sin proveedor). */
  caja: number;
  /** Valor del stock (qty_stock × valor unitario sellado). Nunca suma a caja. */
  stockValue: number | null;
  /** true = el stock se valorizó a referencia indexada (no hubo proveedor). */
  stockByReference: boolean;
};

export type ResumenItem = {
  lineId: string;
  designation: string;
  brand: string | null;
  unitSymbol: string | null;
  qtyTotal: number;
  /** Σ cantidades de los tramos resueltos (stock + compra). */
  qtyResolved: number;
  tramos: ResumenTramo[];
  caja: number;
  stockValue: number;
  performance: number;
  deviation: number;
};

export type ResumenGroup = {
  category: string;
  items: ResumenItem[];
  caja: number;
  performance: number;
  deviation: number;
};

export type ResumenTotals = {
  /** Σ cantidad registrada × referencia congelada ORIGINAL, sobre el universo
   *  del Resumen (lo pagado + el stock reservado) — no sobre la solicitud
   *  entera: es el cotizado de exactamente lo que se muestra. */
  cotizadoOriginal: number;
  /** Lo mismo contra la referencia INDEXADA con el coeficiente sellado de cada
   *  tramo (los cerrados no se re-indexan). */
  cotizadoVigente: number;
  /** Caja efectivamente gastada: pedidos PAGADOS, con la regla de devolución. */
  cajaGastada: number;
  pedidosPagados: number;
  /** Desempeño de compra acumulado (Σ tramos; + = sobrecosto). */
  desempeno: number;
  /** Desvío de pago acumulado — línea propia, separada del desempeño. */
  desvio: number;
  /** Devueltos/cancelados de pedidos pagados, separados por devolución. */
  devueltos: {
    conDevolucion: { count: number; amount: number };
    sinDevolucion: { count: number; amount: number };
  };
};

export type CaseResumen = { groups: ResumenGroup[]; totals: ResumenTotals };

/** Total cotizado ORIGINAL: Σ qty_total × referencia congelada (líneas con
 *  precio). Fuente única (§7) — la consumen la cabecera y los totales del
 *  Resumen. */
export function cotizadoOriginalTotal(
  lines: Pick<CaseLineRow, 'qty_total' | 'ref_unit_price_ars'>[],
): number {
  let t = 0;
  for (const l of lines) {
    if (l.ref_unit_price_ars == null) continue;
    t += Number(l.qty_total ?? 0) * l.ref_unit_price_ars;
  }
  return t;
}

export function deriveCaseResumen(input: {
  lines: CaseLineRow[];
  segments: SegmentRow[];
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  /** Reparto por compuesto de cada tramo (mig 076) — sólo para el desglose de
   *  procedencia; no cambia ningún monto. */
  shares?: SegmentCompositeShareRow[];
}): CaseResumen {
  const {
    lines, segments, approvals, approvalLines, approved, orders, orderItems,
  } = input;
  const sharesBySegment = new Map<string, SegmentCompositeShareRow[]>();
  for (const s of input.shares ?? []) {
    if (!sharesBySegment.has(s.segment_id)) sharesBySegment.set(s.segment_id, []);
    sharesBySegment.get(s.segment_id)!.push(s);
  }

  const segCtx = deriveSegmentContext(segments, approvals, approvalLines, orders, orderItems);
  const approvalById = new Map(approvals.map((a) => [a.id, a]));
  const approvedById = new Map(approved.map((a) => [a.id, a]));
  const approvedBySegment = new Map<string, ApprovedItemRow>();
  for (const a of approved) if (a.segment_id) approvedBySegment.set(a.segment_id, a);
  const orderById = new Map(orders.map((o) => [o.id, o]));
  const itemsBySegment = new Map<string, OrderItemRow[]>();
  for (const it of orderItems) {
    const segId = it.segment_id ?? approvedById.get(it.approved_item_id)?.segment_id ?? null;
    if (!segId) continue;
    if (!itemsBySegment.has(segId)) itemsBySegment.set(segId, []);
    itemsBySegment.get(segId)!.push(it);
  }

  // ── Un renglón por tramo RESUELTO (approved / closed) ─────────────────────
  const lineById = new Map(lines.map((l) => [l.id, l]));
  const tramosByLine = new Map<string, ResumenTramo[]>();

  for (const seg of segments) {
    const state = segCtx.state.get(seg.id);
    if (state !== 'approved' && state !== 'closed') continue;
    const line = lineById.get(seg.line_id);
    if (!line) continue;

    const approval = approvalById.get(segCtx.approvalId.get(seg.id) ?? '');
    const snap = approvedBySegment.get(seg.id) ?? null;
    const coefficient = seg.index_coefficient != null && Number(seg.index_coefficient) > 0
      ? Number(seg.index_coefficient) : null;
    const refUnitOriginal = line.ref_unit_price_ars;
    const refUnitIndexed = coefficient != null
      ? indexedRefArs(refUnitOriginal, coefficient)
      : refUnitOriginal;
    const approvedUnit = snap ? snap.net_price_ars_approved : null;

    // Pago y desvío (T7) — de los ítems de pedido del tramo en pedidos PAGADOS.
    // El MONTO del desvío sale del helper canónico (§7, orderDeviationTotal);
    // el loop sólo junta metadata (fecha de pago, motivo, resolución).
    let paidOn: string | null = null;
    let deviationReason: RepriceReasonCode | null = null;
    let deviationReasonText: string | null = null;
    let realSupplierName: string | null = null;
    let cancelled: ResumenTramo['cancelled'] = null;
    const paidSegItems: OrderItemRow[] = [];
    for (const it of itemsBySegment.get(seg.id) ?? []) {
      const o = orderById.get(it.order_id);
      if (it.cancelled_at && it.cancel_kind) {
        cancelled = { kind: it.cancel_kind, refunded: it.cancel_refunded, note: it.cancel_note };
      }
      if (!o?.paid_at) continue;
      paidSegItems.push(it);
      if (paidOn == null || o.paid_at < paidOn) paidOn = o.paid_at;
      if (it.real_supplier_name) realSupplierName = it.real_supplier_name;
      if (it.reprice_reason) deviationReason = it.reprice_reason;
      if (it.reprice_reason_text) deviationReasonText = it.reprice_reason_text;
    }

    // ── UNIVERSO DEL RESUMEN: plata que YA salió ─────────────────────────────
    // La compra entra cuando su pedido está PAGADO; el stock, cuando está
    // RESERVADO en Seguimiento (ahí deja de ser una intención y pasa a ser
    // material comprometido con la obra). Un tramo sin ninguna de las dos cosas
    // no es parte del registro: vive en Órdenes / Seguimiento hasta que lo sea.
    const qtyBuy = paidOn != null ? Number(seg.qty_buy ?? 0) : 0;
    const stockReservedOn = seg.stock_reserved_at;
    const qtyStock = stockReservedOn != null ? Number(seg.qty_stock ?? 0) : 0;
    if (qtyBuy <= 1e-9 && qtyStock <= 1e-9) continue;

    const hasDeviation = paidSegItems.some(
      (it) => countsInRealCost(it) && it.real_unit_price_ars != null);
    const deviation = hasDeviation ? orderDeviationTotal(paidSegItems, approvedById) : null;

    const performance = approvedUnit != null && refUnitIndexed != null && qtyBuy > 1e-9
      ? qtyBuy * (approvedUnit - refUnitIndexed)
      : null;
    // Valorización del stock: helper canónico (§7). En un tramo RESUELTO el
    // orden es: valor sellado (mig 072) → precio del proveedor aprobado
    // (legacy pre-072 sin sello) → referencia con el coeficiente sellado.
    // liveCoefficient = 1 a propósito: un tramo cerrado NUNCA se re-indexa al
    // coeficiente vivo (segmentCoefficient usa el sellado; 1 es el fallback
    // para sellos legacy sin coeficiente).
    const stockUnit = qtyStock > 1e-9
      ? stockUnitValueArs(seg, refUnitOriginal, 1, approvedUnit)
      : null;
    const stockValue = stockUnit != null ? qtyStock * stockUnit : null;

    const tramo: ResumenTramo = {
      segmentId: seg.id,
      seq: seg.seq,
      orderNumber: segCtx.orderNumber.get(seg.id) ?? approval?.order_number ?? null,
      resolvedOn: approval?.approved_at ?? snap?.approved_at ?? null,
      paidOn,
      stockReservedOn,
      qtyStock,
      qtyBuy,
      procedencia: tramoProcedencia(qtyStock + qtyBuy, sharesBySegment.get(seg.id) ?? []),
      supplierName: snap?.supplier_name_snapshot ?? null,
      approvedUnit,
      refUnitOriginal,
      coefficient,
      refUnitIndexed,
      indexCode: seg.index_code,
      indexMode: seg.index_mode,
      baseMonth: seg.index_base_month,
      appliedMonth: seg.index_applied_month,
      performance,
      deviation,
      deviationReason,
      deviationReasonText,
      realSupplierName,
      cancelled,
      caja: approvedUnit != null ? qtyBuy * approvedUnit : 0,
      stockValue,
      stockByReference: qtyStock > 1e-9 && snap == null,
    };
    if (!tramosByLine.has(seg.line_id)) tramosByLine.set(seg.line_id, []);
    tramosByLine.get(seg.line_id)!.push(tramo);
  }

  // ── Agrupación: categoría → ítem → tramos en orden cronológico ────────────
  const items: (ResumenItem & { category: string })[] = [];
  for (const [lineId, tramos] of tramosByLine) {
    const line = lineById.get(lineId)!;
    tramos.sort((a, b) => (a.resolvedOn ?? '').localeCompare(b.resolvedOn ?? '') || a.seq - b.seq);
    items.push({
      lineId,
      category: line.category_name ?? '—',
      designation: line.designation,
      brand: line.brand,
      unitSymbol: line.unit_symbol,
      qtyTotal: Number(line.qty_total ?? 0),
      qtyResolved: tramos.reduce((s, t) => s + t.qtyStock + t.qtyBuy, 0),
      tramos,
      caja: tramos.reduce((s, t) => s + t.caja, 0),
      stockValue: tramos.reduce((s, t) => s + (t.stockValue ?? 0), 0),
      performance: tramos.reduce((s, t) => s + (t.performance ?? 0), 0),
      deviation: tramos.reduce((s, t) => s + (t.deviation ?? 0), 0),
    });
  }
  const byCat = new Map<string, (ResumenItem & { category: string })[]>();
  for (const it of items.sort((a, b) => b.caja - a.caja)) {
    if (!byCat.has(it.category)) byCat.set(it.category, []);
    byCat.get(it.category)!.push(it);
  }
  const groups: ResumenGroup[] = Array.from(byCat.entries()).map(([category, list]) => ({
    category,
    items: list,
    caja: list.reduce((s, i) => s + i.caja, 0),
    performance: list.reduce((s, i) => s + i.performance, 0),
    deviation: list.reduce((s, i) => s + i.deviation, 0),
  })).sort((a, b) => b.caja - a.caja);

  // ── Totales al pie — el MISMO universo que los renglones ──────────────────
  // El cotizado de referencia se mide sobre lo registrado (cantidad pagada +
  // stock reservado), no sobre la solicitud entera: así la comparación contra
  // la caja gastada es entre las dos caras de la misma compra. El cotizado
  // vigente de la SOLICITUD (que sí mira todo, saldo incluido) vive en la
  // tarjeta de cabecera con su propia derivación.
  let cotizadoOriginal = 0;
  let cotizadoVigente = 0;
  for (const tramos of tramosByLine.values()) {
    for (const t of tramos) {
      const qty = t.qtyStock + t.qtyBuy;
      cotizadoOriginal += qty * (t.refUnitOriginal ?? 0);
      cotizadoVigente += qty * (t.refUnitIndexed ?? t.refUnitOriginal ?? 0);
    }
  }

  const paidOrderIds = new Set(orders.filter((o) => o.paid_at).map((o) => o.id));
  const paidItems = orderItems.filter((it) => paidOrderIds.has(it.order_id));
  const devueltos = {
    conDevolucion: { count: 0, amount: 0 },
    sinDevolucion: { count: 0, amount: 0 },
  };
  for (const it of paidItems) {
    if (!it.cancelled_at) continue;
    const a = approvedById.get(it.approved_item_id);
    const amount = Number(it.qty_ordered) * (it.real_unit_price_ars ?? a?.net_price_ars_approved ?? 0);
    if (it.cancel_refunded === true) {
      devueltos.conDevolucion.count += 1;
      devueltos.conDevolucion.amount += amount;
    } else {
      devueltos.sinDevolucion.count += 1;
      devueltos.sinDevolucion.amount += amount;
    }
  }

  const totals: ResumenTotals = {
    cotizadoOriginal,
    cotizadoVigente,
    cajaGastada: orderRealTotal(paidItems, approvedById),
    pedidosPagados: paidOrderIds.size,
    desempeno: groups.reduce((s, g) => s + g.performance, 0),
    desvio: orderDeviationTotal(paidItems, approvedById),
    devueltos,
  };

  return { groups, totals };
}

// ── ordersShared — helpers PUROS de órdenes de compra (Tanda 2) ─────────────
// El estado de una orden y los pendientes se DERIVAN de llegadas y órdenes
// (nunca se persisten — sin doble verdad). Consumidos por OrdersStage y por
// el export de la Tanda 4.

import type { ApprovedItemRow, OrderRow, OrderItemRow, OrderArrivalRow } from './types';

/** Cantidad ya ordenada por approved_item (suma entre todas las órdenes). */
export function orderedQtyByApproved(orderItems: OrderItemRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const it of orderItems) {
    m.set(it.approved_item_id, (m.get(it.approved_item_id) ?? 0) + Number(it.qty_ordered));
  }
  return m;
}

/** Cantidad llegada por ítem de orden (las llegadas restan del pendiente). */
export function arrivedQtyByOrderItem(arrivals: OrderArrivalRow[]): Map<string, number> {
  const m = new Map<string, number>();
  for (const a of arrivals) {
    m.set(a.order_item_id, (m.get(a.order_item_id) ?? 0) + Number(a.qty_arrived));
  }
  return m;
}

/** Pendiente de ordenar de un ítem aprobado (nunca negativo para display). */
export function pendingToOrder(a: ApprovedItemRow, ordered: Map<string, number>): number {
  return Math.max(0, Number(a.quantity_approved) - (ordered.get(a.id) ?? 0));
}

export type OrderDerivedState = 'pendiente' | 'parcial' | 'completa';

/** Estado derivado de la orden: sin llegadas → pendiente; todo llegado →
 *  completa; algo llegado → parcial. */
export function deriveOrderState(
  items: OrderItemRow[],
  arrivedByItem: Map<string, number>,
): OrderDerivedState {
  if (items.length === 0) return 'pendiente';
  let any = false;
  let all = true;
  for (const it of items) {
    const got = arrivedByItem.get(it.id) ?? 0;
    if (got > 0) any = true;
    if (got < Number(it.qty_ordered)) all = false;
  }
  if (all) return 'completa';
  return any ? 'parcial' : 'pendiente';
}

/** Total aprobado de la orden = Σ qty_ordered × neto aprobado del snapshot. */
export function orderApprovedTotal(
  items: OrderItemRow[],
  approvedById: Map<string, ApprovedItemRow>,
): number {
  let t = 0;
  for (const it of items) {
    const a = approvedById.get(it.approved_item_id);
    if (a) t += Number(it.qty_ordered) * (a.net_price_ars_approved ?? 0);
  }
  return t;
}

/** Nº de orden para display: OC-01, OC-02… */
export function fmtOrderNumber(o: OrderRow): string {
  return `OC-${String(o.order_number).padStart(2, '0')}`;
}

/** Fecha date-only (YYYY-MM-DD) o timestamp → DD/MM/YY sin sorpresas de TZ. */
export function fmtDateAr(iso: string | null): string {
  if (!iso) return '—';
  const d = iso.slice(0, 10).split('-');
  if (d.length !== 3) return '—';
  return `${d[2]}/${d[1]}/${d[0].slice(2)}`;
}

/** Cantidad con formato es-AR (enteros sin decimales). */
export function fmtQty(q: number): string {
  return Number.isInteger(q) ? q.toLocaleString('es-AR') : q.toFixed(2).replace('.', ',');
}

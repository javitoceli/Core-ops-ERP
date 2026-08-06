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

// Vocabulario canónico del estado DERIVADO de la orden (capa derivada, mismo
// espíritu que REQUEST_STATUS_STYLE): etiqueta + tono por token, fuente única
// para la UI y cualquier futuro consumidor (export, Gerencia).
export const ORDER_STATE_STYLE: Record<OrderDerivedState, { label: string; cls: string }> = {
  pendiente: { label: 'Pendiente', cls: 'bg-raise text-muted border-line' },
  parcial:   { label: 'Parcial',   cls: 'bg-info-soft text-info border-info' },
  completa:  { label: 'Completa',  cls: 'bg-accent-soft text-accent-ink border-accent' },
};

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

/** Nº de PEDIDO para display: Pedido 01, Pedido 02… (reestructura B9: el
 *  globo es el pedido; "Orden de compra" quedó para la aprobación parcial). */
export function fmtOrderNumber(o: OrderRow): string {
  return `Pedido ${String(o.order_number).padStart(2, '0')}`;
}

/** B4 — el pedido se nombra por su CONTENIDO (no se pregunta proveedor):
 *  un solo proveedor aprobado → ese nombre; varios → "Proveedores varios";
 *  legacy con supplier_name propio → se respeta. */
export function orderDisplayName(
  o: OrderRow,
  items: OrderItemRow[],
  approvedById: Map<string, ApprovedItemRow>,
): string {
  if (o.supplier_name) return o.supplier_name;
  const names = new Set<string>();
  for (const it of items) {
    const a = approvedById.get(it.approved_item_id);
    if (a?.supplier_name_snapshot) names.add(a.supplier_name_snapshot);
  }
  if (names.size === 0) return '— sin proveedor';
  if (names.size === 1) return Array.from(names)[0];
  return `Proveedores varios (${names.size})`;
}

// §7 fuente única de formato: fecha y cantidad de display son las mismas del
// export (lib/comprasExport) — una sola definición, dos nombres.
export { printDate as fmtDateAr, printQty as fmtQty } from '@/lib/comprasExport';

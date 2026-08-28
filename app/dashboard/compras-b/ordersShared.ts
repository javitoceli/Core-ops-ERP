// ── ordersShared — helpers PUROS de órdenes de compra (Tanda 2) ─────────────
// El estado de una orden y los pendientes se DERIVAN de llegadas y órdenes
// (nunca se persisten — sin doble verdad). Consumidos por OrdersStage y por
// el export de la Tanda 4.

import type {
  ApprovedItemRow, OrderRow, OrderItemRow, OrderArrivalRow, RepriceReasonCode, SegmentRow,
} from './types';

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

// B6/B3 — ciclo del PEDIDO: creado → pagado → llegó → completado. El pago es
// un EVENTO persistido (paid_at, no derivable de llegadas); el resto se deriva
// de las llegadas. Nunca se persiste el estado (sin doble verdad).
export type OrderDerivedState = 'creado' | 'pagado' | 'llego' | 'completado';

// Vocabulario canónico del estado DERIVADO del pedido (capa derivada, mismo
// espíritu que REQUEST_STATUS_STYLE): etiqueta + tono por token, fuente única
// para la UI y cualquier futuro consumidor (export, Gerencia).
export const ORDER_STATE_STYLE: Record<OrderDerivedState, { label: string; cls: string }> = {
  creado:     { label: 'Creado',       cls: 'bg-raise text-muted border-line' },
  pagado:     { label: 'Pagado',       cls: 'bg-info-violet-soft text-info-violet border-info-violet' },
  llego:      { label: 'Llegó parcial', cls: 'bg-info-soft text-info border-info' },
  completado: { label: 'Completado',   cls: 'bg-accent-soft text-accent-ink border-accent' },
};

/** true si el ítem del pedido quedó RESUELTO sin necesidad de más llegadas:
 *  llegó completo, o fue cancelado/devuelto (C6, mig 067). */
export function orderItemResolved(
  it: Pick<OrderItemRow, 'id' | 'qty_ordered' | 'cancelled_at'>,
  arrivedByItem: Map<string, number>,
): boolean {
  if (it.cancelled_at) return true;
  return (arrivedByItem.get(it.id) ?? 0) >= Number(it.qty_ordered) - 1e-9;
}

/** Mig 080 — ¿la porción de STOCK de los tramos del pedido sigue sin
 *  reservar? Un pedido con stock declarado no cierra hasta que su reserva
 *  esté tildada como RESERVADA (la entrega es informativa, no bloquea). */
export function orderStockPending(
  items: Pick<OrderItemRow, 'segment_id'>[],
  segmentById: Map<string, Pick<SegmentRow, 'qty_stock' | 'stock_reserved_at'>>,
): boolean {
  for (const it of items) {
    if (!it.segment_id) continue;
    const seg = segmentById.get(it.segment_id);
    if (seg && Number(seg.qty_stock) > 1e-9 && !seg.stock_reserved_at) return true;
  }
  return false;
}

/** Estado derivado del pedido: todo resuelto (llegado o cancelado/devuelto) y
 *  stock reservado → completado; algo llegado (o todo llegado con la reserva
 *  pendiente) → llegó (parcial); pagado sin llegadas → pagado; si no → creado. */
export function deriveOrderState(
  order: Pick<OrderRow, 'paid_at'>,
  items: OrderItemRow[],
  arrivedByItem: Map<string, number>,
  stockPending = false,
): OrderDerivedState {
  let any = false;
  let all = items.length > 0;
  for (const it of items) {
    const got = arrivedByItem.get(it.id) ?? 0;
    if (got > 0) any = true;
    if (!orderItemResolved(it, arrivedByItem)) all = false;
  }
  if (all && !stockPending) return 'completado';
  if (any || all) return 'llego';
  return order.paid_at ? 'pagado' : 'creado';
}

// ── C6 — etapa del pedido en el tablero de carriles (Pago→Facturas→Envío→Listo).
// Capa DERIVADA pura (patrón CarrilesBoard de Compras A: la etapa nunca se
// hardcodea): el primer gate no cumplido define la etapa actual.
//   · Pago: sin paid_at.
//   · Facturas: pagado pero sin ningún adjunto (con ≥1 puede avanzar; no
//     bloquea por completitud).
//   · Envío: pagado + adjunto, con ítems sin resolver (ni llegados ni
//     cancelados/devueltos) O con la reserva de stock del tramo sin tildar
//     (mig 080: la llegada del pedido y la reserva de stock son dos
//     condiciones de la misma etapa).
//   · Listo: todos los ítems resueltos y el stock reservado.
export type PedidoStage = 'pago' | 'facturas' | 'envio' | 'listo';
export const PEDIDO_STAGE_ORDER: PedidoStage[] = ['pago', 'facturas', 'envio', 'listo'];
export const PEDIDO_STAGE_LABEL: Record<PedidoStage, string> = {
  pago: 'Pago', facturas: 'Facturas', envio: 'Envío', listo: 'Listo',
};

export function derivePedidoStage(
  order: Pick<OrderRow, 'paid_at' | 'invoice_skipped_at'>,
  items: OrderItemRow[],
  arrivedByItem: Map<string, number>,
  invoiceCount: number,
  stockPending = false,
): PedidoStage {
  if (!order.paid_at) return 'pago';
  // F.3 — la factura es lo esperado pero NO un bloqueo: con el sello de
  // «continuar sin factura» (confirmado en la UI) la etapa se considera pasada.
  if (invoiceCount === 0 && !order.invoice_skipped_at) return 'facturas';
  const allResolved = items.length > 0 && items.every((it) => orderItemResolved(it, arrivedByItem));
  return allResolved && !stockPending ? 'listo' : 'envio';
}

/** C6 — fecha de vencimiento de entrega de un ítem: base = pago del pedido
 *  (el reloj de entrega arranca al pagar; fallback: creación del pedido) +
 *  días de entrega (editables; default = plazo del proveedor aprobado).
 *  null si no hay plazo conocido. */
export function orderItemDueDate(
  order: Pick<OrderRow, 'paid_at' | 'created_at'>,
  it: Pick<OrderItemRow, 'delivery_days'>,
  approvedLeadDays: number | null,
): Date | null {
  const days = it.delivery_days ?? approvedLeadDays;
  if (days == null) return null;
  const baseIso = order.paid_at ?? order.created_at;
  const base = new Date(baseIso);
  if (Number.isNaN(base.getTime())) return null;
  const due = new Date(base.getTime());
  due.setDate(due.getDate() + days);
  return due;
}

/** Días restantes hasta una fecha (hoy = 0; negativo = vencido). */
export function daysUntil(due: Date): number {
  const today = new Date();
  const a = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const b = new Date(due.getFullYear(), due.getMonth(), due.getDate());
  return Math.round((b.getTime() - a.getTime()) / 86400000);
}

// ── T7 — desvío de pago (registro, mig 073) ─────────────────────────────────
// El desvío entre lo APROBADO y lo PAGADO es información propia, separada:
// nunca se suma ni se mezcla con el desempeño de compra (que se mide sobre el
// precio aprobado — el comprador hizo su trabajo al cotizar y elegir).

/** Etiquetas del motivo de desvío (fuente única; lista corta para agrupar). */
export const REPRICE_REASON_LABEL: Record<RepriceReasonCode, string> = {
  aumento_proveedor: 'Aumento del proveedor',
  cambio_proveedor: 'Cambio de proveedor',
  otro: 'Otro',
};

/** T7 — ¿el ítem del pedido suma al costo real? Un cancelado/devuelto CON
 *  devolución del dinero deja de sumar; sin devolución (o legacy null) sigue
 *  sumando, porque la plata se gastó aunque el material no se use. */
export function countsInRealCost(
  it: Pick<OrderItemRow, 'cancelled_at' | 'cancel_refunded'>,
): boolean {
  return !(it.cancelled_at && it.cancel_refunded === true);
}

/** B6/T7 — total REAL del pedido: Σ qty × (precio real pagado ?? aprobado),
 *  excluyendo cancelados/devueltos con devolución del dinero. Alimenta la
 *  diferencia del pedido y la pestaña "Resumen de compra". */
export function orderRealTotal(
  items: OrderItemRow[],
  approvedById: Map<string, ApprovedItemRow>,
): number {
  let t = 0;
  for (const it of items) {
    if (!countsInRealCost(it)) continue;
    const a = approvedById.get(it.approved_item_id);
    const unit = it.real_unit_price_ars ?? a?.net_price_ars_approved ?? 0;
    t += Number(it.qty_ordered) * unit;
  }
  return t;
}

/** T7 — DESVÍO DE PAGO acumulado: Σ qty × (real − aprobado) sobre ítems con
 *  precio real registrado que siguen sumando al costo real. Línea propia,
 *  disponible para Gerencia; NUNCA entra al indicador de desempeño de compra. */
export function orderDeviationTotal(
  items: OrderItemRow[],
  approvedById: Map<string, ApprovedItemRow>,
): number {
  let t = 0;
  for (const it of items) {
    if (!countsInRealCost(it)) continue;
    if (it.real_unit_price_ars == null) continue;
    const a = approvedById.get(it.approved_item_id);
    if (!a) continue;
    t += Number(it.qty_ordered) * (it.real_unit_price_ars - (a.net_price_ars_approved ?? 0));
  }
  return t;
}

export type SegmentPaidDeviation = {
  /** Precio unitario realmente pagado (siempre ≠ aprobado si está acá). */
  realUnit: number | null;
  approvedUnit: number;
  /** Proveedor real si difiere del aprobado. */
  realSupplier: string | null;
  reason: RepriceReasonCode | null;
  reasonText: string | null;
};

/** T7 — desvío de pago por TRAMO (para mostrarlo en la fila del tramo pagado:
 *  información, no error). Sólo tramos de pedidos PAGADOS con algún desvío
 *  registrado (precio real o proveedor real). */
export function deriveSegmentPaidDeviation(
  orders: OrderRow[],
  orderItems: OrderItemRow[],
  approvedById: Map<string, ApprovedItemRow>,
): Map<string, SegmentPaidDeviation> {
  const paid = new Set(orders.filter((o) => o.paid_at).map((o) => o.id));
  const m = new Map<string, SegmentPaidDeviation>();
  for (const it of orderItems) {
    if (!it.segment_id || !paid.has(it.order_id)) continue;
    if (it.real_unit_price_ars == null && !it.real_supplier_name) continue;
    const a = approvedById.get(it.approved_item_id);
    m.set(it.segment_id, {
      realUnit: it.real_unit_price_ars,
      approvedUnit: a?.net_price_ars_approved ?? 0,
      realSupplier: it.real_supplier_name,
      reason: it.reprice_reason,
      reasonText: it.reprice_reason_text,
    });
  }
  return m;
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

/** Nº de PEDIDO para display: Pedido 01, Pedido 02… (F.1: la numeración se
 *  reinicia POR ORDEN — mig 079). En contexto de su orden alcanza solo;
 *  fuera de ese contexto usar `fmtPedidoFull`. */
export function fmtOrderNumber(o: Pick<OrderRow, 'order_number'>): string {
  return `Pedido ${String(o.order_number).padStart(2, '0')}`;
}

/** F.1 — identificador COMPLETO del pedido: «Orden 0X · Pedido 0Y». Se usa
 *  donde el pedido aparece sin el encabezado de su orden a la vista (títulos
 *  de drawer, confirmaciones, impresión). */
export function fmtPedidoFull(approvalNumber: number | null, o: Pick<OrderRow, 'order_number'>): string {
  return `${fmtApprovalNumber(approvalNumber)} · ${fmtOrderNumber(o)}`;
}

/** Nº de ORDEN de compra para display: "Orden 01" (null mientras está en
 *  revisión → "Orden —"). Fuente única del formato (guardian §7). */
export function fmtApprovalNumber(orderNumber: number | null): string {
  return `Orden ${orderNumber != null ? String(orderNumber).padStart(2, '0') : '—'}`;
}

/** Total congelado de un ítem aprobado (neto × cantidad). Fuente única del
 *  producto que antes se repetía inline en 5 vistas (guardian §7). */
export function approvedItemTotal(a: ApprovedItemRow): number {
  return (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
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

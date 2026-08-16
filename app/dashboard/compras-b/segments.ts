// ── segments — helpers PUROS del TRAMO (mig 069) ────────────────────────────
// El tramo es la unidad de compra. Su ESTADO y el SALDO de la línea NO se
// persisten: se derivan de dónde está el tramo, igual que `deriveOrderState` /
// `derivePedidoStage` (MASTER_PLAN §8 — sin doble verdad).
//
//   quoting  → no está en ninguna orden: es donde se cotiza y se elige.
//   review   → en una orden esperando a Gerencia (congelado).
//   approved → en una orden aprobada (congelado, con Nº de orden).
//   closed   → su pedido está pagado: inmutable, ya no se toca.
//
// SALDO PENDIENTE de la línea = qty_total − Σ cantidades COMPROMETIDAS
// (review + approved + closed). Un ítem está completo cuando el saldo llega a
// cero (regla del contador "X de N ítems").

import { indexedRefArs } from '@/lib/priceIndex';
import type {
  SegmentRow, ApprovalRow, ApprovalLineRow, OrderRow, OrderItemRow, CaseLineRow,
} from './types';

export type SegmentState = 'quoting' | 'review' | 'approved' | 'closed';

/** Cantidad total del tramo: stock y compra conviven en el mismo tramo. */
export function segmentQty(s: Pick<SegmentRow, 'qty_stock' | 'qty_buy'>): number {
  return Number(s.qty_stock ?? 0) + Number(s.qty_buy ?? 0);
}

/** ¿El tramo está congelado para edición de precios/selección? */
export function isSegmentLocked(state: SegmentState): boolean {
  return state !== 'quoting';
}

// §5 — catálogo canónico del estado del tramo: una sola señal visual por estado
// en toda la app. UN SOLO chip por fila de tramo (el que dice dónde está).
export const SEGMENT_STATE_CHIP: Record<SegmentState, { label: string; cls: string }> = {
  quoting:  { label: 'En cotización', cls: 'bg-raise text-muted border-line' },
  review:   { label: 'En revisión',   cls: 'bg-info-soft text-info border-info' },
  approved: { label: 'Aprobado',      cls: 'bg-accent-soft text-accent-ink border-accent' },
  closed:   { label: 'Cerrado',       cls: 'bg-raise text-muted border-line' },
};

/** Chip de estado del tramo, ya resuelto con su Nº de orden. FUENTE ÚNICA de la
 *  etiqueta: ningún componente arma este texto por su cuenta (MP §5). */
export function segmentChip(state: SegmentState, orderNumber: number | null): { label: string; cls: string } {
  if (state !== 'approved') return SEGMENT_STATE_CHIP[state];
  return {
    label: `Orden ${orderNumber != null ? String(orderNumber).padStart(2, '0') : '—'}`,
    cls: SEGMENT_STATE_CHIP.approved.cls,
  };
}

export type SegmentContext = {
  state: Map<string, SegmentState>;
  /** Nº de orden de la aprobación del tramo (null si está en revisión). */
  orderNumber: Map<string, number | null>;
  /** Fecha de pago del pedido que cerró el tramo. */
  closedOn: Map<string, string>;
  approvalId: Map<string, string>;
};

/**
 * Estado derivado de cada tramo del caso. Un tramo cerrado gana sobre aprobado,
 * y aprobado sobre revisión: el estado es "lo más avanzado que le pasó".
 */
export function deriveSegmentContext(
  segments: SegmentRow[],
  approvals: ApprovalRow[],
  approvalLines: ApprovalLineRow[],
  orders: OrderRow[],
  orderItems: OrderItemRow[],
): SegmentContext {
  const approvalById = new Map(approvals.map((a) => [a.id, a]));
  const orderById = new Map(orders.map((o) => [o.id, o]));

  const state = new Map<string, SegmentState>();
  const orderNumber = new Map<string, number | null>();
  const closedOn = new Map<string, string>();
  const approvalId = new Map<string, string>();

  for (const s of segments) state.set(s.id, 'quoting');

  for (const al of approvalLines) {
    if (!al.segment_id) continue;
    const ap = approvalById.get(al.approval_id);
    // Devuelta o anulada = la orden ya no retiene el tramo: vuelve a cotización.
    if (!ap || ap.status === 'returned' || ap.status === 'annulled') continue;
    if (ap.status === 'review') {
      if (state.get(al.segment_id) === 'quoting') state.set(al.segment_id, 'review');
    } else if (ap.status === 'approved') {
      state.set(al.segment_id, 'approved');
      orderNumber.set(al.segment_id, ap.order_number);
    }
    approvalId.set(al.segment_id, al.approval_id);
  }

  for (const it of orderItems) {
    if (!it.segment_id) continue;
    const o = orderById.get(it.order_id);
    if (o?.paid_at) {
      state.set(it.segment_id, 'closed');
      closedOn.set(it.segment_id, o.paid_at);
    }
  }

  return { state, orderNumber, closedOn, approvalId };
}

export type LineBalance = {
  qtyTotal: number;
  /** Σ de TODOS los tramos de la línea. */
  assigned: number;
  /** Σ de los tramos comprometidos (revisión + aprobados + cerrados). */
  committed: number;
  /** Lo que falta comprar: qty_total − comprometido. Cero = ítem completo. */
  saldo: number;
  /** Cantidad que todavía no entró en ningún tramo (disponible para abrir uno). */
  free: number;
  /** El tramo en cotización de la línea, si hay (a lo sumo uno). */
  open: SegmentRow | null;
  segments: SegmentRow[];
};

/** Saldo y tramos de una línea. Todo derivado; nada de esto se persiste. */
export function lineBalance(
  line: Pick<CaseLineRow, 'id' | 'qty_total'>,
  segments: SegmentRow[],
  state: Map<string, SegmentState>,
): LineBalance {
  const own = segments
    .filter((s) => s.line_id === line.id)
    .sort((a, b) => a.seq - b.seq);
  let assigned = 0;
  let committed = 0;
  let open: SegmentRow | null = null;
  for (const s of own) {
    const q = segmentQty(s);
    assigned += q;
    const st = state.get(s.id) ?? 'quoting';
    if (st === 'quoting') { if (!open) open = s; }
    else committed += q;
  }
  const qtyTotal = Number(line.qty_total ?? 0);
  return {
    qtyTotal,
    assigned,
    committed,
    saldo: Math.max(0, qtyTotal - committed),
    free: Math.max(0, qtyTotal - assigned),
    open,
    segments: own,
  };
}

/** Total de la LÍNEA a referencia vigente: cada tramo con SU coeficiente (los
 *  ya cotizados no se re-indexan) y la cantidad todavía sin asignar al vigente. */
export function lineIndexedTotal(
  refUnitArs: number | null,
  bal: LineBalance,
  liveCoefficient: number,
): number {
  if (refUnitArs == null) return 0;
  let total = 0;
  for (const s of bal.segments) {
    total += segmentQty(s) * (indexedRefArs(refUnitArs, segmentCoefficient(s, liveCoefficient)) ?? 0);
  }
  total += bal.free * (indexedRefArs(refUnitArs, liveCoefficient) ?? 0);
  return total;
}

/** Índice de tramos por línea, ordenados por seq. */
export function segmentsByLine(segments: SegmentRow[]): Map<string, SegmentRow[]> {
  const m = new Map<string, SegmentRow[]>();
  for (const s of segments) {
    if (!m.has(s.line_id)) m.set(s.line_id, []);
    m.get(s.line_id)!.push(s);
  }
  for (const list of m.values()) list.sort((a, b) => a.seq - b.seq);
  return m;
}

/**
 * Coeficiente que gobierna un tramo (ciclo de vida A.0, mig 070):
 *   · SELLADO (enviado a aprobación, aprobado o pagado): el que quedó sellado
 *     en él al ENVIAR — no se recalcula nunca; se descarta si la orden se
 *     devuelve o se anula (el tramo vuelve a vivo).
 *   · VIVO (en cotización, incluso con proveedores cargados y elegido): el
 *     VIGENTE de la solicitud, que se mueve en vivo con la tarjeta de índice.
 */
export function segmentCoefficient(
  segment: Pick<SegmentRow, 'index_coefficient'> | null | undefined,
  liveCoefficient: number,
): number {
  const sealed = segment?.index_coefficient;
  return sealed != null && Number(sealed) > 0 ? Number(sealed) : liveCoefficient;
}

/**
 * T5 — valor UNITARIO del stock del tramo. Misma vida que el coeficiente:
 *   · sellado (enviado a aprobación en adelante): el que quedó en
 *     `stock_unit_value_ars` — no se recalcula;
 *   · vivo con proveedor elegido: el precio de ese proveedor (se mueve al
 *     instante al cambiar de proveedor);
 *   · vivo sin proveedor: la referencia indexada del tramo.
 * CAJA vs VALOR: el stock aporta CERO a caja; este valor se muestra APARTE y
 * nunca se suma al monto a caja (qty_buy × precio elegido).
 */
export function stockUnitValueArs(
  segment: Pick<SegmentRow, 'index_coefficient' | 'stock_unit_value_ars'> | null | undefined,
  refUnitArs: number | null | undefined,
  liveCoefficient: number,
  selectedEffNet: number | null,
): number | null {
  const sealed = segment?.stock_unit_value_ars;
  if (sealed != null && Number(sealed) > 0) return Number(sealed);
  if (selectedEffNet != null && selectedEffNet > 0) return selectedEffNet;
  return indexedRefArs(refUnitArs ?? null, segmentCoefficient(segment, liveCoefficient));
}

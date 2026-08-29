// ── segments — helpers PUROS del TRAMO (mig 069) ────────────────────────────
// El tramo es la unidad de compra. Su ESTADO y el SALDO de la línea NO se
// persisten: se derivan de dónde está el tramo, igual que `deriveOrderState` /
// `derivePedidoStage` (MASTER_PLAN §8 — sin doble verdad).
//
//   quoting  → no está en ninguna orden: es donde se cotiza y se elige.
//   review   → en una orden esperando a Gerencia (congelado).
//   returned → RETENIDO en una orden devuelta sin retomar (mig 081): no está
//              disponible para asignar ni cotizar; se libera al retomar la
//              orden o al eliminar su registro.
//   approved → en una orden aprobada (congelado, con Nº de orden).
//   closed   → su pedido está pagado: inmutable, ya no se toca.
//
// SALDO PENDIENTE de la línea = qty_total − Σ cantidades COMPROMETIDAS
// (review + approved + closed). Un ítem está completo cuando el saldo llega a
// cero (regla del contador "X de N ítems").

import { indexedRefArs } from '@/lib/priceIndex';
import type {
  SegmentRow, ApprovalRow, ApprovalLineRow, OrderRow, OrderItemRow, CaseLineRow,
  SegmentCompositeShareRow,
} from './types';

export type SegmentState = 'quoting' | 'review' | 'returned' | 'approved' | 'closed';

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
  returned: { label: 'Devuelta',      cls: 'bg-warn-soft text-warn border-warn' },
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
  /** B.3 — cantidad CANCELADA/DEVUELTA por tramo (Σ qty_ordered de los ítems
   *  de pedido con cancelled_at). El material NO está — con o sin devolución
   *  del dinero (eso afecta al costo, no al saldo): esa cantidad VUELVE al
   *  saldo disponible de la Solicitud. */
  cancelledQty: Map<string, number>;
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
  const cancelledQty = new Map<string, number>();

  for (const s of segments) state.set(s.id, 'quoting');

  for (const al of approvalLines) {
    if (!al.segment_id) continue;
    const ap = approvalById.get(al.approval_id);
    // Anulada = la orden ya no retiene el tramo: vuelve a cotización.
    if (!ap || ap.status === 'annulled') continue;
    // Mig 081 — DEVUELTA: retiene sus tramos hasta que se la retoma (o se
    // elimina su registro). Retomada (`resumed_at`), ya los soltó.
    if (ap.status === 'returned') {
      if (ap.resumed_at) continue;
      if (state.get(al.segment_id) === 'quoting') state.set(al.segment_id, 'returned');
      approvalId.set(al.segment_id, al.approval_id);
      continue;
    }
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
    if (it.cancelled_at) {
      cancelledQty.set(
        it.segment_id,
        (cancelledQty.get(it.segment_id) ?? 0) + Number(it.qty_ordered),
      );
    }
  }

  return { state, orderNumber, closedOn, approvalId, cancelledQty };
}

/** B.3 — partición EFECTIVA de un tramo descontando lo cancelado/devuelto.
 *  Lo cancelado se atribuye PRIMERO a la parte suelta y después al reparto de
 *  compuestos (pragmático — el ítem de pedido no distingue procedencia):
 *    total      = cantidad del tramo − cancelado (lo que realmente ocupa)
 *    loose      = parte suelta efectiva (total − shares efectivos)
 *    shareScale = factor 0..1 a aplicar sobre cada share del tramo cuando lo
 *                 cancelado superó la parte suelta. */
export function segmentEffectiveSplit(
  seg: Pick<SegmentRow, 'qty_stock' | 'qty_buy'>,
  shareSum: number,
  cancelled: number,
): { total: number; loose: number; shareScale: number } {
  const q = segmentQty(seg);
  const total = Math.max(0, q - Math.max(0, cancelled));
  const sharesEff = Math.min(Math.max(0, shareSum), total);
  return {
    total,
    loose: Math.max(0, total - sharesEff),
    shareScale: shareSum > 1e-9 ? sharesEff / shareSum : 1,
  };
}

/** Lectores del REPARTO POR COMPUESTO de un tramo (mig 076) — fuente única
 *  para la bolsa (RequestStage) y la tarjeta de avance (CasePanel):
 *    shareSumOf   → Σ del reparto del tramo (piso de la cantidad suelta)
 *    myShareOf    → reparto de UN compuesto (por `composite_key`) en el tramo
 *    shareScaleOf → factor 0..1 a aplicar a los shares cuando lo cancelado
 *                   superó la parte suelta (B.3, `segmentEffectiveSplit`) */
export function compositeShareReaders(
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>,
  segById: Map<string, SegmentRow>,
  cancelledOf: (segId: string) => number,
): {
  shareSumOf: (segId: string | undefined) => number;
  myShareOf: (compositeKey: string) => (segId: string | undefined) => number;
  shareScaleOf: (segId: string | undefined) => number;
} {
  const shareSumOf = (segId: string | undefined): number => {
    if (!segId) return 0;
    return (sharesBySegment.get(segId) ?? []).reduce((s, x) => s + Number(x.qty), 0);
  };
  const myShareOf = (compositeKey: string) => (segId: string | undefined): number => {
    if (!segId) return 0;
    return Number((sharesBySegment.get(segId) ?? []).find((s) => s.composite_key === compositeKey)?.qty ?? 0);
  };
  const shareScaleOf = (segId: string | undefined): number => {
    const sg = segId ? segById.get(segId) : undefined;
    if (!sg) return 1;
    return segmentEffectiveSplit(sg, shareSumOf(sg.id), cancelledOf(sg.id)).shareScale;
  };
  return { shareSumOf, myShareOf, shareScaleOf };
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
  /** A.1 — porción de `qty_total` que proviene de COMPUESTOS: sólo se asigna
   *  asignando el compuesto, nunca como cantidad suelta. */
  compositeQty: number;
  /** A.1 — porción DIRECTA (suelta) de la línea: qty_total − compositeQty. Es
   *  el techo de lo que la celda de asignación de la bolsa puede mover. */
  directTotal: number;
  /** Σ de la parte SUELTA ya asignada en tramos (total del tramo − sus shares). */
  directAssigned: number;
  /** Σ de la parte SUELTA en tramos COMPROMETIDOS (revisión + aprobados +
   *  cerrados). Es el "comprometido" de la fila del ítem en Solicitud: lo
   *  aportado por compuestos se contabiliza en la fila del compuesto. */
  directCommitted: number;
  /** Capacidad suelta libre: directTotal − directAssigned (nunca negativa). */
  directFree: number;
  /** El tramo en cotización de la línea, si hay (a lo sumo uno). */
  open: SegmentRow | null;
  segments: SegmentRow[];
};

/**
 * Saldo y tramos de una línea. Todo derivado; nada de esto se persiste.
 *
 * A.1 — SEPARACIÓN SUELTO / COMPUESTO (regla dura de la bolsa): la cantidad de
 * una línea tiene dos procedencias que NO se mezclan. La parte que viene de
 * compuestos (`compositeQty`, Σ de los origins `component`) se asigna
 * ÚNICAMENTE asignando el compuesto armado; la parte DIRECTA (`directTotal`)
 * es la única que la celda de la fila puede mover. Sin esta separación,
 * "asignar todo" cargaba el aporte de los compuestos como cantidad suelta y
 * los componentes aparecían explotados en la planilla sin que ningún compuesto
 * se hubiera asignado.
 */
export function lineBalance(
  line: Pick<CaseLineRow, 'id' | 'qty_total'>,
  segments: SegmentRow[],
  state: Map<string, SegmentState>,
  opts?: {
    /** Σ de los origins `component` de la línea (aporte de compuestos). */
    compositeQty?: number;
    /** Σ del reparto por compuesto de un tramo (mig 076). */
    shareSumOf?: (segmentId: string) => number;
    /** B.3 — cantidad cancelada/devuelta del tramo (vuelve al saldo). */
    cancelledOf?: (segmentId: string) => number;
  },
): LineBalance {
  const own = segments
    .filter((s) => s.line_id === line.id)
    .sort((a, b) => a.seq - b.seq);
  const shareSumOf = opts?.shareSumOf ?? (() => 0);
  const cancelledOf = opts?.cancelledOf ?? (() => 0);
  let assigned = 0;
  let committed = 0;
  let directAssigned = 0;
  let directCommitted = 0;
  let open: SegmentRow | null = null;
  for (const s of own) {
    // B.3 — lo cancelado/devuelto NO ocupa la línea: vuelve al saldo.
    const eff = segmentEffectiveSplit(s, shareSumOf(s.id), cancelledOf(s.id));
    assigned += eff.total;
    directAssigned += eff.loose;
    const st = state.get(s.id) ?? 'quoting';
    if (st === 'quoting') { if (!open) open = s; }
    else { committed += eff.total; directCommitted += eff.loose; }
  }
  const qtyTotal = Number(line.qty_total ?? 0);
  const compositeQty = Math.min(qtyTotal, Math.max(0, opts?.compositeQty ?? 0));
  const directTotal = Math.max(0, qtyTotal - compositeQty);
  return {
    qtyTotal,
    assigned,
    committed,
    saldo: Math.max(0, qtyTotal - committed),
    free: Math.max(0, qtyTotal - assigned),
    compositeQty,
    directTotal,
    directAssigned,
    directCommitted,
    directFree: Math.max(0, directTotal - directAssigned),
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

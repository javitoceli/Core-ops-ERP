'use client';

import { Fragment, useMemo, useState, useRef, useContext, type CSSProperties } from 'react';
import {
  Truck, Paperclip, Trash2, Undo2, AlertTriangle, FileText, Printer, X,
  BadgeDollarSign, Check, CheckCircle2, Ban, Clock, Package, ClipboardList,
} from 'lucide-react';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';
import { parseDecimalAr } from '@/lib/parseDecimalAr';
import { ORDER_INVOICE_MAX_LABEL } from '@/lib/orderInvoices';
import type {
  CaseRow, ApprovalRow, ApprovalLineRow, ApprovedItemRow, OrderRow, OrderItemRow,
  OrderArrivalRow, OrderInvoiceRow, SupplierLite, SegmentRow, CaseLineRow,
} from './types';
import {
  deletePurchaseOrder,
  addOrderArrival, deleteOrderArrival, uploadOrderInvoice, deleteOrderInvoice,
  getOrderInvoiceUrl, setOrderPaid, saveOrderReprices,
  setOrderItemDelivery, setOrderItemsDelivery, setOrderItemResolution, setSegmentStockReserve,
  setOrderInvoiceSkipped,
} from './actions';
import { fmt, CaseMutateContext, type RunAction } from './caseShared';
import {
  arrivedQtyByOrderItem, deriveOrderState, orderApprovedTotal, orderRealTotal,
  orderItemResolved, derivePedidoStage, orderStockPending, orderItemDueDate, daysUntil,
  countsInRealCost,
  fmtOrderNumber, fmtApprovalNumber, fmtPedidoFull, orderDisplayName, fmtDateAr, fmtQty,
  ORDER_STATE_STYLE, PEDIDO_STAGE_ORDER, PEDIDO_STAGE_LABEL, type PedidoStage,
  REPRICE_REASON_LABEL,
} from './ordersShared';
import { useConfirmModal } from '@/components/ui/useConfirmModal';

// ── PESTAÑA 4: SEGUIMIENTO DE PEDIDOS — TABLERO DE CARRILES (Tanda C6) ──────
// Réplica del patrón CarrilesBoard de Compras A (filas × etapas con riel
// recorrido sólido / pendiente en guiones y globo en la etapa actual),
// adaptado: FILAS = pedidos AGRUPADOS por su Orden de compra (nunca
// mezclados); ETAPAS = Pago → Facturas → Envío → Listo (capa derivada pura,
// derivePedidoStage). El detalle de cada etapa se abre en un DRAWER overlay
// (excepción declarada al click-to-open inline, DS §7: un board no expande
// inline). El PDF del pedido y la eliminación (pagado no se elimina sin
// deshacer el pago) se conservan en el globo.
//   · PAGO (T7) — confirmación explícita "¿se respetó lo aprobado?": camino
//     rápido de un click (sólo marca el pago) o registro de DESVÍO por ítem
//     (precio real + proveedor real + motivo OPCIONAL, nunca bloquea). El
//     desvío alimenta el Resumen (paso 6) como línea propia, separada del
//     desempeño de compra.
//   · FACTURAS — múltiples adjuntos, asociables a un ítem o al pedido entero;
//     con ≥1 adjunto el pedido avanza (no bloquea por completitud).
//   · ENVÍO — días de entrega por ítem (default = plazo aprobado, editable) +
//     cuenta regresiva; las llegadas parciales reversibles viven acá; un ítem
//     sin entrega se resuelve "cancelado/devuelto" con nota. Mig 080: la
//     RESERVA DE STOCK de los tramos del pedido vive en esta misma etapa como
//     segunda condición ("llegada del pedido" + "reserva de stock"): el pedido
//     no pasa a Listo hasta que la reserva esté tildada como reservada (la
//     entrega es informativa, no bloquea — se resuelve cuando exista Pañol).
//   · LISTO — todos los ítems llegaron o fueron resueltos y el stock está
//     reservado; el registro queda.

const IN_S = 'rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent';

// Paleta de etapas (patrón Compras A: primera=neutra · proceso=CELESTE ·
// esperando proveedor=NARANJA · listo=VERDE; el verde queda exclusivo de
// "listo" y el riel recorrido usa accent).
const STAGE_DOT: Record<PedidoStage, string> = {
  pago: 'bg-faint', facturas: 'bg-info', envio: 'bg-warn', listo: 'bg-pos',
};
const STAGE_LEFT: Record<PedidoStage, string> = {
  pago: 'border-l-faint', facturas: 'border-l-info', envio: 'border-l-warn', listo: 'border-l-pos',
};
const STAGE_ICON_COLOR: Record<PedidoStage, string> = {
  pago: 'text-muted', facturas: 'text-info', envio: 'text-warn', listo: 'text-pos',
};

const GRID = 'grid grid-cols-[250px_repeat(4,minmax(150px,1fr))]';

type PrintHeader = { projectName: string; projectClient: string | null; revisionLabel: string };

export function TrackingStage(props: {
  purchaseCase: CaseRow;
  approvals: ApprovalRow[];
  /** 11.d — para detectar tramos 100 % stock aprobados sin pedido. */
  approvalLines: ApprovalLineRow[];
  lines: CaseLineRow[];
  approved: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  arrivals: OrderArrivalRow[];
  invoices: OrderInvoiceRow[];
  suppliers: SupplierLite[];
  /** B.6 — tramos del caso: la porción de STOCK de un pedido se marca como
   *  reserva (reservada / entregada) en el carril. */
  segments: SegmentRow[];
  isPending: boolean;
  onAction: RunAction;
  /** B8 — pedido a resaltar cuando se navega desde el rail en cascada. */
  focusOrderId: string | null;
  printHeader: PrintHeader;
}) {
  const {
    purchaseCase, approvals, approvalLines, lines, approved, orders, orderItems,
    arrivals, invoices,
    suppliers, segments, isPending, onAction, focusOrderId, printHeader,
  } = props;

  const segmentById = useMemo(() => new Map(segments.map((s) => [s.id, s])), [segments]);
  const { confirm, confirmModal } = useConfirmModal();
  const mut = useContext(CaseMutateContext);

  const readOnly = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';

  const approvedById = useMemo(() => new Map(approved.map((a) => [a.id, a])), [approved]);
  const arrivedByItem = useMemo(() => arrivedQtyByOrderItem(arrivals), [arrivals]);
  const itemsByOrder = useMemo(() => {
    const m = new Map<string, OrderItemRow[]>();
    for (const it of orderItems) {
      if (!m.has(it.order_id)) m.set(it.order_id, []);
      m.get(it.order_id)!.push(it);
    }
    return m;
  }, [orderItems]);
  const invoicesByOrder = useMemo(() => {
    const m = new Map<string, OrderInvoiceRow[]>();
    for (const v of invoices) {
      if (!m.has(v.order_id)) m.set(v.order_id, []);
      m.get(v.order_id)!.push(v);
    }
    return m;
  }, [invoices]);
  const arrivalsByItem = useMemo(() => {
    const m = new Map<string, OrderArrivalRow[]>();
    for (const a of arrivals) {
      if (!m.has(a.order_item_id)) m.set(a.order_item_id, []);
      m.get(a.order_item_id)!.push(a);
    }
    return m;
  }, [arrivals]);

  // Pedidos agrupados por su ORDEN de compra (bloque "Orden 01" con sus
  // pedidos; los legacy sin approval van a un grupo final). Nunca mezclados.
  const groups = useMemo(() => {
    const sorted = orders.slice().sort((a, b) => a.order_number - b.order_number);
    const byApproval = new Map<string, OrderRow[]>();
    const legacy: OrderRow[] = [];
    for (const o of sorted) {
      if (o.approval_id) {
        if (!byApproval.has(o.approval_id)) byApproval.set(o.approval_id, []);
        byApproval.get(o.approval_id)!.push(o);
      } else legacy.push(o);
    }
    const out: { key: string; label: string; sub: string | null; approvalNumber: number | null; orders: OrderRow[] }[] = [];
    for (const ap of approvals
      .filter((a) => a.status === 'approved')
      .sort((a, b) => (a.order_number ?? 0) - (b.order_number ?? 0))) {
      const list = byApproval.get(ap.id) ?? [];
      if (list.length === 0) continue;
      out.push({
        key: ap.id,
        label: fmtApprovalNumber(ap.order_number),
        sub: ap.approved_at ? `aprobada ${fmtDateAr(ap.approved_at)}` : null,
        approvalNumber: ap.order_number,
        orders: list,
      });
    }
    if (legacy.length > 0) {
      out.push({ key: 'legacy', label: 'Sin orden asociada', sub: 'pedidos previos a la reestructura', approvalNumber: null, orders: legacy });
    }
    return out;
  }, [orders, approvals]);

  // 11.d — RESERVAS de stock SIN pedido: un tramo de una orden aprobada con
  // stock declarado que no aparece en ningún carril (típicamente 100 % stock:
  // no genera pedido) igual se sigue acá — sin esta línea, el material
  // reservado queda invisible y la obra recibe de menos.
  const orphanStockReserves = useMemo(() => {
    const inLanes = new Set(orderItems.map((it) => it.segment_id).filter(Boolean));
    const lineById = new Map(lines.map((l) => [l.id, l]));
    const approvedApprovals = new Map(
      approvals.filter((a) => a.status === 'approved').map((a) => [a.id, a]),
    );
    const out: { segment: SegmentRow; designation: string; unit: string | null; orderLabel: string }[] = [];
    const seen = new Set<string>();
    for (const al of approvalLines) {
      if (!al.segment_id || seen.has(al.segment_id) || inLanes.has(al.segment_id)) continue;
      const ap = approvedApprovals.get(al.approval_id);
      if (!ap) continue;
      const seg = segmentById.get(al.segment_id);
      if (!seg || Number(seg.qty_stock) <= 1e-9) continue;
      seen.add(al.segment_id);
      const line = lineById.get(seg.line_id);
      out.push({
        segment: seg,
        designation: line?.designation ?? '—',
        unit: line?.unit_symbol ?? null,
        orderLabel: fmtApprovalNumber(ap.order_number),
      });
    }
    return out;
  }, [approvalLines, approvals, orderItems, segmentById, lines]);

  if (orders.length === 0 && orphanStockReserves.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-ui-body font-medium text-fg">Seguimiento de pedidos</p>
        <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
          Todavía no hay pedidos. Generalos desde el paso «4. Órdenes de compra»;
          acá cada pedido avanza por el tablero: Pago → Facturas → Envío → Listo.
        </p>
      </div>
    );
  }

  return (
    <div>
      {confirmModal}

      {/* 11.d — reservas de stock sin pedido (tramos 100 % stock aprobados) */}
      {orphanStockReserves.length > 0 && (
        <div className="mb-3 rounded-lg border border-line bg-surface-2 px-4 py-2.5">
          <div className="flex items-center gap-1.5 text-ui-sm font-medium text-fg">
            <Package className="h-3.5 w-3.5 text-muted" strokeWidth={2} aria-hidden />
            Reservas de stock sin pedido
            <span className="text-[10px] font-normal text-faint">
              — tramos aprobados que se cubren enteramente con stock; marcá la reserva y la entrega a obra
            </span>
          </div>
          <ul className="mt-1.5 space-y-1.5">
            {orphanStockReserves.map(({ segment, designation, unit, orderLabel }) => (
              <li key={segment.id} className="flex flex-wrap items-center gap-x-3 gap-y-1 rounded-input border border-line bg-inset px-2.5 py-1.5">
                <span className="text-[10px] text-faint tabular-nums">{orderLabel}</span>
                <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={designation}>{designation}</span>
                <span className="shrink-0 text-[10px] text-muted tabular-nums">
                  Reservar {fmtQty(Number(segment.qty_stock))}{unit ? ` ${unit}` : ''} de stock
                </span>
                <StockReserveChecks
                  segment={segment}
                  disabled={isPending || readOnly}
                  onAction={onAction}
                  patchSegment={(patch) => mut.upsertSegments([{ ...segment, ...patch }])}
                />
              </li>
            ))}
          </ul>
        </div>
      )}
      {orders.length > 0 && (
      <div className="overflow-x-auto">
        <div className="min-w-[880px] overflow-hidden rounded-card border border-line-2 bg-surface-2 shadow-card">
          {/* Cabecera de etapas */}
          <div className={`${GRID} bg-inset`}>
            <div className="px-3.5 py-2.5 text-ui-label uppercase tracking-label text-faint">
              Pedido ↓ / Etapa →
            </div>
            {PEDIDO_STAGE_ORDER.map((st) => (
              <div key={st} className="flex items-center justify-center gap-1.5 border-l border-line px-3 py-2.5 text-center text-ui-sm font-medium text-fg">
                <span className={`h-2 w-2 shrink-0 rounded-full ${STAGE_DOT[st]}`} />
                {PEDIDO_STAGE_LABEL[st]}
              </div>
            ))}
          </div>

          {groups.map((g) => (
            <Fragment key={g.key}>
              {/* Bloque de la ORDEN: encabezado claramente diferenciado */}
              <div className="flex items-baseline gap-2 border-t border-line-2 bg-inset px-3.5 py-2">
                <h3 className="text-ui-base font-semibold text-fg">{g.label}</h3>
                {g.sub && <span className="text-[10px] text-faint">{g.sub}</span>}
                <span className="text-[10px] text-muted tabular-nums">
                  {g.orders.length} pedido{g.orders.length !== 1 ? 's' : ''}
                </span>
              </div>
              {g.orders.map((o) => (
                <PedidoLane
                  key={o.id}
                  order={o}
                  approvalNumber={g.approvalNumber}
                  items={itemsByOrder.get(o.id) ?? []}
                  approvedById={approvedById}
                  arrivedByItem={arrivedByItem}
                  arrivalsByItem={arrivalsByItem}
                  invoices={invoicesByOrder.get(o.id) ?? []}
                  suppliers={suppliers}
                  segmentById={segmentById}
                  isPending={isPending}
                  readOnly={readOnly}
                  onAction={onAction}
                  confirm={confirm}
                  printHeader={printHeader}
                  focused={focusOrderId === o.id}
                />
              ))}
            </Fragment>
          ))}
        </div>
      </div>
      )}

      {/* Leyenda */}
      {orders.length > 0 && (
      <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line pt-3 text-ui-sm text-muted">
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-pos" /> ítem llegado / resuelto</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-warn" /> en camino</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-neg" /> vencido</span>
        <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-bar-track" /> cancelado / devuelto</span>
        <span className="flex items-center gap-1.5">
          <Check className="h-3.5 w-3.5 text-accent-ink" strokeWidth={2.5} /> etapa recorrida (click reabre para corregir)
          <span className="ml-1 inline-block h-0 w-5 border-t-2 border-dotted border-line-2" /> por recorrer
        </span>
      </div>
      )}
    </div>
  );
}

// ── Checkboxes de reserva de stock (fuente única: carril + reservas sin pedido) ──
// `withNote` (mig 080) agrega la observación corta opcional de la reserva —
// mismo patrón de campo editable del área (borrador local, guarda al salir).

function StockReserveChecks({ segment, disabled, onAction, patchSegment, withNote = false }: {
  segment: SegmentRow;
  disabled: boolean;
  onAction: RunAction;
  patchSegment: (patch: Partial<SegmentRow>) => void;
  withNote?: boolean;
}) {
  const reserved = !!segment.stock_reserved_at;
  const delivered = !!segment.stock_delivered_at;
  const [noteDraft, setNoteDraft] = useState<string | null>(null);
  function commitNote(raw: string) {
    setNoteDraft(null);
    const next = raw.trim().slice(0, 200) || null;
    if (next === (segment.stock_reserve_note ?? null)) return;
    onAction(
      () => setSegmentStockReserve(segment.id, { note: next }),
      () => patchSegment({ stock_reserve_note: next }),
    );
  }
  return (
    <span className="flex min-w-0 shrink-0 flex-wrap items-center gap-x-3 gap-y-1 text-[10px] text-muted">
      <label className="flex cursor-pointer items-center gap-1">
        <input
          type="checkbox"
          checked={reserved}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.checked;
            onAction(
              () => setSegmentStockReserve(segment.id, { reserved: next }),
              () => patchSegment({ stock_reserved_at: next ? new Date().toISOString() : null }),
            );
          }}
          className="h-3 w-3 shrink-0 cursor-pointer"
          aria-label="Stock reservado"
        />
        <span className={reserved ? 'text-fg' : ''}>reservada</span>
      </label>
      <label className="flex cursor-pointer items-center gap-1">
        <input
          type="checkbox"
          checked={delivered}
          disabled={disabled}
          onChange={(e) => {
            const next = e.target.checked;
            onAction(
              () => setSegmentStockReserve(segment.id, { delivered: next }),
              () => patchSegment({ stock_delivered_at: next ? new Date().toISOString() : null }),
            );
          }}
          className="h-3 w-3 shrink-0 cursor-pointer"
          aria-label="Stock entregado"
        />
        <span className={delivered ? 'text-fg' : ''}>entregada</span>
      </label>
      {withNote && (
        <input
          type="text"
          value={noteDraft ?? segment.stock_reserve_note ?? ''}
          onChange={(e) => setNoteDraft(e.target.value)}
          onBlur={(e) => { if (noteDraft != null) commitNote(e.target.value); }}
          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
          disabled={disabled}
          placeholder="Observación (opcional)"
          maxLength={200}
          aria-label="Observación de la reserva de stock"
          title="Nota corta de la reserva (ej. «paquete listo»). Se guarda al salir del campo."
          className={`${IN_S} w-44 max-w-full py-0.5 text-[10px]`}
        />
      )}
    </span>
  );
}

// ── Un carril (pedido) ──────────────────────────────────────────────────────

type ConfirmFn = (opts: { title?: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;

function PedidoLane(props: {
  order: OrderRow;
  /** F.1 — Nº de la ORDEN del grupo (identificador completo del pedido). */
  approvalNumber: number | null;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  arrivalsByItem: Map<string, OrderArrivalRow[]>;
  invoices: OrderInvoiceRow[];
  suppliers: SupplierLite[];
  /** B.6 — tramo → fila (para la reserva de la porción de stock). */
  segmentById: Map<string, SegmentRow>;
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
  confirm: ConfirmFn;
  printHeader: PrintHeader;
  focused: boolean;
}) {
  const {
    order, approvalNumber, items, approvedById, arrivedByItem, arrivalsByItem, invoices,
    suppliers, segmentById, isPending, readOnly, onAction, confirm, printHeader, focused,
  } = props;
  const mut = useContext(CaseMutateContext);

  // B.6 — porción de STOCK de los tramos del pedido: línea de RESERVA, sin
  // proveedor ni espera. Checkbox de reserva/entrega — no es inventario.
  const stockReserves = useMemo(() => {
    const seen = new Set<string>();
    const out: { segment: SegmentRow; designation: string; unit: string | null }[] = [];
    for (const it of items) {
      if (!it.segment_id || seen.has(it.segment_id)) continue;
      const seg = segmentById.get(it.segment_id);
      if (!seg || Number(seg.qty_stock) <= 1e-9) continue;
      seen.add(it.segment_id);
      const a = approvedById.get(it.approved_item_id);
      out.push({
        segment: seg,
        designation: a?.designation_snapshot ?? '',
        unit: a?.unit_symbol_snapshot ?? null,
      });
    }
    return out;
  }, [items, segmentById, approvedById]);

  // Mig 080 — la reserva de stock sin tildar retiene el pedido en Envío.
  const stockPending = orderStockPending(items, segmentById);
  // F.2 (maqueta C) — el CONTENIDO del pedido se lee AGRUPADO POR PROVEEDOR,
  // que es como llega el material (el proveedor entrega en bloque), con su
  // subtotal. Cada fila queda con designación · marca · cantidad · unitario ·
  // total, y el proveedor deja de repetirse en cada renglón.
  const contentGroups = useMemo(() => {
    const order2: string[] = [];
    const map = new Map<string, { it: OrderItemRow; a: ApprovedItemRow | undefined; unit: number }[]>();
    for (const it of items) {
      const a = approvedById.get(it.approved_item_id);
      const key = it.real_supplier_name ?? a?.supplier_name_snapshot ?? '— sin proveedor';
      if (!map.has(key)) { order2.push(key); map.set(key, []); }
      map.get(key)!.push({ it, a, unit: it.real_unit_price_ars ?? a?.net_price_ars_approved ?? 0 });
    }
    return order2.map((label) => {
      const rows = map.get(label)!;
      // El subtotal usa la MISMA regla que el total del pedido (§7): un
      // cancelado con devolución del dinero no suma.
      const subtotal = rows.reduce(
        (s, r) => s + (countsInRealCost(r.it) ? Number(r.it.qty_ordered) * r.unit : 0), 0);
      return { label, rows, subtotal };
    });
  }, [items, approvedById]);

  const stage = derivePedidoStage(order, items, arrivedByItem, invoices.length, stockPending);
  // F.1 — identificador completo fuera del contexto del grupo.
  const fullId = fmtPedidoFull(approvalNumber, order);
  // F.2 — contenido del pedido desplegado EN LÍNEA (sin modal).
  const [showContent, setShowContent] = useState(false);
  const currentIndex = PEDIDO_STAGE_ORDER.indexOf(stage);
  const state = ORDER_STATE_STYLE[deriveOrderState(order, items, arrivedByItem, stockPending)];
  const displayName = orderDisplayName(order, items, approvedById);
  const approvedTotal = orderApprovedTotal(items, approvedById);
  const hasReprice = items.some((it) => it.real_unit_price_ars != null);
  const realTotal = orderRealTotal(items, approvedById);

  // ≠ aprobado — ahora POR ÍTEM (mig 067): proveedor real del ítem (fallback:
  // proveedor real / supplier_name legacy del pedido) vs el aprobado del ítem.
  const mismatch = items.filter((it) => {
    const a = approvedById.get(it.approved_item_id);
    const eff = it.real_supplier_name ?? order.real_supplier_name ?? order.supplier_name;
    if (!a || !eff) return false;
    return (a.supplier_name_snapshot ?? '').trim().toLowerCase() !== eff.trim().toLowerCase();
  }).length;

  const [openPanel, setOpenPanel] = useState<PedidoStage | null>(null);

  // PDF del PEDIDO (Tanda 4/C5): documento imprimible para el proveedor o
  // archivo. La columna "Llegado" sólo aparece si hubo llegadas.
  function handlePrintOrder() {
    const title = `${fullId} — ${displayName}`;
    const hasArrivals = items.some((it) => (arrivedByItem.get(it.id) ?? 0) > 0);
    const printReal = hasReprice ? realTotal : order.real_total_ars;
    const diff = printReal != null ? printReal - approvedTotal : null;
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(printHeader.projectName)}${printHeader.projectClient ? ' · ' + escapeHtml(printHeader.projectClient) : ''} · ${escapeHtml(printHeader.revisionLabel)}</p>
<p class="meta">Emitido: ${printDate(order.created_at)}${order.expected_date ? ` · Entrega esperada: ${printDate(order.expected_date)}` : ''}</p>
${order.notes ? `<p class="meta">Notas: ${escapeHtml(order.notes)}</p>` : ''}
<table>
<thead><tr>
<th>Designación</th><th>Marca</th><th>Proveedor</th><th class="num">Cant.</th><th>Un.</th>
<th class="num">Precio unit. (ARS)</th><th class="num">Subtotal (ARS)</th>${hasArrivals ? '<th class="num">Llegado</th>' : ''}
</tr></thead>
<tbody>
${items.map((it) => {
  const a = approvedById.get(it.approved_item_id);
  const unit = a?.net_price_ars_approved ?? 0;
  const got = arrivedByItem.get(it.id) ?? 0;
  return `<tr>
<td>${escapeHtml(a?.designation_snapshot ?? '—')}${it.cancelled_at ? ` <span class="muted">(${escapeHtml(it.cancel_kind ?? 'cancelado')})</span>` : ''}</td>
<td>${escapeHtml(a?.brand_snapshot ?? '')}</td>
<td>${escapeHtml(it.real_supplier_name ?? a?.supplier_name_snapshot ?? '—')}</td>
<td class="num">${printQty(Number(it.qty_ordered))}</td>
<td>${escapeHtml(a?.unit_symbol_snapshot ?? '')}</td>
<td class="num">${printMoney(unit)}</td>
<td class="num">${printMoney(unit * Number(it.qty_ordered))}</td>${hasArrivals ? `<td class="num">${printQty(got)}</td>` : ''}
</tr>`;
}).join('')}
<tr class="total">
<td colspan="6">Total</td>
<td class="num">${printMoney(approvedTotal)}</td>${hasArrivals ? '<td></td>' : ''}
</tr>
</tbody>
</table>
${printReal != null ? `<p class="meta">Total real pagado: ${printMoney(printReal)} (${diff != null && diff !== 0 ? (diff > 0 ? '+' : '−') + printMoney(Math.abs(diff)) + ' vs aprobado' : 'sin diferencia'})</p>` : ''}`;
    openPrintWindow(title, body);
  }

  function handleDelete() {
    void (async () => {
      const ok = await confirm({
        title: `Eliminar ${fullId}`,
        message: 'Se elimina el pedido completo: sus ítems vuelven al pendiente de la orden y se quitan llegadas y facturas adjuntas.',
        confirmLabel: 'Eliminar pedido',
        danger: true,
      });
      if (!ok) return;
      onAction(() => deletePurchaseOrder(order.id), () => mut.removeOrder(order.id));
    })();
  }

  return (
    <>
    <div className={`${GRID} border-t border-line ${focused ? 'bg-row-hover' : ''}`}>
      {/* Etiqueta del carril — abre el panel de la etapa actual */}
      <div className="flex flex-col gap-1 px-3.5 py-3 text-left">
        <button
          type="button"
          onClick={() => setOpenPanel(stage)}
          className="flex flex-col gap-1 rounded-input text-left transition-theme hover:bg-raise -mx-1 px-1 py-0.5"
          title="Abrir el detalle de la etapa actual"
        >
          <div className="flex items-center gap-2">
            <span className="text-ui-body font-semibold tracking-ui-tight text-fg tabular-nums">
              {fmtOrderNumber(order)}
            </span>
            <span className={`shrink-0 rounded px-1.5 py-0.5 text-[9px] border ${state.cls}`}>{state.label}</span>
          </div>
          <span className="min-w-0 truncate text-ui-sm text-muted" title={displayName}>{displayName}</span>
          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ui-sm text-muted">
            <span className="tabular-nums text-faint">{fmtDateAr(order.created_at)}</span>
            <span className="tabular-nums">{fmt(approvedTotal)}</span>
            {hasReprice && realTotal !== approvedTotal && (
              <span className={`tabular-nums font-medium ${realTotal > approvedTotal ? 'text-neg' : 'text-accent-ink'}`}>
                real {fmt(realTotal)}
              </span>
            )}
          </div>
          {mismatch > 0 && (
            <span
              className="inline-flex w-fit items-center gap-1 rounded-chip border border-warn bg-warn-soft px-1.5 py-0.5 text-[9px] font-medium text-warn"
              title="Al menos un ítem se compró a un proveedor distinto del aprobado"
            >
              <AlertTriangle className="h-3 w-3" strokeWidth={2} aria-hidden />
              ≠ aprobado
            </span>
          )}
        </button>
        <div className="mt-0.5 flex items-center gap-2">
          <button
            type="button"
            onClick={() => setShowContent((v) => !v)}
            aria-expanded={showContent}
            className={`inline-flex items-center gap-1 text-[10px] transition-theme ${showContent ? 'text-accent-ink' : 'text-faint hover:text-fg'}`}
            title={showContent ? 'Ocultar el contenido del pedido' : 'Ver el contenido del pedido (ítems, cantidades y precios)'}
          >
            <ClipboardList className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            contenido
          </button>
          <button
            type="button"
            onClick={handlePrintOrder}
            className="text-faint hover:text-fg transition-theme"
            title="Imprimir / guardar como PDF este pedido"
          >
            <Printer className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          </button>
          {!readOnly && (
            <button
              type="button"
              disabled={isPending || !!order.paid_at}
              onClick={handleDelete}
              className="text-faint hover:text-neg transition-theme disabled:opacity-40 disabled:hover:text-faint"
              title={order.paid_at
                ? 'El pedido está pagado — deshacé el pago antes de eliminarlo'
                : 'Eliminar pedido (los ítems vuelven al pendiente de la orden)'}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            </button>
          )}
        </div>
      </div>

      {/* 4 celdas de etapa — la reserva de stock (mig 080) vive en ENVÍO. */}
      {PEDIDO_STAGE_ORDER.map((st, i) => (
        <StageCell
          key={st}
          stageKey={st}
          index={i}
          currentIndex={currentIndex}
          order={order}
          items={items}
          approvedById={approvedById}
          arrivedByItem={arrivedByItem}
          invoiceCount={invoices.length}
          stockReserves={stockReserves}
          onOpen={() => setOpenPanel(st)}
        />
      ))}

      {/* Drawer del panel de etapa */}
      {openPanel && (
        <PedidoPanelDrawer
          stage={openPanel}
          order={order}
          items={items}
          approvedById={approvedById}
          arrivedByItem={arrivedByItem}
          arrivalsByItem={arrivalsByItem}
          invoices={invoices}
          suppliers={suppliers}
          stockReserves={stockReserves}
          isPending={isPending}
          readOnly={readOnly}
          onAction={onAction}
          displayName={displayName}
          fullId={fullId}
          onClose={() => setOpenPanel(null)}
        />
      )}
    </div>

    {/* F.2 — CONTENIDO del pedido, desplegado en línea (sin modal): la vista
        que antes sólo existía al imprimir. Sólo lectura. */}
    {showContent && (
      // La tabla queda ACOTADA a la izquierda (max-w) en vez de estirarse al
      // ancho del carril: los números se leen cerca de la designación y el
      // espacio sobrante queda libre a la derecha.
      <div className="border-t border-line bg-inset px-4 py-2">
        <p className="pb-1 text-[9px] uppercase tracking-label text-faint">{fullId} — contenido</p>
        <table className="w-full max-w-[720px] table-fixed border-collapse text-[10px] tabular-nums">
          <colgroup>
            <col className="w-7" />
            <col />
            <col className="w-24" />
            <col className="w-16" />
            <col className="w-24" />
            <col className="w-24" />
          </colgroup>
          <thead>
            <tr className="text-[9px] uppercase tracking-label text-faint">
              <th />
              <th className="px-1.5 pb-1 text-left font-semibold">Designación</th>
              <th className="px-1.5 pb-1 text-left font-semibold">Marca</th>
              <th className="px-1.5 pb-1 text-right font-semibold">Cant.</th>
              <th className="px-1.5 pb-1 text-right font-semibold">P. unit.</th>
              <th className="px-1.5 pb-1 text-right font-semibold">Total</th>
            </tr>
          </thead>
          <tbody>
            {contentGroups.map((g) => (
              <Fragment key={g.label}>
                <tr className="bg-surface-2">
                  <td colSpan={5} className="border-t border-line-2 px-1.5 py-1">
                    <span className="text-[10px] font-semibold uppercase tracking-label text-muted">{g.label}</span>
                    <span className="ml-2 text-[10px] font-normal normal-case tracking-normal text-faint">
                      {g.rows.length} ítem{g.rows.length !== 1 ? 's' : ''}
                    </span>
                  </td>
                  <td className="border-t border-line-2 px-1.5 py-1 text-right text-muted">{fmt(g.subtotal)}</td>
                </tr>
                {g.rows.map(({ it, a, unit }, i) => (
                  <tr key={it.id} className={`hover:bg-row-hover ${it.cancelled_at ? 'opacity-50' : ''}`}>
                    <td className="border-t border-line py-1 pr-1 text-right text-faint">
                      {String(i + 1).padStart(2, '0')}
                    </td>
                    <td className="truncate border-t border-line px-1.5 py-1 text-fg" title={a?.designation_snapshot ?? ''}>
                      {a?.designation_snapshot ?? '—'}
                      {it.cancelled_at && (
                        <span className="ml-1.5 text-[9px] text-warn">{it.cancel_kind ?? 'cancelado'}</span>
                      )}
                    </td>
                    <td className="truncate border-t border-line px-1.5 py-1 text-muted" title={a?.brand_snapshot ?? ''}>
                      {a?.brand_snapshot ?? '—'}
                    </td>
                    <td className="border-t border-line px-1.5 py-1 text-right text-muted">
                      {fmtQty(Number(it.qty_ordered))}
                      {a?.unit_symbol_snapshot && <span className="ml-1 text-[9px]">{a.unit_symbol_snapshot}</span>}
                    </td>
                    <td className="border-t border-line px-1.5 py-1 text-right text-fg">{fmt(unit)}</td>
                    <td className="border-t border-line px-1.5 py-1 text-right text-fg">
                      {fmt(unit * Number(it.qty_ordered))}
                    </td>
                  </tr>
                ))}
              </Fragment>
            ))}
          </tbody>
          <tfoot>
            <tr>
              <td colSpan={5} className="border-t border-line-2 px-1.5 pt-1 text-right text-muted">
                Total del pedido
              </td>
              <td className="border-t border-line-2 px-1.5 pt-1 text-right font-medium text-fg">{fmt(realTotal)}</td>
            </tr>
          </tfoot>
        </table>
      </div>
    )}
    </>
  );
}

// ── Celda de etapa (riel + nodo/globo) — patrón CarrilesBoard ───────────────

function railStyle(done: boolean, current: boolean): CSSProperties {
  if (done) return { background: 'var(--accent)' };
  if (current) return { backgroundImage: 'linear-gradient(90deg, var(--accent) 0 50%, transparent 50%)' };
  return { backgroundImage: 'repeating-linear-gradient(90deg, var(--line-2) 0 5px, transparent 5px 11px)' };
}

/** B.6 / mig 080 — porción de STOCK de un tramo del pedido (línea de reserva). */
type StockReserve = { segment: SegmentRow; designation: string; unit: string | null };

function StageCell(props: {
  stageKey: PedidoStage;
  index: number;
  currentIndex: number;
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  invoiceCount: number;
  stockReserves: StockReserve[];
  onOpen: () => void;
}) {
  const { stageKey, index, currentIndex, order, items, approvedById, arrivedByItem, invoiceCount, stockReserves, onOpen } = props;
  const done = index < currentIndex;
  const current = index === currentIndex;

  return (
    <div className="relative grid min-h-[104px] place-items-center border-l border-line px-3 py-3">
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2"
        style={railStyle(done, current)}
      />
      {current ? (
        <StageCard
          stageKey={stageKey}
          order={order}
          items={items}
          approvedById={approvedById}
          arrivedByItem={arrivedByItem}
          invoiceCount={invoiceCount}
          stockReserves={stockReserves}
          onOpen={onOpen}
        />
      ) : done ? (
        // Etapa recorrida: nodo ✓ CLICKEABLE (reabre el panel para corregir —
        // deshacer pago, gestionar facturas, llegadas reversibles).
        <button
          type="button"
          onClick={onOpen}
          className="relative z-[1] flex h-6 w-6 items-center justify-center rounded-full bg-accent text-white transition-theme hover:brightness-110"
          title={`Reabrir ${PEDIDO_STAGE_LABEL[stageKey]} (corregible)`}
        >
          <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
        </button>
      ) : (
        <span className="relative z-[1] h-5 w-5 rounded-full border-2 border-dashed border-line-2 bg-surface-2" />
      )}
    </div>
  );
}

// Globitos: un punto por ítem del pedido — verde=resuelto (llegó/cancelado
// muestra gris), naranja=en camino, rojo=vencido. Acumulación tipo batería.
function Globitos(props: {
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
}) {
  const { order, items, approvedById, arrivedByItem } = props;
  if (items.length === 0) return null;
  const rank = (it: OrderItemRow) => {
    if (it.cancelled_at) return 3;
    if (orderItemResolved(it, arrivedByItem)) return 0;
    const a = approvedById.get(it.approved_item_id);
    const due = orderItemDueDate(order, it, a?.lead_time_days_approved ?? null);
    return due && daysUntil(due) < 0 ? 2 : 1;
  };
  const cls = ['bg-pos', 'bg-warn', 'bg-neg', 'bg-bar-track'];
  const sorted = [...items].sort((a, b) => rank(a) - rank(b));
  return (
    <div className="mt-1.5 flex gap-0.5">
      {sorted.map((it) => (
        <span key={it.id} className={`h-1.5 flex-1 rounded-full ${cls[rank(it)]}`} />
      ))}
    </div>
  );
}

function StageCard(props: {
  stageKey: PedidoStage;
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  invoiceCount: number;
  stockReserves: StockReserve[];
  onOpen: () => void;
}) {
  const { stageKey, order, items, approvedById, arrivedByItem, invoiceCount, stockReserves, onOpen } = props;
  const approvedTotal = orderApprovedTotal(items, approvedById);
  const resolved = items.filter((it) => orderItemResolved(it, arrivedByItem)).length;
  const cancelled = items.filter((it) => it.cancelled_at).length;
  // Mig 080 — segunda condición de ENVÍO: la reserva de stock del pedido.
  const stockQty = stockReserves.reduce((s, r) => s + Number(r.segment.qty_stock), 0);
  const stockReserved = stockReserves.length > 0 && stockReserves.every((r) => !!r.segment.stock_reserved_at);
  const stockUnit = stockReserves.length === 1 ? stockReserves[0].unit : null;
  const overdue = items.filter((it) => {
    if (orderItemResolved(it, arrivedByItem)) return false;
    const a = approvedById.get(it.approved_item_id);
    const due = orderItemDueDate(order, it, a?.lead_time_days_approved ?? null);
    return due != null && daysUntil(due) < 0;
  }).length;
  // Próximo vencimiento entre los ítems sin resolver.
  const nextDue = items.reduce<number | null>((min, it) => {
    if (orderItemResolved(it, arrivedByItem)) return min;
    const a = approvedById.get(it.approved_item_id);
    const due = orderItemDueDate(order, it, a?.lead_time_days_approved ?? null);
    if (due == null) return min;
    const d = daysUntil(due);
    return min == null || d < min ? d : min;
  }, null);

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`relative z-[1] w-full max-w-[210px] rounded-input border border-l-[3px] border-line-2 ${STAGE_LEFT[stageKey]} bg-card px-2.5 py-2 text-left shadow-card transition-theme hover:shadow-pop`}
    >
      {stageKey === 'pago' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <BadgeDollarSign className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.pago}`} strokeWidth={2} aria-hidden />
            Pagar pedido
          </div>
          <p className="mt-1 text-ui-sm text-muted tabular-nums">{fmt(approvedTotal)} aprobado</p>
          <span className="mt-1.5 inline-flex items-center gap-1 text-ui-sm font-medium text-accent-ink">
            abrir → ¿se respetó lo aprobado?
          </span>
        </>
      )}
      {stageKey === 'facturas' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <Paperclip className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.facturas}`} strokeWidth={2} aria-hidden />
            Comprobantes
          </div>
          <p className="mt-1 text-ui-sm text-muted tabular-nums">
            {invoiceCount > 0 ? `${invoiceCount} adjunto${invoiceCount !== 1 ? 's' : ''}` : 'sin adjuntos aún'}
          </p>
          <span className="mt-1.5 inline-flex items-center gap-1 text-ui-sm font-medium text-accent-ink">
            cargar facturas / fotos
          </span>
        </>
      )}
      {stageKey === 'envio' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <Truck className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.envio}`} strokeWidth={2} aria-hidden />
            En camino
          </div>
          <Globitos order={order} items={items} approvedById={approvedById} arrivedByItem={arrivedByItem} />
          {/* Dos condiciones del mismo tramo: llegada del pedido + reserva de stock. */}
          <p className="mt-1 text-ui-sm text-muted tabular-nums">
            {stockReserves.length > 0 && <span className="text-faint">llegada: </span>}
            {resolved}/{items.length} resuelto{resolved !== 1 ? 's' : ''}
            {overdue > 0
              ? <span className="ml-1 font-medium text-neg">· {overdue} vencido{overdue !== 1 ? 's' : ''}</span>
              : nextDue != null
                ? ` · ${nextDue === 0 ? 'vence hoy' : `faltan ${nextDue}d`}`
                : ''}
          </p>
          {stockReserves.length > 0 && (
            <p className="mt-0.5 flex items-center gap-1 text-ui-sm tabular-nums text-muted">
              <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
              <span className="min-w-0 truncate">
                reserva de stock ({fmtQty(stockQty)}{stockUnit ? ` ${stockUnit}` : ' uni'})
              </span>
              <span className={`shrink-0 font-medium ${stockReserved ? 'text-accent-ink' : 'text-warn'}`}>
                {stockReserved ? '· reservada' : '· pendiente'}
              </span>
            </p>
          )}
        </>
      )}
      {stageKey === 'listo' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <CheckCircle2 className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.listo}`} strokeWidth={2} aria-hidden />
            Listo
          </div>
          <p className="mt-1 text-ui-sm text-muted tabular-nums">
            {items.length - cancelled} llegado{items.length - cancelled !== 1 ? 's' : ''}
            {cancelled > 0 ? ` · ${cancelled} cancelado${cancelled !== 1 ? 's' : ''}/devuelto${cancelled !== 1 ? 's' : ''}` : ''}
          </p>
        </>
      )}
    </button>
  );
}

// ── Drawer de panel de etapa (patrón PedidoDrawer de Compras A) ─────────────

function PedidoPanelDrawer(props: {
  stage: PedidoStage;
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  arrivalsByItem: Map<string, OrderArrivalRow[]>;
  invoices: OrderInvoiceRow[];
  suppliers: SupplierLite[];
  /** Mig 080 — reservas de stock del pedido (etapa Envío / Listo). */
  stockReserves: StockReserve[];
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
  displayName: string;
  /** F.1 — «Orden 0X · Pedido 0Y». */
  fullId: string;
  onClose: () => void;
}) {
  const { stage, displayName, fullId, onClose } = props;
  return (
    <div
      className="fixed inset-0 z-50 flex justify-end bg-black/45 backdrop-blur-sm motion-safe:animate-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label={`${PEDIDO_STAGE_LABEL[stage]} — ${fullId}`}
      onClick={(e) => { if (e.target === e.currentTarget) onClose(); }}
    >
      <div className="flex h-full w-[560px] max-w-[95vw] flex-col bg-surface shadow-modal transition-theme">
        <header className="flex shrink-0 items-start justify-between gap-3 border-b border-line px-5 py-4">
          <div className="min-w-0">
            <div className="flex items-center gap-2">
              <h2 className="truncate text-ui-heading font-semibold tracking-ui-tight text-fg">
                {fullId} · {PEDIDO_STAGE_LABEL[stage]}
              </h2>
            </div>
            <p className="mt-0.5 truncate text-ui-base text-muted">{displayName}</p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="shrink-0 rounded-btn p-1 text-muted transition-theme hover:bg-row-hover hover:text-fg"
          >
            <X className="h-5 w-5" strokeWidth={2} />
          </button>
        </header>
        <div className="min-h-0 flex-1 overflow-y-auto px-5 py-4">
          {stage === 'pago' && <PagoPanel {...props} />}
          {stage === 'facturas' && <FacturasPanel {...props} />}
          {stage === 'envio' && <EnvioPanel {...props} />}
          {stage === 'listo' && <ListoPanel {...props} />}
        </div>
      </div>
    </div>
  );
}

// ── PAGO — confirmación explícita del precio aprobado (T7) ──────────────────
// Al pagar se confirma si se respetó lo aprobado. CAMINO RÁPIDO: un click
// ("se respetó") que sólo marca el pago — no escribe nada por ítem. CAMINO
// CON DESVÍO (menos frecuente): grilla por ítem con precio real, proveedor
// real y motivo OPCIONAL (lista corta + texto libre; el pago NUNCA se bloquea
// por falta de motivo). Semántica intacta: null = se respetó lo aprobado.
// El desvío no toca el snapshot aprobado ni el tramo sellado.

function PagoPanel(props: {
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  suppliers: SupplierLite[];
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
  onClose: () => void;
}) {
  const { order, items, approvedById, suppliers, isPending, readOnly, onAction, onClose } = props;
  const mut = useContext(CaseMutateContext);

  const hasStoredDeviation = items.some((it) =>
    it.real_unit_price_ars != null || it.real_supplier_name || it.reprice_reason || it.reprice_reason_text);
  // La grilla de desvío sólo aparece al elegir ese camino (o si ya hay desvío
  // registrado / el pedido está pagado y se corrige el registro / la vista es
  // de sólo lectura y no hay otro contenido que mostrar).
  const [showDeviation, setShowDeviation] = useState<boolean>(!!order.paid_at || hasStoredDeviation || readOnly);

  // Default del precio real = el aprobado; guardar igual ⇒ null (se respetó).
  const [priceDrafts, setPriceDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of items) {
      const a = approvedById.get(it.approved_item_id);
      init[it.id] = it.real_unit_price_ars != null
        ? String(it.real_unit_price_ars)
        : String(a?.net_price_ars_approved ?? '');
    }
    return init;
  });
  const [suppDrafts, setSuppDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of items) init[it.id] = it.real_supplier_name ?? '';
    return init;
  });
  const [reasonDrafts, setReasonDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of items) init[it.id] = it.reprice_reason ?? '';
    return init;
  });
  const [reasonTextDrafts, setReasonTextDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of items) init[it.id] = it.reprice_reason_text ?? '';
    return init;
  });

  function draftDeviation(it: OrderItemRow) {
    const a = approvedById.get(it.approved_item_id);
    const approvedUnit = a?.net_price_ars_approved ?? 0;
    const raw = (priceDrafts[it.id] ?? '').trim();
    let real: number | null = null;
    if (raw !== '') {
      const v = parseDecimalAr(raw);
      if (Number.isFinite(v) && v >= 0 && Math.abs(v - approvedUnit) > 1e-9) real = v;
    }
    const supp = (suppDrafts[it.id] ?? '').trim();
    const approvedSupp = (a?.supplier_name_snapshot ?? '').trim();
    const realSupp = supp && supp.toLowerCase() !== approvedSupp.toLowerCase() ? supp : null;
    return { real, realSupp };
  }

  function buildRows() {
    return items.map((it) => {
      const { real, realSupp } = draftDeviation(it);
      // Sin desvío no queda motivo colgado (registro limpio al corregir).
      const hasDev = real != null || realSupp != null;
      return {
        orderItemId: it.id,
        realUnitPriceArs: real,
        realSupplierName: realSupp,
        repriceReason: hasDev ? (reasonDrafts[it.id] || null) : null,
        repriceReasonText: hasDev ? (reasonTextDrafts[it.id]?.trim() || null) : null,
      };
    });
  }

  // Camino rápido: se respetó lo aprobado — un gesto, no escribe nada por ítem.
  function submitQuick() {
    onAction(() => setOrderPaid(order.id, true), () => {
      mut.patchOrder(order.id, { paid_at: new Date().toISOString() });
    });
    onClose();
  }

  function submit(markPaid: boolean) {
    const rows = buildRows();
    onAction(async () => {
      const r1 = await saveOrderReprices(order.id, rows);
      if (r1 && 'error' in r1 && r1.error) return r1;
      if (markPaid) return setOrderPaid(order.id, true);
      return r1;
    }, () => {
      if (markPaid) mut.patchOrder(order.id, { paid_at: new Date().toISOString() });
      for (const r of rows) {
        mut.patchOrderItem(r.orderItemId, {
          real_unit_price_ars: r.realUnitPriceArs,
          real_supplier_name: r.realSupplierName,
          reprice_reason: (r.repriceReason as OrderItemRow['reprice_reason']) ?? null,
          reprice_reason_text: r.repriceReasonText,
        });
      }
    });
    onClose();
  }

  const sugListId = `prov-sug-${order.id}`;

  return (
    <div className="space-y-3">
      {/* Con un desvío YA registrado (pagó con desvío → deshizo el pago) el
          camino rápido "se respetó" sería contradictorio: se paga desde la
          grilla; para limpiar el registro se vuelven los valores al aprobado. */}
      {!order.paid_at && !readOnly && !hasStoredDeviation && (
        <div className="rounded-input border border-line bg-inset px-3 py-2.5">
          <p className="text-[11px] font-medium text-fg">¿Se respetó lo aprobado?</p>
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={isPending}
              onClick={submitQuick}
              className="inline-flex items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-[11px] font-medium text-white hover:brightness-110"
              title="Marca el pedido como pagado respetando lo aprobado (no registra desvíos)"
            >
              <Check className="h-3.5 w-3.5" strokeWidth={2.5} aria-hidden />
              Se respetó — marcar pagado
            </button>
            {!showDeviation && (
              <button
                type="button"
                onClick={() => setShowDeviation(true)}
                className="text-[10px] text-muted underline underline-offset-2 hover:text-fg"
                title="Se pagó otro precio o se compró a otro proveedor: registrar el desvío"
              >
                No — registrar desvío
              </button>
            )}
          </div>
        </div>
      )}

      {showDeviation && (
        <>
          {/* 11.a — una sola línea de ayuda. */}
          <p className="text-[11px] text-muted">
            Si el precio o el proveedor difieren del aprobado, cargalos acá. El motivo es opcional.
          </p>
          <datalist id={sugListId}>
            {suppliers.map((s) => <option key={s.id} value={s.name} />)}
          </datalist>
          <div className="grid grid-cols-[minmax(0,1fr)_88px_88px_130px] items-center gap-x-2 gap-y-1">
            <span className="text-[9px] uppercase tracking-label text-faint">Ítem</span>
            <span className="text-right text-[9px] uppercase tracking-label text-faint">Aprobado</span>
            <span className="text-right text-[9px] uppercase tracking-label text-faint">Real</span>
            <span className="text-[9px] uppercase tracking-label text-faint">Proveedor real</span>
            {items.map((it) => {
              const a = approvedById.get(it.approved_item_id);
              const { real, realSupp } = draftDeviation(it);
              const hasDev = real != null || realSupp != null;
              return (
                <Fragment key={it.id}>
                  <span className="min-w-0 truncate text-[11px] text-fg" title={a?.designation_snapshot}>
                    {a?.designation_snapshot ?? '—'}
                    <span className="ml-1 text-[9px] text-faint tabular-nums">×{fmtQty(Number(it.qty_ordered))}</span>
                  </span>
                  <span className="text-right text-[10px] text-muted tabular-nums" title="Precio unitario congelado (aprobado)">
                    {fmt(a?.net_price_ars_approved ?? 0)}
                  </span>
                  <input
                    value={priceDrafts[it.id] ?? ''}
                    onChange={(e) => setPriceDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                    inputMode="decimal"
                    disabled={readOnly}
                    className={`${IN_S} w-full text-right tabular-nums`}
                    aria-label={`Precio real de ${a?.designation_snapshot ?? 'ítem'}`}
                  />
                  <input
                    value={suppDrafts[it.id] ?? ''}
                    onChange={(e) => setSuppDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                    list={sugListId}
                    placeholder={a?.supplier_name_snapshot ?? '= aprobado'}
                    disabled={readOnly}
                    className={`${IN_S} w-full`}
                    aria-label={`Proveedor real de ${a?.designation_snapshot ?? 'ítem'}`}
                    title="Vacío = igual al aprobado; cargado y distinto = señal «≠ aprobado»"
                  />
                  {/* Motivo del desvío — aparece sólo cuando el ítem tiene
                      desvío. Disponible, nunca exigido. */}
                  {hasDev && !readOnly && (
                    <div className="col-span-full mb-1 flex flex-wrap items-center gap-1.5 pl-3">
                      <span className="text-[9px] text-faint">motivo (opcional)</span>
                      <select
                        value={reasonDrafts[it.id] ?? ''}
                        onChange={(e) => setReasonDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                        className={`${IN_S} w-44`}
                        aria-label={`Motivo del desvío de ${a?.designation_snapshot ?? 'ítem'}`}
                      >
                        <option value="">— sin motivo —</option>
                        {Object.entries(REPRICE_REASON_LABEL).map(([k, v]) => (
                          <option key={k} value={k}>{v}</option>
                        ))}
                      </select>
                      <input
                        value={reasonTextDrafts[it.id] ?? ''}
                        onChange={(e) => setReasonTextDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                        placeholder="Detalle libre (ej. lote mínimo del proveedor)"
                        className={`${IN_S} min-w-0 flex-1`}
                        aria-label={`Detalle del desvío de ${a?.designation_snapshot ?? 'ítem'}`}
                      />
                    </div>
                  )}
                </Fragment>
              );
            })}
          </div>
        </>
      )}

      <div className="flex items-center justify-between gap-2 border-t border-line pt-3">
        {order.paid_at ? (
          <span className="inline-flex items-center gap-1 rounded-chip border border-info-violet bg-info-violet-soft px-1.5 py-0.5 text-[9px] font-medium text-info-violet">
            <BadgeDollarSign className="h-3 w-3" strokeWidth={2} aria-hidden />
            Pagado {fmtDateAr(order.paid_at)}
          </span>
        ) : <span />}
        {!readOnly && (
          <div className="flex items-center gap-2">
            {order.paid_at ? (
              <>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => {
                    onAction(() => setOrderPaid(order.id, false), () => mut.patchOrder(order.id, { paid_at: null }));
                    onClose();
                  }}
                  className="text-[10px] text-faint underline hover:text-neg"
                  title="Desmarcar el pago (los desvíos registrados se conservan)"
                >
                  Deshacer pago
                </button>
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => submit(false)}
                  className="rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-[11px] font-medium text-white hover:brightness-110"
                >
                  Guardar cambios
                </button>
              </>
            ) : (
              <>
                <button type="button" onClick={onClose} className="text-[11px] text-muted hover:text-fg">
                  Cancelar
                </button>
                {showDeviation && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => submit(true)}
                    className="rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-[11px] font-medium text-white hover:brightness-110"
                    title="Registra los desvíos cargados y marca el pedido como pagado"
                  >
                    Marcar pagado con desvío
                  </button>
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ── FACTURAS — adjuntos múltiples, asociables a un ítem o al pedido ─────────

function FacturasPanel(props: {
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  invoices: OrderInvoiceRow[];
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
}) {
  const { order, items, approvedById, invoices, isPending, readOnly, onAction } = props;
  const mut = useContext(CaseMutateContext);
  const [uploading, setUploading] = useState(false);
  const [invoiceNumber, setInvoiceNumber] = useState('');
  const [assocItemId, setAssocItemId] = useState('');
  const fileRef = useRef<HTMLInputElement>(null);

  const itemLabel = (orderItemId: string | null): string | null => {
    if (!orderItemId) return null;
    const it = items.find((i) => i.id === orderItemId);
    const a = it ? approvedById.get(it.approved_item_id) : undefined;
    return a?.designation_snapshot ?? 'ítem';
  };

  function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const fd = new FormData();
    fd.set('orderId', order.id);
    if (invoiceNumber.trim()) fd.set('invoiceNumber', invoiceNumber.trim());
    if (assocItemId) fd.set('orderItemId', assocItemId);
    for (const f of Array.from(files)) fd.append('files', f);
    setUploading(true);
    onAction(async () => {
      try {
        const r = await uploadOrderInvoice(fd);
        if ('invoices' in r && r.invoices) mut.addInvoices(r.invoices);
        return r;
      } finally {
        setUploading(false);
      }
    });
    if (fileRef.current) fileRef.current.value = '';
  }

  function openInvoice(inv: OrderInvoiceRow) {
    void (async () => {
      const r = await getOrderInvoiceUrl(inv.id);
      if ('url' in r && r.url) window.open(r.url, '_blank', 'noopener');
    })();
  }

  return (
    <div className="space-y-3">
      {/* 11.b — sin la palabra «completitud»: lenguaje corriente. */}
      <p className="text-[11px] text-muted">
        Adjuntá facturas o fotos de comprobantes (imagen o PDF, hasta {ORDER_INVOICE_MAX_LABEL} cada
        uno). Cada adjunto puede asociarse a un ítem específico o al pedido
        entero. Con un adjunto el pedido ya avanza a Envío — no hace falta
        tenerlas todas.
      </p>

      {invoices.length === 0 ? (
        <p className="rounded-md border border-dashed border-line bg-inset px-3 py-4 text-center text-[11px] italic text-faint">
          Sin comprobantes todavía.
        </p>
      ) : (
        <ul className="space-y-1">
          {invoices.map((inv) => {
            const assoc = itemLabel(inv.order_item_id);
            return (
              <li key={inv.id} className="flex items-center gap-2 rounded-input border border-line bg-inset px-2.5 py-1.5">
                <FileText className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
                <button
                  type="button"
                  onClick={() => openInvoice(inv)}
                  className="min-w-0 flex-1 truncate text-left text-[11px] text-fg hover:underline"
                  title={inv.invoice_number ? `Factura ${inv.invoice_number} — ${inv.file_name}` : inv.file_name}
                >
                  {inv.invoice_number ? `Fact. ${inv.invoice_number} · ` : ''}{inv.file_name}
                </button>
                <span className="shrink-0 max-w-36 truncate text-[9px] text-faint" title={assoc ?? 'Pedido entero'}>
                  {assoc ? `→ ${assoc}` : 'pedido entero'}
                </span>
                {!readOnly && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => onAction(() => deleteOrderInvoice(inv.id), () => mut.removeInvoice(inv.id))}
                    className="shrink-0 text-faint hover:text-neg"
                    title="Quitar adjunto"
                  >
                    ✕
                  </button>
                )}
              </li>
            );
          })}
        </ul>
      )}

      {/* F.3 — la factura es lo esperado, NO un bloqueo: se puede continuar a
          Envío con una confirmación explícita (dos pasos, sin modal). */}
      {!readOnly && invoices.length === 0 && !order.invoice_skipped_at && (
        <SkipInvoiceControl order={order} isPending={isPending} onAction={onAction} />
      )}
      {order.invoice_skipped_at && invoices.length === 0 && (
        <p className="rounded-md border border-line bg-inset px-3 py-1.5 text-[10px] text-muted">
          Avanzado sin factura el {fmtDateAr(order.invoice_skipped_at)} — podés cargarla igual cuando llegue.
        </p>
      )}

      {!readOnly && (
        <div className="space-y-1.5 border-t border-line pt-3">
          <div className="flex flex-wrap items-center gap-1.5">
            <input
              value={invoiceNumber}
              onChange={(e) => setInvoiceNumber(e.target.value)}
              placeholder="Nº factura (opcional)"
              className={`${IN_S} w-36`}
            />
            <select
              value={assocItemId}
              onChange={(e) => setAssocItemId(e.target.value)}
              className={`${IN_S} min-w-0 flex-1`}
              aria-label="Asociar el adjunto a"
              title="Asociar el adjunto a un ítem específico o al pedido entero"
            >
              <option value="">Pedido entero</option>
              {items.map((it) => {
                const a = approvedById.get(it.approved_item_id);
                return <option key={it.id} value={it.id}>{a?.designation_snapshot ?? 'ítem'}</option>;
              })}
            </select>
            <input
              ref={fileRef}
              type="file"
              accept="image/png,image/jpeg,image/webp,application/pdf"
              multiple
              onChange={(e) => handleUpload(e.target.files)}
              className="hidden"
              aria-label="Adjuntar comprobantes"
            />
            <button
              type="button"
              disabled={isPending || uploading}
              onClick={() => fileRef.current?.click()}
              className="inline-flex items-center gap-1 rounded-btn border border-cta-border bg-cta-bg px-2.5 py-1 text-[11px] font-medium text-white hover:brightness-110 disabled:opacity-50"
            >
              <Paperclip className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              {uploading ? 'Subiendo…' : 'Adjuntar'}
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

// ── ENVÍO — días de entrega + cuenta regresiva + llegadas + resolver ────────

function EnvioPanel(props: {
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  arrivalsByItem: Map<string, OrderArrivalRow[]>;
  stockReserves: StockReserve[];
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
}) {
  const { order, items, approvedById, arrivedByItem, arrivalsByItem, stockReserves, isPending, readOnly, onAction } = props;
  const mut = useContext(CaseMutateContext);

  // 11.c — el plazo se muestra a nivel de PROVEEDOR (en la práctica el
  // proveedor entrega en bloque), con sus ítems agrupados debajo. El plazo por
  // ítem sigue disponible pero no es el eje.
  const supplierGroups = useMemo(() => {
    const order2: string[] = [];
    const map = new Map<string, OrderItemRow[]>();
    for (const it of items) {
      const a = approvedById.get(it.approved_item_id);
      const key = it.real_supplier_name ?? a?.supplier_name_snapshot ?? '— sin proveedor';
      if (!map.has(key)) { order2.push(key); map.set(key, []); }
      map.get(key)!.push(it);
    }
    return order2.map((label) => ({ label, items: map.get(label)! }));
  }, [items, approvedById]);

  const [dayDrafts, setDayDrafts] = useState<Record<string, string>>(() => {
    const init: Record<string, string> = {};
    for (const it of items) init[it.id] = it.delivery_days != null ? String(it.delivery_days) : '';
    return init;
  });
  const [supplierDayDrafts, setSupplierDayDrafts] = useState<Record<string, string>>({});

  // Plazo efectivo de un ítem (editado ?? aprobado).
  const effDays = (it: OrderItemRow): number | null =>
    it.delivery_days ?? approvedById.get(it.approved_item_id)?.lead_time_days_approved ?? null;

  // Plazo del PROVEEDOR: el común de sus ítems (o null si difieren).
  function supplierDays(group: OrderItemRow[]): { value: number | null; uniform: boolean } {
    const vals = group.map(effDays);
    const first = vals[0] ?? null;
    const uniform = vals.every((v) => v === first);
    return { value: uniform ? first : null, uniform };
  }

  function commitSupplierDays(label: string, group: OrderItemRow[]) {
    const raw = (supplierDayDrafts[label] ?? '').trim();
    setSupplierDayDrafts((prev) => { const n = { ...prev }; delete n[label]; return n; });
    if (raw === '') return;
    const next = Math.max(0, parseInt(raw, 10) || 0);
    // Aplica el plazo del proveedor a TODOS sus ítems en un solo round-trip
    // (el por-ítem queda disponible para excepciones).
    onAction(() => setOrderItemsDelivery(group.map((it) => it.id), next), () => {
      for (const it of group) mut.patchOrderItem(it.id, { delivery_days: next });
      setDayDrafts((prev) => {
        const n = { ...prev };
        for (const it of group) n[it.id] = String(next);
        return n;
      });
    });
  }
  const [arrivalDraft, setArrivalDraft] = useState<{ itemId: string; qty: string; date: string } | null>(null);
  // T7 — al resolver se pregunta UNA sola cosa: ¿hubo devolución del dinero?
  const [resolving, setResolving] = useState<{ itemId: string; kind: 'cancelado' | 'devuelto'; note: string; refunded: boolean } | null>(null);

  function commitDays(it: OrderItemRow) {
    const raw = (dayDrafts[it.id] ?? '').trim();
    const next = raw === '' ? null : Math.max(0, parseInt(raw, 10) || 0);
    if (next === it.delivery_days) return;
    onAction(() => setOrderItemDelivery(it.id, next), () => mut.patchOrderItem(it.id, { delivery_days: next }));
  }

  function submitArrival(it: OrderItemRow) {
    if (!arrivalDraft) return;
    const qty = parseDecimalAr(arrivalDraft.qty);
    if (!Number.isFinite(qty) || qty <= 0) return;
    const tmp: OrderArrivalRow = {
      id: `tmp-arr-${Math.random().toString(36).slice(2)}`,
      order_item_id: it.id,
      qty_arrived: qty,
      arrived_on: arrivalDraft.date || new Date().toISOString().slice(0, 10),
      note: null,
      created_at: new Date().toISOString(),
    };
    onAction(() => addOrderArrival({
      orderItemId: it.id, qty, arrivedOn: arrivalDraft.date || null,
    }), () => mut.addArrival(tmp));
    setArrivalDraft(null);
  }

  function submitResolution() {
    if (!resolving) return;
    const { itemId, kind, note, refunded } = resolving;
    setResolving(null);
    onAction(() => setOrderItemResolution(itemId, kind, note, refunded), () => {
      mut.patchOrderItem(itemId, {
        cancelled_at: new Date().toISOString(),
        cancel_kind: kind,
        cancel_note: note.trim() || null,
        cancel_refunded: refunded,
      });
    });
  }

  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted">
        El plazo se lleva por proveedor (entrega en bloque); el plazo por ítem
        queda disponible para excepciones. La cuenta regresiva corre desde el
        pago. Las llegadas parciales son siempre reversibles.
        {stockReserves.length > 0 && ' La reserva de stock es la otra condición de esta etapa: el pedido pasa a Listo cuando llegó todo Y la reserva está tildada.'}
      </p>
      {/* Mig 080 — RESERVA DE STOCK: condición de la etapa, junto a la llegada. */}
      {stockReserves.length > 0 && (
        <div className="rounded-input border border-line-2 bg-surface-2">
          <div className="flex items-center gap-1.5 border-b border-line bg-inset px-3 py-1.5 text-[11px] font-semibold text-fg">
            <Package className="h-3.5 w-3.5 text-muted" strokeWidth={2} aria-hidden />
            Reserva de stock
            <span className="text-[10px] font-normal text-faint">— «reservada» habilita el cierre del pedido; «entregada» es informativa</span>
          </div>
          <ul className="space-y-1.5 p-2">
            {stockReserves.map(({ segment, designation, unit }) => (
              <li key={segment.id} className="rounded-input border border-line bg-inset px-3 py-2">
                <div className="flex items-center gap-2">
                  <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={designation}>{designation || '—'}</span>
                  <span className="shrink-0 text-[10px] text-muted tabular-nums">
                    {fmtQty(Number(segment.qty_stock))}{unit ? ` ${unit}` : ''} de stock
                  </span>
                  <span className={`shrink-0 text-[10px] font-medium ${segment.stock_reserved_at ? 'text-accent-ink' : 'text-warn'}`}>
                    {segment.stock_reserved_at ? 'reservada' : 'pendiente'}
                  </span>
                </div>
                <div className="mt-1.5">
                  <StockReserveChecks
                    segment={segment}
                    disabled={isPending || readOnly}
                    onAction={onAction}
                    patchSegment={(patch) => mut.upsertSegments([{ ...segment, ...patch }])}
                    withNote
                  />
                </div>
              </li>
            ))}
          </ul>
        </div>
      )}
      {supplierGroups.map((g) => {
        const sd = supplierDays(g.items);
        // Cuenta regresiva del proveedor: el vencimiento más próximo entre sus
        // ítems sin resolver.
        const nextDue = g.items.reduce<number | null>((min, it) => {
          if (orderItemResolved(it, arrivedByItem)) return min;
          const a = approvedById.get(it.approved_item_id);
          const due = orderItemDueDate(order, it, a?.lead_time_days_approved ?? null);
          if (due == null) return min;
          const d = daysUntil(due);
          return min == null || d < min ? d : min;
        }, null);
        return (
      <div key={g.label} className="rounded-input border border-line-2 bg-surface-2">
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-inset px-3 py-1.5">
          <span className="min-w-0 flex-1 truncate text-[11px] font-semibold text-fg" title={g.label}>{g.label}</span>
          <label className="flex items-center gap-1 text-[10px] text-muted">
            Plazo del proveedor
            <input
              value={supplierDayDrafts[g.label] ?? (sd.value != null ? String(sd.value) : '')}
              onChange={(e) => setSupplierDayDrafts((prev) => ({ ...prev, [g.label]: e.target.value }))}
              onBlur={() => commitSupplierDays(g.label, g.items)}
              onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
              inputMode="numeric"
              placeholder={sd.uniform ? '—' : 'varios'}
              disabled={readOnly}
              className={`${IN_S} w-14 text-right tabular-nums`}
              title="Días de entrega del proveedor — se aplica a todos sus ítems (el por-ítem queda para excepciones)"
            />
            días
          </label>
          {nextDue != null && (
            <span className={`inline-flex items-center gap-1 text-[10px] tabular-nums ${nextDue < 0 ? 'font-medium text-neg' : 'text-muted'}`}>
              <Clock className="h-3 w-3" strokeWidth={2} aria-hidden />
              {nextDue > 0 ? `faltan ${nextDue} día${nextDue !== 1 ? 's' : ''}`
                : nextDue === 0 ? 'vence hoy'
                : `vencido hace ${Math.abs(nextDue)} día${Math.abs(nextDue) !== 1 ? 's' : ''}`}
            </span>
          )}
        </div>
      <ul className="space-y-2 p-2">
        {g.items.map((it) => {
          const a = approvedById.get(it.approved_item_id);
          const got = arrivedByItem.get(it.id) ?? 0;
          const qty = Number(it.qty_ordered);
          const missing = Math.max(0, qty - got);
          const pct = qty > 0 ? Math.min(100, (got / qty) * 100) : 0;
          const itemArrivals = arrivalsByItem.get(it.id) ?? [];
          const editing = arrivalDraft?.itemId === it.id;
          const cancelled = !!it.cancelled_at;
          const resolvedFull = !cancelled && missing <= 1e-9;
          const due = orderItemDueDate(order, it, a?.lead_time_days_approved ?? null);
          const dLeft = due ? daysUntil(due) : null;
          return (
            <li key={it.id} className={`rounded-input border border-line bg-inset px-3 py-2 ${cancelled ? 'opacity-60' : ''}`}>
              <div className="flex items-center gap-2">
                <span className={`min-w-0 flex-1 truncate text-[11px] text-fg ${cancelled ? 'line-through' : ''}`} title={a?.designation_snapshot}>
                  {a?.designation_snapshot ?? '—'}
                </span>
                <span className="shrink-0 text-[10px] text-muted tabular-nums">
                  {fmtQty(got)} / {fmtQty(qty)}{a?.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''}
                </span>
              </div>
              {cancelled ? (
                <div className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px]">
                  <span className="inline-flex items-center gap-1 rounded-chip border border-line bg-raise px-1.5 py-0.5 text-[9px] font-medium text-muted">
                    <Ban className="h-3 w-3" strokeWidth={2} aria-hidden />
                    {it.cancel_kind === 'devuelto' ? 'Devuelto' : 'Cancelado'}
                  </span>
                  {it.cancel_refunded != null && (
                    <span className="text-faint" title={it.cancel_refunded
                      ? 'Hubo devolución del dinero: no suma al costo real'
                      : 'Sin devolución del dinero: la plata se gastó y sigue sumando al costo real'}>
                      {it.cancel_refunded ? 'dinero devuelto' : 'sin devolución del dinero'}
                    </span>
                  )}
                  {it.cancel_note && <span className="text-muted italic">{it.cancel_note}</span>}
                  {!readOnly && (
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => onAction(() => setOrderItemResolution(it.id, null), () => {
                        mut.patchOrderItem(it.id, { cancelled_at: null, cancel_kind: null, cancel_note: null, cancel_refunded: null });
                      })}
                      className="text-faint underline hover:text-fg"
                      title="Deshacer la resolución: el ítem vuelve a estar pendiente de entrega"
                    >
                      deshacer
                    </button>
                  )}
                </div>
              ) : (
                <>
                  <div className="mt-1 h-1 overflow-hidden rounded-full bg-bar-track">
                    <div className={`h-full ${pct >= 100 ? 'bg-pos' : 'bg-info'}`} style={{ width: `${pct}%` }} />
                  </div>
                  <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[10px]">
                    {/* Días de entrega editables (Enter/blur guarda) */}
                    <label className="flex items-center gap-1 text-muted">
                      Entrega
                      <input
                        value={dayDrafts[it.id] ?? ''}
                        onChange={(e) => setDayDrafts((prev) => ({ ...prev, [it.id]: e.target.value }))}
                        onBlur={() => commitDays(it)}
                        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                        inputMode="numeric"
                        placeholder={a?.lead_time_days_approved != null ? String(a.lead_time_days_approved) : '—'}
                        disabled={readOnly}
                        className={`${IN_S} w-14 text-right tabular-nums`}
                        title="Días de entrega (vacío = plazo del proveedor aprobado)"
                      />
                      días
                    </label>
                    {!resolvedFull && dLeft != null && (
                      <span className={`inline-flex items-center gap-1 tabular-nums ${dLeft < 0 ? 'font-medium text-neg' : 'text-muted'}`}>
                        <Clock className="h-3 w-3" strokeWidth={2} aria-hidden />
                        {dLeft > 0 ? `faltan ${dLeft} día${dLeft !== 1 ? 's' : ''}`
                          : dLeft === 0 ? 'vence hoy'
                          : `vencido hace ${Math.abs(dLeft)} día${Math.abs(dLeft) !== 1 ? 's' : ''}`}
                      </span>
                    )}
                    {resolvedFull && <span className="font-medium text-accent-ink">completo</span>}
                    {!readOnly && missing > 0 && !editing && (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => setArrivalDraft({
                          itemId: it.id,
                          qty: String(missing),
                          date: new Date().toISOString().slice(0, 10),
                        })}
                        className="inline-flex items-center gap-1 rounded border border-line bg-raise px-1.5 py-0.5 text-[9px] font-medium text-fg hover:brightness-110 transition-theme"
                        title="Registrar llegada (resta del pendiente; reversible)"
                      >
                        <Truck className="h-3 w-3" strokeWidth={2} aria-hidden />
                        Llegada
                      </button>
                    )}
                    {!readOnly && missing > 0 && !resolving && (
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => setResolving({ itemId: it.id, kind: 'cancelado', note: '', refunded: false })}
                        className="text-faint underline hover:text-neg"
                        title="Resolver sin entrega: cancelado o devuelto, con nota"
                      >
                        resolver sin entrega
                      </button>
                    )}
                  </div>
                  {editing && arrivalDraft && (
                    <div className="mt-1.5 flex flex-wrap items-center gap-1.5">
                      <input
                        value={arrivalDraft.qty}
                        onChange={(e) => setArrivalDraft({ ...arrivalDraft, qty: e.target.value })}
                        inputMode="decimal"
                        className={`${IN_S} w-20 text-right tabular-nums`}
                        aria-label="Cantidad llegada"
                      />
                      <input
                        type="date"
                        value={arrivalDraft.date}
                        onChange={(e) => setArrivalDraft({ ...arrivalDraft, date: e.target.value })}
                        className={`${IN_S} w-32`}
                        aria-label="Fecha de llegada"
                      />
                      <button
                        type="button"
                        disabled={isPending}
                        onClick={() => submitArrival(it)}
                        className="rounded-btn border border-cta-border bg-cta-bg px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110"
                      >
                        Confirmar
                      </button>
                      <button type="button" onClick={() => setArrivalDraft(null)} className="text-[10px] text-muted hover:text-fg">
                        Cancelar
                      </button>
                    </div>
                  )}
                  {resolving?.itemId === it.id && (
                    <div className="mt-1.5 space-y-1.5 rounded border border-warn bg-warn-soft px-2 py-1.5">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <select
                          value={resolving.kind}
                          onChange={(e) => setResolving({ ...resolving, kind: e.target.value as 'cancelado' | 'devuelto' })}
                          className={`${IN_S} w-28`}
                          aria-label="Motivo de la resolución"
                        >
                          <option value="cancelado">Cancelado</option>
                          <option value="devuelto">Devuelto</option>
                        </select>
                        <input
                          value={resolving.note}
                          onChange={(e) => setResolving({ ...resolving, note: e.target.value })}
                          placeholder="Nota (opcional)"
                          className={`${IN_S} min-w-0 flex-1`}
                        />
                      </div>
                      {/* T7 — UNA sola pregunta, dos opciones: ¿hubo devolución
                          del dinero? Define si el ítem sigue sumando al costo real. */}
                      <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-fg">
                        <span>¿Hubo devolución del dinero?</span>
                        <button
                          type="button"
                          onClick={() => setResolving({ ...resolving, refunded: true })}
                          className={`rounded-chip border px-1.5 py-0.5 text-[9px] font-medium transition-theme ${resolving.refunded ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-surface-2 text-muted hover:text-fg'}`}
                          title="La plata volvió: el ítem deja de sumar al costo real"
                        >
                          Sí — no suma al costo
                        </button>
                        <button
                          type="button"
                          onClick={() => setResolving({ ...resolving, refunded: false })}
                          className={`rounded-chip border px-1.5 py-0.5 text-[9px] font-medium transition-theme ${!resolving.refunded ? 'border-accent bg-accent-soft text-accent-ink' : 'border-line bg-surface-2 text-muted hover:text-fg'}`}
                          title="La plata se gastó (el material quedó): sigue sumando al costo real"
                        >
                          No — sigue sumando
                        </button>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          disabled={isPending}
                          onClick={submitResolution}
                          className="rounded bg-warn px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110"
                        >
                          Resolver
                        </button>
                        <button type="button" onClick={() => setResolving(null)} className="text-[10px] text-muted hover:text-fg">
                          Cancelar
                        </button>
                      </div>
                    </div>
                  )}
                  {itemArrivals.length > 0 && (
                    <ul className="mt-1 space-y-0.5">
                      {itemArrivals.map((arr) => (
                        <li key={arr.id} className="flex items-center gap-1.5 text-[10px] text-muted tabular-nums">
                          <Truck className="h-3 w-3 text-faint" strokeWidth={2} aria-hidden />
                          <span>{fmtQty(Number(arr.qty_arrived))}{a?.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''} · {fmtDateAr(arr.arrived_on)}</span>
                          {!readOnly && (
                            <button
                              type="button"
                              disabled={isPending}
                              onClick={() => onAction(() => deleteOrderArrival(arr.id), () => mut.removeArrival(arr.id))}
                              className="inline-flex items-center gap-0.5 text-faint hover:text-neg transition-theme"
                              title="Deshacer llegada (restituye el pendiente)"
                            >
                              <Undo2 className="h-3 w-3" strokeWidth={2} aria-hidden />
                              deshacer
                            </button>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </>
              )}
            </li>
          );
        })}
      </ul>
      </div>
        );
      })}
    </div>
  );
}

// ── LISTO — registro de cierre del pedido (sólo lectura) ────────────────────

function ListoPanel(props: {
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  stockReserves: StockReserve[];
}) {
  const { items, approvedById, arrivedByItem, stockReserves } = props;
  return (
    <div className="space-y-3">
      <p className="text-[11px] text-muted">
        Todos los ítems llegaron o fueron resueltos{stockReserves.length > 0 ? ' y el stock quedó reservado' : ''}. El registro queda acá; las
        correcciones (llegadas, precios, adjuntos, reserva) se hacen reabriendo las
        etapas anteriores desde el tablero (nodos ✓).
      </p>
      <ul className="space-y-1">
        {stockReserves.map(({ segment, designation, unit }) => (
          <li key={segment.id} className="flex items-center gap-2 rounded-input border border-line bg-inset px-2.5 py-1.5">
            <Package className="h-3.5 w-3.5 shrink-0 text-pos" strokeWidth={2} aria-hidden />
            <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={designation}>{designation || '—'}</span>
            <span className="shrink-0 max-w-52 truncate text-[10px] text-muted tabular-nums" title={segment.stock_reserve_note ?? undefined}>
              {fmtQty(Number(segment.qty_stock))}{unit ? ` ${unit}` : ''} de stock reservado
              {segment.stock_delivered_at ? ' · entregado' : ''}
              {segment.stock_reserve_note ? ` · ${segment.stock_reserve_note}` : ''}
            </span>
          </li>
        ))}
        {items.map((it) => {
          const a = approvedById.get(it.approved_item_id);
          const got = arrivedByItem.get(it.id) ?? 0;
          const cancelled = !!it.cancelled_at;
          return (
            <li key={it.id} className="flex items-center gap-2 rounded-input border border-line bg-inset px-2.5 py-1.5">
              {cancelled ? (
                <Ban className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-hidden />
              ) : (
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0 text-pos" strokeWidth={2} aria-hidden />
              )}
              <span className={`min-w-0 flex-1 truncate text-[11px] text-fg ${cancelled ? 'line-through' : ''}`} title={a?.designation_snapshot}>
                {a?.designation_snapshot ?? '—'}
              </span>
              {cancelled ? (
                <span
                  className="shrink-0 max-w-52 truncate text-[10px] text-muted"
                  title={[
                    it.cancel_refunded != null
                      ? (it.cancel_refunded ? 'Dinero devuelto — no suma al costo real' : 'Sin devolución del dinero — sigue sumando al costo real')
                      : null,
                    it.cancel_note,
                  ].filter(Boolean).join(' · ')}
                >
                  {it.cancel_kind === 'devuelto' ? 'Devuelto' : 'Cancelado'}
                  {it.cancel_refunded != null ? (it.cancel_refunded ? ' · dinero devuelto' : ' · sin devolución') : ''}
                  {it.cancel_note ? ` · ${it.cancel_note}` : ''}
                </span>
              ) : (
                <span className="shrink-0 text-[10px] text-muted tabular-nums">
                  {fmtQty(got)}{a?.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''} llegado{Number(got) !== 1 ? 's' : ''}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}


// ── F.3 — «Continuar sin factura»: confirmación en dos pasos, sin modal ─────
function SkipInvoiceControl({ order, isPending, onAction }: {
  order: OrderRow;
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [confirming, setConfirming] = useState(false);

  function skip() {
    setConfirming(false);
    onAction(
      () => setOrderInvoiceSkipped(order.id),
      () => mut.patchOrder(order.id, { invoice_skipped_at: new Date().toISOString() }),
    );
  }

  return confirming ? (
    <div className="flex flex-wrap items-center gap-2 rounded-md border border-warn bg-warn-soft px-3 py-1.5 text-[10px] text-warn">
      <span>No cargaste factura ni comprobante. ¿Continuar?</span>
      <button
        type="button"
        disabled={isPending}
        onClick={skip}
        className="rounded-btn bg-warn px-2 py-0.5 font-medium text-white transition-theme hover:brightness-110 disabled:opacity-50"
      >
        Sí, continuar
      </button>
      <button type="button" onClick={() => setConfirming(false)} className="text-muted hover:text-fg">
        Cancelar
      </button>
    </div>
  ) : (
    <button
      type="button"
      disabled={isPending}
      onClick={() => setConfirming(true)}
      className="text-[10px] text-faint underline underline-offset-2 transition-theme hover:text-fg"
      title="El pedido avanza a Envío sin comprobante; la factura sigue siendo lo esperado"
    >
      Continuar sin factura
    </button>
  );
}

'use client';

import { useMemo, useState, useRef, useContext } from 'react';
import {
  Truck, Paperclip, Trash2, Undo2, AlertTriangle, FileText, Printer,
} from 'lucide-react';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';
import type {
  CaseRow, ApprovalRow, ApprovedItemRow, OrderRow, OrderItemRow,
  OrderArrivalRow, OrderInvoiceRow,
} from './types';
import {
  deletePurchaseOrder,
  addOrderArrival, deleteOrderArrival, uploadOrderInvoice, deleteOrderInvoice,
  getOrderInvoiceUrl,
} from './actions';
import { fmt, CaseMutateContext, type RunAction } from './caseShared';
import {
  arrivedQtyByOrderItem, deriveOrderState, orderApprovedTotal,
  fmtOrderNumber, orderDisplayName, fmtDateAr, fmtQty, ORDER_STATE_STYLE,
} from './ordersShared';
import { useConfirmModal } from '@/components/ui/useConfirmModal';

// ── PESTAÑA 4: SEGUIMIENTO DE PEDIDOS (reestructura B2/B3) ──────────────────
// Los globos de pedido (patrón Solicitudes de Compras A), AGRUPADOS por la
// ORDEN de compra de la que salieron. Estados, llegadas parciales SIEMPRE
// reversibles y facturas por pedido: todo lo construido en la Tanda 2 (mig
// 061) se conserva acá. El pedido se nombra por su contenido (B4).

const IN_S = 'rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent';

export function TrackingStage(props: {
  purchaseCase: CaseRow;
  approvals: ApprovalRow[];
  approved: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  arrivals: OrderArrivalRow[];
  invoices: OrderInvoiceRow[];
  isPending: boolean;
  onAction: RunAction;
  printHeader: { projectName: string; projectClient: string | null; revisionLabel: string };
}) {
  const {
    purchaseCase, approvals, approved, orders, orderItems, arrivals, invoices,
    isPending, onAction, printHeader,
  } = props;
  const { confirm, confirmModal } = useConfirmModal();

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

  // Agrupar pedidos por su ORDEN de compra (B5 del prompt: sección "Orden 01"
  // con sus pedidos en carril; los legacy sin approval van a un grupo final).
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
    const out: { key: string; label: string; sub: string | null; orders: OrderRow[] }[] = [];
    for (const ap of approvals
      .filter((a) => a.status === 'approved')
      .sort((a, b) => (a.order_number ?? 0) - (b.order_number ?? 0))) {
      const list = byApproval.get(ap.id) ?? [];
      if (list.length === 0) continue;
      out.push({
        key: ap.id,
        label: `Orden ${ap.order_number != null ? String(ap.order_number).padStart(2, '0') : '—'}`,
        sub: ap.approved_at ? `aprobada ${fmtDateAr(ap.approved_at)}` : null,
        orders: list,
      });
    }
    if (legacy.length > 0) {
      out.push({ key: 'legacy', label: 'Sin orden asociada', sub: 'pedidos previos a la reestructura', orders: legacy });
    }
    return out;
  }, [orders, approvals]);

  if (orders.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-ui-body font-medium text-fg">Seguimiento de pedidos</p>
        <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
          Todavía no hay pedidos. Generalos desde la pestaña «3. Órdenes de compra»
          seleccionando ítems de una orden aprobada; acá se sigue su ciclo:
          creado → pagado → llegó → completado, con llegadas reversibles y facturas.
        </p>
      </div>
    );
  }

  return (
    <div className="space-y-5">
      {confirmModal}
      {groups.map((g) => (
        <section key={g.key}>
          <div className="mb-2 flex items-baseline gap-2">
            <h3 className="text-ui-base font-semibold text-fg">{g.label}</h3>
            {g.sub && <span className="text-[10px] text-faint">{g.sub}</span>}
            <span className="text-[10px] text-muted tabular-nums">
              {g.orders.length} pedido{g.orders.length !== 1 ? 's' : ''}
            </span>
          </div>
          <div className="grid gap-3 xl:grid-cols-2">
            {g.orders.map((o) => (
              <OrderCard
                key={o.id}
                order={o}
                items={itemsByOrder.get(o.id) ?? []}
                approvedById={approvedById}
                arrivedByItem={arrivedByItem}
                arrivalsByItem={arrivalsByItem}
                invoices={invoicesByOrder.get(o.id) ?? []}
                isPending={isPending}
                readOnly={readOnly}
                onAction={onAction}
                confirm={confirm}
                printHeader={printHeader}
              />
            ))}
          </div>
        </section>
      ))}
    </div>
  );
}

// ── Globo de pedido ─────────────────────────────────────────────────────────

function OrderCard(props: {
  order: OrderRow;
  items: OrderItemRow[];
  approvedById: Map<string, ApprovedItemRow>;
  arrivedByItem: Map<string, number>;
  arrivalsByItem: Map<string, OrderArrivalRow[]>;
  invoices: OrderInvoiceRow[];
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
  confirm: (opts: { title?: string; message: string; confirmLabel?: string; danger?: boolean }) => Promise<boolean>;
  printHeader: { projectName: string; projectClient: string | null; revisionLabel: string };
}) {
  const {
    order, items, approvedById, arrivedByItem, arrivalsByItem, invoices,
    isPending, readOnly, onAction, confirm, printHeader,
  } = props;
  const mut = useContext(CaseMutateContext);

  const state = deriveOrderState(items, arrivedByItem);
  const stateStyle = ORDER_STATE_STYLE[state];
  const approvedTotal = orderApprovedTotal(items, approvedById);
  const displayName = orderDisplayName(order, items, approvedById);
  // Alerta proveedor ≠ aprobado (legacy con supplier_name propio; el flujo
  // nuevo la hereda el "proveedor real" del pedido — D3, Tanda B3).
  const mismatch = items.filter((it) => {
    const a = approvedById.get(it.approved_item_id);
    if (!a || !order.supplier_name) return false;
    return (a.supplier_name_snapshot ?? '').trim().toLowerCase() !== order.supplier_name.trim().toLowerCase();
  }).length;

  const [arrivalDraft, setArrivalDraft] = useState<{ itemId: string; qty: string; date: string } | null>(null);
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const invoiceNumberRef = useRef<string>('');

  function submitArrival(it: OrderItemRow) {
    if (!arrivalDraft) return;
    const qty = parseFloat(arrivalDraft.qty.replace(',', '.'));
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

  function handleUpload(files: FileList | null) {
    if (!files || files.length === 0) return;
    const fd = new FormData();
    fd.set('orderId', order.id);
    if (invoiceNumberRef.current.trim()) fd.set('invoiceNumber', invoiceNumberRef.current.trim());
    for (const f of Array.from(files)) fd.append('files', f);
    setUploading(true);
    onAction(async () => {
      // try/finally: aunque la subida falle (red), el botón no queda colgado
      // en "Subiendo…" — runAction muestra el error inline y reconcilia.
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

  // PDF del PEDIDO (Tanda 4, opción a): documento imprimible para mandar al
  // proveedor o archivar. La columna "Llegado" sólo aparece si hubo llegadas.
  function handlePrintOrder() {
    const title = `${fmtOrderNumber(order)} — ${displayName}`;
    const hasArrivals = items.some((it) => (arrivedByItem.get(it.id) ?? 0) > 0);
    const realTotal = order.real_total_ars;
    const diff = realTotal != null ? realTotal - approvedTotal : null;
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
<td>${escapeHtml(a?.designation_snapshot ?? '—')}</td>
<td>${escapeHtml(a?.brand_snapshot ?? '')}</td>
<td>${escapeHtml(a?.supplier_name_snapshot ?? '—')}</td>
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
${realTotal != null ? `<p class="meta">Total real facturado: ${printMoney(realTotal)} (${diff != null && diff !== 0 ? (diff > 0 ? '+' : '−') + printMoney(Math.abs(diff)) + ' vs aprobado' : 'sin diferencia'})</p>` : ''}`;
    openPrintWindow(title, body);
  }

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden flex flex-col">
      {/* Header del globo */}
      <div className="px-4 py-2.5 bg-inset border-b border-line flex items-center gap-2 flex-wrap">
        <span className="text-ui-base font-semibold text-fg tabular-nums">{fmtOrderNumber(order)}</span>
        <span className="min-w-0 truncate text-ui-base text-fg" title={displayName}>{displayName}</span>
        <span className={`text-[9px] rounded px-1.5 py-0.5 border ${stateStyle.cls}`}>{stateStyle.label}</span>
        {mismatch > 0 && (
          <span
            className="inline-flex items-center gap-1 rounded-chip border border-warn bg-warn-soft px-1.5 py-0.5 text-[9px] font-medium text-warn"
            title="Este pedido va a un proveedor distinto del aprobado en la orden"
          >
            <AlertTriangle className="h-3 w-3" strokeWidth={2} aria-hidden />
            ≠ aprobado
          </span>
        )}
        <span className="ml-auto text-[10px] text-faint tabular-nums">{fmtDateAr(order.created_at)}</span>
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
            disabled={isPending}
            onClick={() => {
              void (async () => {
                const ok = await confirm({
                  title: `Eliminar ${fmtOrderNumber(order)}`,
                  message: 'Se elimina el pedido completo: sus ítems vuelven al pendiente de la orden y se quitan llegadas y facturas adjuntas.',
                  confirmLabel: 'Eliminar pedido',
                  danger: true,
                });
                if (!ok) return;
                onAction(() => deletePurchaseOrder(order.id), () => mut.removeOrder(order.id));
              })();
            }}
            className="text-faint hover:text-neg transition-theme"
            title="Eliminar pedido (los ítems vuelven al pendiente de la orden)"
          >
            <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          </button>
        )}
      </div>

      {/* Ítems + llegadas */}
      <ul className="divide-y divide-line">
        {items.map((it) => {
          const a = approvedById.get(it.approved_item_id);
          const got = arrivedByItem.get(it.id) ?? 0;
          const missing = Math.max(0, Number(it.qty_ordered) - got);
          const pct = Number(it.qty_ordered) > 0 ? Math.min(100, (got / Number(it.qty_ordered)) * 100) : 0;
          const itemArrivals = arrivalsByItem.get(it.id) ?? [];
          const editing = arrivalDraft?.itemId === it.id;
          return (
            <li key={it.id} className="px-4 py-2">
              <div className="flex items-center gap-2">
                <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={a?.designation_snapshot}>
                  {a?.designation_snapshot ?? '—'}
                </span>
                <span className="shrink-0 text-[10px] text-muted tabular-nums">
                  {fmtQty(got)} / {fmtQty(Number(it.qty_ordered))}
                  {a?.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''}
                </span>
                {!readOnly && missing > 0 && !editing && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => setArrivalDraft({
                      itemId: it.id,
                      qty: String(missing),
                      date: new Date().toISOString().slice(0, 10),
                    })}
                    className="shrink-0 inline-flex items-center gap-1 rounded border border-line bg-raise px-1.5 py-0.5 text-[9px] font-medium text-fg hover:brightness-110 transition-theme"
                    title="Registrar llegada (resta del pendiente; reversible)"
                  >
                    <Truck className="h-3 w-3" strokeWidth={2} aria-hidden />
                    Llegada
                  </button>
                )}
              </div>
              <div className="mt-1 h-1 rounded-full bg-bar-track overflow-hidden">
                <div className={`h-full ${pct >= 100 ? 'bg-pos' : 'bg-info'}`} style={{ width: `${pct}%` }} />
              </div>
              {editing && arrivalDraft && (
                <div className="mt-1.5 flex items-center gap-1.5 flex-wrap">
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
                    className="rounded-btn border border-cta-border bg-cta-bg hover:brightness-110 text-white text-[10px] font-medium px-2 py-0.5"
                  >
                    Confirmar
                  </button>
                  <button
                    type="button"
                    onClick={() => setArrivalDraft(null)}
                    className="text-[10px] text-muted hover:text-fg"
                  >
                    Cancelar
                  </button>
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
            </li>
          );
        })}
      </ul>

      {/* Footer: total aprobado + facturas + meta */}
      <div className="mt-auto px-4 py-2.5 bg-inset border-t border-line space-y-1.5">
        <div className="flex items-center gap-3 flex-wrap text-[10px] tabular-nums">
          <span className="text-muted">
            Aprobado: <strong className="text-fg">{fmt(approvedTotal)}</strong>
          </span>
          {order.expected_date && (
            <span className="text-faint">Esperada: {fmtDateAr(order.expected_date)}</span>
          )}
        </div>

        {order.notes && <p className="text-[10px] text-muted">{order.notes}</p>}

        <div className="flex items-center gap-1.5 flex-wrap">
          {invoices.map((inv) => (
            <span key={inv.id} className="inline-flex items-center gap-1 rounded-chip border border-line bg-raise px-1.5 py-0.5 text-[9px] text-fg">
              <FileText className="h-3 w-3 text-muted" strokeWidth={2} aria-hidden />
              <button
                type="button"
                onClick={() => openInvoice(inv)}
                className="hover:underline max-w-40 truncate"
                title={inv.invoice_number ? `Factura ${inv.invoice_number} — ${inv.file_name}` : inv.file_name}
              >
                {inv.invoice_number ? `Fact. ${inv.invoice_number}` : inv.file_name}
              </button>
              {!readOnly && (
                <button
                  type="button"
                  disabled={isPending}
                  onClick={() => onAction(() => deleteOrderInvoice(inv.id), () => mut.removeInvoice(inv.id))}
                  className="text-faint hover:text-neg"
                  title="Quitar factura"
                >
                  ✕
                </button>
              )}
            </span>
          ))}
          {!readOnly && (
            <>
              <input
                ref={fileRef}
                type="file"
                accept="image/png,image/jpeg,image/webp,application/pdf"
                multiple
                onChange={(e) => handleUpload(e.target.files)}
                className="hidden"
                aria-label="Adjuntar factura"
              />
              <input
                type="text"
                defaultValue=""
                onChange={(e) => { invoiceNumberRef.current = e.target.value; }}
                placeholder="Nº factura (opcional)"
                className={`${IN_S} w-32`}
              />
              <button
                type="button"
                disabled={isPending || uploading}
                onClick={() => fileRef.current?.click()}
                className="inline-flex items-center gap-1 rounded border border-line bg-raise px-1.5 py-0.5 text-[9px] font-medium text-fg hover:brightness-110 transition-theme disabled:opacity-50"
                title="Adjuntar factura (imagen o PDF, hasta 8 MB)"
              >
                <Paperclip className="h-3 w-3" strokeWidth={2} aria-hidden />
                {uploading ? 'Subiendo…' : 'Adjuntar factura'}
              </button>
            </>
          )}
        </div>
      </div>
    </div>
  );
}

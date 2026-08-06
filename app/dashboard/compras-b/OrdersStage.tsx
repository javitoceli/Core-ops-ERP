'use client';

import { useMemo, useState, useRef, useContext } from 'react';
import {
  Package, Truck, Paperclip, Trash2, Undo2, AlertTriangle, ChevronDown, ChevronRight, FileText,
  Printer,
} from 'lucide-react';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';
import type {
  CaseRow, SupplierLite, ApprovedItemRow, OrderRow, OrderItemRow,
  OrderArrivalRow, OrderInvoiceRow,
} from './types';
import {
  createPurchaseOrder, updateOrderMeta, deletePurchaseOrder,
  addOrderArrival, deleteOrderArrival, uploadOrderInvoice, deleteOrderInvoice,
  getOrderInvoiceUrl,
} from './actions';
import { fmt, CaseMutateContext, type RunAction } from './caseShared';
import {
  orderedQtyByApproved, arrivedQtyByOrderItem, pendingToOrder, deriveOrderState,
  orderApprovedTotal, fmtOrderNumber, fmtDateAr, fmtQty, ORDER_STATE_STYLE,
} from './ordersShared';
import { Button } from '@/components/ui/Button';
import { useConfirmModal } from '@/components/ui/useConfirmModal';

// ── ETAPA 3: ÓRDENES DE COMPRA (Tanda 2, mig 061) ───────────────────────────
// Sobre la planilla aprobada: se seleccionan ítems y cantidades (parciales o
// totales del pendiente) y se generan órdenes con patrón GLOBO (una card por
// orden). Las llegadas restan del pendiente y son SIEMPRE reversibles; las
// facturas se adjuntan POR ORDEN; los campos opcionales nunca bloquean. La
// diferencia aprobado vs real es SIMPLIFICADA a nivel orden (un total real
// opcional contra el total aprobado de la orden). Proveedor distinto al
// aprobado se permite pero queda señalizado (alerta consciente, como el
// reemplazo de marca).

const IN_S = 'rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent';

export function OrdersStage(props: {
  purchaseCase: CaseRow;
  approved: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  arrivals: OrderArrivalRow[];
  invoices: OrderInvoiceRow[];
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
  /** Encabezado del PDF de la orden (Tanda 4). */
  projectName: string;
  projectClient: string | null;
  revisionLabel: string;
}) {
  const {
    purchaseCase, approved, orders, orderItems, arrivals, invoices,
    suppliers, isPending, onAction, projectName, projectClient, revisionLabel,
  } = props;
  const mut = useContext(CaseMutateContext);
  const { confirm, confirmModal } = useConfirmModal();

  const isOperative = purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking';
  const readOnly = !isOperative;

  const approvedById = useMemo(() => new Map(approved.map((a) => [a.id, a])), [approved]);
  const ordered = useMemo(() => orderedQtyByApproved(orderItems), [orderItems]);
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

  // ── Selección para nueva orden ────────────────────────────────────────────
  const [selected, setSelected] = useState<Map<string, string>>(new Map()); // approvedId → qty string
  const [supplierPick, setSupplierPick] = useState<string>('');   // supplier id o '' (libre)
  const [supplierFree, setSupplierFree] = useState<string>('');
  const [expectedDate, setExpectedDate] = useState<string>('');
  const [orderNotes, setOrderNotes] = useState<string>('');

  const pendingRows = useMemo(() => {
    return approved
      .map((a) => ({ a, pending: pendingToOrder(a, ordered) }))
      .sort((x, y) => (y.pending * (y.a.net_price_ars_approved ?? 0)) - (x.pending * (x.a.net_price_ars_approved ?? 0)));
  }, [approved, ordered]);

  const groups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, { a: ApprovedItemRow; pending: number }[]>();
    for (const r of pendingRows) {
      const key = r.a.supplier_name_snapshot ?? '— sin proveedor';
      if (!map.has(key)) { order.push(key); map.set(key, []); }
      map.get(key)!.push(r);
    }
    return order.map((label) => ({ label, rows: map.get(label)! }));
  }, [pendingRows]);

  const selectedRows = useMemo(() => {
    const out: { a: ApprovedItemRow; qty: number }[] = [];
    for (const [id, qtyStr] of selected) {
      const a = approvedById.get(id);
      if (!a) continue;
      const qty = parseFloat(qtyStr.replace(',', '.'));
      if (Number.isFinite(qty) && qty > 0) out.push({ a, qty });
    }
    return out;
  }, [selected, approvedById]);

  const chosenSupplierName = supplierPick
    ? (suppliers.find((s) => s.id === supplierPick)?.name ?? '')
    : supplierFree.trim();
  // Alerta de proveedor distinto al aprobado — se permite, pero consciente.
  const mismatchCount = useMemo(() => {
    if (!chosenSupplierName) return 0;
    return selectedRows.filter((r) =>
      (r.a.supplier_name_snapshot ?? '').trim().toLowerCase() !== chosenSupplierName.trim().toLowerCase()
    ).length;
  }, [selectedRows, chosenSupplierName]);

  const selectionTotal = selectedRows.reduce((s, r) => s + r.qty * (r.a.net_price_ars_approved ?? 0), 0);

  function toggleRow(a: ApprovedItemRow, pending: number) {
    setSelected((prev) => {
      const next = new Map(prev);
      if (next.has(a.id)) next.delete(a.id);
      else next.set(a.id, String(pending));
      return next;
    });
    // Prellenar proveedor con el aprobado del primer ítem (editable).
    if (!supplierPick && !supplierFree && a.supplier_name_snapshot) {
      const match = suppliers.find((s) => s.name === a.supplier_name_snapshot);
      if (match) setSupplierPick(match.id);
      else setSupplierFree(a.supplier_name_snapshot);
    }
  }

  function handleCreateOrder() {
    if (selectedRows.length === 0) return;
    const tmpOrderId = `tmp-order-${Math.random().toString(36).slice(2)}`;
    const nextNumber = orders.reduce((m, o) => Math.max(m, o.order_number), 0) + 1;
    const tmpApprovalIds = new Set(selectedRows.map((r) => r.a.approval_id).filter(Boolean));
    const tmpOrder: OrderRow = {
      id: tmpOrderId,
      case_id: purchaseCase.id,
      order_number: nextNumber,
      approval_id: tmpApprovalIds.size === 1 ? Array.from(tmpApprovalIds)[0] : null,
      supplier_id: supplierPick || null,
      supplier_name: chosenSupplierName || null,
      expected_date: expectedDate || null,
      notes: orderNotes.trim() || null,
      real_total_ars: null,
      paid_at: null,
      real_supplier_id: null,
      real_supplier_name: null,
      created_at: new Date().toISOString(),
    };
    const tmpItems: OrderItemRow[] = selectedRows.map((r) => ({
      id: `tmp-oi-${r.a.id}`,
      order_id: tmpOrderId,
      approved_item_id: r.a.id,
      line_id: r.a.line_id,
      qty_ordered: r.qty,
      real_unit_price_ars: null,
    }));
    onAction(() => createPurchaseOrder({
      caseId: purchaseCase.id,
      supplierId: supplierPick || null,
      supplierName: chosenSupplierName || undefined,
      expectedDate: expectedDate || null,
      notes: orderNotes || undefined,
      items: selectedRows.map((r) => ({ approvedItemId: r.a.id, lineId: r.a.line_id, qty: r.qty })),
    }), () => {
      mut.addOrder(tmpOrder, tmpItems);
      if (purchaseCase.status === 'strategy_approved') {
        mut.patchCase(purchaseCase.id, { status: 'tracking' });
      }
    });
    setSelected(new Map());
    setSupplierPick(''); setSupplierFree('');
    setExpectedDate(''); setOrderNotes('');
  }

  if (!isOperative && orders.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-ui-body font-medium text-fg">Órdenes de compra</p>
        <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
          Las órdenes se generan sobre la planilla aprobada. Aprobá la estrategia
          (pestaña Estrategia → OK de Gerencia) y volvé acá para ordenar por proveedor,
          registrar llegadas y adjuntar facturas.
        </p>
      </div>
    );
  }

  const totalPending = pendingRows.reduce((s, r) => s + r.pending * (r.a.net_price_ars_approved ?? 0), 0);
  const allOrdered = pendingRows.every((r) => r.pending <= 0);

  return (
    <div className="space-y-4">
      {confirmModal}

      {/* ── Pendiente de ordenar ──────────────────────────────────────────── */}
      {!readOnly && (
        <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
          <div className="flex items-baseline justify-between px-4 py-2 bg-inset border-b border-line">
            <h3 className="text-ui-base font-semibold text-fg flex items-center gap-1.5">
              <Package className="h-4 w-4 text-muted" strokeWidth={2} aria-hidden />
              Pendiente de ordenar
            </h3>
            {allOrdered ? (
              <span className="text-ui-sm text-accent-ink">Todo ordenado</span>
            ) : (
              <span className="text-ui-sm text-muted tabular-nums">{fmt(totalPending)} sin ordenar</span>
            )}
          </div>

          {!allOrdered && (
            <div className="divide-y divide-line">
              {groups.map((g) => (
                <PendingGroup
                  key={g.label}
                  label={g.label}
                  rows={g.rows}
                  selected={selected}
                  onToggle={toggleRow}
                  onQty={(id, v) => setSelected((prev) => new Map(prev).set(id, v))}
                />
              ))}
            </div>
          )}

          {/* Barra de creación */}
          {selectedRows.length > 0 && (
            <div className="px-4 py-2.5 bg-inset border-t border-line flex flex-wrap items-center gap-2">
              <span className="text-ui-sm text-fg font-medium tabular-nums">
                {selectedRows.length} ítem{selectedRows.length !== 1 ? 's' : ''} · {fmt(selectionTotal)}
              </span>
              <select
                value={supplierPick}
                onChange={(e) => setSupplierPick(e.target.value)}
                className={`${IN_S} w-44`}
                aria-label="Proveedor de la orden"
              >
                <option value="">— proveedor libre —</option>
                {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
              </select>
              {!supplierPick && (
                <input
                  value={supplierFree}
                  onChange={(e) => setSupplierFree(e.target.value)}
                  placeholder="Proveedor (texto libre)"
                  className={`${IN_S} w-40`}
                />
              )}
              <input
                type="date"
                value={expectedDate}
                onChange={(e) => setExpectedDate(e.target.value)}
                title="Fecha esperada (opcional)"
                className={`${IN_S} w-32`}
              />
              <input
                value={orderNotes}
                onChange={(e) => setOrderNotes(e.target.value)}
                placeholder="Notas (opcional)"
                className={`${IN_S} flex-1 min-w-32`}
              />
              {mismatchCount > 0 && (
                <span
                  className="inline-flex items-center gap-1 rounded-chip border border-warn bg-warn-soft px-2 py-0.5 text-ui-label font-medium text-warn"
                  title="La orden va a un proveedor distinto del aprobado en la estrategia — se permite, pero queda señalizado"
                >
                  <AlertTriangle className="h-3 w-3" strokeWidth={2} aria-hidden />
                  Proveedor ≠ aprobado ({mismatchCount})
                </span>
              )}
              <Button
                variant="primary"
                size="sm"
                disabled={isPending || selectedRows.length === 0}
                onClick={handleCreateOrder}
              >
                Crear orden
              </Button>
            </div>
          )}
        </div>
      )}

      {/* ── Globos de órdenes ─────────────────────────────────────────────── */}
      {orders.length === 0 ? (
        <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
          Sin órdenes todavía — seleccioná ítems pendientes y creá la primera.
        </p>
      ) : (
        <div className="grid gap-3 xl:grid-cols-2">
          {orders.slice().sort((a, b) => a.order_number - b.order_number).map((o) => (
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
              printHeader={{ projectName, projectClient, revisionLabel }}
            />
          ))}
        </div>
      )}
    </div>
  );
}

// ── Grupo del pendiente (por proveedor aprobado) ────────────────────────────

function PendingGroup(props: {
  label: string;
  rows: { a: ApprovedItemRow; pending: number }[];
  selected: Map<string, string>;
  onToggle: (a: ApprovedItemRow, pending: number) => void;
  onQty: (approvedId: string, v: string) => void;
}) {
  const { label, rows, selected, onToggle, onQty } = props;
  const [open, setOpen] = useState(true);
  const withPending = rows.filter((r) => r.pending > 0);
  const done = withPending.length === 0;

  return (
    <div>
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full flex items-center justify-between gap-2 px-4 py-1.5 hover:bg-row-hover transition-theme"
      >
        <span className="flex items-center gap-1.5 min-w-0">
          {open
            ? <ChevronDown className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-hidden />
            : <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-hidden />}
          <span className="truncate text-[11px] font-semibold text-fg">{label}</span>
        </span>
        <span className="shrink-0 text-[10px] text-muted tabular-nums">
          {done ? 'completo' : `${withPending.length} pendiente${withPending.length !== 1 ? 's' : ''}`}
        </span>
      </button>
      {open && !done && (
        <ul className="pb-1.5">
          {withPending.map(({ a, pending }) => {
            const isSel = selected.has(a.id);
            return (
              <li key={a.id} className="flex items-center gap-2 px-4 py-1 hover:bg-row-hover">
                <input
                  type="checkbox"
                  checked={isSel}
                  onChange={() => onToggle(a, pending)}
                  className="h-3.5 w-3.5 shrink-0 cursor-pointer"
                  aria-label={`Incluir ${a.designation_snapshot}`}
                />
                <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={a.designation_snapshot}>
                  {a.designation_snapshot}
                  {a.category_name_snapshot && (
                    <span className="ml-1.5 text-[10px] text-faint">{a.category_name_snapshot}</span>
                  )}
                </span>
                <span className="shrink-0 text-[10px] text-muted tabular-nums">
                  pend. {fmtQty(pending)}{a.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''}
                </span>
                {isSel && (
                  <input
                    value={selected.get(a.id) ?? ''}
                    onChange={(e) => onQty(a.id, e.target.value)}
                    inputMode="decimal"
                    className={`${IN_S} w-20 text-right tabular-nums`}
                    aria-label="Cantidad a ordenar"
                  />
                )}
                <span className="shrink-0 w-24 text-right text-[10px] text-faint tabular-nums">
                  {fmt((a.net_price_ars_approved ?? 0) * pending)}
                </span>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

// ── Globo de orden ──────────────────────────────────────────────────────────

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
  const mismatch = items.filter((it) => {
    const a = approvedById.get(it.approved_item_id);
    if (!a || !order.supplier_name) return false;
    return (a.supplier_name_snapshot ?? '').trim().toLowerCase() !== order.supplier_name.trim().toLowerCase();
  }).length;

  const [arrivalDraft, setArrivalDraft] = useState<{ itemId: string; qty: string; date: string } | null>(null);
  const [realDraft, setRealDraft] = useState<string | null>(null); // null = sin editar
  const [uploading, setUploading] = useState(false);
  const fileRef = useRef<HTMLInputElement>(null);
  const invoiceNumberRef = useRef<string>('');

  const realTotal = order.real_total_ars;
  const diff = realTotal != null ? realTotal - approvedTotal : null;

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

  // PDF de la orden (Tanda 4, opción a): documento imprimible para mandar al
  // proveedor o archivar. La columna "Llegado" sólo aparece si hubo llegadas.
  function handlePrintOrder() {
    const title = `Orden de compra ${fmtOrderNumber(order)} — ${order.supplier_name ?? 'sin proveedor'}`;
    const hasArrivals = items.some((it) => (arrivedByItem.get(it.id) ?? 0) > 0);
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${escapeHtml(printHeader.projectName)}${printHeader.projectClient ? ' · ' + escapeHtml(printHeader.projectClient) : ''} · ${escapeHtml(printHeader.revisionLabel)}</p>
<p class="meta">Emitida: ${printDate(order.created_at)}${order.expected_date ? ` · Entrega esperada: ${printDate(order.expected_date)}` : ''}</p>
${order.notes ? `<p class="meta">Notas: ${escapeHtml(order.notes)}</p>` : ''}
<table>
<thead><tr>
<th>Designación</th><th>Marca</th><th class="num">Cant.</th><th>Un.</th>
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
<td class="num">${printQty(Number(it.qty_ordered))}</td>
<td>${escapeHtml(a?.unit_symbol_snapshot ?? '')}</td>
<td class="num">${printMoney(unit)}</td>
<td class="num">${printMoney(unit * Number(it.qty_ordered))}</td>${hasArrivals ? `<td class="num">${printQty(got)}</td>` : ''}
</tr>`;
}).join('')}
<tr class="total">
<td colspan="5">Total</td>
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
        <span className="min-w-0 truncate text-ui-base text-fg">{order.supplier_name ?? '— sin proveedor'}</span>
        <span className={`text-[9px] rounded px-1.5 py-0.5 border ${stateStyle.cls}`}>{stateStyle.label}</span>
        {mismatch > 0 && (
          <span
            className="inline-flex items-center gap-1 rounded-chip border border-warn bg-warn-soft px-1.5 py-0.5 text-[9px] font-medium text-warn"
            title="Esta orden va a un proveedor distinto del aprobado en la estrategia"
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
          title="Imprimir / guardar como PDF esta orden"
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
                  message: 'Se elimina la orden completa: sus ítems vuelven al pendiente y se quitan llegadas y facturas adjuntas.',
                  confirmLabel: 'Eliminar orden',
                  danger: true,
                });
                if (!ok) return;
                onAction(() => deletePurchaseOrder(order.id), () => mut.removeOrder(order.id));
              })();
            }}
            className="text-faint hover:text-neg transition-theme"
            title="Eliminar orden (los ítems vuelven al pendiente)"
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

      {/* Footer: totales + diferencia + facturas + meta */}
      <div className="mt-auto px-4 py-2.5 bg-inset border-t border-line space-y-1.5">
        <div className="flex items-center gap-3 flex-wrap text-[10px] tabular-nums">
          <span className="text-muted">
            Aprobado: <strong className="text-fg">{fmt(approvedTotal)}</strong>
          </span>
          {realDraft == null ? (
            <span className="inline-flex items-center gap-1.5">
              <span className="text-muted">
                Real: {realTotal != null
                  ? <strong className="text-fg">{fmt(realTotal)}</strong>
                  : <span className="text-faint italic">sin cargar</span>}
              </span>
              {!readOnly && (
                <button
                  type="button"
                  onClick={() => setRealDraft(realTotal != null ? String(realTotal) : '')}
                  className="text-[10px] text-faint hover:text-fg underline"
                  title="Total real facturado de la orden (opcional) — diferencia vs aprobado simplificada"
                >
                  {realTotal != null ? 'editar' : 'cargar'}
                </button>
              )}
            </span>
          ) : (
            <span className="inline-flex items-center gap-1.5">
              <input
                value={realDraft}
                onChange={(e) => setRealDraft(e.target.value)}
                inputMode="decimal"
                placeholder="total real $"
                className={`${IN_S} w-28 text-right tabular-nums`}
                aria-label="Total real facturado"
              />
              <button
                type="button"
                disabled={isPending}
                onClick={() => {
                  const v = realDraft.trim() === '' ? null : parseFloat(realDraft.replace(',', '.'));
                  const val = v != null && Number.isFinite(v) ? v : null;
                  onAction(() => updateOrderMeta(order.id, { realTotalArs: val }),
                    () => mut.patchOrder(order.id, { real_total_ars: val }));
                  setRealDraft(null);
                }}
                className="rounded-btn border border-cta-border bg-cta-bg hover:brightness-110 text-white text-[10px] font-medium px-2 py-0.5"
              >
                Guardar
              </button>
              <button type="button" onClick={() => setRealDraft(null)} className="text-[10px] text-muted hover:text-fg">
                Cancelar
              </button>
            </span>
          )}
          {diff != null && (
            <span className={diff > 0 ? 'text-neg font-medium' : diff < 0 ? 'text-accent-ink font-medium' : 'text-muted'}>
              {diff === 0 ? 'sin diferencia' : `${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))} vs aprobado`}
            </span>
          )}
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

'use client';

import { useMemo, useState, useContext, useEffect } from 'react';
import {
  ChevronDown, ChevronRight, Printer, Package, Hourglass,
} from 'lucide-react';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';
import type {
  CaseRow, ApprovalRow, ApprovedItemRow, OrderRow, OrderItemRow,
} from './types';
import { generatePurchaseOrders } from './actions';
import { fmt, CaseMutateContext, type RunAction } from './caseShared';
import {
  orderedQtyByApproved, pendingToOrder, fmtApprovalNumber, approvedItemTotal,
  fmtDateAr, fmtQty,
} from './ordersShared';
import { Button } from '@/components/ui/Button';

// ── PASO 4: ÓRDENES DE COMPRA (punto 10) ────────────────────────────────────
// Las órdenes de la solicitud: la que está EN REVISIÓN de Gerencia (franja) y
// las APROBADAS como bloques colapsables. SIN edición de cantidades (regla
// maestra, punto 1) y SIN selección ítem por ítem: los pedidos se generan
// automáticamente — «Generar pedidos por proveedor» (uno por proveedor, la
// acción principal) o un pedido único con todos juntos. Se conserva el filtro
// por categoría y por proveedor para LEER la orden. El seguimiento vive en el
// paso 5.

const IN_S = 'rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent';

type ViewKey = 'categoria' | 'proveedor';

export function OrdersListStage(props: {
  purchaseCase: CaseRow;
  approvals: ApprovalRow[];
  approvedActive: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  isPending: boolean;
  onAction: RunAction;
  /** B8 — orden a abrir/enfocar cuando se navega desde el rail en cascada. */
  focusApprovalId: string | null;
  printHeader: { projectName: string; projectClient: string | null; revisionLabel: string };
}) {
  const {
    purchaseCase, approvals, approvedActive, orders, orderItems,
    isPending, onAction, focusApprovalId, printHeader,
  } = props;

  const readOnly = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';
  const ordered = useMemo(() => orderedQtyByApproved(orderItems), [orderItems]);

  const approvedOrders = useMemo(
    () => approvals
      .filter((a) => a.status === 'approved')
      .sort((a, b) => (a.order_number ?? 0) - (b.order_number ?? 0)),
    [approvals],
  );
  const reviewApproval = useMemo(
    () => approvals.find((a) => a.status === 'review') ?? null,
    [approvals],
  );
  const itemsByApproval = useMemo(() => {
    const m = new Map<string, ApprovedItemRow[]>();
    for (const a of approvedActive) {
      if (!a.approval_id) continue;
      if (!m.has(a.approval_id)) m.set(a.approval_id, []);
      m.get(a.approval_id)!.push(a);
    }
    return m;
  }, [approvedActive]);

  return (
    <div className="space-y-3">
      {reviewApproval && <ReviewStrip approval={reviewApproval} />}
      {approvedOrders.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-10 text-center">
          <p className="text-ui-body font-medium text-fg">Órdenes de compra</p>
          <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
            Acá aparecen las órdenes aprobadas por Gerencia. El paquete se arma
            y se envía desde «3. Estrategia»; con la orden aprobada, generá los
            pedidos desde esta pestaña.
          </p>
        </div>
      ) : (
        approvedOrders.map((ap) => (
          <OrderBlock
            key={ap.id}
            approval={ap}
            items={itemsByApproval.get(ap.id) ?? []}
            ordered={ordered}
            purchaseCase={purchaseCase}
            orders={orders}
            isPending={isPending}
            readOnly={readOnly}
            onAction={onAction}
            focused={focusApprovalId === ap.id}
            printHeader={printHeader}
          />
        ))
      )}
    </div>
  );
}

// Franja informativa de la orden EN REVISIÓN (sin acciones acá).
function ReviewStrip({ approval }: { approval: ApprovalRow }) {
  return (
    <div className="flex items-center gap-2 rounded-lg border border-info bg-info-soft px-4 py-2 text-[11px] text-info">
      <Hourglass className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
      <span>
        Hay una <strong>orden en revisión de Gerencia</strong> (solicitada el {fmtDateAr(approval.requested_at)}).
        Cuando se apruebe aparece acá como bloque y sus líneas quedan congeladas.
      </span>
    </div>
  );
}

// ── Bloque colapsable de una ORDEN aprobada ─────────────────────────────────

function OrderBlock(props: {
  approval: ApprovalRow;
  items: ApprovedItemRow[];
  ordered: Map<string, number>;
  purchaseCase: CaseRow;
  orders: OrderRow[];
  isPending: boolean;
  readOnly: boolean;
  onAction: RunAction;
  /** B8 — true cuando el rail navegó a esta orden: se abre el bloque. */
  focused: boolean;
  printHeader: { projectName: string; projectClient: string | null; revisionLabel: string };
}) {
  const { approval, items, ordered, purchaseCase, orders, isPending, readOnly, onAction, focused, printHeader } = props;
  const mut = useContext(CaseMutateContext);

  const rows = useMemo(
    () => items
      .map((a) => ({ a, pending: pendingToOrder(a, ordered) }))
      .sort((x, y) => approvedItemTotal(y.a) - approvedItemTotal(x.a)),
    [items, ordered],
  );
  const totalFrozen = rows.reduce((s, r) => s + approvedItemTotal(r.a), 0);
  const pendingTotal = rows.reduce((s, r) => s + (r.a.net_price_ars_approved ?? 0) * r.pending, 0);
  const orderedTotal = totalFrozen - pendingTotal;
  const hasPending = rows.some((r) => r.pending > 0);

  const [open, setOpen] = useState(hasPending);
  // B8 — navegar desde el rail abre el bloque de la orden clickeada.
  useEffect(() => { if (focused) setOpen(true); }, [focused]);
  const [view, setView] = useState<ViewKey>('categoria');
  const [expectedDate, setExpectedDate] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const label = fmtApprovalNumber(approval.order_number);

  // Filtro de lectura: por categoría (default) o por proveedor aprobado.
  const groups = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, { a: ApprovedItemRow; pending: number }[]>();
    for (const r of rows) {
      const key = view === 'categoria'
        ? (r.a.category_name_snapshot ?? '— sin categoría')
        : (r.a.supplier_name_snapshot ?? '— sin proveedor');
      if (!map.has(key)) { order.push(key); map.set(key, []); }
      map.get(key)!.push(r);
    }
    return order.map((g) => ({ label: g, rows: map.get(g)! }));
  }, [rows, view]);

  // Punto 10 — pendiente agrupado por proveedor: alimenta los dos botones.
  const pendingBySupplier = useMemo(() => {
    const m = new Map<string, { a: ApprovedItemRow; pending: number }[]>();
    for (const r of rows) {
      if (r.pending <= 0) continue;
      const key = r.a.supplier_name_snapshot ?? '— sin proveedor';
      if (!m.has(key)) m.set(key, []);
      m.get(key)!.push(r);
    }
    return m;
  }, [rows]);
  const pendingRows = useMemo(() => rows.filter((r) => r.pending > 0), [rows]);

  function tmpOrderId() { return `tmp-order-${Math.random().toString(36).slice(2)}`; }
  function buildTmp(groupRows: { a: ApprovedItemRow; pending: number }[], orderNumber: number): { order: OrderRow; items: OrderItemRow[] } {
    const id = tmpOrderId();
    return {
      order: {
        id,
        case_id: purchaseCase.id,
        order_number: orderNumber,
        approval_id: approval.id,
        supplier_id: null,
        supplier_name: null,          // B4: el pedido se nombra por su contenido
        expected_date: expectedDate || null,
        notes: orderNotes.trim() || null,
        real_total_ars: null,
        paid_at: null,
        real_supplier_id: null,
        real_supplier_name: null,
        created_at: new Date().toISOString(),
      },
      items: groupRows.map((r) => ({
        id: `tmp-oi-${id}-${r.a.id}`,
        order_id: id,
        approved_item_id: r.a.id,
        line_id: r.a.line_id,
        segment_id: r.a.segment_id ?? null,
        qty_ordered: r.pending,
        real_unit_price_ars: null,
        real_supplier_name: null,
        reprice_reason: null,
        reprice_reason_text: null,
        delivery_days: null,
        cancelled_at: null,
        cancel_kind: null,
        cancel_note: null,
        cancel_refunded: null,
      })),
    };
  }

  function handleGenerate(mode: 'por_proveedor' | 'unico') {
    if (pendingRows.length === 0) return;
    const nextNumber = orders.reduce((m, o) => Math.max(m, o.order_number), 0) + 1;
    onAction(() => generatePurchaseOrders({
      caseId: purchaseCase.id,
      approvalId: approval.id,
      mode,
      expectedDate: expectedDate || null,
      notes: orderNotes || undefined,
    }), () => {
      if (mode === 'unico') {
        const t = buildTmp(pendingRows, nextNumber);
        mut.addOrder(t.order, t.items);
      } else {
        let n = nextNumber;
        for (const groupRows of pendingBySupplier.values()) {
          const t = buildTmp(groupRows, n);
          mut.addOrder(t.order, t.items);
          n++;
        }
      }
      if (purchaseCase.status === 'strategy_approved') {
        mut.patchCase(purchaseCase.id, { status: 'tracking' });
      }
    });
    setExpectedDate('');
    setOrderNotes('');
  }

  // D6 — PDF de la ORDEN como documento de aprobación: fecha, ítems congelados,
  // cantidades aprobadas, precios unitarios congelados, total y dólar del momento.
  function handlePrintApproval() {
    const title = `Orden de compra ${approval.order_number != null ? String(approval.order_number).padStart(2, '0') : ''} — ${printHeader.projectName}`;
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${printHeader.projectClient ? escapeHtml(printHeader.projectClient) + ' · ' : ''}${escapeHtml(printHeader.revisionLabel)} · Solicitud ${String(purchaseCase.request_number ?? 1).padStart(2, '0')}</p>
<p class="meta">Aprobada: ${approval.approved_at ? printDate(approval.approved_at) : '—'}${approval.usd_rate_at_approval != null ? ` · Dólar del momento: $ ${approval.usd_rate_at_approval.toLocaleString('es-AR')}` : ''}</p>
<table>
<thead><tr>
<th>Designación</th><th>Marca</th><th>Proveedor</th><th class="num">Cant. aprobada</th><th>Un.</th>
<th class="num">Precio unit. congelado (ARS)</th><th class="num">Subtotal (ARS)</th>
</tr></thead>
<tbody>
${rows.map(({ a }) => `<tr>
<td>${escapeHtml(a.designation_snapshot)}</td>
<td>${escapeHtml(a.brand_snapshot ?? '')}</td>
<td>${escapeHtml(a.supplier_name_snapshot ?? '—')}</td>
<td class="num">${printQty(a.quantity_approved ?? 0)}</td>
<td>${escapeHtml(a.unit_symbol_snapshot ?? '')}</td>
<td class="num">${printMoney(a.net_price_ars_approved ?? 0)}</td>
<td class="num">${printMoney((a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0))}</td>
</tr>`).join('')}
<tr class="total">
<td colspan="6">Total congelado</td>
<td class="num">${printMoney(totalFrozen)}</td>
</tr>
</tbody>
</table>`;
    openPrintWindow(title, body);
  }

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      {/* Encabezado del bloque */}
      <div className="flex items-center gap-2 px-4 py-2.5 bg-inset border-b border-line flex-wrap">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left hover:opacity-80 transition-theme"
        >
          {open
            ? <ChevronDown className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
            : <ChevronRight className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />}
          <span className="text-ui-base font-semibold text-fg tabular-nums">{label}</span>
          <span className="text-[10px] text-muted tabular-nums">
            {approval.approved_at ? fmtDateAr(approval.approved_at) : '—'}
          </span>
          <span className="text-[11px] font-medium text-fg tabular-nums">{fmt(totalFrozen)}</span>
          {approval.usd_rate_at_approval != null && (
            <span className="text-[10px] text-faint tabular-nums" title="Dólar del momento de la aprobación (congelado)">
              · dólar ${approval.usd_rate_at_approval.toLocaleString('es-AR')}
            </span>
          )}
          {/* Estado de ejecución: cuánto ya se pidió / resta */}
          {hasPending ? (
            <span className="text-[10px] text-muted tabular-nums">
              · pedido {fmt(orderedTotal)} · <span className="font-medium text-warn">restan {fmt(pendingTotal)}</span>
            </span>
          ) : (
            <span className="text-[10px] font-medium text-accent-ink">· todo pedido</span>
          )}
        </button>
        <button
          type="button"
          onClick={handlePrintApproval}
          className="shrink-0 text-faint hover:text-fg transition-theme"
          title="Imprimir / guardar como PDF el documento de aprobación de esta orden"
        >
          <Printer className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </button>
      </div>

      {open && (
        <>
          {/* Selector de vista (lectura) */}
          <div className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-line">
            <span className="text-[10px] text-faint">
              Cada ítem se pide por su pendiente completo (lo aprobado se compra
              completo; para comprar menos, anulá la orden y rearmá el tramo en
              «1. Solicitud»).
            </span>
            <div className="flex items-center gap-1 rounded border border-line overflow-hidden shrink-0">
              {([['categoria', 'Por categoría'], ['proveedor', 'Por proveedor']] as [ViewKey, string][]).map(([k, lbl]) => (
                <button
                  key={k}
                  type="button"
                  onClick={() => setView(k)}
                  aria-pressed={view === k}
                  className={[
                    'text-ui-label font-medium px-2 py-0.5 transition-theme',
                    view === k ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:text-fg',
                  ].join(' ')}
                >
                  {lbl}
                </button>
              ))}
            </div>
          </div>

          {/* Rótulos de columna (12.b — numeración por grupo) */}
          <div className="flex items-center gap-2 border-b border-line bg-inset px-4 py-1 text-[9px] uppercase tracking-label text-faint">
            <span className="w-6 shrink-0 text-right">#</span>
            <span className="min-w-0 flex-1">Ítem</span>
            <span className="w-24 shrink-0 text-right">Cant. aprob.</span>
            <span className="w-24 shrink-0 text-right">Restan</span>
            <span className="w-24 shrink-0 text-right">P. unitario</span>
            <span className="w-24 shrink-0 text-right">Total aprob.</span>
          </div>

          {/* Grupos + ítems (sólo lectura) */}
          <div className="divide-y divide-line">
            {groups.map((g) => {
              const groupPendingTotal = g.rows.reduce((s, r) => s + r.pending * (r.a.net_price_ars_approved ?? 0), 0);
              return (
                <div key={g.label}>
                  <div className="flex items-center gap-2 border-y border-line bg-inset px-4 py-2">
                    <span className="min-w-0 flex-1 truncate text-ui-label font-semibold uppercase tracking-label text-muted" title={g.label}>
                      {g.label}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted tabular-nums">
                      {g.rows.length} ítem{g.rows.length !== 1 ? 's' : ''}
                      {groupPendingTotal > 0 && <> · restan {fmt(groupPendingTotal)}</>}
                    </span>
                  </div>
                  <ul>
                    {g.rows.map(({ a, pending }, idx) => {
                      const done = pending <= 0;
                      return (
                        <li key={a.id} className={`flex items-center gap-2 px-4 py-1 ${done ? 'opacity-55' : 'hover:bg-row-hover'}`}>
                          <span className="w-6 shrink-0 text-right text-[10px] tabular-nums text-faint">
                            {String(idx + 1).padStart(2, '0')}
                          </span>
                          <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={a.designation_snapshot}>
                            {a.designation_snapshot}
                            {a.brand_snapshot && <span className="ml-1.5 text-[10px] text-muted">{a.brand_snapshot}</span>}
                            <span className="ml-1.5 text-[10px] text-faint">
                              {view === 'categoria' ? (a.supplier_name_snapshot ?? '—') : (a.category_name_snapshot ?? '—')}
                            </span>
                          </span>
                          <span className="w-24 shrink-0 text-right text-[10px] text-muted tabular-nums" title="Cantidad aprobada en la orden">
                            {fmtQty(a.quantity_approved ?? 0)}{a.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''}
                          </span>
                          <span className={`w-24 shrink-0 text-right text-[10px] tabular-nums ${done ? 'text-accent-ink' : 'text-warn'}`} title="Pendiente de pedir (aprobado − ya pedido)">
                            {done ? 'completo' : fmtQty(pending)}
                          </span>
                          <span className="w-24 shrink-0 text-right text-[10px] text-fg tabular-nums" title="Precio unitario aprobado (congelado)">
                            {fmt(a.net_price_ars_approved ?? 0)}
                          </span>
                          <span className="w-24 shrink-0 text-right text-[10px] text-faint tabular-nums" title="Total aprobado del ítem (P. unitario × cant. aprobada)">
                            {fmt(approvedItemTotal(a))}
                          </span>
                        </li>
                      );
                    })}
                  </ul>
                </div>
              );
            })}
          </div>

          {/* Punto 10 — generación automática: por proveedor (principal) o
              pedido único. Sin selección ítem por ítem. */}
          {hasPending && !readOnly && (
            <div className="px-4 py-2.5 bg-inset border-t border-line flex flex-wrap items-center gap-2">
              <Package className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
              <span className="text-ui-sm text-fg font-medium tabular-nums">
                {pendingRows.length} ítem{pendingRows.length !== 1 ? 's' : ''} pendiente{pendingRows.length !== 1 ? 's' : ''} · {fmt(pendingTotal)}
              </span>
              <span className="text-[10px] text-muted tabular-nums">
                {pendingBySupplier.size} proveedor{pendingBySupplier.size !== 1 ? 'es' : ''}
              </span>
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
              <Button
                variant="primary"
                size="sm"
                disabled={isPending || pendingRows.length === 0}
                onClick={() => handleGenerate('por_proveedor')}
                title={`Crea ${pendingBySupplier.size} pedido${pendingBySupplier.size !== 1 ? 's' : ''}, uno por cada proveedor con pendiente`}
              >
                Generar pedidos por proveedor{pendingBySupplier.size > 1 ? ` (${pendingBySupplier.size})` : ''}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isPending || pendingRows.length === 0}
                onClick={() => handleGenerate('unico')}
                title="Crea un solo pedido con todos los proveedores juntos"
              >
                Pedido único
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

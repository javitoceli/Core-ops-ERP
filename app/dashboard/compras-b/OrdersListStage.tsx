'use client';

import { useMemo, useState, useContext, useEffect } from 'react';
import {
  ChevronDown, ChevronRight, Printer, Package, Hourglass,
} from 'lucide-react';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';
import type {
  CaseRow, ApprovalRow, ApprovedItemRow, OrderRow, OrderItemRow,
} from './types';
import { createPurchaseOrder, requestOrderApproval } from './actions';
import { fmt, pctStr, CaseMutateContext, type RunAction } from './caseShared';
import {
  orderedQtyByApproved, pendingToOrder, fmtApprovalNumber, approvedItemTotal,
  fmtDateAr, fmtQty,
} from './ordersShared';
import {
  fmtMonthAr, indexCodeMeta, coefficientComputed, coefficientStatusLabel,
  type IndexCoefficient,
} from '@/lib/priceIndex';
import { Button } from '@/components/ui/Button';

// ── PESTAÑA 3: REVISIÓN Y ARMADO DEL PAQUETE + ÓRDENES (T6) ────────────────
// Arriba, EL PAQUETE: los tramos listos para enviar a Gerencia (proveedor
// elegido, o enteramente de stock), con caja y valor de stock separados, la
// referencia indexada contra la que se comparó y el resultado agregado. Se
// puede sacar un tramo del paquete (sigue en cotización, sin perder nada) y
// enviar. Es una vista de VERIFICACIÓN: las cantidades se corrigen en el tramo.
// Debajo, las ÓRDENES aprobadas como bloques colapsables para GENERAR PEDIDOS.
// B.1 — sin repartición post-aprobación: lo aprobado se compra completo (se
// eligen los ítems del pedido, nunca cantidades). El seguimiento (llegadas,
// facturas, pagos) vive intacto en la pestaña 4.

const IN_S = 'rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent';

type ViewKey = 'categoria' | 'proveedor';

/** Fila del PAQUETE a enviar (un tramo listo). La arma CasePanel con los
 *  mismos derivados de la planilla (§7: una sola vara). */
export type PackageRow = {
  segmentId: string;
  designation: string;
  unitSymbol: string | null;
  qtyStock: number;
  qtyBuy: number;
  /** Proveedor elegido (null = tramo enteramente de stock sin cotizar). */
  supplierName: string | null;
  /** Neto efectivo del elegido (null = sin proveedor). */
  unitPrice: number | null;
  /** Valor unitario que gobierna el stock (proveedor o referencia). */
  stockUnitValue: number | null;
  /** true = el stock se valoriza a la referencia indexada (sin proveedor). */
  stockByReference: boolean;
  refUnitIndexed: number | null;
  inheritedPending: boolean;
};

export function OrdersListStage(props: {
  purchaseCase: CaseRow;
  approvals: ApprovalRow[];
  approvedActive: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  /** T6.C — el paquete a enviar (tramos listos), armado por CasePanel. */
  packageRows: PackageRow[];
  /** Coeficiente vigente completo (código, meses, estado) para la leyenda. */
  liveCoefInfo: IndexCoefficient;
  globalUsdRate: number | null;
  isPending: boolean;
  onAction: RunAction;
  /** B8 — orden a abrir/enfocar cuando se navega desde el rail en cascada. */
  focusApprovalId: string | null;
  printHeader: { projectName: string; projectClient: string | null; revisionLabel: string };
}) {
  const {
    purchaseCase, approvals, approvedActive, orders, orderItems,
    packageRows, liveCoefInfo, globalUsdRate,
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
  // C.4 — feedback de Gerencia integrado (mecánica existente de la devolución):
  // el comentario de la última orden devuelta se muestra junto al paquete
  // hasta que se re-envíe. Los hilos de consulta viven en sus vistas propias.
  const lastReturned = useMemo(() => {
    if (reviewApproval) return null;
    const returned = approvals.filter((a) => a.status === 'returned');
    return returned.length > 0 ? returned[returned.length - 1] : null;
  }, [approvals, reviewApproval]);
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
      {!readOnly && (
        <PackageReviewPanel
          purchaseCase={purchaseCase}
          rows={packageRows}
          liveCoefInfo={liveCoefInfo}
          globalUsdRate={globalUsdRate}
          hasPendingReview={!!reviewApproval}
          lastReturnedComment={lastReturned?.return_comment ?? null}
          isPending={isPending}
          onAction={onAction}
        />
      )}
      {reviewApproval && <ReviewStrip approval={reviewApproval} />}
      {approvedOrders.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-10 text-center">
          <p className="text-ui-body font-medium text-fg">Órdenes de compra</p>
          <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
            Acá aparecen las órdenes aprobadas por Gerencia. Revisá el paquete de
            arriba, envialo a aprobación y, con la orden aprobada, generá los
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

// ── EL PAQUETE — revisión previa al envío a Gerencia (T6.C) ─────────────────
// Resumen legible de un vistazo: qué se pide, a quién, cuánto sale de caja y
// si le gana o no a la referencia. NO es una segunda planilla: sin edición de
// cantidades (se corrigen en el tramo) ni de cotizaciones.

function PackageReviewPanel({ purchaseCase, rows, liveCoefInfo, globalUsdRate, hasPendingReview, lastReturnedComment, isPending, onAction }: {
  purchaseCase: CaseRow;
  rows: PackageRow[];
  liveCoefInfo: IndexCoefficient;
  globalUsdRate: number | null;
  hasPendingReview: boolean;
  lastReturnedComment: string | null;
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  // C.2 — "sacar del paquete" es local: el tramo sigue en cotización con todo
  // su trabajo; sólo queda fuera de ESTE envío. Reincorporable en la misma vista.
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  const included = useMemo(() => rows.filter((r) => !excluded.has(r.segmentId)), [rows, excluded]);

  const agg = useMemo(() => {
    let caja = 0; let stockVal = 0; let valor = 0; let ref = 0;
    let inheritedCount = 0; let stockByProv = 0; let stockByRef = 0;
    for (const r of included) {
      const qtyTotal = r.qtyStock + r.qtyBuy;
      if (r.unitPrice != null) caja += r.qtyBuy * r.unitPrice;
      if (r.qtyStock > 1e-9 && r.stockUnitValue != null) {
        stockVal += r.qtyStock * r.stockUnitValue;
        if (r.stockByReference) stockByRef++; else stockByProv++;
      }
      // Valor del tramo (T5): total × unitario que lo gobierna. Un tramo de
      // stock sin proveedor vale exactamente su referencia (aporte neutro al Δ).
      valor += qtyTotal * (r.unitPrice ?? r.stockUnitValue ?? r.refUnitIndexed ?? 0);
      ref += qtyTotal * (r.refUnitIndexed ?? 0);
      if (r.inheritedPending) inheritedCount++;
    }
    const diff = valor - ref;
    return {
      caja, stockVal, diff,
      diffPct: ref > 0 ? (diff / ref) * 100 : 0,
      inheritedCount, stockByProv, stockByRef,
      hasStock: stockVal > 0 || stockByRef > 0 || stockByProv > 0,
    };
  }, [included]);

  function toggle(segmentId: string) {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(segmentId)) next.delete(segmentId);
      else next.add(segmentId);
      return next;
    });
  }

  function handleSend() {
    const ids = included.map((r) => r.segmentId);
    if (ids.length === 0) return;
    const tmpId = `tmp-approval-${Math.random().toString(36).slice(2)}`;
    onAction(() => requestOrderApproval(purchaseCase.id, ids, globalUsdRate), () => {
      mut.addApproval({
        id: tmpId, case_id: purchaseCase.id, order_number: null, status: 'review',
        requested_at: new Date().toISOString(), approved_at: null,
        usd_rate_at_approval: null, return_comment: null, annul_reason: null,
        created_at: new Date().toISOString(),
      }, ids);
    });
    setExcluded(new Set());
  }

  const sendBlocked = hasPendingReview
    ? 'Ya hay una orden en revisión de Gerencia — esperá su resolución'
    : agg.inheritedCount > 0
      ? `Hay precios heredados sin validar en ${agg.inheritedCount} tramo${agg.inheritedCount !== 1 ? 's' : ''} — confirmalos, reescribilos o eliminá esas líneas`
      : included.length === 0
        ? 'El paquete está vacío'
        : null;

  const meta = indexCodeMeta(liveCoefInfo.code);
  const coefLegend = coefficientComputed(liveCoefInfo)
    ? `${meta.label} · coef ×${liveCoefInfo.coefficient.toLocaleString('es-AR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} · base ${fmtMonthAr(liveCoefInfo.baseMonth)}`
    : `${meta.label} · ${coefficientStatusLabel(liveCoefInfo)}`;

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-line bg-inset px-4 py-2.5">
        <span className="text-ui-base font-semibold text-fg">Paquete a enviar a Gerencia</span>
        <span className="text-[10px] text-muted tabular-nums">
          {included.length} tramo{included.length !== 1 ? 's' : ''}
          {excluded.size > 0 && ` · ${excluded.size} fuera`}
        </span>
        <span className="text-[10px] text-faint" title="Referencia contra la que se compara el paquete (vigente de la solicitud)">
          Comparado contra referencia indexada — {coefLegend}
        </span>
        <div className="ml-auto">
          <Button
            variant="primary"
            size="sm"
            disabled={isPending || !!sendBlocked}
            onClick={handleSend}
            title={sendBlocked ?? `Envía estos ${included.length} tramos a aprobación de Gerencia`}
          >
            Enviar a aprobación
          </Button>
        </div>
      </div>

      {lastReturnedComment && (
        <div className="border-b border-line bg-warn-soft px-4 py-1.5 text-[10px] text-warn">
          <strong>Orden devuelta por Gerencia:</strong> {lastReturnedComment}
          <span className="ml-1.5">— corregí y volvé a enviar.</span>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="px-4 py-5 text-[11px] text-faint italic">
          Sin tramos listos para enviar — elegí proveedor en la planilla (o abrí un tramo de stock).
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse min-w-[860px]">
              <thead className="bg-inset text-[9px] uppercase tracking-wider text-faint">
                <tr>
                  <th className="text-left px-4 py-1.5 font-semibold">Ítem</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Cantidad</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Proveedor</th>
                  <th className="text-right px-2 py-1.5 font-semibold">P. unitario</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Caja</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Valor ref.</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Δ</th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const out = excluded.has(r.segmentId);
                  const qtyTotal = r.qtyStock + r.qtyBuy;
                  const unitVal = r.unitPrice ?? r.stockUnitValue ?? r.refUnitIndexed;
                  const cajaRow = r.unitPrice != null ? r.qtyBuy * r.unitPrice : 0;
                  const refRow = qtyTotal * (r.refUnitIndexed ?? 0);
                  const valorRow = qtyTotal * (unitVal ?? 0);
                  const diffRow = valorRow - refRow;
                  const neutral = refRow <= 0 || Math.abs(diffRow) < refRow * 0.001;
                  return (
                    <tr key={r.segmentId} className={`border-t border-line ${out ? 'opacity-55' : 'hover:bg-row-hover'}`}>
                      <td className="px-4 py-1.5">
                        <div className="max-w-[280px] truncate text-fg" title={r.designation}>{r.designation}</div>
                        {r.inheritedPending && (
                          <div className="text-[9px] text-warn">precios heredados sin validar</div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
                        {fmtQty(qtyTotal)}{r.unitSymbol ? ` ${r.unitSymbol}` : ''}
                        {r.qtyStock > 1e-9 && (
                          <div className="text-[9px] text-muted">
                            {r.qtyBuy > 1e-9 ? `${fmtQty(r.qtyStock)} stock · ${fmtQty(r.qtyBuy)} compra` : 'todo stock'}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {r.supplierName
                          ? <span className="text-fg">{r.supplierName}</span>
                          : <span className="text-faint italic" title="Tramo enteramente de stock sin cotizar: se valoriza a la referencia vigente indexada">a referencia indexada</span>}
                      </td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${r.supplierName ? 'text-fg' : 'text-faint italic'}`}>
                        {unitVal != null ? fmt(unitVal) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-fg">{fmt(cajaRow)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-muted italic">{fmt(refRow)}</td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${neutral ? 'text-faint' : diffRow < 0 ? 'text-accent-ink' : 'text-neg'}`}>
                        {neutral ? '—' : `${diffRow < 0 ? '−' : '+'}${fmt(Math.abs(diffRow))}`}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggle(r.segmentId)}
                          className={`text-[10px] underline underline-offset-2 ${out ? 'text-accent-ink hover:brightness-110' : 'text-faint hover:text-neg'}`}
                          title={out
                            ? 'Volver a incluir el tramo en este envío'
                            : 'Sacar el tramo de este envío — sigue en cotización con todo su trabajo'}
                        >
                          {out ? 'Reincorporar' : 'Quitar'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totales: caja y stock APARTE, nunca sumados (T5) + resultado agregado */}
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-line bg-inset px-4 py-2">
            <span className="text-[12px] text-fg">
              Monto a caja del paquete: <strong className="tabular-nums">{fmt(agg.caja)}</strong>
            </span>
            {agg.hasStock && (
              <span
                className="text-[11px] text-muted"
                title="El stock declarado no sale de caja: su valor se muestra aparte y no se suma al monto a autorizar"
              >
                Valor de stock (no sale de caja): <span className="tabular-nums">{fmt(agg.stockVal)}</span>
                <span className="ml-1 text-faint">
                  {agg.stockByRef > 0 && agg.stockByProv > 0
                    ? '(proveedor y referencia)'
                    : agg.stockByRef > 0 ? '(a referencia indexada)' : '(a precio de proveedor)'}
                </span>
              </span>
            )}
            <span className={`text-[11px] tabular-nums ${Math.abs(agg.diff) < 1 ? 'text-faint' : agg.diff < 0 ? 'text-accent-ink' : 'text-neg'}`}>
              {Math.abs(agg.diff) < 1
                ? 'igual a la referencia'
                : `${agg.diff < 0 ? 'mejora' : 'sobrecosto'} de ${fmt(Math.abs(agg.diff))} (${pctStr(Math.abs(agg.diffPct))}) vs referencia`}
            </span>
          </div>
        </>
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
  // B.1 (T6) — se eligen QUÉ ítems van al pedido, nunca cantidades: cada ítem
  // va por su pendiente completo (lo aprobado se compra completo).
  const [selected, setSelected] = useState<Set<string>>(new Set()); // approvedId
  const [expectedDate, setExpectedDate] = useState('');
  const [orderNotes, setOrderNotes] = useState('');

  const label = fmtApprovalNumber(approval.order_number);

  // Grupos según la vista: por categoría (default) o por proveedor aprobado.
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

  const selectedRows = useMemo(() => {
    const pendingById = new Map(rows.map((r) => [r.a.id, r.pending]));
    const byId = new Map(items.map((a) => [a.id, a]));
    const out: { a: ApprovedItemRow; qty: number }[] = [];
    for (const id of selected) {
      const a = byId.get(id);
      if (!a) continue;
      const qty = pendingById.get(id) ?? 0;
      if (qty > 0) out.push({ a, qty });
    }
    return out;
  }, [selected, items, rows]);
  const selectionTotal = selectedRows.reduce((s, r) => s + r.qty * (r.a.net_price_ars_approved ?? 0), 0);
  const selectionSuppliers = useMemo(() => {
    const names = new Set(selectedRows.map((r) => r.a.supplier_name_snapshot ?? '—'));
    return Array.from(names);
  }, [selectedRows]);

  function toggleItem(a: ApprovedItemRow) {
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(a.id)) next.delete(a.id);
      else next.add(a.id);
      return next;
    });
  }

  // Selección por GRUPO: marcar selecciona todo su contenido (deseleccionable
  // individualmente); desmarcar limpia el grupo.
  function toggleGroup(groupRows: { a: ApprovedItemRow; pending: number }[], allSelected: boolean) {
    setSelected((prev) => {
      const next = new Set(prev);
      for (const r of groupRows) {
        if (r.pending <= 0) continue;
        if (allSelected) next.delete(r.a.id);
        else next.add(r.a.id);
      }
      return next;
    });
  }

  function handleCreatePedido() {
    if (selectedRows.length === 0) return;
    const tmpOrderId = `tmp-order-${Math.random().toString(36).slice(2)}`;
    const nextNumber = orders.reduce((m, o) => Math.max(m, o.order_number), 0) + 1;
    const tmpOrder: OrderRow = {
      id: tmpOrderId,
      case_id: purchaseCase.id,
      order_number: nextNumber,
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
    };
    const tmpItems: OrderItemRow[] = selectedRows.map((r) => ({
      id: `tmp-oi-${r.a.id}`,
      order_id: tmpOrderId,
      approved_item_id: r.a.id,
      line_id: r.a.line_id,
      segment_id: r.a.segment_id ?? null,
      qty_ordered: r.qty,
      real_unit_price_ars: null,
      real_supplier_name: null,
      reprice_reason: null,
      reprice_reason_text: null,
      delivery_days: null,
      cancelled_at: null,
      cancel_kind: null,
      cancel_note: null,
      cancel_refunded: null,
    }));
    // B.1 — el server calcula la cantidad (pendiente completo); el optimista
    // usa el mismo pendiente derivado localmente.
    onAction(() => createPurchaseOrder({
      caseId: purchaseCase.id,
      expectedDate: expectedDate || null,
      notes: orderNotes || undefined,
      items: selectedRows.map((r) => ({ approvedItemId: r.a.id, lineId: r.a.line_id })),
    }), () => {
      mut.addOrder(tmpOrder, tmpItems);
      if (purchaseCase.status === 'strategy_approved') {
        mut.patchCase(purchaseCase.id, { status: 'tracking' });
      }
    });
    setSelected(new Set());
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
          {/* Selector de vista */}
          <div className="flex items-center justify-between gap-2 px-4 py-1.5 border-b border-line">
            <span className="text-[10px] text-faint">
              Seleccioná ítems (o un grupo entero) y generá el pedido — cada ítem
              va por su pendiente completo (lo aprobado se compra completo; para
              comprar menos, anulá la orden y rearmá el tramo).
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

          {/* C4 — rótulos de columna de la planilla. B.1: sin columna "A pedir"
              — el pedido siempre toma el pendiente completo. */}
          <div className="flex items-center gap-2 border-b border-line bg-inset px-4 py-1 text-[9px] uppercase tracking-label text-faint">
            <span className="w-3.5 shrink-0" aria-hidden />
            <span className="min-w-0 flex-1">Ítem</span>
            <span className="w-24 shrink-0 text-right">Cant. aprob.</span>
            <span className="w-24 shrink-0 text-right">Restan</span>
            <span className="w-24 shrink-0 text-right">P. unitario</span>
            <span className="w-24 shrink-0 text-right">Total aprob.</span>
          </div>

          {/* Grupos + ítems */}
          <div className="divide-y divide-line">
            {groups.map((g) => {
              const selectable = g.rows.filter((r) => r.pending > 0);
              const allSelected = selectable.length > 0 && selectable.every((r) => selected.has(r.a.id));
              const groupPendingTotal = g.rows.reduce((s, r) => s + r.pending * (r.a.net_price_ars_approved ?? 0), 0);
              return (
                <div key={g.label}>
                  {/* C4 — encabezado de grupo claramente diferenciado de las
                      filas: fondo propio, tipografía de header y separadores. */}
                  <div className="flex items-center gap-2 border-y border-line bg-inset px-4 py-2">
                    <input
                      type="checkbox"
                      checked={allSelected}
                      disabled={readOnly || selectable.length === 0}
                      onChange={() => toggleGroup(g.rows, allSelected)}
                      className="h-3.5 w-3.5 shrink-0 cursor-pointer"
                      aria-label={`Seleccionar todo ${g.label}`}
                      title={selectable.length === 0 ? 'Sin pendiente en este grupo' : allSelected ? 'Quitar el grupo de la selección' : 'Seleccionar todo el grupo (deseleccionable por ítem)'}
                    />
                    <span className="min-w-0 flex-1 truncate text-ui-label font-semibold uppercase tracking-label text-muted" title={g.label}>
                      {g.label}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted tabular-nums">
                      {g.rows.length} ítem{g.rows.length !== 1 ? 's' : ''}
                      {groupPendingTotal > 0 && <> · restan {fmt(groupPendingTotal)}</>}
                    </span>
                  </div>
                  <ul>
                    {g.rows.map(({ a, pending }) => {
                      const isSel = selected.has(a.id);
                      const done = pending <= 0;
                      return (
                        <li key={a.id} className={`flex items-center gap-2 px-4 py-1 ${done ? 'opacity-55' : 'hover:bg-row-hover'}`}>
                          <input
                            type="checkbox"
                            checked={isSel}
                            disabled={readOnly || done}
                            onChange={() => toggleItem(a)}
                            className="h-3.5 w-3.5 shrink-0 cursor-pointer"
                            aria-label={`Incluir ${a.designation_snapshot}`}
                            title="Incluir el ítem en el pedido (va por su pendiente completo)"
                          />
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
                          {/* C4 — precio unitario aprobado (congelado) */}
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

          {/* Barra de generación del pedido (B4: sin pregunta de proveedor) */}
          {selectedRows.length > 0 && !readOnly && (
            <div className="px-4 py-2.5 bg-inset border-t border-line flex flex-wrap items-center gap-2">
              <Package className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
              <span className="text-ui-sm text-fg font-medium tabular-nums">
                {selectedRows.length} ítem{selectedRows.length !== 1 ? 's' : ''} · {fmt(selectionTotal)}
              </span>
              <span className="text-[10px] text-muted truncate max-w-64" title={selectionSuppliers.join(' · ')}>
                {selectionSuppliers.length === 1
                  ? selectionSuppliers[0]
                  : `Proveedores varios (${selectionSuppliers.length})`}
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
                disabled={isPending || selectedRows.length === 0}
                onClick={handleCreatePedido}
              >
                Generar pedido
              </Button>
            </div>
          )}
        </>
      )}
    </div>
  );
}

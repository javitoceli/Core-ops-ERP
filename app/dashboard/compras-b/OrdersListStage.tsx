'use client';

import { useMemo, useState, useContext, useEffect } from 'react';
import {
  ChevronDown, ChevronRight, Printer, Hourglass, CheckCircle2, Undo2, ShieldCheck,
  RotateCcw, Trash2,
} from 'lucide-react';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';
import type {
  CaseRow, ApprovalRow, ApprovedItemRow, OrderRow, OrderItemRow,
} from './types';
import { generatePurchaseOrders, approveOrder, annulOrder, deleteReturnedApproval } from './actions';
import { fmt, CaseMutateContext, type RunAction } from './caseShared';
import {
  orderedQtyByApproved, pendingToOrder, fmtApprovalNumber, approvedItemTotal,
  fmtDateAr, fmtQty,
} from './ordersShared';
import { Button } from '@/components/ui/Button';
import { useConfirmModal } from '@/components/ui/useConfirmModal';
import AnchoredPopover from '@/components/ui/AnchoredPopover';

// ── PASO 4: ÓRDENES DE COMPRA — SIMPLIFICADO (F) ────────────────────────────
// Esta pantalla ADMINISTRA CÓMO SE AGRUPAN LOS PEDIDOS de una orden aprobada,
// y nada más. Todo lo que era residuo del modelo viejo salió (F.1): la barra
// de "solicitar aprobación / autorización urgente" (el envío vive en «3.
// Estrategia»), las columnas CANT. APROB. / RESTAN (la repartición parcial ya
// no existe: un ítem se pide por su pendiente completo), y la barra inferior
// con contadores, fecha esperada y notas.
//
// Queda: encabezado por orden (número · fecha · monto · dólar de referencia),
// el listado de ítems SÓLO LECTURA agrupado por categoría o por proveedor, dos
// acciones de generación de pedidos y la impresión de la orden.
//
// F.2 — TODAS las órdenes arrancan CONTRAÍDAS (la pantalla se lee como índice).
// F.3 — el estado de la orden se distingue de un vistazo (aprobada / en
//        revisión / devuelta) y una orden EN REVISIÓN puede aprobarse desde
//        acá con AUTORIZACIÓN DIRECTA, que ofrece registrar el respaldo.
// Mig 080 — pueden convivir N órdenes EN ESPERA: se apilan arriba de las
//        aprobadas, en orden de envío, y se distinguen por fecha y monto (el
//        número recién se asigna al aprobar); cada una con su contenido y su
//        autorización directa.
// F.4 — el Nº de orden es PERMANENTE: una orden anulada conserva su número, no
//        se reutiliza y las siguientes continúan desde el último emitido (la
//        secuencia queda con huecos, y eso es correcto: un ítem que estuvo en
//        la orden 07 estuvo en la orden 07 para siempre). Garantizado en
//        `approveOrder` (el próximo número sale del máximo emitido del caso,
//        incluyendo las anuladas).

type ViewKey = 'categoria' | 'proveedor';

/** F.3 — catálogo de estado de la ORDEN en esta pantalla (una señal por
 *  estado, alineada al catálogo del área: revisión = celeste `info`, aprobada
 *  = acento, devuelta = ámbar `warn`). */
const ORDER_STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  review:   { label: 'En revisión de Gerencia', cls: 'border-info bg-info-soft text-info' },
  approved: { label: 'Aprobada',                cls: 'border-accent bg-accent-soft text-accent-ink' },
  returned: { label: 'Devuelta',                cls: 'border-warn bg-warn-soft text-warn' },
};

const AUTH_CHANNELS: { key: string; label: string }[] = [
  { key: 'mail', label: 'Mail' },
  { key: 'whatsapp', label: 'WhatsApp' },
  { key: 'llamada', label: 'Llamada' },
  { key: 'otro', label: 'Otro' },
];

/** G.1 — un ítem del contenido de una orden EN ESPERA (derivado en vivo de
 *  sus tramos congelados; lo arma CasePanel). */
export type ReviewItem = {
  designation: string; unit: string | null; qty: number;
  supplier: string | null; unitPrice: number | null; total: number;
};

export function OrdersListStage(props: {
  purchaseCase: CaseRow;
  approvals: ApprovalRow[];
  approvedActive: ApprovedItemRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  /** G.1 / mig 080-081 — contenido de cada orden EN ESPERA y de cada DEVUELTA
   *  (con qué se había enviado), por id de orden. */
  sentItemsByApproval: Map<string, ReviewItem[]>;
  /** G.3 — retomar una orden devuelta: tildes + selección + ir a Estrategia. */
  onRetomar: (approvalId: string) => void;
  isPending: boolean;
  onAction: RunAction;
  /** B8 — orden a abrir/enfocar cuando se navega desde el rail en cascada. */
  focusApprovalId: string | null;
  globalUsdRate: number | null;
  printHeader: { projectName: string; projectClient: string | null; revisionLabel: string };
}) {
  const {
    purchaseCase, approvals, approvedActive, orders, orderItems, sentItemsByApproval,
    onRetomar, isPending, onAction, focusApprovalId, globalUsdRate, printHeader,
  } = props;
  const mut = useContext(CaseMutateContext);
  const { confirm, confirmModal } = useConfirmModal();

  const readOnly = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';
  const ordered = useMemo(() => orderedQtyByApproved(orderItems), [orderItems]);

  const approvedOrders = useMemo(
    () => approvals
      .filter((a) => a.status === 'approved')
      .sort((a, b) => (a.order_number ?? 0) - (b.order_number ?? 0)),
    [approvals],
  );
  // Mig 080 — todas las órdenes en espera, en orden de envío (la más antigua
  // arriba: es la que Gerencia debería resolver primero).
  const reviewApprovals = useMemo(
    () => approvals
      .filter((a) => a.status === 'review')
      .sort((a, b) => a.requested_at.localeCompare(b.requested_at)),
    [approvals],
  );
  // G.3 — TODAS las devueltas quedan visibles como registro de qué fue
  // rechazado, hasta que se eliminen manualmente.
  const returnedApprovals = useMemo(
    () => approvals
      .filter((a) => a.status === 'returned')
      .sort((a, b) => b.requested_at.localeCompare(a.requested_at)),
    [approvals],
  );

  // G.3 / mig 081 — eliminar el registro de una devuelta. Si todavía retenía
  // sus ítems, eliminarla los LIBERA a la mesa de trabajo; si ya se retomó,
  // están ahí desde entonces. En los dos casos se pierde el comentario.
  function handleDeleteReturned(a: ApprovalRow) {
    void (async () => {
      const ok = await confirm({
        title: 'Eliminar orden devuelta',
        message: a.resumed_at
          ? 'Se elimina el registro y con él el comentario de Gerencia. Los ítems ya están en la mesa de trabajo desde que la retomaste: no se tocan.'
          : 'Se elimina el registro y con él el comentario de Gerencia. Sus ítems se liberan a la mesa de trabajo, sin la elección con la que se habían enviado.',
        confirmLabel: 'Eliminar registro',
        danger: true,
      });
      if (!ok) return;
      onAction(() => deleteReturnedApproval(a.id), () => mut.removeApproval(a.id));
    })();
  }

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
      {confirmModal}
      {reviewApprovals.map((a) => (
        <ReviewBlock
          key={a.id}
          approval={a}
          items={sentItemsByApproval.get(a.id) ?? []}
          isPending={isPending}
          readOnly={readOnly}
          globalUsdRate={globalUsdRate}
          onAction={onAction}
        />
      ))}

      {/* G.3 / mig 081 — órdenes DEVUELTAS: mientras no se retoman RETIENEN sus
          ítems (no están disponibles en los pasos 2 y 3). El bloque muestra con
          qué se había enviado y ofrece las dos únicas vías de liberación:
          retomar (una sola vez) o eliminar el registro. */}
      {returnedApprovals.map((a) => (
        <ReturnedBlock
          key={a.id}
          approval={a}
          items={sentItemsByApproval.get(a.id) ?? []}
          isPending={isPending}
          readOnly={readOnly}
          onRetomar={() => onRetomar(a.id)}
          onDelete={() => handleDeleteReturned(a)}
        />
      ))}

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

// ── G.1 — orden EN ESPERA DE APROBACIÓN: bloque propio, arriba de las
// aprobadas, con tratamiento distinto (celeste) y SIN número (el número se
// asigna recién al aprobarse). F.3 — desde acá se aprueba con AUTORIZACIÓN
// DIRECTA, que OFRECE registrar el respaldo (mail / WhatsApp / llamada) sin
// exigirlo nunca.

function ReviewBlock({ approval, items, isPending, readOnly, globalUsdRate, onAction }: {
  approval: ApprovalRow;
  items: ReviewItem[];
  isPending: boolean;
  readOnly: boolean;
  globalUsdRate: number | null;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [open, setOpen] = useState(false);
  const [pop, setPop] = useState<HTMLElement | null>(null);
  const [channel, setChannel] = useState<string>('');
  const [note, setNote] = useState('');

  const total = items.reduce((s, it) => s + it.total, 0);

  function authorize() {
    setPop(null);
    const ch = channel || null;
    const nt = note.trim() || null;
    setChannel(''); setNote('');
    onAction(
      () => approveOrder(approval.id, globalUsdRate, { channel: ch, note: nt }),
      // El Nº de orden lo asigna el server (F.4 — permanente, sin reutilizar):
      // el optimista refleja el estado y la fecha, no inventa numeración.
      () => mut.patchApproval(approval.id, {
        status: 'approved',
        approved_at: new Date().toISOString(),
        authorization_channel: ch,
        authorization_note: nt,
      }),
    );
  }

  return (
    <div className="rounded-lg border border-info bg-surface-2 overflow-hidden">
      <div className="flex flex-wrap items-center gap-2 bg-info-soft px-4 py-2.5">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition-theme hover:opacity-80"
        >
          {open
            ? <ChevronDown className="h-4 w-4 shrink-0 text-info" strokeWidth={2} aria-hidden />
            : <ChevronRight className="h-4 w-4 shrink-0 text-info" strokeWidth={2} aria-hidden />}
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-chip border px-1.5 py-px text-[9px] font-medium ${ORDER_STATUS_CHIP.review.cls}`}>
            <Hourglass className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
            En espera de aprobación
          </span>
          <span className="text-[10px] text-muted tabular-nums" title={new Date(approval.requested_at).toLocaleString('es-AR')}>
            enviada el {fmtDateAr(approval.requested_at)}
            {' '}
            {new Date(approval.requested_at).toLocaleTimeString('es-AR', { hour: '2-digit', minute: '2-digit' })}
          </span>
          <span className="text-[11px] font-medium text-fg tabular-nums">{fmt(total)}</span>
          <span className="text-[10px] text-faint tabular-nums">
            {items.length} ítem{items.length !== 1 ? 's' : ''} · el número se asigna al aprobarse
          </span>
        </button>
        {!readOnly && (
          <button
            type="button"
            disabled={isPending}
            onClick={(e) => setPop(e.currentTarget)}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg px-2.5 py-1 text-[11px] font-medium text-white transition-theme hover:brightness-110 disabled:opacity-50"
            title="Registrar que Gerencia ya autorizó esta orden (por mail, WhatsApp o llamada) y aprobarla acá mismo"
          >
            <ShieldCheck className="h-3.5 w-3.5 text-accent" strokeWidth={2} aria-hidden />
            Autorización directa
          </button>
        )}
      </div>

      {open && <SentItemsList items={items} />}

      {pop && (
        <AnchoredPopover anchorEl={pop} open onClose={() => setPop(null)} minWidth={300} desiredHeight={210}>
          <div className="space-y-2 p-2.5">
            <p className="text-[10px] font-semibold text-fg">Autorizar la orden</p>
            <p className="text-[9px] leading-tight text-faint">
              Se aprueba con el dólar del momento y recibe su número. La
              observación de respaldo es opcional.
            </p>
            <div>
              <span className="mb-0.5 block text-[9px] text-faint">Respaldo</span>
              <div className="flex flex-wrap gap-1">
                {AUTH_CHANNELS.map((c) => (
                  <button
                    key={c.key}
                    type="button"
                    onClick={() => setChannel((prev) => (prev === c.key ? '' : c.key))}
                    aria-pressed={channel === c.key}
                    className={[
                      'rounded-chip border px-1.5 py-0.5 text-[9px] font-medium transition-theme',
                      channel === c.key
                        ? 'border-accent bg-accent-soft text-accent-ink'
                        : 'border-line-2 bg-surface-2 text-muted hover:text-fg',
                    ].join(' ')}
                  >
                    {c.label}
                  </button>
                ))}
              </div>
            </div>
            <input
              type="text"
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Observación (quién autorizó, referencia…)"
              className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
            />
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setPop(null)} className="text-[10px] text-muted hover:text-fg">
                Cancelar
              </button>
              <button
                type="button"
                onClick={authorize}
                className="rounded-btn border border-cta-border bg-cta-bg px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110"
              >
                Autorizar orden
              </button>
            </div>
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}

/** Contenido enviado de una orden (en espera o devuelta): ítems, cantidades,
 *  proveedor, unitario y total. Fuente única de las dos vistas. */
function SentItemsList({ items }: { items: ReviewItem[] }) {
  if (items.length === 0) {
    return (
      <p className="border-t border-line px-4 py-2 text-[10px] italic text-faint">
        Esta orden no tiene ítems registrados.
      </p>
    );
  }
  return (
    <ul className="divide-y divide-line border-t border-line">
      {items.map((it, i) => (
        <li key={i} className="flex items-center gap-2 px-4 py-1 hover:bg-row-hover">
          <span className="w-6 shrink-0 text-right text-[10px] tabular-nums text-faint">
            {String(i + 1).padStart(2, '0')}
          </span>
          <span className="min-w-0 flex-1 truncate text-[11px] text-fg" title={it.designation}>
            {it.designation}
            <span className="ml-1.5 text-[10px] text-faint">{it.supplier ?? 'a referencia indexada'}</span>
          </span>
          <span className="w-24 shrink-0 text-right text-[10px] text-muted tabular-nums">
            {fmtQty(it.qty)}{it.unit ? ` ${it.unit}` : ''}
          </span>
          <span className="w-24 shrink-0 text-right text-[10px] text-fg tabular-nums">
            {it.unitPrice != null ? fmt(it.unitPrice) : '—'}
          </span>
          <span className="w-24 shrink-0 text-right text-[10px] text-fg tabular-nums">{fmt(it.total)}</span>
        </li>
      ))}
    </ul>
  );
}

// ── Mig 081 — bloque de una orden DEVUELTA ──────────────────────────────────
// Retiene sus ítems mientras no se la retoma: son cantidades que no están
// disponibles en ningún otro lado. Muestra fecha de envío, monto, comentario de
// Gerencia y el contenido desplegable; «Retomar esta orden» aparece UNA sola
// vez (con `resumed_at` la orden ya es sólo registro) y «Eliminar el registro»
// libera lo retenido.

function ReturnedBlock({ approval, items, isPending, readOnly, onRetomar, onDelete }: {
  approval: ApprovalRow;
  items: ReviewItem[];
  isPending: boolean;
  readOnly: boolean;
  onRetomar: () => void;
  onDelete: () => void;
}) {
  const [open, setOpen] = useState(false);
  const total = items.reduce((s, it) => s + it.total, 0);
  const resumed = !!approval.resumed_at;

  return (
    <div className="overflow-hidden rounded-lg border border-warn bg-surface-2">
      <div className="flex flex-wrap items-center gap-2 px-4 py-2">
        <button
          type="button"
          onClick={() => setOpen((v) => !v)}
          aria-expanded={open}
          className="flex min-w-0 flex-1 items-center gap-2 text-left transition-theme hover:opacity-80"
        >
          {open
            ? <ChevronDown className="h-4 w-4 shrink-0 text-warn" strokeWidth={2} aria-hidden />
            : <ChevronRight className="h-4 w-4 shrink-0 text-warn" strokeWidth={2} aria-hidden />}
          <span className={`inline-flex shrink-0 items-center gap-1 rounded-chip border px-1.5 py-px text-[9px] font-medium ${ORDER_STATUS_CHIP.returned.cls}`}>
            <Undo2 className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
            {ORDER_STATUS_CHIP.returned.label}
          </span>
          <span className="shrink-0 text-[10px] tabular-nums text-muted">
            enviada el {fmtDateAr(approval.requested_at)}
          </span>
          <span className="shrink-0 text-[11px] font-medium tabular-nums text-fg">{fmt(total)}</span>
          <span className="shrink-0 text-[10px] tabular-nums text-faint">
            {items.length} ítem{items.length !== 1 ? 's' : ''}
          </span>
          <span className="shrink-0 text-[10px] text-faint">
            {resumed ? '· retomada' : '· retiene sus ítems'}
          </span>
        </button>
        {!readOnly && (
          <>
            {!resumed && (
              <button
                type="button"
                disabled={isPending}
                onClick={onRetomar}
                className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-line-2 bg-surface-2 px-2.5 py-1 text-[10px] font-medium text-fg transition-theme hover:bg-raise"
                title="Plasma estos ítems en la mesa de trabajo tal como se enviaron (cantidades, proveedores y elección) y lleva a «3. Estrategia». Se hace una sola vez."
              >
                <RotateCcw className="h-3 w-3 text-muted" strokeWidth={2} aria-hidden />
                Retomar esta orden
              </button>
            )}
            <button
              type="button"
              disabled={isPending}
              onClick={onDelete}
              className="shrink-0 text-faint transition-theme hover:text-neg"
              title={resumed
                ? 'Eliminar el registro de esta orden devuelta (se pierde el comentario de Gerencia)'
                : 'Eliminar el registro y liberar sus ítems a la mesa de trabajo (se pierde el comentario de Gerencia)'}
            >
              <Trash2 className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            </button>
          </>
        )}
      </div>

      <p className="border-t border-line bg-warn-soft px-4 py-1.5 text-[10px] text-warn">
        <strong>Comentario de Gerencia:</strong> {approval.return_comment ?? 'sin comentario'}
      </p>

      {open && <SentItemsList items={items} />}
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
  const hasPending = rows.some((r) => r.pending > 0);

  // F.2 — TODAS las órdenes arrancan CONTRAÍDAS.
  const [open, setOpen] = useState(false);
  // B8 — navegar desde el rail abre el bloque de la orden clickeada.
  useEffect(() => { if (focused) setOpen(true); }, [focused]);
  const [view, setView] = useState<ViewKey>('categoria');

  const label = fmtApprovalNumber(approval.order_number);
  // G.2 — anular: el único camino hoy para corregir una orden aprobada.
  // Discreta en el encabezado; sólo sin pedidos (el server también lo exige).
  const hasPedidos = orders.some((o) => o.approval_id === approval.id);
  const [annulPop, setAnnulPop] = useState<HTMLElement | null>(null);
  const [annulReason, setAnnulReason] = useState('');

  function handleAnnul() {
    const reason = annulReason.trim();
    if (!reason) return;
    setAnnulPop(null);
    setAnnulReason('');
    onAction(() => annulOrder(approval.id, reason), () => {
      mut.patchApproval(approval.id, { status: 'annulled', annul_reason: reason });
    });
  }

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

  // Pendiente agrupado por proveedor: alimenta los dos botones de generación.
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

  function buildTmp(groupRows: { a: ApprovedItemRow; pending: number }[], orderNumber: number): { order: OrderRow; items: OrderItemRow[] } {
    const id = `tmp-order-${Math.random().toString(36).slice(2)}`;
    return {
      order: {
        id,
        case_id: purchaseCase.id,
        order_number: orderNumber,
        approval_id: approval.id,
        supplier_id: null,
        supplier_name: null,          // B4: el pedido se nombra por su contenido
        expected_date: null,
        notes: null,
        real_total_ars: null,
        paid_at: null,
        invoice_skipped_at: null,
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
    // F.1 (mig 079) — la numeración de pedidos se reinicia en cada orden.
    const nextNumber = orders
      .filter((o) => o.approval_id === approval.id)
      .reduce((m, o) => Math.max(m, o.order_number), 0) + 1;
    onAction(() => generatePurchaseOrders({
      caseId: purchaseCase.id,
      approvalId: approval.id,
      mode,
      expectedDate: null,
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
  }

  // D6 — PDF de la ORDEN como documento de aprobación: fecha, ítems congelados,
  // cantidades aprobadas, precios unitarios congelados, total y dólar del momento.
  function handlePrintApproval() {
    const title = `Orden de compra ${approval.order_number != null ? String(approval.order_number).padStart(2, '0') : ''} — ${printHeader.projectName}`;
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${printHeader.projectClient ? escapeHtml(printHeader.projectClient) + ' · ' : ''}${escapeHtml(printHeader.revisionLabel)} · Solicitud ${String(purchaseCase.request_number ?? 1).padStart(2, '0')}</p>
<p class="meta">Aprobada: ${approval.approved_at ? printDate(approval.approved_at) : '—'}${approval.usd_rate_at_approval != null ? ` · Dólar de referencia: $ ${approval.usd_rate_at_approval.toLocaleString('es-AR')}` : ''}</p>
${approval.authorization_note || approval.authorization_channel ? `<p class="meta">Autorización: ${escapeHtml([approval.authorization_channel, approval.authorization_note].filter(Boolean).join(' — '))}</p>` : ''}
<table>
<thead><tr>
<th>Designación</th><th>Marca</th><th>Proveedor</th><th class="num">Cantidad</th><th>Un.</th>
<th class="num">Precio unit. (ARS)</th><th class="num">Total (ARS)</th>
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
<td colspan="6">Total de la orden</td>
<td class="num">${printMoney(totalFrozen)}</td>
</tr>
</tbody>
</table>`;
    openPrintWindow(title, body);
  }

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      {/* F.2 — encabezado: número · fecha · monto · dólar de referencia. */}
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
          <span
            className={`inline-flex shrink-0 items-center gap-1 rounded-chip border px-1.5 py-px text-[9px] font-medium ${ORDER_STATUS_CHIP.approved.cls}`}
            title={approval.authorization_note
              ? `Autorización directa: ${[approval.authorization_channel, approval.authorization_note].filter(Boolean).join(' — ')}`
              : undefined}
          >
            <CheckCircle2 className="h-2.5 w-2.5" strokeWidth={2.5} aria-hidden />
            {ORDER_STATUS_CHIP.approved.label}
          </span>
          <span className="text-[10px] text-muted tabular-nums">
            {approval.approved_at ? fmtDateAr(approval.approved_at) : '—'}
          </span>
          <span className="text-[11px] font-medium text-fg tabular-nums">{fmt(totalFrozen)}</span>
          {approval.usd_rate_at_approval != null && (
            <span className="text-[10px] text-faint tabular-nums" title="Dólar de referencia de la orden (congelado al aprobarla)">
              · dólar ${approval.usd_rate_at_approval.toLocaleString('es-AR')}
            </span>
          )}
          {!hasPending && (
            <span className="text-[10px] font-medium text-accent-ink">· pedidos generados</span>
          )}
        </button>
        <button
          type="button"
          onClick={handlePrintApproval}
          className="shrink-0 text-faint hover:text-fg transition-theme"
          title="Imprimir / guardar como PDF el documento de la orden"
        >
          <Printer className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        </button>
        {!readOnly && !hasPedidos && (
          <button
            type="button"
            disabled={isPending}
            onClick={(e) => { setAnnulReason(''); setAnnulPop(e.currentTarget); }}
            className="shrink-0 text-[10px] text-faint underline underline-offset-2 transition-theme hover:text-neg"
            title="Anular la orden (motivo obligatorio): sus tramos vuelven a la mesa de trabajo. Sólo sin pedidos generados."
          >
            anular
          </button>
        )}
      </div>

      {annulPop && (
        <AnchoredPopover anchorEl={annulPop} open onClose={() => setAnnulPop(null)} minWidth={300} desiredHeight={170}>
          <div className="space-y-1.5 p-2.5">
            <p className="text-[10px] font-semibold text-fg">Anular {label}</p>
            <p className="text-[9px] leading-tight text-faint">
              Sus tramos vuelven a la mesa de trabajo. El número {label.replace('Orden ', '')} no se
              reutiliza (F.4). El motivo es obligatorio.
            </p>
            <textarea
              value={annulReason}
              onChange={(e) => setAnnulReason(e.target.value)}
              rows={2}
              placeholder="Motivo de la anulación (obligatorio)"
              className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
            />
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setAnnulPop(null)} className="text-[10px] text-muted hover:text-fg">
                Cancelar
              </button>
              <button
                type="button"
                disabled={!annulReason.trim()}
                onClick={handleAnnul}
                className="rounded-btn bg-neg px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110 disabled:opacity-50"
              >
                Anular orden
              </button>
            </div>
          </div>
        </AnchoredPopover>
      )}

      {open && (
        <>
          {/* Conmutador de lectura: por categoría (default) o por proveedor */}
          <div className="flex items-center justify-end gap-2 px-4 py-1.5 border-b border-line">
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

          {/* F.1 — sin CANT. APROB. / RESTAN: la orden se lee entera. */}
          <div className="flex items-center gap-2 border-b border-line bg-inset px-4 py-1 text-[9px] uppercase tracking-label text-faint">
            <span className="w-6 shrink-0 text-right">#</span>
            <span className="min-w-0 flex-1">Ítem</span>
            <span className="w-28 shrink-0 text-right">Cantidad</span>
            <span className="w-24 shrink-0 text-right">P. unitario</span>
            <span className="w-24 shrink-0 text-right">Total</span>
          </div>

          <div className="divide-y divide-line">
            {groups.map((g) => {
              const groupTotal = g.rows.reduce((s, r) => s + approvedItemTotal(r.a), 0);
              return (
                <div key={g.label}>
                  <div className="flex items-center gap-2 border-y border-line bg-inset px-4 py-2">
                    <span className="min-w-0 flex-1 truncate text-ui-label font-semibold uppercase tracking-label text-muted" title={g.label}>
                      {g.label}
                    </span>
                    <span className="shrink-0 text-[10px] text-muted tabular-nums">
                      {g.rows.length} ítem{g.rows.length !== 1 ? 's' : ''} · {fmt(groupTotal)}
                    </span>
                  </div>
                  <ul>
                    {g.rows.map(({ a }, idx) => (
                      <li key={a.id} className="flex items-center gap-2 px-4 py-1 hover:bg-row-hover">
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
                        <span className="w-28 shrink-0 text-right text-[10px] text-muted tabular-nums">
                          {fmtQty(a.quantity_approved ?? 0)}{a.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''}
                        </span>
                        <span className="w-24 shrink-0 text-right text-[10px] text-fg tabular-nums" title="Precio unitario aprobado (congelado)">
                          {fmt(a.net_price_ars_approved ?? 0)}
                        </span>
                        <span className="w-24 shrink-0 text-right text-[10px] text-fg tabular-nums">
                          {fmt(approvedItemTotal(a))}
                        </span>
                      </li>
                    ))}
                  </ul>
                </div>
              );
            })}
          </div>

          {/* F.2 — las DOS acciones de la pantalla: cómo se agrupan los pedidos. */}
          {hasPending && !readOnly && (
            <div className="flex flex-wrap items-center justify-end gap-2 border-t border-line bg-inset px-4 py-2.5">
              <Button
                variant="primary"
                size="sm"
                disabled={isPending}
                onClick={() => handleGenerate('por_proveedor')}
                title={`Crea ${pendingBySupplier.size} pedido${pendingBySupplier.size !== 1 ? 's' : ''}, uno por cada proveedor de la orden`}
              >
                Generar pedidos por proveedor{pendingBySupplier.size > 1 ? ` (${pendingBySupplier.size})` : ''}
              </Button>
              <Button
                variant="secondary"
                size="sm"
                disabled={isPending}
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

'use client';

import { useMemo, useState, useContext } from 'react';
import type { CaseRow, ApprovalRow, ApprovalLineRow, ApprovedItemRow, OrderRow } from './types';
import { requestOrderApproval, approveOrder, annulOrder, setUrgentAuthorization } from './actions';
import { CaseMutateContext, fmt, type RunAction } from './caseShared';
import { fmtApprovalNumber, fmtDateAr, approvedItemTotal } from './ordersShared';
import { Button } from '@/components/ui/Button';

// ⚠️ COMPONENTE FUERA DE USO (F.1) — no se renderiza en ninguna pantalla.
// El pulido de pasos 4-6 sacó esta barra de «4. Órdenes de compra»: el envío a
// aprobación vive en «3. Estrategia» (PackageReviewPanel) y la aprobación
// directa, en la propia orden en revisión del paso 4 (OrdersListStage). Se
// CONSERVA el archivo porque acá viven también la ANULACIÓN de una orden
// aprobada y la AUTORIZACIÓN URGENTE, cuyo rediseño quedó explícitamente
// diferido a otra tanda: al resolverse, esas dos acciones necesitan un lugar
// propio y este código es el punto de partida (no reescribir de cero).
//
// ── FlowPanel: flujo de ÓRDENES DE COMPRA de la solicitud (B1) ─────────────
// Reemplaza al flujo de aprobación de caso completo: cada pedido de aprobación
// crea una orden 'review' con el subconjunto seleccionado; Gerencia la aprueba
// (Orden N congelada) o la devuelve; el resto de la solicitud sigue vivo.
// Conserva: autorización urgente, estado superseded y el atajo Admin (DEUDA RBAC).

const APPROVAL_STATUS_STYLE: Record<string, { label: string; cls: string }> = {
  review:   { label: 'En revisión Gerencia', cls: 'bg-info-soft text-info border-info' },
  approved: { label: 'Aprobada',             cls: 'bg-accent-soft text-accent-ink border-accent' },
  returned: { label: 'Devuelta',             cls: 'bg-warn-soft text-warn border-warn' },
  annulled: { label: 'Anulada',              cls: 'bg-raise text-muted border-line' },
};

// §7 — formato de Nº de orden y fecha desde la fuente única (ordersShared).
function fmtOrdenLabel(a: ApprovalRow): string {
  return a.order_number != null ? fmtApprovalNumber(a.order_number) : 'Solicitud de orden';
}

export function FlowPanel(props: {
  purchaseCase: CaseRow;
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approvedActive: ApprovedItemRow[];
  orders: OrderRow[];
  /** TRAMOS vivos LISTOS para enviar (con proveedor elegido, o enteramente de
   *  stock — T6.A): el subconjunto que va a la próxima orden (guardian — el
   *  optimista de "Solicitar aprobación" los lockea ya). */
  liveSendableSegmentIds: string[];
  /** C3 — selección por switches de Estrategia, ya traducida a TRAMOS: si hay
   *  tildados, la orden se genera SOLO con esos (el server revalida). */
  strategySelection: string[];
  /** C.2 (T4) — tramos con precios heredados sin validar: mientras el
   *  subconjunto a enviar incluya alguno, el envío se bloquea con el motivo. */
  inheritedPendingSegmentIds: Set<string>;
  isPending: boolean;
  onAction: RunAction;
  globalUsdRate: number | null;
}) {
  const { purchaseCase, approvals, approvalLines, approvedActive, orders, liveSendableSegmentIds, strategySelection, inheritedPendingSegmentIds, isPending, onAction, globalUsdRate } = props;
  const mut = useContext(CaseMutateContext);
  const [showUrgent, setShowUrgent] = useState(false);
  const [urgentNote, setUrgentNote] = useState('');
  const [showAdminActions, setShowAdminActions] = useState(false);
  const [annulTarget, setAnnulTarget] = useState<string | null>(null);
  const [annulReason, setAnnulReason] = useState('');

  const isSuperseded = (purchaseCase.status as string) === 'superseded';
  const isClosed = purchaseCase.status === 'closed' || isSuperseded;

  const pending = approvals.find((a) => a.status === 'review') ?? null;
  // La última devuelta DESPUÉS de la última resolución: feedback visible hasta
  // que se pida una nueva orden.
  const lastReturned = useMemo(() => {
    const returned = approvals.filter((a) => a.status === 'returned');
    if (returned.length === 0 || pending) return null;
    return returned[returned.length - 1];
  }, [approvals, pending]);

  const linesByApproval = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of approvalLines) m.set(l.approval_id, (m.get(l.approval_id) ?? 0) + 1);
    return m;
  }, [approvalLines]);

  const totalByApproval = useMemo(() => {
    const m = new Map<string, number>();
    for (const a of approvedActive) {
      if (!a.approval_id) continue;
      m.set(a.approval_id, (m.get(a.approval_id) ?? 0) + approvedItemTotal(a));
    }
    return m;
  }, [approvedActive]);

  const ordersByApproval = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of orders) if (o.approval_id) m.set(o.approval_id, (m.get(o.approval_id) ?? 0) + 1);
    return m;
  }, [orders]);

  const visibleApprovals = useMemo(
    () => approvals.filter((a) => a.status === 'approved' || a.status === 'review'),
    [approvals],
  );

  const statusLabel: Record<string, string> = {
    pending_pricing:   'Carga de precios',
    strategy_review:   'En revisión Gerencia',   // legacy
    strategy_approved: 'Aprobada',               // legacy
    tracking:          'Seguimiento',
    closed:            'Cerrado',
    superseded:        'Pausado por reemplazo',
  };

  // C3 — con switches tildados en Estrategia, la orden se genera con ESE
  // subconjunto (el server valida que todo tildado tenga selección de
  // proveedor); sin tildados, con todas las líneas vivas con selección.
  const scopedRequest = strategySelection.length > 0;
  // C.2 (T4) — heredados sin validar dentro del subconjunto a enviar: el botón
  // se bloquea con el motivo (el server revalida por si el cliente quedó viejo).
  const requestSubset = scopedRequest ? strategySelection : liveSendableSegmentIds;
  const inheritedBlocked = requestSubset.filter((id) => inheritedPendingSegmentIds.has(id)).length;
  function handleRequest() {
    const tmpId = `tmp-approval-${Math.random().toString(36).slice(2)}`;
    // El subset viaja SIEMPRE explícito (el server revalida): así lo que se
    // lockea optimista es exactamente lo que se envía — una sola definición
    // de "listo para enviar" (la del paquete del paso 3, Estrategia).
    const subset = scopedRequest ? strategySelection : liveSendableSegmentIds;
    if (subset.length === 0) return;
    onAction(() => requestOrderApproval(purchaseCase.id, subset, globalUsdRate), () => {
      // Guardian — el optimista lockea YA los TRAMOS del subconjunto (chips
      // "En revisión", KPIs de zona viva y Estrategia reaccionan al click).
      mut.addApproval({
        id: tmpId, case_id: purchaseCase.id, order_number: null, status: 'review',
        requested_at: new Date().toISOString(), approved_at: null,
        usd_rate_at_approval: null, return_comment: null, annul_reason: null,
        resumed_at: null, corrects_approval_id: null,
        authorization_channel: null, authorization_note: null,
        created_at: new Date().toISOString(),
      }, subset);
    });
  }

  function handleAnnul(approvalId: string) {
    const reason = annulReason.trim();
    if (!reason) return;
    setAnnulTarget(null);
    setAnnulReason('');
    onAction(() => annulOrder(approvalId, reason), () => {
      mut.patchApproval(approvalId, { status: 'annulled', annul_reason: reason });
    });
  }

  return (
    <div className="mb-3 rounded-lg border border-line bg-surface-2 px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">
            Solicitud {String(purchaseCase.request_number ?? 1).padStart(2, '0')} · Órdenes de compra
          </span>
          <span className="text-[10px] rounded px-2 py-0.5 border bg-inset text-fg border-line">
            {statusLabel[purchaseCase.status] ?? purchaseCase.status}
          </span>
          {purchaseCase.urgent_authorization_at && (
            <span className="text-[10px] rounded px-2 py-0.5 border bg-warn-soft text-warn border-warn">
              ⚡ Autorización urgente
            </span>
          )}
        </div>
        {!isSuperseded && (
          <div className="flex flex-wrap items-center gap-1.5">
            <Button
              variant="primary"
              size="sm"
              disabled={isPending || !!pending || isClosed || inheritedBlocked > 0 || requestSubset.length === 0}
              onClick={handleRequest}
              title={pending
                ? 'Ya hay una orden en revisión de Gerencia — esperá su resolución'
                : inheritedBlocked > 0
                  ? `Hay precios heredados sin validar en ${inheritedBlocked} tramo${inheritedBlocked !== 1 ? 's' : ''} — confirmalos, reescribilos o eliminá esas líneas antes de enviar`
                  : requestSubset.length === 0
                  ? 'No hay tramos listos para enviar — elegí proveedor (o declará stock) primero'
                  : scopedRequest
                    ? `Envía a Gerencia los ${strategySelection.length} ítems tildados en Estrategia (los que compran deben tener proveedor seleccionado)`
                    : 'Envía a Gerencia los tramos listos (con proveedor elegido, o enteramente de stock) que aún no están en órdenes'}
            >
              {pending
                ? '… orden en revisión'
                : scopedRequest
                  ? `Solicitar aprobación de orden (${strategySelection.length})`
                  : 'Solicitar aprobación de orden'}
            </Button>
            <button
              type="button"
              disabled={isPending || isClosed}
              onClick={() => setShowUrgent((v) => !v)}
              className="rounded-md bg-warn-soft hover:brightness-110 text-warn text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
              title="Habilita seguimiento sin OK formal de Gerencia"
            >
              ⚡ Autorización urgente
            </button>
            <button
              type="button"
              onClick={() => setShowAdminActions((v) => !v)}
              className="text-[10px] text-faint hover:text-fg underline"
            >
              {showAdminActions ? '▼' : '▶'} Admin
            </button>
          </div>
        )}
        {showAdminActions && !isSuperseded && (
          <div className="mt-2 flex items-center gap-2 pt-2 border-t border-line w-full">
            <button
              type="button"
              disabled={isPending || !pending}
              onClick={() => pending && onAction(() => approveOrder(pending.id, globalUsdRate))}
              className="rounded-md bg-accent-deep hover:brightness-110 disabled:opacity-50 text-white text-[11px] font-medium px-2.5 py-1"
              title="Aprueba la orden en revisión (snapshot congelado). Sólo Gerencia/Admin."
            >
              ✓ Aprobar orden en revisión (Gerencia)
            </button>
            <span className="text-[10px] text-faint">Snapshot inmutable — sólo Gerencia/Admin. DEUDA: RBAC.</span>
          </div>
        )}
      </div>

      {/* Feedback de una orden devuelta (hasta la próxima solicitud) */}
      {lastReturned && (
        <div className="mt-2 rounded border border-warn bg-warn-soft px-3 py-1.5 text-[10px] text-warn">
          <strong>Orden devuelta por Gerencia:</strong> {lastReturned.return_comment ?? 'sin comentario'}
          <span className="ml-1.5 text-warn/80">— corregí y volvé a solicitar aprobación.</span>
        </div>
      )}

      {/* Órdenes de la solicitud (en revisión + aprobadas; el paso 4 tiene
          el detalle completo — acá el pulso del flujo) */}
      {visibleApprovals.length > 0 && (
        <div className="mt-2 flex flex-wrap items-center gap-1.5">
          {visibleApprovals.map((a) => {
            const st = APPROVAL_STATUS_STYLE[a.status];
            const nLines = linesByApproval.get(a.id) ?? 0;
            const total = totalByApproval.get(a.id) ?? 0;
            const nOrders = ordersByApproval.get(a.id) ?? 0;
            return (
              <span
                key={a.id}
                className={`inline-flex items-center gap-1.5 rounded-chip border px-2 py-0.5 text-[10px] ${st.cls}`}
                title={a.status === 'approved'
                  ? `Aprobada el ${a.approved_at ? fmtDateAr(a.approved_at) : '—'}${a.usd_rate_at_approval != null ? ` · dólar $${a.usd_rate_at_approval.toLocaleString('es-AR')}` : ''}`
                  : `Solicitada el ${fmtDateAr(a.requested_at)}`}
              >
                <span className="font-semibold">{fmtOrdenLabel(a)}</span>
                <span className="tabular-nums">{nLines} línea{nLines !== 1 ? 's' : ''}</span>
                {a.status === 'approved' && total > 0 && (
                  <span className="tabular-nums">· {fmt(total)}</span>
                )}
                {a.status === 'approved' && (
                  <span className="tabular-nums">· {a.approved_at ? fmtDateAr(a.approved_at) : '—'}</span>
                )}
                {a.status === 'approved' && nOrders === 0 && !isClosed && (
                  <button
                    type="button"
                    disabled={isPending}
                    onClick={() => { setAnnulTarget(annulTarget === a.id ? null : a.id); setAnnulReason(''); }}
                    className="underline hover:brightness-110"
                    title="Anular la orden (sólo sin pedidos): sus líneas vuelven a estar vivas"
                  >
                    anular
                  </button>
                )}
              </span>
            );
          })}
        </div>
      )}

      {/* Anulación de una orden aprobada (D2): motivo obligatorio, sin pedidos */}
      {annulTarget && (
        <div className="mt-2 rounded border border-warn bg-warn-soft px-3 py-2">
          <p className="text-[10px] font-semibold text-warn mb-1">
            Anular {fmtOrdenLabel(approvals.find((a) => a.id === annulTarget)!)} — sus líneas vuelven a estar vivas
          </p>
          <textarea
            value={annulReason}
            onChange={(e) => setAnnulReason(e.target.value)}
            rows={2}
            placeholder="Motivo de la anulación (obligatorio)"
            className="w-full rounded-input border border-warn bg-inset px-2 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none"
          />
          <div className="mt-1.5 flex gap-2">
            <button
              type="button"
              disabled={isPending || !annulReason.trim()}
              onClick={() => handleAnnul(annulTarget)}
              className="rounded bg-warn hover:brightness-110 text-white text-[10px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Confirmar anulación
            </button>
            <button
              type="button"
              onClick={() => { setAnnulTarget(null); setAnnulReason(''); }}
              className="text-[10px] text-muted hover:text-fg"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}

      {showUrgent && !isClosed && (
        <div className="mt-3 rounded bg-warn-soft border border-warn px-3 py-2">
          <p className="text-[10px] text-warn font-semibold mb-1">
            Autorización urgente puntual — habilita seguimiento sin OK Gerencia formal
          </p>
          <p className="text-[10px] text-warn mb-2">
            DEUDA: a futuro, vincular esta autorización a ítems específicos en lugar de mensaje libre.
          </p>
          <textarea
            value={urgentNote}
            onChange={(e) => setUrgentNote(e.target.value)}
            rows={2}
            placeholder="Motivo y alcance de la autorización"
            className="w-full rounded-input border border-warn bg-inset px-2 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={isPending || !urgentNote.trim()}
              onClick={() => { const note = urgentNote.trim() || null; onAction(() => setUrgentAuthorization(purchaseCase.id, urgentNote), () => mut.patchCase(purchaseCase.id, { urgent_authorization_at: new Date().toISOString(), urgent_authorization_note: note })); setShowUrgent(false); setUrgentNote(''); }}
              className="rounded bg-warn hover:brightness-110 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Registrar
            </button>
            <button
              type="button"
              onClick={() => { setShowUrgent(false); setUrgentNote(''); }}
              className="text-[11px] text-muted hover:text-fg"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

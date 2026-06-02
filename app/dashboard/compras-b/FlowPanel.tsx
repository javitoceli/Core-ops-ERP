'use client';

import { useState, useContext } from 'react';
import type { CaseRow } from './types';
import { approveStrategy, requestStrategyReview, setUrgentAuthorization } from './actions';
import { CaseMutateContext, type RunAction } from './caseShared';

// ── FlowPanel: panel superior estilo "Flujo de revisión" ───────────────────
// Consolida acciones de cierre/escalado del caso de compra, paralelas al
// flujo de revisión de Oficina Técnica.

export function FlowPanel(props: {
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
  globalUsdRate: number | null;
}) {
  const { purchaseCase, isPending, onAction, globalUsdRate } = props;
  const mut = useContext(CaseMutateContext);
  const [showUrgent, setShowUrgent] = useState(false);
  const [urgentNote, setUrgentNote] = useState('');
  const [showAdminActions, setShowAdminActions] = useState(false);

  const inFlight = purchaseCase.status === 'strategy_review';
  const approved = purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || purchaseCase.status === 'closed';
  const isSuperseded = (purchaseCase.status as string) === 'superseded';

  const statusLabel: Record<string, string> = {
    pending_pricing:   'Carga de precios',
    strategy_review:   'En revisión Gerencia',
    strategy_approved: 'Estrategia aprobada',
    tracking:          'Seguimiento',
    closed:            'Cerrado',
    superseded:        'Pausado por reemplazo',
  };

  return (
    <div className="mb-3 rounded-lg border border-gray-200 bg-white px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Flujo de revisión</span>
          <span className="text-[10px] rounded px-2 py-0.5 border bg-gray-50 text-gray-700 border-gray-200">
            {statusLabel[purchaseCase.status] ?? purchaseCase.status}
          </span>
          {purchaseCase.urgent_authorization_at && (
            <span className="text-[10px] rounded px-2 py-0.5 border bg-amber-50 text-amber-700 border-amber-200">
              ⚡ Autorización urgente
            </span>
          )}
        </div>
        {!isSuperseded && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={isPending || inFlight || approved}
              onClick={() => onAction(() => requestStrategyReview(purchaseCase.id), () => mut.patchCase(purchaseCase.id, { status: 'strategy_review' }))}
              className="rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-medium px-2.5 py-1"
              title={inFlight ? 'Pendiente de revisión Gerencia' : 'Solicita OK formal de Gerencia sobre la estrategia'}
            >
              {inFlight ? '… en revisión' : 'Solicitar OK Gerencia'}
            </button>
            <button
              type="button"
              disabled={isPending || approved}
              onClick={() => setShowUrgent((v) => !v)}
              className="rounded-md bg-amber-100 hover:bg-amber-200 text-amber-800 text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
              title="Habilita seguimiento sin OK formal de Gerencia"
            >
              ⚡ Autorización urgente
            </button>
            <button
              type="button"
              onClick={() => setShowAdminActions((v) => !v)}
              className="text-[10px] text-gray-400 hover:text-gray-700 underline"
            >
              {showAdminActions ? '▼' : '▶'} Admin
            </button>
          </div>
        )}
        {showAdminActions && !isSuperseded && (
          <div className="mt-2 flex items-center gap-2 pt-2 border-t border-gray-100">
            <button
              type="button"
              disabled={isPending || approved}
              onClick={() => onAction(() => approveStrategy(purchaseCase.id, globalUsdRate))}
              className="rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-medium px-2.5 py-1"
              title="Genera el snapshot inmutable de aprobación. Sólo Gerencia/Admin."
            >
              ✓ Aprobar estrategia (Gerencia)
            </button>
            <span className="text-[10px] text-gray-400">Snapshot inmutable — sólo Gerencia/Admin. DEUDA: RBAC.</span>
          </div>
        )}
      </div>
      {showUrgent && !approved && (
        <div className="mt-3 rounded bg-amber-50 border border-amber-200 px-3 py-2">
          <p className="text-[10px] text-amber-800 font-semibold mb-1">
            Autorización urgente puntual — habilita seguimiento sin OK Gerencia formal
          </p>
          <p className="text-[10px] text-amber-700 mb-2">
            DEUDA: a futuro, vincular esta autorización a ítems específicos en lugar de mensaje libre.
          </p>
          <textarea
            value={urgentNote}
            onChange={(e) => setUrgentNote(e.target.value)}
            rows={2}
            placeholder="Motivo y alcance de la autorización"
            className="w-full rounded border border-amber-200 px-2 py-1 text-[11px]"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={isPending || !urgentNote.trim()}
              onClick={() => { const note = urgentNote.trim() || null; onAction(() => setUrgentAuthorization(purchaseCase.id, urgentNote), () => mut.patchCase(purchaseCase.id, { urgent_authorization_at: new Date().toISOString(), urgent_authorization_note: note })); setShowUrgent(false); setUrgentNote(''); }}
              className="rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Registrar
            </button>
            <button
              type="button"
              onClick={() => { setShowUrgent(false); setUrgentNote(''); }}
              className="text-[11px] text-gray-500 hover:text-gray-900"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

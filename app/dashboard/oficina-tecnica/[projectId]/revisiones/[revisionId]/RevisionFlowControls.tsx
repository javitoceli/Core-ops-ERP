'use client';

import { useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import type { RevisionStatus } from '@/types';
import {
  sendRevisionToManagement,
  requestRevisionChanges,
  approveRevisionForClient,
  markRevisionSentToClient,
  markRevisionAcceptedByClient,
  rejectOrCancelRevision,
  createReplacementRevisionFromAccepted,
  recotizarRevision,
} from './flowActions';

type Props = {
  projectId: string;
  revisionId: string;
  status: RevisionStatus;
};

export default function RevisionFlowControls({ projectId, revisionId, status }: Props) {
  const router = useRouter();
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const [showApprove, setShowApprove] = useState(false);
  const [showRequest, setShowRequest] = useState(false);
  const [showReplace, setShowReplace] = useState(false);
  const [showReject, setShowReject] = useState(false);
  const [showCancel, setShowCancel] = useState(false);
  const [showRecotizar, setShowRecotizar] = useState(false);
  const [comment, setComment] = useState('');
  const [matPct, setMatPct] = useState<string>('25');
  const [genPct, setGenPct] = useState<string>('15');

  function run<T>(fn: () => Promise<T & { error?: string }>) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r && 'error' in r && r.error) {
        setError(r.error as string);
      } else {
        setComment('');
        setShowApprove(false);
        setShowRequest(false);
        setShowReplace(false);
        setShowReject(false);
        setShowCancel(false);
        setShowRecotizar(false);
        router.refresh();
      }
    });
  }

  // Acciones de Oficina Técnica (flujo principal de cierre/envío)
  const canSend = ['borrador', 'observada', 'en_revision_tecnica', 'en_revision_gerencial'].includes(status);
  const canRequestChanges = ['en_revision_gerencia', 'en_revision_gerencial'].includes(status);
  const canSendClient = ['aprobada_para_enviar', 'aprobado'].includes(status);
  const canAccept = ['enviada_cliente', 'aprobada_para_enviar', 'emitido'].includes(status);
  const canReject = ['enviada_cliente', 'aprobada_para_enviar', 'emitido'].includes(status);
  // Reemplazo: principalmente desde aceptada_cliente. Antes de eso no debería
  // verse como acción normal — se oculta en estados previos.
  const canReplace = ['aceptada_cliente', 'aceptado'].includes(status);
  // Fase 2.D — Recotizar: revierte una revisión enviada a borrador para
  // re-trabajarla. Los snapshots quedan como histórico.
  const canRecotizar = status === 'enviada_cliente';
  const canCancel = ['borrador', 'observada', 'en_revision_gerencia', 'en_revision_gerencial', 'en_revision_tecnica', 'aprobada_para_enviar', 'enviada_cliente', 'aprobado', 'emitido'].includes(status);
  // Acciones COMERCIALES (Gerencia): cierre del número y aprobación para enviar.
  // DEUDA: hoy no hay roles finos; se separan visualmente y están marcadas
  // como "Acciones Gerencia (admin/testing)". Cuando se implemente RBAC,
  // gatear server-side por rol gerencia/admin.
  const canApprove = ['en_revision_gerencia', 'en_revision_gerencial'].includes(status);
  const [showAdmin, setShowAdmin] = useState(false);

  return (
    <div className="rounded-md border border-gray-200 bg-white px-4 py-3 mb-4">
      <div className="flex items-center justify-between gap-3 flex-wrap">
        <div className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
          Flujo de revisión
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          {canSend && (
            <Btn onClick={() => run(() => sendRevisionToManagement(revisionId))} disabled={isPending}>
              → Enviar a Gerencia
            </Btn>
          )}
          {canRequestChanges && (
            <Btn variant="amber" onClick={() => setShowRequest((v) => !v)} disabled={isPending}>
              Solicitar cambios
            </Btn>
          )}
          {canSendClient && (
            <Btn variant="teal" onClick={() => run(() => markRevisionSentToClient(revisionId))} disabled={isPending}>
              📤 Marcar enviada al cliente
            </Btn>
          )}
          {canAccept && (
            <Btn variant="emerald" onClick={() => run(() => markRevisionAcceptedByClient(revisionId))} disabled={isPending}>
              ✓ Aceptada por cliente
            </Btn>
          )}
          {canReject && (
            <Btn variant="red" onClick={() => setShowReject((v) => !v)} disabled={isPending}>
              ✕ Rechazada por cliente
            </Btn>
          )}
          {canRecotizar && (
            <Btn variant="amber" onClick={() => setShowRecotizar((v) => !v)} disabled={isPending}>
              ↩ Recotizar
            </Btn>
          )}
          {canReplace && (
            <Btn variant="amber" onClick={() => setShowReplace((v) => !v)} disabled={isPending}>
              ↻ Revisión de reemplazo
            </Btn>
          )}
          {canCancel && (
            <Btn variant="gray" onClick={() => setShowCancel((v) => !v)} disabled={isPending}>
              Cancelar
            </Btn>
          )}
        </div>
      </div>

      {error && (
        <div className="mt-2 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">{error}</div>
      )}

      {/* Acciones Gerencia — separadas del flujo normal de Oficina Técnica.
          DEUDA: gatear server-side por rol cuando exista RBAC. */}
      {canApprove && (
        <div className="mt-3 border-t border-gray-100 pt-2">
          <button
            type="button"
            onClick={() => setShowAdmin((v) => !v)}
            className="text-[10px] text-gray-400 hover:text-gray-700 underline"
          >
            {showAdmin ? '▼' : '▶'} Acciones Gerencia (admin / testing)
          </button>
          {showAdmin && (
            <div className="mt-2">
              <Btn variant="emerald" onClick={() => setShowApprove((v) => !v)} disabled={isPending}>
                ✓ Aprobar p/ enviar al cliente
              </Btn>
              <span className="ml-2 text-[10px] text-gray-400">
                Cierra el número comercial (snapshot inmutable). Sólo Gerencia/Admin.
              </span>
            </div>
          )}
        </div>
      )}

      {showApprove && (
        <Form
          title="Aprobar para enviar al cliente"
          submitLabel="Confirmar aprobación"
          onCancel={() => setShowApprove(false)}
          onSubmit={() => run(() => approveRevisionForClient(revisionId, {
            materialsProfitPct: parseFloat(matPct) || 0,
            generalProfitPct: parseFloat(genPct) || 0,
          }, comment))}
          disabled={isPending}
        >
          <p className="text-[11px] text-gray-500">
            Crea snapshot comercial. Datos por defecto vienen de Gerencia/V2; ajustá si corresponde.
          </p>
          <div className="grid grid-cols-2 gap-3">
            <Field label="% Beneficio materiales">
              <input type="number" step="0.5" value={matPct} onChange={(e) => setMatPct(e.target.value)} className={inputCls} />
            </Field>
            <Field label="% Beneficio general">
              <input type="number" step="0.5" value={genPct} onChange={(e) => setGenPct(e.target.value)} className={inputCls} />
            </Field>
          </div>
          <Field label="Comentario (opcional)">
            <input type="text" value={comment} onChange={(e) => setComment(e.target.value)} className={inputCls} />
          </Field>
        </Form>
      )}

      {showRequest && (
        <Form
          title="Solicitar cambios"
          submitLabel="Enviar observación"
          onCancel={() => setShowRequest(false)}
          onSubmit={() => run(() => requestRevisionChanges(revisionId, comment))}
          disabled={isPending || !comment.trim()}
        >
          <Field label="Comentario (obligatorio)">
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} className={inputCls} />
          </Field>
        </Form>
      )}

      {showReject && (
        <Form
          title="Rechazada por cliente"
          submitLabel="Confirmar rechazo"
          onCancel={() => setShowReject(false)}
          onSubmit={() => run(() => rejectOrCancelRevision(revisionId, 'rechazada_cliente', comment))}
          disabled={isPending || !comment.trim()}
        >
          <Field label="Motivo del rechazo (obligatorio)">
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} className={inputCls} />
          </Field>
        </Form>
      )}

      {showCancel && (
        <Form
          title="Cancelar revisión"
          submitLabel="Confirmar cancelación"
          onCancel={() => setShowCancel(false)}
          onSubmit={() => run(() => rejectOrCancelRevision(revisionId, 'cancelada', comment))}
          disabled={isPending || !comment.trim()}
        >
          <Field label="Motivo de cancelación (obligatorio)">
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} className={inputCls} />
          </Field>
        </Form>
      )}

      {showRecotizar && (
        <Form
          title="Recotizar (volver a borrador)"
          submitLabel="Confirmar recotización"
          onCancel={() => setShowRecotizar(false)}
          onSubmit={() => run(() => recotizarRevision(revisionId, comment))}
          disabled={isPending || comment.trim().length < 20}
        >
          <p className="text-[11px] text-gray-500">
            La revisión vuelve a <strong>Borrador</strong> para re-trabajarla. Los snapshots enviados al cliente quedan como histórico; el cómputo vuelve a leer del catálogo vivo.
          </p>
          <Field label="Motivo (obligatorio, mínimo 20 caracteres)">
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} className={inputCls} />
          </Field>
          <p className="text-[10px] text-gray-400">{comment.trim().length}/20</p>
        </Form>
      )}

      {showReplace && (
        <Form
          title="Crear revisión de reemplazo"
          submitLabel="Crear reemplazo"
          onCancel={() => setShowReplace(false)}
          onSubmit={() => startTransition(async () => {
            setError(null);
            const r = await createReplacementRevisionFromAccepted(revisionId, comment);
            if ('error' in r && r.error) setError(r.error);
            else if ('newRevisionId' in r && r.newRevisionId) {
              window.location.href = `/dashboard/oficina-tecnica/${projectId}/revisiones/${r.newRevisionId}`;
            }
          })}
          disabled={isPending || !comment.trim()}
        >
          <p className="text-[11px] text-gray-500">
            Duplica esta revisión a una nueva en Borrador. La original queda <strong>reemplazada</strong> y su caso de Compras B (si existe) queda pausado/superseded.
          </p>
          <Field label="Motivo del reemplazo (obligatorio)">
            <textarea value={comment} onChange={(e) => setComment(e.target.value)} rows={3} className={inputCls} />
          </Field>
        </Form>
      )}
    </div>
  );
}

// ── UI helpers ──────────────────────────────────────────────────────────────

const inputCls = 'mt-0.5 w-full rounded border border-gray-300 px-2 py-1 text-xs focus:border-gray-500 focus:outline-none';

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="block">
      <span className="text-[10px] font-medium uppercase tracking-wider text-gray-500">{label}</span>
      {children}
    </label>
  );
}

function Form({
  title, submitLabel, onCancel, onSubmit, disabled, children,
}: {
  title: string;
  submitLabel: string;
  onCancel: () => void;
  onSubmit: () => void;
  disabled?: boolean;
  children: React.ReactNode;
}) {
  return (
    <div className="mt-3 rounded-md border border-gray-200 bg-gray-50 px-3 py-3 space-y-2">
      <div className="text-xs font-semibold text-gray-700">{title}</div>
      {children}
      <div className="flex justify-end gap-2 pt-1">
        <button
          type="button"
          onClick={onCancel}
          className="text-[11px] text-gray-500 hover:text-gray-800 px-2.5 py-1 rounded"
        >
          Cancelar
        </button>
        <button
          type="button"
          onClick={onSubmit}
          disabled={disabled}
          className="text-[11px] font-medium bg-gray-900 text-white px-3 py-1.5 rounded hover:bg-gray-800 disabled:opacity-50"
        >
          {submitLabel}
        </button>
      </div>
    </div>
  );
}

function Btn({
  children, onClick, disabled, variant = 'default',
}: {
  children: React.ReactNode;
  onClick: () => void;
  disabled?: boolean;
  variant?: 'default' | 'emerald' | 'amber' | 'red' | 'teal' | 'gray';
}) {
  const v: Record<string, string> = {
    default: 'border-gray-300 text-gray-700 hover:bg-gray-50',
    emerald: 'border-emerald-300 text-emerald-700 hover:bg-emerald-50',
    amber:   'border-amber-300 text-amber-700 hover:bg-amber-50',
    red:     'border-red-300 text-red-700 hover:bg-red-50',
    teal:    'border-teal-300 text-teal-700 hover:bg-teal-50',
    gray:    'border-gray-200 text-gray-500 hover:bg-gray-50',
  };
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      className={`text-[11px] font-medium border rounded px-2.5 py-1 transition-colors disabled:opacity-50 ${v[variant]}`}
    >
      {children}
    </button>
  );
}

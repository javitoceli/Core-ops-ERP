'use client';

// ── ReasonPromptModal — confirmación in-app con motivo OPCIONAL ──────────────
// Modal centrado (reusa components/ui/Modal) para acciones que piden un motivo
// rellenable o vacío y NO frenan si está vacío (cancelar pedido, cerrar/archivar
// obra). Reemplaza window.confirm/prompt (prohibidos). El padre maneja la acción;
// este componente sólo recoge el motivo y dispara onConfirm(reason).

import { useState } from 'react';
import { Modal } from '@/components/ui/Modal';

export function ReasonPromptModal({
  title, message, confirmLabel, danger, placeholder, onConfirm, onClose,
}: {
  title: string;
  message: string;
  confirmLabel: string;
  danger?: boolean;
  placeholder?: string;
  onConfirm: (reason: string) => void;
  onClose: () => void;
}) {
  const [reason, setReason] = useState('');

  return (
    <Modal onClose={onClose} ariaLabel={title}>
      <div className="w-full max-w-md rounded-modal border border-line-2 bg-card p-4 shadow-modal">
        <h3 className="mb-1 text-ui-body font-semibold text-fg">{title}</h3>
        <p className="mb-3 text-ui-base leading-relaxed text-muted">{message}</p>
        <textarea
          value={reason}
          onChange={(e) => setReason(e.target.value)}
          rows={3}
          placeholder={placeholder ?? 'Motivo (opcional)…'}
          className="w-full resize-none rounded-input border border-line-2 bg-inset px-2.5 py-1.5 text-ui-base text-fg placeholder:text-faint transition-theme focus:border-accent focus:outline-none"
          autoFocus
        />
        <div className="mt-3 flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded-btn border border-line-2 bg-surface-2 px-3 py-1.5 text-ui-base font-medium text-fg transition-theme duration-200 hover:bg-raise"
          >
            Volver
          </button>
          <button
            type="button"
            onClick={() => onConfirm(reason)}
            className={[
              'rounded-btn px-3 py-1.5 text-ui-base font-medium text-white transition-theme duration-200 hover:brightness-110',
              danger ? 'bg-neg' : 'border border-cta-border bg-cta-bg',
            ].join(' ')}
          >
            {confirmLabel}
          </button>
        </div>
      </div>
    </Modal>
  );
}

'use client';

import { useCallback, useState } from 'react';
import { Modal } from './Modal';

export type ConfirmOptions = {
  title?: string;
  message: string;
  confirmLabel?: string;
  cancelLabel?: string;
  /** Tiñe el botón de confirmación en rojo (acción destructiva). */
  danger?: boolean;
};

type Pending = { opts: ConfirmOptions; resolve: (ok: boolean) => void };

/**
 * Reemplazo in-app de `window.confirm` (prohibido por CLAUDE.md).
 *
 * Devuelve `confirm(opts) => Promise<boolean>` y el elemento `confirmModal` que
 * el componente debe renderizar en su árbol. El modal es centrado, no bloquea el
 * event loop y es estilable. Patrón semilla: el `ConfirmState` in-app de
 * `CompositeEditorClient`.
 *
 * Uso:
 *   const { confirm, confirmModal } = useConfirmModal();
 *   async function onDelete() {
 *     if (!(await confirm({ message: '¿Borrar?', danger: true }))) return;
 *     // … acción …
 *   }
 *   return (<div>… {confirmModal}</div>);
 */
export function useConfirmModal() {
  const [pending, setPending] = useState<Pending | null>(null);

  const confirm = useCallback(
    (opts: ConfirmOptions) => new Promise<boolean>((resolve) => setPending({ opts, resolve })),
    [],
  );

  const settle = useCallback((ok: boolean) => {
    setPending((p) => {
      if (p) p.resolve(ok);
      return null;
    });
  }, []);

  const confirmModal = pending ? (
    <Modal onClose={() => settle(false)} ariaLabel={pending.opts.title ?? 'Confirmar'}>
      <div className="w-full max-w-sm rounded-modal border border-line-2 bg-card p-4 shadow-modal">
        {pending.opts.title && (
          <h3 className="mb-1 text-ui-body font-semibold text-fg">{pending.opts.title}</h3>
        )}
        <p className="mb-4 text-ui-base leading-relaxed text-muted">{pending.opts.message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => settle(false)}
            className="rounded-btn border border-line-2 bg-surface-2 px-3 py-1.5 text-ui-base font-medium text-fg transition-theme duration-200 hover:bg-raise"
          >
            {pending.opts.cancelLabel ?? 'Cancelar'}
          </button>
          <button
            type="button"
            onClick={() => settle(true)}
            className={[
              'rounded-btn px-3 py-1.5 text-ui-base font-medium text-white transition-theme duration-200 hover:brightness-110',
              pending.opts.danger
                ? 'bg-neg'
                : 'border border-cta-border bg-cta-bg',
            ].join(' ')}
          >
            {pending.opts.confirmLabel ?? 'Confirmar'}
          </button>
        </div>
      </div>
    </Modal>
  ) : null;

  return { confirm, confirmModal };
}

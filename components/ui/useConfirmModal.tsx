'use client';

import { useCallback, useState } from 'react';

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
    <div
      className="fixed inset-0 z-[100] flex items-center justify-center bg-black/30 p-4"
      onClick={() => settle(false)}
      role="presentation"
    >
      <div
        className="w-full max-w-sm rounded-lg border border-gray-200 bg-white p-4 shadow-xl"
        role="dialog"
        aria-modal="true"
        onClick={(e) => e.stopPropagation()}
      >
        {pending.opts.title && (
          <h3 className="mb-1 text-sm font-semibold text-gray-900">{pending.opts.title}</h3>
        )}
        <p className="mb-4 text-[12px] leading-relaxed text-gray-600">{pending.opts.message}</p>
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={() => settle(false)}
            className="rounded-md border border-gray-200 bg-white px-3 py-1.5 text-[12px] font-medium text-gray-600 hover:bg-gray-50"
          >
            {pending.opts.cancelLabel ?? 'Cancelar'}
          </button>
          <button
            type="button"
            onClick={() => settle(true)}
            className={[
              'rounded-md px-3 py-1.5 text-[12px] font-medium text-white',
              pending.opts.danger ? 'bg-red-600 hover:bg-red-700' : 'bg-gray-900 hover:bg-gray-700',
            ].join(' ')}
          >
            {pending.opts.confirmLabel ?? 'Confirmar'}
          </button>
        </div>
      </div>
    </div>
  ) : null;

  return { confirm, confirmModal };
}

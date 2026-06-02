'use client';

// ── components/ui/Modal.tsx ─────────────────────────────────────────────────
// Modal base sobre <dialog> nativo (Master Plan §7 / CLAUDE.md §4; FD4/FD8).
// Reemplaza el patrón previo de overlay con <div className="fixed inset-0">:
// usar showModal() del <dialog> nos da GRATIS focus trap, aria-modal y cierre
// con ESC, sin dependencias nuevas.
//
// API pensada para migración 1:1 desde el ModalOverlay previo: el modal se
// MUESTRA mientras está montado (showModal en el effect de montaje) y se cierra
// al desmontar. Los consumidores siguen renderizándolo condicionalmente
// (p. ej. `if (!state) return null`), igual que antes.
//
// SSR (Next 15): showModal() solo existe en el cliente; por eso este es un
// 'use client' y la apertura va en useEffect (post-hidratación), nunca en render.

import { useEffect, useRef, type ReactNode } from 'react';

export type ModalProps = {
  /** Se llama al cerrar por ESC (cancel nativo) o click en el backdrop. */
  onClose?: () => void;
  /** Etiqueta accesible si el contenido no tiene un heading propio. */
  ariaLabel?: string;
  children: ReactNode;
};

export function Modal({ onClose, ariaLabel, children }: ModalProps) {
  const ref = useRef<HTMLDialogElement>(null);

  useEffect(() => {
    const dlg = ref.current;
    if (dlg && !dlg.open) dlg.showModal();
    return () => {
      if (dlg?.open) dlg.close();
    };
  }, []);

  return (
    <dialog
      ref={ref}
      aria-label={ariaLabel}
      // ESC dispara el evento `cancel`; lo prevenimos y delegamos en onClose
      // para que el estado del padre quede consistente (no doble cierre).
      onCancel={(e) => {
        e.preventDefault();
        onClose?.();
      }}
      // Click en el backdrop: el target es el propio <dialog> (el contenido va en
      // un hijo que detiene la propagación), así que cerramos.
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose?.();
      }}
      className="m-auto border-0 bg-transparent p-0 [&::backdrop]:bg-black/30"
    >
      <div onClick={(e) => e.stopPropagation()}>{children}</div>
    </dialog>
  );
}

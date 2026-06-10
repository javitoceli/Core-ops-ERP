'use client';

// ── components/ui/CenteredOverlay.tsx ────────────────────────────────────────
// Overlay modal CENTRADO para paneles de trabajo (Análisis de revisión y
// Resumen del cómputo de OT): backdrop atenuado + blur sobre la vista, panel
// centrado con scroll interno (lo aporta el hijo), ESC y click afuera cierran,
// hint "Esc para cerrar" bajo el panel. Fuente única del shell: los paneles
// ponen su card como children (tamaño/animación propios).
//
// Excepción declarada (Master Plan §1 / DS §7): NO usa components/ui/Modal.tsx
// (<dialog> nativo + showModal) a propósito — el top layer del <dialog> pinta
// por encima de TODO el documento y taparía los popovers portal-based a
// document.body que viven dentro de estos paneles (p. ej. CompositeTooltip).
// Este overlay queda en el flujo normal de stacking (z-50) y los portales
// siguen visibles. A cambio repone a mano lo que el <dialog> da gratis:
// role="dialog" + aria-modal + cierre por ESC. (Sin focus trap: aceptado para
// estos paneles de trabajo, igual que su overlay previo.)
//
// Se muestra mientras está montado (los consumidores siguen con su
// `if (!open) return null`, misma convención que Modal.tsx). El backdrop es
// negro translúcido fijo (no token): mismo rol en los 3 temas, y al no venir
// de una var() no pisa el anti-bug de theming. Animaciones sólo de
// opacity/transform, gateadas con motion-safe.

import { useEffect, type ReactNode } from 'react';

export type CenteredOverlayProps = {
  /** Se llama al cerrar por ESC o click en el backdrop. */
  onClose: () => void;
  /** Etiqueta accesible del diálogo. */
  ariaLabel: string;
  children: ReactNode;
};

export function CenteredOverlay({ onClose, ariaLabel, children }: CenteredOverlayProps) {
  useEffect(() => {
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') onClose();
    }
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={ariaLabel}
      className="fixed inset-0 z-50 flex flex-col items-center justify-center gap-2.5 bg-black/45 p-6 backdrop-blur-md motion-safe:animate-fade-in"
      // Sólo el click directo en el backdrop cierra (los clicks del contenido
      // no burbujean como target === currentTarget; sin stopPropagation manual).
      onClick={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      {children}
      {/* Hint sobre el backdrop (siempre oscuro por el dim) — excepción declarada
         al DS: blanco translúcido, igual que el subtítulo del CTA sobre --cta-bg. */}
      <p className="shrink-0 text-ui-sm font-medium text-white/55">Esc para cerrar</p>
    </div>
  );
}

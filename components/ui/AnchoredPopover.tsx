'use client';

// ── AnchoredPopover ──────────────────────────────────────────────────────────
// Popover por PORTAL anclado a un elemento (celda/botón): position fixed,
// auto-flip arriba/abajo según espacio, reposición en scroll/resize, cierre
// por click afuera / Escape / anchor fuera del viewport. Mismo criterio que
// los selectores inline del cómputo (portal + auto-flip) pero como componente
// base reutilizable: el caller maneja el estado `open` y el trigger; acá vive
// sólo el posicionamiento y el ciclo de cierre.

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';

type Pos = { top: number; left: number; width: number; maxHeight: number };

export default function AnchoredPopover({
  anchorEl,
  open,
  onClose,
  minWidth = 220,
  desiredHeight = 240,
  closeOnEscape = true,
  children,
}: {
  /** Elemento ancla (el trigger clickeado). El caller lo captura en el onClick. */
  anchorEl: HTMLElement | null;
  open: boolean;
  onClose: () => void;
  minWidth?: number;
  desiredHeight?: number;
  /** false → el caller maneja Escape él mismo (ej. cancelar sin guardar). */
  closeOnEscape?: boolean;
  children: React.ReactNode;
}) {
  const [pos, setPos] = useState<Pos | null>(null);
  const panelRef = useRef<HTMLDivElement>(null);

  const computePos = useCallback((): Pos | null => {
    if (!anchorEl) return null;
    const rect = anchorEl.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
    const safeMargin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - safeMargin;
    const spaceAbove = rect.top - safeMargin;
    const width = Math.max(minWidth, rect.width);
    // No desbordar el borde derecho del viewport.
    const left = Math.min(rect.left, Math.max(safeMargin, window.innerWidth - width - safeMargin));
    if (spaceBelow >= desiredHeight || spaceBelow >= spaceAbove) {
      return {
        top: rect.bottom + 2, left, width,
        maxHeight: Math.max(80, Math.min(desiredHeight, spaceBelow)),
      };
    }
    const maxHeight = Math.max(80, Math.min(desiredHeight, spaceAbove));
    return { top: rect.top - maxHeight - 2, left, width, maxHeight };
  }, [anchorEl, minWidth, desiredHeight]);

  useEffect(() => {
    if (!open || !anchorEl) return;
    const p = computePos();
    if (!p) { onClose(); return; }
    setPos(p);

    function update() {
      const next = computePos();
      if (!next) { onClose(); return; }
      setPos(next);
    }
    function onDocPointerDown(e: MouseEvent) {
      const t = e.target as Node;
      if (panelRef.current?.contains(t)) return;
      if (anchorEl?.contains(t)) return;
      onClose();
    }
    function onKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape' && closeOnEscape) onClose();
    }
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update, { passive: true });
    document.addEventListener('mousedown', onDocPointerDown);
    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
      document.removeEventListener('mousedown', onDocPointerDown);
      document.removeEventListener('keydown', onKeyDown);
    };
  }, [open, anchorEl, computePos, onClose, closeOnEscape]);

  if (!open || !anchorEl || !pos) return null;

  return createPortal(
    <div
      ref={panelRef}
      className="fixed z-[9999] overflow-y-auto rounded border border-line bg-surface shadow-lg"
      style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
    >
      {children}
    </div>,
    document.body,
  );
}

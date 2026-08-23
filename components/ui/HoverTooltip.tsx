'use client';

// ── components/ui/HoverTooltip — tooltip de hover por encima de TODO ──────────
// Burbuja de hover renderizada por PORTAL a document.body (position:fixed, z alto),
// nunca recortada por overflow/scroll/paneles (regla app-wide, Design System §8).
// Coords desde getBoundingClientRect del trigger. Texto corto (1–2 líneas).

import { useState, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';

export function HoverTooltip({
  label, children, className,
}: {
  label: string;
  children: ReactNode;
  className?: string;
}) {
  const [pos, setPos] = useState<{ x: number; y: number } | null>(null);
  const ref = useRef<HTMLSpanElement>(null);

  function show() {
    const r = ref.current?.getBoundingClientRect();
    if (r) setPos({ x: r.left + r.width / 2, y: r.top });
  }

  return (
    <span
      ref={ref}
      onMouseEnter={show}
      onMouseLeave={() => setPos(null)}
      className={`inline-flex ${className ?? ''}`}
    >
      {children}
      {pos &&
        typeof document !== 'undefined' &&
        createPortal(
          <span
            style={{ position: 'fixed', left: pos.x, top: pos.y - 8, transform: 'translate(-50%, -100%)' }}
            className="pointer-events-none z-[100] max-w-xs whitespace-pre-line rounded-input border border-line-2 bg-card px-2 py-1 text-ui-sm leading-snug text-fg shadow-pop"
          >
            {label}
          </span>,
          document.body,
        )}
    </span>
  );
}

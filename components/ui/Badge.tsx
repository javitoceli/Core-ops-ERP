// ── components/ui/Badge.tsx ─────────────────────────────────────────────────
// Badge de estado base reutilizable (Master Plan §5 "convención visual" / §7).
// Envuelve TONE_BADGE_CLASS (fuente única de tonos en lib/priceMaturity) con el
// markup común que estaba duplicado en cada tabla (SearchSection,
// RevisionAnalysisPanel, etc.): borde + fondo claro + texto coloreado por tono.

import type { ReactNode } from 'react';
import { TONE_BADGE_CLASS, type MaturityTone } from '@/lib/priceMaturity';

export type BadgeProps = {
  tone: MaturityTone;
  children: ReactNode;
  /** Extras puntuales (ej. ring de selección); se concatena al final. */
  className?: string;
};

export function Badge({ tone, children, className = '' }: BadgeProps) {
  return (
    <span
      className={`inline-block text-ui-label border rounded-chip px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[tone]} ${className}`}
    >
      {children}
    </span>
  );
}

'use client';

// ── PctComparison — comparación de un precio contra una referencia (3.a) ────
// Fuente única (§7) del widget "vs cotizado base / vs actualizado": porcentaje
// coloreado (rojo = sobrecosto, verde = mejora) con el monto en pesos SOLO en
// tooltip — no se muestran pesos y porcentaje a la vez. Lo consumen la celda
// del slot (ItemGridRow) y el editor (SlotEditor).

import { HoverTooltip } from '@/components/ui/HoverTooltip';
import { fmt } from './caseShared';

export function PctComparison({ label, value, reference, className }: {
  label: string;
  /** Neto efectivo a comparar. */
  value: number;
  /** Referencia contra la que se compara (null/0 = no se muestra). */
  reference: number | null;
  className?: string;
}) {
  if (reference == null || reference <= 0 || !(value > 0)) return null;
  const pct = ((value - reference) / reference) * 100;
  const neutral = Math.abs(pct) < 0.05;
  const cls = neutral ? 'text-faint' : pct > 0 ? 'text-neg' : 'text-pos';
  const sign = pct > 0 ? '+' : pct < 0 ? '−' : '';
  const money = value - reference;
  return (
    <HoverTooltip
      label={`${label}: ${money > 0 ? '+' : money < 0 ? '−' : ''}${fmt(Math.abs(money))} (referencia ${fmt(reference)})`}
      className={className}
    >
      <span className={`cursor-help tabular-nums ${cls}`}>
        {label}: {sign}{Math.abs(pct).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
      </span>
    </HoverTooltip>
  );
}

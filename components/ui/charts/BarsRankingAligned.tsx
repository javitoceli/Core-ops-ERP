// ── components/ui/charts/BarsRankingAligned.tsx ──────────────────────────────
// Ranking horizontal en cascada con COLUMNAS ALINEADAS (nombre · barra · monto ·
// %), variante "aligned" del handoff Análisis/Resumen. El líder va en acento;
// las filas pueden traer color propio (p. ej. teal para secciones de M.O.),
// un tag de tipo y una bandera de alerta (rubros con ítems sin precio).
// Los montos llegan ya formateados (el componente no asume moneda).

import { TriangleAlert } from 'lucide-react';

type Row = {
  label: string;
  /** Ancho de barra 0–100, relativo al máximo del set (lo decide el caller). */
  barPct: number;
  valueLabel: string;
  pctLabel: string;
  /** Color de la barra. Default: líder --accent, resto --bar-fill. */
  color?: string;
  /** Tag chico junto al nombre (p. ej. "MdO"). */
  tag?: string;
  /** Bandera de alerta junto al nombre (ítems sin precio en el rubro). */
  flag?: boolean;
  flagTitle?: string;
};

export default function BarsRankingAligned({ rows }: { rows: Row[] }) {
  return (
    <div className="flex flex-col gap-3">
      {rows.map((r, i) => {
        const lead = i === 0;
        const barColor = r.color ?? (lead ? 'var(--accent)' : 'var(--bar-fill)');
        return (
          <div
            key={`${r.label}-${i}`}
            className="grid grid-cols-[120px_1fr_110px_46px] items-center gap-3"
          >
            <span className="flex min-w-0 items-center gap-1.5 text-ui-base font-semibold text-fg">
              <span className="truncate" title={r.label}>{r.label}</span>
              {r.tag && (
                <span className="shrink-0 rounded-chip border border-line px-1 py-px text-[9.5px] font-bold tracking-wide text-faint">
                  {r.tag}
                </span>
              )}
              {r.flag && (
                <TriangleAlert
                  size={14}
                  strokeWidth={2}
                  className="shrink-0 text-warn"
                  aria-label={r.flagTitle ?? 'Con ítems sin precio'}
                />
              )}
            </span>
            <div className="h-[9px] overflow-hidden rounded-full bg-bar-track">
              <span
                className="block h-full rounded-full"
                style={{ width: `${Math.max(0, Math.min(100, r.barPct))}%`, background: barColor }}
              />
            </div>
            <span className="text-right text-ui-base font-bold tabular-nums text-fg">
              {r.valueLabel}
            </span>
            <span
              className={`text-right text-ui-base tabular-nums ${
                lead ? 'font-bold text-accent-ink' : 'text-muted'
              }`}
            >
              {r.pctLabel}
            </span>
          </div>
        );
      })}
    </div>
  );
}

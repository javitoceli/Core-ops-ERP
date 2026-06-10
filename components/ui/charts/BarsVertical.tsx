// ── components/ui/charts/BarsVertical.tsx ────────────────────────────────────
// Barras verticales comparativas con EJE EN % (0–100), no en pesos: cada grupo
// (p. ej. un nivel) compite por composición porcentual, comparable sin importar
// su tamaño absoluto. Data-driven: grupos con N barras { pct, color }.
// Grilla 0/50/100 punteada; valor arriba de cada barra.

import type { ReactNode } from 'react';

type Bar = { pct: number; color: string; label?: string };
type Group = { label: ReactNode; bars: Bar[] };

export default function BarsVertical({
  groups,
  height = 168,
}: {
  groups: Group[];
  height?: number;
}) {
  return (
    <div className="flex flex-col gap-2" role="img" aria-label="Comparación porcentual">
      <div className="relative ml-11 border-b border-l border-line-2" style={{ height }}>
        {[0, 50, 100].map((g) => (
          <div
            key={g}
            className="absolute inset-x-0 border-t border-dashed border-line"
            style={{ top: `${100 - g}%` }}
          >
            <b className="absolute -left-11 -top-[7px] w-9 text-right text-[9px] font-medium tabular-nums text-faint">
              {g}%
            </b>
          </div>
        ))}
        <div className="absolute inset-0 flex items-end justify-around px-1.5">
          {groups.map((grp, gi) => (
            <div
              key={gi}
              className="flex h-full max-w-[150px] flex-1 items-end justify-center gap-2"
            >
              {grp.bars.map((b, bi) => {
                const clamped = Math.max(0, Math.min(100, b.pct));
                return (
                  <div
                    key={bi}
                    title={b.label}
                    className="relative w-[30px] rounded-t-[5px]"
                    style={{
                      height: `${clamped}%`,
                      minHeight: 3,
                      background: b.color,
                    }}
                  >
                    <span
                      className="absolute -top-4 left-1/2 -translate-x-1/2 whitespace-nowrap text-[9.5px] font-bold tabular-nums"
                      style={{ color: b.color }}
                    >
                      {Math.round(clamped)}%
                    </span>
                  </div>
                );
              })}
            </div>
          ))}
        </div>
      </div>
      <div className="ml-11 flex justify-around px-1.5">
        {groups.map((grp, gi) => (
          <div
            key={gi}
            className="max-w-[150px] flex-1 text-center text-ui-sm font-semibold text-muted"
          >
            {grp.label}
          </div>
        ))}
      </div>
    </div>
  );
}

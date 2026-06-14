// ── components/ui/charts/RadarChart.tsx ──────────────────────────────────────
// Radar / araña data-driven (reimplementación React del buildRadars() del
// handoff Análisis/Resumen). Dibuja la "mancha" de concentración de costo por
// rubro: anillos de grilla, ejes, etiquetas con % y polígono de valores.
// Tokens por var(--…) para los 3 temas. Requiere ≥ 3 ejes (con menos, el
// polígono degenera: el caller decide el fallback).

type Axis = {
  label: string;
  /** Valor en la unidad del eje (típicamente % del total). */
  value: number;
  /** Eje destacado (etiqueta en --text en vez de --muted). */
  hot?: boolean;
};

export default function RadarChart({
  axes,
  max,
  valueSuffix = '%',
}: {
  axes: Axis[];
  /** Valor del anillo exterior. Default: máximo del set redondeado a la decena. */
  max?: number;
  valueSuffix?: string;
}) {
  const n = axes.length;
  if (n < 3) return null;

  const W = 340;
  const H = 280;
  const cx = 170;
  const cy = 138;
  const R = 96;
  const LR = R + 24;
  const rings = [0.25, 0.5, 0.75, 1];
  const effMax = Math.max(1, max ?? Math.ceil(Math.max(...axes.map((a) => a.value)) / 10) * 10);

  function pt(i: number, r: number): [number, number] {
    const a = ((-90 + (i * 360) / n) * Math.PI) / 180;
    return [cx + r * Math.cos(a), cy + r * Math.sin(a)];
  }
  const fmt = (v: number) => v.toFixed(1);

  const ringPolys = rings.map((rr) =>
    axes.map((_, i) => pt(i, R * rr).map(fmt).join(',')).join(' '),
  );
  const valuePoly = axes
    .map((a, i) => pt(i, R * Math.min(1, a.value / effMax)).map(fmt).join(','))
    .join(' ');

  return (
    <div className="w-full" role="img" aria-label="Mapa de rubros">
      <svg viewBox={`0 0 ${W} ${H}`} className="block h-auto w-full overflow-visible">
        {ringPolys.map((points, ri) => (
          <polygon
            key={ri}
            points={points}
            fill="none"
            style={{ stroke: ri === rings.length - 1 ? 'var(--line-2)' : 'var(--line)' }}
          />
        ))}
        <text
          x={cx + 3}
          y={cy - R + 2}
          fontSize={8}
          style={{ fill: 'var(--faint)' }}
        >
          {effMax}{valueSuffix}
        </text>
        {axes.map((a, i) => {
          const pe = pt(i, R);
          const pl = pt(i, LR);
          let anchor: 'start' | 'middle' | 'end' = 'middle';
          if (pl[0] > cx + 6) anchor = 'start';
          else if (pl[0] < cx - 6) anchor = 'end';
          const dy = pl[1] < cy - 6 ? -2 : pl[1] > cy + 6 ? 9 : 3;
          return (
            <g key={i}>
              <line
                x1={cx} y1={cy} x2={fmt(pe[0])} y2={fmt(pe[1])}
                style={{ stroke: 'var(--line)' }}
              />
              <text
                x={fmt(pl[0])} y={fmt(pl[1] + dy)}
                textAnchor={anchor}
                fontSize={10.5}
                fontWeight={600}
                style={{ fill: a.hot ? 'var(--text)' : 'var(--muted)' }}
              >
                {a.label}
              </text>
              <text
                x={fmt(pl[0])} y={fmt(pl[1] + dy + 11)}
                textAnchor={anchor}
                fontSize={9.5}
                fontWeight={700}
                className="tabular-nums"
                style={{ fill: 'var(--accent-ink)' }}
              >
                {Math.round(a.value)}{valueSuffix}
              </text>
            </g>
          );
        })}
        <polygon
          points={valuePoly}
          strokeWidth={2}
          strokeLinejoin="round"
          style={{
            fill: 'color-mix(in srgb, var(--accent) 22%, transparent)',
            stroke: 'var(--accent)',
          }}
        />
        {axes.map((a, i) => {
          const p = pt(i, R * Math.min(1, a.value / effMax));
          return (
            <circle key={i} cx={fmt(p[0])} cy={fmt(p[1])} r={2.6} style={{ fill: 'var(--accent)' }} />
          );
        })}
      </svg>
    </div>
  );
}

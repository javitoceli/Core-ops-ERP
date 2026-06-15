import { LineChart } from 'lucide-react';

// ── PriceHistoryChart ───────────────────────────────────────────────────────
// Evolución semanal del MEJOR precio (menor) de un ítem: una curva con puntos por
// semana, el último agrandado, stats mín/máx + %var y las fechas de los extremos.
// Porta `.hist`/`histChart()` del mockup compras-a-carga-precios-v2 a un componente
// tokenizado (3 temas). La serie real la cablea una tanda posterior; hasta entonces
// llega `series=[]` y se muestra el placeholder.
//
// La curva (polyline + área) y los dots son DATO (no decoración): SVG con
// `var(--accent)` y posiciones por `style`. El resto consume utilidades de token.
// Números en `tabular-nums` (Inter), nunca font-mono.

export type PricePoint = { ars: number; provider: string; date: string };

function fmtArs(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

export function PriceHistoryChart({ series }: { series: PricePoint[] }) {
  // Placeholder: sin serie o con un solo punto no hay "evolución" que mostrar.
  if (series.length < 2) {
    return (
      <div className="rounded-card border border-line bg-surface-2 p-[13px]">
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-label text-muted">
          <LineChart size={13} strokeWidth={2} className="text-faint" aria-hidden />
          Historial de precio (menor)
        </div>
        <p className="mt-[11px] text-[11.5px] leading-normal text-faint">
          Abrí un ítem con precios cargados para ver cómo evolucionó su mejor precio,
          semana a semana.
        </p>
      </div>
    );
  }

  const W = 100;
  const H = 100;
  const vals = series.map((p) => p.ars);
  const mx = Math.max(...vals);
  const mn = Math.min(...vals);
  // pad = 30% del rango; anti-NaN: serie plana o todo en 0 → pad=1, denominador≠0.
  const pad = (mx - mn) * 0.3 || 1;
  const lo = mn - pad;
  const hi = mx + pad;
  const denom = hi - lo || 1;

  const X = (i: number) => (i / (series.length - 1)) * W;
  const Y = (v: number) => H - ((v - lo) / denom) * H;

  const coords = series.map((p, i) => `${X(i).toFixed(1)},${Y(p.ars).toFixed(1)}`);
  const line = coords.join(' ');
  const area = `0,${H} ${line} ${W},${H}`;

  const first = series[0].ars;
  const last = series[series.length - 1].ars;
  const delta = first !== 0 ? Math.round(((last - first) / first) * 100) : 0;
  const up = delta >= 0;

  return (
    <div className="rounded-card border border-line bg-surface-2 p-[13px]">
      <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-label text-muted">
        <LineChart size={13} strokeWidth={2} className="text-faint" aria-hidden />
        Historial de precio (menor)
        <span className="ml-auto text-[10px] font-medium normal-case tracking-normal text-faint">
          del ítem · semanal
        </span>
      </div>

      {/* Riel con curva + dots posicionados (dato → style). */}
      <div
        role="img"
        aria-label={`Historial de precio: mínimo ${fmtArs(mn)}, máximo ${fmtArs(mx)}, ${up ? '+' : ''}${delta}% en ${series.length} semanas`}
        className="relative mt-3.5 h-[66px]"
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 block h-full w-full overflow-visible"
          aria-hidden
        >
          <polygon
            points={area}
            fill="color-mix(in srgb, var(--accent) 12%, transparent)"
          />
          <polyline
            points={line}
            fill="none"
            stroke="var(--accent)"
            strokeWidth="1.6"
            vectorEffect="non-scaling-stroke"
          />
        </svg>
        {series.map((p, i) => {
          const isLast = i === series.length - 1;
          return (
            <div
              key={`${p.date}-${i}`}
              className="group absolute z-[2] h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface-2 bg-accent hover:z-[7]"
              style={{
                left: `${X(i).toFixed(1)}%`,
                top: `${Y(p.ars).toFixed(1)}%`,
                ...(isLast
                  ? { boxShadow: '0 0 0 4px color-mix(in srgb, var(--accent) 20%, transparent)' }
                  : {}),
              }}
            >
              {/* tooltip: precio · proveedor · fecha */}
              <div className="pointer-events-none absolute bottom-3.5 left-1/2 z-[6] -translate-x-1/2 whitespace-nowrap rounded-input border border-line-2 bg-card px-1.5 py-1 text-[10.5px] font-semibold text-fg opacity-0 transition-opacity duration-150 group-hover:opacity-100">
                <span className="tabular-nums">{fmtArs(p.ars)}</span> · {p.provider} ·{' '}
                <span className="tabular-nums">{p.date}</span>
              </div>
            </div>
          );
        })}
      </div>

      {/* stats mín/máx · %var */}
      <div className="mt-2.5 flex justify-between text-[10.5px] text-muted">
        <span>
          mín <span className="font-semibold tabular-nums text-fg">{fmtArs(mn)}</span> · máx{' '}
          <span className="font-semibold tabular-nums text-fg">{fmtArs(mx)}</span>
        </span>
        <span className={`font-semibold tabular-nums ${up ? 'text-neg' : 'text-pos'}`}>
          {up ? '▲ +' : '▼ '}
          {delta}% ({series.length} sem)
        </span>
      </div>

      {/* fechas de los extremos */}
      <div className="mt-[5px] flex justify-between text-[9px] tabular-nums text-faint">
        <span>{series[0].date}</span>
        <span>{series[series.length - 1].date}</span>
      </div>
    </div>
  );
}

'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { LineChart } from 'lucide-react';

// ── PriceHistoryChart ───────────────────────────────────────────────────────
// Evolución del MEJOR precio (menor) de un ítem: una curva con puntos, el último
// agrandado, stats mín/máx + %var y las fechas de los extremos. Recibe la serie
// COMPLETA (semanal) y la transforma internamente según la granularidad activa
// (Semana / Mes / Año): la vista Semana ventanea a las últimas 52 semanas (~12
// meses); Mes y Año agregan toda la serie por bucket tomando el MENOR `ars` de
// cada bucket (es un historial de "precio menor"). Con < 2 puntos en la vista
// resultante → placeholder.
//
// La curva (polyline + área) y los dots son DATO (no decoración): SVG con
// `var(--accent)` y posiciones por `style`. El resto consume utilidades de token.
// Números/fechas en `tabular-nums` (Inter), nunca font-mono.
//
// Tooltip por PORTAL a `document.body` (position: fixed, z-index alto): escapa de
// cualquier contenedor con `overflow`/scrollbar del gadget, así la burbuja de
// hover SIEMPRE se lee por encima de todo. Las coords salen del
// `getBoundingClientRect()` del dot en `onMouseEnter` y se clampean al viewport.

export type PricePoint = { ars: number; provider: string; date: string };

type Granularity = 'week' | 'month' | 'year';

function fmtArs(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

// ── Fechas en formato argentino, inline (sin acoplar a helpers de compras-a) ──
// `date` llega como 'YYYY-MM-DD'. Se ancla a mediodía local para evitar saltos de
// día por zona horaria al parsear un ISO sin hora.
function fmtDate(date: string, g: Granularity): string {
  const d = new Date(date + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return date;
  if (g === 'year') {
    return d.toLocaleDateString('es-AR', { year: 'numeric' });
  }
  if (g === 'month') {
    return d.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' });
  }
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

// ── Agregación pura por bucket: menor `ars` de cada bucket conservando proveedor
// y fecha de ESE punto menor. `key` mapea un punto a su bucket (YYYY-MM / YYYY).
function bucketMin(series: PricePoint[], key: (p: PricePoint) => string): PricePoint[] {
  const best = new Map<string, PricePoint>();
  for (const p of series) {
    const k = key(p);
    const cur = best.get(k);
    if (!cur || p.ars < cur.ars) best.set(k, p);
  }
  // Orden cronológico ascendente por clave de bucket (YYYY-MM / YYYY ordenan lexicográfico).
  return [...best.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([, p]) => p);
}

function bucketByMonth(series: PricePoint[]): PricePoint[] {
  return bucketMin(series, (p) => p.date.slice(0, 7)); // YYYY-MM
}

function bucketByYear(series: PricePoint[]): PricePoint[] {
  return bucketMin(series, (p) => p.date.slice(0, 4)); // YYYY
}

function windowLastN<T>(arr: T[], n: number): T[] {
  return arr.length > n ? arr.slice(arr.length - n) : arr;
}

const GRAN_LABEL: Record<Granularity, string> = {
  week: 'Semana',
  month: 'Mes',
  year: 'Año',
};

const SUBTITLE: Record<Granularity, string> = {
  week: 'del ítem · semanal',
  month: 'del ítem · mensual',
  year: 'del ítem · anual',
};

// Tooltip portaleado: fixed sobre el punto, centrado y clampeado al viewport.
function HoverTip({ x, y, content }: { x: number; y: number; content: React.ReactNode }) {
  if (typeof document === 'undefined') return null;
  const PAD = 6;
  const left = Math.min(Math.max(x, 80), window.innerWidth - 80);
  const top = Math.max(y - 10, PAD);
  return createPortal(
    <div
      className="pointer-events-none fixed z-[9999] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-input border border-line-2 bg-card px-1.5 py-1 text-[10.5px] font-semibold text-fg shadow-pop"
      style={{ left, top }}
    >
      {content}
    </div>,
    document.body,
  );
}

export function PriceHistoryChart({ series }: { series: PricePoint[] }) {
  const [granularity, setGranularity] = useState<Granularity>('week');
  const [hover, setHover] = useState<{ x: number; y: number; content: React.ReactNode } | null>(null);

  // Serie transformada según granularidad (ventana en Semana; agregación en Mes/Año).
  const data: PricePoint[] =
    granularity === 'week'
      ? windowLastN(series, 52)
      : granularity === 'month'
        ? bucketByMonth(series)
        : bucketByYear(series);

  const Header = (
    <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-label text-muted">
      <LineChart size={13} strokeWidth={2} className="text-faint" aria-hidden />
      Historial de precio (menor)
      {/* Selector de granularidad: Semana · Mes · Año (default Semana). */}
      <div className="ml-auto inline-flex items-center gap-0.5 rounded-input border border-line-2 bg-inset p-0.5">
        {(['week', 'month', 'year'] as const).map((g) => {
          const active = g === granularity;
          return (
            <button
              key={g}
              type="button"
              onClick={() => {
                setGranularity(g);
                setHover(null);
              }}
              aria-pressed={active}
              className={`rounded-[5px] px-1.5 py-0.5 text-[9.5px] font-semibold normal-case tracking-normal transition-theme duration-150 ${
                active
                  ? 'bg-accent-soft text-accent-ink'
                  : 'text-faint hover:text-fg'
              }`}
            >
              {GRAN_LABEL[g]}
            </button>
          );
        })}
      </div>
    </div>
  );

  // Placeholder: sin serie o con un solo punto en la vista activa no hay
  // "evolución" que mostrar.
  if (data.length < 2) {
    return (
      <div className="rounded-card border border-line bg-surface-2 p-[13px]">
        {Header}
        <p className="mt-[11px] text-[11.5px] leading-normal text-faint">
          Abrí un ítem con precios cargados para ver cómo evolucionó su mejor precio,
          {granularity === 'week' ? ' semana a semana' : granularity === 'month' ? ' mes a mes' : ' año a año'}.
        </p>
      </div>
    );
  }

  const W = 100;
  const H = 100;
  const vals = data.map((p) => p.ars);
  const mx = Math.max(...vals);
  const mn = Math.min(...vals);
  // pad = 30% del rango; anti-NaN: serie plana o todo en 0 → pad=1, denominador≠0.
  const pad = (mx - mn) * 0.3 || 1;
  const lo = mn - pad;
  const hi = mx + pad;
  const denom = hi - lo || 1;

  const X = (i: number) => (i / (data.length - 1)) * W;
  const Y = (v: number) => H - ((v - lo) / denom) * H;

  const coords = data.map((p, i) => `${X(i).toFixed(1)},${Y(p.ars).toFixed(1)}`);
  const line = coords.join(' ');
  const area = `0,${H} ${line} ${W},${H}`;

  const first = data[0].ars;
  const last = data[data.length - 1].ars;
  const delta = first !== 0 ? Math.round(((last - first) / first) * 100) : 0;
  const up = delta >= 0;
  const unitLabel = granularity === 'week' ? 'sem' : granularity === 'month' ? 'meses' : 'años';

  return (
    <div className="rounded-card border border-line bg-surface-2 p-[13px]">
      {Header}
      <div className="mt-0.5 text-right text-[10px] font-medium text-faint">
        {SUBTITLE[granularity]}
      </div>

      {/* Riel con curva + dots posicionados (dato → style). */}
      <div
        role="img"
        aria-label={`Historial de precio (${SUBTITLE[granularity].split('·')[1]?.trim() ?? GRAN_LABEL[granularity]}): mínimo ${fmtArs(mn)}, máximo ${fmtArs(mx)}, ${up ? '+' : ''}${delta}% en ${data.length} ${unitLabel}`}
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
        {data.map((p, i) => {
          const isLast = i === data.length - 1;
          return (
            <div
              key={`${p.date}-${i}`}
              className="absolute z-[2] h-[9px] w-[9px] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface-2 bg-accent"
              style={{
                left: `${X(i).toFixed(1)}%`,
                top: `${Y(p.ars).toFixed(1)}%`,
                ...(isLast
                  ? { boxShadow: '0 0 0 4px color-mix(in srgb, var(--accent) 20%, transparent)' }
                  : {}),
              }}
              onMouseEnter={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHover({
                  x: r.left + r.width / 2,
                  y: r.top,
                  content: (
                    <>
                      <span className="tabular-nums">{fmtArs(p.ars)}</span> · {p.provider} ·{' '}
                      <span className="tabular-nums">{fmtDate(p.date, granularity)}</span>
                    </>
                  ),
                });
              }}
              onMouseLeave={() => setHover(null)}
            />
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
          {delta}% ({data.length} {unitLabel})
        </span>
      </div>

      {/* fechas de los extremos (formato argentino según granularidad) */}
      <div className="mt-[5px] flex justify-between text-[9px] tabular-nums text-faint">
        <span>{fmtDate(data[0].date, granularity)}</span>
        <span>{fmtDate(data[data.length - 1].date, granularity)}</span>
      </div>

      {hover && <HoverTip x={hover.x} y={hover.y} content={hover.content} />}
    </div>
  );
}

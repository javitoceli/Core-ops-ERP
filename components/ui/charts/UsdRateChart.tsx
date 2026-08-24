'use client';

import { useMemo, useState } from 'react';
import { createPortal } from 'react-dom';

// ── UsdRateChart ────────────────────────────────────────────────────────────
// Evolución del dólar oficial (venta) con selector de PERIODICIDAD —
// diario / semanal / mensual. Nace del gráfico del gadget de Compras A y del
// selector de granularidad de `PriceHistoryChart`: mismo lenguaje visual
// (curva + área en `var(--accent)` como DATO, dots, tooltip por PORTAL a
// `document.body`, números tabulares) pero SIN marco propio, para anidarse
// dentro de la tarjeta de dólar de la cabecera de Compras B.
//
// Agregación por bucket: el ÚLTIMO valor del período (una cotización es un
// estado, no un acumulado ni un mínimo — por eso no se usa el `bucketMin` del
// historial de precios de un ítem).
//
// Contrato: recibe la serie fechada completa (`lib/usd-rate.fetchUsdRateSeries`).
// Con menos de 2 puntos en la vista activa NO dibuja (return null) → el caller
// muestra sólo el número grande.

export type UsdChartPoint = { date: string; value: number };

type Granularity = 'day' | 'week' | 'month';

const GRAN_LABEL: Record<Granularity, string> = {
  day: 'Diario',
  week: 'Semanal',
  month: 'Mensual',
};

const GRAN_UNIT: Record<Granularity, string> = {
  day: 'días',
  week: 'sem',
  month: 'meses',
};

/** Ventana por granularidad: la vista diaria mira el mes corriente, la semanal
 *  el trimestre y la mensual el año — cada una con densidad legible. */
const GRAN_POINTS: Record<Granularity, number> = { day: 30, week: 14, month: 13 };

function fmtArs(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

/** Fecha en formato argentino, anclada a mediodía local (sin off-by-one de TZ). */
function fmtDate(date: string, g: Granularity): string {
  const d = new Date(date + 'T12:00:00');
  if (Number.isNaN(d.getTime())) return date;
  if (g === 'month') return d.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' });
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

/** Lunes de la semana de una fecha 'YYYY-MM-DD' (clave del bucket semanal). */
function weekKey(date: string): string {
  const d = new Date(date + 'T12:00:00');
  const dow = (d.getDay() + 6) % 7; // 0 = lunes
  d.setDate(d.getDate() - dow);
  return d.toISOString().slice(0, 10);
}

/** Último punto de cada bucket (una cotización es un estado del período). */
function bucketLast(series: UsdChartPoint[], key: (p: UsdChartPoint) => string): UsdChartPoint[] {
  const last = new Map<string, UsdChartPoint>();
  for (const p of series) last.set(key(p), p);   // la serie llega ordenada asc.
  return [...last.entries()]
    .sort((a, b) => a[0].localeCompare(b[0]))
    .map(([, p]) => p);
}

function windowLastN<T>(arr: T[], n: number): T[] {
  return arr.length > n ? arr.slice(arr.length - n) : arr;
}

function HoverTip({ x, y, content }: { x: number; y: number; content: string }) {
  if (typeof document === 'undefined') return null;
  const left = Math.min(Math.max(x, 80), window.innerWidth - 80);
  const top = Math.max(y - 10, 6);
  return createPortal(
    <div
      className="pointer-events-none fixed z-[9999] -translate-x-1/2 -translate-y-full whitespace-nowrap rounded-input border border-line-2 bg-card px-1.5 py-1 text-[10.5px] font-semibold tabular-nums text-fg shadow-pop"
      style={{ left, top }}
    >
      {content}
    </div>,
    document.body,
  );
}

export function UsdRateChart({ series }: { series: UsdChartPoint[] }) {
  const [granularity, setGranularity] = useState<Granularity>('day');
  const [hover, setHover] = useState<{ x: number; y: number; content: string } | null>(null);

  const data = useMemo(() => {
    const agg = granularity === 'day'
      ? series
      : granularity === 'week'
        ? bucketLast(series, (p) => weekKey(p.date))
        : bucketLast(series, (p) => p.date.slice(0, 7));
    return windowLastN(agg, GRAN_POINTS[granularity]);
  }, [series, granularity]);

  if (data.length < 2) return null;

  const W = 100;
  const H = 100;
  const vals = data.map((p) => p.value);
  const mx = Math.max(...vals);
  const mn = Math.min(...vals);
  const pad = (mx - mn) * 0.3 || 1;   // anti-NaN: serie plana → pad 1
  const lo = mn - pad;
  const denom = (mx + pad) - lo || 1;

  const X = (i: number) => (i / (data.length - 1)) * W;
  const Y = (v: number) => H - ((v - lo) / denom) * H;
  const line = data.map((p, i) => `${X(i).toFixed(1)},${Y(p.value).toFixed(1)}`).join(' ');

  const first = data[0].value;
  const last = data[data.length - 1].value;
  const delta = first !== 0 ? Math.round(((last - first) / first) * 1000) / 10 : 0;
  const up = delta >= 0;

  return (
    <div className="mt-1.5">
      <div className="flex items-center justify-between gap-2">
        <span className={`text-[9px] font-semibold tabular-nums ${up ? 'text-neg' : 'text-pos'}`}>
          {up ? '▲ +' : '▼ '}
          {Math.abs(delta).toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
          <span className="ml-1 font-medium text-faint">
            {data.length} {GRAN_UNIT[granularity]}
          </span>
        </span>
        <div className="inline-flex items-center gap-0.5 rounded-input border border-line-2 bg-inset p-0.5">
          {(['day', 'week', 'month'] as const).map((g) => {
            const active = g === granularity;
            return (
              <button
                key={g}
                type="button"
                onClick={() => { setGranularity(g); setHover(null); }}
                aria-pressed={active}
                className={`rounded-[4px] px-1.5 py-px text-[9px] font-semibold transition-theme ${
                  active ? 'bg-accent-soft text-accent-ink' : 'text-faint hover:text-fg'
                }`}
              >
                {GRAN_LABEL[g]}
              </button>
            );
          })}
        </div>
      </div>

      <div
        role="img"
        aria-label={`Evolución del dólar oficial (${GRAN_LABEL[granularity].toLowerCase()}): mínimo ${fmtArs(mn)}, máximo ${fmtArs(mx)}`}
        className="relative mt-1.5 h-[42px]"
      >
        <svg
          viewBox="0 0 100 100"
          preserveAspectRatio="none"
          className="absolute inset-0 block h-full w-full overflow-visible"
          aria-hidden
        >
          <polygon points={`0,${H} ${line} ${W},${H}`} fill="color-mix(in srgb, var(--accent) 12%, transparent)" />
          <polyline points={line} fill="none" stroke="var(--accent)" strokeWidth="1.6" vectorEffect="non-scaling-stroke" />
        </svg>
        {data.map((p, i) => (
          <div
            key={`${p.date}-${i}`}
            className={`absolute z-[2] -translate-x-1/2 -translate-y-1/2 rounded-full border-2 border-surface-2 bg-accent ${
              i === data.length - 1 ? 'h-[8px] w-[8px]' : 'h-[6px] w-[6px]'
            }`}
            style={{ left: `${X(i).toFixed(1)}%`, top: `${Y(p.value).toFixed(1)}%` }}
            onMouseEnter={(e) => {
              const r = e.currentTarget.getBoundingClientRect();
              setHover({
                x: r.left + r.width / 2,
                y: r.top,
                content: `${fmtArs(p.value)} · ${fmtDate(p.date, granularity)}`,
              });
            }}
            onMouseLeave={() => setHover(null)}
          />
        ))}
      </div>

      <div className="mt-1 flex justify-between text-[9px] tabular-nums text-faint">
        <span>{fmtDate(data[0].date, granularity)}</span>
        <span>{fmtDate(data[data.length - 1].date, granularity)}</span>
      </div>

      {hover && <HoverTip x={hover.x} y={hover.y} content={hover.content} />}
    </div>
  );
}

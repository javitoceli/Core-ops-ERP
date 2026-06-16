'use client';

import { useState } from 'react';
import { createPortal } from 'react-dom';
import { Spline } from 'lucide-react';

// ── PriceDispersion ─────────────────────────────────────────────────────────
// Dispersión de ofertas comparables (unidad base, ARS) de un ítem: un punto por
// proveedor, posicionado sobre un eje accent→neg según su precio entre min y max.
// Porta `.disp`/dispersion() del mockup compras-a-carga-precios-v2 a tokens por
// rol (3 temas). NO renderiza con < 2 puntos (igual que el mockup).
//
// Los `left%` y el gradiente del eje son DATO (no color decorativo): se expresan
// con `style` + `var(--…)`; el resto consume utilidades de token.
//
// Tooltip por PORTAL a `document.body` (position: fixed, z-index alto): la burbuja
// de hover escapa de cualquier contenedor con `overflow`/scrollbar y SIEMPRE se
// lee por encima de todo. Las coords salen del `getBoundingClientRect()` del dot
// en `onMouseEnter` y se clampean al viewport.
function fmtArs(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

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

export function PriceDispersion({
  points,
}: {
  points: { name: string; brand: string | null; ars: number }[];
}) {
  const [hover, setHover] = useState<{ x: number; y: number; content: React.ReactNode } | null>(null);

  if (points.length < 2) return null;

  const vals = points.map((p) => p.ars);
  const lo = Math.min(...vals);
  const hi = Math.max(...vals);
  const span = hi - lo || 1;
  const pct = hi > 0 ? Math.round((hi - lo) / hi * 100) : 0;

  return (
    <div
      role="img"
      aria-label={`Dispersión de ofertas: ${points.length} proveedores, amplitud ${fmtArs(hi - lo)} (${pct}% dispersión)`}
      className="mb-3.5 flex flex-wrap items-center gap-x-[18px] gap-y-3 rounded-card border border-line bg-surface-2 px-[18px] pt-[13px] pb-[15px]"
    >
      <div className="flex items-center gap-1.5 whitespace-nowrap text-[10.5px] font-semibold uppercase tracking-wider text-faint">
        <Spline size={13} strokeWidth={2} aria-hidden />
        Dispersión de ofertas
      </div>

      <div className="relative h-[30px] min-w-[160px] flex-1">
        {/* eje: gradiente accent→track→neg (dato, no decoración) */}
        <div
          className="absolute inset-x-0 top-[13px] h-0.5 rounded-sm"
          style={{
            background:
              'linear-gradient(90deg, color-mix(in srgb, var(--accent) 55%, var(--bar-track)), var(--bar-track) 55%, color-mix(in srgb, var(--neg) 45%, var(--bar-track)))',
          }}
        />
        {points.map((p, i) => {
          const isLo = p.ars === lo;
          const isHi = p.ars === hi && !isLo;
          const left = 6 + (p.ars - lo) / span * 88;
          return (
            <div
              key={`${p.name}-${i}`}
              className="absolute"
              style={{ left: `${left}%`, top: isLo ? '6px' : '8px' }}
              onMouseEnter={(e) => {
                const r = e.currentTarget.getBoundingClientRect();
                setHover({
                  x: r.left + r.width / 2,
                  y: r.top,
                  content: (
                    <>
                      {p.name}
                      {p.brand && <span className="text-muted"> · {p.brand}</span>}
                      <span className="tabular-nums"> · {fmtArs(p.ars)}</span>
                    </>
                  ),
                });
              }}
              onMouseLeave={() => setHover(null)}
            >
              <div
                className={`-translate-x-1/2 rounded-full border-2 border-surface-2 ${
                  isLo
                    ? 'h-[15px] w-[15px] bg-accent'
                    : 'h-3 w-3'
                }`}
                style={
                  isLo
                    ? { boxShadow: '0 0 0 4px color-mix(in srgb, var(--accent) 20%, transparent)' }
                    : isHi
                      ? { background: 'color-mix(in srgb, var(--neg) 60%, var(--bar-fill))' }
                      : { background: 'var(--bar-fill)' }
                }
              />
            </div>
          );
        })}
        <span className="absolute top-5 -translate-x-1/2 text-[10px] font-bold tabular-nums text-accent-ink" style={{ left: '6%' }}>
          {fmtArs(lo)}
        </span>
        <span className="absolute top-5 -translate-x-1/2 text-[10px] tabular-nums text-muted" style={{ left: '94%' }}>
          {fmtArs(hi)}
        </span>
      </div>

      <div className="whitespace-nowrap text-[11.5px] leading-normal text-muted">
        <span className="tabular-nums text-fg">{points.length}</span> ofertas comparables
        <br />
        amplitud <span className="tabular-nums text-fg">{fmtArs(hi - lo)}</span>{' '}
        · <span className="font-bold tabular-nums text-accent-ink">{pct}% dispersión</span>
      </div>

      {hover && <HoverTip x={hover.x} y={hover.y} content={hover.content} />}
    </div>
  );
}

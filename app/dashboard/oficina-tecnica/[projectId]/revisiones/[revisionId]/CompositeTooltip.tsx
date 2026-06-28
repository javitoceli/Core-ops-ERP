'use client';

// ── Composite tooltip compartido ──────────────────────────────────────────────
// Extraído de SubcategoryComputeSection (Fase 2.D.3) para reuso entre el cómputo
// y el panel Solicitud de precio. Muestra el ícono Stack2 + un tooltip
// oscuro con los componentes resueltos (cantidad × nombre (marca) | precio |
// pill de price_state). Posicionamiento portal-based con flip vertical.

import { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import type { ComponentResolved } from './SubcategoryComputeSection';
import { maturityLabel, type PriceMaturity } from '@/lib/priceMaturity';

// SVG inline (patrón "sin lib de íconos" del proyecto).
export function Stack2Icon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}

// Fase 2.F (B4) — capa visual unificada: 'oficial' → "Actualizado", 'manual'
// (manual_ot) → "Manual OT". Jerga interna sin cambios.
// §5 — la madurez del componente se rotula desde el catálogo canónico
// (lib/priceMaturity). price_state usa 'manual' (jerga interna del cálculo de
// receta) → 'manual_ot'. Antes había un mapa local que duplicaba las etiquetas.
const PRICE_STATE_TO_MATURITY: Record<ComponentResolved['price_state'], PriceMaturity> = {
  oficial:        'oficial',
  manual:         'manual_ot',
  proyectado:     'proyectado',
  desactualizado: 'desactualizado',
  sugerido:       'sugerido',
  sin_precio:     'sin_precio',
};
// Tonos alineados a MATURITY_TONE (§5): Proyectado ámbar (compite) · Desactualizado
// rojo (riesgo, no compite) · Sin precio gris/neutro (ausencia).
const STATE_PILL_CLASS: Record<ComponentResolved['price_state'], string> = {
  oficial:        'bg-accent-soft text-accent-ink',
  manual:         'bg-info-violet-soft text-info-violet',
  proyectado:     'bg-warn-soft text-warn',
  desactualizado: 'bg-neg-soft text-neg',
  sugerido:       'bg-warn-soft text-warn',
  sin_precio:     'bg-surface-2 text-muted',
};

function fmtArs(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return new Intl.NumberFormat('es-AR', {
    style: 'currency', currency: 'ARS', maximumFractionDigits: 0,
  }).format(Number(n));
}

export function CompositeTooltip({
  recipeName,
  authorRole,
  components,
  anchorRef,
  open,
}: {
  recipeName: string;
  // Fase 2.H (B8) — autoría de la receta usada por el compuesto.
  authorRole?: 'ot' | 'compras';
  components: ComponentResolved[];
  anchorRef: React.RefObject<HTMLElement | null>;
  open: boolean;
}) {
  type Pos = { top: number; left: number; flipUp: boolean };
  const [pos, setPos] = useState<Pos | null>(null);

  const computePos = useCallback((): Pos | null => {
    const el = anchorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
    const desiredH = Math.min(360, 80 + components.length * 22);
    const safe = 8;
    const spaceBelow = window.innerHeight - rect.bottom - safe;
    const spaceAbove = rect.top - safe;
    const flipUp = spaceBelow < desiredH && spaceAbove > spaceBelow;
    const top = flipUp ? Math.max(safe, rect.top - desiredH - 6) : rect.bottom + 6;
    const desiredW = 380;
    const center = rect.left + rect.width / 2;
    let left = Math.max(safe, center - desiredW / 2);
    if (left + desiredW > window.innerWidth - safe) {
      left = Math.max(safe, window.innerWidth - desiredW - safe);
    }
    return { top, left, flipUp };
  }, [anchorRef, components.length]);

  useEffect(() => {
    if (!open) return;
    function update() {
      const p = computePos();
      if (p) setPos(p);
    }
    update();
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [open, computePos]);

  if (!open || !pos || typeof document === 'undefined') return null;

  return createPortal(
    <div
      className="fixed z-[9999] w-[380px] rounded-md bg-card text-fg shadow-lg border border-line-2"
      style={{ top: pos.top, left: pos.left }}
      data-testid="composite-tooltip"
    >
      <div className="px-3 py-1.5 border-b border-line-2 text-[10px] uppercase tracking-wider text-faint">
        Compuesto · composición {recipeName}
        <span className="ml-1 normal-case tracking-normal text-muted">
          · Elaborado por {authorRole === 'compras' ? 'Compras' : 'Oficina Técnica'}
        </span>
      </div>
      <div className="max-h-[300px] overflow-y-auto py-1">
        {components.length === 0 ? (
          <div className="px-3 py-2 text-[11px] text-muted italic">Sin componentes.</div>
        ) : (
          components.map((c) => {
            const qty = Number.isInteger(c.quantity)
              ? String(c.quantity)
              : String(c.quantity).replace(/0+$/, '').replace(/\.$/, '');
            const brand = c.brand_resolved ?? c.brand_text;
            return (
              <div key={c.component_id} className="px-3 py-1 flex items-center gap-2 text-[11px]" data-testid="composite-component-row">
                <span className="flex-1 truncate text-fg">
                  {qty}× {c.designation}
                  {brand && <span className="text-faint"> ({brand})</span>}
                </span>
                <span className="text-fg tabular-nums shrink-0">
                  {c.unit_price_ars != null ? fmtArs(c.unit_price_ars) : <span className="text-muted">—</span>}
                </span>
                <span className={[
                  'text-[9px] uppercase tracking-wider px-1.5 py-0.5 rounded shrink-0',
                  STATE_PILL_CLASS[c.price_state],
                ].join(' ')}>
                  {maturityLabel(PRICE_STATE_TO_MATURITY[c.price_state])}
                </span>
              </div>
            );
          })
        )}
      </div>
    </div>,
    document.body,
  );
}

// Ícono Stack2 que dispara el tooltip de componentes al hover. Reusable en
// cualquier celda (cómputo, panel de análisis). Delay de 100ms al abrir.
export function CompositeIconTooltip({
  recipeName,
  authorRole,
  components,
  iconClassName = 'w-4 h-4 text-info',
}: {
  recipeName: string;
  authorRole?: 'ot' | 'compras';
  components: ComponentResolved[];
  iconClassName?: string;
}) {
  const anchorRef = useRef<HTMLSpanElement>(null);
  const [open, setOpen] = useState(false);
  const timerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  function scheduleOpen() {
    if (timerRef.current) clearTimeout(timerRef.current);
    timerRef.current = setTimeout(() => setOpen(true), 100);
  }
  function cancelClose() {
    if (timerRef.current) clearTimeout(timerRef.current);
    setOpen(false);
  }

  return (
    <>
      <span
        ref={anchorRef}
        onMouseEnter={scheduleOpen}
        onMouseLeave={cancelClose}
        className="shrink-0 cursor-help"
        data-testid="composite-icon"
      >
        <Stack2Icon className={iconClassName} />
      </span>
      <CompositeTooltip
        recipeName={recipeName}
        authorRole={authorRole}
        components={components}
        anchorRef={anchorRef}
        open={open}
      />
    </>
  );
}

// Celda del cómputo: ícono Stack2 + designación + (opcional) badge de snapshot.
export function CompositeDesignationCell({
  designation,
  recipeName,
  authorRole,
  components,
  snapshotAt,
}: {
  designation: string;
  recipeName: string;
  authorRole?: 'ot' | 'compras';
  components: ComponentResolved[];
  /** Fase 2.D — si está set, la composición se lee de un snapshot congelado. */
  snapshotAt?: string | null;
}) {
  const snapDate = snapshotAt
    ? new Date(snapshotAt).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: 'numeric' })
    : null;

  return (
    <div className="flex items-center gap-1.5 min-w-0">
      <CompositeIconTooltip recipeName={recipeName} authorRole={authorRole} components={components} />
      <span className="truncate">{designation}</span>
      {snapDate && (
        <span
          data-testid="composite-snapshot-badge"
          title={`Composición congelada al enviar a cliente · ${snapDate}`}
          className="shrink-0 text-[9px] uppercase tracking-wider border rounded px-1 py-0.5 text-info-violet bg-info-violet-soft border-info-violet"
        >
          Snapshot {snapDate}
        </span>
      )}
    </div>
  );
}

'use client';

// ── RevisionSummaryPanel — Resumen del cómputo (rediseño hi-fi R1) ────────────
// Reemplaza por completo el Resumen anterior (overlay de tablas). Se presenta
// como MODAL CENTRADO sobre la cotización (backdrop atenuado + blur, scroll
// interno; ESC y click afuera cierran; el botón de la topbar alterna).
// Panorama del cómputo en 3 capas de profundidad creciente:
//   1. Decisión inmediata — Total cómputo · gauge Material vs MdO · donut de
//      calidad de precios (4–5 estados).
//   2. Análisis — peso por rubro (ranking alineado) · comparación de niveles
//      (barras verticales en %, NO en pesos) · mapa de rubros (radar).
//   3. Drill-in — tabla de estructura Nivel/Tipología con barra de proporción
//      Material vs MdO al 100% (redondeada en nivel, neón fina en tipología).
//      Click en una fila navega a ese nivel/tipología en el cómputo (onNavigate).
// Footer: señal de anomalías + Cancelar + CTA "Enviar a Gerencia" (reusa
// sendRevisionToManagement; sin backend nuevo). El bloque "Flujo de revisión"
// (RevisionFlowControls) ya no se monta acá: Cancelar y el envío a Gerencia
// viven en la barra CTA del footer; el resto de acciones del flujo quedó sin
// punto de montaje hasta que se le defina pantalla propia.
//
// Data-driven: todos los bloques reciben datos del Workspace (fuente única del
// cálculo de totales) y escalan con cualquier cantidad de niveles/tipologías/
// rubros. Convención de colores: Material=acento · MdO=teal --mdo · Actualizado=
// acento · Manual OT=violeta · Incompleto=azul --info · Sin precio=neg.

import { Fragment, useMemo, useState } from 'react';
import { useRouter } from 'next/navigation';
import { ArrowRight, ArrowUpRight, CheckCircle2, TriangleAlert, X } from 'lucide-react';
import type { RevisionStatus } from '@/types';
import {
  buildAnalysisRows, buildMultipliers, buildRevisionLookup, coverageBreakdown,
  COVERAGE_CSS_COLOR, COVERAGE_LABEL, COVERAGE_ORDER,
} from '@/lib/revisionMaturity';
import { fmtMoneyArs, fmtMoneyCompactArs } from '@/lib/formatMoney';
import { FONT_FEATURES } from '@/lib/ui-classes';
import { CenteredOverlay } from '@/components/ui/CenteredOverlay';
import Donut from '@/components/ui/charts/Donut';
import GaugeSemi from '@/components/ui/charts/GaugeSemi';
import RadarChart from '@/components/ui/charts/RadarChart';
import BarsVertical from '@/components/ui/charts/BarsVertical';
import BarsRankingAligned from '@/components/ui/charts/BarsRankingAligned';
import { SENDABLE_REVISION_STATUSES } from './RevisionFlowControls';
import { sendRevisionToManagement } from './flowActions';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';

// ── Tipos (data shape del panel) ─────────────────────────────────────────────

export type SummaryTypology = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  mat: number;
  lab: number;
  total: number;
};
export type SummaryLevel = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  mat: number;
  lab: number;
  total: number;
  typologies: SummaryTypology[];
};
export type SectionBreakdownRow = {
  key: string;
  label: string;
  costType: string;          // 'material' | 'labor'
  value: number;             // aplicado, con Varios
  missing: number;           // ítems sin precio del rubro
};

type LevelRowLite = {
  multiplier: number | string;
  budget_typologies: { id: string; multiplier: number | string }[];
};

type Props = {
  open: boolean;
  onClose: () => void;
  revisionId: string;
  /** B5 — "ir a" desde la tabla de estructura: selecciona ese nivel (y
   *  tipología, si viene) en el rail de Estructura del cómputo y cierra el
   *  panel. La semántica de selección vive en el Workspace (fuente única). */
  onNavigate: (levelId: string, typologyId?: string) => void;
  revisionLabel: string;
  status: RevisionStatus;
  revisionTotal: number;
  totalMatl: number;
  totalLabor: number;
  summaryLevels: SummaryLevel[];
  sections: SectionBreakdownRow[];
  revMissingCount: number;
  /** Para la calidad de precios (cobertura consolidada, igual que el gadget). */
  items: ManualItemRow[];
  levels: LevelRowLite[];
  catalogData: CatalogData | null;
};

// ── Helpers ──────────────────────────────────────────────────────────────────
// Orden/etiqueta/color por bucket y FONT_FEATURES: fuente única en libs.

function pctNum(part: number, total: number): number {
  return total > 0 ? Math.round((part / total) * 100) : 0;
}
function fmtMult(m: number) {
  return `×${m % 1 === 0 ? m.toFixed(0) : String(m)}`;
}

// Barra de proporción Material vs MdO al 100% (uno contra el otro, NO una barra
// de "llenado"): MdO=0 → 100% acento; 50/50 → mitad acento / mitad teal.
// B3 — dos ESTILOS del mismo sistema para que nivel y tipología no se confundan:
//   · nivel (thick): barra redondeada gruesa sobre track (estilo previo).
//   · tipología: barra neón fina (3px + glow), el mismo lenguaje que la barrita
//     de categoría del cómputo (--accent-glow; en tema claro el glow es none).
//     Sin track contenedor ni overflow-hidden: clipearían el glow.
function SplitBar({ mat, lab, thick }: { mat: number; lab: number; thick?: boolean }) {
  const total = mat + lab;
  const matPct = pctNum(mat, total);
  const labPct = total > 0 ? 100 - matPct : 0;
  return (
    <div className={`flex flex-col ${thick ? 'gap-1' : 'gap-[5px]'}`}>
      {thick ? (
        <div className="flex h-2.5 overflow-hidden rounded-full bg-inset">
          {total > 0 && (
            <>
              <span className="h-full bg-accent" style={{ width: `${matPct}%` }} />
              <span className="h-full bg-mdo" style={{ width: `${labPct}%` }} />
            </>
          )}
        </div>
      ) : (
        <div className="flex h-[3px] gap-px">
          {total > 0 ? (
            <>
              {matPct > 0 && (
                <span
                  className="h-full rounded-[1px] bg-accent"
                  style={{ width: `${matPct}%`, boxShadow: 'var(--accent-glow)' }}
                />
              )}
              {labPct > 0 && (
                <span
                  className="h-full rounded-[1px] bg-mdo"
                  style={{ width: `${labPct}%`, boxShadow: 'var(--mdo-glow)' }}
                />
              )}
            </>
          ) : (
            <span className="h-full w-full rounded-[1px] bg-bar-track" />
          )}
        </div>
      )}
      <div className={`flex justify-between tabular-nums ${thick ? 'text-[9.5px] font-bold' : 'text-[9px] font-semibold'}`}>
        <span className={total > 0 ? 'text-accent-ink' : 'text-faint'}>{matPct}%</span>
        <span className={total > 0 ? 'text-mdo' : 'text-faint'}>{labPct}%</span>
      </div>
    </div>
  );
}

// Grilla de la tabla de estructura — UN solo grid padre + filas en subgrid para
// que las columnas se alineen entre TODAS las filas con ancho según contenido:
//   · Nivel·Tipología: fit-content (se pega a Mult con códigos cortos, crece con
//     nombres largos hasta 340px y de ahí trunca con ellipsis + tooltip).
//   · Columna Descripción (1fr) en el medio: la descripción del nivel/tipología
//     ocupa el espacio que antes quedaba vacío; si es muy larga trunca con
//     ellipsis + tooltip nativo con el texto completo.
//   · B2 — montos COMPLETOS (sin abreviar): las columnas de dinero van a
//     max-content (el ancho lo fija el monto más largo, tabular) y aprovechan
//     el ancho que antes quedaba vacío.
//   · Barra Material vs MdO en columna fija (168px), ya no estira con el panel.
const ST_GRID = 'grid grid-cols-[fit-content(340px)_max-content_1fr_max-content_max-content_168px_max-content] gap-x-3';
const ST_ROW  = 'col-span-full grid grid-cols-subgrid items-center';

// ── Componente ───────────────────────────────────────────────────────────────

export default function RevisionSummaryPanel({
  open, onClose, revisionId, revisionLabel, status, onNavigate,
  revisionTotal, totalMatl, totalLabor,
  summaryLevels, sections, revMissingCount,
  items, levels, catalogData,
}: Props) {
  const router = useRouter();
  const [sending, setSending] = useState(false);
  const [feedback, setFeedback] = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);

  // Calidad de precios — cobertura consolidada por identidad + 3 estados
  // canónicos para compuestos (misma fuente que el gadget y el panel Análisis).
  const lookup = useMemo(() => buildRevisionLookup(catalogData), [catalogData]);
  const multipliers = useMemo(() => buildMultipliers(levels), [levels]);
  const coverage = useMemo(() => {
    const rows = buildAnalysisRows(
      items.map((i) => ({
        id: i.id, typology_id: i.typology_id, catalog_item_id: i.catalog_item_id,
        recipe_id: i.recipe_id, free_description: i.free_description, family_code: i.family_code,
        brand: i.brand, unit_symbol: i.unit_symbol, unit_price: i.unit_price, quantity_base: i.quantity_base,
        notes: i.notes, derived_from_catalog_item_id: i.derived_from_catalog_item_id,
        derived_from_supplier_price_id: i.derived_from_supplier_price_id, supplier_price_id: i.supplier_price_id,
      })),
      multipliers, lookup,
    );
    return coverageBreakdown(rows);
  }, [items, multipliers, lookup]);

  const coverageTotal = COVERAGE_ORDER.reduce((s, k) => s + coverage[k], 0);
  const coverageBuckets = COVERAGE_ORDER
    .map((k) => ({ k, count: coverage[k] }))
    .filter((b) => b.count > 0);
  const oficialPct = pctNum(coverage.oficial, coverageTotal);

  // Peso por rubro — ordenado por monto desc; los rubros en 0 quedan visibles
  // sólo si tienen ítems sin precio (anomalía que hay que ver).
  const rankedSections = useMemo(
    () => [...sections]
      .filter((s) => s.value > 0 || s.missing > 0)
      .sort((a, b) => b.value - a.value),
    [sections],
  );
  const maxSectionValue = Math.max(0, ...rankedSections.map((s) => s.value));

  // Mapa de rubros (radar) — % del total por rubro; destaca el top-2.
  // Orden ESTABLE por peso, no por orden de alta de las categorías (que es
  // arbitrario cuando el cómputo se arma a mano): rankedSections viene desc y
  // RadarChart pone el eje 0 al norte avanzando horario → el rubro más pesado
  // siempre arriba y decreciente hacia la derecha. Esto hace comparables los
  // radares entre revisiones/cotizaciones (la "mancha" tiene forma canónica).
  const radarAxes = useMemo(() => {
    const pcts = rankedSections.map((s) => ({
      label: s.label,
      value: revisionTotal > 0 ? (s.value / revisionTotal) * 100 : 0,
    }));
    return pcts.map((a, i) => ({ ...a, hot: i < 2 }));
  }, [rankedSections, revisionTotal]);

  // Anomalías del footer.
  const zeroTypologies = useMemo(
    () => summaryLevels.reduce((s, lvl) => s + lvl.typologies.filter((t) => t.total === 0).length, 0),
    [summaryLevels],
  );
  const hasAnomalies = revMissingCount > 0 || zeroTypologies > 0;

  const matPct = pctNum(totalMatl, revisionTotal);
  const laborIntensive = useMemo(() => {
    let best: { name: string; share: number } | null = null;
    for (const lvl of summaryLevels) {
      if (lvl.total <= 0 || lvl.lab <= 0) continue;
      const share = lvl.lab / lvl.total;
      if (!best || share > best.share) best = { name: lvl.name, share };
    }
    return best;
  }, [summaryLevels]);

  const canSend = SENDABLE_REVISION_STATUSES.includes(status);
  const sectionCount = sections.filter((s) => s.value > 0).length;

  if (!open) return null;

  // Enviar a Gerencia — reusa la action existente del flujo. El CTA refleja el
  // estado al instante (sending) sin congelar el panel; al confirmar, el
  // resync de props (router.refresh) actualiza status y oculta el CTA.
  function handleSend() {
    if (sending) return;
    setSending(true);
    setFeedback(null);
    void (async () => {
      const r = await sendRevisionToManagement(revisionId);
      if (r && 'error' in r && r.error) {
        setSending(false);
        setFeedback({ kind: 'err', msg: r.error });
      } else {
        setFeedback({ kind: 'ok', msg: 'Revisión enviada a Gerencia.' });
        router.refresh();
      }
    })();
  }

  return (
    // Overlay centrado (shell compartido): la cotización queda detrás, atenuada
    // y con blur; ESC y click afuera cierran; el botón de la topbar alterna.
    <CenteredOverlay onClose={onClose} ariaLabel="Resumen del cómputo">
      <div
        className="flex max-h-[calc(100vh-76px)] w-full max-w-[1120px] flex-col overflow-hidden rounded-modal border border-line-2 bg-surface shadow-modal motion-safe:animate-modal-in"
        style={FONT_FEATURES}
      >
        {/* ── Header ─────────────────────────────────────────────────────────── */}
        <div className="flex shrink-0 items-start gap-3 border-b border-line px-5 pb-3 pt-4">
          <div className="min-w-0 flex-1">
            <div className="flex items-center gap-2.5">
              <h2 className="text-[17px] font-bold leading-tight tracking-ui-tight text-fg">
                Resumen del cómputo
              </h2>
              <span className="shrink-0 rounded-input border border-line bg-inset px-2 py-0.5 font-mono text-ui-sm font-semibold text-muted">
                {revisionLabel}
              </span>
            </div>
            <p className="mt-0.5 text-ui-base text-muted">
              Panorama completo para verificar y enviar a Gerencia.
            </p>
          </div>
          <button
            type="button" onClick={onClose} aria-label="Cerrar resumen"
            className="grid h-8 w-8 shrink-0 place-items-center rounded-btn border border-line-2 bg-surface-2 text-muted transition-theme hover:text-fg"
          >
            <X size={16} strokeWidth={2} aria-hidden />
          </button>
        </div>

        {/* ── Body (3 capas) ─────────────────────────────────────────────────── */}
        <div className="flex-1 space-y-3 overflow-y-auto px-5 py-4">

          {/* Capa 1 — decisión inmediata */}
          <div className="grid gap-3 lg:grid-cols-3">

            {/* Total cómputo — realce "anillo" sutil (card-accent-ring). */}
            <div className="texture-diag card-accent-ring flex flex-col justify-center rounded-card border border-line bg-surface-2 p-3.5">
              <p className="text-[10.5px] font-bold uppercase tracking-label text-muted">Total cómputo</p>
              <p className="mt-2 whitespace-nowrap text-[32px] font-bold leading-none tabular-nums tracking-ui-tight text-fg">
                <span className="text-[0.55em] font-semibold text-muted">$ </span>
                {Math.round(revisionTotal).toLocaleString('es-AR')}
              </p>
              <div className="mt-3 flex gap-2">
                <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line-2 bg-surface-2 px-2.5 text-ui-sm font-semibold text-muted">
                  <b className="tabular-nums text-fg">{summaryLevels.length}</b>
                  nivel{summaryLevels.length !== 1 ? 'es' : ''}
                </span>
                <span className="inline-flex h-6 items-center gap-1.5 rounded-full border border-line-2 bg-surface-2 px-2.5 text-ui-sm font-semibold text-muted">
                  <b className="tabular-nums text-fg">{sectionCount}</b>
                  sección{sectionCount !== 1 ? 'es' : ''}
                </span>
              </div>
            </div>

            {/* Material vs Mano de obra — gauge (arco acento = material; track teal = MdO) */}
            <div className="texture-diag rounded-card border border-line bg-surface-2 p-3.5">
              <p className="mb-2 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                Material vs Mano de obra
                <span className="h-px flex-1 bg-line" aria-hidden />
              </p>
              {revisionTotal > 0 ? (
                <div className="flex items-center gap-3.5">
                  <div className="shrink-0 text-center">
                    <GaugeSemi
                      size={108}
                      value={matPct / 100}
                      color="var(--accent)"
                      track="var(--mdo)"
                      centerLabel={`${matPct}%`}
                    />
                    <p className="-mt-0.5 text-[10px] font-semibold uppercase tracking-label text-muted">material</p>
                  </div>
                  <div className="flex min-w-0 flex-1 flex-col gap-2">
                    <div>
                      <div className="flex items-center gap-2 text-ui-sm font-semibold text-muted">
                        <span className="h-[9px] w-[9px] shrink-0 rounded-[3px] bg-accent" aria-hidden />
                        Materiales
                        <span className="ml-auto font-bold tabular-nums text-accent-ink">{matPct}%</span>
                      </div>
                      <p className="mt-0.5 text-[15px] font-bold tabular-nums tracking-ui-tight text-fg">
                        {fmtMoneyCompactArs(totalMatl)}
                      </p>
                    </div>
                    <div>
                      <div className="flex items-center gap-2 text-ui-sm font-semibold text-muted">
                        <span className="h-[9px] w-[9px] shrink-0 rounded-[3px] bg-mdo" aria-hidden />
                        Mano de obra
                        <span className="ml-auto font-bold tabular-nums text-mdo">{100 - matPct}%</span>
                      </div>
                      <p className="mt-0.5 text-[15px] font-bold tabular-nums tracking-ui-tight text-fg">
                        {fmtMoneyCompactArs(totalLabor)}
                      </p>
                    </div>
                  </div>
                </div>
              ) : (
                <p className="text-ui-sm italic text-faint">Sin montos cargados.</p>
              )}
            </div>

            {/* Calidad de precios — donut multi-estado (4–5 estados) */}
            <div className="texture-diag rounded-card border border-line bg-surface-2 p-3.5">
              <p className="mb-2 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                Calidad de precios
                <span className="h-px flex-1 bg-line" aria-hidden />
              </p>
              {coverageTotal > 0 ? (
                <div className="flex items-center gap-3.5">
                  <Donut
                    size={92}
                    stroke={4.5}
                    segments={coverageBuckets.map((b) => ({
                      value: b.count,
                      color: COVERAGE_CSS_COLOR[b.k],
                      label: COVERAGE_LABEL[b.k],
                    }))}
                    centerTop={`${oficialPct}%`}
                    centerBottom="oficial"
                  />
                  <div className="flex min-w-0 flex-1 flex-col gap-1.5">
                    {coverageBuckets.map((b) => (
                      <div key={b.k} className="flex items-center gap-2 text-ui-base text-muted">
                        <span
                          className="h-2 w-2 shrink-0 rounded-[2px]"
                          style={{ background: COVERAGE_CSS_COLOR[b.k] }}
                          aria-hidden
                        />
                        {COVERAGE_LABEL[b.k]}
                        <b className={`ml-auto tabular-nums ${b.k === 'sin_precio' ? 'text-neg' : 'text-fg'}`}>
                          {b.count}
                        </b>
                      </div>
                    ))}
                  </div>
                </div>
              ) : (
                <p className="text-ui-sm italic text-faint">Sin ítems.</p>
              )}
            </div>
          </div>

          {/* Capa 2 — análisis. B1: columnas en stretch (sin items-start) para
             que ambas igualen su altura: Peso por rubro absorbe el extra con
             flex-1 (y scrollea si la lista excede); el radar se centra en su
             card. Sin huecos por debajo de ninguna de las dos columnas. */}
          <div className="grid gap-3 lg:grid-cols-2">
            <div className="flex flex-col gap-3">

              {/* Peso por rubro — ranking horizontal alineado */}
              <div className="texture-diag flex min-h-0 flex-1 flex-col rounded-card border border-line bg-surface-2 p-3.5">
                <p className="mb-2.5 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                  Peso por rubro · Secciones de cómputo
                  <span className="h-px flex-1 bg-line" aria-hidden />
                </p>
                {rankedSections.length > 0 ? (
                  <div className="min-h-0 flex-1 overflow-y-auto pr-0.5">
                    <BarsRankingAligned
                      rows={rankedSections.map((s) => ({
                        label: s.label,
                        barPct: maxSectionValue > 0 ? (s.value / maxSectionValue) * 100 : 0,
                        valueLabel: fmtMoneyCompactArs(s.value),
                        pctLabel: `${pctNum(s.value, revisionTotal)}%`,
                        color: s.costType === 'labor' ? 'var(--mdo)' : undefined,
                        tag: s.costType === 'labor' ? 'MdO' : undefined,
                        flag: s.missing > 0,
                        flagTitle: `${s.missing} ítem${s.missing !== 1 ? 's' : ''} sin precio`,
                      }))}
                    />
                  </div>
                ) : (
                  <p className="text-ui-sm italic text-faint">Sin secciones con cómputo.</p>
                )}
              </div>

              {/* Comparación de niveles — barras verticales, eje en % (0–100) */}
              <div className="texture-diag shrink-0 rounded-card border border-line bg-surface-2 p-3.5">
                <p className="mb-2 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                  Comparación de niveles
                  <span className="h-px flex-1 bg-line" aria-hidden />
                  <span className="font-semibold normal-case tracking-ui text-ui-sm text-faint">% por nivel</span>
                </p>
                {summaryLevels.length > 0 ? (
                  <>
                    <div className="mb-2.5 ml-11 flex gap-4">
                      <span className="flex items-center gap-1.5 text-ui-sm font-semibold text-muted">
                        <span className="h-[9px] w-[9px] rounded-[2px] bg-accent" aria-hidden /> Material
                      </span>
                      <span className="flex items-center gap-1.5 text-ui-sm font-semibold text-muted">
                        <span className="h-[9px] w-[9px] rounded-[2px] bg-mdo" aria-hidden /> Mano de obra
                      </span>
                    </div>
                    <BarsVertical
                      height={150}
                      groups={summaryLevels.map((lvl) => ({
                        label: (
                          <>
                            {lvl.name}{' '}
                            <span className="ml-1 rounded-chip bg-accent-soft px-1.5 py-px font-mono text-[10px] font-bold tabular-nums text-accent-ink">
                              {fmtMult(lvl.multiplier)}
                            </span>
                          </>
                        ),
                        bars: [
                          { pct: pctNum(lvl.mat, lvl.total), color: 'var(--accent)', label: `Material ${fmtMoneyCompactArs(lvl.mat)}` },
                          { pct: pctNum(lvl.lab, lvl.total), color: 'var(--mdo)', label: `Mano de obra ${fmtMoneyCompactArs(lvl.lab)}` },
                        ],
                      }))}
                    />
                    <p className="ml-11 mt-2 text-ui-sm leading-relaxed text-muted">
                      Composición % por nivel
                      {laborIntensive && (
                        <>
                          {' '}· <b className="text-fg">{laborIntensive.name} es mano-de-obra-intensivo</b>
                        </>
                      )}
                      .
                    </p>
                  </>
                ) : (
                  <p className="text-ui-sm italic text-faint">Sin niveles.</p>
                )}
              </div>
            </div>

            {/* Mapa de rubros — radar / araña. B1: el chart se centra en la
               altura de la card (flex-1), que iguala a la columna izquierda. */}
            <div className="texture-diag flex flex-col rounded-card border border-line bg-surface-2 p-3.5">
              <p className="mb-2 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                Mapa de rubros
                <span className="h-px flex-1 bg-line" aria-hidden />
                <span className="font-semibold normal-case tracking-ui text-ui-sm text-faint">% del total</span>
              </p>
              {radarAxes.length >= 3 ? (
                <div className="flex min-h-0 flex-1 items-center justify-center">
                  <div className="w-full max-w-[440px]">
                    <RadarChart axes={radarAxes} />
                  </div>
                </div>
              ) : (
                <p className="text-ui-sm italic text-faint">
                  El mapa necesita al menos 3 rubros con cómputo.
                </p>
              )}
            </div>
          </div>

          {/* Capa 3 — estructura por nivel y tipología (drill-in) */}
          <div className="texture-diag rounded-card border border-line bg-surface-2 p-3.5">
            <p className="mb-2.5 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
              Estructura por nivel y tipología
              <span className="h-px flex-1 bg-line" aria-hidden />
              <span className="flex items-center gap-1.5 font-semibold normal-case tracking-ui text-ui-sm text-muted">
                <span className="h-2 w-2 rounded-[2px] bg-accent" aria-hidden /> Material
              </span>
              <span className="flex items-center gap-1.5 font-semibold normal-case tracking-ui text-ui-sm text-muted">
                <span className="h-2 w-2 rounded-[2px] bg-mdo" aria-hidden /> Mano de obra
              </span>
            </p>
            {summaryLevels.length === 0 ? (
              <p className="text-ui-sm italic text-faint">Sin estructura cargada.</p>
            ) : (
              <div className={ST_GRID}>
                {/* Head — el espaciador (3er track, 1fr) empuja el bloque numérico
                    a la derecha y mantiene Mult pegado a Nivel·Tipología. */}
                <div className={`${ST_ROW} px-2 pb-1.5`}>
                  <span className="whitespace-nowrap text-[9.5px] font-bold uppercase tracking-wider text-faint">Nivel · Tipología</span>
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-faint">Mult.</span>
                  <span className="text-[9.5px] font-bold uppercase tracking-wider text-faint">Descripción</span>
                  <span className="text-right text-[9.5px] font-bold uppercase tracking-wider text-faint">Material</span>
                  <span className="whitespace-nowrap text-right text-[9.5px] font-bold uppercase tracking-wider text-faint">Mano de obra</span>
                  <span className="whitespace-nowrap text-[9.5px] font-bold uppercase tracking-wider text-faint">Material vs Mano de obra</span>
                  <span className="text-right text-[9.5px] font-bold uppercase tracking-wider text-faint">Subtotal</span>
                </div>
                {summaryLevels.map((lvl) => (
                  <Fragment key={lvl.id}>
                    {/* Fila de nivel — elevada, barra gruesa. B5: la fila entera
                       es un "ir a" que selecciona el nivel en el cómputo. */}
                    <button
                      type="button"
                      onClick={() => onNavigate(lvl.id)}
                      title={`Ir a ${lvl.name} en el cómputo`}
                      className={`${ST_ROW} mt-1.5 rounded-card bg-card px-2 py-2 text-left transition-theme hover:bg-raise`}
                    >
                      <span className="min-w-0 truncate text-ui-body font-bold text-fg" title={lvl.name}>{lvl.name}</span>
                      <span>
                        <span className="rounded-chip bg-accent-soft px-2 py-0.5 font-mono text-ui-sm font-bold tabular-nums text-accent-ink">
                          {fmtMult(lvl.multiplier)}
                        </span>
                      </span>
                      <span
                        className="min-w-0 truncate pr-2 text-ui-sm font-normal text-muted"
                        title={lvl.description ?? undefined}
                      >
                        {lvl.description}
                      </span>
                      <span className="text-right text-[13px] font-semibold tabular-nums text-fg">{fmtMoneyArs(lvl.mat)}</span>
                      <span className={`text-right text-[13px] font-semibold tabular-nums ${lvl.lab > 0 ? 'text-mdo' : 'text-faint'}`}>
                        {fmtMoneyArs(lvl.lab)}
                      </span>
                      <SplitBar mat={lvl.mat} lab={lvl.lab} thick />
                      <span className="text-right text-[14px] font-bold tabular-nums text-fg">{fmtMoneyArs(lvl.total)}</span>
                    </button>
                    {/* Filas de tipología — indentadas, barra neón fina. B5: "ir a"
                       la tipología (con su nivel) en el cómputo. */}
                    {lvl.typologies.map((t, ti) => (
                      <button
                        key={t.id}
                        type="button"
                        onClick={() => onNavigate(lvl.id, t.id)}
                        title={`Ir a ${t.name} en el cómputo`}
                        className={`${ST_ROW} px-2 py-1.5 text-left transition-theme hover:bg-row-hover ${ti < lvl.typologies.length - 1 ? 'border-b border-line' : ''}`}
                      >
                        <span className="flex min-w-0 items-center gap-2 pl-4 text-ui-base font-semibold text-muted">
                          <span
                            className="h-[7px] w-[7px] shrink-0 -translate-y-px rounded-bl-sm border-b border-l border-line-2"
                            aria-hidden
                          />
                          <span className="truncate" title={t.name}>{t.name}</span>
                        </span>
                        <span>
                          <span className="rounded-chip bg-accent-soft px-2 py-0.5 font-mono text-ui-sm font-bold tabular-nums text-accent-ink">
                            {fmtMult(t.multiplier)}
                          </span>
                        </span>
                        <span
                          className="min-w-0 truncate pr-2 text-ui-sm font-normal text-faint"
                          title={t.description ?? undefined}
                        >
                          {t.description}
                        </span>
                        <span className="text-right text-ui-base font-semibold tabular-nums text-fg">{fmtMoneyArs(t.mat)}</span>
                        <span className={`text-right text-ui-base font-semibold tabular-nums ${t.lab > 0 ? 'text-mdo' : 'text-faint'}`}>
                          {fmtMoneyArs(t.lab)}
                        </span>
                        <SplitBar mat={t.mat} lab={t.lab} />
                        <span className="text-right text-[13px] font-bold tabular-nums text-fg">{fmtMoneyArs(t.total)}</span>
                      </button>
                    ))}
                  </Fragment>
                ))}
              </div>
            )}
          </div>

        </div>

        {/* ── Footer ─────────────────────────────────────────────────────────── */}
        <div className="flex shrink-0 items-center gap-3 border-t border-line bg-surface-2 px-5 py-2.5">
          {hasAnomalies ? (
            <p className="flex min-w-0 items-center gap-2 text-ui-base text-muted">
              <TriangleAlert size={15} strokeWidth={2} className="shrink-0 text-warn" aria-hidden />
              <span className="truncate">
                {revMissingCount > 0 && (
                  <>
                    <b className="text-fg">{revMissingCount} ítem{revMissingCount !== 1 ? 's' : ''} sin precio</b>
                  </>
                )}
                {revMissingCount > 0 && zeroTypologies > 0 && ' · '}
                {zeroTypologies > 0 && (
                  <>{zeroTypologies} tipología{zeroTypologies !== 1 ? 's' : ''} en 0%</>
                )}
                {' '}· revisá antes de enviar
              </span>
            </p>
          ) : (
            <p className="flex items-center gap-2 text-ui-base text-muted">
              <CheckCircle2 size={15} strokeWidth={2} className="shrink-0 text-accent-ink" aria-hidden />
              Sin anomalías detectadas
            </p>
          )}
          <span className="flex-1" aria-hidden />
          {feedback && (
            <p className={`rounded-btn border px-2.5 py-1 text-ui-sm ${
              feedback.kind === 'ok'
                ? 'border-accent bg-accent-soft text-accent-ink'
                : 'border-neg bg-neg-soft text-neg'
            }`}>
              {feedback.msg}
            </p>
          )}
          <button
            type="button" onClick={onClose}
            className="h-9 shrink-0 rounded-btn border border-line-2 bg-surface-2 px-4 text-ui-base font-semibold text-fg transition-theme hover:bg-raise"
          >
            Cancelar
          </button>
          {canSend && (
            <button
              type="button"
              onClick={handleSend}
              disabled={sending}
              className="flex shrink-0 items-center gap-3 rounded-card border border-cta-border bg-cta-bg py-2 pl-3 pr-4 text-left transition-theme hover:brightness-110 disabled:opacity-60"
            >
              <span className="grid h-8 w-8 shrink-0 place-items-center rounded-btn bg-accent text-accent-deeper" aria-hidden>
                <ArrowUpRight size={18} strokeWidth={2} />
              </span>
              <span>
                <span className="block text-[13px] font-bold text-white">
                  {sending ? 'Enviando…' : 'Enviar a Gerencia'}
                </span>
                {/* Excepción declarada al DS: subtítulo en blanco translúcido
                   (no text-muted) porque va sobre --cta-bg en los 3 temas. */}
                <span className="block text-[10.5px] text-white/60">Flujo de revisión · queda registrado</span>
              </span>
              <ArrowRight size={16} strokeWidth={2} className="ml-1.5 text-accent" aria-hidden />
            </button>
          )}
        </div>
      </div>
    </CenteredOverlay>
  );
}

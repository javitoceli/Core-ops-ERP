'use client';

import { useMemo, useState } from 'react';
import { TriangleAlert, PanelRightClose, PanelRightOpen } from 'lucide-react';
import Donut from '@/components/ui/charts/Donut';
import GaugeSemi from '@/components/ui/charts/GaugeSemi';
import BarsRanking from '@/components/ui/charts/BarsRanking';
import { MATURITY_LABEL, INCOMPLETE_LABEL } from '@/lib/priceMaturity';
import {
  buildAnalysisRows, buildMultipliers, buildRevisionLookup,
  coverageBreakdown, type CoverageBucket,
} from '@/lib/revisionMaturity';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';

type LevelRow = { id: string; name: string; multiplier: number; budget_typologies: { id: string; name: string; multiplier: number }[] };
type SectionWeight = { key: string; label: string; value: number };

function fmtPesos(n: number) { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function pct(part: number, total: number) { return total > 0 ? Math.round((part / total) * 100) : 0; }

const COVERAGE_COLOR: Record<CoverageBucket, string> = {
  oficial: 'var(--accent)', manual_ot: 'var(--info-violet)', incompleto: 'var(--warn)',
  proyectado: 'var(--muted)', sugerido: 'var(--warn)', sin_precio: 'var(--neg)',
};
const COVERAGE_LABEL: Record<CoverageBucket, string> = {
  oficial: MATURITY_LABEL.oficial, manual_ot: MATURITY_LABEL.manual_ot,
  incompleto: INCOMPLETE_LABEL, proyectado: MATURITY_LABEL.proyectado,
  sugerido: MATURITY_LABEL.sugerido, sin_precio: MATURITY_LABEL.sin_precio,
};
// Orden de display de los buckets de cobertura.
const COVERAGE_ORDER: CoverageBucket[] = [
  'oficial', 'manual_ot', 'incompleto', 'proyectado', 'sugerido', 'sin_precio',
];

export default function InsightGadget({
  revisionTotal, totalMatl, totalLabor,
  typTotal, typMatl, typLabor,
  sectionWeightsRev, sectionWeightsTyp,
  items, levels, catalogData,
  displayTypologyId,
  revMissingCount,
  collapsed,
  onToggleCollapse,
}: {
  revisionTotal: number;
  totalMatl: number;
  totalLabor: number;
  typTotal: number;
  typMatl: number;
  typLabor: number;
  sectionWeightsRev: SectionWeight[];
  sectionWeightsTyp: SectionWeight[];
  items: ManualItemRow[];
  levels: LevelRow[];
  catalogData: CatalogData | null;
  displayTypologyId: string | null;
  revMissingCount: number;
  /** B11 — colapso del gadget (estado vive en RevisionWorkspace). */
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const [scope, setScope] = useState<'rev' | 'typ'>(displayTypologyId ? 'typ' : 'rev');

  const scopedItems = scope === 'typ' && displayTypologyId
    ? items.filter((i) => i.typology_id === displayTypologyId)
    : items;

  const lookup = useMemo(() => buildRevisionLookup(catalogData), [catalogData]);
  const multipliers = useMemo(() => buildMultipliers(levels), [levels]);

  // Cobertura de precios — consolidada por identidad + 3 estados canónicos para
  // compuestos (A2). El donut muestra el mismo estado que el badge/panel (§5).
  const coverage = useMemo(() => {
    const rows = buildAnalysisRows(
      scopedItems.map((i) => ({
        id: i.id, typology_id: i.typology_id, catalog_item_id: i.catalog_item_id,
        recipe_id: i.recipe_id, free_description: i.free_description, family_code: i.family_code,
        brand: i.brand, unit_symbol: i.unit_symbol, unit_price: i.unit_price, quantity_base: i.quantity_base,
        notes: i.notes, derived_from_catalog_item_id: i.derived_from_catalog_item_id,
        derived_from_supplier_price_id: i.derived_from_supplier_price_id, supplier_price_id: i.supplier_price_id,
      })),
      multipliers, lookup,
    );
    return coverageBreakdown(rows);
  }, [scopedItems, multipliers, lookup]);

  const coverageTotal = COVERAGE_ORDER.reduce((s, k) => s + coverage[k], 0);
  const buckets = COVERAGE_ORDER
    .map((k) => ({ k, count: coverage[k] }))
    .filter((b) => b.count > 0);
  const coveredPct = pct(coverage.oficial, coverageTotal);

  // A1 — Total/Mat/MO y Peso por rubro CON Varios, según scope.
  const total = scope === 'rev' ? revisionTotal : typTotal;
  const matl = scope === 'rev' ? totalMatl : typMatl;
  const labor = scope === 'rev' ? totalLabor : typLabor;
  const weights = scope === 'rev' ? sectionWeightsRev : sectionWeightsTyp;

  // B11 — colapsado: tira fina vertical full-height con flecha para re-expandir.
  if (collapsed) {
    return (
      <aside className="flex w-8 shrink-0 flex-col items-center border-l border-line bg-surface py-3 transition-theme">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex h-7 w-7 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
          title="Mostrar panel de insight"
          aria-label="Mostrar panel de insight"
        >
          <PanelRightOpen size={18} strokeWidth={2} aria-hidden />
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex w-72 shrink-0 flex-col overflow-y-auto border-l border-line bg-surface transition-theme">
      {/* Header del gadget — flecha de colapso (B11) */}
      <div className="flex shrink-0 items-center justify-between border-b border-line px-4 py-2.5 transition-theme">
        <span className="text-ui-label font-semibold uppercase tracking-label text-faint">Insight</span>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex h-6 w-6 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
          title="Ocultar panel de insight"
          aria-label="Ocultar panel de insight"
        >
          <PanelRightClose size={18} strokeWidth={2} aria-hidden />
        </button>
      </div>

      {/* Total */}
      <div className="border-b border-line px-4 py-3 transition-theme">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-ui-label font-semibold uppercase tracking-label text-faint">Total cómputo</span>
          <span className="flex overflow-hidden rounded-input border border-line-2 text-ui-label">
            <button type="button" onClick={() => setScope('typ')} disabled={!displayTypologyId} className={`px-2 py-0.5 ${scope === 'typ' ? 'bg-raise text-fg' : 'text-faint'} disabled:opacity-40`}>Tip</button>
            <button type="button" onClick={() => setScope('rev')} className={`px-2 py-0.5 ${scope === 'rev' ? 'bg-raise text-fg' : 'text-faint'}`}>Rev</button>
          </span>
        </div>
        <p className="whitespace-nowrap text-[30px] font-bold leading-none tabular-nums tracking-ui-tight text-fg">{fmtPesos(total)}</p>
        <p className="mt-1.5 text-ui-sm text-muted">Mat <b className="text-fg">{pct(matl, total)}%</b> · M.O. <b className="text-fg">{pct(labor, total)}%</b></p>
      </div>

      {/* M.O. vs Material — E3: gauge grande ocupando el ancho útil, leyenda debajo */}
      <div className="border-b border-line px-4 py-3 transition-theme">
        <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">M.O. vs Material</p>
        <div className="flex flex-col items-center gap-3">
          <GaugeSemi size={190} value={total > 0 ? matl / total : 0} centerLabel={`${pct(matl, total)}%`} />
          <div className="flex w-full flex-col gap-1.5 text-ui-sm">
            <div className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-sm bg-accent" /><span className="text-muted">Material</span><span className="ml-auto whitespace-nowrap font-semibold tabular-nums text-fg">{fmtPesos(matl)}</span></div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-sm bg-muted" /><span className="text-muted">M.O.</span><span className="ml-auto whitespace-nowrap font-semibold tabular-nums text-fg">{fmtPesos(labor)}</span></div>
          </div>
        </div>
      </div>

      {/* Cobertura de precios — E3: donut grande arriba, leyenda en 2 columnas debajo */}
      <div className="border-b border-line px-4 py-3 transition-theme">
        <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">Cobertura de precios</p>
        <div className="flex flex-col items-center gap-3">
          <Donut
            size={140}
            segments={buckets.map((b) => ({ value: b.count, color: COVERAGE_COLOR[b.k], label: COVERAGE_LABEL[b.k] }))}
            centerTop={`${coveredPct}%`} centerBottom="actualizado"
          />
          <div className="grid w-full grid-cols-2 gap-x-3 gap-y-1.5">
            {buckets.map((b) => (
              <div key={b.k} className="flex items-center gap-2 text-ui-sm">
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: COVERAGE_COLOR[b.k] }} />
                <span className="truncate text-muted">{COVERAGE_LABEL[b.k]}</span>
                <span className="ml-auto font-semibold tabular-nums text-fg">{b.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* Peso por rubro */}
      {weights.length > 0 && (
        <div className="border-b border-line px-4 py-3 transition-theme">
          <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">Peso por rubro</p>
          <BarsRanking bars={weights.map((w) => ({ label: w.label, value: w.value }))} />
        </div>
      )}

      {/* Alerta (sin botón Enviar a Compras) */}
      {revMissingCount > 0 && (
        <div className="m-3.5 flex items-start gap-2 rounded-card border border-warn/40 bg-warn-soft px-3 py-2.5 text-ui-sm text-warn animate-breathe">
          <TriangleAlert size={16} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden />
          <span><b>{revMissingCount} ítem{revMissingCount !== 1 ? 's' : ''} sin precio</b> — pedí revisión a Compras A.</span>
        </div>
      )}
    </aside>
  );
}

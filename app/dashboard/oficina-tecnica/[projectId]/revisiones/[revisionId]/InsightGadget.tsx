'use client';

import { useMemo, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import Donut from '@/components/ui/charts/Donut';
import GaugeSemi from '@/components/ui/charts/GaugeSemi';
import BarsRanking from '@/components/ui/charts/BarsRanking';
import { MATURITY_LABEL } from '@/lib/priceMaturity';
import { buildAnalysisRows, summarizeAnalysis, buildMultipliers, buildRevisionLookup } from '@/lib/revisionMaturity';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';
import type { ComputeSection } from '@/lib/constants';

type LevelRow = { id: string; name: string; multiplier: number; budget_typologies: { id: string; name: string; multiplier: number }[] };

function fmtPesos(n: number) { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function pct(part: number, total: number) { return total > 0 ? Math.round((part / total) * 100) : 0; }

const MATURITY_COLOR: Record<string, string> = {
  oficial: 'var(--accent)', manual_ot: 'var(--info-violet)', proyectado: 'var(--muted)',
  sugerido: 'var(--warn)', sin_precio: 'var(--neg)',
};

export default function InsightGadget({
  revisionTotal, totalMatl, totalLabor,
  items, levels, catalogData, sections,
  displayTypologyId,
  revMissingCount,
}: {
  revisionTotal: number;
  totalMatl: number;
  totalLabor: number;
  items: ManualItemRow[];
  levels: LevelRow[];
  catalogData: CatalogData | null;
  sections: ComputeSection[];
  displayTypologyId: string | null;
  revMissingCount: number;
}) {
  const [scope, setScope] = useState<'rev' | 'typ'>('rev');

  const scopedItems = scope === 'typ' && displayTypologyId
    ? items.filter((i) => i.typology_id === displayTypologyId)
    : items;

  const lookup = useMemo(() => buildRevisionLookup(catalogData), [catalogData]);
  const multipliers = useMemo(() => buildMultipliers(levels), [levels]);

  const rows = useMemo(
    () => buildAnalysisRows(
      scopedItems.map((i) => ({
        id: i.id, typology_id: i.typology_id, catalog_item_id: i.catalog_item_id,
        recipe_id: i.recipe_id, free_description: i.free_description, family_code: i.family_code,
        brand: i.brand, unit_symbol: i.unit_symbol, unit_price: i.unit_price, quantity_base: i.quantity_base,
        notes: i.notes, derived_from_catalog_item_id: i.derived_from_catalog_item_id,
        derived_from_supplier_price_id: i.derived_from_supplier_price_id, supplier_price_id: i.supplier_price_id,
      })),
      multipliers, lookup,
    ),
    [scopedItems, multipliers, lookup],
  );
  const breakdown = useMemo(() => summarizeAnalysis(rows), [rows]);

  // Total/Mat/MdO según scope
  const total = scope === 'rev' ? revisionTotal : rows.reduce((s, r) => s + r.impactArs, 0);
  const matSet = new Set(sections.filter((s) => s.costType === 'material').map((s) => s.key));
  const matl = scope === 'rev' ? totalMatl : rows.filter((r) => matSet.has(items.find((i) => i.id === r.id)?.subcategory_key ?? '')).reduce((s, r) => s + r.impactArs, 0);
  const labor = scope === 'rev' ? totalLabor : total - matl;

  // Cobertura — buckets con count > 0
  const buckets = (['oficial', 'manual_ot', 'proyectado', 'sugerido', 'sin_precio'] as const)
    .map((k) => ({ k, count: breakdown[k].count }))
    .filter((b) => b.count > 0);
  const coveredPct = pct(breakdown.oficial.count, breakdown.totalCount);

  // Peso por rubro (por sección, impacto)
  const weightBySection = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of rows) {
      const key = items.find((i) => i.id === r.id)?.subcategory_key ?? '_';
      m[key] = (m[key] ?? 0) + r.impactArs;
    }
    return sections
      .map((s) => ({ label: s.label, value: m[s.key] ?? 0 }))
      .filter((b) => b.value > 0);
  }, [rows, sections, items]);

  return (
    <aside className="flex w-60 shrink-0 flex-col overflow-y-auto border-l border-line bg-surface transition-theme">
      {/* Total */}
      <div className="border-b border-line px-4 py-3 transition-theme">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-ui-label font-semibold uppercase tracking-label text-faint">Total cómputo</span>
          <span className="flex overflow-hidden rounded-input border border-line-2 text-ui-label">
            <button type="button" onClick={() => setScope('rev')} className={`px-2 py-0.5 ${scope === 'rev' ? 'bg-raise text-fg' : 'text-faint'}`}>Rev</button>
            <button type="button" onClick={() => setScope('typ')} disabled={!displayTypologyId} className={`px-2 py-0.5 ${scope === 'typ' ? 'bg-raise text-fg' : 'text-faint'}`}>Tip</button>
          </span>
        </div>
        <p className="text-[30px] font-bold leading-none tabular-nums tracking-ui-tight text-fg">{fmtPesos(total)}</p>
        <p className="mt-1.5 text-ui-sm text-muted">Mat <b className="text-fg">{pct(matl, total)}%</b> · M.O. <b className="text-fg">{pct(labor, total)}%</b></p>
      </div>

      {/* Cobertura de precios */}
      <div className="border-b border-line px-4 py-3 transition-theme">
        <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">Cobertura de precios</p>
        <div className="flex items-center gap-3.5">
          <Donut
            segments={buckets.map((b) => ({ value: b.count, color: MATURITY_COLOR[b.k], label: MATURITY_LABEL[b.k] }))}
            centerTop={`${coveredPct}%`} centerBottom="actualizado"
          />
          <div className="flex flex-1 flex-col gap-1.5">
            {buckets.map((b) => (
              <div key={b.k} className="flex items-center gap-2 text-ui-sm">
                <span className="h-2 w-2 rounded-sm" style={{ background: MATURITY_COLOR[b.k] }} />
                <span className="text-muted">{MATURITY_LABEL[b.k]}</span>
                <span className="ml-auto font-semibold tabular-nums text-fg">{b.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* M.O. vs Material */}
      <div className="border-b border-line px-4 py-3 transition-theme">
        <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">M.O. vs Material</p>
        <div className="flex items-center gap-3.5">
          <GaugeSemi value={total > 0 ? matl / total : 0} centerLabel={`${pct(matl, total)}%`} />
          <div className="flex flex-1 flex-col gap-1.5 text-ui-sm">
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-accent" /><span className="text-muted">Material</span><span className="ml-auto font-semibold tabular-nums text-fg">{fmtPesos(matl)}</span></div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-muted" /><span className="text-muted">M.O.</span><span className="ml-auto font-semibold tabular-nums text-fg">{fmtPesos(labor)}</span></div>
          </div>
        </div>
      </div>

      {/* Peso por rubro */}
      {weightBySection.length > 0 && (
        <div className="border-b border-line px-4 py-3 transition-theme">
          <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">Peso por rubro</p>
          <BarsRanking bars={weightBySection} />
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

// ── lib/revisionMaturity.ts ──────────────────────────────────────────────────
// Helpers de madurez de precios compartidos entre RevisionAnalysisPanel e
// InsightGadget. Mueve la lógica inline del panel (COMPONENT_STATE_TO_MATURITY,
// MATURITY_RANK, deriveCompositeMaturity, buildRevisionLookup, buildMultipliers)
// a un helper puro importable, sin cambiar el cálculo.

import {
  buildAnalysisRows, summarizeAnalysis, compositeState,
  type PriceMaturity, type CompositeState, type AnalysisCatalogLookup,
  type TypologyMultiplierMap, type AnalysisItem,
} from '@/lib/priceMaturity';
import type { CatalogData, ComponentResolved } from '@/app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection';

// price_state de ComponentResolved → PriceMaturity del bucket de análisis.
// 'manual' (campo de DB) ≙ 'manual_ot' (tipo de madurez de la app).
const COMPONENT_STATE_TO_MATURITY: Record<ComponentResolved['price_state'], PriceMaturity> = {
  oficial:    'oficial',
  manual:     'manual_ot',
  proyectado: 'proyectado',
  sugerido:   'sugerido',
  sin_precio: 'sin_precio',
};

// Rank: mayor = peor (menos confiable). Define qué componente "gana" como
// estado del compuesto.
const MATURITY_RANK: Record<PriceMaturity, number> = {
  oficial: 0, manual_ot: 1, proyectado: 2, sugerido: 3, sin_precio: 4,
};

/** Peor estado de madurez entre los componentes resueltos de una receta. */
export function deriveCompositeMaturity(
  components: ComponentResolved[],
): { worst: PriceMaturity; state: CompositeState } {
  if (components.length === 0) return { worst: 'sin_precio', state: 'sin_precio' };
  let worst: PriceMaturity = 'oficial';
  const maturities: PriceMaturity[] = [];
  for (const c of components) {
    const m = c.missing ? 'sin_precio' : COMPONENT_STATE_TO_MATURITY[c.price_state];
    maturities.push(m);
    if (MATURITY_RANK[m] > MATURITY_RANK[worst]) worst = m;
  }
  return { worst, state: compositeState(maturities) };
}

type LevelLite = {
  multiplier: number | string;
  budget_typologies: { id: string; multiplier: number | string }[];
};

/** Construye el mapa tipología_id → { typMult, lvlMult } a partir de levels. */
export function buildMultipliers(levels: LevelLite[]): TypologyMultiplierMap {
  const out: TypologyMultiplierMap = {};
  for (const lvl of levels) {
    const lvlMult = parseFloat(String(lvl.multiplier));
    for (const typ of lvl.budget_typologies) {
      out[typ.id] = { typMult: parseFloat(String(typ.multiplier)), lvlMult };
    }
  }
  return out;
}

/** Construye el AnalysisCatalogLookup a partir del CatalogData del loader. */
export function buildRevisionLookup(catalogData: CatalogData | null): AnalysisCatalogLookup {
  const categoriesById: Record<string, string> = {};
  const familyNameById: Record<string, string> = {};
  const catalogItemsById: Record<
    string,
    { category_id: string | null; family_id: string | null; unit_id: string | null }
  > = {};
  const bestPriceSourceById: Record<
    string,
    'oficial' | 'manual_ot' | 'proyectado' | 'sugerido'
  > = {};
  const recipeMaturityById: Record<string, PriceMaturity> = {};
  const recipeCompositeStateById: Record<string, CompositeState> = {};

  if (catalogData) {
    for (const c of catalogData.categories) categoriesById[c.id] = c.name;
    for (const f of catalogData.families) familyNameById[f.id] = f.name;
    for (const ci of catalogData.items) {
      catalogItemsById[ci.id] = {
        category_id: ci.category_id ?? null,
        family_id:   ci.family_id   ?? null,
        unit_id:     ci.unit_id     ?? null,
      };
    }
    for (const [id, bp] of Object.entries(catalogData.bestPrices)) {
      bestPriceSourceById[id] = bp.source ?? 'oficial';
    }
    if (catalogData.recipePricesById) {
      for (const [rid, rp] of Object.entries(catalogData.recipePricesById)) {
        const { worst, state } = deriveCompositeMaturity(rp.components_resolved ?? []);
        recipeMaturityById[rid] = worst;
        recipeCompositeStateById[rid] = state;
      }
    }
  }

  return {
    categoriesById,
    familyNameById,
    unitSymbolById: catalogData?.unitMap ?? {},
    catalogItemsById,
    bestPriceSourceById,
    supplierPriceSourceById: catalogData?.supplierPriceSourceById ?? {},
    recipeMaturityById,
    recipeCompositeStateById,
  };
}

// Re-exports para que los consumidores sólo importen de un lugar.
export type { AnalysisItem };
export { buildAnalysisRows, summarizeAnalysis };

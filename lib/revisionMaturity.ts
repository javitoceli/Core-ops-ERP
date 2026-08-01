// ── lib/revisionMaturity.ts ──────────────────────────────────────────────────
// Helpers de madurez de precios compartidos entre PriceRequestPanel e
// InsightGadget. Mueve la lógica inline del panel (COMPONENT_STATE_TO_MATURITY,
// MATURITY_RANK, deriveCompositeMaturity, buildRevisionLookup, buildMultipliers)
// a un helper puro importable, sin cambiar el cálculo.

import {
  buildAnalysisRows, summarizeAnalysis, compositeState,
  MATURITY_LABEL, INCOMPLETE_LABEL,
  type PriceMaturity, type CompositeState, type AnalysisCatalogLookup,
  type TypologyMultiplierMap, type AnalysisItem,
} from '@/lib/priceMaturity';
import { normalizeIdentity } from '@/lib/textSearch';
import type { CatalogData, ComponentResolved } from '@/app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection';

// price_state de ComponentResolved → PriceMaturity del bucket de análisis.
// 'manual' (campo de DB) ≙ 'manual_ot' (tipo de madurez de la app).
const COMPONENT_STATE_TO_MATURITY: Record<ComponentResolved['price_state'], PriceMaturity> = {
  oficial:        'oficial',
  manual:         'manual_ot',
  proyectado:     'proyectado',
  desactualizado: 'desactualizado',
  sugerido:       'sugerido',
  sin_precio:     'sin_precio',
};

// Rank: mayor = peor (menos confiable). Define qué componente "gana" como
// estado del compuesto. Competidores primero (oficial/proyectado), luego los que
// NO compiten (desactualizado/manual_ot/sugerido), y sin_precio al final.
// Exportado como fuente única del orden (§7) — lo consume también el congelado
// de la planilla de Compras B (caseFreeze) para el "peor estado" consolidado.
export const MATURITY_RANK: Record<PriceMaturity, number> = {
  oficial: 0, proyectado: 1, desactualizado: 2, manual_ot: 3, sugerido: 4, sin_precio: 5,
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
  // Madurez derivada (read-time) del mejor precio del catálogo. Incluye
  // 'desactualizado' (oficial viejo) porque page.tsx ya aplica agedMaturity.
  const bestPriceSourceById: Record<string, PriceMaturity> = {};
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

// ── Cobertura de precios consolidada (gadget) ────────────────────────────────
// A diferencia de summarizeAnalysis (que cuenta UNA fila por budget_item por su
// PEOR estado), la cobertura del gadget:
//   · cuenta ítems DISTINTOS (consolidados por identidad — el mismo ítem en
//     varias tipologías cuenta una sola vez), igual que el panel Análisis;
//   · clasifica los COMPUESTOS por su estado canónico de 3 valores (§5):
//     un compuesto mixto es "Incompleto", no "Sin precio"/"Manual OT".

export type CoverageBucket =
  | 'oficial' | 'manual_ot' | 'proyectado' | 'desactualizado' | 'sugerido' | 'sin_precio' | 'incompleto';
export type CoverageBreakdown = Record<CoverageBucket, number>;

/** Color CSS (token por rol) de cada bucket para GRÁFICOS (donut, barra
 *  segmentada, mini-barras). Fuente única: gadget de insight + paneles de
 *  Análisis/Resumen. Convención de estados de la app: Actualizado=acento ·
 *  Manual OT=violeta · Incompleto=azul info · Sin precio=neg. */
export const COVERAGE_CSS_COLOR: Record<CoverageBucket, string> = {
  oficial: 'var(--accent)',
  manual_ot: 'var(--info-violet)',
  incompleto: 'var(--info)',
  proyectado: 'var(--warn)',
  desactualizado: 'var(--neg)',
  sugerido: 'var(--warn)',
  sin_precio: 'var(--muted)',
};

/** Orden de display de los buckets de cobertura (leyendas, chips de filtro).
 *  Fuente única para gadget + paneles. */
export const COVERAGE_ORDER: CoverageBucket[] = [
  'oficial', 'proyectado', 'manual_ot', 'incompleto', 'desactualizado', 'sugerido', 'sin_precio',
];

/** Etiqueta humana de cada bucket (deriva del catálogo canónico §5). */
export const COVERAGE_LABEL: Record<CoverageBucket, string> = {
  oficial: MATURITY_LABEL.oficial,
  manual_ot: MATURITY_LABEL.manual_ot,
  incompleto: INCOMPLETE_LABEL,
  proyectado: MATURITY_LABEL.proyectado,
  desactualizado: MATURITY_LABEL.desactualizado,
  sugerido: MATURITY_LABEL.sugerido,
  sin_precio: MATURITY_LABEL.sin_precio,
};

/** Bucket de DISPLAY de un ítem para la cobertura (Master Plan §5): el donut del
 *  gadget muestra el mismo estado que el badge/panel.
 *   · compuesto → estado de 3 valores (actualizado→oficial, incompleto, sin_precio).
 *   · simple    → su madurez (source). */
export function coverageBucketOf(r: AnalysisItem): CoverageBucket {
  if (r.is_composite) {
    if (r.composite_state === 'actualizado') return 'oficial';
    if (r.composite_state === 'incompleto') return 'incompleto';
    return 'sin_precio';
  }
  return r.source;
}

/** Cobertura consolidada por IDENTIDAD: cuenta ítems únicos por bucket de display.
 *  Clave de identidad = catalog efectivo | designación | unidad | (receta si es
 *  compuesto, marca si es simple) | bucket — coherente con la consolidación del
 *  panel Análisis. El mismo ítem repetido en varias tipologías cuenta una vez. */
export function coverageBreakdown(rows: AnalysisItem[]): CoverageBreakdown {
  const seen = new Set<string>();
  const out: CoverageBreakdown = {
    oficial: 0, manual_ot: 0, proyectado: 0, desactualizado: 0, sugerido: 0, sin_precio: 0, incompleto: 0,
  };
  for (const r of rows) {
    const bucket = coverageBucketOf(r);
    const effectiveCatalogId = r.catalog_item_id ?? r.derived_from_catalog_item_id ?? null;
    // Para compuestos la receta define la variante; para simples, la marca.
    const variantTail = r.is_composite ? (r.recipe_id ?? '') : normalizeIdentity(r.brand);
    const key = [
      effectiveCatalogId ?? `libre:${normalizeIdentity(r.designation)}`,
      normalizeIdentity(r.designation),
      normalizeIdentity(r.unit_symbol),
      variantTail,
      bucket,
    ].join('|');
    if (seen.has(key)) continue;
    seen.add(key);
    out[bucket] += 1;
  }
  return out;
}

// Re-exports para que los consumidores sólo importen de un lugar.
export type { AnalysisItem };
export { buildAnalysisRows, summarizeAnalysis };

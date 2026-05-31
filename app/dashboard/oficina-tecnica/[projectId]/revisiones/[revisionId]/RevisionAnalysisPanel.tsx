'use client';

// ── RevisionAnalysisPanel V2 ──────────────────────────────────────────────────
// Mejoras sobre V1.1:
//   · Dos lecturas: A) cobertura por cantidad, B) confiabilidad por monto conocido
//     (sin_precio excluido del denominador monetario).
//   · Alertas de riesgo separadas.
//   · Dos modos de listado: Mayor impacto global / Por categoría.
//   · Observación prellenada desde budget_item.notes al seleccionar.
//   · Campo target_date en la solicitud.
//   · Detección de solicitudes duplicadas por budget_item_id → badge visual.
//   · Botón "Enviar todo" con aviso no bloqueante.

import { Fragment, useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import {
  buildAnalysisRows, summarizeAnalysis,
  MATURITY_LABEL, MATURITY_TONE, maturityLabel, maturityTone,
  compositeState, compositeLabel, compositeTone, type CompositeState,
  TONE_DOT_CLASS, TONE_TEXT_CLASS, TONE_BADGE_CLASS,
  type PriceMaturity, type AnalysisCatalogLookup,
  type TypologyMultiplierMap, type AnalysisItem,
} from '@/lib/priceMaturity';
import type {
  PriceRequestStatus, PriceRequestItemStatus, PriceRequestItemSource,
} from '@/types';
import { createPriceReviewRequest, cancelRevisionRequest, cancelRevisionRequestItem } from './actions';
import type { ManualItemRow, CatalogData, ComponentResolved } from './SubcategoryComputeSection';
import { CompositeIconTooltip } from './CompositeTooltip';
import RevisionRequestsTab from './RevisionRequestsTab';
import { normalizeIdentity } from '@/lib/textSearch';

// Fase 2.D.4 — madurez derivada de un compuesto a partir de sus componentes
// resueltos. El estado del compuesto es el PEOR estado entre sus componentes,
// con la jerarquía oficial > manual_ot > proyectado > sugerido > sin_precio.
// Así coincide con lo que _compute_recipe_impl (mig 035) usó para el precio:
// si el cálculo de la receta cayó a manual_ot como fallback (no había oficial
// vigente del componente), el compuesto se muestra 'manual_ot' — no se fuerza
// a sin_precio. price_state de componente 'manual' (mig 035) ≙ 'manual_ot'.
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
// §5 — peor estado entre componentes (alimenta el breakdown) + estado canónico
// de 3 valores del compuesto (display): compositeState sobre las madureces de
// TODOS los componentes (recursivo: components ya viene resuelto recursivamente).
function deriveCompositeMaturity(components: ComponentResolved[]): { worst: PriceMaturity; state: CompositeState } {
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

// ── Tipos locales ───────────────────────────────────────────────────────────────

type TypologyRow = { id: string; name: string; multiplier: number; display_order: number };
type LevelRow    = { id: string; name: string; multiplier: number; display_order: number; budget_typologies: TypologyRow[] };

// Tanda 1 (Solicitudes) — tipos compartidos del globo (cabecera + ítem),
// consumidos por el loader (page.tsx) y RevisionWorkspace. Fuente única acá.
export type OtRequestRow = {
  id: string;
  status: PriceRequestStatus;
  created_at: string;
  note: string | null;
  target_date: string | null;
  resolved_at: string | null;
  requested_by: string | null;
};
export type OtRequestItemRow = {
  id: string;
  request_id: string;
  budget_item_id: string | null;
  status: PriceRequestItemStatus;
  // Mig 047 — receta congelada del request_item (compuestos). null en simples y
  // en pedidos legacy pre-047. Se usa para que el gating "abierta" solo aplique
  // cuando la receta viva del budget_item matchea la que se pidió.
  recipe_id_snapshot: string | null;
  designation_snapshot: string;
  category_name_snapshot: string | null;
  estimated_impact_ars: number | null;
  current_source: PriceRequestItemSource;
  current_price_ars: number | null;
  resolved_at: string | null;
  superseded_at: string | null;
  cancelled_at: string | null;
};

// Estado de solicitud previa por budget_item_id:
//   'open'     → solicitud activa (open/in_progress) + ítem abierto
//   'resolved' → ítem resuelto con precio oficial
//   'cancelled'→ solicitud cancelada o ítem cerrado sin precio (puede re-pedirse)
type DupState = 'open' | 'resolved' | 'cancelled';

// V1.2.3 — fila operativa consolidada por identidad efectiva.
// Multiples budget_items con la MISMA identidad (catalog_item efectivo,
// designación normalizada, unidad, marca, source) → una sola fila.
// Cada fila guarda referencias a TODOS los budget_items que representa
// para poder enviar solicitud expandida.
type ConsolidatedRow = {
  key: string;
  effectiveCatalogId: string | null;
  designation: string;
  category_id: string | null;
  category_name: string | null;
  family_code: string | null;
  unit_symbol: string | null;
  brand: string | null;
  unit_price: number | null;        // representativo (idéntico entre miembros por identidad)
  source: PriceMaturity;
  quantity_base_sum: number;
  impact_ars_sum: number;
  hasLink: boolean;
  has_derived: boolean;
  derived_from_catalog_item_id: string | null;
  derived_from_supplier_price_id: string | null;
  all_open: boolean;                // todos los miembros tienen solicitud abierta
  open_member_count: number;        // miembros con solicitud abierta (parciales → "N en solicitud")
  members: AnalysisItem[];          // budget_items expandidos para submit
  // Fase 2.D.3 — identidad de compuesto (ícono Stack2 + tooltip de componentes).
  is_composite: boolean;
  recipe_id: string | null;
  // §5 — estado canónico del compuesto (3 valores: actualizado/incompleto/
  // sin_precio) para el badge. El breakdown sigue usando source (peor estado).
  composite_state: CompositeState;
};

type CategoryConsolGroup = { name: string; rows: ConsolidatedRow[]; totalImpact: number };

type Props = {
  open: boolean;
  onClose: () => void;
  projectId: string;
  revisionId: string;
  revisionLabel: string;
  items: ManualItemRow[];
  levels: LevelRow[];
  catalogData: CatalogData | null;
  existingRequests: OtRequestRow[];
  existingRequestItems: OtRequestItemRow[];
};

// ── UI helpers ─────────────────────────────────────────────────────────────────

// Tono → clases: fuente única en lib/priceMaturity (TONE_DOT/TEXT/BADGE_CLASS).

const MATURITY_ORDER: PriceMaturity[] = ['oficial', 'proyectado', 'manual_ot', 'sugerido', 'sin_precio'];

function fmtCurrency(n: number) {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}
function pct(part: number, total: number) {
  if (total === 0) return '0%';
  return `${Math.round((part / total) * 100)}%`;
}

// ── Lógica de duplicados ───────────────────────────────────────────────────────

// Mig 047 — `DupBucketEntry` lleva el snapshot de la receta pedida para que el
// caller pueda filtrar por la receta viva del budget_item. Cancelled NO se
// agrega al bucket: para el cómputo es como si la solicitud no existiera.
type DupBucketEntry = { recipe_id_snapshot: string | null; state: DupState };
type DupStateBuckets = Map<string, DupBucketEntry[]>;

function computeDupStates(
  existingRequests: OtRequestRow[],
  existingRequestItems: OtRequestItemRow[],
): DupStateBuckets {
  const reqStatusById: Record<string, string> = {};
  for (const r of existingRequests) reqStatusById[r.id] = r.status;

  const buckets: DupStateBuckets = new Map();
  for (const ri of existingRequestItems) {
    if (!ri.budget_item_id) continue;
    const reqStatus = reqStatusById[ri.request_id] ?? 'cancelled';

    // Cancelled (item o request) → fila libre. Saltamos sin agregar al bucket.
    if (reqStatus === 'cancelled' || ri.status === 'cancelled') continue;

    const state: DupState = ri.status === 'resolved' ? 'resolved' : 'open';
    const list = buckets.get(ri.budget_item_id) ?? [];
    list.push({ recipe_id_snapshot: ri.recipe_id_snapshot ?? null, state });
    buckets.set(ri.budget_item_id, list);
  }
  return buckets;
}

// Selecciona el dup_state efectivo de un miembro filtrando por receta.
//   · snapshot null (legacy / simples) → siempre matchea (no podemos distinguir).
//   · snapshot === recipe viva → matchea.
//   · snapshot ≠ recipe viva → ignora (es otra receta, no toca esta fila).
// Prioridad: open > resolved.  Cancelled no entra (ver computeDupStates).
function dupStateForMember(
  m: AnalysisItem,
  buckets: DupStateBuckets,
): DupState | undefined {
  const list = buckets.get(m.budget_item_id);
  if (!list || list.length === 0) return undefined;
  const liveRecipe = m.recipe_id ?? null;
  let sawResolved = false;
  for (const e of list) {
    if (e.recipe_id_snapshot !== null && e.recipe_id_snapshot !== liveRecipe) continue;
    if (e.state === 'open') return 'open';
    if (e.state === 'resolved') sawResolved = true;
  }
  return sawResolved ? 'resolved' : undefined;
}

// ── Consolidación V1.2.3 ───────────────────────────────────────────────────
//
// Agrupa AnalysisItem (budget_items expandidos) por identidad efectiva, así
// el mismo ítem repetido en N tipologías aparece como UNA fila operativa
// con quantity/impact sumados y miembros expandidos para submit.
//
// Identidad = (catalog_item efectivo | designación normalizada | unidad |
//              marca | source). Diferencias en source o brand crean filas
// distintas (ej: Techin vs Ruby, oficial vs manual_ot).

function consolidate(
  rows: AnalysisItem[],
  dupBuckets: DupStateBuckets,
): ConsolidatedRow[] {
  const map = new Map<string, ConsolidatedRow>();
  for (const r of rows) {
    const effectiveCatalogId = r.catalog_item_id ?? r.derived_from_catalog_item_id ?? null;
    const normDesc  = normalizeIdentity(r.designation);
    const normUnit  = normalizeIdentity(r.unit_symbol);
    const normBrand = normalizeIdentity(r.brand);
    const key = [
      effectiveCatalogId ?? `libre:${normDesc}`,
      normDesc, normUnit, normBrand,
      r.source,
    ].join('|');

    const isDerived = !r.catalog_item_id && !!r.derived_from_catalog_item_id;
    const hasLink   = !!(r.catalog_item_id || r.derived_from_catalog_item_id);

    const existing = map.get(key);
    if (existing) {
      existing.quantity_base_sum += r.quantity_base;
      existing.impact_ars_sum    += r.impactArs;
      existing.members.push(r);
      if (isDerived) existing.has_derived = true;
      if (!existing.derived_from_catalog_item_id && r.derived_from_catalog_item_id) {
        existing.derived_from_catalog_item_id   = r.derived_from_catalog_item_id;
        existing.derived_from_supplier_price_id = r.derived_from_supplier_price_id;
      }
    } else {
      map.set(key, {
        key,
        effectiveCatalogId,
        designation:                   r.designation,
        category_id:                   r.category_id,
        category_name:                 r.category_name,
        family_code:                   r.family_code,
        unit_symbol:                   r.unit_symbol,
        brand:                         r.brand,
        unit_price:                    r.unit_price,
        source:                        r.source,
        quantity_base_sum:             r.quantity_base,
        impact_ars_sum:                r.impactArs,
        hasLink,
        has_derived:                   isDerived,
        derived_from_catalog_item_id:  r.derived_from_catalog_item_id,
        derived_from_supplier_price_id:r.derived_from_supplier_price_id,
        all_open:                      false,
        open_member_count:             0,
        members:                       [r],
        is_composite:                  r.is_composite,
        recipe_id:                     r.recipe_id,
        composite_state:               r.composite_state,
      });
    }
  }

  // `all_open`: todos los miembros del grupo ya tienen solicitud abierta. La
  // columna Estado lleva SÓLO la madurez canónica (§5); el estado de la solicitud
  // es otra dimensión y vive en la pestaña Solicitudes. Tanda 2: all_open saca la
  // fila del operativo (vive en Solicitudes); open_member_count alimenta el
  // indicador "N en solicitud" de las filas parciales.
  for (const g of map.values()) {
    let allOpen = true;
    let openCount = 0;
    let withState = 0;
    for (const m of g.members) {
      const ds = dupStateForMember(m, dupBuckets);
      if (ds) withState++;
      if (ds === 'open') openCount++; else allOpen = false;
    }
    g.open_member_count = openCount;
    // all_open = TODOS los miembros con solicitud abierta → sale del operativo
    // (vive en la pestaña Solicitudes). open_member_count > 0 sin all_open =
    // fila parcial: queda con un indicador "N en solicitud".
    if (openCount > 0) g.all_open = allOpen && withState === g.members.length;
  }

  return Array.from(map.values());
}

// ── Agrupación por categoría (ahora sobre ConsolidatedRow) ─────────────────

function groupByCategory(rows: ConsolidatedRow[]): CategoryConsolGroup[] {
  const map = new Map<string, ConsolidatedRow[]>();
  for (const r of rows) {
    const k = r.category_name ?? 'Sin categoría';
    if (!map.has(k)) map.set(k, []);
    map.get(k)!.push(r);
  }
  return Array.from(map.entries())
    .map(([name, gs]) => ({
      name,
      rows: [...gs].sort((a, b) => b.impact_ars_sum - a.impact_ars_sum),
      totalImpact: gs.reduce((s, r) => s + r.impact_ars_sum, 0),
    }))
    .sort((a, b) => b.totalImpact - a.totalImpact);
}

// ── Componente principal ────────────────────────────────────────────────────────

export default function RevisionAnalysisPanel({
  open, onClose, projectId, revisionId, revisionLabel,
  items, levels, catalogData,
  existingRequests, existingRequestItems,
}: Props) {
  const router = useRouter();
  const [selected, setSelected]             = useState<Set<string>>(new Set());
  const [otNotes, setOtNotes]               = useState<Record<string, string>>({});
  const [filterSrc, setFilterSrc]           = useState<PriceMaturity | 'all'>('all');
  const [listMode, setListMode]             = useState<'by_impact' | 'by_category'>('by_impact');
  const [requestNote, setRequestNote]       = useState('');
  const [targetDate, setTargetDate]         = useState('');
  const [showSendAllWarn, setShowSendAllWarn] = useState(false);
  const [pending, start]                    = useTransition();
  const [feedback, setFeedback]             = useState<{ kind: 'ok' | 'err'; msg: string } | null>(null);
  // Tanda 3 — pestaña activa del panel: dashboard de Análisis vs. globos de Solicitudes.
  const [activeTab, setActiveTab]           = useState<'analysis' | 'requests'>('analysis');

  // ── Estado local de solicitudes (Optimistic UI, Master Plan §6) ──────────────
  // Espejo de las props del loader, mutado al instante al enviar/cancelar y
  // reconciliado por router.refresh() + resync de props (useEffect). Alimenta a
  // la vez: (a) el gating/exclusión del dashboard (computeDupStates) y (b) los
  // globos de la pestaña Solicitudes. Única fuente de verdad sigue siendo la DB.
  const [requestsState, setRequestsState]         = useState<OtRequestRow[]>(existingRequests);
  const [requestItemsState, setRequestItemsState] = useState<OtRequestItemRow[]>(existingRequestItems);
  useEffect(() => { setRequestsState(existingRequests); }, [existingRequests]);
  useEffect(() => { setRequestItemsState(existingRequestItems); }, [existingRequestItems]);

  // ── Lookups ──────────────────────────────────────────────────────────────────

  const lookup = useMemo<AnalysisCatalogLookup>(() => {
    const categoriesById: Record<string, string> = {};
    if (catalogData) for (const c of catalogData.categories) categoriesById[c.id] = c.name;
    const familyNameById: Record<string, string> = {};
    if (catalogData) for (const f of catalogData.families) familyNameById[f.id] = f.name;
    const unitSymbolById: Record<string, string> = catalogData?.unitMap ?? {};
    const catalogItemsById: Record<string, { category_id: string | null; family_id: string | null; unit_id: string | null }> = {};
    if (catalogData) {
      for (const ci of catalogData.items) {
        catalogItemsById[ci.id] = {
          category_id: ci.category_id ?? null,
          family_id:   ci.family_id   ?? null,
          unit_id:     ci.unit_id     ?? null,
        };
      }
    }
    const bestPriceSourceById: Record<string, 'oficial' | 'manual_ot' | 'proyectado' | 'sugerido'> = {};
    if (catalogData) {
      for (const [id, bp] of Object.entries(catalogData.bestPrices)) {
        bestPriceSourceById[id] = bp.source ?? 'oficial';
      }
    }
    // V1.2.3 — supplier_price_id → source. Permite que derivadas pinneadas
    // a un oficial (catalog_item_id=null, supplier_price_id=oficial) se
    // resuelvan como 'oficial' en el bucket de madurez en lugar de 'manual_ot'.
    const supplierPriceSourceById = catalogData?.supplierPriceSourceById ?? {};
    // Fase 2.D.3 — madurez derivada por receta (compuestos). Live para
    // borrador/aprobada, snapshot para enviada/aceptada (ambos vienen en
    // recipePricesById desde page.tsx).
    const recipeMaturityById: Record<string, PriceMaturity> = {};
    const recipeCompositeStateById: Record<string, CompositeState> = {};
    if (catalogData?.recipePricesById) {
      for (const [rid, rp] of Object.entries(catalogData.recipePricesById)) {
        const { worst, state } = deriveCompositeMaturity(rp.components_resolved ?? []);
        recipeMaturityById[rid] = worst;
        recipeCompositeStateById[rid] = state;
      }
    }
    return {
      categoriesById, familyNameById, unitSymbolById,
      catalogItemsById, bestPriceSourceById, supplierPriceSourceById,
      recipeMaturityById, recipeCompositeStateById,
    };
  }, [catalogData]);

  // Nombre de receta por recipe_id (header del tooltip de compuesto).
  const recipeNameById = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    if (catalogData?.recipesByComposite) {
      for (const list of Object.values(catalogData.recipesByComposite)) {
        for (const r of list) out[r.id] = r.name;
      }
    }
    return out;
  }, [catalogData]);

  const multipliers = useMemo<TypologyMultiplierMap>(() => {
    const out: TypologyMultiplierMap = {};
    for (const lvl of levels) {
      const lvlMult = parseFloat(String(lvl.multiplier));
      for (const typ of lvl.budget_typologies) {
        out[typ.id] = { typMult: parseFloat(String(typ.multiplier)), lvlMult };
      }
    }
    return out;
  }, [levels]);

  // notes lookup por budget_item_id (para pre-rellenar observación)
  const notesById = useMemo<Record<string, string | null>>(
    () => Object.fromEntries(items.map((i) => [i.id, i.notes])),
    [items],
  );

  const rows = useMemo(
    () => {
      const base = buildAnalysisRows(items, multipliers, lookup);
      // Coherencia de fila — para compuestos, "marca" en el panel es el NOMBRE
      // de la receta seleccionada (no budget_items.brand, que queda stale al
      // cambiar de receta vía updateBudgetItemRecipe: actualiza recipe_id +
      // unit_price pero no brand). Derivar del lookup vivo recipeNameById
      // mantiene marca y precio leyendo de la misma fuente: la receta efectiva.
      // Bonus: el key de identidad en consolidate() también usa este brand →
      // dos budget_items del mismo compuesto con recetas distintas quedan como
      // filas separadas, no se mezclan.
      // Simples: is_composite=false → brand intacto (marca del proveedor).
      return base.map((r) => {
        if (r.is_composite && r.recipe_id) {
          const recipeName = recipeNameById[r.recipe_id];
          if (recipeName) return { ...r, brand: recipeName };
        }
        return r;
      });
    },
    [items, multipliers, lookup, recipeNameById],
  );

  // A) Cobertura por cantidad (todos los buckets)
  const countBreakdown = useMemo(() => summarizeAnalysis(rows), [rows]);

  // B) Confiabilidad por monto conocido (sin_precio excluido del denominador)
  const knownRows      = useMemo(() => rows.filter((r) => r.source !== 'sin_precio'), [rows]);
  const knownBreakdown = useMemo(() => summarizeAnalysis(knownRows), [knownRows]);

  const sinPrecioCount = countBreakdown.sin_precio.count;
  const nonOfficialMonetaryPct = knownBreakdown.totalWeight > 0
    ? ((knownBreakdown.totalWeight - knownBreakdown.oficial.weight) / knownBreakdown.totalWeight) * 100
    : 0;

  const criticalCategories = useMemo(() => {
    const catMap = new Map<string, { off: number; total: number }>();
    for (const r of rows) {
      if (!r.category_name) continue;
      const c = catMap.get(r.category_name) ?? { off: 0, total: 0 };
      c.total += r.impactArs;
      if (r.source === 'oficial') c.off += r.impactArs;
      catMap.set(r.category_name, c);
    }
    return Array.from(catMap.entries())
      .filter(([, c]) => c.total > 0 && (c.total - c.off) / c.total > 0.6)
      .map(([name]) => name);
  }, [rows]);

  const dupStates = useMemo(
    () => computeDupStates(requestsState, requestItemsState),
    [requestsState, requestItemsState],
  );

  // V1.2.3 — consolidación: 1 fila por identidad efectiva.
  const consolidatedRows = useMemo(
    () => consolidate(rows, dupStates),
    [rows, dupStates],
  );

  // Filtro operativo:
  //   · filterSrc='all' (default) → EXCLUYE 'oficial' de la lista operativa
  //     (los oficiales sin nada por hacer no son accionables). Siguen contando
  //     en los KPIs de cobertura/confiabilidad.
  //   · Si el usuario clickea el bucket 'oficial' explícitamente, los muestra.
  //   · Otros buckets: filtra ese source.
  //   · Tanda 2 — además EXCLUYE las filas ya enviadas (all_open): viven en la
  //     pestaña Solicitudes. Los KPIs A/B (countBreakdown/knownBreakdown) NO se
  //     tocan: siguen contando toda la revisión. El filtro "sin precio" no cambia
  //     de significado; sólo se le agrega la exclusión "enviado".
  const filteredRows = useMemo(() => {
    let r: ConsolidatedRow[];
    if (filterSrc === 'all') {
      r = consolidatedRows.filter((g) => g.source !== 'oficial');
    } else {
      r = consolidatedRows.filter((g) => g.source === filterSrc);
    }
    r = r.filter((g) => !g.all_open);
    return [...r].sort((a, b) => b.impact_ars_sum - a.impact_ars_sum);
  }, [consolidatedRows, filterSrc]);

  const categoryGroups = useMemo(
    () => listMode === 'by_category' ? groupByCategory(filteredRows) : null,
    [filteredRows, listMode],
  );

  // Candidatos a "Enviar todo": no oficial, sin TODOS los miembros con
  // solicitud abierta, con link al catálogo. Opera sobre la vista filtrada.
  const sendAllCandidates = useMemo(
    () => filteredRows.filter((g) =>
      g.source !== 'oficial' && g.hasLink && !g.all_open,
    ),
    [filteredRows],
  );

  // Tanda 3 — cantidad de solicitudes activas (Pendiente / En proceso) para el
  // badge de la pestaña Solicitudes. Lee del estado local (refleja el optimismo).
  const activeRequestCount = useMemo(
    () => requestsState.filter((r) => r.status === 'open' || r.status === 'in_progress').length,
    [requestsState],
  );
  // budget_item_id → designación viva del compuesto, para agrupar los ítems-
  // componente de un globo bajo su compuesto en la pestaña Solicitudes.
  const liveDesignationByBudgetItem = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const it of items) if (it.free_description) out[it.id] = it.free_description;
    return out;
  }, [items]);

  if (!open) return null;

  // ── Handlers ──────────────────────────────────────────────────────────────────

  // V1.2.3 — selection y notes ahora son keyed por group.key (consolidado),
  // no por budget_item.id. Al submitar, expandimos a todos los miembros.
  function pickGroupNote(g: ConsolidatedRow): string | null {
    for (const m of g.members) {
      const n = notesById[m.budget_item_id];
      if (n && n.trim()) return n;
    }
    return null;
  }

  function toggle(group: ConsolidatedRow) {
    const k = group.key;
    const isAdding = !selected.has(k);
    setSelected((prev) => {
      const next = new Set(prev);
      if (next.has(k)) next.delete(k); else next.add(k);
      return next;
    });
    if (isAdding) {
      const note = pickGroupNote(group);
      if (note && !otNotes[k]) setOtNotes((p) => ({ ...p, [k]: note }));
    }
  }

  function selectAllVisible() {
    // Selecciona los grupos solicitables visibles (filtrados):
    //   · con link al catálogo (directo o derived_from);
    //   · no completamente bloqueados por solicitud abierta.
    const newNotes: Record<string, string> = {};
    const next = new Set(selected);
    for (const g of filteredRows) {
      if (!g.hasLink) continue;
      if (g.all_open) continue;
      next.add(g.key);
      const note = pickGroupNote(g);
      if (note && !otNotes[g.key]) newNotes[g.key] = note;
    }
    setSelected(next);
    if (Object.keys(newNotes).length > 0) setOtNotes((p) => ({ ...p, ...newNotes }));
  }

  function handleSendAll() {
    setShowSendAllWarn(true);
    const next = new Set(selected);
    const newNotes: Record<string, string> = {};
    for (const g of sendAllCandidates) {
      next.add(g.key);
      const note = pickGroupNote(g);
      if (note && !otNotes[g.key]) newNotes[g.key] = note;
    }
    setSelected(next);
    if (Object.keys(newNotes).length > 0) setOtNotes((p) => ({ ...p, ...newNotes }));
  }

  function clearSelection() {
    setSelected(new Set());
    setOtNotes({});
    setShowSendAllWarn(false);
  }

  function setNote(key: string, v: string) {
    setOtNotes((prev) => {
      const next = { ...prev };
      if (v) next[key] = v; else delete next[key];
      return next;
    });
  }

  async function handleSubmit() {
    setFeedback(null);
    // V1.2.3 — expandir cada grupo seleccionado a sus N budget_items miembros.
    // Cada miembro se manda con su snapshot propio (cantidad/impacto). La
    // observación de OT es la del grupo (mismo otNote para todos los miembros).
    // La RPC mig 026 deduplica server-side por budget_item_id ya pedido.
    const selectedGroups = filteredRows.filter((g) => selected.has(g.key) && g.hasLink);
    if (selectedGroups.length === 0) {
      setFeedback({ kind: 'err', msg: 'Seleccioná al menos un ítem con link al catálogo' });
      return;
    }
    const itemsPayload = selectedGroups.flatMap((g) => {
      const note = otNotes[g.key]?.trim() || null;
      return g.members.map((m) => ({
        catalogItemId:              m.catalog_item_id,
        budgetItemId:               m.budget_item_id,
        designation:                m.designation,
        categoryName:               m.category_name,
        familyCode:                 m.family_code,
        unitSymbol:                 m.unit_symbol,
        // V2.1 — marca solicitada por OT, para diff visual en Compras A.
        brand:                      m.brand,
        currentSource:              m.source,
        currentPriceArs:            m.unit_price ?? null,
        estimatedImpactArs:         m.impactArs,
        otNote:                     note,
        derivedFromCatalogItemId:   m.derived_from_catalog_item_id ?? null,
        derivedFromSupplierPriceId: m.derived_from_supplier_price_id ?? null,
        // Fase 2.D.3 — compuestos: el server expande a componentes hoja.
        recipeId:                   m.recipe_id,
        isComposite:                m.is_composite,
      }));
    });
    // ── Optimistic UI (Master Plan §6) ──────────────────────────────────────
    // Construimos un globo optimista (estado Pendiente, fecha = ahora) y sus
    // ítems para los miembros REALMENTE nuevos (no los ya enviados antes). Esto
    // saca las filas del operativo y las muestra en la pestaña Solicitudes al
    // instante, sin bloquear el panel. router.refresh() reconcilia con la DB
    // (ids reales + expansión de componentes de compuestos). Si falla, revertimos.
    const tempReqId = `temp-req-${
      typeof crypto !== 'undefined' && crypto.randomUUID ? crypto.randomUUID() : Math.random().toString(36).slice(2)
    }`;
    const nowIso = new Date().toISOString();
    const optimisticReq: OtRequestRow = {
      id: tempReqId, status: 'open', created_at: nowIso,
      note: requestNote.trim() || null, target_date: targetDate || null,
      resolved_at: null, requested_by: null,
    };
    const optimisticItems: OtRequestItemRow[] = [];
    for (const g of selectedGroups) {
      for (const m of g.members) {
        if (dupStateForMember(m, dupStates) === 'open') continue; // ya enviado antes
        optimisticItems.push({
          id: `temp-ri-${m.budget_item_id}-${tempReqId}`,
          request_id:             tempReqId,
          budget_item_id:         m.budget_item_id,
          status:                 'open',
          recipe_id_snapshot:     m.is_composite ? m.recipe_id : null,
          designation_snapshot:   m.designation,
          category_name_snapshot: m.category_name,
          estimated_impact_ars:   m.impactArs,
          current_source:         m.source,
          current_price_ars:      m.unit_price ?? null,
          resolved_at: null, superseded_at: null, cancelled_at: null,
        });
      }
    }
    const noteWas = requestNote;
    const dateWas = targetDate;
    setRequestsState((prev) => [optimisticReq, ...prev]);
    setRequestItemsState((prev) => [...prev, ...optimisticItems]);
    clearSelection();
    setRequestNote('');
    setTargetDate('');

    start(async () => {
      const result = await createPriceReviewRequest({
        projectId, revisionId,
        note:       noteWas.trim() || null,
        targetDate: dateWas || null,
        items:      itemsPayload,
      });
      if (result.error) {
        // Revertir el optimismo y restaurar nota/fecha.
        setRequestsState((prev) => prev.filter((r) => r.id !== tempReqId));
        setRequestItemsState((prev) => prev.filter((ri) => ri.request_id !== tempReqId));
        setRequestNote(noteWas);
        setTargetDate(dateWas);
        setFeedback({ kind: 'err', msg: result.error });
      } else {
        // RPC devuelve inserted/skipped. Si la guard de dedup omitió items,
        // avisamos para que el usuario lo sepa (no es error, es info).
        const ins = result.inserted ?? itemsPayload.length;
        const skp = result.skipped ?? 0;
        const msg = skp > 0
          ? `Solicitud enviada (${ins} ítems). ${skp} omitido${skp !== 1 ? 's' : ''} por solicitud abierta previa.`
          : `Solicitud enviada (${ins} ítems).`;
        setFeedback({ kind: 'ok', msg });
        // Reconciliar con la DB: trae el globo real (ids, expansión de compuestos
        // a componentes hoja, estado de cabecera). El resync de props reemplaza
        // el optimismo temporal.
        router.refresh();
      }
    });
  }

  // ── Cancelar desde Solicitudes (Tanda 4) ──────────────────────────────────────
  // Optimistic: marcamos cancelado en el estado local (el ítem cancelado vuelve
  // al dashboard, porque computeDupStates trata 'cancelled' como fila libre) y
  // disparamos la action; si falla, revertimos al snapshot. router.refresh()
  // reconcilia el estado de cabecera (rollup server-side).
  function handleCancelRequest(requestId: string) {
    const reqSnap = requestsState;
    const itemsSnap = requestItemsState;
    const cancelledAt = new Date().toISOString();
    setRequestsState((prev) => prev.map((r) =>
      r.id === requestId ? { ...r, status: 'cancelled', resolved_at: cancelledAt } : r,
    ));
    setRequestItemsState((prev) => prev.map((ri) =>
      ri.request_id === requestId && ri.status === 'open'
        ? { ...ri, status: 'cancelled', cancelled_at: cancelledAt }
        : ri,
    ));
    start(async () => {
      const res = await cancelRevisionRequest(projectId, revisionId, requestId);
      if ('error' in res && res.error) {
        setRequestsState(reqSnap);
        setRequestItemsState(itemsSnap);
        setFeedback({ kind: 'err', msg: res.error });
      } else {
        router.refresh();
      }
    });
  }

  function handleCancelRequestItem(requestId: string, itemId: string) {
    const reqSnap = requestsState;
    const itemsSnap = requestItemsState;
    const cancelledAt = new Date().toISOString();
    setRequestItemsState((prev) => prev.map((ri) =>
      ri.id === itemId ? { ...ri, status: 'cancelled', cancelled_at: cancelledAt } : ri,
    ));
    start(async () => {
      const res = await cancelRevisionRequestItem(projectId, revisionId, requestId, itemId);
      if ('error' in res && res.error) {
        setRequestsState(reqSnap);
        setRequestItemsState(itemsSnap);
        setFeedback({ kind: 'err', msg: res.error });
      } else {
        router.refresh();
      }
    });
  }

  // ── Render de fila (compartido entre modo flat y por categoría) ────────────────

  function renderRow(g: ConsolidatedRow) {
    // §5 — etiqueta de estado del ítem desde el catálogo canónico. Compuestos:
    // compositeLabel/Tone(composite_state de 3 valores) → todos oficiales =
    // "Actualizado", todos sin precio = "Sin precio", cualquier otra mezcla =
    // "Incompleto". El filtro/breakdown sigue por g.source (peor estado).
    const tone        = g.is_composite ? compositeTone(g.composite_state) : maturityTone(g.source);
    const checked     = selected.has(g.key);
    const canSel      = g.hasLink && !g.all_open;
    const disabledMsg = !g.hasLink
      ? 'Sin link al catálogo — no se puede solicitar'
      : g.all_open
        ? 'Todos los ítems del grupo ya tienen solicitud abierta'
        : '';
    const memberCount = g.members.length;
    return (
      <Fragment key={g.key}>
        <tr className={`hover:bg-gray-50/40 ${checked ? 'bg-indigo-50/40' : ''}`}>
          <td className="px-2 py-1.5">
            <input
              type="checkbox" checked={checked} onChange={() => toggle(g)}
              disabled={!canSel}
              title={disabledMsg}
              className="cursor-pointer disabled:cursor-not-allowed"
            />
          </td>
          <td className="px-3 py-1.5 text-gray-900">
            {g.is_composite && g.recipe_id && (
              <span className="inline-flex items-center align-middle mr-1">
                <CompositeIconTooltip
                  recipeName={recipeNameById[g.recipe_id] ?? '—'}
                  components={catalogData?.recipePricesById?.[g.recipe_id]?.components_resolved ?? []}
                  iconClassName="w-3.5 h-3.5 text-blue-600"
                />
              </span>
            )}
            {g.designation}
            {!g.hasLink && <span className="ml-1.5 text-[9px] text-gray-400 italic">(libre)</span>}
            {g.has_derived && (
              <span className="ml-1.5 text-[9px] text-violet-700 italic">(derivada)</span>
            )}
            {memberCount > 1 && (
              <span className="ml-1.5 text-[9px] text-gray-400">×{memberCount}</span>
            )}
            {/* Tanda 2 — fila parcial: algunos miembros ya enviados a Compras
               (el resto sigue enviable). Indicador discreto; el detalle vive en
               la pestaña Solicitudes. */}
            {g.open_member_count > 0 && (
              <span className="ml-1.5 text-[9px] text-indigo-600">
                {g.open_member_count} en solicitud
              </span>
            )}
          </td>
          <td className="px-3 py-1.5 text-gray-500 whitespace-nowrap">
            {g.category_name || '—'}
            {g.family_code && <span className="text-gray-400"> · {g.family_code}</span>}
          </td>
          <td className="px-3 py-1.5 font-mono text-gray-500 whitespace-nowrap">{g.unit_symbol || '—'}</td>
          <td className="px-3 py-1.5 text-gray-500 whitespace-nowrap">{g.brand || '—'}</td>
          <td className="px-3 py-1.5">
            <span className={`text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[tone]}`}>
              {g.is_composite ? compositeLabel(g.composite_state) : maturityLabel(g.source)}
            </span>
          </td>
          <td className="px-3 py-1.5 font-mono text-gray-700 text-right whitespace-nowrap">
            {g.unit_price != null ? fmtCurrency(g.unit_price) : '—'}
          </td>
          <td className="px-3 py-1.5 font-mono font-medium text-gray-900 text-right whitespace-nowrap">
            {fmtCurrency(g.impact_ars_sum)}
          </td>
        </tr>
        {checked && canSel && (
          <tr className="bg-indigo-50/30">
            <td className="px-2 py-1" />
            <td colSpan={7} className="px-3 py-1.5">
              <input
                type="text"
                value={otNotes[g.key] ?? ''}
                onChange={(e) => setNote(g.key, e.target.value)}
                placeholder="Observación para Compras (ej: marca por pliego, urgente…)"
                maxLength={200}
                className="w-full rounded border border-gray-200 px-2 py-1 text-[11px] focus:outline-none focus:ring-1 focus:ring-indigo-300"
              />
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  const showRiskAlerts = sinPrecioCount > 0 || nonOfficialMonetaryPct > 30 || criticalCategories.length > 0;

  return (
    <div
      className="fixed inset-0 z-50 flex items-start justify-end bg-black/30"
      onClick={onClose}
    >
      <div
        className="h-full w-full max-w-5xl bg-white shadow-2xl flex flex-col"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100 shrink-0">
          <div>
            <p className="text-sm font-semibold text-gray-800">
              Análisis de revisión — {revisionLabel}
            </p>
            <p className="text-[11px] text-gray-500 mt-0.5">
              Cobertura y confiabilidad de precios. Seleccioná ítems para pedir revisión a Compras A.
            </p>
          </div>
          <button
            type="button" onClick={onClose}
            className="text-gray-400 hover:text-gray-700 text-sm px-2 py-1 rounded hover:bg-gray-100"
          >
            ✕
          </button>
        </div>

        {/* Tabs (Tanda 3) — Análisis (dashboard, solo lo no enviado) vs.
            Solicitudes (globos enviados a Compras + línea de tiempo). */}
        <div className="flex items-center gap-1 px-5 pt-2 border-b border-gray-100 shrink-0">
          {([
            ['analysis', 'Análisis'] as const,
            ['requests', `Solicitudes${activeRequestCount > 0 ? ` (${activeRequestCount})` : ''}`] as const,
          ]).map(([tab, label]) => (
            <button
              key={tab} type="button" onClick={() => setActiveTab(tab)}
              className={`text-xs px-3 py-1.5 -mb-px border-b-2 transition-colors ${
                activeTab === tab
                  ? 'border-indigo-600 text-indigo-700 font-medium'
                  : 'border-transparent text-gray-500 hover:text-gray-700'
              }`}
            >
              {label}
            </button>
          ))}
        </div>

      {activeTab === 'analysis' ? (
        <>
        {/* Body */}
        <div className="flex-1 overflow-y-auto px-5 py-5 space-y-4 text-xs">

          {/* ── A + B: dos lecturas ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">

            {/* A) Cobertura por cantidad */}
            <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-2">
                A · Cobertura por cantidad de ítems
              </p>
              {countBreakdown.totalCount === 0 ? (
                <p className="text-[11px] text-gray-400 italic">Sin ítems.</p>
              ) : (
                <div className="space-y-1.5">
                  {MATURITY_ORDER.map((b) => {
                    const bucket = countBreakdown[b];
                    if (bucket.count === 0) return null;
                    const tone = MATURITY_TONE[b];
                    return (
                      <div key={b} className="flex items-center gap-2">
                        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${TONE_DOT_CLASS[tone]}`} />
                        <span className={`flex-1 ${TONE_TEXT_CLASS[tone]}`}>{MATURITY_LABEL[b]}</span>
                        <span className="font-mono text-gray-800 tabular-nums">
                          {bucket.count} ítem{bucket.count !== 1 ? 's' : ''}
                        </span>
                        <span className="text-gray-400 w-8 text-right tabular-nums">
                          {pct(bucket.count, countBreakdown.totalCount)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
            </div>

            {/* B) Confiabilidad por monto conocido */}
            <div className="rounded-md border border-gray-200 bg-gray-50/40 p-3">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-2">
                B · Confiabilidad sobre monto conocido
              </p>
              {knownBreakdown.totalWeight > 0 ? (
                <>
                  {/* Barra apilada (sin_precio excluido) */}
                  <div className="h-2 rounded overflow-hidden flex bg-gray-100 mb-2">
                    {MATURITY_ORDER.filter((b) => b !== 'sin_precio').map((b) => {
                      const w = knownBreakdown[b].weight;
                      if (w === 0) return null;
                      return (
                        <div
                          key={b}
                          title={`${MATURITY_LABEL[b]}: ${fmtCurrency(w)}`}
                          className={`h-full ${TONE_DOT_CLASS[MATURITY_TONE[b]]}`}
                          style={{ width: `${(w / knownBreakdown.totalWeight) * 100}%` }}
                        />
                      );
                    })}
                  </div>
                  <div className="space-y-1.5">
                    {MATURITY_ORDER.filter((b) => b !== 'sin_precio').map((b) => {
                      const bucket = knownBreakdown[b];
                      if (bucket.weight === 0) return null;
                      const tone = MATURITY_TONE[b];
                      return (
                        <div key={b} className="flex items-center gap-2">
                          <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${TONE_DOT_CLASS[tone]}`} />
                          <span className={`flex-1 ${TONE_TEXT_CLASS[tone]}`}>{MATURITY_LABEL[b]}</span>
                          <span className="font-mono text-gray-800 tabular-nums">{fmtCurrency(bucket.weight)}</span>
                          <span className="text-gray-400 w-8 text-right tabular-nums">
                            {pct(bucket.weight, knownBreakdown.totalWeight)}
                          </span>
                        </div>
                      );
                    })}
                  </div>
                  {sinPrecioCount > 0 && (
                    <p className="mt-2 text-[10px] text-amber-700 border-t border-amber-100 pt-1.5">
                      ↳ {sinPrecioCount} ítem{sinPrecioCount !== 1 ? 's' : ''} sin precio no
                      incluido{sinPrecioCount !== 1 ? 's' : ''} en el monto. Riesgo económico no cuantificado.
                    </p>
                  )}
                </>
              ) : (
                <p className="text-[11px] text-gray-400 italic">
                  Sin ítems con precio.
                  {sinPrecioCount > 0 && ` (${sinPrecioCount} sin precio)`}
                </p>
              )}
            </div>
          </div>

          {/* ── Alertas de riesgo ──────────────────────────────────────────────── */}
          {showRiskAlerts && (
            <div className="rounded-md border border-amber-200 bg-amber-50/70 px-3 py-2.5 space-y-1">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-amber-600 mb-1">
                Alertas de riesgo
              </p>
              {sinPrecioCount > 0 && (
                <p className="text-[11px] text-amber-800">
                  ⚠ {sinPrecioCount} ítem{sinPrecioCount !== 1 ? 's' : ''} sin precio — riesgo económico no cuantificado.
                </p>
              )}
              {nonOfficialMonetaryPct > 30 && (
                <p className="text-[11px] text-amber-800">
                  ⚠ {Math.round(nonOfficialMonetaryPct)}% del monto conocido es no oficial.
                </p>
              )}
              {criticalCategories.length > 0 && (
                <p className="text-[11px] text-amber-800">
                  ⚠ Categorías con &gt;60% no oficial: {criticalCategories.join(', ')}.
                </p>
              )}
            </div>
          )}

          {/* ── Controles de lista ─────────────────────────────────────────────── */}
          <div className="flex items-center flex-wrap gap-2">
            {/* Modo de listado */}
            <div className="flex rounded border border-gray-200 overflow-hidden shrink-0">
              {(['by_impact', 'by_category'] as const).map((m) => (
                <button
                  key={m} type="button"
                  onClick={() => setListMode(m)}
                  className={`text-[10px] px-2.5 py-1 transition-colors ${
                    listMode === m ? 'bg-gray-900 text-white' : 'bg-white text-gray-600 hover:bg-gray-50'
                  }`}
                >
                  {m === 'by_impact' ? 'Mayor impacto' : 'Por categoría'}
                </button>
              ))}
            </div>

            {/* Filtro por bucket */}
            <div className="flex items-center gap-1 flex-wrap flex-1">
              {MATURITY_ORDER.map((b) => {
                const count = countBreakdown[b].count;
                if (count === 0) return null;
                const tone   = MATURITY_TONE[b];
                const active = filterSrc === b;
                return (
                  <button
                    key={b} type="button"
                    onClick={() => setFilterSrc((c) => c === b ? 'all' : b)}
                    className={`text-[10px] border rounded px-2 py-0.5 transition-colors ${
                      active
                        ? TONE_BADGE_CLASS[tone] + ' ring-1 ring-offset-1 ring-gray-300'
                        : 'border-gray-200 text-gray-600 hover:bg-gray-50'
                    }`}
                  >
                    {MATURITY_LABEL[b]} ({count})
                  </button>
                );
              })}
              {filterSrc !== 'all' && (
                <button
                  type="button" onClick={() => setFilterSrc('all')}
                  className="text-[10px] text-gray-400 underline hover:text-gray-600"
                >
                  limpiar
                </button>
              )}
            </div>

            {/* Acciones de selección */}
            <div className="flex gap-1.5">
              <button
                type="button" onClick={selectAllVisible}
                className="text-[10px] rounded border border-gray-200 px-2 py-0.5 text-gray-600 hover:bg-gray-50"
              >
                Sel. visibles
              </button>
              {sendAllCandidates.length > 0 && (
                <button
                  type="button" onClick={handleSendAll}
                  className="text-[10px] rounded border border-amber-300 bg-amber-50 px-2 py-0.5 text-amber-700 hover:bg-amber-100"
                >
                  Enviar todo ({sendAllCandidates.length})
                </button>
              )}
              <button
                type="button" onClick={clearSelection}
                disabled={selected.size === 0}
                className="text-[10px] rounded border border-gray-200 px-2 py-0.5 text-gray-600 hover:bg-gray-50 disabled:opacity-40"
              >
                Limpiar sel.
              </button>
            </div>
          </div>

          <p className="text-[10px] text-gray-400 -mt-2">
            {filterSrc === 'all'
              ? `${filteredRows.length} grupo${filteredRows.length !== 1 ? 's' : ''} operativo${filteredRows.length !== 1 ? 's' : ''} · oficiales excluidos`
              : `Filtro: ${MATURITY_LABEL[filterSrc]} · ${filteredRows.length} grupo${filteredRows.length !== 1 ? 's' : ''}`}
            {selected.size > 0 && ` · ${selected.size} seleccionado${selected.size !== 1 ? 's' : ''}`}
          </p>

          {/* ── Tabla ──────────────────────────────────────────────────────────── */}
          {filteredRows.length === 0 ? (
            <div className="rounded-md border border-dashed border-gray-200 py-8 text-center">
              <p className="text-xs text-gray-400 italic">Sin ítems para mostrar.</p>
            </div>
          ) : listMode === 'by_category' && categoryGroups ? (
            // ── Modo: Por categoría ──────────────────────────────────────────────
            <div className="space-y-3">
              {categoryGroups.map((g) => (
                <div key={g.name} className="rounded-md border border-gray-200 overflow-hidden bg-white">
                  <div className="bg-gray-50 px-3 py-1.5 flex items-center justify-between border-b border-gray-100">
                    <span className="text-[11px] font-medium text-gray-700">{g.name}</span>
                    <span className="text-[10px] font-mono text-gray-400">{fmtCurrency(g.totalImpact)}</span>
                  </div>
                  <table className="w-full">
                    <tbody className="divide-y divide-gray-100">
                      {g.rows.map(renderRow)}
                    </tbody>
                  </table>
                </div>
              ))}
            </div>
          ) : (
            // ── Modo: Mayor impacto global ───────────────────────────────────────
            <div className="rounded-md border border-gray-200 overflow-hidden bg-white">
              <table className="w-full">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 text-left">
                    <th className="px-2 py-1.5 w-8" />
                    <th className="px-3 py-1.5 font-medium">Designación</th>
                    <th className="px-3 py-1.5 font-medium whitespace-nowrap">Categoría · Familia</th>
                    <th className="px-3 py-1.5 font-medium">Un.</th>
                    <th className="px-3 py-1.5 font-medium">Marca</th>
                    <th className="px-3 py-1.5 font-medium">Estado</th>
                    <th className="px-3 py-1.5 font-medium whitespace-nowrap text-right">Precio u.</th>
                    <th className="px-3 py-1.5 font-medium whitespace-nowrap text-right">Impacto</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {filteredRows.map(renderRow)}
                </tbody>
              </table>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 border-t border-gray-200 bg-gray-50/60 px-5 py-3 space-y-2">
          {/* Aviso "Enviar todo" no bloqueante */}
          {showSendAllWarn && (
            <div className="flex items-start justify-between gap-2 rounded border border-amber-200 bg-amber-50 px-3 py-2">
              <p className="text-[11px] text-amber-800">
                💡 Enviar todos los ítems puede generar más carga para Compras.
                Priorizar por impacto suele acelerar la respuesta.
              </p>
              <button
                type="button" onClick={() => setShowSendAllWarn(false)}
                className="shrink-0 text-[10px] text-amber-600 hover:text-amber-800 mt-0.5"
              >
                ✕
              </button>
            </div>
          )}
          {feedback && (
            <p className={`text-[11px] rounded px-2 py-1 ${
              feedback.kind === 'ok'
                ? 'text-emerald-700 bg-emerald-50 border border-emerald-200'
                : 'text-red-700 bg-red-50 border border-red-200'
            }`}>
              {feedback.msg}
            </p>
          )}
          <div className="flex items-end gap-3">
            <div className="flex-1 min-w-0">
              <label className="block text-[10px] font-medium text-gray-500 mb-1">
                Nota de la solicitud (opcional)
              </label>
              <input
                type="text" value={requestNote} onChange={(e) => setRequestNote(e.target.value)}
                placeholder='Ej: "Revisión rápida por adjudicación próxima"'
                maxLength={300}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
              />
            </div>
            <div className="w-40 shrink-0">
              <label className="block text-[10px] font-medium text-gray-500 mb-1">
                Fecha objetivo
              </label>
              <input
                type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-indigo-400"
              />
            </div>
            <button
              type="button" onClick={handleSubmit}
              disabled={pending || selected.size === 0}
              className="rounded bg-indigo-600 px-4 py-1.5 text-xs font-medium text-white hover:bg-indigo-700 disabled:opacity-50 transition-colors"
            >
              {pending ? 'Enviando…' : `Solicitar${selected.size > 0 ? ` (${selected.size})` : ''}`}
            </button>
          </div>
          <p className="text-[10px] text-gray-400">
            Al enviar, los ítems quedan registrados en Compras A. Al cargar precio oficial, se cierran automáticamente.
          </p>
        </div>
        </>
      ) : (
        <RevisionRequestsTab
          requests={requestsState}
          requestItems={requestItemsState}
          liveDesignationByBudgetItem={liveDesignationByBudgetItem}
          onCancelRequest={handleCancelRequest}
          onCancelItem={handleCancelRequestItem}
          busy={pending}
        />
      )}
      </div>
    </div>
  );
}

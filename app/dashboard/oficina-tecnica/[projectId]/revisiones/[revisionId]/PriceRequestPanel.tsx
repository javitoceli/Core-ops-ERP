'use client';

// ── PriceRequestPanel V3 — rediseño hi-fi (handoff Análisis/Resumen) ──────────
// Reskin del panel V2 al diseño nuevo. Se presenta como MODAL CENTRADO sobre la
// cotización (backdrop atenuado + blur, scroll interno; ESC y click afuera
// cierran; el botón de la topbar alterna). La LÓGICA se conserva idéntica
// (consolidación por identidad, dup-states, filtros, optimistic submit/cancel,
// pestaña Solicitudes); cambia la presentación:
//   · Banda de 4 KPIs (confiabilidad % · monto conocido · revisión manual ·
//     sin cuantificar).
//   · Diagnóstico en 2 columnas: barra segmentada de cobertura por ítems +
//     donut de confiabilidad sobre monto conocido.
//   · Alerta de riesgo que respira (gateada por prefers-reduced-motion).
//   · Modo "Mayor impacto" agrupado en GLOBOS por estado (Sin precio →
//     Manual OT → Incompleto), ítems ya pedidos hundidos al fondo del globo.
//   · Footer: seleccionados (n · $) + nota + fecha objetivo + Solicitar.
// Convención de estados (app pisa maqueta): Actualizado=acento · Manual OT=
// violeta · Incompleto=azul --info · Sin precio=neg. Montos en Inter tabular.

import { Fragment, useEffect, useMemo, useState, useTransition } from 'react';
import { useRouter } from 'next/navigation';
import { Ban, Check, Info, ShoppingCart, TriangleAlert, X } from 'lucide-react';
import {
  buildAnalysisRows, summarizeAnalysis,
  MATURITY_LABEL, MATURITY_TONE, maturityLabel, maturityTone,
  compositeLabel, compositeTone, type CompositeState,
  TONE_TEXT_CLASS, TONE_BADGE_CLASS,
  type PriceMaturity, type AnalysisCatalogLookup, type TypologyMultiplierMap,
  type AnalysisItem,
} from '@/lib/priceMaturity';
import type {
  PriceRequestStatus, PriceRequestItemStatus, PriceRequestItemSource,
} from '@/types';
import { createPriceReviewRequest, requestRevisionCancellation, cancelRevisionRequestItem, postRevisionItemMessage } from './actions';
import type { ThreadMessage, ThreadAttachment } from '@/components/ui/ConsultaThread';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';
import { CompositeIconTooltip } from './CompositeTooltip';
import RevisionRequestsTab from './RevisionRequestsTab';
import { normalizeIdentity } from '@/lib/textSearch';
import { Tab } from '@/components/ui/Tabs';
import {
  buildRevisionLookup, buildMultipliers,
  COVERAGE_CSS_COLOR, COVERAGE_LABEL, COVERAGE_ORDER, type CoverageBucket,
} from '@/lib/revisionMaturity';
import { fmtMoneyArs, fmtMoneyCompactArs } from '@/lib/formatMoney';
import { IN, BTN, FONT_FEATURES } from '@/lib/ui-classes';
import { CenteredOverlay } from '@/components/ui/CenteredOverlay';
import SegmentedBar from '@/components/ui/charts/SegmentedBar';
import Donut from '@/components/ui/charts/Donut';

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
  // Sub-tanda F (mig 053) — precio BORRADOR (no oficial) cargado por Compras. Se
  // refleja acá con un chip "Borrador", distinto del oficial. Opcional: la
  // construcción optimista de OT no lo setea.
  draft_price?: number | string | null;
  draft_currency?: 'ARS' | 'USD' | null;
  draft_at?: string | null;
  draft_note?: string | null;
};
// Sub-tanda 4 (hilo de consulta por ítem, mig 052) — mensaje del hilo, lado OT.
export type OtRequestMessageRow = {
  id: string;
  request_item_id: string;
  author_role: 'compras' | 'ot';
  body: string;
  created_at: string;
  // Adjuntos (mig 055) con URL firmada ya resuelta en el loader (page.tsx), para
  // que OT VEA y abra lo que adjuntó Compras (mismo bucket, RLS por org).
  attachments?: ThreadAttachment[];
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
  existingRequestMessages: OtRequestMessageRow[];
};

// ── UI helpers ─────────────────────────────────────────────────────────────────

// Tono → clases: fuente única en lib/priceMaturity (TONE_TEXT/BADGE_CLASS).
// Color/orden/etiqueta por bucket: COVERAGE_CSS_COLOR / COVERAGE_ORDER /
// COVERAGE_LABEL (lib/revisionMaturity, compartidos con el gadget y el Resumen).

const MATURITY_ORDER: PriceMaturity[] = ['oficial', 'proyectado', 'manual_ot', 'sugerido', 'sin_precio'];

// Rediseño hi-fi — orden de los GLOBOS por estado (modo "Mayor impacto"): de
// más crítico a menos. 'oficial' sólo aparece si el filtro lo trae explícito.
const BUCKET_DISPLAY_ORDER: CoverageBucket[] = [
  'sin_precio', 'manual_ot', 'incompleto', 'sugerido', 'proyectado', 'oficial',
];

// Bucket de DISPLAY de una fila consolidada (Master Plan §5): compuesto → estado
// de 3 valores (actualizado→oficial, incompleto, sin_precio); simple → source.
// Coherente con coverageBucketOf del gadget. Incompleto gana a Sin precio (A3).
function displayBucketOf(g: { is_composite: boolean; composite_state: CompositeState; source: PriceMaturity }): CoverageBucket {
  if (g.is_composite) {
    if (g.composite_state === 'actualizado') return 'oficial';
    if (g.composite_state === 'incompleto') return 'incompleto';
    return 'sin_precio';
  }
  return g.source;
}
// D2 — textura para las filas ya enviadas a Compras (solo-lectura): se nota de
// un vistazo que ese ítem ya está pedido. Vive como clase `.sent-texture` en
// globals.css: pinstripe vertical hairline (elegida en la exploración C2 sobre
// los puntos previos), sutil en los 3 temas.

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

// Sub-tanda 4 — agrupa los mensajes del hilo por request_item_id (orden asc).
function buildMsgMap(rows: OtRequestMessageRow[]): Map<string, ThreadMessage[]> {
  const m = new Map<string, ThreadMessage[]>();
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const r of sorted) {
    const vm: ThreadMessage = {
      id: r.id, authorRole: r.author_role, body: r.body, createdAt: r.created_at,
      attachments: r.attachments,
    };
    const arr = m.get(r.request_item_id);
    if (arr) arr.push(vm); else m.set(r.request_item_id, [vm]);
  }
  return m;
}

export default function PriceRequestPanel({
  open, onClose, projectId, revisionId, revisionLabel,
  items, levels, catalogData,
  existingRequests, existingRequestItems, existingRequestMessages,
}: Props) {
  const router = useRouter();
  const [selected, setSelected]             = useState<Set<string>>(new Set());
  const [otNotes, setOtNotes]               = useState<Record<string, string>>({});
  const [filterSrc, setFilterSrc]           = useState<PriceMaturity | 'all' | 'incompleto'>('all');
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

  // Sub-tanda 4 — hilo de consulta por ítem (lado OT). Estado vivo (no por-ItemRow)
  // para que el indicador "necesita OT" del ítem/globo/pestaña se actualice al
  // responder. Optimista: append inmediato + revert si el server falla.
  const [messagesByItem, setMessagesByItem] = useState<Map<string, ThreadMessage[]>>(
    () => buildMsgMap(existingRequestMessages),
  );
  useEffect(() => { setMessagesByItem(buildMsgMap(existingRequestMessages)); }, [existingRequestMessages]);
  const [msgError, setMsgError] = useState<string | null>(null);
  // Sub-tanda D — pedidos con cancelación SOLICITADA a Compras de forma optimista
  // (feedback inmediato; la señal persistida la trae messagesByItem tras refresh).
  const [pendingCancelReqIds, setPendingCancelReqIds] = useState<Set<string>>(new Set());

  async function handlePostItemMessage(itemId: string, body: string) {
    const text = body.trim();
    if (!text) return;
    const tmpId = `tmp-${Date.now()}`;
    const temp: ThreadMessage = { id: tmpId, authorRole: 'ot', body: text, createdAt: new Date().toISOString() };
    setMessagesByItem((prev) => {
      const next = new Map(prev);
      next.set(itemId, [...(next.get(itemId) ?? []), temp]);
      return next;
    });
    setMsgError(null);
    const res = await postRevisionItemMessage(itemId, text);
    setMessagesByItem((prev) => {
      const next = new Map(prev);
      const list = next.get(itemId) ?? [];
      next.set(
        itemId,
        'error' in res
          ? list.filter((m) => m.id !== tmpId)
          : list.map((m) => (m.id === tmpId ? res.message : m)),
      );
      return next;
    });
    if ('error' in res) setMsgError(res.error);
  }

  // ── Lookups ──────────────────────────────────────────────────────────────────

  const lookup = useMemo<AnalysisCatalogLookup>(
    () => buildRevisionLookup(catalogData),
    [catalogData],
  );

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

  const multipliers = useMemo<TypologyMultiplierMap>(
    () => buildMultipliers(levels),
    [levels],
  );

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

  // B) Confiabilidad por monto conocido (sin_precio excluido del denominador).
  // Lectura por MONTO y peor estado (Master Plan §5): suma instancias.
  const knownRows      = useMemo(() => rows.filter((r) => r.source !== 'sin_precio'), [rows]);
  const knownBreakdown = useMemo(() => summarizeAnalysis(knownRows), [knownRows]);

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

  // A2/A3 — cobertura por cantidad de ítems DISTINTOS (identidad), clasificada por
  // bucket de display. Reemplaza el conteo por instancia (summarizeAnalysis): un
  // mismo ítem en N tipologías cuenta 1; un compuesto incompleto va sólo a
  // Incompleto (no también a Sin precio).
  const coverageCounts = useMemo(() => {
    const out: Record<CoverageBucket, number> = {
      oficial: 0, manual_ot: 0, proyectado: 0, desactualizado: 0, sugerido: 0, sin_precio: 0, incompleto: 0,
    };
    for (const g of consolidatedRows) out[displayBucketOf(g)] += 1;
    return out;
  }, [consolidatedRows]);
  const coverageTotal = consolidatedRows.length;
  const sinPrecioCount = coverageCounts.sin_precio;

  // Filtro operativo:
  //   · filterSrc='all' (default) → EXCLUYE 'oficial' de la lista operativa
  //     (los oficiales sin nada por hacer no son accionables). Siguen contando
  //     en los KPIs de cobertura/confiabilidad.
  //   · Si el usuario clickea el bucket 'oficial' explícitamente, los muestra.
  //   · A2/A3 — el filtro opera por BUCKET DE DISPLAY (displayBucketOf), coherente
  //     con el conteo de los chips (ítems distintos) y con el gadget: un compuesto
  //     incompleto cae sólo en 'incompleto' (no en 'sin_precio').
  //   · Rediseño OT — las filas ya enviadas (all_open) YA NO se excluyen: siguen
  //     visibles en su lugar normal, en solo-lectura (checkbox deshabilitado +
  //     tratamiento "ya pedido"). La lectura A (cobertura) cuenta ítems distintos
  //     por bucket de display; la B (confiabilidad) sigue por monto y peor estado.
  const filteredRows = useMemo(() => {
    let r: ConsolidatedRow[];
    if (filterSrc === 'all') {
      // 'all' excluye los oficiales (no accionables) — por bucket de display.
      r = consolidatedRows.filter((g) => displayBucketOf(g) !== 'oficial');
    } else {
      r = consolidatedRows.filter((g) => displayBucketOf(g) === filterSrc);
    }
    return [...r].sort((a, b) => b.impact_ars_sum - a.impact_ars_sum);
  }, [consolidatedRows, filterSrc]);

  const categoryGroups = useMemo(
    () => listMode === 'by_category' ? groupByCategory(filteredRows) : null,
    [filteredRows, listMode],
  );

  // Escala ÚNICA de la mini-barra de Impacto: máximo de la vista filtrada
  // (visible), compartido por todos los globos/grupos para que la barra sea
  // comparable entre filas de toda la lista, no relativa a cada grupo.
  const visibleBarMax = useMemo(
    () => Math.max(0, ...filteredRows.map((r) => r.impact_ars_sum)),
    [filteredRows],
  );

  // Rediseño hi-fi — GLOBOS por estado (modo "Mayor impacto"): agrupa la vista
  // filtrada por bucket de display en orden de criticidad. Dentro de cada globo,
  // las filas ya pedidas (all_open) se hunden al fondo SIN alterar el orden por
  // impacto del resto (filteredRows ya viene por impacto desc; el split por
  // all_open es estable).
  const stateBuckets = useMemo(() => {
    if (listMode !== 'by_impact') return null;
    const byBucket = new Map<CoverageBucket, ConsolidatedRow[]>();
    for (const g of filteredRows) {
      const b = displayBucketOf(g);
      if (!byBucket.has(b)) byBucket.set(b, []);
      byBucket.get(b)!.push(g);
    }
    return BUCKET_DISPLAY_ORDER
      .filter((b) => (byBucket.get(b)?.length ?? 0) > 0)
      .map((b) => {
        const bucketRows = byBucket.get(b)!;
        const active = bucketRows.filter((g) => !g.all_open);
        const sunk   = bucketRows.filter((g) => g.all_open);
        return {
          bucket: b,
          rows: [...active, ...sunk],
          exposure: bucketRows.reduce((s, g) => s + g.impact_ars_sum, 0),
        };
      });
  }, [filteredRows, listMode]);

  // Candidatos a "Enviar todo": no oficial, sin TODOS los miembros con
  // solicitud abierta, con link al catálogo. Opera sobre la vista filtrada.
  const sendAllCandidates = useMemo(
    () => filteredRows.filter((g) =>
      g.source !== 'oficial' && g.hasLink && !g.all_open,
    ),
    [filteredRows],
  );

  // Footer — resumen de seleccionados (n filas · $ impacto). Mismo predicado
  // que el submit: visibles según filtro, con link, no ya-pedidas.
  const selectedSummary = useMemo(() => {
    let count = 0;
    let impact = 0;
    for (const g of filteredRows) {
      if (!selected.has(g.key) || !g.hasLink || g.all_open) continue;
      count++;
      impact += g.impact_ars_sum;
    }
    return { count, impact };
  }, [filteredRows, selected]);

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

  // Rediseño hi-fi — toggle de selección de un GLOBO completo: si todos los
  // solicitables del globo ya están seleccionados → deselecciona; si no,
  // selecciona todos (prellenando observaciones como selectAllVisible).
  function toggleBucketSelection(bucketRows: ConsolidatedRow[]) {
    const selectable = bucketRows.filter((g) => g.hasLink && !g.all_open);
    if (selectable.length === 0) return;
    const allSelected = selectable.every((g) => selected.has(g.key));
    if (allSelected) {
      setSelected((prev) => {
        const next = new Set(prev);
        for (const g of selectable) next.delete(g.key);
        return next;
      });
      return;
    }
    const newNotes: Record<string, string> = {};
    const next = new Set(selected);
    for (const g of selectable) {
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
    // Defensa en profundidad: los grupos ya pedidos (all_open) son visibles pero
    // no seleccionables (checkbox disabled); igual los excluimos acá por las dudas.
    const selectedGroups = filteredRows.filter((g) => selected.has(g.key) && g.hasLink && !g.all_open);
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
  // Sub-tanda D — OT NO cancela el pedido directamente: SOLICITA la cancelación a
  // Compras (señal). Optimista: marca el pedido como "cancelación solicitada" en un
  // set local (feedback inmediato); la señal se persiste como mensaje-marcador (la
  // ve Compras y decide). Si falla, revierte el set + aviso inline.
  function handleRequestCancellation(requestId: string) {
    setPendingCancelReqIds((prev) => new Set(prev).add(requestId));
    start(async () => {
      const res = await requestRevisionCancellation(projectId, revisionId, requestId);
      if ('error' in res && res.error) {
        setPendingCancelReqIds((prev) => {
          const next = new Set(prev);
          next.delete(requestId);
          return next;
        });
        setFeedback({ kind: 'err', msg: res.error });
      } else {
        setFeedback({ kind: 'ok', msg: 'Cancelación solicitada a Compras' });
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

  // ── Render de fila (compartido entre globos por estado y Por categoría) ───────
  //
  // Deltas del rediseño: Categoría sola (sin Familia); Designación ancha con
  // ellipsis + tooltip nativo; marca inline como dato secundario; densidad =
  // tabla de Cómputo (px-3 py-1.5, text-xs). En modo globos el estado lo da el
  // globo (sin columna Estado); en Por categoría se conserva el badge de estado.

  function renderRow(
    g: ConsolidatedRow,
    opts: { middle: 'category' | 'state'; barMax: number },
  ) {
    // §5 — etiqueta de estado del ítem desde el catálogo canónico. Compuestos:
    // compositeLabel/Tone(composite_state de 3 valores) → todos oficiales =
    // "Actualizado", todos sin precio = "Sin precio", cualquier otra mezcla =
    // "Incompleto". El filtro/breakdown sigue por g.source (peor estado).
    const tone        = g.is_composite ? compositeTone(g.composite_state) : maturityTone(g.source);
    const bucket      = displayBucketOf(g);
    const bucketColor = COVERAGE_CSS_COLOR[bucket];
    const checked     = selected.has(g.key);
    // Rediseño OT — fila "ya pedida": TODOS sus miembros tienen solicitud abierta.
    // Queda visible (hundida al fondo del globo) pero en solo-lectura (checkbox
    // off + textura de puntos). No se puede volver a pedir.
    const alreadyRequested = g.all_open;
    const canSel      = g.hasLink && !alreadyRequested;
    const disabledMsg = !g.hasLink
      ? 'Sin link al catálogo — no se puede solicitar'
      : alreadyRequested
        ? 'Todos los ítems del grupo ya tienen solicitud abierta'
        : '';
    const memberCount = g.members.length;
    // D2 — fila "ya pedida" en SOLO-LECTURA de fila completa: textura
    // `.sent-texture` + toda la fila atenuada; no responde al hover (no
    // accionable). La fila enviable mantiene hover/checked (checked = acento
    // suave tokenizado).
    const rowBg = alreadyRequested
      ? 'sent-texture text-muted'
      : `transition-theme hover:bg-row-hover ${checked ? 'bg-accent-soft' : ''}`;
    const barPct = opts.barMax > 0
      ? Math.max(3, Math.round((g.impact_ars_sum / opts.barMax) * 100))
      : 0;
    return (
      <Fragment key={g.key}>
        <tr className={rowBg}>
          <td className="px-3 py-1.5">
            {/* D2 — checkbox deshabilitado para filas no solicitables (ya pedidas o
               sin link): cursor not-allowed + ícono de prohibido (Ban) al hover. */}
            <label
              className={`group relative inline-flex items-center ${canSel ? 'cursor-pointer' : 'cursor-not-allowed'}`}
              title={disabledMsg}
            >
              <input
                type="checkbox" checked={checked} onChange={() => toggle(g)}
                disabled={!canSel}
                className="cursor-pointer disabled:cursor-not-allowed"
              />
              {!canSel && (
                <Ban
                  aria-hidden
                  strokeWidth={2}
                  className="pointer-events-none absolute left-full ml-1 h-3.5 w-3.5 text-faint opacity-0 transition-opacity group-hover:opacity-100"
                />
              )}
            </label>
          </td>
          <td className={`px-3 py-1.5 ${alreadyRequested ? 'text-muted' : 'text-fg'}`}>
            <span className="flex min-w-0 items-center gap-1.5">
              {g.is_composite && g.recipe_id && (
                <span className="inline-flex shrink-0 items-center">
                  <CompositeIconTooltip
                    recipeName={recipeNameById[g.recipe_id] ?? '—'}
                    components={catalogData?.recipePricesById?.[g.recipe_id]?.components_resolved ?? []}
                    iconClassName="w-3.5 h-3.5 text-info"
                  />
                </span>
              )}
              {/* Designación ancha: trunca con ellipsis + tooltip con el nombre
                 completo al hover (delta del cliente). */}
              <span className="min-w-0 truncate font-medium" title={g.designation}>
                {g.designation}
              </span>
              {g.brand && (
                <span className="shrink-0 text-[10px] text-faint" title={`Marca: ${g.brand}`}>
                  · {g.brand}
                </span>
              )}
              {!g.hasLink && <span className="shrink-0 text-[9px] italic text-faint">(libre)</span>}
              {g.has_derived && (
                <span className="shrink-0 text-[9px] italic text-info-violet">(derivada)</span>
              )}
              {memberCount > 1 && (
                <span className="shrink-0 text-[9px] text-faint">×{memberCount}</span>
              )}
              {/* Rediseño OT — fila ya pedida (todos los miembros en solicitud):
                 badge gris "Ya pedido" tokenizado. */}
              {alreadyRequested ? (
                <span className="shrink-0 rounded-chip border border-line-2 bg-raise px-1.5 py-0.5 text-[9px] font-medium text-muted">
                  Ya pedido
                </span>
              ) : g.open_member_count > 0 && (
                // Fila parcial: algunos miembros ya enviados a Compras (el resto sigue
                // enviable). Indicador discreto; el detalle vive en la pestaña Solicitudes.
                <span className="shrink-0 text-[9px] text-accent-ink">
                  {g.open_member_count} en solicitud
                </span>
              )}
            </span>
          </td>
          {opts.middle === 'category' ? (
            <td className="truncate px-3 py-1.5 text-muted" title={g.category_name ?? undefined}>
              {g.category_name || '—'}
            </td>
          ) : (
            <td className="whitespace-nowrap px-3 py-1.5">
              <span className={`rounded-chip border px-1.5 py-0.5 text-[10px] font-medium ${TONE_BADGE_CLASS[tone]} ${alreadyRequested ? 'opacity-60' : ''}`}>
                {g.is_composite ? compositeLabel(g.composite_state) : maturityLabel(g.source)}
              </span>
            </td>
          )}
          <td className={`whitespace-nowrap px-3 py-1.5 text-right tabular-nums ${alreadyRequested ? 'text-muted' : bucket === 'sin_precio' ? 'text-neg' : 'text-fg'}`}>
            {g.unit_price != null ? fmtMoneyArs(g.unit_price) : '$ —'}
          </td>
          {/* Impacto — número COMPLETO (sin abreviar; delta del cliente: el Resumen
             mantiene "M", esta columna no) a la derecha en columna fija tabular, y
             mini-barra en SU PROPIA subcolumna (mismo track en todas las filas,
             escala = máximo visible de la vista filtrada). */}
          <td className="w-[190px] whitespace-nowrap px-3 py-1.5">
            <span className="grid grid-cols-[52px_1fr] items-center gap-2">
              {bucket === 'sin_precio' ? (
                <>
                  <span aria-hidden />
                  <span className={`text-right ${alreadyRequested ? 'text-muted' : 'text-neg'}`}>no cuantificado</span>
                </>
              ) : (
                <>
                  <span className="h-1.5 overflow-hidden rounded-full bg-bar-track">
                    <span
                      className="block h-full rounded-full"
                      style={{ width: `${barPct}%`, background: bucketColor, opacity: alreadyRequested ? 0.45 : 1 }}
                    />
                  </span>
                  <span className={`text-right font-medium tabular-nums ${alreadyRequested ? 'text-muted' : 'text-fg'}`}>
                    {fmtMoneyArs(g.impact_ars_sum)}
                  </span>
                </>
              )}
            </span>
          </td>
        </tr>
        {checked && canSel && (
          <tr className="bg-accent-soft">
            <td className="px-3 py-1" />
            <td colSpan={4} className="px-3 py-1.5">
              <input
                type="text"
                value={otNotes[g.key] ?? ''}
                onChange={(e) => setNote(g.key, e.target.value)}
                placeholder="Observación para Compras (ej: marca por pliego, urgente…)"
                maxLength={200}
                className={`${IN} text-ui-sm`}
              />
            </td>
          </tr>
        )}
      </Fragment>
    );
  }

  // Anchos de columna COMPARTIDOS por TODAS las tablas (globos por estado y Por
  // categoría) → con `table-fixed` las columnas alinean ENTRE cards, no sólo dentro
  // de cada una. Designación = flexible (col sin width); el resto, ancho fijo.
  function colGroup() {
    return (
      <colgroup>
        <col style={{ width: 40 }} />
        <col />
        <col style={{ width: 160 }} />
        <col style={{ width: 124 }} />
        <col style={{ width: 190 }} />
      </colgroup>
    );
  }

  // Encabezado de tabla compartido (globos / por categoría).
  function tableHead(middle: 'category' | 'state') {
    return (
      <thead>
        <tr className="text-left text-faint">
          <th className="w-8 px-3 py-1.5" />
          <th className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider">Designación</th>
          <th className="whitespace-nowrap px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider">
            {middle === 'category' ? 'Categoría' : 'Estado'}
          </th>
          <th className="whitespace-nowrap px-3 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider">Precio u.</th>
          <th className="whitespace-nowrap px-3 py-1.5 text-right text-[10px] font-semibold uppercase tracking-wider">Impacto</th>
        </tr>
      </thead>
    );
  }

  // ── Render ────────────────────────────────────────────────────────────────────

  const showRiskAlerts = sinPrecioCount > 0 || nonOfficialMonetaryPct > 30 || criticalCategories.length > 0;

  // KPIs de la banda superior.
  const confPct = knownBreakdown.totalWeight > 0
    ? Math.round((knownBreakdown.oficial.weight / knownBreakdown.totalWeight) * 100)
    : 0;
  const knownItemsCount = coverageTotal - sinPrecioCount;
  const manualWeight = knownBreakdown.manual_ot.weight;
  const manualPct = knownBreakdown.totalWeight > 0
    ? Math.round((manualWeight / knownBreakdown.totalWeight) * 100)
    : 0;

  // Donut de confiabilidad: estados con monto conocido (sin_precio excluido).
  const knownDonutSegments = MATURITY_ORDER
    .filter((b) => b !== 'sin_precio' && knownBreakdown[b].weight > 0)
    .map((b) => ({
      value: knownBreakdown[b].weight,
      color: COVERAGE_CSS_COLOR[b],
      label: MATURITY_LABEL[b],
    }));

  return (
    // Overlay centrado (shell compartido): la cotización queda detrás, atenuada
    // y con blur; ESC y click afuera cierran; el botón de la topbar alterna.
    <CenteredOverlay onClose={onClose} ariaLabel="Solicitud de precio">
      <div
        className="flex max-h-[calc(100vh-76px)] w-full max-w-[1020px] flex-col overflow-hidden rounded-modal border border-line-2 bg-surface shadow-modal motion-safe:animate-modal-in"
        style={FONT_FEATURES}
      >
        {/* Header */}
        <div className="shrink-0 border-b border-line px-6 pt-5">
          <div className="flex items-start gap-3">
            <div className="min-w-0 flex-1">
              <div className="flex items-center gap-2.5">
                <h2 className="text-[19px] font-bold leading-tight tracking-ui-tight text-fg">
                  Solicitud de precio
                </h2>
                <span className="shrink-0 rounded-input border border-line bg-inset px-2 py-0.5 tabular-nums text-ui-sm font-semibold text-muted">
                  {revisionLabel}
                </span>
              </div>
              <p className="mt-1 text-ui-base text-muted">
                Cobertura y confiabilidad de precios. Seleccioná ítems para pedir revisión a Compras A.
              </p>
            </div>
            <button
              type="button" onClick={onClose} aria-label="Cerrar"
              className="grid h-8 w-8 shrink-0 place-items-center rounded-btn border border-line-2 bg-surface-2 text-muted transition-theme hover:text-fg"
            >
              <X size={16} strokeWidth={2} aria-hidden />
            </button>
          </div>
          {/* Tabs (Tanda 3) — Análisis (dashboard) vs. Solicitudes (globos enviados). */}
          <div className="mt-2.5 flex items-center gap-1">
            {([
              ['analysis', 'Análisis'] as const,
              ['requests', `Solicitudes${activeRequestCount > 0 ? ` (${activeRequestCount})` : ''}`] as const,
            ]).map(([tab, label]) => (
              <Tab key={tab} active={activeTab === tab} onClick={() => setActiveTab(tab)}>
                {label}
              </Tab>
            ))}
          </div>
        </div>

      {activeTab === 'analysis' ? (
        <>
        {/* Body */}
        <div className="flex-1 space-y-4 overflow-y-auto px-6 py-5 text-xs">

          {/* ── Banda de KPIs ──────────────────────────────────────────────────── */}
          <div className="texture-diag flex overflow-hidden rounded-card border border-line bg-surface-2">
            <div className="flex-1 border-r border-line px-4 py-3.5">
              <p className="text-[10px] font-bold uppercase tracking-label text-muted">Confiabilidad</p>
              <p className="mt-1.5 text-[27px] font-bold leading-none tabular-nums tracking-ui-tight text-accent-ink">
                {confPct}<span className="text-[0.62em] font-semibold text-muted">%</span>
              </p>
              <p className="mt-1.5 text-ui-sm text-muted">del monto conocido</p>
            </div>
            <div className="flex-1 border-r border-line px-4 py-3.5">
              <p className="text-[10px] font-bold uppercase tracking-label text-muted">Monto conocido</p>
              <p className="mt-1.5 whitespace-nowrap text-[27px] font-bold leading-none tabular-nums tracking-ui-tight text-fg">
                {fmtMoneyCompactArs(knownBreakdown.totalWeight)}
              </p>
              <p className="mt-1.5 text-ui-sm tabular-nums text-muted">
                {knownItemsCount} ítem{knownItemsCount !== 1 ? 's' : ''} con precio
              </p>
            </div>
            <div className="flex-1 border-r border-line px-4 py-3.5">
              <p className="text-[10px] font-bold uppercase tracking-label text-muted">En revisión manual</p>
              <p className="mt-1.5 whitespace-nowrap text-[27px] font-bold leading-none tabular-nums tracking-ui-tight text-info-violet">
                {fmtMoneyCompactArs(manualWeight)}
              </p>
              <p className="mt-1.5 text-ui-sm tabular-nums text-muted">
                {manualPct}% · {coverageCounts.manual_ot} ítem{coverageCounts.manual_ot !== 1 ? 's' : ''}
              </p>
            </div>
            <div className="flex-1 px-4 py-3.5">
              <p className="text-[10px] font-bold uppercase tracking-label text-muted">Sin cuantificar</p>
              <p className="mt-1.5 text-[27px] font-bold leading-none tabular-nums tracking-ui-tight text-neg">
                {sinPrecioCount}
              </p>
              <p className="mt-1.5 text-ui-sm text-muted">ítem{sinPrecioCount !== 1 ? 's' : ''} sin precio</p>
            </div>
          </div>

          {/* ── A + B: dos lecturas ─────────────────────────────────────────────── */}
          <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">

            {/* A) Cobertura por cantidad — barra segmentada 100% + leyenda */}
            <div className="texture-diag rounded-card border border-line bg-surface-2 p-4">
              <p className="mb-3 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                <span className="text-faint">A</span>
                Cobertura por cantidad de ítems
                <span className="h-px flex-1 bg-line" aria-hidden />
              </p>
              {coverageTotal === 0 ? (
                <p className="text-ui-sm italic text-faint">Sin ítems.</p>
              ) : (
                <>
                  <SegmentedBar
                    segments={COVERAGE_ORDER.map((b) => ({
                      value: coverageCounts[b],
                      color: COVERAGE_CSS_COLOR[b],
                      label: `${COVERAGE_LABEL[b]}: ${coverageCounts[b]}`,
                    }))}
                  />
                  <div className="mt-3.5 space-y-2">
                    {COVERAGE_ORDER.map((b) => {
                      const count = coverageCounts[b];
                      if (count === 0) return null;
                      return (
                        <div key={b} className="flex items-center gap-2.5 text-ui-base">
                          <span
                            className="h-2 w-2 shrink-0 rounded-[3px]"
                            style={{ background: COVERAGE_CSS_COLOR[b] }}
                            aria-hidden
                          />
                          <span className="text-muted">{COVERAGE_LABEL[b]}</span>
                          <span className="ml-auto tabular-nums text-faint">{pct(count, coverageTotal)}</span>
                          <span className="w-6 text-right font-bold tabular-nums text-fg">{count}</span>
                        </div>
                      );
                    })}
                  </div>
                </>
              )}
            </div>

            {/* B) Confiabilidad sobre monto conocido — donut + leyenda */}
            <div className="texture-diag rounded-card border border-line bg-surface-2 p-4">
              <p className="mb-3 flex items-center gap-2 text-[10.5px] font-bold uppercase tracking-label text-muted">
                <span className="text-faint">B</span>
                Confiabilidad sobre monto conocido
                <span className="h-px flex-1 bg-line" aria-hidden />
              </p>
              {knownBreakdown.totalWeight > 0 ? (
                <>
                  <div className="flex items-center gap-5">
                    <Donut
                      size={132}
                      stroke={4.5}
                      segments={knownDonutSegments}
                      centerTop={`${confPct}%`}
                      centerBottom="confiable"
                    />
                    <div className="flex min-w-0 flex-1 flex-col gap-3">
                      {MATURITY_ORDER.filter((b) => b !== 'sin_precio').map((b) => {
                        const bucket = knownBreakdown[b];
                        if (bucket.weight === 0) return null;
                        const tone = MATURITY_TONE[b];
                        return (
                          <div key={b}>
                            <div className="flex items-center gap-2 text-ui-sm font-semibold text-muted">
                              <span
                                className="h-[9px] w-[9px] shrink-0 rounded-[3px]"
                                style={{ background: COVERAGE_CSS_COLOR[b] }}
                                aria-hidden
                              />
                              {MATURITY_LABEL[b]}
                              <span className={`ml-auto font-bold tabular-nums ${TONE_TEXT_CLASS[tone]}`}>
                                {pct(bucket.weight, knownBreakdown.totalWeight)}
                              </span>
                            </div>
                            <p className="mt-0.5 text-[17px] font-bold tabular-nums tracking-ui-tight text-fg">
                              {fmtMoneyCompactArs(bucket.weight)}
                            </p>
                          </div>
                        );
                      })}
                    </div>
                  </div>
                  {sinPrecioCount > 0 && (
                    <p className="mt-3.5 flex items-center gap-2 border-t border-line pt-3 text-ui-sm text-muted">
                      <Info size={14} strokeWidth={2} className="shrink-0 text-neg" aria-hidden />
                      <span>
                        {sinPrecioCount} ítem{sinPrecioCount !== 1 ? 's' : ''} sin precio
                        {' '}queda{sinPrecioCount !== 1 ? 'n' : ''} fuera del monto —{' '}
                        <span className="font-semibold text-neg">riesgo no medido</span>
                      </span>
                    </p>
                  )}
                </>
              ) : (
                <p className="text-ui-sm italic text-faint">
                  Sin ítems con precio.
                  {sinPrecioCount > 0 && ` (${sinPrecioCount} sin precio)`}
                </p>
              )}
            </div>
          </div>

          {/* ── Alerta de riesgo (respira, gateada por reduced-motion) ─────────── */}
          {showRiskAlerts && (
            <div className="flex items-start gap-2.5 rounded-btn border border-warn-soft bg-warn-soft px-3.5 py-3 motion-safe:animate-breathe">
              <TriangleAlert size={16} strokeWidth={2} className="mt-0.5 shrink-0 text-warn" aria-hidden />
              <div className="space-y-0.5 text-ui-base text-fg">
                {criticalCategories.length > 0 && (
                  <p>
                    Categorías con <b className="text-warn">&gt;60% no oficial</b>: {criticalCategories.join(', ')}.
                  </p>
                )}
                {nonOfficialMonetaryPct > 30 && (
                  <p>
                    <b className="text-warn">{Math.round(nonOfficialMonetaryPct)}%</b> del monto conocido es no oficial.
                  </p>
                )}
                {sinPrecioCount > 0 && (
                  <p>
                    <b className="text-warn">{sinPrecioCount} ítem{sinPrecioCount !== 1 ? 's' : ''} sin precio</b> sin impacto cuantificado.
                  </p>
                )}
              </div>
            </div>
          )}

          {/* ── Controles de lista ─────────────────────────────────────────────── */}
          <div className="flex flex-wrap items-center gap-2">
            {/* Modo de listado */}
            <div className="flex shrink-0 overflow-hidden rounded-input border border-line">
              {(['by_impact', 'by_category'] as const).map((m) => (
                <button
                  key={m} type="button"
                  onClick={() => setListMode(m)}
                  className={`px-2.5 py-1 text-ui-sm font-semibold transition-theme ${
                    listMode === m ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:text-fg'
                  }`}
                >
                  {m === 'by_impact' ? 'Mayor impacto' : 'Por categoría'}
                </button>
              ))}
            </div>

            {/* Filtro por bucket de display (A2/A3) — conteo = filas distintas.
               El "limpiar" NO vive acá: insertarlo movía los chips al activar un
               filtro. Vive en la línea de estado de abajo (posición estable). */}
            <div className="flex flex-1 flex-wrap items-center gap-1.5">
              {COVERAGE_ORDER.map((b) => {
                const count = coverageCounts[b];
                if (count === 0) return null;
                const active = filterSrc === b;
                return (
                  <button
                    key={b} type="button"
                    onClick={() => setFilterSrc((c) => c === b ? 'all' : b)}
                    className={`inline-flex h-7 items-center gap-1.5 rounded-input border px-2.5 text-ui-base font-semibold transition-theme ${
                      active
                        ? 'border-line-2 bg-raise text-fg'
                        : 'border-line bg-surface-2 text-muted hover:text-fg'
                    }`}
                  >
                    <span
                      className="h-1.5 w-1.5 rounded-full"
                      style={{ background: COVERAGE_CSS_COLOR[b] }}
                      aria-hidden
                    />
                    {COVERAGE_LABEL[b]}
                    <span className={`tabular-nums ${active ? 'text-accent-ink' : 'text-faint'}`}>{count}</span>
                  </button>
                );
              })}
            </div>

          </div>

          {/* Línea de estado del filtro + acciones de selección — SIEMPRE
             renderizada (altura estable con o sin filtro activo). Los botones
             viven ACÁ y no junto a los chips: así los chips conservan su fila
             completa y no se amontonan cuando aparece "Enviar todo". */}
          <div className="-mt-2 flex h-7 items-center gap-3">
            <p className="flex min-w-0 flex-1 items-center gap-2 text-[10px] text-faint">
              <span className="truncate">
                {filterSrc === 'all'
                  ? `${filteredRows.length} grupo${filteredRows.length !== 1 ? 's' : ''} operativo${filteredRows.length !== 1 ? 's' : ''} · oficiales excluidos`
                  : `Filtro: ${COVERAGE_LABEL[filterSrc]} · ${filteredRows.length} grupo${filteredRows.length !== 1 ? 's' : ''}`}
                {selected.size > 0 && ` · ${selected.size} seleccionado${selected.size !== 1 ? 's' : ''}`}
              </span>
              {filterSrc !== 'all' && (
                <button
                  type="button" onClick={() => setFilterSrc('all')}
                  className="shrink-0 font-semibold text-muted underline transition-theme hover:text-fg"
                >
                  limpiar filtro
                </button>
              )}
            </p>
            {/* Acciones de selección (patrón existente de la app) */}
            <div className="flex shrink-0 gap-1.5">
              <button
                type="button" onClick={selectAllVisible}
                className="h-7 rounded-input border border-line-2 bg-surface-2 px-2.5 text-ui-base font-semibold text-muted transition-theme hover:bg-raise hover:text-fg"
              >
                Sel. visibles
              </button>
              {sendAllCandidates.length > 0 && (
                <button
                  type="button" onClick={handleSendAll}
                  className="h-7 rounded-input border border-warn bg-warn-soft px-2.5 text-ui-base font-semibold text-warn transition-theme hover:brightness-110"
                >
                  Enviar todo ({sendAllCandidates.length})
                </button>
              )}
              <button
                type="button" onClick={clearSelection}
                disabled={selected.size === 0}
                className="h-7 rounded-input border border-line px-2.5 text-ui-base font-semibold text-muted transition-theme hover:bg-raise hover:text-fg disabled:opacity-40"
              >
                Limpiar sel.
              </button>
            </div>
          </div>

          {/* ── Cola de revisión ───────────────────────────────────────────────── */}
          {filteredRows.length === 0 ? (
            <div className="rounded-card border border-dashed border-line py-8 text-center">
              <p className="text-xs italic text-faint">Sin ítems para mostrar.</p>
            </div>
          ) : listMode === 'by_category' && categoryGroups ? (
            // ── Modo: Por categoría — UNA sola tabla (columnas alineadas entre
            //    grupos). Cada categoría es una fila-encabezado que abre su grupo.
            <div className="overflow-hidden rounded-card border border-line-2 bg-surface shadow-card">
              <table className="w-full table-fixed">
                {colGroup()}
                {tableHead('state')}
                {categoryGroups.map((g) => (
                  <tbody key={g.name} className="divide-y divide-line">
                    <tr className="bg-raise">
                      <td colSpan={5} className="border-t border-line-2 px-3 py-1.5">
                        <span className="text-ui-sm font-semibold text-fg">{g.name}</span>
                        <span className="ml-2 text-[10px] tabular-nums text-muted">{fmtMoneyCompactArs(g.totalImpact)}</span>
                      </td>
                    </tr>
                    {g.rows.map((r) => renderRow(r, { middle: 'state', barMax: visibleBarMax }))}
                  </tbody>
                ))}
              </table>
            </div>
          ) : (
            // ── Modo: Mayor impacto — GLOBOS por estado (Sin precio → Manual OT →
            //    Incompleto), cada uno con su borde de color, conteo, monto
            //    expuesto y toggle Seleccionar/Deseleccionar del grupo.
            <div className="space-y-3">
              {stateBuckets?.map(({ bucket, rows: bucketRows, exposure }) => {
                const color = COVERAGE_CSS_COLOR[bucket];
                const selectable = bucketRows.filter((g) => g.hasLink && !g.all_open);
                const allSelected = selectable.length > 0 && selectable.every((g) => selected.has(g.key));
                return (
                  <div
                    key={bucket}
                    className="texture-diag overflow-hidden rounded-card border border-line bg-surface-2"
                    // Borde de color como border real (no inset box-shadow): las filas
                    // "ya pedido" pintan su propio fondo (.sent-texture) y taparían la
                    // franja interior; un border queda fuera del content box y el globo
                    // encierra a TODOS sus ítems.
                    style={{ borderLeft: `3px solid ${color}` }}
                  >
                    <div className="flex items-center gap-2.5 px-4 py-2.5">
                      <span
                        className="h-[9px] w-[9px] shrink-0 rounded-[3px]"
                        style={{ background: color }}
                        aria-hidden
                      />
                      <span className="text-[13px] font-bold text-fg">{COVERAGE_LABEL[bucket]}</span>
                      <span className="text-ui-sm tabular-nums text-muted">
                        {bucketRows.length} ítem{bucketRows.length !== 1 ? 's' : ''}
                        {bucket === 'sin_precio'
                          ? ' · riesgo no cuantificado'
                          : ` · ${fmtMoneyCompactArs(exposure)} expuesto`}
                      </span>
                      <button
                        type="button"
                        onClick={() => toggleBucketSelection(bucketRows)}
                        disabled={selectable.length === 0}
                        className="ml-auto inline-flex items-center gap-1.5 text-ui-sm font-semibold text-muted transition-theme hover:text-fg disabled:cursor-not-allowed disabled:opacity-40"
                      >
                        <span
                          className={`grid h-4 w-4 place-items-center rounded-chip border transition-theme ${
                            allSelected ? 'border-accent bg-accent' : 'border-line-2 bg-inset'
                          }`}
                          aria-hidden
                        >
                          {allSelected && <Check size={11} strokeWidth={3} className="text-accent-deeper" />}
                        </span>
                        {allSelected ? 'Deseleccionar' : 'Seleccionar'}
                      </button>
                    </div>
                    <div className="border-t border-line">
                      <table className="w-full table-fixed">
                        {colGroup()}
                        {tableHead('category')}
                        <tbody className="divide-y divide-line">
                          {bucketRows.map((r) => renderRow(r, { middle: 'category', barMax: visibleBarMax }))}
                        </tbody>
                      </table>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="shrink-0 space-y-2 border-t border-line bg-surface-2 px-6 py-3.5">
          {/* Aviso "Enviar todo" no bloqueante */}
          {showSendAllWarn && (
            <div className="flex items-start justify-between gap-2 rounded-btn border border-warn bg-warn-soft px-3 py-2">
              <p className="text-ui-sm text-warn">
                Enviar todos los ítems puede generar más carga para Compras.
                Priorizar por impacto suele acelerar la respuesta.
              </p>
              <button
                type="button" onClick={() => setShowSendAllWarn(false)}
                aria-label="Cerrar aviso"
                className="mt-0.5 shrink-0 text-warn transition-theme hover:brightness-110"
              >
                <X size={12} strokeWidth={2} aria-hidden />
              </button>
            </div>
          )}
          {feedback && (
            <p className={`rounded-btn border px-2 py-1 text-ui-sm ${
              feedback.kind === 'ok'
                ? 'border-accent bg-accent-soft text-accent-ink'
                : 'border-neg bg-neg-soft text-neg'
            }`}>
              {feedback.msg}
            </p>
          )}
          <div className="flex items-center gap-3">
            <div className="flex min-w-[150px] shrink-0 flex-col gap-0.5">
              <span className="text-[10px] font-bold uppercase tracking-label text-muted">Seleccionados</span>
              <span className="text-[16px] font-bold tabular-nums tracking-ui-tight text-fg">
                <span className="text-accent-ink">
                  {selectedSummary.count} ítem{selectedSummary.count !== 1 ? 's' : ''}
                </span>
                {' '}· {fmtMoneyCompactArs(selectedSummary.impact)}
              </span>
            </div>
            <input
              type="text" value={requestNote} onChange={(e) => setRequestNote(e.target.value)}
              placeholder="Nota para Compras A (opcional)…"
              aria-label="Nota para Compras A"
              maxLength={300}
              className={`${IN} flex-1`}
            />
            <input
              type="date" value={targetDate} onChange={(e) => setTargetDate(e.target.value)}
              aria-label="Fecha objetivo"
              title="Fecha objetivo"
              // IN trae w-full (y le gana a w-40): acotar por max-w para que la
              // fecha no se coma la fila (nota aplastada + botón fuera de vista).
              className={`${IN} max-w-[10.5rem] shrink-0`}
            />
            <button
              type="button" onClick={handleSubmit}
              disabled={pending || selected.size === 0}
              className={`${BTN} shrink-0`}
            >
              <ShoppingCart size={15} strokeWidth={2} className="text-accent" aria-hidden />
              {pending ? 'Enviando…' : 'Solicitar revisión'}
            </button>
          </div>
          <p className="text-[10px] text-faint">
            Al enviar, los ítems quedan registrados en Compras A. Al cargar precio oficial, se cierran automáticamente.
          </p>
        </div>
        </>
      ) : (
        <RevisionRequestsTab
          requests={requestsState}
          requestItems={requestItemsState}
          liveDesignationByBudgetItem={liveDesignationByBudgetItem}
          onRequestCancellation={handleRequestCancellation}
          pendingCancelRequestIds={pendingCancelReqIds}
          onCancelItem={handleCancelRequestItem}
          busy={pending}
          messagesByItem={messagesByItem}
          onPostMessage={handlePostItemMessage}
          msgError={msgError}
        />
      )}
      </div>
    </CenteredOverlay>
  );
}

'use client';

import { useState, useTransition, useEffect, useMemo, useCallback, useContext, createContext, Fragment } from 'react';
import type {
  CostType, PriceSource, PriceRequestStatus, PriceRequestItemStatus, PriceRequestItemSource,
} from '@/types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { useConfirmModal } from '@/components/ui/useConfirmModal';
import {
  createSupplier,
  createPurchaseItem,
  addSupplierPrice,
  updateSupplierPrice,
  deactivatePrice,
  deletePrice,
  cancelPriceRequest,
  cancelPriceRequestItem,
  duplicateRecipeForPricing,
  selectComponentPrice,
  getRecipeCascade,
  getCatalogItemUsage,
} from './actions';
// Fase 2.F (B6) — renombrar / marcar default reusan las acciones de OT (org-scoped,
// sin candado de contexto); Compras las llama desde la cascada del catálogo.
import { renameRecipe, setDefaultRecipe } from '@/app/dashboard/oficina-tecnica/recetas/actions';
import { matchesQuery, normalizeForSearch, normalizeIdentity } from '@/lib/textSearch';
// Tanda B (Sección 5) — catálogo canónico de etiquetas/tonos de madurez de precio.
// Compras A ya no define sus propias tablas de label/estilo: las deriva de acá.
import {
  MATURITY_TONE, TONE_BADGE_CLASS, maturityLabel, maturityTone,
  compositeState, compositeLabel, compositeTone,
  type PriceMaturity, type CompositeState,
} from '@/lib/priceMaturity';
// Sección 5 / Tanda 1 (Solicitudes) — etiquetas/estilos canónicos del estado de
// workflow de una solicitud. Fuente única compartida con Oficina Técnica
// (vocabulario unificado: Pendiente / En proceso / Realizado / Cancelada).
import {
  REQUEST_STATUS_LABEL as STATUS_REQ_LABEL,
  REQUEST_STATUS_STYLE as STATUS_REQ_STYLE,
} from '@/lib/priceRequests';

// ── Types ─────────────────────────────────────────────────────────────────────
type Cat      = { id: string; name: string; active: boolean };
type Sub      = { id: string; category_id: string };
type SubFam   = { subcategory_id: string; family_id: string };
type Fam      = { id: string; name: string; kind?: 'normal' | 'varios' };
type Unit     = { id: string; symbol: string };
type Item     = {
  id: string; designation: string; category_id: string;
  family_id: string | null; unit_id: string | null; cost_type: CostType;
  kind: 'simple' | 'composite';   // Fase 2.E (B4/B7)
};
type Supplier = { id: string; name: string; contact: string | null; active: boolean };
type Price    = {
  id: string; catalog_item_id: string; supplier_id: string | null;
  brand: string | null; unit_price: number; discount_pct: number;
  net_price: number | null; currency: string; usd_rate: number | null;
  price_date: string; is_min_price: boolean; notes: string | null;
  source?: PriceSource;        // default 'oficial' por compatibilidad
  validated_at?: string | null;
  // V2 base (mig 027) — variante comercial / formato de venta.
  // Null/0 → "unidad simple", se trata como 1 a efectos de cálculo.
  pack_size_label?: string | null;
  pack_quantity?: number | null;
  // V2.1 (mig 028) — FK a catalog_units. Manda sobre pack_size_label cuando está set.
  pack_unit_id?: string | null;
};
type ProjectRow  = { id: string; name: string; client: string | null };
type RevisionRow = { id: string; revision_number: number; name: string | null };
type RequestRow  = {
  id: string; project_id: string | null; revision_id: string | null;
  // Fase 2.C — tipo de solicitud + receta (sólo para 'composition').
  request_type?: 'revision' | 'composition';
  recipe_id?: string | null;
  requested_by: string | null; status: PriceRequestStatus;
  note: string | null; created_at: string; resolved_at: string | null;
  target_date: string | null;
};
type RequestItemRow = {
  id: string; request_id: string;
  catalog_item_id: string | null; budget_item_id: string | null;
  designation_snapshot: string;
  category_name_snapshot: string | null;
  family_code_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  // V2.1 (mig 028) — marca pedida por OT, para diff visual en derivadas.
  brand_snapshot: string | null;
  // Fase 2.C (mig 037) — locks del componente para badges en la tarjeta.
  brand_locked_snapshot?: boolean | null;
  supplier_locked_snapshot?: boolean | null;
  current_source: PriceRequestItemSource;
  current_price_ars: number | null;
  estimated_impact_ars: number | null;
  ot_note: string | null;
  status: PriceRequestItemStatus;
  resolved_supplier_price_id: string | null;
  resolved_at: string | null;
  // Fase 2.D — supersede / cancelación cuando OT revisa un pedido enviado.
  superseded_at?: string | null;
  superseded_by?: string | null;
  cancelled_at?: string | null;
  change_reason?: string | null;
  derived_from_catalog_item_id: string | null;
  derived_from_supplier_price_id: string | null;
  // Mig 047 — receta pedida congelada (compuestos). Null en pedidos legacy y
  // en items simples (no aplica). Compras arma el árbol del pedido usando este
  // snapshot; si OT cambia la receta del compuesto después, no afecta al pedido.
  recipe_id_snapshot?: string | null;
};
type PriceStatus = 'sin_precio' | 'actualizado' | 'a_revisar' | 'vencido';

// ── Display constants ─────────────────────────────────────────────────────────
const COST_LABEL: Record<CostType, string> = {
  material: 'Material', labor: 'Mano de Obra', service: 'Servicio',
  equipment: 'Equipo', subcontract: 'Subcontrato',
};
// Tanda B (Sección 5) — el estado de frescura del precio simple (calcStatus) se
// proyecta sobre el catálogo canónico de madurez. La banda intermedia "A revisar"
// (30-60d) se colapsa a "Proyectado": >30d ya no es "Actualizado" (decisión Q1).
// La lógica interna de calcStatus no cambia; sólo el mapeo a la etiqueta visible.
const STATUS_TO_MATURITY: Record<PriceStatus, PriceMaturity> = {
  sin_precio:  'sin_precio',
  actualizado: 'oficial',
  a_revisar:   'proyectado',
  vencido:     'proyectado',
};

// §5 — el estado de un ítem/componente es SIEMPRE su madurez canónica de precio
// (lib/priceMaturity). El avance de la solicitud (pendiente/resuelto) NO se rotula
// como etiqueta sobre el ítem: vive en las ACCIONES de la hoja (Cargar oficial /
// Re-cotizar) y en el avance global de la solicitud. Por eso se eliminó el mapa
// de "estados de workflow por hoja" que antes se mostraba como badge del ítem.

function fmtArsInt(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

// ── Helpers ───────────────────────────────────────────────────────────────────
function calcStatus(prices: Price[]): PriceStatus {
  if (prices.length === 0) return 'sin_precio';
  const best = prices.find((p) => p.is_min_price) ?? prices[0];
  const days = Math.floor(
    (Date.now() - new Date(best.price_date).getTime()) / 86_400_000,
  );
  if (days <= 30) return 'actualizado';
  if (days <= 60) return 'a_revisar';
  return 'vencido';
}

function fmtPrice(n: number | null, currency = 'ARS'): string {
  if (n === null) return '—';
  const rounded = Math.round(n);
  if (currency === 'ARS') return `$ ${rounded.toLocaleString('es-AR')}`;
  return `${currency} ${rounded.toLocaleString('es-AR')}`;
}

function fmtDate(d: string): string {
  return new Date(d + 'T12:00:00').toLocaleDateString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
  });
}

/** Precio comparable en ARS para ordenar/mostrar. USD sin cotización → null. */
function comparableArs(p: Price): number | null {
  if (p.currency === 'ARS') return p.net_price;
  if (p.currency === 'USD' && p.usd_rate && p.net_price !== null)
    return p.net_price * p.usd_rate;
  return null;
}

/**
 * V2.2 — selección del "mejor precio principal" para la fila del ítem.
 *
 * Regla: SOLO compiten variantes cuya unidad de venta es la unidad BASE del
 * ítem. No mezclamos rollos/bobinas/cajas con el precio principal — esos
 * formatos quedan visibles dentro de su proveedor pero no se ofrecen como
 * precio principal del ítem.
 *
 * Criterio "es base unit":
 *   · pack_quantity <= 1 (o null), Y
 *   · pack_unit_id == itemUnitId (o ambos null/legacy sin pack), Y
 *   · pack_size_label vacío (legacy) o pack_unit_id explícito = itemUnitId.
 *
 * Si no hay variantes base, devolvemos undefined → la fila muestra "—"
 * (el ítem aún no tiene precio en su unidad base, hay solo packs).
 * is_min_price del trigger se conserva como ★ pero solo informa.
 */
function isBaseUnitVariant(p: Price, itemUnitId: string | null): boolean {
  const packQty = p.pack_quantity ?? 0;
  if (packQty > 1) return false; // pack con > 1 base → no compite directo
  // Si pack_unit_id explícito, debe ser igual a la unidad base.
  if (p.pack_unit_id) return p.pack_unit_id === itemUnitId;
  // Sin pack_unit_id: legacy. Si pack_size_label set, asumimos pack legacy
  // (no podemos verificar unidad) → excluir.
  if (p.pack_size_label && p.pack_size_label.trim() !== '') return false;
  // Variante simple sin pack info → unidad base.
  return true;
}

function pickBestForRow(prices: Price[], itemUnitId: string | null): Price | undefined {
  if (prices.length === 0) return undefined;
  const base = prices.filter((p) => isBaseUnitVariant(p, itemUnitId));
  if (base.length === 0) return undefined;
  return [...base].sort((a, b) => {
    const aA = a.currency === 'USD' && a.usd_rate && a.net_price != null
      ? a.net_price * a.usd_rate : (a.net_price ?? Infinity);
    const bA = b.currency === 'USD' && b.usd_rate && b.net_price != null
      ? b.net_price * b.usd_rate : (b.net_price ?? Infinity);
    return aA - bA;
  })[0];
}

// ── Fase 2.G (B5) — display de moneda consistente en toda la app ──────────────
// El número GRANDE siempre en ARS (convertido al dólar oficial si el origen es
// USD). Si el precio se cotiza en USD, se muestra el origen en chico: inline
// "(USD 25,66)" para superficies compactas; apilado debajo en gris para tablas.
// NUNCA presentar un número en USD como si fuera ARS sin indicarlo.
function fmtUsdAmount(net: number): string {
  return 'USD ' + net.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
function MoneyDual({ p, inline = false }: { p: Price | undefined; inline?: boolean }) {
  if (!p) return <span className="font-mono text-gray-400">—</span>;
  const net = p.net_price ?? p.unit_price ?? null;
  if (p.currency === 'USD') {
    const ars = comparableArs(p);
    const arsStr = ars !== null ? '$ ' + Math.round(ars).toLocaleString('es-AR') : '—';
    const usdStr = net !== null ? fmtUsdAmount(net) : null;
    if (inline) {
      return (
        <span className="font-mono text-gray-700" data-currency="usd">
          {arsStr}{usdStr && <span className="ml-1 text-[9px] text-gray-400">({usdStr})</span>}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-col items-end leading-tight" data-currency="usd">
        <span className="font-mono text-gray-700">{arsStr}</span>
        {usdStr && <span className="text-[9px] text-gray-400">{usdStr}</span>}
      </span>
    );
  }
  return (
    <span className="font-mono text-gray-700">
      {net !== null ? '$ ' + Math.round(net).toLocaleString('es-AR') : '—'}
    </span>
  );
}

// ── Shared CSS (IN/SEL/BTN en lib/ui-classes — fuente única §7) ──────────────
const BTN_S = 'rounded border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500 hover:bg-gray-100 transition-colors disabled:opacity-50';

// ── Fase 2.D.3 — árbol recursivo de un compuesto (lo arma page.tsx) ───────────
export type CompositeTreeNode = {
  catalogItemId: string;
  designation: string;
  kind: 'simple' | 'composite';
  quantity: number;
  isOfficial?: boolean;       // hoja simple
  recipeId?: string | null;   // compuesto anidado
  children?: CompositeTreeNode[];
  // Fase 2.E (B7) — para la cascada editable de catálogo (hoja simple):
  unitId?: string | null;
  brandLocked?: boolean;      // OT fijó la marca → Compras carga ESA marca, no la cambia
  brandText?: string | null;  // marca fijada por OT
  // Fase 2.F (B1) — selección de precio por componente.
  componentId?: string;                  // catalog_item_components.id (la fila componente-en-receta)
  selectedSupplierPriceId?: string | null;
};
export type CompositeTree = {
  budgetItemId: string;
  recipeId: string;
  designation: string;
  nodes: CompositeTreeNode[];
};
// Fase 2.E (B7) — info de un compuesto del catálogo (receta default + total +
// madurez derivada + árbol) para mostrarlo readonly en la lista de Compras A.
export type CompositeInfo = {
  recipeId: string | null;
  recipeName: string | null;
  total: number;
  // maturity = PEOR estado entre componentes (alimenta el breakdown interno).
  maturity: 'oficial' | 'manual_ot' | 'proyectado' | 'sugerido' | 'sin_precio';
  // §5 — estado canónico de 3 valores del compuesto (lo único que se muestra como
  // etiqueta): 'actualizado' (todos oficiales) · 'sin_precio' (todos sin precio) ·
  // 'incompleto' (cualquier otra mezcla, incl. todos con precio pero no oficiales).
  compositeState: CompositeState;
  nodes: CompositeTreeNode[];
  // Fase 2.F (B6) — todas las recetas publicadas del compuesto (para que Compras
  // pueda ver/editar/duplicar recetas alternativas desde la cascada).
  recipes: { id: string; name: string; isDefault: boolean }[];
};

// ── Reflejo local de mutaciones de precio (sin router.refresh global) ─────────
// Un solo canal para que cargar/editar/borrar un precio actualice el estado local
// de `prices` en el componente raíz. Lo consumen las superficies que mutan precios
// (PriceAddForm, PriceEditForm, eliminar/desactivar) vía contexto, sin drillear
// callbacks por 6 niveles. El árbol de la cascada se recalcula con getRecipeCascade
// (1 round-trip); la lista de precios se re-deriva de este estado.
type PriceMutation =
  | { kind: 'add'; price: Price }
  | { kind: 'update'; price: Price }
  | { kind: 'remove'; id: string };
const PriceMutationContext = createContext<(m: PriceMutation) => void>(() => {});

// ── Main component ────────────────────────────────────────────────────────────
export default function PurchasesClient({
  categories, subcategories, subfamilies, families,
  units, items: itemsProp, suppliers, prices: pricesProp,
  requests, requestItems, projects, revisions,
  compositeTrees, compositeInfoByItemId, compositeRequestMeta,
  usdRateInfo,
}: {
  categories: Cat[];
  subcategories: Sub[];
  subfamilies: SubFam[];
  families: Fam[];
  units: Unit[];
  items: Item[];
  suppliers: Supplier[];
  prices: Price[];
  requests: RequestRow[];
  requestItems: RequestItemRow[];
  projects: ProjectRow[];
  revisions: RevisionRow[];
  // Fase 2.D.3 — árboles recursivos de los compuestos referenciados por
  // request_items de componentes (render jerárquico en el globo de revisión).
  compositeTrees: CompositeTree[];
  // Fase 2.E (B7) — info readonly de cada compuesto del catálogo (por catalog_item_id).
  compositeInfoByItemId: Record<string, CompositeInfo>;
  // Fase 2.G (B1) — recipe_id → designación del compuesto + nombre de receta,
  // para mostrar las solicitudes de composición en la tab "Solicitudes".
  compositeRequestMeta: Record<string, { designation: string; recipeName: string }>;
  usdRateInfo: UsdRateInfo;
}) {
  const [selectedCatId, setSelectedCatId] = useState('');
  const [selectedFamId, setSelectedFamId] = useState('');
  const [searchQuery,   setSearchQuery]   = useState('');
  const [showSuppliers, setShowSuppliers] = useState(false);
  const [showRequests,  setShowRequests]  = useState(false);

  // Fase 2.J (T1) — se eliminó el poll de 45s (B7): cada `router.refresh()`
  // re-corría toda la página de Compras (RPC por compuesto), saturando PostgREST
  // en background y volviendo lenta/colgada la app (incl. escrituras). El badge
  // de "Solicitudes" se actualiza con cada mutación + al navegar; un endpoint
  // liviano de conteo (o realtime) queda como optimización futura.
  // Fase 2.E (B8) — filtro "Compuestos" del buscador (lista todos los compuestos vivos).
  const [showCompositeFilter, setShowCompositeFilter] = useState(false);
  const [priceViewId,   setPriceViewId]   = useState<string | null>(null);
  const [priceFormId,   setPriceFormId]   = useState<string | null>(null);
  const [showQuickAdd,  setShowQuickAdd]  = useState(false);

  // La tab "Solicitudes" recibe DOS clases de pedidos:
  //  · revisión (request_type='revision'): cotizaciones de revisiones de OT,
  //    agrupadas por proyecto/revisión.
  //  · composición (request_type='composition'): avisos de actualización de
  //    compuestos que OT editó. Fase 2.G (B1) — antes aterrizaban en el
  //    dashboard "Composiciones" (eliminado en 2.F); ahora se muestran acá
  //    diferenciados visualmente.
  const revisionRequests = requests.filter(
    (r) => (r.request_type ?? 'revision') === 'revision',
  );
  const compositionRequests = requests.filter(
    (r) => r.request_type === 'composition',
  );

  // Abiertas / en progreso (de ambos tipos) = atención de Compras.
  const openRequestCount = requests.filter(
    (r) => r.status === 'open' || r.status === 'in_progress',
  ).length;

  // Lookups (memoizados — R3: estables mientras no cambien las props fuente, no
  // se reconstruyen en cada render).
  const catMap  = useMemo(() => Object.fromEntries(categories.map((c) => [c.id, c.name])), [categories]);
  const famMap  = useMemo(() => Object.fromEntries(families.map((f) => [f.id, f])), [families]);
  const unitMap = useMemo(() => Object.fromEntries(units.map((u) => [u.id, u.symbol])), [units]);
  const supMap  = useMemo(() => Object.fromEntries(suppliers.map((s) => [s.id, s.name])), [suppliers]);

  // family_id → category_id via subcategory bridge
  const famCatId = useMemo(() => {
    const m: Record<string, string> = {};
    for (const sf of subfamilies) {
      const sub = subcategories.find((s) => s.id === sf.subcategory_id);
      if (sub && !m[sf.family_id]) m[sf.family_id] = sub.category_id;
    }
    return m;
  }, [subfamilies, subcategories]);

  // `prices` como ESTADO local: cargar/editar/borrar un precio refleja sólo lo que
  // cambió acá (vía PriceMutationContext), sin router.refresh global (que re-corría
  // los 31 compuestos). Resync cuando el server manda props nuevas (navegación).
  const [prices, setPrices] = useState<Price[]>(pricesProp);
  useEffect(() => { setPrices(pricesProp); }, [pricesProp]);
  const mutatePrices = useCallback((m: PriceMutation) => {
    setPrices((prev) => {
      if (m.kind === 'add') return prev.some((x) => x.id === m.price.id) ? prev : [m.price, ...prev];
      if (m.kind === 'update') return prev.map((x) => (x.id === m.price.id ? m.price : x));
      return prev.filter((x) => x.id !== m.id); // remove
    });
  }, []);

  // Prices indexed by item (derivado del estado local).
  const pricesByItem = useMemo(() => {
    const m: Record<string, Price[]> = {};
    for (const p of prices) (m[p.catalog_item_id] ??= []).push(p);
    return m;
  }, [prices]);

  // `items` también local: crear un ítem nuevo desde "+ Nuevo ítem" lo refleja al
  // instante (sin router.refresh global). Resync con props del server al navegar.
  const [items, setItems] = useState<Item[]>(itemsProp);
  useEffect(() => { setItems(itemsProp); }, [itemsProp]);
  const addItem = useCallback((it: Item) => {
    setItems((prev) => (prev.some((x) => x.id === it.id) ? prev : [...prev, it]));
  }, []);

  const filteredFamilies = selectedCatId
    ? families.filter((f) => famCatId[f.id] === selectedCatId)
    : families;

  const filteredItems = selectedFamId
    ? items.filter((i) => i.family_id === selectedFamId)
    : [];

  const q = searchQuery.trim().toLowerCase();
  // Fase 2.H (B11) — límite de display 250 → 5000 (NO es rate limit de seguridad;
  // pendiente futuro: rate limits reales req/min por usuario) + búsqueda por
  // tokens tolerante (motor único lib/textSearch: NFD + prefijos) sobre
  // designación / familia / categoría.
  const SEARCH_LIMIT = 5000;
  const searchResults = searchQuery.trim().length >= 2 && normalizeForSearch(searchQuery).length > 0
    ? items.filter((i) => {
        const hay = `${i.designation} ${i.family_id ? (famMap[i.family_id]?.name ?? '') : ''} ${catMap[i.category_id] ?? ''}`;
        return matchesQuery(hay, searchQuery);
      }).slice(0, SEARCH_LIMIT)
    : [];

  function selCat(id: string) {
    setSelectedCatId(id); setSelectedFamId('');
    setPriceViewId(null); setPriceFormId(null); setShowSuppliers(false);
  }
  function selFam(id: string) {
    setSelectedFamId(id);
    setPriceViewId(null); setPriceFormId(null);
    setShowQuickAdd(false); setShowSuppliers(false);
  }
  function toggleView(id: string) {
    setPriceViewId((p) => (p === id ? null : id));
    setPriceFormId(null);
  }
  function toggleForm(id: string) {
    setPriceFormId((p) => (p === id ? null : id));
    setPriceViewId(null);
  }

  const selectedFam = selectedFamId ? famMap[selectedFamId] : null;

  return (
    <PriceMutationContext.Provider value={mutatePrices}>
    <div className="flex h-full overflow-hidden bg-white">

      {/* ── Left: Categories ── */}
      <div className="w-40 shrink-0 border-r border-gray-200 flex flex-col">
        <div className="px-3 py-2.5 bg-gray-50 border-b border-gray-100 shrink-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Categorías
          </p>
        </div>
        <div className="flex-1 overflow-y-auto">
          <button
            onClick={() => selCat('')}
            className={`w-full text-left px-3 py-2 text-xs transition-colors ${
              !selectedCatId
                ? 'bg-gray-900 text-white font-medium'
                : 'text-gray-500 hover:bg-gray-50'
            }`}
          >
            Todas
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => selCat(cat.id)}
              className={`w-full text-left px-3 py-2 text-xs leading-snug transition-colors ${
                selectedCatId === cat.id
                  ? 'bg-gray-900 text-white font-medium'
                  : 'text-gray-700 hover:bg-gray-50'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* ── Center: Families ── */}
      <div className="w-48 shrink-0 border-r border-gray-200 flex flex-col">
        <div className="px-3 py-2.5 bg-gray-50 border-b border-gray-100 shrink-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Familias / Códigos
          </p>
        </div>
        <div className="flex-1 overflow-y-auto">
          {filteredFamilies.length === 0 ? (
            <p className="px-3 py-4 text-[10px] text-gray-400 italic">
              {selectedCatId ? 'Sin familias en esta categoría.' : 'Sin familias.'}
            </p>
          ) : (
            filteredFamilies.map((fam) => (
              <button
                key={fam.id}
                onClick={() => selFam(fam.id)}
                className={`w-full text-left px-3 py-2 transition-colors ${
                  selectedFamId === fam.id ? 'bg-gray-900 text-white' : 'hover:bg-gray-50'
                }`}
              >
                <span
                  className={`block text-xs truncate ${
                    selectedFamId === fam.id ? 'text-white font-medium' : 'text-gray-700'
                  }`}
                >
                  {fam.name}
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* ── Right: Workspace ── */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="shrink-0 flex items-center gap-3 px-4 py-2 bg-white border-b border-gray-200">
          <div className="flex-1 min-w-0">
            {selectedFam ? (
              <p className="text-xs truncate">
                <span className="font-medium text-gray-800">{selectedFam.name}</span>
                {selectedCatId && (
                  <span className="text-gray-400"> · {catMap[selectedCatId]}</span>
                )}
              </p>
            ) : (
              <p className="text-xs text-gray-400">
                Seleccioná una familia para gestionar precios
              </p>
            )}
          </div>
          <input
            type="search"
            placeholder="Buscar designación, familia, categoría…"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value) { setPriceViewId(null); setPriceFormId(null); }
            }}
            className="w-64 rounded border border-gray-300 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
          />
          <button
            onClick={() => {
              setShowCompositeFilter((p) => !p);
              setShowRequests(false);
              setShowSuppliers(false);
            }}
            className={`shrink-0 rounded border px-3 py-1.5 text-xs font-medium transition-colors inline-flex items-center gap-1.5 ${
              showCompositeFilter
                ? 'bg-blue-600 text-white border-blue-600'
                : 'border-gray-300 text-gray-600 hover:bg-gray-50'
            }`}
            data-testid="filtro-compuestos"
          >
            <Stack2Icon className="w-3.5 h-3.5" />
            Compuestos
          </button>
          <button
            onClick={() => {
              setShowRequests((p) => !p);
              setShowSuppliers(false);
              setShowCompositeFilter(false);
            }}
            className={`shrink-0 rounded border px-3 py-1.5 text-xs font-medium transition-colors ${
              showRequests
                ? 'bg-indigo-600 text-white border-indigo-600'
                : openRequestCount > 0
                  ? 'border-indigo-300 text-indigo-700 bg-indigo-50 hover:bg-indigo-100'
                  : 'border-gray-300 text-gray-600 hover:bg-gray-50'
            }`}
          >
            Solicitudes{openRequestCount > 0 ? ` (${openRequestCount})` : ''}
          </button>
          <button
            onClick={() => {
              setShowSuppliers((p) => !p);
              setShowRequests(false);
              setShowCompositeFilter(false);
            }}
            className={`shrink-0 rounded border px-3 py-1.5 text-xs font-medium transition-colors ${
              showSuppliers
                ? 'bg-gray-900 text-white border-gray-900'
                : 'border-gray-300 text-gray-600 hover:bg-gray-50'
            }`}
          >
            Proveedores{suppliers.length > 0 ? ` (${suppliers.length})` : ''}
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto bg-gray-50">
          {showCompositeFilter ? (
            <CompositesFilterSection
              items={items}
              compositeInfoByItemId={compositeInfoByItemId}
              catMap={catMap}
              famMap={famMap}
              unitMap={unitMap}
              pricesByItem={pricesByItem}
              suppliers={suppliers}
              units={units}
              usdRateInfo={usdRateInfo}
              priceViewId={priceViewId}
              toggleView={toggleView}
              q={q}
            />
          ) : showRequests ? (
            <RequestsSection
              requests={revisionRequests}
              compositionRequests={compositionRequests}
              compositeRequestMeta={compositeRequestMeta}
              requestItems={requestItems}
              projects={projects}
              revisions={revisions}
              suppliers={suppliers}
              usdRateInfo={usdRateInfo}
              units={units}
              items={items}
              prices={prices}
              compositeTrees={compositeTrees}
            />
          ) : showSuppliers ? (
            <SuppliersSection suppliers={suppliers} />
          ) : q.length >= 2 ? (
            <SearchSection
              results={searchResults}
              catMap={catMap}
              famMap={famMap}
              unitMap={unitMap}
              units={units}
              supMap={supMap}
              pricesByItem={pricesByItem}
              priceViewId={priceViewId}
              priceFormId={priceFormId}
              toggleView={toggleView}
              toggleForm={toggleForm}
              suppliers={suppliers}
              usdRateInfo={usdRateInfo}
              compositeInfoByItemId={compositeInfoByItemId}
            />
          ) : selectedFamId ? (
            <ItemsSection
              items={filteredItems}
              catId={selectedCatId}
              famId={selectedFamId}
              unitMap={unitMap}
              supMap={supMap}
              pricesByItem={pricesByItem}
              priceViewId={priceViewId}
              priceFormId={priceFormId}
              toggleView={toggleView}
              toggleForm={toggleForm}
              showQuickAdd={showQuickAdd}
              setShowQuickAdd={setShowQuickAdd}
              units={units}
              suppliers={suppliers}
              usdRateInfo={usdRateInfo}
              compositeInfoByItemId={compositeInfoByItemId}
              onItemCreated={addItem}
            />
          ) : (
            <EmptySection categories={categories} />
          )}
        </div>
      </div>
    </div>
    </PriceMutationContext.Provider>
  );
}

// ── EmptySection ──────────────────────────────────────────────────────────────
function EmptySection({ categories }: { categories: Cat[] }) {
  return (
    <div className="p-6">
      {categories.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-sm font-medium text-gray-700">Sin categorías en el catálogo</p>
          <p className="mt-1 text-xs text-gray-400">
            Creá categorías y familias en el módulo Catálogo antes de gestionar precios.
          </p>
          <a
            href="/dashboard/catalogo"
            className="mt-3 inline-block text-xs text-gray-900 underline underline-offset-2 hover:text-gray-600"
          >
            Ir a Catálogo →
          </a>
        </div>
      ) : (
        <>
          <p className="text-sm text-gray-500 mb-6">
            Seleccioná una categoría y familia para ver y gestionar sus precios.
          </p>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
            Próximamente
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl">
            {([
              {
                title: 'Precios pendientes por proyecto',
                desc:  'Ítems usados en cómputo sin precio cargado.',
              },
              {
                title: 'Materiales urgentes',
                desc:  'Precios vencidos o sin proveedor activo.',
              },
              {
                title: 'Solicitudes desde Oficina Técnica',
                desc:  'Pedidos de cotización pendientes de respuesta.',
              },
            ] as const).map((f) => (
              <div
                key={f.title}
                className="rounded-lg border border-dashed border-gray-200 bg-white p-4 opacity-60"
              >
                <p className="text-xs font-medium text-gray-600">{f.title}</p>
                <p className="mt-1 text-[10px] text-gray-400 leading-relaxed">{f.desc}</p>
                <span className="mt-2 inline-block text-[10px] text-gray-300 border border-gray-200 rounded px-1.5 py-0.5">
                  Próximamente
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── SuppliersSection ──────────────────────────────────────────────────────────
function SuppliersSection({ suppliers }: { suppliers: Supplier[] }) {
  const [error,   setError]  = useState<string | null>(null);
  const [pending, start]     = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createSupplier(new FormData(f));
      if (r.error) setError(r.error); else f.reset();
    });
  }

  return (
    <div className="p-4 max-w-2xl space-y-4">
      <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-100">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Proveedores{suppliers.length > 0 ? ` — ${suppliers.length}` : ''}
          </p>
        </div>
        {suppliers.length === 0 ? (
          <p className="px-4 py-8 text-xs text-gray-400 italic text-center">
            Sin proveedores. Creá el primero.
          </p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-gray-100 text-gray-500 text-left">
                <th className="px-3 py-2 font-medium">Nombre</th>
                <th className="px-3 py-2 font-medium">Contacto</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50/60">
                  <td className="px-3 py-2 font-medium text-gray-800">{s.name}</td>
                  <td className="px-3 py-2 text-gray-500">{s.contact || '—'}</td>
                  <td className="px-3 py-2">
                    {s.active
                      ? <span className="text-[10px] text-emerald-700">Activo</span>
                      : <span className="text-[10px] text-gray-400">Inactivo</span>
                    }
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-lg border border-gray-200 bg-white p-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Nuevo proveedor
        </p>
        <form onSubmit={onSubmit} className="flex gap-2 items-end flex-wrap">
          <div className="flex-1 min-w-40">
            <label className="block text-[10px] text-gray-500 mb-1">Nombre *</label>
            <input name="name" required maxLength={200} placeholder="Ej: Distribuidora Norte SRL" className={IN} />
          </div>
          <div className="flex-1 min-w-40">
            <label className="block text-[10px] text-gray-500 mb-1">Contacto</label>
            <input name="contact" maxLength={200} placeholder="Email, teléfono…" className={IN} />
          </div>
          <button type="submit" disabled={pending} className={BTN}>
            {pending ? 'Guardando…' : 'Agregar'}
          </button>
        </form>
        {error && <p className="mt-2 text-[10px] text-red-600">{error}</p>}
      </div>
    </div>
  );
}

// ── SearchSection ─────────────────────────────────────────────────────────────
function SearchSection({
  results, catMap, famMap, unitMap, units, supMap,
  pricesByItem, priceViewId, priceFormId, toggleView, toggleForm, suppliers,
  usdRateInfo, compositeInfoByItemId,
}: {
  results: Item[];
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  // V2.1 — units catálogo para selector de formato del proveedor.
  units: Unit[];
  supMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  priceViewId: string | null;
  priceFormId: string | null;
  toggleView: (id: string) => void;
  toggleForm: (id: string) => void;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  compositeInfoByItemId: Record<string, CompositeInfo>;
}) {
  if (results.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-gray-400 italic">Sin resultados para esa búsqueda.</p>
      </div>
    );
  }

  return (
    <div className="p-4">
      <p className="text-[10px] text-gray-400 mb-2">
        {results.length} resultado{results.length !== 1 ? 's' : ''}
      </p>
      <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 text-gray-500 text-left">
              <th className="px-3 py-2 font-medium">Designación</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Categoría · Familia</th>
              <th className="px-3 py-2 font-medium">Un.</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium">Marca</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Mejor precio (ARS)</th>
              <th className="px-3 py-2 font-medium">Proveedor</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {results.map((item) => {
              // Fase 2.E (B4/B7) — compuesto: fila readonly + cascada, sin "+ Proveedor".
              if (item.kind === 'composite') {
                return (
                  <CompositeListRow
                    key={item.id} item={item}
                    info={compositeInfoByItemId[item.id] ?? EMPTY_COMPOSITE_INFO}
                    catMap={catMap} famMap={famMap} unitMap={unitMap}
                    pricesByItem={pricesByItem} suppliers={suppliers} units={units}
                    usdRateInfo={usdRateInfo}
                    expanded={priceViewId === item.id} onToggle={() => toggleView(item.id)}
                  />
                );
              }
              const itemPrices = pricesByItem[item.id] ?? [];
              const status     = calcStatus(itemPrices);
              const best       = pickBestForRow(itemPrices, item.unit_id ?? null);
              return (
                <Fragment key={item.id}>
                  <tr className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 text-gray-900">{item.designation}</td>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                      {catMap[item.category_id] ?? '—'}
                      {item.family_id && famMap[item.family_id] && (
                        <span className="text-gray-400"> · {famMap[item.family_id].name}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
                      {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[MATURITY_TONE[STATUS_TO_MATURITY[status]]]}`}>
                        {maturityLabel(STATUS_TO_MATURITY[status])}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                      {best?.brand ?? '—'}
                    </td>
                    <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">
                      {best ? (
                        <MoneyDual p={best} />
                      ) : itemPrices.length > 0 ? (
                        <span className="text-[10px] text-amber-600 italic font-normal">
                          Solo packs cargados
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {best?.supplier_id ? (supMap[best.supplier_id] ?? '—') : (best ? 'Sin prov.' : '—')}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex gap-1 justify-end">
                        {itemPrices.length > 0 && (
                          <button onClick={() => toggleView(item.id)} className={BTN_S}>
                            {priceViewId === item.id ? 'Cerrar' : `Ver (${itemPrices.length})`}
                          </button>
                        )}
                        <button onClick={() => toggleForm(item.id)} className={BTN_S}>
                          {priceFormId === item.id ? 'Cerrar' : '+ Proveedor'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {priceViewId === item.id && (
                    <tr>
                      <td colSpan={8} className="px-4 py-3 bg-sky-50/30 border-b border-sky-100">
                        <PriceListView
                          prices={itemPrices}
                          supMap={supMap}
                          suppliers={suppliers}
                          usdRateInfo={usdRateInfo}
                          itemUnitSymbol={item.unit_id ? (unitMap[item.unit_id] ?? null) : null}
                          units={units}
                          unitMap={unitMap}
                        />
                      </td>
                    </tr>
                  )}
                  {priceFormId === item.id && (
                    <tr>
                      <td colSpan={8} className="px-4 py-3 bg-amber-50/20 border-b border-amber-100">
                        <PriceAddForm
                          itemId={item.id}
                          suppliers={suppliers}
                          usdRateInfo={usdRateInfo}
                          itemUnitSymbol={item.unit_id ? (unitMap[item.unit_id] ?? null) : null}
                          units={units}
                          onDone={() => toggleForm(item.id)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── ItemsSection ──────────────────────────────────────────────────────────────
function ItemsSection({
  items, catId, famId, unitMap, supMap, pricesByItem,
  priceViewId, priceFormId, toggleView, toggleForm,
  showQuickAdd, setShowQuickAdd, units, suppliers, usdRateInfo,
  compositeInfoByItemId, onItemCreated,
}: {
  items: Item[];
  catId: string;
  famId: string;
  unitMap: Record<string, string>;
  supMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  priceViewId: string | null;
  priceFormId: string | null;
  toggleView: (id: string) => void;
  toggleForm: (id: string) => void;
  showQuickAdd: boolean;
  setShowQuickAdd: (v: boolean) => void;
  units: Unit[];
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  compositeInfoByItemId: Record<string, CompositeInfo>;
  // Reflejo local del ítem nuevo (sin router.refresh global).
  onItemCreated: (item: Item) => void;
}) {
  return (
    <div className="p-4 space-y-3">
      {/* Quick-add toggle */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] text-gray-400">
          {items.length} ítem{items.length !== 1 ? 's' : ''} en esta familia
        </p>
        <button
          onClick={() => setShowQuickAdd(!showQuickAdd)}
          className={`rounded border px-2.5 py-1 text-xs transition-colors ${
            showQuickAdd
              ? 'bg-gray-900 text-white border-gray-900'
              : 'border-gray-300 text-gray-600 hover:bg-gray-50'
          }`}
        >
          {showQuickAdd ? '✕ Cancelar' : '+ Nuevo ítem'}
        </button>
      </div>

      {showQuickAdd && (
        <QuickAddForm
          catId={catId}
          famId={famId}
          units={units}
          onCreated={onItemCreated}
          onDone={() => setShowQuickAdd(false)}
        />
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-200 bg-white py-12 text-center">
          <p className="text-sm text-gray-400 italic">
            Sin ítems en esta familia. Creá el primero con el botón de arriba.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-gray-50 text-gray-500 text-left">
                <th className="px-3 py-2 font-medium">Designación</th>
                <th className="px-3 py-2 font-medium">Un.</th>
                <th className="px-3 py-2 font-medium">Tipo</th>
                <th className="px-3 py-2 font-medium">Estado</th>
                <th className="px-3 py-2 font-medium">Marca</th>
                <th className="px-3 py-2 font-medium whitespace-nowrap">Mejor precio (ARS)</th>
                <th className="px-3 py-2 font-medium">Proveedor</th>
                <th className="px-3 py-2 font-medium">Fecha</th>
                <th className="px-3 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map((item) => {
                // Fase 2.E (B4/B7) — compuesto: readonly + cascada, sin "+ Proveedor".
                if (item.kind === 'composite') {
                  return (
                    <CompositeItemRow
                      key={item.id}
                      item={item}
                      info={compositeInfoByItemId[item.id] ?? EMPTY_COMPOSITE_INFO}
                      expanded={priceViewId === item.id}
                      onToggle={() => toggleView(item.id)}
                      unitMap={unitMap}
                      pricesByItem={pricesByItem}
                      suppliers={suppliers}
                      units={units}
                      usdRateInfo={usdRateInfo}
                    />
                  );
                }
                const itemPrices = pricesByItem[item.id] ?? [];
                const status     = calcStatus(itemPrices);
                const best       = pickBestForRow(itemPrices, item.unit_id ?? null);
                return (
                  <Fragment key={item.id}>
                    <tr className="hover:bg-gray-50/40">
                      <td className="px-3 py-2 text-gray-900">{item.designation}</td>
                      <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
                        {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                      </td>
                      <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                        {COST_LABEL[item.cost_type]}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[MATURITY_TONE[STATUS_TO_MATURITY[status]]]}`}>
                          {maturityLabel(STATUS_TO_MATURITY[status])}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                        {best?.brand ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">
                        {best ? (
                          <MoneyDual p={best} />
                        ) : itemPrices.length > 0 ? (
                          <span className="text-[10px] text-amber-600 italic font-normal">
                            Solo packs cargados
                          </span>
                        ) : (
                          <span className="text-gray-300">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                        {best?.supplier_id
                          ? (supMap[best.supplier_id] ?? '—')
                          : (best ? 'Sin prov.' : '—')}
                      </td>
                      <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                        {best ? fmtDate(best.price_date) : '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex gap-1 justify-end">
                          {itemPrices.length > 0 && (
                            <button onClick={() => toggleView(item.id)} className={BTN_S}>
                              {priceViewId === item.id ? 'Cerrar' : `Precios (${itemPrices.length})`}
                            </button>
                          )}
                          <button onClick={() => toggleForm(item.id)} className={BTN_S}>
                            {priceFormId === item.id ? 'Cerrar' : '+ Proveedor'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {priceViewId === item.id && (
                      <tr>
                        <td colSpan={9} className="px-4 py-3 bg-sky-50/30 border-b border-sky-100">
                          <PriceListView
                            prices={itemPrices}
                            supMap={supMap}
                            suppliers={suppliers}
                            usdRateInfo={usdRateInfo}
                            itemUnitSymbol={item.unit_id ? (unitMap[item.unit_id] ?? null) : null}
                            units={units}
                            unitMap={unitMap}
                          />
                        </td>
                      </tr>
                    )}
                    {priceFormId === item.id && (
                      <tr>
                        <td colSpan={9} className="px-4 py-3 bg-amber-50/20 border-b border-amber-100">
                          <PriceAddForm
                            itemId={item.id}
                            suppliers={suppliers}
                            usdRateInfo={usdRateInfo}
                            itemUnitSymbol={item.unit_id ? (unitMap[item.unit_id] ?? null) : null}
                            units={units}
                            onDone={() => toggleForm(item.id)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── CompositeCascade (Fase 2.E — B7) ──────────────────────────────────────────
// Cascada inline de un compuesto en el catálogo de Compras A. Estructura
// readonly (la define OT): Compras ve componentes + anidados a todos los niveles
// y carga/actualiza precio y marca de cada hoja simple (recalcula la receta por
// triggers). Puede duplicar la composición (otra marca) — estructura idéntica,
// readonly. No agrega/quita componentes ni cambia cantidades.
// Fase 2.F (B1) — panel de selección de precio de una hoja simple en la cascada.
// Lista los precios YA existentes del componente (filtrados por marca si OT la
// fijó), permite ELEGIR cuál usa la receta (radio; default = más barato) y cargar
// uno nuevo sin autoseleccionarlo.
// Fase 2.G (B3) — actualización optimista del árbol de la cascada: fija/limpia
// el precio elegido (selectedSupplierPriceId) de la hoja cuyo componentId
// coincide, sin esperar al server. El total autoritativo llega después por
// getRecipeCascade (ver CompositeCascade.applySelection).
function setSelectedInTree(
  nodes: CompositeTreeNode[], componentId: string, spId: string | null,
): CompositeTreeNode[] {
  return nodes.map((n) => {
    if (n.kind === 'composite') {
      return { ...n, children: setSelectedInTree(n.children ?? [], componentId, spId) };
    }
    if (n.componentId === componentId) return { ...n, selectedSupplierPriceId: spId };
    return n;
  });
}

// Fase 2.I — precios candidatos de una hoja RESPETANDO la marca fija (B1).
// Si OT fijó marca, sólo compiten los precios de esa marca; si no hay ninguno,
// no cae a otra marca (queda sin precio). Espeja el filtro del server.
function brandFilteredPrices(node: CompositeTreeNode, pricesByItem: Record<string, Price[]>): Price[] {
  const all = pricesByItem[node.catalogItemId] ?? [];
  const lockedBrand = node.brandLocked && node.brandText ? node.brandText.trim().toLowerCase() : null;
  return lockedBrand ? all.filter((p) => (p.brand ?? '').trim().toLowerCase() === lockedBrand) : all;
}
// Precio resuelto de una hoja para mostrar: el elegido si sigue vigente, si no
// el más barato de la marca. Respeta marca fija (B1) + USD (B3, vía MoneyDual).
function resolvedLeafPrice(node: CompositeTreeNode, pricesByItem: Record<string, Price[]>): Price | undefined {
  const candidates = brandFilteredPrices(node, pricesByItem);
  const chosen = node.selectedSupplierPriceId ? candidates.find((p) => p.id === node.selectedSupplierPriceId) : undefined;
  return chosen ?? pickBestForRow(candidates, node.unitId ?? null);
}
// Fase 2.I (B2) — precio (ARS, por unidad) + estado de un nodo para la vista
// compacta. Anidados agregan recursivamente sus hijos (peor estado gana).
type NodeDisplay = { ars: number | null; state: 'official' | 'incomplete' | 'empty' };
function nodeDisplay(node: CompositeTreeNode, pricesByItem: Record<string, Price[]>): NodeDisplay {
  if (node.kind !== 'composite') {
    const price = resolvedLeafPrice(node, pricesByItem);
    const netArs = price ? comparableArs(price) : null;
    if (price == null || netArs == null) return { ars: null, state: 'empty' };
    const perBase = price.pack_quantity && price.pack_quantity > 0 ? netArs / price.pack_quantity : netArs;
    return { ars: perBase, state: node.isOfficial ? 'official' : 'incomplete' };
  }
  const children = node.children ?? [];
  if (children.length === 0) return { ars: null, state: 'empty' };
  let sum = 0; let anyMissing = false; let allOfficial = true;
  for (const ch of children) {
    const d = nodeDisplay(ch, pricesByItem);
    if (d.ars == null) { anyMissing = true; allOfficial = false; }
    else { sum += ch.quantity * d.ars; if (d.state !== 'official') allOfficial = false; }
  }
  if (anyMissing) return { ars: sum > 0 ? sum : null, state: sum > 0 ? 'incomplete' : 'empty' };
  return { ars: sum, state: allOfficial ? 'official' : 'incomplete' };
}
// §5 — estado compacto de un nodo (B2/B9) proyectado sobre los 3 estados canónicos
// del compuesto. El cálculo de nodeDisplay ya es homogéneo con la regla de 3 estados:
//   official   → 'actualizado' (todas las hojas oficiales)
//   incomplete → 'incompleto'  (cualquier mezcla / con precio no-oficial)
//   empty      → 'sin_precio'  (sin ninguna hoja con precio)
const NODE_STATE_TO_COMPOSITE: Record<NodeDisplay['state'], CompositeState> = {
  official:   'actualizado',
  incomplete: 'incompleto',
  empty:      'sin_precio',
};

function CascadeLeafPrices({
  node, pricesByItem, suppliers, units, unitMap, usdRateInfo,
  onChoose, onAddedPrice,
}: {
  node: CompositeTreeNode;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  unitMap: Record<string, string>;
  usdRateInfo: UsdRateInfo;
  // Fase 2.G (B2/B3) — la selección la maneja el padre (optimista + recálculo).
  onChoose: (componentId: string, spId: string | null) => void;
  onAddedPrice: () => void;
}) {
  const [adding, setAdding] = useState(false);

  const all = pricesByItem[node.catalogItemId] ?? [];
  const lockedBrand = node.brandLocked && node.brandText ? node.brandText.trim().toLowerCase() : null;
  const prices = lockedBrand
    ? all.filter((p) => (p.brand ?? '').trim().toLowerCase() === lockedBrand)
    : all;
  const best = pickBestForRow(prices, node.unitId ?? null);
  const defaultId = best?.id ?? null;
  const selectedId = node.selectedSupplierPriceId ?? null;
  const supName = (id: string | null) => (id ? (suppliers.find((s) => s.id === id)?.name ?? '—') : 'Sin prov.');
  // Fase 2.G (B8) — marca del precio más barato para mostrarla junto a "default".
  const bestBrand = best?.brand?.trim() || null;

  function choose(spId: string | null) {
    if (!node.componentId) return;
    onChoose(node.componentId, spId); // instantáneo (optimista en el padre)
  }

  return (
    <div className="rounded border border-gray-200 bg-white p-2 space-y-1.5" data-testid="cascade-leaf-prices">
      {node.brandLocked && node.brandText && (
        <p className="text-[10px] text-violet-700">Marca fijada por OT: <b>{node.brandText}</b> — sólo precios de esa marca.</p>
      )}
      {prices.length === 0 ? (
        <p className="text-[11px] text-gray-400 italic">Sin precios cargados{lockedBrand ? ' de esa marca' : ''}. Cargá uno abajo.</p>
      ) : (
        <div className="space-y-0.5">
          <label className="flex items-center gap-2 text-[11px] cursor-pointer py-0.5">
            <input type="radio" name={`sel-${node.componentId}`} checked={!selectedId} onChange={() => choose(null)} />
            <span className="text-gray-600">
              Más barato vigente <span className="text-[9px] text-gray-400">(default)</span>
              {best && <span className="ml-1 text-[9px] text-gray-400">· {bestBrand ?? 'sin marca'}</span>}
            </span>
          </label>
          {prices.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-[11px] cursor-pointer py-0.5" data-testid="cascade-price-option">
              <input type="radio" name={`sel-${node.componentId}`} checked={selectedId === p.id} onChange={() => choose(p.id)} />
              <span className="flex-1 min-w-0 truncate text-gray-700">
                {supName(p.supplier_id)} · {p.brand || '—'}
                {p.id === defaultId && <span className="ml-1 text-[9px] text-emerald-600">(más barato)</span>}
              </span>
              <span className="shrink-0"><MoneyDual p={p} inline /></span>
              <span className="text-[9px] text-gray-400 shrink-0">{fmtDate(p.price_date)}</span>
            </label>
          ))}
        </div>
      )}
      {!adding ? (
        <button onClick={() => setAdding(true)} className={BTN_S} data-testid="cascade-add-price">+ Cargar precio nuevo</button>
      ) : (
        <div className="rounded border border-amber-100 bg-amber-50/20 p-2">
          <PriceAddForm
            itemId={node.catalogItemId}
            suppliers={suppliers}
            usdRateInfo={usdRateInfo}
            itemUnitSymbol={node.unitId ? (unitMap[node.unitId] ?? null) : null}
            units={units}
            lockedBrand={node.brandLocked ? (node.brandText ?? undefined) : undefined}
            onDone={() => { setAdding(false); onAddedPrice(); }}
          />
        </div>
      )}
    </div>
  );
}

// Helper compartido: key estable para nodos de un árbol cascada cuando el mismo
// catalog_item puede aparecer en más de una rama. UNA sola forma para todos los
// árboles (cascada del catálogo, árbol del pedido de revisión, futuros árboles de
// Compras B / Gerencia). Combina idx + catalog_item_id; el path acumulado del
// padre evita colisiones entre niveles.
function cascadeNodeKey(parentKey: string | null, idx: number, catalogItemId: string): string {
  return parentKey ? `${parentKey}/${idx}-${catalogItemId}` : `${idx}-${catalogItemId}`;
}

function CascadeNode({
  node, depth, pathKey, pricesByItem, suppliers, units, unitMap, usdRateInfo,
  onChoose, onAddedPrice, forceExpand,
}: {
  node: CompositeTreeNode;
  depth: number;
  // Fase 2.G (B10) — clave única por ruta del nodo en el árbol (el mismo
  // catalogItemId puede repetirse en varias ramas/niveles).
  pathKey: string;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  unitMap: Record<string, string>;
  usdRateInfo: UsdRateInfo;
  onChoose: (componentId: string, spId: string | null) => void;
  onAddedPrice: () => void;
  // Fase 2.H (B3) — al desplegar un anidado se despliega TODO su interior de una
  // (los hijos compuestos nacen expandidos), no nivel por nivel.
  forceExpand?: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [expanded, setExpanded] = useState(!!forceExpand);
  const pad = { paddingLeft: depth * 18 + 4 };

  // Fase 2.I (B6) — jerarquía visual: principal (nivel 0) vs interno (anidado).
  const nameTone = depth === 0 ? 'font-medium text-gray-800' : 'text-gray-600';

  if (node.kind === 'composite') {
    const children = node.children ?? [];
    const disp = nodeDisplay(node, pricesByItem); // B2 — estado + precio del anidado
    return (
      <div data-testid="cascade-composite">
        <div style={pad} className="flex items-center gap-1.5 py-1 text-[11px] border-b border-gray-50">
          {/* B6 — flecha en columna fija (no empuja el nombre). */}
          {children.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="shrink-0 w-4 text-gray-400 hover:text-gray-700"
              data-testid="cascade-expand"
              aria-label={expanded ? 'Colapsar' : 'Desplegar'}
            >
              {expanded ? '▾' : '▸'}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <Stack2Icon className="w-3 h-3 text-blue-500 shrink-0" />
          <span className={`flex-1 min-w-0 truncate ${nameTone}`}>
            {node.quantity}× {node.designation}
            <span className="ml-1 text-[9px] text-gray-400">
              · anidado{!expanded && children.length > 0 ? ` · ${children.length} comp.` : ''}
            </span>
          </span>
          {/* B2/B6 — estado + precio del anidado, en columnas fijas a la derecha. */}
          <span className="w-24 shrink-0 text-right">
            {(() => {
              // disp.state → estado canónico de 3 valores del compuesto anidado.
              const cs = NODE_STATE_TO_COMPOSITE[disp.state];
              return (
                <span className={`text-[9px] border rounded px-1 py-0.5 ${TONE_BADGE_CLASS[compositeTone(cs)]}`}>
                  {compositeLabel(cs)}
                </span>
              );
            })()}
          </span>
          <span className="w-28 shrink-0 text-right font-mono text-gray-600">
            {disp.ars != null ? fmtArsInt(disp.ars) : <span className="text-gray-400">—</span>}
          </span>
          <span className="w-24 shrink-0" />
        </div>
        {expanded && children.length > 0 && (
          // Línea guía tipo carpeta: borde vertical que conecta los hijos del padre.
          <div className="border-l border-gray-200" style={{ marginLeft: depth * 18 + 11 }}>
            {children.map((ch, idx) => (
              <CascadeNode
                key={cascadeNodeKey(pathKey, idx, ch.catalogItemId)}
                pathKey={cascadeNodeKey(pathKey, idx, ch.catalogItemId)}
                node={ch} depth={depth + 1}
                pricesByItem={pricesByItem} suppliers={suppliers} units={units}
                unitMap={unitMap} usdRateInfo={usdRateInfo}
                onChoose={onChoose} onAddedPrice={onAddedPrice}
                forceExpand
              />
            ))}
          </div>
        )}
      </div>
    );
  }

  // Fase 2.I (B1/B3) — precio resuelto RESPETANDO la marca fija. Si OT fijó marca
  // y no hay precio de esa marca → sin precio (no cae a otra). MoneyDual muestra
  // el indicador USD cuando corresponde, también para "más barato vigente".
  const shown = resolvedLeafPrice(node, pricesByItem);
  // Tanda B (Q2) — la etiqueta de la hoja deriva del SOURCE real del precio
  // resuelto (no un genérico "Cargado"): oficial→"Actualizado", manual_ot→
  // "Manual OT", proyectado→"Proyectado", sugerido→"Sugerido". Sin precio →
  // "Sin precio". Fallback por node.isOfficial si el precio no trae source.
  const leafMaturity: PriceMaturity = shown
    ? (shown.source ?? (node.isOfficial ? 'oficial' : 'manual_ot'))
    : 'sin_precio';
  return (
    <div data-testid="cascade-leaf">
      <div style={pad} className="flex items-center gap-1.5 py-1 text-[11px] border-b border-gray-50">
        <span className="w-4 shrink-0" /> {/* B6 — alinear con la flecha de los anidados. */}
        <span className={`flex-1 min-w-0 truncate ${nameTone}`}>
          {node.quantity}× {node.designation}
          {node.brandLocked && node.brandText && (
            <span className="ml-1 text-[9px] text-violet-700">· marca: {node.brandText}</span>
          )}
          {node.selectedSupplierPriceId && (
            <span className="ml-1 text-[9px] text-indigo-600">· elegido</span>
          )}
        </span>
        <span className="w-24 shrink-0 text-right">
          <span className={`text-[9px] border rounded px-1 py-0.5 ${TONE_BADGE_CLASS[maturityTone(leafMaturity)]}`}>
            {maturityLabel(leafMaturity)}
          </span>
        </span>
        <span className="w-28 shrink-0 text-right">
          {/* Fase 2.J (A) — USD DEBAJO del ARS (apilado), no al lado: el ARS
              queda alineado en la columna y el (USD x) en chico abajo. */}
          {shown ? <MoneyDual p={shown} /> : <span className="font-mono text-gray-400">—</span>}
        </span>
        <span className="w-24 shrink-0 text-right">
          <button onClick={() => setOpen((o) => !o)} className={BTN_S} data-testid="cascade-choose-price">
            {open ? 'Cerrar' : 'Elegir precio'}
          </button>
        </span>
      </div>
      {open && node.componentId && (
        <div style={{ paddingLeft: depth * 18 + 4 }} className="pb-2 pt-1">
          <CascadeLeafPrices
            node={node} pricesByItem={pricesByItem} suppliers={suppliers}
            units={units} unitMap={unitMap} usdRateInfo={usdRateInfo}
            onChoose={onChoose} onAddedPrice={onAddedPrice}
          />
        </div>
      )}
    </div>
  );
}

function CompositeCascade({
  info, pricesByItem, suppliers, units, unitMap, usdRateInfo, onTotalChange,
}: {
  info: CompositeInfo;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  unitMap: Record<string, string>;
  usdRateInfo: UsdRateInfo;
  // Fase 2.I (B5) — informa el total recalculado al row externo del compuesto
  // ACTIVO para que se actualice al instante sin router.refresh global.
  onTotalChange?: (total: number) => void;
}) {
  const [dupOpen, setDupOpen] = useState(false);
  const [dupName, setDupName] = useState('');
  // Fase 2.J (B) — de cuál receta existente duplicar (default = la que se ve).
  const [dupSourceId, setDupSourceId] = useState<string | null>(null);
  const [err, setErr]         = useState<string | null>(null);
  // Patrón optimista ÚNICO de la zona compuestos: estado local espejo + escritura
  // awaiteada en background + rollback con aviso si falla + reflejo SOLO de lo que
  // cambió. SIN useTransition y SIN router.refresh global (que re-corría los 31
  // compuestos). `busy`/`dupBusy` deshabilitan los botones de su acción puntual
  // (anti doble-fire); `loading` indica la carga del árbol (1 round-trip, RPC
  // compute_composite_cascade).
  const [busy, setBusy]       = useState(false);
  const [dupBusy, setDupBusy] = useState(false);
  const [loading, setLoading] = useState(false);

  // Fase 2.F (B6) — receta seleccionada para ver/editar (default al abrir). Si
  // se elige otra (p.ej. una duplicada por Compras), su árbol se carga lazy.
  const [selRecipeId, setSelRecipeId] = useState<string | null>(info.recipeId);
  const [view, setView] = useState<{ recipeName: string | null; total: number; nodes: CompositeTreeNode[] }>({
    recipeName: info.recipeName, total: info.total, nodes: info.nodes,
  });
  // Recetas del compuesto como estado local: rename/duplicar/default reflejan acá
  // (selector + badges) sin recargar la página. Resync con props del server.
  const [recipes, setRecipes] = useState(info.recipes ?? []);
  useEffect(() => { setRecipes(info.recipes ?? []); }, [info.recipes]);
  const [renaming, setRenaming] = useState(false);
  const [renameVal, setRenameVal] = useState('');

  // Carga el árbol de UNA receta vía la RPC (1 round-trip). MISMO camino para la
  // default y para las alternativas: page.tsx ya NO trae el árbol eager (info.nodes
  // siempre []), así que la default también hay que pedirla por RPC. Antes había un
  // atajo `if (rid === info.recipeId) setView(info.nodes)` que, con info.nodes=[],
  // dejaba la default en "Sin componentes" — bug eliminado.
  async function loadRecipe(rid: string) {
    setLoading(true);
    const r = await getRecipeCascade(rid);
    setLoading(false);
    if (!('error' in r)) {
      setView({ recipeName: r.recipeName, total: r.total, nodes: r.nodes as CompositeTreeNode[] });
      onTotalChange?.(r.total); // fila externa del compuesto activo al instante
    } else {
      // Surface del error (no dejar "Sin componentes" silencioso e irrecuperable).
      setErr(r.error ?? 'No se pudo cargar la composición');
    }
  }
  function onSelectRecipe(rid: string) { setSelRecipeId(rid); void loadRecipe(rid); }

  function handleDup(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    if (dupBusy) return; // idempotencia: ya hay un duplicado en curso
    // Fase 2.J (B) — duplicar de la receta ELEGIDA (no siempre la default). La
    // copia trae sus marcas/precios con las marcas desbloqueadas (en la action).
    // Cerramos el form al instante; la copia carga en background.
    const sourceId = dupSourceId ?? selRecipeId ?? info.recipeId;
    if (!sourceId) return;
    const name = dupName;
    setDupOpen(false); setDupName(''); setDupBusy(true);
    void (async () => {
      const r = await duplicateRecipeForPricing(sourceId, name);
      setDupBusy(false);
      if (r.error) { setErr(r.error); return; }
      if (r.recipeId) {
        // Reflejo local: la receta nueva entra al selector + se selecciona.
        const newId = r.recipeId;
        setRecipes((rs) => (rs.some((x) => x.id === newId) ? rs : [...rs, { id: newId, name, isDefault: false }]));
        setSelRecipeId(newId);
        await loadRecipe(newId);
      }
    })();
  }
  function handleRename(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setErr(null);
    if (!selRecipeId || busy) return;
    const rid = selRecipeId;
    const newName = renameVal;
    const prevName = recipes.find((r) => r.id === rid)?.name ?? view.recipeName;
    // Optimista: aplicar el nombre ya (form se cierra), persistir en background.
    setRenaming(false);
    setView((v) => ({ ...v, recipeName: newName }));
    setRecipes((rs) => rs.map((r) => (r.id === rid ? { ...r, name: newName } : r)));
    setBusy(true);
    void (async () => {
      const r = await renameRecipe(rid, newName);
      setBusy(false);
      if (r.error) {
        setErr(r.error);
        // Rollback al nombre previo.
        setView((v) => ({ ...v, recipeName: prevName }));
        setRecipes((rs) => rs.map((x) => (x.id === rid ? { ...x, name: prevName ?? x.name } : x)));
      }
    })();
  }
  function handleSetDefault() {
    if (!selRecipeId || busy) return;
    const rid = selRecipeId;
    const prev = recipes;
    // Optimista: marcar default ya; rollback si falla.
    setRecipes((rs) => rs.map((r) => ({ ...r, isDefault: r.id === rid })));
    setBusy(true);
    void (async () => {
      const r = await setDefaultRecipe(rid);
      setBusy(false);
      if (r.error) { setErr(r.error); setRecipes(prev); }
    })();
  }

  // Recarga autoritativa del árbol + total de la receta vista (1 round-trip, RPC
  // compute_composite_cascade), por el MISMO camino que loadRecipe. Reemplaza al
  // router.refresh() global.
  async function reloadView() {
    const rid = selRecipeId ?? info.recipeId;
    if (rid) await loadRecipe(rid);
  }

  // Selección de precio: optimista al instante (radio + precio de la hoja desde
  // pricesByItem) + recálculo autoritativo SOLO de este compuesto. Sin refresh global.
  function applySelection(componentId: string, spId: string | null) {
    setView((v) => ({ ...v, nodes: setSelectedInTree(v.nodes, componentId, spId) }));
    void (async () => {
      const r = await selectComponentPrice(componentId, spId);
      if (r.error) { setErr(r.error); await reloadView(); return; } // revertir a la verdad del server
      await reloadView();
    })();
  }

  // Tras cargar un precio NUEVO en una hoja: el precio ya entró al estado local
  // (PriceMutationContext desde PriceAddForm); reloadView refresca isOfficial/total
  // del compuesto activo. Sin router.refresh global.
  function onAddedPrice() {
    void reloadView();
  }

  // La cascada se monta al EXPANDIR: page.tsx no trae el árbol eager (nodes vacío);
  // lo cargamos lazy la primera vez (1 round-trip).
  useEffect(() => {
    if (info.recipeId && view.nodes.length === 0) {
      void reloadView();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const isDefaultSel = selRecipeId === info.recipeId;

  return (
    <div className="space-y-2" data-testid="catalog-composite-cascade">
      {/* Selector de composición (default + duplicadas) + acciones de Compras. */}
      {recipes.length > 0 && info.recipeId && (
        <div className="flex items-center gap-2 flex-wrap">
          <label className="text-[10px] text-gray-500">Composición:</label>
          <select
            value={selRecipeId ?? ''} onChange={(e) => onSelectRecipe(e.target.value)}
            className={SEL} style={{ width: 'auto' }} data-testid="cascade-recipe-selector"
          >
            {recipes.map((r) => (
              <option key={r.id} value={r.id}>{r.name}{r.isDefault ? ' (default)' : ''}</option>
            ))}
          </select>
          {!isDefaultSel && (
            <button onClick={handleSetDefault} disabled={busy} className={BTN_S}>Marcar default</button>
          )}
          <button onClick={() => { setRenaming((v) => !v); setRenameVal(view.recipeName ?? ''); }} className={BTN_S}>
            Renombrar
          </button>
        </div>
      )}
      {renaming && (
        <form onSubmit={handleRename} className="flex items-end gap-2 rounded border border-gray-200 bg-gray-50 p-2">
          <input value={renameVal} onChange={(e) => setRenameVal(e.target.value)} required maxLength={120} className={IN} />
          <button type="submit" disabled={busy || !renameVal.trim()} className={BTN}>Guardar</button>
          <button type="button" onClick={() => setRenaming(false)} className={BTN_S}>Cancelar</button>
        </form>
      )}

      <p className="text-[10px] text-gray-500">
        Composición <span className="font-medium text-gray-700">{view.recipeName ?? '—'}</span>
        {' · total '}<span className="font-mono">{fmtArsInt(view.total)}</span>
        {' · '}estructura definida por Oficina Técnica (readonly). Cargás precios/marcas de los componentes.
      </p>
      <div className="rounded border border-blue-100 bg-white px-2">
        {view.nodes.length === 0 ? (
          <p className="text-[11px] text-gray-400 italic px-1 py-2">{loading ? 'Cargando…' : 'Sin componentes.'}</p>
        ) : (
          view.nodes.map((n, idx) => (
            <CascadeNode
              key={cascadeNodeKey(null, idx, n.catalogItemId)}
              pathKey={cascadeNodeKey(null, idx, n.catalogItemId)}
              node={n} depth={0}
              pricesByItem={pricesByItem} suppliers={suppliers} units={units}
              unitMap={unitMap} usdRateInfo={usdRateInfo}
              onChoose={applySelection} onAddedPrice={onAddedPrice}
            />
          ))
        )}
      </div>
      {info.recipeId && (
        <div>
          {!dupOpen ? (
            <button
              onClick={() => { setDupSourceId(selRecipeId ?? info.recipeId); setDupOpen(true); }}
              className={BTN_S} data-testid="cascade-duplicate"
            >
              + Duplicar composición (otra marca)
            </button>
          ) : (
            <form onSubmit={handleDup} className="flex items-end gap-2 flex-wrap rounded border border-gray-200 bg-gray-50 p-2">
              {/* Fase 2.J (B) — de cuál receta existente duplicar (trae sus
                  marcas/precios, desbloqueadas). */}
              {recipes.length > 1 && (
                <div className="min-w-44">
                  <label className="block text-[10px] text-gray-500 mb-1">Duplicar de</label>
                  <select
                    value={dupSourceId ?? ''} onChange={(e) => setDupSourceId(e.target.value)}
                    className={SEL} data-testid="cascade-dup-source"
                  >
                    {recipes.map((r) => (
                      <option key={r.id} value={r.id}>{r.name}{r.isDefault ? ' (default)' : ''}</option>
                    ))}
                  </select>
                </div>
              )}
              <div className="flex-1 min-w-48">
                <label className="block text-[10px] text-gray-500 mb-1">Nombre de la composición nueva *</label>
                <input
                  value={dupName} onChange={(e) => setDupName(e.target.value)}
                  required maxLength={120} placeholder="Ej: marca alternativa" className={IN}
                />
              </div>
              <button type="submit" disabled={dupBusy || !dupName.trim()} className={BTN}>
                {dupBusy ? 'Duplicando…' : 'Duplicar'}
              </button>
              <button type="button" onClick={() => { setDupOpen(false); setDupName(''); }} className={BTN_S}>
                Cancelar
              </button>
            </form>
          )}
          <p className="text-[10px] text-gray-400 mt-1">
            Duplicar copia la estructura (readonly) con nombre nuevo y queda editable acá mismo; OT la encuentra como composición alternativa al computar.
          </p>
        </div>
      )}
      {err && <p className="text-[10px] text-red-600">{err}</p>}
    </div>
  );
}

// ── CompositeListRow (Fase 2.E — B4/B7) ───────────────────────────────────────
// Fila de un compuesto en la lista de Compras A (layout de 8 columnas, igual que
// SearchSection / filtro Compuestos): ícono Stack2, estado/marca/precio readonly
// derivados de la receta default, SIN "+ Proveedor" (un compuesto nunca recibe
// precio simple), con "Ver/Editar composiciones" que despliega la cascada.
function CompositeListRow({
  item, info, catMap, famMap, unitMap, pricesByItem, suppliers, units, usdRateInfo,
  expanded, onToggle,
}: {
  item: Item;
  info: CompositeInfo;
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  expanded: boolean;
  onToggle: () => void;
}) {
  // Fase 2.I (B5) — total del compuesto ACTIVO: se actualiza al instante cuando
  // la cascada recalcula (onTotalChange), sin router.refresh global. Resync con
  // props al navegar/refrescar.
  const [localTotal, setLocalTotal] = useState(info.total);
  useEffect(() => { setLocalTotal(info.total); }, [info.total]);
  return (
    <Fragment>
      <tr className="hover:bg-gray-50/60" data-testid="composite-catalog-row">
        <td className="px-3 py-2 text-gray-900">
          <span className="inline-flex items-center gap-1.5">
            <Stack2Icon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            {item.designation}
          </span>
        </td>
        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
          {catMap[item.category_id] ?? '—'}
          {item.family_id && famMap[item.family_id] && (
            <span className="text-gray-400"> · {famMap[item.family_id].name}</span>
          )}
        </td>
        <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
          {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
        </td>
        <td className="px-3 py-2">
          <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[compositeTone(info.compositeState)]}`}>
            {compositeLabel(info.compositeState)}
          </span>
        </td>
        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{info.recipeName ?? '—'}</td>
        <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">{fmtArsInt(localTotal)}</td>
        <td className="px-3 py-2 text-gray-400 whitespace-nowrap">Compuesto</td>
        <td className="px-3 py-2 whitespace-nowrap text-right">
          <button onClick={onToggle} className={BTN_S} data-testid="ver-editar-composiciones">
            {expanded ? 'Cerrar' : 'Ver/Editar composiciones'}
          </button>
        </td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={8} className="px-4 py-3 bg-blue-50/20 border-b border-blue-100">
            <CompositeCascade
              info={info} pricesByItem={pricesByItem} suppliers={suppliers}
              units={units} unitMap={unitMap} usdRateInfo={usdRateInfo}
              onTotalChange={setLocalTotal}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

// Fase 2.I (B5) — fila de compuesto en ItemsSection (browse por familia). Es un
// componente (no inline en el map) para poder mantener el total local del
// compuesto activo y actualizarlo al instante desde la cascada (onTotalChange).
function CompositeItemRow({
  item, info, expanded, onToggle, unitMap, pricesByItem, suppliers, units, usdRateInfo,
}: {
  item: Item;
  info: CompositeInfo;
  expanded: boolean;
  onToggle: () => void;
  unitMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
}) {
  const [localTotal, setLocalTotal] = useState(info.total);
  useEffect(() => { setLocalTotal(info.total); }, [info.total]);
  return (
    <Fragment>
      <tr className="hover:bg-gray-50/40" data-testid="composite-catalog-row">
        <td className="px-3 py-2 text-gray-900">
          <span className="inline-flex items-center gap-1.5">
            <Stack2Icon className="w-3.5 h-3.5 text-blue-600 shrink-0" />
            {item.designation}
          </span>
        </td>
        <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
          {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
        </td>
        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{COST_LABEL[item.cost_type]}</td>
        <td className="px-3 py-2">
          <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[compositeTone(info.compositeState)]}`}>
            {compositeLabel(info.compositeState)}
          </span>
        </td>
        <td className="px-3 py-2 text-gray-500 whitespace-nowrap">{info.recipeName ?? '—'}</td>
        <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">{fmtArsInt(localTotal)}</td>
        <td className="px-3 py-2 text-gray-400 whitespace-nowrap">Compuesto</td>
        <td className="px-3 py-2 text-gray-300">—</td>
        <td className="px-3 py-2 whitespace-nowrap text-right">
          <button onClick={onToggle} className={BTN_S} data-testid="ver-editar-composiciones">
            {expanded ? 'Cerrar' : 'Ver/Editar composiciones'}
          </button>
        </td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={9} className="px-4 py-3 bg-blue-50/20 border-b border-blue-100">
            <CompositeCascade
              info={info} pricesByItem={pricesByItem} suppliers={suppliers}
              units={units} unitMap={unitMap} usdRateInfo={usdRateInfo}
              onTotalChange={setLocalTotal}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

const EMPTY_COMPOSITE_INFO: CompositeInfo = { recipeId: null, recipeName: null, total: 0, maturity: 'sin_precio', compositeState: 'sin_precio', nodes: [], recipes: [] };

// ── CompositesFilterSection (Fase 2.E — B8) ───────────────────────────────────
// Vista "Compuestos" del buscador: lista TODOS los compuestos vivos del catálogo
// agrupados por categoría. Acceso autónomo de Compras a los compuestos (Vía 3),
// reusando la misma fila + cascada.
function CompositesFilterSection({
  items, compositeInfoByItemId, catMap, famMap, unitMap, pricesByItem,
  suppliers, units, usdRateInfo, priceViewId, toggleView, q,
}: {
  items: Item[];
  compositeInfoByItemId: Record<string, CompositeInfo>;
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  priceViewId: string | null;
  toggleView: (id: string) => void;
  // Fase 2.G (B6) — texto del buscador: filtra los compuestos manteniendo el
  // filtro "Compuestos" activo.
  q: string;
}) {
  const allComposites = items.filter((i) => i.kind === 'composite');
  if (allComposites.length === 0) {
    return <div className="p-8 text-center"><p className="text-sm text-gray-400 italic">Sin compuestos en el catálogo.</p></div>;
  }
  // Fase 2.H (B11B) — filtro por tokens (designación / familia / categoría).
  // Motor único lib/textSearch (matchesQuery): query vacío → matchea todo.
  const composites = allComposites.filter((i) =>
    matchesQuery(
      `${i.designation} ${i.family_id ? (famMap[i.family_id]?.name ?? '') : ''} ${catMap[i.category_id] ?? ''}`,
      q,
    ));
  if (composites.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-gray-400 italic">Sin compuestos que coincidan con «{q.trim()}».</p>
      </div>
    );
  }
  // Fase 2.H (B11C) — jerarquía CATEGORÍA > familia (no mezclar familias de
  // distintas categorías por orden alfabético). Compuestos sin familia → "Sin familia".
  type FamGroup = { key: string; famName: string; list: Item[] };
  type CatGroup = { key: string; catName: string; fams: Map<string, FamGroup> };
  const byCat = new Map<string, CatGroup>();
  for (const it of composites) {
    const catName = catMap[it.category_id] ?? 'Sin categoría';
    const cg = byCat.get(it.category_id) ?? { key: it.category_id, catName, fams: new Map<string, FamGroup>() };
    byCat.set(it.category_id, cg);
    const famKey = it.family_id ?? 'sin-familia';
    const famName = it.family_id ? (famMap[it.family_id]?.name ?? 'Sin familia') : 'Sin familia';
    const fg = cg.fams.get(famKey) ?? { key: famKey, famName, list: [] };
    cg.fams.set(famKey, fg);
    fg.list.push(it);
  }
  const catGroups = Array.from(byCat.values()).sort((a, b) => a.catName.localeCompare(b.catName));

  return (
    <div className="p-4 space-y-5">
      <p className="text-[10px] text-gray-400">
        {composites.length} compuesto{composites.length !== 1 ? 's' : ''}
        {normalizeForSearch(q).length > 0 ? ` para «${q.trim()}»` : ''} · estructura definida por Oficina Técnica · cargás precios de los componentes
      </p>
      {catGroups.map((cg) => {
        const fams = Array.from(cg.fams.values()).sort((a, b) => a.famName.localeCompare(b.famName));
        return (
          <div key={cg.key} className="space-y-2">
            <div className="flex items-center gap-1.5 border-b border-gray-200 pb-1">
              <Stack2Icon className="w-4 h-4 text-blue-600" />
              <span className="text-xs font-semibold uppercase tracking-wider text-gray-700">{cg.catName}</span>
            </div>
            {fams.map((fg) => (
              <div key={fg.key} className="rounded-lg border border-gray-200 overflow-hidden bg-white">
                <div className="bg-gray-50 px-3 py-1.5 border-b border-gray-100 flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{fg.famName}</span>
                  <span className="text-[10px] text-gray-300">{fg.list.length}</span>
                </div>
                <table className="w-full text-xs">
                  <thead>
                    <tr className="bg-gray-50/60 text-gray-500 text-left">
                      <th className="px-3 py-1.5 font-medium">Designación</th>
                      <th className="px-3 py-1.5 font-medium whitespace-nowrap">Categoría · Familia</th>
                      <th className="px-3 py-1.5 font-medium">Un.</th>
                      <th className="px-3 py-1.5 font-medium">Estado</th>
                      <th className="px-3 py-1.5 font-medium">Composición</th>
                      <th className="px-3 py-1.5 font-medium whitespace-nowrap">Precio (ARS)</th>
                      <th className="px-3 py-1.5 font-medium"></th>
                      <th className="px-3 py-1.5 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {fg.list.map((item) => (
                      <CompositeListRow
                        key={item.id} item={item}
                        info={compositeInfoByItemId[item.id] ?? EMPTY_COMPOSITE_INFO}
                        catMap={catMap} famMap={famMap} unitMap={unitMap}
                        pricesByItem={pricesByItem} suppliers={suppliers} units={units}
                        usdRateInfo={usdRateInfo}
                        expanded={priceViewId === item.id} onToggle={() => toggleView(item.id)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

// ── QuickAddForm ──────────────────────────────────────────────────────────────
type QRow = { id: string; designation: string; unit_id: string; cost_type: string };

function freshRow(last?: QRow): QRow {
  return {
    id: Math.random().toString(36).slice(2),
    designation: '',
    unit_id:   last?.unit_id   ?? '',
    cost_type: last?.cost_type ?? 'material',
  };
}

function QuickAddForm({
  catId, famId, units, onDone, onCreated,
}: {
  catId: string;
  famId: string;
  units: Unit[];
  onDone: () => void;
  // Reflejo local de cada ítem creado (sin router.refresh global).
  onCreated: (item: Item) => void;
}) {
  const [rows,    setRows]   = useState<QRow[]>([freshRow()]);
  const [error,   setError]  = useState<string | null>(null);
  const [pending, start]     = useTransition();

  function addRow() {
    setRows((rs) => [...rs, freshRow(rs[rs.length - 1])]);
  }
  function dupRow(idx: number) {
    setRows((rs) => {
      const copy = { ...rs[idx], id: Math.random().toString(36).slice(2), designation: '' };
      const next = [...rs];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }
  function removeRow(idx: number) {
    setRows((rs) => rs.filter((_, i) => i !== idx));
  }
  function updateRow(idx: number, field: keyof QRow, value: string) {
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  }

  const validCount = rows.filter((r) => r.designation.trim()).length;

  function handleSave() {
    setError(null);
    if (validCount === 0) { setError('Ingresá al menos una designación'); return; }
    start(async () => {
      for (const row of rows.filter((r) => r.designation.trim())) {
        const fd = new FormData();
        fd.set('category_id', catId);
        fd.set('family_id',   famId);
        fd.set('designation', row.designation.trim());
        fd.set('unit_id',     row.unit_id);
        fd.set('cost_type',   row.cost_type);
        const r = await createPurchaseItem(fd);
        if ('error' in r && r.error) { setError(r.error); return; }
        // Reflejo local del ítem nuevo (sin router.refresh global).
        if ('item' in r && r.item) {
          onCreated({
            id: r.item.id,
            designation: r.item.designation,
            category_id: r.item.category_id,
            family_id: r.item.family_id,
            unit_id: r.item.unit_id,
            cost_type: r.item.cost_type as CostType,
            kind: r.item.kind,
          });
        }
      }
      setRows([freshRow()]);
      onDone();
    });
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Nuevos ítems en esta familia
      </p>

      {/* Cabecera de columnas */}
      <div className="flex gap-1.5 mb-1 px-0.5">
        <span className="flex-1 min-w-40 text-[10px] text-gray-400">Designación *</span>
        <span className="w-20 text-[10px] text-gray-400">Unidad</span>
        <span className="w-36 text-[10px] text-gray-400">Tipo de costo</span>
        <span className="w-14" />
      </div>

      <div className="space-y-1.5 mb-2">
        {rows.map((row, idx) => (
          <div key={row.id} className="flex gap-1.5 items-center">
            <input
              value={row.designation}
              onChange={(e) => updateRow(idx, 'designation', e.target.value)}
              placeholder={`Ítem ${idx + 1}`}
              maxLength={300}
              className={`${IN} flex-1 min-w-40`}
            />
            <select
              value={row.unit_id}
              onChange={(e) => updateRow(idx, 'unit_id', e.target.value)}
              className={`${SEL} w-20`}
            >
              <option value="">—</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            <select
              value={row.cost_type}
              onChange={(e) => updateRow(idx, 'cost_type', e.target.value)}
              className={`${SEL} w-36`}
            >
              <option value="material">Material</option>
              <option value="labor">Mano de Obra</option>
              <option value="service">Servicio</option>
              <option value="equipment">Equipo</option>
              <option value="subcontract">Subcontrato</option>
            </select>
            <button
              type="button"
              onClick={() => dupRow(idx)}
              title="Duplicar fila (hereda unidad y tipo)"
              className={BTN_S}
            >
              ⊕
            </button>
            {rows.length > 1 && (
              <button
                type="button"
                onClick={() => removeRow(idx)}
                title="Eliminar fila"
                className="rounded border border-red-200 px-2 py-0.5 text-[10px] text-red-500 hover:bg-red-50 transition-colors"
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button type="button" onClick={addRow} className={BTN_S}>
          + Fila
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={pending || validCount === 0}
          className={BTN}
        >
          {pending
            ? 'Guardando…'
            : `Guardar ${validCount > 0 ? `${validCount} ` : ''}ítem${validCount !== 1 ? 's' : ''}`}
        </button>
        <button type="button" onClick={onDone} className={BTN_S}>
          Cancelar
        </button>
      </div>
      {error && <p className="mt-1.5 text-[10px] text-red-600">{error}</p>}
    </div>
  );
}

// ── PriceListView V2 base ──────────────────────────────────────────────────
// Precios agrupados por proveedor. Dentro de cada grupo, una fila por variante
// (formato de venta: metro, rollo, bobina, etc). Si la variante tiene
// pack_quantity > 0, se muestra el equivalente por unidad base junto al precio.
//
// is_min_price se mantiene como ESTRELLA en la fila ganadora (sin cambio de
// trigger). Para variantes con pack distinto, el ganador absoluto puede no
// coincidir con el ganador per-base — esto es intencional y conservador.
function PriceListView({
  prices, supMap, suppliers, usdRateInfo, itemUnitSymbol, units, unitMap,
}: {
  prices: Price[];
  supMap: Record<string, string>;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  // V2 stabilization — unidad base del ítem (desde catalog_items.unit_id).
  // Se muestra en el header del grupo y como "Formato" implícito de variantes
  // sin pack, para no confundir la unidad base con un formato de venta.
  itemUnitSymbol: string | null;
  // V2.1 — catálogo de unidades para selector de formato del proveedor.
  units: Unit[];
  // V2.1 — id → symbol para resolver pack_unit_id en display.
  unitMap: Record<string, string>;
}) {
  // useTransition idiomático para el "pending" de eliminar/desactivar (acción
  // puntual, no una estrategia optimista que compita): el reflejo en la lista va
  // por PriceMutationContext (estado local), sin router.refresh global.
  const [pending, start] = useTransition();
  const mutatePrices = useContext(PriceMutationContext);
  const [err,     setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // V2.2 — supplierId del grupo donde el usuario clickeó "+ Formato".
  // Render inline PriceAddForm con lockedSupplierId para que no vuelva a
  // pedir proveedor (ya estamos dentro de ese bloque).
  const [addFormatFor, setAddFormatFor] = useState<{ supplierId: string; supplierName: string } | null>(null);
  // itemId derivado de la primera fila — todas comparten catalog_item.
  const itemId = prices[0]?.catalog_item_id ?? null;

  // Fase 2.H (B5) — "Eliminar" (no "Desactivar"): elimina de verdad si el precio
  // no está en uso; si está pinneado en revisiones, abre una alerta con la lista
  // y ofrece marcarlo "sin precio" (desactivar) en vez de borrarlo silenciosamente.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [inUseModal, setInUseModal] = useState<{ priceId: string; count: number; revisions: string[] } | null>(null);

  function confirmDelete() {
    const id = confirmDeleteId;
    if (!id) return;
    setConfirmDeleteId(null);
    start(async () => {
      const r = await deletePrice(id);
      if ('error' in r && r.error) { setErr(r.error); return; }
      if ('inUse' in r && r.inUse) {
        setInUseModal({ priceId: id, count: r.count, revisions: r.revisions ?? [] });
        return;
      }
      mutatePrices({ kind: 'remove', id }); // borrado → sale de la lista al instante
    });
  }
  function handleMarkNoPrice() {
    const id = inUseModal?.priceId;
    if (!id) return;
    setInUseModal(null);
    start(async () => {
      const r = await deactivatePrice(id);
      if (r?.error) { setErr(r.error); return; }
      mutatePrices({ kind: 'remove', id }); // desactivado → sale de la lista (active-only)
    });
  }

  // Agrupar por supplier_id. null → "Sin proveedor".
  type SupplierGroup = { id: string | null; name: string; rows: Price[] };
  const groups: SupplierGroup[] = (() => {
    const map = new Map<string, SupplierGroup>();
    for (const p of prices) {
      const key = p.supplier_id ?? '__none__';
      const name = p.supplier_id ? (supMap[p.supplier_id] ?? '—') : 'Sin proveedor';
      if (!map.has(key)) map.set(key, { id: p.supplier_id, name, rows: [] });
      map.get(key)!.rows.push(p);
    }
    // Orden interno por precio neto absoluto ARS asc.
    for (const g of map.values()) {
      g.rows.sort((a, b) => {
        const aA = a.currency === 'USD' && a.usd_rate && a.net_price != null
          ? a.net_price * a.usd_rate
          : (a.net_price ?? 0);
        const bA = b.currency === 'USD' && b.usd_rate && b.net_price != null
          ? b.net_price * b.usd_rate
          : (b.net_price ?? 0);
        return aA - bA;
      });
    }
    // Orden de grupos: el que tiene el min_price arriba, luego por nombre.
    return Array.from(map.values()).sort((a, b) => {
      const aHasMin = a.rows.some((r) => r.is_min_price);
      const bHasMin = b.rows.some((r) => r.is_min_price);
      if (aHasMin !== bHasMin) return aHasMin ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  })();

  const hasActiveOfficial = prices.some((p) => !p.source || p.source === 'oficial');

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
          Precios por proveedor
        </p>
        {itemUnitSymbol && (
          <p className="text-[10px] text-gray-500">
            Unidad base del ítem: <span className="font-mono font-medium text-gray-700">{itemUnitSymbol}</span>
            <span className="text-gray-400"> · los formatos del proveedor (rollo/caja/etc.) no la reemplazan.</span>
          </p>
        )}
      </div>
      {err && <p className="mb-2 text-[10px] text-red-600">{err}</p>}
      {groups.length === 0 ? (
        <p className="text-[11px] text-gray-400 italic">Sin precios cargados.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.id ?? '__none__'} className="rounded border border-gray-200 overflow-hidden">
              <div className="px-3 py-1.5 bg-gray-50 border-b border-gray-200 flex items-center gap-2">
                <span className="text-xs font-semibold text-gray-800">{g.name}</span>
                <span className="text-[10px] text-gray-400">
                  {g.rows.length} formato{g.rows.length !== 1 ? 's' : ''}
                </span>
                {g.rows.some((r) => r.is_min_price) && (
                  <span className="text-[10px] text-emerald-600 font-medium">★ mejor precio</span>
                )}
                {g.id && itemId && (
                  <button
                    type="button"
                    onClick={() => {
                      const gid = g.id as string;
                      setAddFormatFor(
                        addFormatFor?.supplierId === gid ? null : { supplierId: gid, supplierName: g.name }
                      );
                    }}
                    className="ml-auto text-[10px] rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-700 hover:bg-emerald-100 transition-colors"
                  >
                    {addFormatFor?.supplierId === g.id ? 'Cerrar' : '+ Formato'}
                  </button>
                )}
              </div>
              {addFormatFor?.supplierId === g.id && itemId && (
                <div className="px-3 py-3 bg-emerald-50/30 border-b border-emerald-100">
                  <PriceAddForm
                    itemId={itemId}
                    suppliers={suppliers}
                    usdRateInfo={usdRateInfo}
                    itemUnitSymbol={itemUnitSymbol}
                    units={units}
                    lockedSupplierId={g.id}
                    lockedSupplierName={g.name}
                    onDone={() => setAddFormatFor(null)}
                  />
                </div>
              )}
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-gray-400 text-left border-b border-gray-100">
                      <th className="px-3 py-1 font-medium whitespace-nowrap">Formato</th>
                      <th className="px-3 py-1 font-medium">Marca</th>
                      <th className="px-3 py-1 font-medium">Mon.</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">P. informado</th>
                      <th className="px-3 py-1 font-medium">Desc.</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">P. neto</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">≈ /unidad base</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">Fecha</th>
                      <th className="px-3 py-1 font-medium">Obs.</th>
                      <th className="px-3 py-1 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {g.rows.map((p) => {
                      const isOficial = !p.source || p.source === 'oficial';
                      const subordinated = !isOficial && hasActiveOfficial;
                      const isEditing = editingId === p.id;
                      const netArs = p.currency === 'USD' && p.usd_rate && p.net_price != null
                        ? p.net_price * p.usd_rate
                        : (p.net_price ?? 0);
                      const hasPack = !!p.pack_quantity && p.pack_quantity > 0;
                      const perBaseArs = hasPack && p.pack_quantity ? netArs / p.pack_quantity : null;
                      return (
                        <Fragment key={p.id}>
                          <tr className={
                            p.is_min_price
                              ? 'bg-emerald-50/40'
                              : subordinated
                                ? 'bg-gray-50/40 text-gray-400'
                                : !isOficial ? 'bg-amber-50/30' : ''
                          }>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              {(() => {
                                // V2.1 — fuente de verdad: pack_unit_id (FK catalog_units).
                                // Fallback: pack_size_label (legacy). Sino: unidad base del ítem.
                                const packSym = p.pack_unit_id ? unitMap[p.pack_unit_id] : null;
                                if (packSym) {
                                  return (
                                    <span className="text-violet-700 font-medium">
                                      {packSym}
                                      {p.pack_quantity && p.pack_quantity > 1 && (
                                        <span className="text-gray-500"> × {p.pack_quantity}</span>
                                      )}
                                    </span>
                                  );
                                }
                                if (p.pack_size_label && p.pack_size_label.trim() !== '') {
                                  return <span className="text-violet-700 font-medium">{p.pack_size_label}</span>;
                                }
                                if (itemUnitSymbol) {
                                  return <span className="text-gray-600 font-mono">{itemUnitSymbol}</span>;
                                }
                                return <span className="text-gray-400 italic">simple</span>;
                              })()}
                              {p.is_min_price && (
                                <span className="ml-1 text-[9px] text-emerald-600 font-bold">★</span>
                              )}
                              {!isOficial && (
                                <span className={`ml-1 text-[9px] border rounded px-1 py-0.5 font-medium ${
                                  subordinated
                                    ? 'text-gray-500 border-gray-200 bg-gray-50'
                                    : 'text-amber-700 border-amber-300 bg-amber-50'
                                }`}>
                                  {p.source === 'manual_ot' ? (subordinated ? 'OT (ref.)' : 'OT') : (p.source ?? '?')}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-gray-500">{p.brand || '—'}</td>
                            <td className="px-3 py-1.5 font-mono text-gray-500">{p.currency}</td>
                            <td className="px-3 py-1.5 font-mono text-gray-700 whitespace-nowrap">
                              {p.unit_price.toLocaleString('es-AR', {
                                minimumFractionDigits: 2, maximumFractionDigits: 2,
                              })}
                            </td>
                            <td className="px-3 py-1.5 text-gray-500">
                              {p.discount_pct > 0 ? `${p.discount_pct}%` : '—'}
                            </td>
                            <td className="px-3 py-1.5 font-mono font-medium text-gray-900 whitespace-nowrap">
                              {fmtPrice(p.net_price, p.currency)}
                              {p.currency === 'USD' && p.usd_rate && p.net_price !== null && (
                                <div className="text-[9px] text-gray-400">
                                  ≈ {fmtPrice(netArs, 'ARS')}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-emerald-700 whitespace-nowrap">
                              {perBaseArs != null ? (
                                <>
                                  <span>{fmtPrice(perBaseArs, 'ARS')}</span>
                                  <span className="text-[9px] text-gray-400 ml-0.5">/u base</span>
                                </>
                              ) : (
                                <span className="text-gray-300">—</span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-gray-400 whitespace-nowrap">
                              {fmtDate(p.price_date)}
                            </td>
                            <td className="px-3 py-1.5 text-gray-400 max-w-[140px] truncate">
                              {p.notes || '—'}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              <div className="flex gap-1 justify-end">
                                <button
                                  onClick={() => setEditingId((cur) => (cur === p.id ? null : p.id))}
                                  disabled={pending}
                                  className="rounded border border-gray-300 px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50"
                                >
                                  {isEditing ? 'Cerrar' : 'Editar'}
                                </button>
                                <button
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  disabled={pending}
                                  className="rounded border border-red-200 px-2 py-0.5 text-[10px] text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                                >
                                  Eliminar
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isEditing && (
                            <tr>
                              <td colSpan={10} className="py-3 px-2 bg-amber-50/20 border-y border-amber-100">
                                <PriceEditForm
                                  price={p}
                                  suppliers={suppliers}
                                  usdRateInfo={usdRateInfo}
                                  itemUnitSymbol={itemUnitSymbol}
                                  units={units}
                                  onDone={() => setEditingId(null)}
                                  onError={setErr}
                                />
                              </td>
                            </tr>
                          )}
                        </Fragment>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            </div>
          ))}
        </div>
      )}

      {/* Fase 2.H (B5) — confirmación de eliminación (reemplaza window.confirm). */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => setConfirmDeleteId(null)}>
          <div className="bg-white rounded-lg border border-gray-200 p-4 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-gray-900 mb-1">Eliminar precio</h3>
            <p className="text-xs text-gray-500 mb-3">
              Se elimina el precio del catálogo. Si está en uso en alguna revisión, te avisamos antes.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-gray-500 hover:text-gray-900 px-2 py-1.5">Cancelar</button>
              <button onClick={confirmDelete} disabled={pending} className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40">Eliminar</button>
            </div>
          </div>
        </div>
      )}

      {/* Fase 2.H (B5) — alerta de uso: el precio está pinneado en revisiones. */}
      {inUseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => setInUseModal(null)}>
          <div className="bg-white rounded-lg border border-gray-200 p-4 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-gray-900 mb-1">Precio en uso</h3>
            <p className="text-xs text-gray-600 mb-2">
              Este precio se usa en {inUseModal.count} ítem{inUseModal.count !== 1 ? 's' : ''} de revisión
              {inUseModal.revisions.length > 0 ? ':' : '.'} No se elimina silenciosamente.
            </p>
            {inUseModal.revisions.length > 0 && (
              <ul className="mb-3 max-h-28 overflow-y-auto text-[11px] text-gray-500 list-disc pl-4">
                {inUseModal.revisions.map((r) => <li key={r}>{r}</li>)}
              </ul>
            )}
            <p className="text-[11px] text-gray-500 mb-3">
              Podés marcarlo como <strong>sin precio</strong> (se desactiva; los compuestos que lo usan quedan
              &ldquo;Incompletos&rdquo; y los técnicos lo ven al computar).
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setInUseModal(null)} className="text-xs text-gray-500 hover:text-gray-900 px-2 py-1.5">Cancelar</button>
              <button onClick={handleMarkNoPrice} disabled={pending} className="rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-40">
                Marcar sin precio
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

// ── PriceAddForm ──────────────────────────────────────────────────────────────
// Form unificado para alta y carga desde solicitud:
//   · sin requestItemId: alta libre.
//   · con requestItemId: la action server-side propaga el precio al budget_item
//     solicitante y revalida OT (ver compras-a/actions.ts addSupplierPrice).
function PriceAddForm({
  itemId, suppliers, onDone, onSaved, requestItemId, usdRateInfo, itemUnitSymbol, units,
  lockedSupplierId, lockedSupplierName, defaultPackUnitId, lockedBrand, allowVariant,
}: {
  itemId: string;
  suppliers: Supplier[];
  onDone: () => void;
  // Fase 2.J (regresión) — reflejo "solo lo que cambió": el caller marca al
  // instante los price_request_items que el trigger resolvió (ids exactos), en
  // vez de adivinar por catalog_item_id (que causaba falso resuelto + rollback).
  onSaved?: (resolvedItemIds: string[]) => void;
  requestItemId?: string;
  usdRateInfo: UsdRateInfo;
  // V2 stabilization — unidad base para clarificar labels de variante.
  itemUnitSymbol?: string | null;
  // V2.1 — catálogo de unidades para selector de formato del proveedor.
  units: Unit[];
  // V2.2 — cuando el flujo es "+ Formato" dentro de un proveedor ya
  // existente, el supplier viene fijo y NO se muestra el selector.
  lockedSupplierId?: string | null;
  lockedSupplierName?: string | null;
  // V2.4 — preseleccionar formato pedido por OT cuando se abre desde
  // una solicitud con unit_symbol_snapshot que es un formato (no base).
  defaultPackUnitId?: string | null;
  // Fase 2.E (B7) — marca fijada por OT en un componente de receta o en una
  // solicitud de cómputo simple: Compras carga el precio de ESA marca y no
  // puede cambiarla por defecto.
  lockedBrand?: string;
  // 2.K — Variante: cuando el form se abre desde una solicitud de ítem SIMPLE
  // (no componente de receta), Compras puede asignar OTRA marca. Tildar el
  // checkbox habilita el input de marca y, al guardar, la action server-side
  // resuelve el pedido con esa marca y la propaga a los hermanos de la revisión
  // que pedían la marca original. Para componentes de receta: false (la marca
  // fija del componente vive en catálogo, no se reasigna por pedido).
  allowVariant?: boolean;
}) {
  const [unitPrice, setUnitPrice] = useState('');
  const [discPct,   setDiscPct]   = useState('0');
  const [currency,  setCurrency]  = useState('ARS');
  // Pre-poblamos con cotización oficial vía dolarapi/BCRA cuando el form
  // arranca en USD. El usuario puede sobrescribir manualmente. No hay
  // persistencia auto/manual a nivel fila (ver USD global en deudas).
  const [usdRate,   setUsdRate]   = useState(
    usdRateInfo.available && usdRateInfo.rate ? String(usdRateInfo.rate) : ''
  );
  const [error,     setError]     = useState<string | null>(null);
  // Fase 2.J (regresión) — `saving` simple (no useTransition): la escritura se
  // awaitea; al confirmar, el form se CIERRA al instante (urgente, no detrás de
  // un router.refresh pesado) y el caller refleja sólo lo que cambió. El botón
  // queda deshabilitado mientras guarda → reintentar no duplica.
  const [saving,    setSaving]    = useState(false);
  const mutatePrices = useContext(PriceMutationContext);

  // 2.K — Asignar variante: solo significativo si el form está bloqueado a una
  // marca (lockedBrand) Y el caller permite variante (allowVariant=true, p. ej.
  // solicitudes de ítems simples). Tildado → el input "Marca" se habilita vacío
  // y la action resuelve el pedido con la nueva marca propagando a hermanos.
  const variantEligible = !!lockedBrand && !!allowVariant;
  const [variantOn, setVariantOn] = useState(false);
  // Si cambia el contexto (otro request_item, otra marca pedida): resetear.
  useEffect(() => { setVariantOn(false); }, [requestItemId, lockedBrand]);

  const netPrice = (parseFloat(unitPrice) || 0) * (1 - (parseFloat(discPct) || 0) / 100);
  const arsEquiv = currency === 'USD' && usdRate
    ? netPrice * (parseFloat(usdRate) || 0)
    : null;
  const today    = new Date().toISOString().slice(0, 10);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return; // idempotencia: ya hay un guardado en curso
    setError(null);
    const fd = new FormData(e.currentTarget);
    // 2.K — Validación variant: con el toggle tildado la marca DEBE venir tipeada
    // (no podemos resolver el pedido con marca vacía + propagar a hermanos).
    if (variantEligible && variantOn) {
      const brandTyped = ((fd.get('brand') as string) ?? '').trim();
      if (!brandTyped) {
        setError('Marca requerida cuando asignás variante');
        return;
      }
    }
    setSaving(true);
    // Plain async (NO useTransition): así el cierre del form (onDone) es una
    // actualización URGENTE que se ve al instante, no queda detrás del refetch.
    (async () => {
      const r = await addSupplierPrice(fd);
      if ('error' in r && r.error) { setSaving(false); setError(r.error); return; }
      // Reflejo local "solo lo que cambió" (sin router.refresh global):
      //  · agregar el precio nuevo al estado → aparece al instante en la lista de
      //    proveedores y en los radios de la cascada;
      //  · marcar los price_request_items que el trigger 029 resolvió (ids exactos
      //    devueltos por el server → sin falso "resuelto"+rollback).
      const newPrice = ('price' in r ? r.price : null);
      if (newPrice) mutatePrices({ kind: 'add', price: newPrice as unknown as Price });
      const resolvedIds = ('resolvedItemIds' in r ? r.resolvedItemIds : []) ?? [];
      onSaved?.(resolvedIds);
      onDone();
    })();
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        {lockedSupplierId
          ? <>Agregar formato / precio · <span className="text-gray-700 normal-case tracking-normal">{lockedSupplierName ?? 'proveedor'}</span></>
          : 'Agregar proveedor (con su primer formato/precio)'}
        {itemUnitSymbol && (
          <span className="ml-2 text-gray-500 normal-case tracking-normal font-normal">
            · unidad base del ítem: <span className="font-mono font-medium text-gray-700">{itemUnitSymbol}</span>
          </span>
        )}
      </p>
      {!lockedSupplierId && suppliers.length === 0 && (
        <p className="mb-2 text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
          No hay proveedores. Cerrá este panel, abrí &quot;Proveedores&quot; y creá uno primero.
        </p>
      )}
      <form onSubmit={onSubmit}>
        <input type="hidden" name="catalog_item_id" value={itemId} />
        {requestItemId && (
          <input type="hidden" name="request_item_id" value={requestItemId} />
        )}
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          {lockedSupplierId ? (
            <input type="hidden" name="supplier_id" value={lockedSupplierId} />
          ) : (
            <div className="col-span-2">
              <label className="block text-[10px] text-gray-500 mb-1">Proveedor *</label>
              <select name="supplier_id" className={SEL} defaultValue="" required>
                <option value="">— Elegí proveedor —</option>
                {suppliers.filter((s) => s.active).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className={lockedSupplierId ? 'col-span-2' : ''}>
            <label className="block text-[10px] text-gray-500 mb-1">Marca</label>
            {lockedBrand && !variantOn ? (
              // Marca pedida por OT — readonly. Si variantEligible, debajo se
              // muestra el toggle para asignar variante.
              <>
                <input type="hidden" name="brand" value={lockedBrand} />
                <input
                  value={lockedBrand}
                  readOnly
                  title="Marca fijada por Oficina Técnica"
                  className={`${IN} bg-gray-100 text-gray-500 cursor-not-allowed`}
                />
              </>
            ) : variantEligible && variantOn ? (
              // Variante: input habilitado, vacío y requerido. La marca pedida
              // original viaja al server vía el flag `variant` (no como hidden).
              <input
                name="brand"
                maxLength={100}
                placeholder="Otra marca (variante)"
                required
                className={`${IN} border-violet-300 focus:border-violet-500`}
                autoFocus
              />
            ) : (
              <input name="brand" maxLength={100} placeholder="Opcional" className={IN} />
            )}
            {variantEligible && (
              <label className="mt-1 flex items-center gap-1.5 text-[10px] text-violet-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={variantOn}
                  onChange={(e) => setVariantOn(e.target.checked)}
                  className="accent-violet-600"
                />
                Asignar variante (otra marca)
              </label>
            )}
            {variantEligible && variantOn && (
              <p className="mt-1 text-[9px] text-violet-700">
                Cierra el pedido con esta marca y la propaga a los ítems hermanos
                de la revisión que pedían <span className="font-medium">{lockedBrand}</span>.
              </p>
            )}
            <input type="hidden" name="variant" value={variantEligible && variantOn ? 'true' : 'false'} />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Moneda</label>
            <select
              name="currency"
              className={SEL}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio informado *</label>
            <input
              name="unit_price"
              type="number"
              step="0.01"
              min="0"
              required
              placeholder="0,00"
              className={IN}
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Desc. %</label>
            <input
              name="discount_pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className={IN}
              value={discPct}
              onChange={(e) => setDiscPct(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio neto</label>
            <div className="w-full rounded border border-gray-200 bg-gray-50 px-2 py-1.5 text-xs font-mono text-gray-700">
              {unitPrice ? fmtPrice(netPrice, currency) : '—'}
            </div>
          </div>
        </div>

        {/* Bloque cotización USD — solo visible cuando la moneda es USD */}
        {currency === 'USD' && (
          <div className="mt-2 mb-2 flex gap-3 items-end rounded border border-amber-200 bg-amber-50/60 p-2">
            <div className="w-36">
              <label className="block text-[10px] text-gray-600 mb-1 font-medium">
                Cotización USD * <span className="text-gray-400 font-normal">(ARS por USD)</span>
              </label>
              <input
                name="usd_rate"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="Ej: 1450"
                className={IN}
                value={usdRate}
                onChange={(e) => setUsdRate(e.target.value)}
              />
              {usdRateInfo.available && usdRateInfo.rate && (
                <button
                  type="button"
                  onClick={() => setUsdRate(String(usdRateInfo.rate))}
                  className="mt-1 text-[10px] text-amber-700 underline hover:text-amber-900"
                >
                  Usar oficial: {usdRateInfo.rate}
                </button>
              )}
            </div>
            <div className="flex-1">
              <p className="text-[10px] text-gray-500 mb-1">Equivalente ARS (precio neto)</p>
              <div className="w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-xs font-mono font-medium text-amber-800">
                {arsEquiv !== null && unitPrice ? fmtPrice(arsEquiv, 'ARS') : '—'}
              </div>
              {usdRateInfo.available && (
                <p className="mt-1 text-[9px] text-gray-400">
                  Oficial vigente: {usdRateInfo.source}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Fecha *</label>
            <input
              name="price_date"
              type="date"
              defaultValue={today}
              required
              className={IN}
            />
          </div>

          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Observación</label>
            <input name="notes" maxLength={300} placeholder="Opcional" className={IN} />
          </div>
        </div>

        {/* V2.1 — variante / formato de venta del proveedor (opcional).
            El formato se elige desde Catálogo (catalog_units), no texto libre.
            Si la unidad que querés no existe, hay que crearla primero en Catálogo. */}
        <div className="mt-2 mb-1 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4 rounded border border-gray-100 bg-gray-50/40 px-2 py-2">
          <div className="col-span-full text-[10px] text-gray-600">
            ¿El proveedor vende en pack/rollo/caja? <span className="text-gray-400 italic">(opcional)</span>
            {itemUnitSymbol && (
              <span className="text-gray-400">
                {' '}— si vende por {itemUnitSymbol} suelto, dejá &ldquo;Por unidad base&rdquo;.
              </span>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Formato de venta</label>
            <select name="pack_unit_id" defaultValue={defaultPackUnitId ?? ''} className={SEL}>
              <option value="">— Por unidad base —</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            <p className="mt-0.5 text-[9px] text-gray-400">
              Desde catálogo. Si falta, crearla en Catálogo.
            </p>
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">
              ¿Cuántos <span className="font-mono text-gray-700">{itemUnitSymbol ?? 'u base'}</span> trae cada pack?
            </label>
            <input
              name="pack_quantity" type="number" step="0.01" min="0.01"
              placeholder="ej: 100"
              className={IN}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2 flex items-center gap-2 pt-1">
            <button type="submit" disabled={saving} className={BTN}>
              {saving ? 'Guardando…' : 'Guardar precio'}
            </button>
            <button type="button" onClick={onDone} className={BTN_S}>
              Cancelar
            </button>
          </div>
        </div>
        {error && <p className="mt-1.5 text-[10px] text-red-600">{error}</p>}
      </form>
    </div>
  );
}

// ── RequestsSection ──────────────────────────────────────────────────────────
// Listado de solicitudes OT → Compras A como burbujas/tarjetas por proyecto/
// revisión. Al abrir una tarjeta, se ven sus items con la observación de OT
// y un botón "Cargar precio oficial" inline (PriceAddForm). Al guardar, el
// trigger DB cierra el item; el rollup de la cabecera lo hace addSupplierPrice.
//
// Filtros: por defecto mostramos abiertas + en progreso. Resueltas quedan
// visibles con badge para auditoría rápida.
// §5 — la madurez del precio de un request_item (oficial/manual_ot/proyectado/
// sugerido/sin_precio) se rotula y colorea desde el catálogo canónico
// (maturityLabel + MATURITY_TONE/TONE_BADGE_CLASS). Antes un mapa local mostraba
// "Oficial" en vez del canónico "Actualizado". PriceRequestItemSource ≡ PriceMaturity.

// ── Fase 2.C — Composiciones ────────────────────────────────────────────────
// SVG inline (tabler ti-stack-2), mismo patrón "sin lib de íconos".
function Stack2Icon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}


// R6: extraído del cuerpo de RequestsSection (antes se recreaba en cada render).
function FilterBar({ filter, setFilter }: {
  filter: 'active' | 'all';
  setFilter: (f: 'active' | 'all') => void;
}) {
  return (
    <div className="flex items-center gap-1.5">
      <p className="text-[10px] text-gray-400">Filtro:</p>
      {(['active', 'all'] as const).map((f) => (
        <button key={f} onClick={() => setFilter(f)}
          className={`text-[10px] px-2 py-0.5 rounded border ${
            filter === f
              ? 'bg-gray-900 text-white border-gray-900'
              : 'bg-white text-gray-600 border-gray-200 hover:bg-gray-50'
          }`}>
          {f === 'active' ? 'Activas' : 'Todas'}
        </button>
      ))}
    </div>
  );
}

function RequestsSection({
  requests, compositionRequests, compositeRequestMeta,
  requestItems, projects, revisions, suppliers, usdRateInfo,
  units, items, prices, compositeTrees,
}: {
  requests: RequestRow[];
  // Fase 2.G (B1) — avisos de actualización de compuestos (request_type='composition').
  compositionRequests: RequestRow[];
  compositeRequestMeta: Record<string, { designation: string; recipeName: string }>;
  requestItems: RequestItemRow[];
  projects: ProjectRow[];
  revisions: RevisionRow[];
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  // V2.1 — para form de "Cargar oficial" desde solicitud (select de unidad)
  // y diff visual contra original (catalog_item + supplier_price derivados).
  units: Unit[];
  items: Item[];
  prices: Price[];
  compositeTrees: CompositeTree[];
}) {
  const [openId, setOpenId] = useState<string | null>(null);
  const [filter, setFilter] = useState<'active' | 'all'>('active');
  // Fase 2.J (T4) — solicitudes ocultadas optimistamente al cancelar (se vuelven
  // a mostrar si la escritura falla). Espejo inmediato sin esperar el refresh.
  const [hiddenReqIds, setHiddenReqIds] = useState<Set<string>>(new Set());
  const hideReq   = (id: string) => setHiddenReqIds((s) => new Set(s).add(id));
  const unhideReq = (id: string) => setHiddenReqIds((s) => { const n = new Set(s); n.delete(id); return n; });

  // Fase 2.J (regresión) — items en estado local para reflejar la resolución al
  // INSTANTE (optimistic) al cargar un precio, sin recargar toda la página. Se
  // resincroniza con las props cuando el server revalida/navegás.
  const [itemsState, setItemsState] = useState<RequestItemRow[]>(requestItems);
  useEffect(() => { setItemsState(requestItems); }, [requestItems]);
  // Fase 2.J (fix espejo) — marcar resuelto EXACTAMENTE los price_request_items
  // que el trigger 029 resolvió (ids que devuelve addSupplierPrice). Antes se
  // marcaba por catalog_item_id (de más): si la marca/unidad no matcheaba, el
  // trigger no resolvía y el resync de props revertía → falso "resuelto"+rollback.
  const markResolved = (resolvedItemIds: string[]) => {
    if (resolvedItemIds.length === 0) return;
    const idSet = new Set(resolvedItemIds);
    setItemsState((items) => items.map((it) =>
      idSet.has(it.id) ? { ...it, status: 'resolved' as PriceRequestItemStatus } : it,
    ));
  };

  const projectMap  = useMemo(() => Object.fromEntries(projects.map((p)  => [p.id, p])), [projects]);
  const revisionMap = useMemo(() => Object.fromEntries(revisions.map((r) => [r.id, r])), [revisions]);

  // index items por request (desde el estado local)
  const itemsByReq: Record<string, RequestItemRow[]> = {};
  for (const it of itemsState) (itemsByReq[it.request_id] ??= []).push(it);

  const visibleRequests = requests.filter((r) =>
    !hiddenReqIds.has(r.id) && (filter === 'all' ? true : (r.status === 'open' || r.status === 'in_progress')),
  );
  // Fase 2.G (B1) — avisos de composición visibles según el mismo filtro.
  // Ordenados por fecha desc (no se agrupan por proyecto: no tienen).
  const visibleComposition = compositionRequests
    .filter((r) => !hiddenReqIds.has(r.id) && (filter === 'all' ? true : (r.status === 'open' || r.status === 'in_progress')))
    .sort((a, b) => b.created_at.localeCompare(a.created_at));

  // Agrupar por proyecto + revisión, ordenados por solicitud más reciente
  type ReqGroup = { key: string; projectId: string; revisionId: string | null; reqs: RequestRow[]; latestAt: string };
  const groups: ReqGroup[] = [];
  const groupIndex: Record<string, number> = {};
  for (const req of visibleRequests) {
    const k = `${req.project_id}|${req.revision_id ?? ''}`;
    if (k in groupIndex) {
      const g = groups[groupIndex[k]];
      g.reqs.push(req);
      if (req.created_at > g.latestAt) g.latestAt = req.created_at;
    } else {
      groupIndex[k] = groups.length;
      // RequestsSection sólo recibe solicitudes de revisión (project_id no-null).
      groups.push({ key: k, projectId: req.project_id ?? '', revisionId: req.revision_id, reqs: [req], latestAt: req.created_at });
    }
  }
  groups.sort((a, b) => b.latestAt.localeCompare(a.latestAt));

  if (groups.length === 0 && visibleComposition.length === 0) {
    return (
      <div className="p-6 max-w-4xl mx-auto">
        <div className="flex items-center gap-2 mb-4"><FilterBar filter={filter} setFilter={setFilter} /></div>
        <div className="rounded-lg border border-dashed border-gray-200 bg-white py-12 text-center">
          <p className="text-sm font-medium text-gray-700">Sin solicitudes</p>
          <p className="mt-1 text-xs text-gray-400 max-w-md mx-auto">
            Cuando Oficina Técnica seleccione ítems para revisar precios o avise una
            actualización de composición, aparecerán acá.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="p-4 max-w-5xl mx-auto space-y-5">
      <div className="flex items-center justify-between">
        <p className="text-xs text-gray-600">
          {visibleRequests.length} de revisión
          {' · '}{visibleComposition.length} de compuestos
        </p>
        <FilterBar filter={filter} setFilter={setFilter} />
      </div>

      {/* Fase 2.G (B1) — avisos de actualización de compuestos. Diferenciados
          visualmente (azul + ícono Stack2) de las cotizaciones de revisión. */}
      {visibleComposition.length > 0 && (
        <div className="space-y-2">
          <div className="flex items-center gap-2 border-b border-blue-100 pb-1.5">
            <span className="text-blue-600"><Stack2Mini className="w-4 h-4" /></span>
            <p className="text-xs font-semibold text-blue-800">Compuestos · actualización de composiciones</p>
            <span className="text-[10px] text-gray-400 ml-auto whitespace-nowrap">
              {visibleComposition.length} aviso{visibleComposition.length !== 1 ? 's' : ''}
            </span>
          </div>
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3" data-testid="composition-requests">
            {visibleComposition.map((req) => {
              const reqItems       = itemsByReq[req.id] ?? [];
              const openItems      = reqItems.filter((i) => i.status === 'open').length;
              const resolvedItems  = reqItems.filter((i) => i.status === 'resolved').length;
              const cancelledItems = reqItems.filter((i) => i.status === 'cancelled').length;
              const isOpenCard = openId === req.id;
              const isCompleted = openItems === 0 && (resolvedItems > 0 || cancelledItems > 0);
              const meta = req.recipe_id ? compositeRequestMeta[req.recipe_id] : undefined;
              return (
                <div
                  key={req.id}
                  data-testid="composition-request-card"
                  className={`rounded-lg border bg-blue-50/20 overflow-hidden transition-shadow ${
                    isOpenCard ? 'border-blue-300 shadow-md md:col-span-2' : 'border-blue-200 hover:shadow-sm'
                  }`}
                >
                  <button
                    type="button"
                    data-testid="request-card-toggle"
                    onClick={() => setOpenId((cur) => (cur === req.id ? null : req.id))}
                    className="w-full text-left px-4 py-3 hover:bg-blue-50/40 transition-colors"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <span className="inline-flex items-center gap-1.5 min-w-0">
                        <span className="text-blue-600 shrink-0"><Stack2Mini /></span>
                        <span className="text-xs font-medium text-gray-800 truncate">
                          {meta?.designation ?? 'Compuesto'}
                        </span>
                      </span>
                      <span className={`shrink-0 text-[10px] border rounded px-1.5 py-0.5 font-medium ${STATUS_REQ_STYLE[req.status]}`}>
                        {STATUS_REQ_LABEL[req.status]}
                      </span>
                    </div>
                    <p className="mt-0.5 text-[10px] text-gray-500">
                      Composición {meta?.recipeName ?? '—'} · {fmtDate(req.created_at.slice(0, 10))}
                    </p>
                    <div className="flex items-center gap-3 mt-1.5 text-[11px]">
                      <span className="text-gray-600">
                        {reqItems.length} componente{reqItems.length !== 1 ? 's' : ''}
                      </span>
                      {openItems > 0 && (
                        <span className="text-amber-700">{openItems} sin precio</span>
                      )}
                      {resolvedItems > 0 && (
                        <span className="text-emerald-700">{resolvedItems} resuelto{resolvedItems !== 1 ? 's' : ''}</span>
                      )}
                      {cancelledItems > 0 && (
                        <span className="text-gray-500">{cancelledItems} dado{cancelledItems !== 1 ? 's' : ''} de baja</span>
                      )}
                    </div>
                    {isCompleted && (
                      <p className="mt-1.5 text-[10px] text-emerald-700">✓ Componentes resueltos</p>
                    )}
                    {req.note && (
                      <p className="mt-1.5 text-[11px] text-gray-500 italic line-clamp-2">&ldquo;{req.note}&rdquo;</p>
                    )}
                  </button>
                  {isOpenCard && (
                    <RequestDetail
                      request={req}
                      items={reqItems}
                      suppliers={suppliers}
                      usdRateInfo={usdRateInfo}
                      units={units}
                      catalogItems={items}
                      allPrices={prices}
                      compositeTrees={compositeTrees}
                      onHide={hideReq}
                      onUnhide={unhideReq}
                      onItemResolved={markResolved}
                    />
                  )}
                </div>
              );
            })}
          </div>
        </div>
      )}

      {groups.map((g) => {
        const proj = projectMap[g.projectId];
        const rev  = g.revisionId ? revisionMap[g.revisionId] : null;
        return (
          <div key={g.key} className="space-y-2">
            {/* Cabecera del grupo */}
            <div className="flex items-center gap-2 border-b border-gray-100 pb-1.5">
              <p className="text-xs font-semibold text-gray-800 truncate">
                {proj?.name ?? '—'}
              </p>
              {rev && (
                <>
                  <span className="text-gray-300">·</span>
                  <span className="text-[10px] text-gray-500 whitespace-nowrap">
                    Rev.{String(rev.revision_number).padStart(2, '0')}
                    {rev.name ? ` · ${rev.name}` : ''}
                  </span>
                </>
              )}
              <span className="text-[10px] text-gray-400 ml-auto whitespace-nowrap">
                {g.reqs.length} lote{g.reqs.length !== 1 ? 's' : ''}
              </span>
            </div>

            {/* Tarjetas del grupo */}
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {g.reqs.map((req) => {
                const reqItems       = itemsByReq[req.id] ?? [];
                const openItems      = reqItems.filter((i) => i.status === 'open').length;
                const resolvedItems  = reqItems.filter((i) => i.status === 'resolved').length;
                const cancelledItems = reqItems.filter((i) => i.status === 'cancelled').length;
                const totalImpact    = reqItems.reduce(
                  (acc, i) => acc + (Number(i.estimated_impact_ars) || 0), 0,
                );
                const isOpenCard = openId === req.id;
                // V1.2.2 — el lote está "completado" cuando no quedan ítems abiertos.
                // Se conserva en histórico (no se borra ni se oculta sin opción de ver).
                const isCompleted = openItems === 0 && (resolvedItems > 0 || cancelledItems > 0);
                return (
                  <div
                    key={req.id}
                    className={`rounded-lg border bg-white overflow-hidden transition-shadow ${
                      isOpenCard ? 'border-indigo-300 shadow-md md:col-span-2' : 'border-gray-200 hover:shadow-sm'
                    }`}
                  >
                    <button
                      type="button"
                      data-testid="request-card-toggle"
                      onClick={() => setOpenId((cur) => (cur === req.id ? null : req.id))}
                      className="w-full text-left px-4 py-3 hover:bg-gray-50/40 transition-colors"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <p className="text-[10px] text-gray-500">
                          {fmtDate(req.created_at.slice(0, 10))}
                          {req.target_date && (
                            <span className="ml-2 text-amber-600">
                              · necesario para {fmtDate(req.target_date)}
                            </span>
                          )}
                        </p>
                        <span className={`shrink-0 text-[10px] border rounded px-1.5 py-0.5 font-medium ${STATUS_REQ_STYLE[req.status]}`}>
                          {STATUS_REQ_LABEL[req.status]}
                        </span>
                      </div>
                      <div className="flex items-center gap-3 mt-1.5 text-[11px]">
                        <span className="text-gray-600">
                          {reqItems.length} ítem{reqItems.length !== 1 ? 's' : ''}
                        </span>
                        {openItems > 0 && (
                          <span className="text-amber-700">{openItems} abierto{openItems !== 1 ? 's' : ''}</span>
                        )}
                        {resolvedItems > 0 && (
                          <span className="text-emerald-700">{resolvedItems} resuelto{resolvedItems !== 1 ? 's' : ''}</span>
                        )}
                        {cancelledItems > 0 && (
                          <span className="text-gray-500">{cancelledItems} sin precio</span>
                        )}
                        {totalImpact > 0 && (
                          <span className="ml-auto font-mono text-gray-700">
                            Impacto ≈ {fmtPrice(totalImpact)}
                          </span>
                        )}
                      </div>
                      {isCompleted && (
                        <p className="mt-1.5 text-[10px] text-emerald-700">
                          ✓ Lote completado
                        </p>
                      )}
                      {req.note && (
                        <p className="mt-1.5 text-[11px] text-gray-500 italic line-clamp-2">
                          &ldquo;{req.note}&rdquo;
                        </p>
                      )}
                    </button>

                    {isOpenCard && (
                      <RequestDetail
                        request={req}
                        items={reqItems}
                        suppliers={suppliers}
                        usdRateInfo={usdRateInfo}
                        units={units}
                        catalogItems={items}
                        allPrices={prices}
                        compositeTrees={compositeTrees}
                        onHide={hideReq}
                        onUnhide={unhideReq}
                        onItemResolved={markResolved}
                      />
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// ── Fase 2.D.3 — árbol jerárquico de un compuesto en el globo de revisión ─────
function Stack2Mini({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}

function collectLeaves(nodes: CompositeTreeNode[]): CompositeTreeNode[] {
  const out: CompositeTreeNode[] = [];
  for (const n of nodes) {
    if (n.kind === 'composite') out.push(...collectLeaves(n.children ?? []));
    else out.push(n);
  }
  return out;
}

// §5 — madurez de precio CANÓNICA de un nodo del árbol de Solicitudes. Es el
// ÚNICO eje de "estado del ítem": NO es el avance de la solicitud (pendiente/
// resuelto), que vive en las acciones (Cargar/Re-cotizar) y en el avance global.
// Hoja: oficial si tiene precio oficial vigente; si no, la fuente que capturó OT
// (current_source) o sin_precio. Compuesto: estado canónico de 3 valores vía
// treeNodeState (todas oficiales → Actualizado · todas sin precio → Sin precio ·
// cualquier otra mezcla → Incompleto).
function treeLeafMaturity(node: CompositeTreeNode, items: RequestItemRow[]): PriceMaturity {
  if (node.isOfficial) return 'oficial';
  const live = items.find((it) => it.catalog_item_id === node.catalogItemId && !it.superseded_at && !it.cancelled_at);
  const sup  = items.find((it) => it.catalog_item_id === node.catalogItemId && it.superseded_at);
  return live?.current_source ?? sup?.current_source ?? 'sin_precio';
}
// §5 — estado canónico de 3 valores del sub-compuesto, derivado de la madurez de
// sus hojas (fuente única: compositeState en lib/priceMaturity).
function treeNodeState(node: CompositeTreeNode, items: RequestItemRow[]): CompositeState {
  const leaves = node.kind === 'composite' ? collectLeaves(node.children ?? []) : [node];
  return compositeState(leaves.map((l) => treeLeafMaturity(l, items)));
}

function CompositeRequestCard({
  tree, items, suppliers, usdRateInfo, units, catalogItems,
}: {
  tree: CompositeTree;
  items: RequestItemRow[];
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  units: Unit[];
  catalogItems: Item[];
}) {
  const [openLeaf, setOpenLeaf] = useState<string | null>(null);

  // Madurez del compuesto = estado de sus hojas.
  const leaves = collectLeaves(tree.nodes);
  const officialCount = leaves.filter((l) => l.isOfficial).length;
  const total = leaves.length;
  const allOfficial = total > 0 && officialCount === total;
  // B (2.D.3) — OT modificó la composición después de enviar: hay items
  // superseded/cancelled con motivo. Avisar a Compras.
  const modifiedByOt = items.some((it) => it.superseded_at || it.cancelled_at || it.change_reason);
  // B (2.D.4) — motivos distintos de la modificación. Para anidados, el motivo
  // indica QUÉ compuesto se editó y dentro de cuál vive ("anidado en …").
  const otReasons = Array.from(new Set(
    items.map((it) => it.change_reason?.trim()).filter((r): r is string => !!r),
  ));

  return (
    <div className="rounded-md border border-blue-200 bg-blue-50/20 overflow-hidden" data-testid="composite-tree-card">
      <div className="flex items-center gap-2 px-3 py-2 bg-blue-50/60 border-b border-blue-100">
        <span className="text-blue-600"><Stack2Mini className="w-4 h-4" /></span>
        <span className="text-xs font-medium text-gray-800">{tree.designation}</span>
        <span className="text-[10px] text-gray-500">· compuesto</span>
        <span className={`ml-auto text-[10px] border rounded px-1.5 py-0.5 font-medium ${
          allOfficial
            ? 'bg-emerald-50 text-emerald-700 border-emerald-200'
            : 'bg-amber-50 text-amber-700 border-amber-200'
        }`}>
          {allOfficial ? 'Componentes oficiales' : `Pendiente ${officialCount}/${total}`}
        </span>
      </div>
      {modifiedByOt && (
        <div className="px-3 py-1.5 bg-amber-50 border-b border-amber-100 text-[10px] text-amber-800" data-testid="composition-modified-banner">
          <p>⚠ Composición modificada por OT — algunos componentes ya no aplican (tachados) o se reemplazaron.</p>
          {otReasons.map((r) => (
            <p key={r} className="mt-0.5 italic text-amber-700">↳ {r}</p>
          ))}
        </div>
      )}
      <div className="p-2 space-y-0.5">
        {tree.nodes.map((node, idx) => (
          <CompositeTreeNodeRow
            key={cascadeNodeKey(null, idx, node.catalogItemId)}
            pathKey={cascadeNodeKey(null, idx, node.catalogItemId)}
            node={node}
            budgetItemId={tree.budgetItemId}
            depth={0}
            path={[tree.designation]}
            items={items}
            suppliers={suppliers}
            usdRateInfo={usdRateInfo}
            units={units}
            catalogItems={catalogItems}
            openLeaf={openLeaf}
            setOpenLeaf={setOpenLeaf}
          />
        ))}
      </div>
    </div>
  );
}

function CompositeTreeNodeRow({
  node, budgetItemId, depth, path, pathKey, items, suppliers, usdRateInfo, units, catalogItems,
  openLeaf, setOpenLeaf,
}: {
  node: CompositeTreeNode;
  budgetItemId: string;
  depth: number;
  path: string[];
  // Misma key compuesta que la cascada del catálogo (vía cascadeNodeKey): evita
  // colisión cuando el mismo catalog_item aparece repetido en varias ramas.
  pathKey: string;
  items: RequestItemRow[];
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  units: Unit[];
  catalogItems: Item[];
  openLeaf: string | null;
  setOpenLeaf: (v: string | null) => void;
}) {
  const indent = { marginLeft: depth * 24 } as const;

  if (node.kind === 'composite') {
    return (
      <div>
        <div
          style={indent}
          className="flex items-center gap-1.5 py-1 border-l-2 border-blue-100 pl-2"
        >
          <span className="text-blue-600"><Stack2Mini /></span>
          <span className="text-[11px] font-medium text-gray-700">{node.designation}</span>
          <span className="text-[9px] text-gray-400">· {node.quantity}×</span>
          {(() => {
            const cs = treeNodeState(node, items);
            return (
              <span className={`text-[9px] border rounded px-1.5 py-0.5 ${TONE_BADGE_CLASS[compositeTone(cs)]}`}>
                {compositeLabel(cs)}
              </span>
            );
          })()}
        </div>
        {(node.children ?? []).map((child, idx) => (
          <CompositeTreeNodeRow
            key={cascadeNodeKey(pathKey, idx, child.catalogItemId)}
            pathKey={cascadeNodeKey(pathKey, idx, child.catalogItemId)}
            node={child}
            budgetItemId={budgetItemId}
            depth={depth + 1}
            path={[...path, node.designation]}
            items={items}
            suppliers={suppliers}
            usdRateInfo={usdRateInfo}
            units={units}
            catalogItems={catalogItems}
            openLeaf={openLeaf}
            setOpenLeaf={setOpenLeaf}
          />
        ))}
      </div>
    );
  }

  // Hoja simple. Resolver request_item vivo (no superseded/cancelled) por catálogo.
  const reqItem = items.find(
    (it) => it.catalog_item_id === node.catalogItemId && !it.superseded_at && !it.cancelled_at,
  );
  const leafKey = `${budgetItemId}|${node.catalogItemId}`;
  const formOpen = openLeaf === leafKey;

  const baseUnitId = catalogItems.find((ci) => ci.id === node.catalogItemId)?.unit_id ?? null;
  const baseUnitSymbol = baseUnitId ? (units.find((u) => u.id === baseUnitId)?.symbol ?? null) : null;

  // Re-cotizar: hoja ya oficial pero Compras quiere actualizar (sin request_item).
  const canReQuote = node.isOfficial && !reqItem;
  // Cargar: hoja pendiente con request_item abierto.
  const canLoad = !!reqItem && reqItem.status === 'open';

  // Estado del ítem = madurez de precio canónica (eje único). El avance de la
  // solicitud (pendiente/resuelto) NO va como etiqueta de estado: vive en las
  // acciones de abajo (Cargar oficial / Re-cotizar) y en el avance global.
  const leafMat = treeLeafMaturity(node, items);

  return (
    <div data-testid="composite-leaf" data-leaf-official={node.isOfficial ? '1' : '0'}>
      <div
        style={indent}
        className="flex items-center gap-2 py-1 border-l-2 border-gray-100 pl-2"
      >
        <span className="flex-1 text-[11px] text-gray-800 truncate">
          {node.designation}
          <span className="ml-1 text-[9px] text-gray-400">{node.quantity}×</span>
        </span>
        <span
          data-testid={node.isOfficial ? 'leaf-already-official' : undefined}
          className={`text-[9px] border rounded px-1.5 py-0.5 ${TONE_BADGE_CLASS[maturityTone(leafMat)]}`}
        >
          {maturityLabel(leafMat)}
        </span>
        {(canLoad || canReQuote) && (
          <button
            onClick={() => setOpenLeaf(formOpen ? null : leafKey)}
            className={`rounded px-2 py-0.5 text-[10px] font-medium text-white transition-colors ${
              canReQuote ? 'bg-gray-500 hover:bg-gray-600' : 'bg-emerald-600 hover:bg-emerald-700'
            }`}
          >
            {formOpen ? 'Cerrar' : canReQuote ? 'Re-cotizar' : 'Cargar oficial'}
          </button>
        )}
      </div>
      {formOpen && (
        <div style={{ marginLeft: (depth + 1) * 24 }} className="my-1 rounded bg-emerald-50/30 border border-emerald-100 p-2">
          {depth >= 2 && (
            <p className="text-[9px] text-gray-400 mb-1">{[...path, node.designation].join(' › ')}</p>
          )}
          <PriceAddForm
            itemId={node.catalogItemId}
            requestItemId={reqItem?.id}
            suppliers={suppliers}
            usdRateInfo={usdRateInfo}
            itemUnitSymbol={baseUnitSymbol}
            units={units}
            // 2.K — Componente de receta con marca fija viaja como brand_snapshot
            // del request_item (collectLeafPendingComponents). Bloqueo visual SÍ;
            // variante NO (la marca fija de un componente vive en catálogo, no se
            // reasigna por pedido — para cambiarla hay que editar la receta).
            lockedBrand={reqItem?.brand_snapshot?.trim() || undefined}
            allowVariant={false}
            onDone={() => setOpenLeaf(null)}
          />
        </div>
      )}
    </div>
  );
}

function RequestDetail({
  request, items, suppliers, usdRateInfo,
  units, catalogItems, allPrices, compositeTrees, onHide, onUnhide, onItemResolved,
}: {
  request: RequestRow;
  items: RequestItemRow[];
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  // V2.1 — para selector de unidad en PriceAddForm y diff visual de derivadas.
  units: Unit[];
  catalogItems: Item[];
  allPrices: Price[];
  compositeTrees: CompositeTree[];
  // Fase 2.J (T4) — ocultar la solicitud al instante al cancelarla (optimista);
  // si la escritura falla, se vuelve a mostrar.
  onHide?: (id: string) => void;
  onUnhide?: (id: string) => void;
  // Fase 2.J (fix espejo) — marcar resuelto al instante los price_request_items
  // que el trigger resolvió (ids exactos), sin recargar la página.
  onItemResolved?: (resolvedItemIds: string[]) => void;
}) {
  // Fase 2.D.3 — particionar: request_items de componentes de un compuesto
  // (budget_item_id = un budget_item compuesto) se renderizan en el ÁRBOL
  // jerárquico; el resto (ítems simples) en la tabla plana de siempre.
  //
  // Mig 047 — receta pedida congelada: cada request_item de compuesto se
  // asocia al tree por (budget_item_id, recipe_id_snapshot ?? recipeId del
  // tree). Un mismo compuesto con dos solicitudes de recetas distintas =
  // dos trees distintos, request_items partidos por su snapshot.
  const compositeBiIds = new Set(compositeTrees.map((t) => t.budgetItemId));
  // Helper: el request_item "pertenece" al tree si comparten budget_item_id y
  // la receta congelada (o null = legacy, en cuyo caso el tree vivo lo absorbe).
  const itemBelongsToTree = (
    it: RequestItemRow,
    t: CompositeTree,
  ): boolean => {
    if (it.budget_item_id !== t.budgetItemId) return false;
    const snap = it.recipe_id_snapshot ?? null;
    if (!snap) return true;             // legacy → cae al único tree del bi
    return snap === t.recipeId;          // snapshot → debe matchear la receta del tree
  };
  // Árboles que efectivamente tienen request_items vivos en ESTA solicitud.
  const treesInRequest = compositeTrees.filter((t) =>
    items.some((it) => itemBelongsToTree(it, t)),
  );
  const flatItems = items.filter(
    (it) => !(it.budget_item_id && compositeBiIds.has(it.budget_item_id)),
  );
  // V2.1 — lookups para detectar campos modificados por OT cuando el ítem
  // es una variante derivada (derived_from_*). Memoizados localmente.
  const catalogItemMap: Record<string, Item> = {};
  for (const ci of catalogItems) catalogItemMap[ci.id] = ci;
  const priceMap: Record<string, Price> = {};
  for (const p of allPrices) priceMap[p.id] = p;
  const unitSymById: Record<string, string> = {};
  for (const u of units) unitSymById[u.id] = u.symbol;
  function computeArs(p: Price | undefined): number | null {
    if (!p || p.net_price == null) return null;
    if (p.currency === 'USD' && p.usd_rate) return Number(p.net_price) * Number(p.usd_rate);
    return Number(p.net_price);
  }

  // V2.4 — Consolidación de request_items por identidad efectiva. Si OT pidió
  // el mismo ítem (mismo catálogo efectivo + designación + unidad + marca +
  // source) en N tipologías, Compras ve UNA fila con ×N. Cargar oficial para
  // esa fila cierra todos los miembros via cascade del trigger DB.
  type CGroup = {
    key: string;
    representative: RequestItemRow;
    members: RequestItemRow[];
    openMembers: RequestItemRow[];
    impactSum: number;
  };
  function consolidateKey(it: RequestItemRow): string {
    const eff = it.catalog_item_id ?? it.derived_from_catalog_item_id ?? null;
    return [
      eff ?? `libre:${normalizeIdentity(it.designation_snapshot)}`,
      normalizeIdentity(it.designation_snapshot),
      normalizeIdentity(it.unit_symbol_snapshot),
      normalizeIdentity(it.brand_snapshot),
      it.current_source ?? 'sin_precio',
    ].join('|');
  }
  const groups: CGroup[] = (() => {
    const map = new Map<string, CGroup>();
    for (const it of flatItems) {
      const k = consolidateKey(it);
      if (!map.has(k)) {
        map.set(k, { key: k, representative: it, members: [], openMembers: [], impactSum: 0 });
      }
      const g = map.get(k)!;
      g.members.push(it);
      if (it.status === 'open') g.openMembers.push(it);
      g.impactSum += Number(it.estimated_impact_ars ?? 0);
    }
    return Array.from(map.values());
  })();

  // Resaltado violeta "Modificado por OT" = campos ACCIONABLES que OT cargó o
  // modificó a mano y que Compras debe conseguir/verificar: marca, unidad y precio.
  // El criterio de "campo manual" vive SÓLO acá (única fuente — §7).
  //
  // Dos señales que se SUMAN (OR); nunca pintan la fila entera:
  //   1) Delta sobre un oficial elegido (comportamiento existente, INTACTO): OT
  //      derivó de un oficial (derived_from_*) y el snapshot DIFIERE de él → se
  //      marca el campo cambiado. Si eligió rollo100 oficial y sólo tipeó marca,
  //      unidad/precio NO se marcan por esta vía.
  //   2) Carga manual de OT (current_source === 'manual_ot'): OT tipeó el precio a
  //      mano (con o sin oficial de base) → se marcan marca/unidad/precio con valor.
  //      Cubre el ítem 100% manual sobre un catalog_item normal (sin derivación),
  //      que antes no marcaba ningún campo.
  // Designación/categoría NO se pintan en el caso manual (para "todo el ítem es
  // manual" ya está el cartel "Manual OT"); designación sólo se marca como delta
  // sobre el oficial derivado.
  function diffsForGroup(g: CGroup): {
    designation: boolean; unit: boolean; brand: boolean; price: boolean;
  } {
    const rep = g.representative;
    const otManual = rep.current_source === 'manual_ot';
    const hasText = (s: string | null | undefined) => !!(s && s.trim() !== '');

    // Baseline del delta sobre oficial: sólo existe para variantes derivadas de un
    // oficial (derived_from_*). Para un catalog_item normal no hay baseline → el
    // resaltado lo decide la carga manual (otManual).
    const origItem = rep.derived_from_catalog_item_id
      ? catalogItemMap[rep.derived_from_catalog_item_id]
      : undefined;
    const origPrice = rep.derived_from_supplier_price_id
      ? priceMap[rep.derived_from_supplier_price_id]
      : undefined;

    // Unidad esperada del oficial: pack_unit_id del supplier_price elegido; si no,
    // la unidad base del catalog_item derivado.
    let origUnitSym: string | null = null;
    if (origPrice?.pack_unit_id) origUnitSym = unitSymById[origPrice.pack_unit_id] ?? null;
    else if (origItem?.unit_id)  origUnitSym = unitSymById[origItem.unit_id]       ?? null;

    const origBrand = origPrice?.brand ?? null;

    // Precio per-base del oficial elegido (net_price_ars / pack_qty), para el delta.
    let origPerBaseArs: number | null = null;
    if (origPrice) {
      const netArs = computeArs(origPrice);
      if (netArs !== null) {
        const pq = origPrice.pack_quantity ?? null;
        origPerBaseArs = pq && pq > 0 ? netArs / pq : netArs;
      }
    }

    // (1) Delta sobre oficial — intacto.
    const unitDelta  = !!origUnitSym && normalizeIdentity(rep.unit_symbol_snapshot) !== normalizeIdentity(origUnitSym);
    const brandDelta = origBrand !== null && normalizeIdentity(rep.brand_snapshot) !== normalizeIdentity(origBrand);
    const priceDelta = origPerBaseArs !== null && rep.current_price_ars != null
      && Math.abs(Number(rep.current_price_ars) - origPerBaseArs) > 0.01;

    return {
      // Designación: sólo delta sobre el oficial derivado (no se pinta en manual).
      designation: !!origItem && normalizeIdentity(rep.designation_snapshot) !== normalizeIdentity(origItem.designation),
      // Accionables: delta sobre oficial  ||  cargado a mano por OT (con valor).
      unit:  unitDelta  || (otManual && hasText(rep.unit_symbol_snapshot)),
      brand: brandDelta || (otManual && hasText(rep.brand_snapshot)),
      price: priceDelta || (otManual && rep.current_price_ars != null),
    };
  }

  // V2.4 — preseleccionar formato pedido y unidad base correcta en el form.
  function computeFormDefaults(rep: RequestItemRow): {
    baseUnitSymbol: string | null;
    defaultPackUnitId: string | null;
  } {
    const effId = rep.catalog_item_id ?? rep.derived_from_catalog_item_id ?? null;
    const effItem = effId ? catalogItemMap[effId] : undefined;
    const baseUnitId = effItem?.unit_id ?? null;
    const baseUnitSymbol = baseUnitId ? (unitSymById[baseUnitId] ?? null) : null;
    // Si snapshot.unit_symbol no es la unidad base, lo tratamos como formato
    // de venta pedido por OT → preseleccionar pack_unit_id matcheando.
    const snap = normalizeIdentity(rep.unit_symbol_snapshot);
    if (!snap || snap === normalizeIdentity(baseUnitSymbol)) {
      return { baseUnitSymbol, defaultPackUnitId: null };
    }
    const found = units.find((u) => normalizeIdentity(u.symbol) === snap);
    return { baseUnitSymbol, defaultPackUnitId: found?.id ?? null };
  }

  const [openItemForm, setOpenItemForm] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [err, setErr]    = useState<string | null>(null);

  // V1.2.2 — el botón cambia de "Cancelar" a "Cerrar" según haya trabajo hecho.
  //   · sin resueltos       → "Cancelar solicitud" (nada se cargó, OK cancelar)
  //   · con algún resuelto  → "Cerrar solicitud"   (precios cargados se mantienen,
  //                                                 ítems abiertos se marcan
  //                                                 "cerrado sin precio")
  // El action `cancelPriceRequest` NO hace rollback de supplier_prices ya cargados.
  const hasResolved   = items.some((it) => it.status === 'resolved');
  const openCount     = items.filter((it) => it.status === 'open').length;
  const closeLabel    = hasResolved ? 'Cerrar solicitud' : 'Cancelar solicitud';
  const closeConfirm  = hasResolved
    ? (openCount > 0
        ? `¿Cerrar la solicitud? Los ${openCount} ítem${openCount !== 1 ? 's' : ''} abierto${openCount !== 1 ? 's' : ''} quedará${openCount !== 1 ? 'n' : ''} como "cerrado sin precio". Los precios ya cargados se conservan.`
        : '¿Cerrar la solicitud? Los precios ya cargados se conservan.')
    : '¿Cancelar la solicitud completa? Se cerrarán todos los ítems sin cargar precio.';

  const { confirm, confirmModal } = useConfirmModal();
  async function handleCancelRequest() {
    if (!(await confirm({ title: closeLabel, message: closeConfirm, confirmLabel: closeLabel }))) return;
    setErr(null);
    // Fase 2.J (T4) — optimista: ocultar la solicitud al instante; la escritura
    // persiste en background; si falla, se vuelve a mostrar y se avisa.
    onHide?.(request.id);
    start(async () => {
      const r = await cancelPriceRequest(request.id);
      if (r.error) { onUnhide?.(request.id); setErr(r.error); }
    });
  }
  async function handleCancelGroup(g: CGroup) {
    if (g.openMembers.length === 0) return;
    const n = g.openMembers.length;
    const msg = n === 1
      ? '¿Cerrar este ítem sin precio oficial?'
      : `¿Cerrar ${n} ítems de este grupo sin precio oficial?`;
    if (!(await confirm({ title: 'Cerrar sin precio', message: msg, confirmLabel: 'Cerrar' }))) return;
    setErr(null);
    start(async () => {
      // T2/E4 — parcial + aviso: intentar TODOS los ítems; los que se cancelan
      // bien quedan cancelados (NO se revierten). Si alguno falla, NO abortar al
      // primer error: se recolectan y se avisa cuáles NO se cancelaron, para
      // reintentar sólo esos.
      const failed: string[] = [];
      for (const m of g.openMembers) {
        const r = await cancelPriceRequestItem(m.id);
        if (r.error) failed.push(m.designation_snapshot);
      }
      if (failed.length > 0) {
        setErr(
          `No se pudieron cancelar ${failed.length} de ${n} ítem${n !== 1 ? 's' : ''}: ` +
          `${failed.join(', ')}. Reintentá esos.`,
        );
      }
    });
  }

  return (
    <div className="border-t border-gray-100 bg-gray-50/40 px-4 py-3 space-y-3">
      {confirmModal}
      {err && (
        <p className="text-[10px] text-red-600 bg-red-50 border border-red-200 rounded px-2 py-1">
          {err}
        </p>
      )}

      {/* Fase 2.D.3 — compuestos: árbol jerárquico (cascada visible). */}
      {treesInRequest.map((tree) => (
        <CompositeRequestCard
          // Mig 047 — un mismo compuesto puede tener trees por receta distinta;
          // key incluye recipeId para evitar colisiones de key.
          key={`${tree.budgetItemId}::${tree.recipeId}`}
          tree={tree}
          // Items asociados a ESTE tree (snapshot match o legacy).
          items={items.filter((it) => itemBelongsToTree(it, tree))}
          suppliers={suppliers}
          usdRateInfo={usdRateInfo}
          units={units}
          catalogItems={catalogItems}
        />
      ))}

      {flatItems.length > 0 && (
      // Fase 2.H (B13) — overflow-x-auto (no overflow-hidden): la tabla ancha de
      // ítems (estado / cargar oficial) ya no se corta; scrollea si no entra.
      <div className="rounded-md border border-gray-200 overflow-x-auto bg-white">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 text-gray-500 text-left">
              <th className="px-3 py-2 font-medium">Designación</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Categoría · Familia</th>
              <th className="px-3 py-2 font-medium">Un.</th>
              <th className="px-3 py-2 font-medium">Marca</th>
              <th className="px-3 py-2 font-medium">Estado precio</th>
              <th
                className="px-3 py-2 font-medium whitespace-nowrap"
                title="Snapshot del precio que OT tenía al crear la solicitud. No se actualiza con el precio oficial resuelto."
              >
                Precio al pedir
              </th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Impacto ≈</th>
              <th className="px-3 py-2 font-medium">Observación OT</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {groups.map((g) => {
              // V2.4 — el "showForm" se keya por group.key.
              const showForm = openItemForm === g.key;
              const rep = g.representative;
              const itemSrc  = rep.current_source ?? 'sin_precio';
              const memberCount = g.members.length;
              const openCount   = g.openMembers.length;
              const resolvedCount = g.members.filter((m) => m.status === 'resolved').length;
              const cancelledCount = g.members.filter((m) => m.status === 'cancelled').length;
              // Estado agregado: any open → open; else any resolved → resolved; else cancelled.
              const isResolved  = openCount === 0 && resolvedCount > 0;
              const isCancelled = openCount === 0 && resolvedCount === 0 && cancelledCount > 0;
              const isOpen      = openCount > 0;
              // Effective catalog id: variantes derivadas usan derived_from.
              const effectiveCatalogId = rep.catalog_item_id ?? rep.derived_from_catalog_item_id;
              const canLoadPrice = !!effectiveCatalogId && isOpen;
              const diff = diffsForGroup(g);
              const modCls = 'bg-violet-50 text-violet-800 border-l-2 border-violet-400';
              const modTip = 'Modificado por OT';
              // Representative para abrir el form (primer open member).
              const openRep = g.openMembers[0] ?? rep;
              const formDefaults = computeFormDefaults(openRep);
              // ot_note: tomamos la del openRep o cualquier miembro con nota.
              const groupNote = g.members.find((m) => m.ot_note)?.ot_note ?? null;
              return (
                <Fragment key={g.key}>
                  <tr className={`hover:bg-gray-50/30 ${isResolved ? 'bg-emerald-50/20' : isCancelled ? 'opacity-50' : ''}`}>
                    <td
                      className={`px-3 py-2 text-gray-900 ${diff.designation ? modCls : ''}`}
                      title={diff.designation ? modTip : undefined}
                    >
                      {rep.designation_snapshot}
                      {memberCount > 1 && (
                        <span className="ml-1.5 text-[10px] text-gray-400">×{memberCount}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                      {rep.category_name_snapshot || '—'}
                      {rep.family_code_snapshot && (
                        <span className="text-gray-400"> · {rep.family_code_snapshot}</span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-2 font-mono whitespace-nowrap ${diff.unit ? modCls : 'text-gray-500'}`}
                      title={diff.unit ? modTip : undefined}
                    >
                      {rep.unit_symbol_snapshot || '—'}
                    </td>
                    <td
                      className={`px-3 py-2 whitespace-nowrap ${diff.brand ? modCls : 'text-gray-500'}`}
                      title={diff.brand ? modTip : undefined}
                    >
                      {rep.brand_snapshot || <span className="text-gray-300">—</span>}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[MATURITY_TONE[itemSrc]]}`}>
                        {maturityLabel(itemSrc)}
                      </span>
                      {rep.derived_from_catalog_item_id && resolvedCount > 0 && (
                        <span
                          title="Compras cargó un oficial sobre una solicitud que OT había modificado respecto del oficial original. Los campos resaltados son los que OT tipeó a mano."
                          className="ml-1 inline-block text-[9px] text-violet-700 border border-violet-300 bg-violet-50 rounded px-1 py-0.5 font-medium"
                        >
                          Oficial modificado
                        </span>
                      )}
                    </td>
                    <td
                      className={`px-3 py-2 font-mono whitespace-nowrap ${diff.price ? modCls : 'text-gray-700'}`}
                      title={diff.price ? modTip : 'Snapshot del precio al crear la solicitud.'}
                    >
                      {rep.current_price_ars != null ? fmtPrice(Number(rep.current_price_ars)) : '—'}
                      {/* V2.6 — si el grupo se resolvió, mostrar el precio oficial cargado
                          para evitar confusión con el snapshot del pedido. */}
                      {isResolved && (() => {
                        const resolvedIds = g.members
                          .map((m) => m.resolved_supplier_price_id)
                          .filter((x): x is string => !!x);
                        if (resolvedIds.length === 0) return null;
                        const resolvedPrice = priceMap[resolvedIds[0]];
                        const ars = computeArs(resolvedPrice);
                        if (ars == null) return null;
                        return (
                          <div className="text-[9px] text-emerald-700 font-normal">
                            ▸ oficial: {fmtPrice(ars)}
                          </div>
                        );
                      })()}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
                      {g.impactSum > 0 ? fmtPrice(g.impactSum) : '—'}
                    </td>
                    <td className={`px-3 py-2 max-w-[220px] ${groupNote ? 'text-violet-800 bg-violet-50/50' : 'text-gray-600'}`}>
                      {groupNote ? (
                        <span className="text-[11px] italic">&ldquo;{groupNote}&rdquo;</span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      {isResolved ? (
                        <span className="inline-block text-[10px] text-emerald-700 border border-emerald-200 bg-emerald-50 rounded px-1.5 py-0.5 font-medium">
                          Resuelto{memberCount > 1 ? ` (${resolvedCount}/${memberCount})` : ''}
                        </span>
                      ) : isCancelled ? (
                        <span className="inline-block text-[10px] text-gray-500 border border-gray-200 bg-gray-50 rounded px-1.5 py-0.5 font-medium">
                          Cerrado s/precio
                        </span>
                      ) : (
                        <span className="inline-block text-[10px] text-amber-700 border border-amber-300 bg-amber-50 rounded px-1.5 py-0.5 font-medium">
                          Abierto{memberCount > 1 ? ` (${openCount}/${memberCount})` : ''}
                        </span>
                      )}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex gap-1 justify-end">
                        {canLoadPrice && (
                          <>
                            <button
                              onClick={() =>
                                setOpenItemForm((cur) => (cur === g.key ? null : g.key))
                              }
                              className="rounded bg-emerald-600 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-emerald-700 transition-colors"
                            >
                              {showForm ? 'Cerrar' : 'Cargar oficial'}
                            </button>
                            <button
                              onClick={() => handleCancelGroup(g)}
                              disabled={pending}
                              className="rounded border border-gray-300 px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-50 disabled:opacity-50 transition-colors"
                            >
                              Cerrar sin precio
                            </button>
                          </>
                        )}
                        {!canLoadPrice && isOpen && (
                          <span className="text-[10px] text-gray-400 italic">
                            Ítem sin link al catálogo
                          </span>
                        )}
                      </div>
                    </td>
                  </tr>
                  {showForm && effectiveCatalogId && (
                    <tr>
                      <td colSpan={10} className="px-4 py-3 bg-emerald-50/20 border-b border-emerald-100">
                        <PriceAddForm
                          itemId={effectiveCatalogId}
                          requestItemId={openRep.id}
                          suppliers={suppliers}
                          usdRateInfo={usdRateInfo}
                          // V2.4 — itemUnitSymbol es la unidad BASE real del
                          // catalog_item, no el snapshot del request. El formato
                          // pedido se preselecciona vía defaultPackUnitId.
                          itemUnitSymbol={formDefaults.baseUnitSymbol}
                          defaultPackUnitId={formDefaults.defaultPackUnitId}
                          units={units}
                          // 2.K — Marca bloqueada por OT (brand_snapshot) y
                          // variante habilitada (ítem simple de cómputo).
                          lockedBrand={openRep.brand_snapshot?.trim() || undefined}
                          allowVariant={true}
                          onDone={() => setOpenItemForm(null)}
                          // Fase 2.J (fix espejo) — reflejo optimista de los ítems
                          // que el trigger resolvió (ids exactos), sin recargar.
                          // El precio nuevo entra al estado local vía PriceMutationContext.
                          onSaved={(ids) => onItemResolved?.(ids)}
                        />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
      )}

      {(request.status === 'open' || request.status === 'in_progress') && (
        <div className="flex justify-end">
          <button
            onClick={handleCancelRequest}
            disabled={pending}
            className={`text-[10px] underline underline-offset-2 disabled:opacity-50 ${
              hasResolved
                ? 'text-gray-600 hover:text-gray-900'
                : 'text-red-600 hover:text-red-800'
            }`}
          >
            {closeLabel}
          </button>
        </div>
      )}
    </div>
  );
}

// ── PriceEditForm ────────────────────────────────────────────────────────────
// Edición inline de un supplier_price activo. Reusa el shape visual de
// PriceAddForm pero llama a updateSupplierPrice y prepoblá los defaults
// con la fila existente. Si el usuario solo cambia metadata (proveedor,
// marca, notes), la action mantiene price_date original — no infla la
// vigencia artificialmente.
function PriceEditForm({
  price, suppliers, usdRateInfo, onDone, onError, itemUnitSymbol, units,
}: {
  price: Price;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  onDone: () => void;
  // Fase 2.G (B2) — el error se reporta al padre (el form se cierra optimista).
  onError?: (msg: string) => void;
  itemUnitSymbol?: string | null;
  units: Unit[];
}) {
  const [unitPrice, setUnitPrice] = useState(String(price.unit_price));
  const [discPct,   setDiscPct]   = useState(String(price.discount_pct));
  const [currency,  setCurrency]  = useState(price.currency);
  const [usdRate,   setUsdRate]   = useState(price.usd_rate ? String(price.usd_rate) : '');

  // Fase 2.G (B4) — la fecha se refresca a hoy cuando cambia el monto (dato
  // económico), salvo que el usuario la edite a mano. Antes el form mandaba la
  // fecha vieja siempre, y el precio quedaba "actualizado" con fecha caduca.
  const todayStr = new Date().toISOString().slice(0, 10);
  const [priceDate,   setPriceDate]   = useState(price.price_date);
  const [dateTouched, setDateTouched] = useState(false);
  const economicChangedLocal =
    (parseFloat(unitPrice) || 0) !== Number(price.unit_price) ||
    (parseFloat(discPct) || 0) !== Number(price.discount_pct) ||
    currency !== price.currency ||
    (parseFloat(usdRate) || 0) !== Number(price.usd_rate ?? 0);
  const effectiveDate = dateTouched ? priceDate : (economicChangedLocal ? todayStr : price.price_date);

  // Fase 2.H (B12) — aviso NO bloqueante: si el ítem se usa en otros compuestos/
  // revisiones, el cambio de precio impacta en todos (el precio vive en el
  // catálogo). Se consulta el uso al abrir el form (una sola vez).
  const [usage, setUsage] = useState<{ recipes: number; budgetItems: number } | null>(null);
  useEffect(() => {
    let active = true;
    getCatalogItemUsage(price.catalog_item_id)
      .then((u) => { if (active) setUsage(u); })
      .catch(() => {});
    return () => { active = false; };
  }, [price.catalog_item_id]);
  const shared = !!usage && (usage.recipes + usage.budgetItems) > 0;

  const netPrice = (parseFloat(unitPrice) || 0) * (1 - (parseFloat(discPct) || 0) / 100);
  const arsEquiv = currency === 'USD' && usdRate
    ? netPrice * (parseFloat(usdRate) || 0)
    : null;

  const mutatePrices = useContext(PriceMutationContext);
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // Fase 2.G (B2) — optimista: cerrar el form al instante (no congelar la UI
    // esperando el round-trip); persistir en background. Si el server falla, el
    // error se muestra en el banner del padre (PriceView). El precio editado se
    // refleja en el estado local (sin router.refresh global).
    onDone();
    void (async () => {
      const r = await updateSupplierPrice(price.id, fd);
      if (r.error) { onError?.(r.error); return; }
      if (r.price) mutatePrices({ kind: 'update', price: r.price as unknown as Price });
    })();
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Editar precio
      </p>
      {shared && usage && (
        <p
          className="mb-2 rounded border border-amber-200 bg-amber-50/60 px-2 py-1.5 text-[10px] text-amber-800"
          data-testid="shared-component-warning"
        >
          Este ítem se usa en{usage.recipes > 0 ? ` ${usage.recipes} composición${usage.recipes !== 1 ? 'es' : ''}` : ''}
          {usage.recipes > 0 && usage.budgetItems > 0 ? ' y' : ''}
          {usage.budgetItems > 0 ? ` ${usage.budgetItems} ítem${usage.budgetItems !== 1 ? 's' : ''} de revisión` : ''}.
          El cambio de precio impacta en todos.
        </p>
      )}
      <form onSubmit={onSubmit}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Proveedor</label>
            <select name="supplier_id" className={SEL} defaultValue={price.supplier_id ?? ''}>
              <option value="">Sin proveedor</option>
              {suppliers.filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Marca</label>
            <input name="brand" maxLength={100} defaultValue={price.brand ?? ''} className={IN} />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Moneda</label>
            <select
              name="currency"
              className={SEL}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio informado *</label>
            <input
              name="unit_price"
              type="number"
              step="0.01"
              min="0"
              required
              className={IN}
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Desc. %</label>
            <input
              name="discount_pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className={IN}
              value={discPct}
              onChange={(e) => setDiscPct(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio neto</label>
            <div className="w-full rounded border border-gray-200 bg-gray-50 px-2 py-1.5 text-xs font-mono text-gray-700">
              {fmtPrice(netPrice, currency)}
            </div>
          </div>
        </div>

        {currency === 'USD' && (
          <div className="mt-2 mb-2 flex gap-3 items-end rounded border border-amber-200 bg-amber-50/60 p-2">
            <div className="w-36">
              <label className="block text-[10px] text-gray-600 mb-1 font-medium">
                Cotización USD * <span className="text-gray-400 font-normal">(ARS por USD)</span>
              </label>
              <input
                name="usd_rate"
                type="number"
                step="0.01"
                min="0.01"
                required
                className={IN}
                value={usdRate}
                onChange={(e) => setUsdRate(e.target.value)}
              />
              {usdRateInfo.available && usdRateInfo.rate && (
                <button
                  type="button"
                  onClick={() => setUsdRate(String(usdRateInfo.rate))}
                  className="mt-1 text-[10px] text-amber-700 underline hover:text-amber-900"
                >
                  Usar oficial: {usdRateInfo.rate}
                </button>
              )}
            </div>
            <div className="flex-1">
              <p className="text-[10px] text-gray-500 mb-1">Equivalente ARS (precio neto)</p>
              <div className="w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-xs font-mono font-medium text-amber-800">
                {arsEquiv !== null ? fmtPrice(arsEquiv, 'ARS') : '—'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Fecha</label>
            <input
              name="price_date"
              type="date"
              value={effectiveDate}
              onChange={(e) => { setDateTouched(true); setPriceDate(e.target.value); }}
              className={IN}
            />
            <p className="mt-0.5 text-[9px] text-gray-400">
              {economicChangedLocal && !dateTouched
                ? 'Cambió el monto → fecha actualizada a hoy.'
                : 'Si solo cambia metadata, mantenemos esta fecha.'}
            </p>
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Observación</label>
            <input name="notes" maxLength={300} defaultValue={price.notes ?? ''} className={IN} />
          </div>
        </div>

        {/* V2.1 — variante / formato de venta del proveedor (opcional, desde catálogo). */}
        <div className="mt-2 mb-1 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4 rounded border border-gray-100 bg-gray-50/40 px-2 py-2">
          <div className="col-span-full text-[10px] text-gray-600">
            ¿El proveedor vende en pack/rollo/caja? <span className="text-gray-400 italic">(opcional)</span>
            {itemUnitSymbol && (
              <span className="text-gray-400">
                {' '}— si vende por {itemUnitSymbol} suelto, dejá &ldquo;Por unidad base&rdquo;.
              </span>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Formato de venta</label>
            <select name="pack_unit_id" defaultValue={price.pack_unit_id ?? ''} className={SEL}>
              <option value="">— Por unidad base —</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            {price.pack_size_label && !price.pack_unit_id && (
              <p className="mt-0.5 text-[9px] text-amber-600">
                Legacy: &ldquo;{price.pack_size_label}&rdquo;. Elegí unidad para migrar.
              </p>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">
              ¿Cuántos <span className="font-mono text-gray-700">{itemUnitSymbol ?? 'u base'}</span> trae cada pack?
            </label>
            <input
              name="pack_quantity" type="number" step="0.01" min="0.01"
              defaultValue={price.pack_quantity != null ? String(price.pack_quantity) : ''}
              placeholder="ej: 100"
              className={IN}
            />
            <p className="mt-0.5 text-[9px] text-gray-400">
              Cambiarlo re-pinea budget_items en revisiones editables.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2 flex items-center gap-2 pt-1">
            <button type="submit" className={BTN}>
              Guardar cambios
            </button>
            <button type="button" onClick={onDone} className={BTN_S}>
              Cancelar
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

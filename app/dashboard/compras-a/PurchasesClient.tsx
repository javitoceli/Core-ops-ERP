'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { matchesQuery, normalizeForSearch } from '@/lib/textSearch';
import { PriceMutationContext, type PriceMutation } from './PriceMutationContext';
import { Stack2Icon } from './helpers';
import { EmptySection } from './EmptySection';
import { SuppliersSection } from './SuppliersSection';
import { SearchSection } from './SearchSection';
import { ItemsSection } from './ItemsSection';
import { CompositesFilterSection } from './CompositeRows';
import { RequestsSection } from './RequestsSection';
import type {
  Cat, Sub, SubFam, Fam, Unit, Item, Supplier, Price,
  ProjectRow, RevisionRow, RequestRow, RequestItemRow,
  CompositeTree, CompositeInfo,
} from './types';

// Los tipos del árbol de compuestos se re-exportan para que page.tsx los siga
// importando desde el componente cliente (contrato estable de la página).
export type { CompositeTree, CompositeTreeNode, CompositeInfo } from './types';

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

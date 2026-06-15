'use client';

import { useState, useEffect, useMemo, useCallback } from 'react';
import { Search, Layers, Handshake, Focus, ChevronRight } from 'lucide-react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { matchesQuery, normalizeForSearch } from '@/lib/textSearch';
import { PriceMutationContext, type PriceMutation } from './PriceMutationContext';
import CatalogTree from './CatalogTree';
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

  // Tanda 1 — estado de layout del shell (cascada única + topbar tokenizado):
  //  · treeOpen: colapso del árbol cascada (criterio OT RevisionWorkspace).
  //  · focusMode: oculta el árbol dejando topbar + contenido (la tabla a foco).
  // El gadget derecho NO es de esta tanda.
  const [treeOpen,  setTreeOpen]  = useState(true);
  const [focusMode, setFocusMode] = useState(false);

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

  function selFam(id: string) {
    setSelectedFamId(id);
    // Cascada (Tanda 1): elegir una familia fija su categoría padre como activa,
    // para que el breadcrumb, ItemsSection (catId) y el alta rápida (QuickAddForm
    // → category_id) sigan recibiendo la categoría correcta. Antes la categoría se
    // elegía en su propia columna; ahora deriva del bridge famCatId.
    const catId = famCatId[id];
    if (catId) setSelectedCatId(catId);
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
    {/* Shell cascada: árbol (colapsable / oculto en foco) + workspace. El ancho
        de la columna del árbol transiciona; los backgrounds NO (anti-bug de
        theming §5 — sólo grid-template-columns). */}
    <div
      className={`grid h-full overflow-hidden bg-surface-2 transition-[grid-template-columns] duration-200 ease-ease ${
        focusMode || !treeOpen ? 'grid-cols-[0_1fr]' : 'grid-cols-[270px_1fr]'
      }`}
    >

      {/* ── Árbol cascada categoría → familia ── */}
      <div className="min-w-0 overflow-hidden">
        {!focusMode && treeOpen && (
          <CatalogTree
            categories={categories}
            families={families}
            items={items}
            pricesByItem={pricesByItem}
            famCatId={famCatId}
            selectedCatId={selectedCatId}
            selectedFamId={selectedFamId}
            selFam={selFam}
            onCollapse={() => setTreeOpen(false)}
          />
        )}
      </div>

      {/* ── Workspace ── */}
      <div className="flex min-w-0 flex-col overflow-hidden">
        {/* Topbar tokenizado */}
        <div className="flex h-[54px] shrink-0 items-center gap-2.5 border-b border-line px-4">
          {/* Reabrir árbol (cuando está colapsado y no en foco) */}
          {!focusMode && !treeOpen && (
            <button
              type="button"
              onClick={() => setTreeOpen(true)}
              title="Abrir árbol"
              aria-label="Abrir árbol"
              className="flex h-8 w-8 shrink-0 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
            >
              <ChevronRight size={18} strokeWidth={2} aria-hidden />
            </button>
          )}

          {/* Breadcrumb (familia · categoría) */}
          <div className="flex min-w-0 flex-1 items-center gap-2 text-ui-base">
            {selectedFam ? (
              <p className="truncate">
                <span className="font-semibold text-fg">{selectedFam.name}</span>
                {selectedCatId && (
                  <span className="text-faint"> · {catMap[selectedCatId]}</span>
                )}
              </p>
            ) : (
              <p className="truncate text-faint">
                {focusMode
                  ? 'Modo foco'
                  : 'Seleccioná una familia para gestionar precios'}
              </p>
            )}
          </div>

          {/* Buscador (contraste OT) */}
          <div className="flex h-[34px] w-64 shrink-0 items-center gap-2 rounded-btn border border-line-2 bg-inset px-3 transition-theme focus-within:border-accent">
            <Search size={15} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />
            <input
              type="search"
              placeholder="Buscar designación, familia, categoría…"
              value={searchQuery}
              onChange={(e) => {
                setSearchQuery(e.target.value);
                if (e.target.value) { setPriceViewId(null); setPriceFormId(null); }
              }}
              aria-label="Buscar"
              className="min-w-0 flex-1 bg-transparent text-ui-base text-fg outline-none placeholder:text-faint"
            />
            <span className="shrink-0 rounded-chip border border-line-2 px-1.5 text-[10px] text-faint">/</span>
          </div>

          {/* Compuestos (toggle) */}
          <button
            type="button"
            onClick={() => {
              setShowCompositeFilter((p) => !p);
              setShowRequests(false);
              setShowSuppliers(false);
            }}
            className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-btn border px-3 text-ui-base font-medium transition-theme ${
              showCompositeFilter
                ? 'border-cta-border bg-nav-on text-accent-ink'
                : 'border-line-2 bg-surface-2 text-muted hover:bg-raise'
            }`}
            data-testid="filtro-compuestos"
          >
            <Layers size={15} strokeWidth={2} aria-hidden />
            Compuestos
          </button>

          {/* Solicitudes (toggle) — su nueva casa es una tanda futura; acá sólo
              se tokeniza (sin orfanar la función). */}
          <button
            type="button"
            onClick={() => {
              setShowRequests((p) => !p);
              setShowSuppliers(false);
              setShowCompositeFilter(false);
            }}
            className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-btn border px-3 text-ui-base font-medium transition-theme ${
              showRequests
                ? 'border-cta-border bg-nav-on text-accent-ink'
                : openRequestCount > 0
                  ? 'border-accent bg-accent-soft text-accent-ink'
                  : 'border-line-2 bg-surface-2 text-muted hover:bg-raise'
            }`}
          >
            Solicitudes
            {openRequestCount > 0 && (
              <span className="rounded-chip bg-accent-soft px-1.5 text-[11px] font-semibold text-accent-ink">
                {openRequestCount}
              </span>
            )}
          </button>

          {/* Proveedores (secundario/toggle) */}
          <button
            type="button"
            onClick={() => {
              setShowSuppliers((p) => !p);
              setShowRequests(false);
              setShowCompositeFilter(false);
            }}
            className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-btn border px-3 text-ui-base font-medium transition-theme ${
              showSuppliers
                ? 'border-cta-border bg-nav-on text-accent-ink'
                : 'border-line-2 bg-surface-2 text-muted hover:bg-raise'
            }`}
          >
            <Handshake size={15} strokeWidth={2} aria-hidden />
            Proveedores{suppliers.length > 0 ? ` (${suppliers.length})` : ''}
          </button>

          {/* Foco (ghost) */}
          <button
            type="button"
            onClick={() => setFocusMode((p) => !p)}
            title={focusMode ? 'Salir de modo foco' : 'Modo foco: sólo la tabla'}
            className={`inline-flex h-[34px] shrink-0 items-center gap-1.5 rounded-btn border px-3 text-ui-base font-medium transition-theme ${
              focusMode
                ? 'border-line-2 bg-raise text-fg'
                : 'border-transparent text-muted hover:bg-raise hover:text-fg'
            }`}
          >
            <Focus size={15} strokeWidth={2} aria-hidden />
            {focusMode ? 'Salir' : 'Foco'}
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto bg-inset">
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

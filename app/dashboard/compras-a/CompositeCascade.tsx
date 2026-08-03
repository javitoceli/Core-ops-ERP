'use client';

import { useState, useEffect } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import {
  TONE_BADGE_CLASS, maturityLabel, maturityTone,
  compositeLabel, compositeTone,
  type PriceMaturity, type CompositeState,
} from '@/lib/priceMaturity';
import { agedMaturity, DEFAULT_PRICE_AGING } from '@/lib/priceAging';
import {
  duplicateRecipeForPricing, selectComponentPrice, getRecipeCascade,
} from './actions';
// Fase 2.F (B6) — renombrar / marcar default reusan las acciones de OT (org-scoped,
// sin candado de contexto); Compras las llama desde la cascada del catálogo.
import { renameRecipe, setDefaultRecipe } from '@/app/dashboard/oficina-tecnica/recetas/actions';
import {
  fmtArsInt, fmtDate, comparableArs, pickBestForRow, MoneyDual, BTN_S, cascadeNodeKey, Stack2Icon,
} from './helpers';
import { PriceAddForm } from './PriceAddForm';
import type { Supplier, Unit, Price, CompositeInfo, CompositeTreeNode } from './types';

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
// 058 — `liveRate`: tasa oficial viva para comparar/mostrar filas USD.
function resolvedLeafPrice(
  node: CompositeTreeNode, pricesByItem: Record<string, Price[]>, liveRate?: number | null,
): Price | undefined {
  const candidates = brandFilteredPrices(node, pricesByItem);
  const chosen = node.selectedSupplierPriceId ? candidates.find((p) => p.id === node.selectedSupplierPriceId) : undefined;
  return chosen ?? pickBestForRow(candidates, node.unitId ?? null, liveRate);
}
// Fase 2.I (B2) — precio (ARS, por unidad) + estado de un nodo para la vista
// compacta. Anidados agregan recursivamente sus hijos (peor estado gana).
type NodeDisplay = { ars: number | null; state: 'official' | 'incomplete' | 'empty' };
function nodeDisplay(
  node: CompositeTreeNode, pricesByItem: Record<string, Price[]>, liveRate?: number | null,
): NodeDisplay {
  if (node.kind !== 'composite') {
    const price = resolvedLeafPrice(node, pricesByItem, liveRate);
    const netArs = price ? comparableArs(price, liveRate) : null;
    if (price == null || netArs == null) return { ars: null, state: 'empty' };
    const perBase = price.pack_quantity && price.pack_quantity > 0 ? netArs / price.pack_quantity : netArs;
    // Á1 — 'official' = Actualizado VIVO del precio resuelto (aging canónico de
    // lib/priceAging), no el EXISTS pre-madurez `node.isOfficial` del SQL (que
    // sólo mira que haya ALGÚN oficial activo, sin fecha). Así el badge del
    // anidado es espejo de las hojas que muestra abajo.
    const aged = agedMaturity(
      price.source ?? (node.isOfficial ? 'oficial' : 'manual_ot'),
      price.price_date, DEFAULT_PRICE_AGING, new Date(), price.currency,
    );
    return { ars: perBase, state: aged === 'oficial' ? 'official' : 'incomplete' };
  }
  const children = node.children ?? [];
  if (children.length === 0) return { ars: null, state: 'empty' };
  let sum = 0; let anyMissing = false; let allOfficial = true;
  for (const ch of children) {
    const d = nodeDisplay(ch, pricesByItem, liveRate);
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
  const liveRate = usdRateInfo.available ? usdRateInfo.rate : null;
  const best = pickBestForRow(prices, node.unitId ?? null, liveRate);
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
    <div className="rounded border border-line bg-surface-2 p-2 space-y-1.5" data-testid="cascade-leaf-prices">
      {node.brandLocked && node.brandText && (
        <p className="text-[10px] text-info-violet">Marca fijada por OT: <b>{node.brandText}</b> — sólo precios de esa marca.</p>
      )}
      {prices.length === 0 ? (
        <p className="text-[11px] text-faint italic">Sin precios cargados{lockedBrand ? ' de esa marca' : ''}. Cargá uno abajo.</p>
      ) : (
        <div className="space-y-0.5">
          <label className="flex items-center gap-2 text-[11px] cursor-pointer py-0.5">
            <input type="radio" name={`sel-${node.componentId}`} checked={!selectedId} onChange={() => choose(null)} />
            <span className="text-muted">
              Más barato vigente <span className="text-[9px] text-faint">(default)</span>
              {best && <span className="ml-1 text-[9px] text-faint">· {bestBrand ?? 'sin marca'}</span>}
            </span>
          </label>
          {prices.map((p) => (
            <label key={p.id} className="flex items-center gap-2 text-[11px] cursor-pointer py-0.5" data-testid="cascade-price-option">
              <input type="radio" name={`sel-${node.componentId}`} checked={selectedId === p.id} onChange={() => choose(p.id)} />
              <span className="flex-1 min-w-0 truncate text-fg">
                {supName(p.supplier_id)} · {p.brand || '—'}
                {p.id === defaultId && <span className="ml-1 text-[9px] text-accent-ink">(más barato)</span>}
              </span>
              <span className="shrink-0"><MoneyDual p={p} inline liveUsdRate={liveRate} /></span>
              <span className="text-[9px] text-faint shrink-0">{fmtDate(p.price_date)}</span>
            </label>
          ))}
        </div>
      )}
      {!adding ? (
        <button onClick={() => setAdding(true)} className={BTN_S} data-testid="cascade-add-price">+ Cargar precio nuevo</button>
      ) : (
        <div className="rounded border border-warn bg-warn-soft p-2">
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
  const nameTone = depth === 0 ? 'font-medium text-fg' : 'text-muted';

  const liveRate = usdRateInfo.available ? usdRateInfo.rate : null;

  if (node.kind === 'composite') {
    const children = node.children ?? [];
    const disp = nodeDisplay(node, pricesByItem, liveRate); // B2 — estado + precio del anidado
    return (
      <div data-testid="cascade-composite">
        <div style={pad} className="flex items-center gap-1.5 py-1 text-[11px] border-b border-line">
          {/* B6 — flecha en columna fija (no empuja el nombre). */}
          {children.length > 0 ? (
            <button
              type="button"
              onClick={() => setExpanded((e) => !e)}
              className="shrink-0 w-4 text-faint hover:text-fg"
              data-testid="cascade-expand"
              aria-label={expanded ? 'Colapsar' : 'Desplegar'}
            >
              {expanded ? '▾' : '▸'}
            </button>
          ) : (
            <span className="w-4 shrink-0" />
          )}
          <Stack2Icon className="w-3 h-3 text-info shrink-0" />
          <span className={`flex-1 min-w-0 truncate ${nameTone}`}>
            {node.quantity}× {node.designation}
            <span className="ml-1 text-[9px] text-faint">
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
          <span className="w-28 shrink-0 text-right tabular-nums text-muted">
            {disp.ars != null ? fmtArsInt(disp.ars) : <span className="text-faint">—</span>}
          </span>
          <span className="w-24 shrink-0" />
        </div>
        {expanded && children.length > 0 && (
          // Línea guía tipo carpeta: borde vertical que conecta los hijos del padre.
          <div className="border-l border-line" style={{ marginLeft: depth * 18 + 11 }}>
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
  const shown = resolvedLeafPrice(node, pricesByItem, liveRate);
  // Tanda B (Q2) — la etiqueta de la hoja deriva del SOURCE real del precio
  // resuelto (no un genérico "Cargado"). Á1 — el source se ENVEJECE con el
  // aging canónico (lib/priceAging): un oficial añejado se rotula Proyectado/
  // Desactualizado acá igual que en su fila del catálogo (espejo del ítem
  // vivo). Fallback por node.isOfficial si el precio no trae source.
  const leafMaturity: PriceMaturity = shown
    ? agedMaturity(
        shown.source ?? (node.isOfficial ? 'oficial' : 'manual_ot'),
        shown.price_date, DEFAULT_PRICE_AGING, new Date(), shown.currency,
      )
    : 'sin_precio';
  return (
    <div data-testid="cascade-leaf">
      <div style={pad} className="flex items-center gap-1.5 py-1 text-[11px] border-b border-line">
        <span className="w-4 shrink-0" /> {/* B6 — alinear con la flecha de los anidados. */}
        <span className={`flex-1 min-w-0 truncate ${nameTone}`}>
          {node.quantity}× {node.designation}
          {node.brandLocked && node.brandText && (
            <span className="ml-1 text-[9px] text-info-violet">· marca: {node.brandText}</span>
          )}
          {node.selectedSupplierPriceId && (
            <span className="ml-1 text-[9px] text-accent-ink">· elegido</span>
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
          {shown ? <MoneyDual p={shown} liveUsdRate={liveRate} /> : <span className="text-faint">—</span>}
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

export function CompositeCascade({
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
          <label className="text-[10px] text-muted">Composición:</label>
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
        <form onSubmit={handleRename} className="flex items-end gap-2 rounded border border-line bg-inset p-2">
          <input value={renameVal} onChange={(e) => setRenameVal(e.target.value)} required maxLength={120} className={IN} />
          <button type="submit" disabled={busy || !renameVal.trim()} className={BTN}>Guardar</button>
          <button type="button" onClick={() => setRenaming(false)} className={BTN_S}>Cancelar</button>
        </form>
      )}

      <p className="text-[10px] text-muted">
        Composición <span className="font-medium text-fg">{view.recipeName ?? '—'}</span>
        {' · total '}<span className="tabular-nums">{fmtArsInt(view.total)}</span>
        {' · '}estructura definida por Oficina Técnica (readonly). Cargás precios/marcas de los componentes.
      </p>
      <div className="rounded border border-line bg-surface-2 px-2">
        {view.nodes.length === 0 ? (
          <p className="text-[11px] text-faint italic px-1 py-2">{loading ? 'Cargando…' : 'Sin componentes.'}</p>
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
            <form onSubmit={handleDup} className="flex items-end gap-2 flex-wrap rounded border border-line bg-inset p-2">
              {/* Fase 2.J (B) — de cuál receta existente duplicar (trae sus
                  marcas/precios, desbloqueadas). */}
              {recipes.length > 1 && (
                <div className="min-w-44">
                  <label className="block text-[10px] text-muted mb-1">Duplicar de</label>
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
                <label className="block text-[10px] text-muted mb-1">Nombre de la composición nueva *</label>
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
          <p className="text-[10px] text-faint mt-1">
            Duplicar copia la estructura (readonly) con nombre nuevo y queda editable acá mismo; OT la encuentra como composición alternativa al computar.
          </p>
        </div>
      )}
      {err && <p className="text-[10px] text-neg">{err}</p>}
    </div>
  );
}

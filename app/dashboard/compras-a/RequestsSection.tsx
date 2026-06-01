'use client';

import { useState, useEffect, useMemo, useTransition, Fragment } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { PriceRequestItemStatus } from '@/types';
import { useConfirmModal } from '@/components/ui/useConfirmModal';
import { normalizeIdentity } from '@/lib/textSearch';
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
import { cancelPriceRequest, cancelPriceRequestItem } from './actions';
import { fmtDate, fmtPrice, cascadeNodeKey, Stack2Mini } from './helpers';
import { PriceAddForm } from './PriceAddForm';
import type {
  RequestRow, RequestItemRow, ProjectRow, RevisionRow,
  Supplier, Unit, Item, Price, CompositeTree, CompositeTreeNode,
} from './types';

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

export function RequestsSection({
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

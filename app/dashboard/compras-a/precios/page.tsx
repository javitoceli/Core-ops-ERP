import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchOfficialUsdRate, fetchUsdRateHistory } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import PurchasesClient, { type CompositeTree, type CompositeTreeNode, type CompositeInfo } from '../PurchasesClient';
import { compositeState, type CompositeState, type PriceMaturity } from '@/lib/priceMaturity';
import { perfStart } from '@/lib/perf';

// ── Árbol recursivo de un compuesto para el globo de revisión (Solicitudes) ───
// Mig 046 — el árbol anotado (estructura + isOfficial por hoja) lo arma la RPC
// compute_composite_cascade en UN round-trip (antes era un walk N+1 serial). El
// precio de display de cada hoja lo calcula el cliente desde sus precios cargados.
async function buildRecipeTree(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  recipeId: string,
): Promise<CompositeTreeNode[]> {
  const { data } = await supabase.rpc('compute_composite_cascade', { p_recipe_id: recipeId });
  const res = data as { nodes?: CompositeTreeNode[] } | null;
  return (res?.nodes ?? []) as CompositeTreeNode[];
}

export default async function ComprasAPreciosPage() {
  const t = perfStart('compras-a:page');
  const memStart = process.memoryUsage();
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  const [
    { data: categories },
    { data: subcategories },
    { data: subfamilies },
    { data: families },
    { data: units },
    { data: items },
    { data: suppliers },
    { data: prices },
    { data: requestsRaw },
    { data: requestItemsRaw },
    { data: projectsRaw },
    { data: revisionsRaw },
    usdRateInfo,
    { data: recipesRaw },
    usdHistory,
  ] = await Promise.all([
    supabase
      .from('catalog_categories')
      .select('id, name, active')
      .eq('organization_id', orgId)
      .order('display_order'),
    supabase
      .from('catalog_subcategories')
      .select('id, category_id')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id, family_id')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_families')
      .select('id, name, kind')
      .eq('organization_id', orgId)
      .order('name'),
    supabase
      .from('catalog_units')
      .select('id, symbol')
      .eq('organization_id', orgId)
      .order('symbol'),
    fetchAllRows(() =>
      supabase
        .from('catalog_items')
        // Fase 2.E (B4/B7): kind para distinguir simples de compuestos en la lista.
        .select('id, designation, category_id, family_id, unit_id, cost_type, kind')
        .eq('organization_id', orgId)
        .order('designation'),
    ),

    supabase
      .from('suppliers')
      .select('id, name, contact, active')
      .eq('organization_id', orgId)
      .order('name'),
    fetchAllRows(() =>
      supabase
        .from('supplier_prices')
        .select('id, catalog_item_id, supplier_id, brand, unit_price, discount_pct, net_price, currency, usd_rate, price_date, is_min_price, notes, source, validated_at, pack_size_label, pack_quantity, pack_unit_id')
        .eq('organization_id', orgId)
        .eq('active', true)
        .order('price_date', { ascending: false }),
    ),

    supabase
      .from('price_review_requests')
      .select('id, project_id, revision_id, recipe_id, request_type, requested_by, status, note, created_at, resolved_at, target_date')
      .eq('organization_id', orgId)
      .in('status', ['open', 'in_progress', 'resolved'])
      .order('created_at', { ascending: false }),
    supabase
      .from('price_request_items')
      .select('id, request_id, catalog_item_id, budget_item_id, designation_snapshot, category_name_snapshot, family_code_snapshot, unit_symbol_snapshot, brand_snapshot, brand_locked_snapshot, supplier_locked_snapshot, current_source, current_price_ars, estimated_impact_ars, ot_note, status, resolved_supplier_price_id, resolved_at, superseded_at, superseded_by, cancelled_at, change_reason, derived_from_catalog_item_id, derived_from_supplier_price_id, recipe_id_snapshot')
      .eq('organization_id', orgId),

    supabase
      .from('projects')
      .select('id, name, client')
      .eq('organization_id', orgId),
    supabase
      .from('budget_revisions')
      .select('id, revision_number, name')
      .eq('organization_id', orgId),
    fetchOfficialUsdRate(),
    // Fase 2.C — recetas (para resolver nombre + compuesto de las solicitudes
    // de composición). Tabla chica; sin paginar.
    supabase
      .from('catalog_item_recipes')
      .select('id, name, composite_item_id, is_default, state')
      .eq('organization_id', orgId),
    // Serie histórica del dólar oficial (argentinadatos) para el sparkline del
    // gadget. Si no está disponible devuelve [] (el sparkline no dibuja).
    fetchUsdRateHistory(),
  ]);
  t.lap('skeleton(15q)');

  // Fase 2.D.3 — los request_items de componentes de un compuesto llevan
  // budget_item_id = el budget_item compuesto. Reconstruimos el árbol recursivo
  // de cada compuesto (receta → componentes → compuestos anidados → hojas) para
  // que Compras lo vea jerárquico en el globo de revisión y cargue el oficial
  // de cada hoja inline.
  //
  // Mig 047 — Congelar la receta pedida: agrupamos por
  // (budget_item_id, recipe_id_snapshot). Si el snapshot es null (pedidos
  // legacy previos a mig 047), fallback al recipe_id VIVO del budget_item.
  // Un mismo compuesto puede aparecer en dos pedidos con recetas distintas →
  // dos árboles (dos tarjetas), no se mezclan.
  type RequestItemSeed = { budget_item_id: string | null; recipe_id_snapshot: string | null; request_id: string };
  const reqItemsSeeds = (requestItemsRaw ?? []) as RequestItemSeed[];
  // P2 — sólo armamos árboles de cascada para solicitudes con trabajo pendiente
  // (cabecera open/in_progress). Las resueltas (y las canceladas/no cargadas) no
  // disparan compute_composite_cascade: su árbol era read-only y el trabajo de
  // precios ya está hecho. Reduce los RPC al subconjunto activo.
  const activeRequestIds = new Set(
    ((requestsRaw ?? []) as Array<{ id: string; status: string }>)
      .filter((r) => r.status === 'open' || r.status === 'in_progress')
      .map((r) => r.id),
  );
  // Set de (budgetItemId, snapshot|null) — null queda como marker de "resolver vía vivo".
  const seedKeys = new Set<string>();
  for (const ri of reqItemsSeeds) {
    if (!ri.budget_item_id) continue;
    if (!activeRequestIds.has(ri.request_id)) continue;
    seedKeys.add(`${ri.budget_item_id}::${ri.recipe_id_snapshot ?? ''}`);
  }
  let cascadeRpcCount = 0;
  const compositeTrees: CompositeTree[] = [];
  if (seedKeys.size > 0) {
    // Para los seeds sin snapshot (legacy null), traemos el recipe_id vivo del budget_item.
    const biIdsNeedingLive = Array.from(
      new Set(
        Array.from(seedKeys)
          .filter((k) => k.endsWith('::'))
          .map((k) => k.slice(0, -2))
          .filter(Boolean),
      ),
    );
    const liveRecipeByBi = new Map<string, string>();
    const freeDescByBi = new Map<string, string>();
    if (biIdsNeedingLive.length > 0) {
      const { data: biLive } = await supabase
        .from('budget_items')
        .select('id, recipe_id, free_description')
        .in('id', biIdsNeedingLive)
        .not('recipe_id', 'is', null);
      for (const b of (biLive ?? []) as { id: string; recipe_id: string; free_description: string | null }[]) {
        liveRecipeByBi.set(b.id, b.recipe_id);
        if (b.free_description) freeDescByBi.set(b.id, b.free_description);
      }
    }
    // Para los seeds con snapshot, igual necesitamos free_description del budget_item
    // para la designación del header del árbol — una sola query batched.
    const biIdsWithSnapshot = Array.from(
      new Set(
        Array.from(seedKeys)
          .filter((k) => !k.endsWith('::'))
          .map((k) => k.split('::')[0])
          .filter((id) => id && !freeDescByBi.has(id)),
      ),
    );
    if (biIdsWithSnapshot.length > 0) {
      const { data: biDesig } = await supabase
        .from('budget_items')
        .select('id, free_description')
        .in('id', biIdsWithSnapshot);
      for (const b of (biDesig ?? []) as { id: string; free_description: string | null }[]) {
        if (b.free_description) freeDescByBi.set(b.id, b.free_description);
      }
    }

    // Resolver el recipeId efectivo de cada seed: snapshot si lo trae,
    // sino el vivo (legacy). Dedup por (budgetItemId, recipeId).
    type ResolvedSeed = { budgetItemId: string; recipeId: string };
    const resolved = new Map<string, ResolvedSeed>();
    for (const k of seedKeys) {
      const [biId, snap] = k.split('::');
      if (!biId) continue;
      const recipeId = snap ? snap : liveRecipeByBi.get(biId);
      if (!recipeId) continue; // budget_item sin recipe_id vivo (caso degenerado) — skip
      resolved.set(`${biId}::${recipeId}`, { budgetItemId: biId, recipeId });
    }
    cascadeRpcCount = resolved.size;

    // Mig 046 — cada árbol es 1 round-trip (RPC); paralelizamos.
    const trees = await Promise.all(Array.from(resolved.values()).map(async (s) => ({
      budgetItemId: s.budgetItemId,
      recipeId: s.recipeId,
      designation: freeDescByBi.get(s.budgetItemId) ?? 'Compuesto',
      nodes: await buildRecipeTree(supabase, s.recipeId),
    })));
    compositeTrees.push(...trees);
  }
  t.lap(`cascade-trees(${cascadeRpcCount}rpc)`);

  // ── Fase 2.E (B7) — info de cada compuesto del catálogo para la lista de
  // Compras A: receta default (id/nombre = "marca"), total, madurez derivada
  // (peor estado entre componentes) y árbol para la cascada "Ver/Editar
  // composiciones". Readonly; el precio sale de la receta, nunca de un
  // supplier_price simple sobre el compuesto.
  const MATURITY_RANK: Record<string, number> = { oficial: 0, manual_ot: 1, proyectado: 2, sugerido: 3, sin_precio: 4 };
  const COMP_STATE_TO_MAT: Record<string, string> = { oficial: 'oficial', manual: 'manual_ot', proyectado: 'proyectado', sugerido: 'sugerido', sin_precio: 'sin_precio' };
  // §5 — peor estado entre componentes (breakdown) + estado canónico de 3
  // valores del compuesto (display) vía compositeState (fuente única en lib).
  function deriveMaturity(comps: Array<{ price_state?: string; missing?: boolean }>): { worst: CompositeInfo['maturity']; state: CompositeState } {
    if (!comps.length) return { worst: 'sin_precio', state: 'sin_precio' };
    let worst = 'oficial';
    const maturities: string[] = [];
    for (const c of comps) {
      const m = c.missing ? 'sin_precio' : (COMP_STATE_TO_MAT[c.price_state ?? ''] ?? 'sin_precio');
      maturities.push(m);
      if ((MATURITY_RANK[m] ?? 4) > (MATURITY_RANK[worst] ?? 0)) worst = m;
    }
    return { worst: worst as CompositeInfo['maturity'], state: compositeState(maturities as PriceMaturity[]) };
  }

  const defaultRecipeByComposite = new Map<string, { id: string; name: string }>();
  // Fase 2.F (B6) — todas las recetas publicadas por compuesto (default +
  // duplicadas), para que Compras pueda seleccionarlas/editarlas en la cascada.
  const recipesByComposite = new Map<string, { id: string; name: string; isDefault: boolean }[]>();
  for (const r of (recipesRaw ?? []) as Array<{ id: string; name: string; composite_item_id: string; is_default: boolean }>) {
    if (r.is_default) defaultRecipeByComposite.set(r.composite_item_id, { id: r.id, name: r.name });
    const list = recipesByComposite.get(r.composite_item_id) ?? [];
    list.push({ id: r.id, name: r.name, isDefault: r.is_default });
    recipesByComposite.set(r.composite_item_id, list);
  }
  // Fase 2.G (B1) — metadata de las solicitudes de COMPOSICIÓN (avisos de
  // actualización de compuestos): recipe_id → designación del compuesto +
  // nombre de la receta. Se usa para presentarlas en la tab "Solicitudes"
  // diferenciadas de las de revisión (su superficie propia fue eliminada en 2.F).
  const itemDesigById = new Map(
    ((items ?? []) as Array<{ id: string; designation: string }>).map((i) => [i.id, i.designation]),
  );
  const compositeRequestMeta: Record<string, { designation: string; recipeName: string }> = {};
  for (const r of (recipesRaw ?? []) as Array<{ id: string; name: string; composite_item_id: string }>) {
    compositeRequestMeta[r.id] = {
      designation: itemDesigById.get(r.composite_item_id) ?? 'Compuesto',
      recipeName: r.name,
    };
  }

  const compositeItemList = ((items ?? []) as Array<{ id: string; kind?: string }>).filter((i) => i.kind === 'composite');
  const compositeInfoByItemId: Record<string, CompositeInfo> = {};
  // A1 (mig 048) — total + madurez de TODOS los compuestos en UN round-trip vía
  // compute_recipe_totals(org), en vez de ~31 RPC compute_recipe_unit_price por
  // compuesto (patrón O(N) que escalaba mal). La RPC delega en _compute_recipe_impl
  // (misma fuente única que compute_recipe_unit_price y compute_composite_cascade)
  // → total y components_resolved IDÉNTICOS; la madurez la sigue derivando
  // deriveMaturity desde components_resolved (sin cambios). El ÁRBOL (nodes) sigue
  // siendo lazy al EXPANDIR la cascada (getRecipeCascade) — no se toca.
  const { data: totalsRaw } = await supabase.rpc('compute_recipe_totals', { p_org_id: orgId });
  const totalsByRecipe = new Map<string, { total: number; comps: Array<{ price_state?: string; missing?: boolean }> }>();
  for (const r of (Array.isArray(totalsRaw) ? totalsRaw : []) as Array<{ recipe_id: string; total?: number | string; components_resolved?: unknown }>) {
    totalsByRecipe.set(r.recipe_id, {
      total: Number(r.total ?? 0),
      comps: (Array.isArray(r.components_resolved) ? r.components_resolved : []) as Array<{ price_state?: string; missing?: boolean }>,
    });
  }
  const listRpcCount = totalsRaw ? 1 : 0;
  for (const it of compositeItemList) {
    const recList = recipesByComposite.get(it.id) ?? [];
    const rec = defaultRecipeByComposite.get(it.id);
    if (!rec) {
      compositeInfoByItemId[it.id] = { recipeId: null, recipeName: null, total: 0, maturity: 'sin_precio', compositeState: 'sin_precio', nodes: [], recipes: recList };
      continue;
    }
    // Mismo cálculo que las 31 RPC (parity-check exacto contra
    // compute_recipe_unit_price): total + deriveMaturity(components_resolved).
    const row = totalsByRecipe.get(rec.id);
    const comps = row?.comps ?? [];
    const { worst, state } = deriveMaturity(comps);
    compositeInfoByItemId[it.id] = {
      recipeId: rec.id, recipeName: rec.name, total: row?.total ?? 0,
      maturity: worst, compositeState: state, nodes: [], recipes: recList,
    };
  }
  t.lap(`composite-list(${listRpcCount}rpc)`);

  const mem = process.memoryUsage();
  const mb = (n: number) => (n / 1048576).toFixed(0);
  t.end(
    `composites=${compositeItemList.length} listRpc=${listRpcCount} ` +
      `cascadeRpc=${cascadeRpcCount} items=${items?.length ?? 0} ` +
      `prices=${prices?.length ?? 0} reqs=${requestsRaw?.length ?? 0} | ` +
      `heapUsed=${mb(mem.heapUsed)}mb(Δ${mb(mem.heapUsed - memStart.heapUsed)}) ` +
      `heapTotal=${mb(mem.heapTotal)}mb rss=${mb(mem.rss)}mb ext=${mb(mem.external)}mb`,
  );

  return (
    <PurchasesClient
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      categories={  (categories   ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      subcategories={(subcategories ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      subfamilies={  (subfamilies  ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      families={     (families     ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      units={        (units        ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      items={        (items        ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      suppliers={    (suppliers    ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      prices={       (prices       ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      requests={     (requestsRaw     ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      requestItems={ (requestItemsRaw ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      projects={     (projectsRaw     ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      revisions={    (revisionsRaw    ?? []) as any}
      compositeTrees={compositeTrees}
      compositeInfoByItemId={compositeInfoByItemId}
      compositeRequestMeta={compositeRequestMeta}
      usdRateInfo={  usdRateInfo}
      usdHistory={   usdHistory}
    />
  );
}

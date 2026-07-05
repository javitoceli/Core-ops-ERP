import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchUsdRateHistory } from '@/lib/usd-rate';
import { getLiveUsdRate } from '@/lib/usdRateLive';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import PurchasesClient, { type CompositeInfo } from '../PurchasesClient';
import { compositeState, type CompositeState, type PriceMaturity } from '@/lib/priceMaturity';
import { perfStart } from '@/lib/perf';

// ── Compras A · Precios — server component ────────────────────────────────────
// Carga/visualización de precios de proveedores + lista de ítems (simples y
// compuestos). La superficie VIEJA de "Solicitudes" (globos) salió de esta
// pantalla: el flujo de solicitudes vive ahora en la pestaña Solicitudes
// (tablero de carriles), así que NO se traen requests/request_items/árboles de
// cascada acá (eran exclusivos de aquella superficie; eliminarlos quita el loop
// de RPC compute_composite_cascade del render — LEY DE PERFORMANCE: no sobre-pedir).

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

    // 058 — tasa viva + sync a org_usd_rate (si cambió, el trigger DB re-deriva
    // el ARS cacheado de los precios USD). Fallback a la última guardada.
    getLiveUsdRate(supabase, orgId),
    // Fase 2.C — recetas (para resolver nombre + total/madurez de los compuestos
    // de la lista). Tabla chica; sin paginar.
    supabase
      .from('catalog_item_recipes')
      .select('id, name, composite_item_id, is_default, state')
      .eq('organization_id', orgId),
    // Serie histórica del dólar oficial (argentinadatos) para el sparkline del
    // gadget. Si no está disponible devuelve [] (el sparkline no dibuja).
    fetchUsdRateHistory(),
  ]);
  t.lap('skeleton(11q)');

  // ── Fase 2.E (B7) — info de cada compuesto del catálogo para la lista de
  // Compras A: receta default (id/nombre = "marca"), total, madurez derivada
  // (peor estado entre componentes) y árbol para la cascada "Ver/Editar
  // composiciones". Readonly; el precio sale de la receta, nunca de un
  // supplier_price simple sobre el compuesto.
  // 058 — jerarquía canónica de mig 054 (competidores primero): oficial <
  // proyectado < desactualizado < manual_ot < sugerido < sin_precio. Antes este
  // mapa no contemplaba 'desactualizado' (lo colapsaba a sin_precio).
  const MATURITY_RANK: Record<string, number> = { oficial: 0, proyectado: 1, desactualizado: 2, manual_ot: 3, sugerido: 4, sin_precio: 5 };
  const COMP_STATE_TO_MAT: Record<string, string> = { oficial: 'oficial', proyectado: 'proyectado', desactualizado: 'desactualizado', manual: 'manual_ot', sugerido: 'sugerido', sin_precio: 'sin_precio' };
  // §5 — peor estado entre componentes (breakdown) + estado canónico de 3
  // valores del compuesto (display) vía compositeState (fuente única en lib).
  function deriveMaturity(comps: Array<{ price_state?: string; missing?: boolean }>): { worst: CompositeInfo['maturity']; state: CompositeState } {
    if (!comps.length) return { worst: 'sin_precio', state: 'sin_precio' };
    let worst = 'oficial';
    const maturities: string[] = [];
    for (const c of comps) {
      const m = c.missing ? 'sin_precio' : (COMP_STATE_TO_MAT[c.price_state ?? ''] ?? 'sin_precio');
      maturities.push(m);
      if ((MATURITY_RANK[m] ?? 5) > (MATURITY_RANK[worst] ?? 0)) worst = m;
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
      `items=${items?.length ?? 0} prices=${prices?.length ?? 0} | ` +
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
      compositeInfoByItemId={compositeInfoByItemId}
      usdRateInfo={  usdRateInfo}
      usdHistory={   usdHistory}
    />
  );
}

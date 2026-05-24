import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchOfficialUsdRate } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import PurchasesClient, { type CompositeTree, type CompositeTreeNode, type CompositeInfo } from './PurchasesClient';

// ── Fase 2.D.3 — árbol recursivo de un compuesto para el globo de revisión ────
// Construye el árbol recursivo de una receta (cap profundidad 5, igual que
// mig 041). Para cada componente simple resuelve si tiene oficial vigente;
// para cada componente compuesto baja por su receta default.
async function buildRecipeTree(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  recipeId: string,
  depth: number,
  seen: Set<string>,
): Promise<CompositeTreeNode[]> {
  if (depth > 5 || seen.has(recipeId)) {
    if (depth > 5) console.warn(`buildRecipeTree: profundidad >5 en receta ${recipeId} (anidado anómalo)`);
    return [];
  }
  seen.add(recipeId);

  const { data: comps } = await supabase
    .from('catalog_item_components')
    .select('id, component_item_id, quantity, display_order, brand_locked, brand_text, selected_supplier_price_id, selected_recipe_id, catalog_items!inner(id, kind, designation, unit_id)')
    .eq('recipe_id', recipeId)
    .eq('organization_id', orgId)
    .order('display_order');

  const nodes: CompositeTreeNode[] = [];
  for (const c of (comps ?? []) as Array<{
    id: string;
    component_item_id: string;
    quantity: number;
    brand_locked: boolean;
    brand_text: string | null;
    selected_supplier_price_id: string | null;
    selected_recipe_id: string | null;
    catalog_items: { id: string; kind: string; designation: string; unit_id: string | null } | { id: string; kind: string; designation: string; unit_id: string | null }[];
  }>) {
    const item = Array.isArray(c.catalog_items) ? c.catalog_items[0] : c.catalog_items;
    if (!item) continue;

    if (item.kind === 'composite') {
      // Fase 2.G (B9) — descender por la receta ELEGIDA del anidado si está set
      // (la action la valida al escribir); si no, por la is_default.
      let chosenRecipe: string | null = c.selected_recipe_id ?? null;
      if (!chosenRecipe) {
        const { data: def } = await supabase
          .from('catalog_item_recipes')
          .select('id')
          .eq('organization_id', orgId)
          .eq('composite_item_id', item.id)
          .eq('is_default', true)
          .maybeSingle();
        chosenRecipe = def?.id ?? null;
      }
      const children = chosenRecipe
        ? await buildRecipeTree(supabase, orgId, chosenRecipe, depth + 1, new Set(seen))
        : [];
      nodes.push({
        catalogItemId: item.id,
        designation: item.designation,
        kind: 'composite',
        quantity: Number(c.quantity),
        recipeId: chosenRecipe,
        children,
      });
    } else {
      // Fase 2.I (B1) — "Actualizado" sólo si hay oficial DE LA MARCA FIJA.
      let offQ = supabase
        .from('supplier_prices')
        .select('id')
        .eq('organization_id', orgId)
        .eq('catalog_item_id', item.id)
        .eq('source', 'oficial')
        .eq('active', true);
      if (c.brand_locked && c.brand_text && c.brand_text.trim()) {
        offQ = offQ.ilike('brand', c.brand_text.trim());
      }
      const { data: off } = await offQ.limit(1).maybeSingle();
      nodes.push({
        catalogItemId: item.id,
        designation: item.designation,
        kind: 'simple',
        quantity: Number(c.quantity),
        isOfficial: !!off?.id,
        unitId: item.unit_id ?? null,
        brandLocked: !!c.brand_locked,
        brandText: c.brand_text ?? null,
        componentId: c.id,
        selectedSupplierPriceId: c.selected_supplier_price_id ?? null,
      });
    }
  }
  return nodes;
}

export default async function ComprasAPage() {
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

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
      .select('id, request_id, catalog_item_id, budget_item_id, designation_snapshot, category_name_snapshot, family_code_snapshot, unit_symbol_snapshot, brand_snapshot, brand_locked_snapshot, supplier_locked_snapshot, current_source, current_price_ars, estimated_impact_ars, ot_note, status, resolved_supplier_price_id, resolved_at, superseded_at, superseded_by, cancelled_at, change_reason, derived_from_catalog_item_id, derived_from_supplier_price_id')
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
  ]);

  // Fase 2.D.3 — los request_items de componentes de un compuesto llevan
  // budget_item_id = el budget_item compuesto. Reconstruimos el árbol recursivo
  // de cada compuesto (receta → componentes → compuestos anidados → hojas) para
  // que Compras lo vea jerárquico en el globo de revisión y cargue el oficial
  // de cada hoja inline.
  const budgetItemIds = Array.from(
    new Set(
      ((requestItemsRaw ?? []) as { budget_item_id: string | null }[])
        .map((ri) => ri.budget_item_id)
        .filter((x): x is string => !!x),
    ),
  );
  const compositeTrees: CompositeTree[] = [];
  if (budgetItemIds.length > 0) {
    const { data: biRows } = await supabase
      .from('budget_items')
      .select('id, recipe_id, free_description')
      .in('id', budgetItemIds)
      .not('recipe_id', 'is', null);
    for (const b of (biRows ?? []) as { id: string; recipe_id: string; free_description: string | null }[]) {
      const tree = await buildRecipeTree(supabase, orgId, b.recipe_id, 0, new Set());
      compositeTrees.push({
        budgetItemId: b.id,
        recipeId: b.recipe_id,
        designation: b.free_description ?? 'Compuesto',
        nodes: tree,
      });
    }
  }

  // ── Fase 2.E (B7) — info de cada compuesto del catálogo para la lista de
  // Compras A: receta default (id/nombre = "marca"), total, madurez derivada
  // (peor estado entre componentes) y árbol para la cascada "Ver/Editar
  // composiciones". Readonly; el precio sale de la receta, nunca de un
  // supplier_price simple sobre el compuesto.
  const MATURITY_RANK: Record<string, number> = { oficial: 0, manual_ot: 1, proyectado: 2, sugerido: 3, sin_precio: 4 };
  const COMP_STATE_TO_MAT: Record<string, string> = { oficial: 'oficial', manual: 'manual_ot', proyectado: 'proyectado', sugerido: 'sugerido', sin_precio: 'sin_precio' };
  function deriveMaturity(comps: Array<{ price_state?: string; missing?: boolean }>): CompositeInfo['maturity'] {
    if (!comps.length) return 'sin_precio';
    let worst = 'oficial';
    for (const c of comps) {
      const m = c.missing ? 'sin_precio' : (COMP_STATE_TO_MAT[c.price_state ?? ''] ?? 'sin_precio');
      if ((MATURITY_RANK[m] ?? 4) > (MATURITY_RANK[worst] ?? 0)) worst = m;
    }
    return worst as CompositeInfo['maturity'];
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
  await Promise.all(compositeItemList.map(async (it) => {
    const recList = recipesByComposite.get(it.id) ?? [];
    const rec = defaultRecipeByComposite.get(it.id);
    if (!rec) {
      compositeInfoByItemId[it.id] = { recipeId: null, recipeName: null, total: 0, maturity: 'sin_precio', nodes: [], recipes: recList };
      return;
    }
    // Fase 2.J (T2) — la LISTA sólo necesita total + madurez (1 RPC por
    // compuesto). El ÁRBOL (nodes) NO se construye eager: era el costo grande
    // (~200 queries recursivas para 31 compuestos) que saturaba PostgREST en
    // cada router.refresh. Se carga al EXPANDIR la cascada (getRecipeCascade).
    // [FUTURO opcional] mig 046: una RPC batcheada compute_composite_totals(org)
    // colapsaría los 31 RPC en 1 — evaluar si en producción aún pesan.
    const { data: pr } = await supabase.rpc('compute_recipe_unit_price', { p_recipe_id: rec.id });
    const row = (Array.isArray(pr) ? pr[0] : pr) as { total?: number | string; components_resolved?: unknown } | null;
    const comps = (Array.isArray(row?.components_resolved) ? row!.components_resolved : []) as Array<{ price_state?: string; missing?: boolean }>;
    compositeInfoByItemId[it.id] = {
      recipeId: rec.id, recipeName: rec.name, total: Number(row?.total ?? 0),
      maturity: deriveMaturity(comps), nodes: [], recipes: recList,
    };
  }));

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
    />
  );
}

import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchOfficialUsdRate } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import PurchasesClient from './PurchasesClient';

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
        .select('id, designation, category_id, family_id, unit_id, cost_type')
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
      .select('id, name, composite_item_id')
      .eq('organization_id', orgId),
  ]);

  // Fase 2.D.3 — los request_items de componentes de un compuesto llevan
  // budget_item_id = el budget_item compuesto. Resolvemos cuáles de esos
  // budget_items son compuestos (recipe_id) para que Compras vea el agrupador
  // (ícono Stack2 + designación del compuesto) en el globo de revisión.
  const budgetItemIds = Array.from(
    new Set(
      ((requestItemsRaw ?? []) as { budget_item_id: string | null }[])
        .map((ri) => ri.budget_item_id)
        .filter((x): x is string => !!x),
    ),
  );
  let compositeBudgetItems: { id: string; designation: string }[] = [];
  if (budgetItemIds.length > 0) {
    const { data: biRows } = await supabase
      .from('budget_items')
      .select('id, recipe_id, free_description')
      .in('id', budgetItemIds)
      .not('recipe_id', 'is', null);
    compositeBudgetItems = ((biRows ?? []) as { id: string; free_description: string | null }[])
      .map((b) => ({ id: b.id, designation: b.free_description ?? 'Compuesto' }));
  }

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
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      recipes={      (recipesRaw      ?? []) as any}
      compositeBudgetItems={compositeBudgetItems}
      usdRateInfo={  usdRateInfo}
    />
  );
}

import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import type { RecipeState, RecipeComponentResolved, ComputeRecipePriceResult } from '@/types';
import OtSubNav from '../../_components/OtSubNav';
import CompositeEditorClient from './CompositeEditorClient';

export default async function CompositeEditorPage({
  params,
}: {
  params: Promise<{ compositeId: string }>;
}) {
  const { compositeId } = await params;
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  const supabase = await createServerSupabaseClient();

  const { data: composite } = await supabase
    .from('catalog_items')
    .select('id, designation, category_id, subcategory_id, family_id, unit_id, kind, notes')
    .eq('id', compositeId)
    .eq('organization_id', orgId)
    .eq('kind', 'composite')
    .maybeSingle();

  if (!composite) notFound();

  const [
    { data: recipes },
    { data: categories },
    { data: families },
    { data: subcategoryFamilies },
    { data: units },
    { data: allItemsSlim },
    { data: supplierPrices },
    { data: suppliers },
  ] = await Promise.all([
    supabase
      .from('catalog_item_recipes')
      .select('id, name, is_default, state, created_at, updated_at')
      .eq('composite_item_id', compositeId)
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_families')
      .select('id, name, category_id, kind')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id, family_id')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_units')
      .select('id, symbol, name')
      .eq('organization_id', orgId)
      .order('symbol'),
    fetchAllRows<{
      id: string;
      designation: string;
      category_id: string;
      family_id: string | null;
      unit_id: string | null;
      kind: 'simple' | 'composite';
    }>(() =>
      supabase
        .from('catalog_items')
        .select('id, designation, category_id, family_id, unit_id, kind')
        .eq('organization_id', orgId)
        .order('designation'),
    ),
    fetchAllRows<{
      catalog_item_id: string;
      supplier_id: string | null;
      brand: string | null;
      net_price: number;
      currency: string;
      usd_rate: number | null;
      pack_quantity: number | null;
    }>(() =>
      supabase
        .from('supplier_prices')
        .select('catalog_item_id, supplier_id, brand, net_price, currency, usd_rate, pack_quantity')
        .eq('organization_id', orgId)
        .eq('source', 'oficial')
        .eq('active', true),
    ),
    supabase
      .from('suppliers')
      .select('id, name')
      .eq('organization_id', orgId),
  ]);

  // Componentes filtrados por las recipe_ids del compuesto actual.
  const recipeIds = (recipes ?? []).map((r) => r.id);
  type ComponentRow = {
    id: string;
    recipe_id: string;
    component_item_id: string;
    quantity: number;
    brand_locked: boolean;
    brand_text: string | null;
    supplier_locked: boolean;
    supplier_id: string | null;
    notes: string | null;
    display_order: number;
    created_at: string;
  };
  let components: ComponentRow[] = [];
  if (recipeIds.length > 0) {
    const { data: realComps } = await supabase
      .from('catalog_item_components')
      .select('id, recipe_id, component_item_id, quantity, brand_locked, brand_text, supplier_locked, supplier_id, notes, display_order, created_at')
      .eq('organization_id', orgId)
      .in('recipe_id', recipeIds)
      .order('display_order', { ascending: true });
    components = (realComps ?? []) as ComponentRow[];
  }

  // Calcular precio resuelto por receta (en serie; N es muy chico, max ~5 recetas).
  const recipePrices: Record<string, ComputeRecipePriceResult | null> = {};
  for (const r of recipes ?? []) {
    const { data } = await supabase.rpc('compute_recipe_unit_price', { p_recipe_id: r.id });
    const row = Array.isArray(data) ? data[0] : data;
    recipePrices[r.id] = row
      ? {
          total: Number(row.total ?? 0),
          components_resolved: (row.components_resolved ?? []) as RecipeComponentResolved[],
          missing_count: Number(row.missing_count ?? 0),
          is_ready: Boolean(row.is_ready),
        }
      : null;
  }

  return (
    <>
      <OtSubNav />
      <CompositeEditorClient
        composite={composite as {
          id: string;
          designation: string;
          category_id: string;
          subcategory_id: string;
          family_id: string | null;
          unit_id: string | null;
          kind: 'simple' | 'composite';
          notes: string | null;
        }}
        recipes={(recipes ?? []) as {
          id: string;
          name: string;
          is_default: boolean;
          state: RecipeState;
          created_at: string;
          updated_at: string;
        }[]}
        components={components}
        recipePrices={recipePrices}
        categories={(categories ?? []) as { id: string; name: string }[]}
        families={(families ?? []) as { id: string; name: string; category_id: string; kind: string }[]}
        subcategoryFamilies={(subcategoryFamilies ?? []) as { subcategory_id: string; family_id: string }[]}
        units={(units ?? []) as { id: string; symbol: string; name: string }[]}
        allItems={allItemsSlim ?? []}
        supplierPrices={supplierPrices ?? []}
        suppliers={(suppliers ?? []) as { id: string; name: string }[]}
      />
    </>
  );
}

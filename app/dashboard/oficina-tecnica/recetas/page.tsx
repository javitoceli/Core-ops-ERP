import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import OtSubNav from '../_components/OtSubNav';
import RecipesDashboardClient from './RecipesDashboardClient';

export default async function RecipesDashboardPage() {
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  const supabase = await createServerSupabaseClient();

  // Compuestos: catalog_items kind='composite' + recipes + components.
  // El catálogo total puede pasar 1000 → usamos fetchAllRows.
  const [
    { data: composites },
    { data: recipes },
    { data: components },
    { data: categories },
    { data: families },
    { data: units },
  ] = await Promise.all([
    fetchAllRows<{
      id: string;
      designation: string;
      category_id: string;
      family_id: string | null;
      unit_id: string | null;
    }>(() =>
      supabase
        .from('catalog_items')
        .select('id, designation, category_id, family_id, unit_id')
        .eq('organization_id', orgId)
        .eq('kind', 'composite')
        .order('designation'),
    ),
    fetchAllRows<{
      id: string;
      composite_item_id: string;
      name: string;
      is_default: boolean;
      state: 'borrador' | 'pendiente' | 'listo';
    }>(() =>
      supabase
        .from('catalog_item_recipes')
        .select('id, composite_item_id, name, is_default, state')
        .eq('organization_id', orgId),
    ),
    fetchAllRows<{ id: string; recipe_id: string }>(() =>
      supabase
        .from('catalog_item_components')
        .select('id, recipe_id')
        .eq('organization_id', orgId),
    ),
    supabase
      .from('catalog_categories')
      .select('id, name, display_order')
      .eq('organization_id', orgId)
      .order('display_order'),
    supabase
      .from('catalog_families')
      .select('id, name, category_id, kind')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_units')
      .select('id, symbol')
      .eq('organization_id', orgId),
  ]);

  return (
    <>
      <OtSubNav />
      <RecipesDashboardClient
        composites={composites ?? []}
        recipes={recipes ?? []}
        components={components ?? []}
        categories={(categories ?? []) as { id: string; name: string; display_order: number }[]}
        families={(families ?? []) as { id: string; name: string; category_id: string; kind: string }[]}
        units={(units ?? []) as { id: string; symbol: string }[]}
      />
    </>
  );
}

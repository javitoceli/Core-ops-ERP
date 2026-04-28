import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import CatalogClient from './CatalogClient';

export default async function CatalogoPage() {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id, role')
    .eq('user_id', user.id)
    .maybeSingle();

  if (!membership) redirect('/setup');

  const orgId   = membership.organization_id as string;
  const isAdmin = (membership.role as string) === 'admin';

  const [
    { data: categories },
    { data: subcategories },
    { data: families },
    { data: subfamilies },
    { data: units },
    { data: items },
  ] = await Promise.all([
    supabase
      .from('catalog_categories')
      .select('id, name, active')
      .eq('organization_id', orgId)
      .order('display_order'),
    supabase
      .from('catalog_subcategories')
      .select('id, category_id, name, active')
      .eq('organization_id', orgId)
      .order('display_order'),
    supabase
      .from('catalog_families')
      .select('id, code, name, active')
      .eq('organization_id', orgId)
      .order('code'),
    supabase
      .from('catalog_subcategory_families')
      .select('id, subcategory_id, family_id')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_units')
      .select('id, symbol, name, active')
      .eq('organization_id', orgId)
      .order('symbol'),
    supabase
      .from('catalog_items')
      .select('id, internal_code, category_id, subcategory_id, family_id, designation, unit_id, cost_type, status')
      .eq('organization_id', orgId)
      .order('designation'),
  ]);

  return (
    <CatalogClient
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      categories={   (categories   ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      subcategories={(subcategories ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      families={     (families     ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      subfamilies={  (subfamilies  ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      units={        (units        ?? []) as any}
      // eslint-disable-next-line @typescript-eslint/no-explicit-any
      items={        (items        ?? []) as any}
      isAdmin={isAdmin}
    />
  );
}

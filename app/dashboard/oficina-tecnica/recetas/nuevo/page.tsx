import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import OtSubNav from '../../_components/OtSubNav';
import NewCompositeForm from './NewCompositeForm';

export default async function NewCompositePage() {
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  const supabase = await createServerSupabaseClient();

  const [
    { data: categories },
    { data: families },
    { data: units },
  ] = await Promise.all([
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('display_order'),
    supabase
      .from('catalog_families')
      .select('id, name, category_id, kind, active')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('name'),
    supabase
      .from('catalog_units')
      .select('id, symbol, name')
      .eq('organization_id', orgId)
      .order('symbol'),
  ]);

  return (
    <>
      <OtSubNav />
      <NewCompositeForm
        categories={(categories ?? []) as { id: string; name: string }[]}
        families={(families ?? []) as { id: string; name: string; category_id: string; kind: string }[]}
        units={(units ?? []) as { id: string; symbol: string; name: string }[]}
      />
    </>
  );
}

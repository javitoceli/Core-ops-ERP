import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import GerenciaClient from './GerenciaClient';
import type {
  ProjectRow, RevisionRow, LevelRow, TypologyRow,
  ItemRow, SectionRow, CategoryRow,
} from './types';

export default async function GerenciaPage() {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!membership) redirect('/setup');

  const orgId = membership.organization_id as string;

  const [
    { data: projectsRaw },
    { data: revisionsRaw },
    { data: levelsRaw },
    { data: typologiesRaw },
    { data: itemsRaw },
    { data: sectionsRaw },
    { data: categoriesRaw },
  ] = await Promise.all([
    supabase
      .from('projects')
      .select('id, name, client, rubro, cotizante, status, operating_area, created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase
      .from('budget_revisions')
      .select('id, project_id, revision_number, name, status, created_at')
      .eq('organization_id', orgId)
      .order('revision_number', { ascending: false }),
    supabase
      .from('budget_levels')
      .select('id, revision_id, name, description, multiplier, display_order')
      .eq('organization_id', orgId)
      .order('display_order', { ascending: true }),
    supabase
      .from('budget_typologies')
      .select('id, level_id, name, multiplier')
      .eq('organization_id', orgId),
    supabase
      .from('budget_items')
      .select('id, typology_id, subcategory_key, family_code, free_description, quantity_base, unit_price')
      .eq('organization_id', orgId),
    supabase
      .from('budget_revision_compute_sections')
      .select('revision_id, catalog_category_id, cost_type, display_order'),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId),
  ]);

  return (
    <GerenciaClient
      projects={(projectsRaw ?? []) as ProjectRow[]}
      revisions={(revisionsRaw ?? []) as RevisionRow[]}
      levels={(levelsRaw ?? []) as LevelRow[]}
      typologies={(typologiesRaw ?? []) as TypologyRow[]}
      items={(itemsRaw ?? []) as ItemRow[]}
      sections={(sectionsRaw ?? []) as SectionRow[]}
      categories={(categoriesRaw ?? []) as CategoryRow[]}
    />
  );
}

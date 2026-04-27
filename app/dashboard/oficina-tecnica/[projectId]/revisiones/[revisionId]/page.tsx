import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { RevisionStatus } from '@/types';
import RevisionWorkspace from './RevisionWorkspace';
import type { ManualItemRow } from './SubcategoryComputeSection';

// ── Tipos locales (shape esperada de Supabase) ────────────────────────────────

type TypologyRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
};

type LevelRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
  budget_typologies: TypologyRow[];
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function RevisionComputePage({
  params,
}: {
  params: Promise<{ projectId: string; revisionId: string }>;
}) {
  const { projectId, revisionId } = await params;
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!membership) redirect('/setup');

  const { data: revision } = await supabase
    .from('budget_revisions')
    .select('id, revision_number, name, status, project_id')
    .eq('id', revisionId)
    .eq('organization_id', membership.organization_id)
    .maybeSingle();

  if (!revision || revision.project_id !== projectId) notFound();

  const { data: project } = await supabase
    .from('projects')
    .select('id, name, client')
    .eq('id', projectId)
    .maybeSingle();

  if (!project) notFound();

  const { data: levelsRaw } = await supabase
    .from('budget_levels')
    .select('id, name, description, multiplier, display_order, budget_typologies(id, name, description, multiplier, display_order)')
    .eq('revision_id', revisionId)
    .order('display_order', { ascending: true });

  const levels = (levelsRaw as LevelRow[] | null) ?? [];
  levels.forEach((lvl) => {
    lvl.budget_typologies?.sort((a, b) => a.display_order - b.display_order);
  });

  // Items manuales para todas las tipologías de la revisión
  const typologyIds = levels.flatMap((l) => l.budget_typologies.map((t) => t.id));
  let items: ManualItemRow[] = [];
  if (typologyIds.length > 0) {
    const { data: itemsRaw } = await supabase
      .from('budget_items')
      .select(
        'id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order'
      )
      .in('typology_id', typologyIds)
      .order('display_order', { ascending: true });
    items = (itemsRaw as ManualItemRow[] | null) ?? [];
  }

  return (
    <RevisionWorkspace
      projectId={projectId}
      revisionId={revisionId}
      project={project}
      revision={{ ...revision, status: revision.status as RevisionStatus }}
      levels={levels}
      items={items}
    />
  );
}

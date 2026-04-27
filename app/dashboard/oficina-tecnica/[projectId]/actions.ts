'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export async function createRevision(projectId: string, formData: FormData) {
  const supabase = await createServerSupabaseClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!membership) return { error: 'Sin organización' };

  // Verificar que el proyecto pertenece a la organización del usuario
  const { data: project } = await supabase
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .eq('organization_id', membership.organization_id)
    .maybeSingle();
  if (!project) return { error: 'Proyecto no encontrado' };

  // Calcular el próximo número de revisión
  const { data: lastRev } = await supabase
    .from('budget_revisions')
    .select('revision_number')
    .eq('project_id', projectId)
    .order('revision_number', { ascending: false })
    .limit(1)
    .maybeSingle();

  const nextNumber = lastRev !== null ? lastRev.revision_number + 1 : 0;
  const name = (formData.get('name') as string)?.trim() || null;

  const { error } = await supabase.from('budget_revisions').insert({
    organization_id: membership.organization_id,
    project_id: projectId,
    revision_number: nextNumber,
    name,
    created_by: user.id,
  });

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}`);
  return { success: true };
}

'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';

export async function createProject(formData: FormData) {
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

  const name = (formData.get('name') as string)?.trim();
  const client = (formData.get('client') as string)?.trim() || null;
  const cotizante = (formData.get('cotizante') as string)?.trim() || null;
  const description = (formData.get('description') as string)?.trim() || null;

  if (!name) return { error: 'El nombre del proyecto es obligatorio' };

  // Área operativa explícita — reemplaza la heurística por nombre en Gerencia
  const VALID_AREAS = ['oficina_tecnica_privada', 'oficina_tecnica_publica'] as const;
  const rawArea = (formData.get('operating_area') as string) ?? 'oficina_tecnica_privada';
  const operating_area = (VALID_AREAS as readonly string[]).includes(rawArea)
    ? rawArea
    : 'oficina_tecnica_privada';

  const { error } = await supabase.from('projects').insert({
    organization_id: membership.organization_id,
    name,
    client,
    cotizante,
    description,
    operating_area,
    created_by: user.id,
  });

  if (error) return { error: error.message };

  revalidatePath('/dashboard/oficina-tecnica');
  return { success: true };
}

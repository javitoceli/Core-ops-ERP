'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';

async function getOrgId(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>, userId: string) {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.organization_id ?? null;
}

export async function createLevel(
  projectId: string,
  revisionId: string,
  formData: FormData
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: revision } = await supabase
    .from('budget_revisions')
    .select('id')
    .eq('id', revisionId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!revision) return { error: 'Revisión no encontrada' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { data: last } = await supabase
    .from('budget_levels')
    .select('display_order')
    .eq('revision_id', revisionId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from('budget_levels').insert({
    organization_id: orgId,
    revision_id: revisionId,
    name,
    description,
    multiplier,
    display_order: last !== null ? last.display_order + 1 : 0,
  });

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function createBudgetItem(
  projectId: string,
  revisionId: string,
  typologyId: string,
  subcategoryKey: string,
  formData: FormData
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: typology } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', typologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!typology) return { error: 'Tipología no encontrada' };

  const free_description = (formData.get('free_description') as string)?.trim();
  if (!free_description) return { error: 'La designación es obligatoria' };

  const family_code       = (formData.get('family_code')       as string)?.trim() || null;
  const brand             = (formData.get('brand')             as string)?.trim() || null;
  const unit_symbol       = (formData.get('unit_symbol')       as string)?.trim() || null;
  const notes             = (formData.get('notes')             as string)?.trim() || null;
  const catalog_item_id   = (formData.get('catalog_item_id')   as string)?.trim() || null;
  const supplier_price_id = (formData.get('supplier_price_id') as string)?.trim() || null;

  const quantity_base = parseFloat(formData.get('quantity_base') as string) || 0;
  const unit_price_raw = formData.get('unit_price') as string | null;
  const unit_price =
    unit_price_raw == null || unit_price_raw === '' ? null : parseFloat(unit_price_raw);

  const { data: last } = await supabase
    .from('budget_items')
    .select('display_order')
    .eq('typology_id', typologyId)
    .eq('subcategory_key', subcategoryKey)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from('budget_items').insert({
    organization_id: orgId,
    typology_id: typologyId,
    subcategory_key: subcategoryKey,
    free_description,
    family_code,
    brand,
    unit_symbol,
    quantity_base,
    unit_price,
    notes,
    catalog_item_id,
    supplier_price_id,
    display_order: last !== null ? last.display_order + 1 : 0,
  });

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function updateLevel(
  projectId: string,
  revisionId: string,
  levelId: string,
  formData: FormData
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: level } = await supabase
    .from('budget_levels')
    .select('id')
    .eq('id', levelId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!level) return { error: 'Nivel no encontrado' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { error } = await supabase
    .from('budget_levels')
    .update({ name, description, multiplier })
    .eq('id', levelId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function updateTypology(
  projectId: string,
  revisionId: string,
  typologyId: string,
  formData: FormData
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: typology } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', typologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!typology) return { error: 'Tipología no encontrada' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { error } = await supabase
    .from('budget_typologies')
    .update({ name, description, multiplier })
    .eq('id', typologyId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function updateBudgetItem(
  projectId: string,
  revisionId: string,
  itemId: string,
  formData: FormData
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: item } = await supabase
    .from('budget_items')
    .select('id')
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!item) return { error: 'Ítem no encontrado' };

  const free_description = (formData.get('free_description') as string)?.trim();
  if (!free_description) return { error: 'La designación es obligatoria' };

  const family_code = (formData.get('family_code') as string)?.trim() || null;
  const brand = (formData.get('brand') as string)?.trim() || null;
  const unit_symbol = (formData.get('unit_symbol') as string)?.trim() || null;
  const notes = (formData.get('notes') as string)?.trim() || null;
  const quantity_base = parseFloat(formData.get('quantity_base') as string) || 0;
  const unit_price_raw = formData.get('unit_price') as string | null;
  const unit_price =
    unit_price_raw == null || unit_price_raw === '' ? null : parseFloat(unit_price_raw);

  const { error } = await supabase
    .from('budget_items')
    .update({ free_description, family_code, brand, unit_symbol, notes, quantity_base, unit_price })
    .eq('id', itemId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function deleteBudgetItem(
  projectId: string,
  revisionId: string,
  itemId: string
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: item } = await supabase
    .from('budget_items')
    .select('id')
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!item) return { error: 'Ítem no encontrado' };

  const { error } = await supabase.from('budget_items').delete().eq('id', itemId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

export async function createTypology(
  projectId: string,
  revisionId: string,
  levelId: string,
  formData: FormData
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { data: level } = await supabase
    .from('budget_levels')
    .select('id')
    .eq('id', levelId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!level) return { error: 'Nivel no encontrado' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { data: last } = await supabase
    .from('budget_typologies')
    .select('display_order')
    .eq('level_id', levelId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase.from('budget_typologies').insert({
    organization_id: orgId,
    level_id: levelId,
    name,
    description,
    multiplier,
    display_order: last !== null ? last.display_order + 1 : 0,
  });

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

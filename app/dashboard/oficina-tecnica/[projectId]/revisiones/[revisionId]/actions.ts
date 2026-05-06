'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { CostType } from '@/types';
import { COST_TYPES } from '@/lib/constants';
import { perfStart } from '@/lib/perf';

async function getOrgId(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>, userId: string) {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.organization_id ?? null;
}

// ── addRevisionComputeSection ────────────────────────────────────────────────
// Agrega manualmente una sección a la revisión (categoría real del catálogo).
// Falla si ya existe una sección con esa categoría (unique constraint en DB).

export async function addRevisionComputeSection(
  projectId: string,
  revisionId: string,
  formData: FormData,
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

  const categoryId = (formData.get('catalog_category_id') as string)?.trim();
  if (!categoryId) return { error: 'Categoría requerida' };

  const costType = (formData.get('cost_type') as string) ?? 'material';
  if (!COST_TYPES.includes(costType as CostType))
    return { error: 'Tipo de costo inválido' };

  // Verificar que la categoría pertenece a la org
  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('id')
    .eq('id', categoryId)
    .eq('organization_id', orgId)
    .eq('active', true)
    .maybeSingle();
  if (!cat) return { error: 'Categoría no encontrada o inactiva' };

  // display_order = max + 1
  const { data: last } = await supabase
    .from('budget_revision_compute_sections')
    .select('display_order')
    .eq('revision_id', revisionId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase
    .from('budget_revision_compute_sections')
    .insert({
      organization_id: orgId,
      revision_id: revisionId,
      catalog_category_id: categoryId,
      cost_type: costType,
      display_order: last ? last.display_order + 1 : 0,
      // Default 15% Varios para material, 0 para resto.
      varios_pct: costType === 'material' ? 0.15 : 0,
    });

  if (error) {
    if (error.code === '23505')
      return { error: 'Esa categoría ya está agregada a la revisión' };
    return { error: error.message };
  }

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
}

// ── updateSectionVariosPct ───────────────────────────────────────────────────
// Actualiza el % "Varios" de una sección de cómputo. pct viene como número
// 0..1 (ej: 0.15 = 15%). Bloqueado si la revisión está cerrada.

export async function updateSectionVariosPct(
  projectId: string,
  revisionId: string,
  sectionId: string,
  pct: number,
) {
  const t = perfStart('action:updateSectionVariosPct');
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };
  t.lap('auth+org');

  if (!Number.isFinite(pct) || pct < 0 || pct > 1) {
    return { error: 'Porcentaje fuera de rango (0..1)' };
  }

  const rounded = Math.round(pct * 10000) / 10000;

  const { error } = await supabase
    .from('budget_revision_compute_sections')
    .update({ varios_pct: rounded })
    .eq('id', sectionId)
    .eq('revision_id', revisionId)
    .eq('organization_id', orgId);
  t.lap('update');

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  t.end();
  return { success: true };
}

// ── removeRevisionComputeSection ─────────────────────────────────────────────
// Quita una sección de la revisión. Los items con subcategory_key igual a la
// categoría quedan huérfanos (visibles en _unclassified).

export async function removeRevisionComputeSection(
  projectId: string,
  revisionId: string,
  sectionId: string,
) {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const { error } = await supabase
    .from('budget_revision_compute_sections')
    .delete()
    .eq('id', sectionId)
    .eq('revision_id', revisionId)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true };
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
  const t = perfStart('action:createBudgetItem');
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };
  t.lap('auth+org');

  const { data: typology } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', typologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!typology) return { error: 'Tipología no encontrada' };
  t.lap('check-typology');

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

  // .select(...).single() devuelve la fila recién insertada para que el
  // cliente pueda hacer update local sin router.refresh().
  const { data: row, error } = await supabase
    .from('budget_items')
    .insert({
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
    })
    .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order, catalog_item_id')
    .single();
  t.lap('insert');

  if (error) return { error: error.message };

  // revalidatePath: invalida el cache del segmento para que la PRÓXIMA
  // visita server-side traiga datos frescos. NO dispara nada ahora — el
  // cliente ya recibe la fila y actualiza state local sin refresh.
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  t.end();
  return { success: true, row };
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

  const { data: row, error } = await supabase
    .from('budget_items')
    .update({ free_description, family_code, brand, unit_symbol, notes, quantity_base, unit_price })
    .eq('id', itemId)
    .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order, catalog_item_id')
    .single();

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true, row };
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
  return { success: true, id: itemId };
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

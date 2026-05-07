'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { CostType } from '@/types';
import { COST_TYPES } from '@/lib/constants';

const REVALIDATE = '/dashboard/catalogo';

async function getOrgId(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.organization_id ?? null;
}

/**
 * Busca la subcategoría interna de una categoría, o la crea si no existe.
 * Las subcategorías son transparentes al usuario — la UI expone solo
 * Categoría → Familia/Código → Ítem.
 */
async function findOrCreateSubcategory(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  categoryId: string,
): Promise<string | null> {
  const { data: existing } = await supabase
    .from('catalog_subcategories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', categoryId)
    .limit(1)
    .maybeSingle();
  if (existing) return existing.id;

  // No existe: crear subcategoría con el nombre de la categoría
  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('name')
    .eq('id', categoryId)
    .maybeSingle();

  const { data: newSub } = await supabase
    .from('catalog_subcategories')
    .insert({
      organization_id: orgId,
      category_id: categoryId,
      name: cat?.name ?? 'General',
      display_order: 0,
    })
    .select('id')
    .single();
  return newSub?.id ?? null;
}

export async function createCategory(formData: FormData) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const { data: last } = await supabase
    .from('catalog_categories')
    .select('display_order')
    .eq('organization_id', orgId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: newCat, error } = await supabase
    .from('catalog_categories')
    .insert({
      organization_id: orgId,
      name,
      display_order: (last?.display_order ?? -1) + 1,
    })
    .select('id')
    .single();

  if (error) return { error: error.message };

  // Auto-crear subcategoría interna (no visible en UI)
  const { data: newSub } = await supabase
    .from('catalog_subcategories')
    .insert({
      organization_id: orgId,
      category_id: newCat.id,
      name,
      display_order: 0,
    })
    .select('id')
    .single();

  // Auto-crear familia especial "Varios <name>" + linkear a subcategoría
  // Idempotente: si por alguna razón ya existe (race / re-run), no falla.
  if (newSub) {
    await ensureVariosFamily(supabase, orgId, newCat.id, name, newSub.id);
  }

  revalidatePath(REVALIDATE);
  return { success: true };
}

/**
 * Crea (si no existe) la familia especial "Varios <category>" para una
 * categoría dada y la vincula a la subcategoría interna pasada.
 * El code se genera como VAR-<slug>, con sufijo numérico si choca con
 * otra familia ya creada en la org.
 */
async function ensureVariosFamily(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  categoryId: string,
  categoryName: string,
  subcategoryId: string,
): Promise<void> {
  // ¿Ya existe la Varios para esta categoría?
  const { data: existing } = await supabase
    .from('catalog_families')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', categoryId)
    .eq('kind', 'varios')
    .maybeSingle();
  if (existing) return;

  // Generar code base
  const slug = categoryName
    .toUpperCase()
    .normalize('NFD')
    .replace(/[̀-ͯ]/g, '') // strip diacríticos
    .replace(/[^A-Z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '');
  const baseCode = slug ? `VAR-${slug}` : 'VAR';

  // Resolver colisión con (organization_id, code) unique
  let code = baseCode;
  let suffix = 1;
  // Cap razonable; si la org tiene >50 colisiones algo está mal.
  for (let i = 0; i < 50; i++) {
    const { data: clash } = await supabase
      .from('catalog_families')
      .select('id')
      .eq('organization_id', orgId)
      .eq('code', code)
      .maybeSingle();
    if (!clash) break;
    suffix += 1;
    code = `${baseCode}-${suffix}`;
  }

  const { data: newFam } = await supabase
    .from('catalog_families')
    .insert({
      organization_id: orgId,
      code,
      name: `Varios ${categoryName}`,
      kind: 'varios',
      category_id: categoryId,
      active: true,
    })
    .select('id')
    .single();
  if (!newFam) return;

  // Linkear a la subcategoría interna (idempotente vía unique)
  await supabase
    .from('catalog_subcategory_families')
    .insert({
      organization_id: orgId,
      subcategory_id: subcategoryId,
      family_id: newFam.id,
    });
}

export async function createFamily(formData: FormData) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const code = (formData.get('code') as string)?.trim();
  if (!code) return { error: 'El código es obligatorio' };
  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  // Resolver o crear subcategoría interna para esta categoría
  const subcategoryId = await findOrCreateSubcategory(supabase, orgId, category_id);
  if (!subcategoryId) return { error: 'No se pudo resolver la subcategoría interna' };

  const { data: newFam, error } = await supabase
    .from('catalog_families')
    .insert({ organization_id: orgId, code, name })
    .select('id')
    .single();

  if (error) return { error: error.message };

  // Vincular familia a la subcategoría de la categoría
  const { error: linkErr } = await supabase
    .from('catalog_subcategory_families')
    .insert({
      organization_id: orgId,
      subcategory_id: subcategoryId,
      family_id: newFam.id,
    });

  if (linkErr) return { error: linkErr.message };

  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function createUnit(formData: FormData) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const symbol = (formData.get('symbol') as string)?.trim();
  if (!symbol) return { error: 'El símbolo es obligatorio' };
  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const { error } = await supabase.from('catalog_units').insert({
    organization_id: orgId,
    symbol,
    name,
  });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function createCatalogItem(formData: FormData) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const cost_type    = (formData.get('cost_type') as string)?.trim()     || 'material';
  const internal_code = (formData.get('internal_code') as string)?.trim() || null;
  const family_id    = (formData.get('family_id') as string)?.trim()     || null;
  const unit_id      = (formData.get('unit_id') as string)?.trim()       || null;
  const notes        = (formData.get('notes') as string)?.trim()          || null;

  // Resolver subcategory_id: primero desde la familia, luego desde la categoría
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    subcategory_id = await findOrCreateSubcategory(supabase, orgId, category_id);
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría para este ítem' };

  const { error } = await supabase.from('catalog_items').insert({
    organization_id: orgId,
    internal_code,
    category_id,
    subcategory_id,
    family_id: family_id || null,
    designation,
    unit_id: unit_id || null,
    cost_type,
    notes,
    status: 'sin_precio',
  });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

// ── Presets de cómputo (load_templates) ─────────────────────────────────────
// Un preset agrupa categorías reales del catálogo con cost_type y display_order.
// Editar un preset NO afecta revisiones ya creadas (ADR-016).

export async function createPreset(formData: FormData) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };

  const { error } = await supabase.from('load_templates').insert({
    organization_id: orgId,
    name,
    active: true,
  });

  if (error) {
    if (error.code === '23505') return { error: 'Ya existe un preset con ese nombre' };
    return { error: error.message };
  }

  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function addPresetSection(formData: FormData) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  const template_id = (formData.get('template_id') as string)?.trim();
  if (!template_id) return { error: 'Preset requerido' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'Categoría requerida' };

  const cost_type = (formData.get('cost_type') as string) ?? 'material';
  if (!COST_TYPES.includes(cost_type as CostType))
    return { error: 'Tipo de costo inválido' };

  // Verificar pertenencia
  const { data: tpl } = await supabase
    .from('load_templates')
    .select('id')
    .eq('id', template_id)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!tpl) return { error: 'Preset no encontrado' };

  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('id')
    .eq('id', category_id)
    .eq('organization_id', orgId)
    .eq('active', true)
    .maybeSingle();
  if (!cat) return { error: 'Categoría no encontrada o inactiva' };

  // display_order = max + 1 dentro del preset
  const { data: last } = await supabase
    .from('load_template_subcategories')
    .select('display_order')
    .eq('template_id', template_id)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { error } = await supabase
    .from('load_template_subcategories')
    .insert({
      template_id,
      category_id,
      cost_type,
      display_order: last ? last.display_order + 1 : 0,
    });

  if (error) {
    if (error.code === '23505')
      return { error: 'Esa categoría ya está en el preset' };
    return { error: error.message };
  }

  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function removePresetSection(sectionId: string) {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };

  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' };

  // RLS via template → org. Verificar antes de borrar.
  const { data: row } = await supabase
    .from('load_template_subcategories')
    .select('id, load_templates!inner(organization_id)')
    .eq('id', sectionId)
    .maybeSingle();
  if (!row) return { error: 'Sección no encontrada' };

  const { error } = await supabase
    .from('load_template_subcategories')
    .delete()
    .eq('id', sectionId);

  if (error) return { error: error.message };

  revalidatePath(REVALIDATE);
  return { success: true };
}

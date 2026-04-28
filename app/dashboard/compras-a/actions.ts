'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';

const REVALIDATE = '/dashboard/compras-a';

async function getCtx() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { supabase, user: null, orgId: null };
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  return { supabase, user, orgId: data?.organization_id ?? null };
}

/** Busca o crea la subcategoría interna de una categoría (igual que en catálogo). */
async function findOrCreateSubcat(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  orgId: string,
  categoryId: string,
): Promise<string | null> {
  const { data } = await supabase
    .from('catalog_subcategories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', categoryId)
    .limit(1)
    .maybeSingle();
  if (data) return data.id;

  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('name')
    .eq('id', categoryId)
    .maybeSingle();
  const { data: sub } = await supabase
    .from('catalog_subcategories')
    .insert({
      organization_id: orgId,
      category_id: categoryId,
      name: cat?.name ?? 'General',
      display_order: 0,
    })
    .select('id')
    .single();
  return sub?.id ?? null;
}

export async function createSupplier(formData: FormData) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const name    = (formData.get('name')    as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };
  const contact = (formData.get('contact') as string)?.trim() || null;

  const { error } = await supabase
    .from('suppliers')
    .insert({ organization_id: orgId, name, contact });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/**
 * Crea un ítem de catálogo dentro de la familia y categoría seleccionadas.
 * Revalida también /dashboard/catalogo para mantener consistencia.
 */
export async function createPurchaseItem(formData: FormData) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const family_id  = (formData.get('family_id')  as string)?.trim() || null;
  const unit_id    = (formData.get('unit_id')    as string)?.trim() || null;
  const cost_type  = (formData.get('cost_type')  as string)?.trim() || 'material';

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
    subcategory_id = await findOrCreateSubcat(supabase, orgId, category_id);
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría interna' };

  const { error } = await supabase.from('catalog_items').insert({
    organization_id: orgId,
    designation,
    category_id,
    subcategory_id,
    family_id,
    unit_id,
    cost_type,
    status: 'sin_precio',
  });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  revalidatePath('/dashboard/catalogo');
  return { success: true };
}

export async function addSupplierPrice(formData: FormData) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const catalog_item_id = (formData.get('catalog_item_id') as string)?.trim();
  if (!catalog_item_id) return { error: 'Ítem requerido' };

  const unit_price_raw = parseFloat(formData.get('unit_price') as string);
  if (isNaN(unit_price_raw) || unit_price_raw < 0) return { error: 'Precio inválido' };

  const supplier_id  = (formData.get('supplier_id')  as string)?.trim() || null;
  const brand        = (formData.get('brand')         as string)?.trim() || null;
  const currency     = (formData.get('currency')      as string)?.trim() || 'ARS';
  const discount_pct = parseFloat(formData.get('discount_pct') as string) || 0;
  const price_date   = (formData.get('price_date')   as string)?.trim()
    || new Date().toISOString().slice(0, 10);
  const notes        = (formData.get('notes')         as string)?.trim() || null;

  // Cotización para precios USD — requerida para comparación correcta vs ARS
  const usd_rate_raw = currency === 'USD'
    ? parseFloat(formData.get('usd_rate') as string)
    : null;
  if (currency === 'USD' && (isNaN(usd_rate_raw!) || usd_rate_raw! <= 0))
    return { error: 'La cotización USD es requerida para precios en dólares' };
  const usd_rate = usd_rate_raw ?? null;

  const { error } = await supabase.from('supplier_prices').insert({
    organization_id: orgId,
    catalog_item_id,
    supplier_id,
    brand,
    currency,
    unit_price:    unit_price_raw,
    discount_pct,
    price_date,
    notes,
    usd_rate,
  });

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

export async function deactivatePrice(priceId: string) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const { error } = await supabase
    .from('supplier_prices')
    .update({ active: false })
    .eq('id', priceId)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

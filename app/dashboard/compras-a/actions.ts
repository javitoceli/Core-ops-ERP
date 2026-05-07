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

// ── promoteManualItemToVarios ────────────────────────────────────────────────
// Toma un budget_item manual (sin catalog_item_id) cargado en OT, y crea su
// equivalente normalizado en la familia "Varios <categoría>" del catálogo.
// Pasos:
//   1. Resolver categoría desde budget_items.subcategory_key (= catalog_category_id).
//   2. Resolver / crear la familia Varios para esa categoría (idempotente).
//   3. Resolver subcategoría interna y unidad.
//   4. Insertar catalog_item con kind='sin_precio'.
//   5. (Opcional) si vienen unit_price + supplier_id, agregar supplier_price.
//   6. Backlinkear el budget_item al nuevo catalog_item (catalog_item_id).
//
// Si el ítem ya tiene catalog_item_id, no hace nada (idempotente).
//
// El llamador puede pasar `designation` / `unit_symbol` / `brand` distintos
// a los del budget_item original — esto cubre la "normalización" que
// pide la regla 2 de Compras A (designación profesional, unidad, marca).

type PromoteArgs = {
  budgetItemId: string;
  designation: string;
  unitSymbol?: string | null;
  brand?: string | null;
  costType?: 'material' | 'labor' | 'service' | 'equipment' | 'subcontract';
  // Precio oficial opcional. Si se completa, se inserta en supplier_prices.
  unitPrice?: number | null;
  supplierId?: string | null;
  currency?: 'ARS' | 'USD';
  usdRate?: number | null;
  notes?: string | null;
};

export async function promoteManualItemToVarios(args: PromoteArgs) {
  const { supabase, user, orgId } = await getCtx();
  if (!user || !orgId) return { error: 'No autenticado' };

  const designation = args.designation?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  // 1. Cargar budget_item y validar
  const { data: bi, error: biErr } = await supabase
    .from('budget_items')
    .select('id, organization_id, subcategory_key, catalog_item_id, unit_symbol, brand')
    .eq('id', args.budgetItemId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (biErr) return { error: biErr.message };
  if (!bi) return { error: 'Ítem manual no encontrado' };
  if (bi.catalog_item_id) return { error: 'Este ítem ya está vinculado al catálogo' };

  const categoryId = bi.subcategory_key;
  if (!categoryId) return { error: 'El ítem no tiene categoría asignada (subcategory_key vacío)' };

  // 2. Verificar/cargar categoría
  const { data: cat } = await supabase
    .from('catalog_categories')
    .select('id, name')
    .eq('id', categoryId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!cat) return { error: 'Categoría no encontrada en el catálogo' };

  // 3. Resolver familia Varios (debe existir por migración 019; si no, fallback crea)
  let { data: variosFam } = await supabase
    .from('catalog_families')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', categoryId)
    .eq('kind', 'varios')
    .maybeSingle();

  // 4. Resolver subcategoría interna (la primera de la categoría)
  let subcategoryId: string | null = null;
  {
    const { data: sub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', categoryId)
      .order('display_order')
      .limit(1)
      .maybeSingle();
    subcategoryId = sub?.id ?? null;
    if (!subcategoryId) {
      const { data: newSub } = await supabase
        .from('catalog_subcategories')
        .insert({
          organization_id: orgId,
          category_id: categoryId,
          name: cat.name,
          display_order: 0,
        })
        .select('id')
        .single();
      subcategoryId = newSub?.id ?? null;
    }
  }
  if (!subcategoryId) return { error: 'No se pudo resolver subcategoría interna' };

  // 5. Si la Varios family no existía (org pre-migración o categoría nueva sin
  //    backfill), crearla acá.
  if (!variosFam) {
    const slug = cat.name
      .toUpperCase()
      .normalize('NFD')
      .replace(/[̀-ͯ]/g, '')
      .replace(/[^A-Z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '');
    let code = slug ? `VAR-${slug}` : 'VAR';
    for (let i = 2; i < 50; i++) {
      const { data: clash } = await supabase
        .from('catalog_families')
        .select('id')
        .eq('organization_id', orgId)
        .eq('code', code)
        .maybeSingle();
      if (!clash) break;
      code = `${slug ? `VAR-${slug}` : 'VAR'}-${i}`;
    }
    const { data: newFam, error: famErr } = await supabase
      .from('catalog_families')
      .insert({
        organization_id: orgId,
        code,
        name: `Varios ${cat.name}`,
        kind: 'varios',
        category_id: categoryId,
        active: true,
      })
      .select('id')
      .single();
    if (famErr || !newFam) return { error: famErr?.message ?? 'No se pudo crear la familia Varios' };
    variosFam = newFam;
    // Linkear a subcategoría (idempotente)
    await supabase
      .from('catalog_subcategory_families')
      .insert({ organization_id: orgId, subcategory_id: subcategoryId, family_id: newFam.id });
  }

  // 6. Resolver unit_id desde unitSymbol (si vino)
  let unit_id: string | null = null;
  const symbol = (args.unitSymbol ?? bi.unit_symbol ?? '').trim();
  if (symbol) {
    const { data: u } = await supabase
      .from('catalog_units')
      .select('id')
      .eq('organization_id', orgId)
      .eq('symbol', symbol)
      .maybeSingle();
    unit_id = u?.id ?? null;
  }

  const cost_type = args.costType ?? 'material';

  // 7. Insertar catalog_item
  const { data: newItem, error: itemErr } = await supabase
    .from('catalog_items')
    .insert({
      organization_id: orgId,
      category_id: categoryId,
      subcategory_id: subcategoryId,
      family_id: variosFam.id,
      designation,
      unit_id,
      cost_type,
      status: 'sin_precio',
      notes: args.notes ?? null,
    })
    .select('id')
    .single();
  if (itemErr || !newItem) return { error: itemErr?.message ?? 'No se pudo crear el ítem' };

  // 8. Si vino precio, registrar supplier_price
  if (args.unitPrice != null && Number.isFinite(args.unitPrice) && args.unitPrice >= 0) {
    const currency = args.currency ?? 'ARS';
    const usd_rate = currency === 'USD' ? (args.usdRate ?? null) : null;
    if (currency === 'USD' && (!usd_rate || usd_rate <= 0)) {
      return { error: 'Precio USD requiere cotización válida' };
    }
    const { error: priceErr } = await supabase
      .from('supplier_prices')
      .insert({
        organization_id: orgId,
        catalog_item_id: newItem.id,
        supplier_id: args.supplierId ?? null,
        brand: args.brand ?? bi.brand ?? null,
        unit_price: args.unitPrice,
        discount_pct: 0,
        currency,
        usd_rate,
        price_date: new Date().toISOString().slice(0, 10),
      });
    if (priceErr) return { error: `Ítem creado pero precio falló: ${priceErr.message}`, catalogItemId: newItem.id };
  }

  // 9. Backlinkear el budget_item al nuevo catalog_item para reutilización
  const { error: linkErr } = await supabase
    .from('budget_items')
    .update({ catalog_item_id: newItem.id })
    .eq('id', args.budgetItemId)
    .eq('organization_id', orgId);
  if (linkErr) {
    // El ítem se creó pero no pudimos vincular: no es crítico. Avisar pero ok.
    return { warning: `Ítem creado pero no se pudo vincular al manual original: ${linkErr.message}`, catalogItemId: newItem.id };
  }

  revalidatePath(REVALIDATE);
  revalidatePath('/dashboard/catalogo');
  return { success: true, catalogItemId: newItem.id };
}

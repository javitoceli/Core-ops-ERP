// ── lib/catalogHelpers.ts ───────────────────────────────────────────────────
// Helpers de catálogo compartidos entre módulos (Master Plan §7: fuente única).
// Antes esta lógica estaba duplicada como `findOrCreateSubcategory` (catálogo) y
// `findOrCreateSubcat` (compras-a). Ambos call-sites la consumen desde acá.
//
// El cliente Supabase se recibe por parámetro; el import de servidor es SÓLO de
// tipo (erased en compilación).

import type { createServerSupabaseClient } from '@/lib/supabase/server';

type CatalogSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/**
 * Busca la subcategoría interna de una categoría, o la crea si no existe.
 * Las subcategorías son transparentes al usuario — la UI expone solo
 * Categoría → Familia/Código → Ítem.
 */
export async function findOrCreateSubcategory(
  supabase: CatalogSupabase,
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

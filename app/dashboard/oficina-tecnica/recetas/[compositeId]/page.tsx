import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { perfStart } from '@/lib/perf';
import type { RecipeState, RecipeComponentResolved, ComputeRecipePriceResult } from '@/types';
import OtSubNav from '../../_components/OtSubNav';
import CompositeEditorClient from './CompositeEditorClient';

export default async function CompositeEditorPage({
  params,
}: {
  params: Promise<{ compositeId: string }>;
}) {
  const { compositeId } = await params;
  const t = perfStart(`composite-editor:${compositeId.slice(0, 8)}`);
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  // Round 1 (paralelo): metadata + recetas + catálogo. Sin dependencias
  // entre sí. supplier_prices solo se usa para extraer brands distintas
  // por catalog_item_id (sugerencias en el input de marca), así que el
  // SELECT se reduce a las 2 columnas necesarias (antes traíamos 7).
  const [
    { data: composite },
    { data: recipes },
    { data: categories },
    { data: families },
    { data: units },
    { data: allItemsSlim },
    { data: supplierPrices },
    { data: allRecipes },
  ] = await Promise.all([
    supabase
      .from('catalog_items')
      .select('id, designation, category_id, subcategory_id, family_id, unit_id, kind, notes')
      .eq('id', compositeId)
      .eq('organization_id', orgId)
      .eq('kind', 'composite')
      .maybeSingle(),
    supabase
      .from('catalog_item_recipes')
      .select('id, name, is_default, state, created_at, updated_at, created_by_role')
      .eq('composite_item_id', compositeId)
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_families')
      .select('id, name, category_id, kind')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_units')
      .select('id, symbol, name')
      .eq('organization_id', orgId)
      .order('symbol'),
    fetchAllRows<{
      id: string;
      designation: string;
      category_id: string;
      family_id: string | null;
      unit_id: string | null;
      kind: 'simple' | 'composite';
    }>(() =>
      supabase
        .from('catalog_items')
        .select('id, designation, category_id, family_id, unit_id, kind')
        .eq('organization_id', orgId)
        .order('designation'),
    ),
    // Fase 2.F (B7) — precios activos (todas las fuentes) para ofrecer marcas/
    // precios existentes seleccionables por componente en el editor, además de
    // las marcas para el datalist.
    fetchAllRows<{
      id: string; catalog_item_id: string; brand: string | null; unit_price: number;
      discount_pct: number; net_price: number | null; currency: string; pack_quantity: number | null;
      source: string | null; price_date: string;
    }>(() =>
      supabase
        .from('supplier_prices')
        .select('id, catalog_item_id, brand, unit_price, discount_pct, net_price, currency, pack_quantity, source, price_date')
        .eq('organization_id', orgId)
        .eq('active', true),
    ),
    // Fase 2.G (B9) — todas las recetas del org para ofrecer, por cada
    // componente compuesto, qué receta del anidado usar. Tabla chica.
    supabase
      .from('catalog_item_recipes')
      .select('id, name, composite_item_id, is_default, state')
      .eq('organization_id', orgId),
  ]);
  t.lap('round1-parallel(8)');

  if (!composite) notFound();

  // Round 2 (paralelo): components + un RPC `compute_recipe_unit_price`
  // por receta. Antes el loop estaba en serie: cada round-trip esperaba
  // al anterior (N × ~150ms). Paralelizado, los N+1 round-trips colapsan
  // al tiempo del más lento. Para 1-5 recetas es el ahorro más grande
  // del cold path (medido ~6s → ~1s en revisiones reales del piloto IEC).
  type ComponentRow = {
    id: string;
    recipe_id: string;
    component_item_id: string;
    quantity: number;
    brand_locked: boolean;
    brand_text: string | null;
    supplier_locked: boolean;
    supplier_id: string | null;
    notes: string | null;
    display_order: number;
    created_at: string;
    // Fase 2.D — tracking de cambios sin avisar + soft-delete.
    has_unsent_changes: boolean;
    pending_delete: boolean;
    // Fase 2.F (B7) — precio elegido explícito para el componente.
    selected_supplier_price_id: string | null;
    // Fase 2.G (B9) — receta elegida cuando el componente es un compuesto anidado.
    selected_recipe_id: string | null;
  };
  const recipeIds = (recipes ?? []).map((r) => r.id);

  const [componentsRes, ...rpcResults] = await Promise.all([
    recipeIds.length === 0
      ? Promise.resolve({ data: [] as ComponentRow[] })
      : supabase
          .from('catalog_item_components')
          .select('id, recipe_id, component_item_id, quantity, brand_locked, brand_text, supplier_locked, supplier_id, notes, display_order, created_at, has_unsent_changes, pending_delete, selected_supplier_price_id, selected_recipe_id')
          .eq('organization_id', orgId)
          .in('recipe_id', recipeIds)
          .order('display_order', { ascending: true }),
    ...((recipes ?? []).map((r) =>
      supabase
        .rpc('compute_recipe_unit_price', { p_recipe_id: r.id })
        .then((res) => ({ recipeId: r.id, data: res.data })),
    )),
  ]);
  const components = ((componentsRes as { data: ComponentRow[] | null }).data ?? []) as ComponentRow[];

  const recipePrices: Record<string, ComputeRecipePriceResult | null> = {};
  for (const r of rpcResults as Array<{ recipeId: string; data: unknown }>) {
    const row = Array.isArray(r.data) ? (r.data as unknown[])[0] : r.data;
    const typed = row as {
      total?: number | string;
      components_resolved?: unknown;
      missing_count?: number | string;
      is_ready?: boolean;
    } | null | undefined;
    recipePrices[r.recipeId] = typed
      ? {
          total: Number(typed.total ?? 0),
          components_resolved: (typed.components_resolved ?? []) as RecipeComponentResolved[],
          missing_count: Number(typed.missing_count ?? 0),
          is_ready: Boolean(typed.is_ready),
        }
      : null;
  }
  t.end(`recipes=${recipeIds.length} comps=${components.length} items=${(allItemsSlim ?? []).length}`);

  // Fase 2.G (B9) — recetas publicadas por compuesto anidado, para el selector
  // de "qué receta usar" en cada componente compuesto. Sólo recetas usables
  // (no borrador) + siempre la default.
  const nestedRecipesByComposite: Record<string, { id: string; name: string; isDefault: boolean }[]> = {};
  for (const r of (allRecipes ?? []) as Array<{ id: string; name: string; composite_item_id: string; is_default: boolean; state: string }>) {
    if (r.state === 'borrador' && !r.is_default) continue;
    (nestedRecipesByComposite[r.composite_item_id] ??= []).push({ id: r.id, name: r.name, isDefault: r.is_default });
  }

  return (
    <>
      <OtSubNav />
      <CompositeEditorClient
        composite={composite as {
          id: string;
          designation: string;
          category_id: string;
          subcategory_id: string;
          family_id: string | null;
          unit_id: string | null;
          kind: 'simple' | 'composite';
          notes: string | null;
        }}
        recipes={(recipes ?? []) as {
          id: string;
          name: string;
          is_default: boolean;
          state: RecipeState;
          created_at: string;
          updated_at: string;
          created_by_role: 'ot' | 'compras';
        }[]}
        components={components}
        recipePrices={recipePrices}
        categories={(categories ?? []) as { id: string; name: string }[]}
        families={(families ?? []) as { id: string; name: string; category_id: string; kind: string }[]}
        units={(units ?? []) as { id: string; symbol: string; name: string }[]}
        allItems={allItemsSlim ?? []}
        supplierPrices={supplierPrices ?? []}
        nestedRecipesByComposite={nestedRecipesByComposite}
      />
    </>
  );
}

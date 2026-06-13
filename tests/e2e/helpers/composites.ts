// Helpers para escenarios complejos de compuestos (playtest).
//
// Generaliza el patrón de fixtures service-role + polling DB usado por
// compuestos-en-revision.spec.ts y composiciones-flujo-completo.spec.ts, y
// agrega: construcción de recetas anidadas de N niveles, poll de cascada de
// precio, y aserción del árbol jerárquico del globo de Compras A.
//
// Convención: clicks que disparan server actions usan los helpers idempotentes
// de ./ui (clickUntilVisible / clickUntilTrue). Esperas por efecto observable
// usan polling DB con timeout explícito.

import { expect, type Page } from '@playwright/test';
import type { SupabaseClient } from '@supabase/supabase-js';

// ── Tipos + contexto ──────────────────────────────────────────────────────────

export type Ctx = { catId: string; subId: string; unitId: string | null };

export type Fixture = {
  ctx: Ctx;
  itemIds: string[];        // catalog_items creados (cleanup; cascade borra recetas/componentes)
  priceIds: string[];       // supplier_prices creados
  budgetItemIds: string[];  // budget_items creados
  requestIds: string[];     // requests creados explícitos
  recipeIds: string[];      // recetas creadas (para limpiar requests de composición)
  revisionId: string | null;
  projectId: string | null;
};

export function newFixture(ctx: Ctx): Fixture {
  return { ctx, itemIds: [], priceIds: [], budgetItemIds: [], requestIds: [], recipeIds: [], revisionId: null, projectId: null };
}

export async function resolveCtx(sb: SupabaseClient, orgId: string): Promise<Ctx> {
  const { data: cat } = await sb.from('catalog_categories')
    .select('id').eq('organization_id', orgId).eq('active', true).order('display_order').limit(1).maybeSingle();
  if (!cat) throw new Error('Org sin categorías activas');
  const { data: sub } = await sb.from('catalog_subcategories')
    .select('id').eq('organization_id', orgId).eq('category_id', cat.id).limit(1).maybeSingle();
  if (!sub) throw new Error('Categoría sin subcategorías');
  const { data: unit } = await sb.from('catalog_units').select('id').eq('organization_id', orgId).limit(1).maybeSingle();
  return { catId: cat.id as string, subId: sub.id as string, unitId: (unit?.id as string) ?? null };
}

// ── Builders de catálogo ────────────────────────────────────────────────────

const rid = () => `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

type PriceSource = 'oficial' | 'manual_ot' | 'proyectado' | 'sugerido';

/** Crea un ítem simple. Si `price` está dado, le inserta un supplier_price del
 *  `source` indicado (default 'oficial'). Devuelve el catalog_item.id. */
export async function mkSimple(
  sb: SupabaseClient, orgId: string, fx: Fixture, label: string,
  opts: { price?: number; source?: PriceSource; supplierId?: string | null } = {},
): Promise<string> {
  const { data: ci } = await sb.from('catalog_items').insert({
    organization_id: orgId, category_id: fx.ctx.catId, subcategory_id: fx.ctx.subId,
    designation: `[E2E ${label}] simple ${rid()}`,
    unit_id: fx.ctx.unitId, cost_type: 'material', status: 'sin_precio', kind: 'simple',
  }).select('id').single();
  fx.itemIds.push(ci!.id as string);
  if (opts.price != null) {
    await addPrice(sb, orgId, fx, ci!.id as string, opts.price, opts.source ?? 'oficial', opts.supplierId ?? null);
  }
  return ci!.id as string;
}

/** Inserta un supplier_price para un catalog_item (simula carga de Compras). */
export async function addPrice(
  sb: SupabaseClient, orgId: string, fx: Fixture, catalogItemId: string,
  price: number, source: PriceSource = 'oficial', supplierId: string | null = null,
): Promise<string> {
  const { data: p } = await sb.from('supplier_prices').insert({
    organization_id: orgId, catalog_item_id: catalogItemId, supplier_id: supplierId,
    unit_price: price, discount_pct: 0, currency: 'ARS',
    price_date: new Date().toISOString().slice(0, 10), source, active: true,
  }).select('id').single();
  fx.priceIds.push(p!.id as string);
  return p!.id as string;
}

export type ComponentSpec = {
  id: string;
  quantity?: number;
  brand_locked?: boolean;
  brand_text?: string | null;
  supplier_locked?: boolean;
  supplier_id?: string | null;
};

/** Crea un compuesto con los componentes dados (simples o compuestos anidados). */
export async function mkComposite(
  sb: SupabaseClient, orgId: string, fx: Fixture, label: string,
  components: (string | ComponentSpec)[],
): Promise<{ compositeId: string; recipeId: string }> {
  const { data: comp } = await sb.from('catalog_items').insert({
    organization_id: orgId, category_id: fx.ctx.catId, subcategory_id: fx.ctx.subId,
    designation: `[E2E ${label}] compuesto ${rid()}`,
    unit_id: fx.ctx.unitId, cost_type: 'material', status: 'sin_precio', kind: 'composite',
  }).select('id').single();
  fx.itemIds.push(comp!.id as string);

  const { data: existing } = await sb.from('catalog_item_recipes').select('id').eq('composite_item_id', comp!.id);
  let recipeId = existing?.[0]?.id as string | undefined;
  if (!recipeId) {
    const { data: r } = await sb.from('catalog_item_recipes')
      .insert({ organization_id: orgId, composite_item_id: comp!.id, name: 'Default', state: 'pendiente', is_default: true })
      .select('id').single();
    recipeId = r!.id as string;
  }
  fx.recipeIds.push(recipeId);

  let order = 0;
  for (const c of components) {
    const spec: ComponentSpec = typeof c === 'string' ? { id: c } : c;
    await sb.from('catalog_item_components').insert({
      organization_id: orgId, recipe_id: recipeId, component_item_id: spec.id,
      quantity: spec.quantity ?? 1,
      brand_locked: spec.brand_locked ?? false,
      brand_text: spec.brand_text ?? null,
      supplier_locked: spec.supplier_locked ?? false,
      supplier_id: spec.supplier_id ?? null,
      display_order: order++,
    });
  }
  await sb.from('catalog_item_recipes').update({ state: 'pendiente' }).eq('id', recipeId);
  await sb.rpc('recompute_recipe_state', { p_recipe_id: recipeId });
  return { compositeId: comp!.id as string, recipeId };
}

/** Construye una CADENA anidada de `depth` compuestos. El más profundo contiene
 *  `leafCount` simples; cada nivel externo contiene al compuesto del nivel
 *  interior (+ opcionalmente un simple propio en el nivel raíz).
 *
 *  Devuelve:
 *   · rootCompositeId / rootRecipeId — el compuesto externo.
 *   · leafSimpleIds — los simples del nivel más profundo (los que Compras cotiza).
 *   · compositeIdsByLevel — [raíz, ..., más interno].
 *   · recipeIdsByLevel    — idem.
 */
export async function createNestedRecipe(
  sb: SupabaseClient, orgId: string, fx: Fixture,
  opts: { depth: number; leafCount?: number; leafPrice?: number | null; leafSource?: PriceSource; rootExtraSimplePrice?: number | null },
): Promise<{
  rootCompositeId: string; rootRecipeId: string;
  leafSimpleIds: string[];
  compositeIdsByLevel: string[]; recipeIdsByLevel: string[];
}> {
  const depth = Math.max(1, opts.depth);
  const leafCount = Math.max(1, opts.leafCount ?? 2);

  // Nivel más profundo: compuesto de simples.
  const leafSimpleIds: string[] = [];
  for (let i = 0; i < leafCount; i++) {
    leafSimpleIds.push(await mkSimple(sb, orgId, fx, `L${depth}-s${i}`, {
      price: opts.leafPrice ?? undefined, source: opts.leafSource ?? 'oficial',
    }));
  }
  let inner = await mkComposite(sb, orgId, fx, `Nivel${depth}`, leafSimpleIds);

  const compositeIdsByLevel: string[] = [inner.compositeId];
  const recipeIdsByLevel: string[] = [inner.recipeId];

  // Envolver hacia afuera hasta llegar a la raíz.
  for (let lvl = depth - 1; lvl >= 1; lvl--) {
    const components: (string | ComponentSpec)[] = [inner.compositeId];
    // En la raíz, opción de sumar un simple propio (compuesto con compuesto + simple).
    if (lvl === 1 && opts.rootExtraSimplePrice !== undefined) {
      const extra = await mkSimple(sb, orgId, fx, 'rootExtra', {
        price: opts.rootExtraSimplePrice ?? undefined, source: 'oficial',
      });
      components.push(extra);
    }
    inner = await mkComposite(sb, orgId, fx, `Nivel${lvl}`, components);
    compositeIdsByLevel.unshift(inner.compositeId);
    recipeIdsByLevel.unshift(inner.recipeId);
  }

  return {
    rootCompositeId: inner.compositeId, rootRecipeId: inner.recipeId,
    leafSimpleIds, compositeIdsByLevel, recipeIdsByLevel,
  };
}

/** Agrega un componente a una receta existente (dispara has_unsent_changes). */
export async function addComponent(
  sb: SupabaseClient, orgId: string, recipeId: string, componentId: string,
  opts: { quantity?: number; brand_locked?: boolean; brand_text?: string | null } = {},
): Promise<void> {
  await sb.from('catalog_item_components').insert({
    organization_id: orgId, recipe_id: recipeId, component_item_id: componentId,
    quantity: opts.quantity ?? 1, brand_locked: opts.brand_locked ?? false,
    brand_text: opts.brand_text ?? null, supplier_locked: false, display_order: 99,
  });
}

/** Marca un componente como pending_delete (soft-delete; dispara el flag). */
export async function softRemoveComponent(sb: SupabaseClient, recipeId: string, componentId: string): Promise<void> {
  await sb.from('catalog_item_components').update({ pending_delete: true })
    .eq('recipe_id', recipeId).eq('component_item_id', componentId);
}

/** Fija la marca de un componente (cambio estructural; dispara el flag). */
export async function setComponentBrandLock(
  sb: SupabaseClient, recipeId: string, componentId: string, brandText: string,
): Promise<void> {
  await sb.from('catalog_item_components').update({ brand_locked: true, brand_text: brandText })
    .eq('recipe_id', recipeId).eq('component_item_id', componentId);
}

/** Pinea un budget_item compuesto en una revisión borrador con tipología. */
export async function pinComposite(
  sb: SupabaseClient, orgId: string, fx: Fixture, compositeId: string, recipeId: string, qty = 1,
): Promise<{ budgetItemId: string; revisionId: string; projectId: string } | null> {
  const { data: rev } = await sb.from('budget_revisions')
    .select('id, project_id').eq('organization_id', orgId).eq('status', 'borrador')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!rev) return null;
  const { data: lvl } = await sb.from('budget_levels').select('id').eq('revision_id', rev.id).limit(1).maybeSingle();
  if (!lvl) return null;
  const { data: typ } = await sb.from('budget_typologies').select('id').eq('level_id', lvl.id).limit(1).maybeSingle();
  if (!typ) return null;
  const subId = (await sb.from('catalog_items').select('subcategory_id').eq('id', compositeId).maybeSingle()).data?.subcategory_id;
  const unitPrice = await recipeTotal(sb, recipeId);
  const designation = `[E2E pin] ${compositeId.slice(0, 8)}`;
  const { data: bi } = await sb.from('budget_items').insert({
    organization_id: orgId, typology_id: typ.id, subcategory_id: subId, subcategory_key: fx.ctx.catId,
    catalog_item_id: compositeId, recipe_id: recipeId, free_description: designation,
    unit_symbol: 'uni', quantity_base: qty, unit_price: unitPrice, display_order: 9500,
  }).select('id').single();
  if (!bi) return null;
  fx.budgetItemIds.push(bi.id as string);
  fx.revisionId = rev.id as string;
  fx.projectId = rev.project_id as string;
  return { budgetItemId: bi.id as string, revisionId: rev.id as string, projectId: rev.project_id as string };
}

/** Inserta un budget_item simple (manual_ot) en una revisión dada. */
export async function pinSimpleManual(
  sb: SupabaseClient, orgId: string, fx: Fixture,
  simpleId: string, revisionId: string, manualPrice: number,
): Promise<string | null> {
  const { data: lvl } = await sb.from('budget_levels').select('id').eq('revision_id', revisionId).limit(1).maybeSingle();
  if (!lvl) return null;
  const { data: typ } = await sb.from('budget_typologies').select('id').eq('level_id', lvl.id).limit(1).maybeSingle();
  if (!typ) return null;
  const subId = (await sb.from('catalog_items').select('subcategory_id').eq('id', simpleId).maybeSingle()).data?.subcategory_id;
  const { data: bi } = await sb.from('budget_items').insert({
    organization_id: orgId, typology_id: typ.id, subcategory_id: subId, subcategory_key: fx.ctx.catId,
    catalog_item_id: simpleId, free_description: `[E2E manual] ${simpleId.slice(0, 8)}`,
    unit_symbol: 'uni', quantity_base: 1, unit_price: manualPrice, display_order: 9400,
  }).select('id').single();
  if (!bi) return null;
  fx.budgetItemIds.push(bi.id as string);
  return bi.id as string;
}

// ── Lecturas / polling ──────────────────────────────────────────────────────

/** total vivo de una receta vía compute_recipe_unit_price. */
export async function recipeTotal(sb: SupabaseClient, recipeId: string): Promise<number> {
  const { data: pr } = await sb.rpc('compute_recipe_unit_price', { p_recipe_id: recipeId });
  return Number((Array.isArray(pr) ? pr[0] : pr)?.total ?? 0);
}

/** is_ready vivo de una receta. */
export async function recipeReady(sb: SupabaseClient, recipeId: string): Promise<boolean> {
  const { data: pr } = await sb.rpc('compute_recipe_unit_price', { p_recipe_id: recipeId });
  return !!(Array.isArray(pr) ? pr[0] : pr)?.is_ready;
}

/** unit_price cacheado de un budget_item. */
export async function budgetItemPrice(sb: SupabaseClient, budgetItemId: string): Promise<number> {
  const { data } = await sb.from('budget_items').select('unit_price').eq('id', budgetItemId).maybeSingle();
  return Number(data?.unit_price ?? 0);
}

export async function poll<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 20_000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

/** Espera hasta que el budget_item alcance el unit_price esperado (cascada). */
export async function pollBudgetItemPrice(
  sb: SupabaseClient, budgetItemId: string, expected: number, timeoutMs = 25_000,
): Promise<boolean> {
  const r = await poll(async () => {
    const v = await budgetItemPrice(sb, budgetItemId);
    return Math.abs(v - expected) < 0.5 ? true : null;
  }, timeoutMs);
  return r === true;
}

/** Espera hasta que el total vivo de una receta alcance el esperado (cascada anidada). */
export async function pollRecipeTotal(
  sb: SupabaseClient, recipeId: string, expected: number, timeoutMs = 25_000,
): Promise<boolean> {
  const r = await poll(async () => {
    const v = await recipeTotal(sb, recipeId);
    return Math.abs(v - expected) < 0.5 ? true : null;
  }, timeoutMs);
  return r === true;
}

export async function cleanup(sb: SupabaseClient, fx: Fixture) {
  for (const rd of fx.requestIds) await sb.from('price_review_requests').delete().eq('id', rd);
  for (const rec of fx.recipeIds) await sb.from('price_review_requests').delete().eq('recipe_id', rec);
  for (const bi of fx.budgetItemIds) {
    const { data: pis } = await sb.from('price_request_items').select('request_id').eq('budget_item_id', bi);
    const reqIds = Array.from(new Set((pis ?? []).map((p) => p.request_id as string)));
    for (const r of reqIds) await sb.from('price_review_requests').delete().eq('id', r);
    await sb.from('budget_items').delete().eq('id', bi);
  }
  for (const pid of fx.priceIds) await sb.from('supplier_prices').delete().eq('id', pid);
  for (const id of fx.itemIds) await sb.from('catalog_items').delete().eq('id', id); // cascade recetas+componentes
}

// ── UI helpers ──────────────────────────────────────────────────────────────

export async function openAnalysisPanel(page: Page, projectId: string, revisionId: string) {
  await page.goto(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`, { waitUntil: 'domcontentloaded' });
  const btn = page.getByRole('button', { name: /^solicitud de precio$/i });
  await btn.waitFor({ state: 'visible', timeout: 60_000 });
  const header = page.getByRole('heading', { name: /^solicitud de precio$/i }).first();
  await expect(async () => {
    if (!(await header.isVisible())) await btn.click();
    await expect(header).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
}

export async function panelRow(page: Page, designation: string) {
  const row = page.locator('tr', { hasText: designation }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

/** Abre Solicitudes en Compras A y expande la solicitud más reciente hasta ver
 *  el árbol de compuestos. Clicks idempotentes. */
export async function openComprasRevisionRequests(page: Page) {
  await page.goto('/dashboard/compras-a', { waitUntil: 'domcontentloaded' });
  const tab = page.getByRole('button', { name: /solicitudes/i }).first();
  await tab.waitFor({ state: 'visible', timeout: 60_000 });
  const toggle = page.getByTestId('request-card-toggle').first();
  await expect(async () => {
    if (!(await toggle.isVisible())) await tab.click();
    await expect(toggle).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
  const card = page.getByTestId('composite-tree-card').first();
  await expect(async () => {
    if (!(await card.isVisible())) await toggle.click();
    await expect(card).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 40_000 });
}

/** Verifica que el árbol del globo de Compras renderice las designaciones dadas
 *  (compuestos + hojas). `designations` puede ser texto parcial. */
export async function assertTreeRenderedInPurchases(page: Page, designations: string[]) {
  const card = page.getByTestId('composite-tree-card').first();
  await expect(card).toBeVisible({ timeout: 30_000 });
  for (const d of designations) {
    await expect(card.getByText(d, { exact: false }).first(),
      `el árbol de Compras debería mostrar "${d}"`).toBeVisible({ timeout: 10_000 });
  }
}

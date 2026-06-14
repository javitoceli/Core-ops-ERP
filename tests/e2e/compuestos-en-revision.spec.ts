// ============================================================================
// Tests E2E — Fase 2.D.3 + B4: compuestos en el flujo de revisión.
//
// Cubre:
//  1. Panel de Análisis: compuesto oficial NO aparece por defecto, SÍ en filtro Oficial.
//  2. Panel: compuesto sin_precio aparece con Stack2 + tag "Sin precio" (NUNCA "Manual OT").
//  3. Panel: tooltip de Stack2 muestra componentes con su estado.
//  4. Envío con compuesto: expansión recursiva crea request_items de hojas (incl. anidado 2 niveles).
//  5. Compras carga precio de componente inline (árbol) → solicitud cierra al quedar todo oficial.
//  6. Anidado 2 niveles: cargar la hoja más profunda → cascada sube al budget_item raíz (mig 041).
//  7. Componente ya oficial → readonly "Ya oficial" + botón "Re-cotizar".
//  8. OT edita composición con solicitud abierta → item superseded + nuevo (B).
//  9. Editor de composiciones muestra precio unitario + subtotal (smoke).
//
// Setup/teardown vía service role. Las acciones de usuario van por UI; la "carga
// de oficial" de Compras se simula insertando el supplier_price (mismo trigger
// 029/040/041 que la UI) salvo el test 5 que ejercita el form inline real.
//
// CORRER: npm run test:e2e -- compuestos-en-revision.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { hasServiceRole, getServiceClient, getTestUserOrgId } from './helpers/db';
import type { SupabaseClient } from '@supabase/supabase-js';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

// ── Fixtures (service role) ─────────────────────────────────────────────────

type Ctx = { catId: string; subId: string; unitId: string | null };
type Fixture = {
  ctx: Ctx;
  itemIds: string[];        // todos los catalog_items creados (cleanup)
  priceIds: string[];       // supplier_prices creados (cleanup)
  budgetItemIds: string[];  // budget_items creados (cleanup)
  requestIds: string[];     // requests creados (cleanup, además de los por recipe)
  recipeIds: string[];      // recetas creadas (para limpiar requests de composición)
  revisionId: string | null;
  projectId: string | null;
};

function newFixture(ctx: Ctx): Fixture {
  return { ctx, itemIds: [], priceIds: [], budgetItemIds: [], requestIds: [], recipeIds: [], revisionId: null, projectId: null };
}

async function resolveCtx(sb: SupabaseClient, orgId: string): Promise<Ctx> {
  const { data: cat } = await sb.from('catalog_categories')
    .select('id').eq('organization_id', orgId).eq('active', true).order('display_order').limit(1).maybeSingle();
  if (!cat) throw new Error('Org sin categorías activas');
  const { data: sub } = await sb.from('catalog_subcategories')
    .select('id').eq('organization_id', orgId).eq('category_id', cat.id).limit(1).maybeSingle();
  if (!sub) throw new Error('Categoría sin subcategorías');
  const { data: unit } = await sb.from('catalog_units').select('id').eq('organization_id', orgId).limit(1).maybeSingle();
  return { catId: cat.id as string, subId: sub.id as string, unitId: (unit?.id as string) ?? null };
}

async function mkSimple(sb: SupabaseClient, orgId: string, fx: Fixture, label: string, officialPrice?: number): Promise<string> {
  const { data: ci } = await sb.from('catalog_items').insert({
    organization_id: orgId, category_id: fx.ctx.catId, subcategory_id: fx.ctx.subId,
    designation: `[E2E ${label}] simple ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    unit_id: fx.ctx.unitId, cost_type: 'material', status: 'sin_precio', kind: 'simple',
  }).select('id').single();
  fx.itemIds.push(ci!.id as string);
  if (officialPrice != null) {
    const { data: p } = await sb.from('supplier_prices').insert({
      organization_id: orgId, catalog_item_id: ci!.id, unit_price: officialPrice, discount_pct: 0,
      currency: 'ARS', price_date: new Date().toISOString().slice(0, 10), source: 'oficial', active: true,
    }).select('id').single();
    fx.priceIds.push(p!.id as string);
  }
  return ci!.id as string;
}

// Crea un compuesto con componentes dados (simples o compuestos anidados).
async function mkComposite(
  sb: SupabaseClient, orgId: string, fx: Fixture, label: string,
  componentItemIds: string[],
): Promise<{ compositeId: string; recipeId: string }> {
  const { data: comp } = await sb.from('catalog_items').insert({
    organization_id: orgId, category_id: fx.ctx.catId, subcategory_id: fx.ctx.subId,
    designation: `[E2E ${label}] compuesto ${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    unit_id: fx.ctx.unitId, cost_type: 'material', status: 'sin_precio', kind: 'composite',
  }).select('id').single();
  fx.itemIds.push(comp!.id as string);

  const { data: existing } = await sb.from('catalog_item_recipes').select('id').eq('composite_item_id', comp!.id);
  let recipeId = existing?.[0]?.id as string | undefined;
  if (!recipeId) {
    const { data: r } = await sb.from('catalog_item_recipes')
      .insert({ organization_id: orgId, composite_item_id: comp!.id, name: 'Default', state: 'pendiente' })
      .select('id').single();
    recipeId = r!.id as string;
  }
  fx.recipeIds.push(recipeId);

  let order = 0;
  for (const cid of componentItemIds) {
    await sb.from('catalog_item_components').insert({
      organization_id: orgId, recipe_id: recipeId, component_item_id: cid,
      quantity: 1, brand_locked: false, supplier_locked: false, display_order: order++,
    });
  }
  // Promover y recomputar (pendiente o listo según componentes).
  await sb.from('catalog_item_recipes').update({ state: 'pendiente' }).eq('id', recipeId);
  await sb.rpc('recompute_recipe_state', { p_recipe_id: recipeId });
  return { compositeId: comp!.id as string, recipeId };
}

// Encuentra una revisión borrador con tipología; pinea un budget_item compuesto.
async function pinComposite(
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
  const { data: pr } = await sb.rpc('compute_recipe_unit_price', { p_recipe_id: recipeId });
  const unitPrice = Number((Array.isArray(pr) ? pr[0] : pr)?.total ?? 0);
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

async function cleanup(sb: SupabaseClient, fx: Fixture) {
  for (const rid of fx.requestIds) await sb.from('price_review_requests').delete().eq('id', rid);
  for (const rec of fx.recipeIds) await sb.from('price_review_requests').delete().eq('recipe_id', rec);
  // requests de revisión que referencien nuestros budget_items (vía items).
  for (const bi of fx.budgetItemIds) {
    const { data: pis } = await sb.from('price_request_items').select('request_id').eq('budget_item_id', bi);
    const reqIds = Array.from(new Set((pis ?? []).map((p) => p.request_id as string)));
    for (const r of reqIds) await sb.from('price_review_requests').delete().eq('id', r);
    await sb.from('budget_items').delete().eq('id', bi);
  }
  for (const pid of fx.priceIds) await sb.from('supplier_prices').delete().eq('id', pid);
  for (const id of fx.itemIds) await sb.from('catalog_items').delete().eq('id', id); // cascade recetas+componentes
}

async function poll<T>(fn: () => Promise<T | null | undefined>, timeoutMs = 30000): Promise<T | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const v = await fn();
    if (v) return v;
    await new Promise((r) => setTimeout(r, 400));
  }
  return null;
}

async function openAnalysisPanel(page: Page, projectId: string, revisionId: string) {
  await page.goto(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`, { waitUntil: 'domcontentloaded' });
  // En dev la ruta compila on-demand la 1ra vez y el primer click puede caer
  // pre-hidratación (no-op). Click idempotente con reintento hasta que el
  // panel quede abierto.
  const btn = page.getByRole('button', { name: /^solicitud de precio$/i });
  await btn.waitFor({ state: 'visible', timeout: 60_000 });
  const header = page.getByRole('heading', { name: /^solicitud de precio$/i }).first();
  await expect(async () => {
    if (!(await header.isVisible())) await btn.click();
    await expect(header).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
}

// Devuelve la fila del panel para un compuesto, esperando a que aparezca
// (tolerante a compilación on-demand en dev).
async function panelRow(page: Page, designation: string) {
  const row = page.locator('tr', { hasText: designation }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

// Abre la tab Solicitudes de Compras A y expande la solicitud del test,
// devolviendo su `composite-tree-card`. `marker` (ej: "[E2E T5] compuesto") acota
// al árbol del test: en la suite completa coexisten solicitudes de otros tests y
// sólo UNA se expande a la vez (setOpenId único), así que iteramos abriendo cada
// solicitud hasta que aparece el árbol marcado. Sin marker, cae al primero (legacy).
async function openComprasRevisionRequests(page: Page, marker?: string) {
  await page.goto('/dashboard/compras-a', { waitUntil: 'domcontentloaded' });
  const tab = page.getByRole('button', { name: /solicitudes/i }).first();
  await tab.waitFor({ state: 'visible', timeout: 60_000 });
  const anyToggle = page.getByTestId('request-card-toggle').first();
  await expect(async () => {
    if (!(await anyToggle.isVisible())) await tab.click();
    await expect(anyToggle).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });

  const card = marker
    ? page.getByTestId('composite-tree-card').filter({ hasText: marker }).first()
    : page.getByTestId('composite-tree-card').first();
  const toggles = page.getByTestId('request-card-toggle');
  const n = await toggles.count();
  for (let i = 0; i < n; i++) {
    if (await card.isVisible().catch(() => false)) break;
    await toggles.nth(i).click();
    await page.waitForTimeout(400); // dejar expandir el árbol antes de chequear
  }
  await expect(card).toBeVisible({ timeout: 10_000 });
  return card;
}

// ── Tests ───────────────────────────────────────────────────────────────────

test.describe('Fase 2.D.3 + B4 — compuestos en revisión', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(120_000);
  // Cap por acción: si un locator no aparece, falla con mensaje claro a los 25s
  // en lugar de colgar hasta el timeout del test (120s).
  test.use({ actionTimeout: 25_000 });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  // 1 — Compuesto oficial: fuera por defecto, presente en filtro Oficial.
  test('panel: compuesto oficial fuera por defecto y visible en filtro Oficial', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const s1 = await mkSimple(sb, orgId, fx, 'T1', 1000); // con oficial
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'T1', [s1]);
      const pin = await pinComposite(sb, orgId, fx, compositeId, recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const designation = `[E2E pin] ${compositeId.slice(0, 8)}`;
      // Por defecto (oficiales excluidos): no aparece.
      await expect(page.getByText(designation)).toHaveCount(0);
      // Filtro Oficial: el chip de cobertura "Actualizado" (rediseño OT: label +
      // conteo en spans separados, sin paréntesis) revela los oficiales.
      await page.getByRole('button', { name: /^Actualizado/ }).click();
      await expect(page.getByText(designation)).toBeVisible({ timeout: 15000 });
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 2 — Compuesto sin_precio: Stack2 + "Sin precio", nunca "Manual OT".
  test('panel: compuesto sin precio con Stack2 y tag correcto (no Manual OT)', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const s1 = await mkSimple(sb, orgId, fx, 'T2'); // SIN oficial
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'T2', [s1]);
      const pin = await pinComposite(sb, orgId, fx, compositeId, recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      // Rediseño OT — el badge de estado per-fila vive en el modo "Por categoría"
      // (en "Mayor impacto" el estado lo da el globo, no la fila).
      await page.getByRole('button', { name: 'Por categoría' }).click();
      const designation = `[E2E pin] ${compositeId.slice(0, 8)}`;
      const row = await panelRow(page, designation);
      await expect(row.getByTestId('composite-icon')).toBeVisible();
      await expect(row.getByText('Sin precio')).toBeVisible();
      await expect(row.getByText('Manual OT')).toHaveCount(0);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 3 — Tooltip de Stack2 con componentes.
  test('panel: tooltip de Stack2 muestra componentes', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const s1 = await mkSimple(sb, orgId, fx, 'T3'); // sin oficial → aparece en panel
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'T3', [s1]);
      const pin = await pinComposite(sb, orgId, fx, compositeId, recipeId);
      test.skip(!pin, 'Sin revisión borrador.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${compositeId.slice(0, 8)}`);
      await row.getByTestId('composite-icon').hover();
      await expect(page.getByTestId('composite-tooltip')).toBeVisible({ timeout: 10000 });
      await expect(page.getByTestId('composite-component-row').first()).toBeVisible();
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 4 — Envío con compuesto anidado: request_items recursivos de hojas.
  test('envío con compuesto anidado crea request_items de hojas (recursivo)', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sDeep = await mkSimple(sb, orgId, fx, 'T4-deep');   // hoja en compuesto anidado
      const inner = await mkComposite(sb, orgId, fx, 'T4-inner', [sDeep]);
      const sDirect = await mkSimple(sb, orgId, fx, 'T4-direct'); // hoja directa
      const outer = await mkComposite(sb, orgId, fx, 'T4-outer', [inner.compositeId, sDirect]);
      const pin = await pinComposite(sb, orgId, fx, outer.compositeId, outer.recipeId);
      test.skip(!pin, 'Sin revisión borrador.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const designation = `[E2E pin] ${outer.compositeId.slice(0, 8)}`;
      const row = await panelRow(page, designation);
      await row.locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();

      // DB: request_items para AMBAS hojas (sDeep, sDirect), con budget_item_id = el compuesto.
      const items = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('catalog_item_id, budget_item_id')
          .eq('budget_item_id', pin.budgetItemId);
        return (data && data.length >= 2) ? data : null;
      }, 30000);
      expect(items, 'deberían crearse request_items de hojas').toBeTruthy();
      const catIds = new Set((items ?? []).map((i) => i.catalog_item_id));
      expect(catIds.has(sDeep)).toBe(true);
      expect(catIds.has(sDirect)).toBe(true);
      expect(catIds.has(inner.compositeId), 'el compuesto intermedio NO debe ser request_item').toBe(false);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 5 — Carga inline desde el árbol de Compras cierra la solicitud.
  test('Compras carga precio de componente inline y la solicitud cierra', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const s1 = await mkSimple(sb, orgId, fx, 'T5'); // sin oficial
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'T5', [s1]);
      const pin = await pinComposite(sb, orgId, fx, compositeId, recipeId);
      test.skip(!pin, 'Sin revisión borrador.');
      if (!pin) return;

      // Enviar solicitud desde el panel.
      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${compositeId.slice(0, 8)}`);
      await row.locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();
      const reqItem = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('id, request_id').eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', s1).maybeSingle();
        return data ?? null;
      }, 30000);
      expect(reqItem, 'request_item del componente creado').toBeTruthy();

      // Compras: abrir el árbol del test y cargar el oficial del componente inline.
      const card = await openComprasRevisionRequests(page, `[E2E pin] ${compositeId.slice(0, 8)}`);
      await card.getByRole('button', { name: /cargar oficial/i }).first().click();
      // El PriceAddForm requiere proveedor + precio. Elegir el primer proveedor
      // real (índice 1; el 0 es el placeholder) y cargar el precio.
      await page.locator('select[name="supplier_id"]').first().selectOption({ index: 1 });
      await page.locator('input[name="unit_price"]').first().fill('1234');
      // El submit es "Guardar precio" (no usar /cargar/ que re-matchea el botón
      // "Cargar oficial" del árbol y cerraría el form).
      await page.getByRole('button', { name: /guardar precio/i }).first().click();

      // DB: el request_item se resuelve (trigger 029) y la solicitud cierra.
      const resolved = await poll(async () => {
        const { data } = await sb.from('price_request_items').select('status').eq('id', reqItem!.id).maybeSingle();
        return data?.status === 'resolved' ? data : null;
      }, 30000);
      expect(resolved, 'el componente debería quedar resuelto').toBeTruthy();
      const reqStatus = await poll(async () => {
        const { data } = await sb.from('price_review_requests').select('status').eq('id', reqItem!.request_id).maybeSingle();
        return data?.status === 'resolved' ? data : null;
      }, 10000);
      expect(reqStatus, 'la solicitud debería cerrar').toBeTruthy();
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 6 — Anidado: cargar la hoja profunda sube la cascada al budget_item raíz (mig 041).
  test('anidado: cargar hoja profunda actualiza el budget_item del compuesto raíz', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sDeep = await mkSimple(sb, orgId, fx, 'T6-deep'); // sin oficial
      const inner = await mkComposite(sb, orgId, fx, 'T6-inner', [sDeep]);
      const outer = await mkComposite(sb, orgId, fx, 'T6-outer', [inner.compositeId]);
      const pin = await pinComposite(sb, orgId, fx, outer.compositeId, outer.recipeId);
      test.skip(!pin, 'Sin revisión borrador.');
      if (!pin) return;
      // unit_price arranca en 0 (sin oficial).
      await sb.from('budget_items').update({ unit_price: 0 }).eq('id', pin.budgetItemId);

      // Compras carga el oficial de la hoja profunda (mismo trigger que la UI).
      const { data: p } = await sb.from('supplier_prices').insert({
        organization_id: orgId, catalog_item_id: sDeep, unit_price: 777, discount_pct: 0,
        currency: 'ARS', price_date: new Date().toISOString().slice(0, 10), source: 'oficial', active: true,
      }).select('id').single();
      fx.priceIds.push(p!.id as string);

      // mig 041: la cascada sube hasta el budget_item del compuesto raíz.
      const updated = await poll(async () => {
        const { data } = await sb.from('budget_items').select('unit_price').eq('id', pin.budgetItemId).maybeSingle();
        return Number(data?.unit_price) === 777 ? data : null;
      }, 12000);
      expect(updated, 'el budget_item raíz debería reflejar 777 vía cascada anidada').toBeTruthy();
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 7 — Componente ya oficial → readonly "Ya oficial" + Re-cotizar.
  test('Compras: componente ya oficial se ve readonly con Re-cotizar', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sOff = await mkSimple(sb, orgId, fx, 'T7-off', 5000); // YA oficial
      const sPend = await mkSimple(sb, orgId, fx, 'T7-pend');     // pendiente
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'T7', [sOff, sPend]);
      const pin = await pinComposite(sb, orgId, fx, compositeId, recipeId);
      test.skip(!pin, 'Sin revisión borrador.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${compositeId.slice(0, 8)}`);
      await row.locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();
      await poll(async () => {
        const { data } = await sb.from('price_request_items').select('id').eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', sPend).maybeSingle();
        return data ?? null;
      }, 30000);

      const card = await openComprasRevisionRequests(page, `[E2E pin] ${compositeId.slice(0, 8)}`);
      // La hoja ya oficial: badge "Ya oficial" + botón Re-cotizar.
      await expect(card.getByTestId('leaf-already-official').first()).toBeVisible();
      await expect(card.getByRole('button', { name: /re-cotizar/i }).first()).toBeVisible();
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 8 — OT edita composición con solicitud abierta → supersede del item.
  test('OT edita composición con solicitud de revisión abierta → item superseded', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const s1 = await mkSimple(sb, orgId, fx, 'T8'); // sin oficial
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'T8', [s1]);
      const pin = await pinComposite(sb, orgId, fx, compositeId, recipeId);
      test.skip(!pin, 'Sin revisión borrador.');
      if (!pin) return;

      // Enviar solicitud (crea request_item del componente).
      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${compositeId.slice(0, 8)}`);
      await row.locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();
      const orig = await poll(async () => {
        const { data } = await sb.from('price_request_items').select('id').eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', s1).maybeSingle();
        return data ?? null;
      }, 30000);
      expect(orig).toBeTruthy();

      // OT cambia el componente (marca lockeada → trigger prende has_unsent_changes).
      const { data: comp } = await sb.from('catalog_item_components')
        .select('id').eq('recipe_id', recipeId).eq('component_item_id', s1).maybeSingle();
      await sb.from('catalog_item_components').update({ brand_locked: true, brand_text: 'MarcaPliego' }).eq('id', comp!.id);

      // OT avisa la actualización desde el editor. Click idempotente del banner
      // hasta que abra el modal (tolerante a hidratación), luego confirmar.
      await page.goto(`/dashboard/oficina-tecnica/recetas/${compositeId}`, { waitUntil: 'domcontentloaded' });
      const avisar = page.getByRole('button', { name: /avisar actualización/i });
      await avisar.waitFor({ state: 'visible', timeout: 30_000 });
      const modalConfirm = page.getByRole('button', { name: /^avisar$/i });
      await expect(async () => {
        if (!(await modalConfirm.isVisible())) await avisar.click();
        await expect(modalConfirm).toBeVisible({ timeout: 4_000 });
      }).toPass({ timeout: 30_000 });
      await modalConfirm.click();

      // DB: el item original quedó superseded apuntando a uno nuevo (revisión).
      const sup = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('id, superseded_at, superseded_by').eq('id', orig!.id).maybeSingle();
        return data?.superseded_at && data?.superseded_by ? data : null;
      }, 30000);
      expect(sup, 'el item de revisión debería quedar superseded').toBeTruthy();
      const { data: newer } = await sb.from('price_request_items')
        .select('id').eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', s1).is('superseded_at', null).maybeSingle();
      expect(newer, 'debería existir un item nuevo activo').toBeTruthy();
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 9 — Editor de composiciones: precio unitario + subtotal (smoke).
  test('editor de composiciones muestra precio unitario y subtotal', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const s1 = await mkSimple(sb, orgId, fx, 'T9', 800); // con oficial → subtotal visible
      const { compositeId } = await mkComposite(sb, orgId, fx, 'T9', [s1]);

      await page.goto(`/dashboard/oficina-tecnica/recetas/${compositeId}`, { waitUntil: 'domcontentloaded' });
      await expect(page.getByTestId('component-subtotal').first()).toBeVisible({ timeout: 8000 });
      await expect(page.getByTestId('component-unit-price').first()).toBeVisible();
    } finally {
      await cleanup(sb, fx);
    }
  });
});

export type _Page = Page;

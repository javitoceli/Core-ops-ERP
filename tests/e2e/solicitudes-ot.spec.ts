// ============================================================================
// Tests E2E — Feature "Solicitudes" (workflow OT⇄Compras).
//
// Cubre el comportamiento NUEVO del lado OT (pestaña Solicitudes del panel de
// Análisis):
//   1. Enviar ítems → salen del dashboard de Análisis y aparecen como globo
//      "Pendiente" en la pestaña Solicitudes (Tandas 2+3).
//   2. Cancelar el globo entero desde OT → la solicitud queda cancelada en DB y
//      los ítems vuelven al dashboard (Tanda 4 + reversión optimista).
//   3. Cancelar UN ítem del globo → ese ítem vuelve al dashboard; el resto del
//      globo sigue (granularidad de cancelación por ítem).
//
// Setup/teardown vía service role; las acciones de usuario van por UI. Datos de
// test marcados con [E2E …] (CLAUDE.md §17 — auto-limpieza por marcador).
//
// CORRER: npm run test:e2e -- solicitudes-ot.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { hasServiceRole, getServiceClient, getTestUserOrgId } from './helpers/db';
import type { SupabaseClient } from '@supabase/supabase-js';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

type Ctx = { catId: string; subId: string; unitId: string | null };
type Fixture = { ctx: Ctx; itemIds: string[]; budgetItemIds: string[] };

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

async function findDraftRevision(sb: SupabaseClient, orgId: string) {
  const { data: rev } = await sb.from('budget_revisions')
    .select('id, project_id').eq('organization_id', orgId).eq('status', 'borrador')
    .order('created_at', { ascending: false }).limit(1).maybeSingle();
  if (!rev) return null;
  const { data: lvl } = await sb.from('budget_levels').select('id').eq('revision_id', rev.id).limit(1).maybeSingle();
  if (!lvl) return null;
  const { data: typ } = await sb.from('budget_typologies').select('id').eq('level_id', lvl.id).limit(1).maybeSingle();
  if (!typ) return null;
  return { revisionId: rev.id as string, projectId: rev.project_id as string, typologyId: typ.id as string };
}

// Crea un catalog_item simple SIN precio oficial y lo pinea como budget_item
// "sin precio" en la revisión (aparece en el dashboard de Análisis, seleccionable).
async function mkSinPrecioBudgetItem(
  sb: SupabaseClient, orgId: string, fx: Fixture, typologyId: string, label: string,
): Promise<{ ciId: string; biId: string; designation: string }> {
  const tag = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
  const { data: ci } = await sb.from('catalog_items').insert({
    organization_id: orgId, category_id: fx.ctx.catId, subcategory_id: fx.ctx.subId,
    designation: `[E2E SOL ${label}] item ${tag}`, unit_id: fx.ctx.unitId,
    cost_type: 'material', status: 'sin_precio', kind: 'simple',
  }).select('id').single();
  fx.itemIds.push(ci!.id as string);
  const designation = `[E2E SOL ${label}] bi ${tag}`;
  const { data: bi } = await sb.from('budget_items').insert({
    organization_id: orgId, typology_id: typologyId, subcategory_key: fx.ctx.catId,
    catalog_item_id: ci!.id, free_description: designation, unit_symbol: 'uni',
    quantity_base: 1, unit_price: null, display_order: 9600,
  }).select('id').single();
  fx.budgetItemIds.push(bi!.id as string);
  return { ciId: ci!.id as string, biId: bi!.id as string, designation };
}

async function cleanup(sb: SupabaseClient, fx: Fixture) {
  for (const bi of fx.budgetItemIds) {
    const { data: pis } = await sb.from('price_request_items').select('request_id').eq('budget_item_id', bi);
    const reqIds = Array.from(new Set((pis ?? []).map((p) => p.request_id as string)));
    for (const r of reqIds) await sb.from('price_review_requests').delete().eq('id', r);
    await sb.from('budget_items').delete().eq('id', bi);
  }
  for (const id of fx.itemIds) await sb.from('catalog_items').delete().eq('id', id);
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
  const btn = page.getByRole('button', { name: /^solicitud de precio$/i }).first();
  await btn.waitFor({ state: 'visible', timeout: 60_000 });
  const header = page.getByRole('heading', { name: /^solicitud de precio$/i }).first();
  await expect(async () => {
    if (!(await header.isVisible())) await btn.click();
    await expect(header).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 60_000 });
}

async function panelRow(page: Page, designation: string) {
  const row = page.locator('tr', { hasText: designation }).first();
  await expect(row).toBeVisible({ timeout: 30_000 });
  return row;
}

// Cambia a la pestaña Solicitudes dentro del panel.
// T14 — el tab bar del panel se unificó al componente base <Tab> (role="tab",
// aria-selected). El locator se actualizó de role:button a role:tab acorde al
// ARIA correcto del componente (no es regresión: es el rol que el tab debe tener).
async function gotoRequestsTab(page: Page) {
  await page.getByRole('tab', { name: /^Solicitudes/ }).click();
  await expect(page.getByTestId('ot-request-globe').first()).toBeVisible({ timeout: 15_000 });
}

test.describe('Feature Solicitudes — pestaña OT', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(120_000);
  test.use({ actionTimeout: 25_000 });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  // 1 — Enviar saca del dashboard y crea el globo Pendiente.
  test('enviar saca el ítem del dashboard y lo muestra como globo Pendiente', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = { ctx: await resolveCtx(sb, orgId), itemIds: [], budgetItemIds: [] };
    try {
      const loc = await findDraftRevision(sb, orgId);
      test.skip(!loc, 'No hay revisión borrador con tipología.');
      if (!loc) return;
      const it = await mkSinPrecioBudgetItem(sb, orgId, fx, loc.typologyId, 'T1');

      await openAnalysisPanel(page, loc.projectId, loc.revisionId);
      const row = await panelRow(page, it.designation);
      await row.locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();

      // DB: se creó el request_item para este budget_item.
      const created = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('id, status').eq('budget_item_id', it.biId).maybeSingle();
        return data ?? null;
      });
      expect(created, 'debería crearse el request_item').toBeTruthy();

      // Dashboard (rediseño OT): el ítem enviado NO se quita del operativo — queda
      // visible en solo-lectura con el badge "Ya pedido" (hundido al fondo de su
      // globo). Antes el test esperaba su remoción (toHaveCount 0).
      await expect(
        page.locator('tr', { hasText: it.designation }).getByText('Ya pedido'),
      ).toBeVisible({ timeout: 15_000 });

      // Solicitudes: aparece el globo con la designación y estado Pendiente.
      await gotoRequestsTab(page);
      const globe = page.getByTestId('ot-request-globe').first();
      await globe.getByTestId('ot-request-toggle').click();
      await expect(globe.getByText(it.designation)).toBeVisible({ timeout: 10_000 });
      await expect(globe.getByText('Pendiente').first()).toBeVisible();
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 2 — Cancelar el globo entero devuelve los ítems al dashboard.
  test('cancelar el globo devuelve los ítems al dashboard', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = { ctx: await resolveCtx(sb, orgId), itemIds: [], budgetItemIds: [] };
    try {
      const loc = await findDraftRevision(sb, orgId);
      test.skip(!loc, 'No hay revisión borrador con tipología.');
      if (!loc) return;
      const a = await mkSinPrecioBudgetItem(sb, orgId, fx, loc.typologyId, 'T2a');
      const b = await mkSinPrecioBudgetItem(sb, orgId, fx, loc.typologyId, 'T2b');

      await openAnalysisPanel(page, loc.projectId, loc.revisionId);
      await (await panelRow(page, a.designation)).locator('input[type="checkbox"]').check();
      await (await panelRow(page, b.designation)).locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();

      const req = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('request_id').eq('budget_item_id', a.biId).maybeSingle();
        return data?.request_id ?? null;
      });
      expect(req, 'request creado').toBeTruthy();

      // Cancelar el globo desde OT.
      await gotoRequestsTab(page);
      const globe = page.getByTestId('ot-request-globe').first();
      // La reconciliación optimista→real (router.refresh tras enviar) re-renderiza
      // el globo: puede colapsarlo o dejar el botón deshabilitado mientras el
      // envío sigue pending. Reintento idempotente: asegurar expandido, esperar
      // habilitado y cancelar.
      await expect(async () => {
        const cancel = globe.getByTestId('ot-request-cancel');
        if (!(await cancel.isVisible().catch(() => false))) {
          await globe.getByTestId('ot-request-toggle').click();
        }
        await expect(cancel).toBeEnabled({ timeout: 2_000 });
        await cancel.click();
      }).toPass({ timeout: 30_000 });

      // DB: la solicitud quedó cancelada.
      const cancelled = await poll(async () => {
        const { data } = await sb.from('price_review_requests')
          .select('status').eq('id', req as string).maybeSingle();
        return data?.status === 'cancelled' ? data : null;
      });
      expect(cancelled, 'la solicitud debería quedar cancelada').toBeTruthy();

      // Dashboard: los ítems volvieron al operativo de Análisis. T14 — el tab
      // "Análisis" del panel es role="tab" (componente <Tab>); se selecciona por
      // rol, sin ambigüedad con el botón "Solicitud de precio" del header (role="button").
      await page.getByRole('tab', { name: /^Análisis$/ }).click();
      await expect(page.locator('tr', { hasText: a.designation })).toHaveCount(1, { timeout: 15_000 });
      await expect(page.locator('tr', { hasText: b.designation })).toHaveCount(1, { timeout: 15_000 });
    } finally {
      await cleanup(sb, fx);
    }
  });

  // 3 — Cancelar UN ítem del globo devuelve sólo ese ítem al dashboard.
  test('cancelar un ítem del globo devuelve sólo ese ítem al dashboard', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = { ctx: await resolveCtx(sb, orgId), itemIds: [], budgetItemIds: [] };
    try {
      const loc = await findDraftRevision(sb, orgId);
      test.skip(!loc, 'No hay revisión borrador con tipología.');
      if (!loc) return;
      const a = await mkSinPrecioBudgetItem(sb, orgId, fx, loc.typologyId, 'T3a');
      const b = await mkSinPrecioBudgetItem(sb, orgId, fx, loc.typologyId, 'T3b');

      await openAnalysisPanel(page, loc.projectId, loc.revisionId);
      await (await panelRow(page, a.designation)).locator('input[type="checkbox"]').check();
      await (await panelRow(page, b.designation)).locator('input[type="checkbox"]').check();
      await page.getByRole('button', { name: /^Solicitar/ }).click();

      const itemA = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('id').eq('budget_item_id', a.biId).maybeSingle();
        return data?.id ?? null;
      });
      expect(itemA, 'request_item de A creado').toBeTruthy();

      // Cancelar SÓLO el ítem A (✕ en su fila dentro del globo).
      await gotoRequestsTab(page);
      const globe = page.getByTestId('ot-request-globe').first();
      // Reintento idempotente (la reconciliación puede colapsar el globo o dejar
      // el botón pending mientras el envío se asienta).
      await expect(async () => {
        if (!(await globe.getByTestId('ot-request-item').first().isVisible().catch(() => false))) {
          await globe.getByTestId('ot-request-toggle').click();
        }
        const itemCancel = globe.getByTestId('ot-request-item')
          .filter({ hasText: a.designation }).getByTestId('ot-item-cancel');
        await expect(itemCancel).toBeEnabled({ timeout: 2_000 });
        await itemCancel.click();
      }).toPass({ timeout: 30_000 });

      // DB: el ítem A quedó cancelado; B sigue abierto.
      const cancelledA = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('status').eq('id', itemA as string).maybeSingle();
        return data?.status === 'cancelled' ? data : null;
      });
      expect(cancelledA, 'el ítem A debería quedar cancelado').toBeTruthy();
      const { data: stillB } = await sb.from('price_request_items')
        .select('status').eq('budget_item_id', b.biId).maybeSingle();
      expect(stillB?.status, 'B sigue abierto').toBe('open');

      // Dashboard: A volvió, B no (sigue enviado). T14 — el tab "Análisis" del
      // panel es role="tab" (componente <Tab>); se selecciona por rol.
      await page.getByRole('tab', { name: /^Análisis$/ }).click();
      // A volvió al operativo (seleccionable, sin "Ya pedido"); B sigue pedido y
      // queda visible con el badge "Ya pedido" (rediseño OT: no se quita del panel).
      const rowA = page.locator('tr', { hasText: a.designation });
      await expect(rowA).toHaveCount(1, { timeout: 15_000 });
      await expect(rowA.getByText('Ya pedido')).toHaveCount(0);
      await expect(
        page.locator('tr', { hasText: b.designation }).getByText('Ya pedido'),
      ).toBeVisible({ timeout: 15_000 });
    } finally {
      await cleanup(sb, fx);
    }
  });
});

export type _Page = Page;

// ============================================================================
// Playtest E2E — escenarios complejos del ciclo de vida de compuestos.
//
// Complementa (NO reemplaza) compuestos-en-revision.spec.ts y
// composiciones-flujo-completo.spec.ts. Cubre anidamiento real (2-3 niveles),
// ediciones simultáneas (supersede), cambios de estado de componentes,
// manual_ot cruzado con compuestos, panel de Análisis con anidados, y
// snapshot+recotización con anidados.
//
// Setup/teardown vía service role. Acciones de usuario por UI; la "carga de
// oficial" de Compras se simula insertando supplier_price (mismo trigger
// 029/040/041 que la UI) salvo donde se ejercita el form inline real.
//
// CORRER (build mode, convención oficial): npm run test:e2e
// ============================================================================

import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { hasServiceRole, getServiceClient, getTestUserOrgId } from './helpers/db';
import { clickUntilTrue, clickUntilVisible } from './helpers/ui';
import {
  type Fixture,
  newFixture, resolveCtx, mkSimple, mkComposite, addPrice, createNestedRecipe, pinComposite, pinSimpleManual,
  addComponent, softRemoveComponent, setComponentBrandLock, recipeTotal,
  budgetItemPrice, pollBudgetItemPrice, pollRecipeTotal,
  poll, cleanup,
  openAnalysisPanel, panelRow, openComprasRevisionRequests, assertTreeRenderedInPurchases,
} from './helpers/composites';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

test.describe('Playtest — escenarios complejos de compuestos', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(120_000);
  test.use({ actionTimeout: 25_000 });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  // Helper local: enviar el compuesto raíz desde el panel y devolver requestId.
  async function sendCompositeFromPanel(
    page: import('@playwright/test').Page,
    sb: import('@supabase/supabase-js').SupabaseClient,
    pin: { projectId: string; revisionId: string; budgetItemId: string },
    rootCompositeId: string,
  ) {
    await openAnalysisPanel(page, pin.projectId, pin.revisionId);
    const row = await panelRow(page, `[E2E pin] ${rootCompositeId.slice(0, 8)}`);
    await row.locator('input[type="checkbox"]').check();
    await clickUntilTrue(
      page.getByRole('button', { name: /^Solicitar/ }),
      async () => !!(await sb.from('price_request_items').select('id')
        .eq('budget_item_id', pin.budgetItemId).limit(1).maybeSingle()).data,
    );
  }

  // Helper local: OT avisa la actualización de una composición desde el editor.
  async function avisarFromEditor(page: import('@playwright/test').Page, compositeId: string) {
    await page.goto(`/dashboard/oficina-tecnica/recetas/${compositeId}`, { waitUntil: 'domcontentloaded' });
    const avisar = page.getByRole('button', { name: /avisar actualización/i });
    const modalConfirm = page.getByRole('button', { name: /^avisar$/i });
    await clickUntilVisible(avisar, modalConfirm);
    await modalConfirm.click();
  }

  // Devuelve los request_items (vivos + superseded + cancelled) de un budget_item.
  async function reqItemsOf(sb: import('@supabase/supabase-js').SupabaseClient, budgetItemId: string) {
    const { data } = await sb.from('price_request_items')
      .select('id, catalog_item_id, status, superseded_at, superseded_by, cancelled_at, brand_snapshot, brand_locked_snapshot')
      .eq('budget_item_id', budgetItemId);
    return data ?? [];
  }

  // Lleva la revisión a enviada_cliente vía la action real (crea el snapshot).
  async function markSentToClient(
    page: import('@playwright/test').Page,
    sb: import('@supabase/supabase-js').SupabaseClient,
    projectId: string, revisionId: string,
  ) {
    await sb.from('budget_revisions').update({ status: 'aprobada_para_enviar' }).eq('id', revisionId);
    await page.goto(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`, { waitUntil: 'domcontentloaded' });
    await clickUntilVisible(
      page.getByRole('button', { name: /^resumen$/i }),
      page.getByRole('button', { name: /marcar enviada al cliente/i }),
    );
    await clickUntilTrue(
      page.getByRole('button', { name: /marcar enviada al cliente/i }),
      async () => (await sb.from('budget_revisions').select('status').eq('id', revisionId).maybeSingle()).data?.status === 'enviada_cliente',
    );
  }

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 1 — Anidados con flujo completo
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 1 — Anidado nivel 2: envío expande TODOS los simples del nivel 2 como request_items', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = newFixture(await resolveCtx(sb, orgId));
    try {
      // Tablero → Módulo (compuesto) → 2 simples sin precio (pendientes).
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // Los 2 simples del nivel 2 deben tener request_items (catalog_item=hoja,
      // budget_item=el compuesto raíz).
      for (const leaf of nested.leafSimpleIds) {
        const ri = await poll(async () => (await sb.from('price_request_items')
          .select('id, budget_item_id').eq('budget_item_id', pin.budgetItemId)
          .eq('catalog_item_id', leaf).maybeSingle()).data, 15_000);
        expect(ri, `request_item de la hoja ${leaf.slice(0, 8)} debería existir`).toBeTruthy();
      }
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 1 — Anidado nivel 2: cargar la hoja más profunda cascadea hasta el budget_item raíz (mig 041)', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = newFixture(await resolveCtx(sb, orgId));
    try {
      // 1 sola hoja profunda sin precio → todo el árbol arranca sin precio.
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 1, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      expect(await budgetItemPrice(sb, pin.budgetItemId), 'arranca sin precio').toBe(0);
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // Compras carga el oficial de la hoja más profunda (simula carga real).
      await addPrice(sb, orgId, fx, nested.leafSimpleIds[0], 1500, 'oficial');

      // Cascada mig 041: receta interna y raíz se recalculan; budget_item raíz queda 1500.
      expect(await pollRecipeTotal(sb, nested.recipeIdsByLevel[1], 1500), 'receta interna recalculada').toBe(true);
      expect(await pollRecipeTotal(sb, nested.rootRecipeId, 1500), 'receta raíz recalculada').toBe(true);
      expect(await pollBudgetItemPrice(sb, pin.budgetItemId, 1500), 'budget_item raíz actualizado por cascada').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 1 — Anidado nivel 2: carga en orden inverso (nivel 2 → nivel 1) cierra la solicitud al final', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = newFixture(await resolveCtx(sb, orgId));
    try {
      // Raíz con un simple propio (nivel 1) + un compuesto interno con 1 simple (nivel 2).
      const nested = await createNestedRecipe(sb, orgId, fx, {
        depth: 2, leafCount: 1, leafPrice: null, rootExtraSimplePrice: null,
      });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // Identificar las hojas pedidas (todas las hojas simples sin oficial).
      const { data: items } = await sb.from('price_request_items')
        .select('id, catalog_item_id, status')
        .eq('budget_item_id', pin.budgetItemId);
      const leafIds = (items ?? []).map((i) => i.catalog_item_id as string);
      expect(leafIds.length, 'deberían pedirse >=2 hojas (nivel 1 + nivel 2)').toBeGreaterThanOrEqual(2);

      // Cargar en orden INVERSO: primero la hoja del nivel 2 (la más profunda).
      // Estado intermedio consistente: esa hoja resuelta, al menos otra abierta.
      await addPrice(sb, orgId, fx, nested.leafSimpleIds[0], 900, 'oficial');
      const midOk = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('catalog_item_id, status').eq('budget_item_id', pin.budgetItemId);
        const live = data ?? [];
        const deepResolved = live.find((i) => i.catalog_item_id === nested.leafSimpleIds[0])?.status === 'resolved';
        const someOpen = live.some((i) => i.status === 'open');
        return deepResolved && someOpen ? true : null;
      }, 15_000);
      expect(midOk, 'tras cargar la hoja profunda: esa resuelta y al menos otra abierta').toBe(true);

      // Cargar la(s) hoja(s) restante(s) (nivel 1).
      const remaining = leafIds.filter((id) => id !== nested.leafSimpleIds[0]);
      for (const id of remaining) await addPrice(sb, orgId, fx, id, 700, 'oficial');

      // Todas las hojas resueltas (item-level; el rollup del header lo hace la
      // action de Compras, no el insert directo de este fixture).
      const allResolved = await poll(async () => {
        const { data } = await sb.from('price_request_items')
          .select('status').eq('budget_item_id', pin.budgetItemId);
        const live = data ?? [];
        return live.length > 0 && live.every((i) => i.status === 'resolved') ? true : null;
      }, 20_000);
      expect(allResolved, 'todas las hojas deberían quedar resueltas al cargar sus oficiales').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 1 — Anidado nivel 3 (defensivo): cargar la hoja más profunda cascadea por los 3 niveles sin romper', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx: Fixture = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 3, leafCount: 1, leafPrice: null });
      expect(nested.recipeIdsByLevel.length, 'deberían existir 3 niveles de receta').toBe(3);
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // Carga de la hoja más profunda → cascada por los 3 niveles.
      await addPrice(sb, orgId, fx, nested.leafSimpleIds[0], 2000, 'oficial');
      for (const recId of nested.recipeIdsByLevel) {
        expect(await pollRecipeTotal(sb, recId, 2000), `receta nivel ${recId.slice(0, 8)} recalculada`).toBe(true);
      }
      expect(await pollBudgetItemPrice(sb, pin.budgetItemId, 2000), 'budget_item raíz actualizado (cascada 3 niveles)').toBe(true);

      // La UI de Compras renderiza el árbol sin romperse.
      await openComprasRevisionRequests(page);
      await assertTreeRenderedInPurchases(page, [`[E2E pin] ${nested.rootCompositeId.slice(0, 8)}`]);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 2 — Ediciones simultáneas (supersede granular)
  // Compuesto plano (el budget_item pinea la receta cuyos componentes se editan,
  // que es donde el supersede de revisión aplica).
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 2 — Editar (AGREGAR componente) con solicitud abierta: nuevo request_item, viejos vigentes', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 1, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);
      expect((await reqItemsOf(sb, pin.budgetItemId)).length).toBe(2);

      const s3 = await mkSimple(sb, orgId, fx, 'add', {});
      await addComponent(sb, orgId, nested.rootRecipeId, s3);
      await avisarFromEditor(page, nested.rootCompositeId);

      const newItem = await poll(async () => {
        const items = await reqItemsOf(sb, pin.budgetItemId);
        return items.find((i) => i.catalog_item_id === s3 && !i.superseded_at && !i.cancelled_at) ?? null;
      }, 15_000);
      expect(newItem, 'debería aparecer request_item para el componente agregado').toBeTruthy();
      const after = await reqItemsOf(sb, pin.budgetItemId);
      for (const leaf of nested.leafSimpleIds) {
        const it = after.find((i) => i.catalog_item_id === leaf && !i.superseded_at && !i.cancelled_at);
        expect(it, `el componente viejo ${leaf.slice(0, 8)} sigue vigente`).toBeTruthy();
      }
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 2 — Editar (QUITAR componente) con solicitud abierta: su request_item queda cancelado', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 1, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      await softRemoveComponent(sb, nested.rootRecipeId, nested.leafSimpleIds[1]);
      await avisarFromEditor(page, nested.rootCompositeId);

      const cancelled = await poll(async () => {
        const it = (await reqItemsOf(sb, pin.budgetItemId)).find((i) => i.catalog_item_id === nested.leafSimpleIds[1]);
        return it?.cancelled_at ? true : null;
      }, 15_000);
      expect(cancelled, 'el request_item del componente quitado debería quedar cancelado').toBe(true);
      const s0 = (await reqItemsOf(sb, pin.budgetItemId)).find((i) => i.catalog_item_id === nested.leafSimpleIds[0]);
      expect(s0?.cancelled_at, 'el otro componente sigue vigente').toBeFalsy();
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 2 — Editar (cambiar MARCA fijada) con solicitud abierta: viejo superseded + nuevo con la marca', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 1, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      await setComponentBrandLock(sb, nested.rootRecipeId, nested.leafSimpleIds[0], 'MarcaPliego');
      await avisarFromEditor(page, nested.rootCompositeId);

      const ok = await poll(async () => {
        const forS0 = (await reqItemsOf(sb, pin.budgetItemId)).filter((i) => i.catalog_item_id === nested.leafSimpleIds[0]);
        const superseded = forS0.find((i) => i.superseded_at && i.superseded_by);
        const fresh = forS0.find((i) => !i.superseded_at && !i.cancelled_at && i.brand_locked_snapshot);
        return superseded && fresh ? { superseded, fresh } : null;
      }, 15_000);
      expect(ok, 'debería haber un item superseded + uno nuevo con marca fijada').toBeTruthy();
      expect(ok!.superseded.superseded_by).toBe(ok!.fresh.id);
      expect(ok!.fresh.brand_snapshot).toBe('MarcaPliego');
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 2 — Compras carga un componente y luego OT edita otro: el precio cargado se conserva', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 1, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // Compras carga el oficial del componente 0 → su item resuelve.
      await addPrice(sb, orgId, fx, nested.leafSimpleIds[0], 1200, 'oficial');
      const s0Resolved = await poll(async () => {
        const it = (await reqItemsOf(sb, pin.budgetItemId)).find((i) => i.catalog_item_id === nested.leafSimpleIds[0]);
        return it?.status === 'resolved' ? true : null;
      }, 15_000);
      expect(s0Resolved, 'el componente cargado debería quedar resuelto').toBe(true);

      // OT edita el OTRO componente y avisa.
      await setComponentBrandLock(sb, nested.rootRecipeId, nested.leafSimpleIds[1], 'MarcaY');
      await avisarFromEditor(page, nested.rootCompositeId);

      // El item resuelto del componente 0 se conserva; el 1 tiene item nuevo.
      const conserved = await poll(async () => {
        const items = await reqItemsOf(sb, pin.budgetItemId);
        const s0 = items.find((i) => i.catalog_item_id === nested.leafSimpleIds[0]);
        const s1New = items.find((i) => i.catalog_item_id === nested.leafSimpleIds[1] && !i.superseded_at && !i.cancelled_at && i.brand_locked_snapshot);
        return s0?.status === 'resolved' && s1New ? true : null;
      }, 15_000);
      expect(conserved, 'el precio cargado se conserva y el otro componente tiene item nuevo').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 3 — Cambios de estado de componentes
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 3 — Componente ya oficial al envío: no se pide; Compras lo ve "Ya oficial" + Re-cotizar', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sOff = await mkSimple(sb, orgId, fx, 'g3-off', { price: 1000, source: 'oficial' });
      const sPend = await mkSimple(sb, orgId, fx, 'g3-pend', {});
      const comp = await mkComposite(sb, orgId, fx, 'g3a', [sOff, sPend]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, comp.compositeId);

      const items = await reqItemsOf(sb, pin.budgetItemId);
      expect(items.find((i) => i.catalog_item_id === sPend), 'el componente sin precio se pide').toBeTruthy();
      expect(items.find((i) => i.catalog_item_id === sOff), 'el componente ya oficial NO se pide').toBeFalsy();

      await openComprasRevisionRequests(page);
      await expect(page.getByText(/ya oficial/i).first()).toBeVisible({ timeout: 15_000 });
      await expect(page.getByRole('button', { name: /re-cotizar/i }).first()).toBeVisible();
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 3 — Re-cotizar un componente ya oficial desde el árbol carga un precio nuevo', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sOff = await mkSimple(sb, orgId, fx, 'g3b-off', { price: 1000, source: 'oficial' });
      const sPend = await mkSimple(sb, orgId, fx, 'g3b-pend', {});
      const comp = await mkComposite(sb, orgId, fx, 'g3b', [sOff, sPend]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, comp.compositeId);

      await openComprasRevisionRequests(page);
      // Re-cotizar abre el PriceAddForm del componente ya oficial.
      await clickUntilVisible(
        page.getByRole('button', { name: /re-cotizar/i }).first(),
        page.locator('input[name="unit_price"]').first(),
      );
      await page.locator('select[name="supplier_id"]').first().selectOption({ index: 1 });
      await page.locator('input[name="unit_price"]').first().fill('600');
      await page.getByRole('button', { name: /guardar precio/i }).first().click();

      const ok = await poll(async () => {
        const { data } = await sb.from('supplier_prices').select('id')
          .eq('catalog_item_id', sOff).eq('source', 'oficial').eq('active', true);
        return (data?.length ?? 0) >= 2 ? true : null;
      }, 15_000);
      expect(ok, 'Re-cotizar debería agregar un nuevo precio oficial al componente').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 3 — Componente proyectado al envío llega pendiente y se puede cargar oficial', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sProj = await mkSimple(sb, orgId, fx, 'g3-proj', { price: 500, source: 'proyectado' });
      const sOff = await mkSimple(sb, orgId, fx, 'g3c-off', { price: 800, source: 'oficial' });
      const comp = await mkComposite(sb, orgId, fx, 'g3c', [sProj, sOff]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, comp.compositeId);

      const items = await reqItemsOf(sb, pin.budgetItemId);
      expect(items.find((i) => i.catalog_item_id === sProj), 'el proyectado se pide (no es oficial)').toBeTruthy();
      expect(items.find((i) => i.catalog_item_id === sOff), 'el oficial no se pide').toBeFalsy();

      await addPrice(sb, orgId, fx, sProj, 550, 'oficial');
      const resolved = await poll(async () => {
        const it = (await reqItemsOf(sb, pin.budgetItemId)).find((i) => i.catalog_item_id === sProj);
        return it?.status === 'resolved' ? true : null;
      }, 15_000);
      expect(resolved, 'cargar oficial sobre el proyectado lo resuelve').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 3 — Componente sin precio al envío: flujo normal lo resuelve al cargar oficial', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const sPend = await mkSimple(sb, orgId, fx, 'g3d-pend', {});
      const comp = await mkComposite(sb, orgId, fx, 'g3d', [sPend]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, comp.compositeId);

      const it0 = (await reqItemsOf(sb, pin.budgetItemId)).find((i) => i.catalog_item_id === sPend);
      expect(it0?.status, 'el componente sin precio llega abierto').toBe('open');
      await addPrice(sb, orgId, fx, sPend, 300, 'oficial');
      const resolved = await poll(async () => {
        const it = (await reqItemsOf(sb, pin.budgetItemId)).find((i) => i.catalog_item_id === sPend);
        return it?.status === 'resolved' ? true : null;
      }, 15_000);
      expect(resolved, 'cargar oficial lo resuelve').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 4 — manual_ot cruzado con compuestos
  // Decisión de producto (Fase 2.D.4, Opción B): _compute_recipe_impl (mig 035)
  // usa manual_ot del componente como FALLBACK en el precio de receta cuando no
  // hay oficial vigente. El compuesto avanza con ese precio aproximado y el panel
  // de Análisis lo refleja como 'Manual OT' (peor estado entre componentes), en
  // lugar de bloquearlo en sin_precio. Estos tests aseveran ese invariante +
  // la independencia a nivel budget_item.
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 4 — manual_ot del técnico (budget_item simple) y compuesto coexisten sin contaminarse', async ({ page }) => {
    void page;
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // Arandela con oficial en catálogo; compuesto la usa (→ usa el oficial).
      const arandela = await mkSimple(sb, orgId, fx, 'g4-arandela', { price: 1000, source: 'oficial' });
      const comp = await mkComposite(sb, orgId, fx, 'g4-conjunto', [arandela]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      // El técnico carga la arandela como ítem simple manual (precio a mano) en la misma revisión.
      const manualBi = await pinSimpleManual(sb, orgId, fx, arandela, pin.revisionId, 999);
      expect(manualBi, 'budget_item manual creado').toBeTruthy();

      // El compuesto usa el oficial (1000), no el manual del técnico (999).
      expect(await budgetItemPrice(sb, pin.budgetItemId), 'el compuesto usa el oficial').toBe(1000);
      expect(await budgetItemPrice(sb, manualBi!), 'el ítem simple usa el manual del técnico').toBe(999);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 4 — Compras carga oficial sobre un componente que estaba manual_ot: el compuesto refleja el oficial', async ({ page }) => {
    void page;
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // Arandela con manual_ot (sin oficial todavía).
      const arandela = await mkSimple(sb, orgId, fx, 'g4b-arandela', { price: 999, source: 'manual_ot' });
      const comp = await mkComposite(sb, orgId, fx, 'g4b-conjunto', [arandela]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      // Compras valida → carga oficial. El oficial gana sobre manual_ot (prioridad de source).
      await addPrice(sb, orgId, fx, arandela, 1100, 'oficial');
      expect(await pollRecipeTotal(sb, comp.recipeId, 1100), 'la receta refleja el oficial').toBe(true);
      expect(await pollBudgetItemPrice(sb, pin.budgetItemId, 1100), 'el budget_item del compuesto refleja el oficial').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 4 — Aislamiento: un budget_item manual de un componente NO altera el precio del compuesto', async ({ page }) => {
    void page;
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const arandela = await mkSimple(sb, orgId, fx, 'g4c-arandela', { price: 1000, source: 'oficial' });
      const comp = await mkComposite(sb, orgId, fx, 'g4c-conjunto', [arandela]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      const before = await budgetItemPrice(sb, pin.budgetItemId);
      expect(before).toBe(1000);

      // Crear un budget_item manual (precio a mano) para la arandela: NO debe
      // tocar el precio del compuesto (lee supplier_prices, no budget_items).
      await pinSimpleManual(sb, orgId, fx, arandela, pin.revisionId, 777);
      await poll(async () => true, 1500);
      expect(await budgetItemPrice(sb, pin.budgetItemId), 'el compuesto no cambia por un manual a nivel budget_item').toBe(1000);
      expect(await recipeTotal(sb, comp.recipeId), 'la receta sigue usando el oficial').toBe(1000);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 4 — Compuesto con componente sólo en manual_ot: el panel lo muestra como Manual OT', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // Componente con manual_ot y sin oficial → el cálculo de receta cae al fallback.
      const arandela = await mkSimple(sb, orgId, fx, 'g4d-arandela', { price: 850, source: 'manual_ot' });
      const comp = await mkComposite(sb, orgId, fx, 'g4d-conjunto', [arandela]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      // Consistencia: el precio del compuesto deriva del manual_ot (no es 0).
      expect(await budgetItemPrice(sb, pin.budgetItemId), 'el compuesto usa el manual_ot como fallback').toBe(850);

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${comp.compositeId.slice(0, 8)}`);
      // Aparece por defecto (no oficial) y muestra el tag Manual OT, NO sin_precio.
      await expect(row.getByText('Manual OT')).toBeVisible();
      await expect(row.getByText('Sin precio')).toHaveCount(0);
      // El ícono Stack2 sigue presente (es compuesto).
      await expect(row.getByTestId('composite-icon')).toBeVisible();
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 4 — Compuesto manual_ot enviado a Compras: al cargar oficial la hoja resuelve y el compuesto pasa a oficial', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const arandela = await mkSimple(sb, orgId, fx, 'g4e-arandela', { price: 850, source: 'manual_ot' });
      const comp = await mkComposite(sb, orgId, fx, 'g4e-conjunto', [arandela]);
      const pin = await pinComposite(sb, orgId, fx, comp.compositeId, comp.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      // Compuesto manual_ot → se envía a Compras desde el panel (la hoja manual_ot
      // se considera pendiente: no tiene oficial vigente).
      await sendCompositeFromPanel(page, sb, pin, comp.compositeId);
      const ri = await poll(async () => (await sb.from('price_request_items').select('id')
        .eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', arandela).maybeSingle()).data, 15_000);
      expect(ri, 'la hoja manual_ot se pide (no es oficial)').toBeTruthy();

      // Compras carga oficial → el request_item resuelve y el oficial gana sobre manual_ot.
      await addPrice(sb, orgId, fx, arandela, 900, 'oficial');
      const resolved = await poll(async () => {
        const it = (await sb.from('price_request_items').select('status')
          .eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', arandela).maybeSingle()).data;
        return it?.status === 'resolved' ? true : null;
      }, 15_000);
      expect(resolved, 'cargar oficial resuelve la hoja que estaba manual_ot').toBe(true);
      expect(await pollBudgetItemPrice(sb, pin.budgetItemId, 900), 'el compuesto pasa a reflejar el oficial').toBe(true);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 5 — Panel de Análisis con anidados
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 5 — Anidado nivel 2 todo oficial: NO aparece por defecto, SÍ en filtro Oficial', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 2, leafPrice: 1000, leafSource: 'oficial' });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const designation = `[E2E pin] ${nested.rootCompositeId.slice(0, 8)}`;
      await expect(page.getByText(designation), 'oficial: excluido por defecto').toHaveCount(0);
      await page.getByRole('button', { name: /^Actualizado \(/ }).click();
      await expect(page.getByText(designation), 'oficial: visible en filtro Actualizado').toBeVisible({ timeout: 15_000 });
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 5 — Anidado nivel 2 con una hoja sin precio: raíz sin_precio + tooltip de componentes', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${nested.rootCompositeId.slice(0, 8)}`);
      await expect(row.getByTestId('composite-icon')).toBeVisible();
      await expect(row.getByText('Sin precio')).toBeVisible();
      await expect(row.getByText('Manual OT')).toHaveCount(0);
      await row.getByTestId('composite-icon').hover();
      await expect(page.getByTestId('composite-tooltip')).toBeVisible({ timeout: 10_000 });
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 5 — Anidado: hoja nivel-1 proyectada + nivel-2 oficial → raíz proyectado (peor estado), no oficial', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // inner (nivel 2) con oficial; raíz = [inner, simple proyectado nivel 1].
      const leaf = await mkSimple(sb, orgId, fx, 'g5-leaf', { price: 1000, source: 'oficial' });
      const inner = await mkComposite(sb, orgId, fx, 'g5-inner', [leaf]);
      const sProj = await mkSimple(sb, orgId, fx, 'g5-proj', { price: 500, source: 'proyectado' });
      const root = await mkComposite(sb, orgId, fx, 'g5-root', [inner.compositeId, sProj]);
      const pin = await pinComposite(sb, orgId, fx, root.compositeId, root.recipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;

      await openAnalysisPanel(page, pin.projectId, pin.revisionId);
      const row = await panelRow(page, `[E2E pin] ${root.compositeId.slice(0, 8)}`);
      // Peor estado = proyectado (no hay componente manual_ot en este escenario).
      // Aparece por defecto (proyectado no se excluye) y no como Manual OT.
      await expect(row.getByText('Proyectado')).toBeVisible();
      await expect(row.getByText('Manual OT')).toHaveCount(0);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 5 — Selección + envío de anidado desde el panel: Compras ve el árbol (raíz + interno)', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 2, leafPrice: null });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // Ambas hojas del nivel 2 deben tener request_item.
      for (const leaf of nested.leafSimpleIds) {
        const ri = await poll(async () => (await sb.from('price_request_items').select('id')
          .eq('budget_item_id', pin.budgetItemId).eq('catalog_item_id', leaf).maybeSingle()).data, 15_000);
        expect(ri, `request_item de la hoja ${leaf.slice(0, 8)}`).toBeTruthy();
      }
      await openComprasRevisionRequests(page);
      await assertTreeRenderedInPurchases(page, [`[E2E pin] ${nested.rootCompositeId.slice(0, 8)}`]);
    } finally {
      await cleanup(sb, fx);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 6 — Snapshot + recotización con anidados
  // (Estos tests mutan el estado de una revisión real; el finally lo restaura.)
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 6 — Anidado enviado a cliente: snapshot congela la composición (JSON + total)', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    let revisionId: string | null = null;
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 1, leafPrice: 1000, leafSource: 'oficial' });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      revisionId = pin.revisionId;

      await markSentToClient(page, sb, pin.projectId, pin.revisionId);

      const snap = await poll(async () => (await sb.from('catalog_recipe_snapshots')
        .select('id, components_json, total_unit_price')
        .eq('revision_id', pin.revisionId).eq('recipe_id', nested.rootRecipeId).maybeSingle()).data, 20_000);
      expect(snap, 'debería existir snapshot de la receta raíz para la revisión').toBeTruthy();
      expect(Array.isArray(snap!.components_json) && (snap!.components_json as unknown[]).length > 0, 'snapshot con componentes').toBe(true);
      expect(Number(snap!.total_unit_price), 'snapshot con total congelado').toBe(1000);
    } finally {
      if (revisionId) {
        await sb.from('catalog_recipe_snapshots').delete().eq('revision_id', revisionId);
        await sb.from('budget_revisions').update({ status: 'borrador' }).eq('id', revisionId);
      }
      await cleanup(sb, fx);
    }
  });

  test('Grupo 6 — Cambio de precio post-snapshot: el snapshot queda fijo y el budget_item enviado no se modifica', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    let revisionId: string | null = null;
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 1, leafPrice: 1000, leafSource: 'oficial' });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      revisionId = pin.revisionId;
      const priceBefore = await budgetItemPrice(sb, pin.budgetItemId);
      expect(priceBefore).toBe(1000);

      await markSentToClient(page, sb, pin.projectId, pin.revisionId);
      const snapBefore = (await sb.from('catalog_recipe_snapshots').select('total_unit_price')
        .eq('revision_id', pin.revisionId).eq('recipe_id', nested.rootRecipeId).maybeSingle()).data?.total_unit_price;

      // Cargar un oficial MÁS BARATO para la hoja profunda → cambia el precio vivo.
      await addPrice(sb, orgId, fx, nested.leafSimpleIds[0], 400, 'oficial');
      // El precio vivo de la receta baja; pero la revisión enviada está excluida
      // de la cascada (budget_item congelado) y el snapshot no se mueve.
      await poll(async () => true, 2500);
      const snapAfter = (await sb.from('catalog_recipe_snapshots').select('total_unit_price')
        .eq('revision_id', pin.revisionId).eq('recipe_id', nested.rootRecipeId).maybeSingle()).data?.total_unit_price;
      expect(Number(snapAfter), 'el snapshot no cambia').toBe(Number(snapBefore));
      expect(await budgetItemPrice(sb, pin.budgetItemId), 'el budget_item enviado queda congelado').toBe(1000);
    } finally {
      if (revisionId) {
        await sb.from('catalog_recipe_snapshots').delete().eq('revision_id', revisionId);
        await sb.from('budget_revisions').update({ status: 'borrador' }).eq('id', revisionId);
      }
      await cleanup(sb, fx);
    }
  });

  test('Grupo 6 — Recotizar la revisión enviada: vuelve a borrador, conserva el snapshot y reactiva la cascada', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    let revisionId: string | null = null;
    try {
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 1, leafPrice: 1000, leafSource: 'oficial' });
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      revisionId = pin.revisionId;

      await markSentToClient(page, sb, pin.projectId, pin.revisionId);
      // Recotizar desde el panel Resumen (queda abierto tras enviar).
      const textarea = page.locator('textarea').first();
      await clickUntilVisible(page.getByRole('button', { name: /recotizar/i }), textarea);
      await textarea.fill('Playtest: recotización de revisión con compuesto anidado.');
      await clickUntilTrue(
        page.getByRole('button', { name: /confirmar recotización/i }),
        async () => (await sb.from('budget_revisions').select('status').eq('id', pin.revisionId).maybeSingle()).data?.status === 'borrador',
      );

      // Snapshot se conserva (histórico).
      const snap = (await sb.from('catalog_recipe_snapshots').select('id')
        .eq('revision_id', pin.revisionId).eq('recipe_id', nested.rootRecipeId).maybeSingle()).data;
      expect(snap, 'el snapshot se conserva tras recotizar').toBeTruthy();

      // Cascada reactivada en borrador: cargar un oficial nuevo actualiza el budget_item.
      await addPrice(sb, orgId, fx, nested.leafSimpleIds[0], 700, 'oficial');
      expect(await pollBudgetItemPrice(sb, pin.budgetItemId, 700), 'en borrador la cascada vuelve a actualizar el budget_item').toBe(true);
    } finally {
      if (revisionId) {
        await sb.from('catalog_recipe_snapshots').delete().eq('revision_id', revisionId);
        await sb.from('budget_revisions').update({ status: 'borrador' }).eq('id', revisionId);
      }
      await cleanup(sb, fx);
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // GRUPO 7 — Supersede transitivo en compuestos anidados (Fase 2.D.4)
  // Un compuesto es UNO solo viva donde viva: editar la receta de un anidado
  // debe propagar supersede a las solicitudes de revisión que pinnean el raíz
  // que lo contiene, no sólo a las que pinnean la receta editada directamente.
  // ──────────────────────────────────────────────────────────────────────────

  test('Grupo 7 — Anidado nivel 2: editar la receta INTERNA propaga supersede a la solicitud del raíz', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // root (Nivel1) → inner (Nivel2) → hojas. El budget_item pinnea SOLO el raíz.
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 2, leafCount: 2, leafPrice: null });
      const innerRecipeId    = nested.recipeIdsByLevel[1];
      const innerCompositeId = nested.compositeIdsByLevel[1];
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // OT agrega un componente a la receta INTERNA (no pinneada directamente).
      const sNuevo = await mkSimple(sb, orgId, fx, 'g7a-nuevo', {});
      await addComponent(sb, orgId, innerRecipeId, sNuevo);
      await avisarFromEditor(page, innerCompositeId);

      // El supersede transitivo debe crear el request_item en el budget_item del RAÍZ.
      const newItem = await poll(async () => {
        const items = await reqItemsOf(sb, pin.budgetItemId);
        return items.find((i) => i.catalog_item_id === sNuevo && !i.superseded_at && !i.cancelled_at) ?? null;
      }, 15_000);
      expect(newItem, 'editar la receta interna debería sumar un request_item al raíz').toBeTruthy();

      // El motivo debe indicar que el cambio fue en un anidado.
      const { data: ri } = await sb.from('price_request_items')
        .select('change_reason').eq('id', newItem!.id).maybeSingle();
      expect(ri?.change_reason ?? '', 'el motivo indica anidación').toMatch(/anidado/i);
    } finally {
      await cleanup(sb, fx);
    }
  });

  test('Grupo 7 — Anidado nivel 3: editar la receta del MEDIO propaga supersede al raíz en solicitud', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // root (Nivel1) → medio (Nivel2) → interno (Nivel3) → hojas. Pin SOLO el raíz.
      const nested = await createNestedRecipe(sb, orgId, fx, { depth: 3, leafCount: 1, leafPrice: null });
      const midRecipeId    = nested.recipeIdsByLevel[1];
      const midCompositeId = nested.compositeIdsByLevel[1];
      const pin = await pinComposite(sb, orgId, fx, nested.rootCompositeId, nested.rootRecipeId);
      test.skip(!pin, 'No hay revisión borrador con tipología.');
      if (!pin) return;
      await sendCompositeFromPanel(page, sb, pin, nested.rootCompositeId);

      // OT agrega un componente a la receta del MEDIO (a dos niveles del raíz).
      const sNuevo = await mkSimple(sb, orgId, fx, 'g7b-nuevo', {});
      await addComponent(sb, orgId, midRecipeId, sNuevo);
      await avisarFromEditor(page, midCompositeId);

      const newItem = await poll(async () => {
        const items = await reqItemsOf(sb, pin.budgetItemId);
        return items.find((i) => i.catalog_item_id === sNuevo && !i.superseded_at && !i.cancelled_at) ?? null;
      }, 15_000);
      expect(newItem, 'editar la receta del medio debería sumar un request_item al raíz').toBeTruthy();

      const { data: ri } = await sb.from('price_request_items')
        .select('change_reason').eq('id', newItem!.id).maybeSingle();
      expect(ri?.change_reason ?? '', 'el motivo indica anidación').toMatch(/anidado/i);
    } finally {
      await cleanup(sb, fx);
    }
  });
});

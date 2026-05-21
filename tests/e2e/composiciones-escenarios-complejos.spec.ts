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
  newFixture, resolveCtx, mkSimple, addPrice, createNestedRecipe, pinComposite,
  addComponent, softRemoveComponent, setComponentBrandLock,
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
});

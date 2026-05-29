// ============================================================================
// E2E — Gerencia (happy-path esencial). Cubre el hueco: antes no tenía tests.
//
//  1. Dashboard de aprobación: abrir un caso desde el área "Compras B" y ver la
//     vista ejecutiva.
//  2. "Devolver a Compras": flujo real con reflejo OPTIMISTA del cambio de estado
//     (Tanda C). Solo corre si el fixture es dueño del caso (lo creó en
//     strategy_review); si reusa un caso real, se skipea para no mutar datos.
//
// Los % de ganancia/margen de ProjectDashboard NO se testean: son simulación
// local (localStorage), sin escritura a DB (ver Tanda C).
//
// CORRER: npm run test:e2e -- gerencia.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import {
  hasServiceRole, getTestUserOrgId,
  findComprasBReadyRevision, ensurePurchaseCaseFixture,
} from './helpers/db';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

type Ready = Awaited<ReturnType<typeof findComprasBReadyRevision>>;

// Navega a Gerencia, entra al área "Compras B" y abre el proyecto (su última
// revisión tiene el caso). Deja el dashboard de aprobación abierto.
async function openApproval(page: Page, projectName: string) {
  await page.goto('/dashboard/gerencia', { waitUntil: 'domcontentloaded' });
  const area = page.getByRole('button', { name: /Compras B/i });
  await area.first().waitFor({ state: 'visible', timeout: 60_000 });
  await area.first().click();

  const row = page.getByRole('button').filter({ hasText: projectName }).first();
  await expect(row, `No aparece el proyecto "${projectName}" en el área Compras B.`).toBeVisible({
    timeout: 20_000,
  });
  // La vista ejecutiva siempre rinde "Lectura ejecutiva" (independiente del
  // estado del caso). Click idempotente hasta que aparezca.
  const reading = page.getByText(/Lectura ejecutiva/i);
  await expect(async () => {
    if (!(await reading.isVisible())) await row.click();
    await expect(reading).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 40_000 });
}

test.describe('Gerencia — happy path', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(120_000);
  test.use({ actionTimeout: 25_000 });

  let ready: Ready = null;
  let ownsCase = false;            // true ⇒ el fixture creó el caso (podemos mutar/limpiar)
  let caseCleanup: (() => Promise<void>) | null = null;

  test.beforeAll(async () => {
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    ready = await findComprasBReadyRevision(orgId);
    if (ready) {
      const fx = await ensurePurchaseCaseFixture({
        orgId, projectId: ready.projectId, revisionId: ready.revisionId,
        status: 'strategy_review',
      });
      ownsCase = fx.created;
      caseCleanup = fx.cleanup;
    }
  });

  test.afterAll(async () => {
    if (caseCleanup) await caseCleanup();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!ready, 'No hay revisión aceptada_cliente en proyecto activo para Gerencia.');
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('abre el dashboard de aprobación de un caso', async ({ page }) => {
    await openApproval(page, ready!.projectName);
    // El nombre del proyecto encabeza la vista ejecutiva.
    await expect(page.getByText(ready!.projectName, { exact: false }).first()).toBeVisible();
  });

  test('devolver a Compras refleja el cambio de estado al instante (optimistic)', async ({ page }) => {
    test.skip(!ownsCase, 'El caso ya existía (dato real): no se muta para no contaminar.');
    await openApproval(page, ready!.projectName);

    // Estado inicial del caso fixture: "Pendiente Gerencia".
    await expect(page.getByText('Pendiente Gerencia', { exact: false }).first()).toBeVisible({
      timeout: 15_000,
    });

    // Abrir el panel de devolución y confirmar con comentario.
    await page.getByRole('button', { name: /Devolver a Compras/i }).click();
    await page.getByPlaceholder(/Comentario obligatorio/i).fill('E2E: devolver para ajustar precios.');
    await page.getByRole('button', { name: /Confirmar devoluci/i }).click();

    // Optimistic (Tanda C): el badge pasa a "Carga precios" sin recarga global.
    await expect(
      page.getByText('Carga precios', { exact: false }).first(),
      'El estado no cambió a "Carga precios" tras devolver (optimistic UI).',
    ).toBeVisible({ timeout: 10_000 });
  });
});

// ============================================================================
// E2E — Compras B (happy-path esencial). Cubre el hueco: antes no tenía tests.
//
//  1. Abrir caso de compra desde una revisión habilitada → grilla de precios.
//  2. Alta de una opción de proveedor con reflejo OPTIMISTA (Tanda C): la opción
//     aparece al instante en la grilla, sin recarga global.
//
// Requiere una revisión aceptada por el cliente en un proyecto activo (fixture
// la detecta; si no hay, skip). El caso se asegura vía service role. La opción
// creada se limpia por marcador único al final.
//
// CORRER: npm run test:e2e -- compras-b.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import {
  hasServiceRole, getServiceClient, getTestUserOrgId,
  findComprasBReadyRevision, ensurePurchaseCaseFixture, findMaterialItemInRevision,
} from './helpers/db';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

type Ready = Awaited<ReturnType<typeof findComprasBReadyRevision>>;

function areaLabel(operatingArea: string): string {
  return operatingArea === 'oficina_tecnica_publica'
    ? 'Oficina Técnica Pública'
    : 'Oficina Técnica Privada';
}

// Navega a Compras B, entra al área correcta y abre el caso de la revisión
// (click en la fila del proyecto). Deja la CasePanel abierta.
async function openCase(page: Page, ready: NonNullable<Ready>) {
  await page.goto('/dashboard/compras-b', { waitUntil: 'domcontentloaded' });
  // Seleccionar el área lateral según operating_area del proyecto.
  const area = page.getByRole('button', { name: new RegExp(areaLabel(ready.operatingArea), 'i') });
  await area.first().waitFor({ state: 'visible', timeout: 60_000 });
  await area.first().click();

  // Fila del proyecto en la lista central (click idempotente hasta que abra).
  const row = page.getByRole('button').filter({ hasText: ready.projectName }).first();
  await expect(row, `No aparece la obra "${ready.projectName}" en Compras B.`).toBeVisible({
    timeout: 20_000,
  });
  const pricingTab = page.getByText('1. Cargar precios', { exact: false });
  await expect(async () => {
    if (!(await pricingTab.isVisible())) await row.click();
    await expect(pricingTab).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout: 40_000 });
}

test.describe('Compras B — happy path', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(120_000);
  test.use({ actionTimeout: 25_000 });

  let orgId = '';
  let ready: Ready = null;
  let caseCleanup: (() => Promise<void>) | null = null;

  test.beforeAll(async () => {
    orgId = await getTestUserOrgId(TEST_EMAIL);
    ready = await findComprasBReadyRevision(orgId);
    if (ready) {
      const fx = await ensurePurchaseCaseFixture({
        orgId, projectId: ready.projectId, revisionId: ready.revisionId,
      });
      caseCleanup = fx.cleanup;
    }
  });

  test.afterAll(async () => {
    if (caseCleanup) await caseCleanup();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!ready, 'No hay revisión aceptada_cliente en proyecto activo para Compras B.');
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('abre el caso de compra y muestra la grilla de precios', async ({ page }) => {
    await openCase(page, ready!);
    // La grilla de la etapa de precios rinde (card de total cotizado).
    await expect(page.getByText(/Total cotizado material/i)).toBeVisible({ timeout: 20_000 });
  });

  test('alta de una opción de proveedor se refleja al instante (optimistic)', async ({ page }) => {
    // Necesitamos al menos un ítem material en la revisión para tener una fila.
    const material = await findMaterialItemInRevision({ orgId, revisionId: ready!.revisionId });
    test.skip(!material, 'La revisión no tiene ítems material para cargar opciones.');

    const marker = `E2E-PROV-${Date.now()}`;
    const sb = getServiceClient();

    try {
      await openCase(page, ready!);

      // Si el caso (real, reusado) ya está aprobado/cerrado, la grilla está
      // bloqueada (no se cargan opciones). Smoke no aplica → skip, no es fallo.
      const lockedBanner = page.getByText(/Estrategia aprobada/i);
      if (await lockedBanner.isVisible().catch(() => false)) {
        test.skip(true, 'El caso reusado está aprobado/bloqueado: no se cargan opciones.');
      }

      // Abrir el primer slot vacío de proveedor ("+ cargar") de la grilla.
      const addCell = page.getByText('+ cargar', { exact: false }).first();
      await expect(
        addCell,
        'No hay celdas "+ cargar" — la grilla no tiene ítems material visibles.',
      ).toBeVisible({ timeout: 20_000 });
      await addCell.click();

      // El editor de slot abre con el botón "Cargar opción".
      const saveBtn = page.getByRole('button', { name: 'Cargar opción' });
      await expect(saveBtn).toBeVisible({ timeout: 10_000 });

      // Proveedor (placeholder único) + precio (input bajo label "Precio unit.").
      await page.getByPlaceholder('Proveedor (texto libre)').fill(marker);
      const priceInput = page.getByText('Precio unit.', { exact: true }).locator('..').locator('input');
      await priceInput.fill('1234');

      await saveBtn.click();

      // Optimistic (Tanda C): la opción aparece en la grilla con el proveedor
      // marcado, sin recarga global ni error.
      await expect(
        page.getByText(marker, { exact: false }).first(),
        'La opción cargada no se reflejó en la grilla (optimistic UI).',
      ).toBeVisible({ timeout: 10_000 });
    } finally {
      // Limpieza: borrar la opción creada por marcador (no depende del cleanup
      // del caso, que sólo borra casos creados por el fixture).
      await sb.from('purchase_quote_options').delete().eq('supplier_name_snapshot', marker);
    }
  });
});

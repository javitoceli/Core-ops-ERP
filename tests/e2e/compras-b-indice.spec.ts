// ============================================================================
// E2E — Compras B · Tarjeta de ÍNDICE (rediseño por tramos, T1)
//
// Cubre el camino feliz y los CORTES DE ESTADO del control de indexación:
//   1. Sin mes base            → "Sin mes base — sin indexación" (coef. 1,00).
//   2. Mes base sin dato       → "Falta el índice del mes base MM/AA".
//   3. Serie completa          → porcentaje = aplicado ÷ base, visible y exacto.
//
// No cubre exhaustividad: no prueba cada permutación de modo/código, sólo que
// el porcentaje es función VISIBLE de los dos valores (que es el punto del
// control) y que la degradación se dice en vez de inventar un número.
//
// Datos: navega por URL profunda (/dashboard/compras-b/caso/<revId>) — no
// depende de la navegación por listas, que cambia de tanda en tanda.
//
// Limpieza (CLAUDE.md §17): los valores de índice se insertan con marcador
// '[E2E] índice' y se borran POR ID al final; las columnas de indexación de la
// solicitud se snapshotean antes y se restauran después. Cero residuo.
//
// CORRER: npm run test:e2e -- compras-b-indice.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import {
  hasServiceRole, getServiceClient, getTestUserOrgId,
  findComprasBReadyRevision, ensurePurchaseCaseFixture,
} from './helpers/db';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

/** Índice usado por el test: código real de la app pero sin datos productivos. */
const TEST_CODE = 'ICC_MATERIALES';
const E2E_NOTE = '[E2E] índice';

function monthKey(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-01`;
}
function addMonths(month: string, n: number): string {
  const [y, m] = month.split('-').map(Number);
  const total = y * 12 + (m - 1) + n;
  return `${Math.floor(total / 12)}-${String((total % 12) + 1).padStart(2, '0')}-01`;
}
function fmtMonthAr(month: string): string {
  const [y, m] = month.split('-');
  return `${m}/${y.slice(2)}`;
}

/** Tira de la tarjeta de índice (contiene el rótulo "Índice"). */
function indexCard(page: Page) {
  return page.locator('div').filter({ hasText: /^Índice/ }).first();
}

async function openCase(page: Page, revisionId: string) {
  await page.goto(`/dashboard/compras-b/caso/${revisionId}`, { waitUntil: 'domcontentloaded' });
  await expect(page.getByText('1. Carga de precios')).toBeVisible({ timeout: 60_000 });
}

test.describe('Compras B — control de indexación', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(120_000);

  let orgId = '';
  let ready: Awaited<ReturnType<typeof findComprasBReadyRevision>> = null;
  let caseId = '';
  let caseCleanup: (() => Promise<void>) | null = null;
  let snapshot: Record<string, unknown> | null = null;
  const insertedIds: string[] = [];

  const appliedMonth = monthKey(new Date());
  const baseMonth = addMonths(appliedMonth, -1);

  test.beforeAll(async () => {
    orgId = await getTestUserOrgId(TEST_EMAIL);
    ready = await findComprasBReadyRevision(orgId);
    if (!ready) return;
    const fx = await ensurePurchaseCaseFixture({
      orgId, projectId: ready.projectId, revisionId: ready.revisionId,
    });
    caseId = fx.caseId;
    caseCleanup = fx.cleanup;

    const sb = getServiceClient();
    const { data } = await sb
      .from('purchase_cases')
      .select('base_index_month, base_index_month_source, index_code, index_mode')
      .eq('id', caseId).single();
    snapshot = data as Record<string, unknown>;

    // Serie del test: base 100 → aplicado 110 ⇒ +10% exacto. Sólo se inserta si
    // el mes está libre (nunca se pisa un dato real).
    for (const [month, value] of [[baseMonth, 100], [appliedMonth, 110]] as const) {
      const { data: exists } = await sb
        .from('price_index_values').select('id')
        .eq('organization_id', orgId).eq('index_code', TEST_CODE)
        .eq('period_month', month).eq('source', 'manual').maybeSingle();
      if (exists) continue;
      const { data: ins } = await sb
        .from('price_index_values')
        .insert({
          organization_id: orgId, index_code: TEST_CODE, period_month: month,
          value, source: 'manual', note: E2E_NOTE,
        })
        .select('id').single();
      if (ins?.id) insertedIds.push(ins.id as string);
    }
  });

  test.afterAll(async () => {
    const sb = getServiceClient();
    if (insertedIds.length > 0) {
      await sb.from('price_index_values').delete().in('id', insertedIds);
    }
    if (caseId && snapshot) {
      await sb.from('purchase_cases').update(snapshot).eq('id', caseId);
    }
    if (caseCleanup) await caseCleanup();
  });

  test.beforeEach(async ({ page }) => {
    test.skip(!ready, 'No hay revisión aceptada_cliente en proyecto activo para Compras B.');
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('sin mes base avisa en vez de indexar', async ({ page }) => {
    await getServiceClient().from('purchase_cases')
      .update({ base_index_month: null, base_index_month_source: null, index_code: TEST_CODE })
      .eq('id', caseId);

    await openCase(page, ready!.revisionId);
    await expect(indexCard(page).getByText(/Sin mes base/i)).toBeVisible({ timeout: 20_000 });
    await expect(indexCard(page).getByText('0%', { exact: true })).toBeVisible();
  });

  test('mes base sin dato cargado avisa cuál falta', async ({ page }) => {
    const orphan = '1990-01-01';
    await getServiceClient().from('purchase_cases')
      .update({ base_index_month: orphan, base_index_month_source: 'manual', index_code: TEST_CODE })
      .eq('id', caseId);

    await openCase(page, ready!.revisionId);
    await expect(
      indexCard(page).getByText(new RegExp(`Falta el índice del mes base ${fmtMonthAr(orphan)}`)),
    ).toBeVisible({ timeout: 20_000 });
  });

  test('con serie cargada el porcentaje es función de los dos valores', async ({ page }) => {
    test.skip(insertedIds.length < 2, 'Los meses del test ya tenían datos reales: no se pisan.');
    await getServiceClient().from('purchase_cases')
      .update({ base_index_month: baseMonth, base_index_month_source: 'manual', index_code: TEST_CODE, index_mode: 'manual' })
      .eq('id', caseId);

    await openCase(page, ready!.revisionId);
    const card = indexCard(page);
    // Los dos términos visibles…
    await expect(card.getByText(`Base ${fmtMonthAr(baseMonth)}`)).toBeVisible({ timeout: 20_000 });
    await expect(card.getByText(`Aplicado ${fmtMonthAr(appliedMonth)}`)).toBeVisible();
    // …y el porcentaje que sale de ellos (110 / 100 = +10%).
    await expect(card.getByText('+10%', { exact: true })).toBeVisible();
    await expect(card.getByText(/Índice al día/i)).toBeVisible();
  });
});

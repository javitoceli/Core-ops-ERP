// ============================================================================
// scale_ot.spec.ts — Test de escala para Oficina Técnica (~5 000 ítems).
//
// PROPÓSITO:
//  · Medir tiempos reales de carga de una revisión con ~5 000 budget_items.
//  · Detectar errores de consola bajo carga.
//  · Capturar screenshot del workspace cargado.
//  · Validar que el optimistic insert es subjetivamente instantáneo (< 500 ms).
//
// REQUISITOS ANTES DE CORRER:
//  1. Haber ejecutado el seed:
//       psql "$DATABASE_URL" \
//         -v ORG_ID="'<tu-org-id>'" \
//         -f supabase/scripts/scale_test_seed.sql
//  2. Exportar credenciales de un usuario real de la app:
//       export PLAYWRIGHT_TEST_EMAIL=user@example.com
//       export PLAYWRIGHT_TEST_PASSWORD=tupassword
//  3. App corriendo en localhost:3000:
//       npm run dev   (o npm run build && npm run start)
//
// CÓMO CORRER:
//  · npm run e2e -- tests/e2e/scale_ot.spec.ts
//  · npm run e2e:headed -- tests/e2e/scale_ot.spec.ts   (para ver el browser)
//
// DÓNDE VER RESULTADOS:
//  · Screenshots: test-results/scale-5k-*.png
//  · Reporte HTML: npx playwright show-report
//
// TIMEOUTS INTENCIONALMENTE LARGOS:
//  · test.setTimeout(120_000): la primera carga de 5 000 ítems puede tardar
//    varios segundos (query + serialización + hydration del browser).
//    El objetivo es MEDIR ese tiempo, no fallar por timeout.
// ============================================================================

import { test, expect, type Page } from '@playwright/test';

const EMAIL    = process.env.PLAYWRIGHT_TEST_EMAIL    ?? '';
const PASSWORD = process.env.PLAYWRIGHT_TEST_PASSWORD ?? '';

// Siempre tomar screenshot en este suite (no solo en fallo)
test.use({ screenshot: 'on' });

// ── helpers ───────────────────────────────────────────────────────────────────

async function login(page: Page) {
  await page.goto('/login', { waitUntil: 'domcontentloaded' });
  await page.fill('input[type="email"]', EMAIL);
  await page.fill('input[type="password"]', PASSWORD);
  await Promise.all([
    page.waitForURL('**/dashboard**', { timeout: 20_000 }),
    page.click('button[type="submit"]'),
  ]);
}

async function navigateToScaleRevision(page: Page) {
  // 1. Ir a lista OT
  await page.goto('/dashboard/oficina-tecnica', { waitUntil: 'domcontentloaded' });

  // 2. Abrir proyecto scale-test (el nombre del proyecto contiene "[SCALE-TEST-5K]")
  const projectLink = page.locator('a', { hasText: '[SCALE-TEST-5K]' }).first();
  await expect(
    projectLink,
    'Proyecto [SCALE-TEST-5K] debe ser visible. ¿Ejecutaste el seed?',
  ).toBeVisible({ timeout: 10_000 });
  await projectLink.click();
  await page.waitForLoadState('domcontentloaded');

  // 3. Abrir revisión ("Sintética inicial" aparece como span; el link es "Abrir →")
  const revRow = page.locator('div').filter({ hasText: /Sintética inicial/ }).first();
  await expect(revRow, 'Fila de revisión "Sintética inicial" debe ser visible').toBeVisible({ timeout: 10_000 });
  const abrirLink = revRow.locator('a', { hasText: 'Abrir' }).first();
  await expect(abrirLink).toBeVisible({ timeout: 5_000 });
  return abrirLink;
}

// ── describe ──────────────────────────────────────────────────────────────────

test.describe('scale: OT revisión ~5 000 ítems', () => {
  test.skip(
    !EMAIL || !PASSWORD,
    'Requiere PLAYWRIGHT_TEST_EMAIL y PLAYWRIGHT_TEST_PASSWORD. ' +
    'Exportalos y volvé a correr: npm run e2e -- tests/e2e/scale_ot.spec.ts',
  );

  // ── Test 1: carga inicial + métricas ───────────────────────────────────────
  test('carga inicial + métricas', async ({ page }) => {
    test.setTimeout(120_000);

    // Capturar errores desde el inicio
    const consoleErrors: string[] = [];
    const pageErrors:    string[] = [];
    page.on('pageerror', (err) => pageErrors.push(err.message));
    page.on('console', (msg) => {
      if (msg.type() === 'error') consoleErrors.push(msg.text());
    });

    // ── 1. Login ──────────────────────────────────────────────────────────────
    await login(page);
    console.log('  · login OK');

    // ── 2. OT list ────────────────────────────────────────────────────────────
    const tOtStart = Date.now();
    await page.goto('/dashboard/oficina-tecnica', { waitUntil: 'domcontentloaded' });
    const tOtList = Date.now() - tOtStart;
    console.log(`  · OT list domcontentloaded: ${tOtList}ms`);

    // ── 3–4. Navegar hasta la revisión ────────────────────────────────────────
    const abrirLink = await navigateToScaleRevision(page);

    const tRevStart = Date.now();
    await abrirLink.click();

    // Esperar que la URL llegue a /revisiones/
    await page.waitForURL('**/revisiones/**', { timeout: 15_000 });
    const tUrlChange = Date.now() - tRevStart;
    console.log(`  · URL cambió a /revisiones/: ${tUrlChange}ms (incluye redirect + loading.tsx)`);

    // ── 5. Esperar primer ítem renderizado ────────────────────────────────────
    // Los ítems del seed tienen free_description como "[SCALE-TEST] item N / typ XXXXXXXX"
    const firstItem = page.locator('text=[SCALE-TEST] item').first();
    await expect(
      firstItem,
      'Debe aparecer al menos un ítem [SCALE-TEST] en el workspace',
    ).toBeVisible({ timeout: 90_000 });
    const tFirstItem = Date.now() - tRevStart;
    console.log(`  · Primer ítem visible: ${tFirstItem}ms`);

    // ── 6. Capturar estado completo ───────────────────────────────────────────
    // Esperar un momento para que el layout termine de pintar
    await page.waitForTimeout(500);
    await page.screenshot({ path: 'test-results/scale-5k-workspace.png', fullPage: false });
    console.log('  · screenshot → test-results/scale-5k-workspace.png');

    // Screenshot full-page (captura todo el DOM, puede ser pesado)
    await page.screenshot({ path: 'test-results/scale-5k-workspace-full.png', fullPage: true });
    console.log('  · screenshot full-page → test-results/scale-5k-workspace-full.png');

    // ── 7. Resumen de errores ─────────────────────────────────────────────────
    const ignoredPatterns = ['favicon', 'net::ERR_ABORTED', 'hydration'];
    const relevantErrors = [...consoleErrors, ...pageErrors].filter(
      (e) => !ignoredPatterns.some((p) => e.toLowerCase().includes(p.toLowerCase())),
    );

    console.log('\n  ══ RESUMEN DE MÉTRICAS ════════════════════════════════');
    console.log(`  · OT list domcontentloaded : ${tOtList}ms`);
    console.log(`  · URL cambió a /revisiones/: ${tUrlChange}ms`);
    console.log(`  · Primer ítem visible      : ${tFirstItem}ms`);
    console.log(`  · Errores de consola        : ${relevantErrors.length}`);
    if (relevantErrors.length) {
      relevantErrors.forEach((e) => console.log(`    ⚠ ${e.slice(0, 200)}`));
    }
    console.log('  ══════════════════════════════════════════════════════\n');

    // ── 8. Assertions ─────────────────────────────────────────────────────────
    // OT list debe ser rápida siempre
    expect(tOtList, 'OT list domcontentloaded < 5 000ms').toBeLessThan(5_000);

    // El workspace con 5k ítems tiene un presupuesto generoso para benchmark inicial;
    // si este test falla, hay regresión severa.
    expect(
      tFirstItem,
      'Primer ítem visible con ~5 000 ítems debe aparecer en < 60 000ms',
    ).toBeLessThan(60_000);

    // Sin errores JS relevantes
    expect(relevantErrors, 'No debe haber errores de consola JS relevantes').toHaveLength(0);
  });

  // ── Test 2: insert optimístico bajo carga ──────────────────────────────────
  test('insert optimístico bajo carga', async ({ page }) => {
    test.setTimeout(120_000);

    await login(page);

    const abrirLink = await navigateToScaleRevision(page);
    await abrirLink.click();
    await page.waitForURL('**/revisiones/**', { timeout: 15_000 });

    // Esperar que el workspace esté cargado
    const firstItem = page.locator('text=[SCALE-TEST] item').first();
    await expect(firstItem).toBeVisible({ timeout: 90_000 });
    console.log('  · workspace listo, probando insert optimístico…');

    // Buscar el primer input de Designación visible (primer formulario de agregar)
    // El formulario sólo se muestra cuando la revisión está en estado editable (borrador).
    const descInput = page.locator('input[placeholder="Designación *"]').first();
    const isFormVisible = await descInput.isVisible();

    if (!isFormVisible) {
      console.log('  ⚠ Formulario de agregar no visible (revisión bloqueada o sin secciones). Saltando insert test.');
      test.skip(true, 'Formulario de agregar no visible — revisión locked o sin secciones editables');
      return;
    }

    // Scroll hasta el formulario para que sea interactuable
    await descInput.scrollIntoViewIfNeeded();
    await descInput.fill('Playwright Scale Test Item');

    const unitInput = page.locator('input[placeholder="m, u…"]').first();
    await unitInput.fill('u');

    // Cantidad: input sin placeholder — es el primero de tipo "text" con inputMode="decimal"
    // En el add row, está después de la unidad. Usamos el quinto input dentro de la add row.
    const priceInput = page.locator('input[placeholder="0.00"]').first();
    await priceInput.fill('9999');

    // Medir tiempo desde click hasta que la fila optimista aparece
    const t0 = Date.now();
    await page.locator('button:has-text("+ Agregar")').first().click();

    // El ítem debe aparecer casi instantáneamente (optimistic UI)
    await expect(
      page.locator('text=Playwright Scale Test Item').first(),
    ).toBeVisible({ timeout: 3_000 });
    const tOptimistic = Date.now() - t0;

    console.log(`  · Optimistic insert visible en: ${tOptimistic}ms`);
    await page.screenshot({ path: 'test-results/scale-5k-after-insert.png', fullPage: false });

    // El temp row debe aparecer en < 500ms
    // (la acción server corre en background; esto solo mide hasta la fila en pantalla)
    expect(tOptimistic, 'Temp row optimístico debe aparecer en < 500ms').toBeLessThan(500);

    // Esperar que el temp row se reconcilie con el servidor (< 10s)
    // El texto cambia de "guardando…" a filas normales cuando el server confirma
    await expect(
      page.locator('text=guardando…'),
    ).not.toBeVisible({ timeout: 10_000 });
    const tReconcile = Date.now() - t0;
    console.log(`  · Server reconcile: ${tReconcile}ms`);
  });
});

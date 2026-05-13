// ============================================================================
// Smoke test E2E.
//
// QUÉ HACE:
//  1. Mide TTFB / DOMContentLoaded de las rutas principales (sin login).
//  2. Performance básica login → dashboard.
//  3. Flujo OT real (requiere TEST_USER_EMAIL / TEST_USER_PASSWORD en .env.local):
//     login → /dashboard/oficina-tecnica → primer proyecto → primera revisión →
//     abrir combobox de ítem → seleccionar primer ítem del catálogo → "+ Agregar"
//     → verificar que el ítem aparece en la tabla con precio.
//
// CÓMO CORRER:
//  · Terminal A: `npm run dev`  (o `npm run build && npm run start`).
//  · Terminal B: `npx playwright test` o `npm run e2e`.
//  · Para ver en navegador: `npx playwright test --headed`.
//
// CONFIGURACIÓN DEL USUARIO DE TEST:
//  Si TEST_USER_EMAIL / TEST_USER_PASSWORD no están en .env.local, el bloque
//  "flujo OT real" se skipea automáticamente. Para habilitarlo:
//   1. Supabase Dashboard → Authentication → Users → "Add user".
//   2. En SQL Editor: insertar `organization_members` con ese user_id.
//   3. Agregar a .env.local:
//        TEST_USER_EMAIL=smoke@iec-test.local
//        TEST_USER_PASSWORD=<password>
//
// PRÓXIMOS PASOS:
//  · Storage state guardado tras login (evitar relogin en cada test).
//  · Cleanup del budget_item creado (hoy queda como artifact).
//  · Medir core web vitals con `page.evaluate(() => performance.getEntries())`.
// ============================================================================

import { test, expect } from '@playwright/test';

const ROUTES = [
  { path: '/login', label: 'login (público)', expectAuth: false },
  // Las rutas protegidas redirigen a /login cuando no hay sesión, pero igual
  // queremos saber cuánto tarda el server en hacer ese roundtrip.
  { path: '/dashboard', label: 'dashboard', expectAuth: true },
  { path: '/dashboard/oficina-tecnica', label: 'OT lista', expectAuth: true },
  { path: '/dashboard/compras-a', label: 'Compras A', expectAuth: true },
  { path: '/dashboard/compras-b', label: 'Compras B', expectAuth: true },
  { path: '/dashboard/gerencia', label: 'Gerencia', expectAuth: true },
  { path: '/dashboard/catalogo', label: 'Catálogo', expectAuth: true },
];

test.describe('smoke: navegación', () => {
  for (const r of ROUTES) {
    test(`responde ${r.label}`, async ({ page }) => {
      const t0 = Date.now();
      const response = await page.goto(r.path, { waitUntil: 'domcontentloaded' });
      const tDom = Date.now() - t0;

      expect(response).not.toBeNull();
      const status = response!.status();
      // 200 = página renderizada, 3xx = redirect (típico cuando no hay sesión)
      expect(status, `HTTP status para ${r.path}`).toBeLessThan(500);

      // umbral grosso: si tarda > 5s en dev, hay regresión grave
      expect(tDom, `tiempo hasta DOMContentLoaded para ${r.path}`).toBeLessThan(5_000);

      console.log(`  · ${r.label.padEnd(24)} status=${status} dom=${tDom}ms`);
    });
  }
});

test.describe('smoke: performance básica', () => {
  test('navegación login → dashboard', async ({ page }) => {
    const t0 = Date.now();
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    const tLogin = Date.now() - t0;

    const t1 = Date.now();
    // Cualquiera de las rutas dashboard debe redirigir a login en < 3s
    await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
    const tDash = Date.now() - t1;

    console.log(`  login=${tLogin}ms dashboard=${tDash}ms`);
    expect(tLogin).toBeLessThan(5_000);
    expect(tDash).toBeLessThan(5_000);
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Flujo OT real — requiere usuario de test en .env.local.
// Si no existe, el bloque entero se skipea con mensaje claro (no rompe el run).
// ─────────────────────────────────────────────────────────────────────────────

const TEST_EMAIL    = process.env.TEST_USER_EMAIL;
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD;
const hasCreds = !!(TEST_EMAIL && TEST_PASSWORD);

test.describe('flujo OT real (login + cargar ítem)', () => {
  test.skip(
    !hasCreds,
    'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD en .env.local. Ver header del archivo.',
  );

  // Timeout generoso: login + 2 navegaciones + carga de catálogo + insert.
  test.setTimeout(60_000);

  test('login → primer proyecto → primera revisión → cargar ítem desde catálogo', async ({ page }) => {
    // 1. Login con credenciales reales.
    await page.goto('/login', { waitUntil: 'domcontentloaded' });
    await page.locator('input[type="email"]').fill(TEST_EMAIL!);
    await page.locator('input[type="password"]').fill(TEST_PASSWORD!);
    await page.getByRole('button', { name: /ingresar/i }).click();

    // Esperar redirect post-login. Puede ir a /dashboard o /setup según el user.
    await page.waitForURL((url) =>
      url.pathname.startsWith('/dashboard') || url.pathname.startsWith('/setup'),
      { timeout: 15_000 },
    );
    // Si fue a /setup, el user no tiene org → no podemos seguir. Abortamos con mensaje.
    expect(
      page.url().includes('/setup'),
      'El usuario de test no tiene organización asignada. Insertar en organization_members.',
    ).toBe(false);

    // 2. Navegar a OT y abrir primer proyecto disponible.
    await page.goto('/dashboard/oficina-tecnica', { waitUntil: 'domcontentloaded' });
    const projectLinks = page.locator('a[href^="/dashboard/oficina-tecnica/"]')
      .filter({ hasNotText: /^$/ }); // no Link vacío
    await expect(
      projectLinks.first(),
      'No hay proyectos en OT. Crear al menos uno para que el smoke pase.',
    ).toBeVisible({ timeout: 10_000 });
    await projectLinks.first().click();

    // 3. Abrir primera revisión disponible.
    await page.waitForURL(/\/dashboard\/oficina-tecnica\/[^/]+$/, { timeout: 10_000 });
    const revisionLinks = page.locator('a[href*="/revisiones/"]');
    await expect(
      revisionLinks.first(),
      'El primer proyecto no tiene revisiones. Crear al menos una para que el smoke pase.',
    ).toBeVisible({ timeout: 10_000 });
    await revisionLinks.first().click();

    // 4. Esperar carga del workspace de la revisión.
    await page.waitForURL(/\/revisiones\/[^/]+/, { timeout: 10_000 });

    // 5. Buscar la fila de carga unificada. Cada SubcategoryComputeSection tiene
    //    su combobox de ítem con placeholder "Buscar ítem…". Si la sección está
    //    colapsada, primero hay que expandirla.
    //    Estrategia: expandir la primera sección, expandir la primera subcategoría,
    //    y buscar el combobox dentro.
    //
    //    En la práctica el accordion de "Sección de cómputo" se renderea abierto
    //    por default si tiene items, pero las subcategorías pueden estar
    //    cerradas. Hacemos click en la primera tarjeta de subcategoría que
    //    encontremos (botón con ▼/▲).
    //
    //    Para simplificar: clickeamos el primer botón con texto que matchee
    //    "▼" (subcategoría cerrada) si existe.
    const closedSubcategory = page.locator('button', { hasText: /^[^▲]*▼\s*$/ }).first();
    if (await closedSubcategory.count() > 0) {
      await closedSubcategory.click({ timeout: 3_000 }).catch(() => {});
    }

    // Por si hay varias subcategorías cerradas, abrimos hasta encontrar el combobox.
    // Esperamos primero a que aparezca al menos un combobox "Buscar ítem…".
    const itemCombobox = page.getByPlaceholder('Buscar ítem…').first();
    if (!(await itemCombobox.isVisible({ timeout: 2_000 }).catch(() => false))) {
      // Intentamos abrir más subcategorías colapsadas.
      const triangles = page.locator('button:has-text("▼")');
      const count = await triangles.count();
      for (let i = 0; i < Math.min(count, 5); i++) {
        await triangles.nth(i).click({ timeout: 2_000 }).catch(() => {});
        if (await itemCombobox.isVisible({ timeout: 500 }).catch(() => false)) break;
      }
    }
    await expect(
      itemCombobox,
      'No apareció el combobox de búsqueda de ítem. ¿La revisión no tiene secciones de cómputo?',
    ).toBeVisible({ timeout: 10_000 });

    // 6. La fila de carga unificada también tiene un <select> de Familia
    //    antes del combobox de ítem. Por defecto está en "— Manual —". Para
    //    poder elegir un ítem catalogado, necesitamos seleccionar una familia
    //    con ítems. Estrategia: el primer <option> non-empty del primer select.
    const familySelect = page.locator('select').filter({ hasText: /Manual/ }).first();
    if (await familySelect.count() > 0) {
      const options = familySelect.locator('option');
      const optCount = await options.count();
      // Buscamos la primera familia non-"Manual" (value no vacío).
      let pickedFamilyValue: string | null = null;
      for (let i = 0; i < optCount; i++) {
        const v = await options.nth(i).getAttribute('value');
        if (v && v !== '') { pickedFamilyValue = v; break; }
      }
      if (pickedFamilyValue) {
        await familySelect.selectOption(pickedFamilyValue);
      } else {
        test.skip(true, 'No hay familias con ítems en el catálogo de esta sección.');
      }
    }

    // 7. Abrir el combobox de ítem y elegir el primero disponible.
    await itemCombobox.click();
    // El combobox usa portal. Las opciones son botones renderizados en document.body.
    // Esperar a que aparezca al menos uno (el dropdown abre en ~150ms).
    const itemOption = page.locator('div[class*="z-\\[9999\\]"] button').first();
    await expect(
      itemOption,
      'El catálogo no tiene ítems en la familia seleccionada.',
    ).toBeVisible({ timeout: 5_000 });

    // Capturar la designación que vamos a elegir para verificarla después.
    const chosenDesignation = (await itemOption.textContent())?.trim() ?? '';
    expect(chosenDesignation.length).toBeGreaterThan(0);

    // mousedown porque el combobox cierra en blur (setTimeout 150ms).
    await itemOption.dispatchEvent('mousedown');

    // 8. Apretar "+ Agregar". El botón es type="button" con texto "+ Agregar".
    await page.getByRole('button', { name: /\+\s*Agregar/i }).first().click();

    // 9. Verificar que el ítem aparece en la tabla de la sección. El optimistic
    //    UI lo agrega instantáneamente con __draftStatus='saving'; debe
    //    persistir y reconciliar en <5s.
    //    Buscamos una celda con la designación elegida.
    const itemCell = page.locator('td').filter({ hasText: chosenDesignation }).first();
    await expect(
      itemCell,
      `El ítem "${chosenDesignation}" no apareció en la tabla post-Agregar.`,
    ).toBeVisible({ timeout: 8_000 });

    // 10. Verificar que la fila tiene un precio numérico visible (puede ser '—'
    //     si el catálogo no tiene precio, o un valor formato "$ X.XXX"). Aceptamos
    //     ambos como "precio renderizado", el smoke no exige precio cargado.
    //     Si tiene '$' es ARS; si es '—' está sin precio (también válido).
    const row = itemCell.locator('xpath=ancestor::tr[1]');
    const rowText = await row.textContent();
    expect(rowText, 'La fila del ítem no se renderizó con contenido').toBeTruthy();
    // Aceptamos cualquiera: número con $, número solo, o '—'.
    const hasPriceCell = /\$|—|\d/.test(rowText ?? '');
    expect(hasPriceCell, 'La fila no muestra precio ni placeholder').toBe(true);

    console.log(`  · Ítem "${chosenDesignation}" cargado en revisión. ✓`);
  });
});

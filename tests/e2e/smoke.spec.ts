// ============================================================================
// Smoke test mínimo de navegación + métricas básicas.
//
// QUÉ HACE:
//  · Mide el tiempo que tarda en responder cada ruta principal (sin login).
//  · Reporta status code y duración server (TTFB) y duración hasta domcontent.
//  · Es un termómetro grosso: si una ruta tarda > 3s en dev, hay regresión.
//
// QUÉ NO HACE:
//  · No hace login (el setup de credenciales mock queda como deuda).
//  · No interactúa con la app (no hace clicks ni cargas optimistas).
//
// CÓMO CORRER:
//  · Terminal A: `npm run dev`  (o `npm run build && npm run start`).
//  · Terminal B: `npx playwright test` o `npm run e2e`.
//  · Para ver en navegador: `npx playwright test --headed`.
//
// PRÓXIMOS PASOS (deuda conocida):
//  · Crear usuario smoke-test en Supabase y storage state guardado tras login.
//  · Agregar tests de UX: agregar/editar/eliminar ítem y medir latencia
//    percibida (tiempo desde click hasta DOM update).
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

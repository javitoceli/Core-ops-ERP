import { defineConfig, devices } from '@playwright/test';

/**
 * Configuración mínima para smoke tests de performance.
 *
 * No corre el dev server automáticamente: el test asume que ya está corriendo
 * en localhost:3000 (`npm run dev` o `npm run start` en otra terminal). Esto
 * evita warm-up overhead en cada corrida y refleja la experiencia real.
 *
 * Para correr:
 *   1. Terminal A: npm run dev   (o build + start)
 *   2. Terminal B: npx playwright test
 *
 * No incluye autenticación: los tests navegan a /login y verifican respuesta.
 * Cuando haya un user de smoke-test seedeado, agregar pasos de login en el
 * setup de cada spec o en un global setup.
 */
export default defineConfig({
  testDir: './tests/e2e',
  timeout: 30_000,
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list']],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});

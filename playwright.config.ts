import { defineConfig, devices } from '@playwright/test';
import { loadEnvConfig } from '@next/env';

// Cargar .env.local antes de definir la config para que los tests vean
// TEST_USER_EMAIL / TEST_USER_PASSWORD y otras vars de runtime. Usamos el
// loader oficial de Next para mantener exactamente la misma precedencia
// (.env < .env.local < .env.<NODE_ENV>) que el resto de la app.
loadEnvConfig(process.cwd());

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
  timeout: 30_000,          // smoke tests; scale tests hacen test.setTimeout(120_000) inline
  fullyParallel: false,
  forbidOnly: !!process.env.CI,
  retries: 0,
  workers: 1,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure', // los scale tests lo sobreescriben a 'on' con test.use()
  },
  projects: [
    { name: 'chromium', use: { ...devices['Desktop Chrome'] } },
  ],
});

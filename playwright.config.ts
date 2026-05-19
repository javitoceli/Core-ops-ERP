import { defineConfig, devices } from '@playwright/test';
import { loadEnvConfig } from '@next/env';
import * as fs from 'node:fs';
import * as path from 'node:path';

// Cargar .env.local antes de definir la config para que los tests vean
// TEST_USER_EMAIL / TEST_USER_PASSWORD y otras vars de runtime. Usamos el
// loader oficial de Next para mantener exactamente la misma precedencia
// (.env < .env.local < .env.<NODE_ENV>) que el resto de la app.
loadEnvConfig(process.cwd());

// Capa adicional para credenciales E2E: .env.test.local. Convención
// "Next/Vite-friendly" para separar credenciales de test de las de dev.
// Si no existe, se asume que TEST_USER_EMAIL / TEST_USER_PASSWORD ya están
// en .env.local (los tests que necesitan login se skipean si no hay).
const testEnvPath = path.resolve(process.cwd(), '.env.test.local');
if (fs.existsSync(testEnvPath)) {
  const raw = fs.readFileSync(testEnvPath, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const trimmed = line.trim();
    if (!trimmed || trimmed.startsWith('#')) continue;
    const eq = trimmed.indexOf('=');
    if (eq < 1) continue;
    const key = trimmed.slice(0, eq).trim();
    let value = trimmed.slice(eq + 1).trim();
    if ((value.startsWith('"') && value.endsWith('"')) ||
        (value.startsWith("'") && value.endsWith("'"))) {
      value = value.slice(1, -1);
    }
    // .env.test.local SOBREESCRIBE .env.local para variables TEST_*.
    process.env[key] = value;
  }
}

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

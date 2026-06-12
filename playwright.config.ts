import { defineConfig, devices } from '@playwright/test';
import { loadEnvConfig } from '@next/env';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { STORAGE_STATE } from './tests/e2e/helpers/auth';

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
 * Configuración E2E — corre contra BUILD PRECOMPILADO (determinista).
 *
 * `webServer` levanta `npm run build && npm run start` y espera a que
 * localhost:3000 responda antes de correr. Esto evita la flakiness de
 * `next dev` (JIT compilation + hidratación generan race conditions en clicks
 * de UI). `reuseExistingServer: false` ⇒ siempre arranca un server fresco; si
 * :3000 ya está ocupado (típicamente un dev server), `next start` falla con
 * "port in use" — recordatorio de apagar el dev (ver CLAUDE.md).
 *
 * Para correr:
 *   npm run test:e2e            (build + start automáticos)
 *   npm run test:e2e:dev        (contra un `next dev` ya corriendo; NO determinista)
 *
 * Credenciales: TEST_USER_EMAIL / TEST_USER_PASSWORD desde .env.local /
 * .env.test.local (los tests que necesitan login se skipean si faltan).
 */
export default defineConfig({
  testDir: './tests/e2e',
  // Red de seguridad: al cerrar la suite, barre TODOS los datos de test marcados
  // (mismos marcadores que los fixtures) aunque algún test haya crasheado sin
  // limpiar. La base queda como antes de correr. Ver tests/e2e/global-teardown.ts.
  globalTeardown: './tests/e2e/global-teardown.ts',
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
  webServer: {
    command: 'npm run build && npm run start',
    url: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    timeout: 180_000,            // build + start puede tardar
    reuseExistingServer: false,  // siempre server fresco precompilado
    // Headroom de memoria: la suite completa (48+ tests pesados con cascadas
    // recursivas) corre contra un único `next start`; sin esto el server podía
    // quedarse sin heap a mitad del run (ERR_CONNECTION_REFUSED en cadena).
    // 8192: a 4096 el run completo aún tippeaba OOM en el render más pesado
    // (Compras A, la última gota). Diagnóstico: docs/PERFORMANCE_MEASUREMENTS.md.
    env: { NODE_OPTIONS: '--max-old-space-size=8192' },
    stdout: 'ignore',
    stderr: 'pipe',
  },
  projects: [
    // Login ÚNICO por corrida: auth.setup.ts hace el flujo real una vez y
    // persiste la sesión en STORAGE_STATE. Antes cada test logueaba de cero
    // (≈55 sesiones por corrida contra Supabase). loginAs() corto-circuita
    // cuando la sesión inyectada ya está activa. smoke.spec.ts opta por
    // storageState vacío (valida el flujo real de login y los redirects).
    { name: 'setup', testMatch: /auth\.setup\.ts/, use: { ...devices['Desktop Chrome'] } },
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'], storageState: STORAGE_STATE },
      dependencies: ['setup'],
    },
  ],
});

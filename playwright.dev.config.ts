import { defineConfig } from '@playwright/test';
import baseConfig from './playwright.config';

// ── Variante DEV (NO determinista) ────────────────────────────────────────────
// Reusa un `next dev` ya corriendo en :3000 (o lo arranca). Pensada SOLO para
// debugging local rápido: `next dev` compila rutas on-demand y la hidratación
// puede generar falsos rojos por race conditions en clicks. La convención
// oficial es `npm run test:e2e` (build + start). Ver CLAUDE.md.
//
// Uso: npm run test:e2e:dev  (con `npm run dev` corriendo en otra terminal).
export default defineConfig({
  ...baseConfig,
  webServer: {
    command: 'npm run dev',
    url: process.env.PLAYWRIGHT_BASE_URL || 'http://localhost:3000',
    timeout: 120_000,
    reuseExistingServer: true,
  },
});

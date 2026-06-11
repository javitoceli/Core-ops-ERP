// ============================================================================
// Setup de autenticación — corre UNA vez antes de la suite (proyecto `setup`
// de Playwright, dependencia del proyecto principal).
//
// Hace el login real con TEST_USER_EMAIL / TEST_USER_PASSWORD y persiste la
// sesión en STORAGE_STATE; cada test del proyecto principal arranca con esa
// sesión ya inyectada (login único por corrida en vez de un login por test).
//
// Sin credenciales: igual escribe un storage state VACÍO para que el proyecto
// principal pueda crear contextos (sus tests se skipean solos vía HAS_CREDS).
// ============================================================================

import * as fs from 'node:fs';
import * as path from 'node:path';
import { test as setup } from '@playwright/test';
import { loginAs, STORAGE_STATE } from './helpers/auth';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';

setup('login único de la suite (storageState)', async ({ page }) => {
  fs.mkdirSync(path.dirname(STORAGE_STATE), { recursive: true });

  if (!TEST_EMAIL || !TEST_PASSWORD) {
    fs.writeFileSync(STORAGE_STATE, JSON.stringify({ cookies: [], origins: [] }), 'utf8');
    setup.skip(true, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD: storage state vacío.');
    return;
  }

  await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  await page.context().storageState({ path: STORAGE_STATE });
});

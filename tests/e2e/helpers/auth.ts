// Helper de login para tests E2E.
//
// Uso típico:
//   import { loginAs } from './helpers/auth';
//   test.beforeEach(async ({ page }) => {
//     await loginAs(page, process.env.TEST_USER_EMAIL!, process.env.TEST_USER_PASSWORD!);
//   });
//
// El helper navega a /login, completa el form y espera el redirect a
// /dashboard. Si el redirect manda a /setup, falla con un mensaje claro
// (significa que el usuario no tiene organization asignada).

import type { Page } from '@playwright/test';

export async function loginAs(page: Page, email: string, password: string): Promise<void> {
  if (!email || !password) {
    throw new Error(
      'loginAs requiere email y password. Verificá TEST_USER_EMAIL / TEST_USER_PASSWORD en .env.test.local.',
    );
  }

  await page.goto('/login', { waitUntil: 'domcontentloaded' });

  // Selectores robustos: usamos type=email/password en vez de IDs específicos,
  // que es lo que el form actual expone.
  await page.locator('input[type="email"]').fill(email);
  await page.locator('input[type="password"]').fill(password);
  await page.getByRole('button', { name: /ingresar|iniciar sesi|login/i }).click();

  // Esperar a que la URL deje /login (puede ir a /dashboard o /setup).
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
    timeout: 15_000,
  });

  if (page.url().includes('/setup')) {
    throw new Error(
      `El usuario ${email} no tiene organization asignada (redirect a /setup). ` +
      'Crear una membership en organization_members antes de correr los tests.',
    );
  }
}

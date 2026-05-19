// Helper de login para tests E2E.
import type { Page } from '@playwright/test';

export async function loginAs(page: Page, email: string, password: string): Promise<void> {
  if (!email || !password) {
    throw new Error(
      'loginAs requiere email y password. Verificá TEST_USER_EMAIL / TEST_USER_PASSWORD en .env.test.local.',
    );
  }

  await page.goto('/login', { waitUntil: 'domcontentloaded' });

  // pressSequentially en lugar de fill: simula tipeo real y dispara eventos
  // de React (onChange) que el fill() directo a veces omite.
  await page.locator('input[type="email"]').click();
  await page.locator('input[type="email"]').pressSequentially(email, { delay: 20 });

  await page.locator('input[type="password"]').click();
  await page.locator('input[type="password"]').pressSequentially(password, { delay: 20 });

  // Submit explícito: el form usa supabase.auth.signInWithPassword en client.
  // Click en el botón es más confiable que Enter (algunos browsers/test
  // runners no triggean submit con Enter en input[type=password] cuando
  // hay form sin <button type=submit> de fallback).
  await page.getByRole('button', { name: /ingresar/i }).click();

  // Esperar a que la URL deje /login (puede ir a /dashboard o /setup).
  // Timeout generoso: en dev mode el primer render de /dashboard compila
  // on-demand y puede tomar 20-40s en cold start.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
    timeout: 60_000,
  });

  if (page.url().includes('/setup')) {
    throw new Error(
      `El usuario ${email} no tiene organization asignada (redirect a /setup). ` +
      'Crear una membership en organization_members antes de correr los tests.',
    );
  }
}

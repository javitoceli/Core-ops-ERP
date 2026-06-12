// Helper de login para tests E2E.
import * as path from 'node:path';
import type { Locator, Page } from '@playwright/test';
import { expect } from '@playwright/test';

// Login único por suite (storageState). El proyecto `setup` de Playwright corre
// auth.setup.ts UNA vez: hace el login real y persiste la sesión acá; el
// proyecto principal arranca cada test con esa sesión ya inyectada en el
// contexto. Antes cada test logueaba de cero (≈55 sesiones nuevas por corrida
// de suite contra la instancia de Supabase).
export const STORAGE_STATE = path.resolve(process.cwd(), 'tests', 'e2e', '.auth', 'user.json');

// El form de /login usa inputs controlados (useState). Playwright `fill()`
// asigna `el.value` directamente, lo que NO dispara el setter sintético
// de React → useState no se entera → el value se pierde en el próximo
// render (o cuando React hidrata sobre el DOM existente). La técnica
// estándar para inputs controlados es forzar el setter nativo de
// HTMLInputElement.prototype y disparar un `input` event con bubbles=true.
// Esto recrea exactamente lo que React espera ver desde el browser.
async function setControlledInputValue(input: Locator, value: string): Promise<void> {
  await input.evaluate((el, v) => {
    const setter = Object.getOwnPropertyDescriptor(
      window.HTMLInputElement.prototype,
      'value',
    )?.set;
    if (setter) {
      setter.call(el, v);
    } else {
      (el as HTMLInputElement).value = v;
    }
    el.dispatchEvent(new Event('input', { bubbles: true }));
    el.dispatchEvent(new Event('change', { bubbles: true }));
  }, value);
}

export async function loginAs(page: Page, email: string, password: string): Promise<void> {
  if (!email || !password) {
    throw new Error(
      'loginAs requiere email y password. Verificá TEST_USER_EMAIL / TEST_USER_PASSWORD en .env.test.local.',
    );
  }

  // Corto-circuito storageState: con la sesión del setup project activa,
  // /dashboard no redirige a /login y el "login" del test queda en UNA
  // navegación barata (misma post-condición que el flujo completo: sesión
  // activa parado en /dashboard). Sin sesión (setup project, smoke), el
  // server redirige a /login y sigue el flujo real de abajo.
  await page.goto('/dashboard', { waitUntil: 'domcontentloaded' });
  if (page.url().includes('/setup')) {
    throw new Error(
      `El usuario ${email} no tiene organization asignada (redirect a /setup). ` +
      'Crear una membership en organization_members antes de correr los tests.',
    );
  }
  if (!page.url().includes('/login')) return;

  const emailInput = page.locator('input[type="email"]');
  const passwordInput = page.locator('input[type="password"]');
  const submitButton = page.getByRole('button', { name: /ingresar/i });

  // El form de /login es un client component. Esperamos hidratación
  // completa: el botón "Ingresar" debe estar enabled (event handlers
  // de React attached). Sin esto, el fill puede correr antes de mount.
  await expect(submitButton).toBeEnabled({ timeout: 30_000 });

  // Loop con retry: setear el value vía native setter + input event,
  // verificar que useState lo absorbió (input.inputValue() refleja el
  // DOM, pero si React no se enteró, el valor se borrará al próximo
  // render). Reintentamos hasta que persista.
  await expect(async () => {
    await setControlledInputValue(emailInput, email);
    await setControlledInputValue(passwordInput, password);
    expect(await emailInput.inputValue()).toBe(email);
    expect(await passwordInput.inputValue()).toBe(password);
  }).toPass({ timeout: 10_000, intervals: [200, 500, 1000] });

  // Submit del form. supabase.auth.signInWithPassword corre en el cliente.
  await submitButton.click();

  // Esperar a que la URL deje /login (puede ir a /dashboard o /setup).
  // Timeout muy generoso: en dev mode Next compila ON-DEMAND la primera
  // vez que se accede a cada ruta. /dashboard en cold start puede tomar
  // 40-60s; suites grandes con varias rutas distintas necesitan margen
  // adicional. En CI con build production esto es <1s.
  await page.waitForURL((url) => !url.pathname.startsWith('/login'), {
    timeout: 90_000,
  });

  if (page.url().includes('/setup')) {
    throw new Error(
      `El usuario ${email} no tiene organization asignada (redirect a /setup). ` +
      'Crear una membership en organization_members antes de correr los tests.',
    );
  }
}

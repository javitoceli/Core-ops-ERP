// Helpers de interacción robusta para E2E.
//
// En `next dev` las rutas compilan on-demand y la hidratación puede llegar
// tarde: el primer click sobre un control puede ser un no-op (el handler de
// React todavía no está montado). Estos helpers reintentan el click de forma
// idempotente hasta observar el efecto. En build precompilado el efecto se ve
// al primer intento (sin overhead real). Ver CLAUDE.md (E2E corre contra build).

import { expect, type Locator } from '@playwright/test';

// Click idempotente hasta que `target` sea visible. Si `target` ya está
// visible, no clickea. Tolerante a clicks pre-hidratación.
export async function clickUntilVisible(
  trigger: Locator,
  target: Locator,
  timeout = 60_000,
) {
  await trigger.first().waitFor({ state: 'visible', timeout });
  await expect(async () => {
    if (!(await target.first().isVisible())) {
      await trigger.first().click({ timeout: 5_000 });
    }
    await expect(target.first()).toBeVisible({ timeout: 4_000 });
  }).toPass({ timeout });
}

// Click idempotente hasta que `check()` (típicamente una query DB) sea true.
// SÓLO para acciones server-side IDEMPOTENTES (que no crean duplicados al
// reintentar): publish (dedup de request abierto), marcar enviada / recotizar
// (gateadas por estado). Chequea ANTES de clickear para no re-disparar si ya
// ocurrió.
export async function clickUntilTrue(
  trigger: Locator,
  check: () => Promise<boolean>,
  timeout = 60_000,
) {
  await expect(async () => {
    if (await check()) return;
    await trigger.first().click({ timeout: 5_000 });
    await new Promise((r) => setTimeout(r, 1_500)); // dar lugar al server action + DB
    expect(await check()).toBeTruthy();
  }).toPass({ timeout });
}

// ============================================================================
// E2E — Catálogo (happy-path esencial).
//
// El Catálogo es la pantalla de administración de la taxonomía (categorías,
// familias, unidades, niveles/tipologías). Smoke: entra, renderiza la pantalla
// y lista al menos una categoría real de la org. No muta nada.
//
// CORRER: npm run test:e2e -- catalogo.spec.ts
// ============================================================================

import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { hasServiceRole, getServiceClient, getTestUserOrgId } from './helpers/db';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

test.describe('Catálogo — happy path', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.setTimeout(60_000);
  test.use({ actionTimeout: 20_000 });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('entra al catálogo y lista una categoría existente', async ({ page }) => {
    await page.goto('/dashboard/catalogo', { waitUntil: 'domcontentloaded' });

    // La pantalla rinde con su título.
    await expect(page.getByRole('heading', { name: 'Catálogo', exact: true })).toBeVisible({
      timeout: 30_000,
    });

    // Sección de categorías presente (header estable, no depende de datos).
    await expect(page.getByText(/^Categor[ií]as$/i).first()).toBeVisible();

    // Si tenemos service role, verificamos que una categoría REAL de la org
    // se muestre en la UI (prueba que el listado se hidrata con datos, no
    // sólo el cascarón). Sin service role, el render de arriba ya es smoke.
    if (hasServiceRole()) {
      const orgId = await getTestUserOrgId(TEST_EMAIL);
      const sb = getServiceClient();
      const { data: cat } = await sb
        .from('catalog_categories')
        .select('name')
        .eq('organization_id', orgId)
        .eq('active', true)
        .order('display_order', { ascending: true })
        .limit(1)
        .maybeSingle();
      test.skip(!cat?.name, 'La org no tiene categorías activas para verificar.');
      await expect(
        page.getByText(cat!.name as string, { exact: false }).first(),
        `La categoría "${cat!.name}" no aparece en el catálogo.`,
      ).toBeVisible({ timeout: 15_000 });
    }
  });
});

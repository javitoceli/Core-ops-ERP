// ============================================================================
// E2E — Compras A (happy-path esencial).
//
// Camino crítico no-compuesto de Compras A:
//  1. Buscador canónico (Tanda A: lib/textSearch) encuentra un ítem real.
//  2. Navegación por categorías (columna izquierda) responde.
//
// Smoke: no carga/edita precios reales (eso lo cubren los flujos de compuestos
// y el smoke manual). Selectores estables (placeholder, rol, texto de dato real).
//
// CORRER: npm run test:e2e -- compras-a.spec.ts
// ============================================================================

import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { hasServiceRole, getServiceClient, getTestUserOrgId } from './helpers/db';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

test.describe('Compras A — happy path', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY (se usa para elegir un ítem real).');
  test.setTimeout(60_000);
  test.use({ actionTimeout: 20_000 });

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('el buscador canónico encuentra un ítem del catálogo', async ({ page }) => {
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const sb = getServiceClient();
    // Ítem simple real con una designación con al menos un token "buscable".
    const { data: item } = await sb
      .from('catalog_items')
      .select('designation')
      .eq('organization_id', orgId)
      .eq('kind', 'simple')
      .not('designation', 'is', null)
      .limit(1)
      .maybeSingle();
    test.skip(!item?.designation, 'La org no tiene ítems simples en el catálogo.');

    const designation = item!.designation as string;
    // Tomamos el primer token alfanumérico de ≥3 chars (el buscador matchea por
    // tokens, insensible a may/min y puntuación).
    const token = (designation.match(/[A-Za-zÁÉÍÓÚáéíóúÑñ0-9]{3,}/g) ?? [])[0];
    test.skip(!token, `La designación "${designation}" no tiene un token buscable.`);

    await page.goto('/dashboard/compras-a', { waitUntil: 'domcontentloaded' });

    const search = page.getByPlaceholder(/Buscar designaci/i);
    await expect(search).toBeVisible({ timeout: 30_000 });
    await search.fill(token!);

    // El resultado debe listar la designación del ítem (el buscador rinde
    // resultados con ≥2 chars). Tolerante a debounce/render.
    await expect(
      page.getByText(designation, { exact: false }).first(),
      `El buscador no encontró "${designation}" buscando "${token}".`,
    ).toBeVisible({ timeout: 15_000 });
  });

  test('la navegación por categorías responde', async ({ page }) => {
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
    test.skip(!cat?.name, 'La org no tiene categorías activas.');

    await page.goto('/dashboard/compras-a', { waitUntil: 'domcontentloaded' });

    // Columna de categorías presente.
    await expect(page.getByText(/^Categor[ií]as$/i).first()).toBeVisible({ timeout: 30_000 });

    // Click en la categoría real → la UI sigue respondiendo (buscador visible).
    const catButton = page.getByRole('button', { name: cat!.name as string }).first();
    await expect(catButton).toBeVisible({ timeout: 15_000 });
    await catButton.click();
    await expect(page.getByPlaceholder(/Buscar designaci/i)).toBeVisible();
  });
});

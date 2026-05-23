// ============================================================================
// Test E2E — Fase 2.G (B1): los avisos de actualización de compuestos llegan
// a la tab "Solicitudes" de Compras A.
//
// Regresión del bug introducido en 2.F: al eliminar el dashboard "Composiciones"
// (su única superficie), los price_review_requests de tipo 'composition' dejaron
// de mostrarse. Este test cubre el flujo UI end-to-end que el playtest no cubría:
// OT edita un compuesto → "Avisar actualización" → la solicitud aparece en
// "Solicitudes" con el formato de compuesto (tarjeta diferenciada).
//
// Setup vía service role; las acciones de OT (publicar, avisar) por UI.
//
// CORRER: npm run test:e2e -- avisos-compuestos-solicitudes.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import { hasServiceRole, getServiceClient, getTestUserOrgId } from './helpers/db';
import { clickUntilVisible, clickUntilTrue } from './helpers/ui';
import { newFixture, resolveCtx, mkSimple, mkComposite, cleanup } from './helpers/composites';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

test.describe('Fase 2.G (B1) — avisos de compuestos en Solicitudes', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(180_000);

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  test('OT avisa actualización → la solicitud aparece en Solicitudes como compuesto', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = newFixture(await resolveCtx(sb, orgId));
    try {
      // Compuesto con 2 simples (uno ya con oficial para que la receta progrese).
      const s1 = await mkSimple(sb, orgId, fx, 'B1a', { price: 1000, source: 'oficial' });
      const s2 = await mkSimple(sb, orgId, fx, 'B1b', {});
      const { compositeId, recipeId } = await mkComposite(sb, orgId, fx, 'AVISO', [s1, s2]);
      // Volver a borrador: el botón "Crear y solicitar precios" del editor sólo
      // aparece en recetas no publicadas (mkComposite la deja en 'pendiente').
      await sb.from('catalog_item_recipes').update({ state: 'borrador' }).eq('id', recipeId);

      // OT publica desde el editor → crea la solicitud de composición.
      await page.goto(`/dashboard/oficina-tecnica/recetas/${compositeId}`, { waitUntil: 'domcontentloaded' });
      await clickUntilTrue(
        page.getByRole('button', { name: /crear y solicitar precios/i }),
        async () => !!(await sb.from('price_review_requests').select('id')
          .eq('recipe_id', recipeId).eq('request_type', 'composition')
          .in('status', ['open', 'in_progress']).limit(1).maybeSingle()).data,
      );

      // OT edita: fija marca del componente 2 (trigger prende has_unsent_changes).
      const { data: comp2 } = await sb.from('catalog_item_components').select('id')
        .eq('recipe_id', recipeId).eq('component_item_id', s2).maybeSingle();
      await sb.from('catalog_item_components')
        .update({ brand_locked: true, brand_text: 'MarcaPliego' })
        .eq('id', comp2!.id);

      // OT abre el editor y avisa la actualización (modal "Avisar").
      await page.goto(`/dashboard/oficina-tecnica/recetas/${compositeId}`, { waitUntil: 'domcontentloaded' });
      const avisar = page.getByRole('button', { name: /avisar actualización/i });
      const modalConfirm = page.getByRole('button', { name: /^avisar$/i });
      await clickUntilVisible(avisar, modalConfirm);
      await modalConfirm.click();

      // Compras → Solicitudes: la tarjeta de composición aparece (formato compuesto).
      await page.goto('/dashboard/compras-a', { waitUntil: 'domcontentloaded' });
      const tab = page.getByRole('button', { name: /solicitudes/i }).first();
      const card = page.getByTestId('composition-request-card').first();
      await expect(async () => {
        if (!(await card.isVisible())) await tab.click();
        await expect(card).toBeVisible({ timeout: 4_000 });
      }).toPass({ timeout: 40_000 });

      // La tarjeta muestra la designación del compuesto.
      const { data: compItem } = await sb.from('catalog_items')
        .select('designation').eq('id', compositeId).maybeSingle();
      const desig = (compItem!.designation as string);
      await expect(
        card.getByText(desig.slice(0, 18), { exact: false }).first(),
        'la tarjeta de Solicitudes debería mostrar la designación del compuesto',
      ).toBeVisible({ timeout: 10_000 });
    } finally {
      await cleanup(sb, fx);
    }
  });
});

// Evita warning de import sin uso si Page no se referencia directamente.
export type _Page = Page;

// ============================================================================
// Tests E2E del flujo Fase 2.B — Ítems compuestos en cómputo.
//
// REQUISITOS:
//  · npm run dev (o build + start) corriendo en localhost:3000.
//  · .env.test.local con TEST_USER_EMAIL + TEST_USER_PASSWORD.
//  · Opcional: SUPABASE_SERVICE_ROLE_KEY para Test 4 (crea/borra fixtures).
//  · El usuario debe tener al menos una revisión editable con un budget_item
//    composite (recipe_id != null). Si no la tiene, los tests 1-3 se skipean.
//
// CORRER:
//   npm run test:e2e                  # headless
//   npm run test:e2e:ui               # UI mode (interactivo, debug)
//   npx playwright test compuestos    # solo este spec
// ============================================================================

import { test, expect } from '@playwright/test';
import { loginAs } from './helpers/auth';
import {
  hasServiceRole,
  getServiceClient,
  getTestUserOrgId,
  createDraftOnlyComposite,
  deleteCompositeCascade,
  getAnyActiveCategoryId,
  findRevisionWithComposite,
} from './helpers/db';
import {
  compositeIcon,
  recipeSelectorTrigger,
  compositeTooltip,
  compositeComponentRows,
} from './helpers/selectors';

const TEST_EMAIL    = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

test.describe('Fase 2.B — Compuestos en cómputo', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD en .env.test.local.');
  test.setTimeout(60_000);

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 1 — Compuesto cargado renderiza con composición pinneada.
  // ──────────────────────────────────────────────────────────────────────────
  test('compuesto cargado renderiza con composición pinneada', async ({ page }) => {
    test.skip(
      !hasServiceRole(),
      'Falta SUPABASE_SERVICE_ROLE_KEY: no podemos resolver una revisión con compuesto sin la service role.',
    );
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const target = await findRevisionWithComposite(orgId);
    test.skip(
      !target,
      'No se encontró ninguna revisión con budget_item composite (recipe_id != null). ' +
      'Cargá un compuesto desde el módulo OT antes de correr este test.',
    );
    if (!target) return;

    await page.goto(target.url, { waitUntil: 'domcontentloaded' });
    // El ícono Stack2 marca cada fila composite. Debe haber al menos uno.
    await expect(compositeIcon(page).first()).toBeVisible({ timeout: 10_000 });

    // El selector trigger NO debe decir "— sin composición —" si el item
    // tiene recipe_id pinneado en DB.
    const trigger = recipeSelectorTrigger(page).first();
    await expect(trigger).toBeVisible({ timeout: 5_000 });
    const triggerText = (await trigger.textContent())?.trim() ?? '';
    expect(triggerText, 'El selector inicial no debería renderizar como sin composición.')
      .not.toMatch(/sin composici/i);
    expect(triggerText.length).toBeGreaterThan(0);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 2 — Tooltip al hover muestra componentes resueltos.
  // ──────────────────────────────────────────────────────────────────────────
  test('tooltip al hover muestra componentes resueltos', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const target = await findRevisionWithComposite(orgId);
    test.skip(!target, 'No hay revisiones con budget_item composite.');
    if (!target) return;

    await page.goto(target.url, { waitUntil: 'domcontentloaded' });
    const icon = compositeIcon(page).first();
    await expect(icon).toBeVisible({ timeout: 10_000 });

    await icon.hover();
    // El CompositeDesignationCell delaya 100ms; damos hasta 500ms.
    const tooltip = compositeTooltip(page);
    await expect(tooltip).toBeVisible({ timeout: 500 });

    const headerText = (await tooltip.locator('div').first().textContent())?.trim() ?? '';
    expect(headerText, 'Header del tooltip debería ser COMPUESTO · COMPOSICIÓN <nombre>')
      .toMatch(/compuesto\s*·\s*composici/i);

    // No debería decir "Sin componentes" — el target tiene composición pinneada.
    const bodyText = await tooltip.textContent();
    expect(bodyText, 'Tooltip no debe estar vacío.').not.toMatch(/sin componentes/i);

    // Al menos una fila de componente.
    await expect(compositeComponentRows(page).first()).toBeVisible({ timeout: 2_000 });
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 3 — Cambiar composición persiste tras refresh.
  // ──────────────────────────────────────────────────────────────────────────
  test('cambiar composición persiste tras refresh', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const target = await findRevisionWithComposite(orgId);
    test.skip(!target, 'No hay revisiones con budget_item composite.');
    if (!target) return;

    await page.goto(target.url, { waitUntil: 'domcontentloaded' });

    // Encontrar un trigger que sea botón (composite con >1 receta). Si no hay,
    // este test no se puede correr sin fixture extra.
    const allTriggers = recipeSelectorTrigger(page);
    const triggerCount = await allTriggers.count();
    let pickedTrigger = null;
    for (let i = 0; i < triggerCount; i++) {
      const t = allTriggers.nth(i);
      const tag = await t.evaluate((el) => el.tagName.toLowerCase());
      if (tag === 'button') { pickedTrigger = t; break; }
    }
    test.skip(
      !pickedTrigger,
      'Ningún compuesto en la revisión tiene >1 composición publicada (el selector aparece como texto plano). ' +
      'Creá una segunda composición en el módulo de Composiciones para habilitar el test.',
    );
    if (!pickedTrigger) return;

    const before = (await pickedTrigger.textContent())?.trim() ?? '';

    await pickedTrigger.click();
    // Esperar dropdown (portal en z-[9999]) y elegir la segunda opción.
    const dropdownButtons = page.locator('div[class*="z-\\[9999\\]"] button');
    await expect(dropdownButtons.first()).toBeVisible({ timeout: 3_000 });
    const optionsCount = await dropdownButtons.count();
    expect(optionsCount, 'Necesitamos al menos 2 opciones para cambiar.').toBeGreaterThanOrEqual(2);

    // Elegir una distinta a la actualmente seleccionada (la primera no-activa).
    let pickedOption = null;
    for (let i = 0; i < optionsCount; i++) {
      const opt = dropdownButtons.nth(i);
      const t = (await opt.textContent())?.trim() ?? '';
      if (t && t !== before) { pickedOption = opt; break; }
    }
    expect(pickedOption, 'No se encontró opción distinta a la actual.').not.toBeNull();

    const newLabel = (await pickedOption!.textContent())?.trim() ?? '';
    await pickedOption!.dispatchEvent('mousedown');

    // Esperar a que el server action resuelva y el trigger refleje el cambio.
    await expect(async () => {
      const now = (await recipeSelectorTrigger(page).first().textContent())?.trim() ?? '';
      // El label de la opción del dropdown incluye dot + nombre + posiblemente "default".
      // Validamos que el nuevo nombre esté contenido.
      expect(now.toLowerCase()).toContain(stripPrefixDot(newLabel).toLowerCase());
    }).toPass({ timeout: 5_000 });

    // Refrescar la página y verificar persistencia.
    await page.reload({ waitUntil: 'domcontentloaded' });
    const after = (await recipeSelectorTrigger(page).first().textContent())?.trim() ?? '';
    expect(after.toLowerCase()).toContain(stripPrefixDot(newLabel).toLowerCase());
    expect(after.toLowerCase()).not.toContain(stripPrefixDot(before).toLowerCase());
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 4 — Compuesto sin composiciones publicadas no aparece en combobox.
  // ──────────────────────────────────────────────────────────────────────────
  test('compuesto sin composiciones publicadas no aparece en combobox', async ({ page }) => {
    test.skip(
      !hasServiceRole(),
      'Falta SUPABASE_SERVICE_ROLE_KEY: este test necesita crear/borrar un fixture en DB.',
    );

    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const categoryId = await getAnyActiveCategoryId(orgId);
    test.skip(!categoryId, 'Org sin catalog_categories activas.');
    if (!categoryId) return;

    const unique = `[E2E borrador] Test ${Date.now()}`;
    const fixture = await createDraftOnlyComposite({
      orgId,
      designation: unique,
      categoryId,
      recipeCount: 1,
    });

    try {
      // Navegar a una revisión editable cualquiera.
      const target = await findRevisionWithComposite(orgId);
      // Para este test alcanza con ABRIR cualquier revisión editable;
      // si no encontramos por findRevisionWithComposite, usamos la primera
      // editable encontrada en DB directamente.
      const url = target?.url ?? (await findAnyEditableRevisionUrl(orgId));
      test.skip(!url, 'No hay revisiones editables para correr este test.');
      if (!url) return;
      await page.goto(url, { waitUntil: 'domcontentloaded' });

      // Abrir el combobox de búsqueda de ítem de la primera sección.
      const itemCombobox = page.getByPlaceholder('Buscar ítem…').first();
      // Si la subcategoría está cerrada, abrirla.
      if (!(await itemCombobox.isVisible({ timeout: 1_000 }).catch(() => false))) {
        const triangles = page.locator('button:has-text("▼")');
        const tc = await triangles.count();
        for (let i = 0; i < Math.min(tc, 5); i++) {
          await triangles.nth(i).click({ timeout: 1_000 }).catch(() => {});
          if (await itemCombobox.isVisible({ timeout: 500 }).catch(() => false)) break;
        }
      }
      await expect(itemCombobox).toBeVisible({ timeout: 8_000 });

      // Tipear parte de la designación.
      await itemCombobox.click();
      await itemCombobox.fill(unique.slice(0, 12));

      // El dropdown abre en portal; si el item aparece, fail.
      // Esperamos un poco a que el filtro corra.
      await page.waitForTimeout(400);
      const matchInDropdown = page.locator('div[class*="z-\\[9999\\]"] button').filter({
        hasText: unique,
      });
      await expect(
        matchInDropdown,
        'El compuesto sin composiciones publicadas no debe aparecer en el combobox.',
      ).toHaveCount(0);
    } finally {
      await deleteCompositeCascade(fixture.compositeId);
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Helpers locales
// ─────────────────────────────────────────────────────────────────────────────

// Remueve el "● " (dot SVG renderiza como espacio) o "default" trailing del
// label del dropdown para compararlo con el trigger label.
function stripPrefixDot(s: string): string {
  return s.replace(/^[\s●•▪]+/, '').replace(/\s+default\s*$/i, '').trim();
}

async function findAnyEditableRevisionUrl(orgId: string): Promise<string | null> {
  const sb = getServiceClient();
  const { data } = await sb
    .from('budget_revisions')
    .select('id, project_id, status')
    .eq('organization_id', orgId)
    .not('status', 'in', '(enviada_cliente,aceptada_cliente,rechazada_cliente,expirada)')
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return `/dashboard/oficina-tecnica/${data.project_id}/revisiones/${data.id}`;
}

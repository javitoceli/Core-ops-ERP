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

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import {
  hasServiceRole,
  getServiceClient,
  getTestUserOrgId,
  createDraftOnlyComposite,
  deleteCompositeCascade,
  findRevisionWithComposite,
  pickCategoryAndFamilyForRevision,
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
    await expandAllSubcategories(page);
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
    await expandAllSubcategories(page);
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
    await expandAllSubcategories(page);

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

    const beforeRaw = (await pickedTrigger.textContent())?.trim() ?? '';
    const beforeClean = cleanRecipeName(beforeRaw);

    await pickedTrigger.click();
    // Esperar dropdown (portal en z-[9999]) y elegir la segunda opción.
    const dropdownButtons = page.locator('div[class*="z-\\[9999\\]"] button');
    await expect(dropdownButtons.first()).toBeVisible({ timeout: 3_000 });
    const optionsCount = await dropdownButtons.count();
    expect(optionsCount, 'Necesitamos al menos 2 opciones para cambiar.').toBeGreaterThanOrEqual(2);

    // Elegir una distinta a la actualmente pinneada. Comparamos por nombre
    // limpio porque trigger y dropdown usan decoraciones distintas (trigger
    // tiene "▾", dropdown tiene "●" y posiblemente "default").
    let pickedOption = null;
    let newClean = '';
    for (let i = 0; i < optionsCount; i++) {
      const opt = dropdownButtons.nth(i);
      const t = (await opt.textContent())?.trim() ?? '';
      const cleaned = cleanRecipeName(t);
      if (cleaned && cleaned.toLowerCase() !== beforeClean.toLowerCase()) {
        pickedOption = opt;
        newClean = cleaned;
        break;
      }
    }
    expect(pickedOption, `No se encontró opción distinta a "${beforeClean}".`).not.toBeNull();
    expect(newClean.length).toBeGreaterThan(0);

    await pickedOption!.dispatchEvent('mousedown');

    // Esperar a que el server action resuelva y el trigger refleje el cambio.
    await expect(async () => {
      const now = (await recipeSelectorTrigger(page).first().textContent())?.trim() ?? '';
      expect(cleanRecipeName(now).toLowerCase()).toBe(newClean.toLowerCase());
    }).toPass({ timeout: 5_000 });

    // Refrescar la página y verificar persistencia.
    await page.reload({ waitUntil: 'domcontentloaded' });
    await expandAllSubcategories(page);
    const afterRaw = (await recipeSelectorTrigger(page).first().textContent())?.trim() ?? '';
    const afterClean = cleanRecipeName(afterRaw);
    expect(afterClean.toLowerCase()).toBe(newClean.toLowerCase());
    expect(afterClean.toLowerCase()).not.toBe(beforeClean.toLowerCase());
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
    // Necesitamos una revisión editable + una (categoría, familia) que esté
    // efectivamente cubierta por una compute_section de esa revisión Y que
    // la familia esté mapeada a alguna subcategoría de la categoría. Sin
    // eso, el dropdown de familia no muestra la familia que usemos para el
    // fixture, y nunca llegamos al combobox de "Buscar ítem…".
    const target = await findRevisionWithComposite(orgId);
    const url = target?.url ?? (await findAnyEditableRevisionUrl(orgId));
    const revisionId = target?.revisionId ?? (await findAnyEditableRevisionId(orgId));
    test.skip(!url || !revisionId, 'No hay revisiones editables para correr este test.');
    if (!url || !revisionId) return;

    const pick = await pickCategoryAndFamilyForRevision({ orgId, revisionId });
    test.skip(
      !pick,
      'La revisión no tiene compute_sections con familias mapeadas. No podemos asegurar que el dropdown muestre la familia del fixture.',
    );
    if (!pick) return;

    const unique = `[E2E borrador] Test ${Date.now()}`;
    const fixture = await createDraftOnlyComposite({
      orgId,
      designation: unique,
      categoryId: pick.categoryId,
      familyId: pick.familyId,
      recipeCount: 1,
    });

    try {
      await page.goto(url, { waitUntil: 'domcontentloaded' });
      await expandAllSubcategories(page);

      // Encontrar la fila de carga cuya familia dropdown incluye la opción
      // de nuestra family. Cada subcategoría open tiene un <select> con
      // valor inicial "" (— Manual —). Filtramos los selects que tienen
      // una <option> con el text de nuestra family.
      const familySelects = page.locator('select').filter({
        has: page.locator(`option:has-text("${pick.familyName}")`),
      });
      const selCount = await familySelects.count();
      test.skip(
        selCount === 0,
        `Ninguna subcategoría open tiene la familia "${pick.familyName}" en su select.`,
      );
      if (selCount === 0) return;

      const familySelect = familySelects.first();
      await familySelect.selectOption({ label: pick.familyName });

      // Ahora el combobox de "Buscar ítem…" debería aparecer en la MISMA fila.
      // Lo buscamos restringiendo al ancestro <tr> del select.
      const loadRow = familySelect.locator('xpath=ancestor::tr[1]');
      const itemCombobox = loadRow.getByPlaceholder('Buscar ítem…');
      await expect(itemCombobox).toBeVisible({ timeout: 5_000 });

      await itemCombobox.click();
      await itemCombobox.fill(unique.slice(0, 16));

      // Esperar al menos un render del dropdown (portal en z-[9999]).
      await page.waitForTimeout(500);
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

// Normaliza un label de receta para comparar trigger vs opción de dropdown.
// El trigger renderiza "{nombre}▾" (sin espacio). El dropdown renderiza
// "●{nombre}default" cuando es default (sin espacios entre spans contiguos
// porque textContent concatena spans). Stripeamos toda decoración para
// quedarnos solo con el nombre real.
function cleanRecipeName(s: string): string {
  return s
    .replace(/^[\s●•▪▾▼▲]+/, '')  // decoración inicial
    .replace(/[\s▾▼▲]+$/, '')      // decoración final
    .replace(/default\s*$/i, '')   // sufijo "default" (con o sin espacio)
    .trim();
}

// Las subcategorías en SubcategoryComputeSection arrancan colapsadas
// (useState(false)). Para que los composite-icon sean visibles hay que abrir
// todos los accordions. Estrategia: tomar snapshot de cantidad de ▼ al
// inicio, hacer click N veces en .first() (cada click hace ▼ → ▲ → ya no
// matchea), con un pequeño wait entre operaciones para evitar carreras
// con React.
async function expandAllSubcategories(page: Page, max = 30): Promise<void> {
  for (let i = 0; i < max; i++) {
    const closed = page.locator('button:has-text("▼")');
    const count = await closed.count();
    if (count === 0) return;
    const first = closed.first();
    await first.scrollIntoViewIfNeeded().catch(() => {});
    await first.click({ timeout: 2_000 }).catch(() => {});
    // Pequeño wait para que React re-renderice y el siguiente ▼ se haga
    // alcanzable. Sin esto, el siguiente ".first()" puede agarrar el mismo
    // botón que ya cliqueamos (porque React aún no lo reemplazó por ▲).
    await page.waitForTimeout(80);
  }
}

async function findAnyEditableRevisionUrl(orgId: string): Promise<string | null> {
  const r = await findAnyEditableRevision(orgId);
  if (!r) return null;
  return `/dashboard/oficina-tecnica/${r.projectId}/revisiones/${r.revisionId}`;
}

async function findAnyEditableRevisionId(orgId: string): Promise<string | null> {
  const r = await findAnyEditableRevision(orgId);
  return r?.revisionId ?? null;
}

async function findAnyEditableRevision(
  orgId: string,
): Promise<{ projectId: string; revisionId: string } | null> {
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
  return { projectId: data.project_id as string, revisionId: data.id as string };
}

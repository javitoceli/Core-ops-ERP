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
import { REVISION_LOCKED_STATUSES } from '@/lib/constants';
import {
  hasServiceRole,
  getServiceClient,
  getTestUserOrgId,
  createDraftOnlyComposite,
  deleteCompositeCascade,
  pickCategoryAndFamilyForRevision,
  findCompositeWithPricedComponent,
  ensureBudgetItemCompositeInRevision,
  ensureBudgetItemCompositeWithMultipleRecipes,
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
  // Suite con varias rutas distintas. En cold start del dev server, cada
  // ruta nueva compila on-demand (puede sumar 30-60s la primera vez).
  // Production build: estos tests corren en <10s cada uno.
  test.setTimeout(180_000);

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 1 — Compuesto cargado renderiza con composición pinneada.
  // ──────────────────────────────────────────────────────────────────────────
  test('compuesto cargado renderiza con composición pinneada', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fixture = await ensureBudgetItemCompositeInRevision(orgId);
    test.skip(!fixture, 'No se pudo crear fixture (faltan recetas no-borrador o tipologías).');
    if (!fixture) return;

    try {
      await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
      await expandAllSubcategories(page);
      await expect(compositeIcon(page).first()).toBeVisible({ timeout: 10_000 });

      // El selector NO debe decir "— sin composición —" porque el budget_item
      // tiene recipe_id pinneado.
      const trigger = recipeSelectorTrigger(page).first();
      await expect(trigger).toBeVisible({ timeout: 5_000 });
      const triggerText = (await trigger.textContent())?.trim() ?? '';
      expect(triggerText, 'El selector inicial no debería renderizar como sin composición.')
        .not.toMatch(/sin composici/i);
      expect(triggerText.length).toBeGreaterThan(0);
    } finally {
      await fixture.cleanup();
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 2 — Tooltip al hover muestra componentes resueltos.
  // ──────────────────────────────────────────────────────────────────────────
  test('tooltip al hover muestra componentes resueltos', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fixture = await ensureBudgetItemCompositeInRevision(orgId);
    test.skip(!fixture, 'No se pudo crear fixture (faltan recetas no-borrador o tipologías).');
    if (!fixture) return;

    try {
      await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
      await expandAllSubcategories(page);
      const icon = compositeIcon(page).first();
      await expect(icon).toBeVisible({ timeout: 10_000 });

      await icon.hover();
      const tooltip = compositeTooltip(page);
      await expect(tooltip).toBeVisible({ timeout: 1_000 });

      const headerText = (await tooltip.locator('div').first().textContent())?.trim() ?? '';
      expect(headerText, 'Header del tooltip debería ser COMPUESTO · COMPOSICIÓN <nombre>')
        .toMatch(/compuesto\s*·\s*composici/i);

      const bodyText = await tooltip.textContent();
      expect(bodyText, 'Tooltip no debe estar vacío.').not.toMatch(/sin componentes/i);

      await expect(compositeComponentRows(page).first()).toBeVisible({ timeout: 2_000 });
    } finally {
      await fixture.cleanup();
    }
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 3 — Cambiar composición persiste tras refresh.
  // ──────────────────────────────────────────────────────────────────────────
  test('cambiar composición persiste tras refresh', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    // Fixture especial: garantiza >= 2 recetas publicadas en el compuesto
    // para que el RecipeSelectorInline renderice como botón con dropdown.
    const fixture = await ensureBudgetItemCompositeWithMultipleRecipes(orgId);
    test.skip(!fixture, 'No se pudo crear fixture con >1 composición.');
    if (!fixture) return;
    const sb = getServiceClient();
    const beforeRecipeId = (await sb.from('budget_items').select('recipe_id')
      .eq('id', fixture.budgetItemId).maybeSingle()).data?.recipe_id ?? null;

    try {
      await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
      await expandAllSubcategories(page);

      // Trigger del compuesto DEL FIXTURE, scoped a su fila por designación.
      // (Antes se usaba recipeSelectorTrigger(page).first(), que leía el trigger
      // de CUALQUIER compuesto de la revisión — falso rojo si había otro
      // compuesto antes en la tabla.) El fixture garantiza >=2 recetas → el
      // trigger es un <button> con dropdown.
      const fixtureRow = page.locator('tr', { hasText: fixture.designation }).first();
      const pickedTrigger = fixtureRow.getByTestId('recipe-selector-trigger').first();
      await expect(pickedTrigger, 'El trigger del compuesto del fixture debería estar visible.')
        .toBeVisible({ timeout: 10_000 });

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

      // El click dispara onItemRecipeChange: optimistic UI (instantáneo) +
      // server action updateBudgetItemRecipe (POST async). Si hacemos reload
      // antes de que el POST confirme en DB, el server devuelve el recipe_id
      // viejo y el test es flaky. Esperamos la response del POST de la
      // server action (Next postea al mismo URL del page).
      // Esperamos la response del POST de la server action, pero de forma
      // tolerante: si no se detecta (timing/no-op), caemos a un wait fijo. El
      // optimistic toPass de abajo + el reload + assert de persistencia son
      // la verificación real; este wait solo evita que el reload corra antes
      // de que el POST commitee.
      const waitPost = page
        .waitForResponse(
          (r) => r.request().method() === 'POST' && r.url().includes('/revisiones/'),
          { timeout: 15_000 },
        )
        .catch(() => null);
      await pickedOption!.dispatchEvent('mousedown');
      await waitPost;
      await page.waitForTimeout(800);

      // Optimistic UI: el trigger del fixture debe reflejar el cambio de inmediato.
      await expect(async () => {
        const now = (await pickedTrigger.textContent())?.trim() ?? '';
        expect(cleanRecipeName(now).toLowerCase()).toBe(newClean.toLowerCase());
      }).toPass({ timeout: 5_000 });

      // Persistencia determinista: esperar a que el server commitee el cambio de
      // recipe_id en DB ANTES de recargar (en dev el POST puede tardar; recargar
      // antes leería el valor viejo y haría el test flaky).
      await expect(async () => {
        const { data } = await sb.from('budget_items').select('recipe_id')
          .eq('id', fixture.budgetItemId).maybeSingle();
        expect(data?.recipe_id, 'el recipe_id debería haber cambiado en DB').not.toBe(beforeRecipeId);
      }).toPass({ timeout: 30_000 });

      // Refrescar y verificar persistencia (lee de DB, no del optimistic).
      await page.reload({ waitUntil: 'domcontentloaded' });
      await expandAllSubcategories(page);
      const afterTrigger = page.locator('tr', { hasText: fixture.designation }).first()
        .getByTestId('recipe-selector-trigger').first();
      await expect(afterTrigger).toBeVisible({ timeout: 10_000 });
      const afterRaw = (await afterTrigger.textContent())?.trim() ?? '';
      const afterClean = cleanRecipeName(afterRaw);
      expect(afterClean.toLowerCase()).toBe(newClean.toLowerCase());
      expect(afterClean.toLowerCase()).not.toBe(beforeClean.toLowerCase());
    } finally {
      await fixture.cleanup();
    }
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
    const url = await findAnyEditableRevisionUrl(orgId);
    const revisionId = await findAnyEditableRevisionId(orgId);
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

  // ──────────────────────────────────────────────────────────────────────────
  // Test 5 (2.B.1) — Subtotal de componente escala con cantidad.
  // ──────────────────────────────────────────────────────────────────────────
  test('precio del componente escala con cantidad', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const found = await findCompositeWithPricedComponent(orgId);
    test.skip(
      !found,
      'No hay compuestos con receta no-borrador y al menos un componente con precio. Cargá uno desde el editor para habilitar este test.',
    );
    if (!found) return;

    await page.goto(`/dashboard/oficina-tecnica/recetas/${found.compositeId}`, {
      waitUntil: 'domcontentloaded',
    });

    // Esperar a que la tabla de componentes renderice.
    const subtotalCells = page.getByTestId('component-subtotal');
    await expect(subtotalCells.first()).toBeVisible({ timeout: 10_000 });

    // Buscar el primer subtotal numérico (no 'Sin precio') y la fila que lo contiene.
    const rows = page.locator('tr', { has: page.getByTestId('component-subtotal') });
    const rowCount = await rows.count();
    let targetRow = null;
    let baselineNumber = 0;
    let baselineQty = 0;
    for (let i = 0; i < rowCount; i++) {
      const row = rows.nth(i);
      const subtotalText = (await row.getByTestId('component-subtotal').textContent())?.trim() ?? '';
      const n = parseArs(subtotalText);
      if (n == null || n <= 0) continue;
      const qtyInput = row.getByTestId('component-quantity-input');
      const qtyVal = await qtyInput.inputValue();
      const qtyN = parseFloat(qtyVal.replace(',', '.'));
      if (!Number.isFinite(qtyN) || qtyN <= 0) continue;
      targetRow = row;
      baselineNumber = n;
      baselineQty = qtyN;
      break;
    }
    test.skip(
      !targetRow,
      'Ningún componente del compuesto tiene subtotal numérico válido para escalar.',
    );
    if (!targetRow) return;

    // unit_price implícito = baselineNumber / baselineQty.
    const unitPrice = baselineNumber / baselineQty;

    // Cambiar la cantidad a baselineQty * 5 (estable y dispara onUpdate al blur).
    const newQty = baselineQty * 5;
    const qtyInput = targetRow.getByTestId('component-quantity-input');
    await qtyInput.fill(String(newQty));

    // El subtotal debe escalar en vivo (sin esperar blur) porque el render
    // calcula cantidad_local × unit_price. Damos un tick a React.
    await page.waitForTimeout(100);
    const updatedText = (await targetRow.getByTestId('component-subtotal').textContent())?.trim() ?? '';
    const updatedNumber = parseArs(updatedText);
    expect(updatedNumber, 'El subtotal debería ser numérico después del cambio.').not.toBeNull();

    // Tolerancia ±1 ARS por redondeo de fmtArs.
    const expected = unitPrice * newQty;
    expect(Math.abs((updatedNumber ?? 0) - expected)).toBeLessThan(1.5);

    // Restaurar el valor original para no dejar el fixture dirty.
    await qtyInput.fill(String(baselineQty));
    await qtyInput.blur();
    await page.waitForTimeout(300);
  });

  // ──────────────────────────────────────────────────────────────────────────
  // Test 6 (2.B.1) — Composite en cómputo bloquea editar precio/marca/unidad.
  // ──────────────────────────────────────────────────────────────────────────
  test('composite en cómputo no permite editar precio, marca ni unidad', async ({ page }) => {
    test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fixture = await ensureBudgetItemCompositeInRevision(orgId);
    test.skip(!fixture, 'No se pudo crear fixture.');
    if (!fixture) return;

    try {
      await page.goto(fixture.url, { waitUntil: 'domcontentloaded' });
      await expandAllSubcategories(page);

      const compositeRow = page
        .locator('tr', { has: page.getByTestId('composite-icon') })
        .first();
      await expect(compositeRow).toBeVisible({ timeout: 10_000 });

      await compositeRow.getByRole('button', { name: 'Editar' }).click();

      const editRow = page.locator('tr', { has: page.getByRole('button', { name: 'Guardar' }) }).first();
      await expect(editRow).toBeVisible({ timeout: 3_000 });

      const hiddenInputs = editRow.locator('input[type="hidden"]');
      const hiddenCount = await hiddenInputs.count();
      expect(hiddenCount, 'Para composites debe haber al menos 5 hidden inputs (family_code, free_description, unit_symbol, brand, unit_price).')
        .toBeGreaterThanOrEqual(5);

      for (const name of ['brand', 'unit_symbol', 'unit_price']) {
        const editable = editRow.locator(`input[name="${name}"]:not([type="hidden"])`);
        await expect(
          editable,
          `Composite no debe tener input editable name="${name}".`,
        ).toHaveCount(0);
      }

      await expect(editRow.locator('input[name="quantity_base"]:not([type="hidden"])')).toHaveCount(1);
      await expect(editRow.locator('input[name="notes"]:not([type="hidden"])')).toHaveCount(1);

      await expect(editRow).toContainText(/cambi[áa]\s+componentes\s+en\s+[ÍI]tems\s+compuestos/i);

      await editRow.getByRole('button', { name: /cancelar/i }).click();
    } finally {
      await fixture.cleanup();
    }
  });
});

// ─────────────────────────────────────────────────────────────────────────────
// Helpers locales
// ─────────────────────────────────────────────────────────────────────────────

// Parsea un string formateado como ARS (`$ 1.234` o `$1.234,56`) a number.
// fmtArs en el cliente usa Intl.NumberFormat es-AR con currency: 'ARS' y
// maximumFractionDigits: 0; el resultado tiene "$" + espacios + dígitos
// con separador miles "." (decimal "," si aparece). Devuelve null si no
// matchea.
function parseArs(s: string): number | null {
  if (!s) return null;
  // Quitar todo lo que no sea dígito, '.' o ',' o '-'.
  const clean = s.replace(/[^\d.,-]/g, '');
  if (!clean) return null;
  // En es-AR el separador de miles es "." y decimal ",". Normalizar:
  //   - Si hay coma, asumimos formato es-AR: eliminar puntos, coma → punto.
  //   - Si no hay coma, puntos son miles: eliminarlos.
  const normalized = clean.includes(',')
    ? clean.replace(/\./g, '').replace(',', '.')
    : clean.replace(/\./g, '');
  const n = Number(normalized);
  return Number.isFinite(n) ? n : null;
}

// Normaliza un label de receta para comparar trigger vs opción de dropdown.
// El trigger renderiza "{nombre}▾" (sin espacio). El dropdown renderiza
// "●{nombre}default" cuando es default (sin espacios entre spans contiguos
// porque textContent concatena spans). Stripeamos toda decoración para
// quedarnos solo con el nombre real.
function cleanRecipeName(s: string): string {
  const base = s
    .replace(/^[\s●•▪▾▼▲]+/, '')  // decoración inicial
    .replace(/[\s▾▼▲]+$/, '')      // decoración final
    .trim();
  // Strip del badge "default" del dropdown, PERO no reducir a vacío: una receta
  // puede llamarse literalmente "Default" (sin badge en el trigger). Si quitar
  // "default" deja vacío, conservamos el nombre real → comparación consistente
  // entre trigger ("Default") y dropdown ("Defaultdefault").
  const withoutBadge = base.replace(/\s*default\s*$/i, '').trim();
  return withoutBadge.length > 0 ? withoutBadge : base;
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
  // Importante: usar REVISION_LOCKED_STATUSES como fuente de verdad. Una
  // lista hardcodeada inventada (ej. 'expirada' que NO existe en el enum
  // revision_status) hace que Postgres tire 22P02 y supabase-js silencie
  // el error retornando data:null. Eso causó skips falsos.
  const lockedList = `(${REVISION_LOCKED_STATUSES.join(',')})`;
  const { data } = await sb
    .from('budget_revisions')
    .select('id, project_id, status')
    .eq('organization_id', orgId)
    .not('status', 'in', lockedList)
    .order('created_at', { ascending: false })
    .limit(1)
    .maybeSingle();
  if (!data) return null;
  return { projectId: data.project_id as string, revisionId: data.id as string };
}

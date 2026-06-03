// ============================================================================
// Tests E2E del flujo completo de composiciones (Fase 2.D, cierra Paso 5).
//
// Cubre: publicar composición → Compras carga precios → editar precio →
// resolver; revisión de OT sobre pedido enviado (supersede de items);
// snapshot al enviar revisión a cliente; recotizar (volver a borrador).
//
// Setup/teardown vía service role (SUPABASE_SERVICE_ROLE_KEY). Las acciones
// de usuario (publicar, avisar, enviar a cliente, recotizar) se disparan por
// UI; la "carga de oficial" de Compras se simula insertando el supplier_price
// (mismo trigger 029 que la UI). Cleanup completo al final de cada test.
//
// CORRER: npm run test:e2e -- composiciones-flujo-completo.spec.ts
// ============================================================================

import { test, expect, type Page } from '@playwright/test';
import { loginAs } from './helpers/auth';
import {
  hasServiceRole,
  getServiceClient,
  getTestUserOrgId,
} from './helpers/db';
import { clickUntilVisible, clickUntilTrue } from './helpers/ui';
import type { SupabaseClient } from '@supabase/supabase-js';

const TEST_EMAIL = process.env.TEST_USER_EMAIL ?? '';
const TEST_PASSWORD = process.env.TEST_USER_PASSWORD ?? '';
const HAS_CREDS = !!(TEST_EMAIL && TEST_PASSWORD);

// ── Fixtures (service role) ─────────────────────────────────────────────────

type CompositionFixture = {
  compositeId: string;
  recipeId: string;
  componentItemIds: string[];
  catId: string;
  unitId: string | null;
  createdPriceIds: string[];
  createdRequestIds: string[];
};

async function resolveCatalogContext(sb: SupabaseClient, orgId: string) {
  const { data: cat } = await sb
    .from('catalog_categories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('active', true)
    .order('display_order')
    .limit(1)
    .maybeSingle();
  if (!cat) throw new Error('Org sin categorías activas');
  const { data: sub } = await sb
    .from('catalog_subcategories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', cat.id)
    .limit(1)
    .maybeSingle();
  if (!sub) throw new Error('Categoría sin subcategorías');
  const { data: unit } = await sb
    .from('catalog_units')
    .select('id')
    .eq('organization_id', orgId)
    .limit(1)
    .maybeSingle();
  return { catId: cat.id as string, subId: sub.id as string, unitId: (unit?.id as string) ?? null };
}

async function createComposition(
  sb: SupabaseClient,
  orgId: string,
  label: string,
  nComponents: number,
): Promise<CompositionFixture> {
  const { catId, subId, unitId } = await resolveCatalogContext(sb, orgId);
  const stamp = Date.now();

  const { data: comp, error: ce } = await sb
    .from('catalog_items')
    .insert({
      organization_id: orgId, category_id: catId, subcategory_id: subId,
      designation: `[E2E ${label}] compuesto ${stamp}`, unit_id: unitId,
      cost_type: 'material', status: 'sin_precio', kind: 'composite',
    })
    .select('id')
    .single();
  if (ce || !comp) throw ce ?? new Error('No se creó el compuesto');

  // Trigger auto_default_first_recipe puede haber creado la receta default.
  const { data: existing } = await sb
    .from('catalog_item_recipes')
    .select('id')
    .eq('composite_item_id', comp.id);
  let recipeId = existing?.[0]?.id as string | undefined;
  if (!recipeId) {
    const { data: r } = await sb
      .from('catalog_item_recipes')
      .insert({ organization_id: orgId, composite_item_id: comp.id, name: 'Default', state: 'borrador' })
      .select('id')
      .single();
    recipeId = r!.id as string;
  }

  const componentItemIds: string[] = [];
  for (let i = 0; i < nComponents; i++) {
    const { data: ci } = await sb
      .from('catalog_items')
      .insert({
        organization_id: orgId, category_id: catId, subcategory_id: subId,
        designation: `[E2E ${label}] comp ${i + 1} ${stamp}`, unit_id: unitId,
        cost_type: 'material', status: 'sin_precio', kind: 'simple',
      })
      .select('id')
      .single();
    componentItemIds.push(ci!.id as string);
    await sb.from('catalog_item_components').insert({
      organization_id: orgId, recipe_id: recipeId, component_item_id: ci!.id,
      quantity: 1, brand_locked: false, supplier_locked: false, display_order: i,
    });
  }

  return {
    compositeId: comp.id as string,
    recipeId,
    componentItemIds,
    catId,
    unitId,
    createdPriceIds: [],
    createdRequestIds: [],
  };
}

// Simula "Compras carga oficial": inserta supplier_price oficial activo →
// dispara trigger 029 (resuelve price_request_items) igual que la UI.
async function loadOfficial(
  sb: SupabaseClient,
  orgId: string,
  fx: CompositionFixture,
  componentItemId: string,
  price: number,
  brand?: string,
): Promise<string> {
  const { data: p } = await sb
    .from('supplier_prices')
    .insert({
      organization_id: orgId, catalog_item_id: componentItemId,
      brand: brand ?? null, unit_price: price, discount_pct: 0, currency: 'ARS',
      price_date: new Date().toISOString().slice(0, 10), source: 'oficial', active: true,
    })
    .select('id')
    .single();
  fx.createdPriceIds.push(p!.id as string);
  return p!.id as string;
}

async function cleanupComposition(sb: SupabaseClient, fx: CompositionFixture) {
  // Requests primero (cascade items), luego precios, luego catalog_items.
  for (const rid of fx.createdRequestIds) {
    await sb.from('price_review_requests').delete().eq('id', rid);
  }
  // Cualquier request de composición de esta receta (por si se creó vía UI).
  await sb.from('price_review_requests').delete().eq('recipe_id', fx.recipeId);
  for (const pid of fx.createdPriceIds) {
    await sb.from('supplier_prices').delete().eq('id', pid);
  }
  // Borrar componentes (cascade desde recipe al borrar composite).
  await sb.from('catalog_items').delete().eq('id', fx.compositeId); // cascade recipes+components
  for (const cid of fx.componentItemIds) {
    await sb.from('catalog_items').delete().eq('id', cid);
  }
}

// Espera a que una receta llegue a un estado dado (polling DB).
async function waitRecipeState(sb: SupabaseClient, recipeId: string, state: string, timeoutMs = 8000) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { data } = await sb.from('catalog_item_recipes').select('state').eq('id', recipeId).maybeSingle();
    if (data?.state === state) return true;
    await new Promise((r) => setTimeout(r, 400));
  }
  return false;
}

// Espera a que exista una solicitud de composición para una receta (polling DB).
// El server action puede tardar en commitear (Next compila on-demand la 1ra vez).
async function waitForCompositionRequest(sb: SupabaseClient, recipeId: string, timeoutMs = 20000): Promise<string | null> {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    const { data } = await sb
      .from('price_review_requests')
      .select('id')
      .eq('recipe_id', recipeId)
      .eq('request_type', 'composition')
      .limit(1)
      .maybeSingle();
    if (data?.id) return data.id as string;
    await new Promise((r) => setTimeout(r, 500));
  }
  return null;
}

// Lleva una receta con todos sus componentes con oficial al estado 'listo'
// (recompute_recipe_state no promueve borrador→listo; hay que pasar por
// pendiente). Necesario para pinear recipe_id en budget_items: el trigger de
// mig 034 rechaza recipe_id en estado borrador.
async function makeRecipeReady(sb: SupabaseClient, recipeId: string) {
  await sb.from('catalog_item_recipes').update({ state: 'pendiente' }).eq('id', recipeId);
  await sb.rpc('recompute_recipe_state', { p_recipe_id: recipeId });
}

// ── Tests ───────────────────────────────────────────────────────────────────

test.describe('Fase 2.D — flujo completo de composiciones', () => {
  test.skip(!HAS_CREDS, 'Faltan TEST_USER_EMAIL / TEST_USER_PASSWORD.');
  test.skip(!hasServiceRole(), 'Falta SUPABASE_SERVICE_ROLE_KEY.');
  test.setTimeout(180_000);

  test.beforeEach(async ({ page }) => {
    await loginAs(page, TEST_EMAIL, TEST_PASSWORD);
  });

  // ── Test 1 — Happy path: publicar → cargar precios → resolver ──────────────
  test('happy path: publicar composición y resolver todos los componentes', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = await createComposition(sb, orgId, 'T1', 3);
    try {
      // OT publica desde el editor.
      await page.goto(`/dashboard/oficina-tecnica/recetas/${fx.compositeId}`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /crear y solicitar precios/i }).click();

      // Se creó la solicitud de composición (poll: el action puede tardar).
      const requestId = await waitForCompositionRequest(sb, fx.recipeId);
      expect(requestId, 'debería existir una solicitud de composición').toBeTruthy();
      fx.createdRequestIds.push(requestId!);

      // Compras carga los 3 oficiales (simulado vía trigger).
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[0], 1000);
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[1], 2000);
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[2], 3000);

      // Los 3 items del request quedan resueltos por el trigger 029 (poll).
      await expect(async () => {
        const { data: items } = await sb
          .from('price_request_items')
          .select('status')
          .eq('request_id', requestId!);
        const resolved = (items ?? []).filter((i) => i.status === 'resolved').length;
        expect(resolved, 'los 3 items deberían resolverse').toBe(3);
      }).toPass({ timeout: 10000 });

      // La receta pasa a listo (recompute_recipe_state por el trigger de precios).
      expect(await waitRecipeState(sb, fx.recipeId, 'listo'), 'la receta debería pasar a listo').toBe(true);
    } finally {
      await cleanupComposition(sb, fx);
    }
  });

  // ── Test 2 — Revisión sobre pedido enviado (supersede) ─────────────────────
  test('revisión sobre pedido enviado: supersede de item con cascada', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = await createComposition(sb, orgId, 'T2', 3);
    try {
      // OT publica.
      await page.goto(`/dashboard/oficina-tecnica/recetas/${fx.compositeId}`, { waitUntil: 'domcontentloaded' });
      // Publish idempotente (dedup server-side): reintenta el click hasta que la
      // solicitud de composición exista en DB (tolerante a click pre-hidratación).
      await clickUntilTrue(
        page.getByRole('button', { name: /crear y solicitar precios/i }),
        async () => !!(await sb.from('price_review_requests').select('id')
          .eq('recipe_id', fx.recipeId).eq('request_type', 'composition')
          .in('status', ['open', 'in_progress']).limit(1).maybeSingle()).data,
      );
      const requestId = await waitForCompositionRequest(sb, fx.recipeId);
      expect(requestId).toBeTruthy();
      fx.createdRequestIds.push(requestId!);

      // Compras carga precio del componente 1.
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[0], 1500);
      await page.waitForTimeout(500);

      // OT edita componente 2: cambia marca y la fija (DB → trigger prende flag).
      const { data: comp2 } = await sb
        .from('catalog_item_components')
        .select('id')
        .eq('recipe_id', fx.recipeId)
        .eq('component_item_id', fx.componentItemIds[1])
        .maybeSingle();
      await sb.from('catalog_item_components')
        .update({ brand_locked: true, brand_text: 'MarcaPliego' })
        .eq('id', comp2!.id);

      // OT abre el editor y avisa la actualización.
      await page.goto(`/dashboard/oficina-tecnica/recetas/${fx.compositeId}`, { waitUntil: 'domcontentloaded' });
      const avisar = page.getByRole('button', { name: /avisar actualización/i });
      const modalConfirm = page.getByRole('button', { name: /^avisar$/i });
      // Abrir el modal de forma idempotente (el banner puede no estar hidratado).
      await clickUntilVisible(avisar, modalConfirm);
      await modalConfirm.click();

      // DB: el item viejo del componente 2 quedó superseded apuntando al nuevo
      // (poll: notify puede tardar en commitear).
      let supersededOld: { id: string; superseded_at: string | null; superseded_by: string | null } | undefined;
      let newItem: { id: string; superseded_at: string | null } | undefined;
      const startSup = Date.now();
      while (Date.now() - startSup < 30000) {
        const { data: itemsC2 } = await sb
          .from('price_request_items')
          .select('id, superseded_at, superseded_by, catalog_item_id')
          .eq('request_id', requestId!)
          .eq('catalog_item_id', fx.componentItemIds[1]);
        supersededOld = (itemsC2 ?? []).find((i) => i.superseded_at && i.superseded_by) as typeof supersededOld;
        newItem = (itemsC2 ?? []).find((i) => !i.superseded_at) as typeof newItem;
        if (supersededOld && newItem) break;
        await new Promise((r) => setTimeout(r, 500));
      }
      expect(supersededOld, 'debería haber un item superseded para el componente 2').toBeTruthy();
      expect(newItem, 'debería haber un item nuevo activo para el componente 2').toBeTruthy();
      expect(supersededOld!.superseded_by).toBe(newItem!.id);

      // UI Compras (2.G/B1): la solicitud de composición aparece en "Solicitudes"
      // (el dashboard "Composiciones" se eliminó en 2.F; ahora aterriza acá).
      await page.goto('/dashboard/compras-a', { waitUntil: 'domcontentloaded' });
      const tab = page.getByRole('button', { name: /solicitudes/i }).first();
      const card = page.getByTestId('composition-request-card').first();
      await expect(async () => {
        if (!(await card.isVisible())) await tab.click();
        await expect(card).toBeVisible({ timeout: 4000 });
      }).toPass({ timeout: 40000 });
    } finally {
      await cleanupComposition(sb, fx);
    }
  });

  // ── Test 3 — Snapshot al enviar a cliente ──────────────────────────────────
  test('snapshot al enviar revisión a cliente congela precios', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = await createComposition(sb, orgId, 'T3', 1);
    let budgetItemId: string | null = null;
    let revisionId: string | null = null;
    let priorStatus: string | null = null;
    try {
      // Componente con oficial → receta lista (pendiente→listo; el trigger de
      // budget_items rechaza recipe_id en borrador).
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[0], 5000);
      await makeRecipeReady(sb, fx.recipeId);
      expect(await waitRecipeState(sb, fx.recipeId, 'listo'), 'la receta debería estar lista').toBe(true);

      // Revisión editable + tipología; insertar budget_item composite pinneado.
      const { data: rev } = await sb
        .from('budget_revisions')
        .select('id, project_id, status')
        .eq('organization_id', orgId)
        .eq('status', 'borrador')
        .limit(1)
        .maybeSingle();
      test.skip(!rev, 'No hay revisión en borrador para el test de snapshot.');
      if (!rev) return;
      revisionId = rev.id as string;
      priorStatus = rev.status as string;

      const { data: lvl } = await sb.from('budget_levels').select('id').eq('revision_id', revisionId).limit(1).maybeSingle();
      const { data: typ } = lvl ? await sb.from('budget_typologies').select('id').eq('level_id', lvl.id).limit(1).maybeSingle() : { data: null };
      test.skip(!typ, 'La revisión no tiene tipologías.');
      if (!typ) return;

      const { data: bi } = await sb
        .from('budget_items')
        .insert({
          organization_id: orgId, typology_id: typ.id, subcategory_id: (await sb.from('catalog_items').select('subcategory_id').eq('id', fx.compositeId).maybeSingle()).data?.subcategory_id,
          subcategory_key: fx.catId, catalog_item_id: fx.compositeId, recipe_id: fx.recipeId,
          free_description: 'Compuesto E2E T3', unit_symbol: 'uni', quantity_base: 1, unit_price: 5000, display_order: 9000,
        })
        .select('id')
        .single();
      budgetItemId = bi!.id as string;

      // Llevar la revisión a aprobada_para_enviar (precondición del botón).
      await sb.from('budget_revisions').update({ status: 'aprobada_para_enviar' }).eq('id', revisionId);

      // UI: abrir panel Resumen (contiene los botones de flujo) y marcar
      // enviada al cliente → dispara snapshot.
      await page.goto(`/dashboard/oficina-tecnica/${rev.project_id}/revisiones/${revisionId}`, { waitUntil: 'domcontentloaded' });
      await page.getByRole('button', { name: /^resumen$/i }).click();
      await page.getByRole('button', { name: /marcar enviada al cliente/i }).click({ timeout: 15000 });

      // DB: snapshot creado para (revision, recipe) — poll, el action puede tardar.
      let snap: { id: string; total_unit_price: number | string } | null = null;
      const startSnap = Date.now();
      while (Date.now() - startSnap < 30000) {
        const { data } = await sb
          .from('catalog_recipe_snapshots')
          .select('id, total_unit_price')
          .eq('revision_id', revisionId)
          .eq('recipe_id', fx.recipeId)
          .maybeSingle();
        if (data?.id) { snap = data as { id: string; total_unit_price: number | string }; break; }
        await new Promise((r) => setTimeout(r, 500));
      }
      expect(snap, 'debería existir snapshot de la composición').toBeTruthy();
      expect(Number(snap!.total_unit_price)).toBeGreaterThan(0);

      // Cambiar el precio oficial del componente (catálogo vivo).
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[0], 99999);

      // UI: el cómputo de la revisión enviada muestra el badge Snapshot (lee del congelado).
      await page.goto(`/dashboard/oficina-tecnica/${rev.project_id}/revisiones/${revisionId}`, { waitUntil: 'domcontentloaded' });
      // Abrir subcategorías para ver la fila.
      for (let i = 0; i < 10; i++) {
        const closed = page.locator('button:has-text("▼")');
        if ((await closed.count()) === 0) break;
        await closed.first().click({ timeout: 1500 }).catch(() => {});
        await page.waitForTimeout(80);
      }
      await expect(page.getByTestId('composite-snapshot-badge').first()).toBeVisible({ timeout: 8000 });
    } finally {
      // Restaurar revisión + borrar budget_item + snapshot + fixture.
      if (revisionId) {
        await sb.from('catalog_recipe_snapshots').delete().eq('revision_id', revisionId).eq('recipe_id', fx.recipeId);
        if (budgetItemId) await sb.from('budget_items').delete().eq('id', budgetItemId);
        if (priorStatus) await sb.from('budget_revisions').update({ status: priorStatus }).eq('id', revisionId);
      }
      await cleanupComposition(sb, fx);
    }
  });

  // ── Test 4 — Recotizar vuelve a borrador ───────────────────────────────────
  test('recotizar vuelve la revisión a borrador y conserva el snapshot', async ({ page }) => {
    const sb = getServiceClient();
    const orgId = await getTestUserOrgId(TEST_EMAIL);
    const fx = await createComposition(sb, orgId, 'T4', 1);
    let budgetItemId: string | null = null;
    let revisionId: string | null = null;
    let projectId: string | null = null;
    try {
      await loadOfficial(sb, orgId, fx, fx.componentItemIds[0], 4000);
      await makeRecipeReady(sb, fx.recipeId);
      expect(await waitRecipeState(sb, fx.recipeId, 'listo'), 'la receta debería estar lista').toBe(true);

      const { data: rev } = await sb
        .from('budget_revisions').select('id, project_id, status')
        .eq('organization_id', orgId).eq('status', 'borrador').limit(1).maybeSingle();
      test.skip(!rev, 'No hay revisión en borrador.');
      if (!rev) return;
      revisionId = rev.id as string;
      projectId = rev.project_id as string;

      const { data: lvl } = await sb.from('budget_levels').select('id').eq('revision_id', revisionId).limit(1).maybeSingle();
      const { data: typ } = lvl ? await sb.from('budget_typologies').select('id').eq('level_id', lvl.id).limit(1).maybeSingle() : { data: null };
      test.skip(!typ, 'Revisión sin tipologías.');
      if (!typ) return;

      const subId = (await sb.from('catalog_items').select('subcategory_id').eq('id', fx.compositeId).maybeSingle()).data?.subcategory_id;
      const { data: bi } = await sb.from('budget_items').insert({
        organization_id: orgId, typology_id: typ.id, subcategory_id: subId, subcategory_key: fx.catId,
        catalog_item_id: fx.compositeId, recipe_id: fx.recipeId, free_description: 'Compuesto E2E T4',
        unit_symbol: 'uni', quantity_base: 1, unit_price: 4000, display_order: 9001,
      }).select('id').single();
      budgetItemId = bi!.id as string;

      // Llevar a enviada_cliente vía la action real (crea el snapshot).
      await sb.from('budget_revisions').update({ status: 'aprobada_para_enviar' }).eq('id', revisionId);
      await page.goto(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`, { waitUntil: 'domcontentloaded' });
      // Abrir Resumen (idempotente) y marcar enviada con reintento hasta que el
      // estado cambie en DB (acción gateada por estado → re-click seguro).
      await clickUntilVisible(
        page.getByRole('button', { name: /^resumen$/i }),
        page.getByRole('button', { name: /marcar enviada al cliente/i }),
      );
      await clickUntilTrue(
        page.getByRole('button', { name: /marcar enviada al cliente/i }),
        async () => (await sb.from('budget_revisions').select('status').eq('id', revisionId!).maybeSingle()).data?.status === 'enviada_cliente',
      );

      // Recotizar: abrir el form (idempotente) → textarea, motivo ≥20, confirmar
      // con reintento hasta que la revisión vuelva a borrador.
      const textarea = page.locator('textarea').first();
      await clickUntilVisible(page.getByRole('button', { name: /recotizar/i }), textarea);
      await textarea.fill('Cliente pide ajuste de plazos y revisión de alcance.');
      await clickUntilTrue(
        page.getByRole('button', { name: /confirmar recotización/i }),
        async () => (await sb.from('budget_revisions').select('status').eq('id', revisionId!).maybeSingle()).data?.status === 'borrador',
      );

      // Snapshot NO se borra.
      const { data: snap } = await sb.from('catalog_recipe_snapshots')
        .select('id').eq('revision_id', revisionId).eq('recipe_id', fx.recipeId).maybeSingle();
      expect(snap, 'el snapshot debe conservarse como histórico').toBeTruthy();
    } finally {
      if (revisionId) {
        await sb.from('catalog_recipe_snapshots').delete().eq('revision_id', revisionId).eq('recipe_id', fx.recipeId);
        if (budgetItemId) await sb.from('budget_items').delete().eq('id', budgetItemId);
        await sb.from('budget_revisions').update({ status: 'borrador' }).eq('id', revisionId);
      }
      await cleanupComposition(sb, fx);
    }
  });
});

// Evita warning de import sin uso si Page no se referencia directamente.
export type _Page = Page;

// ─────────────────────────────────────────────────────────────────────────────
// scripts/clean-e2e-data.mjs
//
// Barrido de datos de TEST E2E en la base. Borra EXCLUSIVAMENTE registros con
// los marcadores que usan los fixtures E2E. Nunca toca datos reales: todo lo que
// se borra matchea un marcador explícito de test.
//
// Marcadores (fuente única — los crean tests/e2e/helpers/*.ts y los specs):
//   · catalog_items.designation            LIKE '[E2E%'         (simples y compuestos de test)
//   · budget_items.free_description         LIKE '[E2E%'         ([E2E pin] / [E2E manual] / [E2E CB])
//   · budget_items.free_description         LIKE 'Compuesto E2E T%'  (T3/T4 del flujo completo)
//   · catalog_item_recipes.name             LIKE 'E2E extra%'    (recetas extra huérfanas sobre compuestos reales)
//   · purchase_quote_options.supplier_name_snapshot LIKE 'E2E-PROV-%' (opciones de proveedor de test)
//   · projects.name                         LIKE '[E2E%'         (obras desechables del flujo Compras B)
//
// Las recetas y componentes de los catalog_items [E2E] caen por FK ON DELETE
// CASCADE al borrar el catalog_item. Las solicitudes (price_review_requests) y
// sus items se barren por vínculo a recetas/budget_items de test.
//
// Proyectos [E2E] (flujo Compras B end-to-end): al borrar el proyecto, CASCADE
// arrastra revisiones → niveles/tipologías/budget_items/secciones/snapshots/
// eventos + price_review_requests. El purchase_case asociado (FK a la revisión
// es RESTRICT) se borra ANTES (cascade propio → quote_options/selections/etc.).
//
// purchase_cases / purchase_item_selections SUELTOS (sin proyecto [E2E]) no
// tienen marcador de texto y el fixture los reusa cuando ya existen
// (created=false): se reportan, no se eliminan (regla: ante duda, no borrar).
//
// Uso:
//   node scripts/clean-e2e-data.mjs            → barrido real (borra)
//   node scripts/clean-e2e-data.mjs --dry-run  → sólo inventario (no borra)
//
// También se exporta sweepTestData(sb, { dryRun }) para el globalTeardown de
// Playwright (tests/e2e/global-teardown.ts), que lo invoca con el service client.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

// ── Marcadores ───────────────────────────────────────────────────────────────
const MARK = {
  catalogDesignation: '[E2E%',
  budgetBracket: '[E2E%',
  budgetCompuesto: 'Compuesto E2E T%',
  recipeExtra: 'E2E extra%',
  quoteOption: 'E2E-PROV-%',
  projectName: '[E2E%',
  // T1 — valores de índice cargados por los tests de indexación (mig 068).
  priceIndexNote: '[E2E]%',
};

/** Devuelve los ids (y opcionalmente una muestra) de filas que matchean un LIKE. */
async function idsByLike(sb, table, column, pattern, extraSelect = '') {
  const sel = extraSelect ? `id, ${extraSelect}` : 'id';
  const { data, error } = await sb.from(table).select(sel).like(column, pattern);
  if (error) throw new Error(`${table}.${column} LIKE ${pattern}: ${error.message}`);
  return data ?? [];
}

async function idsByLikeOr(sb, table, column, patterns, extraSelect = '') {
  const seen = new Map();
  for (const p of patterns) {
    const rows = await idsByLike(sb, table, column, p, extraSelect);
    for (const r of rows) seen.set(r.id, r);
  }
  return Array.from(seen.values());
}

// Borra en lotes por id (evita límites de longitud de URL en PostgREST).
async function deleteByIds(sb, table, ids, { dryRun }) {
  if (ids.length === 0) return 0;
  if (dryRun) return ids.length;
  let deleted = 0;
  const CHUNK = 100;
  for (let i = 0; i < ids.length; i += CHUNK) {
    const slice = ids.slice(i, i + CHUNK);
    const { error } = await sb.from(table).delete().in('id', slice);
    if (error) throw new Error(`delete ${table}: ${error.message}`);
    deleted += slice.length;
  }
  return deleted;
}

/**
 * Barre todos los datos de test marcados. Orden FK-seguro: hijos → padres.
 * Devuelve un reporte con matched/deleted por tabla, items omitidos y errores.
 */
export async function sweepTestData(sb, { dryRun = false } = {}) {
  const report = {
    dryRun,
    matched: {},
    deleted: {},
    notes: [],
    errors: [],
  };
  const step = async (label, fn) => {
    try { await fn(); }
    catch (e) { report.errors.push({ step: label, message: e?.message ?? String(e) }); }
  };

  // 1) Recolección de ids marcados.
  let e2eCatalogIds = [];
  let e2eBudgetIds = [];
  let recipeExtraIds = [];
  let cidRecipeIds = [];      // recetas de los catalog_items [E2E] (para barrer requests por recipe_id)

  await step('collect:catalog_items', async () => {
    const rows = await idsByLike(sb, 'catalog_items', 'designation', MARK.catalogDesignation, 'designation, kind');
    e2eCatalogIds = rows.map((r) => r.id);
    report.matched.catalog_items = rows.length;
    report.notes.push(`catalog_items [E2E]: ${rows.length}`);
  });

  await step('collect:budget_items', async () => {
    const rows = await idsByLikeOr(sb, 'budget_items', 'free_description',
      [MARK.budgetBracket, MARK.budgetCompuesto], 'free_description');
    e2eBudgetIds = rows.map((r) => r.id);
    report.matched.budget_items = rows.length;
  });

  await step('collect:recipe_extras', async () => {
    const rows = await idsByLike(sb, 'catalog_item_recipes', 'name', MARK.recipeExtra, 'name');
    recipeExtraIds = rows.map((r) => r.id);
    report.matched.recipe_extras = rows.length;
  });

  await step('collect:cid_recipes', async () => {
    if (e2eCatalogIds.length === 0) return;
    const out = [];
    const CHUNK = 100;
    for (let i = 0; i < e2eCatalogIds.length; i += CHUNK) {
      const slice = e2eCatalogIds.slice(i, i + CHUNK);
      const { data, error } = await sb.from('catalog_item_recipes').select('id').in('composite_item_id', slice);
      if (error) throw new Error(error.message);
      for (const r of (data ?? [])) out.push(r.id);
    }
    cidRecipeIds = out;
  });

  // 2) price_review_requests vinculadas a test (por recipe_id de [E2E] o extra,
  //    o por price_request_items que apuntan a budget_items de test).
  let requestIds = new Set();
  await step('collect:requests-by-recipe', async () => {
    const recipeIds = Array.from(new Set([...cidRecipeIds, ...recipeExtraIds]));
    if (recipeIds.length === 0) return;
    const CHUNK = 100;
    for (let i = 0; i < recipeIds.length; i += CHUNK) {
      const slice = recipeIds.slice(i, i + CHUNK);
      const { data, error } = await sb.from('price_review_requests').select('id').in('recipe_id', slice);
      if (error) throw new Error(error.message);
      for (const r of (data ?? [])) requestIds.add(r.id);
    }
  });
  await step('collect:requests-by-budget-item', async () => {
    if (e2eBudgetIds.length === 0) return;
    const CHUNK = 100;
    for (let i = 0; i < e2eBudgetIds.length; i += CHUNK) {
      const slice = e2eBudgetIds.slice(i, i + CHUNK);
      const { data, error } = await sb.from('price_request_items').select('request_id').in('budget_item_id', slice);
      if (error) throw new Error(error.message);
      for (const r of (data ?? [])) if (r.request_id) requestIds.add(r.request_id);
    }
  });
  requestIds = Array.from(requestIds);
  report.matched.price_review_requests = requestIds.length;

  // 3) Borrado FK-seguro: hijos → padres.

  // 3a) quote options de test (independientes; marcador propio).
  await step('delete:purchase_quote_options', async () => {
    const { data, error } = await sb.from('purchase_quote_options')
      .select('id').like('supplier_name_snapshot', MARK.quoteOption);
    if (error) throw new Error(error.message);
    const ids = (data ?? []).map((r) => r.id);
    report.matched.purchase_quote_options = ids.length;
    report.deleted.purchase_quote_options = await deleteByIds(sb, 'purchase_quote_options', ids, { dryRun });
  });

  // 3a-ter) Valores de índice de test (mig 068). Marcador propio en `note`:
  //   sólo se barren los que un test escribió; la serie real no lleva ese texto.
  await step('delete:price_index_values', async () => {
    const { data, error } = await sb.from('price_index_values')
      .select('id').like('note', MARK.priceIndexNote);
    if (error) throw new Error(error.message);
    const ids = (data ?? []).map((r) => r.id);
    report.matched.price_index_values = ids.length;
    report.deleted.price_index_values = await deleteByIds(sb, 'price_index_values', ids, { dryRun });
  });

  // 3a-bis) Proyectos [E2E] del flujo Compras B end-to-end. Se barren ANTES de
  //   los budget_items/catalog_items: borrar el proyecto cascadea sus
  //   budget_items (que referencian catalog_items [E2E] con FK RESTRICT), dejando
  //   libres esos catalog_items para 3h. El purchase_case (FK a la revisión es
  //   RESTRICT) se borra primero; su cascade arrastra quote_options/selections/etc.
  await step('delete:e2e_projects', async () => {
    const rows = await idsByLike(sb, 'projects', 'name', MARK.projectName, 'name');
    const projIds = rows.map((r) => r.id);
    report.matched.projects = projIds.length;
    if (projIds.length === 0) { report.deleted.projects = 0; return; }
    if (!dryRun) {
      const CHUNK = 100;
      for (let i = 0; i < projIds.length; i += CHUNK) {
        const slice = projIds.slice(i, i + CHUNK);
        const { error: caseErr } = await sb.from('purchase_cases').delete().in('project_id', slice);
        if (caseErr) throw new Error(`delete purchase_cases (proyectos E2E): ${caseErr.message}`);
      }
    }
    report.deleted.projects = await deleteByIds(sb, 'projects', projIds, { dryRun });
  });

  // 3b) price_request_items de los budget_items de test (por si la FK a request
  //     no cascadea; defensivo). Luego las requests completas.
  await step('delete:price_request_items', async () => {
    if (e2eBudgetIds.length === 0) { report.deleted.price_request_items = 0; return; }
    if (dryRun) {
      let n = 0;
      const CHUNK = 100;
      for (let i = 0; i < e2eBudgetIds.length; i += CHUNK) {
        const slice = e2eBudgetIds.slice(i, i + CHUNK);
        const { count, error } = await sb.from('price_request_items')
          .select('id', { count: 'exact', head: true }).in('budget_item_id', slice);
        if (error) throw new Error(error.message);
        n += count ?? 0;
      }
      report.deleted.price_request_items = n;
      return;
    }
    let n = 0;
    const CHUNK = 100;
    for (let i = 0; i < e2eBudgetIds.length; i += CHUNK) {
      const slice = e2eBudgetIds.slice(i, i + CHUNK);
      const { error } = await sb.from('price_request_items').delete().in('budget_item_id', slice);
      if (error) throw new Error(error.message);
    }
    report.deleted.price_request_items = n; // recuento exacto omitido tras borrar
  });

  // 3c) price_review_requests de test (cascada borra sus request_items restantes).
  await step('delete:price_review_requests', async () => {
    report.deleted.price_review_requests = await deleteByIds(sb, 'price_review_requests', requestIds, { dryRun });
  });

  // 3d) budget_items de test (referencian catalog_items/recetas [E2E]).
  await step('delete:budget_items', async () => {
    report.deleted.budget_items = await deleteByIds(sb, 'budget_items', e2eBudgetIds, { dryRun });
  });

  // 3e) supplier_prices de los catalog_items [E2E] (defensivo; podrían cascadear).
  await step('delete:supplier_prices', async () => {
    if (e2eCatalogIds.length === 0) { report.deleted.supplier_prices = 0; report.matched.supplier_prices = 0; return; }
    const priceIds = [];
    const CHUNK = 100;
    for (let i = 0; i < e2eCatalogIds.length; i += CHUNK) {
      const slice = e2eCatalogIds.slice(i, i + CHUNK);
      const { data, error } = await sb.from('supplier_prices').select('id').in('catalog_item_id', slice);
      if (error) throw new Error(error.message);
      for (const r of (data ?? [])) priceIds.push(r.id);
    }
    report.matched.supplier_prices = priceIds.length;
    report.deleted.supplier_prices = await deleteByIds(sb, 'supplier_prices', priceIds, { dryRun });
  });

  // 3f) recetas extra huérfanas (sobre compuestos REALES; borrado puntual por id).
  await step('delete:recipe_extras', async () => {
    report.deleted.recipe_extras = await deleteByIds(sb, 'catalog_item_recipes', recipeExtraIds, { dryRun });
  });

  // 3g) componentes de las recetas de compuestos [E2E] ANTES de borrar los
  //     catalog_items. catalog_item_components.component_item_id es RESTRICT: un
  //     simple [E2E] usado como componente de otro compuesto [E2E] bloquea su
  //     borrado si el component row sigue vivo. Se limpian SÓLO por recipe_id de
  //     recetas de compuestos [E2E] (datos de test garantizados), nunca tocando
  //     componentes de recetas reales.
  await step('delete:catalog_item_components', async () => {
    if (cidRecipeIds.length === 0) { report.deleted.catalog_item_components = 0; return; }
    const CHUNK = 100;
    if (dryRun) {
      let n = 0;
      for (let i = 0; i < cidRecipeIds.length; i += CHUNK) {
        const slice = cidRecipeIds.slice(i, i + CHUNK);
        const { count, error } = await sb.from('catalog_item_components')
          .select('id', { count: 'exact', head: true }).in('recipe_id', slice);
        if (error) throw new Error(error.message);
        n += count ?? 0;
      }
      report.deleted.catalog_item_components = n;
      return;
    }
    for (let i = 0; i < cidRecipeIds.length; i += CHUNK) {
      const slice = cidRecipeIds.slice(i, i + CHUNK);
      const { error } = await sb.from('catalog_item_components').delete().in('recipe_id', slice);
      if (error) throw new Error(error.message);
    }
    report.deleted.catalog_item_components = 'ok';
  });

  // 3h) catalog_items [E2E] (cascade: recetas + componentes restantes).
  await step('delete:catalog_items', async () => {
    report.deleted.catalog_items = await deleteByIds(sb, 'catalog_items', e2eCatalogIds, { dryRun });
  });

  report.notes.push(
    'purchase_cases / purchase_item_selections: sin marcador de texto — no se barren ' +
    'aquí (el fixture los reusa/limpia por id). Revisar manualmente si se sospechan huérfanos.',
  );

  return report;
}

// ── CLI ────────────────────────────────────────────────────────────────────

function loadEnvFile(p) {
  if (!fs.existsSync(p)) return;
  const raw = fs.readFileSync(p, 'utf8');
  for (const line of raw.split(/\r?\n/)) {
    const t = line.trim();
    if (!t || t.startsWith('#')) continue;
    const eq = t.indexOf('=');
    if (eq < 1) continue;
    const k = t.slice(0, eq).trim();
    let v = t.slice(eq + 1).trim();
    if ((v.startsWith('"') && v.endsWith('"')) || (v.startsWith("'") && v.endsWith("'"))) v = v.slice(1, -1);
    if (process.env[k] === undefined || p.endsWith('.env.test.local')) process.env[k] = v;
  }
}

function buildClientFromEnv() {
  const root = process.cwd();
  loadEnvFile(path.join(root, '.env.local'));
  loadEnvFile(path.join(root, '.env.test.local'));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!url || !key) {
    throw new Error('Falta NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY (.env.local / .env.test.local).');
  }
  return createClient(url, key, { auth: { persistSession: false } });
}

async function main() {
  const dryRun = process.argv.includes('--dry-run');
  const sb = buildClientFromEnv();
  const report = await sweepTestData(sb, { dryRun });
  const tag = dryRun ? '[DRY-RUN — no se borró nada]' : '[BARRIDO APLICADO]';
  console.log(`\n${tag} Limpieza de datos E2E\n`);
  console.log('Matched (registros con marcador de test):');
  for (const [k, v] of Object.entries(report.matched)) console.log(`  · ${k}: ${v}`);
  console.log(dryRun ? '\nSe borrarían:' : '\nBorrados:');
  for (const [k, v] of Object.entries(report.deleted)) console.log(`  · ${k}: ${v}`);
  if (report.notes.length) { console.log('\nNotas:'); for (const n of report.notes) console.log(`  - ${n}`); }
  if (report.errors.length) {
    console.log('\nERRORES:');
    for (const e of report.errors) console.log(`  ! ${e.step}: ${e.message}`);
    process.exitCode = 1;
  }
  console.log('');
}

// Ejecutar sólo si se invoca directamente (no en import desde el teardown).
const invokedDirectly = process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href;
if (invokedDirectly) {
  main().catch((e) => { console.error(e); process.exit(1); });
}

void fileURLToPath; // evita warning de import no usado en algunos linters

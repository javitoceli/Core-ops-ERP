// ─────────────────────────────────────────────────────────────────────────────
// scripts/verify_t1_snapshot_scope.mjs
//
// Test de NO-REGRESIÓN de la Tanda 1 (plan_remediacion_2026-05-31, §11).
//
// Verifica que acotar los budget_items por revisión en approveRevisionForClient
// NO cambia los valores del snapshot comercial. Es SOLO LECTURA: no escribe nada,
// no aprueba revisiones, no toca el snapshot. Recorre TODAS las revisiones y, por
// cada una, computa el conjunto de ítems y los totales (materialsCost / laborCost
// / directCost) con tres estrategias de selección y compara:
//
//   OLD-as-coded : budget_items org-wide SIN paginar (cap 1000 de PostgREST) +
//                  filtro JS  → reproduce el comportamiento real previo (con el bug
//                  de truncado si la org supera 1000 budget_items).
//   OLD-intended : budget_items org-wide CON paginación + filtro JS → lo que el
//                  código previo PRETENDÍA calcular (sin el cap accidental).
//   NEW          : budget_items acotados por tipología de la revisión + fetchAllRows
//                  → la implementación nueva.
//
// Asserts:
//   (1) NEW == OLD-intended (mismo set de ítems y mismos totales) para TODA
//       revisión → prueba que el refactor preserva el cálculo. ESTE es el criterio
//       de no-regresión.
//   (2) Reporta dónde OLD-as-coded != OLD-intended → ahí el código viejo TRUNCABA
//       (el bug que la tanda corrige). Informativo, no falla el test.
//
// Uso:  node scripts/verify_t1_snapshot_scope.mjs
// Sale con código 1 si algún assert (1) falla; 0 si todo OK.
// ─────────────────────────────────────────────────────────────────────────────

import { createClient } from '@supabase/supabase-js';
import * as fs from 'node:fs';
import * as path from 'node:path';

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

function buildClient() {
  const root = process.cwd();
  loadEnvFile(path.join(root, '.env.local'));
  loadEnvFile(path.join(root, '.env.test.local'));
  const url = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
  const key = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';
  if (!url || !key) throw new Error('Falta NEXT_PUBLIC_SUPABASE_URL o SUPABASE_SERVICE_ROLE_KEY (.env.local / .env.test.local).');
  return createClient(url, key, { auth: { persistSession: false } });
}

// Paginación real (réplica de lib/supabaseHelpers.fetchAllRows).
async function fetchAll(queryBuilder, pageSize = 1000) {
  const all = [];
  let off = 0;
  for (;;) {
    const { data, error } = await queryBuilder().range(off, off + pageSize - 1);
    if (error) throw new Error(error.message);
    if (!data || data.length === 0) break;
    all.push(...data);
    if (data.length < pageSize) break;
    off += pageSize;
  }
  return all;
}

const ITEM_COLS = 'id, typology_id, subcategory_key, quantity_base, unit_price, organization_id';

// Réplica EXACTA de la aritmética del loop de approveRevisionForClient.
function computeTotals(items, { lvlMult, typLvl, typMult, costTypeByKey }) {
  let materialsCost = 0, laborCost = 0;
  const kept = new Set();
  for (const it of items) {
    const lvlId = typLvl.get(it.typology_id);
    if (!lvlId) continue;
    if (!lvlMult.has(lvlId)) continue;
    const lm = lvlMult.get(lvlId) ?? 1;
    const tm = typMult.get(it.typology_id) ?? 1;
    const qty = Number(it.quantity_base ?? 0) * tm * lm;
    const price = Number(it.unit_price ?? 0);
    const subtotal = qty * price;
    const cost = it.subcategory_key ? costTypeByKey.get(it.subcategory_key) : null;
    if (cost === 'material') materialsCost += subtotal;
    else if (cost === 'labor') laborCost += subtotal;
    kept.add(it.id);
  }
  const r2 = (x) => Math.round(x * 100) / 100;
  return {
    kept,
    materials: r2(materialsCost),
    labor: r2(laborCost),
    direct: r2(materialsCost + laborCost),
  };
}

function setsEqual(a, b) {
  if (a.size !== b.size) return false;
  for (const x of a) if (!b.has(x)) return false;
  return true;
}

async function main() {
  const sb = buildClient();

  const { data: revisions, error: revErr } = await sb
    .from('budget_revisions')
    .select('id, organization_id, revision_number, project_id')
    .order('id');
  if (revErr) throw new Error(`budget_revisions: ${revErr.message}`);

  let failures = 0;
  let truncationCases = 0;
  console.log(`Revisiones a verificar: ${revisions.length}\n`);

  for (const rev of revisions) {
    const org = rev.organization_id;

    // Estructura de la revisión.
    const [{ data: levels }, { data: sections }] = await Promise.all([
      sb.from('budget_levels').select('id, multiplier').eq('revision_id', rev.id),
      sb.from('budget_revision_compute_sections').select('catalog_category_id, cost_type').eq('revision_id', rev.id),
    ]);

    const lvlMult = new Map();
    for (const l of levels ?? []) lvlMult.set(l.id, parseFloat(String(l.multiplier ?? 1)));
    const levelIds = (levels ?? []).map((l) => l.id);
    const costTypeByKey = new Map();
    for (const s of sections ?? []) costTypeByKey.set(s.catalog_category_id, s.cost_type);

    // Tipologías del org (base OLD) y maps.
    const typsOrg = await fetchAll(() => sb.from('budget_typologies').select('id, level_id, multiplier').eq('organization_id', org));
    const typLvl = new Map();
    const typMult = new Map();
    for (const t of typsOrg) { typLvl.set(t.id, t.level_id); typMult.set(t.id, parseFloat(String(t.multiplier ?? 1))); }

    // OLD-as-coded: org-wide, SIN paginar (cap 1000).
    const { data: itemsCapped, error: capErr } = await sb.from('budget_items').select(ITEM_COLS).eq('organization_id', org);
    if (capErr) throw new Error(`budget_items(capped) org ${org}: ${capErr.message}`);

    // OLD-intended: org-wide, paginado.
    const itemsOrgAll = await fetchAll(() => sb.from('budget_items').select(ITEM_COLS).eq('organization_id', org));

    // NEW: acotado por tipologías de la revisión, paginado.
    const typIds = (levelIds.length ? typsOrg.filter((t) => levelIds.includes(t.level_id)) : []).map((t) => t.id);
    const itemsNew = typIds.length
      ? await fetchAll(() => sb.from('budget_items').select(ITEM_COLS).eq('organization_id', org).in('typology_id', typIds))
      : [];

    const maps = { lvlMult, typLvl, typMult, costTypeByKey };
    const asCoded = computeTotals(itemsCapped ?? [], maps);
    const intended = computeTotals(itemsOrgAll, maps);
    const neu = computeTotals(itemsNew, maps);

    // Assert (1): NEW == OLD-intended.
    const ok =
      setsEqual(neu.kept, intended.kept) &&
      neu.materials === intended.materials &&
      neu.labor === intended.labor &&
      neu.direct === intended.direct;

    // Info: ¿OLD-as-coded truncaba?
    const truncated = !setsEqual(asCoded.kept, intended.kept);
    if (truncated) truncationCases++;

    if (!ok) {
      failures++;
      console.log(`✗ FAIL  rev ${rev.id} (proj ${rev.project_id}, #${rev.revision_number}, org ${org})`);
      console.log(`        NEW      items=${neu.kept.size} mat=${neu.materials} lab=${neu.labor} dir=${neu.direct}`);
      console.log(`        intended items=${intended.kept.size} mat=${intended.materials} lab=${intended.labor} dir=${intended.direct}`);
    } else {
      const flag = truncated ? '  ⚠ OLD truncaba (NEW lo corrige)' : '';
      console.log(`✓ OK    rev ${rev.id} items=${neu.kept.size} dir=${neu.direct}${flag}`);
    }
  }

  console.log(`\n── Resumen ──`);
  console.log(`Revisiones: ${revisions.length}`);
  console.log(`Assert NEW==OLD-intended: ${failures === 0 ? 'TODAS PASAN' : `${failures} FALLAN`}`);
  console.log(`Casos donde el código viejo truncaba (>1000): ${truncationCases}`);
  process.exit(failures === 0 ? 0 : 1);
}

main().catch((e) => { console.error('ERROR:', e.message); process.exit(2); });

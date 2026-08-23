// ── caseFreeze — explosión de compuestos + consolidación + congelado (mig 059) ──
//
// Materializa la PLANILLA DE COMPRAS de un caso al crearlo: recorre los
// budget_items de la revisión aceptada (multiplicadores nivel×tipología
// aplicados, sin Mano de Obra), explota los compuestos recursivamente a sus
// componentes simples (recorrido en memoria sobre 2 fetches bulk por nivel de
// profundidad — sin RPC-por-receta en loop, invariante §11) y consolida por
// identidad (catalog_item + marca + unidad, criterio de la clave de Solicitudes)
// en purchase_case_lines, con trazabilidad de origen en
// purchase_case_line_origins.
//
// La referencia de precio ("cotizado") queda CONGELADA acá (snapshot declarado
// §8): los ítems directos llevan su precio de presupuesto; los componentes
// llevan el mejor precio del catálogo al momento del congelado, elegido con el
// MISMO tiering que _compute_recipe_impl (mig 054): pin de precio > oficial
// vigente (Actualizado/Proyectado, comparable ×coeficiente) > Desactualizado >
// Manual OT > Sugerido. La madurez se congela con su estado REAL (sin
// maquillar); sin precio ⇒ la línea no aporta al total y la brecha es visible.

import type { createServerSupabaseClient } from '@/lib/supabase/server';
import { dbError } from '@/lib/dbError';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { normalizeIdentity } from '@/lib/textSearch';
import { getLiveUsdRate } from '@/lib/usdRateLive';
import { comparableArs } from '@/lib/priceCompare';
import { MATURITY_RANK } from '@/lib/revisionMaturity';
import {
  DEFAULT_PRICE_AGING, agedMaturity, projectedArs, priceAgeDays,
  type PriceAgingConfig,
} from '@/lib/priceAging';
import type { PriceSource } from '@/types';
import type { CaseLineMaturity } from './types';

type Supa = Awaited<ReturnType<typeof createServerSupabaseClient>>;

const MAX_DEPTH = 5;

// ── Tipos internos ──────────────────────────────────────────────────────────

type BudgetItem = {
  id: string; typology_id: string; subcategory_key: string | null;
  family_code: string | null; free_description: string | null;
  brand: string | null; unit_symbol: string | null;
  quantity_base: number; unit_price: number | null; notes: string | null;
  catalog_item_id: string | null; display_order: number;
  supplier_price_id: string | null; recipe_id: string | null;
};

type ComponentRow = {
  id: string; recipe_id: string; component_item_id: string;
  quantity: number; brand_locked: boolean; brand_text: string | null;
  supplier_locked: boolean; supplier_id: string | null;
  selected_supplier_price_id: string | null; selected_recipe_id: string | null;
};

type CatalogItemLite = {
  id: string; designation: string; kind: string;
  unit_id: string | null; category_id: string | null;
};

type RecipeLite = { id: string; composite_item_id: string; is_default: boolean };

type PriceRow = {
  id: string; catalog_item_id: string; supplier_id: string | null;
  brand: string | null; net_price: number | null; currency: string;
  price_date: string | null; usd_rate: number | null; source: PriceSource;
  pack_quantity: number | null; is_min_price: boolean; active: boolean;
};

// Una contribución atómica a una línea (antes de consolidar).
type Occurrence = {
  identityKey: string;
  catalogItemId: string | null;
  designation: string;
  brand: string | null;
  brandLocked: boolean;
  unitSymbol: string | null;
  categoryId: string | null;
  familyCode: string | null;
  qty: number;
  refUnitArs: number | null;
  maturity: CaseLineMaturity;
  refSupplierName: string | null;
  refCurrency: 'ARS' | 'USD' | null;
  refUnitUsd: number | null;
  refUsdRate: number | null;
  refPriceDate: string | null;
  notes: string | null;
  displayOrder: number;
  origin: {
    budgetItemId: string;
    kind: 'direct' | 'component';
    compositeCatalogItemId: string | null;
    compositeDesignation: string | null;
    /** Categoría (id) en la que el compuesto fue computado en OT (mig 077). */
    compositeCategoryId: string | null;
    compositeQty: number | null;
    perUnitQty: number | null;
  };
};

function chunk<T>(arr: T[], size = 150): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < arr.length; i += size) out.push(arr.slice(i, i + size));
  return out;
}

async function fetchIn<T>(
  build: (ids: string[]) => unknown,
  ids: string[],
): Promise<T[]> {
  const rows: T[] = [];
  for (const part of chunk(ids)) {
    const { data } = await fetchAllRows<T>(() => build(part));
    rows.push(...data);
  }
  return rows;
}

// ── Congelado principal ─────────────────────────────────────────────────────

export async function freezeCaseLines(
  supabase: Supa,
  orgId: string,
  caseId: string,
  revisionId: string,
): Promise<{ error?: string; created?: number }> {
  // Idempotente: si el caso ya tiene planilla, no se re-congela.
  const { data: existing } = await supabase
    .from('purchase_case_lines').select('id').eq('case_id', caseId).limit(1);
  if (existing && existing.length > 0) return { created: 0 };

  // 1. Contexto de la revisión: niveles → tipologías → ítems + cost_type.
  const { data: levels } = await supabase
    .from('budget_levels').select('id, multiplier')
    .eq('organization_id', orgId).eq('revision_id', revisionId);
  const levelIds = (levels ?? []).map((l: { id: string }) => l.id);
  const { data: typologies } = levelIds.length
    ? await supabase.from('budget_typologies').select('id, level_id, multiplier')
        .eq('organization_id', orgId).in('level_id', levelIds)
    : { data: [] as { id: string; level_id: string; multiplier: number }[] };
  const lvlMult = new Map((levels ?? []).map((l: { id: string; multiplier: number }) => [l.id, Number(l.multiplier ?? 1)]));
  const typoMult = new Map(
    (typologies ?? []).map((t: { id: string; level_id: string; multiplier: number }) =>
      [t.id, Number(t.multiplier ?? 1) * (lvlMult.get(t.level_id) ?? 1)]),
  );
  const typologyIds = (typologies ?? []).map((t: { id: string }) => t.id);
  if (typologyIds.length === 0) return { created: 0 };

  const items = await fetchIn<BudgetItem>(
    (ids) => supabase.from('budget_items')
      .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, catalog_item_id, display_order, supplier_price_id, recipe_id')
      .eq('organization_id', orgId).in('typology_id', ids),
    typologyIds,
  );

  const { data: sections } = await supabase
    .from('budget_revision_compute_sections')
    .select('catalog_category_id, cost_type').eq('revision_id', revisionId);
  const costType = new Map((sections ?? []).map(
    (s: { catalog_category_id: string; cost_type: string }) => [s.catalog_category_id, s.cost_type]));

  const material = items.filter((it) => {
    const ct = it.subcategory_key ? costType.get(it.subcategory_key) : null;
    return ct !== 'labor';
  });
  if (material.length === 0) return { created: 0 };

  // 2. Cierre transitivo de recetas/componentes (bulk por nivel de profundidad).
  const componentsByRecipe = new Map<string, ComponentRow[]>();
  const recipesByComposite = new Map<string, RecipeLite[]>();
  const recipeById = new Map<string, RecipeLite>();
  const catalogById = new Map<string, CatalogItemLite>();

  async function loadCatalogItems(ids: string[]) {
    const missing = ids.filter((id) => !catalogById.has(id));
    if (missing.length === 0) return;
    const rows = await fetchIn<CatalogItemLite>(
      (part) => supabase.from('catalog_items')
        .select('id, designation, kind, unit_id, category_id')
        .eq('organization_id', orgId).in('id', part),
      missing,
    );
    for (const r of rows) catalogById.set(r.id, r);
  }

  let frontier = Array.from(new Set(material.map((it) => it.recipe_id).filter((x): x is string => !!x)));
  for (let depth = 0; depth <= MAX_DEPTH && frontier.length > 0; depth++) {
    const newRecipes = frontier.filter((id) => !componentsByRecipe.has(id));
    if (newRecipes.length === 0) break;
    const comps = await fetchIn<ComponentRow>(
      (part) => supabase.from('catalog_item_components')
        .select('id, recipe_id, component_item_id, quantity, brand_locked, brand_text, supplier_locked, supplier_id, selected_supplier_price_id, selected_recipe_id')
        .eq('organization_id', orgId).in('recipe_id', part),
      newRecipes,
    );
    for (const id of newRecipes) componentsByRecipe.set(id, []);
    for (const c of comps) componentsByRecipe.get(c.recipe_id)!.push(c);

    const childItemIds = Array.from(new Set(comps.map((c) => c.component_item_id)));
    await loadCatalogItems(childItemIds);
    const compositeChildIds = childItemIds.filter((id) => catalogById.get(id)?.kind === 'composite');
    if (compositeChildIds.length > 0) {
      const recRows = await fetchIn<RecipeLite>(
        (part) => supabase.from('catalog_item_recipes')
          .select('id, composite_item_id, is_default')
          .eq('organization_id', orgId).in('composite_item_id', part),
        compositeChildIds.filter((id) => !recipesByComposite.has(id)),
      );
      for (const r of recRows) {
        recipeById.set(r.id, r);
        if (!recipesByComposite.has(r.composite_item_id)) recipesByComposite.set(r.composite_item_id, []);
        recipesByComposite.get(r.composite_item_id)!.push(r);
      }
    }
    const next: string[] = [];
    for (const c of comps) {
      if (catalogById.get(c.component_item_id)?.kind !== 'composite') continue;
      const chosen = chooseRecipe(c);
      if (chosen && !componentsByRecipe.has(chosen)) next.push(chosen);
    }
    frontier = Array.from(new Set(next));
  }

  function chooseRecipe(c: ComponentRow): string | null {
    if (c.selected_recipe_id) {
      const r = recipeById.get(c.selected_recipe_id);
      if (r && r.composite_item_id === c.component_item_id) return r.id;
    }
    const rs = recipesByComposite.get(c.component_item_id) ?? [];
    return rs.find((r) => r.is_default)?.id ?? null;
  }

  // Ítems de catálogo de los directos (para designación/categoría de fallback).
  await loadCatalogItems(material.map((it) => it.catalog_item_id).filter((x): x is string => !!x));

  // 3. Precios activos de TODOS los catalog items involucrados + config aging + USD vivo.
  type Leaf = { component: ComponentRow; qtyPerRoot: number };
  const leavesByRoot = new Map<string, Leaf[]>();  // budget_item.id → hojas simples
  function walk(recipeId: string, mult: number, seen: string[], acc: Leaf[]) {
    if (seen.includes(recipeId) || seen.length > MAX_DEPTH) return;
    for (const c of componentsByRecipe.get(recipeId) ?? []) {
      const kind = catalogById.get(c.component_item_id)?.kind;
      if (kind === 'composite') {
        const chosen = chooseRecipe(c);
        if (chosen) walk(chosen, mult * Number(c.quantity), [...seen, recipeId], acc);
      } else {
        acc.push({ component: c, qtyPerRoot: mult * Number(c.quantity) });
      }
    }
  }
  for (const it of material) {
    if (!it.recipe_id || !componentsByRecipe.has(it.recipe_id)) continue;
    const acc: Leaf[] = [];
    walk(it.recipe_id, 1, [], acc);
    leavesByRoot.set(it.id, acc);
  }

  const priceItemIds = new Set<string>();
  for (const leaves of leavesByRoot.values()) for (const l of leaves) priceItemIds.add(l.component.component_item_id);
  for (const it of material) if (it.catalog_item_id && !leavesByRoot.has(it.id)) priceItemIds.add(it.catalog_item_id);

  const prices = priceItemIds.size > 0
    ? await fetchIn<PriceRow>(
        (part) => supabase.from('supplier_prices')
          .select('id, catalog_item_id, supplier_id, brand, net_price, currency, price_date, usd_rate, source, pack_quantity, is_min_price, active')
          .eq('organization_id', orgId).eq('active', true)
          .in('catalog_item_id', part),
        Array.from(priceItemIds),
      )
    : [];
  const pricesByItem = new Map<string, PriceRow[]>();
  for (const p of prices) {
    if (!pricesByItem.has(p.catalog_item_id)) pricesByItem.set(p.catalog_item_id, []);
    pricesByItem.get(p.catalog_item_id)!.push(p);
  }

  const supplierIds = Array.from(new Set(prices.map((p) => p.supplier_id).filter((x): x is string => !!x)));
  const supplierName = new Map<string, string>();
  if (supplierIds.length > 0) {
    const rows = await fetchIn<{ id: string; name: string }>(
      (part) => supabase.from('suppliers').select('id, name').eq('organization_id', orgId).in('id', part),
      supplierIds,
    );
    for (const s of rows) supplierName.set(s.id, s.name);
  }

  const { data: agingRow } = await supabase
    .from('org_price_aging_settings')
    .select('t1_days, t2_days, projection_coefficient')
    .eq('organization_id', orgId).maybeSingle();
  const aging: PriceAgingConfig = agingRow
    ? {
        t1Days: Number(agingRow.t1_days),
        t2Days: Number(agingRow.t2_days),
        projectionCoefficient: Number(agingRow.projection_coefficient),
      }
    : DEFAULT_PRICE_AGING;

  const usd = await getLiveUsdRate(supabase, orgId);
  const liveRate = usd.available && usd.rate && usd.rate > 0 ? usd.rate : null;
  const now = new Date();

  // §7 — conversión canónica de comparable (lib/priceCompare, tasa viva 058) +
  // división por pack (unidad BASE, espejo de _compute_recipe_impl). USD sin
  // ninguna tasa → null (excluido de la comparación, regla mig 008).
  function perBaseComparableArs(p: PriceRow): number | null {
    const abs = comparableArs(p, liveRate);
    if (abs == null) return null;
    const pack = Number(p.pack_quantity) > 0 ? Number(p.pack_quantity) : 1;
    return abs / pack;
  }
  function perBaseUsd(p: PriceRow): number | null {
    if (p.currency !== 'USD') return null;
    return Number(p.net_price ?? 0) / (Number(p.pack_quantity) > 0 ? Number(p.pack_quantity) : 1);
  }

  type Ref = {
    unitArs: number; maturity: CaseLineMaturity; supplierName: string | null;
    currency: 'ARS' | 'USD'; unitUsd: number | null; usdRate: number | null; priceDate: string | null;
  };
  // Divergencia DECLARADA vs mig 058: filas legacy `source='proyectado'` acá
  // reciben madurez 'proyectado' (mapeo 1:1 de agedMaturity) y coeficiente
  // (identidad hoy); el SQL las trata como estado sin_precio. Sólo afecta datos
  // legacy (no hay filas con ese source en los datos actuales).
  function refFromPrice(p: PriceRow): Ref | null {
    const raw = perBaseComparableArs(p);
    if (raw == null) return null;
    const m = agedMaturity(p.source, p.price_date ?? undefined, aging, now, p.currency);
    return {
      unitArs: projectedArs(raw, m, aging),
      maturity: m as CaseLineMaturity,
      supplierName: p.supplier_id ? (supplierName.get(p.supplier_id) ?? null) : null,
      currency: p.currency === 'USD' ? 'USD' : 'ARS',
      unitUsd: perBaseUsd(p),
      usdRate: p.currency === 'USD' ? (liveRate ?? p.usd_rate ?? null) : null,
      priceDate: p.price_date ?? null,
    };
  }

  const REF_SOURCES: PriceSource[] = ['oficial', 'manual_ot', 'proyectado', 'sugerido'];
  const threshold = aging.t1Days + aging.t2Days;
  const tier = (p: PriceRow) => {
    if (p.source === 'oficial') {
      const age = p.price_date ? priceAgeDays(p.price_date, now) : 0;
      return age <= threshold ? 1 : 2;
    }
    if (p.source === 'manual_ot') return 3;
    if (p.source === 'sugerido') return 4;
    return 5;
  };
  // Ganador por tiering mig 054: (1) oficial vigente (Actualizado/Proyectado,
  // comparable ×coeficiente), (2) oficial desactualizado, (3) manual_ot,
  // (4) sugerido; dentro del tier menor comparable, luego fecha más nueva.
  function pickTierWinner(candidates: PriceRow[]): PriceRow | null {
    const usable = candidates.filter((p) => perBaseComparableArs(p) != null);
    if (usable.length === 0) return null;
    const comparable = (p: PriceRow) => {
      const m = agedMaturity(p.source, p.price_date ?? undefined, aging, now, p.currency);
      return projectedArs(perBaseComparableArs(p) as number, m, aging);
    };
    usable.sort((a, b) =>
      tier(a) - tier(b) ||
      comparable(a) - comparable(b) ||
      (b.price_date ?? '').localeCompare(a.price_date ?? ''));
    return usable[0];
  }

  // Mejor referencia de un componente: pin vigente (validado con los MISMOS
  // filtros que el fallback, espejo de _compute_recipe_impl) > tiering mig 054.
  function componentRef(c: ComponentRow): Ref | null {
    const all = pricesByItem.get(c.component_item_id) ?? [];
    const brandOk = (p: PriceRow) =>
      !c.brand_locked || !c.brand_text?.trim() ||
      normalizeIdentity(p.brand) === normalizeIdentity(c.brand_text);
    const supplierOk = (p: PriceRow) => !c.supplier_locked || p.supplier_id === c.supplier_id;
    const candidates = all.filter((p) =>
      REF_SOURCES.includes(p.source) && brandOk(p) && supplierOk(p));
    if (c.selected_supplier_price_id) {
      const pin = candidates.find((p) => p.id === c.selected_supplier_price_id);
      if (pin) {
        const r = refFromPrice(pin);
        if (r) return r;
      }
    }
    const winner = pickTierWinner(candidates);
    return winner ? refFromPrice(winner) : null;
  }

  // 4. Ocurrencias (directos + hojas de explosión).
  const occurrences: Occurrence[] = [];

  for (const it of material) {
    const mult = typoMult.get(it.typology_id) ?? 1;
    const appliedQty = Number(it.quantity_base ?? 0) * mult;
    if (appliedQty <= 0) continue;
    const leaves = leavesByRoot.get(it.id);

    if (leaves && leaves.length > 0) {
      // Compuesto → una ocurrencia por hoja simple.
      const compositeCat = it.catalog_item_id ? catalogById.get(it.catalog_item_id) : null;
      const compositeName = it.free_description ?? compositeCat?.designation ?? 'Compuesto';
      for (const leaf of leaves) {
        const ci = catalogById.get(leaf.component.component_item_id);
        if (!ci) continue;
        const brand = leaf.component.brand_locked ? (leaf.component.brand_text?.trim() || null) : null;
        const ref = componentRef(leaf.component);
        occurrences.push({
          identityKey: `cat|${ci.id}|${normalizeIdentity(brand)}`,
          catalogItemId: ci.id,
          designation: ci.designation,
          brand,
          brandLocked: leaf.component.brand_locked && !!brand,
          unitSymbol: null,
          categoryId: ci.category_id,
          familyCode: null,
          qty: appliedQty * leaf.qtyPerRoot,
          refUnitArs: ref ? Math.round(ref.unitArs * 100) / 100 : null,
          maturity: ref?.maturity ?? 'sin_precio',
          refSupplierName: ref?.supplierName ?? null,
          refCurrency: ref?.currency ?? null,
          refUnitUsd: ref?.unitUsd != null ? Math.round(ref.unitUsd * 10000) / 10000 : null,
          refUsdRate: ref?.usdRate ?? null,
          refPriceDate: ref?.priceDate ?? null,
          notes: null,
          displayOrder: 100000 + it.display_order,
          origin: {
            budgetItemId: it.id,
            kind: 'component',
            compositeCatalogItemId: it.catalog_item_id,
            compositeDesignation: compositeName,
            compositeCategoryId: it.subcategory_key,
            compositeQty: appliedQty,
            perUnitQty: leaf.qtyPerRoot,
          },
        });
      }
      continue;
    }

    // Directo (simple o compuesto sin receta usable → se conserva como renglón).
    const unitPrice = it.unit_price != null && Number(it.unit_price) > 0 ? Number(it.unit_price) : null;
    let maturity: CaseLineMaturity = 'sin_precio';
    let refSupplier: string | null = null;
    let refCurrency: 'ARS' | 'USD' | null = null;
    let refUsd: number | null = null;
    let refRate: number | null = null;
    let refDate: string | null = null;
    if (it.catalog_item_id) {
      // Referencia del directo: pin del presupuesto > ganador por competencia
      // canónica (tiering mig 054 — is_min_price es pista, no autoridad §5).
      const all = (pricesByItem.get(it.catalog_item_id) ?? [])
        .filter((p) => REF_SOURCES.includes(p.source));
      const pinned = it.supplier_price_id
        ? all.find((p) => p.id === it.supplier_price_id) ?? null
        : null;
      const refPrice = pinned ?? pickTierWinner(all);
      const r = refPrice ? refFromPrice(refPrice) : null;
      if (r) {
        maturity = r.maturity;
        refSupplier = r.supplierName;
        refCurrency = r.currency;
        refUsd = r.unitUsd != null ? Math.round(r.unitUsd * 10000) / 10000 : null;
        refRate = r.usdRate;
        refDate = r.priceDate;
      } else if (unitPrice != null) {
        // Precedente canónico (resolveMaturity, lib/priceMaturity): un número
        // sin precio-fuente vinculado es Manual OT, no "desactualizado".
        maturity = 'manual_ot';
      }
    } else if (unitPrice != null) {
      maturity = 'manual_ot';
    }
    const identityKey = it.catalog_item_id
      ? `cat|${it.catalog_item_id}|${normalizeIdentity(it.brand)}`
      : (normalizeIdentity(it.free_description)
          ? `man|${it.subcategory_key ?? ''}|${normalizeIdentity(it.free_description)}|${normalizeIdentity(it.unit_symbol)}|${normalizeIdentity(it.brand)}`
          : `unique|${it.id}`);
    occurrences.push({
      identityKey,
      catalogItemId: it.catalog_item_id,
      designation: it.free_description ?? (it.catalog_item_id ? catalogById.get(it.catalog_item_id)?.designation ?? '—' : '—'),
      brand: it.brand?.trim() || null,
      brandLocked: false,
      unitSymbol: it.unit_symbol,
      categoryId: it.subcategory_key,
      familyCode: it.family_code,
      qty: appliedQty,
      refUnitArs: unitPrice,
      maturity: unitPrice == null ? 'sin_precio' : maturity,
      refSupplierName: refSupplier,
      refCurrency,
      refUnitUsd: refUsd,
      refUsdRate: refRate,
      refPriceDate: refDate,
      notes: it.notes?.trim() || null,
      displayOrder: it.display_order,
      origin: {
        budgetItemId: it.id, kind: 'direct',
        compositeCatalogItemId: null, compositeDesignation: null,
        compositeCategoryId: null, compositeQty: null, perUnitQty: null,
      },
    });
  }

  if (occurrences.length === 0) return { created: 0 };

  // Símbolos de unidad de componentes (bulk) + nombres de categoría.
  const unitIds = new Set<string>();
  for (const [, ci] of catalogById) if (ci.unit_id) unitIds.add(ci.unit_id);
  const unitSym = new Map<string, string>();
  if (unitIds.size > 0) {
    const rows = await fetchIn<{ id: string; symbol: string }>(
      (part) => supabase.from('catalog_units').select('id, symbol').eq('organization_id', orgId).in('id', part),
      Array.from(unitIds),
    );
    for (const u of rows) unitSym.set(u.id, u.symbol);
  }
  for (const occ of occurrences) {
    if (occ.unitSymbol == null && occ.catalogItemId) {
      const ci = catalogById.get(occ.catalogItemId);
      occ.unitSymbol = ci?.unit_id ? (unitSym.get(ci.unit_id) ?? null) : null;
    }
  }
  const catIds = Array.from(new Set([
    ...occurrences.map((o) => o.categoryId),
    // Mig 077 — la categoría del COMPUESTO (donde fue computado en OT) también
    // se resuelve a nombre para congelarla en el origen.
    ...occurrences.map((o) => o.origin.compositeCategoryId),
  ].filter((x): x is string => !!x)));
  const catName = new Map<string, string>();
  if (catIds.length > 0) {
    const rows = await fetchIn<{ id: string; name: string }>(
      (part) => supabase.from('catalog_categories').select('id, name').eq('organization_id', orgId).in('id', part),
      catIds,
    );
    for (const c of rows) catName.set(c.id, c.name);
  }

  // 5. Consolidación por identidad → líneas + orígenes.
  const groups = new Map<string, Occurrence[]>();
  for (const o of occurrences) {
    if (!groups.has(o.identityKey)) groups.set(o.identityKey, []);
    groups.get(o.identityKey)!.push(o);
  }

  const lineRows: Record<string, unknown>[] = [];
  const originRows: Record<string, unknown>[] = [];
  const lineIdByBudgetItem = new Map<string, string>(); // sólo directos (backfill legacy)

  for (const group of groups.values()) {
    const lineId = crypto.randomUUID();
    const qtyTotal = group.reduce((s, o) => s + o.qty, 0);
    const priced = group.filter((o) => o.refUnitArs != null);
    const fullyPriced = priced.length === group.length;
    const refTotal = priced.reduce((s, o) => s + o.qty * (o.refUnitArs as number), 0);
    const refUnit = fullyPriced && qtyTotal > 0 ? Math.round((refTotal / qtyTotal) * 100) / 100 : null;
    const worst = group.reduce<CaseLineMaturity>(
      (w, o) => (MATURITY_RANK[o.maturity] > MATURITY_RANK[w] ? o.maturity : w), 'oficial');
    const maturity: CaseLineMaturity = fullyPriced ? worst : 'sin_precio';
    // Metadata de display: la ocurrencia DIRECTA de mayor cantidad manda; si no
    // hay directas, la de mayor cantidad.
    const dominant = [...group].sort((a, b) =>
      (a.origin.kind === 'direct' ? 0 : 1) - (b.origin.kind === 'direct' ? 0 : 1) || b.qty - a.qty)[0];
    const noteList = Array.from(new Set(group.map((o) => o.notes).filter(Boolean))) as string[];

    lineRows.push({
      id: lineId,
      organization_id: orgId,
      case_id: caseId,
      catalog_item_id: dominant.catalogItemId,
      designation: dominant.designation,
      family_code: dominant.familyCode,
      category_id: dominant.categoryId,
      category_name: dominant.categoryId ? (catName.get(dominant.categoryId) ?? null) : null,
      unit_symbol: dominant.unitSymbol,
      brand: dominant.brand,
      // Marca exigida si CUALQUIER origen de la línea la exige (mig 060).
      brand_locked: group.some((o) => o.brandLocked),
      qty_total: Math.round(qtyTotal * 10000) / 10000,
      ref_unit_price_ars: refUnit,
      ref_maturity: maturity,
      ref_supplier_name: dominant.refSupplierName,
      ref_currency: dominant.refCurrency,
      ref_unit_price_usd: dominant.refUnitUsd,
      ref_usd_rate: dominant.refUsdRate,
      ref_price_date: dominant.refPriceDate,
      is_component: group.some((o) => o.origin.kind === 'component'),
      display_order: Math.min(...group.map((o) => o.displayOrder)),
      notes: noteList.length > 0 ? noteList.join(' · ') : null,
    });
    for (const o of group) {
      originRows.push({
        organization_id: orgId,
        case_id: caseId,
        line_id: lineId,
        budget_item_id: o.origin.budgetItemId,
        origin_kind: o.origin.kind,
        composite_catalog_item_id: o.origin.compositeCatalogItemId,
        composite_designation: o.origin.compositeDesignation,
        composite_category_name: o.origin.compositeCategoryId
          ? (catName.get(o.origin.compositeCategoryId) ?? null)
          : null,
        composite_qty: o.origin.compositeQty,
        per_unit_qty: o.origin.perUnitQty,
        qty: Math.round(o.qty * 10000) / 10000,
        ref_unit_price_ars: o.refUnitArs,
      });
      if (o.origin.kind === 'direct' && !lineIdByBudgetItem.has(o.origin.budgetItemId)) {
        lineIdByBudgetItem.set(o.origin.budgetItemId, lineId);
      }
    }
  }

  const { error: lineErr } = await supabase.from('purchase_case_lines').insert(lineRows);
  if (lineErr) return dbError('No se pudieron guardar las líneas de la planilla', lineErr);
  const { error: origErr } = await supabase.from('purchase_case_line_origins').insert(originRows);
  if (origErr) return dbError('No se pudo guardar el origen de las líneas', origErr);

  // 5-bis (ELIMINADO — reestructura B.2): el congelado ya NO crea un "Tramo 1"
  // automático por el total de cada línea. La bolsa nace sin asignar; el tramo
  // se crea recién cuando el usuario asigna cantidad en la pestaña Solicitud.

  // 6. Backfill legacy (opciones/selecciones/aprobados pre-059 keyed por
  // budget_item): sólo la instancia primaria de cada línea directa, para no
  // chocar el unique (case, line, slot) con duplicados de siblings V1.3.
  // Guard barato primero: en casos nuevos no hay filas legacy y no se ejecuta
  // ningún update (§2 — procesamiento acotado a lo afectado).
  const LEGACY_TABLES = ['purchase_quote_options', 'purchase_item_selections', 'purchase_approved_items'] as const;
  const legacyIds = new Set<string>();
  for (const table of LEGACY_TABLES) {
    const { data } = await supabase.from(table)
      .select('budget_item_id')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .is('line_id', null).not('budget_item_id', 'is', null);
    for (const r of (data ?? []) as { budget_item_id: string }[]) legacyIds.add(r.budget_item_id);
  }
  if (legacyIds.size > 0) {
    // mig 069 — el re-key legacy va hasta el TRAMO: la UI y las reglas filtran
    // por segment_id, así que dejarlas sólo con line_id las volvería invisibles.
    const { data: seg1 } = await supabase
      .from('purchase_case_line_segments')
      .select('id, line_id')
      .eq('organization_id', orgId).eq('case_id', caseId).eq('seq', 1);
    const segIdByLine = new Map(
      ((seg1 ?? []) as { id: string; line_id: string }[]).map((s) => [s.line_id, s.id]),
    );
    const usedLines = new Set<string>();
    for (const [budgetItemId, lineId] of lineIdByBudgetItem) {
      if (!legacyIds.has(budgetItemId) || usedLines.has(lineId)) continue;
      usedLines.add(lineId);
      const segmentId = segIdByLine.get(lineId) ?? null;
      for (const table of LEGACY_TABLES) {
        const patch: Record<string, string | null> = { line_id: lineId };
        // purchase_approved_items no participa del re-key a tramo: su tramo lo
        // fija approveOrder al congelar (acá sólo se recupera la identidad).
        if (segmentId && table !== 'purchase_approved_items') patch.segment_id = segmentId;
        await supabase.from(table)
          .update(patch)
          .eq('organization_id', orgId).eq('case_id', caseId)
          .eq('budget_item_id', budgetItemId).is('line_id', null);
      }
    }
  }

  return { created: lineRows.length };
}

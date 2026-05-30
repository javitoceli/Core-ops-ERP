// ── lib/priceMaturity.ts ──────────────────────────────────────────────────
// Helpers para calcular la madurez de precios de una colección de items y
// armar el detalle por ítem (con impacto económico aplicado por
// multiplicadores de tipología y nivel) que consume el panel "Análisis de
// revisión" de Oficina Técnica.
//
// Niveles de madurez (de más a menos confiable):
//   · oficial    → cargado/validado por Compras (supplier_price.source='oficial').
//   · proyectado → oficial viejo + factor (no implementado en V1).
//   · manual_ot  → cargado por OT (supplier_price.source='manual_ot') sin validar.
//   · sugerido   → referencial web/manual (no implementado en V1).
//   · sin_precio → unit_price null o 0.

import type { PriceSource } from '@/types';

export type PriceMaturity = PriceSource | 'sin_precio';

export type MaturityBucket = {
  count: number;     // cantidad de items en este bucket
  weight: number;    // peso económico ARS — Σ qty * unit_price * tipMult * lvlMult
};

export type MaturityBreakdown = {
  oficial:    MaturityBucket;
  proyectado: MaturityBucket;
  manual_ot:  MaturityBucket;
  sugerido:   MaturityBucket;
  sin_precio: MaturityBucket;
  totalCount:  number;
  totalWeight: number;
};

/** Etiqueta humana corta para cada bucket.
 *  Fase 2.F (B4) — capa visual unificada: 'oficial' se muestra como "Actualizado"
 *  (igual que los simples), no "Oficial". La jerga interna (oficial/manual_ot/…)
 *  no cambia; sólo el string visible. */
export const MATURITY_LABEL: Record<PriceMaturity, string> = {
  oficial:    'Actualizado',
  proyectado: 'Proyectado',
  manual_ot:  'Manual OT',
  sugerido:   'Sugerido',
  sin_precio: 'Sin precio',
};

/** Semántica de tono visual única para toda la app. */
export type MaturityTone = 'good' | 'warn' | 'bad' | 'info';

/** Color/estado visual sugerido para UI (verde/amarillo/rojo según riesgo). */
export const MATURITY_TONE: Record<PriceMaturity, MaturityTone> = {
  oficial:    'good',
  proyectado: 'info',
  manual_ot:  'warn',
  sugerido:   'warn',
  sin_precio: 'bad',
};

/** §5 — "Incompleto": un COMPUESTO está incompleto SÓLO si tiene MEZCLA: algunos
 *  componentes con precio y otros sin precio. Si TODOS sus componentes están sin
 *  precio → "Sin precio". Si TODOS tienen precio → su madurez (peor estado). No es
 *  un bucket de madurez propio: es la cara visible de un compuesto parcial. */
export const INCOMPLETE_LABEL = 'Incompleto';
/** Tono de "Incompleto": warn (ámbar) — necesita atención, no es un error rojo
 *  ni un estado neutro. */
export const INCOMPLETE_TONE: MaturityTone = 'warn';

/** Etiqueta visible de un ítem SIMPLE según su madurez. Para COMPUESTOS usar
 *  compositeLabel (necesita saber si hay mezcla). */
export function maturityLabel(m: PriceMaturity): string {
  return MATURITY_LABEL[m];
}
/** Tono visible de un ítem SIMPLE según su madurez. */
export function maturityTone(m: PriceMaturity): MaturityTone {
  return MATURITY_TONE[m];
}

/** Etiqueta de un COMPUESTO según el catálogo canónico (§5).
 *  @param worst      peor estado entre sus componentes (sin_precio si falta ≥1).
 *  @param anyPriced  ¿algún componente tiene precio? (estado != sin_precio).
 *  worst != sin_precio → todos con precio → su madurez. worst == sin_precio:
 *  con anyPriced → MEZCLA → "Incompleto"; sin anyPriced → todos sin precio →
 *  "Sin precio". */
export function compositeLabel(worst: PriceMaturity, anyPriced: boolean): string {
  if (worst === 'sin_precio') return anyPriced ? INCOMPLETE_LABEL : MATURITY_LABEL.sin_precio;
  return MATURITY_LABEL[worst];
}
/** Tono de un COMPUESTO (misma regla que compositeLabel). */
export function compositeTone(worst: PriceMaturity, anyPriced: boolean): MaturityTone {
  if (worst === 'sin_precio') return anyPriced ? INCOMPLETE_TONE : MATURITY_TONE.sin_precio;
  return MATURITY_TONE[worst];
}

// ── Tono → clases Tailwind (capa visual única) ────────────────────────────────
// Antes duplicado en RevisionAnalysisPanel (TONE_BG/TONE_TEXT/TONE_BADGE) y en
// Compras A (MAT_STYLE/STATUS_STYLE/NODE_STATE_STYLE). Fuente única acá.
/** Relleno sólido (dot indicador, barra de proporción). */
export const TONE_DOT_CLASS: Record<MaturityTone, string> = {
  good: 'bg-emerald-500', warn: 'bg-amber-500', bad: 'bg-red-500', info: 'bg-sky-500',
};
/** Texto coloreado (sin fondo). */
export const TONE_TEXT_CLASS: Record<MaturityTone, string> = {
  good: 'text-emerald-700', warn: 'text-amber-700', bad: 'text-red-700', info: 'text-sky-700',
};
/** Badge: texto + fondo claro + borde. */
export const TONE_BADGE_CLASS: Record<MaturityTone, string> = {
  good: 'bg-emerald-50 text-emerald-700 border-emerald-200',
  warn: 'bg-amber-50 text-amber-700 border-amber-200',
  bad:  'bg-red-50 text-red-700 border-red-200',
  info: 'bg-sky-50 text-sky-700 border-sky-200',
};

// ── Tipos de input flexibles ────────────────────────────────────────────────

/** Item enriquecido con info de origen del precio referencial. */
export type PricedItem = {
  quantity_base: number;
  unit_price: number | null;
  /**
   * Origen del precio. undefined o null:
   *   · si hay unit_price, lo tratamos como manual_ot (cargado a mano).
   *   · si no hay precio, sin_precio.
   */
  price_source?: PriceSource | null;
};

/** Resuelve el bucket de un item — sin_precio si no hay unit_price utilizable. */
export function resolveMaturity(it: PricedItem): PriceMaturity {
  if (it.unit_price == null || it.unit_price <= 0) return 'sin_precio';
  if (it.price_source) return it.price_source;
  // unit_price > 0 sin source vinculado → cargado a mano por OT (no validado)
  return 'manual_ot';
}

function emptyBucket(): MaturityBucket {
  return { count: 0, weight: 0 };
}

function emptyBreakdown(): MaturityBreakdown {
  return {
    oficial:    emptyBucket(),
    proyectado: emptyBucket(),
    manual_ot:  emptyBucket(),
    sugerido:   emptyBucket(),
    sin_precio: emptyBucket(),
    totalCount:  0,
    totalWeight: 0,
  };
}

/** Calcula breakdown plano sobre una colección de items (sin multiplicadores). */
export function computeMaturity(items: PricedItem[]): MaturityBreakdown {
  const acc = emptyBreakdown();
  for (const it of items) {
    const bucket = resolveMaturity(it);
    const weight = it.unit_price != null && it.unit_price > 0
      ? it.quantity_base * it.unit_price
      : 0;
    acc[bucket].count += 1;
    acc[bucket].weight += weight;
    acc.totalCount += 1;
    acc.totalWeight += weight;
  }
  return acc;
}

// ── Análisis de revisión completo ───────────────────────────────────────────
// Toma items de OT + estructura de niveles/tipologías + lookup de bestPrices
// (oficial/manual_ot resueltos en page.tsx) y devuelve filas analizables con
// impacto aplicado.

export type AnalysisItem = {
  id: string;                  // budget_items.id (estable, sirve de key)
  catalog_item_id: string | null;
  budget_item_id: string;
  typology_id: string;
  designation: string;
  category_id: string | null;
  category_name: string | null;
  family_code: string | null;
  unit_symbol: string | null;
  brand: string | null;
  unit_price: number | null;
  quantity_base: number;
  // Fase 2.D.3 — pin de receta (mig 035). Si está set, el item es compuesto:
  //   su madurez se deriva de los componentes (PEOR estado). Fase 2.D.4: puede
  //   ser manual_ot cuando _compute_recipe_impl cayó a ese fallback.
  recipe_id: string | null;
  is_composite: boolean;
  // §5 — para compuestos: ¿algún componente tiene precio? Con is_composite +
  // source distingue "Incompleto" (mezcla) de "Sin precio" (todos sin precio).
  composite_any_priced: boolean;
  // Fuente del precio resuelta a nivel revisión:
  //   · compuesto (recipe_id) → derivada de los componentes (recipeMaturityById).
  //   · si el item tiene catalog_item_id Y existe bestPrices → su source.
  //   · si no, manual_ot si hay unit_price > 0, sin_precio si no.
  source: PriceMaturity;
  // Impacto económico aplicado: qty * price * typMult * lvlMult.
  impactArs: number;
  // Sólo informativo: total sin multiplicadores
  baseArs: number;
  // V1.2 — origen si el ítem es variante derivada de un oficial modificado.
  derived_from_catalog_item_id: string | null;
  derived_from_supplier_price_id: string | null;
};

/** Lookups que el caller arma desde page.tsx (ya tipados, sin acoplarse a
 *  shapes Supabase específicos). */
export type AnalysisCatalogLookup = {
  /** category_id → name (ya filtrado por org). */
  categoriesById: Record<string, string>;
  /** family_id → name. Mig 031 reemplazó code por name como identificador
   *  de familia. La salida AnalysisItem.family_code conserva el nombre del
   *  campo (mismo que budget_items.family_code) y guarda el name para items
   *  vinculados al catálogo, o el texto manual para items libres. */
  familyNameById: Record<string, string>;
  /** unit_id → symbol. */
  unitSymbolById: Record<string, string>;
  /** catalog_item_id → { category_id, family_id, unit_id }. */
  catalogItemsById: Record<string, {
    category_id: string | null;
    family_id: string | null;
    unit_id: string | null;
  }>;
  /** catalog_item_id → fuente de precio confiable resuelta. */
  bestPriceSourceById: Record<string, PriceSource>;
  /**
   * V1.2.3 — supplier_price_id → source. Necesario para resolver correctamente
   * derivadas pinneadas a oficial via cascada (catalog_item_id=null pero
   * supplier_price_id apunta a un oficial). Sin este lookup, esas filas
   * caen erróneamente a 'manual_ot' aunque tengan precio oficial pinneado.
   */
  supplierPriceSourceById?: Record<string, PriceSource>;
  /**
   * Fase 2.D.3 / 2.D.4 — recipe_id → madurez derivada del compuesto. La calcula
   * el caller desde recipePricesById (componentes resueltos, en vivo o snapshot)
   * como el PEOR estado entre sus componentes, con jerarquía
   *   oficial > manual_ot > proyectado > sugerido > sin_precio.
   * Esto hace que la madurez visual coincida con lo que _compute_recipe_impl
   * (mig 035) usó para el precio: si el cálculo cayó a manual_ot como fallback
   * (no había oficial vigente), el compuesto se muestra 'manual_ot' (no se
   * fuerza a sin_precio).
   */
  recipeMaturityById?: Record<string, PriceMaturity>;
  /** §5 — recipe_id → ¿algún componente del compuesto tiene precio? Permite
   *  distinguir "Incompleto" (mezcla) de "Sin precio" (todos sin precio) sin
   *  perder el peor estado (recipeMaturityById) que alimenta el breakdown. */
  recipeAnyPricedById?: Record<string, boolean>;
};

export type AnalysisInputItem = {
  id: string;
  typology_id: string;
  catalog_item_id?: string | null;
  /** Fase 2.D.3 — pin de receta; si está set el item es compuesto. */
  recipe_id?: string | null;
  free_description: string | null;
  family_code: string | null;
  brand: string | null;
  unit_symbol: string | null;
  unit_price: number | null;
  quantity_base: number;
  notes: string | null;
  derived_from_catalog_item_id?: string | null;
  derived_from_supplier_price_id?: string | null;
  /** V1.2.3 — supplier_price actualmente pinneado al budget_item. */
  supplier_price_id?: string | null;
};

export type TypologyMultiplierMap = Record<string, { typMult: number; lvlMult: number }>;

export function buildAnalysisRows(
  items: AnalysisInputItem[],
  multipliers: TypologyMultiplierMap,
  lookup: AnalysisCatalogLookup,
): AnalysisItem[] {
  const out: AnalysisItem[] = [];
  for (const it of items) {
    const m = multipliers[it.typology_id] ?? { typMult: 1, lvlMult: 1 };
    const cId = it.catalog_item_id ?? null;
    // V2.4 — derivados (catalog_item_id=null + derived_from_catalog_item_id set)
    // resuelven categoría/familia desde el ORIGINAL para no caer en "Sin categoría".
    const derivedCId = it.derived_from_catalog_item_id ?? null;
    const effectiveCId = cId ?? derivedCId;
    const cat = effectiveCId ? lookup.catalogItemsById[effectiveCId] : null;
    const categoryId = cat?.category_id ?? null;
    const categoryName = categoryId ? (lookup.categoriesById[categoryId] ?? null) : null;
    // family_code: para items vinculados al catálogo, usamos el name de la
    // familia (mig 031: ya no hay code). Para items libres/manuales, el texto
    // que OT cargó en budget_items.family_code.
    const familyCode = cat?.family_id ? (lookup.familyNameById[cat.family_id] ?? null) : it.family_code;
    // V2.6 — unidad/formato del budget_item siempre tiene prioridad sobre la
    // unidad base del catalog_item. Antes (V2.4) los ítems linkeados al
    // catálogo se mostraban con la unidad base aunque OT hubiera elegido un
    // formato (rollo100/bobina5000), generando una línea "fantasma" en m.
    // Sólo caemos a la unidad base del catálogo cuando it.unit_symbol está
    // vacío (legacy / nunca seteado).
    const unitSymbol = it.unit_symbol
      ?? (cat?.unit_id ? (lookup.unitSymbolById[cat.unit_id] ?? null) : null);
    const baseArs    = it.unit_price != null && it.unit_price > 0 ? it.quantity_base * it.unit_price : 0;
    const impactArs  = baseArs * m.typMult * m.lvlMult;

    // Fase 2.D.3 / 2.D.4 — un item con recipe_id es compuesto: su madurez se
    // deriva de los componentes (recipeMaturityById = PEOR estado). Puede ser
    // 'manual_ot' si el cálculo de la receta cayó a ese fallback (mig 035), de
    // modo que la madurez visual coincide con el precio efectivo del compuesto.
    const isComposite = !!it.recipe_id;

    let source: PriceMaturity;
    if (isComposite) {
      const derived = it.recipe_id ? (lookup.recipeMaturityById?.[it.recipe_id] ?? null) : null;
      // Sin lookup de receta (edge): no podemos conocer el estado real de los
      // componentes; caemos a precio>0 → proyectado, si no sin_precio.
      source = derived ?? ((it.unit_price != null && it.unit_price > 0) ? 'proyectado' : 'sin_precio');
    } else if (it.unit_price == null || it.unit_price <= 0) {
      source = 'sin_precio';
    } else if (cId && lookup.bestPriceSourceById[cId]) {
      source = lookup.bestPriceSourceById[cId];
    } else if (it.supplier_price_id && lookup.supplierPriceSourceById?.[it.supplier_price_id]) {
      // V1.2.3 — derivada pinneada vía cascada: supplier_price_id apunta a
      // un oficial (u otro source). Tomamos esa fuente como autoritaria
      // aunque catalog_item_id sea null por derivación.
      source = lookup.supplierPriceSourceById[it.supplier_price_id];
    } else {
      // Hay precio pero no link a catálogo y sin pin reconocido → manual.
      source = 'manual_ot';
    }

    // §5 — ¿el compuesto tiene algún componente con precio? (mezcla vs todos sin
    // precio). Sin lookup de receta lo aproximamos: source != sin_precio ⇒ hay
    // precio. Sólo informa el display; no afecta el breakdown (que usa source).
    const compositeAnyPriced = isComposite
      ? (it.recipe_id != null
          ? (lookup.recipeAnyPricedById?.[it.recipe_id] ?? source !== 'sin_precio')
          : source !== 'sin_precio')
      : false;

    out.push({
      id: it.id,
      catalog_item_id: cId,
      budget_item_id: it.id,
      typology_id: it.typology_id,
      designation: it.free_description ?? '—',
      category_id: categoryId,
      category_name: categoryName,
      family_code: familyCode,
      unit_symbol: unitSymbol,
      brand: it.brand,
      unit_price: it.unit_price,
      quantity_base: it.quantity_base,
      recipe_id: it.recipe_id ?? null,
      is_composite: isComposite,
      composite_any_priced: compositeAnyPriced,
      source,
      impactArs,
      baseArs,
      derived_from_catalog_item_id: it.derived_from_catalog_item_id ?? null,
      derived_from_supplier_price_id: it.derived_from_supplier_price_id ?? null,
    });
  }
  return out;
}

/** Breakdown ponderado por impacto aplicado (con multiplicadores). */
export function summarizeAnalysis(rows: AnalysisItem[]): MaturityBreakdown {
  const acc = emptyBreakdown();
  for (const r of rows) {
    acc[r.source].count += 1;
    acc[r.source].weight += r.impactArs;
    acc.totalCount += 1;
    acc.totalWeight += r.impactArs;
  }
  return acc;
}

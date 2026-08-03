// ── lib/priceMaturity.ts ──────────────────────────────────────────────────
// Helpers para calcular la madurez de precios de una colección de items y
// armar el detalle por ítem (con impacto económico aplicado por
// multiplicadores de tipología y nivel) que consume el panel "Análisis de
// revisión" de Oficina Técnica.
//
// Niveles de madurez (de más a menos confiable). Un precio OFICIAL envejece por
// el reloj (caducidad parametrizable T1/T2, ver lib/priceAging):
//   · oficial (Actualizado) → cargado/validado por Compras y reciente (edad ≤ T1).
//                             COMPITE por menor precio.
//   · proyectado → oficial añejado (T1 < edad ≤ T1+T2): se ajusta por un
//                  coeficiente monótono (sólo sube). COMPITE por menor precio.
//   · desactualizado → oficial viejo (edad > T1+T2): precio de riesgo. Se MUESTRA
//                      como referencia pero NO compite por menor precio.
//   · manual_ot  → cargado por OT (supplier_price.source='manual_ot') sin validar. NO compite.
//   · sugerido   → referencial web/manual (no implementado en V1). NO compite.
//   · sin_precio → unit_price null o 0.
// Regla de competencia (reemplaza el oficial-first): compiten SÓLO Actualizado
// (oficial) + Proyectado; gana el menor. El resto no compite. Fuente única de la
// derivación por antigüedad + coeficiente: lib/priceAging.

import type { PriceSource } from '@/types';

// 'desactualizado' es una madurez DERIVADA (oficial viejo), no un PriceSource
// almacenado: vive sólo en la capa de madurez, nunca en supplier_prices.source.
export type PriceMaturity = PriceSource | 'sin_precio' | 'desactualizado';

export type MaturityBucket = {
  count: number;     // cantidad de items en este bucket
  weight: number;    // peso económico ARS — Σ qty * unit_price * tipMult * lvlMult
};

export type MaturityBreakdown = {
  oficial:        MaturityBucket;
  proyectado:     MaturityBucket;
  manual_ot:      MaturityBucket;
  desactualizado: MaturityBucket;
  sugerido:       MaturityBucket;
  sin_precio:     MaturityBucket;
  totalCount:  number;
  totalWeight: number;
};

/** Etiqueta humana corta para cada bucket.
 *  Fase 2.F (B4) — capa visual unificada: 'oficial' se muestra como "Actualizado"
 *  (igual que los simples), no "Oficial". La jerga interna (oficial/manual_ot/…)
 *  no cambia; sólo el string visible. */
export const MATURITY_LABEL: Record<PriceMaturity, string> = {
  oficial:        'Actualizado',
  proyectado:     'Proyectado',
  manual_ot:      'Manual OT',
  desactualizado: 'Desactualizado',
  sugerido:       'Sugerido',
  sin_precio:     'Sin precio',
};

/** Semántica de tono visual única para toda la app. */
export type MaturityTone = 'good' | 'warn' | 'bad' | 'info' | 'manual' | 'incomplete';

/** Color/estado visual sugerido para UI. Convención (maqueta definitiva, §5):
 *  Actualizado = verde (good, compite) · Proyectado = ámbar (warn, compite) ·
 *  Manual OT = violeta (manual) · Desactualizado = rojo (bad, riesgo, no compite) ·
 *  Sin precio = gris/neutro (info, ausencia — NO rojo, para distinguirlo de
 *  Desactualizado de un vistazo). */
export const MATURITY_TONE: Record<PriceMaturity, MaturityTone> = {
  oficial:        'good',
  proyectado:     'warn',
  manual_ot:      'manual',
  desactualizado: 'bad',
  sugerido:       'warn',
  sin_precio:     'info',
};

/** §5 — "Incompleto": estado de un COMPUESTO con madurez heterogénea. No es un
 *  bucket de madurez propio: es la cara visible de un compuesto que no es ni
 *  "todo Actualizado" ni "todo Sin precio". */
export const INCOMPLETE_LABEL = 'Incompleto';
/** Tono de "Incompleto": azul informativo (--info) — convención del rediseño de
 *  los paneles Análisis/Resumen de OT, aplicada en toda la app (§5: un mismo
 *  estado = misma señal visual). Antes era warn (ámbar). */
export const INCOMPLETE_TONE: MaturityTone = 'incomplete';

/** Etiqueta visible de un ítem SIMPLE según su madurez. Para COMPUESTOS usar
 *  compositeLabel (3 estados, ver compositeState). */
export function maturityLabel(m: PriceMaturity): string {
  return MATURITY_LABEL[m];
}
/** Tono visible de un ítem SIMPLE según su madurez. */
export function maturityTone(m: PriceMaturity): MaturityTone {
  return MATURITY_TONE[m];
}

/** §5 — madurez CANÓNICA de un COMPUESTO: SÓLO 3 estados, según los estados de
 *  TODOS sus componentes (recursivo en anidados):
 *   · 'actualizado' → TODOS los componentes están Actualizado (oficial VIVO,
 *      con aging aplicado). Espejo del ítem vivo: si un componente pasa a
 *      Proyectado por antigüedad, el compuesto DEJA de decir Actualizado.
 *      (Corrección 2026-08: antes un todo-Actualizado/Proyectado se rotulaba
 *      Actualizado porque ambos compiten; que un precio compita no significa
 *      que esté al día — el compuesto no puede verse más fresco que sus
 *      componentes.)
 *   · 'sin_precio'  → TODOS los componentes están Sin precio.
 *   · 'incompleto'  → CUALQUIER OTRO CASO (toda mezcla; incluye "algún
 *      componente Proyectado/Desactualizado/Manual OT/Sugerido"). La única
 *      forma de NO ser incompleto es la homogeneidad: todos Actualizados, o
 *      todos sin precio. */
export type CompositeState = 'actualizado' | 'incompleto' | 'sin_precio';
/** Decide el estado de un compuesto a partir de la madurez de sus componentes
 *  (hojas, ya resueltas recursivamente). Sin componentes → 'sin_precio'. */
export function compositeState(componentMaturities: PriceMaturity[]): CompositeState {
  if (componentMaturities.length === 0) return 'sin_precio';
  if (componentMaturities.every((m) => m === 'oficial')) return 'actualizado';
  if (componentMaturities.every((m) => m === 'sin_precio')) return 'sin_precio';
  return 'incompleto';
}
/** Etiqueta visible de un COMPUESTO según su estado de 3 valores. */
export function compositeLabel(s: CompositeState): string {
  if (s === 'incompleto') return INCOMPLETE_LABEL;
  return s === 'actualizado' ? MATURITY_LABEL.oficial : MATURITY_LABEL.sin_precio;
}
/** Tono visible de un COMPUESTO según su estado de 3 valores. */
export function compositeTone(s: CompositeState): MaturityTone {
  if (s === 'incompleto') return INCOMPLETE_TONE;
  return s === 'actualizado' ? MATURITY_TONE.oficial : MATURITY_TONE.sin_precio;
}

// ── Tono → clases Tailwind (capa visual única, por tokens) ────────────────────
// Antes duplicado en PriceRequestPanel (TONE_BG/TONE_TEXT/TONE_BADGE) y en
// Compras A (MAT_STYLE/STATUS_STYLE/NODE_STATE_STYLE). Fuente única acá.
// Tokens por rol (Design System): good = acento de marca ("al día"); warn = ámbar
// (atención); bad = negativo (sin precio/error); info = neutro muted (proyectado,
// referencia de baja prominencia); incomplete = azul informativo --info
// (compuesto heterogéneo — rediseño Análisis/Resumen).
/** Relleno sólido (dot indicador, barra de proporción). */
export const TONE_DOT_CLASS: Record<MaturityTone, string> = {
  good: 'bg-accent', warn: 'bg-warn', bad: 'bg-neg', info: 'bg-muted', manual: 'bg-info-violet',
  incomplete: 'bg-info',
};
/** Texto coloreado (sin fondo). */
export const TONE_TEXT_CLASS: Record<MaturityTone, string> = {
  good: 'text-accent-ink', warn: 'text-warn', bad: 'text-neg', info: 'text-muted', manual: 'text-info-violet',
  incomplete: 'text-info',
};
/** Badge: texto + fondo suave + borde. */
export const TONE_BADGE_CLASS: Record<MaturityTone, string> = {
  good: 'bg-accent-soft text-accent-ink border-transparent',
  warn: 'bg-warn-soft text-warn border-transparent',
  bad:  'bg-neg-soft text-neg border-transparent',
  info: 'bg-surface-2 text-muted border-line-2',
  manual: 'bg-info-violet-soft text-info-violet border-transparent',
  incomplete: 'bg-info-soft text-info border-transparent',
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
    oficial:        emptyBucket(),
    proyectado:     emptyBucket(),
    manual_ot:      emptyBucket(),
    desactualizado: emptyBucket(),
    sugerido:       emptyBucket(),
    sin_precio:     emptyBucket(),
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
  // §5 — estado canónico del compuesto (3 valores: actualizado/incompleto/
  // sin_precio) según la madurez de TODOS sus componentes. Sólo para display;
  // el breakdown sigue usando `source` (peor estado).
  composite_state: CompositeState;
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
  /** catalog_item_id → madurez DERIVADA (read-time, por antigüedad) del mejor
   *  precio del ítem. Incluye 'desactualizado' (oficial viejo, no compite). */
  bestPriceSourceById: Record<string, PriceMaturity>;
  /**
   * V1.2.3 — supplier_price_id → source. Necesario para resolver correctamente
   * derivadas pinneadas a oficial via cascada (catalog_item_id=null pero
   * supplier_price_id apunta a un oficial). Sin este lookup, esas filas
   * caen erróneamente a 'manual_ot' aunque tengan precio oficial pinneado.
   */
  supplierPriceSourceById?: Record<string, PriceMaturity>;
  /**
   * Fase 2.D.3 / 2.D.4 — recipe_id → madurez derivada del compuesto. La calcula
   * el caller desde recipePricesById (componentes resueltos, en vivo o snapshot)
   * como el PEOR estado entre sus componentes, con jerarquía (competidores
   * primero, luego no-competidores):
   *   oficial > proyectado > desactualizado > manual_ot > sugerido > sin_precio.
   * Esto hace que la madurez visual coincida con lo que _compute_recipe_impl
   * (mig 054) usó para el precio: si el cálculo cayó a un fallback no-competidor
   * (no había Actualizado/Proyectado), el compuesto se muestra con ese estado (no
   * se fuerza a sin_precio).
   */
  recipeMaturityById?: Record<string, PriceMaturity>;
  /** §5 — recipe_id → estado canónico del compuesto (3 valores). Lo calcula el
   *  caller con compositeState(madurez de componentes). Independiente de
   *  recipeMaturityById (peor estado), que sigue alimentando el breakdown. */
  recipeCompositeStateById?: Record<string, CompositeState>;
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

    // §5 — estado de 3 valores del compuesto (display). Lo provee el caller por
    // recipeCompositeStateById (compositeState de los componentes). Sin lookup
    // (edge) lo aproximamos por source. No afecta el breakdown (que usa source).
    const fallbackState: CompositeState =
      source === 'oficial' ? 'actualizado' : source === 'sin_precio' ? 'sin_precio' : 'incompleto';
    const compositeStateValue: CompositeState = isComposite
      ? (it.recipe_id != null
          ? (lookup.recipeCompositeStateById?.[it.recipe_id] ?? fallbackState)
          : fallbackState)
      : 'sin_precio';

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
      composite_state: compositeStateValue,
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

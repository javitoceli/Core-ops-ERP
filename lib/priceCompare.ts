// lib/priceCompare.ts — helpers PUROS de comparación de precios.
//
// Fuente única de la noción "precio comparable" del proyecto (extraída de
// app/dashboard/compras-a/helpers.tsx en la tanda del historial semanal). Sin
// React, sin 'use client', sin 'server-only': se consume tanto desde el cliente
// (lista de Compras A) como desde el server (lib/priceHistory).
//
// El tipo es ESTRUCTURAL (ComparablePrice) para no acoplar lib/ al tipo `Price`
// de compras-a. El `Price` de compras-a es estructuralmente compatible (tiene
// estos campos), así que puede pasarse directo a estas funciones.

// Los campos de pack son OPCIONALES (`?: … | null`) para aceptar directamente el
// tipo `Price` de compras-a (que los declara opcionales: variantes legacy sin
// pack). Los cuerpos ya coalescen con `??`, así que `undefined` se trata como
// "sin pack" igual que `null` — sin cambio de comportamiento.
export type ComparablePrice = {
  net_price: number | null;
  currency: string;
  usd_rate: number | null;
  pack_quantity?: number | null;
  pack_unit_id?: string | null;
  pack_size_label?: string | null;
};

/**
 * Lunes (ISO) de una fecha → 'YYYY-MM-DD' (UTC, estable cross-timezone).
 *
 * Vive acá (módulo puro, sin 'server-only') para que tanto el cliente de
 * Compras A —que calcula el lunes de la semana en curso para el punto vivo del
 * historial— como `lib/priceHistory` (server) consuman la MISMA definición.
 */
export function weekStartOf(d: Date): string {
  const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate()));
  const dow = (x.getUTCDay() + 6) % 7; // 0 = lunes
  x.setUTCDate(x.getUTCDate() - dow);
  return x.toISOString().slice(0, 10);
}

/** Precio comparable en ARS para ordenar/mostrar.
 *
 *  058 — el peso de un precio USD se deriva SIEMPRE del dólar oficial VIVO
 *  (`liveUsdRate`, obtenido server-side vía getLiveUsdRate y bajado por props).
 *  `p.usd_rate` (snapshot del día de carga) queda como fallback de degradación
 *  cuando no hay tasa viva disponible. USD sin ninguna cotización → null
 *  (excluido de la comparación, regla mig 008). */
export function comparableArs(p: ComparablePrice, liveUsdRate?: number | null): number | null {
  if (p.currency === 'ARS') return p.net_price;
  if (p.currency === 'USD' && p.net_price !== null) {
    const rate = liveUsdRate && liveUsdRate > 0 ? liveUsdRate : p.usd_rate;
    if (rate && rate > 0) return p.net_price * rate;
  }
  return null;
}

/**
 * V2.2 — "es base unit": SOLO compiten variantes cuya unidad de venta es la
 * unidad BASE del ítem. No mezclamos rollos/bobinas/cajas con el precio
 * principal — esos formatos quedan visibles dentro de su proveedor pero no se
 * ofrecen como precio principal del ítem.
 *
 * Criterio:
 *   · pack_quantity <= 1 (o null), Y
 *   · pack_unit_id == itemUnitId (o ambos null/legacy sin pack), Y
 *   · pack_size_label vacío (legacy) o pack_unit_id explícito = itemUnitId.
 */
export function isBaseUnitVariant(p: ComparablePrice, itemUnitId: string | null): boolean {
  const packQty = p.pack_quantity ?? 0;
  if (packQty > 1) return false; // pack con > 1 base → no compite directo
  // Si pack_unit_id explícito, debe ser igual a la unidad base.
  if (p.pack_unit_id) return p.pack_unit_id === itemUnitId;
  // Sin pack_unit_id: legacy. Si pack_size_label set, asumimos pack legacy
  // (no podemos verificar unidad) → excluir.
  if (p.pack_size_label && p.pack_size_label.trim() !== '') return false;
  // Variante simple sin pack info → unidad base.
  return true;
}

/** Mejor precio comparable por unidad base (ARS) del ítem; null si no hay comparable.
 *  `liveUsdRate`: tasa oficial viva para las filas USD (ver comparableArs). */
export function bestComparableArs(
  prices: ComparablePrice[],
  itemUnitId: string | null,
  liveUsdRate?: number | null,
): number | null {
  let best: number | null = null;
  for (const p of prices) {
    if (!isBaseUnitVariant(p, itemUnitId)) continue;
    const ars = comparableArs(p, liveUsdRate); if (ars == null) continue;
    const perBase = p.pack_quantity && p.pack_quantity > 1 ? ars / p.pack_quantity : ars;
    if (best == null || perBase < best) best = perBase;
  }
  return best;
}

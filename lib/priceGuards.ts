// ── lib/priceGuards.ts ──────────────────────────────────────────────────────
// Guarda anti-error al cargar un precio en Compras A (Tanda 5c). Módulo PURO
// (sin React, sin `server-only`) — lo importan componentes cliente.
//
// NO cambia la resolución de precios ni el cálculo: sólo detecta cuándo un
// precio que se está tipeando es GROSERAMENTE atípico vs el menor comparable
// actual del ítem (típico "faltó un cero" o un valor varias veces mayor), para
// que la UI pida confirmación antes de guardar.

// Avisar si el nuevo es ≥35% MENOR que el mejor actual (típico: faltó un cero).
export const PRICE_DROP_WARN_RATIO = 0.35;
// Avisar si el nuevo es ≥2,5× el mejor actual.
export const PRICE_RISE_WARN_FACTOR = 2.5;

export type PriceLoadWarning = { kind: 'drop' | 'rise'; pct: number };

/**
 * Compara el precio neto por unidad base (ARS) que se está cargando contra el
 * menor comparable actual del ítem (también ARS por unidad base). Devuelve un
 * aviso si la diferencia es grosera, o `null` si está en rango razonable o no
 * hay base de comparación.
 */
export function priceLoadWarning(
  newPerBaseArs: number,
  currentBestArs: number | null,
): PriceLoadWarning | null {
  if (currentBestArs == null || currentBestArs <= 0 || newPerBaseArs <= 0) return null;
  if (newPerBaseArs <= currentBestArs * (1 - PRICE_DROP_WARN_RATIO)) {
    return { kind: 'drop', pct: Math.round((1 - newPerBaseArs / currentBestArs) * 100) };
  }
  if (newPerBaseArs >= currentBestArs * PRICE_RISE_WARN_FACTOR) {
    return { kind: 'rise', pct: Math.round((newPerBaseArs / currentBestArs - 1) * 100) };
  }
  return null;
}

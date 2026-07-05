// ── lib/priceAging.ts ─────────────────────────────────────────────────────────
// Ciclo de vida del precio por antigüedad (caducidad) + coeficiente de proyección.
// FUENTE ÚNICA, pura (sin React/server-only), de la regla de competencia por
// madurez. La consumen el cliente (listas/badges) y el server.
//
// Un precio OFICIAL (cargado/confirmado por Compras) envejece por el reloj:
//   · Actualizado   : edad ≤ T1              → COMPITE por menor precio.
//   · Proyectado    : T1 < edad ≤ T1+T2      → COMPITE (precio × coeficiente, sólo sube).
//   · Desactualizado: edad > T1+T2           → NO compite; referencia de riesgo.
// manual_ot / sugerido / sin_precio (y el precio borrador, categoría aparte) NO
// compiten nunca.
//
// Resolución del ganador (reemplaza el oficial-first): entre los que COMPITEN
// (Actualizado + Proyectado) gana el menor; Desactualizado/Manual OT/Borrador/Sin
// precio quedan fuera de la competencia (Desactualizado se muestra como referencia).
//
// T1/T2/coeficiente son CONFIGURABLES con default IEC. La fuente AUTORITATIVA es la
// tabla `org_price_aging_settings` (mig 054), que un futuro panel de OT editará; el
// server (RPC de compuestos) la lee. Estos defaults reflejan esa semilla y se usan
// como fallback / en el cliente hasta que el panel exista. NO son números mágicos
// dispersos: viven acá una sola vez.

import type { PriceMaturity } from '@/lib/priceMaturity';
import type { PriceSource } from '@/types';

export type PriceAgingConfig = {
  /** Actualizado: 0..T1 días (default ≈ 1 mes). */
  t1Days: number;
  /** Proyectado: T1..T1+T2 días (default ≈ 3 meses). Desactualizado: > T1+T2. */
  t2Days: number;
  /** Multiplicador del precio proyectado. Monótono ≥ 1 (sólo sube, nunca baja).
   *  Placeholder identidad (1) hasta definir la fórmula real (inflación/USD/CAC). */
  projectionCoefficient: number;
};

/** Default IEC. Debe coincidir con la semilla de `org_price_aging_settings` (mig 054). */
export const DEFAULT_PRICE_AGING: PriceAgingConfig = {
  t1Days: 30,   // ≈ 1 mes
  t2Days: 90,   // ≈ 3 meses  ⇒ Desactualizado a partir de ≈ 4 meses (T1+T2 = 120 días)
  projectionCoefficient: 1,
};

/** Edad en días de un precio a partir de su `price_date` ('YYYY-MM-DD'). */
export function priceAgeDays(priceDate: string, now: Date = new Date()): number {
  const t = new Date(priceDate + 'T12:00:00').getTime();
  return Math.floor((now.getTime() - t) / 86_400_000);
}

/**
 * Madurez derivada de un precio según su ORIGEN + ANTIGÜEDAD. Sólo el origen
 * 'oficial' envejece. El resto del origen se mapea 1:1 (manual_ot, sugerido,
 * proyectado-legacy). Sin fecha → se asume Actualizado (no podemos envejecer
 * sin dato).
 *
 * Reloj por MONEDA (058):
 *   · ARS: Actualizado (≤T1) → Proyectado (≤T1+T2, × coeficiente) →
 *     Desactualizado.
 *   · USD: SOLO 2 estados — Actualizado (≤T1+T2) → Desactualizado. NUNCA pasa
 *     por Proyectado ni recibe el coeficiente: su peso ya se deriva del dólar
 *     oficial vivo (sería doble ajuste). Mismo umbral total T1+T2, sin
 *     parámetro nuevo. El reloj cuenta desde la última edición del monto en
 *     USD (price_date); el movimiento del dólar NO lo reinicia.
 */
export function agedMaturity(
  source: PriceSource | null | undefined,
  priceDate: string | null | undefined,
  cfg: PriceAgingConfig = DEFAULT_PRICE_AGING,
  now: Date = new Date(),
  currency?: string | null,
): PriceMaturity {
  const s = (source ?? 'oficial') as PriceSource;
  if (s !== 'oficial') return s; // manual_ot / proyectado(legacy) / sugerido
  if (!priceDate) return 'oficial';
  const age = priceAgeDays(priceDate, now);
  const threshold = cfg.t1Days + cfg.t2Days;
  if (currency === 'USD') {
    return age <= threshold ? 'oficial' : 'desactualizado'; // 2 estados, sin coef
  }
  if (age <= cfg.t1Days) return 'oficial';                 // Actualizado
  if (age <= threshold) return 'proyectado';               // ajustado por coeficiente
  return 'desactualizado';                                 // riesgo, no compite
}

/** ¿La madurez COMPITE por menor precio? Sólo Actualizado (oficial) y Proyectado. */
export function competesForBestPrice(m: PriceMaturity): boolean {
  return m === 'oficial' || m === 'proyectado';
}

/**
 * Precio efectivo/comparable de un Proyectado: raw × coeficiente (≥ 1, sólo sube).
 * Para cualquier otra madurez devuelve el raw sin tocar. Placeholder identidad: con
 * el coeficiente default (1) no altera el número.
 *
 * Nota 058: un precio USD nunca llega acá como 'proyectado' (agedMaturity le da
 * sólo Actualizado/Desactualizado), así que el coeficiente jamás se le aplica.
 */
export function projectedArs(
  rawArs: number,
  maturity: PriceMaturity,
  cfg: PriceAgingConfig = DEFAULT_PRICE_AGING,
): number {
  if (maturity !== 'proyectado') return rawArs;
  const k = cfg.projectionCoefficient >= 1 ? cfg.projectionCoefficient : 1;
  return rawArs * k;
}

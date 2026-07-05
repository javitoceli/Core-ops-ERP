/**
 * Cálculo monetario — fuente única (MASTER_PLAN §7).
 *
 * Toda conversión de precio neto en ARS (descuento + divisa) reside aquí y se
 * importa desde los módulos que la necesiten. Está prohibido reimplementarla.
 *
 * Firma por objeto (no posicional) a propósito: evita el bug histórico de pasar
 * los parámetros en distinto orden entre módulos.
 */

type NetPriceArgs = {
  /** Precio unitario crudo del PACK (antes de descuento y divisa). */
  unitPrice: number;
  /** Descuento porcentual (0-100). null/undefined → 0. */
  discountPct: number | null | undefined;
  /** Moneda de la fila: 'ARS' | 'USD'. */
  currency: string;
  /** Tipo de cambio ARS/USD. Solo se aplica si currency === 'USD' y es > 0.
   *  058 — para precios VIVOS el caller debe pasar la tasa oficial VIVA
   *  (getLiveUsdRate), no el snapshot supplier_prices.usd_rate; el snapshot
   *  queda como referencia histórica / fallback de degradación. Sólo el
   *  snapshot comercial (envío al cliente) congela una tasa. */
  usdRate: number | null | undefined;
};

/**
 * Precio neto en ARS de una fila de precio (supplier_price o cotización).
 * Aplica descuento y conversión de divisa, y redondea a 2 decimales (céntimos).
 *
 * ABSOLUTO: no divide por pack_quantity. Es el precio del PACK completo.
 */
export function netPriceArs({ unitPrice, discountPct, currency, usdRate }: NetPriceArgs): number {
  const rate = currency === 'USD' && usdRate && usdRate > 0 ? usdRate : 1;
  const net = unitPrice * rate * (1 - (discountPct || 0) / 100);
  return Math.round(net * 100) / 100;
}

/**
 * Precio neto ARS por unidad BASE: netPriceArs dividido por pack_quantity.
 * Si packQuantity es null o <= 0, devuelve el neto absoluto.
 *
 * Este es el valor que va a budget_items.unit_price, porque la cantidad del
 * budget_item está expresada en unidades BASE (ej: metros), no en packs.
 */
export function perBasePriceArs(
  args: NetPriceArgs & { packQuantity: number | null | undefined },
): number {
  const { packQuantity, ...net } = args;
  const absArs = netPriceArs(net);
  if (packQuantity && packQuantity > 0) return absArs / packQuantity;
  return absArs;
}

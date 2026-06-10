// ── lib/formatMoney.ts ───────────────────────────────────────────────────────
// Formateo de montos ARS para display (Master Plan §7: fuente única para lógica
// usada en más de un punto). NO calcula dinero (eso vive en lib/money.ts):
// sólo presenta números ya calculados.
//
// Consumidores iniciales: paneles Análisis de revisión y Resumen del cómputo
// (Oficina Técnica). Los call-sites legacy con fmtCurrency local se migran
// gradualmente.

/** Monto completo es-AR, redondeado a entero: "$ 34.770.391". */
export function fmtMoneyArs(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

/** Monto compacto para KPIs/leyendas: ≥ $1M → "$ 30,18 M"; debajo, completo.
 *  Coma decimal es-AR, 2 decimales. */
export function fmtMoneyCompactArs(n: number): string {
  const abs = Math.abs(n);
  if (abs >= 1_000_000) {
    const m = (n / 1_000_000).toLocaleString('es-AR', {
      minimumFractionDigits: 2,
      maximumFractionDigits: 2,
    });
    return `$ ${m} M`;
  }
  return fmtMoneyArs(n);
}

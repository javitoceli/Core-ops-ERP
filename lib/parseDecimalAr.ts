/** Parser ÚNICO de números tipeados en formato es-AR (§7 fuente única).
 *
 *  Regla declarada: la COMA es el separador decimal. El punto es decimal
 *  ("1.5" = 1,5 — nunca 15) SALVO que el string sea un patrón de miles puro
 *  ("1.000", "12.345.678"), como re-emiten los displays con
 *  toLocaleString('es-AR'): ahí el punto es separador de miles. Con coma
 *  presente, todos los puntos son de miles ("1.234,56" = 1234,56).
 *
 *  Devuelve NaN si el string no es un número (el caller decide el fallback).
 */
export function parseDecimalAr(raw: string): number {
  let s = (raw ?? '').trim();
  if (!s) return NaN;
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else if (/^\d{1,3}(\.\d{3})+$/.test(s)) {
    s = s.replace(/\./g, '');
  }
  return Number(s);
}

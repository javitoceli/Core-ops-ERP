/** Parser ÚNICO de números TIPEADOS en formato es-AR (§7 fuente única).
 *
 *  Regla (pulido Compras B, punto 8.a — separador decimal):
 *  · TIPEANDO, el punto es COMA DECIMAL: "854.26" = 854,26. Los miles se
 *    tipean SIN separador ("1500000" = un millón quinientos mil). "1.500"
 *    tipeado vale 1,5 — nunca mil quinientos.
 *  · La coma sigue siendo decimal; con coma presente todos los puntos son de
 *    miles ("1.234,56" = 1234,56 — el formato que re-emiten los displays).
 *  · Un string con VARIOS puntos y sin coma sólo puede ser un formato de
 *    miles re-emitido ("1.500.000"): se toman como miles.
 *  · El PEGADO no llega acá tal cual: normalizePastedNumber() convierte el
 *    texto pegado ANTES (es el único lugar que sabe que hubo un paste); la
 *    instalación global vive en components/EditableFieldsBehavior.
 *
 *  Devuelve NaN si el string no es un número (el caller decide el fallback).
 */
export function parseDecimalAr(raw: string): number {
  let s = (raw ?? '').trim();
  if (!s) return NaN;
  if (s.includes(',')) {
    s = s.replace(/\./g, '').replace(',', '.');
  } else {
    const dots = (s.match(/\./g) ?? []).length;
    if (dots > 1) s = s.replace(/\./g, '');
    // Un solo punto tipeado = decimal: Number() ya lo entiende tal cual.
  }
  return Number(s);
}

/** Formato SEGURO para re-emitir un número dentro de un INPUT editable:
 *  coma decimal y SIN separador de miles ("1500000" / "854,26"). Nunca usar
 *  `toLocaleString('es-AR')` con agrupado dentro de un input: re-emitiría
 *  "1.500", que bajo la regla de tipeo (punto = decimal) vale 1,5 —
 *  corrupción ×1000 al re-parsear. Guardian 2026-08-23. */
export function fmtDecimalInput(n: number, maxFractionDigits = 4): string {
  return n.toLocaleString('es-AR', { useGrouping: false, maximumFractionDigits: maxFractionDigits });
}

/** Normaliza un texto PEGADO con formato de miles: el punto seguido de
 *  exactamente tres dígitos es separador de miles ("1.500.000" → "1500000";
 *  "1.500" → "1500"); la coma queda como decimal ("1.234,56" → "1234,56").
 *  Cualquier otro texto vuelve intacto. Sólo aplica al EVENTO de pegado —
 *  tipeando, el punto es decimal (ver parseDecimalAr). */
export function normalizePastedNumber(text: string): string {
  const s = (text ?? '').trim();
  if (/^-?\d{1,3}(\.\d{3})+(,\d+)?$/.test(s)) return s.replace(/\./g, '');
  return s;
}

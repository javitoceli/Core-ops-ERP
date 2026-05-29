/**
 * Búsqueda textual tolerante para catálogos / listados.
 *
 * Pensado para que el usuario pueda escribir designaciones imperfectas:
 *   - "term 2x50"
 *   - "termica 2x50"
 *   - "interruptor termomagnético 2x50"
 * y cualquier ítem cuyo texto contenga todos los tokens (con diacríticos
 * normalizados y prefijos toleranes) cuente como match.
 *
 * Reglas:
 *   1. Normalizamos query y target: lowercase, NFD strip diacríticos,
 *      colapsamos no-alfanumérico a espacio.
 *   2. La query se tokeniza por whitespace.
 *   3. Para cada token: matchea si su prefijo de hasta 4 caracteres aparece
 *      como substring de algún espacio-separado en el target. Tokens cortos
 *      (1-3 chars) requieren match completo como substring.
 *
 * No es fuzzy/Levenshtein: es un compromiso simple (O(query × target_words))
 * que cubre los casos prácticos del ERP sin dependencias externas.
 */

/**
 * Normalización de identidad/denominación: trim + minúsculas + colapso de
 * espacios internos. Para comparar designaciones/marcas/unidades textuales
 * donde diferencias cosméticas de espaciado o caja no deben generar divergencia.
 *
 * Distinta de `normalizeForSearch`: NO quita diacríticos ni puntuación, solo
 * normaliza espacios y caja. Es la comparación de identidad conservadora.
 */
export function normalizeIdentity(s: string | null | undefined): string {
  return (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

export function normalizeForSearch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    // strip combining diacritical marks (U+0300..U+036F)
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * Devuelve true si todos los tokens de `query` matchean en `target`.
 * Empty query → siempre matchea.
 */
export function matchesQuery(target: string, query: string): boolean {
  const q = normalizeForSearch(query);
  if (!q) return true;
  const t = normalizeForSearch(target);
  if (!t) return false;
  const tokens = q.split(/\s+/).filter(Boolean);
  const targetWords = t.split(/\s+/).filter(Boolean);
  for (const tok of tokens) {
    const probe = tok.length >= 4 ? tok.slice(0, 4) : tok;
    const ok = tok.length >= 4
      // prefijo: matchea si alguna palabra del target empieza con el probe
      // O si la palabra del target es prefijo del token (cubre "termo" buscando "termomag")
      ? targetWords.some((w) => w.startsWith(probe) || tok.startsWith(w))
      : targetWords.some((w) => w.includes(probe));
    if (!ok) return false;
  }
  return true;
}

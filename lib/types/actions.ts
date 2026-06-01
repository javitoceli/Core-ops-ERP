/**
 * Contrato de retorno uniforme para Server Actions (A7).
 *
 * Fuente única del shape de retorno (Master Plan §7): una action devuelve un
 * error (`{ error }`) o un éxito (`{ success: true }` más el payload opcional T).
 *
 * Uso:
 *   ActionResult                         → { error: string } | { success: true }
 *   ActionResult<{ revisionId: string }> → { error: string } | { success: true; revisionId: string }
 *
 * Se anota el tipo de retorno donde es directo; NO se reescribe la lógica de las
 * actions existentes (muchas devuelven shapes ad-hoc legítimos: filas, contadores).
 */
export type ActionResult<T = void> =
  | { error: string }
  | (T extends void ? { success: true } : { success: true } & T);

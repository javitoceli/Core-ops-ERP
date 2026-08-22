/** Error de una mutación server-side.
 *
 *  Regla (Compras B, extensible a toda la app): el detalle técnico del error
 *  (SQL/PostgREST/Storage) va al LOG DEL SERVIDOR; a la UI viaja SOLO un
 *  mensaje breve en lenguaje de usuario. Nunca devolver `error.message` crudo
 *  desde una server action — termina en un banner mostrando SQL.
 */
export function dbError(userMessage: string, error: unknown): { error: string } {
  console.error(`[server-action] ${userMessage}`, error);
  return { error: userMessage };
}

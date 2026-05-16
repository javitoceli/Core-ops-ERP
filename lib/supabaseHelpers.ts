/**
 * Helpers de Supabase compartidos.
 *
 * Por qué existen:
 * PostgREST en Supabase tiene un cap server-side de 1000 filas por query
 * que ignora `.range()` con límites mayores. Para queries de listado que
 * pueden exceder 1000 filas (catalog_items, supplier_prices, budget_items,
 * etc.) hay que paginar con múltiples queries de 1000 cada una.
 */

/**
 * Trae TODAS las filas de un query Supabase paginando en bloques de
 * `pageSize` (default 1000, que es el cap server-side de PostgREST).
 *
 * El primer argumento es una FUNCIÓN que devuelve el query builder
 * (no el builder ya construido), porque cada iteración necesita un
 * builder fresco al que se le aplica un `.range()` distinto.
 *
 * Uso:
 *   const { data, error } = await fetchAllRows<MyRow>(() =>
 *     supabase.from('catalog_items')
 *       .select('id, designation')
 *       .eq('organization_id', orgId)
 *       .order('designation')
 *   );
 *
 * Si una página falla, devuelve las filas acumuladas hasta ese punto
 * en `data` + el `error`. El caller decide qué hacer.
 */
export async function fetchAllRows<T>(
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  queryBuilder: () => any,
  pageSize = 1000,
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
): Promise<{ data: T[]; error: any }> {
  const allRows: T[] = [];
  let offset = 0;

  for (;;) {
    const { data, error } = await queryBuilder().range(offset, offset + pageSize - 1);
    if (error) return { data: allRows, error };
    if (!data || data.length === 0) break;
    allRows.push(...(data as T[]));
    if (data.length < pageSize) break;
    offset += pageSize;
  }

  return { data: allRows, error: null };
}

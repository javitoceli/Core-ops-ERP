// lib/priceHistory.ts — historial semanal del menor precio comparable por ítem.
//
// SERVER-ONLY y DEFENSIVO. La tabla `item_price_min_weekly` (migración 050) NO
// está aplicada todavía: el cableo a actions/UI es otra tanda. Por eso TODA
// función traga cualquier error de DB (try/catch) y devuelve vacío / no lanza.
// Así, cuando se cablee en 5b-2, una llamada a `recordWeeklyMin` desde una
// action NUNCA rompe la mutación que la invoca aunque la tabla aún no exista.
//
// El cliente Supabase NO se importa acá: lo recibe por parámetro (lo pasa la
// action). El tipo es el mismo cliente server del proyecto.

import 'server-only';
import { comparableArs, isBaseUnitVariant, bestComparableArs, weekStartOf } from '@/lib/priceCompare';
import { getLiveUsdRate } from '@/lib/usdRateLive';
import type { createServerSupabaseClient } from '@/lib/supabase/server';

/**
 * Cliente Supabase server del proyecto (el que devuelve `createServerSupabaseClient`,
 * idéntico al usado en Server Actions vía `ActionCtx.supabase`). Se recibe por
 * parámetro para no acoplar este módulo a la construcción del cliente.
 */
export type SupabaseLike = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/** Punto de la serie histórica (una semana). */
export type WeeklyHistoryPoint = { ars: number; provider: string; date: string };

// `weekStartOf` se movió a `@/lib/priceCompare` (módulo puro, client-safe) para
// que el cliente de Compras A pueda calcular el lunes de la semana en curso. Se
// re-exporta acá para no romper imports server que lo consumían desde este módulo.
export { weekStartOf };

/**
 * Upsert best-effort del punto de la SEMANA EN CURSO para un ítem: lee los
 * precios activos del ítem, calcula el menor comparable (unidad base, ARS),
 * identifica al proveedor ganador y lo congela en `item_price_min_weekly`.
 *
 * DEFENSIVO: si la tabla no existe (050 sin aplicar) o cualquier query falla,
 * NO lanza — devuelve sin tocar la mutación que lo llamó. Si no hay precio
 * comparable, tampoco hace upsert (no congela "sin precio").
 */
export async function recordWeeklyMin(
  supabase: SupabaseLike,
  orgId: string,
  catalogItemId: string,
  weekStart?: string,
): Promise<void> {
  try {
    const week = weekStart ?? weekStartOf(new Date());

    // 1) precios activos del ítem (campos comparables + proveedor).
    const { data: priceRows, error: priceErr } = await supabase
      .from('supplier_prices')
      .select('net_price,currency,usd_rate,pack_quantity,pack_unit_id,pack_size_label,supplier_id')
      .eq('organization_id', orgId)
      .eq('catalog_item_id', catalogItemId)
      .eq('active', true);
    if (priceErr || !priceRows || priceRows.length === 0) return;

    // 1b) unidad base del ítem (manda en isBaseUnitVariant).
    const { data: itemRow, error: itemErr } = await supabase
      .from('catalog_items')
      .select('unit_id')
      .eq('id', catalogItemId)
      .single();
    if (itemErr) return;
    const itemUnitId = (itemRow?.unit_id ?? null) as string | null;

    type PriceRow = {
      net_price: number | null; currency: string; usd_rate: number | null;
      pack_quantity: number | null; pack_unit_id: string | null;
      pack_size_label: string | null; supplier_id: string | null;
    };
    const prices = priceRows as PriceRow[];

    // 058 — el punto semanal se congela con la tasa oficial VIVA del momento
    // (fallback: snapshot por fila si la fuente y la tabla fallan).
    const liveUsd = await getLiveUsdRate(supabase, orgId);
    const liveRate = liveUsd.available && liveUsd.rate && liveUsd.rate > 0 ? liveUsd.rate : null;

    // 2) ¿hay comparable? Si no, no congelamos nada.
    const best = bestComparableArs(prices, itemUnitId, liveRate);
    if (best == null) return;

    // 3) row ganador → proveedor. Misma mini-lógica que bestComparableArs, pero
    //    conservando el row para extraer supplier_id (bestComparableArs sólo
    //    devuelve el número).
    let winner: PriceRow | null = null;
    let winnerPerBase: number | null = null;
    for (const p of prices) {
      if (!isBaseUnitVariant(p, itemUnitId)) continue;
      const ars = comparableArs(p, liveRate); if (ars == null) continue;
      const perBase = p.pack_quantity && p.pack_quantity > 1 ? ars / p.pack_quantity : ars;
      if (winnerPerBase == null || perBase < winnerPerBase) {
        winnerPerBase = perBase;
        winner = p;
      }
    }
    const supplierId = winner?.supplier_id ?? null;

    // 3b) nombre del proveedor ganador (para mostrarlo sin segundo join en lectura).
    let supplierName: string | null = null;
    if (supplierId) {
      const { data: sup } = await supabase
        .from('suppliers')
        .select('name')
        .eq('id', supplierId)
        .single();
      supplierName = (sup?.name ?? null) as string | null;
    }

    // 4) upsert por (organization_id, catalog_item_id, week_start).
    await supabase
      .from('item_price_min_weekly')
      .upsert(
        {
          organization_id: orgId,
          catalog_item_id: catalogItemId,
          week_start: week,
          best_net_ars: best,
          supplier_id: supplierId,
          supplier_name: supplierName,
          updated_at: new Date().toISOString(),
        },
        { onConflict: 'organization_id,catalog_item_id,week_start' },
      );
  } catch {
    // best-effort: tabla ausente (050 sin aplicar) / error transitorio → no romper.
  }
}

/**
 * Serie de semanas PASADAS (congeladas) de un ítem: `week_start` estrictamente
 * anterior al lunes de hoy, las últimas `weeks`, en orden cronológico ascendente.
 *
 * `weeks` default ≈ 10 años: el chart hace la ventana (52 sem) y la agregación
 * por mes/año internamente, así que la lectura trae la serie COMPLETA. Es un
 * único `select` sobre una tabla chica por ítem — sin problema de performance.
 *
 * DEFENSIVO: devuelve [] si la tabla no existe o cualquier query falla.
 */
export async function getWeeklyHistory(
  supabase: SupabaseLike,
  orgId: string,
  catalogItemId: string,
  weeks = 520,
): Promise<WeeklyHistoryPoint[]> {
  try {
    const thisWeek = weekStartOf(new Date());
    const { data, error } = await supabase
      .from('item_price_min_weekly')
      .select('best_net_ars,supplier_name,week_start')
      .eq('organization_id', orgId)
      .eq('catalog_item_id', catalogItemId)
      .lt('week_start', thisWeek)
      .order('week_start', { ascending: false })
      .limit(weeks);
    if (error || !data) return [];

    type HistRow = { best_net_ars: number | null; supplier_name: string | null; week_start: string };
    const rows = data as HistRow[];
    // Trajimos las últimas N en orden descendente; devolvemos ascendente (cronológico).
    return rows
      .slice()
      .reverse()
      .map((r) => ({
        ars: r.best_net_ars ?? 0,
        provider: r.supplier_name ?? 'Sin prov.',
        date: r.week_start,
      }));
  } catch {
    return [];
  }
}

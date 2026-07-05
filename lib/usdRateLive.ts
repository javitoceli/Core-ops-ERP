// lib/usdRateLive.ts — tasa oficial USD VIVA como fuente única de conversión.
//
// SERVER-ONLY. Envuelve fetchOfficialUsdRate (dolarapi/argentinadatos, cache 1h)
// y mantiene org_usd_rate (mig 058) sincronizada: cuando la tasa viva difiere de
// la guardada, el upsert dispara el trigger DB que re-deriva el ARS cacheado de
// los precios USD (budget_items de revisiones editables + cascada de recetas +
// is_min_price). Así el "peso" de un precio USD sigue al dólar oficial vigente
// en toda la app, con granularidad ~1h.
//
// Degradación: si la fuente viva cae, devuelve la última tasa guardada en
// org_usd_rate (coherente app-wide); si tampoco hay, available:false y los
// consumidores caen al snapshot por fila (supplier_prices.usd_rate) o excluyen
// el precio de la comparación (regla mig 008).

import 'server-only';
import { fetchOfficialUsdRate, type UsdRateInfo } from '@/lib/usd-rate';
import type { createServerSupabaseClient } from '@/lib/supabase/server';

type SupabaseLike = Awaited<ReturnType<typeof createServerSupabaseClient>>;

export async function getLiveUsdRate(
  supabase: SupabaseLike,
  orgId: string,
): Promise<UsdRateInfo> {
  const live = await fetchOfficialUsdRate();

  if (live.available && live.rate && live.rate > 0) {
    // Best-effort: persistir la tasa vigente. Si cambió, el trigger DB (mig 058)
    // refresca el ARS cacheado. Un fallo acá no bloquea la request: la tasa viva
    // igual se devuelve y se usa para las conversiones de este render.
    try {
      const { data: cur } = await supabase
        .from('org_usd_rate')
        .select('rate')
        .eq('organization_id', orgId)
        .maybeSingle();
      if (!cur || Number(cur.rate) !== live.rate) {
        await supabase
          .from('org_usd_rate')
          .upsert(
            {
              organization_id: orgId,
              rate: live.rate,
              rate_date: live.date,
              source: live.source,
              fetched_at: new Date().toISOString(),
            },
            { onConflict: 'organization_id' },
          );
      }
    } catch {
      // tabla ausente / error transitorio → seguir con la tasa viva en memoria.
    }
    return live;
  }

  // Fuente caída → última tasa guardada (una sola tasa coherente para toda la app).
  try {
    const { data } = await supabase
      .from('org_usd_rate')
      .select('rate, rate_date, source')
      .eq('organization_id', orgId)
      .maybeSingle();
    const stored = data as { rate: number | string | null; rate_date: string | null; source: string | null } | null;
    if (stored?.rate != null && Number(stored.rate) > 0) {
      return {
        rate: Number(stored.rate),
        date: stored.rate_date ?? null,
        source: `${stored.source ?? 'oficial · venta'} · guardada`,
        available: true,
      };
    }
  } catch {
    // sin tabla/fila → cae al no-disponible de la fuente viva.
  }
  return live;
}

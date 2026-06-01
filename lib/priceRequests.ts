// ── lib/priceRequests.ts ──────────────────────────────────────────────────
// Fuente única (Master Plan §5/§7) para las etiquetas de ESTADO DE WORKFLOW de
// una solicitud de precio (price_review_requests.status). Es una dimensión
// distinta de la madurez de precio (lib/priceMaturity.ts): describe el avance
// del pedido OT⇄Compras, no la confiabilidad del precio.
//
// Vocabulario canónico unificado entre Oficina Técnica y Compras A (antes
// Compras definía estas etiquetas localmente como "Abierta/En curso/Resuelta",
// lo que violaba §5 "prohibido definir etiquetas de estado locales en un
// componente"). Una sola etiqueta por estado en toda la app:
//
//   open         → "Pendiente"   (enviado, Compras aún no cargó precio)
//   in_progress  → "En proceso"  (algunos ítems resueltos, quedan abiertos)
//   resolved     → "Realizado"   (todos los ítems vivos resueltos)
//   cancelled    → "Cancelada"
//
// Módulo PURO en runtime (el único import de servidor es SÓLO de tipo, erased
// en compilación): seguro para componentes cliente.

import type { PriceRequestStatus, PriceRequestItemStatus } from '@/types';
import type { createServerSupabaseClient } from '@/lib/supabase/server';

export const REQUEST_STATUS_LABEL: Record<PriceRequestStatus, string> = {
  open:        'Pendiente',
  in_progress: 'En proceso',
  resolved:    'Realizado',
  cancelled:   'Cancelada',
};

/** Badge: texto + fondo claro + borde. Mismo criterio visual que el resto de la
 *  app (indigo = pendiente/activo, ámbar = en proceso, esmeralda = realizado,
 *  gris = cancelado). */
export const REQUEST_STATUS_STYLE: Record<PriceRequestStatus, string> = {
  open:        'text-indigo-700 bg-indigo-50 border-indigo-200',
  in_progress: 'text-amber-700 bg-amber-50 border-amber-200',
  resolved:    'text-emerald-700 bg-emerald-50 border-emerald-200',
  cancelled:   'text-gray-500 bg-gray-100 border-gray-200',
};

/** Etiqueta visible canónica de un estado de solicitud. */
export function requestStatusLabel(s: PriceRequestStatus): string {
  return REQUEST_STATUS_LABEL[s];
}

/** Estado de un ÍTEM de la solicitud (price_request_items.status). Vocabulario
 *  unificado, misma fuente que la cabecera. */
export const REQUEST_ITEM_STATUS_LABEL: Record<PriceRequestItemStatus, string> = {
  open:      'Pendiente',
  resolved:  'Resuelto',
  cancelled: 'Dado de baja',
};

/** ¿La solicitud sigue activa (no resuelta ni cancelada)? Útil para filtros y
 *  contadores ("solicitudes abiertas"). */
export function isRequestActive(s: PriceRequestStatus): boolean {
  return s === 'open' || s === 'in_progress';
}

// ── Rollup de estado de la cabecera (fuente única, Master Plan §7) ──────────
// Antes existían TRES implementaciones divergentes del rollup: `rollupPriceRequest`
// (Compras A, filtraba superseded/cancelled), `refreshPriceRequestStatus` (Compras A,
// contaba SÓLO por status sin filtrar los flags → bug latente: marcaba la cabecera
// 'resolved'/'in_progress' contando como vivos ítems superseded) y una versión inline
// en recetas (que además no resolvía el caso "todo cancelado"). Se consolidan acá.
// La semántica es la COMPLETA: sólo los ítems "vivos" (ni superseded ni cancelled)
// definen el avance; los superseded/cancelled son historia de la solicitud.

/** Subconjunto de campos de `price_request_items` necesario para el rollup.
 *  Estructural (acepta filas de Supabase y fixtures de test por igual). */
export type RollupRequestItem = {
  status: string;
  superseded_at: string | null;
  cancelled_at: string | null;
};

/** Decisión PURA: dado el conjunto de ítems de una solicitud, ¿qué estado de
 *  cabecera corresponde? Sólo los ítems vivos cuentan como open/resolved; los
 *  superseded/cancelled son historia. Mismas reglas que el `rollupPriceRequest`
 *  histórico (versión completa), ahora como fuente única testeable. */
export function computeRequestStatus(items: ReadonlyArray<RollupRequestItem>): PriceRequestStatus {
  const live = items.filter((i) => !i.superseded_at && !i.cancelled_at);
  const open      = live.filter((i) => i.status === 'open').length;
  const resolved  = live.filter((i) => i.status === 'resolved').length;
  const cancelled = items.filter((i) => i.status === 'cancelled' || i.cancelled_at).length;
  if (open === 0 && resolved > 0) return 'resolved';
  if (open === 0 && cancelled > 0 && resolved === 0) return 'cancelled';
  if (resolved > 0 && open > 0) return 'in_progress';
  return 'open';
}

type RollupSupabase = Awaited<ReturnType<typeof createServerSupabaseClient>>;

/** Recalcula y PERSISTE el estado de la cabecera de una solicitud a partir de
 *  sus ítems vivos. Fuente única OT⇄Compras (Master Plan §7). Devuelve el nuevo
 *  estado. `resolved_at` se sella cuando el estado es terminal (resolved/cancelled). */
export async function rollupRequestStatus(args: {
  supabase: RollupSupabase;
  orgId: string;
  requestId: string;
}): Promise<PriceRequestStatus> {
  const { supabase, orgId, requestId } = args;
  const { data: items } = await supabase
    .from('price_request_items')
    .select('status, superseded_at, cancelled_at')
    .eq('request_id', requestId)
    .eq('organization_id', orgId);
  const status = computeRequestStatus(items ?? []);
  await supabase
    .from('price_review_requests')
    .update({
      status,
      resolved_at: status === 'resolved' || status === 'cancelled'
        ? new Date().toISOString()
        : null,
    })
    .eq('id', requestId)
    .eq('organization_id', orgId);
  return status;
}

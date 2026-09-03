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

/** Badge: texto + fondo claro + borde. Tokenizado por rol (Design System §2 /
 *  CLAUDE.md §3.1): mismos tonos semánticos que el resto de la app, alineado a la
 *  convención de TONE_BADGE_CLASS (lib/priceMaturity). Sin colores crudos.
 *  open = info (pendiente/activo) · in_progress = warn (en proceso) ·
 *  resolved = accent (realizado) · cancelled = gris neutro. Propaga a OT (que
 *  consume esta constante) sin tocar su markup. */
export const REQUEST_STATUS_STYLE: Record<PriceRequestStatus, string> = {
  open:        'text-info bg-info-soft border-transparent',
  in_progress: 'text-warn bg-warn-soft border-transparent',
  resolved:    'text-accent-ink bg-accent-soft border-transparent',
  cancelled:   'text-muted bg-surface-2 border-line-2',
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

// ── Señal "OT solicita cancelar un pedido" (intención, no cancelación directa) ─
// Sin migración: la intención viaja como un MENSAJE estructurado del hilo de
// consulta (mig 052), autoría 'ot', con un marcador reconocible al inicio del
// body. OT la emite; Compras la VE (banner/flag) y DECIDE (cancela de verdad con
// su acción existente, o sigue trabajando). El marcador NO se muestra en el hilo
// de consulta (se filtra del display en ambos lados); sólo dispara la señal.
export const CANCEL_REQUEST_MARKER = '[[OT_CANCEL_REQUEST]]';

export function formatCancelRequestMessage(reason?: string | null): string {
  const r = reason?.trim();
  return r ? `${CANCEL_REQUEST_MARKER} ${r}` : CANCEL_REQUEST_MARKER;
}
export function isCancelRequestMessage(body: string): boolean {
  return body.startsWith(CANCEL_REQUEST_MARKER);
}
export function cancelRequestReason(body: string): string | null {
  if (!isCancelRequestMessage(body)) return null;
  const rest = body.slice(CANCEL_REQUEST_MARKER.length).trim();
  return rest || null;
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

// ── Capa DERIVADA de presentación: etapa del carril + estado de obra ─────────
// (Compras A · Solicitudes — tablero de carriles). La máquina de estados canónica
// (open/in_progress/resolved/cancelled) NO se toca: estas funciones SÓLO derivan
// una capa de presentación a partir de los ítems vivos + los datos aditivos de la
// mig 051 (asked_at, compras_opened_at). La verdad para OT y el rollup sigue
// siendo price_review_requests.status. Helpers PUROS (sin server) → seguros en
// componentes cliente. Master Plan §5/§7 (fuente única, no duplicar OT↔Compras).

/** Las 4 etapas del carril + el estado terminal cancelado. */
export type CarrilStage = 'solicitud' | 'proceso' | 'prov' | 'listo' | 'cancelado';

/** Subconjunto de campos de price_request_items para derivar la etapa. Estructural
 *  (acepta filas de Supabase y fixtures por igual). */
export type StageItem = {
  status: string;
  superseded_at: string | null;
  cancelled_at: string | null;
  asked_at: string | null;
  /** Precio BORRADOR (mig 053). Un ítem abierto con borrador cuenta como "con
   *  precio" para la etapa del carril (no para el rollup canónico de cabecera). */
  draft_price?: number | string | null;
};

/** ¿El ítem tiene precio a los fines de la etapa: oficial (resuelto) o borrador? */
export function stageItemHasPrice(i: StageItem): boolean {
  return i.status === 'resolved' || (i.status === 'open' && i.draft_price != null);
}

/** Etapa del carril derivada de los ítems vivos + datos aditivos. */
export function deriveCarrilStage(
  request: { status: string; compras_opened_at: string | null },
  items: ReadonlyArray<StageItem>,
): CarrilStage {
  // Cancelada: la cabecera manda; el carril se dibuja DETENIDO en su etapa real
  // (ver deriveCancelledStageAt), no en un hardcode.
  if (request.status === 'cancelled') return 'cancelado';
  const live = items.filter((i) => !i.superseded_at && !i.cancelled_at);
  // Listo: hay ítems vivos y TODOS con precio (oficial o borrador). El borrador
  // sólo mueve la etapa de presentación: la cabecera (computeRequestStatus) sigue
  // abierta hasta que llegue el oficial, y el tablero marca "listo · N borradores".
  if (live.length > 0 && live.every(stageItemHasPrice)) return 'listo';
  // Esperando proveedor: ≥1 ítem vivo pedido (asked) y todavía abierto.
  if (live.some((i) => i.status === 'open' && i.asked_at)) return 'prov';
  // En proceso: Compras lo abrió (o ya hay algún resuelto), sin pedidos pendientes.
  if (request.compras_opened_at || live.some((i) => i.status === 'resolved')) return 'proceso';
  // Solicitud: nada hecho (sin abrir, 0 asked, 0 resueltos).
  return 'solicitud';
}

/** Etapa "que habría sido" si el pedido NO estuviera cancelado — para dibujar el
 *  carril cancelado detenido en su etapa real (corrige el hardcode a 'proceso'
 *  del boceto). */
export function deriveCancelledStageAt(
  request: { compras_opened_at: string | null },
  items: ReadonlyArray<StageItem>,
): Exclude<CarrilStage, 'cancelado'> {
  const s = deriveCarrilStage(
    { status: 'open', compras_opened_at: request.compras_opened_at },
    items,
  );
  return s === 'cancelado' ? 'solicitud' : s;
}

/** Estado de obra DERIVADO de los estados de sus pedidos (sin almacenar). Activa
 *  = ≥1 pedido con trabajo pendiente (open/in_progress); Historial = todos
 *  resueltos/cancelados. Reactivación AUTOMÁTICA: llega un pedido open → vuelve a
 *  'activa' (pura derivación; no hay "resurgir"). */
export function deriveObraEstado(
  requests: ReadonlyArray<{ status: string }>,
): 'activa' | 'historial' {
  return requests.some((r) => r.status === 'open' || r.status === 'in_progress')
    ? 'activa'
    : 'historial';
}

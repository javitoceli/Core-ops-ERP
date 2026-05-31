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
// Módulo PURO (sin imports de servidor): seguro para componentes cliente.

import type { PriceRequestStatus, PriceRequestItemStatus } from '@/types';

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

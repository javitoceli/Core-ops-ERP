// ── app/dashboard/compras-a/solicitudes/carrilSummary.ts ────────────────────
// Helpers PUROS de resumen del tablero de carriles (fuente única §7): buckets de
// ítems vivos de un carril, estado de la barrita de la card (3 estados) y resumen
// de obra (suma de carriles). Los consumen ObrasPanel (card del panel izquierdo)
// y CarrilesBoard (avance global + conteo por carril) — sin duplicar la cuenta.

import type { CarrilVM } from './types';

export type Bucket = {
  conPrecio: number; esperando: number; porPedir: number; total: number;
  /** Ítems abiertos con precio BORRADOR (subconjunto de esperando/porPedir): el
   *  carril llega a "listo" con ellos, pero no cuentan como oficial. */
  borrador: number;
};

/** Buckets de los ítems VIVOS de un carril (ni superseded ni cancelados):
 *  con precio (resuelto) · esperando (pedido al proveedor) · por pedir. */
export function bucketCarril(c: CarrilVM): Bucket {
  const live = c.items.filter((i) => !i.superseded && i.status !== 'cancelled');
  let conPrecio = 0, esperando = 0, porPedir = 0, borrador = 0;
  for (const i of live) {
    if (i.status === 'resolved') conPrecio++;
    else if (i.askedAt) esperando++;
    else porPedir++;
    if (i.status === 'open' && i.draftPrice != null) borrador++;
  }
  return { conPrecio, esperando, porPedir, total: live.length, borrador };
}

/** Estado de la BARRITA del resumen de la card de obra. SÓLO 3 estados (el
 *  detalle fino proceso/prov vive en el tablero, no en la card):
 *   · noVisto = recién llegado, sin abrir → celeste con pulse ("abrime").
 *   · enCurso = en proceso o esperando proveedor → celeste sólido.
 *   · listo   = todos los ítems con precio → verde. Variante listoBorrador
 *     (algún precio es borrador, no oficial) → warn, mismo tono que la
 *     pastilla "Listo · N borradores" del tablero.
 *   · cancelado = no se dibuja en el resumen. */
export type CardBarState = 'noVisto' | 'enCurso' | 'listo' | 'listoBorrador' | 'cancelado';
export function carrilCardState(c: CarrilVM): CardBarState {
  if (c.stage === 'cancelado') return 'cancelado';
  if (c.stage === 'listo') return bucketCarril(c).borrador > 0 ? 'listoBorrador' : 'listo';
  if (c.isNew) return 'noVisto';
  return 'enCurso';
}

/** Resumen de obra para la card y el gadget "Cotización de la obra": suma de
 *  carriles NO cancelados. */
export type ObraSummary = {
  /** Pedidos no cancelados. */
  pedidos: number;
  /** Pedidos en etapa "listo". */
  listos: number;
  itemsConPrecio: number;
  itemsEsperando: number;
  itemsPorPedir: number;
  itemsTotal: number;
  /** % de cobertura (ítems con precio / total). */
  pct: number;
};
export function obraSummary(carriles: ReadonlyArray<CarrilVM>): ObraSummary {
  const activos = carriles.filter((c) => c.stage !== 'cancelado');
  let itemsConPrecio = 0, itemsEsperando = 0, itemsPorPedir = 0, itemsTotal = 0, listos = 0;
  for (const c of activos) {
    const b = bucketCarril(c);
    itemsConPrecio += b.conPrecio;
    itemsEsperando += b.esperando;
    itemsPorPedir += b.porPedir;
    itemsTotal += b.total;
    if (c.stage === 'listo') listos++;
  }
  const pct = itemsTotal > 0 ? Math.round((itemsConPrecio / itemsTotal) * 100) : 0;
  return { pedidos: activos.length, listos, itemsConPrecio, itemsEsperando, itemsPorPedir, itemsTotal, pct };
}

/** Próxima fecha de vencimiento entre los pedidos urgentes (la más cercana), o
 *  null. Para el aviso "N pedido(s) urgente(s) · vence DD/MM/AA" de la card. */
export function urgentSummary(carriles: ReadonlyArray<CarrilVM>): { count: number; nextDue: string | null } {
  const urg = carriles.filter((c) => c.isUrgent && c.stage !== 'cancelado');
  let nextDue: string | null = null;
  for (const c of urg) {
    if (!c.targetDate) continue;
    if (nextDue === null || c.targetDate < nextDue) nextDue = c.targetDate;
  }
  return { count: urg.length, nextDue };
}

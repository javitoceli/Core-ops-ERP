'use client';

import { createContext } from 'react';
import type {
  CaseRow, CaseLineRow, QuoteOptionRow, SelectionRow, ConsultationRow,
  ApprovalRow, PriceIndexValueRow, SegmentRow, SegmentCompositeShareRow,
  OrderRow, OrderItemRow, OrderArrivalRow, OrderInvoiceRow, LineMessageRow,
} from './types';

// ── Helpers ──────────────────────────────────────────────────────────────────

// §7 fuente única de formato: el monto ARS de display es el mismo del export
// (lib/comprasExport.printMoney) — una sola definición, dos nombres.
export { printMoney as fmt } from '@/lib/comprasExport';
import { printMoney as fmtMoney } from '@/lib/comprasExport';
export function fmtRev(n: number): string { return `Rev. ${String(n).padStart(2, '0')}`; }
export function pctStr(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',')) + '%';
}
export function fmtUsd(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? r.toLocaleString('es-AR') : r.toFixed(2).replace('.', ',');
}
// Fase 2.G — indicador de origen USD coherente con MoneyDual de Compras A:
// prefijo "USD" + 2 decimales (ej. "USD 25,66").
export function usdTag(n: number): string {
  return 'USD ' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

// A12 cerrado (§7 fuente única): el cálculo de neto efectivo USD vivo, override
// y rate efectivo vive UNA sola vez en lib/compras-b-strategy; acá sólo se
// re-exporta para los consumidores del área. (Antes había una copia inline.)
export { netUsdUnit, isOverride, effectiveRate, effectiveNetArs } from '@/lib/compras-b-strategy';
import { isOverride as isOverrideFn } from '@/lib/compras-b-strategy';

// Etiqueta del rate: override = "especial". Sigue global = el modo actual del global.
export function rateSourceLabel(opt: QuoteOptionRow, globalMode: 'auto' | 'manual'): string {
  if (opt.currency !== 'USD') return '';
  if (isOverrideFn(opt)) return 'especial';
  return globalMode === 'auto' ? 'global/auto' : 'global/manual';
}

// ── G.5 — SIGNO REFERIDO AL RESULTADO (fuente única de display) ────────────
// La derivación interna (resumen.ts, MP §5) mide COSTO: positivo = sobrecosto.
// En pantalla eso se leía al revés de lo intuitivo (un ahorro aparecía como
// "−$175.538"). La convención de DISPLAY se invierte una sola vez acá:
//     ahorro     → "+$175.538" en verde
//     sobrecosto → "−$123.790" en rojo
// El dato NO se toca (Gerencia y el resumen siguen consumiendo el signo de
// costo): sólo se invierte al escribirlo. Aplica a mejora/sobrecosto,
// desempeño y desvío de pago en todo Compras B. NO aplica a las comparaciones
// de PRECIO contra una referencia ("vs base −3,5%" en un slot), que son
// posición de precio y se leen literalmente.
/** Monto de RESULTADO a partir de un delta de COSTO (+ = sobrecosto). */
export function resultAmount(costDelta: number, money: (v: number) => string = fmtMoney): string {
  if (costDelta === 0) return money(0);
  return `${costDelta < 0 ? '+' : '−'}${money(Math.abs(costDelta))}`;
}
/** Porcentaje de RESULTADO a partir de un delta de COSTO en % (+ = sobrecosto). */
export function resultPct(costDeltaPct: number): string {
  if (Math.abs(costDeltaPct) < 0.05) return '0%';
  return `${costDeltaPct < 0 ? '+' : '−'}${pctStr(Math.abs(costDeltaPct))}`;
}
/** Tono del RESULTADO: ahorro verde, sobrecosto rojo, neutro apagado. */
export function resultCls(costDelta: number): string {
  return costDelta < 0 ? 'text-pos' : costDelta > 0 ? 'text-neg' : 'text-faint';
}

// ── Criterio sobrecosto/ahorro (§7 fuente única, Tanda 1.1) ─────────────────
// La selección se compara SIEMPRE contra el P. cotizado de referencia de la
// línea (nunca contra el slot más barato — eso es pista ★, no alarma).
// Tolerancia 0,1% para no marcar diferencias de redondeo.
export const OVERCOST_TOL = 0.001;
/** true si `value` supera lo cotizado más allá de la tolerancia. */
export const isOverCotizado = (value: number, cotizado: number): boolean =>
  cotizado > 0 && value > cotizado * (1 + OVERCOST_TOL);
/** true si `value` mejora lo cotizado más allá de la tolerancia. */
export const isUnderCotizado = (value: number, cotizado: number): boolean =>
  cotizado > 0 && value < cotizado * (1 - OVERCOST_TOL);

// §5 — catálogo canónico del chip de estado de la SOLICITUD (fuente única;
// antes vivía inline en el panel de obras — guardian Tanda C).
export const CASE_STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  pending_pricing:   { label: 'Carga precios',   cls: 'bg-warn-soft text-warn border-transparent' },
  strategy_review:   { label: 'Rev. estrategia', cls: 'bg-info-soft text-info border-transparent' },     // legacy
  strategy_approved: { label: 'Aprobado',        cls: 'bg-accent-soft text-accent-ink border-transparent' }, // legacy
  tracking:          { label: 'Seguimiento',     cls: 'bg-accent-soft text-accent-ink border-transparent' },
  closed:            { label: 'Cerrado',         cls: 'bg-raise text-muted border-transparent' },
  superseded:        { label: 'Reemplazado',     cls: 'bg-warn-soft text-warn border-transparent' },
};

export const REASON_LABEL: Record<string, string> = {
  marca_obligatoria:   'Marca obligatoria',
  mejor_plazo:         'Mejor plazo',
  proveedor_confiable: 'Proveedor confiable',
  urgencia:            'Urgencia',
  reemplazo_aprobado:  'Reemplazo aprobado',
  promo_valida:        'Promo válida',
  otro:                'Otro',
};

// ── Lock de la LÍNEA (reestructura B1, re-derivado en T2) ────────────────────
// Desde la mig 069 el lock real es POR TRAMO. Esto queda como estado de la
// línea COMPLETA: sólo se lockea cuando ya no le queda ningún tramo en
// cotización ('review' = su tramo espera a Gerencia; 'order' = todo en órdenes
// aprobadas). Lo usan los filtros de la planilla y la zona viva de Estrategia.
// La ETIQUETA del estado vive en `segments.segmentChip` — fuente única (MP §5).
export type LineLock = { kind: 'review' } | { kind: 'order'; orderNumber: number | null };

// ── Navegación en cascada (B8) ───────────────────────────────────────────────
// El rail (obra → solicitud → órdenes → pedidos) navega la interfaz al contexto
// clickeado: pestaña + orden/pedido a enfocar. token distingue clicks repetidos.
// Reestructura de seis pasos: 'request' (Solicitud — la bolsa) es el paso 1.
export type CaseStageKey = 'request' | 'pricing' | 'strategy' | 'orders' | 'tracking' | 'summary';
export type CaseNavRequest = {
  stage: CaseStageKey;
  approvalId?: string;
  orderId?: string;
  token: number;
};

// ── Optimistic UI (Tanda C) ──────────────────────────────────────────────────
// runAction: refleja la mutación al instante (optimistic) y la corre en
// background; cuando vuelve, reconcilia con reloadCase (reload acotado del caso),
// y si falla revierte recargando la verdad del server. Sin freeze de la UI ni
// refresh global.
export type RunAction = <T>(
  fn: () => Promise<T & { error?: string }>,
  optimistic?: () => void,
) => void;

// API de mutación optimista del caso (la implementa ComprasBClient sobre su
// estado local espejo; CasePanel la distribuye por contexto a los sub-paneles).
export type CaseMutateApi = {
  upsertSelections: (rows: SelectionRow[]) => void;
  upsertOptions: (rows: QuoteOptionRow[]) => void;
  removeOptions: (pred: (o: QuoteOptionRow) => boolean) => void;
  patchCase: (caseId: string, patch: Partial<CaseRow>) => void;
  addConsultation: (c: ConsultationRow) => void;
  patchConsultation: (id: string, patch: Partial<ConsultationRow>) => void;
  // Órdenes de compra (Tanda 2) — reflejo optimista de orden/llegada/factura.
  addOrder: (o: OrderRow, items: OrderItemRow[]) => void;
  patchOrder: (id: string, patch: Partial<OrderRow>) => void;
  removeOrder: (id: string) => void;
  addArrival: (a: OrderArrivalRow) => void;
  removeArrival: (id: string) => void;
  /** B6 — reflejo optimista del reprecio por ítem del pedido. */
  patchOrderItem: (id: string, patch: Partial<OrderItemRow>) => void;
  addInvoices: (rows: OrderInvoiceRow[]) => void;
  removeInvoice: (id: string) => void;
  // Hilo por línea Compras B ↔ OT (Tanda 3) — mensaje optimista + read-state.
  addLineMessage: (m: LineMessageRow) => void;
  patchLine: (lineId: string, patch: Partial<CaseLineRow>) => void;
  // Órdenes de compra (aprobaciones parciales, B1) — reflejo optimista.
  /** T2 — la orden se arma con TRAMOS (mig 069). */
  addApproval: (a: ApprovalRow, segmentIds: string[]) => void;
  patchApproval: (id: string, patch: Partial<ApprovalRow>) => void;
  /** G.3 — eliminar el registro de una orden devuelta (con sus líneas). */
  removeApproval: (id: string) => void;
  /** Tramos (T2, mig 069) — reflejo optimista del alta/edición del tramo. */
  upsertSegments: (rows: SegmentRow[]) => void;
  removeSegment: (id: string) => void;
  /** Reparto por compuesto (mig 076) — reflejo optimista de la asignación. */
  upsertShares: (rows: SegmentCompositeShareRow[]) => void;
  removeShares: (pred: (s: SegmentCompositeShareRow) => boolean) => void;
  /** Serie de índice (T1, mig 068) — reflejo optimista de la carga manual. */
  upsertIndexValues: (rows: PriceIndexValueRow[]) => void;
  removeIndexValue: (code: string, month: string, source: 'auto' | 'manual') => void;
  reloadCase: (caseId: string) => Promise<void>;
};

const noopMutate: CaseMutateApi = {
  upsertSelections: () => {}, upsertOptions: () => {}, removeOptions: () => {},
  patchCase: () => {}, addConsultation: () => {}, patchConsultation: () => {},
  addOrder: () => {}, patchOrder: () => {}, removeOrder: () => {},
  addArrival: () => {}, removeArrival: () => {}, patchOrderItem: () => {},
  addInvoices: () => {}, removeInvoice: () => {},
  addLineMessage: () => {}, patchLine: () => {},
  addApproval: () => {}, patchApproval: () => {}, removeApproval: () => {},
  upsertSegments: () => {}, removeSegment: () => {},
  upsertShares: () => {}, removeShares: () => {},
  upsertIndexValues: () => {}, removeIndexValue: () => {},
  reloadCase: async () => {},
};
export const CaseMutateContext = createContext<CaseMutateApi>(noopMutate);

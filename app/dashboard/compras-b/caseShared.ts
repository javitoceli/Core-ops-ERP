'use client';

import { createContext } from 'react';
import type {
  CaseRow, QuoteOptionRow, SelectionRow, ConsultationRow,
  ExecutionBatchRow, ExecutionBatchItemRow,
} from './types';

// ── Helpers ──────────────────────────────────────────────────────────────────

export function fmt(n: number): string { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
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
// prefijo "USD" + 2 decimales (ej. "USD 25,66"). El número grande sigue en ARS;
// esto es sólo el indicador chico. Mismo look que Compras A para que un precio
// USD no se vea distinto entre las dos áreas.
export function usdTag(n: number): string {
  return 'USD ' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// USD neto unitario = bruto × (1 − desc/100). Usar siempre que se muestre USD
// junto al ARS para reflejar el mismo descuento aplicado al neto ARS.
export function netUsdUnit(opt: QuoteOptionRow): number {
  const gross = opt.unit_price ?? 0;
  const disc = opt.discount_pct ?? 0;
  return gross * (1 - disc / 100);
}
// Semántica V1.5 (sin migración):
// - usd_rate_source === 'auto'   → "sigue al global" (live). Ignorar opt.usd_rate
//   stored para display y cálculo: usar siempre el globalUsdRate vigente.
// - usd_rate_source === 'manual' → override puntual. Usar opt.usd_rate stored.
// El stored opt.usd_rate de slots 'auto' es snapshot al momento del save —
// queda en DB para que server-side actions tengan algo razonable, pero el
// runtime UI siempre recalcula con el rate global vivo.
//
// DEUDA: persistir explícitamente "follows_global" vs "override" requeriría
// agregar una columna o un valor de enum. El mapeo actual auto/manual cumple.
function isOverride(opt: QuoteOptionRow): boolean {
  return opt.currency === 'USD' && opt.usd_rate_source === 'manual';
}
export function effectiveRate(opt: QuoteOptionRow, globalRate: number | null): number | null {
  if (opt.currency !== 'USD') return null;
  if (isOverride(opt)) return opt.usd_rate ?? null;
  return globalRate;
}
export function effectiveNetArs(opt: QuoteOptionRow, globalRate: number | null): number {
  if (opt.currency !== 'USD') return opt.net_price_ars ?? 0;
  const rate = effectiveRate(opt, globalRate);
  if (rate == null) return opt.net_price_ars ?? 0; // fallback al stored si no hay global
  return netUsdUnit(opt) * rate;
}
// Etiqueta del rate: override = "especial". Sigue global = el modo actual del global.
export function rateSourceLabel(opt: QuoteOptionRow, globalMode: 'auto' | 'manual'): string {
  if (opt.currency !== 'USD') return '';
  if (isOverride(opt)) return 'especial';
  return globalMode === 'auto' ? 'global/auto' : 'global/manual';
}

export const REASON_LABEL: Record<string, string> = {
  marca_obligatoria:   'Marca obligatoria',
  mejor_plazo:         'Mejor plazo',
  proveedor_confiable: 'Proveedor confiable',
  urgencia:            'Urgencia',
  reemplazo_aprobado:  'Reemplazo aprobado',
  promo_valida:        'Promo válida',
  otro:                'Otro',
};

// ── Optimistic UI (Tanda C) ──────────────────────────────────────────────────
// runAction: refleja la mutación al instante (optimistic) y la corre en
// background; cuando vuelve, reconcilia con reloadCase (reload acotado del caso),
// y si falla revierte recargando la verdad del server. Sin freeze de la UI ni
// refresh global. Mismo criterio que Compras A (PriceMutationContext + reloadView).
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
  addBatch: (b: ExecutionBatchRow) => void;
  removeBatch: (id: string) => void;
  patchBatch: (id: string, patch: Partial<ExecutionBatchRow>) => void;
  patchBatchItem: (id: string, patch: Partial<ExecutionBatchItemRow>) => void;
  reloadCase: (caseId: string) => Promise<void>;
};

const noopMutate: CaseMutateApi = {
  upsertSelections: () => {}, upsertOptions: () => {}, removeOptions: () => {},
  patchCase: () => {}, addConsultation: () => {}, patchConsultation: () => {},
  addBatch: () => {}, removeBatch: () => {}, patchBatch: () => {}, patchBatchItem: () => {},
  reloadCase: async () => {},
};
export const CaseMutateContext = createContext<CaseMutateApi>(noopMutate);

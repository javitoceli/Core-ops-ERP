// Helpers compartidos de cálculo de estrategia para Compras B / Gerencia.
//
// Se mantienen aislados acá para que la lógica de "neto efectivo USD vivo",
// detección de override, cómputo de cheapest/fastest/equilibrio y agregación
// estén en un solo lugar y no dupliquen entre la pantalla de Compras B y el
// dashboard ejecutivo de Gerencia.
//
// Semántica V1.5+:
// - usd_rate_source === 'auto'   → sigue al global vivo (recalcula con globalUsdRate)
// - usd_rate_source === 'manual' → override puntual (usa opt.usd_rate stored)

import type { QuoteOptionRow, SelectionRow } from '@/app/dashboard/compras-b/types';

export type StrategyKind = 'proposal' | 'min_price' | 'min_lead' | 'equilibrio';

// Firma ampliada a Pick<> para poder reusar la MISMA fórmula con valores vivos
// de un form (Á3.5, data-box del SlotEditor) sin duplicarla inline (§7).
export function netUsdUnit(opt: Pick<QuoteOptionRow, 'unit_price' | 'discount_pct'>): number {
  const gross = opt.unit_price ?? 0;
  const disc = opt.discount_pct ?? 0;
  return gross * (1 - disc / 100);
}

export function isOverride(opt: QuoteOptionRow): boolean {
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
  if (rate == null) return opt.net_price_ars ?? 0;
  return netUsdUnit(opt) * rate;
}

/** Pick the option for a given LINE (mig 059: la unidad es la línea de la
 *  planilla congelada) according to the strategy.
 *  - Respects fixed_manually (always wins; A1 mig 064 — el motivo es opcional).
 *  - 'proposal' uses the stored selection.
 *  - 'min_price' picks lowest effective ARS.
 *  - 'min_lead' picks lowest lead_time_days (fallback to cheapest if no leads).
 *  - 'equilibrio' picks fastest only if it saves > thresholdDays vs cheapest;
 *    else cheapest. Fallback: cheapest if data insufficient.
 */
export function pickOptionForStrategy(
  lineId: string,
  strategy: StrategyKind,
  options: QuoteOptionRow[],
  selections: SelectionRow[],
  globalRate: number | null,
  thresholdDays: number,
): QuoteOptionRow | null {
  const sel = selections.find((s) => s.line_id === lineId);
  // Fijado manual (toggle A1): siempre se respeta; el motivo es opcional.
  if (sel?.fixed_manually && sel.selected_option_id) {
    return options.find((o) => o.id === sel.selected_option_id) ?? null;
  }
  if (strategy === 'proposal') {
    return sel?.selected_option_id
      ? options.find((o) => o.id === sel.selected_option_id) ?? null
      : null;
  }
  const opts = options.filter((o) => o.line_id === lineId);
  if (opts.length === 0) return null;

  const cheapest = opts.reduce((a, b) => {
    const an = effectiveNetArs(a, globalRate);
    const bn = effectiveNetArs(b, globalRate);
    if (an <= 0) return b;
    if (bn <= 0) return a;
    return bn < an ? b : a;
  });
  const withLead = opts.filter((o) => o.lead_time_days != null);
  const fastest = withLead.length > 0
    ? withLead.reduce((a, b) => ((b.lead_time_days as number) < (a.lead_time_days as number) ? b : a))
    : null;

  if (strategy === 'min_price') return cheapest;
  if (strategy === 'min_lead')  return fastest ?? cheapest;
  // equilibrio
  if (fastest && cheapest.lead_time_days != null && fastest.lead_time_days != null) {
    const saved = (cheapest.lead_time_days as number) - (fastest.lead_time_days as number);
    return saved > thresholdDays ? fastest : cheapest;
  }
  return cheapest;
}

export type StrategyAggregate = {
  totalCotizado: number;
  totalElegido: number;
  diff: number;
  diffPct: number;
  maxLeadDays: number | null;
  itemsWithSavings: number;
  itemsWithOvercost: number;
  itemsManualFixed: number;
  itemsWithoutSelection: number;
  itemsCount: number;
  picks: Map<string, QuoteOptionRow | null>;
};

/** Compute aggregate stats for a given strategy across all lines.
 *  `cotizadoByItem` provides (qty_total, ref_unit_price_ars) per line id —
 *  multiplicadores ya aplicados y referencia congelada (purchase_case_lines). */
export function computeStrategyAggregate(
  itemIds: string[],
  cotizadoByItem: Map<string, { appliedQty: number; unitPriceCotizado: number }>,
  options: QuoteOptionRow[],
  selections: SelectionRow[],
  globalRate: number | null,
  strategy: StrategyKind,
  thresholdDays: number,
): StrategyAggregate {
  let totalCotizado = 0;
  let totalElegido  = 0;
  let maxLead: number | null = null;
  let savings = 0;
  let overcost = 0;
  let manualFixed = 0;
  let noSel = 0;
  const picks = new Map<string, QuoteOptionRow | null>();

  for (const id of itemIds) {
    const cot = cotizadoByItem.get(id);
    const cotTotal = cot ? cot.appliedQty * cot.unitPriceCotizado : 0;
    totalCotizado += cotTotal;

    const sel = selections.find((s) => s.line_id === id);
    const isFixed = !!sel?.fixed_manually;
    if (isFixed) manualFixed++;

    const pick = pickOptionForStrategy(id, strategy, options, selections, globalRate, thresholdDays);
    picks.set(id, pick);

    if (!pick) { noSel++; continue; }

    const eff = effectiveNetArs(pick, globalRate);
    const itemElegido = (cot?.appliedQty ?? 0) * eff;
    totalElegido += itemElegido;

    if (cotTotal > 0 && itemElegido < cotTotal * 0.999) savings++;
    if (cotTotal > 0 && itemElegido > cotTotal * 1.001) overcost++;
    if (pick.lead_time_days != null && (maxLead == null || pick.lead_time_days > maxLead)) {
      maxLead = pick.lead_time_days;
    }
  }

  const diff = totalElegido - totalCotizado;
  const diffPct = totalCotizado > 0 ? (diff / totalCotizado) * 100 : 0;
  return {
    totalCotizado, totalElegido, diff, diffPct,
    maxLeadDays: maxLead,
    itemsWithSavings: savings,
    itemsWithOvercost: overcost,
    itemsManualFixed: manualFixed,
    itemsWithoutSelection: noSel,
    itemsCount: itemIds.length,
    picks,
  };
}

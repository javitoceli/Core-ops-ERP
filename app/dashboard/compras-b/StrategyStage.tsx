'use client';

import { useMemo, useState, useContext } from 'react';
import type {
  CaseRow, EnrichedItem, QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
} from './types';
import {
  applyAutoRule, reopenStrategy, createConsultation, updateConsultationStatus,
  applyEquilibrioRule,
} from './actions';
import {
  fmt, pctStr, usdTag, netUsdUnit, effectiveNetArs, REASON_LABEL,
  CaseMutateContext, type RunAction,
} from './caseShared';

// ── ETAPA 2: STRATEGY ────────────────────────────────────────────────────────

export function StrategyStage(props: {
  purchaseCase: CaseRow;
  stats: { progressPct: number; pricedSubtotal: number; selectedTotal: number; diff: number; diffPct: number; manualFixCount: number; mandatoryBrandCount: number; overcostCount: number; savingCount: number; promoCount: number };
  rows: (EnrichedItem & { categoryName: string; subtotal: number })[];
  options: QuoteOptionRow[];
  selByItem: Map<string, SelectionRow>;
  consultations: ConsultationRow[];
  isPending: boolean;
  onAction: RunAction;
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  onSetStrategy: (s: 'min_price' | 'min_lead' | 'equilibrio' | null) => void;
  globalUsdRate: number | null;
  equilibrioThreshold: number;
  onSetEquilibrioThreshold: (n: number) => void;
  isApproved: boolean;
  approved: ApprovedItemRow[];
}) {
  const {
    purchaseCase, stats, rows, options, selByItem, consultations, isPending, onAction,
    activeStrategy, onSetStrategy, globalUsdRate, equilibrioThreshold, onSetEquilibrioThreshold,
    isApproved, approved,
  } = props;
  const mut = useContext(CaseMutateContext);

  const [consTarget, setConsTarget] = useState<'gerencia' | 'oficina_tecnica'>('gerencia');
  const [consType, setConsType] = useState('');
  const [consMessage, setConsMessage] = useState('');
  const [showReopen, setShowReopen] = useState(false);
  const [reopenReason, setReopenReason] = useState('');

  const approvedStatus = purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || purchaseCase.status === 'closed';
  const lockedFromCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded' || approvedStatus;

  // Por ítem: cheapest/fastest/selected con neto efectivo (USD live recalc) y
  // diferencias de plazo/precio relevantes para mostrar en la tabla.
  const itemReview = useMemo(() => {
    return rows.map((r) => {
      const opts = options.filter((o) => o.budget_item_id === r.id);
      const sel = selByItem.get(r.id);
      const selOpt = sel?.selected_option_id
        ? opts.find((o) => o.id === sel.selected_option_id) ?? null
        : null;
      // cheapest = menor neto efectivo (>0)
      const cheapest = opts.length > 0
        ? opts.reduce((a, b) => {
            const an = effectiveNetArs(a, globalUsdRate);
            const bn = effectiveNetArs(b, globalUsdRate);
            if (an <= 0) return b;
            if (bn <= 0) return a;
            return bn < an ? b : a;
          })
        : null;
      // fastest = menor lead_time (sólo entre los que tienen lead)
      const withLead = opts.filter((o) => o.lead_time_days != null);
      const fastest = withLead.length > 0
        ? withLead.reduce((a, b) => ((b.lead_time_days as number) < (a.lead_time_days as number) ? b : a))
        : null;

      const totalQuoted = r.subtotal;
      const selEffNet = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
      const totalChosen = selOpt ? r.applied_quantity * selEffNet : 0;
      const diff = totalChosen - totalQuoted;
      const diffPct = totalQuoted > 0 ? (diff / totalQuoted) * 100 : 0;

      // Diferencia de plazo según estrategia/selección
      let leadDiffLabel: string | null = null;
      if (selOpt && selOpt.lead_time_days != null) {
        if (cheapest && fastest && cheapest.id !== fastest.id) {
          if (selOpt.id === fastest.id && cheapest.lead_time_days != null) {
            const saved = (cheapest.lead_time_days as number) - (fastest.lead_time_days as number);
            if (saved > 0) leadDiffLabel = `−${saved}d vs menor precio`;
          } else if (selOpt.id === cheapest.id && fastest.lead_time_days != null) {
            const extra = (cheapest.lead_time_days as number) - (fastest.lead_time_days as number);
            if (extra > 0) leadDiffLabel = `+${extra}d vs menor plazo`;
          }
        }
      }

      // Explicación equilibrio (sólo informativa)
      let equiExplain: string | null = null;
      if (activeStrategy === 'equilibrio' && cheapest && fastest && cheapest.lead_time_days != null && fastest.lead_time_days != null) {
        const saved = (cheapest.lead_time_days as number) - (fastest.lead_time_days as number);
        if (saved > equilibrioThreshold) equiExplain = `Equilibrio: menor plazo, ahorra ${saved}d`;
        else equiExplain = `Equilibrio: menor precio, sólo +${saved}d`;
      }

      return {
        ...r,
        sel,
        selOpt,
        cheapest,
        fastest,
        totalQuoted,
        totalChosen,
        selEffNet,
        diff,
        diffPct,
        leadDiffLabel,
        equiExplain,
      };
    });
  }, [rows, options, selByItem, globalUsdRate, activeStrategy, equilibrioThreshold]);

  // Agrupar por categoría preservando orden por impacto (rows ya viene ordenado).
  const groupedReview = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, typeof itemReview>();
    for (const r of itemReview) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((cat) => {
      const items = map.get(cat)!;
      const totalCotCat = items.reduce((s, i) => s + i.totalQuoted, 0);
      const totalElegidoCat = items.reduce((s, i) => s + i.totalChosen, 0);
      return { cat, items, totalCotCat, totalElegidoCat };
    });
  }, [itemReview]);

  const itemsWithChoice = itemReview.filter((i) => i.selOpt);

  const maxLeadDays = useMemo(() => {
    let max = 0;
    for (const r of rows) {
      const sel = selByItem.get(r.id);
      if (sel?.selected_option_id) {
        const opt = options.find((o) => o.id === sel.selected_option_id);
        if (opt?.lead_time_days != null && opt.lead_time_days > max) max = opt.lead_time_days;
      }
    }
    return max || null;
  }, [rows, selByItem, options]);

  const itemsWithoutSelection = itemReview.filter((i) => !i.selOpt).length;

  // strategySummary: helper para futuro envío a Gerencia (V1.6 H).
  const strategySummary = useMemo(() => ({
    selectedStrategy: activeStrategy,
    equilibrioThresholdDays: activeStrategy === 'equilibrio' ? equilibrioThreshold : null,
    totals: {
      cotizado: stats.pricedSubtotal,
      elegido: stats.selectedTotal,
      diff: stats.diff,
      diffPct: stats.diffPct,
    },
    counts: {
      withChoice: itemsWithChoice.length,
      withoutChoice: itemsWithoutSelection,
      saving: stats.savingCount,
      overcost: stats.overcostCount,
      manualFix: stats.manualFixCount,
    },
    leadTime: { maxLeadDays },
    criticalOvercostItems: itemReview
      .filter((i) => i.selOpt && i.diff > 0)
      .slice()
      .sort((a, b) => b.diff - a.diff)
      .slice(0, 5)
      .map((i) => ({ id: i.id, designation: i.free_description, diff: i.diff, diffPct: i.diffPct })),
    criticalSavingsItems: itemReview
      .filter((i) => i.selOpt && i.diff < 0)
      .slice()
      .sort((a, b) => a.diff - b.diff)
      .slice(0, 5)
      .map((i) => ({ id: i.id, designation: i.free_description, diff: i.diff, diffPct: i.diffPct })),
    manualFixedItems: itemReview
      .filter((i) => i.sel?.fixed_manually && i.sel.reason)
      .map((i) => ({ id: i.id, designation: i.free_description, reason: i.sel?.reason })),
  }), [activeStrategy, equilibrioThreshold, stats, itemsWithChoice.length, itemsWithoutSelection, maxLeadDays, itemReview]);
  // Exposed in dev console for debugging hand-off; no real consumer yet.
  if (typeof window !== 'undefined') {
    (window as unknown as { __comprasBStrategySummary?: unknown }).__comprasBStrategySummary = strategySummary;
  }

  const strategyLabel = activeStrategy === 'min_price' ? 'Menor precio'
    : activeStrategy === 'min_lead' ? 'Menor plazo'
    : activeStrategy === 'equilibrio' ? `Equilibrio (umbral ${equilibrioThreshold}d)`
    : null;

  return (
    <div className="space-y-4">
      {/* Resumen */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4 space-y-3">
        <div className="flex items-baseline justify-between">
          <h3 className="text-[12px] font-semibold text-gray-800">Resumen de estrategia</h3>
          {strategyLabel && (
            <span className="text-[10px] font-medium rounded px-2 py-0.5 border bg-blue-50 text-blue-700 border-blue-200">
              Estrategia activa: {strategyLabel}
            </span>
          )}
        </div>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
          <Stat label="Total cotizado material" value={fmt(stats.pricedSubtotal)} />
          <Stat label="Total compra elegido"    value={fmt(stats.selectedTotal)} />
          <Stat
            label={stats.diff < 0 ? 'Ahorro' : 'Sobrecosto'}
            value={`${stats.diff < 0 ? '−' : '+'}${fmt(Math.abs(stats.diff))}`}
            sub={pctStr(Math.abs(stats.diffPct)) + ' vs cotizado'}
            color={stats.diff < 0 ? 'green' : stats.diff > 0 ? 'red' : 'gray'}
          />
          <Stat label="Plazo máximo elegido"     value={maxLeadDays != null ? `${maxLeadDays} días` : '—'} />
          <Stat label="Ítems con ahorro"         value={String(stats.savingCount)} sub="vs cotizado" color="green" />
          <Stat label="Ítems con sobrecosto"     value={String(stats.overcostCount)} sub="> 5% vs menor" color={stats.overcostCount > 0 ? 'red' : 'gray'} />
          <Stat label="Ítems sin selección"      value={String(itemsWithoutSelection)} color={itemsWithoutSelection > 0 ? 'red' : 'gray'} />
          <Stat label="Ítems fijados manualmente" value={String(stats.manualFixCount)} />
        </dl>
      </div>

      {/* Banner de reapertura cuando estado=strategy_review pero hay snapshots previos */}
      {!isApproved && approved.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50/40 px-3 py-2 text-[11px] text-amber-800">
          Estrategia reabierta — pendiente de nueva aprobación. Hay {approved.length} ítem{approved.length === 1 ? '' : 's'} de un snapshot anterior; al re-aprobar serán reemplazados.
        </div>
      )}

      {/* Estrategia automática */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
        <h3 className="text-[12px] font-semibold text-gray-800 mb-2">Estrategia automática</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => { onSetStrategy('min_price'); onAction(() => applyAutoRule(purchaseCase.id, 'min_price', globalUsdRate)); }}
            className={`rounded-md text-[11px] font-medium px-3 py-1.5 disabled:opacity-50 ${
              activeStrategy === 'min_price' ? 'bg-emerald-700 text-white ring-2 ring-emerald-300' : 'bg-emerald-600 hover:bg-emerald-700 text-white'
            }`}
          >
            ⚡ Aplicar menor precio
          </button>
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => { onSetStrategy('min_lead'); onAction(() => applyAutoRule(purchaseCase.id, 'min_lead', globalUsdRate)); }}
            className={`rounded-md text-[11px] font-medium px-3 py-1.5 disabled:opacity-50 ${
              activeStrategy === 'min_lead' ? 'bg-blue-700 text-white ring-2 ring-blue-300' : 'bg-blue-600 hover:bg-blue-700 text-white'
            }`}
          >
            ⏱ Aplicar menor plazo
          </button>
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => {
              onSetStrategy('equilibrio');
              onAction(() => applyEquilibrioRule(purchaseCase.id, equilibrioThreshold, globalUsdRate));
            }}
            className={`rounded-md text-[11px] font-medium px-3 py-1.5 disabled:opacity-50 ${
              activeStrategy === 'equilibrio' ? 'bg-purple-700 text-white ring-2 ring-purple-300' : 'bg-purple-600 hover:bg-purple-700 text-white'
            }`}
            title="Elige menor precio salvo que la opción más rápida ahorre más días que el umbral"
          >
            ⚖ Aplicar equilibrio
          </button>
          <label className="flex items-center gap-1.5 text-[10px] text-gray-600 ml-1">
            Umbral
            <input
              type="number" min={0} max={365}
              value={equilibrioThreshold}
              onChange={(e) => onSetEquilibrioThreshold(Math.max(0, parseInt(e.target.value, 10) || 0))}
              className="w-12 rounded border border-gray-200 px-1.5 py-0.5 text-[11px] text-right tabular-nums"
            />
            días
          </label>
          <span className="text-[10px] text-gray-400 ml-2">
            {isApproved ? 'Para modificar, reabrir estrategia.' : 'No pisa ítems fijados manualmente con motivo confirmado'}
          </span>
          {isApproved && (
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowReopen(true)}
              className="rounded-md bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1.5 ml-auto"
              title="Reabre la estrategia para permitir modificaciones. Requiere motivo."
            >
              ↻ Reabrir estrategia
            </button>
          )}
        </div>
        <p className="mt-2 text-[10px] text-gray-500 leading-relaxed">
          <strong>Equilibrio:</strong> si la opción más rápida llega más de <span className="tabular-nums">{equilibrioThreshold}</span> días antes que la más barata, elige la más rápida; si no, elige la más barata. Sin scoring, sin IA — regla simple y explicable.
        </p>
        {showReopen && (
          <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/60 px-3 py-3">
            <p className="text-[11px] font-semibold text-amber-800 mb-1">Reabrir estrategia</p>
            <p className="text-[10px] text-amber-700 mb-2">
              Vuelve a habilitar edición de precios y recálculo. El snapshot aprobado actual se conserva como histórico hasta la próxima aprobación.
            </p>
            <textarea
              value={reopenReason}
              onChange={(e) => setReopenReason(e.target.value)}
              rows={2}
              placeholder="Motivo (obligatorio): ej. cambio acordado por teléfono con Gerencia / proveedor sin stock / decisión de último momento / ajuste de plazo."
              className="w-full rounded border border-amber-200 px-2 py-1 text-[11px] mb-2"
            />
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setShowReopen(false); setReopenReason(''); }}
                className="text-[11px] text-gray-500 hover:text-gray-900 px-2 py-1"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={isPending || !reopenReason.trim()}
                onClick={() => onAction(async () => {
                  const r = await reopenStrategy(purchaseCase.id, reopenReason);
                  if (!('error' in r) || !r.error) {
                    setShowReopen(false);
                    setReopenReason('');
                    onSetStrategy(null);
                  }
                  return r;
                }, () => mut.patchCase(purchaseCase.id, { status: 'strategy_review', approved_at: null }))}
                className="rounded bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1"
              >
                Confirmar reapertura
              </button>
            </div>
          </div>
        )}
      </div>

      {/* Items con detalle agrupados por categoría — frozen snapshot si aprobado */}
      <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
        <div className="px-5 py-3 border-b border-gray-200 flex items-baseline justify-between">
          <h3 className="text-[12px] font-semibold text-gray-800">
            {isApproved ? 'Snapshot aprobado (congelado)' : 'Detalle por ítem'}
          </h3>
          <span className="text-[10px] text-gray-500">
            {isApproved
              ? `${approved.length} ítem${approved.length === 1 ? '' : 's'} aprobado${approved.length === 1 ? '' : 's'}`
              : `${itemsWithChoice.length} de ${itemReview.length} con selección`}
          </span>
        </div>
        {isApproved ? (
          <ApprovedSnapshotTable approved={approved} rowsLive={rows} />
        ) : groupedReview.length === 0 ? (
          <p className="px-5 py-6 text-[11px] text-gray-400 italic">Sin ítems materiales.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse min-w-[1280px]">
              <thead className="bg-gray-50/70 text-[9px] uppercase tracking-wider text-gray-500">
                <tr>
                  {/* Cotizado / referencia (compacto, pasivo) */}
                  <th className="text-left px-2 py-1 font-semibold sticky left-0 bg-gray-50/70 z-10">Designación</th>
                  <th className="text-right px-1 py-1 font-semibold">Cant.</th>
                  <th className="text-left px-1 py-1 font-semibold">Un.</th>
                  <th className="text-left px-1 py-1 font-semibold text-gray-400 bg-gray-100/60">Marca cot.</th>
                  <th className="text-left px-1 py-1 font-semibold text-gray-400 bg-gray-100/60">Prov. cot.</th>
                  <th className="text-right px-1 py-1 font-semibold text-gray-400 bg-gray-100/60">P.U. cot.</th>
                  <th className="text-right px-1 py-1 font-semibold text-gray-400 bg-gray-100/60">T. cot.</th>
                  {/* Elegido / estrategia (activo) */}
                  <th className="text-left px-1 py-1 font-semibold border-l border-gray-200 bg-emerald-50/30">Prov. elegido</th>
                  <th className="text-left px-1 py-1 font-semibold bg-emerald-50/30">Marca</th>
                  <th className="text-right px-1 py-1 font-semibold bg-emerald-50/30">P.U. eleg.</th>
                  <th className="text-right px-1 py-1 font-semibold bg-emerald-50/30">T. eleg.</th>
                  <th className="text-right px-1 py-1 font-semibold bg-emerald-50/30">Plazo</th>
                  <th className="text-right px-1 py-1 font-semibold">Δ $</th>
                  <th className="text-right px-1 py-1 font-semibold">Δ %</th>
                  <th className="text-left px-1 py-1 font-semibold">Estado</th>
                </tr>
              </thead>
              {groupedReview.map((g) => (
                <tbody key={g.cat}>
                  <tr className="bg-gray-50 border-t border-gray-200">
                    <td colSpan={15} className="px-3 py-1.5">
                      <div className="flex items-baseline justify-between">
                        <span className="text-[11px] font-semibold text-gray-700">{g.cat}</span>
                        <span className="text-[10px] text-gray-500 tabular-nums">
                          Cot {fmt(g.totalCotCat)} · Eleg {fmt(g.totalElegidoCat)} · {g.items.length} ítem{g.items.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </td>
                  </tr>
                  {g.items.map((r) => {
                    const isFixed = r.sel?.fixed_manually && r.sel.reason;
                    const fmtQty = (q: number) => Number.isInteger(q) ? String(q) : q.toFixed(2);
                    return (
                      <tr key={r.id} className="border-t border-gray-100 hover:bg-gray-50/40">
                        <td className="px-2 py-1 sticky left-0 bg-white z-10">
                          <div className="text-gray-900 truncate max-w-[200px]" title={r.free_description ?? ''}>
                            {r.free_description ?? '—'}
                          </div>
                        </td>
                        <td className="px-1 py-1 text-right tabular-nums text-gray-700">{fmtQty(r.applied_quantity)}</td>
                        <td className="px-1 py-1 text-gray-500">{r.unit_symbol ?? ''}</td>
                        <td className="px-1 py-1 text-gray-400 truncate max-w-[80px] bg-gray-50/40" title={r.quoted_brand ?? ''}>{r.quoted_brand ?? '—'}</td>
                        <td className="px-1 py-1 text-gray-400 truncate max-w-[100px] bg-gray-50/40" title={r.quoted_supplier_name ?? ''}>{r.quoted_supplier_name ?? '—'}</td>
                        <td className="px-1 py-1 text-right tabular-nums text-gray-500 bg-gray-50/40">{r.unit_price != null ? fmt(r.unit_price) : '—'}</td>
                        <td className="px-1 py-1 text-right tabular-nums text-gray-500 italic bg-gray-50/40">{fmt(r.totalQuoted)}</td>
                        <td className="px-1 py-1 text-gray-700 truncate max-w-[120px] border-l border-gray-200 bg-emerald-50/20" title={r.selOpt?.supplier_name_snapshot ?? ''}>
                          {r.selOpt ? (r.selOpt.supplier_name_snapshot ?? '—') : <span className="text-gray-300 italic">—</span>}
                        </td>
                        <td className="px-1 py-1 text-gray-700 truncate max-w-[80px] bg-emerald-50/20">
                          {r.selOpt
                            ? (r.selOpt.alt_brand
                                ? <span className="text-amber-600">↻ {r.selOpt.alt_brand}</span>
                                : (r.selOpt.brand ?? '—'))
                            : '—'}
                        </td>
                        <td className="px-1 py-1 text-right tabular-nums text-gray-700 bg-emerald-50/20">
                          {r.selOpt ? fmt(r.selEffNet) : '—'}
                          {r.selOpt?.currency === 'USD' && (
                            <div className="text-[8px] text-gray-400">({usdTag(netUsdUnit(r.selOpt))})</div>
                          )}
                        </td>
                        <td className="px-1 py-1 text-right tabular-nums text-gray-900 font-medium bg-emerald-50/20">
                          {r.selOpt ? fmt(r.totalChosen) : '—'}
                        </td>
                        <td className="px-1 py-1 text-right tabular-nums text-gray-700 bg-emerald-50/20">
                          {r.selOpt?.lead_time_days != null ? `${r.selOpt.lead_time_days}d` : <span className="text-gray-300">s/d</span>}
                          {r.leadDiffLabel && (
                            <div className="text-[8px] text-gray-400">{r.leadDiffLabel}</div>
                          )}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums ${r.diff < 0 ? 'text-emerald-600' : r.diff > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                          {r.selOpt ? `${r.diff < 0 ? '−' : r.diff > 0 ? '+' : ''}${fmt(Math.abs(r.diff))}` : '—'}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums ${r.diff < 0 ? 'text-emerald-600' : r.diff > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                          {r.selOpt ? pctStr(r.diffPct) : '—'}
                        </td>
                        <td className="px-1 py-1">
                          <div className="flex flex-col gap-0.5">
                            {isFixed ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-purple-50 text-purple-700 border-purple-200 w-fit" title={REASON_LABEL[r.sel!.reason!]}>
                                Fijado
                              </span>
                            ) : !r.selOpt ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-amber-50 text-amber-700 border-amber-200 w-fit">Sin sel.</span>
                            ) : r.diff < 0 ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-emerald-50 text-emerald-700 border-emerald-200 w-fit">Ahorro</span>
                            ) : r.diff > 0 ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-red-50 text-red-700 border-red-200 w-fit">Sobrecosto</span>
                            ) : (
                              <span className="text-[9px] text-gray-400">Igual</span>
                            )}
                            {r.equiExplain && (
                              <span className="text-[8px] text-purple-600 truncate max-w-[120px]" title={r.equiExplain}>{r.equiExplain}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              ))}
            </table>
          </div>
        )}
      </div>

      {/* Consultas — formulario estructurado, no chat */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
        <div className="flex items-baseline justify-between mb-2">
          <h3 className="text-[12px] font-semibold text-gray-800">Consultas puntuales</h3>
          <span className="text-[10px] text-gray-400">Sin chat libre — sólo consultas concretas con destinatario y tipo.</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-2">
          <label className="block">
            <span className="text-[9px] text-gray-400 block">Destinatario</span>
            <select value={consTarget} onChange={(e) => setConsTarget(e.target.value as 'gerencia' | 'oficina_tecnica')}
                    className="w-full rounded border border-gray-200 px-2 py-1 text-[11px]">
              <option value="gerencia">Gerencia</option>
              <option value="oficina_tecnica">Oficina Técnica</option>
              {/* TODO: Compras A / Pañol cuando existan */}
            </select>
          </label>
          <label className="block">
            <span className="text-[9px] text-gray-400 block">Tipo</span>
            <input value={consType} onChange={(e) => setConsType(e.target.value)}
                   placeholder="pliego / plazo / urgencia / cambio…"
                   className="w-full rounded border border-gray-200 px-2 py-1 text-[11px]" />
          </label>
          <label className="block">
            <span className="text-[9px] text-gray-400 block">Acción</span>
            <button
              type="button" disabled={isPending || !consMessage.trim()}
              onClick={() => onAction(async () => {
                const r = await createConsultation({
                  caseId: purchaseCase.id, target: consTarget,
                  consultationType: consType, message: consMessage,
                });
                if (!('error' in r) || !r.error) { setConsMessage(''); setConsType(''); }
                return r;
              }, () => mut.addConsultation({
                id: `tmp-${crypto.randomUUID()}`,
                case_id: purchaseCase.id,
                target: consTarget,
                consultation_type: consType.trim() || null,
                message: consMessage.trim(),
                budget_item_ids: [],
                status: 'abierta',
                response: null,
                created_at: new Date().toISOString(),
                resolved_at: null,
              }))}
              className="w-full rounded bg-gray-800 hover:bg-gray-700 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Enviar consulta
            </button>
          </label>
        </div>
        <textarea value={consMessage} onChange={(e) => setConsMessage(e.target.value)} rows={2}
                  placeholder="Mensaje breve (1-2 párrafos máximo)"
                  className="w-full rounded border border-gray-200 px-2 py-1 text-[11px] mb-1" />
        <p className="text-[9px] text-gray-400 mb-3">
          Deuda: asociar ítems específicos en próxima versión (V1.2).
        </p>

        {consultations.length === 0 ? (
          <p className="text-[11px] text-gray-400 italic">Sin consultas registradas.</p>
        ) : (
          <ul className="space-y-2">
            {consultations.map((c) => (
              <li key={c.id} className="rounded border border-gray-100 bg-gray-50/40 px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-medium text-gray-700">→ {c.target === 'gerencia' ? 'Gerencia' : 'Oficina Técnica'}</span>
                    {c.consultation_type && <span className="ml-1.5 text-gray-400">[{c.consultation_type}]</span>}
                    <span className={[
                      'ml-2 text-[9px] rounded px-1 py-0.5 border',
                      c.status === 'abierta'    ? 'bg-amber-50 text-amber-700 border-amber-200' :
                      c.status === 'respondida' ? 'bg-blue-50 text-blue-700 border-blue-200'    :
                                                  'bg-gray-100 text-gray-500 border-gray-200',
                    ].join(' ')}>{c.status}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {c.status !== 'cerrada' && (
                      <>
                        {c.status === 'abierta' && (
                          <button onClick={() => onAction(() => updateConsultationStatus(c.id, 'respondida'), () => mut.patchConsultation(c.id, { status: 'respondida' }))} className="text-[10px] text-blue-600 hover:underline">Marcar respondida</button>
                        )}
                        <button onClick={() => onAction(() => updateConsultationStatus(c.id, 'cerrada'), () => mut.patchConsultation(c.id, { status: 'cerrada' }))} className="text-[10px] text-gray-500 hover:underline">Cerrar</button>
                      </>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-gray-700">{c.message}</p>
                {c.response && <p className="mt-1 text-gray-600 italic">↳ {c.response}</p>}
              </li>
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

// ── V1.7 ApprovedSnapshotTable: vista congelada del snapshot aprobado ──────
// Lee directo de purchase_approved_items. No depende de globalUsdRate ni de
// quote_options/selections live: lo aprobado está congelado.

function ApprovedSnapshotTable({
  approved,
  rowsLive,
}: {
  approved: ApprovedItemRow[];
  rowsLive: (EnrichedItem & { categoryName: string; subtotal: number })[];
}) {
  // Indexar item live por id para sacar cotizado de referencia (con multiplicadores)
  const liveById = useMemo(() => new Map(rowsLive.map((r) => [r.id, r])), [rowsLive]);

  // Agrupar por categoría tomando del snapshot. Si no hay category_name_snapshot,
  // caer al item live; si tampoco, "—".
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, ApprovedItemRow[]>();
    for (const a of approved) {
      const live = a.budget_item_id ? liveById.get(a.budget_item_id) : undefined;
      const cat = a.category_name_snapshot ?? live?.categoryName ?? '—';
      if (!map.has(cat)) { order.push(cat); map.set(cat, []); }
      map.get(cat)!.push(a);
    }
    return order.map((cat) => {
      const items = map.get(cat)!;
      const totalAprobado = items.reduce((s, a) => s + (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0), 0);
      const totalCotizado = items.reduce((s, a) => {
        const live = a.budget_item_id ? liveById.get(a.budget_item_id) : undefined;
        return s + (live ? live.subtotal : 0);
      }, 0);
      return { cat, items, totalAprobado, totalCotizado };
    });
  }, [approved, liveById]);

  if (approved.length === 0) {
    return <p className="px-5 py-6 text-[11px] text-gray-400 italic">No hay snapshot aprobado.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] border-collapse min-w-[1100px]">
        <thead className="bg-gray-50/70 text-[9px] uppercase tracking-wider text-gray-500">
          <tr>
            <th className="text-left px-2 py-1 font-semibold sticky left-0 bg-gray-50/70 z-10">Designación</th>
            <th className="text-right px-1 py-1 font-semibold">Cant.</th>
            <th className="text-left px-1 py-1 font-semibold">Un.</th>
            <th className="text-left px-1 py-1 font-semibold">Proveedor</th>
            <th className="text-left px-1 py-1 font-semibold">Marca</th>
            <th className="text-right px-1 py-1 font-semibold">P.U. neto</th>
            <th className="text-right px-1 py-1 font-semibold">Total</th>
            <th className="text-right px-1 py-1 font-semibold">Plazo</th>
            <th className="text-left px-1 py-1 font-semibold">Origen</th>
            <th className="text-left px-1 py-1 font-semibold">Motivo</th>
          </tr>
        </thead>
        {grouped.map((g) => (
          <tbody key={g.cat}>
            <tr className="bg-gray-50 border-t border-gray-200">
              <td colSpan={10} className="px-3 py-1.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-semibold text-gray-700">{g.cat}</span>
                  <span className="text-[10px] text-gray-500 tabular-nums">
                    Cot {fmt(g.totalCotizado)} · Aprob {fmt(g.totalAprobado)} · {g.items.length} ítem{g.items.length === 1 ? '' : 's'}
                  </span>
                </div>
              </td>
            </tr>
            {g.items.map((a) => {
              const total = (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
              const fmtQty = (q: number) => Number.isInteger(q) ? String(q) : q.toFixed(2);
              const netUsdU = a.currency === 'USD'
                ? (a.unit_price_approved ?? 0) * (1 - (a.discount_pct_approved ?? 0) / 100)
                : null;
              return (
                <tr key={a.id} className="border-t border-gray-100">
                  <td className="px-2 py-1 sticky left-0 bg-white z-10">
                    <div className="text-gray-900 truncate max-w-[240px]" title={a.designation_snapshot}>
                      {a.designation_snapshot}
                    </div>
                  </td>
                  <td className="px-1 py-1 text-right tabular-nums text-gray-700">{fmtQty(a.quantity_approved ?? 0)}</td>
                  <td className="px-1 py-1 text-gray-500">{a.unit_symbol_snapshot ?? ''}</td>
                  <td className="px-1 py-1 text-gray-700 truncate max-w-[140px]" title={a.supplier_name_snapshot ?? ''}>
                    {a.supplier_name_snapshot ?? '—'}
                  </td>
                  <td className="px-1 py-1 text-gray-700 truncate max-w-[100px]">{a.brand_snapshot ?? '—'}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-gray-700">
                    {fmt(a.net_price_ars_approved ?? 0)}
                    {a.currency === 'USD' && netUsdU != null && (
                      <div className="text-[8px] text-gray-400">({usdTag(netUsdU)}{a.usd_rate_used ? ` @ ${a.usd_rate_used}` : ''})</div>
                    )}
                  </td>
                  <td className="px-1 py-1 text-right tabular-nums text-gray-900 font-medium">{fmt(total)}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-gray-700">
                    {a.lead_time_days_approved != null ? `${a.lead_time_days_approved}d` : <span className="text-gray-300">s/d</span>}
                  </td>
                  <td className="px-1 py-1 text-gray-500">{a.currency}</td>
                  <td className="px-1 py-1 text-gray-600 truncate max-w-[160px]" title={a.reason_text ?? ''}>
                    {a.reason ? (
                      <span className="text-[9px] rounded px-1 py-0.5 border bg-purple-50 text-purple-700 border-purple-200">
                        {REASON_LABEL[a.reason] ?? a.reason}
                      </span>
                    ) : <span className="text-gray-300">—</span>}
                  </td>
                </tr>
              );
            })}
          </tbody>
        ))}
      </table>
    </div>
  );
}

// ── Stat (UI atom) ──────────────────────────────────────────────────────────

function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: 'green' | 'red' | 'gray' }) {
  const cls = color === 'green' ? 'text-emerald-700' : color === 'red' ? 'text-red-600' : 'text-gray-900';
  return (
    <div>
      <p className="text-[9px] text-gray-400 uppercase tracking-wider">{label}</p>
      <p className={`mt-0.5 text-ui-body font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="text-[9px] text-gray-400 tabular-nums">{sub}</p>}
    </div>
  );
}

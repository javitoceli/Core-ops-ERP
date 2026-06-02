'use client';

import { useMemo, useState } from 'react';
import type {
  ProjectRow, RevisionRow, CaseRow, EnrichedItem, SupplierLite,
  QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
  ExecutionBatchRow, ExecutionBatchItemRow,
} from './types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import {
  fmt, fmtRev, pctStr, effectiveNetArs,
  CaseMutateContext, type RunAction, type CaseMutateApi,
} from './caseShared';
import { FlowPanel } from './FlowPanel';
import { PricingStage } from './PricingStage';
import { StrategyStage } from './StrategyStage';
import { ExecutionStage } from './ExecutionStage';

// Re-export para consumidores externos (ComprasBClient importa el tipo desde acá).
export type { CaseMutateApi, RunAction } from './caseShared';

// ── Component ────────────────────────────────────────────────────────────────

type Stage = 'pricing' | 'strategy' | 'tracking';

type Props = {
  project: ProjectRow;
  revision: RevisionRow;
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  items: EnrichedItem[];                   // ya con cantidades aplicadas y referencia cotizada
  sectionByCat: Map<string, string>;       // catalog_category_id → cost_type
  catNameMap: Map<string, string>;         // catalog_category_id → name
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
  focusMode: boolean;
  onToggleFocus: () => void;
  usdRateInfo: UsdRateInfo;
  execBatches: ExecutionBatchRow[];
  execBatchItems: ExecutionBatchItemRow[];
  caseMutate: CaseMutateApi;
};

export default function CasePanel(props: Props) {
  const {
    project, revision, purchaseCase, suppliers, items, sectionByCat, catNameMap,
    options, selections, approved, consultations, focusMode, onToggleFocus,
    usdRateInfo, execBatches, execBatchItems, caseMutate,
  } = props;

  const [stage, setStage] = useState<Stage>('pricing');
  const [error, setError] = useState<string | null>(null);
  // Tanda C — Optimistic UI: ya no hay startTransition que congele el panel.
  // Las mutaciones reflejan al instante y reconcilian con reloadCase. isPending
  // queda en false (los bloqueos reales por estado del caso usan lockedCase/
  // isApproved, no un pending transitorio).
  const isPending = false;
  const [activeStrategy, setActiveStrategy] = useState<'min_price' | 'min_lead' | 'equilibrio' | null>(null);
  const [equilibrioThreshold, setEquilibrioThreshold] = useState<number>(2);

  // ── USD rate global por caso ─────────────────────────────────────────────
  // - Modo 'auto': usa el valor traído server-side (BCRA via dolarapi).
  // - Modo 'manual': el usuario fija un valor que aplica a todos los slots USD
  //   sin override puntual.
  // - Por defecto, si la fuente automática está disponible, arranca en 'auto'.
  const [usdMode, setUsdMode] = useState<'auto' | 'manual'>(usdRateInfo.available ? 'auto' : 'manual');
  const [manualRate, setManualRate] = useState<string>(
    usdRateInfo.rate != null ? String(usdRateInfo.rate) : ''
  );
  const globalUsdRate: number | null = usdMode === 'auto'
    ? usdRateInfo.rate
    : (parseFloat(manualRate) || null);

  const okGerencia = purchaseCase.status === 'strategy_approved'
                  || purchaseCase.status === 'tracking'
                  || purchaseCase.status === 'closed';
  const urgentOk   = !!purchaseCase.urgent_authorization_at;
  const trackingUnlocked = okGerencia || urgentOk;

  // V1.7: modo aprobado/congelado → mostrar snapshot inmutable; no recalcular
  // con globalUsdRate vivo, no permitir auto-rules ni edición.
  const isApproved = okGerencia;

  // ── Items materiales ordenados por impacto económico ─────────────────────
  // 1) excluir Mano de Obra
  // 2) ordenar categorías por total decreciente, ítems dentro por subtotal decreciente

  type ItemRow = EnrichedItem & { categoryName: string; categoryId: string | null; subtotal: number };

  const rows: ItemRow[] = useMemo(() => {
    const list: ItemRow[] = [];
    for (const it of items) {
      const ct = it.subcategory_key ? sectionByCat.get(it.subcategory_key) : null;
      if (ct === 'labor') continue;  // no MdO
      const catName = it.subcategory_key ? (catNameMap.get(it.subcategory_key) ?? '—') : '—';
      list.push({
        ...it,
        categoryName: catName,
        categoryId: it.subcategory_key,
        // subtotal cotizado = cantidad APLICADA × precio cotizado (con multiplicadores)
        subtotal: it.applied_subtotal,
      });
    }
    // total por categoría
    const catTotal = new Map<string, number>();
    for (const r of list) catTotal.set(r.categoryName, (catTotal.get(r.categoryName) ?? 0) + r.subtotal);
    list.sort((a, b) => {
      const tb = (catTotal.get(b.categoryName) ?? 0) - (catTotal.get(a.categoryName) ?? 0);
      if (tb !== 0) return tb;
      if (a.categoryName !== b.categoryName) return a.categoryName.localeCompare(b.categoryName);
      return b.subtotal - a.subtotal;
    });
    return list;
  }, [items, sectionByCat, catNameMap]);

  const totalMaterial = rows.reduce((s, r) => s + r.subtotal, 0);

  // selecciones por item
  const selByItem = useMemo(() => new Map(selections.map((s) => [s.budget_item_id, s])), [selections]);
  const optsByItem = useMemo(() => {
    const m = new Map<string, QuoteOptionRow[]>();
    for (const o of options) {
      if (!m.has(o.budget_item_id)) m.set(o.budget_item_id, []);
      m.get(o.budget_item_id)!.push(o);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.slot - b.slot);
    return m;
  }, [options]);

  // Stats agregados
  const stats = useMemo(() => {
    let pricedSubtotal = 0;
    let selectedTotal  = 0;
    let manualFixCount = 0;
    let mandatoryBrandCount = 0;
    let overcostCount = 0;
    let savingCount = 0;
    let promoCount = 0;
    for (const r of rows) {
      const sel = selByItem.get(r.id);
      if (sel?.selected_option_id) {
        const opt = options.find((o) => o.id === sel.selected_option_id);
        if (opt) {
          pricedSubtotal += r.subtotal;
          // Total elegido = cantidad APLICADA × neto efectivo (USD live recalc)
          const effOpt = effectiveNetArs(opt, globalUsdRate);
          const selSub = r.applied_quantity * effOpt;
          selectedTotal += selSub;
          if (sel.fixed_manually) manualFixCount++;
          if (sel.reason === 'marca_obligatoria') mandatoryBrandCount++;
          if (sel.reason === 'promo_valida' || sel.reason === 'urgencia') promoCount++;
          // Ahorro vs cotizado
          if (selSub < r.subtotal * 0.999) savingCount++;
          // Compara contra menor opción cargada para ese item (efectivo)
          const opts = optsByItem.get(r.id) ?? [];
          const minNet = opts.reduce((m, o) => {
            const eff = effectiveNetArs(o, globalUsdRate);
            return eff > 0 && (m === 0 || eff < m) ? eff : m;
          }, 0);
          if (minNet > 0 && effOpt > minNet * 1.05) overcostCount++;
        }
      }
    }
    return {
      progressPct: totalMaterial > 0 ? (pricedSubtotal / totalMaterial) * 100 : 0,
      pricedSubtotal,
      selectedTotal,
      diff: selectedTotal - pricedSubtotal,
      diffPct: pricedSubtotal > 0 ? ((selectedTotal - pricedSubtotal) / pricedSubtotal) * 100 : 0,
      manualFixCount, mandatoryBrandCount, overcostCount, savingCount, promoCount,
    };
  }, [rows, selByItem, options, optsByItem, totalMaterial, globalUsdRate]);

  // V1.7 — estadísticas calculadas DESDE EL SNAPSHOT APROBADO. Se usan en lugar
  // de `stats` cuando isApproved=true. No depende de globalUsdRate ni de
  // selections/options live: una vez aprobado, los números están congelados.
  const approvedStats = useMemo(() => {
    if (!isApproved) return null;
    let cotizado = 0;
    let elegido  = 0;
    let savingCount = 0;
    let overcostCount = 0;
    let manualFixCount = 0;
    let maxLeadDays = 0;
    const itemById = new Map(rows.map((r) => [r.id, r]));
    for (const a of approved) {
      const itemTotal = (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
      elegido += itemTotal;
      // DEUDA: quantity_approved hoy es budget_items.quantity_base sin
      // multiplicadores. Cotizado lo derivamos del item live (con multiplicadores)
      // para mantener consistencia con la grilla. Mismatch posible si los
      // multiplicadores != 1 hasta que approveStrategy guarde applied_quantity.
      const live = itemById.get(a.budget_item_id ?? '');
      const cot = live ? live.subtotal : 0;
      cotizado += cot;
      if (cot > 0 && itemTotal < cot * 0.999) savingCount++;
      if (cot > 0 && itemTotal > cot * 1.05)  overcostCount++;
      if (a.reason) manualFixCount++;
      if (a.lead_time_days_approved != null && a.lead_time_days_approved > maxLeadDays) {
        maxLeadDays = a.lead_time_days_approved;
      }
    }
    const diff = elegido - cotizado;
    const diffPct = cotizado > 0 ? (diff / cotizado) * 100 : 0;
    return {
      cotizado, elegido, diff, diffPct,
      savingCount, overcostCount, manualFixCount,
      maxLeadDays: maxLeadDays || null,
      withChoice: approved.length,
    };
  }, [isApproved, approved, rows]);

  // Stats efectivos: cuando aprobado, usa snapshot; si no, vive recálculo.
  const effStats = useMemo(() => {
    if (isApproved && approvedStats) {
      return {
        ...stats,
        pricedSubtotal: approvedStats.cotizado,
        selectedTotal:  approvedStats.elegido,
        diff:           approvedStats.diff,
        diffPct:        approvedStats.diffPct,
        savingCount:    approvedStats.savingCount,
        overcostCount:  approvedStats.overcostCount,
        manualFixCount: approvedStats.manualFixCount,
        progressPct:    100,
      };
    }
    return stats;
  }, [isApproved, approvedStats, stats]);

  // Críticos pendientes: top 5 ítems sin selección por subtotal — GLOBAL,
  // no recortados a la categoría más pesada. (V1.3 fix)
  const criticalPending = useMemo(() => {
    return rows
      .filter((r) => !selByItem.get(r.id)?.selected_option_id)
      .slice()
      .sort((a, b) => b.subtotal - a.subtotal)
      .slice(0, 5);
  }, [rows, selByItem]);

  // runAction: optimismo inmediato + acción en background + reconciliación
  // acotada al caso. Si la acción falla, reloadCase revierte a la verdad del
  // server. Nunca congela la UI ni dispara refresh global.
  const runAction: RunAction = (fn, optimistic) => {
    setError(null);
    optimistic?.();
    void (async () => {
      const r = await fn();
      if (r && 'error' in r && r.error) {
        setError(r.error as string);
        await caseMutate.reloadCase(purchaseCase.id);
        return;
      }
      await caseMutate.reloadCase(purchaseCase.id);
    })();
  };

  const isSuperseded = (purchaseCase.status as string) === 'superseded';
  const isReplacement = !!revision.replaces_revision_id;

  return (
    <CaseMutateContext.Provider value={caseMutate}>
    <div className="px-6 py-5">
      {isSuperseded && (
        <div className="mb-3 rounded-md border border-amber-300 bg-amber-50 px-4 py-2 text-xs text-amber-800">
          <strong>Caso pausado por reemplazo:</strong> esta revisión fue reemplazada por una nueva por cambio de alcance.
          La carga histórica queda consultable pero las ediciones operativas están restringidas.
        </div>
      )}
      {isReplacement && !isSuperseded && (
        <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-4 py-2 text-xs text-amber-700">
          Esta es una <strong>revisión de reemplazo</strong> de una revisión anterior.
        </div>
      )}
      {isApproved && (
        <div className="mb-3 rounded-md border border-emerald-200 bg-emerald-50/60 px-4 py-2 text-[12px] text-emerald-800 flex items-center justify-between gap-3 flex-wrap">
          <span>
            <strong>Estrategia aprobada</strong> — los precios aprobados están congelados en el snapshot. Cambios al dólar o a las opciones <em>no</em> modifican esta aprobación.
          </span>
          <span className="text-[10px] text-emerald-700">Pestaña Estrategia → Reabrir estrategia para editar.</span>
        </div>
      )}
      {/* Breadcrumb + Focus toggle */}
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="text-[11px] text-gray-500">
          <span className="text-gray-400">Compras B</span>
          <span className="mx-1.5 text-gray-300">/</span>
          <span className="text-gray-700 font-medium">{project.name}</span>
          <span className="mx-1.5 text-gray-300">/</span>
          <span className="text-gray-700 font-mono">{fmtRev(revision.revision_number)}</span>
        </div>
        <button
          type="button"
          onClick={onToggleFocus}
          className="text-[11px] text-gray-500 hover:text-gray-900 border border-gray-200 rounded px-2 py-1"
        >
          {focusMode ? '‹‹ Salir de foco' : '›› Modo foco'}
        </button>
      </div>

      {/* Flujo de revisión — panel superior consolidado */}
      <FlowPanel
        purchaseCase={purchaseCase}
        isPending={isPending}
        onAction={runAction}
        globalUsdRate={globalUsdRate}
      />

      {/* Resumen banner — congelado cuando isApproved */}
      <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card label="Total cotizado material" value={fmt(totalMaterial)} sub={`${rows.length} ítem${rows.length === 1 ? '' : 's'} material`} />
        {isApproved ? (
          <Card
            label="Avance"
            value="Aprobado"
            accent="green"
            sub={`${approved.length} ítem${approved.length === 1 ? '' : 's'} congelados`}
          />
        ) : (
          <ProgressCard
            pct={stats.progressPct}
            itemsTotal={rows.length}
            itemsSelected={Array.from(selByItem.values()).filter((s) => s.selected_option_id).length}
            itemsNoPrices={rows.filter((r) => (optsByItem.get(r.id) ?? []).length === 0).length}
            itemsFixed={stats.manualFixCount}
          />
        )}
        <Card
          label={isApproved ? 'Total compra aprobado' : 'Total compra elegido'}
          value={fmt(effStats.selectedTotal)}
          sub={isApproved ? 'snapshot inmutable' : pctStr(stats.progressPct) + ' avance'}
        />
        <Card
          label={isApproved
            ? (effStats.diff < 0 ? 'Ahorro aprobado' : 'Sobrecosto aprobado')
            : (effStats.diff < 0 ? 'Ahorro estimado' : 'Sobrecosto estimado')}
          value={`${effStats.diff < 0 ? '−' : '+'}${fmt(Math.abs(effStats.diff))}`}
          accent={effStats.diff < 0 ? 'green' : effStats.diff > 0 ? 'red' : 'gray'}
          sub={pctStr(Math.abs(effStats.diffPct)) + ' vs cotizado'}
        />
      </div>

      {/* USD rate global — visible en pricing/strategy */}
      {stage !== 'tracking' && (
        <UsdRatePanel
          info={usdRateInfo}
          mode={usdMode}
          manualRate={manualRate}
          onChangeMode={setUsdMode}
          onChangeManualRate={setManualRate}
          isApproved={isApproved}
        />
      )}

      {/* Tabs */}
      <div className="mb-4 border-b border-gray-200 flex gap-1">
        <Tab active={stage === 'pricing'}  onClick={() => setStage('pricing')}>1. Cargar precios</Tab>
        <Tab active={stage === 'strategy'} onClick={() => setStage('strategy')}>2. Estrategia</Tab>
        <Tab active={stage === 'tracking'} onClick={() => setStage('tracking')} disabled={!trackingUnlocked}>
          3. Ejecución / Seguimiento {!trackingUnlocked && '🔒'}
        </Tab>
      </div>

      {error && (
        <div className="mb-3 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>
      )}

      {stage === 'pricing'  && (
        <PricingStage
          rows={rows}
          totalMaterial={totalMaterial}
          purchaseCase={purchaseCase}
          suppliers={suppliers}
          optsByItem={optsByItem}
          selByItem={selByItem}
          isPending={isPending}
          onAction={runAction}
          criticalPending={criticalPending}
          stats={stats}
          activeStrategy={activeStrategy}
          caseId={purchaseCase.id}
          globalUsdRate={globalUsdRate}
          globalUsdMode={usdMode}
          equilibrioThreshold={equilibrioThreshold}
        />
      )}
      {stage === 'strategy' && (
        <StrategyStage
          purchaseCase={purchaseCase}
          stats={effStats}
          rows={rows}
          options={options}
          selByItem={selByItem}
          consultations={consultations}
          isPending={isPending}
          onAction={runAction}
          activeStrategy={activeStrategy}
          onSetStrategy={setActiveStrategy}
          globalUsdRate={globalUsdRate}
          equilibrioThreshold={equilibrioThreshold}
          onSetEquilibrioThreshold={setEquilibrioThreshold}
          isApproved={isApproved}
          approved={approved}
        />
      )}
      {stage === 'tracking' && (
        <ExecutionStage
          purchaseCase={purchaseCase}
          approved={approved}
          batches={execBatches}
          batchItems={execBatchItems}
          suppliers={suppliers}
          isPending={isPending}
          onAction={runAction}
        />
      )}
    </div>
    </CaseMutateContext.Provider>
  );
}

// ── UI atoms ────────────────────────────────────────────────────────────────

function Card({ label, value, sub, accent }: { label: string; value: string; sub?: string; accent?: 'green' | 'red' | 'gray' }) {
  const cls = accent === 'green' ? 'text-emerald-700' : accent === 'red' ? 'text-red-600' : 'text-gray-900';
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
      <p className="text-[10px] text-gray-500 leading-none">{label}</p>
      <p className={`mt-1.5 text-base font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-gray-400">{sub}</p>}
    </div>
  );
}

function UsdRatePanel({ info, mode, manualRate, onChangeMode, onChangeManualRate, isApproved }: {
  info: UsdRateInfo;
  mode: 'auto' | 'manual';
  manualRate: string;
  onChangeMode: (m: 'auto' | 'manual') => void;
  onChangeManualRate: (v: string) => void;
  isApproved?: boolean;
}) {
  const effective = mode === 'auto' ? info.rate : (parseFloat(manualRate) || null);
  const dateStr = info.date
    ? new Date(info.date).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: '2-digit' })
    : null;
  return (
    <div className={[
      'mb-3 rounded-lg border px-3 py-2 flex items-center gap-3 flex-wrap',
      isApproved ? 'border-gray-200 bg-gray-50/60' : 'border-gray-200 bg-white',
    ].join(' ')}>
      <div className="flex items-center gap-1.5">
        <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Dólar referencia</span>
      </div>
      <div className={[
        'flex items-center gap-1 rounded border border-gray-200 overflow-hidden',
        isApproved ? 'opacity-60' : '',
      ].join(' ')}>
        <button
          type="button"
          onClick={() => onChangeMode('auto')}
          disabled={!info.available || isApproved}
          className={[
            'text-[10px] font-medium px-2 py-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed',
            mode === 'auto' ? 'bg-blue-600 text-white' : 'bg-white text-gray-600 hover:bg-gray-50',
          ].join(' ')}
          title={info.available ? `Auto: ${info.source}` : 'Fuente automática no disponible'}
        >
          Auto
        </button>
        <button
          type="button"
          onClick={() => onChangeMode('manual')}
          disabled={isApproved}
          className={[
            'text-[10px] font-medium px-2 py-1 transition-colors disabled:opacity-50 disabled:cursor-not-allowed',
            mode === 'manual' ? 'bg-gray-700 text-white' : 'bg-white text-gray-600 hover:bg-gray-50',
          ].join(' ')}
        >
          Manual
        </button>
      </div>
      {mode === 'manual' ? (
        <input
          type="text"
          inputMode="decimal"
          value={manualRate}
          onChange={(e) => onChangeManualRate(e.target.value)}
          placeholder="rate"
          disabled={isApproved}
          className="w-24 rounded border border-gray-200 px-2 py-1 text-[11px] text-right tabular-nums disabled:bg-gray-100 disabled:text-gray-500"
        />
      ) : (
        <span className="text-[12px] font-semibold tabular-nums text-gray-900">
          ${effective != null ? effective.toLocaleString('es-AR') : '—'}
        </span>
      )}
      <span className="text-[10px] text-gray-400">
        {isApproved
          ? 'Dólar actual — no modifica estrategia aprobada'
          : mode === 'auto'
            ? (info.available ? `${info.source}${dateStr ? ` · ${dateStr}` : ''}` : 'Fuente automática no disponible — usando manual')
            : 'Aplicado a todos los slots USD sin override puntual'}
      </span>
      {!info.available && info.error && !isApproved && (
        <span className="text-[9px] text-amber-700" title={info.error}>
          No se pudo actualizar dólar automático.
        </span>
      )}
    </div>
  );
}

function ProgressCard({ pct, itemsTotal, itemsSelected, itemsNoPrices, itemsFixed }: {
  pct: number; itemsTotal: number; itemsSelected: number; itemsNoPrices: number; itemsFixed: number;
}) {
  const clamped = Math.max(0, Math.min(100, pct));
  const barColor = pct >= 80 ? 'bg-emerald-500' : pct >= 40 ? 'bg-blue-500' : 'bg-amber-500';
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
      <div className="flex items-baseline justify-between">
        <p className="text-[10px] text-gray-500 leading-none">Avance precios</p>
        <p className="text-base font-semibold tabular-nums text-gray-900">
          {Math.round(pct)}<span className="text-[11px] text-gray-400">%</span>
        </p>
      </div>
      <div className="mt-2 h-1.5 rounded-full bg-gray-100 overflow-hidden">
        <div className={`h-full transition-all ${barColor}`} style={{ width: `${clamped}%` }} />
      </div>
      <div className="mt-1.5 flex items-center gap-2 text-[9px] text-gray-500 flex-wrap">
        <span><strong className="tabular-nums text-gray-700">{itemsSelected}</strong> de {itemsTotal} con sel.</span>
        {itemsNoPrices > 0 && <span className="text-amber-600 tabular-nums">· {itemsNoPrices} sin precios</span>}
        {itemsFixed > 0 && <span className="text-purple-600 tabular-nums">· {itemsFixed} fijados</span>}
      </div>
    </div>
  );
}

function Tab({ active, onClick, disabled, children }: { active: boolean; onClick: () => void; disabled?: boolean; children: React.ReactNode }) {
  return (
    <button
      onClick={onClick}
      disabled={disabled}
      className={[
        'px-3 py-2 text-[11px] font-medium border-b-2 transition-colors disabled:cursor-not-allowed disabled:opacity-50',
        active ? 'border-gray-900 text-gray-900' : 'border-transparent text-gray-500 hover:text-gray-900',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

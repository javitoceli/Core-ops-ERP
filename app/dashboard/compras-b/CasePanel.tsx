'use client';

import { useMemo, useState, useContext, createContext } from 'react';
import type {
  ProjectRow, RevisionRow, CaseRow, EnrichedItem, SupplierLite,
  QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
  ExecutionBatchRow, ExecutionBatchItemRow,
} from './types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import {
  saveQuoteOption, deleteQuoteOption, setItemSelection, applyAutoRule,
  approveStrategy, requestStrategyReview, setUrgentAuthorization,
  createConsultation, updateConsultationStatus,
  applyEquilibrioRule, reopenStrategy,
  ensureExecutionBatches, updateExecutionBatch, updateExecutionBatchItem,
  createExecutionBatch, deleteExecutionBatch,
} from './actions';
import {
  DIFF_MINOR_PCT, DIFF_MINOR_ARS, DIFF_MAJOR_PCT, DIFF_MAJOR_ARS,
} from './execution-constants';

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number): string { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function fmtRev(n: number): string { return `Rev. ${String(n).padStart(2, '0')}`; }
function pctStr(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',')) + '%';
}
function fmtUsd(n: number): string {
  const r = Math.round(n * 100) / 100;
  return Number.isInteger(r) ? r.toLocaleString('es-AR') : r.toFixed(2).replace('.', ',');
}
// Fase 2.G — indicador de origen USD coherente con MoneyDual de Compras A:
// prefijo "USD" + 2 decimales (ej. "USD 25,66"). El número grande sigue en ARS;
// esto es sólo el indicador chico. Mismo look que Compras A para que un precio
// USD no se vea distinto entre las dos áreas.
function usdTag(n: number): string {
  return 'USD ' + n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
// USD neto unitario = bruto × (1 − desc/100). Usar siempre que se muestre USD
// junto al ARS para reflejar el mismo descuento aplicado al neto ARS.
function netUsdUnit(opt: QuoteOptionRow): number {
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
function effectiveRate(opt: QuoteOptionRow, globalRate: number | null): number | null {
  if (opt.currency !== 'USD') return null;
  if (isOverride(opt)) return opt.usd_rate ?? null;
  return globalRate;
}
function effectiveNetArs(opt: QuoteOptionRow, globalRate: number | null): number {
  if (opt.currency !== 'USD') return opt.net_price_ars ?? 0;
  const rate = effectiveRate(opt, globalRate);
  if (rate == null) return opt.net_price_ars ?? 0; // fallback al stored si no hay global
  return netUsdUnit(opt) * rate;
}
// Etiqueta del rate: override = "especial". Sigue global = el modo actual del global.
function rateSourceLabel(opt: QuoteOptionRow, globalMode: 'auto' | 'manual'): string {
  if (opt.currency !== 'USD') return '';
  if (isOverride(opt)) return 'especial';
  return globalMode === 'auto' ? 'global/auto' : 'global/manual';
}

const REASON_LABEL: Record<string, string> = {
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
const CaseMutateContext = createContext<CaseMutateApi>(noopMutate);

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

// ── ETAPA 1: PRICING (Grilla operativa) ─────────────────────────────────────
// Vista tipo planilla: por categoría, una fila por ítem con 3 columnas de
// proveedor + columna selección + estado. Permite ver de un vistazo qué falta
// cargar. La edición de cada slot se abre inline al click en la celda.

function PricingStage(props: {
  rows: (EnrichedItem & { categoryName: string; categoryId: string | null; subtotal: number })[];
  totalMaterial: number;
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  optsByItem: Map<string, QuoteOptionRow[]>;
  selByItem: Map<string, SelectionRow>;
  isPending: boolean;
  onAction: RunAction;
  criticalPending: (EnrichedItem & { categoryName: string; subtotal: number })[];
  stats: { manualFixCount: number };
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
}) {
  const { rows, purchaseCase, suppliers, optsByItem, selByItem, isPending, onAction, criticalPending, activeStrategy, caseId, globalUsdRate, globalUsdMode, equilibrioThreshold } = props;

  // Agrupar por categoría preservando orden (rows ya viene ordenado por impacto)
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((cat) => ({ cat, items: map.get(cat)! }));
  }, [rows]);

  return (
    <div className="space-y-4">
      {/* Críticos pendientes */}
      {criticalPending.length > 0 && (
        <div className="rounded-md border border-amber-200 bg-amber-50/50 px-3 py-2 text-[11px]">
          <p className="font-semibold text-amber-800 mb-1">Críticos pendientes — top {criticalPending.length} por impacto</p>
          <ul className="space-y-0.5 text-amber-900">
            {criticalPending.map((r) => (
              <li key={r.id}>· {r.categoryName} — {r.free_description ?? '—'} <span className="text-amber-700 tabular-nums">{fmt(r.subtotal)}</span></li>
            ))}
          </ul>
        </div>
      )}

      {grouped.length === 0 ? (
        <p className="rounded-md border border-dashed border-gray-200 bg-white py-8 text-center text-[11px] text-gray-400 italic">
          Esta revisión no tiene ítems materiales cargados.
        </p>
      ) : grouped.map((g) => (
        <CategoryGrid
          key={g.cat}
          category={g.cat}
          items={g.items}
          optsByItem={optsByItem}
          selByItem={selByItem}
          suppliers={suppliers}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={onAction}
          activeStrategy={activeStrategy}
          caseId={caseId}
          globalUsdRate={globalUsdRate}
          globalUsdMode={globalUsdMode}
          equilibrioThreshold={equilibrioThreshold}
        />
      ))}
    </div>
  );
}

// ── CategoryGrid ────────────────────────────────────────────────────────────

function CategoryGrid(props: {
  category: string;
  items: (EnrichedItem & { categoryName: string; subtotal: number })[];
  optsByItem: Map<string, QuoteOptionRow[]>;
  selByItem: Map<string, SelectionRow>;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
}) {
  const { category, items, optsByItem, selByItem, suppliers, purchaseCase, isPending, onAction, activeStrategy, caseId, globalUsdRate, globalUsdMode, equilibrioThreshold } = props;
  const [editing, setEditing] = useState<{ itemId: string; slot: number } | null>(null);

  // After each save/delete, re-apply active strategy (skips fixed_manually items)
  function onSaveOrDelete<T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) {
    onAction(async () => {
      const r = await fn();
      if (!(r && 'error' in r && r.error) && activeStrategy) {
        if (activeStrategy === 'equilibrio') {
          await applyEquilibrioRule(caseId, equilibrioThreshold, globalUsdRate);
        } else {
          await applyAutoRule(caseId, activeStrategy, globalUsdRate);
        }
      }
      return r;
    }, optimistic);
  }
  const catTotal = items.reduce((s, i) => s + i.subtotal, 0);
  const lockedCase = purchaseCase.status === 'closed' || purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || (purchaseCase.status as string) === 'superseded';

  return (
    <div className="rounded-lg border border-gray-200 bg-white overflow-hidden">
      <div className="flex items-baseline justify-between px-4 py-2 bg-gray-50 border-b border-gray-200">
        <h3 className="text-[12px] font-semibold text-gray-700">{category}</h3>
        <span className="text-[10px] text-gray-500 tabular-nums">{fmt(catTotal)} · {items.length} ítems</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px] border-collapse min-w-[1280px]">
          <thead>
            <tr className="bg-gray-50/70 text-[9px] uppercase tracking-wider text-gray-500">
              <th className="text-left px-2 py-1.5 font-semibold sticky left-0 bg-gray-50/70 z-10">Designación</th>
              <th className="text-right px-1.5 py-1.5 font-semibold">Cant.</th>
              <th className="text-left px-1 py-1.5 font-semibold">Un.</th>
              {/* Zona referencia: compacta, P. cot. más prominente que Total cot. */}
              <th className="text-right px-1.5 py-1.5 font-semibold text-gray-600 bg-gray-100/60">P. cot.</th>
              <th className="text-right px-1.5 py-1.5 font-semibold text-gray-400 bg-gray-100/60 italic">Total</th>
              <th className="text-left px-1.5 py-1.5 font-semibold text-gray-400 bg-gray-100/60">Prov.</th>
              <th className="text-left px-1.5 py-1.5 font-semibold text-gray-400 bg-gray-100/60">Marca</th>
              <th className="text-center px-1 py-1.5 font-semibold text-gray-400 bg-gray-100/60">Obs.</th>
              {[1, 2, 3].map((s) => (
                <th key={s} className="text-left px-2 py-1.5 font-semibold border-l border-gray-200 bg-blue-50/30">
                  Prov. {s}
                </th>
              ))}
              <th className="text-left px-2 py-1.5 font-semibold border-l border-gray-200 bg-emerald-50/30">Selección</th>
              <th className="text-left px-1.5 py-1.5 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const opts = optsByItem.get(it.id) ?? [];
              const sel = selByItem.get(it.id);
              const selOpt = opts.find((o) => o.id === sel?.selected_option_id);
              // (V1.5) Para min usar el neto efectivo: USD que sigue global se
              // recalcula con globalUsdRate vivo; override usa su rate stored.
              const minNet = opts.reduce((m, o) => {
                const eff = effectiveNetArs(o, globalUsdRate);
                return eff > 0 && (m === 0 || eff < m) ? eff : m;
              }, 0);
              return (
                <ItemGridRow
                  key={it.id}
                  item={it}
                  options={opts}
                  selOpt={selOpt ?? null}
                  selection={sel}
                  minNet={minNet}
                  editing={editing && editing.itemId === it.id ? editing.slot : null}
                  onEdit={(slot) => setEditing({ itemId: it.id, slot })}
                  onCloseEdit={() => setEditing(null)}
                  suppliers={suppliers}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
                  onAction={onAction}
                  onSaveOrDelete={onSaveOrDelete}
                  globalUsdRate={globalUsdRate}
                  globalUsdMode={globalUsdMode}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── ItemGridRow ─────────────────────────────────────────────────────────────

function ItemGridRow(props: {
  item: EnrichedItem & { subtotal: number };
  options: QuoteOptionRow[];
  selOpt: QuoteOptionRow | null;
  selection: SelectionRow | undefined;
  minNet: number;
  editing: number | null;
  onEdit: (slot: number) => void;
  onCloseEdit: () => void;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
  onSaveOrDelete: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
}) {
  const { item, options, selOpt, selection, minNet, editing, onEdit, onCloseEdit, suppliers, purchaseCase, isPending, lockedCase, onAction, onSaveOrDelete, globalUsdRate, globalUsdMode } = props;
  const mut = useContext(CaseMutateContext);

  // Badge 1: prices count (independent of selection)
  const priceBadge = (() => {
    const n = options.length;
    if (n === 0) return { label: '0 prov.', cls: 'bg-gray-100 text-gray-400 border-gray-200' };
    if (n === 1) return { label: '1 prov.', cls: 'bg-amber-50 text-amber-600 border-amber-200' };
    if (n === 2) return { label: '2 prov.', cls: 'bg-blue-50 text-blue-600 border-blue-200' };
    return { label: '3 prov.', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  })();

  // Badge 2: selection mode (what was chosen and why) — usa neto efectivo
  const selBadge = (() => {
    if (!selection?.selected_option_id) {
      return options.length > 0
        ? { label: 'Sin sel.', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
        : null;
    }
    if (selection.fixed_manually && selection.reason)
      return { label: 'Fijado', cls: 'bg-purple-50 text-purple-700 border-purple-200' };
    const selEff = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
    if (selOpt && minNet > 0 && selEff > minNet * 1.05)
      return { label: 'Sobrecosto', cls: 'bg-red-50 text-red-700 border-red-200' };
    if (selOpt && (item.unit_price ?? 0) > 0 && selEff < (item.unit_price ?? 0) * 0.999)
      return { label: 'Ahorro', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    return { label: 'OK', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
  })();

  const isEditing = editing !== null;

  return (
    <>
      <tr className="border-t border-gray-100 hover:bg-gray-50/40">
        <td className="px-2 py-1.5 sticky left-0 bg-white z-10">
          <div className="flex items-center gap-1.5">
            <div className="font-medium text-gray-900 truncate max-w-[220px]" title={item.free_description ?? ''}>
              {item.free_description ?? '—'}
            </div>
            {item.grouped_count && item.grouped_count > 1 && (
              <span
                title={`Agrupado: ${item.grouped_count} ítems origen (mismo catálogo o manual idéntico). Cantidad sumada.`}
                className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-help tabular-nums"
              >
                ×{item.grouped_count}
              </span>
            )}
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-gray-700">
          {Number.isInteger(item.applied_quantity) ? item.applied_quantity : item.applied_quantity.toFixed(2)}
        </td>
        <td className="px-1 py-1.5 text-gray-500">{item.unit_symbol ?? ''}</td>
        {/* Zona referencia compacta — P. cot. visualmente más prominente */}
        <td className="px-1.5 py-1.5 text-right tabular-nums text-gray-700 font-medium bg-gray-50/40">
          {item.unit_price != null ? fmt(item.unit_price) : '—'}
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-gray-400 bg-gray-50/40 italic">{fmt(item.subtotal)}</td>
        <td className="px-1.5 py-1.5 text-gray-400 truncate max-w-[90px] bg-gray-50/40" title={item.quoted_supplier_name ?? ''}>
          {item.quoted_supplier_name ?? <span className="text-gray-200">—</span>}
        </td>
        <td className="px-1.5 py-1.5 text-gray-400 truncate max-w-[70px] bg-gray-50/40" title={item.quoted_brand ?? ''}>
          {item.quoted_brand ?? '—'}
        </td>
        <td className="px-1 py-1.5 text-center bg-gray-50/40">
          {item.notes ? (
            <span
              title={item.notes}
              className="inline-block text-[8px] rounded px-1 py-0.5 bg-amber-100 text-amber-700 border border-amber-200 cursor-help"
            >
              Obs.
            </span>
          ) : (
            <span className="text-gray-200">—</span>
          )}
        </td>
        {[1, 2, 3].map((slot) => {
          const opt = options.find((o) => o.slot === slot);
          const eff = opt ? effectiveNetArs(opt, globalUsdRate) : 0;
          const isMin = opt && minNet > 0 && eff === minNet;
          const isSel = opt && selOpt?.id === opt.id;
          const isEditingThis = editing === slot;
          const effRate = opt ? effectiveRate(opt, globalUsdRate) : null;
          return (
            <td
              key={slot}
              className={[
                'px-2 py-1.5 border-l border-gray-100 cursor-pointer hover:bg-blue-50/40',
                isSel ? 'bg-emerald-50/50' : '',
                isEditingThis ? 'ring-2 ring-blue-400 ring-inset bg-blue-50/60' : '',
              ].join(' ')}
              onClick={() => !lockedCase && onEdit(slot)}
            >
              {opt ? (
                <div className="space-y-0.5">
                  <div className="font-medium text-gray-700 truncate max-w-[120px]">{opt.supplier_name_snapshot ?? '—'}</div>
                  {(opt.alt_brand || opt.brand) && (
                    <div className="text-[9px] text-gray-500 truncate max-w-[120px]">
                      {opt.alt_brand ? <span className="text-amber-600">↻ {opt.alt_brand}</span> : opt.brand}
                    </div>
                  )}
                  <div className="text-[10px] tabular-nums text-gray-700 font-medium">
                    {fmt(eff)}
                    {isMin && <span className="ml-1 text-emerald-600">★</span>}
                  </div>
                  {opt.currency === 'USD' && (
                    <div
                      className="text-[9px] tabular-nums text-gray-400"
                      title={`Bruto: ${fmtUsd(opt.unit_price)} USD · Desc: ${opt.discount_pct ?? 0}% · Neto: ${fmtUsd(netUsdUnit(opt))} USD`}
                    >
                      ({usdTag(netUsdUnit(opt))}{effRate != null ? ` @ ${effRate} ${rateSourceLabel(opt, globalUsdMode)}` : ''})
                    </div>
                  )}
                  {opt.lead_time_days != null && (
                    <div className="text-[9px] text-gray-400">{opt.lead_time_days}d</div>
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-gray-300 italic">+ cargar</span>
              )}
            </td>
          );
        })}
        <td className="px-2 py-1.5 border-l border-gray-200 bg-emerald-50/20">
          {selOpt ? (
            <div className="space-y-0.5">
              <div className="font-medium text-gray-800 truncate max-w-[140px]">{selOpt.supplier_name_snapshot ?? '—'}</div>
              <div className="text-[10px] tabular-nums text-gray-700">
                {fmt(effectiveNetArs(selOpt, globalUsdRate) * item.applied_quantity)}
              </div>
              {selOpt.currency === 'USD' && (
                <div className="text-[9px] tabular-nums text-gray-400">
                  ({usdTag(netUsdUnit(selOpt) * item.applied_quantity)} · {rateSourceLabel(selOpt, globalUsdMode)})
                </div>
              )}
              {selection?.fixed_manually && selection.reason && (
                <div className="text-[9px] text-purple-700">Fijado: {REASON_LABEL[selection.reason]}</div>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-gray-300 italic">—</span>
          )}
        </td>
        <td className="px-2 py-1.5">
          <div className="flex flex-col gap-0.5">
            <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${priceBadge.cls}`}>{priceBadge.label}</span>
            {selBadge && <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${selBadge.cls}`}>{selBadge.label}</span>}
          </div>
          {selection?.selected_option_id && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => onAction(() => setItemSelection({
                caseId: purchaseCase.id, budgetItemId: item.id,
                optionId: null, fixedManually: false, reason: null, reasonText: null,
                siblingItemIds: item.sibling_item_ids,
              }), () => {
                const ids = [item.id, ...(item.sibling_item_ids ?? [])];
                mut.upsertSelections(ids.map((bid) => ({
                  id: selection?.budget_item_id === bid ? selection.id : `tmp-${bid}`,
                  case_id: purchaseCase.id, budget_item_id: bid,
                  selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
                })));
              })}
              className="block mt-1 text-[9px] text-gray-400 hover:text-red-600 underline"
              title="Limpiar selección y fijación"
            >
              Limpiar
            </button>
          )}
        </td>
      </tr>
      {isEditing && editing != null && (
        <tr>
          <td colSpan={13} className="bg-gray-50 px-4 py-3 border-t border-gray-200">
            <SlotEditor
              key={`${item.id}-slot-${editing}`}
              slot={editing}
              option={options.find((o) => o.slot === editing)}
              item={item}
              suppliers={suppliers}
              caseId={purchaseCase.id}
              isSelected={!!selOpt && selOpt.slot === editing}
              isPending={isPending}
              lockedCase={lockedCase}
              minNet={minNet}
              onSelect={(reason, reasonText, fixed) => {
                const opt = options.find((o) => o.slot === editing);
                onAction(() => setItemSelection({
                  caseId: purchaseCase.id,
                  budgetItemId: item.id,
                  optionId: opt?.id ?? null,
                  fixedManually: fixed,
                  reason: reason ?? null,
                  reasonText: reasonText ?? null,
                  siblingItemIds: item.sibling_item_ids,
                }), () => {
                  // Reflejo exacto del ítem primario; los siblings los resuelve
                  // el server (matchea por slot) y los trae reloadCase.
                  mut.upsertSelections([{
                    id: selection?.id ?? `tmp-${item.id}`,
                    case_id: purchaseCase.id, budget_item_id: item.id,
                    selected_option_id: opt?.id ?? null, fixed_manually: fixed,
                    reason: reason ?? null, reason_text: reasonText ?? null,
                  }]);
                });
              }}
              onSave={(payload) => onSaveOrDelete(() => saveQuoteOption({
                caseId: purchaseCase.id,
                budgetItemId: item.id,
                slot: editing,
                ...payload,
                siblingItemIds: item.sibling_item_ids,
              }))}
              onDelete={(id) => onSaveOrDelete(
                () => deleteQuoteOption(id, item.sibling_item_ids),
                () => mut.removeOptions((o) =>
                  o.id === id ||
                  (!!item.sibling_item_ids?.includes(o.budget_item_id) && o.slot === editing)),
              )}
              currentSelection={selection}
              onClose={onCloseEdit}
              globalUsdRate={globalUsdRate}
              globalUsdMode={globalUsdMode}
            />
          </td>
        </tr>
      )}
    </>
  );
}

function SlotEditor(props: {
  slot: number;
  option: QuoteOptionRow | undefined;
  item: EnrichedItem;
  suppliers: SupplierLite[];
  caseId: string;
  isSelected: boolean;
  isPending: boolean;
  lockedCase: boolean;
  minNet: number;
  onSelect: (reason: string | null, reasonText: string | null, fixed: boolean) => void;
  onSave: (payload: {
    supplierId?: string | null; supplierName?: string; brand?: string; altBrand?: string;
    currency: 'ARS' | 'USD'; unitPrice: number; discountPct: number;
    usdRate?: number | null; usdRateSource?: 'auto' | 'manual' | null;
    leadTimeDays?: number | null; availability?: string; notes?: string; priceDate?: string;
  }) => void;
  onDelete: (id: string) => void;
  currentSelection: SelectionRow | undefined;
  onClose?: () => void;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
}) {
  const { slot, option, item, suppliers, isSelected, isPending, lockedCase, minNet, onSelect, onSave, onDelete, currentSelection, onClose, globalUsdRate, globalUsdMode } = props;

  const [supplierId, setSupplierId] = useState(option?.supplier_id ?? '');
  const [supplierName, setSupplierName] = useState(option?.supplier_name_snapshot ?? '');
  const [brand, setBrand] = useState(option?.brand ?? '');
  const [altBrand, setAltBrand] = useState(option?.alt_brand ?? '');
  const [currency, setCurrency] = useState<'ARS' | 'USD'>(option?.currency ?? 'ARS');
  const [unitPrice, setUnitPrice] = useState(String(option?.unit_price ?? ''));
  const [discount, setDiscount] = useState(String(option?.discount_pct ?? '0'));
  // Override puntual = se guardó explícitamente con source='manual'.
  // Si la opción no existe o usa source='auto', sigue al global vivo (no override).
  // (V1.5 fix) Antes se inferìa por diferencia numérica → falsos especiales
  // cuando el global cambiaba después de un save. Ahora se usa la señal explícita.
  const initialOverride = option?.currency === 'USD' && option?.usd_rate_source === 'manual';
  const [usdOverride, setUsdOverride] = useState<boolean>(initialOverride);
  const [usdRate, setUsdRate] = useState(
    String((initialOverride ? option?.usd_rate : globalUsdRate) ?? '')
  );
  const [leadDays, setLeadDays] = useState(String(option?.lead_time_days ?? ''));
  const [availability, setAvailability] = useState(option?.availability ?? '');
  const [notes, setNotes] = useState(option?.notes ?? '');

  const [showReason, setShowReason] = useState(false);
  const [reason, setReason] = useState<string>('');
  const [reasonText, setReasonText] = useState('');

  function handleSave() {
    const up = parseFloat(unitPrice) || 0;
    const dc = parseFloat(discount) || 0;
    // V1.5 — semántica explícita:
    // - usdOverride=true  → source='manual' (ignora el global, usa el rate puntual)
    // - usdOverride=false → source='auto'   (sigue al global vivo). Persistimos
    //   el global vigente como snapshot en usd_rate; el display siempre recalcula
    //   con el global vigente al render.
    let savedRate: number | null = null;
    let savedSource: 'auto' | 'manual' | null = null;
    if (currency === 'USD') {
      if (usdOverride) {
        savedRate = parseFloat(usdRate) || null;
        savedSource = 'manual';
      } else {
        savedRate = globalUsdRate;
        savedSource = 'auto';
      }
    }
    onSave({
      supplierId: supplierId || null,
      supplierName: supplierId ? suppliers.find((s) => s.id === supplierId)?.name : supplierName,
      brand, altBrand, currency,
      unitPrice: up, discountPct: dc,
      usdRate: savedRate,
      usdRateSource: savedSource,
      leadTimeDays: leadDays ? parseInt(leadDays, 10) : null,
      availability, notes,
    });
  }

  function handleSelectClick() {
    if (!option) return;
    const eff = effectiveNetArs(option, globalUsdRate);
    if (eff > 0 && minNet > 0 && eff > minNet * 1.001) {
      // No es el menor → pedir motivo
      setShowReason(true);
      return;
    }
    onSelect(null, null, false);
  }

  function confirmReason() {
    onSelect(reason || null, reasonText || null, true);
    setShowReason(false);
    setReason(''); setReasonText('');
  }

  const diffVsCotizado = option ? effectiveNetArs(option, globalUsdRate) - (item.unit_price ?? 0) : 0;
  const diffPct = option && (item.unit_price ?? 0) > 0
    ? (diffVsCotizado / (item.unit_price ?? 1)) * 100 : 0;

  function handleCancelReason() {
    setShowReason(false);
    setReason(''); setReasonText('');
    // No mutar selection acá: si el usuario cancela, no se fija nada.
    // Si la selección previa estaba fijada, sigue como estaba.
  }

  return (
    <div className={[
      'rounded border px-3 py-2 text-[11px]',
      isSelected ? 'border-emerald-300 bg-emerald-50/40' : 'border-gray-200 bg-white',
    ].join(' ')}>
      <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-semibold text-blue-700 shrink-0">
            ▸ Editando Proveedor {slot}
          </span>
          <span className="text-[10px] text-gray-500 truncate max-w-[400px]" title={item.free_description ?? ''}>
            — {item.free_description ?? '—'}
          </span>
          {option && minNet > 0 && effectiveNetArs(option, globalUsdRate) === minNet && (
            <span className="text-[9px] bg-emerald-100 text-emerald-700 rounded px-1 py-0.5 shrink-0">Menor</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {option && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={handleSelectClick}
              className={[
                'text-[10px] font-medium rounded px-2 py-0.5 transition-colors',
                isSelected
                  ? 'bg-emerald-600 text-white'
                  : 'bg-gray-100 hover:bg-gray-200 text-gray-700',
              ].join(' ')}
            >
              {isSelected ? '✓ Seleccionado' : 'Seleccionar'}
            </button>
          )}
          {option && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => option && onDelete(option.id)}
              className="text-[10px] text-red-400 hover:text-red-600"
            >
              Eliminar
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] text-gray-400 hover:text-gray-700"
            >
              Cerrar ✕
            </button>
          )}
        </div>
      </div>

      {showReason && (
        <div className="rounded bg-amber-50 border border-amber-200 px-2 py-2 mb-2">
          <p className="text-[10px] font-semibold text-amber-800 mb-1">Motivo (no es el menor precio)</p>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px] mb-1.5"
          >
            <option value="">— elegí motivo —</option>
            {Object.entries(REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input
            type="text" value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            placeholder="Detalle (opcional)"
            className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px] mb-1.5"
          />
          <div className="flex gap-2">
            <button onClick={confirmReason} disabled={!reason} className="rounded bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[10px] font-medium px-2 py-0.5">Confirmar fijación</button>
            <button onClick={handleCancelReason} className="text-[10px] text-gray-500 hover:text-gray-900">Cancelar</button>
          </div>
        </div>
      )}

      {/* Inputs de la opción */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <div className="col-span-2">
          <label className="text-[9px] text-gray-400 block">Proveedor</label>
          <select
            value={supplierId}
            onChange={(e) => { setSupplierId(e.target.value); const s = suppliers.find((x) => x.id === e.target.value); if (s) setSupplierName(s.name); }}
            className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]"
          >
            <option value="">— libre —</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {!supplierId && (
            <input
              type="text" value={supplierName} onChange={(e) => setSupplierName(e.target.value)}
              placeholder="Proveedor (texto libre)"
              className="w-full mt-0.5 rounded border border-gray-200 px-1.5 py-1 text-[11px]"
            />
          )}
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">
            Marca {item.quoted_brand && <span className="text-gray-500">(cot.: {item.quoted_brand})</span>}
          </label>
          <input
            value={brand} onChange={(e) => setBrand(e.target.value)}
            placeholder={item.quoted_brand ?? ''}
            className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]"
          />
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">Reemplazo</label>
          <input
            value={altBrand} onChange={(e) => setAltBrand(e.target.value)}
            placeholder={item.quoted_brand ? `si ofrece otra marca` : ''}
            className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]"
          />
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">Moneda</label>
          <select value={currency} onChange={(e) => setCurrency(e.target.value as 'ARS' | 'USD')} className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]">
            <option value="ARS">ARS</option><option value="USD">USD</option>
          </select>
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">Precio unit.</label>
          <input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} inputMode="decimal" className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px] text-right" />
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">Desc. %</label>
          <input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px] text-right" />
        </div>
        {currency === 'USD' && (
          <div className="col-span-2 md:col-span-3 rounded border border-blue-100 bg-blue-50/40 px-2 py-1.5">
            {!usdOverride ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-gray-700">
                  Usa dólar global:{' '}
                  <span className="font-semibold tabular-nums">
                    ${globalUsdRate != null ? globalUsdRate.toLocaleString('es-AR') : '—'}
                  </span>{' '}
                  <span className="text-gray-400">({globalUsdMode})</span>
                </span>
                <button
                  type="button"
                  onClick={() => setUsdOverride(true)}
                  className="text-[10px] text-blue-700 hover:text-blue-900 underline"
                >
                  Usar dólar especial para este ítem
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-semibold text-amber-700 shrink-0">USD especial</span>
                <input
                  value={usdRate}
                  onChange={(e) => setUsdRate(e.target.value)}
                  inputMode="decimal"
                  placeholder="rate puntual"
                  className="w-24 rounded border border-amber-200 bg-white px-1.5 py-1 text-[11px] text-right tabular-nums"
                />
                <button
                  type="button"
                  onClick={() => { setUsdOverride(false); setUsdRate(String(globalUsdRate ?? '')); }}
                  className="text-[10px] text-gray-500 hover:text-gray-900 underline"
                >
                  Volver al global (${globalUsdRate != null ? globalUsdRate.toLocaleString('es-AR') : '—'})
                </button>
              </div>
            )}
          </div>
        )}
        <div>
          <label className="text-[9px] text-gray-400 block">Plazo (días)</label>
          <input value={leadDays} onChange={(e) => setLeadDays(e.target.value)} inputMode="numeric" className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px] text-right" />
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">Disponibilidad</label>
          <input value={availability} onChange={(e) => setAvailability(e.target.value)} placeholder="stock / fab." className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]" />
        </div>
        <div className="col-span-2 md:col-span-3">
          <label className="text-[9px] text-gray-400 block">Observación</label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]" />
        </div>
      </div>

      <div className="flex items-center justify-between mt-2 flex-wrap gap-2">
        <div className="text-[10px] text-gray-500 tabular-nums">
          {option && (
            <>
              Neto ARS: <span className="font-medium text-gray-700">{fmt(effectiveNetArs(option, globalUsdRate))}</span>
              {option.currency === 'USD' && (
                <span
                  className="ml-1.5 text-gray-400"
                  title={`Bruto: ${fmtUsd(option.unit_price)} USD · Desc: ${option.discount_pct ?? 0}% · Neto: ${fmtUsd(netUsdUnit(option))} USD`}
                >
                  ({usdTag(netUsdUnit(option))}{(() => {
                    const r = effectiveRate(option, globalUsdRate);
                    return r != null ? ` @ ${r} ${rateSourceLabel(option, globalUsdMode)}` : '';
                  })()})
                </span>
              )}
              {(item.unit_price ?? 0) > 0 && (
                <span className={`ml-2 ${diffVsCotizado < 0 ? 'text-emerald-600' : diffVsCotizado > 0 ? 'text-red-500' : ''}`}>
                  {diffVsCotizado > 0 ? '+' : ''}{fmt(diffVsCotizado)} ({pctStr(diffPct)} vs cot.)
                </span>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          disabled={isPending || lockedCase}
          onClick={handleSave}
          className="rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white text-[10px] font-medium px-2 py-0.5"
        >
          {option ? 'Guardar cambios' : 'Cargar opción'}
        </button>
      </div>

      {/* Si esta opción está seleccionada y fijada, mostrarla */}
      {isSelected && currentSelection?.fixed_manually && currentSelection.reason && (
        <div className="mt-1.5 text-[10px] text-amber-700">
          Fijada manualmente — {REASON_LABEL[currentSelection.reason]}
          {currentSelection.reason_text && <> · {currentSelection.reason_text}</>}
        </div>
      )}
    </div>
  );
}

// ── ETAPA 2: STRATEGY ────────────────────────────────────────────────────────

function StrategyStage(props: {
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

// ── FlowPanel: panel superior estilo "Flujo de revisión" ───────────────────
// Consolida acciones de cierre/escalado del caso de compra, paralelas al
// flujo de revisión de Oficina Técnica.

function FlowPanel(props: {
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
  globalUsdRate: number | null;
}) {
  const { purchaseCase, isPending, onAction, globalUsdRate } = props;
  const mut = useContext(CaseMutateContext);
  const [showUrgent, setShowUrgent] = useState(false);
  const [urgentNote, setUrgentNote] = useState('');
  const [showAdminActions, setShowAdminActions] = useState(false);

  const inFlight = purchaseCase.status === 'strategy_review';
  const approved = purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || purchaseCase.status === 'closed';
  const isSuperseded = (purchaseCase.status as string) === 'superseded';

  const statusLabel: Record<string, string> = {
    pending_pricing:   'Carga de precios',
    strategy_review:   'En revisión Gerencia',
    strategy_approved: 'Estrategia aprobada',
    tracking:          'Seguimiento',
    closed:            'Cerrado',
    superseded:        'Pausado por reemplazo',
  };

  return (
    <div className="mb-3 rounded-lg border border-gray-200 bg-white px-4 py-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex items-center gap-3 flex-wrap">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">Flujo de revisión</span>
          <span className="text-[10px] rounded px-2 py-0.5 border bg-gray-50 text-gray-700 border-gray-200">
            {statusLabel[purchaseCase.status] ?? purchaseCase.status}
          </span>
          {purchaseCase.urgent_authorization_at && (
            <span className="text-[10px] rounded px-2 py-0.5 border bg-amber-50 text-amber-700 border-amber-200">
              ⚡ Autorización urgente
            </span>
          )}
        </div>
        {!isSuperseded && (
          <div className="flex flex-wrap items-center gap-1.5">
            <button
              type="button"
              disabled={isPending || inFlight || approved}
              onClick={() => onAction(() => requestStrategyReview(purchaseCase.id), () => mut.patchCase(purchaseCase.id, { status: 'strategy_review' }))}
              className="rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-medium px-2.5 py-1"
              title={inFlight ? 'Pendiente de revisión Gerencia' : 'Solicita OK formal de Gerencia sobre la estrategia'}
            >
              {inFlight ? '… en revisión' : 'Solicitar OK Gerencia'}
            </button>
            <button
              type="button"
              disabled={isPending || approved}
              onClick={() => setShowUrgent((v) => !v)}
              className="rounded-md bg-amber-100 hover:bg-amber-200 text-amber-800 text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
              title="Habilita seguimiento sin OK formal de Gerencia"
            >
              ⚡ Autorización urgente
            </button>
            <button
              type="button"
              onClick={() => setShowAdminActions((v) => !v)}
              className="text-[10px] text-gray-400 hover:text-gray-700 underline"
            >
              {showAdminActions ? '▼' : '▶'} Admin
            </button>
          </div>
        )}
        {showAdminActions && !isSuperseded && (
          <div className="mt-2 flex items-center gap-2 pt-2 border-t border-gray-100">
            <button
              type="button"
              disabled={isPending || approved}
              onClick={() => onAction(() => approveStrategy(purchaseCase.id, globalUsdRate))}
              className="rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-medium px-2.5 py-1"
              title="Genera el snapshot inmutable de aprobación. Sólo Gerencia/Admin."
            >
              ✓ Aprobar estrategia (Gerencia)
            </button>
            <span className="text-[10px] text-gray-400">Snapshot inmutable — sólo Gerencia/Admin. DEUDA: RBAC.</span>
          </div>
        )}
      </div>
      {showUrgent && !approved && (
        <div className="mt-3 rounded bg-amber-50 border border-amber-200 px-3 py-2">
          <p className="text-[10px] text-amber-800 font-semibold mb-1">
            Autorización urgente puntual — habilita seguimiento sin OK Gerencia formal
          </p>
          <p className="text-[10px] text-amber-700 mb-2">
            DEUDA: a futuro, vincular esta autorización a ítems específicos en lugar de mensaje libre.
          </p>
          <textarea
            value={urgentNote}
            onChange={(e) => setUrgentNote(e.target.value)}
            rows={2}
            placeholder="Motivo y alcance de la autorización"
            className="w-full rounded border border-amber-200 px-2 py-1 text-[11px]"
          />
          <div className="mt-2 flex gap-2">
            <button
              type="button"
              disabled={isPending || !urgentNote.trim()}
              onClick={() => { const note = urgentNote.trim() || null; onAction(() => setUrgentAuthorization(purchaseCase.id, urgentNote), () => mut.patchCase(purchaseCase.id, { urgent_authorization_at: new Date().toISOString(), urgent_authorization_note: note })); setShowUrgent(false); setUrgentNote(''); }}
              className="rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Registrar
            </button>
            <button
              type="button"
              onClick={() => { setShowUrgent(false); setUrgentNote(''); }}
              className="text-[11px] text-gray-500 hover:text-gray-900"
            >
              Cancelar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
// ── ETAPA 3: EJECUCIÓN / SEGUIMIENTO (V1.9) ─────────────────────────────────
// Ejecuta la estrategia aprobada en bloques de compra agrupados por proveedor.
// Pendiente = aprobado − Σ comprado (en bloques no cancelados).

const BATCH_STATUS_LABEL: Record<string, string> = {
  draft: 'Borrador', ordered: 'Pedido', partially_purchased: 'Parcial',
  purchased: 'Comprado', cancelled: 'Cancelado',
};
const ITEM_STATUS_LABEL: Record<string, string> = {
  pending: 'Pendiente', partial: 'Parcial', purchased: 'Comprado', cancelled: 'Cancelado',
};

function ExecutionStage(props: {
  purchaseCase: CaseRow;
  approved: ApprovedItemRow[];
  batches: ExecutionBatchRow[];
  batchItems: ExecutionBatchItemRow[];
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
}) {
  const { purchaseCase, approved, batches, batchItems, suppliers, isPending, onAction } = props;

  const unlocked = ['strategy_approved', 'tracking', 'closed'].includes(purchaseCase.status);

  if (!unlocked) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50/40 px-5 py-8 text-center">
        <p className="text-[12px] font-semibold text-amber-800">🔒 Ejecución bloqueada</p>
        <p className="mt-1 text-[11px] text-amber-700">
          La ejecución se habilita después de aprobar estrategia.
        </p>
      </div>
    );
  }

  if (approved.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-gray-200 bg-white py-10 text-center text-[11px] text-gray-400 italic">
        No hay ítems aprobados todavía. Aprobá la estrategia para generar el snapshot.
      </p>
    );
  }

  // ── Pendientes calculados desde batch_items no cancelados ───────────────────
  // pending = approved_quantity − Σ purchased_quantity (en batches no cancelados)
  const purchasedByApproved = new Map<string, number>();
  for (const bi of batchItems) {
    const b = batches.find((bb) => bb.id === bi.batch_id);
    if (b?.status === 'cancelled') continue;
    if (bi.status === 'cancelled') continue;
    purchasedByApproved.set(bi.approved_item_id,
      (purchasedByApproved.get(bi.approved_item_id) ?? 0) + Number(bi.purchased_quantity ?? 0));
  }

  type PendingRow = ApprovedItemRow & {
    pendingQty: number;
    purchasedQty: number;
    completed: boolean;
  };
  const pendingRows: PendingRow[] = approved.map((a) => {
    const bought = purchasedByApproved.get(a.id) ?? 0;
    const pending = Math.max(0, a.quantity_approved - bought);
    return {
      ...a,
      pendingQty: pending,
      purchasedQty: bought,
      completed: bought >= a.quantity_approved && a.quantity_approved > 0,
    };
  });

  // Agrupar pendientes por categoría
  const groupedPending = new Map<string, PendingRow[]>();
  for (const r of pendingRows) {
    const cat = r.category_name_snapshot ?? '—';
    if (!groupedPending.has(cat)) groupedPending.set(cat, []);
    groupedPending.get(cat)!.push(r);
  }

  // ── Layout ────────────────────────────────────────────────────────────────
  const noBatches = batches.length === 0;

  return (
    <div className="space-y-3">
      {noBatches && (
        <div className="rounded-lg border border-blue-200 bg-blue-50/40 px-4 py-3 flex items-center justify-between gap-4">
          <div>
            <p className="text-[12px] font-semibold text-blue-900">Generar bloques iniciales</p>
            <p className="text-[10px] text-blue-700 mt-0.5">
              Se crearán bloques de compra agrupados por proveedor aprobado a partir del snapshot.
            </p>
          </div>
          <button
            type="button"
            disabled={isPending}
            onClick={() => onAction(() => ensureExecutionBatches(purchaseCase.id))}
            className="rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1.5"
          >
            Generar bloques por proveedor
          </button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* ── Col izq: Pendiente de compra ─────────────────────────────────── */}
        <div className="rounded-lg border border-gray-200 bg-white">
          <div className="px-4 py-2.5 border-b border-gray-100 flex items-baseline justify-between">
            <h3 className="text-[12px] font-semibold text-gray-800">Pendiente de compra</h3>
            <span className="text-[10px] text-gray-400 tabular-nums">
              {pendingRows.filter((r) => !r.completed).length} de {pendingRows.length}
            </span>
          </div>
          <div className="divide-y divide-gray-100 max-h-[700px] overflow-y-auto">
            {Array.from(groupedPending.entries()).map(([cat, rows]) => (
              <div key={cat}>
                <div className="px-4 py-1.5 bg-gray-50 text-[10px] font-medium text-gray-600 uppercase tracking-wider">{cat}</div>
                {rows.map((r) => (
                  <PendingItemRow key={r.id} row={r} />
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* ── Col der: Bloques de compra ──────────────────────────────────── */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold text-gray-800">Bloques de compra</h3>
            {!noBatches && (
              <NewBatchButton caseId={purchaseCase.id} suppliers={suppliers} isPending={isPending} onAction={onAction} />
            )}
          </div>
          {batches.length === 0 ? (
            <p className="rounded-md border border-dashed border-gray-200 bg-white py-8 text-center text-[11px] text-gray-400 italic">
              Sin bloques. Generá los iniciales por proveedor.
            </p>
          ) : (
            batches.map((b) => (
              <BatchCard
                key={b.id}
                batch={b}
                items={batchItems.filter((bi) => bi.batch_id === b.id)}
                suppliers={suppliers}
                isPending={isPending}
                onAction={onAction}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function PendingItemRow({ row }: { row: ApprovedItemRow & { pendingQty: number; purchasedQty: number; completed: boolean } }) {
  const totalAprob = row.net_price_ars_approved * row.quantity_approved;
  return (
    <div className={[
      'px-4 py-2 text-[11px]',
      row.completed ? 'bg-gray-50/60 text-gray-400' : 'bg-white',
    ].join(' ')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className={['truncate', row.completed ? 'line-through' : 'text-gray-900 font-medium'].join(' ')}>
            {row.designation_snapshot}
          </div>
          <div className="text-[10px] text-gray-400 mt-0.5">
            {row.supplier_name_snapshot ?? '—'}{row.brand_snapshot ? ` · ${row.brand_snapshot}` : ''}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="tabular-nums text-[11px]">{fmt(totalAprob)}</div>
          <div className="text-[9px] mt-0.5 tabular-nums">
            {row.completed ? (
              <span className="text-emerald-600">✓ Completo</span>
            ) : (
              <>
                <span className="text-gray-500">{fmtQty(row.pendingQty)}</span>
                <span className="text-gray-300"> / </span>
                <span className="text-gray-400">{fmtQty(row.quantity_approved)} {row.unit_symbol_snapshot ?? ''}</span>
              </>
            )}
          </div>
        </div>
      </div>
      {row.purchasedQty > 0 && !row.completed && (
        <div className="mt-1 text-[9px] text-blue-600 tabular-nums">
          Comprado parcial: {fmtQty(row.purchasedQty)}
        </div>
      )}
    </div>
  );
}

function fmtQty(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Number.isInteger(r) ? r.toLocaleString('es-AR') : r.toString().replace('.', ',');
}

function NewBatchButton({ caseId, suppliers, isPending, onAction }: {
  caseId: string;
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [show, setShow] = useState(false);
  const [supId, setSupId] = useState('');
  const [supName, setSupName] = useState('');

  if (!show) {
    return (
      <button
        type="button"
        onClick={() => setShow(true)}
        className="text-[10px] text-blue-600 hover:text-blue-800 font-medium"
      >+ Nuevo bloque</button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={supId}
        onChange={(e) => {
          const id = e.target.value;
          setSupId(id);
          const s = suppliers.find((s) => s.id === id);
          if (s) setSupName(s.name);
        }}
        className="rounded border border-gray-200 px-1.5 py-1 text-[10px]"
      >
        <option value="">— proveedor —</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <input
        value={supName}
        onChange={(e) => setSupName(e.target.value)}
        placeholder="o nombre"
        className="rounded border border-gray-200 px-1.5 py-1 text-[10px] w-32"
      />
      <button
        type="button"
        disabled={isPending || !supName.trim()}
        onClick={() => {
          const sname = supName.trim() || 'Sin proveedor';
          const now = new Date().toISOString();
          onAction(
            () => createExecutionBatch({ caseId, supplierId: supId || null, supplierName: supName }),
            () => mut.addBatch({
              id: `tmp-${crypto.randomUUID()}`,
              organization_id: '', purchase_case_id: caseId,
              supplier_id: supId || null, supplier_name: sname,
              approved_supplier_name: null, title: `Compra — ${sname}`,
              status: 'draft', planned_total_ars: 0, actual_total_ars: 0,
              difference_total_ars: 0, difference_pct: 0, difference_level: null,
              difference_reason: null, gerencia_alert_required: false,
              purchase_date: null, eta_date: null, invoice_number: null,
              remito_number: null, attachment_url: null, notes: null,
              created_at: now, updated_at: now,
            }),
          );
          setShow(false); setSupId(''); setSupName('');
        }}
        className="rounded bg-blue-600 text-white text-[10px] px-2 py-1 disabled:opacity-50"
      >Crear</button>
      <button
        type="button"
        onClick={() => { setShow(false); setSupId(''); setSupName(''); }}
        className="text-[10px] text-gray-500"
      >×</button>
    </div>
  );
}

function BatchCard(props: {
  batch: ExecutionBatchRow;
  items: ExecutionBatchItemRow[];
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
}) {
  const { batch, items, suppliers, isPending, onAction } = props;
  const mut = useContext(CaseMutateContext);
  const [open, setOpen] = useState(false);
  const [editMeta, setEditMeta] = useState(false);

  const [supplierName, setSupplierName] = useState(batch.supplier_name);
  const [purchaseDate, setPurchaseDate] = useState(batch.purchase_date ?? '');
  const [etaDate, setEtaDate] = useState(batch.eta_date ?? '');
  const [invoice, setInvoice] = useState(batch.invoice_number ?? '');
  const [remito, setRemito] = useState(batch.remito_number ?? '');
  const [attachUrl, setAttachUrl] = useState(batch.attachment_url ?? '');
  const [notes, setNotes] = useState(batch.notes ?? '');
  const [diffReason, setDiffReason] = useState(batch.difference_reason ?? '');
  const [batchStatus, setBatchStatus] = useState(batch.status);

  const supplierChanged =
    batch.approved_supplier_name &&
    batch.supplier_name.toLowerCase().trim() !== batch.approved_supplier_name.toLowerCase().trim();

  function handleSaveMeta() {
    const reasonRequired = batch.difference_level === 'medium' || batch.difference_level === 'major';
    if (reasonRequired && !diffReason.trim()) {
      alert('Motivo obligatorio para diferencias mayores al umbral menor.');
      return;
    }
    onAction(() => updateExecutionBatch({
      batchId: batch.id,
      supplierName: supplierName.trim() || undefined,
      status: batchStatus,
      purchaseDate: purchaseDate || null,
      etaDate: etaDate || null,
      invoiceNumber: invoice || null,
      remitoNumber: remito || null,
      attachmentUrl: attachUrl || null,
      notes: notes || null,
      differenceReason: diffReason || null,
    }), () => mut.patchBatch(batch.id, {
      supplier_name: supplierName.trim() || batch.supplier_name,
      status: batchStatus,
      purchase_date: purchaseDate || null,
      eta_date: etaDate || null,
      invoice_number: invoice || null,
      remito_number: remito || null,
      attachment_url: attachUrl || null,
      notes: notes || null,
      difference_reason: diffReason || null,
    }));
    setEditMeta(false);
  }

  const diffColor = batch.difference_level === 'major' ? 'text-red-600'
                  : batch.difference_level === 'medium' ? 'text-amber-700'
                  : 'text-gray-500';

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-gray-100">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <button onClick={() => setOpen((v) => !v)} className="text-left w-full">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-gray-900 truncate">{batch.title}</span>
                <span className={[
                  'rounded px-1.5 py-0.5 border text-[9px]',
                  batch.status === 'draft'                ? 'bg-gray-100 text-gray-600 border-gray-200' :
                  batch.status === 'ordered'              ? 'bg-blue-50 text-blue-700 border-blue-200' :
                  batch.status === 'partially_purchased'  ? 'bg-amber-50 text-amber-700 border-amber-200' :
                  batch.status === 'purchased'            ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                                            'bg-red-50 text-red-700 border-red-200',
                ].join(' ')}>{BATCH_STATUS_LABEL[batch.status]}</span>
                {supplierChanged && (
                  <span className="rounded bg-amber-100 text-amber-800 border border-amber-200 px-1.5 py-0.5 text-[9px]">
                    Proveedor distinto al aprobado
                  </span>
                )}
                {batch.gerencia_alert_required && (
                  <span className="rounded bg-red-100 text-red-800 border border-red-300 px-1.5 py-0.5 text-[9px] font-semibold">
                    ⚠ Diferencia grande — avisar a Gerencia
                  </span>
                )}
              </div>
              <div className="mt-1 text-[10px] text-gray-500 flex items-center gap-3 flex-wrap">
                <span>{items.length} ítem{items.length === 1 ? '' : 's'}</span>
                <span className="tabular-nums">aprobado {fmt(batch.planned_total_ars)}</span>
                <span className="tabular-nums">real {fmt(batch.actual_total_ars)}</span>
                {batch.difference_total_ars !== 0 && (
                  <span className={`tabular-nums ${diffColor}`}>
                    {batch.difference_total_ars > 0 ? '+' : '−'}{fmt(Math.abs(batch.difference_total_ars))}
                    {' '}({batch.difference_pct > 0 ? '+' : ''}{batch.difference_pct.toFixed(1).replace('.', ',')}%)
                  </span>
                )}
                {batch.purchase_date && <span>Compra: {batch.purchase_date}</span>}
                {batch.invoice_number && <span>Fact: {batch.invoice_number}</span>}
              </div>
            </button>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button onClick={() => setEditMeta((v) => !v)} className="text-[10px] text-gray-500 hover:text-gray-900">{editMeta ? 'Cancelar' : 'Editar'}</button>
            <button
              onClick={() => {
                if (confirm(`Eliminar bloque "${batch.title}"? Los ítems aprobados quedan en pendientes.`)) {
                  onAction(() => deleteExecutionBatch(batch.id), () => mut.removeBatch(batch.id));
                }
              }}
              className="text-[10px] text-red-500 hover:text-red-700"
            >Eliminar</button>
          </div>
        </div>
      </div>

      {/* Editor de metadata */}
      {editMeta && (
        <div className="px-4 py-3 bg-gray-50/40 border-b border-gray-100">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
            <div>
              <label className="text-[9px] text-gray-400 block">Proveedor (real)</label>
              <input
                list={`sup-list-${batch.id}`}
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]"
              />
              <datalist id={`sup-list-${batch.id}`}>
                {suppliers.map((s) => <option key={s.id} value={s.name} />)}
              </datalist>
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Estado</label>
              <select value={batchStatus} onChange={(e) => setBatchStatus(e.target.value as ExecutionBatchRow['status'])} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]">
                {Object.entries(BATCH_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Fecha compra</label>
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">ETA entrega</label>
              <input type="date" value={etaDate} onChange={(e) => setEtaDate(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">N° factura</label>
              <input value={invoice} onChange={(e) => setInvoice(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">N° remito</label>
              <input value={remito} onChange={(e) => setRemito(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div className="col-span-2">
              <label className="text-[9px] text-gray-400 block">
                Factura/Remito — link o referencia
                <span className="text-[8px] text-amber-600 ml-1">(deuda: upload real con Storage pendiente)</span>
              </label>
              <input value={attachUrl} onChange={(e) => setAttachUrl(e.target.value)} placeholder="https://… o ref interna" className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div className="col-span-2 md:col-span-4">
              <label className="text-[9px] text-gray-400 block">Observación</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            {(batch.difference_level === 'medium' || batch.difference_level === 'major') && (
              <div className="col-span-2 md:col-span-4">
                <label className={`text-[9px] block font-semibold ${batch.difference_level === 'major' ? 'text-red-700' : 'text-amber-700'}`}>
                  Motivo obligatorio (diferencia {batch.difference_level === 'major' ? 'grande' : 'media'})
                </label>
                <textarea
                  value={diffReason} onChange={(e) => setDiffReason(e.target.value)} rows={2}
                  placeholder="Proveedor cambió precio / promo vencida / urgencia / sin stock / compra en otro proveedor / decisión coordinada con Gerencia"
                  className={[
                    'w-full rounded border px-1.5 py-1 text-[11px]',
                    batch.difference_level === 'major' ? 'border-red-200 bg-red-50/40' : 'border-amber-200 bg-amber-50/40',
                  ].join(' ')}
                />
              </div>
            )}
          </div>
          <div className="mt-2 flex items-center justify-between text-[9px] text-gray-400">
            <span>
              Umbrales: menor ≤{DIFF_MINOR_PCT}% o ≤${DIFF_MINOR_ARS.toLocaleString('es-AR')} · grande &gt;{DIFF_MAJOR_PCT}% o &gt;${DIFF_MAJOR_ARS.toLocaleString('es-AR')}
            </span>
            <button
              type="button" disabled={isPending}
              onClick={handleSaveMeta}
              className="rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1"
            >Guardar bloque</button>
          </div>
        </div>
      )}

      {/* Tabla de ítems */}
      {open && items.length > 0 && (
        <div className="px-2 py-2 overflow-x-auto">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-gray-500 border-b border-gray-200">
                <th className="text-left px-2 py-1 font-medium">Ítem</th>
                <th className="text-right px-1 py-1 font-medium">Cant. aprob.</th>
                <th className="text-right px-1 py-1 font-medium">Cant. plan.</th>
                <th className="text-right px-1 py-1 font-medium">Cant. compr.</th>
                <th className="text-right px-1 py-1 font-medium">P.U. aprob.</th>
                <th className="text-right px-1 py-1 font-medium">P.U. real</th>
                <th className="text-right px-1 py-1 font-medium">Subtot. aprob.</th>
                <th className="text-right px-1 py-1 font-medium">Subtot. real</th>
                <th className="text-right px-1 py-1 font-medium">Δ</th>
                <th className="text-left px-1 py-1 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {items.map((bi) => (
                <BatchItemRow key={bi.id} item={bi} isPending={isPending} onAction={onAction} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && items.length === 0 && (
        <p className="px-4 py-3 text-[10px] text-gray-400 italic">Bloque vacío. (Aún no soportamos agregar ítems manualmente al bloque — deuda V1.9)</p>
      )}
    </div>
  );
}

function BatchItemRow({ item, isPending, onAction }: {
  item: ExecutionBatchItemRow;
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [editing, setEditing] = useState(false);
  const [planned, setPlanned] = useState(String(item.planned_quantity ?? 0));
  const [bought, setBought]   = useState(String(item.purchased_quantity ?? 0));
  const [realUp, setRealUp]   = useState(item.real_unit_price_ars != null ? String(item.real_unit_price_ars) : '');
  const [status, setStatus]   = useState(item.status);
  const [notes, setNotes]     = useState(item.notes ?? '');

  const diff = (item.real_subtotal_ars ?? 0) - item.approved_subtotal_ars;
  const diffPct = item.approved_subtotal_ars > 0 ? (diff / item.approved_subtotal_ars) * 100 : 0;
  const diffColor = Math.abs(diffPct) > DIFF_MAJOR_PCT ? 'text-red-600'
                  : Math.abs(diffPct) > DIFF_MINOR_PCT ? 'text-amber-700' : 'text-gray-500';

  function save() {
    const plannedN = parseFloat(planned) || 0;
    const boughtN = parseFloat(bought) || 0;
    const realN = realUp ? (parseFloat(realUp) || 0) : null;
    onAction(() => updateExecutionBatchItem({
      itemId: item.id,
      plannedQuantity: plannedN,
      purchasedQuantity: boughtN,
      realUnitPriceArs: realN,
      status,
      notes: notes || null,
    }), () => mut.patchBatchItem(item.id, {
      planned_quantity: plannedN,
      purchased_quantity: boughtN,
      real_unit_price_ars: realN,
      real_subtotal_ars: realN != null ? Math.round(realN * boughtN * 100) / 100 : null,
      status,
      notes: notes || null,
    }));
    setEditing(false);
  }

  if (editing) {
    return (
      <tr className="bg-blue-50/40">
        <td className="px-2 py-1">
          <div className="text-[10px] font-medium text-gray-900 truncate max-w-[260px]">{item.designation_snapshot}</div>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="notas" className="mt-1 w-full rounded border border-gray-200 px-1 py-0.5 text-[9px]" />
        </td>
        <td className="px-1 py-1 text-right tabular-nums text-gray-500">{fmtQty(item.approved_quantity)}</td>
        <td className="px-1 py-1"><input value={planned} onChange={(e) => setPlanned(e.target.value)} className="w-16 rounded border border-gray-200 px-1 py-0.5 text-[10px] text-right tabular-nums" /></td>
        <td className="px-1 py-1"><input value={bought} onChange={(e) => setBought(e.target.value)} className="w-16 rounded border border-gray-200 px-1 py-0.5 text-[10px] text-right tabular-nums" /></td>
        <td className="px-1 py-1 text-right tabular-nums text-gray-500">{fmt(item.approved_unit_price_ars)}</td>
        <td className="px-1 py-1"><input value={realUp} onChange={(e) => setRealUp(e.target.value)} placeholder={String(item.approved_unit_price_ars)} className="w-20 rounded border border-gray-200 px-1 py-0.5 text-[10px] text-right tabular-nums" /></td>
        <td className="px-1 py-1 text-right tabular-nums text-gray-500">{fmt(item.approved_subtotal_ars)}</td>
        <td className="px-1 py-1 text-right tabular-nums text-gray-700">
          {realUp && bought ? fmt(parseFloat(realUp) * parseFloat(bought)) : '—'}
        </td>
        <td className="px-1 py-1 text-right text-gray-300">—</td>
        <td className="px-1 py-1">
          <select value={status} onChange={(e) => setStatus(e.target.value as ExecutionBatchItemRow['status'])} className="rounded border border-gray-200 px-1 py-0.5 text-[9px]">
            {Object.entries(ITEM_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <div className="mt-1 flex gap-1">
            <button type="button" disabled={isPending} onClick={save} className="rounded bg-gray-800 text-white text-[9px] px-2 py-0.5 disabled:opacity-50">Guardar</button>
            <button type="button" onClick={() => setEditing(false)} className="text-[9px] text-gray-500">Cancelar</button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-b border-gray-100 hover:bg-gray-50/50 cursor-pointer" onClick={() => setEditing(true)}>
      <td className="px-2 py-1">
        <div className="text-[10px] font-medium text-gray-900 truncate max-w-[260px]">{item.designation_snapshot}</div>
        {item.notes && <div className="text-[9px] text-gray-400 truncate max-w-[260px]">{item.notes}</div>}
      </td>
      <td className="px-1 py-1 text-right tabular-nums text-gray-500">{fmtQty(item.approved_quantity)} {item.unit_snapshot ?? ''}</td>
      <td className="px-1 py-1 text-right tabular-nums text-gray-700">{fmtQty(item.planned_quantity)}</td>
      <td className="px-1 py-1 text-right tabular-nums text-gray-900 font-medium">{fmtQty(item.purchased_quantity)}</td>
      <td className="px-1 py-1 text-right tabular-nums text-gray-500">{fmt(item.approved_unit_price_ars)}</td>
      <td className="px-1 py-1 text-right tabular-nums">{item.real_unit_price_ars != null ? fmt(item.real_unit_price_ars) : <span className="text-gray-300">—</span>}</td>
      <td className="px-1 py-1 text-right tabular-nums text-gray-500">{fmt(item.approved_subtotal_ars)}</td>
      <td className="px-1 py-1 text-right tabular-nums">{item.real_subtotal_ars != null ? fmt(item.real_subtotal_ars) : <span className="text-gray-300">—</span>}</td>
      <td className={`px-1 py-1 text-right tabular-nums ${diffColor}`}>
        {item.real_subtotal_ars != null && diff !== 0 ? `${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))}` : '—'}
      </td>
      <td className="px-1 py-1">
        <span className={[
          'rounded px-1 py-0.5 border text-[9px]',
          item.status === 'pending'   ? 'bg-gray-100 text-gray-600 border-gray-200' :
          item.status === 'partial'   ? 'bg-amber-50 text-amber-700 border-amber-200' :
          item.status === 'purchased' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                         'bg-red-50 text-red-700 border-red-200',
        ].join(' ')}>{ITEM_STATUS_LABEL[item.status]}</span>
      </td>
    </tr>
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

function Stat({ label, value, sub, color }: { label: string; value: string; sub?: string; color?: 'green' | 'red' | 'gray' }) {
  const cls = color === 'green' ? 'text-emerald-700' : color === 'red' ? 'text-red-600' : 'text-gray-900';
  return (
    <div>
      <p className="text-[9px] text-gray-400 uppercase tracking-wider">{label}</p>
      <p className={`mt-0.5 text-[13px] font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="text-[9px] text-gray-400 tabular-nums">{sub}</p>}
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

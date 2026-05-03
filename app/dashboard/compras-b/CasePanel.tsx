'use client';

import { useMemo, useState, useTransition } from 'react';
import type {
  ProjectRow, RevisionRow, CaseRow, BudgetItemRow, SupplierLite,
  QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
} from './types';
import {
  saveQuoteOption, deleteQuoteOption, setItemSelection, applyAutoRule,
  approveStrategy, requestStrategyReview, setUrgentAuthorization,
  updateTracking, createConsultation, updateConsultationStatus,
} from './actions';

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number): string { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function fmtRev(n: number): string { return `Rev. ${String(n).padStart(2, '0')}`; }
function pctStr(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',')) + '%';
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

const TRACKING_LABEL: Record<string, string> = {
  a_comprar:        'A comprar',
  comprado:         'Comprado',
  entrega_parcial:  'Entrega parcial',
  recibido:         'Recibido',
  con_problema:     'Con problema',
  cerrado:          'Cerrado',
};

// ── Component ────────────────────────────────────────────────────────────────

type Stage = 'pricing' | 'strategy' | 'tracking';

type Props = {
  project: ProjectRow;
  revision: RevisionRow;
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  items: BudgetItemRow[];
  sectionByCat: Map<string, string>;       // catalog_category_id → cost_type
  catNameMap: Map<string, string>;         // catalog_category_id → name
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
};

export default function CasePanel(props: Props) {
  const {
    project, revision, purchaseCase, suppliers, items, sectionByCat, catNameMap,
    options, selections, approved, consultations,
  } = props;

  const [stage, setStage] = useState<Stage>('pricing');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  const okGerencia = purchaseCase.status === 'strategy_approved'
                  || purchaseCase.status === 'tracking'
                  || purchaseCase.status === 'closed';
  const urgentOk   = !!purchaseCase.urgent_authorization_at;
  const trackingUnlocked = okGerencia || urgentOk;

  // ── Items materiales ordenados por impacto económico ─────────────────────
  // 1) excluir Mano de Obra
  // 2) ordenar categorías por total decreciente, ítems dentro por subtotal decreciente

  type ItemRow = BudgetItemRow & { categoryName: string; categoryId: string | null; subtotal: number };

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
        subtotal: it.quantity_base * (it.unit_price ?? 0),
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
    let promoCount = 0;
    for (const r of rows) {
      const sel = selByItem.get(r.id);
      if (sel?.selected_option_id) {
        const opt = options.find((o) => o.id === sel.selected_option_id);
        if (opt) {
          pricedSubtotal += r.subtotal;
          const selSub = r.quantity_base * (opt.net_price_ars ?? 0);
          selectedTotal += selSub;
          if (sel.fixed_manually) manualFixCount++;
          if (sel.reason === 'marca_obligatoria') mandatoryBrandCount++;
          if (sel.reason === 'promo_valida' || sel.reason === 'urgencia') promoCount++;
          // Compara contra menor opción cargada para ese item
          const opts = optsByItem.get(r.id) ?? [];
          const minNet = opts.reduce((m, o) => (o.net_price_ars > 0 && (m === 0 || o.net_price_ars < m) ? o.net_price_ars : m), 0);
          if (minNet > 0 && opt.net_price_ars > minNet * 1.05) overcostCount++;
        }
      }
    }
    return {
      progressPct: totalMaterial > 0 ? (pricedSubtotal / totalMaterial) * 100 : 0,
      pricedSubtotal,
      selectedTotal,
      diff: selectedTotal - pricedSubtotal,
      diffPct: pricedSubtotal > 0 ? ((selectedTotal - pricedSubtotal) / pricedSubtotal) * 100 : 0,
      manualFixCount, mandatoryBrandCount, overcostCount, promoCount,
    };
  }, [rows, selByItem, options, optsByItem, totalMaterial]);

  // Críticos pendientes: top 5 ítems sin selección por subtotal
  const criticalPending = useMemo(() => {
    return rows
      .filter((r) => !selByItem.get(r.id)?.selected_option_id)
      .slice(0, 5);
  }, [rows, selByItem]);

  function runAction<T>(fn: () => Promise<T & { error?: string }>) {
    setError(null);
    startTransition(async () => {
      const r = await fn();
      if (r && 'error' in r && r.error) setError(r.error as string);
    });
  }

  const isSuperseded = (purchaseCase.status as string) === 'superseded';
  const isReplacement = !!revision.replaces_revision_id;

  return (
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
      {/* Breadcrumb */}
      <div className="flex items-center justify-between gap-3 mb-4">
        <div className="text-[11px] text-gray-500">
          <span className="text-gray-400">Compras B</span>
          <span className="mx-1.5 text-gray-300">/</span>
          <span className="text-gray-700 font-medium">{project.name}</span>
          <span className="mx-1.5 text-gray-300">/</span>
          <span className="text-gray-700 font-mono">{fmtRev(revision.revision_number)}</span>
        </div>
        <div className="flex items-center gap-2">
          <span className="text-[10px] text-gray-400">
            {okGerencia ? '✓ OK Gerencia' : urgentOk ? '⚡ Autorización urgente' : 'Sin OK Gerencia'}
          </span>
        </div>
      </div>

      {/* Resumen banner */}
      <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card label="Total cotizado material" value={fmt(totalMaterial)} />
        <Card label="Avance precios" value={pctStr(stats.progressPct)} sub={`${fmt(stats.pricedSubtotal)} de ${fmt(totalMaterial)}`} />
        <Card label="Total seleccionado" value={fmt(stats.selectedTotal)} />
        <Card
          label={stats.diff < 0 ? 'Ahorro estimado' : 'Sobrecosto estimado'}
          value={`${stats.diff < 0 ? '−' : '+'}${fmt(Math.abs(stats.diff))}`}
          accent={stats.diff < 0 ? 'green' : stats.diff > 0 ? 'red' : 'gray'}
          sub={pctStr(Math.abs(stats.diffPct)) + ' vs cotizado'}
        />
      </div>

      {/* Tabs */}
      <div className="mb-4 border-b border-gray-200 flex gap-1">
        <Tab active={stage === 'pricing'}  onClick={() => setStage('pricing')}>1. Cargar precios</Tab>
        <Tab active={stage === 'strategy'} onClick={() => setStage('strategy')}>2. Estrategia</Tab>
        <Tab active={stage === 'tracking'} onClick={() => setStage('tracking')} disabled={!trackingUnlocked}>
          3. Seguimiento {!trackingUnlocked && '🔒'}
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
        />
      )}
      {stage === 'strategy' && (
        <StrategyStage
          purchaseCase={purchaseCase}
          stats={stats}
          rows={rows}
          consultations={consultations}
          isPending={isPending}
          onAction={runAction}
        />
      )}
      {stage === 'tracking' && (
        <TrackingStage
          trackingUnlocked={trackingUnlocked}
          purchaseCase={purchaseCase}
          approved={approved}
          isPending={isPending}
          onAction={runAction}
        />
      )}
    </div>
  );
}

// ── ETAPA 1: PRICING ─────────────────────────────────────────────────────────

function PricingStage(props: {
  rows: (BudgetItemRow & { categoryName: string; categoryId: string | null; subtotal: number })[];
  totalMaterial: number;
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  optsByItem: Map<string, QuoteOptionRow[]>;
  selByItem: Map<string, SelectionRow>;
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>) => void;
  criticalPending: (BudgetItemRow & { categoryName: string; subtotal: number })[];
  stats: { manualFixCount: number };
}) {
  const { rows, purchaseCase, suppliers, optsByItem, selByItem, isPending, onAction, criticalPending } = props;
  const [expanded, setExpanded] = useState<string | null>(null);

  // Agrupar por categoría preservando orden
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((cat) => ({ cat, items: map.get(cat)! }));
  }, [rows]);

  const lockedFromCase = purchaseCase.status === 'closed';

  return (
    <div className="space-y-4">
      {/* Acciones automáticas */}
      <div className="flex flex-wrap items-center gap-2">
        <button
          type="button"
          disabled={isPending || lockedFromCase}
          onClick={() => onAction(() => applyAutoRule(purchaseCase.id, 'min_price'))}
          className="rounded-md bg-emerald-600 hover:bg-emerald-700 text-white text-[11px] font-medium px-3 py-1.5 disabled:opacity-50"
        >
          ⚡ Aplicar menor precio
        </button>
        <button
          type="button"
          disabled={isPending || lockedFromCase}
          onClick={() => onAction(() => applyAutoRule(purchaseCase.id, 'min_lead'))}
          className="rounded-md bg-blue-600 hover:bg-blue-700 text-white text-[11px] font-medium px-3 py-1.5 disabled:opacity-50"
        >
          ⏱ Aplicar menor plazo
        </button>
        <span className="text-[10px] text-gray-400 ml-2">No pisa ítems fijados manualmente</span>
      </div>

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

      {/* Tabla agrupada */}
      {grouped.length === 0 ? (
        <p className="rounded-md border border-dashed border-gray-200 bg-white py-8 text-center text-[11px] text-gray-400 italic">
          Esta revisión no tiene ítems materiales cargados.
        </p>
      ) : grouped.map((g) => {
        const catTotal = g.items.reduce((s, i) => s + i.subtotal, 0);
        return (
          <div key={g.cat} className="rounded-lg border border-gray-200 bg-white overflow-hidden">
            <div className="flex items-baseline justify-between px-4 py-2 bg-gray-50 border-b border-gray-200">
              <h3 className="text-[12px] font-semibold text-gray-700">{g.cat}</h3>
              <span className="text-[10px] text-gray-500 tabular-nums">{fmt(catTotal)} · {g.items.length} ítems</span>
            </div>
            <div className="divide-y divide-gray-100">
              {g.items.map((it) => {
                const opts = optsByItem.get(it.id) ?? [];
                const sel  = selByItem.get(it.id);
                const isExp = expanded === it.id;
                return (
                  <ItemRowBlock
                    key={it.id}
                    item={it}
                    options={opts}
                    selection={sel}
                    suppliers={suppliers}
                    purchaseCase={purchaseCase}
                    expanded={isExp}
                    onToggle={() => setExpanded(isExp ? null : it.id)}
                    isPending={isPending}
                    onAction={props.onAction}
                  />
                );
              })}
            </div>
          </div>
        );
      })}
    </div>
  );
}

function ItemRowBlock(props: {
  item: BudgetItemRow & { categoryName: string; subtotal: number };
  options: QuoteOptionRow[];
  selection: SelectionRow | undefined;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  expanded: boolean;
  onToggle: () => void;
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>) => void;
}) {
  const { item, options, selection, suppliers, purchaseCase, expanded, onToggle, isPending, onAction } = props;
  const lockedCase = purchaseCase.status === 'closed' || purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking';

  const selOpt = options.find((o) => o.id === selection?.selected_option_id) ?? null;
  const minNet = options.reduce((m, o) => (o.net_price_ars > 0 && (m === 0 || o.net_price_ars < m) ? o.net_price_ars : m), 0);

  return (
    <div className="px-4 py-2.5">
      {/* Línea técnica bloqueada (de OT) */}
      <div className="flex items-start gap-3">
        <button onClick={onToggle} className="text-[10px] text-gray-400 hover:text-gray-700 mt-0.5">
          {expanded ? '▼' : '▶'}
        </button>
        <div className="grid grid-cols-[2.5fr_1fr_0.7fr_0.7fr_1fr_1fr] gap-3 flex-1 text-[11px]">
          <div className="min-w-0">
            <div className="text-gray-900 font-medium truncate">{item.free_description ?? '—'}</div>
            <div className="text-[10px] text-gray-400 mt-0.5">
              {item.family_code && <>{item.family_code} · </>}
              {item.brand && <>{item.brand} · </>}
              {item.notes && <>{item.notes}</>}
            </div>
          </div>
          <div className="text-gray-500 tabular-nums">{item.quantity_base} {item.unit_symbol ?? ''}</div>
          <div className="text-gray-500 tabular-nums">{item.unit_price != null ? fmt(item.unit_price) : '—'}</div>
          <div className="text-gray-700 tabular-nums font-medium">{fmt(item.subtotal)}</div>
          <div className="text-[10px] text-gray-500">
            {selOpt ? (
              <>
                <div className="font-medium text-gray-700">{selOpt.supplier_name_snapshot ?? '—'}</div>
                <div className="tabular-nums">{fmt(selOpt.net_price_ars * item.quantity_base)}</div>
              </>
            ) : <span className="text-gray-300 italic">Sin selección</span>}
          </div>
          <div className="text-[10px]">
            {selection?.fixed_manually && (
              <span className="rounded bg-amber-50 border border-amber-200 text-amber-700 px-1 py-0.5">
                Fijado{selection.reason ? `: ${REASON_LABEL[selection.reason]}` : ''}
              </span>
            )}
          </div>
        </div>
      </div>

      {/* Opciones expandidas */}
      {expanded && (
        <div className="mt-3 ml-6 space-y-2">
          {[1, 2, 3].map((slot) => {
            const opt = options.find((o) => o.slot === slot);
            return (
              <SlotEditor
                key={slot}
                slot={slot}
                option={opt}
                item={item}
                suppliers={suppliers}
                caseId={purchaseCase.id}
                isSelected={!!opt && selOpt?.id === opt.id}
                isPending={isPending}
                lockedCase={lockedCase}
                minNet={minNet}
                onSelect={(reason, reasonText, fixed) => onAction(() => setItemSelection({
                  caseId: purchaseCase.id,
                  budgetItemId: item.id,
                  optionId: opt?.id ?? null,
                  fixedManually: fixed,
                  reason: reason ?? null,
                  reasonText: reasonText ?? null,
                }))}
                onSave={(payload) => onAction(() => saveQuoteOption({
                  caseId: purchaseCase.id,
                  budgetItemId: item.id,
                  slot,
                  ...payload,
                }))}
                onDelete={(id) => onAction(() => deleteQuoteOption(id))}
                currentSelection={selection}
              />
            );
          })}
          {selection?.selected_option_id && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => onAction(() => setItemSelection({
                caseId: purchaseCase.id, budgetItemId: item.id,
                optionId: null, fixedManually: false, reason: null, reasonText: null,
              }))}
              className="text-[10px] text-gray-500 hover:text-gray-900 underline"
            >
              Limpiar selección
            </button>
          )}
        </div>
      )}
    </div>
  );
}

function SlotEditor(props: {
  slot: number;
  option: QuoteOptionRow | undefined;
  item: BudgetItemRow;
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
}) {
  const { slot, option, item, suppliers, isSelected, isPending, lockedCase, minNet, onSelect, onSave, onDelete, currentSelection } = props;

  const [supplierId, setSupplierId] = useState(option?.supplier_id ?? '');
  const [supplierName, setSupplierName] = useState(option?.supplier_name_snapshot ?? '');
  const [brand, setBrand] = useState(option?.brand ?? '');
  const [altBrand, setAltBrand] = useState(option?.alt_brand ?? '');
  const [currency, setCurrency] = useState<'ARS' | 'USD'>(option?.currency ?? 'ARS');
  const [unitPrice, setUnitPrice] = useState(String(option?.unit_price ?? ''));
  const [discount, setDiscount] = useState(String(option?.discount_pct ?? '0'));
  const [usdRate, setUsdRate] = useState(String(option?.usd_rate ?? ''));
  const [usdSource, setUsdSource] = useState<'auto' | 'manual'>(option?.usd_rate_source ?? 'manual');
  const [leadDays, setLeadDays] = useState(String(option?.lead_time_days ?? ''));
  const [availability, setAvailability] = useState(option?.availability ?? '');
  const [notes, setNotes] = useState(option?.notes ?? '');

  const [showReason, setShowReason] = useState(false);
  const [reason, setReason] = useState<string>('');
  const [reasonText, setReasonText] = useState('');

  function handleSave() {
    const up = parseFloat(unitPrice) || 0;
    const dc = parseFloat(discount) || 0;
    const ur = currency === 'USD' ? (parseFloat(usdRate) || 0) || null : null;
    onSave({
      supplierId: supplierId || null,
      supplierName: supplierId ? suppliers.find((s) => s.id === supplierId)?.name : supplierName,
      brand, altBrand, currency,
      unitPrice: up, discountPct: dc,
      usdRate: ur,
      usdRateSource: currency === 'USD' ? usdSource : null,
      leadTimeDays: leadDays ? parseInt(leadDays, 10) : null,
      availability, notes,
    });
  }

  function handleSelectClick() {
    if (!option) return;
    if (option.net_price_ars > 0 && minNet > 0 && option.net_price_ars > minNet * 1.001) {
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

  const diffVsCotizado = option ? option.net_price_ars - (item.unit_price ?? 0) : 0;
  const diffPct = option && (item.unit_price ?? 0) > 0
    ? (diffVsCotizado / (item.unit_price ?? 1)) * 100 : 0;

  return (
    <div className={[
      'rounded border px-3 py-2 text-[11px]',
      isSelected ? 'border-emerald-300 bg-emerald-50/40' : 'border-gray-200 bg-white',
    ].join(' ')}>
      <div className="flex items-center justify-between mb-1.5">
        <div className="flex items-center gap-2">
          <span className="text-[10px] font-medium text-gray-500">Opción {slot}</span>
          {option && minNet > 0 && option.net_price_ars === minNet && (
            <span className="text-[9px] bg-emerald-100 text-emerald-700 rounded px-1 py-0.5">Menor</span>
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
            <button onClick={() => setShowReason(false)} className="text-[10px] text-gray-500 hover:text-gray-900">Cancelar</button>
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
          <label className="text-[9px] text-gray-400 block">Marca</label>
          <input value={brand} onChange={(e) => setBrand(e.target.value)} className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]" />
        </div>
        <div>
          <label className="text-[9px] text-gray-400 block">Reemplazo</label>
          <input value={altBrand} onChange={(e) => setAltBrand(e.target.value)} className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]" />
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
          <>
            <div>
              <label className="text-[9px] text-gray-400 block">USD rate</label>
              <input value={usdRate} onChange={(e) => setUsdRate(e.target.value)} inputMode="decimal" className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px] text-right" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Origen rate</label>
              <select value={usdSource} onChange={(e) => setUsdSource(e.target.value as 'auto' | 'manual')} className="w-full rounded border border-gray-200 px-1.5 py-1 text-[11px]">
                <option value="manual">manual</option><option value="auto">auto</option>
              </select>
            </div>
          </>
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

      <div className="flex items-center justify-between mt-2">
        <div className="text-[10px] text-gray-500 tabular-nums">
          {option && (
            <>
              Neto ARS: <span className="font-medium text-gray-700">{fmt(option.net_price_ars)}</span>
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
  stats: { progressPct: number; pricedSubtotal: number; selectedTotal: number; diff: number; diffPct: number; manualFixCount: number; mandatoryBrandCount: number; overcostCount: number; promoCount: number };
  rows: BudgetItemRow[];
  consultations: ConsultationRow[];
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>) => void;
}) {
  const { purchaseCase, stats, consultations, isPending, onAction } = props;
  const [urgentNote, setUrgentNote] = useState('');
  const [showUrgent, setShowUrgent] = useState(false);

  const [consTarget, setConsTarget] = useState<'gerencia' | 'oficina_tecnica'>('gerencia');
  const [consType, setConsType] = useState('');
  const [consMessage, setConsMessage] = useState('');

  const inFlight = purchaseCase.status === 'strategy_review';
  const approved = purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || purchaseCase.status === 'closed';

  return (
    <div className="space-y-4">
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4 space-y-3">
        <h3 className="text-[12px] font-semibold text-gray-800">Resumen de estrategia</h3>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
          <Stat label="Avance precios"        value={pctStr(stats.progressPct)} />
          <Stat label="Total cotizado"        value={fmt(stats.pricedSubtotal)} />
          <Stat label="Total seleccionado"    value={fmt(stats.selectedTotal)} />
          <Stat
            label={stats.diff < 0 ? 'Ahorro' : 'Sobrecosto'}
            value={`${stats.diff < 0 ? '−' : '+'}${fmt(Math.abs(stats.diff))}`}
            sub={pctStr(Math.abs(stats.diffPct))}
            color={stats.diff < 0 ? 'green' : stats.diff > 0 ? 'red' : 'gray'}
          />
          <Stat label="Ítems fijados manualmente"  value={String(stats.manualFixCount)} />
          <Stat label="Marca obligatoria"          value={String(stats.mandatoryBrandCount)} />
          <Stat label="Sobrecostos relevantes"     value={String(stats.overcostCount)} sub="> 5% vs menor" />
          <Stat label="Urgencias / promo"          value={String(stats.promoCount)} />
        </dl>
      </div>

      {/* Acciones */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
        <h3 className="text-[12px] font-semibold text-gray-800 mb-2">Acciones</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isPending || inFlight || approved}
            onClick={() => onAction(() => requestStrategyReview(purchaseCase.id))}
            className="rounded-md bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1.5"
          >
            {inFlight ? 'En revisión Gerencia' : 'Solicitar OK Gerencia'}
          </button>
          <button
            type="button"
            disabled={isPending || approved}
            onClick={() => onAction(() => approveStrategy(purchaseCase.id))}
            className="rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1.5"
            title="Genera el snapshot inmutable de aprobación"
          >
            ✓ Aprobar estrategia (Gerencia)
          </button>
          <button
            type="button"
            disabled={isPending}
            onClick={() => setShowUrgent((v) => !v)}
            className="rounded-md bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium px-3 py-1.5"
          >
            ⚡ Autorización urgente puntual
          </button>
          {approved && <span className="text-[11px] text-emerald-700 font-medium">✓ Estrategia aprobada — seguimiento habilitado</span>}
        </div>
        {showUrgent && (
          <div className="mt-3 rounded bg-amber-50 border border-amber-200 px-3 py-2">
            <textarea
              value={urgentNote}
              onChange={(e) => setUrgentNote(e.target.value)}
              rows={2}
              placeholder="Motivo de la autorización urgente"
              className="w-full rounded border border-amber-200 px-2 py-1 text-[11px]"
            />
            <button
              type="button"
              disabled={isPending || !urgentNote.trim()}
              onClick={() => onAction(() => setUrgentAuthorization(purchaseCase.id, urgentNote))}
              className="mt-2 rounded bg-amber-600 hover:bg-amber-700 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Registrar autorización urgente
            </button>
          </div>
        )}
      </div>

      {/* Consultas */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
        <h3 className="text-[12px] font-semibold text-gray-800 mb-2">Consultas</h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-3">
          <select value={consTarget} onChange={(e) => setConsTarget(e.target.value as 'gerencia' | 'oficina_tecnica')}
                  className="rounded border border-gray-200 px-2 py-1 text-[11px]">
            <option value="gerencia">A Gerencia</option>
            <option value="oficina_tecnica">A Oficina Técnica</option>
          </select>
          <input value={consType} onChange={(e) => setConsType(e.target.value)} placeholder="Tipo (pliego, plazo, urgencia…)" className="rounded border border-gray-200 px-2 py-1 text-[11px]" />
          <button
            type="button" disabled={isPending || !consMessage.trim()}
            onClick={() => onAction(() => createConsultation({
              caseId: purchaseCase.id, target: consTarget,
              consultationType: consType, message: consMessage,
            }))}
            className="rounded bg-gray-800 hover:bg-gray-700 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
          >
            Enviar consulta
          </button>
        </div>
        <textarea value={consMessage} onChange={(e) => setConsMessage(e.target.value)} rows={2}
                  placeholder="Mensaje de la consulta…"
                  className="w-full rounded border border-gray-200 px-2 py-1 text-[11px] mb-3" />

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
                          <button onClick={() => onAction(() => updateConsultationStatus(c.id, 'respondida'))} className="text-[10px] text-blue-600 hover:underline">Marcar respondida</button>
                        )}
                        <button onClick={() => onAction(() => updateConsultationStatus(c.id, 'cerrada'))} className="text-[10px] text-gray-500 hover:underline">Cerrar</button>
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

// ── ETAPA 3: TRACKING ────────────────────────────────────────────────────────

function TrackingStage(props: {
  trackingUnlocked: boolean;
  purchaseCase: CaseRow;
  approved: ApprovedItemRow[];
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>) => void;
}) {
  const { trackingUnlocked, purchaseCase, approved, isPending, onAction } = props;

  if (!trackingUnlocked) {
    return (
      <div className="rounded-lg border border-amber-200 bg-amber-50/40 px-5 py-8 text-center">
        <p className="text-[12px] font-semibold text-amber-800">🔒 Seguimiento bloqueado</p>
        <p className="mt-1 text-[11px] text-amber-700">
          Esta etapa se habilita cuando exista <strong>OK de Gerencia</strong> sobre la estrategia,
          o se registre una <strong>autorización urgente puntual</strong> en la pestaña Estrategia.
        </p>
      </div>
    );
  }

  if (approved.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-gray-200 bg-white py-10 text-center text-[11px] text-gray-400 italic">
        No hay ítems aprobados todavía. Aprobá la estrategia para generar el snapshot inmutable.
      </p>
    );
  }

  return (
    <div className="space-y-3">
      {purchaseCase.urgent_authorization_at && !['strategy_approved','tracking','closed'].includes(purchaseCase.status) && (
        <div className="rounded-md border border-amber-200 bg-amber-50/40 px-3 py-2 text-[11px] text-amber-800">
          ⚡ Trabajando bajo autorización urgente — falta OK formal de Gerencia.
        </div>
      )}
      {approved.map((a) => (
        <ApprovedItemRowBlock key={a.id} item={a} isPending={isPending} onAction={onAction} />
      ))}
    </div>
  );
}

function ApprovedItemRowBlock(props: {
  item: ApprovedItemRow;
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>) => void;
}) {
  const { item, isPending, onAction } = props;
  const [open, setOpen] = useState(false);

  const [trackStatus, setTrackStatus] = useState(item.tracking_status);
  const [purchaseDate, setPurchaseDate] = useState(item.purchase_date ?? '');
  const [invoiceNumber, setInvoiceNumber] = useState(item.invoice_number ?? '');
  const [invoicedPrice, setInvoicedPrice] = useState(String(item.invoiced_price_ars ?? ''));
  const [eta, setEta] = useState(item.eta_date ?? '');
  const [notes, setNotes] = useState(item.tracking_notes ?? '');
  const [stage, setStage] = useState(item.stage_label ?? '');
  const [kind, setKind] = useState(item.purchase_kind);
  const [diffReason, setDiffReason] = useState('');

  const totalAprobado = item.net_price_ars_approved * item.quantity_approved;

  function handleSave() {
    const invoiced = invoicedPrice ? parseFloat(invoicedPrice) : null;
    const totalApr = totalAprobado;
    const needReason = invoiced != null && Math.abs(invoiced - totalApr) > 0.5;
    if (needReason && !diffReason) {
      alert('La factura difiere del aprobado — registrá motivo de diferencia.');
      return;
    }
    onAction(() => updateTracking({
      approvedItemId: item.id,
      trackingStatus: trackStatus,
      purchaseDate: purchaseDate || null,
      invoiceNumber: invoiceNumber || null,
      invoicedPriceArs: invoiced,
      etaDate: eta || null,
      trackingNotes: notes || null,
      stageLabel: stage || null,
      purchaseKind: kind as 'compra_inicial' | 'compra_extra' | 'material_menor_agrupado',
      differenceReason: diffReason || null,
    }));
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white">
      <button onClick={() => setOpen((v) => !v)} className="w-full flex items-center justify-between px-4 py-2.5 hover:bg-gray-50 text-left">
        <div className="min-w-0 flex-1">
          <div className="text-[12px] font-medium text-gray-900 truncate">{item.designation_snapshot}</div>
          <div className="text-[10px] text-gray-400 mt-0.5">
            {item.category_name_snapshot && <>{item.category_name_snapshot} · </>}
            {item.supplier_name_snapshot ?? '—'}
            {item.brand_snapshot && <> · {item.brand_snapshot}</>}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="text-[11px] font-medium tabular-nums text-gray-900">{fmt(totalAprobado)}</div>
          <div className="text-[10px] mt-0.5">
            <span className={[
              'rounded px-1 py-0.5 border text-[9px]',
              item.tracking_status === 'a_comprar'       ? 'bg-gray-100 text-gray-600 border-gray-200'   :
              item.tracking_status === 'comprado'        ? 'bg-blue-50 text-blue-700 border-blue-200'    :
              item.tracking_status === 'entrega_parcial' ? 'bg-amber-50 text-amber-700 border-amber-200' :
              item.tracking_status === 'recibido'        ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
              item.tracking_status === 'con_problema'    ? 'bg-red-50 text-red-700 border-red-200'       :
                                                           'bg-gray-100 text-gray-500 border-gray-200',
            ].join(' ')}>{TRACKING_LABEL[item.tracking_status] ?? item.tracking_status}</span>
          </div>
        </div>
      </button>
      {open && (
        <div className="border-t border-gray-100 px-4 py-3 bg-gray-50/30">
          {/* Aprobado (read-only) */}
          <div className="mb-3 rounded border border-gray-200 bg-white px-3 py-2 text-[10px]">
            <p className="font-semibold text-gray-700 mb-1">Aprobado (inmutable)</p>
            <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-gray-600">
              <div>Cant: <span className="text-gray-900">{item.quantity_approved} {item.unit_symbol_snapshot}</span></div>
              <div>Precio neto ARS: <span className="text-gray-900">{fmt(item.net_price_ars_approved)}</span></div>
              <div>Moneda: <span className="text-gray-900">{item.currency}{item.usd_rate_used ? ` @ ${item.usd_rate_used}` : ''}</span></div>
              <div>Plazo: <span className="text-gray-900">{item.lead_time_days_approved ?? '—'} d</span></div>
              {item.reason && <div>Motivo: <span className="text-gray-900">{REASON_LABEL[item.reason]}</span></div>}
            </div>
          </div>
          {/* Editor seguimiento */}
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
            <div>
              <label className="text-[9px] text-gray-400 block">Estado</label>
              <select value={trackStatus} onChange={(e) => setTrackStatus(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]">
                {Object.entries(TRACKING_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Fecha compra</label>
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Factura/Remito</label>
              <input value={invoiceNumber} onChange={(e) => setInvoiceNumber(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Precio facturado total</label>
              <input value={invoicedPrice} onChange={(e) => setInvoicedPrice(e.target.value)} inputMode="decimal" className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px] text-right" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">ETA / Plazo</label>
              <input type="date" value={eta} onChange={(e) => setEta(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Etapa</label>
              <input value={stage} onChange={(e) => setStage(e.target.value)} placeholder="Planta Baja, Etapa 1…" className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-gray-400 block">Tipo de compra</label>
              <select value={kind} onChange={(e) => setKind(e.target.value as 'compra_inicial' | 'compra_extra' | 'material_menor_agrupado')} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]">
                <option value="compra_inicial">Compra inicial</option>
                <option value="compra_extra">Compra extra</option>
                <option value="material_menor_agrupado">Material menor agrupado</option>
              </select>
            </div>
            <div className="col-span-2 md:col-span-4">
              <label className="text-[9px] text-gray-400 block">Observación</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded border border-gray-200 bg-white px-1.5 py-1 text-[11px]" />
            </div>
            {invoicedPrice && Math.abs(parseFloat(invoicedPrice) - totalAprobado) > 0.5 && (
              <div className="col-span-2 md:col-span-4">
                <label className="text-[9px] text-amber-700 font-semibold block">Motivo de diferencia (factura ≠ aprobado)</label>
                <select value={diffReason} onChange={(e) => setDiffReason(e.target.value)} className="w-full rounded border border-amber-200 bg-amber-50/40 px-1.5 py-1 text-[11px]">
                  <option value="">— elegí motivo —</option>
                  <option value="oferta_vencida">Oferta vencida</option>
                  <option value="error_proveedor">Error proveedor</option>
                  <option value="cambio_previo">Cambio previo</option>
                  <option value="urgencia">Urgencia</option>
                  <option value="impuesto_extra">Impuesto / cargo extra</option>
                  <option value="otro">Otro</option>
                </select>
              </div>
            )}
          </div>
          <div className="mt-3 flex justify-end">
            <button
              type="button" disabled={isPending}
              onClick={handleSave}
              className="rounded bg-gray-800 hover:bg-gray-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1"
            >Guardar seguimiento</button>
          </div>
        </div>
      )}
    </div>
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

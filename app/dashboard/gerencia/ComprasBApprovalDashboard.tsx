'use client';

// Dashboard ejecutivo de aprobación de estrategia (Gerencia → Compras B).
// Muestra casos en estado 'strategy_review', permite comparar 4 estrategias
// (Propuesta Compras / Menor precio / Menor plazo / Equilibrio) sin modificar
// nada hasta aprobar. Reusa helpers de lib/compras-b-strategy y server actions
// existentes de Compras B (approveStrategy, applyAutoRule, applyEquilibrioRule,
// returnToCompras, createConsultation).

import { useMemo, useState } from 'react';
import {
  approveStrategy, applyAutoRule, applyEquilibrioRule,
  returnToCompras, createConsultation,
} from '@/app/dashboard/compras-b/actions';
import {
  computeStrategyAggregate, type StrategyKind, type StrategyAggregate,
  effectiveNetArs,
} from '@/lib/compras-b-strategy';
import type {
  CaseRow as PurchaseCaseRow, QuoteOptionRow, SelectionRow, ApprovedItemRow,
} from '@/app/dashboard/compras-b/types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type {
  ProjectRow, RevisionRow, LevelRow, TypologyRow, ItemRow, SectionRow, CategoryRow,
} from './types';

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number): string { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function fmtCompact(n: number): string {
  if (!n) return '$ 0';
  if (Math.abs(n) >= 1_000_000) return '$ ' + (n / 1_000_000).toFixed(1).replace('.', ',') + 'M';
  if (Math.abs(n) >= 10_000)    return '$ ' + Math.round(n / 1_000) + 'k';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}
function pctStr(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',')) + '%';
}

// ── Component ────────────────────────────────────────────────────────────────

type Props = {
  project: ProjectRow;
  revision: RevisionRow;
  purchaseCase: PurchaseCaseRow;
  levels: LevelRow[];
  typologies: TypologyRow[];
  items: ItemRow[];
  sections: SectionRow[];
  categories: CategoryRow[];
  options: QuoteOptionRow[];     // sólo del caso activo
  selections: SelectionRow[];    // sólo del caso activo
  approved: ApprovedItemRow[];   // sólo del caso activo
  usdRateInfo: UsdRateInfo;
  // Tanda C — Optimistic UI: el dueño del estado (GerenciaClient) refleja el
  // cambio de caso al instante (patchCase) y reconcilia con reloadCase.
  onPatchCase: (caseId: string, patch: Partial<PurchaseCaseRow>) => void;
  onReloadCase: (caseId: string) => Promise<void>;
};

export default function ComprasBApprovalDashboard(props: Props) {
  const {
    project, revision, purchaseCase,
    levels, typologies, items, sections, categories,
    options, selections, approved, usdRateInfo, onPatchCase, onReloadCase,
  } = props;

  const [strategy, setStrategy] = useState<StrategyKind>('proposal');
  const [thresholdDays, setThresholdDays] = useState<number>(2);
  const [showDetail, setShowDetail] = useState<boolean>(false);
  const [showReturn, setShowReturn] = useState<boolean>(false);
  const [returnComment, setReturnComment] = useState<string>('');
  const [showAsk, setShowAsk] = useState<boolean>(false);
  const [askComment, setAskComment] = useState<string>('');
  const [error, setError] = useState<string | null>(null);
  // Tanda C — sin freeze por useTransition. `busy` es un guard localizado solo
  // para la aprobación (multi-paso, pesada, sin reflejo optimista posible porque
  // el snapshot lo computa el server). El resto refleja optimista + reload.
  const isPending = false;
  const [busy, setBusy] = useState(false);

  // Snapshot aprobado: si el caso ya está aprobado, ese estado predomina.
  const isApproved = ['strategy_approved', 'tracking', 'closed'].includes(purchaseCase.status);

  // Dólar global vivo (en Gerencia es de referencia; al aprobar se snapshotea).
  const globalUsdRate: number | null = usdRateInfo.rate;

  // ── Multiplicadores y subtotal cotizado por ítem (replicando Compras B) ──
  const itemAgg = useMemo(() => {
    const lvlMul = new Map<string, number>();
    for (const l of levels) lvlMul.set(l.id, Number(l.multiplier ?? 1));
    const typoToRev = new Map<string, string>();
    const typoMul   = new Map<string, number>();
    for (const t of typologies) {
      typoMul.set(t.id, Number(t.multiplier ?? 1) * (lvlMul.get(t.level_id) ?? 1));
      const lvl = levels.find((l) => l.id === t.level_id);
      if (lvl) typoToRev.set(t.id, lvl.revision_id);
    }
    // Map de sección → cost_type para excluir labor de la estrategia de compra.
    const secCT = new Map<string, string>();
    for (const s of sections) if (s.revision_id === revision.id) secCT.set(s.catalog_category_id, s.cost_type);

    const cotizado = new Map<string, { appliedQty: number; unitPriceCotizado: number }>();
    const itemMeta = new Map<string, ItemRow & { categoryName: string }>();
    const catNameById = new Map(categories.map((c) => [c.id, c.name]));
    const itemIds: string[] = [];
    for (const it of items) {
      const revId = typoToRev.get(it.typology_id);
      if (revId !== revision.id) continue;
      const ct = it.subcategory_key ? secCT.get(it.subcategory_key) : null;
      if (ct === 'labor') continue;
      const m = typoMul.get(it.typology_id) ?? 1;
      const appliedQty = Number(it.quantity_base ?? 0) * m;
      cotizado.set(it.id, { appliedQty, unitPriceCotizado: Number(it.unit_price ?? 0) });
      const catName = it.subcategory_key ? (catNameById.get(it.subcategory_key) ?? '—') : '—';
      itemMeta.set(it.id, { ...it, categoryName: catName });
      itemIds.push(it.id);
    }
    return { cotizado, itemMeta, itemIds };
  }, [levels, typologies, items, sections, categories, revision.id]);

  // ── Cómputo de las 4 estrategias (paralelo, para los cards comparativos) ──
  const aggregates = useMemo(() => {
    const keys: StrategyKind[] = ['proposal', 'min_price', 'min_lead', 'equilibrio'];
    const m = new Map<StrategyKind, StrategyAggregate>();
    for (const k of keys) {
      m.set(k, computeStrategyAggregate(
        itemAgg.itemIds, itemAgg.cotizado, options, selections,
        globalUsdRate, k, thresholdDays,
      ));
    }
    return m;
  }, [itemAgg.itemIds, itemAgg.cotizado, options, selections, globalUsdRate, thresholdDays]);

  const active = aggregates.get(strategy)!;

  // Snapshot aprobado (si existe). Cuando isApproved, los datos ejecutivos
  // vienen del snapshot, no del cálculo vivo.
  const approvedAgg = useMemo(() => {
    if (!isApproved || approved.length === 0) return null;
    let elegido = 0;
    let cotizado = 0;
    let savings = 0;
    let overcost = 0;
    let manualFixed = 0;
    let maxLead: number | null = null;
    for (const a of approved) {
      const total = (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
      elegido += total;
      const cot = a.budget_item_id ? itemAgg.cotizado.get(a.budget_item_id) : null;
      const cotTotal = cot ? cot.appliedQty * cot.unitPriceCotizado : 0;
      cotizado += cotTotal;
      if (cotTotal > 0 && total < cotTotal * 0.999) savings++;
      if (cotTotal > 0 && total > cotTotal * 1.001) overcost++;
      if (a.reason) manualFixed++;
      if (a.lead_time_days_approved != null && (maxLead == null || a.lead_time_days_approved > maxLead)) {
        maxLead = a.lead_time_days_approved;
      }
    }
    const diff = elegido - cotizado;
    const diffPct = cotizado > 0 ? (diff / cotizado) * 100 : 0;
    return { totalCotizado: cotizado, totalElegido: elegido, diff, diffPct, maxLeadDays: maxLead, itemsWithSavings: savings, itemsWithOvercost: overcost, itemsManualFixed: manualFixed, itemsCount: approved.length };
  }, [isApproved, approved, itemAgg.cotizado]);

  // ── Lectura ejecutiva (texto simple, sin IA) ────────────────────────────
  const reading = useMemo<string[]>(() => {
    const useApproved = isApproved && approvedAgg;
    const diff = useApproved ? approvedAgg!.diff : active.diff;
    const diffPct = useApproved ? approvedAgg!.diffPct : active.diffPct;
    const maxLead = useApproved ? approvedAgg!.maxLeadDays : active.maxLeadDays;
    const overcost = useApproved ? approvedAgg!.itemsWithOvercost : active.itemsWithOvercost;
    const manualFixed = useApproved ? approvedAgg!.itemsManualFixed : active.itemsManualFixed;
    const withoutSel = useApproved ? 0 : active.itemsWithoutSelection;
    const lines: string[] = [];
    if (diff < -1) {
      lines.push(`Ahorra ${fmtCompact(-diff)} (${pctStr(Math.abs(diffPct))}) vs cotizado.`);
    } else if (diff > 1) {
      lines.push(`Sobrecosto de ${fmtCompact(diff)} (${pctStr(Math.abs(diffPct))}) sobre cotizado.`);
    } else {
      lines.push('Mantiene equilibrio frente al cotizado.');
    }
    if (maxLead != null && maxLead >= 30) {
      lines.push(`Plazo máximo elevado: hasta ${maxLead} días en ítems críticos.`);
    } else if (maxLead != null) {
      lines.push(`Plazo máximo: ${maxLead} días.`);
    }
    if (overcost > 0) {
      lines.push(`${overcost} ítem${overcost === 1 ? '' : 's'} con sobrecosto puntual.`);
    }
    if (manualFixed > 0) {
      lines.push(`${manualFixed} ítem${manualFixed === 1 ? '' : 's'} fijado${manualFixed === 1 ? '' : 's'} manualmente — no afectado${manualFixed === 1 ? '' : 's'} por la estrategia.`);
    }
    if (!isApproved && withoutSel > 0) {
      lines.push(`${withoutSel} ítem${withoutSel === 1 ? '' : 's'} sin selección — bloquea aprobación efectiva.`);
    }
    return lines;
  }, [active, isApproved, approvedAgg]);

  // ── Detalle por categoría (planilla opcional) ───────────────────────────
  const detailRows = useMemo(() => {
    const out: Array<{
      catName: string;
      itemId: string;
      designation: string;
      qty: number;
      unit: string;
      cotizado: number;
      elegido: number;
      diff: number;
      diffPct: number;
      lead: number | null;
      manualFixed: boolean;
    }> = [];
    for (const id of itemAgg.itemIds) {
      const meta = itemAgg.itemMeta.get(id);
      const cot  = itemAgg.cotizado.get(id);
      if (!meta || !cot) continue;
      const cotizado = cot.appliedQty * cot.unitPriceCotizado;
      const pick = active.picks.get(id) ?? null;
      const eff = pick ? effectiveNetArs(pick, globalUsdRate) : 0;
      const elegido = pick ? cot.appliedQty * eff : 0;
      const diff = elegido - cotizado;
      const diffPct = cotizado > 0 ? (diff / cotizado) * 100 : 0;
      const sel = selections.find((s) => s.budget_item_id === id);
      out.push({
        catName: meta.categoryName,
        itemId: id,
        designation: meta.free_description ?? '—',
        qty: cot.appliedQty,
        unit: meta.unit_symbol ?? '',
        cotizado, elegido, diff, diffPct,
        lead: pick?.lead_time_days ?? null,
        manualFixed: !!(sel?.fixed_manually && sel.reason),
      });
    }
    out.sort((a, b) => {
      if (a.catName !== b.catName) return a.catName.localeCompare(b.catName);
      return b.cotizado - a.cotizado;
    });
    return out;
  }, [itemAgg, active, selections, globalUsdRate]);

  // Optimismo + acción en background + reconciliación acotada al caso (sin freeze
  // ni revalidatePath global). El reflejo exacto del cambio de estado del caso lo
  // hace el optimistic callback; los valores computados los trae reloadCase.
  function runAction<T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) {
    setError(null);
    optimistic?.();
    void (async () => {
      const r = await fn();
      if (r && 'error' in r && r.error) setError(r.error as string);
      await onReloadCase(purchaseCase.id);
    })();
  }

  function handleApprove() {
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        // Si la estrategia seleccionada no es la propuesta, primero aplicar la regla
        // (sobrescribe selections respetando fijados), luego snapshotear.
        if (strategy === 'min_price' || strategy === 'min_lead') {
          const r1 = await applyAutoRule(purchaseCase.id, strategy, globalUsdRate);
          if (r1 && 'error' in r1 && r1.error) { setError(r1.error); return; }
        } else if (strategy === 'equilibrio') {
          const r1 = await applyEquilibrioRule(purchaseCase.id, thresholdDays, globalUsdRate);
          if (r1 && 'error' in r1 && r1.error) { setError(r1.error); return; }
        }
        const r2 = await approveStrategy(purchaseCase.id, globalUsdRate);
        if (r2 && 'error' in r2 && r2.error) { setError(r2.error); return; }
      } finally {
        setBusy(false);
        // El snapshot (estado aprobado + approved items) lo computa el server;
        // lo traemos por reload para no mostrar números no confirmados.
        await onReloadCase(purchaseCase.id);
      }
    })();
  }

  // ── Render ──────────────────────────────────────────────────────────────
  return (
    <div className="space-y-4">
      {/* Encabezado */}
      <div className="flex flex-wrap items-baseline justify-between gap-3 mb-1">
        <div>
          <h2 className="text-[16px] font-semibold text-gray-900">{project.name}</h2>
          <p className="text-[11px] text-gray-500">
            Rev. {String(revision.revision_number).padStart(2, '0')}
            {revision.name ? ` · ${revision.name}` : ''}
            {' · '}<span className="font-mono">{itemAgg.itemIds.length} ítems · {new Set(detailRows.map((d) => d.catName)).size} categorías</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          <StatusBadge status={purchaseCase.status} />
          {globalUsdRate != null && (
            <span className="text-[10px] rounded px-2 py-0.5 border bg-gray-50 text-gray-600 border-gray-200 tabular-nums">
              USD ${globalUsdRate.toLocaleString('es-AR')} · {usdRateInfo.available ? 'auto' : 'manual'}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-md border border-red-200 bg-red-50 px-3 py-2 text-[11px] text-red-700">{error}</div>
      )}

      {/* Banner aprobado */}
      {isApproved && (
        <div className="rounded-md border border-emerald-200 bg-emerald-50/60 px-4 py-2 text-[12px] text-emerald-800">
          <strong>Estrategia aprobada</strong> — snapshot inmutable. Los valores que se muestran abajo vienen del snapshot, no del cálculo vivo.
        </div>
      )}

      {/* Selector de estrategias (4 cards) */}
      {!isApproved && (
        <div>
          <div className="flex items-baseline justify-between mb-2">
            <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">Comparar estrategias</h3>
            <label className="flex items-center gap-1.5 text-[10px] text-gray-500">
              Umbral equilibrio
              <input
                type="number" min={0} max={365}
                value={thresholdDays}
                onChange={(e) => setThresholdDays(Math.max(0, parseInt(e.target.value, 10) || 0))}
                className="w-12 rounded border border-gray-200 px-1.5 py-0.5 text-[11px] text-right tabular-nums"
              />
              días
            </label>
          </div>
          <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
            {(['proposal', 'min_price', 'min_lead', 'equilibrio'] as StrategyKind[]).map((k) => {
              const a = aggregates.get(k)!;
              const titles: Record<StrategyKind, string> = {
                proposal: 'Propuesta Compras',
                min_price: 'Menor precio',
                min_lead: 'Menor plazo',
                equilibrio: `Equilibrio (${thresholdDays}d)`,
              };
              const subs: Record<StrategyKind, string> = {
                proposal:   'Selección actual de Compras B',
                min_price:  'Más barata por ítem',
                min_lead:   'Llega antes',
                equilibrio: 'Barato salvo gran ahorro de plazo',
              };
              return (
                <StrategyCard
                  key={k}
                  active={strategy === k}
                  onClick={() => setStrategy(k)}
                  title={titles[k]}
                  subtitle={subs[k]}
                  agg={a}
                />
              );
            })}
          </div>
        </div>
      )}

      {/* Resumen ejecutivo (cards grandes) */}
      <div>
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-2">
          {isApproved ? 'Snapshot aprobado' : `Resumen — ${strategyLabel(strategy, thresholdDays)}`}
        </h3>
        <div className="grid grid-cols-2 md:grid-cols-4 gap-3">
          <BigCard label="Cotizado material" value={fmt(isApproved && approvedAgg ? approvedAgg.totalCotizado : active.totalCotizado)} />
          <BigCard label={isApproved ? 'Total aprobado' : 'Total estrategia'} value={fmt(isApproved && approvedAgg ? approvedAgg.totalElegido : active.totalElegido)} />
          <BigCard
            label={(isApproved && approvedAgg ? approvedAgg.diff : active.diff) < 0 ? 'Ahorro' : 'Sobrecosto'}
            value={`${(isApproved && approvedAgg ? approvedAgg.diff : active.diff) < 0 ? '−' : '+'}${fmt(Math.abs(isApproved && approvedAgg ? approvedAgg.diff : active.diff))}`}
            accent={(isApproved && approvedAgg ? approvedAgg.diff : active.diff) < 0 ? 'green' : (isApproved && approvedAgg ? approvedAgg.diff : active.diff) > 0 ? 'red' : 'gray'}
            sub={pctStr(Math.abs(isApproved && approvedAgg ? approvedAgg.diffPct : active.diffPct)) + ' vs cotizado'}
          />
          <BigCard
            label="Plazo máximo"
            value={(isApproved && approvedAgg ? approvedAgg.maxLeadDays : active.maxLeadDays) != null
              ? `${isApproved && approvedAgg ? approvedAgg.maxLeadDays : active.maxLeadDays} d`
              : '—'}
            accent={((isApproved && approvedAgg ? approvedAgg.maxLeadDays : active.maxLeadDays) ?? 0) >= 30 ? 'amber' : 'gray'}
          />
          <SmallCard label="Ítems con ahorro" value={String(isApproved && approvedAgg ? approvedAgg.itemsWithSavings : active.itemsWithSavings)} accent="green" />
          <SmallCard label="Ítems con sobrecosto" value={String(isApproved && approvedAgg ? approvedAgg.itemsWithOvercost : active.itemsWithOvercost)} accent={((isApproved && approvedAgg ? approvedAgg.itemsWithOvercost : active.itemsWithOvercost)) > 0 ? 'red' : 'gray'} />
          <SmallCard label="Fijados manualmente" value={String(isApproved && approvedAgg ? approvedAgg.itemsManualFixed : active.itemsManualFixed)} />
          <SmallCard
            label={isApproved ? 'Ítems aprobados' : 'Sin selección'}
            value={String(isApproved && approvedAgg ? approvedAgg.itemsCount : active.itemsWithoutSelection)}
            accent={!isApproved && active.itemsWithoutSelection > 0 ? 'red' : 'gray'}
          />
        </div>
      </div>

      {/* Lectura ejecutiva */}
      <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
        <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-2">Lectura ejecutiva</h3>
        <ul className="space-y-1 text-[12px] text-gray-700">
          {reading.map((line, i) => (<li key={i}>· {line}</li>))}
        </ul>
      </div>

      {/* Acciones de Gerencia */}
      {!isApproved && (
        <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
          <h3 className="text-[11px] font-semibold uppercase tracking-wider text-gray-500 mb-2">Decisión gerencial</h3>
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || active.itemsWithoutSelection > 0}
              onClick={handleApprove}
              className="rounded-md bg-emerald-600 hover:bg-emerald-700 disabled:opacity-40 disabled:cursor-not-allowed text-white text-[12px] font-semibold px-4 py-2"
              title={active.itemsWithoutSelection > 0
                ? 'Hay ítems sin opción válida — devolver a Compras o esperar carga'
                : `Aprueba la estrategia "${strategyLabel(strategy, thresholdDays)}" y genera snapshot inmutable`}
            >
              {busy ? 'Aprobando…' : '✓ Aprobar estrategia'}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowReturn((v) => !v)}
              className="rounded-md bg-amber-100 hover:bg-amber-200 disabled:opacity-50 text-amber-800 text-[11px] font-medium px-3 py-2"
            >
              ↩ Devolver a Compras
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowAsk((v) => !v)}
              className="rounded-md bg-blue-50 hover:bg-blue-100 disabled:opacity-50 text-blue-700 text-[11px] font-medium px-3 py-2"
            >
              ✎ Solicitar detalle técnico
            </button>
            <span className="text-[10px] text-gray-400 ml-1">
              Aprobar usa la estrategia seleccionada arriba con USD efectivo actual (${globalUsdRate ?? '—'}).
            </span>
          </div>

          {showReturn && (
            <div className="mt-3 rounded-md border border-amber-200 bg-amber-50/40 px-3 py-3">
              <p className="text-[11px] font-semibold text-amber-800 mb-1">Devolver a Compras</p>
              <p className="text-[10px] text-amber-700 mb-2">
                El caso vuelve a estado editable y conserva todos los precios cargados. El comentario queda como traza.
              </p>
              <textarea
                value={returnComment}
                onChange={(e) => setReturnComment(e.target.value)}
                rows={2}
                placeholder="Comentario obligatorio: qué falta corregir, qué revisar, qué cambiar."
                className="w-full rounded border border-amber-200 px-2 py-1 text-[11px] mb-2"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setShowReturn(false); setReturnComment(''); }}
                  className="text-[11px] text-gray-500 hover:text-gray-900 px-2 py-1"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isPending || !returnComment.trim()}
                  onClick={() => runAction(async () => {
                    const r = await returnToCompras(purchaseCase.id, returnComment);
                    if (!('error' in r) || !r.error) { setShowReturn(false); setReturnComment(''); }
                    return r;
                  }, () => onPatchCase(purchaseCase.id, { status: 'pending_pricing' }))}
                  className="rounded bg-amber-600 hover:bg-amber-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1"
                >
                  Confirmar devolución
                </button>
              </div>
            </div>
          )}

          {showAsk && (
            <div className="mt-3 rounded-md border border-blue-200 bg-blue-50/40 px-3 py-3">
              <p className="text-[11px] font-semibold text-blue-800 mb-1">Solicitar detalle técnico</p>
              <p className="text-[10px] text-blue-700 mb-2">
                Crea una consulta dirigida a Oficina Técnica vinculada a este caso.
              </p>
              <textarea
                value={askComment}
                onChange={(e) => setAskComment(e.target.value)}
                rows={2}
                placeholder="¿Qué necesitás aclarar? (especificación técnica, certificación, alternativa de marca, etc.)"
                className="w-full rounded border border-blue-200 px-2 py-1 text-[11px] mb-2"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setShowAsk(false); setAskComment(''); }}
                  className="text-[11px] text-gray-500 hover:text-gray-900 px-2 py-1"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isPending || !askComment.trim()}
                  onClick={() => runAction(async () => {
                    const r = await createConsultation({
                      caseId: purchaseCase.id, target: 'oficina_tecnica',
                      consultationType: 'detalle_tecnico', message: askComment,
                    });
                    if (!('error' in r) || !r.error) { setShowAsk(false); setAskComment(''); }
                    return r;
                  })}
                  className="rounded bg-blue-600 hover:bg-blue-700 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1"
                >
                  Enviar consulta
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Planilla detallada (toggle) */}
      <div className="rounded-lg border border-gray-200 bg-white">
        <button
          type="button"
          onClick={() => setShowDetail((v) => !v)}
          className="w-full px-5 py-3 flex items-center justify-between hover:bg-gray-50 transition-colors"
        >
          <span className="text-[11px] font-semibold uppercase tracking-wider text-gray-500">
            {showDetail ? '▼' : '▶'} Ver planilla de estrategia
          </span>
          <span className="text-[10px] text-gray-400">{detailRows.length} ítems</span>
        </button>
        {showDetail && (
          <div className="border-t border-gray-100 overflow-x-auto">
            <table className="w-full text-[11px] border-collapse min-w-[900px]">
              <thead className="bg-gray-50/60 text-[9px] uppercase tracking-wider text-gray-500">
                <tr>
                  <th className="text-left px-3 py-1.5 font-semibold">Categoría / Ítem</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Cant.</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Cotizado</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Elegido</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Δ $</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Δ %</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Plazo</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Estado</th>
                </tr>
              </thead>
              <tbody>
                {detailRows.map((r) => (
                  <tr key={r.itemId} className="border-t border-gray-100 hover:bg-gray-50/40">
                    <td className="px-3 py-1.5">
                      <div className="text-[9px] text-gray-400 uppercase tracking-wider truncate max-w-[260px]">{r.catName}</div>
                      <div className="text-gray-900 truncate max-w-[260px]" title={r.designation}>{r.designation}</div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-gray-700">
                      {Number.isInteger(r.qty) ? r.qty : r.qty.toFixed(2)}{r.unit ? ` ${r.unit}` : ''}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-gray-500 italic">{fmt(r.cotizado)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-gray-900 font-medium">
                      {r.elegido > 0 ? fmt(r.elegido) : <span className="text-gray-300">—</span>}
                    </td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${r.diff < 0 ? 'text-emerald-600' : r.diff > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                      {r.elegido > 0 ? `${r.diff < 0 ? '−' : r.diff > 0 ? '+' : ''}${fmtCompact(Math.abs(r.diff))}` : '—'}
                    </td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${r.diff < 0 ? 'text-emerald-600' : r.diff > 0 ? 'text-red-600' : 'text-gray-400'}`}>
                      {r.elegido > 0 ? pctStr(r.diffPct) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-gray-700">
                      {r.lead != null ? `${r.lead}d` : <span className="text-gray-300">s/d</span>}
                    </td>
                    <td className="px-2 py-1.5">
                      {r.manualFixed ? (
                        <span className="text-[9px] rounded px-1 py-0.5 border bg-purple-50 text-purple-700 border-purple-200">Fijado</span>
                      ) : r.elegido === 0 ? (
                        <span className="text-[9px] rounded px-1 py-0.5 border bg-amber-50 text-amber-700 border-amber-200">Sin sel.</span>
                      ) : r.diff < 0 ? (
                        <span className="text-[9px] rounded px-1 py-0.5 border bg-emerald-50 text-emerald-700 border-emerald-200">Ahorro</span>
                      ) : r.diff > 0 ? (
                        <span className="text-[9px] rounded px-1 py-0.5 border bg-red-50 text-red-700 border-red-200">Sobrecosto</span>
                      ) : (
                        <span className="text-[9px] text-gray-400">Igual</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}

// ── Sub-componentes ──────────────────────────────────────────────────────────

function StatusBadge({ status }: { status: string }) {
  const map: Record<string, { label: string; cls: string }> = {
    pending_pricing:   { label: 'Carga precios',  cls: 'bg-amber-50 text-amber-700 border-amber-200' },
    strategy_review:   { label: 'Pendiente Gerencia', cls: 'bg-blue-50 text-blue-700 border-blue-200' },
    strategy_approved: { label: 'Aprobada',       cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' },
    tracking:          { label: 'Seguimiento',    cls: 'bg-teal-50 text-teal-700 border-teal-200' },
    closed:            { label: 'Cerrado',        cls: 'bg-gray-100 text-gray-500 border-gray-200' },
    superseded:        { label: 'Reemplazado',    cls: 'bg-amber-100 text-amber-800 border-amber-300' },
  };
  const m = map[status] ?? { label: status, cls: 'bg-gray-50 text-gray-600 border-gray-200' };
  return <span className={`text-[10px] rounded px-2 py-0.5 border ${m.cls}`}>{m.label}</span>;
}

function StrategyCard({ active, onClick, title, subtitle, agg }: {
  active: boolean; onClick: () => void; title: string; subtitle: string; agg: StrategyAggregate;
}) {
  const ahorroPct = agg.diffPct;
  const ahorroSign = ahorroPct < 0 ? '−' : ahorroPct > 0 ? '+' : '';
  const ahorroCls = ahorroPct < 0 ? 'text-emerald-600' : ahorroPct > 0 ? 'text-red-500' : 'text-gray-500';
  return (
    <button
      type="button"
      onClick={onClick}
      className={[
        'text-left rounded-lg border px-4 py-3 transition-all',
        active
          ? 'border-gray-900 bg-gray-900 text-white ring-2 ring-gray-300 shadow'
          : 'border-gray-200 bg-white hover:border-gray-400 hover:shadow-sm text-gray-900',
      ].join(' ')}
    >
      <div className="flex items-center justify-between mb-1">
        <span className="text-[11px] font-semibold">{title}</span>
        {active && <span className="text-[9px] uppercase tracking-wider opacity-70">activa</span>}
      </div>
      <p className={`text-[9px] mb-2 ${active ? 'text-gray-300' : 'text-gray-500'}`}>{subtitle}</p>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[18px] font-semibold tabular-nums ${active ? 'text-white' : ahorroCls}`}>
          {ahorroSign}{pctStr(Math.abs(ahorroPct))}
        </span>
        <span className={`text-[9px] tabular-nums ${active ? 'text-gray-300' : 'text-gray-500'}`}>
          {agg.maxLeadDays != null ? `${agg.maxLeadDays}d max` : 's/d'}
        </span>
      </div>
    </button>
  );
}

function BigCard({ label, value, sub, accent }: {
  label: string; value: string; sub?: string; accent?: 'green' | 'red' | 'gray' | 'amber';
}) {
  const cls = accent === 'green' ? 'text-emerald-700' : accent === 'red' ? 'text-red-600' : accent === 'amber' ? 'text-amber-700' : 'text-gray-900';
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
      <p className="text-[10px] text-gray-500 leading-none">{label}</p>
      <p className={`mt-1.5 text-[18px] font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-gray-400">{sub}</p>}
    </div>
  );
}

function SmallCard({ label, value, accent }: {
  label: string; value: string; accent?: 'green' | 'red' | 'gray' | 'amber';
}) {
  const cls = accent === 'green' ? 'text-emerald-600' : accent === 'red' ? 'text-red-600' : accent === 'amber' ? 'text-amber-700' : 'text-gray-900';
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-3">
      <p className="text-[10px] text-gray-500 leading-none">{label}</p>
      <p className={`mt-1 text-[15px] font-semibold tabular-nums ${cls}`}>{value}</p>
    </div>
  );
}

function strategyLabel(s: StrategyKind, threshold: number): string {
  if (s === 'proposal') return 'Propuesta Compras';
  if (s === 'min_price') return 'Menor precio';
  if (s === 'min_lead')  return 'Menor plazo';
  return `Equilibrio (${threshold}d)`;
}

'use client';

// Dashboard ejecutivo de aprobación de ÓRDENES DE COMPRA (Gerencia → Compras B).
// B1: la unidad de revisión dejó de ser el caso completo — es la ORDEN
// (aprobación parcial de un subconjunto de líneas). Con una orden en revisión,
// el dashboard se scopea a su subconjunto: compara las 4 estrategias sobre esas
// líneas, aprueba (snapshot congelado + Nº de orden + dólar del momento) o
// devuelve con comentario. Sin orden pendiente, muestra el resumen de lo ya
// aprobado. Reusa helpers de lib/compras-b-strategy y las server actions de
// Compras B (approveOrder, returnOrder, applyAutoRule/applyEquilibrioRule con
// scope, createConsultation).
// Mig 080 — Compras B puede tener VARIAS órdenes esperando a la vez: se listan
// todas (fecha de envío · tramos · monto a caja) y se elige cuál mirar; se
// resuelve de a una, pero ninguna queda invisible.

import { useMemo, useState } from 'react';
import {
  approveOrder, applyAutoRule, applyEquilibrioRule,
  returnOrder, createConsultation,
} from '@/app/dashboard/compras-b/actions';
import {
  computeStrategyAggregate, type StrategyKind, type StrategyAggregate,
  effectiveNetArs,
} from '@/lib/compras-b-strategy';
import type {
  CaseRow as PurchaseCaseRow, CaseLineRow, QuoteOptionRow, SelectionRow, ApprovedItemRow,
  ApprovalRow, ApprovalLineRow, SegmentRow,
} from '@/app/dashboard/compras-b/types';
import { indexedRefArs } from '@/lib/priceIndex';
import { stockUnitValueArs } from '@/app/dashboard/compras-b/segments';
import { fmtDateAr } from '@/app/dashboard/compras-b/ordersShared';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { ProjectRow, RevisionRow } from './types';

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
  lines: CaseLineRow[];          // planilla congelada del caso (mig 059)
  options: QuoteOptionRow[];     // sólo del caso activo
  selections: SelectionRow[];    // sólo del caso activo
  approvals: ApprovalRow[];      // órdenes de compra del caso (B1, mig 065)
  approvalLines: ApprovalLineRow[];
  /** TRAMOS del caso (mig 069): la unidad que se aprueba. */
  segments: SegmentRow[];
  approved: ApprovedItemRow[];   // sólo del caso activo
  usdRateInfo: UsdRateInfo;
  // Tanda C — Optimistic UI: el dueño del estado (GerenciaClient) refleja el
  // cambio de caso al instante (patchCase) y reconcilia con reloadCase.
  onPatchCase: (caseId: string, patch: Partial<PurchaseCaseRow>) => void;
  /** B1 — reflejo optimista de la resolución de la ORDEN (devolver/aprobar). */
  onPatchApproval: (approvalId: string, patch: Partial<ApprovalRow>) => void;
  onReloadCase: (caseId: string) => Promise<void>;
};

export default function ComprasBApprovalDashboard(props: Props) {
  const {
    project, revision, purchaseCase, lines: allLines,
    options, selections, approvals, approvalLines, approved, segments,
    usdRateInfo, onPatchCase, onPatchApproval, onReloadCase,
  } = props;
  void onPatchCase; // B1: la resolución es por orden — el caso no cambia de estado al devolver.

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

  // B1 — la unidad de revisión es la ORDEN: con una en revisión, el dashboard
  // se scopea a su subconjunto de líneas; sin pendiente, vista de resumen de
  // lo ya aprobado (órdenes vigentes). Mig 080 — pueden ser varias: se listan
  // en orden de envío (la más antigua primero, que es la que corresponde
  // resolver) y `selectedReviewId` elige cuál está abierta.
  const reviewApprovals = useMemo(
    () => approvals
      .filter((a) => a.status === 'review')
      .sort((a, b) => a.requested_at.localeCompare(b.requested_at)),
    [approvals],
  );
  const [selectedReviewId, setSelectedReviewId] = useState<string | null>(null);
  const pendingApproval = useMemo(
    () => reviewApprovals.find((a) => a.id === selectedReviewId) ?? reviewApprovals[0] ?? null,
    [reviewApprovals, selectedReviewId],
  );
  // La orden en revisión se compone de TRAMOS (mig 069): el subconjunto que
  // Gerencia mira son esos tramos, no las líneas enteras.
  const pendingSegmentIds = useMemo(() => {
    if (!pendingApproval) return null;
    return new Set(
      approvalLines
        .filter((l) => l.approval_id === pendingApproval.id)
        .map((l) => l.segment_id)
        .filter((v): v is string => !!v),
    );
  }, [approvalLines, pendingApproval]);
  const reviewSegments = useMemo(
    () => (pendingSegmentIds ? segments.filter((s) => pendingSegmentIds.has(s.id)) : segments),
    [segments, pendingSegmentIds],
  );
  const lineById = useMemo(() => new Map(allLines.map((l) => [l.id, l])), [allLines]);
  const approvedApprovalIds = useMemo(
    () => new Set(approvals.filter((a) => a.status === 'approved').map((a) => a.id)),
    [approvals],
  );
  // Ítems congelados de órdenes VIGENTES (anuladas fuera).
  const approvedActive = useMemo(
    () => approved.filter((a) => !a.approval_id || approvedApprovalIds.has(a.approval_id)),
    [approved, approvedApprovalIds],
  );
  // Vista congelada (resumen de lo aprobado) cuando NO hay orden en revisión.
  const isApproved = !pendingApproval && approvedActive.length > 0;

  // Mig 081 — orden devuelta que la orden en revisión viene a corregir.
  const correctedApproval = useMemo(() => {
    if (!pendingApproval?.corrects_approval_id) return null;
    return approvals.find((a) => a.id === pendingApproval.corrects_approval_id) ?? null;
  }, [pendingApproval, approvals]);

  // Dólar global vivo (en Gerencia es de referencia; al aprobar se snapshotea).
  const globalUsdRate: number | null = usdRateInfo.rate;

  // Resumen de CADA orden en espera para poder elegirla sin abrirla: tramos y
  // monto a caja con la selección de Compras (la propuesta que llegó).
  const reviewSummaries = useMemo(() => {
    if (reviewApprovals.length === 0) return [];
    const segById = new Map(segments.map((s) => [s.id, s]));
    const optById = new Map(options.map((o) => [o.id, o]));
    const selBySegment = new Map<string, SelectionRow>();
    for (const s of selections) if (s.segment_id) selBySegment.set(s.segment_id, s);
    const segIdsByApproval = new Map<string, string[]>();
    for (const l of approvalLines) {
      if (!l.segment_id) continue;
      if (!segIdsByApproval.has(l.approval_id)) segIdsByApproval.set(l.approval_id, []);
      segIdsByApproval.get(l.approval_id)!.push(l.segment_id);
    }
    return reviewApprovals.map((a) => {
      const ids = segIdsByApproval.get(a.id) ?? [];
      let caja = 0;
      for (const id of ids) {
        const sg = segById.get(id);
        const sel = selBySegment.get(id);
        const opt = sel?.selected_option_id ? optById.get(sel.selected_option_id) : null;
        if (sg && opt) caja += Number(sg.qty_buy) * effectiveNetArs(opt, globalUsdRate);
      }
      return { approval: a, segmentCount: ids.length, caja };
    });
  }, [reviewApprovals, approvalLines, segments, options, selections, globalUsdRate]);

  // ── Cotizado por LÍNEA de la planilla congelada (mig 059) ────────────────
  // Multiplicadores ya aplicados y referencia congelada en purchase_case_lines;
  // las líneas sin precio de referencia cotizan 0 (la brecha es visible).
  const itemAgg = useMemo(() => {
    const cotizado = new Map<string, { appliedQty: number; unitPriceCotizado: number }>();
    const itemMeta = new Map<string, { designation: string; unitSymbol: string; categoryName: string }>();
    const itemIds: string[] = [];
    const cotizadoByLine = new Map<string, { appliedQty: number; unitPriceCotizado: number }>();
    for (const sg of reviewSegments) {
      const l = lineById.get(sg.line_id);
      if (!l) continue;
      // La cantidad que se aprueba es la del TRAMO (stock + compra) y la
      // referencia es la INDEXADA con el coeficiente congelado en ese tramo —
      // el mismo número que ve Compras B (§7: una sola vara, no dos veredictos).
      const qty = Number(sg.qty_stock) + Number(sg.qty_buy);
      const coef = sg.index_coefficient != null && Number(sg.index_coefficient) > 0
        ? Number(sg.index_coefficient) : 1;
      const unit = indexedRefArs(l.ref_unit_price_ars, coef) ?? 0;
      cotizado.set(sg.id, { appliedQty: qty, unitPriceCotizado: unit });
      itemMeta.set(sg.id, {
        designation: l.designation,
        unitSymbol: l.unit_symbol ?? '',
        categoryName: l.category_name ?? '—',
      });
      itemIds.push(sg.id);
      const prev = cotizadoByLine.get(l.id);
      cotizadoByLine.set(l.id, {
        appliedQty: (prev?.appliedQty ?? 0) + qty,
        unitPriceCotizado: unit,
      });
    }
    return { cotizado, itemMeta, itemIds, cotizadoByLine };
  }, [reviewSegments, lineById]);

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

  // T5 — CAJA vs VALOR: Gerencia autoriza el MONTO A CAJA (Σ cantidad a
  // comprar × precio elegido); el valor del stock declarado va APARTE y NUNCA
  // se suma. Los tramos en revisión llegan sellados en coeficiente y valor de
  // stock; el precio de compra de slots USD que siguen al global sí se mueve
  // con el dólar vivo hasta la aprobación (semántica existente de approveOrder).
  const cajaStock = useMemo(() => {
    if (!pendingApproval) return null;
    let caja = 0;
    let stockVal = 0;
    let hasStock = false;
    // T6.A — el criterio de valorización del stock queda visible: precio de
    // proveedor (sellado al enviar o elegido) o referencia indexada (tramo
    // enteramente de stock sin cotizar).
    let stockByProv = 0;
    let stockByRef = 0;
    for (const sg of reviewSegments) {
      const pick = active.picks.get(sg.id) ?? null;
      const eff = pick ? effectiveNetArs(pick, globalUsdRate) : 0;
      caja += Number(sg.qty_buy) * eff;
      const qs = Number(sg.qty_stock);
      if (qs > 1e-9) {
        hasStock = true;
        const l = lineById.get(sg.line_id);
        const sealed = sg.stock_unit_value_ars != null && Number(sg.stock_unit_value_ars) > 0;
        if (sealed || eff > 0) stockByProv++; else stockByRef++;
        stockVal += qs * (stockUnitValueArs(sg, l?.ref_unit_price_ars ?? null, 1, eff > 0 ? eff : null) ?? 0);
      }
    }
    return { caja, stockVal, hasStock, stockByProv, stockByRef };
  }, [pendingApproval, reviewSegments, active, globalUsdRate, lineById]);

  // T6.A — la falta de selección sólo bloquea la aprobación cuando el tramo
  // COMPRA algo: uno enteramente de stock sin cotizar se aprueba igual (caja 0,
  // valorizado a referencia). Mismo criterio que approveOrder server-side.
  const blockingWithoutSel = useMemo(() => {
    if (!pendingApproval) return active.itemsWithoutSelection;
    let n = 0;
    for (const sg of reviewSegments) {
      if (Number(sg.qty_buy) <= 1e-9) continue;
      if (!active.picks.get(sg.id)) n++;
    }
    return n;
  }, [pendingApproval, reviewSegments, active]);

  // Snapshot aprobado (si existe). Cuando isApproved, los datos ejecutivos
  // vienen del snapshot, no del cálculo vivo.
  const approvedAgg = useMemo(() => {
    if (!isApproved || approvedActive.length === 0) return null;
    let elegido = 0;
    let cotizado = 0;
    let savings = 0;
    let overcost = 0;
    let manualFixed = 0;
    let maxLead: number | null = null;
    for (const a of approvedActive) {
      const total = (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
      elegido += total;
      const cot = a.segment_id
        ? itemAgg.cotizado.get(a.segment_id)
        : (a.line_id ? itemAgg.cotizadoByLine.get(a.line_id) ?? null : null);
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
    return { totalCotizado: cotizado, totalElegido: elegido, diff, diffPct, maxLeadDays: maxLead, itemsWithSavings: savings, itemsWithOvercost: overcost, itemsManualFixed: manualFixed, itemsCount: approvedActive.length };
  }, [isApproved, approvedActive, itemAgg.cotizado, itemAgg.cotizadoByLine]);

  // ── Lectura ejecutiva (texto simple, sin IA) ────────────────────────────
  const reading = useMemo<string[]>(() => {
    const useApproved = isApproved && approvedAgg;
    const diff = useApproved ? approvedAgg!.diff : active.diff;
    const diffPct = useApproved ? approvedAgg!.diffPct : active.diffPct;
    const maxLead = useApproved ? approvedAgg!.maxLeadDays : active.maxLeadDays;
    const overcost = useApproved ? approvedAgg!.itemsWithOvercost : active.itemsWithOvercost;
    const manualFixed = useApproved ? approvedAgg!.itemsManualFixed : active.itemsManualFixed;
    const withoutSel = useApproved ? 0 : blockingWithoutSel;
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
  }, [active, isApproved, approvedAgg, blockingWithoutSel]);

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
      const sel = selections.find((s) => s.segment_id === id);
      out.push({
        catName: meta.categoryName,
        itemId: id,
        designation: meta.designation,
        qty: cot.appliedQty,
        unit: meta.unitSymbol,
        cotizado, elegido, diff, diffPct,
        lead: pick?.lead_time_days ?? null,
        // A1 (mig 064) — fijado = fixed_manually; el motivo es opcional.
        manualFixed: !!sel?.fixed_manually,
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
    if (!pendingApproval) return;
    const approvalId = pendingApproval.id;
    setError(null);
    setBusy(true);
    void (async () => {
      try {
        // Si la estrategia seleccionada no es la propuesta, primero aplicar la
        // regla SCOPED a la orden en revisión (el subconjunto se deriva
        // SERVER-side de purchase_approval_lines), luego snapshotear la orden.
        if (strategy === 'min_price' || strategy === 'min_lead') {
          const r1 = await applyAutoRule(purchaseCase.id, strategy, globalUsdRate, approvalId);
          if (r1 && 'error' in r1 && r1.error) { setError(r1.error); return; }
        } else if (strategy === 'equilibrio') {
          const r1 = await applyEquilibrioRule(purchaseCase.id, thresholdDays, globalUsdRate, approvalId);
          if (r1 && 'error' in r1 && r1.error) { setError(r1.error); return; }
        }
        const r2 = await approveOrder(approvalId, globalUsdRate);
        if (r2 && 'error' in r2 && r2.error) { setError(r2.error); return; }
      } finally {
        setBusy(false);
        // El snapshot (orden aprobada + approved items) lo computa el server;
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
          <h2 className="text-ui-heading font-semibold text-fg tracking-ui-tight">{project.name}</h2>
          <p className="text-ui-sm text-muted">
            Rev. {String(revision.revision_number).padStart(2, '0')}
            {revision.name ? ` · ${revision.name}` : ''}
            {' · '}<span className="tabular-nums">{itemAgg.itemIds.length} ítems · {new Set(detailRows.map((d) => d.catName)).size} categorías</span>
          </p>
        </div>
        <div className="flex items-center gap-2">
          {pendingApproval && (
            <span className="text-ui-label rounded-chip px-2 py-0.5 border bg-info-soft text-info border-info font-medium">
              {reviewApprovals.length > 1
                ? `${reviewApprovals.length} órdenes en espera`
                : `Orden en revisión · ${reviewSegments.length} tramo${reviewSegments.length !== 1 ? 's' : ''}`}
            </span>
          )}
          <StatusBadge status={purchaseCase.status} />
          {globalUsdRate != null && (
            <span className="text-ui-label rounded-chip px-2 py-0.5 border bg-inset text-muted border-line tabular-nums">
              USD ${globalUsdRate.toLocaleString('es-AR')} · {usdRateInfo.available ? 'auto' : 'manual'}
            </span>
          )}
        </div>
      </div>

      {error && (
        <div className="rounded-btn border border-neg bg-neg-soft px-3 py-2 text-ui-sm text-neg">{error}</div>
      )}

      {/* Mig 081 — la orden entrante puede ser la CORRECCIÓN de una que esta
          misma área devolvió: se dice de cuál viene y qué se había pedido. */}
      {correctedApproval && (
        <div className="rounded-btn border border-warn bg-warn-soft px-3 py-2 text-ui-sm text-warn">
          <strong>Corrección de la orden devuelta del {fmtDateAr(correctedApproval.requested_at)}.</strong>
          {correctedApproval.return_comment && (
            <span className="ml-1.5">Se había devuelto con: “{correctedApproval.return_comment}”.</span>
          )}
        </div>
      )}

      {/* Banner resumen de lo aprobado (sin orden pendiente) */}
      {isApproved && (
        <div className="rounded-btn border border-cta-border bg-accent-soft px-4 py-2 text-ui-base text-accent-ink">
          <strong>Órdenes aprobadas</strong> — snapshot inmutable ({approvals.filter((a) => a.status === 'approved').length} orden{approvals.filter((a) => a.status === 'approved').length !== 1 ? 'es' : ''}). Los valores de abajo vienen del snapshot, no del cálculo vivo. Sin solicitudes pendientes de aprobación.
        </div>
      )}

      {/* Mig 080 — TODAS las órdenes en espera: ninguna queda invisible. Se
          resuelve de a una; ésta lista sólo elige cuál está abierta. */}
      {reviewApprovals.length > 1 && (
        <div className="rounded-lg border border-info bg-surface-2 px-4 py-3">
          <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted mb-2">
            Órdenes en espera de aprobación ({reviewApprovals.length})
          </h3>
          <div className="flex flex-wrap gap-2">
            {reviewSummaries.map(({ approval: a, segmentCount, caja }) => {
              const open = a.id === pendingApproval?.id;
              return (
                <button
                  key={a.id}
                  type="button"
                  onClick={() => setSelectedReviewId(a.id)}
                  aria-pressed={open}
                  className={[
                    'rounded-btn border px-3 py-1.5 text-left transition-theme',
                    open
                      ? 'border-info bg-info-soft text-info'
                      : 'border-line bg-surface-2 text-fg hover:border-line-2 hover:bg-raise',
                  ].join(' ')}
                  title={open
                    ? 'Es la que estás revisando abajo'
                    : 'Abrir esta orden: los indicadores y la decisión de abajo pasan a ser suyos'}
                >
                  <span className="block text-ui-sm font-medium tabular-nums">
                    Enviada {fmtDateAr(a.requested_at)}
                    {open && <span className="ml-1.5 text-[9px] uppercase tracking-label">· en pantalla</span>}
                  </span>
                  <span className="block text-ui-label tabular-nums text-muted">
                    {segmentCount} tramo{segmentCount !== 1 ? 's' : ''} · {fmt(caja)} a caja
                    {a.corrects_approval_id && (
                      <span className="ml-1 normal-case text-warn">· corrección</span>
                    )}
                  </span>
                </button>
              );
            })}
          </div>
          <p className="mt-2 text-ui-label text-faint">
            El número de orden se asigna al aprobar; hasta entonces se distinguen por fecha y monto.
          </p>
        </div>
      )}

      {/* Selector de estrategias (4 cards) — sobre el subconjunto de la orden */}
      {pendingApproval && (
        <div>
          <div className="flex items-baseline justify-between mb-2">
            <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted">Comparar estrategias</h3>
            <label className="flex items-center gap-1.5 text-ui-label text-muted">
              Umbral equilibrio
              <input
                type="number" min={0} max={365}
                value={thresholdDays}
                onChange={(e) => setThresholdDays(Math.max(0, parseInt(e.target.value, 10) || 0))}
                className="w-12 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-ui-sm text-right tabular-nums text-fg transition-theme focus:outline-none focus:border-accent"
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
        <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted mb-2">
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
            value={String(isApproved && approvedAgg ? approvedAgg.itemsCount : blockingWithoutSel)}
            accent={!isApproved && blockingWithoutSel > 0 ? 'red' : 'gray'}
          />
        </div>
      </div>

      {/* Lectura ejecutiva */}
      <div className="rounded-lg border border-line bg-surface-2 px-5 py-4">
        <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted mb-2">Lectura ejecutiva</h3>
        <ul className="space-y-1 text-ui-base text-fg">
          {reading.map((line, i) => (<li key={i}><span className="text-accent">·</span> {line}</li>))}
        </ul>
      </div>

      {/* Acciones de Gerencia — resuelven la ORDEN en revisión */}
      {pendingApproval && (
        <div className="rounded-lg border border-line-2 bg-surface-2 px-5 py-4 shadow-card">
          <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted mb-2">Decisión gerencial — orden en revisión</h3>
          {cajaStock?.hasStock && (
            // T5 — el monto a autorizar es el de CAJA; el valor del stock va
            // aparte, etiquetado, y no se suma. Sin stock, esta línea no existe.
            <div className="mb-2 flex flex-wrap items-baseline gap-x-4 gap-y-0.5">
              <span className="text-ui-base text-fg">
                Monto a caja a autorizar: <strong className="tabular-nums">{fmt(cajaStock.caja)}</strong>
              </span>
              <span
                className="text-ui-sm text-muted"
                title="El stock declarado no sale de caja: su valor se muestra aparte y no forma parte del monto a autorizar"
              >
                Valor de stock (no sale de caja): <span className="tabular-nums">{fmt(cajaStock.stockVal)}</span>
                <span className="ml-1 text-faint">
                  {cajaStock.stockByRef > 0 && cajaStock.stockByProv > 0
                    ? '(valorizado a proveedor y a referencia indexada)'
                    : cajaStock.stockByRef > 0
                      ? '(valorizado a referencia indexada)'
                      : '(valorizado a precio de proveedor)'}
                </span>
              </span>
            </div>
          )}
          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={busy || blockingWithoutSel > 0}
              onClick={handleApprove}
              className="inline-flex items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed text-white text-ui-base font-semibold px-4 py-2 transition-theme"
              title={blockingWithoutSel > 0
                ? 'Hay ítems que compran sin opción válida — devolver a Compras o esperar carga'
                : `Aprueba la orden con la estrategia "${strategyLabel(strategy, thresholdDays)}" — snapshot congelado + Nº de orden + dólar del momento`}
            >
              {busy ? 'Aprobando…' : <><span className="text-accent">✓</span> Aprobar orden</>}
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowReturn((v) => !v)}
              className="rounded-btn border border-transparent bg-warn-soft hover:border-warn disabled:opacity-50 text-warn text-ui-sm font-medium px-3 py-2 transition-theme"
            >
              ↩ Devolver a Compras
            </button>
            <button
              type="button"
              disabled={isPending}
              onClick={() => setShowAsk((v) => !v)}
              className="rounded-btn border border-transparent bg-info-soft hover:border-info disabled:opacity-50 text-info text-ui-sm font-medium px-3 py-2 transition-theme"
            >
              ✎ Solicitar detalle técnico
            </button>
            <span className="text-ui-label text-faint ml-1">
              Aprobar usa la estrategia seleccionada arriba con USD efectivo actual (${globalUsdRate ?? '—'}).
            </span>
          </div>

          {showReturn && (
            <div className="mt-3 rounded-btn border border-warn bg-warn-soft px-3 py-3">
              <p className="text-ui-sm font-semibold text-warn mb-1">Devolver la orden a Compras</p>
              <p className="text-ui-label text-muted mb-2">
                La orden se devuelve y sus líneas vuelven a estar editables en Compras B (los precios cargados se conservan). El comentario queda como traza.
              </p>
              <textarea
                value={returnComment}
                onChange={(e) => setReturnComment(e.target.value)}
                rows={2}
                placeholder="Comentario obligatorio: qué falta corregir, qué revisar, qué cambiar."
                className="w-full rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-sm text-fg placeholder:text-faint mb-2 transition-theme focus:outline-none focus:border-warn"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setShowReturn(false); setReturnComment(''); }}
                  className="text-ui-sm text-muted hover:text-fg px-2 py-1 rounded-btn hover:bg-raise transition-theme"
                >
                  Cancelar
                </button>
                <button
                  type="button"
                  disabled={isPending || !returnComment.trim() || !pendingApproval}
                  onClick={() => {
                    if (!pendingApproval) return;
                    const approvalId = pendingApproval.id;
                    const comment = returnComment;
                    // Guardian/§2.1 — reflejo INMEDIATO: el form cierra y la
                    // orden pasa a 'returned' al click; reloadCase reconcilia.
                    setShowReturn(false);
                    setReturnComment('');
                    runAction(
                      () => returnOrder(approvalId, comment),
                      () => onPatchApproval(approvalId, { status: 'returned', return_comment: comment }),
                    );
                  }}
                  className="rounded-btn bg-warn hover:brightness-110 disabled:opacity-50 text-white text-ui-sm font-medium px-3 py-1 transition-theme"
                >
                  Confirmar devolución
                </button>
              </div>
            </div>
          )}

          {showAsk && (
            <div className="mt-3 rounded-btn border border-info bg-info-soft px-3 py-3">
              <p className="text-ui-sm font-semibold text-info mb-1">Solicitar detalle técnico</p>
              <p className="text-ui-label text-muted mb-2">
                Crea una consulta dirigida a Oficina Técnica vinculada a este caso.
              </p>
              <textarea
                value={askComment}
                onChange={(e) => setAskComment(e.target.value)}
                rows={2}
                placeholder="¿Qué necesitás aclarar? (especificación técnica, certificación, alternativa de marca, etc.)"
                className="w-full rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-sm text-fg placeholder:text-faint mb-2 transition-theme focus:outline-none focus:border-info"
              />
              <div className="flex justify-end gap-2">
                <button
                  type="button"
                  onClick={() => { setShowAsk(false); setAskComment(''); }}
                  className="text-ui-sm text-muted hover:text-fg px-2 py-1 rounded-btn hover:bg-raise transition-theme"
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
                  className="rounded-btn bg-info hover:brightness-110 disabled:opacity-50 text-white text-ui-sm font-medium px-3 py-1 transition-theme"
                >
                  Enviar consulta
                </button>
              </div>
            </div>
          )}
        </div>
      )}

      {/* Planilla detallada (toggle) */}
      <div className="rounded-lg border border-line bg-surface-2">
        <button
          type="button"
          onClick={() => setShowDetail((v) => !v)}
          className="w-full px-5 py-3 flex items-center justify-between hover:bg-row-hover transition-theme"
        >
          <span className="text-ui-label font-semibold uppercase tracking-label text-muted">
            <span className={`inline-block mr-1 transition-transform ${showDetail ? 'rotate-90 text-accent-ink' : 'text-faint'}`}>▶</span>
            Ver planilla de estrategia
          </span>
          <span className="text-ui-label text-faint tabular-nums">{detailRows.length} ítems</span>
        </button>
        {showDetail && (
          <div className="border-t border-line overflow-x-auto">
            <table className="w-full text-ui-sm border-collapse min-w-[900px]">
              <thead className="bg-inset text-[9px] uppercase tracking-label text-faint">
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
                  <tr key={r.itemId} className="border-t border-line hover:bg-row-hover">
                    <td className="px-3 py-1.5">
                      <div className="text-[9px] text-faint uppercase tracking-label truncate max-w-[260px]">{r.catName}</div>
                      <div className="text-fg truncate max-w-[260px]" title={r.designation}>{r.designation}</div>
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-fg">
                      {Number.isInteger(r.qty) ? r.qty : r.qty.toFixed(2)}{r.unit ? ` ${r.unit}` : ''}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-muted italic">{fmt(r.cotizado)}</td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-fg font-medium">
                      {r.elegido > 0 ? fmt(r.elegido) : <span className="text-faint">—</span>}
                    </td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${r.diff < 0 ? 'text-pos' : r.diff > 0 ? 'text-neg' : 'text-faint'}`}>
                      {r.elegido > 0 ? `${r.diff < 0 ? '−' : r.diff > 0 ? '+' : ''}${fmtCompact(Math.abs(r.diff))}` : '—'}
                    </td>
                    <td className={`px-2 py-1.5 text-right tabular-nums ${r.diff < 0 ? 'text-pos' : r.diff > 0 ? 'text-neg' : 'text-faint'}`}>
                      {r.elegido > 0 ? pctStr(r.diffPct) : '—'}
                    </td>
                    <td className="px-2 py-1.5 text-right tabular-nums text-fg">
                      {r.lead != null ? `${r.lead}d` : <span className="text-faint">s/d</span>}
                    </td>
                    <td className="px-2 py-1.5">
                      {r.manualFixed ? (
                        <span className="text-[9px] font-medium rounded-chip px-1 py-0.5 border bg-info-violet-soft text-info-violet border-info-violet">Fijado</span>
                      ) : r.elegido === 0 ? (
                        <span className="text-[9px] font-medium rounded-chip px-1 py-0.5 border bg-warn-soft text-warn border-transparent">Sin sel.</span>
                      ) : r.diff < 0 ? (
                        <span className="text-[9px] font-medium rounded-chip px-1 py-0.5 border bg-accent-soft text-accent-ink border-transparent">Ahorro</span>
                      ) : r.diff > 0 ? (
                        <span className="text-[9px] font-medium rounded-chip px-1 py-0.5 border bg-neg-soft text-neg border-transparent">Sobrecosto</span>
                      ) : (
                        <span className="text-[9px] text-faint">Igual</span>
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
  // Mismos tonos que el chip canónico de la solicitud en Compras B
  // (caseShared.CASE_STATUS_CHIP): un estado = una señal en toda la app.
  const map: Record<string, { label: string; cls: string }> = {
    pending_pricing:   { label: 'Carga precios',  cls: 'bg-warn-soft text-warn border-transparent' },
    strategy_review:   { label: 'Pendiente Gerencia', cls: 'bg-info-soft text-info border-transparent' },
    strategy_approved: { label: 'Aprobada',       cls: 'bg-accent-soft text-accent-ink border-transparent' },
    tracking:          { label: 'Seguimiento',    cls: 'bg-accent-soft text-accent-ink border-transparent' },
    closed:            { label: 'Cerrado',        cls: 'bg-raise text-muted border-transparent' },
    superseded:        { label: 'Reemplazado',    cls: 'bg-warn-soft text-warn border-transparent' },
  };
  const m = map[status] ?? { label: status, cls: 'bg-surface text-muted border-line' };
  return <span className={`text-ui-label font-medium rounded-chip px-2 py-0.5 border ${m.cls}`}>{m.label}</span>;
}

function StrategyCard({ active, onClick, title, subtitle, agg }: {
  active: boolean; onClick: () => void; title: string; subtitle: string; agg: StrategyAggregate;
}) {
  const ahorroPct = agg.diffPct;
  const ahorroSign = ahorroPct < 0 ? '−' : ahorroPct > 0 ? '+' : '';
  const ahorroCls = ahorroPct < 0 ? 'text-pos' : ahorroPct > 0 ? 'text-neg' : 'text-muted';
  return (
    <button
      type="button"
      onClick={onClick}
      aria-pressed={active}
      className={[
        'relative text-left rounded-lg border px-4 py-3 transition-theme',
        active
          ? 'border-line-2 bg-nav-on shadow-card'
          : 'border-line bg-surface-2 hover:border-line-2 hover:bg-raise',
      ].join(' ')}
    >
      {active && (
        <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded bg-accent animate-navglow" />
      )}
      <div className="flex items-center justify-between mb-1">
        <span className={`text-ui-sm font-semibold ${active ? 'text-accent-ink' : 'text-fg'}`}>{title}</span>
        {active && <span className="text-[9px] uppercase tracking-label text-accent-ink">activa</span>}
      </div>
      <p className="text-[9px] mb-2 text-muted">{subtitle}</p>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`text-[18px] font-semibold tabular-nums tracking-ui-tight ${ahorroCls}`}>
          {ahorroSign}{pctStr(Math.abs(ahorroPct))}
        </span>
        <span className="text-[9px] tabular-nums text-muted">
          {agg.maxLeadDays != null ? `${agg.maxLeadDays}d max` : 's/d'}
        </span>
      </div>
    </button>
  );
}

function BigCard({ label, value, sub, accent }: {
  label: string; value: string; sub?: string; accent?: 'green' | 'red' | 'gray' | 'amber';
}) {
  const cls = accent === 'green' ? 'text-pos' : accent === 'red' ? 'text-neg' : accent === 'amber' ? 'text-warn' : 'text-fg';
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">{label}</p>
      <p className={`mt-1.5 text-[18px] font-semibold tabular-nums tracking-ui-tight ${cls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-ui-label text-faint">{sub}</p>}
    </div>
  );
}

function SmallCard({ label, value, accent }: {
  label: string; value: string; accent?: 'green' | 'red' | 'gray' | 'amber';
}) {
  const cls = accent === 'green' ? 'text-pos' : accent === 'red' ? 'text-neg' : accent === 'amber' ? 'text-warn' : 'text-fg';
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">{label}</p>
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

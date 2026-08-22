'use client';

import { useMemo, useState, useContext } from 'react';
import { Lock } from 'lucide-react';
import type {
  CaseRow, QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
  ApprovalRow,
} from './types';
import { PackageReviewPanel, type PackageRow } from './PackageReviewPanel';
import type { IndexCoefficient } from '@/lib/priceIndex';
import {
  applyAutoRule, createConsultation, updateConsultationStatus,
  applyEquilibrioRule, setItemSelection, clearCaseSelections,
} from './actions';
import { Modal } from '@/components/ui/Modal';
import { Switch } from '@/components/ui/Switch';
import AnchoredPopover from '@/components/ui/AnchoredPopover';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import {
  fmt, pctStr, usdTag, netUsdUnit, effectiveNetArs, isOverCotizado, isUnderCotizado,
  REASON_LABEL, CaseMutateContext, type RunAction, type LineLock,
} from './caseShared';
import type { LineRow } from './PricingStage';

// ── PASO 3: ESTRATEGIA — comparación y ARMADO DEL ENVÍO (reestructura B.4) ──
// Se alimenta sola de los ítems del paquete con precios cargados; mecánica T6
// sin cambios. Selección por SWITCH en cada fila (+ por categoría +
// Seleccionar todo): las estrategias automáticas y el Resumen operan SOLO
// sobre los tildados (vacío = todas las líneas con proveedores). Al cierre del
// paso vive el PAQUETE (PackageReviewPanel): revisión y envío a Gerencia — al
// enviar, los tramos salen de acá y de Carga de precios (B.5).

export function StrategyStage(props: {
  purchaseCase: CaseRow;
  stats: { progressPct: number; pricedSubtotal: number; selectedTotal: number; diff: number; diffPct: number; manualFixCount: number; mandatoryBrandCount: number; overcostCount: number; savingCount: number; promoCount: number };
  rows: LineRow[];
  /** B1 — locks por línea: la estrategia opera sobre las líneas VIVAS (fuera
   *  de órdenes); las lockeadas no aparecen en la tabla de trabajo. */
  lineLocks: Map<string, LineLock>;
  options: QuoteOptionRow[];
  selByLine: Map<string, SelectionRow>;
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
  /** C3 — selección por switches (vive en CasePanel: también la usa el botón
   *  "Solicitar aprobación de orden" del panel superior). */
  strategySel: Set<string>;
  /** Línea → id de su tramo EN COTIZACIÓN: las acciones operan sobre el tramo. */
  openSegIdByLine: Map<string, string>;
  onSetStrategySel: (next: Set<string>) => void;
  /** B.4 — el armado del envío vive acá: paquete + órdenes (para la franja de
   *  revisión pendiente y el feedback de la última devuelta). */
  approvals: ApprovalRow[];
  packageRows: PackageRow[];
  liveCoefInfo: IndexCoefficient;
}) {
  const {
    purchaseCase, stats, rows: allRows, lineLocks, options, selByLine, consultations, isPending, onAction,
    activeStrategy, onSetStrategy, globalUsdRate, equilibrioThreshold, onSetEquilibrioThreshold,
    isApproved, approved, strategySel, onSetStrategySel, openSegIdByLine,
    approvals, packageRows, liveCoefInfo,
  } = props;

  // B.4/B.5 — estado del envío: una sola orden en revisión por vez; el
  // comentario de la última devuelta acompaña al paquete hasta el re-envío.
  const reviewApproval = useMemo(
    () => approvals.find((a) => a.status === 'review') ?? null,
    [approvals],
  );
  const lastReturned = useMemo(() => {
    if (reviewApproval) return null;
    const returned = approvals.filter((a) => a.status === 'returned');
    return returned.length > 0 ? returned[returned.length - 1] : null;
  }, [approvals, reviewApproval]);
  const mut = useContext(CaseMutateContext);

  // Líneas vivas (fuera de órdenes) — la zona de trabajo de la estrategia.
  const rows = useMemo(() => allRows.filter((r) => !lineLocks.has(r.id)), [allRows, lineLocks]);
  const lockedCount = allRows.length - rows.length;

  // C3 — scope efectivo de las estrategias: los tildados (vacío = todos).
  const scopeActive = strategySel.size > 0;
  // El scope viaja al server como ids de TRAMO (la línea es sólo la etiqueta).
  const segIdOf = (lineId: string) => openSegIdByLine.get(lineId);
  const scopeIds = scopeActive
    ? Array.from(strategySel).map(segIdOf).filter((v): v is string => !!v)
    : undefined;

  function toggleLine(lineId: string, next: boolean) {
    const s = new Set(strategySel);
    if (next) s.add(lineId);
    else s.delete(lineId);
    onSetStrategySel(s);
  }
  function toggleGroup(lineIds: string[], next: boolean) {
    const s = new Set(strategySel);
    for (const id of lineIds) {
      if (next) s.add(id);
      else s.delete(id);
    }
    onSetStrategySel(s);
  }


  // C3 — cambio de proveedor inline desde la celda "Prov. elegido".
  const [provPick, setProvPick] = useState<{ lineId: string; anchor: HTMLElement } | null>(null);

  // Tanda 1: el destino "Oficina Técnica" salió de este form — la consulta por
  // ítem a OT llega como chat con adjuntos (Tanda 3). Este canal queda para
  // Gerencia (se revisará al trabajar el área de Gerencia).
  const consTarget = 'gerencia' as const;
  const [consType, setConsType] = useState('');
  const [consMessage, setConsMessage] = useState('');
  // Á3.9 — modal de "Limpiar selecciones" (¿respetar fijados? Sí / No / Cancelar).
  const [showClear, setShowClear] = useState(false);

  // Á3.9 — limpia las selecciones del caso (optimista + server). respectFixed
  // conserva los ítems fijados manualmente con motivo confirmado. Al limpiar se
  // desactiva la estrategia activa (si quedara activa, el próximo guardado de
  // precio la re-aplicaría y "resucitaría" las selecciones recién limpiadas).
  function handleClearSelections(respectFixed: boolean) {
    setShowClear(false);
    onSetStrategy(null);
    onAction(() => clearCaseSelections(purchaseCase.id, respectFixed), () => {
      const cleared: SelectionRow[] = [];
      for (const r of rows) {
        const sel = selByLine.get(r.id);
        if (!sel?.selected_option_id) continue;
        const isFx = !!sel.fixed_manually;
        if (respectFixed && isFx) continue;
        cleared.push({
          id: sel.id, case_id: purchaseCase.id, line_id: r.id,
          segment_id: segIdOf(r.id) ?? null, budget_item_id: null,
          selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
        });
      }
      if (cleared.length > 0) mut.upsertSelections(cleared);
    });
  }

  // B1 — sin lock global por aprobación: el lock es POR LÍNEA. La estrategia
  // sólo se bloquea entera con la solicitud cerrada/reemplazada o cuando ya no
  // quedan líneas vivas (todo ordenado).
  const lockedFromCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded' || isApproved;

  // Por ítem: cheapest/fastest/selected con neto efectivo (USD live recalc) y
  // diferencias de plazo/precio relevantes para mostrar en la tabla.
  const itemReview = useMemo(() => {
    return rows.map((r) => {
      const opts = options.filter((o) => o.line_id === r.id);
      const sel = selByLine.get(r.id);
      const selOpt = sel?.selected_option_id
        ? opts.find((o) => o.id === sel.selected_option_id) ?? null
        : null;
      // C.2 (T4) — un heredado sin validar NO compite como menor precio/plazo:
      // mismo criterio que las reglas del server (no es cotización válida).
      const validOpts = opts.filter((o) => !o.inherited_pending);
      // cheapest = menor neto efectivo (>0)
      const cheapest = validOpts.length > 0
        ? validOpts.reduce((a, b) => {
            const an = effectiveNetArs(a, globalUsdRate);
            const bn = effectiveNetArs(b, globalUsdRate);
            if (an <= 0) return b;
            if (bn <= 0) return a;
            return bn < an ? b : a;
          })
        : null;
      // fastest = menor lead_time (sólo entre los que tienen lead)
      const withLead = validOpts.filter((o) => o.lead_time_days != null);
      const fastest = withLead.length > 0
        ? withLead.reduce((a, b) => ((b.lead_time_days as number) < (a.lead_time_days as number) ? b : a))
        : null;

      const totalQuoted = r.subtotal;
      const selEffNet = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
      const totalChosen = selOpt ? r.qty_total * selEffNet : 0;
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
        opts,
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
  }, [rows, options, selByLine, globalUsdRate, activeStrategy, equilibrioThreshold]);

  // T6.D — la pestaña muestra SIEMPRE sólo los ítems con precios cargados: un
  // ítem sin cotizar no tiene nada que hacer en una vista de estrategia (el
  // filtro opcional "sólo con proveedor" se eliminó — ya no es una elección).
  const visibleReview = useMemo(
    () => itemReview.filter((i) => i.opts.length > 0),
    [itemReview],
  );

  // Agrupar por categoría preservando orden por impacto (rows ya viene ordenado).
  const groupedReview = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, typeof visibleReview>();
    for (const r of visibleReview) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((cat) => {
      const items = map.get(cat)!;
      const totalCotCat = items.reduce((s, i) => s + i.totalQuoted, 0);
      const totalElegidoCat = items.reduce((s, i) => s + i.totalChosen, 0);
      return { cat, items, totalCotCat, totalElegidoCat };
    });
  }, [visibleReview]);

  const itemsWithChoice = itemReview.filter((i) => i.selOpt);

  // C3 — con switches tildados el Resumen (KPIs: cotizado, elegido, ahorro,
  // conteos, plazo) se calcula SOLO sobre esa selección; vacío = todo (los
  // stats globales vivos del panel, comportamiento previo).
  const scopedReview = useMemo(
    () => (scopeActive ? itemReview.filter((i) => strategySel.has(i.id)) : itemReview),
    [itemReview, scopeActive, strategySel],
  );
  const displayStats = useMemo(() => {
    if (!scopeActive || isApproved) return stats;
    let priced = 0, chosen = 0, saving = 0, over = 0, fixedCount = 0;
    for (const r of scopedReview) {
      if (!r.selOpt) continue;
      priced += r.totalQuoted;
      chosen += r.totalChosen;
      if (isUnderCotizado(r.totalChosen, r.totalQuoted)) saving++;
      if (isOverCotizado(r.totalChosen, r.totalQuoted)) over++;
      if (r.sel?.fixed_manually) fixedCount++;
    }
    const diff = chosen - priced;
    return {
      ...stats,
      pricedSubtotal: priced,
      selectedTotal: chosen,
      diff,
      diffPct: priced > 0 ? (diff / priced) * 100 : 0,
      savingCount: saving,
      overcostCount: over,
      manualFixCount: fixedCount,
    };
  }, [scopeActive, isApproved, stats, scopedReview]);

  const maxLeadDays = useMemo(() => {
    let max = 0;
    for (const r of scopedReview) {
      if (r.selOpt?.lead_time_days != null && r.selOpt.lead_time_days > max) max = r.selOpt.lead_time_days;
    }
    return max || null;
  }, [scopedReview]);

  const itemsWithoutSelection = scopedReview.filter((i) => !i.selOpt).length;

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
      .map((i) => ({ id: i.id, designation: i.designation, diff: i.diff, diffPct: i.diffPct })),
    criticalSavingsItems: itemReview
      .filter((i) => i.selOpt && i.diff < 0)
      .slice()
      .sort((a, b) => a.diff - b.diff)
      .slice(0, 5)
      .map((i) => ({ id: i.id, designation: i.designation, diff: i.diff, diffPct: i.diffPct })),
    manualFixedItems: itemReview
      .filter((i) => i.sel?.fixed_manually)
      .map((i) => ({ id: i.id, designation: i.designation, reason: i.sel?.reason ?? null })),
  }), [activeStrategy, equilibrioThreshold, stats, itemsWithChoice.length, itemsWithoutSelection, maxLeadDays, itemReview]);
  // Exposed in dev console for debugging hand-off; no real consumer yet.
  if (typeof window !== 'undefined') {
    (window as unknown as { __comprasBStrategySummary?: unknown }).__comprasBStrategySummary = strategySummary;
  }

  const strategyLabel = activeStrategy === 'min_price' ? 'Menor precio'
    : activeStrategy === 'min_lead' ? 'Menor plazo'
    : activeStrategy === 'equilibrio' ? `Equilibrio (umbral ${equilibrioThreshold}d)`
    : null;

  // Guardian §6 — reflejo OPTIMISTA de las reglas automáticas: la tabla y los
  // KPIs muestran el resultado esperado al instante (espejo client-side de la
  // regla del server: mismo cheapest/fastest/umbral, sin pisar fijados ni
  // salir del scope); el server sigue siendo la verdad y reconcilia después.
  function optimisticRule(rule: 'min_price' | 'min_lead' | 'equilibrio'): SelectionRow[] {
    const updates: SelectionRow[] = [];
    for (const r of scopedReview) {
      if (r.sel?.fixed_manually) continue;
      if (r.opts.length === 0) continue;
      let pick = r.cheapest;
      if (rule === 'min_lead') {
        pick = r.fastest ?? r.cheapest;
      } else if (rule === 'equilibrio' && r.cheapest && r.fastest
        && r.cheapest.lead_time_days != null && r.fastest.lead_time_days != null) {
        const saved = r.cheapest.lead_time_days - r.fastest.lead_time_days;
        if (saved > equilibrioThreshold) pick = r.fastest;
      }
      if (!pick || r.sel?.selected_option_id === pick.id) continue;
      updates.push({
        id: r.sel?.id ?? `tmp-${r.id}`,
        case_id: purchaseCase.id, line_id: r.id,
        segment_id: segIdOf(r.id) ?? null, budget_item_id: null,
        selected_option_id: pick.id, fixed_manually: false,
        reason: null, reason_text: null,
      });
    }
    return updates;
  }
  function applyOptimistic(rule: 'min_price' | 'min_lead' | 'equilibrio') {
    const updates = optimisticRule(rule);
    if (updates.length > 0) mut.upsertSelections(updates);
  }

  return (
    <div className="space-y-4">
      {/* Resumen — scoped a los switches tildados (vacío = todo) */}
      <div className="rounded-lg border border-line bg-surface-2 px-5 py-4 space-y-3">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <h3 className="text-[12px] font-semibold text-fg">Resumen de estrategia</h3>
          <div className="flex items-center gap-1.5">
            {scopeActive && !isApproved && (
              <span className="text-[10px] font-medium rounded px-2 py-0.5 border bg-accent-soft text-accent-ink border-accent tabular-nums">
                sobre {strategySel.size} ítem{strategySel.size !== 1 ? 's' : ''} tildado{strategySel.size !== 1 ? 's' : ''}
              </span>
            )}
            {strategyLabel && (
              <span className="text-[10px] font-medium rounded px-2 py-0.5 border bg-info-soft text-info border-info">
                Estrategia activa: {strategyLabel}
              </span>
            )}
          </div>
        </div>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
          <Stat label="Total material cotizado" value={fmt(displayStats.pricedSubtotal)} />
          <Stat label="Total estrategia de compra elegida" value={fmt(displayStats.selectedTotal)} />
          <Stat
            label={displayStats.diff < 0 ? 'Ahorro' : 'Sobrecosto'}
            value={`${displayStats.diff < 0 ? '−' : '+'}${fmt(Math.abs(displayStats.diff))}`}
            sub={pctStr(Math.abs(displayStats.diffPct)) + ' vs cotizado'}
            color={displayStats.diff < 0 ? 'green' : displayStats.diff > 0 ? 'red' : 'gray'}
          />
          <Stat label="Plazo máximo elegido"     value={maxLeadDays != null ? `${maxLeadDays} días` : '—'} />
          <Stat label="Ítems con ahorro"         value={String(displayStats.savingCount)} sub="vs cotizado" color="green" />
          <Stat label="Ítems con sobrecosto"     value={String(displayStats.overcostCount)} sub="vs cotizado" color={displayStats.overcostCount > 0 ? 'red' : 'gray'} />
          <Stat label="Ítems sin selección"      value={String(itemsWithoutSelection)} color={itemsWithoutSelection > 0 ? 'red' : 'gray'} />
          <Stat label="Ítems fijados manualmente" value={String(displayStats.manualFixCount)} />
        </dl>
      </div>

      {/* B1 — con órdenes parciales, la estrategia trabaja las líneas vivas. */}
      {!isApproved && lockedCount > 0 && (
        <div className="rounded-md border border-line bg-inset px-3 py-2 text-[11px] text-muted">
          {lockedCount} línea{lockedCount === 1 ? '' : 's'} ya {lockedCount === 1 ? 'está' : 'están'} en órdenes de compra (o en revisión) — no aparece{lockedCount === 1 ? '' : 'n'} en esta tabla. La estrategia opera sobre las {rows.length} línea{rows.length === 1 ? '' : 's'} viva{rows.length === 1 ? '' : 's'}.
        </div>
      )}

      {/* Estrategia automática */}
      <div className="rounded-lg border border-line bg-surface-2 px-5 py-4">
        <h3 className="text-[12px] font-semibold text-fg mb-2">Estrategia automática</h3>
        <div className="flex flex-wrap items-center gap-2">
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => { onSetStrategy('min_price'); onAction(() => applyAutoRule(purchaseCase.id, 'min_price', globalUsdRate, undefined, scopeIds), () => applyOptimistic('min_price')); }}
            className={`rounded-md text-[11px] font-medium px-3 py-1.5 disabled:opacity-50 ${
              activeStrategy === 'min_price' ? 'bg-accent-deep text-white ring-2 ring-accent' : 'bg-accent-deep hover:brightness-110 text-white'
            }`}
          >
            ⚡ Aplicar menor precio
          </button>
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => { onSetStrategy('min_lead'); onAction(() => applyAutoRule(purchaseCase.id, 'min_lead', globalUsdRate, undefined, scopeIds), () => applyOptimistic('min_lead')); }}
            className={`rounded-md text-[11px] font-medium px-3 py-1.5 disabled:opacity-50 ${
              activeStrategy === 'min_lead' ? 'bg-info text-white ring-2 ring-info' : 'bg-info hover:brightness-110 text-white'
            }`}
          >
            ⏱ Aplicar menor plazo
          </button>
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => {
              onSetStrategy('equilibrio');
              onAction(
                () => applyEquilibrioRule(purchaseCase.id, equilibrioThreshold, globalUsdRate, undefined, scopeIds),
                () => applyOptimistic('equilibrio'),
              );
            }}
            className={`rounded-md text-[11px] font-medium px-3 py-1.5 disabled:opacity-50 ${
              activeStrategy === 'equilibrio' ? 'bg-info-violet text-white ring-2 ring-info-violet' : 'bg-info-violet hover:brightness-110 text-white'
            }`}
            title="Elige menor precio salvo que la opción más rápida ahorre más días que el umbral"
          >
            ⚖ Aplicar equilibrio
          </button>
          {/* C3 — selección total por switches (las estrategias operan sobre
              los tildados; vacío = todas las líneas con proveedores). */}
          <button
            type="button"
            disabled={isPending || lockedFromCase || rows.length === 0}
            onClick={() => onSetStrategySel(new Set(rows.map((r) => r.id)))}
            className="rounded-md border border-line-2 bg-surface-2 px-3 py-1.5 text-[11px] font-medium text-fg hover:bg-raise disabled:opacity-50"
            title="Tilda todas las líneas vivas"
          >
            Seleccionar todo
          </button>
          <button
            type="button"
            disabled={isPending || lockedFromCase || strategySel.size === 0}
            onClick={() => onSetStrategySel(new Set())}
            className="rounded-md border border-line-2 bg-surface-2 px-3 py-1.5 text-[11px] font-medium text-fg hover:bg-raise disabled:opacity-50"
            title="Destilda todas las líneas (las estrategias vuelven a operar sobre todo)"
          >
            Deseleccionar todo
          </button>
          <label className="flex items-center gap-1.5 text-[10px] text-muted ml-1">
            Umbral
            <input
              type="number" min={0} max={365}
              value={equilibrioThreshold}
              onChange={(e) => onSetEquilibrioThreshold(Math.max(0, parseInt(e.target.value, 10) || 0))}
              className="w-12 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-[11px] text-right tabular-nums text-fg transition-theme focus:outline-none focus:border-accent"
            />
            días
          </label>
          {/* Á3.9 — limpiar selecciones (pregunta si respeta fijados). */}
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => setShowClear(true)}
            className="rounded-md border border-line-2 bg-surface-2 px-3 py-1.5 text-[11px] font-medium text-fg hover:bg-raise disabled:opacity-50"
            title="Limpia las selecciones de la solicitud (pregunta si respeta los fijados)"
          >
            Limpiar selecciones
          </button>
          <span className="text-[10px] text-faint ml-2">
            {isApproved
              ? 'Todas las líneas están en órdenes aprobadas — para liberar líneas, anulá la orden (sin pedidos) desde el panel superior.'
              : scopeActive
                ? `Las estrategias y "Solicitar aprobación de orden" operan sobre los ${strategySel.size} ítems tildados. No pisan fijados.`
                : 'Sin tildados operan sobre todas las líneas con proveedores. No pisan ítems fijados ni líneas ya en órdenes.'}
          </span>
        </div>
        <p className="mt-2 text-[10px] text-muted leading-relaxed">
          <strong>Equilibrio:</strong> si la opción más rápida llega más de <span className="tabular-nums">{equilibrioThreshold}</span> días antes que la más barata, elige la más rápida; si no, elige la más barata. Sin scoring, sin IA — regla simple y explicable.
        </p>
        {showClear && (
          <Modal onClose={() => setShowClear(false)} ariaLabel="Limpiar selecciones">
            {/* A3 — contenedor con el fondo/borde estándar de los modales (el
                <dialog> base es transparente; sin esto el panel se transparenta
                contra la página). */}
            <div className="w-80 rounded-lg border border-line bg-surface-2 p-4 shadow-modal">
              <p className="text-[13px] font-semibold text-fg">Limpiar selecciones</p>
              <p className="mt-1.5 text-[11px] text-muted">
                ¿Respetar los ítems fijados manualmente?
              </p>
              <div className="mt-3 flex flex-col gap-1.5">
                <button
                  type="button"
                  onClick={() => handleClearSelections(true)}
                  className="rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-[11px] font-medium text-white hover:brightness-110"
                >
                  Sí — limpiar todo salvo los fijados
                </button>
                <button
                  type="button"
                  onClick={() => handleClearSelections(false)}
                  className="rounded-btn bg-neg px-3 py-1.5 text-[11px] font-medium text-white hover:brightness-110"
                >
                  No — limpiar todo, incluidos los fijados
                </button>
                <button
                  type="button"
                  onClick={() => setShowClear(false)}
                  className="rounded-btn px-3 py-1.5 text-[11px] text-muted hover:text-fg"
                >
                  Cancelar
                </button>
              </div>
            </div>
          </Modal>
        )}
      </div>

      {/* Items con detalle agrupados por categoría — frozen snapshot si aprobado */}
      <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
        <div className="px-5 py-3 border-b border-line flex items-center justify-between gap-3 flex-wrap">
          <h3 className="text-[12px] font-semibold text-fg">
            {isApproved ? 'Snapshot aprobado (congelado)' : 'Detalle por ítem'}
          </h3>
          <div className="flex items-center gap-3">
            <span className="text-[10px] text-muted">
              {isApproved
                ? `${approved.length} ítem${approved.length === 1 ? '' : 's'} aprobado${approved.length === 1 ? '' : 's'}`
                : `${itemsWithChoice.length} de ${visibleReview.length} con selección · sólo ítems con precios cargados`}
            </span>
          </div>
        </div>
        {isApproved ? (
          <ApprovedSnapshotTable approved={approved} rowsLive={allRows} />
        ) : groupedReview.length === 0 ? (
          <p className="px-5 py-6 text-[11px] text-faint italic">Sin ítems materiales.</p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse min-w-[1280px]">
              <thead className="bg-inset text-[9px] uppercase tracking-wider text-muted">
                <tr>
                  {/* Cotizado / referencia (compacto, pasivo) */}
                  <th className="text-left px-2 py-1 font-semibold sticky left-0 bg-inset z-10">Designación</th>
                  <th className="text-right px-1 py-1 font-semibold">Cant.</th>
                  <th className="text-left px-1 py-1 font-semibold">Un.</th>
                  <th className="text-left px-1 py-1 font-semibold text-faint bg-raise">Marca cot.</th>
                  <th className="text-left px-1 py-1 font-semibold text-faint bg-raise">Prov. cot.</th>
                  <th className="text-right px-1 py-1 font-semibold text-faint bg-raise">P.U. cot.</th>
                  <th className="text-right px-1 py-1 font-semibold text-faint bg-raise">T. cot.</th>
                  {/* Elegido / estrategia (activo) */}
                  <th className="text-left px-1 py-1 font-semibold border-l border-line bg-accent-soft">Prov. elegido</th>
                  <th className="text-left px-1 py-1 font-semibold bg-accent-soft">Marca</th>
                  <th className="text-right px-1 py-1 font-semibold bg-accent-soft">P.U. eleg.</th>
                  <th className="text-right px-1 py-1 font-semibold bg-accent-soft">T. eleg.</th>
                  <th className="text-right px-1 py-1 font-semibold bg-accent-soft">Plazo</th>
                  <th className="text-right px-1 py-1 font-semibold">Δ $</th>
                  <th className="text-right px-1 py-1 font-semibold">Δ %</th>
                  <th className="text-left px-1 py-1 font-semibold">Estado</th>
                </tr>
              </thead>
              {groupedReview.map((g) => {
                const groupIds = g.items.map((i) => i.id);
                const groupAllSelected = groupIds.length > 0 && groupIds.every((id) => strategySel.has(id));
                return (
                <tbody key={g.cat}>
                  <tr className="bg-inset border-t border-line">
                    <td colSpan={15} className="px-3 py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="flex items-center gap-2">
                          {/* C3 — switch por categoría: marca todo su contenido
                              (deseleccionable individualmente). */}
                          {!lockedFromCase && (
                            <Switch
                              checked={groupAllSelected}
                              disabled={isPending}
                              onChange={(next) => toggleGroup(groupIds, next)}
                              title={groupAllSelected ? 'Destildar toda la categoría' : 'Tildar toda la categoría (deseleccionable por ítem)'}
                            />
                          )}
                          <span className="text-[11px] font-semibold text-fg">{g.cat}</span>
                        </span>
                        <span className="text-[10px] text-muted tabular-nums">
                          Cot {fmt(g.totalCotCat)} · Eleg {fmt(g.totalElegidoCat)} · {g.items.length} ítem{g.items.length === 1 ? '' : 's'}
                        </span>
                      </div>
                    </td>
                  </tr>
                  {g.items.map((r) => {
                    const isFixed = !!r.sel?.fixed_manually;
                    const fmtQty = (q: number) => Number.isInteger(q) ? String(q) : q.toFixed(2);
                    // Selección por encima de lo cotizado → fila señalizada en
                    // rojo suave (lo que mejora no se marca, §19 Tanda 1.1).
                    // Á3.7 — el rojo va UNIFORME de punta a punta: pisa el fondo
                    // verde de la zona de selección y el gris de la cotizada (si
                    // no, el tinte se mezcla y produce un tono sucio). Á3.6 — el
                    // hover no apaga el tinte.
                    const overCot = !!r.selOpt && isOverCotizado(r.totalChosen, r.totalQuoted);
                    const cotBg = overCot ? 'bg-neg-soft' : 'bg-inset';
                    const selBg = overCot ? 'bg-neg-soft' : 'bg-accent-soft';
                    return (
                      <tr key={r.id} className={`border-t border-line ${overCot ? 'bg-neg-soft' : 'hover:bg-row-hover'}`}>
                        <td
                          className={`px-2 py-1 sticky left-0 bg-surface-2 z-10 border-l-2 ${overCot ? 'border-l-neg' : 'border-l-transparent'}`}
                          // Sticky necesita fondo opaco: neg-soft (translúcido)
                          // se lamina sobre surface-2 para mantener el tinte.
                          style={overCot ? { background: 'linear-gradient(0deg, var(--neg-soft), var(--neg-soft)), var(--surface-2)' } : undefined}
                        >
                          {/* C3 — switch de selección por fila (dentro de la celda
                              sticky: no agrega columna ni ensancha la fila). */}
                          <div className="flex items-center gap-1.5">
                            {!lockedFromCase && (
                              <span className="shrink-0">
                                <Switch
                                  checked={strategySel.has(r.id)}
                                  disabled={isPending}
                                  onChange={(next) => toggleLine(r.id, next)}
                                  title="Tildar: las estrategias y la próxima orden operan sobre los tildados"
                                />
                              </span>
                            )}
                            <div className="min-w-0 truncate text-fg max-w-[200px]" title={r.designation}>
                              {r.designation}
                            </div>
                          </div>
                        </td>
                        <td className="px-1 py-1 text-right tabular-nums text-fg">{fmtQty(r.qty_total)}</td>
                        <td className="px-1 py-1 text-muted">{r.unit_symbol ?? ''}</td>
                        <td className={`px-1 py-1 truncate max-w-[80px] ${cotBg}`} title={r.brand_locked ? `Marca exigida: ${r.brand ?? ''}` : (r.brand ?? '')}>
                          {r.brand ? (
                            r.brand_locked ? (
                              <span className="inline-flex min-w-0 items-center gap-0.5 text-info-violet">
                                <Lock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                                <span className="truncate">{r.brand}</span>
                              </span>
                            ) : <span className="text-faint">{r.brand}</span>
                          ) : <span className="text-faint">—</span>}
                        </td>
                        <td className={`px-1 py-1 text-faint truncate max-w-[100px] ${cotBg}`} title={r.ref_supplier_name ?? ''}>{r.ref_supplier_name ?? '—'}</td>
                        <td className={`px-1 py-1 text-right tabular-nums text-muted ${cotBg}`}>{r.ref_unit_price_ars != null ? fmt(r.ref_unit_price_ars) : '—'}</td>
                        <td className={`px-1 py-1 text-right tabular-nums text-muted italic ${cotBg}`}>{fmt(r.totalQuoted)}</td>
                        <td className={`px-1 py-1 text-fg max-w-[120px] border-l border-line ${selBg}`} title={r.selOpt?.supplier_name_snapshot ?? ''}>
                          {/* C3 — cambio de proveedor INLINE: click despliega los
                              otros slots cargados; elegir acá = FIJADO por usuario. */}
                          {!lockedFromCase && r.opts.length > 0 ? (
                            <button
                              type="button"
                              onClick={(e) => setProvPick({ lineId: r.id, anchor: e.currentTarget })}
                              className="block w-full truncate text-left underline-offset-2 transition-theme hover:text-accent-ink hover:underline"
                              title="Cambiar proveedor — ver los otros slots cargados de esta línea"
                            >
                              {r.selOpt ? (r.selOpt.supplier_name_snapshot ?? '—') : <span className="text-faint italic">elegir…</span>}
                            </button>
                          ) : r.selOpt ? (
                            <span className="block truncate">{r.selOpt.supplier_name_snapshot ?? '—'}</span>
                          ) : (
                            <span className="text-faint italic">—</span>
                          )}
                        </td>
                        <td className={`px-1 py-1 text-fg truncate max-w-[80px] ${selBg}`}>
                          {r.selOpt
                            ? (r.selOpt.alt_brand
                                ? <span className="text-warn" title={r.brand_locked ? `Reemplaza la marca exigida (${r.brand})` : 'Marca de reemplazo'}>Marca: {r.selOpt.alt_brand}</span>
                                : (r.selOpt.brand ?? '—'))
                            : '—'}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums text-fg ${selBg}`}>
                          {r.selOpt ? fmt(r.selEffNet) : '—'}
                          {r.selOpt?.currency === 'USD' && (
                            <div className="text-[8px] text-faint">({usdTag(netUsdUnit(r.selOpt))})</div>
                          )}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums text-fg font-medium ${selBg}`}>
                          {r.selOpt ? fmt(r.totalChosen) : '—'}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums text-fg ${selBg}`}>
                          {r.selOpt?.lead_time_days != null ? `${r.selOpt.lead_time_days}d` : <span className="text-faint">s/d</span>}
                          {r.leadDiffLabel && (
                            <div className="text-[8px] text-faint">{r.leadDiffLabel}</div>
                          )}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums ${r.diff < 0 ? 'text-accent-ink' : r.diff > 0 ? 'text-neg' : 'text-faint'}`}>
                          {r.selOpt ? `${r.diff < 0 ? '−' : r.diff > 0 ? '+' : ''}${fmt(Math.abs(r.diff))}` : '—'}
                        </td>
                        <td className={`px-1 py-1 text-right tabular-nums ${r.diff < 0 ? 'text-accent-ink' : r.diff > 0 ? 'text-neg' : 'text-faint'}`}>
                          {r.selOpt ? pctStr(r.diffPct) : '—'}
                        </td>
                        <td className="px-1 py-1">
                          <div className="flex flex-col gap-0.5">
                            {isFixed ? (
                              <>
                                <span className="text-[9px] rounded px-1 py-0.5 border bg-info-violet-soft text-info-violet border-transparent w-fit" title={r.sel?.reason ? REASON_LABEL[r.sel.reason] : 'Fijado con el toggle (motivo opcional)'}>
                                  Fijado
                                </span>
                                {/* Á3.9 — limpiar individual (espejo de carga de precios). */}
                                {!lockedFromCase && (
                                  <button
                                    type="button"
                                    disabled={isPending}
                                    onClick={() => {
                                      const segId = segIdOf(r.id);
                                      if (!segId) return;
                                      onAction(() => setItemSelection({
                                        caseId: purchaseCase.id, segmentId: segId,
                                        optionId: null, fixedManually: false, reason: null, reasonText: null,
                                      }), () => {
                                        mut.upsertSelections([{
                                          id: r.sel?.id ?? `tmp-${r.id}`,
                                          case_id: purchaseCase.id, line_id: r.id,
                                          segment_id: segId, budget_item_id: null,
                                          selected_option_id: null, fixed_manually: false,
                                          reason: null, reason_text: null,
                                        }]);
                                      });
                                    }}
                                    className="w-fit text-[9px] text-faint underline hover:text-neg"
                                    title="Limpiar selección y fijación"
                                  >
                                    Limpiar
                                  </button>
                                )}
                              </>
                            ) : !r.selOpt ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-warn-soft text-warn border-warn w-fit">Sin sel.</span>
                            ) : r.diff < 0 ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-accent-soft text-accent-ink border-accent w-fit">Ahorro</span>
                            ) : r.diff > 0 ? (
                              <span className="text-[9px] rounded px-1 py-0.5 border bg-neg-soft text-neg border-neg w-fit">Sobrecosto</span>
                            ) : (
                              <span className="text-[9px] text-faint">Igual</span>
                            )}
                            {r.equiExplain && (
                              <span className="text-[8px] text-info-violet truncate max-w-[120px]" title={r.equiExplain}>{r.equiExplain}</span>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
                );
              })}
            </table>
          </div>
        )}
      </div>

      {/* C3 — popover de cambio de proveedor inline (celda "Prov. elegido"):
          lista los slots cargados; hover = popup fantasma con marca / precio
          unit. / total / plazo; click selecciona y FIJA (jerarquía usuario,
          sin pregunta de motivo acá — el chip "+ motivo" vive en carga de
          precios). */}
      {provPick && (() => {
        const line = itemReview.find((i) => i.id === provPick.lineId);
        if (!line) return null;
        const sorted = [...line.opts].sort((a, b) => a.slot - b.slot);
        return (
          <AnchoredPopover anchorEl={provPick.anchor} open onClose={() => setProvPick(null)} minWidth={250} desiredHeight={200}>
            <div className="p-1.5">
              <p className="px-1 pb-1 text-[9px] font-semibold uppercase tracking-label text-faint">
                Proveedores cargados — elegir fija la selección
              </p>
              {sorted.map((opt) => {
                const eff = effectiveNetArs(opt, globalUsdRate);
                const isCurrent = line.selOpt?.id === opt.id;
                const brandLabel = opt.alt_brand || opt.brand || '—';
                const tip = `Marca: ${brandLabel} · Unit.: ${eff > 0 ? fmt(eff) : '—'} · Total: ${eff > 0 ? fmt(eff * line.qty_total) : '—'} · Plazo: ${opt.lead_time_days != null ? `${opt.lead_time_days}d` : '—'}`;
                return (
                  <HoverTooltip key={opt.id} label={tip} className="flex w-full">
                    <button
                      type="button"
                      disabled={isPending}
                      onClick={() => {
                        setProvPick(null);
                        const segId = segIdOf(line.id);
                        if (!segId) return;
                        onAction(() => setItemSelection({
                          caseId: purchaseCase.id, segmentId: segId,
                          optionId: opt.id, fixedManually: true, reason: null, reasonText: null,
                        }), () => {
                          mut.upsertSelections([{
                            id: line.sel?.id ?? `tmp-${line.id}`,
                            case_id: purchaseCase.id, line_id: line.id,
                            segment_id: segId, budget_item_id: null,
                            selected_option_id: opt.id, fixed_manually: true,
                            reason: null, reason_text: null,
                            fixed_at: new Date().toISOString(),
                          }]);
                        });
                      }}
                      className={`flex w-full items-center gap-1.5 rounded-input px-1.5 py-1 text-left text-[11px] transition-theme hover:bg-row-hover ${
                        isCurrent ? 'text-accent-ink font-medium' : 'text-fg'
                      }`}
                    >
                      <span className="shrink-0 text-[9px] text-faint">P{opt.slot}</span>
                      <span className="min-w-0 flex-1 truncate">{opt.supplier_name_snapshot ?? '—'}</span>
                      {isCurrent && <span aria-hidden>✓</span>}
                      <span className="shrink-0 tabular-nums text-[10px] text-muted">{eff > 0 ? fmt(eff) : '—'}</span>
                    </button>
                  </HoverTooltip>
                );
              })}
            </div>
          </AnchoredPopover>
        );
      })()}

      {/* B.4 — el ARMADO DEL ENVÍO cierra el paso: revisión del paquete y
          envío a Gerencia (mecánica T6 intacta; al enviar, los tramos salen de
          los pasos 2 y 3 y quedan en «4. Órdenes de compra», en revisión). */}
      {!lockedFromCase && (
        <PackageReviewPanel
          purchaseCase={purchaseCase}
          rows={packageRows}
          liveCoefInfo={liveCoefInfo}
          globalUsdRate={globalUsdRate}
          hasPendingReview={!!reviewApproval}
          lastReturnedComment={lastReturned?.return_comment ?? null}
          isPending={isPending}
          onAction={onAction}
        />
      )}

      {/* Consultas — formulario estructurado, no chat */}
      <div className="rounded-lg border border-line bg-surface-2 px-5 py-4">
        <div className="flex items-baseline justify-between mb-2">
          <h3 className="text-[12px] font-semibold text-fg">Consultas puntuales</h3>
          <span className="text-[10px] text-faint">Sin chat libre — sólo consultas concretas con destinatario y tipo.</span>
        </div>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-2 mb-2">
          <label className="block">
            <span className="text-[9px] text-faint block">Destinatario</span>
            <span className="block w-full rounded border border-line bg-inset px-2 py-1 text-[11px] text-fg">
              Gerencia
            </span>
          </label>
          <label className="block">
            <span className="text-[9px] text-faint block">Tipo</span>
            <input value={consType} onChange={(e) => setConsType(e.target.value)}
                   placeholder="pliego / plazo / urgencia / cambio…"
                   className="w-full rounded-input border border-line-2 bg-inset px-2 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent" />
          </label>
          <label className="block">
            <span className="text-[9px] text-faint block">Acción</span>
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
              className="w-full rounded-btn border border-cta-border bg-cta-bg hover:brightness-110 text-white text-[11px] font-medium px-2.5 py-1 disabled:opacity-50"
            >
              Enviar consulta
            </button>
          </label>
        </div>
        <textarea value={consMessage} onChange={(e) => setConsMessage(e.target.value)} rows={2}
                  placeholder="Mensaje breve (1-2 párrafos máximo)"
                  className="w-full rounded-input border border-line-2 bg-inset px-2 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent mb-1" />
        <p className="text-[9px] text-faint mb-3">
          Deuda: asociar ítems específicos en próxima versión (V1.2).
        </p>

        {consultations.length === 0 ? (
          <p className="text-[11px] text-faint italic">Sin consultas registradas.</p>
        ) : (
          <ul className="space-y-2">
            {consultations.map((c) => (
              <li key={c.id} className="rounded border border-line bg-inset px-3 py-2 text-[11px]">
                <div className="flex items-center justify-between">
                  <div>
                    <span className="font-medium text-fg">→ {c.target === 'gerencia' ? 'Gerencia' : 'Oficina Técnica'}</span>
                    {c.consultation_type && <span className="ml-1.5 text-faint">[{c.consultation_type}]</span>}
                    <span className={[
                      'ml-2 text-[9px] rounded px-1 py-0.5 border',
                      c.status === 'abierta'    ? 'bg-warn-soft text-warn border-warn' :
                      c.status === 'respondida' ? 'bg-info-soft text-info border-info'    :
                                                  'bg-raise text-muted border-line',
                    ].join(' ')}>{c.status}</span>
                  </div>
                  <div className="flex items-center gap-2">
                    {c.status !== 'cerrada' && (
                      <>
                        {c.status === 'abierta' && (
                          <button onClick={() => onAction(() => updateConsultationStatus(c.id, 'respondida'), () => mut.patchConsultation(c.id, { status: 'respondida' }))} className="text-[10px] text-info hover:underline">Marcar respondida</button>
                        )}
                        <button onClick={() => onAction(() => updateConsultationStatus(c.id, 'cerrada'), () => mut.patchConsultation(c.id, { status: 'cerrada' }))} className="text-[10px] text-muted hover:underline">Cerrar</button>
                      </>
                    )}
                  </div>
                </div>
                <p className="mt-1 text-fg">{c.message}</p>
                {c.response && <p className="mt-1 text-muted italic">↳ {c.response}</p>}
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
  rowsLive: LineRow[];
}) {
  // Indexar línea por id para sacar el cotizado congelado de referencia.
  const liveById = useMemo(() => new Map(rowsLive.map((r) => [r.id, r])), [rowsLive]);

  // Agrupar por categoría tomando del snapshot. Si no hay category_name_snapshot,
  // caer a la línea; si tampoco, "—".
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, ApprovedItemRow[]>();
    for (const a of approved) {
      const line = a.line_id ? liveById.get(a.line_id) : undefined;
      const cat = a.category_name_snapshot ?? line?.categoryName ?? '—';
      if (!map.has(cat)) { order.push(cat); map.set(cat, []); }
      map.get(cat)!.push(a);
    }
    return order.map((cat) => {
      const items = map.get(cat)!;
      const totalAprobado = items.reduce((s, a) => s + (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0), 0);
      const totalCotizado = items.reduce((s, a) => {
        const line = a.line_id ? liveById.get(a.line_id) : undefined;
        return s + (line ? line.subtotal : 0);
      }, 0);
      return { cat, items, totalAprobado, totalCotizado };
    });
  }, [approved, liveById]);

  if (approved.length === 0) {
    return <p className="px-5 py-6 text-[11px] text-faint italic">No hay snapshot aprobado.</p>;
  }

  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] border-collapse min-w-[1100px]">
        <thead className="bg-inset text-[9px] uppercase tracking-wider text-muted">
          <tr>
            <th className="text-left px-2 py-1 font-semibold sticky left-0 bg-inset z-10">Designación</th>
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
            <tr className="bg-inset border-t border-line">
              <td colSpan={10} className="px-3 py-1.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-semibold text-fg">{g.cat}</span>
                  <span className="text-[10px] text-muted tabular-nums">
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
                <tr key={a.id} className="border-t border-line">
                  <td className="px-2 py-1 sticky left-0 bg-surface-2 z-10">
                    <div className="text-fg truncate max-w-[240px]" title={a.designation_snapshot}>
                      {a.designation_snapshot}
                    </div>
                  </td>
                  <td className="px-1 py-1 text-right tabular-nums text-fg">{fmtQty(a.quantity_approved ?? 0)}</td>
                  <td className="px-1 py-1 text-muted">{a.unit_symbol_snapshot ?? ''}</td>
                  <td className="px-1 py-1 text-fg truncate max-w-[140px]" title={a.supplier_name_snapshot ?? ''}>
                    {a.supplier_name_snapshot ?? '—'}
                  </td>
                  <td className="px-1 py-1 text-fg truncate max-w-[100px]">{a.brand_snapshot ?? '—'}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-fg">
                    {fmt(a.net_price_ars_approved ?? 0)}
                    {a.currency === 'USD' && netUsdU != null && (
                      <div className="text-[8px] text-faint">({usdTag(netUsdU)}{a.usd_rate_used ? ` @ ${a.usd_rate_used}` : ''})</div>
                    )}
                  </td>
                  <td className="px-1 py-1 text-right tabular-nums text-fg font-medium">{fmt(total)}</td>
                  <td className="px-1 py-1 text-right tabular-nums text-fg">
                    {a.lead_time_days_approved != null ? `${a.lead_time_days_approved}d` : <span className="text-faint">s/d</span>}
                  </td>
                  <td className="px-1 py-1 text-muted">{a.currency}</td>
                  <td className="px-1 py-1 text-muted truncate max-w-[160px]" title={a.reason_text ?? ''}>
                    {a.reason ? (
                      <span className="text-[9px] rounded px-1 py-0.5 border bg-info-violet-soft text-info-violet border-transparent">
                        {REASON_LABEL[a.reason] ?? a.reason}
                      </span>
                    ) : <span className="text-faint">—</span>}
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
  const cls = color === 'green' ? 'text-accent-ink' : color === 'red' ? 'text-neg' : 'text-fg';
  return (
    <div>
      <p className="text-[9px] text-faint uppercase tracking-wider">{label}</p>
      <p className={`mt-0.5 text-ui-body font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="text-[9px] text-faint tabular-nums">{sub}</p>}
    </div>
  );
}

'use client';

import { useMemo, useState, useContext } from 'react';
import { Lock, Pin, TrendingDown, Timer, Scale, ArrowDown } from 'lucide-react';
import type {
  CaseRow, QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
  ApprovalRow,
} from './types';
import { PackageReviewPanel, type PackageRow } from './PackageReviewPanel';
import type { IndexCoefficient } from '@/lib/priceIndex';
import {
  applyAutoRule, createConsultation, updateConsultationStatus,
  applyEquilibrioRule, setItemSelection, clearCaseSelections,
  setSelectionFixed, unfixAllSelections,
} from './actions';
import { Modal } from '@/components/ui/Modal';
import { useConfirmModal } from '@/components/ui/useConfirmModal';
import AnchoredPopover from '@/components/ui/AnchoredPopover';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import {
  fmt, pctStr, usdTag, netUsdUnit, effectiveNetArs, isOverCotizado, isUnderCotizado,
  resultAmount, resultPct, resultCls,
  REASON_LABEL, CaseMutateContext, type RunAction, type LineLock,
} from './caseShared';
import type { LineRow } from './PricingStage';
import type { LineBalance } from './segments';
import { segmentQty } from './segments';

// ── PASO 3: ESTRATEGIA — DOS MECANISMOS, NOMBRES DISTINTOS (punto 4) ────────
// Un ítem aparece acá AUTOMÁTICAMENTE cuando tiene al menos un precio cargado
// (sin botón, sin selección previa). Tres mecanismos independientes:
//   · ELEGIR PROVEEDOR — manual (click en la opción) o automático (los tres
//     botones, de ida y vuelta: re-apretar el activo QUITA sus elecciones).
//     Elegir a mano NO fija: es una prueba que un botón posterior pisa.
//   · FIJAR — columna propia: protege una elección de los botones automáticos.
//     En su cabecera vive «desfijar todo» (confirmación breve).
//   · INCLUIR EN EL PAQUETE — columna de tilde a la izquierda: define qué se
//     envía a aprobación. Sin tildes, TODAS las filas participan; con al menos
//     un tilde, las no tildadas pasan a MODO SOMBRA (atenuadas, sólo su
//     casilla operable, sin reordenarse) y los indicadores y botones operan
//     únicamente sobre las tildadas.

export function StrategyStage(props: {
  purchaseCase: CaseRow;
  stats: { progressPct: number; pricedSubtotal: number; selectedTotal: number; diff: number; diffPct: number; manualFixCount: number; mandatoryBrandCount: number; overcostCount: number; savingCount: number; promoCount: number };
  rows: LineRow[];
  /** B1 — locks por línea: la estrategia opera sobre las líneas VIVAS. */
  lineLocks: Map<string, LineLock>;
  balByLine: Map<string, LineBalance>;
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
  /** 4.d — tildes de inclusión (viven en CasePanel: también acotan el envío). */
  strategySel: Set<string>;
  /** Línea → id de su tramo EN COTIZACIÓN: las acciones operan sobre el tramo. */
  openSegIdByLine: Map<string, string>;
  onSetStrategySel: (next: Set<string>) => void;
  /** B.4 — el armado del envío vive acá: paquete + órdenes. */
  approvals: ApprovalRow[];
  packageRows: PackageRow[];
  liveCoefInfo: IndexCoefficient;
}) {
  const {
    purchaseCase, stats, rows: allRows, lineLocks, balByLine, options, selByLine, consultations, isPending, onAction,
    activeStrategy, onSetStrategy, globalUsdRate, equilibrioThreshold, onSetEquilibrioThreshold,
    isApproved, approved, strategySel, onSetStrategySel, openSegIdByLine,
    approvals, packageRows, liveCoefInfo,
  } = props;

  // Mig 081 — la DEVOLUCIÓN RETOMADA ACTIVA: la única cuyo comentario se
  // muestra al pie (sobre ella se está trabajando). Una devuelta sin retomar
  // retiene sus ítems y vive en el paso 4, sin cartel acá; una ya corregida
  // por otra orden deja de estar activa. Se trabaja una por vez.
  const activeResumed = useMemo(() => {
    const corrected = new Set(
      approvals.map((a) => a.corrects_approval_id).filter((v): v is string => !!v));
    return approvals.find(
      (a) => a.status === 'returned' && !!a.resumed_at && !corrected.has(a.id)) ?? null;
  }, [approvals]);
  const mut = useContext(CaseMutateContext);
  const { confirm, confirmModal } = useConfirmModal();

  // Líneas vivas (fuera de órdenes) — la zona de trabajo de la estrategia.
  // (A.4 — el aviso de "N líneas en órdenes" se eliminó: esa información vive
  // en Solicitud (columna EN CURSO) y en el paso de Órdenes.)
  const rows = useMemo(() => allRows.filter((r) => !lineLocks.has(r.id)), [allRows, lineLocks]);

  const segIdOf = (lineId: string) => openSegIdByLine.get(lineId);

  // 4.d — tildes: sin tildes todas participan; con tildes, sólo las tildadas.
  const scopeActive = strategySel.size > 0;
  const isLive = (lineId: string) => !scopeActive || strategySel.has(lineId);

  function toggleLine(lineId: string, next: boolean) {
    const s = new Set(strategySel);
    if (next) s.add(lineId);
    else s.delete(lineId);
    onSetStrategySel(s);
    // A.2 — SOLO el gesto de incluir auto-elige: si el ítem no tenía proveedor
    // elegido, se le asigna el de menor precio (elegido o fijado se respetan).
    if (next) autoChooseCheapest([lineId]);
  }

  // F.3 — tilde por categoría: incluye/excluye todos los ítems del grupo.
  function toggleCategory(lineIds: string[], next: boolean) {
    const s = new Set(strategySel);
    for (const id of lineIds) { if (next) s.add(id); else s.delete(id); }
    onSetStrategySel(s);
    if (next) autoChooseCheapest(lineIds);
  }

  const consTarget = 'gerencia' as const;
  const [consType, setConsType] = useState('');
  const [consMessage, setConsMessage] = useState('');
  const [showClear, setShowClear] = useState(false);
  // Motivo del fijado en sobrecosto (chip discreto).
  const [reasonPop, setReasonPop] = useState<{ lineId: string; anchor: HTMLElement } | null>(null);
  const [reasonDraft, setReasonDraft] = useState('');
  const [reasonTextDraft, setReasonTextDraft] = useState('');

  const lockedFromCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded' || isApproved;

  // Por ítem: opciones válidas, elegido, cheapest/fastest, deltas.
  const itemReview = useMemo(() => {
    return rows.map((r) => {
      const segId = segIdOf(r.id);
      const opts = options
        .filter((o) => o.segment_id != null && o.segment_id === segId)
        .sort((a, b) => a.slot - b.slot);
      const sel = selByLine.get(r.id);
      const selOpt = sel?.selected_option_id
        ? opts.find((o) => o.id === sel.selected_option_id) ?? null
        : null;
      // C.2 (T4) — un heredado sin validar NO es cotización válida.
      const validOpts = opts.filter((o) => !o.inherited_pending);
      const cheapest = validOpts.length > 0
        ? validOpts.reduce((a, b) => {
            const an = effectiveNetArs(a, globalUsdRate);
            const bn = effectiveNetArs(b, globalUsdRate);
            if (an <= 0) return b;
            if (bn <= 0) return a;
            return bn < an ? b : a;
          })
        : null;
      const withLead = validOpts.filter((o) => o.lead_time_days != null);
      const fastest = withLead.length > 0
        ? withLead.reduce((a, b) => ((b.lead_time_days as number) < (a.lead_time_days as number) ? b : a))
        : null;

      const open = balByLine.get(r.id)?.open ?? null;
      const qty = open ? segmentQty(open) : 0;
      const totalQuoted = r.refUnitIndexed != null ? qty * r.refUnitIndexed : 0;
      const selEffNet = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
      const totalChosen = selOpt ? qty * selEffNet : 0;
      const diff = totalChosen - totalQuoted;
      const diffPct = totalQuoted > 0 ? (diff / totalQuoted) * 100 : 0;

      return {
        ...r,
        segId, qty, sel, selOpt, opts, validOpts, cheapest, fastest,
        totalQuoted, totalChosen, selEffNet, diff, diffPct,
      };
    });
  }, [rows, options, selByLine, globalUsdRate, balByLine, openSegIdByLine]); // eslint-disable-line react-hooks/exhaustive-deps

  // A.2 — auto-elección al INCLUIR: los ítems sin proveedor elegido reciben el
  // de menor precio (una llamada por tramo, con reflejo optimista en bloque).
  function autoChooseCheapest(lineIds: string[]) {
    if (lockedFromCase) return;
    const targets = lineIds
      .map((id) => itemReview.find((i) => i.id === id))
      .filter((r): r is (typeof itemReview)[number] =>
        !!r && !!r.segId && !r.sel?.selected_option_id && !!r.cheapest);
    if (targets.length === 0) return;
    onAction(async () => {
      for (const r of targets) {
        const res = await setItemSelection({
          caseId: purchaseCase.id, segmentId: r.segId!,
          optionId: r.cheapest!.id, fixedManually: false,
          reason: null, reasonText: null,
        });
        if (res && 'error' in res && res.error) return res;
      }
      return { success: true as const };
    }, () => {
      mut.upsertSelections(targets.map((r) => ({
        id: r.sel?.id ?? `tmp-${r.id}`,
        case_id: purchaseCase.id, line_id: r.id, segment_id: r.segId!, budget_item_id: null,
        selected_option_id: r.cheapest!.id, fixed_manually: false,
        reason: null, reason_text: null,
      })));
    });
  }

  // 4.a — aparecen automáticamente los ítems con al menos un precio cargado.
  const visibleReview = useMemo(
    () => itemReview.filter((i) => i.validOpts.length > 0 && i.qty > 1e-9),
    [itemReview],
  );

  // Agrupar por categoría preservando orden por impacto.
  const groupedReview = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, typeof visibleReview>();
    for (const r of visibleReview) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((cat) => ({ cat, items: map.get(cat)! }));
  }, [visibleReview]);

  // 4.e — los indicadores operan sobre las filas VIVAS (tildadas, o todas).
  const liveReview = useMemo(
    () => visibleReview.filter((i) => isLive(i.id)),
    [visibleReview, scopeActive, strategySel], // eslint-disable-line react-hooks/exhaustive-deps
  );
  const liveStats = useMemo(() => {
    let priced = 0, chosen = 0, saving = 0, over = 0, fixedCount = 0, withChoice = 0;
    for (const r of liveReview) {
      if (!r.selOpt) continue;
      withChoice++;
      priced += r.totalQuoted;
      chosen += r.totalChosen;
      if (isUnderCotizado(r.totalChosen, r.totalQuoted)) saving++;
      if (isOverCotizado(r.totalChosen, r.totalQuoted)) over++;
      if (r.sel?.fixed_manually) fixedCount++;
    }
    const diff = chosen - priced;
    return {
      priced, chosen, diff,
      diffPct: priced > 0 ? (diff / priced) * 100 : 0,
      saving, over, fixedCount, withChoice,
      withoutChoice: liveReview.length - withChoice,
    };
  }, [liveReview]);

  const maxLeadDays = useMemo(() => {
    let max = 0;
    for (const r of liveReview) {
      if (r.selOpt?.lead_time_days != null && r.selOpt.lead_time_days > max) max = r.selOpt.lead_time_days;
    }
    return max || null;
  }, [liveReview]);

  // Alcance en TRAMOS de los botones automáticos (los vivos del momento).
  const liveScopeSegIds = useMemo(
    () => liveReview.map((r) => r.segId).filter((v): v is string => !!v),
    [liveReview],
  );

  // Á3.9 — limpiar selecciones (modal aparte, respeta fijados a elección).
  function handleClearSelections(respectFixed: boolean) {
    setShowClear(false);
    onSetStrategy(null);
    onAction(() => clearCaseSelections(purchaseCase.id, respectFixed), () => {
      const cleared: SelectionRow[] = [];
      for (const r of itemReview) {
        if (!r.sel?.selected_option_id) continue;
        if (respectFixed && r.sel.fixed_manually) continue;
        cleared.push({
          id: r.sel.id, case_id: purchaseCase.id, line_id: r.id,
          segment_id: r.segId ?? null, budget_item_id: null,
          selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
        });
      }
      if (cleared.length > 0) mut.upsertSelections(cleared);
    });
  }

  // Guardian §6 — reflejo OPTIMISTA de las reglas automáticas.
  function optimisticRule(rule: 'min_price' | 'min_lead' | 'equilibrio'): SelectionRow[] {
    const updates: SelectionRow[] = [];
    for (const r of liveReview) {
      if (r.sel?.fixed_manually) continue;
      if (r.validOpts.length === 0) continue;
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
        segment_id: r.segId ?? null, budget_item_id: null,
        selected_option_id: pick.id, fixed_manually: false,
        reason: null, reason_text: null,
      });
    }
    return updates;
  }

  // 4.b — botones de IDA Y VUELTA: aplicar el activo lo QUITA (las filas no
  // fijadas del alcance quedan sin proveedor elegido).
  function toggleRule(rule: 'min_price' | 'min_lead' | 'equilibrio') {
    if (activeStrategy === rule) {
      onSetStrategy(null);
      const scope = liveScopeSegIds;
      onAction(() => clearCaseSelections(purchaseCase.id, true, scope), () => {
        const cleared: SelectionRow[] = [];
        for (const r of liveReview) {
          if (!r.sel?.selected_option_id || r.sel.fixed_manually) continue;
          cleared.push({
            id: r.sel.id, case_id: purchaseCase.id, line_id: r.id,
            segment_id: r.segId ?? null, budget_item_id: null,
            selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
          });
        }
        if (cleared.length > 0) mut.upsertSelections(cleared);
      });
      return;
    }
    onSetStrategy(rule);
    const scope = scopeActive ? liveScopeSegIds : undefined;
    if (rule === 'equilibrio') {
      onAction(
        () => applyEquilibrioRule(purchaseCase.id, equilibrioThreshold, globalUsdRate, undefined, scope),
        () => { const u = optimisticRule(rule); if (u.length > 0) mut.upsertSelections(u); },
      );
    } else {
      onAction(
        () => applyAutoRule(purchaseCase.id, rule, globalUsdRate, undefined, scope),
        () => { const u = optimisticRule(rule); if (u.length > 0) mut.upsertSelections(u); },
      );
    }
  }

  // Elegir proveedor MANUAL (click en la opción): NO fija — es una prueba.
  // Volver a clickear la elegida la quita. Si la fila estaba fijada, el click
  // deliberado del usuario mueve la elección y conserva el fijado.
  function chooseOption(r: (typeof itemReview)[number], opt: QuoteOptionRow) {
    if (!r.segId || lockedFromCase) return;
    const isCurrent = r.selOpt?.id === opt.id;
    const keepFixed = !!r.sel?.fixed_manually && !isCurrent;
    onAction(() => setItemSelection({
      caseId: purchaseCase.id, segmentId: r.segId!,
      optionId: isCurrent ? null : opt.id,
      fixedManually: isCurrent ? false : keepFixed,
      reason: null, reasonText: null,
    }), () => {
      mut.upsertSelections([{
        id: r.sel?.id ?? `tmp-${r.id}`,
        case_id: purchaseCase.id, line_id: r.id, segment_id: r.segId!, budget_item_id: null,
        selected_option_id: isCurrent ? null : opt.id,
        fixed_manually: isCurrent ? false : keepFixed,
        reason: null, reason_text: null,
      }]);
    });
  }

  // 4.c — FIJAR / desfijar una fila (columna propia).
  function toggleFixed(r: (typeof itemReview)[number]) {
    if (!r.segId || !r.sel?.selected_option_id) return;
    const next = !r.sel.fixed_manually;
    onAction(() => setSelectionFixed({
      caseId: purchaseCase.id, segmentId: r.segId!, fixed: next,
    }), () => {
      mut.upsertSelections([{
        ...(r.sel as SelectionRow),
        fixed_manually: next,
        reason: next ? r.sel!.reason : null,
        reason_text: next ? r.sel!.reason_text : null,
        fixed_at: next ? new Date().toISOString() : null,
      }]);
    });
  }

  function handleUnfixAll() {
    void (async () => {
      const ok = await confirm({
        title: 'Desfijar todo',
        message: 'Se sueltan todas las filas fijadas de la solicitud. Las elecciones quedan, pero los botones automáticos vuelven a poder pisarlas.',
        confirmLabel: 'Desfijar todo',
      });
      if (!ok) return;
      onAction(() => unfixAllSelections(purchaseCase.id), () => {
        const updates: SelectionRow[] = [];
        for (const r of itemReview) {
          if (!r.sel?.fixed_manually) continue;
          updates.push({ ...(r.sel as SelectionRow), fixed_manually: false, reason: null, reason_text: null, fixed_at: null });
        }
        if (updates.length > 0) mut.upsertSelections(updates);
      });
    })();
  }

  function saveFixReason() {
    const r = reasonPop ? itemReview.find((i) => i.id === reasonPop.lineId) : null;
    setReasonPop(null);
    if (!r?.segId || !r.sel?.selected_option_id) return;
    const reason = reasonDraft || null;
    const reasonText = reasonTextDraft.trim() || null;
    onAction(() => setSelectionFixed({
      caseId: purchaseCase.id, segmentId: r.segId!, fixed: true, reason, reasonText,
    }), () => {
      mut.upsertSelections([{ ...(r.sel as SelectionRow), fixed_manually: true, reason, reason_text: reasonText }]);
    });
  }

  const anyFixed = itemReview.some((i) => i.sel?.fixed_manually);
  const strategyLabel = activeStrategy === 'min_price' ? 'Menor precio'
    : activeStrategy === 'min_lead' ? 'Menor plazo'
    : activeStrategy === 'equilibrio' ? `Equilibrio (umbral ${equilibrioThreshold}d)`
    : null;

  // F.7 — color e ícono POR ESTRATEGIA (código, no decoración): el ícono lleva
  // siempre su color; el recuadro se tiñe sólo en activo. Tokens semánticos:
  // menor precio = pos (plata) · menor plazo = info (velocidad) · equilibrio =
  // info-violet (balance). Estilo formal del sistema, sin volverse llamativo.
  const RULE_META: Record<'min_price' | 'min_lead' | 'equilibrio', {
    label: string; Icon: typeof TrendingDown; iconCls: string; onCls: string;
  }> = {
    min_price:  { label: 'Menor precio', Icon: TrendingDown, iconCls: 'text-pos',         onCls: 'border-win bg-win-soft text-pos' },
    min_lead:   { label: 'Menor plazo',  Icon: Timer,        iconCls: 'text-info',        onCls: 'border-info bg-info-soft text-info' },
    equilibrio: { label: 'Equilibrio',   Icon: Scale,        iconCls: 'text-info-violet', onCls: 'border-info-violet bg-info-violet-soft text-info-violet' },
  };
  const ruleBtn = (rule: 'min_price' | 'min_lead' | 'equilibrio', title: string) => {
    const on = activeStrategy === rule;
    const m = RULE_META[rule];
    return (
      <button
        type="button"
        disabled={isPending || lockedFromCase}
        onClick={() => toggleRule(rule)}
        aria-pressed={on}
        className={[
          'inline-flex items-center gap-1.5 rounded-btn border px-3 py-1.5 text-[11px] font-medium transition-theme disabled:opacity-50',
          on ? m.onCls : 'border-line-2 bg-surface-2 text-fg hover:bg-raise',
        ].join(' ')}
        title={on ? `Quitar «${m.label}»: las filas que eligió quedan sin proveedor (las fijadas no se tocan)` : title}
      >
        <m.Icon className={`h-3.5 w-3.5 shrink-0 ${m.iconCls}`} strokeWidth={2} aria-hidden />
        {m.label}
        {on && <span className="text-[9px] font-normal">✓ activa — click para quitar</span>}
      </button>
    );
  };

  return (
    <div className="space-y-4">
      {confirmModal}

      {/* 4.e — indicadores: refieren EXPLÍCITAMENTE a las filas del paquete. */}
      <div className="rounded-lg border border-line bg-surface-2 px-5 py-3 space-y-2.5">
        <div className="flex items-baseline justify-between gap-2 flex-wrap">
          <h3 className="text-[12px] font-semibold text-fg">
            {scopeActive
              ? `Indicadores — ${strategySel.size} de ${visibleReview.length} ítems incluidos`
              : `Indicadores — todos los ítems participan (${visibleReview.length})`}
          </h3>
          <div className="flex items-center gap-1.5">
            {strategyLabel && (
              <span className="text-[10px] font-medium rounded px-2 py-0.5 border bg-info-soft text-info border-info">
                Regla activa: {strategyLabel}
              </span>
            )}
          </div>
        </div>
        <dl className="grid grid-cols-2 md:grid-cols-4 gap-3 text-[11px]">
          <Stat label="Total cotizado (referencia)" value={fmt(isApproved ? stats.pricedSubtotal : liveStats.priced)} />
          <Stat label="Total elegido" value={fmt(isApproved ? stats.selectedTotal : liveStats.chosen)} />
          <Stat
            label={(isApproved ? stats.diff : liveStats.diff) < 0 ? 'Mejora' : 'Sobrecosto'}
            /* G.5 — el signo refiere al RESULTADO: ahorro +, sobrecosto −. */
            value={resultAmount(isApproved ? stats.diff : liveStats.diff, fmt)}
            sub={pctStr(Math.abs(isApproved ? stats.diffPct : liveStats.diffPct)) + ' vs cotizado'}
            color={(isApproved ? stats.diff : liveStats.diff) < 0 ? 'green' : (isApproved ? stats.diff : liveStats.diff) > 0 ? 'red' : 'gray'}
          />
          <Stat
            label="Sin proveedor elegido"
            value={String(liveStats.withoutChoice)}
            sub={maxLeadDays != null ? `plazo máx. elegido ${maxLeadDays}d` : undefined}
            color={liveStats.withoutChoice > 0 ? 'red' : 'gray'}
          />
        </dl>
      </div>

      {/* 4.b — elegir proveedor: los tres botones automáticos, de ida y vuelta */}
      <div className="rounded-lg border border-line bg-surface-2 px-5 py-3">
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-label text-muted">Elegir automático</span>
          {ruleBtn('min_price', 'Elige el proveedor más barato de cada fila viva (no pisa fijadas)')}
          {ruleBtn('min_lead', 'Elige el proveedor más rápido de cada fila viva (no pisa fijadas)')}
          {ruleBtn('equilibrio', 'Menor precio, salvo que la opción más rápida ahorre más días que el umbral (no pisa fijadas)')}
          <label className="flex items-center gap-1.5 text-[10px] text-muted">
            Umbral
            <input
              type="number" min={0} max={365}
              value={equilibrioThreshold}
              onChange={(e) => onSetEquilibrioThreshold(Math.max(0, parseInt(e.target.value, 10) || 0))}
              className="w-12 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-[11px] text-right tabular-nums text-fg transition-theme focus:outline-none focus:border-accent"
            />
            días
          </label>
          <span className="mx-1 h-4 w-px bg-line-2" aria-hidden />
          <button
            type="button"
            disabled={isPending || lockedFromCase}
            onClick={() => setShowClear(true)}
            className="rounded-btn border border-line-2 bg-surface-2 px-2.5 py-1 text-[10px] font-medium text-muted transition-theme hover:text-fg"
            title="Limpia las elecciones de proveedor de la solicitud (pregunta si respeta las fijadas); no toca las inclusiones"
          >
            Limpiar estrategia
          </button>
        </div>
        {showClear && (
          <Modal onClose={() => setShowClear(false)} ariaLabel="Limpiar estrategia">
            <div className="w-80 rounded-lg border border-line bg-surface-2 p-4 shadow-modal">
              <p className="text-[13px] font-semibold text-fg">Limpiar estrategia</p>
              <p className="mt-1.5 text-[11px] text-muted">
                ¿Respetar los ítems fijados?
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

      {/* Tabla de trabajo — tilde · opciones · elegido · fijar */}
      <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
        <div className="px-5 py-2.5 border-b border-line flex items-center justify-between gap-3 flex-wrap">
          <div className="flex items-center gap-2.5">
            <h3 className="text-[12px] font-semibold text-fg">
              {isApproved ? 'Snapshot aprobado (congelado)' : 'Comparación y elección'}
            </h3>
            {/* F.4 — inclusión en bloque, de dos estados (todas las categorías) */}
            {!isApproved && visibleReview.length > 0 && (() => {
              const allIncluded = visibleReview.every((r) => strategySel.has(r.id));
              return (
                <button
                  type="button"
                  disabled={lockedFromCase}
                  onClick={() => {
                    if (allIncluded) onSetStrategySel(new Set());
                    else toggleCategory(visibleReview.map((r) => r.id), true);
                  }}
                  className={[
                    'rounded-chip border px-2 py-0.5 text-ui-label font-medium transition-theme disabled:opacity-40',
                    allIncluded
                      ? 'border-line-2 bg-surface-2 text-muted hover:text-neg hover:border-neg'
                      : 'border-cta-border bg-accent-soft text-accent-ink hover:brightness-110',
                  ].join(' ')}
                  title={allIncluded
                    ? 'Quitar todas las inclusiones: vuelve a incluirse todo lo que tiene proveedor'
                    : 'Incluir todos los ítems de todas las categorías (los sin proveedor reciben el de menor precio)'}
                >
                  {allIncluded ? 'Quitar todo' : 'Incluir todo'}
                </button>
              );
            })()}
          </div>
          <span className="text-[10px] text-muted">
            {isApproved
              ? `${approved.length} ítem${approved.length === 1 ? '' : 's'} aprobado${approved.length === 1 ? '' : 's'}`
              : 'Aparece todo ítem con al menos un precio cargado.'}
          </span>
        </div>
        {isApproved ? (
          <ApprovedSnapshotTable approved={approved} rowsLive={allRows} />
        ) : groupedReview.length === 0 ? (
          <p className="px-5 py-6 text-[11px] text-faint italic">
            Sin ítems con precios cargados — cargalos en «2. Carga de precios».
          </p>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse min-w-[1240px]">
              <thead className="bg-inset text-[9px] uppercase tracking-wider text-muted">
                <tr>
                  {/* F.3 — INCLUIR pegada al contenido (centrada, sin aire extra) */}
                  <th className="w-9 px-1 py-1.5 font-semibold text-center" title="Incluir en el envío a Gerencia (sin tildes, va todo)">Incluir</th>
                  <th className="w-8 px-1 py-1.5 font-semibold text-right">#</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Designación</th>
                  <th className="text-right px-1.5 py-1.5 font-semibold w-16">Cant.</th>
                  <th className="text-right px-1.5 py-1.5 font-semibold w-24" title="Referencia actualizada (indexada) por unidad">Ref. unit.</th>
                  {/* F.1 — encabezado de opciones con el tratamiento azul de las
                      columnas de proveedor (mismo tono que Carga de precios) */}
                  {[1, 2, 3].map((s) => (
                    <th key={s} className="text-left px-2 py-1.5 font-semibold border-l border-line w-40 bg-info-soft text-info">Opción {s}</th>
                  ))}
                  <th className="text-left px-2 py-1.5 font-semibold border-l-2 border-line-2 bg-accent-soft text-accent-ink w-48">Elegido</th>
                  <th className="text-right px-1.5 py-1.5 font-semibold w-20">Δ %</th>
                  <th className="px-1.5 py-1.5 font-semibold text-center w-16">
                    <div>Fijar</div>
                    {anyFixed && !lockedFromCase && (
                      <button
                        type="button"
                        onClick={handleUnfixAll}
                        className="mt-0.5 text-[8px] font-normal normal-case tracking-normal text-faint underline underline-offset-2 hover:text-fg"
                        title="Soltar todas las filas fijadas (confirmación breve)"
                      >
                        desfijar todo
                      </button>
                    )}
                  </th>
                </tr>
              </thead>
              {groupedReview.map((g) => {
                const catIncluded = g.items.filter((r) => strategySel.has(r.id)).length;
                const catAll = catIncluded === g.items.length && g.items.length > 0;
                return (
                <tbody key={g.cat}>
                  <tr className="bg-inset border-t border-line">
                    {/* F.3 — tilde por categoría: mismo control que el de fila */}
                    <td className="px-1 py-1.5 text-center">
                      <input
                        type="checkbox"
                        checked={catAll}
                        ref={(el) => { if (el) el.indeterminate = catIncluded > 0 && !catAll; }}
                        disabled={lockedFromCase}
                        onChange={(e) => toggleCategory(g.items.map((r) => r.id), e.target.checked)}
                        className="h-3.5 w-3.5 cursor-pointer"
                        aria-label={`Incluir todos los ítems de ${g.cat}`}
                        title="Tildar incluye todos los ítems de la categoría; destildar los excluye a todos"
                      />
                    </td>
                    <td colSpan={10} className="px-2 py-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-fg">{g.cat}</span>
                        <span className="text-[10px] text-muted tabular-nums">{g.items.length} ítem{g.items.length === 1 ? '' : 's'}</span>
                      </div>
                    </td>
                  </tr>
                  {g.items.map((r, idx) => {
                    const live = isLive(r.id);
                    const isFixed = !!r.sel?.fixed_manually;
                    const overCot = !!r.selOpt && isOverCotizado(r.totalChosen, r.totalQuoted);
                    // 4.d — MODO SOMBRA: atenuada, sólo la casilla operable,
                    // conserva su posición.
                    const shadowCls = live ? '' : 'opacity-35';
                    return (
                      <tr key={r.id} className={`border-t border-line ${live ? 'hover:bg-row-hover' : ''}`}>
                        <td className="px-1 py-1 text-center">
                          <input
                            type="checkbox"
                            checked={strategySel.has(r.id)}
                            disabled={lockedFromCase}
                            onChange={(e) => toggleLine(r.id, e.target.checked)}
                            className="h-3.5 w-3.5 cursor-pointer"
                            aria-label={`Incluir ${r.designation} en el envío`}
                            title="Tildar: el envío, los indicadores y los botones automáticos pasan a operar sólo sobre lo tildado. Si el ítem no tenía proveedor, recibe el de menor precio."
                          />
                        </td>
                        <td className={`px-1 py-1 text-right text-[10px] tabular-nums text-faint ${shadowCls}`}>
                          {String(idx + 1).padStart(2, '0')}
                        </td>
                        <td className={`px-2 py-1 ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                          <div className="flex min-w-0 items-center gap-1.5">
                            <span className="min-w-0 truncate text-fg" title={r.designation}>{r.designation}</span>
                            {r.brand && r.brand_locked && (
                              <span className="inline-flex shrink-0 items-center gap-0.5 text-[9px] text-info-violet" title={`Marca exigida: ${r.brand}`}>
                                <Lock className="h-3 w-3" strokeWidth={2} aria-hidden />
                                <span className="max-w-20 truncate">{r.brand}</span>
                              </span>
                            )}
                          </div>
                        </td>
                        <td className={`px-1.5 py-1 text-right tabular-nums text-fg ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                          {Number.isInteger(r.qty) ? r.qty : r.qty.toFixed(2).replace('.', ',')}
                          {r.unit_symbol && <span className="ml-0.5 text-[9px] text-muted">{r.unit_symbol}</span>}
                        </td>
                        <td className={`px-1.5 py-1 text-right tabular-nums text-muted ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                          {r.refUnitIndexed != null ? fmt(r.refUnitIndexed) : '—'}
                        </td>
                        {[1, 2, 3].map((slot) => {
                          const opt = r.opts.find((o) => o.slot === slot);
                          if (!opt) {
                            return <td key={slot} className={`px-2 py-1 border-l border-line ${shadowCls}`}><span className="text-[9px] text-faint">—</span></td>;
                          }
                          const eff = effectiveNetArs(opt, globalUsdRate);
                          const isSel = r.selOpt?.id === opt.id;
                          const inherited = opt.inherited_pending;
                          // F.2 — la opción elegida CON sobrecosto lleva la
                          // variante roja del mismo chip (recuadro + acento).
                          const selRed = isSel && overCot;
                          return (
                            <td key={slot} className={`px-1 py-1 border-l border-line ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                              <button
                                type="button"
                                disabled={isPending || lockedFromCase || inherited || !live}
                                onClick={() => chooseOption(r, opt)}
                                className={[
                                  'block w-full rounded-input border px-1.5 py-1 text-left transition-theme',
                                  inherited
                                    ? 'cursor-not-allowed border-transparent bg-transparent'
                                    : isSel
                                      ? selRed ? 'border-neg bg-neg-soft' : 'border-accent bg-accent-soft'
                                      : 'border-transparent hover:border-line-2 hover:bg-raise',
                                ].join(' ')}
                                title={inherited
                                  ? 'Precio heredado sin validar — confirmalo en «2. Carga de precios»'
                                  : isSel
                                    ? selRed
                                      ? 'Elegida con SOBRECOSTO sobre la referencia — click para quitar la elección'
                                      : 'Elegida — click para quitar la elección'
                                    : 'Elegir este proveedor (no fija: un botón automático puede pisarlo)'}
                              >
                                <span className={`block truncate text-[10px] ${inherited ? 'italic text-faint' : isSel ? `font-medium ${selRed ? 'text-neg' : 'text-accent-ink'}` : 'text-muted'}`}>
                                  {opt.supplier_name_snapshot ?? '—'}
                                </span>
                                <span className={`block tabular-nums text-[10px] ${inherited ? 'italic text-faint' : 'text-fg'}`}>
                                  {fmt(eff)}
                                  {opt.lead_time_days != null && <span className="ml-1 text-[9px] text-faint">{opt.lead_time_days}d</span>}
                                  {inherited && <span className="ml-1 text-[8px]">sin validar</span>}
                                </span>
                              </button>
                            </td>
                          );
                        })}
                        {/* 4.f — elegido: proveedor + P.U. + total; tipografía
                            DISTINTA de las opciones (peso, no color verde). */}
                        <td className={`px-2 py-1 border-l-2 border-line-2 ${overCot ? 'bg-neg-soft' : 'bg-accent-soft'} ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                          {r.selOpt ? (
                            <div className="leading-tight">
                              <div className="truncate text-[11px] font-semibold text-fg" title={r.selOpt.supplier_name_snapshot ?? ''}>
                                {r.selOpt.supplier_name_snapshot ?? '—'}
                              </div>
                              <div className="tabular-nums text-[10px] text-fg">
                                {fmt(r.selEffNet)} <span className="text-[9px] text-muted">unit.</span>
                                <span className="mx-1 text-faint">·</span>
                                <span className="font-medium">{fmt(r.totalChosen)}</span> <span className="text-[9px] text-muted">total</span>
                              </div>
                              {r.selOpt.currency === 'USD' && (
                                <div className="text-[8px] tabular-nums text-faint">({usdTag(netUsdUnit(r.selOpt))})</div>
                              )}
                              {r.selOpt.alt_brand && (
                                <div className="text-[8px] text-warn" title={r.brand_locked ? `Reemplaza la marca exigida (${r.brand})` : 'Marca de reemplazo'}>
                                  Marca: {r.selOpt.alt_brand}
                                </div>
                              )}
                            </div>
                          ) : (
                            <span className="text-[10px] italic text-faint">sin elegir</span>
                          )}
                        </td>
                        {/* G.5 — Δ % con signo de RESULTADO (ahorro +, sobrecosto −). */}
                        <td className={`px-1.5 py-1 text-right tabular-nums ${resultCls(r.diff)} ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                          {r.selOpt && r.totalQuoted > 0 ? (
                            <HoverTooltip label={`${r.diff < 0 ? 'Mejora' : r.diff > 0 ? 'Sobrecosto' : 'Igual'}: ${resultAmount(r.diff, fmt)} vs referencia actualizada`}>
                              <span className="cursor-help">{r.diff !== 0 ? resultPct(r.diffPct) : '—'}</span>
                            </HoverTooltip>
                          ) : '—'}
                        </td>
                        <td className={`px-1.5 py-1 text-center ${shadowCls} ${live ? '' : 'pointer-events-none'}`}>
                          <div className="flex flex-col items-center gap-0.5">
                            <button
                              type="button"
                              disabled={isPending || lockedFromCase || !r.sel?.selected_option_id}
                              onClick={() => toggleFixed(r)}
                              className={[
                                'grid h-6 w-6 place-items-center rounded-input border transition-theme disabled:opacity-30',
                                isFixed
                                  ? 'border-accent bg-accent-soft text-accent-ink'
                                  : 'border-line-2 bg-surface-2 text-faint hover:text-fg',
                              ].join(' ')}
                              title={isFixed
                                ? 'Fijada — los botones automáticos no la pisan. Click para desfijar.'
                                : r.sel?.selected_option_id
                                  ? 'Fijar esta elección: ningún botón automático la pisa'
                                  : 'Elegí un proveedor antes de fijar'}
                            >
                              <Pin className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                            </button>
                            {isFixed && overCot && (
                              <button
                                type="button"
                                onClick={(e) => {
                                  setReasonDraft(r.sel?.reason ?? '');
                                  setReasonTextDraft(r.sel?.reason_text ?? '');
                                  setReasonPop({ lineId: r.id, anchor: e.currentTarget });
                                }}
                                className="rounded-chip border border-line-2 bg-surface-2 px-1 py-px text-[8px] text-muted transition-theme hover:border-neg hover:text-neg"
                                title={r.sel?.reason ? `Motivo: ${REASON_LABEL[r.sel.reason]}` : 'Registrar un motivo del sobrecosto (opcional)'}
                              >
                                {r.sel?.reason ? '✎ motivo' : '+ motivo'}
                              </button>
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

      {/* Motivo del fijado en sobrecosto (opcional — chip discreto) */}
      {reasonPop && (
        <AnchoredPopover anchorEl={reasonPop.anchor} open onClose={() => setReasonPop(null)} minWidth={240} desiredHeight={190}>
          <div className="space-y-1.5 p-2.5">
            <p className="text-[10px] font-semibold text-fg">Motivo del fijado (opcional)</p>
            <select
              value={reasonDraft}
              onChange={(e) => setReasonDraft(e.target.value)}
              className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg transition-theme focus:outline-none focus:border-accent"
            >
              <option value="">— sin motivo —</option>
              {Object.entries(REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
            </select>
            <input
              type="text"
              value={reasonTextDraft}
              onChange={(e) => setReasonTextDraft(e.target.value)}
              placeholder="Detalle (opcional)"
              className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
            />
            <div className="flex items-center justify-end gap-2">
              <button type="button" onClick={() => setReasonPop(null)} className="text-[10px] text-muted hover:text-fg">Cancelar</button>
              <button
                type="button"
                onClick={saveFixReason}
                className="rounded-btn border border-cta-border bg-cta-bg px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110"
              >
                Guardar
              </button>
            </div>
          </div>
        </AnchoredPopover>
      )}

      {/* E.2 (maqueta C) — FLECHA DE TRASPASO: de lo que se elige arriba sale
          lo que se envía abajo. Separa la mesa de trabajo del resultado. */}
      {!lockedFromCase && (
        <div className="flex flex-col items-center gap-1 pb-1 pt-2 text-faint" aria-hidden>
          <ArrowDown className="h-4 w-4" strokeWidth={2} />
          <span className="text-[9px] uppercase tracking-label">
            {packageRows.length} ítem{packageRows.length !== 1 ? 's' : ''} incluido{packageRows.length !== 1 ? 's' : ''}
          </span>
        </div>
      )}

      {/* B.4 — el ARMADO DEL ENVÍO cierra el paso (al enviar, los tramos salen
          de los pasos 2 y 3 y quedan en «4. Órdenes de compra», en revisión). */}
      {!lockedFromCase && (
        <PackageReviewPanel
          purchaseCase={purchaseCase}
          rows={packageRows}
          liveCoefInfo={liveCoefInfo}
          globalUsdRate={globalUsdRate}
          activeResumed={activeResumed}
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
      return { cat, items, totalAprobado };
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
            <th className="w-8 text-right px-1 py-1 font-semibold">#</th>
            <th className="text-left px-2 py-1 font-semibold">Designación</th>
            <th className="text-right px-1 py-1 font-semibold">Cant.</th>
            <th className="text-left px-1 py-1 font-semibold">Un.</th>
            <th className="text-left px-1 py-1 font-semibold">Proveedor</th>
            <th className="text-left px-1 py-1 font-semibold">Marca</th>
            <th className="text-right px-1 py-1 font-semibold">P.U. neto</th>
            <th className="text-right px-1 py-1 font-semibold">Total</th>
            <th className="text-right px-1 py-1 font-semibold">Plazo</th>
            <th className="text-left px-1 py-1 font-semibold">Origen</th>
          </tr>
        </thead>
        {grouped.map((g) => (
          <tbody key={g.cat}>
            <tr className="bg-inset border-t border-line">
              <td colSpan={10} className="px-3 py-1.5">
                <div className="flex items-baseline justify-between">
                  <span className="text-[11px] font-semibold text-fg">{g.cat}</span>
                  <span className="text-[10px] text-muted tabular-nums">
                    Aprob {fmt(g.totalAprobado)} · {g.items.length} ítem{g.items.length === 1 ? '' : 's'}
                  </span>
                </div>
              </td>
            </tr>
            {g.items.map((a, idx) => {
              const total = (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
              const fmtQty = (q: number) => Number.isInteger(q) ? String(q) : q.toFixed(2);
              const netUsdU = a.currency === 'USD'
                ? (a.unit_price_approved ?? 0) * (1 - (a.discount_pct_approved ?? 0) / 100)
                : null;
              return (
                <tr key={a.id} className="border-t border-line">
                  <td className="px-1 py-1 text-right text-[10px] tabular-nums text-faint">{String(idx + 1).padStart(2, '0')}</td>
                  <td className="px-2 py-1">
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

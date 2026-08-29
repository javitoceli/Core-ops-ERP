'use client';

import { useContext, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Package, Eye, EyeOff } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import { useConfirmModal } from '@/components/ui/useConfirmModal';
import { Stack2Icon } from '@/app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/CompositeTooltip';
import { parseDecimalAr, fmtDecimalInput } from '@/lib/parseDecimalAr';
import type {
  CaseRow, CaseLineOriginRow, SegmentRow, SegmentCompositeShareRow,
} from './types';
import { openSegment, setSegmentQty, setBagAssignment, setCompositeAssignment } from './actions';
import { CaseMutateContext, type RunAction, type CaseMutateApi } from './caseShared';
import { fmtQty, fmtDateAr } from './ordersShared';
import {
  segmentQty, segmentChip, segmentEffectiveSplit, compositeShareReaders,
  type SegmentState, type LineBalance,
} from './segments';
import type { LineRow } from './PricingStage';

// ── PASO 1: SOLICITUD — LA BOLSA ────────────────────────────────────────────
// El listado COMPLETO tal como llegó de Oficina Técnica. SIN precios, SIN
// proveedores. REGLA MAESTRA (punto 1): las cantidades se definen ÚNICAMENTE
// acá — en ningún otro paso se edita una cantidad.
//   · A.1 — REGLA SIN EXCEPCIÓN: en SOLICITUD los compuestos NO SE EXPLOTAN
//     NUNCA. Cada compuesto es UNA línea (ícono Stack2 de OT + tooltip de sus
//     componentes), dentro de la categoría en la que se computó en OT (mig
//     077). Sus componentes existen recién en «2. Carga de precios», y sólo
//     para los compuestos EFECTIVAMENTE ASIGNADOS. Por eso la fila de un ítem
//     muestra únicamente su porción DIRECTA (`directTotal` = qty_total menos
//     el aporte de compuestos) y esa es la única cantidad que puede mover: el
//     aporte del compuesto se asigna en la fila del compuesto y en ningún
//     otro lado. Una línea sin porción directa no aparece acá.
//   · B.4 — estado en CUATRO columnas: CANT. PEDIDA (fija, de OT) · COMPRADO
//     (sólo lo PAGADO en Seguimiento) · EN CURSO (asignado sin pagar; la celda
//     muestra SÓLO la cantidad y dónde está va en tooltip) · SALDO DISP.
//     (pedida − comprado − en curso: lo asignado descuenta saldo desde que se
//     asigna — protección de doble compra).
//   · CONTEO POR PROCEDENCIA: en Solicitud cada cantidad se contabiliza en la
//     fila donde fue pedida. Los tramos de un ítem (columnas Y historial)
//     muestran ÚNICAMENTE su porción directa (suma que cierra contra la
//     cantidad pedida de la fila); lo aportado por un compuesto se cuenta en
//     la fila del compuesto. Carga de precios (fusión por producto) y Resumen
//     (lo efectivamente comprado) siguen mostrando el total del tramo.
//   · Punto 2 — bajar una cantidad a cero NO destruye los precios cargados:
//     el tramo queda durmiente y sus cotizaciones reaparecen como HEREDADAS
//     al re-asignar. A.2 — «Quitar todo» pide una confirmación breve sólo
//     cuando hay cantidades asignadas (el gesto es masivo); sin nada asignado
//     ejecuta directo.

function colGroup() {
  return (
    <colgroup>
      <col style={{ width: 36 }} />
      <col />
      <col style={{ width: 96 }} />
      <col style={{ width: 96 }} />
      <col style={{ width: 96 }} />
      <col style={{ width: 96 }} />
      <col style={{ width: 230 }} />
    </colgroup>
  );
}

const EPS = 1e-9;

// ── Derivación de compuestos y reparto ──────────────────────────────────────

export type CompositeVM = {
  key: string;
  designation: string;
  /** B.3 — categoría en la que el compuesto fue computado en OT (mig 077). */
  category: string;
  /** Unidades pedidas del compuesto (Σ por budget_item). */
  qty: number;
  /** Componentes: línea + cantidad por unidad de compuesto + total aportado. */
  components: { line: LineRow; perUnit: number; totalQty: number }[];
};

export function buildComposites(rows: LineRow[], origins: CaseLineOriginRow[]): CompositeVM[] {
  const lineById = new Map(rows.map((r) => [r.id, r]));
  const byKey = new Map<string, {
    designation: string; category: string; qty: number; qtyByLine: Map<string, number>;
  }>();
  const seenBudget = new Map<string, Set<string>>();
  for (const o of origins) {
    if (o.origin_kind !== 'component') continue;
    const key = o.composite_catalog_item_id ?? o.composite_designation ?? 'compuesto';
    if (!byKey.has(key)) {
      byKey.set(key, {
        designation: o.composite_designation ?? 'Compuesto',
        category: o.composite_category_name ?? '—',
        qty: 0,
        qtyByLine: new Map(),
      });
      seenBudget.set(key, new Set());
    }
    const g = byKey.get(key)!;
    g.qtyByLine.set(o.line_id, (g.qtyByLine.get(o.line_id) ?? 0) + Number(o.qty));
    const bid = o.budget_item_id ?? o.id;
    const seen = seenBudget.get(key)!;
    if (!seen.has(bid)) {
      seen.add(bid);
      g.qty += Number(o.composite_qty ?? 0);
    }
  }
  const out: CompositeVM[] = [];
  for (const [key, g] of byKey) {
    if (g.qty <= EPS) continue;
    const components: CompositeVM['components'] = [];
    for (const [lineId, totalQty] of g.qtyByLine) {
      const line = lineById.get(lineId);
      if (!line) continue;
      components.push({ line, perUnit: totalQty / g.qty, totalQty });
    }
    components.sort((a, b) => b.totalQty - a.totalQty);
    out.push({ key, designation: g.designation, category: g.category, qty: g.qty, components });
  }
  return out.sort((a, b) => a.designation.localeCompare(b.designation));
}

// ── B.4 — estado derivado por fila (comprado / en curso / saldo) ────────────

type EnCursoPart = { qty: number; label: string };

/** Dónde está la cantidad EN CURSO de un tramo en cotización: con al menos un
 *  precio válido cargado ya se compara en Estrategia; si no, falta cotizar. */
function openSegmentPlace(segId: string, segsWithValidOptions: Set<string>): string {
  return segsWithValidOptions.has(segId) ? 'estrategia' : 'carga de precios';
}

// EXCEPCIÓN DECLARADA a MP §5: esto es la LEYENDA DE UBICACIÓN del tooltip de
// la celda EN CURSO (B.4 — "50 uni — orden 03", minúscula, corrida de texto),
// no el chip de estado del tramo. El chip canónico sigue siendo `segmentChip`
// (segments.ts) y se usa intacto en el historial desplegado de esta misma
// tabla; acá sólo se textualiza el paso en el que está la cantidad.
/** Cantidad enviada a aprobación y todavía sin resolver: el número de orden se
 *  asigna recién al aprobarse, así que la ubicación es el paso donde está. */
const AWAITING_APPROVAL = 'esperando aprobación en órdenes';
/** Mig 081 — cantidad RETENIDA por una orden devuelta sin retomar: no está
 *  disponible en ningún otro lado hasta que se retome esa orden. */
const RETURNED_HELD = 'en una orden devuelta — retomala en órdenes para trabajarla';
function orderLabel(orderNumber: number | null): string {
  return orderNumber != null ? `orden ${String(orderNumber).padStart(2, '0')}` : AWAITING_APPROVAL;
}

/** Compacta partes de igual etiqueta (varios tramos en la misma orden, etc.). */
function mergeParts(parts: EnCursoPart[]): EnCursoPart[] {
  const m = new Map<string, number>();
  const order: string[] = [];
  for (const p of parts) {
    if (p.qty <= EPS) continue;
    if (!m.has(p.label)) order.push(p.label);
    m.set(p.label, (m.get(p.label) ?? 0) + p.qty);
  }
  return order.map((label) => ({ label, qty: m.get(label)! }));
}

/** Celda EN CURSO — MINIMALISTA: muestra ÚNICAMENTE la cantidad total ("15 uni"),
 *  destacada con la señal de "en proceso" (punto celeste --info con respiración
 *  lenta, sólo box-shadow — nunca parpadeo). DÓNDE está va en tooltip:
 *  "15 uni — orden 04"; repartida en varias etapas, las lista
 *  ("25 uni — carga de precios · 25 uni — orden 03"). Para un compuesto, el
 *  mismo tooltip agrega el componente más atrasado (`tip`, B.2). */
function EnCursoCell({ parts, unit, tip }: { parts: EnCursoPart[]; unit: string | null; tip?: string }) {
  if (parts.length === 0) return <span className="text-faint">—</span>;
  const total = parts.reduce((s, p) => s + p.qty, 0);
  const u = unit ? ` ${unit}` : '';
  const where = parts.map((p) => `${fmtQty(p.qty)}${u} — ${p.label}`).join(' · ');
  const label = tip ? `${where}\n${tip}` : where;
  return (
    <HoverTooltip label={label} className="max-w-full justify-end">
      <span className="inline-flex items-center gap-1.5 whitespace-nowrap cursor-help">
        <span
          aria-hidden
          className="h-1.5 w-1.5 shrink-0 rounded-full bg-info motion-safe:animate-breathe-novelty"
        />
        <span className="tabular-nums text-info">
          {fmtQty(total)}
          {unit && <span className="ml-1 text-[10px]">{unit}</span>}
        </span>
      </span>
    </HoverTooltip>
  );
}

export function RequestStage(props: {
  rows: LineRow[];
  origins: CaseLineOriginRow[];
  shares: SegmentCompositeShareRow[];
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  /** Tramos que tienen cotizaciones cargadas (para el reflejo optimista de
   *  «cantidad a cero conserva el trabajo»). */
  segsWithOptions: Set<string>;
  /** Tramos con al menos una cotización VÁLIDA (no heredada sin validar):
   *  distingue «en curso — estrategia» de «— carga de precios» (B.4). */
  segsWithValidOptions: Set<string>;
  /** B.3 — cantidad cancelada/devuelta por tramo: vuelve al saldo. */
  segCancelled: Map<string, number>;
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
}) {
  const {
    rows, origins, shares, balByLine, segStates, segOrderNumber, segClosedOn,
    segsWithOptions, segsWithValidOptions, segCancelled, purchaseCase, isPending, onAction,
  } = props;
  const mut = useContext(CaseMutateContext);
  const { confirm, confirmModal } = useConfirmModal();

  const lockedCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';
  // B.5 — filtro para ocultar los ítems completos (dos estados, sin modal).
  const [hideDone, setHideDone] = useState(false);

  const composites = useMemo(() => buildComposites(rows, origins), [rows, origins]);

  const sharesBySegment = useMemo(() => {
    const m = new Map<string, SegmentCompositeShareRow[]>();
    for (const s of shares) {
      if (!m.has(s.segment_id)) m.set(s.segment_id, []);
      m.get(s.segment_id)!.push(s);
    }
    return m;
  }, [shares]);

  const segById = useMemo(() => {
    const m = new Map<string, SegmentRow>();
    for (const bal of balByLine.values()) for (const sg of bal.segments) m.set(sg.id, sg);
    return m;
  }, [balByLine]);
  // Lectores del reparto (fuente única con la tarjeta de avance de CasePanel):
  // Σ del reparto (piso de la cantidad suelta), reparto de un compuesto y el
  // factor B.3 cuando lo cancelado superó la parte suelta.
  const readers = useMemo(
    () => compositeShareReaders(sharesBySegment, segById, (segId) => segCancelled.get(segId) ?? 0),
    [sharesBySegment, segById, segCancelled],
  );
  const shareSumOfSegment = readers.shareSumOf;
  const shareScaleOf = readers.shareScaleOf;

  // Cantidad que cada línea recibe de compuestos (todas las procedencias).
  // B.3 — grupos por categoría: los COMPUESTOS de la categoría + la porción
  // suelta (directa) de cada línea, en la MISMA tabla. Una línea alimentada
  // únicamente por compuestos no aparece como fila — vive dentro del compuesto.
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, { items: LineRow[]; composites: CompositeVM[] }>();
    const ensure = (label: string) => {
      if (!map.has(label)) { order.push(label); map.set(label, { items: [], composites: [] }); }
      return map.get(label)!;
    };
    for (const r of rows) {
      // A.1 — sin porción directa, la línea NO es una fila de la bolsa: toda
      // su cantidad vive dentro del compuesto que la aporta.
      if ((balByLine.get(r.id)?.directTotal ?? 0) <= EPS) continue;
      ensure(r.categoryName).items.push(r);
    }
    for (const c of composites) ensure(c.category).composites.push(c);
    return order.map((label) => ({ label, ...map.get(label)! }));
  }, [rows, balByLine, composites]);

  // ── B.2 — botón GLOBAL de dos estados (con los compuestos incluidos) ─────
  const globalState = useMemo(() => {
    let anyFree = false;
    let anyOpen = false;
    for (const r of rows) {
      const bal = balByLine.get(r.id);
      if (!bal) continue;
      if (bal.directFree > EPS) anyFree = true;
      if (bal.open && segmentQty(bal.open) > EPS) anyOpen = true;
    }
    return { anyFree, anyOpen };
  }, [rows, balByLine]);

  const myShareOf = (c: CompositeVM) => readers.myShareOf(c.key);

  function optimisticAssignAll(items: LineRow[], comps: CompositeVM[]) {
    for (const c of comps) {
      const bal = compositeBalance(c, balByLine, segStates, segOrderNumber, segsWithValidOptions, myShareOf(c), shareScaleOf);
      optimisticCompositeAssign({
        mut, purchaseCase, c, balByLine, segsWithOptions,
        myShare: myShareOf(c), next: Math.max(bal.assigned, bal.maxAssign),
      });
    }
    const patches: SegmentRow[] = [];
    for (const r of items) {
      const bal = balByLine.get(r.id);
      if (!bal || bal.directFree <= EPS) continue;
      if (bal.open) {
        patches.push({ ...bal.open, qty_buy: Number(bal.open.qty_buy) + bal.directFree });
      } else {
        patches.push({ ...tmpSegment(purchaseCase.id, r.id, bal), qty_buy: bal.directFree });
      }
    }
    if (patches.length > 0) mut.upsertSegments(patches);
  }

  function optimisticClearAll(items: LineRow[], comps: CompositeVM[]) {
    for (const c of comps) {
      optimisticCompositeAssign({
        mut, purchaseCase, c, balByLine, segsWithOptions,
        myShare: myShareOf(c), next: 0,
      });
    }
    for (const r of items) {
      const open = balByLine.get(r.id)?.open;
      if (!open) continue;
      // El piso de compuestos de OTRAS categorías se conserva; los de este
      // alcance ya se liberaron arriba.
      const inScope = new Set(comps.map((c) => c.key));
      const floor = (sharesBySegment.get(open.id) ?? [])
        .filter((s) => !inScope.has(s.composite_key))
        .reduce((sum, s) => sum + Number(s.qty), 0);
      if (floor > EPS) {
        mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: floor }]);
      } else if (segsWithOptions.has(open.id)) {
        mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: 0 }]);
      } else {
        mut.removeSegment(open.id);
      }
    }
  }

  /** Cuántos ítems (filas + compuestos) tienen cantidad asignada en el alcance
   *  — el número que informa la confirmación de A.2. */
  function assignedCount(items: LineRow[], comps: CompositeVM[]): number {
    let n = 0;
    for (const r of items) {
      const bal = balByLine.get(r.id);
      if (bal?.open && segmentQty(bal.open) - shareSumOfSegment(bal.open.id) > EPS) n++;
    }
    for (const c of comps) {
      const b = compositeBalance(c, balByLine, segStates, segOrderNumber, segsWithValidOptions, myShareOf(c), shareScaleOf);
      if (b.assigned > EPS) n++;
    }
    return n;
  }

  /** A.2 — quitar en bloque PREGUNTA cuando hay trabajo asignado (el gesto es
   *  masivo y no se ve de un vistazo qué se libera); si no hay nada asignado,
   *  ejecuta directo. Los precios cargados nunca se pierden (tramo durmiente). */
  function runBulk(
    mode: 'all' | 'none',
    items: LineRow[],
    comps: CompositeVM[],
    category?: { name: string | null },
  ) {
    const run = () => onAction(
      () => setBagAssignment(purchaseCase.id, mode, category),
      () => { if (mode === 'all') optimisticAssignAll(items, comps); else optimisticClearAll(items, comps); },
    );
    if (mode === 'all') { run(); return; }
    const n = assignedCount(items, comps);
    if (n === 0) { run(); return; }
    void (async () => {
      const ok = await confirm({
        title: category ? 'Quitar todo de la categoría' : 'Quitar todas las categorías',
        message: `Se van a quitar ${n} ítem${n !== 1 ? 's' : ''} asignado${n !== 1 ? 's' : ''}. ¿Continuar?`,
        confirmLabel: 'Quitar',
      });
      if (ok) run();
    })();
  }

  if (rows.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
        La planilla de esta solicitud no tiene ítems materiales.
      </p>
    );
  }

  const globalAssigns = globalState.anyFree;

  return (
    <div className="space-y-4">
      {confirmModal}
      {/* B.2 / B.5 — barra global: asignación en bloque + filtro de completos */}
      <div className="flex flex-wrap items-center gap-2">
        {!lockedCase && (
          <button
            type="button"
            disabled={isPending || (!globalState.anyFree && !globalState.anyOpen)}
            onClick={() => runBulk(globalAssigns ? 'all' : 'none', rows, composites)}
            className={[
              'rounded-btn border px-3 py-1.5 text-[11px] font-medium transition-theme disabled:opacity-40',
              globalAssigns
                ? 'border-cta-border bg-accent-soft text-accent-ink hover:brightness-110'
                : 'border-line-2 bg-surface-2 text-muted hover:text-neg hover:border-neg',
            ].join(' ')}
            title={globalAssigns
              ? 'Asignar el saldo completo de TODOS los ítems de TODAS las categorías (compuestos incluidos)'
              : 'Quitar la asignación de todas las categorías — las cantidades vuelven al saldo; los precios cargados se conservan'}
          >
            {globalAssigns ? 'Asignar todas las categorías' : 'Quitar todas las categorías'}
          </button>
        )}
        <button
          type="button"
          onClick={() => setHideDone((v) => !v)}
          aria-pressed={hideDone}
          className={[
            'inline-flex items-center gap-1.5 rounded-btn border px-3 py-1.5 text-[11px] font-medium transition-theme',
            hideDone
              ? 'border-line-2 bg-nav-on text-fg'
              : 'border-line-2 bg-surface-2 text-muted hover:text-fg',
          ].join(' ')}
          title={hideDone
            ? 'Mostrando sólo ítems con trabajo pendiente — click para volver a ver todo'
            : 'Ocultar los ítems completos (saldo en cero y todo comprado)'}
        >
          {hideDone
            ? <EyeOff className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            : <Eye className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
          {hideDone ? 'Mostrando pendientes' : 'Ocultar completos'}
        </button>
      </div>

      {grouped.map((g) => (
        <CategoryBag
          key={g.label}
          label={g.label}
          items={g.items}
          composites={g.composites}
          balByLine={balByLine}
          segStates={segStates}
          segOrderNumber={segOrderNumber}
          segClosedOn={segClosedOn}
          shareSumOfSegment={shareSumOfSegment}
          sharesBySegment={sharesBySegment}
          segsWithOptions={segsWithOptions}
          segsWithValidOptions={segsWithValidOptions}
          segCancelled={segCancelled}
          purchaseCase={purchaseCase}
          isPending={isPending}
          lockedCase={lockedCase}
          hideDone={hideDone}
          myShareOf={myShareOf}
          shareScaleOf={shareScaleOf}
          onAssignCategory={(mode, items, comps) => {
            const rawCategory = items[0]?.category_name ?? (g.label === '—' ? null : g.label);
            runBulk(mode, items, comps, { name: rawCategory });
          }}
          onAction={onAction}
        />
      ))}
    </div>
  );
}

// ── Balance derivado de un COMPUESTO (B.4) ──────────────────────────────────
// Exportado: la tarjeta de AVANCE de la cabecera (CasePanel) cuenta los
// compuestos con esta MISMA derivación (fuente única, MP §7).

export function compositeBalance(
  c: CompositeVM,
  balByLine: Map<string, LineBalance>,
  segStates: Map<string, SegmentState>,
  segOrderNumber: Map<string, number | null>,
  segsWithValidOptions: Set<string>,
  myShare: (segId: string | undefined) => number,
  shareScaleOf: (segId: string | undefined) => number,
) {
  // B.1/B.2 — REGLA DE CIERRE: las unidades del compuesto se miden con el
  // MÍNIMO entre componentes (una unidad de compuesto existe sólo si TODOS
  // sus componentes la aportan). Antes se usaba el máximo y un compuesto con
  // un solo componente pagado aparecía a la vez «comprado» y «en curso», con
  // números que no cerraban contra la cantidad pedida.
  //   comprado  = min( pagado_c / perUnit_c )   → TODOS comprados y pagados
  //   en vuelo  = min( total_c / perUnit_c )    → asignado + comprometido
  //   en curso  = en vuelo − comprado
  //   saldo     = pedida − comprado − en curso
  const eff = (segId: string | undefined) => myShare(segId) * shareScaleOf(segId);
  let unitsOpen = Infinity;      // en el tramo en cotización
  let unitsBought = Infinity;    // pagado (B.2: gobierna el mínimo)
  let unitsInFlight = Infinity;  // asignado + comprometido (todo lo no-saldo)
  let unitsCommitted = Infinity; // comprometido (revisión + aprobado + cerrado)
  let addable = Infinity;
  let any = false;
  // B.2 — el componente MÁS ATRASADO en el flujo define la etiqueta.
  let worstRank = Infinity;
  let worstLabel = '';
  let worstCount = 0;
  for (const comp of c.components) {
    if (comp.perUnit <= EPS) continue;
    const bal = balByLine.get(comp.line.id);
    if (!bal) continue;
    any = true;
    const openShare = bal.open ? eff(bal.open.id) : 0;
    let paid = 0;
    let committed = 0;
    let compRank = Infinity;
    let compLabel = '';
    if (openShare > EPS && bal.open) {
      const lbl = openSegmentPlace(bal.open.id, segsWithValidOptions);
      const rank = lbl === 'carga de precios' ? 0 : 1;
      if (rank < compRank) { compRank = rank; compLabel = lbl; }
    }
    for (const sg of bal.segments) {
      const st = segStates.get(sg.id) ?? 'quoting';
      if (st === 'quoting') continue;
      const sh = eff(sg.id);
      if (sh <= EPS) continue;
      committed += sh;
      if (st === 'closed') { paid += sh; continue; }
      const rank = st === 'returned' ? 2 : st === 'review' ? 3 : 4;
      if (rank < compRank) {
        compRank = rank;
        compLabel = st === 'review' ? AWAITING_APPROVAL
          : st === 'returned' ? RETURNED_HELD
          : orderLabel(segOrderNumber.get(sg.id) ?? null);
      }
    }
    unitsOpen = Math.min(unitsOpen, openShare / comp.perUnit);
    unitsBought = Math.min(unitsBought, paid / comp.perUnit);
    unitsInFlight = Math.min(unitsInFlight, (openShare + committed) / comp.perUnit);
    unitsCommitted = Math.min(unitsCommitted, committed / comp.perUnit);
    addable = Math.min(addable, bal.free / comp.perUnit);
    if (compRank < worstRank) { worstRank = compRank; worstLabel = compLabel; worstCount = 1; }
    else if (compRank === worstRank && Number.isFinite(compRank)) worstCount++;
  }
  if (!any || !Number.isFinite(unitsOpen)) unitsOpen = 0;
  if (!any || !Number.isFinite(unitsBought)) unitsBought = 0;
  if (!any || !Number.isFinite(unitsInFlight)) unitsInFlight = 0;
  if (!any || !Number.isFinite(unitsCommitted)) unitsCommitted = 0;
  if (!Number.isFinite(addable)) addable = 0;

  const assigned = unitsOpen;
  const bought = unitsBought;
  /** Unidades comprometidas (misma vara que `LineBalance.committed`): las que
   *  ya descuentan del "X de N ítems completos" de la cabecera. */
  const committedUnits = unitsCommitted;
  const enCursoTotal = Math.max(0, unitsInFlight - bought);
  const saldo = Math.max(0, c.qty - bought - enCursoTotal);
  const maxAssign = Math.min(c.qty - (unitsInFlight - unitsOpen), assigned + addable);
  const complete = c.qty > EPS && saldo <= EPS && enCursoTotal <= EPS;
  const enCurso: EnCursoPart[] = enCursoTotal > EPS
    ? [{ qty: enCursoTotal, label: worstLabel || 'en curso' }]
    : [];
  // B.2 — tooltip: el/los componentes más atrasados en el flujo.
  const enCursoTip = enCursoTotal > EPS && worstLabel
    ? `${worstCount} componente${worstCount !== 1 ? 's' : ''} en ${worstLabel}`
    : undefined;
  return { assigned, bought, committedUnits, maxAssign, enCurso, enCursoTip, enCursoTotal, saldo, complete };
}

// Reflejo optimista de asignar un compuesto (espejo del reparto del server por
// componente). Reusado por la fila del compuesto y los botones en bloque.
function optimisticCompositeAssign(args: {
  mut: CaseMutateApi;
  purchaseCase: CaseRow;
  c: CompositeVM;
  balByLine: Map<string, LineBalance>;
  segsWithOptions: Set<string>;
  myShare: (segId: string | undefined) => number;
  next: number;
}) {
  const { mut, purchaseCase, c, balByLine, segsWithOptions, myShare, next } = args;
  for (const comp of c.components) {
    if (comp.perUnit <= EPS) continue;
    const bal = balByLine.get(comp.line.id);
    if (!bal) continue;
    const targetShare = next * comp.perUnit;
    const open = bal.open;
    const curShare = myShare(open?.id);
    const delta = targetShare - curShare;
    if (Math.abs(delta) < EPS) continue;
    if (open) {
      const newTotal = Math.max(0, segmentQty(open) + delta);
      if (newTotal <= EPS && !segsWithOptions.has(open.id)) {
        mut.removeSegment(open.id);
        continue;
      }
      const newStock = Math.min(Number(open.qty_stock), newTotal);
      mut.upsertSegments([{ ...open, qty_stock: newStock, qty_buy: newTotal - newStock }]);
      if (targetShare <= EPS) {
        mut.removeShares((s) => s.segment_id === open.id && s.composite_key === c.key);
      } else {
        mut.upsertShares([{
          id: `tmp-sh-${open.id}-${c.key}`, case_id: purchaseCase.id,
          segment_id: open.id, composite_key: c.key,
          composite_catalog_item_id: null, composite_designation: c.designation,
          qty: targetShare,
        }]);
      }
    } else if (delta > EPS) {
      const tmp = tmpSegment(purchaseCase.id, comp.line.id, bal);
      mut.upsertSegments([{ ...tmp, qty_buy: delta }]);
      mut.upsertShares([{
        id: `tmp-sh-${tmp.id}-${c.key}`, case_id: purchaseCase.id,
        segment_id: tmp.id, composite_key: c.key,
        composite_catalog_item_id: null, composite_designation: c.designation,
        qty: targetShare,
      }]);
    }
  }
}

// ── Grupo por categoría: compuestos + porción suelta, una sola tabla ────────

function CategoryBag(props: {
  label: string;
  items: LineRow[];
  composites: CompositeVM[];
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  shareSumOfSegment: (segId: string | undefined) => number;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  segsWithOptions: Set<string>;
  segsWithValidOptions: Set<string>;
  /** B.3 — cancelado/devuelto por tramo. */
  segCancelled: Map<string, number>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  hideDone: boolean;
  myShareOf: (c: CompositeVM) => (segId: string | undefined) => number;
  shareScaleOf: (segId: string | undefined) => number;
  onAssignCategory: (mode: 'all' | 'none', items: LineRow[], comps: CompositeVM[]) => void;
  onAction: RunAction;
}) {
  const {
    label, items, composites, balByLine, segStates, segOrderNumber, segClosedOn,
    shareSumOfSegment, sharesBySegment, segsWithOptions,
    segsWithValidOptions, segCancelled, purchaseCase, isPending, lockedCase, hideDone,
    myShareOf, shareScaleOf, onAssignCategory, onAction,
  } = props;

  const compBals = composites.map((c) =>
    compositeBalance(c, balByLine, segStates, segOrderNumber, segsWithValidOptions, myShareOf(c), shareScaleOf));
  const anyFree = items.some((r) => (balByLine.get(r.id)?.directFree ?? 0) > EPS)
    || compBals.some((b) => b.maxAssign - b.assigned > EPS);
  const anyOpen = items.some((r) => {
    const bal = balByLine.get(r.id);
    if (!bal?.open) return false;
    return segmentQty(bal.open) - shareSumOfSegment(bal.open.id) > EPS;
  }) || compBals.some((b) => b.assigned > EPS);

  const totalCount = composites.length + items.length;
  const assigns = anyFree;

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-2 bg-inset border-b border-line">
        <h3 className="min-w-0 flex-1 truncate text-ui-base font-semibold text-fg">{label}</h3>
        <span className="shrink-0 text-ui-sm text-muted tabular-nums">
          {totalCount} ítem{totalCount !== 1 ? 's' : ''}
        </span>
        {!lockedCase && (
          <button
            type="button"
            disabled={isPending || (!anyFree && !anyOpen)}
            onClick={() => onAssignCategory(assigns ? 'all' : 'none', items, composites)}
            className={[
              'rounded-chip border px-2 py-0.5 text-ui-label font-medium transition-theme disabled:opacity-40',
              assigns
                ? 'border-cta-border bg-accent-soft text-accent-ink hover:brightness-110'
                : 'border-line-2 bg-surface-2 text-muted hover:text-neg hover:border-neg',
            ].join(' ')}
            title={assigns
              ? 'Asignar el saldo completo de cada ítem de la categoría (compuestos incluidos)'
              : 'Quitar la asignación de la categoría — las cantidades vuelven al saldo; los precios cargados se conservan'}
          >
            {assigns ? 'Asignar todo' : 'Quitar todo'}
          </button>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-[11px] border-collapse min-w-[880px]">
          {colGroup()}
          <thead>
            <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
              <th className="text-right px-2 py-1.5 font-semibold">#</th>
              <th className="text-left px-2 py-1.5 font-semibold">Designación</th>
              <th className="text-right px-2 py-1.5 font-semibold" title="Cantidad pedida por Oficina Técnica (fija)">Cant. pedida</th>
              <th className="text-right px-2 py-1.5 font-semibold" title="Cantidad efectivamente PAGADA (se registra en Seguimiento de pedidos)">Comprado</th>
              <th className="text-right px-2 py-1.5 font-semibold" title="Cantidad asignada que todavía no se pagó. Dónde está: al pasar el cursor">En curso</th>
              <th className="text-right px-2 py-1.5 font-semibold" title="Pedida − comprado − en curso. Lo asignado descuenta saldo desde que se asigna">Saldo disp.</th>
              <th className="text-left px-2 py-1.5 font-semibold border-l border-line bg-accent-soft text-accent-ink">Asignar ahora</th>
            </tr>
          </thead>
          <tbody>
            {composites.map((c, i) => (
              <CompositeRow
                key={c.key}
                index={i}
                composite={c}
                balByLine={balByLine}
                segStates={segStates}
                segOrderNumber={segOrderNumber}
                segsWithValidOptions={segsWithValidOptions}
                myShare={myShareOf(c)}
                shareScaleOf={shareScaleOf}
                segsWithOptions={segsWithOptions}
                purchaseCase={purchaseCase}
                isPending={isPending}
                lockedCase={lockedCase}
                hideDone={hideDone}
                onAction={onAction}
              />
            ))}
            {items.map((line, i) => {
              const bal = balByLine.get(line.id);
              if (!bal) return null;
              return (
                <BagRow
                  key={line.id}
                  index={composites.length + i}
                  line={line}
                  bal={bal}
                  segStates={segStates}
                  segOrderNumber={segOrderNumber}
                  segClosedOn={segClosedOn}
                  shareSumOfSegment={shareSumOfSegment}
                  sharesBySegment={sharesBySegment}
                  segsWithOptions={segsWithOptions}
                  segsWithValidOptions={segsWithValidOptions}
                  segCancelled={segCancelled}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
                  hideDone={hideDone}
                  onAction={onAction}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Fila de COMPUESTO dentro de su categoría (B.3) ──────────────────────────

function CompositeRow(props: {
  index: number;
  composite: CompositeVM;
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segsWithValidOptions: Set<string>;
  myShare: (segId: string | undefined) => number;
  shareScaleOf: (segId: string | undefined) => number;
  segsWithOptions: Set<string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  hideDone: boolean;
  onAction: RunAction;
}) {
  const {
    index, composite: c, balByLine, segStates, segOrderNumber, segsWithValidOptions,
    myShare, shareScaleOf, segsWithOptions, purchaseCase, isPending, lockedCase, hideDone, onAction,
  } = props;
  const mut = useContext(CaseMutateContext);
  const [draft, setDraft] = useState<string | null>(null);

  const bal = compositeBalance(c, balByLine, segStates, segOrderNumber, segsWithValidOptions, myShare, shareScaleOf);
  if (hideDone && bal.complete) return null;

  function commit(raw: string) {
    setDraft(null);
    if (raw.trim() === '' && bal.assigned <= EPS) return;
    const value = parseDecimalAr(raw.trim() || '0');
    if (!Number.isFinite(value) || value < 0) return;
    const next = Math.min(value, Math.max(0, bal.maxAssign));
    if (Math.abs(next - bal.assigned) < EPS) return;
    onAction(
      () => setCompositeAssignment({ caseId: purchaseCase.id, compositeKey: c.key, qty: next }),
      () => optimisticCompositeAssign({
        mut, purchaseCase, c, balByLine, segsWithOptions, myShare, next,
      }),
    );
  }

  const tooltip = c.components
    .map((comp) => `${fmtQty(comp.perUnit)}${comp.line.unit_symbol ? ` ${comp.line.unit_symbol}` : ''} × ${comp.line.designation}`)
    .join('\n');

  return (
    <tr className={`group border-t border-line hover:bg-row-hover ${bal.complete ? 'opacity-45' : ''}`}>
      <td className="px-2 py-1.5 text-right text-[10px] tabular-nums text-faint">
        {String(index + 1).padStart(2, '0')}
      </td>
      <td className="px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          {/* B.3 — MISMO ícono de compuesto que OT (Stack2, las tres capas). */}
          <Stack2Icon className="h-3.5 w-3.5 shrink-0 text-info" />
          <HoverTooltip label={`Componentes por unidad:\n${tooltip}`}>
            <span className="min-w-0 cursor-help truncate font-medium text-fg underline decoration-dotted decoration-[color:var(--line-2)] underline-offset-2">
              {c.designation}
            </span>
          </HoverTooltip>
          <span className="shrink-0 text-[9px] text-faint tabular-nums">
            {c.components.length} comp.
          </span>
        </div>
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
        {fmtQty(c.qty)}
        <span className="ml-1 text-[10px] text-muted">u</span>
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
        {bal.bought > EPS
          ? <span className="text-fg">{fmtQty(bal.bought)}</span>
          : <span className="text-faint">—</span>}
      </td>
      <td className="px-2 py-1.5 text-right">
        <EnCursoCell parts={bal.enCurso} unit="u" tip={bal.enCursoTip} />
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
        {bal.saldo > EPS ? (
          <span className="font-medium text-fg">{fmtQty(bal.saldo)}</span>
        ) : (
          <span className="text-[10px] text-faint">{bal.enCursoTotal > EPS ? 'todo asignado' : 'completo'}</span>
        )}
      </td>
      <td className="px-2 py-1.5 border-l border-line">
        {lockedCase ? (
          bal.assigned > EPS
            ? <span className="tabular-nums text-muted">{fmtQty(bal.assigned)} u</span>
            : <span className="text-faint">—</span>
        ) : (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="decimal"
              disabled={isPending && bal.assigned <= EPS}
              value={draft ?? (bal.assigned > EPS ? fmtDecimalInput(bal.assigned) : '')}
              placeholder="0"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={(e) => { if (draft != null) commit(e.target.value); else setDraft(null); }}
              title={`Unidades del compuesto a comprar ahora (máximo ${fmtQty(Math.max(0, bal.maxAssign))}). 0 libera lo aportado sin perder precios cargados.`}
              className="w-20 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
            />
            <span className="text-[10px] text-muted">u</span>
            <span className="ml-auto text-right text-[9px] text-faint">
              {bal.assigned > EPS ? 'repartido a componentes' : ''}
            </span>
          </div>
        )}
      </td>
    </tr>
  );
}

// Tramo optimista para el alta desde la bolsa (el server responde el real y
// reloadCase reconcilia; la herencia T4 también la copia el server).
function tmpSegment(caseId: string, lineId: string, bal: LineBalance): SegmentRow {
  return {
    id: `tmp-seg-${lineId}-${(bal.segments.at(-1)?.seq ?? 0) + 1}`,
    case_id: caseId, line_id: lineId,
    seq: (bal.segments.at(-1)?.seq ?? 0) + 1,
    qty_stock: 0, qty_buy: bal.directFree,
    index_code: null, index_mode: null, index_coefficient: null,
    index_base_month: null, index_applied_month: null,
    index_base_value: null, index_applied_value: null,
    index_sealed_at: null, stock_unit_value_ars: null,
    stock_reserved_at: null, stock_delivered_at: null, stock_reserve_note: null,
    quoted_at: null, created_at: new Date().toISOString(),
  };
}

// ── Fila de la bolsa (porción suelta de la línea) ───────────────────────────

function BagRow(props: {
  index: number;
  line: LineRow;
  bal: LineBalance;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  shareSumOfSegment: (segId: string | undefined) => number;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  segsWithOptions: Set<string>;
  segsWithValidOptions: Set<string>;
  /** B.3 — cancelado/devuelto por tramo (no cuenta como comprado). */
  segCancelled: Map<string, number>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  hideDone: boolean;
  onAction: RunAction;
}) {
  const {
    index, line, bal, segStates, segOrderNumber, segClosedOn,
    shareSumOfSegment, segsWithOptions, segsWithValidOptions, segCancelled,
    purchaseCase, isPending, lockedCase, hideDone, onAction,
  } = props;
  const [historyOpen, setHistoryOpen] = useState(false);

  // Conteo por procedencia: un tramo resuelto alimentado 100 % por compuestos
  // no es un tramo de ESTA fila (misma vara que las columnas de abajo).
  const resolved = bal.segments.filter((s) =>
    (segStates.get(s.id) ?? 'quoting') !== 'quoting'
    && segmentQty(s) - shareSumOfSegment(s.id) > EPS);

  // B.4 — estado de la porción SUELTA de la línea (lo repartido por compuestos
  // se muestra en la fila del compuesto). B.3 — la parte suelta EFECTIVA
  // descuenta lo cancelado/devuelto: ese material no está y vuelve al saldo.
  const sueltoOf = (s: SegmentRow) =>
    segmentEffectiveSplit(s, shareSumOfSegment(s.id), segCancelled.get(s.id) ?? 0).loose;
  let bought = 0;
  const parts: EnCursoPart[] = [];
  for (const s of resolved) {
    const st = segStates.get(s.id);
    const q = sueltoOf(s);
    if (q <= EPS) continue;
    if (st === 'closed') bought += q;
    else if (st === 'approved') parts.push({ qty: q, label: orderLabel(segOrderNumber.get(s.id) ?? null) });
    else if (st === 'returned') parts.push({ qty: q, label: RETURNED_HELD });
    else parts.push({ qty: q, label: AWAITING_APPROVAL });
  }
  const open = bal.open;
  if (open) {
    const q = sueltoOf(open);
    if (q > EPS) parts.push({ qty: q, label: openSegmentPlace(open.id, segsWithValidOptions) });
  }
  const enCurso = mergeParts(parts);
  const enCursoTotal = enCurso.reduce((s, p) => s + p.qty, 0);

  const unit = line.unit_symbol;
  // A.1 — la CANT. PEDIDA de la fila es la porción DIRECTA del ítem (fuente
  // única: `lineBalance`); lo que aportan los compuestos se pide en su fila.
  const directQty = bal.directTotal;
  const saldo = Math.max(0, directQty - bought - enCursoTotal);
  const complete = directQty > EPS && saldo <= EPS && enCursoTotal <= EPS;
  if (hideDone && complete) return null;

  return (
    <>
      <tr className={`group border-t border-line hover:bg-row-hover ${complete ? 'opacity-45' : ''}`}>
        <td className="px-2 py-1.5 text-right text-[10px] tabular-nums text-faint">
          {String(index + 1).padStart(2, '0')}
        </td>
        <td className="px-2 py-1.5">
          <div className="flex min-w-0 items-center gap-1">
            {resolved.length > 0 ? (
              <button
                type="button"
                onClick={() => setHistoryOpen((v) => !v)}
                aria-expanded={historyOpen}
                title={historyOpen ? 'Ocultar tramos resueltos' : `Ver los ${resolved.length} tramo${resolved.length !== 1 ? 's' : ''} resuelto${resolved.length !== 1 ? 's' : ''}`}
                className="shrink-0 rounded p-0.5 text-muted hover:bg-raise hover:text-fg transition-theme"
              >
                {historyOpen
                  ? <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                  : <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
              </button>
            ) : (
              <span className="w-[18px] shrink-0" aria-hidden />
            )}
            <span className="min-w-0 truncate font-medium text-fg" title={line.designation}>
              {line.designation}
            </span>
          </div>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
          {fmtQty(directQty)}
          {unit && <span className="ml-1 text-[10px] text-muted">{unit}</span>}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
          {bought > EPS
            ? <span className="text-fg">{fmtQty(bought)}</span>
            : <span className="text-faint">—</span>}
        </td>
        <td className="px-2 py-1.5 text-right">
          <EnCursoCell parts={enCurso} unit={unit} />
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
          {saldo > EPS ? (
            <span className="font-medium text-fg">
              {fmtQty(saldo)}
              {unit && <span className="ml-1 text-[10px] font-normal text-muted">{unit}</span>}
            </span>
          ) : (
            <span className="text-[10px] text-faint">{enCursoTotal > EPS ? 'todo asignado' : 'completo'}</span>
          )}
        </td>
        <td className="px-2 py-1.5 border-l border-line">
          <AssignCell
            line={line}
            bal={bal}
            open={open}
            shareFloor={shareSumOfSegment(open?.id)}
            segsWithOptions={segsWithOptions}
            purchaseCase={purchaseCase}
            isPending={isPending}
            lockedCase={lockedCase}
            onAction={onAction}
          />
        </td>
      </tr>

      {/* B.6 — historial SUBORDINADO como BLOQUE DE CONTRASTE: fondo bg-inset
          (más oscuro que la fila, más claro que el fondo de la app) que se lee
          contenido DENTRO del ítem — sin línea divisoria entre las filas del
          bloque. Indentación conservada. 12.c — estado corto; el detalle
          (fecha de pago) va en tooltip. */}
      {historyOpen && resolved.map((s) => {
        const st = segStates.get(s.id) ?? 'quoting';
        const chip = segmentChip(st, segOrderNumber.get(s.id) ?? null);
        const closedOn = segClosedOn.get(s.id);
        const chipTitle = closedOn ? `Pagado el ${fmtDateAr(closedOn)}` : undefined;
        // Conteo por procedencia: el tramo muestra SÓLO su porción DIRECTA
        // (total − reparto de compuestos); el stock se atribuye a la parte
        // directa hasta agotarla. Lo cancelado/devuelto se anota aparte (ya
        // volvió al saldo por `segmentEffectiveSplit`).
        const directQtyOfSeg = Math.max(0, segmentQty(s) - shareSumOfSegment(s.id));
        const stockOfSeg = Math.min(Number(s.qty_stock), directQtyOfSeg);
        const cancelledOfSeg = Math.min(segCancelled.get(s.id) ?? 0, directQtyOfSeg);
        return (
          <tr key={s.id} className="bg-inset">
            <td className="py-1" aria-hidden />
            <td className="py-1 pl-10 pr-2 text-[10px] text-muted">
              Tramo {s.seq}
              <span className="ml-2 text-[9px] text-faint tabular-nums">
                creado {fmtDateAr(s.created_at)}
              </span>
            </td>
            <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted whitespace-nowrap">
              {fmtQty(directQtyOfSeg)}{unit ? ` ${unit}` : ''}
              {stockOfSeg > EPS && (
                <span className="ml-1 text-[9px] text-faint">({fmtQty(stockOfSeg)} stock)</span>
              )}
              {cancelledOfSeg > EPS && (
                <span className="ml-1 text-[9px] text-warn" title="Cantidad cancelada o devuelta en Seguimiento: volvió al saldo disponible">
                  ({fmtQty(cancelledOfSeg)} cancelado/devuelto)
                </span>
              )}
            </td>
            <td colSpan={3} className="px-2 py-1" />
            <td className="px-2 py-1 border-l border-line">
              <span
                className={`text-[9px] rounded px-1.5 py-0.5 border w-fit font-medium ${chip.cls} ${chipTitle ? 'cursor-help' : ''}`}
                title={chipTitle}
              >
                {chip.label}
              </span>
            </td>
          </tr>
        );
      })}
    </>
  );
}

// ── Celda de asignación — el ÚNICO gesto de la bolsa ────────────────────────
// Gobierna la cantidad SUELTA del tramo (por encima del piso repartido por
// compuestos) + toggle "usar stock". Punto 2: 0 no destruye precios — el
// tramo duerme y sus cotizaciones reaparecen como heredadas al re-asignar.

function AssignCell(props: {
  line: LineRow;
  bal: LineBalance;
  open: SegmentRow | null;
  /** Piso del tramo: lo repartido por compuestos (no se toca desde acá). */
  shareFloor: number;
  segsWithOptions: Set<string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const { line, bal, open, shareFloor, segsWithOptions, purchaseCase, isPending, lockedCase, onAction } = props;
  const mut = useContext(CaseMutateContext);
  const [draft, setDraft] = useState<string | null>(null);
  const [stockDraft, setStockDraft] = useState<string | null>(null);
  const [stockOn, setStockOn] = useState<boolean | null>(null);

  const stock = open ? Number(open.qty_stock) : 0;
  const total = open ? segmentQty(open) : 0;
  const direct = Math.max(0, total - shareFloor);
  // A.1 — el techo de la celda es la porción DIRECTA libre (el aporte de
  // compuestos no se toca desde acá).
  const max = direct + bal.directFree;
  const usingStock = stockOn ?? stock > EPS;

  function applySegmentTotal(nextTotal: number, nextStock: number) {
    if (open) {
      if (nextTotal <= EPS) {
        onAction(
          () => setSegmentQty({ segmentId: open.id, qtyStock: 0, qtyBuy: 0 }),
          () => {
            if (segsWithOptions.has(open.id)) {
              mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: 0 }]);
            } else {
              mut.removeSegment(open.id);
            }
          },
        );
        setStockOn(null);
        return;
      }
      const st = Math.min(nextStock, nextTotal);
      onAction(
        () => setSegmentQty({ segmentId: open.id, qtyStock: st, qtyBuy: nextTotal - st }),
        () => mut.upsertSegments([{ ...open, qty_stock: st, qty_buy: nextTotal - st }]),
      );
    } else if (nextTotal > EPS) {
      onAction(
        () => openSegment({ caseId: purchaseCase.id, lineId: line.id, qtyBuy: nextTotal }),
        () => mut.upsertSegments([{
          ...tmpSegment(purchaseCase.id, line.id, bal),
          qty_buy: nextTotal,
        }]),
      );
    }
  }

  function commitTotal(raw: string) {
    setDraft(null);
    const value = parseDecimalAr(raw.trim() || '0');
    if (!Number.isFinite(value) || value < 0) return;
    const nextDirect = Math.min(value, max);
    if (Math.abs(nextDirect - direct) < EPS) return;
    applySegmentTotal(shareFloor + nextDirect, Math.min(stock, shareFloor + nextDirect));
  }

  function commitStock(raw: string) {
    setStockDraft(null);
    if (!open) return;
    const value = parseDecimalAr(raw.trim() || '0');
    if (!Number.isFinite(value) || value < 0) return;
    const nextStock = Math.min(value, total);
    if (Math.abs(nextStock - stock) < EPS) return;
    onAction(
      () => setSegmentQty({ segmentId: open.id, qtyStock: nextStock, qtyBuy: total - nextStock }),
      () => mut.upsertSegments([{ ...open, qty_stock: nextStock, qty_buy: total - nextStock }]),
    );
  }

  function toggleStock(next: boolean) {
    setStockOn(next);
    if (!next && open && stock > EPS) {
      // Apagar el toggle limpia la declaración: todo el tramo vuelve a compra.
      onAction(
        () => setSegmentQty({ segmentId: open.id, qtyStock: 0, qtyBuy: total }),
        () => mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: total }]),
      );
    }
  }

  if (lockedCase) {
    return direct > EPS
      ? <span className="tabular-nums text-muted">{fmtQty(direct)}{line.unit_symbol ? ` ${line.unit_symbol}` : ''}</span>
      : <span className="text-faint">—</span>;
  }

  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode="decimal"
          disabled={isPending && !open}
          value={draft ?? (direct > EPS ? fmtDecimalInput(direct) : '')}
          placeholder="0"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => { if (draft != null) commitTotal(e.target.value); else setDraft(null); }}
          title={`Cantidad a comprar ahora (máximo ${fmtQty(max)}). 0 quita el ítem sin perder los precios cargados.`}
          className="w-20 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
        />
        {line.unit_symbol && <span className="text-[10px] text-muted">{line.unit_symbol}</span>}
        {open && total > EPS && (
          <span className="ml-auto shrink-0">
            <Switch
              checked={usingStock}
              disabled={isPending}
              onChange={toggleStock}
              label="usar stock"
              title="Declarar que parte de esta cantidad sale de stock (no sale de caja; es parte del tramo)"
            />
          </span>
        )}
      </div>
      {open && total > EPS && usingStock && (
        <div className="flex items-center justify-end gap-1 text-[9px] text-muted">
          <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
          <input
            type="text"
            inputMode="decimal"
            autoFocus={stock <= EPS}
            value={stockDraft ?? (stock > EPS ? fmtDecimalInput(stock) : '')}
            placeholder="0"
            onChange={(e) => setStockDraft(e.target.value)}
            onBlur={(e) => { if (stockDraft != null) commitStock(e.target.value); else setStockDraft(null); }}
            title={`Parte de la cantidad asignada que sale de stock (máximo ${fmtQty(total)}). El resto (${fmtQty(total - stock)}) se compra.`}
            className="w-14 rounded-input border border-line-2 bg-inset px-1 py-px text-right text-[10px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
          />
          <span>de stock</span>
        </div>
      )}
      {open && total > EPS && (
        <div className="text-right text-[9px] text-faint tabular-nums">
          {Number(open.qty_buy) > EPS
            ? `${fmtQty(Number(open.qty_buy))} a comprar${stock > EPS ? ` · ${fmtQty(stock)} stock` : ''}${shareFloor > EPS ? ` · ${fmtQty(shareFloor)} de compuestos` : ''} — incluido`
            : 'todo stock — búsqueda de referencia'}
        </div>
      )}
    </div>
  );
}

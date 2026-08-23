'use client';

import { useContext, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Package, Boxes } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import { parseDecimalAr, fmtDecimalInput } from '@/lib/parseDecimalAr';
import type { CaseRow, CaseLineOriginRow, SegmentRow, SegmentCompositeShareRow } from './types';
import { openSegment, setSegmentQty, setCategoryAssignment, setCompositeAssignment } from './actions';
import { CaseMutateContext, type RunAction } from './caseShared';
import { fmtQty, fmtDateAr } from './ordersShared';
import { segmentQty, segmentChip, type SegmentState, type LineBalance } from './segments';
import type { LineRow } from './PricingStage';

// ── PASO 1: SOLICITUD — LA BOLSA ────────────────────────────────────────────
// El listado COMPLETO tal como llegó de Oficina Técnica. SIN precios, SIN
// proveedores. REGLA MAESTRA (punto 1): las cantidades se definen ÚNICAMENTE
// acá — en ningún otro paso se edita una cantidad.
//   · Los COMPUESTOS llegan ARMADOS, como una sola línea con su ícono; la
//     cantidad se asigna sobre el compuesto entero y se reparte a sus
//     componentes (que recién aparecen, fusionados por producto, en
//     «2. Carga de precios»). Tooltip con los componentes y sus cantidades.
//   · Los ítems sueltos se agrupan por categoría, numerados dentro de ella.
//   · Punto 2 — bajar una cantidad a cero NO destruye los precios cargados:
//     el tramo queda durmiente y sus cotizaciones reaparecen como HEREDADAS
//     al re-asignar. «Quitar todo» opera igual, sin confirmación.

function colGroup() {
  return (
    <colgroup>
      <col style={{ width: 36 }} />
      <col />
      <col style={{ width: 110 }} />
      <col style={{ width: 170 }} />
      <col style={{ width: 120 }} />
      <col style={{ width: 230 }} />
    </colgroup>
  );
}

const EPS = 1e-9;

// ── Derivación de compuestos y reparto ──────────────────────────────────────

type CompositeVM = {
  key: string;
  designation: string;
  /** Unidades pedidas del compuesto (Σ por budget_item). */
  qty: number;
  /** Componentes: línea + cantidad por unidad de compuesto + total aportado. */
  components: { line: LineRow; perUnit: number; totalQty: number }[];
};

function buildComposites(rows: LineRow[], origins: CaseLineOriginRow[]): CompositeVM[] {
  const lineById = new Map(rows.map((r) => [r.id, r]));
  const byKey = new Map<string, { designation: string; qty: number; qtyByLine: Map<string, number> }>();
  const seenBudget = new Map<string, Set<string>>();
  for (const o of origins) {
    if (o.origin_kind !== 'component') continue;
    const key = o.composite_catalog_item_id ?? o.composite_designation ?? 'compuesto';
    if (!byKey.has(key)) {
      byKey.set(key, { designation: o.composite_designation ?? 'Compuesto', qty: 0, qtyByLine: new Map() });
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
    out.push({ key, designation: g.designation, qty: g.qty, components });
  }
  return out.sort((a, b) => a.designation.localeCompare(b.designation));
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
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
}) {
  const {
    rows, origins, shares, balByLine, segStates, segOrderNumber, segClosedOn,
    segsWithOptions, purchaseCase, isPending, onAction,
  } = props;

  const lockedCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';

  const composites = useMemo(() => buildComposites(rows, origins), [rows, origins]);

  const sharesBySegment = useMemo(() => {
    const m = new Map<string, SegmentCompositeShareRow[]>();
    for (const s of shares) {
      if (!m.has(s.segment_id)) m.set(s.segment_id, []);
      m.get(s.segment_id)!.push(s);
    }
    return m;
  }, [shares]);

  /** Σ del reparto por compuesto de un tramo (piso de la cantidad suelta). */
  const shareSumOfSegment = (segId: string | undefined): number => {
    if (!segId) return 0;
    return (sharesBySegment.get(segId) ?? []).reduce((s, x) => s + Number(x.qty), 0);
  };

  // Cantidad que cada línea recibe de compuestos (todas las procedencias).
  const compositeQtyByLine = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of origins) {
      if (o.origin_kind !== 'component') continue;
      m.set(o.line_id, (m.get(o.line_id) ?? 0) + Number(o.qty));
    }
    return m;
  }, [origins]);

  // Grupos por categoría: SOLO la porción suelta (directa) de cada línea. Una
  // línea alimentada únicamente por compuestos no aparece acá — vive dentro
  // del compuesto armado.
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, LineRow[]>();
    for (const r of rows) {
      const directQty = Number(r.qty_total) - (compositeQtyByLine.get(r.id) ?? 0);
      if (directQty <= EPS) continue;
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((label) => ({ label, items: map.get(label)! }));
  }, [rows, compositeQtyByLine]);

  if (rows.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
        La planilla de esta solicitud no tiene ítems materiales.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {composites.length > 0 && (
        <CompositesBag
          composites={composites}
          balByLine={balByLine}
          segStates={segStates}
          sharesBySegment={sharesBySegment}
          segsWithOptions={segsWithOptions}
          purchaseCase={purchaseCase}
          isPending={isPending}
          lockedCase={lockedCase}
          onAction={onAction}
        />
      )}

      {grouped.map((g) => (
        <CategoryBag
          key={g.label}
          label={g.label}
          items={g.items}
          balByLine={balByLine}
          segStates={segStates}
          segOrderNumber={segOrderNumber}
          segClosedOn={segClosedOn}
          compositeQtyByLine={compositeQtyByLine}
          shareSumOfSegment={shareSumOfSegment}
          sharesBySegment={sharesBySegment}
          segsWithOptions={segsWithOptions}
          purchaseCase={purchaseCase}
          isPending={isPending}
          lockedCase={lockedCase}
          onAction={onAction}
        />
      ))}
    </div>
  );
}

// ── Compuestos armados — una línea por compuesto ────────────────────────────

function CompositesBag(props: {
  composites: CompositeVM[];
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  segsWithOptions: Set<string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const {
    composites, balByLine, segStates, sharesBySegment, segsWithOptions,
    purchaseCase, isPending, lockedCase, onAction,
  } = props;

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-2 bg-inset border-b border-line">
        <Boxes className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
        <h3 className="min-w-0 flex-1 truncate text-ui-base font-semibold text-fg">Compuestos armados</h3>
        <span className="shrink-0 text-ui-sm text-muted tabular-nums">
          {composites.length} compuesto{composites.length !== 1 ? 's' : ''}
        </span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-[11px] border-collapse min-w-[860px]">
          {colGroup()}
          <thead>
            <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
              <th className="text-right px-2 py-1.5 font-semibold">#</th>
              <th className="text-left px-2 py-1.5 font-semibold">Compuesto</th>
              <th className="text-right px-2 py-1.5 font-semibold">Cant. pedida</th>
              <th className="text-right px-2 py-1.5 font-semibold">Comprado / en curso</th>
              <th className="text-right px-2 py-1.5 font-semibold">Saldo disp.</th>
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
                sharesBySegment={sharesBySegment}
                segsWithOptions={segsWithOptions}
                purchaseCase={purchaseCase}
                isPending={isPending}
                lockedCase={lockedCase}
                onAction={onAction}
              />
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

function CompositeRow(props: {
  index: number;
  composite: CompositeVM;
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  segsWithOptions: Set<string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const {
    index, composite: c, balByLine, segStates, sharesBySegment, segsWithOptions,
    purchaseCase, isPending, lockedCase, onAction,
  } = props;
  const mut = useContext(CaseMutateContext);
  const [draft, setDraft] = useState<string | null>(null);

  const myShare = (segId: string | undefined): number => {
    if (!segId) return 0;
    return Number((sharesBySegment.get(segId) ?? []).find((s) => s.composite_key === c.key)?.qty ?? 0);
  };

  // Asignación ACTUAL del compuesto (unidades en el paquete): share del tramo
  // en cotización / cantidad por unidad — consistente por construcción; se
  // toma el máximo por robustez numérica.
  let assigned = 0;
  // Comprometido (comprado / en curso): shares de tramos sellados.
  let committed = 0;
  // Tope de asignación adicional que permiten los saldos de los componentes.
  let addable = Infinity;
  for (const comp of c.components) {
    if (comp.perUnit <= EPS) continue;
    const bal = balByLine.get(comp.line.id);
    if (!bal) continue;
    const openShare = myShare(bal.open?.id);
    assigned = Math.max(assigned, openShare / comp.perUnit);
    let committedShare = 0;
    for (const s of bal.segments) {
      const st = segStates.get(s.id) ?? 'quoting';
      if (st !== 'quoting') committedShare += myShare(s.id);
    }
    committed = Math.max(committed, committedShare / comp.perUnit);
    addable = Math.min(addable, bal.free / comp.perUnit);
  }
  if (!Number.isFinite(addable)) addable = 0;
  const max = Math.min(c.qty - committed, assigned + addable);
  const saldo = Math.max(0, max - assigned);

  function commit(raw: string) {
    setDraft(null);
    if (raw.trim() === '' && assigned <= EPS) return;
    const value = parseDecimalAr(raw.trim() || '0');
    if (!Number.isFinite(value) || value < 0) return;
    const next = Math.min(value, Math.max(0, max));
    if (Math.abs(next - assigned) < EPS) return;
    onAction(() => setCompositeAssignment({ caseId: purchaseCase.id, compositeKey: c.key, qty: next }), () => {
      // Reflejo optimista: espejo del reparto del server por componente.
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
    });
  }

  const tooltip = c.components
    .map((comp) => `${fmtQty(comp.perUnit)}${comp.line.unit_symbol ? ` ${comp.line.unit_symbol}` : ''} × ${comp.line.designation}`)
    .join('\n');

  return (
    <tr className="group border-t border-line hover:bg-row-hover">
      <td className="px-2 py-1.5 text-right text-[10px] tabular-nums text-faint">
        {String(index + 1).padStart(2, '0')}
      </td>
      <td className="px-2 py-1.5">
        <div className="flex min-w-0 items-center gap-1.5">
          <Boxes className="h-3.5 w-3.5 shrink-0 text-muted" strokeWidth={2} aria-hidden />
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
        {committed > EPS
          ? <span className="text-fg">{fmtQty(committed)}</span>
          : <span className="text-faint">—</span>}
      </td>
      <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
        {saldo > EPS ? (
          <span className="font-medium text-fg">{fmtQty(saldo)}</span>
        ) : (
          <span className="text-[10px] text-faint">{assigned > EPS ? 'todo asignado' : 'completo'}</span>
        )}
      </td>
      <td className="px-2 py-1.5 border-l border-line">
        {lockedCase ? (
          assigned > EPS
            ? <span className="tabular-nums text-muted">{fmtQty(assigned)} u</span>
            : <span className="text-faint">—</span>
        ) : (
          <div className="flex items-center gap-1.5">
            <input
              type="text"
              inputMode="decimal"
              disabled={isPending && assigned <= EPS}
              value={draft ?? (assigned > EPS ? fmtDecimalInput(assigned) : '')}
              placeholder="0"
              onChange={(e) => setDraft(e.target.value)}
              onBlur={(e) => { if (draft != null) commit(e.target.value); else setDraft(null); }}
              title={`Unidades del compuesto a comprar ahora (máximo ${fmtQty(Math.max(0, max))}). 0 libera lo aportado sin perder precios cargados.`}
              className="w-20 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
            />
            <span className="text-[10px] text-muted">u</span>
            <span className="ml-auto text-right text-[9px] text-faint">
              {assigned > EPS ? 'repartido a componentes' : ''}
            </span>
          </div>
        )}
      </td>
    </tr>
  );
}

// ── Grupo por categoría (porción suelta) ────────────────────────────────────

function CategoryBag(props: {
  label: string;
  items: LineRow[];
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  compositeQtyByLine: Map<string, number>;
  shareSumOfSegment: (segId: string | undefined) => number;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  segsWithOptions: Set<string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const {
    label, items, balByLine, segStates, segOrderNumber, segClosedOn,
    compositeQtyByLine, shareSumOfSegment, sharesBySegment, segsWithOptions,
    purchaseCase, isPending, lockedCase, onAction,
  } = props;
  const mut = useContext(CaseMutateContext);

  const rawCategory = items[0]?.category_name ?? null;
  const anyFree = items.some((r) => (balByLine.get(r.id)?.free ?? 0) > EPS);
  const anyOpen = items.some((r) => {
    const bal = balByLine.get(r.id);
    if (!bal?.open) return false;
    // Hay algo suelto asignado que quitar (por encima del piso de compuestos).
    return segmentQty(bal.open) - shareSumOfSegment(bal.open.id) > EPS;
  });

  // Punto 2 — «Quitar todo» libera las cantidades SUELTAS sin destruir
  // precios (los tramos duermen); sin confirmación porque no se pierde nada.
  function assignAll() {
    onAction(() => setCategoryAssignment(purchaseCase.id, rawCategory, 'all'), () => {
      const patches: SegmentRow[] = [];
      for (const r of items) {
        const bal = balByLine.get(r.id);
        if (!bal || bal.free <= EPS) continue;
        if (bal.open) {
          patches.push({ ...bal.open, qty_buy: Number(bal.open.qty_buy) + bal.free });
        } else {
          patches.push(tmpSegment(purchaseCase.id, r.id, bal));
        }
      }
      if (patches.length > 0) mut.upsertSegments(patches);
    });
  }
  function clearAll() {
    onAction(() => setCategoryAssignment(purchaseCase.id, rawCategory, 'none'), () => {
      for (const r of items) {
        const open = balByLine.get(r.id)?.open;
        if (!open) continue;
        const floor = shareSumOfSegment(open.id);
        if (floor > EPS) {
          mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: floor }]);
        } else if (segsWithOptions.has(open.id)) {
          mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: 0 }]);
        } else {
          mut.removeSegment(open.id);
        }
      }
    });
  }

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-center gap-3 px-4 py-2 bg-inset border-b border-line">
        <h3 className="min-w-0 flex-1 truncate text-ui-base font-semibold text-fg">{label}</h3>
        <span className="shrink-0 text-ui-sm text-muted tabular-nums">
          {items.length} ítem{items.length !== 1 ? 's' : ''}
        </span>
        {!lockedCase && (
          <div className="flex shrink-0 items-center gap-1.5">
            <button
              type="button"
              disabled={isPending || !anyFree}
              onClick={assignAll}
              className="rounded-chip border border-cta-border bg-accent-soft px-2 py-0.5 text-ui-label font-medium text-accent-ink transition-theme hover:brightness-110 disabled:opacity-40"
              title="Asignar el saldo completo de cada ítem de la categoría al paquete en armado"
            >
              Agregar todo
            </button>
            <button
              type="button"
              disabled={isPending || !anyOpen}
              onClick={clearAll}
              className="rounded-chip border border-line-2 bg-surface-2 px-2 py-0.5 text-ui-label font-medium text-muted transition-theme hover:text-neg hover:border-neg disabled:opacity-40"
              title="Quitar la asignación suelta de la categoría — las cantidades vuelven al saldo; los precios cargados se conservan"
            >
              Quitar todo
            </button>
          </div>
        )}
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-[11px] border-collapse min-w-[860px]">
          {colGroup()}
          <thead>
            <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
              <th className="text-right px-2 py-1.5 font-semibold">#</th>
              <th className="text-left px-2 py-1.5 font-semibold">Designación</th>
              <th className="text-right px-2 py-1.5 font-semibold">Cant. pedida</th>
              <th className="text-right px-2 py-1.5 font-semibold">Comprado / en curso</th>
              <th className="text-right px-2 py-1.5 font-semibold">Saldo disp.</th>
              <th className="text-left px-2 py-1.5 font-semibold border-l border-line bg-accent-soft text-accent-ink">Asignar ahora</th>
            </tr>
          </thead>
          <tbody>
            {items.map((line, i) => {
              const bal = balByLine.get(line.id);
              if (!bal) return null;
              return (
                <BagRow
                  key={line.id}
                  index={i}
                  line={line}
                  bal={bal}
                  segStates={segStates}
                  segOrderNumber={segOrderNumber}
                  segClosedOn={segClosedOn}
                  compositeQty={compositeQtyByLine.get(line.id) ?? 0}
                  shareSumOfSegment={shareSumOfSegment}
                  sharesBySegment={sharesBySegment}
                  segsWithOptions={segsWithOptions}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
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

// Tramo optimista para el alta desde la bolsa (el server responde el real y
// reloadCase reconcilia; la herencia T4 también la copia el server).
function tmpSegment(caseId: string, lineId: string, bal: LineBalance): SegmentRow {
  return {
    id: `tmp-seg-${lineId}-${(bal.segments.at(-1)?.seq ?? 0) + 1}`,
    case_id: caseId, line_id: lineId,
    seq: (bal.segments.at(-1)?.seq ?? 0) + 1,
    qty_stock: 0, qty_buy: bal.free,
    index_code: null, index_mode: null, index_coefficient: null,
    index_base_month: null, index_applied_month: null,
    index_base_value: null, index_applied_value: null,
    index_sealed_at: null, stock_unit_value_ars: null,
    stock_reserved_at: null, stock_delivered_at: null,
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
  /** Cantidad de la línea aportada por compuestos (se asigna en su grupo). */
  compositeQty: number;
  shareSumOfSegment: (segId: string | undefined) => number;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  segsWithOptions: Set<string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const {
    index, line, bal, segStates, segOrderNumber, segClosedOn, compositeQty,
    shareSumOfSegment, segsWithOptions,
    purchaseCase, isPending, lockedCase, onAction,
  } = props;
  const [historyOpen, setHistoryOpen] = useState(false);

  const resolved = bal.segments.filter((s) => (segStates.get(s.id) ?? 'quoting') !== 'quoting');
  // Comprado = tramos en órdenes aprobadas o pagadas; en curso = en revisión.
  let bought = 0; let inFlight = 0;
  for (const s of resolved) {
    const st = segStates.get(s.id);
    if (st === 'review') inFlight += segmentQty(s);
    else bought += segmentQty(s);
  }

  const open = bal.open;
  const unit = line.unit_symbol;
  const directQty = Math.max(0, Number(line.qty_total) - compositeQty);

  return (
    <>
      <tr className="group border-t border-line hover:bg-row-hover">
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
            {compositeQty > EPS && (
              <span
                title={`Además recibe ${fmtQty(compositeQty)}${unit ? ` ${unit}` : ''} desde compuestos armados — esa parte se asigna en el grupo «Compuestos armados»`}
                className="shrink-0 cursor-help text-[8px] rounded px-1 py-0.5 bg-raise text-muted border border-transparent"
              >
                + comp.
              </span>
            )}
          </div>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
          {fmtQty(directQty)}
          {unit && <span className="ml-1 text-[10px] text-muted">{unit}</span>}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
          {bought <= EPS && inFlight <= EPS ? (
            <span className="text-faint">—</span>
          ) : (
            <>
              {bought > EPS && <span className="text-fg">{fmtQty(bought)} comprado</span>}
              {bought > EPS && inFlight > EPS && <span className="text-faint"> · </span>}
              {inFlight > EPS && <span className="text-info">{fmtQty(inFlight)} en curso</span>}
            </>
          )}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
          {bal.free > EPS ? (
            <span className="font-medium text-fg">
              {fmtQty(bal.free)}
              {unit && <span className="ml-1 text-[10px] font-normal text-muted">{unit}</span>}
            </span>
          ) : (
            <span className="text-[10px] text-faint">{bal.open ? 'todo asignado' : 'completo'}</span>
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

      {/* 12.a — historial SUBORDINADO: contenido interno del ítem, no filas
          hermanas. Indentación fuerte, tipografía más liviana, divisor tenue y
          guía vertical de continuidad. 12.c — estado corto; el detalle (fecha
          de pago) va en tooltip. */}
      {historyOpen && resolved.map((s) => {
        const st = segStates.get(s.id) ?? 'quoting';
        const chip = segmentChip(st, segOrderNumber.get(s.id) ?? null);
        const closedOn = segClosedOn.get(s.id);
        const chipTitle = closedOn ? `Pagado el ${fmtDateAr(closedOn)}` : undefined;
        return (
          <tr key={s.id} className="border-t border-line/40 bg-inset/40">
            <td className="py-1" aria-hidden />
            <td className="py-1 pl-10 pr-2 text-[10px] text-muted">
              <span className="mr-2 inline-block h-3 w-px translate-y-0.5 bg-line-2 align-middle" aria-hidden />
              Tramo {s.seq}
              <span className="ml-2 text-[9px] text-faint tabular-nums">
                creado {fmtDateAr(s.created_at)}
              </span>
            </td>
            <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted whitespace-nowrap">
              {fmtQty(segmentQty(s))}{unit ? ` ${unit}` : ''}
              {Number(s.qty_stock) > EPS && (
                <span className="ml-1 text-[9px] text-faint">({fmtQty(Number(s.qty_stock))} stock)</span>
              )}
            </td>
            <td colSpan={2} className="px-2 py-1" />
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
  const max = direct + bal.free;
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
          title={`Cantidad a comprar ahora (máximo ${fmtQty(max)}). 0 quita el ítem del paquete sin perder los precios cargados.`}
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
            ? `${fmtQty(Number(open.qty_buy))} a comprar${stock > EPS ? ` · ${fmtQty(stock)} stock` : ''}${shareFloor > EPS ? ` · ${fmtQty(shareFloor)} de compuestos` : ''} — en el paquete`
            : 'todo stock — búsqueda de referencia'}
        </div>
      )}
      {open && total <= EPS && segsWithOptions.has(open.id) && (
        <div className="text-right text-[9px] text-faint">
          sin cantidad — precios guardados, reaparecen al asignar
        </div>
      )}
    </div>
  );
}

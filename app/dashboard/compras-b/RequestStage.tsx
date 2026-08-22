'use client';

import { useContext, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight, Package } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import { parseDecimalAr } from '@/lib/parseDecimalAr';
import type { CaseRow, SegmentRow } from './types';
import { openSegment, setSegmentQty, deleteSegment, setCategoryAssignment } from './actions';
import { CaseMutateContext, type RunAction } from './caseShared';
import { fmtQty, fmtDateAr } from './ordersShared';
import { segmentQty, segmentChip, type SegmentState, type LineBalance } from './segments';
import type { LineRow } from './PricingStage';

// ── PASO 1: SOLICITUD — LA BOLSA (reestructura B.2) ─────────────────────────
// El listado COMPLETO tal como llegó de Oficina Técnica, agrupado por
// categoría: designación, cantidad pedida, saldo disponible, unidad. SIN
// precios, SIN proveedores, SIN referencia indexada — la planilla de trabajo
// es el paso 2. Única interacción: ASIGNAR la cantidad a comprar ahora (el
// tramo). Asignar > 0 mete el ítem al paquete en armado (aparece en Carga de
// precios) sin botón de confirmación; el toggle "usar stock" declara qué parte
// de esa cantidad sale de stock (el stock es parte del tramo — regla T5).
// El saldo disponible descuenta lo asignado a tramos vivos y sellados; el
// historial de tramos resueltos se despliega SUBORDINADO bajo cada ítem
// (la radiografía completa vive en el Resumen).

function colGroup() {
  return (
    <colgroup>
      <col />
      <col style={{ width: 110 }} />
      <col style={{ width: 170 }} />
      <col style={{ width: 120 }} />
      <col style={{ width: 230 }} />
    </colgroup>
  );
}

export function RequestStage(props: {
  rows: LineRow[];
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
}) {
  const {
    rows, balByLine, segStates, segOrderNumber, segClosedOn,
    purchaseCase, isPending, onAction,
  } = props;

  const lockedCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';

  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, LineRow[]>();
    for (const r of rows) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((label) => ({ label, items: map.get(label)! }));
  }, [rows]);

  const totals = useMemo(() => {
    let withFree = 0; let inPackage = 0;
    for (const r of rows) {
      const bal = balByLine.get(r.id);
      if (!bal) continue;
      if (bal.free > 1e-9) withFree++;
      if (bal.open) inPackage++;
    }
    return { withFree, inPackage };
  }, [rows, balByLine]);

  if (rows.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
        La planilla de esta solicitud no tiene ítems materiales.
      </p>
    );
  }

  return (
    <div className="space-y-4">
      {/* Estado de la bolsa — sin montos: acá se decide cantidad, no precio */}
      <div className="rounded-lg border border-line bg-surface-2 px-4 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5">
        <span className="text-ui-sm text-muted">
          La bolsa: <strong className="tabular-nums text-fg">{rows.length}</strong> ítem{rows.length !== 1 ? 's' : ''} pedido{rows.length !== 1 ? 's' : ''} por Oficina Técnica
        </span>
        <span className="text-ui-sm text-muted tabular-nums">
          {totals.inPackage} en el paquete en armado
        </span>
        <span className={`text-ui-sm tabular-nums ${totals.withFree > 0 ? 'text-muted' : 'text-accent-ink'}`}>
          {totals.withFree > 0 ? `${totals.withFree} con saldo disponible` : 'todo el saldo asignado'}
        </span>
        <span className="ml-auto text-ui-label text-faint">
          Asignar cantidad crea el tramo y lo manda a «2. Carga de precios» — sin confirmación.
        </span>
      </div>

      {grouped.map((g) => (
        <CategoryBag
          key={g.label}
          label={g.label}
          items={g.items}
          balByLine={balByLine}
          segStates={segStates}
          segOrderNumber={segOrderNumber}
          segClosedOn={segClosedOn}
          purchaseCase={purchaseCase}
          isPending={isPending}
          lockedCase={lockedCase}
          onAction={onAction}
        />
      ))}
    </div>
  );
}

// ── Grupo por categoría ─────────────────────────────────────────────────────

function CategoryBag(props: {
  label: string;
  items: LineRow[];
  balByLine: Map<string, LineBalance>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const {
    label, items, balByLine, segStates, segOrderNumber, segClosedOn,
    purchaseCase, isPending, lockedCase, onAction,
  } = props;
  const mut = useContext(CaseMutateContext);

  const rawCategory = items[0]?.category_name ?? null;
  const anyFree = items.some((r) => (balByLine.get(r.id)?.free ?? 0) > 1e-9);
  const anyOpen = items.some((r) => !!balByLine.get(r.id)?.open);

  // B.2 — atajos por categoría (los únicos): asignar todo el saldo / quitar todo.
  function assignAll() {
    onAction(() => setCategoryAssignment(purchaseCase.id, rawCategory, 'all'), () => {
      const patches: SegmentRow[] = [];
      for (const r of items) {
        const bal = balByLine.get(r.id);
        if (!bal || bal.free <= 1e-9) continue;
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
        if (open) mut.removeSegment(open.id);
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
              title="Quitar la asignación de toda la categoría — las cantidades vuelven al saldo (las cotizaciones de esos tramos se pierden)"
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
              <th className="text-left px-2 py-1.5 font-semibold">Designación</th>
              <th className="text-right px-2 py-1.5 font-semibold">Cant. pedida</th>
              <th className="text-right px-2 py-1.5 font-semibold">Comprado / en curso</th>
              <th className="text-right px-2 py-1.5 font-semibold">Saldo disp.</th>
              <th className="text-left px-2 py-1.5 font-semibold border-l border-line bg-accent-soft text-accent-ink">Asignar ahora</th>
            </tr>
          </thead>
          <tbody>
            {items.map((line) => {
              const bal = balByLine.get(line.id);
              if (!bal) return null;
              return (
                <BagRow
                  key={line.id}
                  line={line}
                  bal={bal}
                  segStates={segStates}
                  segOrderNumber={segOrderNumber}
                  segClosedOn={segClosedOn}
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

// ── Fila de la bolsa ────────────────────────────────────────────────────────

function BagRow(props: {
  line: LineRow;
  bal: LineBalance;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const {
    line, bal, segStates, segOrderNumber, segClosedOn,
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

  return (
    <>
      <tr className="group border-t border-line hover:bg-row-hover">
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
            {line.is_component && (
              <span
                title="Cantidad consolidada: incluye componentes de compuestos"
                className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-raise text-muted border border-transparent cursor-help"
              >
                comp.
              </span>
            )}
          </div>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
          {fmtQty(bal.qtyTotal)}
          {unit && <span className="ml-1 text-[10px] text-muted">{unit}</span>}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
          {bought <= 1e-9 && inFlight <= 1e-9 ? (
            <span className="text-faint">—</span>
          ) : (
            <>
              {bought > 1e-9 && <span className="text-fg">{fmtQty(bought)} comprado</span>}
              {bought > 1e-9 && inFlight > 1e-9 && <span className="text-faint"> · </span>}
              {inFlight > 1e-9 && <span className="text-info">{fmtQty(inFlight)} en curso</span>}
            </>
          )}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums whitespace-nowrap">
          {bal.free > 1e-9 ? (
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
            purchaseCase={purchaseCase}
            isPending={isPending}
            lockedCase={lockedCase}
            onAction={onAction}
          />
        </td>
      </tr>

      {/* Historial SUBORDINADO al ítem: tramos resueltos, colapsados por
          defecto — indentación + tipografía menor (contenido interno, no filas
          hermanas). La radiografía completa vive en «6. Resumen». */}
      {historyOpen && resolved.map((s) => {
        const st = segStates.get(s.id) ?? 'quoting';
        const chip = segmentChip(st, segOrderNumber.get(s.id) ?? null);
        const closedOn = segClosedOn.get(s.id);
        return (
          <tr key={s.id} className="border-t border-line/50 bg-inset/40">
            <td className="py-1 pl-10 pr-2 text-[10px] text-muted">
              Tramo {s.seq}
              <span className="ml-2 text-[9px] text-faint tabular-nums">
                creado {fmtDateAr(s.created_at)}
              </span>
            </td>
            <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted whitespace-nowrap">
              {fmtQty(segmentQty(s))}{unit ? ` ${unit}` : ''}
              {Number(s.qty_stock) > 1e-9 && (
                <span className="ml-1 text-[9px] text-faint">({fmtQty(Number(s.qty_stock))} stock)</span>
              )}
            </td>
            <td colSpan={2} className="px-2 py-1 text-right">
              {closedOn && (
                <span className="text-[9px] text-faint tabular-nums">
                  pagado {fmtDateAr(closedOn)}
                </span>
              )}
            </td>
            <td className="px-2 py-1 border-l border-line">
              <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit font-medium ${chip.cls}`}>{chip.label}</span>
            </td>
          </tr>
        );
      })}
    </>
  );
}

// ── Celda de asignación — el ÚNICO gesto de la bolsa ────────────────────────
// Cantidad total del tramo (crear / editar / quitar fluye solo, sin botón) +
// toggle "usar stock" que abre la casilla de cuánto sale de stock (T5: el
// stock es parte del tramo; a comprar = asignado − stock).

function AssignCell(props: {
  line: LineRow;
  bal: LineBalance;
  open: SegmentRow | null;
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
}) {
  const { line, bal, open, purchaseCase, isPending, lockedCase, onAction } = props;
  const mut = useContext(CaseMutateContext);
  const [draft, setDraft] = useState<string | null>(null);
  const [stockDraft, setStockDraft] = useState<string | null>(null);
  const [stockOn, setStockOn] = useState<boolean | null>(null);

  const stock = open ? Number(open.qty_stock) : 0;
  const total = open ? segmentQty(open) : 0;
  const max = total + bal.free;
  const usingStock = stockOn ?? stock > 1e-9;

  function commitTotal(raw: string) {
    setDraft(null);
    const value = parseDecimalAr(raw.trim() || '0');
    if (!Number.isFinite(value) || value < 0) return;
    const next = Math.min(value, max);
    if (Math.abs(next - total) < 1e-9) return;
    if (next <= 1e-9) {
      if (!open) return;
      onAction(() => deleteSegment(open.id), () => mut.removeSegment(open.id));
      setStockOn(null);
      return;
    }
    if (open) {
      const nextStock = Math.min(stock, next);
      onAction(
        () => setSegmentQty({ segmentId: open.id, qtyStock: nextStock, qtyBuy: next - nextStock }),
        () => mut.upsertSegments([{ ...open, qty_stock: nextStock, qty_buy: next - nextStock }]),
      );
    } else {
      onAction(
        () => openSegment({ caseId: purchaseCase.id, lineId: line.id, qtyBuy: next }),
        () => mut.upsertSegments([{
          ...tmpSegment(purchaseCase.id, line.id, bal),
          qty_buy: next,
        }]),
      );
    }
  }

  function commitStock(raw: string) {
    setStockDraft(null);
    if (!open) return;
    const value = parseDecimalAr(raw.trim() || '0');
    if (!Number.isFinite(value) || value < 0) return;
    const nextStock = Math.min(value, total);
    if (Math.abs(nextStock - stock) < 1e-9) return;
    onAction(
      () => setSegmentQty({ segmentId: open.id, qtyStock: nextStock, qtyBuy: total - nextStock }),
      () => mut.upsertSegments([{ ...open, qty_stock: nextStock, qty_buy: total - nextStock }]),
    );
  }

  function toggleStock(next: boolean) {
    setStockOn(next);
    if (!next && open && stock > 1e-9) {
      // Apagar el toggle limpia la declaración: todo el tramo vuelve a compra.
      onAction(
        () => setSegmentQty({ segmentId: open.id, qtyStock: 0, qtyBuy: total }),
        () => mut.upsertSegments([{ ...open, qty_stock: 0, qty_buy: total }]),
      );
    }
  }

  if (lockedCase) {
    return total > 1e-9
      ? <span className="tabular-nums text-muted">{fmtQty(total)}{line.unit_symbol ? ` ${line.unit_symbol}` : ''}</span>
      : <span className="text-faint">—</span>;
  }

  return (
    <div className="space-y-0.5">
      <div className="flex items-center gap-1.5">
        <input
          type="text"
          inputMode="decimal"
          disabled={isPending && !open}
          value={draft ?? (total > 1e-9 ? fmtQty(total) : '')}
          placeholder="0"
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commitTotal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          title={`Cantidad a comprar ahora (máximo ${fmtQty(max)}). 0 quita el ítem del paquete.`}
          className="w-20 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
        />
        {line.unit_symbol && <span className="text-[10px] text-muted">{line.unit_symbol}</span>}
        {open && (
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
      {open && usingStock && (
        <div className="flex items-center justify-end gap-1 text-[9px] text-muted">
          <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
          <input
            type="text"
            inputMode="decimal"
            autoFocus={stock <= 1e-9}
            value={stockDraft ?? (stock > 1e-9 ? fmtQty(stock) : '')}
            placeholder="0"
            onChange={(e) => setStockDraft(e.target.value)}
            onBlur={(e) => commitStock(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            title={`Parte de la cantidad asignada que sale de stock (máximo ${fmtQty(total)}). El resto (${fmtQty(total - stock)}) se compra.`}
            className="w-14 rounded-input border border-line-2 bg-inset px-1 py-px text-right text-[10px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
          />
          <span>de stock</span>
        </div>
      )}
      {open && (
        <div className="text-right text-[9px] text-faint tabular-nums">
          {Number(open.qty_buy) > 1e-9
            ? `${fmtQty(Number(open.qty_buy))} a comprar${stock > 1e-9 ? ` · ${fmtQty(stock)} stock` : ''} — en el paquete`
            : 'todo stock — búsqueda de referencia'}
        </div>
      )}
    </div>
  );
}

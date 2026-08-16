'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import type {
  CaseRow, SupplierLite, CaseLineRow, CaseLineOriginRow, QuoteOptionRow, SelectionRow,
  LineMessageRow,
} from './types';
import { applyAutoRule, applyEquilibrioRule } from './actions';
import { fmt, type RunAction, type LineLock } from './caseShared';
import { LineRows, type EditingCell } from './ItemGridRow';
import type { SegmentState, LineBalance } from './segments';
import type { SegmentPaidDeviation } from './ordersShared';

// ── ETAPA 1: CARGA DE PRECIOS ───────────────────────────────────────────────
// Planilla congelada del caso con DOS vistas sobre el mismo dato:
//   · Por categoría (default) — la vista de trabajo: acá se cargan precios.
//   · Por compuesto — SOLO LECTURA: trazabilidad de origen (qué compuestos
//     vinieron y qué aporta cada uno), sin carga a nivel compuesto.
// "Por proveedor" salió de esta pestaña: reaparece donde tiene sentido
// (estrategia con selecciones; planilla de compras de la Tanda 2).
// La brecha referencia-cubierta vs sin-precio se muestra arriba (no se maquilla).

// `refUnitIndexed` = referencia congelada × coeficiente vigente del ítem; es la
// que gobierna la comparación. `subtotal` deriva de ella (T2/T3).
export type LineRow = CaseLineRow & {
  categoryName: string;
  subtotal: number;
  refUnitIndexed: number | null;
};

type ViewKey = 'categoria' | 'compuesto';

// Anchos de columna COMPARTIDOS por TODAS las tablas de categoría: colgroup
// idéntico + table-fixed → la alineación vertical entre globos es imposible de
// romper por construcción (patrón OT · PriceRequestPanel). Designación =
// flexible (col sin width). OJO: <colgroup> sólo admite <col> como hijos —
// sin espacios ni comentarios (hydration error de React).
function colGroup() {
  return (
    <colgroup>
      <col />
      <col style={{ width: 76 }} />
      <col style={{ width: 100 }} />
      <col style={{ width: 148 }} />
      <col style={{ width: 158 }} />
      <col style={{ width: 158 }} />
      <col style={{ width: 158 }} />
      <col style={{ width: 168 }} />
      <col style={{ width: 104 }} />
    </colgroup>
  );
}

export function PricingStage(props: {
  rows: LineRow[];
  origins: CaseLineOriginRow[];
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  /** Cotizaciones y selección cuelgan del TRAMO (mig 069). */
  optsBySegment: Map<string, QuoteOptionRow[]>;
  selBySegment: Map<string, SelectionRow>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  /** T7 — desvío de pago por tramo pagado (información en la fila). */
  segPaidDev: Map<string, SegmentPaidDeviation>;
  balByLine: Map<string, LineBalance>;
  /** Coeficiente vigente de la solicitud (los tramos ya cotizados usan el suyo). */
  liveCoef: number;
  /** Línea sin nada en cotización: 'review' / 'order' (atenuada, no editable). */
  lineLocks: Map<string, LineLock>;
  isPending: boolean;
  onAction: RunAction;
  criticalPending: LineRow[];
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
  lineMessages: LineMessageRow[];
  /** C3 — switches tildados en Estrategia: la re-aplicación de la estrategia
   *  activa tras guardar un precio respeta el mismo scope. */
  strategyScopeIds: string[];
}) {
  const {
    rows, origins, purchaseCase, suppliers, optsBySegment, selBySegment,
    segStates, segOrderNumber, segClosedOn, segPaidDev, balByLine, liveCoef, lineLocks,
    isPending, onAction, criticalPending, activeStrategy, caseId, globalUsdRate,
    globalUsdMode, equilibrioThreshold, lineMessages, strategyScopeIds,
  } = props;

  const [view, setView] = useState<ViewKey>('categoria');
  // C2 — trabajar sólo sobre lo vivo: oculta las líneas ya incluidas en
  // órdenes (desactivable para consultarlas).
  const [hideOrdered, setHideOrdered] = useState(false);

  // Hilo por línea (Tanda 3): mensajes agrupados por line_id.
  const msgsByLine = useMemo(() => {
    const m = new Map<string, LineMessageRow[]>();
    for (const msg of lineMessages) {
      if (!m.has(msg.line_id)) m.set(msg.line_id, []);
      m.get(msg.line_id)!.push(msg);
    }
    return m;
  }, [lineMessages]);

  const covered = rows.filter((r) => r.ref_unit_price_ars != null);
  const sinPrecio = rows.filter((r) => r.ref_unit_price_ars == null);
  const coveredTotal = covered.reduce((s, r) => s + r.subtotal, 0);
  const hasComposites = useMemo(
    () => origins.some((o) => o.origin_kind === 'component'),
    [origins],
  );

  const orderedCount = useMemo(
    () => rows.reduce((n, r) => n + (lineLocks.has(r.id) ? 1 : 0), 0),
    [rows, lineLocks],
  );

  // Grupos por categoría (rows ya viene ordenado por impacto económico).
  // C2 — con el filtro activo, las líneas en órdenes no se listan.
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, LineRow[]>();
    for (const r of rows) {
      if (hideOrdered && lineLocks.has(r.id)) continue;
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((label) => ({ label, items: map.get(label)! }));
  }, [rows, hideOrdered, lineLocks]);

  return (
    <div className="space-y-4">
      {/* Brecha de referencia — visible siempre (no se maquilla) */}
      <div className="rounded-lg border border-line bg-surface-2 px-4 py-2.5 flex flex-wrap items-center gap-x-5 gap-y-1.5">
        <span className="text-ui-sm text-muted">
          Referencia cubierta:{' '}
          <strong className="tabular-nums text-fg">{fmt(coveredTotal)}</strong>
          <span className="tabular-nums text-faint"> · {covered.length} de {rows.length} ítems</span>
        </span>
        {sinPrecio.length > 0 ? (
          <span className="inline-flex items-center gap-1.5 rounded-chip border border-warn bg-warn-soft px-2 py-0.5 text-ui-sm font-medium text-warn tabular-nums">
            {sinPrecio.length} ítem{sinPrecio.length !== 1 ? 's' : ''} sin precio — no aporta{sinPrecio.length !== 1 ? 'n' : ''} al total
          </span>
        ) : (
          <span className="text-ui-sm text-accent-ink">Referencia completa</span>
        )}
        {/* Selector de vista + filtro de líneas en órdenes */}
        <div className="ml-auto flex items-center gap-3">
          {orderedCount > 0 && view === 'categoria' && (
            <Switch
              checked={hideOrdered}
              onChange={setHideOrdered}
              label={`Ocultar ítems en órdenes (${orderedCount})`}
              title="Oculta las líneas ya incluidas en órdenes de compra para trabajar sólo sobre lo vivo"
            />
          )}
          {view === 'compuesto' && (
            <span className="text-ui-label text-faint">Sólo lectura — los precios se cargan en “Por categoría”.</span>
          )}
          <div className="flex items-center gap-1 rounded border border-line overflow-hidden">
            {([
              ['categoria', 'Por categoría'],
              ...(hasComposites ? [['compuesto', 'Por compuesto'] as [ViewKey, string]] : []),
            ] as [ViewKey, string][]).map(([k, label]) => (
              <button
                key={k}
                type="button"
                onClick={() => setView(k)}
                aria-pressed={view === k}
                className={[
                  'text-ui-sm font-medium px-2.5 py-1 transition-theme',
                  view === k ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:text-fg',
                ].join(' ')}
              >
                {label}
              </button>
            ))}
          </div>
        </div>
      </div>

      {/* Top por impacto pendiente — ranking sobrio, integrado (no caja de
          alerta): jerarquía tipográfica + señal discreta. Sale al cargar precio. */}
      {criticalPending.length > 0 && view === 'categoria' && (
        <div className="rounded-lg border border-line bg-surface-2 px-4 py-2.5">
          <div className="flex items-baseline justify-between gap-3">
            <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted">
              Top {criticalPending.length} por impacto pendiente
            </h3>
            <span className="text-ui-label text-faint">sin selección — salen al elegir precio</span>
          </div>
          <ol className="mt-1 divide-y divide-line">
            {criticalPending.map((r, i) => (
              <li key={r.id} className="flex items-center gap-3 py-1">
                <span className="w-4 shrink-0 text-right text-ui-body font-semibold tabular-nums text-faint">{i + 1}</span>
                <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
                <span className="min-w-0 flex-1 truncate text-ui-base text-fg" title={r.designation}>
                  {r.designation}
                  <span className="ml-2 text-ui-sm text-faint">{r.categoryName}</span>
                </span>
                <span className="shrink-0 text-ui-base font-medium tabular-nums text-fg">{fmt(r.subtotal)}</span>
              </li>
            ))}
          </ol>
        </div>
      )}

      {view === 'compuesto' ? (
        <CompositeView rows={rows} origins={origins} />
      ) : grouped.length === 0 ? (
        <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
          La planilla de esta solicitud no tiene ítems materiales.
        </p>
      ) : grouped.map((g) => (
        <PlanillaGrid
          key={g.label}
          label={g.label}
          items={g.items}
          optsBySegment={optsBySegment}
          selBySegment={selBySegment}
          segStates={segStates}
          segOrderNumber={segOrderNumber}
          segClosedOn={segClosedOn}
          segPaidDev={segPaidDev}
          balByLine={balByLine}
          liveCoef={liveCoef}
          suppliers={suppliers}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={onActionWithStrategy}
          rawOnAction={onAction}
          globalUsdRate={globalUsdRate}
          globalUsdMode={globalUsdMode}
          msgsByLine={msgsByLine}
        />
      ))}
    </div>
  );

  // Tras guardar/borrar un precio, re-aplicar la estrategia activa (no pisa
  // fijados; C3 — respeta el scope de switches de Estrategia si hay tildados).
  function onActionWithStrategy<T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) {
    onAction(async () => {
      const r = await fn();
      if (!(r && 'error' in r && r.error) && activeStrategy) {
        const scope = strategyScopeIds.length > 0 ? strategyScopeIds : undefined;
        if (activeStrategy === 'equilibrio') {
          await applyEquilibrioRule(caseId, equilibrioThreshold, globalUsdRate, undefined, scope);
        } else {
          await applyAutoRule(caseId, activeStrategy, globalUsdRate, undefined, scope);
        }
      }
      return r;
    }, optimistic);
  }
}

// ── Grilla editable (vista por categoría) ───────────────────────────────────
// Bloque de referencia COMPACTO (índice de consulta, no zona de trabajo):
// Cant+Un juntas, P. cot. con total apilado, Ref. = prov+marca+obs apilados.
// El espacio se prioriza para Prov. 1/2/3 (donde se trabaja); las filas pueden
// crecer en alto si los slots lo necesitan.

function PlanillaGrid(props: {
  label: string;
  items: LineRow[];
  optsBySegment: Map<string, QuoteOptionRow[]>;
  selBySegment: Map<string, SelectionRow>;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  segPaidDev: Map<string, SegmentPaidDeviation>;
  balByLine: Map<string, LineBalance>;
  liveCoef: number;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  rawOnAction: RunAction;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  msgsByLine: Map<string, LineMessageRow[]>;
}) {
  const {
    label, items, optsBySegment, selBySegment, segStates,
    segOrderNumber, segClosedOn, segPaidDev, balByLine, liveCoef, suppliers, purchaseCase, isPending,
    onAction, rawOnAction, globalUsdRate, globalUsdMode, msgsByLine,
  } = props;
  const [editing, setEditing] = useState<EditingCell>(null);
  // Hilo por línea abierto (uno por grupo; el ícono de la fila alterna).
  const [threadOpen, setThreadOpen] = useState<string | null>(null);

  const groupTotal = items.reduce((s, i) => s + i.subtotal, 0);
  // B1 — NO hay lock global por aprobación: el lock es POR LÍNEA (en orden /
  // en revisión); la planilla completa sólo se bloquea cerrada o reemplazada.
  const lockedCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-baseline justify-between px-4 py-2 bg-inset border-b border-line">
        <h3 className="text-ui-base font-semibold text-fg">{label}</h3>
        <span className="text-ui-sm text-muted tabular-nums">{fmt(groupTotal)} · {items.length} ítem{items.length !== 1 ? 's' : ''}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-[11px] border-collapse min-w-[1280px]">
          {colGroup()}
          <thead>
            <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
              <th className="text-left px-2 py-1.5 font-semibold sticky left-0 bg-inset z-10">Designación</th>
              <th className="text-right px-1.5 py-1.5 font-semibold">Cant.</th>
              {/* Zona referencia congelada (índice compacto) */}
              <th className="text-right px-1.5 py-1.5 font-semibold border-l border-line">Precio cot.</th>
              <th className="text-left px-1.5 py-1.5 font-semibold">Referencia</th>
              {[1, 2, 3].map((s) => (
                <th key={s} className="text-left px-2 py-1.5 font-semibold border-l border-line bg-info-soft text-info">
                  Prov. {s}
                </th>
              ))}
              {/* C2 — divisor fuerte entre Prov. 3 y Selección (espejo de la celda) */}
              <th className="text-left px-2 py-1.5 font-semibold border-l-2 border-line-2 bg-accent-soft text-accent-ink">Selección</th>
              <th className="text-left px-1.5 py-1.5 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {items.map((line) => {
              const balance = balByLine.get(line.id);
              if (!balance) return null;
              return (
                <LineRows
                  key={line.id}
                  line={line}
                  balance={balance}
                  segStates={segStates}
                  segOrderNumber={segOrderNumber}
                  segClosedOn={segClosedOn}
                  segPaidDev={segPaidDev}
                  optsBySegment={optsBySegment}
                  selBySegment={selBySegment}
                  editing={editing}
                  onEdit={(segmentId, slot) => setEditing({ segmentId, slot })}
                  onCloseEdit={() => setEditing(null)}
                  suppliers={suppliers}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
                  onAction={rawOnAction}
                  onSaveOrDelete={onAction}
                  globalUsdRate={globalUsdRate}
                  globalUsdMode={globalUsdMode}
                  liveCoef={liveCoef}
                  messages={msgsByLine.get(line.id) ?? []}
                  threadOpen={threadOpen === line.id}
                  onToggleThread={() => setThreadOpen((prev) => (prev === line.id ? null : line.id))}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── Vista por compuesto (trazabilidad de origen, sólo lectura) ──────────────

// Grilla compartida de las tablas de compuestos (misma regla que arriba).
function colGroupComposite() {
  return (
    <colgroup>
      <col />
      <col style={{ width: 90 }} />
      <col style={{ width: 110 }} />
      <col style={{ width: 56 }} />
      <col style={{ width: 100 }} />
      <col style={{ width: 120 }} />
      <col style={{ width: 110 }} />
    </colgroup>
  );
}

function CompositeView({ rows, origins }: { rows: LineRow[]; origins: CaseLineOriginRow[] }) {
  const lineById = useMemo(() => new Map(rows.map((r) => [r.id, r])), [rows]);

  const groups = useMemo(() => {
    type Group = {
      key: string;
      designation: string;
      compositeQty: number;
      rows: { line: LineRow; qty: number; perUnit: number | null; refUnit: number | null }[];
      total: number;
    };
    const byComposite = new Map<string, Group>();
    const directRows: Group['rows'] = [];
    for (const o of origins) {
      const line = lineById.get(o.line_id);
      if (!line) continue;
      if (o.origin_kind === 'direct') {
        directRows.push({ line, qty: Number(o.qty), perUnit: null, refUnit: o.ref_unit_price_ars });
        continue;
      }
      const key = o.composite_catalog_item_id ?? o.composite_designation ?? 'compuesto';
      if (!byComposite.has(key)) {
        byComposite.set(key, {
          key,
          designation: o.composite_designation ?? 'Compuesto',
          compositeQty: 0,
          rows: [],
          total: 0,
        });
      }
      const g = byComposite.get(key)!;
      g.rows.push({ line, qty: Number(o.qty), perUnit: o.per_unit_qty != null ? Number(o.per_unit_qty) : null, refUnit: o.ref_unit_price_ars });
    }
    // compositeQty: sumar una sola vez por budget_item (varios componentes
    // comparten el mismo budget_item de origen).
    const seenBudget = new Map<string, Set<string>>();
    for (const o of origins) {
      if (o.origin_kind !== 'component') continue;
      const key = o.composite_catalog_item_id ?? o.composite_designation ?? 'compuesto';
      if (!seenBudget.has(key)) seenBudget.set(key, new Set());
      const set = seenBudget.get(key)!;
      const bid = o.budget_item_id ?? o.id;
      if (!set.has(bid)) {
        set.add(bid);
        const g = byComposite.get(key);
        if (g) g.compositeQty += Number(o.composite_qty ?? 0);
      }
    }
    for (const g of byComposite.values()) {
      g.rows.sort((a, b) => (b.refUnit != null ? b.qty * b.refUnit : 0) - (a.refUnit != null ? a.qty * a.refUnit : 0));
      g.total = g.rows.reduce((s, r) => s + (r.refUnit != null ? r.qty * r.refUnit : 0), 0);
    }
    const list = Array.from(byComposite.values()).sort((a, b) => b.total - a.total);
    return { composites: list, directRows };
  }, [origins, lineById]);

  return (
    <div className="space-y-3">
      {groups.composites.map((g) => (
        <CompositeGroup key={g.key} group={g} />
      ))}
      {groups.directRows.length > 0 && (
        <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
          <div className="px-4 py-2 bg-inset border-b border-line flex items-baseline justify-between">
            <h3 className="text-ui-base font-semibold text-fg">Ítems directos (sin compuesto)</h3>
            <span className="text-ui-sm text-muted tabular-nums">{groups.directRows.length} aporte{groups.directRows.length !== 1 ? 's' : ''}</span>
          </div>
          <CompositeTable rows={groups.directRows} />
        </div>
      )}
    </div>
  );
}

function CompositeGroup({ group }: {
  group: {
    designation: string; compositeQty: number;
    rows: { line: LineRow; qty: number; perUnit: number | null; refUnit: number | null }[];
    total: number;
  };
}) {
  const [open, setOpen] = useState(false);
  const qtyStr = Number.isInteger(group.compositeQty) ? String(group.compositeQty) : group.compositeQty.toFixed(2);
  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className="w-full px-4 py-2.5 bg-inset border-b border-line flex items-center justify-between gap-3 hover:bg-row-hover transition-theme"
      >
        <span className="flex items-center gap-2 min-w-0">
          {open
            ? <ChevronDown className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
            : <ChevronRight className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />}
          <span className="truncate text-ui-base font-semibold text-fg">{group.designation}</span>
          <span className="shrink-0 rounded-chip bg-raise px-1.5 py-0.5 text-ui-label font-semibold tabular-nums text-muted">
            ×{qtyStr}
          </span>
        </span>
        <span className="shrink-0 text-ui-sm text-muted tabular-nums">
          {group.rows.length} componente{group.rows.length !== 1 ? 's' : ''} · {fmt(group.total)}
        </span>
      </button>
      {open && <CompositeTable rows={group.rows} />}
    </div>
  );
}

function CompositeTable({ rows }: {
  rows: { line: LineRow; qty: number; perUnit: number | null; refUnit: number | null }[];
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full table-fixed text-[11px] border-collapse min-w-[860px]">
        {colGroupComposite()}
        <thead>
          <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
            <th className="text-left px-3 py-1.5 font-semibold">Componente</th>
            <th className="text-right px-2 py-1.5 font-semibold">Por unidad</th>
            <th className="text-right px-2 py-1.5 font-semibold">Cant. aportada</th>
            <th className="text-left px-1.5 py-1.5 font-semibold">Un.</th>
            <th className="text-right px-2 py-1.5 font-semibold">Precio ref.</th>
            <th className="text-right px-2 py-1.5 font-semibold">Subtotal aporte</th>
            <th className="text-right px-2 py-1.5 font-semibold">Total línea</th>
          </tr>
        </thead>
        <tbody>
          {rows.map((r, i) => {
            const sub = r.refUnit != null ? r.qty * r.refUnit : null;
            const fmtQty = (q: number) => Number.isInteger(q) ? q.toLocaleString('es-AR') : q.toFixed(2).replace('.', ',');
            return (
              <tr key={r.line.id + '|' + i} className="border-t border-line hover:bg-row-hover">
                <td className="px-3 py-1.5 truncate" title={r.line.designation}>
                  <span className="text-fg">{r.line.designation}</span>
                  {r.line.brand && <span className="ml-1.5 text-ui-sm text-muted">{r.line.brand}</span>}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-muted">
                  {r.perUnit != null ? fmtQty(r.perUnit) : '—'}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-fg font-medium">{fmtQty(r.qty)}</td>
                <td className="px-1.5 py-1.5 text-muted">{r.line.unit_symbol ?? ''}</td>
                <td className="px-2 py-1.5 text-right tabular-nums text-fg">
                  {r.refUnit != null ? fmt(r.refUnit) : <span className="text-faint">—</span>}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-fg font-medium">
                  {sub != null ? fmt(sub) : <span className="text-faint">—</span>}
                </td>
                <td className="px-2 py-1.5 text-right tabular-nums text-muted">
                  {fmtQty(r.line.qty_total)} {r.line.unit_symbol ?? ''}
                </td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

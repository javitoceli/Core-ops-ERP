'use client';

import { useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import type {
  CaseRow, SupplierLite, CaseLineRow, CaseLineOriginRow, QuoteOptionRow, SelectionRow,
} from './types';
import { applyAutoRule, applyEquilibrioRule } from './actions';
import { fmt, effectiveNetArs, type RunAction } from './caseShared';
import { ItemGridRow } from './ItemGridRow';
import { Badge } from '@/components/ui/Badge';
import { maturityLabel, maturityTone, type PriceMaturity } from '@/lib/priceMaturity';

// ── ETAPA 1: PLANILLA DE COMPRA ─────────────────────────────────────────────
// Planilla congelada del caso con TRES vistas sobre el mismo dato:
//   · Por categoría (default) — la vista de compra: se cotiza y se compra acá.
//   · Por proveedor — agrupa por el proveedor ELEGIDO (grupos de compra).
//   · Por compuesto — trazabilidad de origen: qué aporta cada compuesto
//     (desplegable con totales exactos por compuesto). Sólo lectura.
// La brecha referencia-cubierta vs sin-precio se muestra arriba (no se maquilla).

export type LineRow = CaseLineRow & { categoryName: string; subtotal: number };

type ViewKey = 'categoria' | 'proveedor' | 'compuesto';

export function PricingStage(props: {
  rows: LineRow[];
  origins: CaseLineOriginRow[];
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  optsByLine: Map<string, QuoteOptionRow[]>;
  selByLine: Map<string, SelectionRow>;
  isPending: boolean;
  onAction: RunAction;
  criticalPending: LineRow[];
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
}) {
  const {
    rows, origins, purchaseCase, suppliers, optsByLine, selByLine, isPending,
    onAction, criticalPending, activeStrategy, caseId, globalUsdRate,
    globalUsdMode, equilibrioThreshold,
  } = props;

  const [view, setView] = useState<ViewKey>('categoria');

  const covered = rows.filter((r) => r.ref_unit_price_ars != null);
  const sinPrecio = rows.filter((r) => r.ref_unit_price_ars == null);
  const coveredTotal = covered.reduce((s, r) => s + r.subtotal, 0);
  const hasComposites = useMemo(
    () => origins.some((o) => o.origin_kind === 'component'),
    [origins],
  );

  // Grupos editables según vista (categoría / proveedor elegido).
  const grouped = useMemo(() => {
    if (view === 'proveedor') {
      const map = new Map<string, LineRow[]>();
      for (const r of rows) {
        const sel = selByLine.get(r.id);
        const opt = sel?.selected_option_id
          ? (optsByLine.get(r.id) ?? []).find((o) => o.id === sel.selected_option_id)
          : undefined;
        const label = opt ? (opt.supplier_name_snapshot ?? 'Sin proveedor') : 'Sin selección';
        if (!map.has(label)) map.set(label, []);
        map.get(label)!.push(r);
      }
      const groups = Array.from(map.entries()).map(([label, items]) => ({
        label,
        items,
        total: items.reduce((s, i) => s + i.subtotal, 0),
      }));
      groups.sort((a, b) => {
        if (a.label === 'Sin selección') return 1;
        if (b.label === 'Sin selección') return -1;
        return b.total - a.total;
      });
      return groups.map(({ label, items }) => ({ label, items }));
    }
    // categoría (rows ya viene ordenado por impacto)
    const order: string[] = [];
    const map = new Map<string, LineRow[]>();
    for (const r of rows) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((label) => ({ label, items: map.get(label)! }));
  }, [view, rows, selByLine, optsByLine]);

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
        {/* Selector de vista */}
        <div className="ml-auto flex items-center gap-1 rounded border border-line overflow-hidden">
          {([
            ['categoria', 'Por categoría'],
            ['proveedor', 'Por proveedor'],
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

      {/* Críticos pendientes — top por impacto (conservado) */}
      {criticalPending.length > 0 && view !== 'compuesto' && (
        <div className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-[11px]">
          <p className="font-semibold text-warn mb-1">Críticos pendientes — top {criticalPending.length} por impacto</p>
          <ul className="space-y-0.5 text-warn">
            {criticalPending.map((r) => (
              <li key={r.id}>· {r.categoryName} — {r.designation} <span className="tabular-nums">{fmt(r.subtotal)}</span></li>
            ))}
          </ul>
        </div>
      )}

      {view === 'compuesto' ? (
        <CompositeView rows={rows} origins={origins} />
      ) : grouped.length === 0 ? (
        <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
          La planilla de este caso no tiene ítems materiales.
        </p>
      ) : grouped.map((g) => (
        <PlanillaGrid
          key={g.label}
          label={g.label}
          items={g.items}
          optsByLine={optsByLine}
          selByLine={selByLine}
          suppliers={suppliers}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={onActionWithStrategy}
          rawOnAction={onAction}
          globalUsdRate={globalUsdRate}
          globalUsdMode={globalUsdMode}
        />
      ))}
    </div>
  );

  // Tras guardar/borrar un precio, re-aplicar la estrategia activa (no pisa fijados).
  function onActionWithStrategy<T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) {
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
}

// ── Grilla editable (vista por categoría / por proveedor) ───────────────────

function PlanillaGrid(props: {
  label: string;
  items: LineRow[];
  optsByLine: Map<string, QuoteOptionRow[]>;
  selByLine: Map<string, SelectionRow>;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  rawOnAction: RunAction;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
}) {
  const {
    label, items, optsByLine, selByLine, suppliers, purchaseCase, isPending,
    onAction, rawOnAction, globalUsdRate, globalUsdMode,
  } = props;
  const [editing, setEditing] = useState<{ lineId: string; slot: number } | null>(null);

  const groupTotal = items.reduce((s, i) => s + i.subtotal, 0);
  const lockedCase = purchaseCase.status === 'closed' || purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || (purchaseCase.status as string) === 'superseded';

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-baseline justify-between px-4 py-2 bg-inset border-b border-line">
        <h3 className="text-ui-base font-semibold text-fg">{label}</h3>
        <span className="text-ui-sm text-muted tabular-nums">{fmt(groupTotal)} · {items.length} ítem{items.length !== 1 ? 's' : ''}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px] border-collapse min-w-[1320px]">
          <thead>
            <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
              <th className="text-left px-2 py-1.5 font-semibold sticky left-0 bg-inset z-10">Designación</th>
              <th className="text-right px-1.5 py-1.5 font-semibold">Cant.</th>
              <th className="text-left px-1 py-1.5 font-semibold">Un.</th>
              {/* Zona referencia congelada */}
              <th className="text-left px-1.5 py-1.5 font-semibold bg-raise">Estado ref.</th>
              <th className="text-right px-1.5 py-1.5 font-semibold bg-raise">P. cot.</th>
              <th className="text-right px-1.5 py-1.5 font-semibold bg-raise">Total</th>
              <th className="text-left px-1.5 py-1.5 font-semibold bg-raise">Prov. ref.</th>
              <th className="text-left px-1.5 py-1.5 font-semibold bg-raise">Marca</th>
              <th className="text-center px-1 py-1.5 font-semibold bg-raise">Obs.</th>
              {[1, 2, 3].map((s) => (
                <th key={s} className="text-left px-2 py-1.5 font-semibold border-l border-line bg-info-soft">
                  Prov. {s}
                </th>
              ))}
              <th className="text-left px-2 py-1.5 font-semibold border-l border-line bg-accent-soft">Selección</th>
              <th className="text-left px-1.5 py-1.5 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {items.map((line) => {
              const opts = optsByLine.get(line.id) ?? [];
              const sel = selByLine.get(line.id);
              const selOpt = opts.find((o) => o.id === sel?.selected_option_id);
              const minNet = opts.reduce((m, o) => {
                const eff = effectiveNetArs(o, globalUsdRate);
                return eff > 0 && (m === 0 || eff < m) ? eff : m;
              }, 0);
              return (
                <ItemGridRow
                  key={line.id}
                  line={line}
                  options={opts}
                  selOpt={selOpt ?? null}
                  selection={sel}
                  minNet={minNet}
                  editing={editing && editing.lineId === line.id ? editing.slot : null}
                  onEdit={(slot) => setEditing({ lineId: line.id, slot })}
                  onCloseEdit={() => setEditing(null)}
                  suppliers={suppliers}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
                  onAction={rawOnAction}
                  onSaveOrDelete={onAction}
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

// ── Vista por compuesto (trazabilidad de origen, sólo lectura) ──────────────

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
          <CompositeTable rows={groups.directRows} showPerUnit={false} />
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
      {open && <CompositeTable rows={group.rows} showPerUnit />}
    </div>
  );
}

function CompositeTable({ rows, showPerUnit }: {
  rows: { line: LineRow; qty: number; perUnit: number | null; refUnit: number | null }[];
  showPerUnit: boolean;
}) {
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-[11px] border-collapse min-w-[860px]">
        <thead>
          <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
            <th className="text-left px-3 py-1.5 font-semibold">Componente</th>
            {showPerUnit && <th className="text-right px-2 py-1.5 font-semibold">Por unidad</th>}
            <th className="text-right px-2 py-1.5 font-semibold">Cant. aportada</th>
            <th className="text-left px-1.5 py-1.5 font-semibold">Un.</th>
            <th className="text-left px-2 py-1.5 font-semibold">Estado ref.</th>
            <th className="text-right px-2 py-1.5 font-semibold">P. ref.</th>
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
                <td className="px-3 py-1.5">
                  <span className="text-fg">{r.line.designation}</span>
                  {r.line.brand && <span className="ml-1.5 text-ui-sm text-muted">{r.line.brand}</span>}
                </td>
                {showPerUnit && (
                  <td className="px-2 py-1.5 text-right tabular-nums text-muted">
                    {r.perUnit != null ? fmtQty(r.perUnit) : '—'}
                  </td>
                )}
                <td className="px-2 py-1.5 text-right tabular-nums text-fg font-medium">{fmtQty(r.qty)}</td>
                <td className="px-1.5 py-1.5 text-muted">{r.line.unit_symbol ?? ''}</td>
                <td className="px-2 py-1.5">
                  <Badge tone={maturityTone(r.line.ref_maturity as PriceMaturity)}>
                    {maturityLabel(r.line.ref_maturity as PriceMaturity)}
                  </Badge>
                </td>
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

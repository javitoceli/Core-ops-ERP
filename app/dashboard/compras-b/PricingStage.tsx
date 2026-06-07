'use client';

import { useMemo, useState } from 'react';
import type { EnrichedItem, CaseRow, SupplierLite, QuoteOptionRow, SelectionRow } from './types';
import { applyAutoRule, applyEquilibrioRule } from './actions';
import { fmt, effectiveNetArs, type RunAction } from './caseShared';
import { ItemGridRow } from './ItemGridRow';

// ── ETAPA 1: PRICING (Grilla operativa) ─────────────────────────────────────
// Vista tipo planilla: por categoría, una fila por ítem con 3 columnas de
// proveedor + columna selección + estado. Permite ver de un vistazo qué falta
// cargar. La edición de cada slot se abre inline al click en la celda.

export function PricingStage(props: {
  rows: (EnrichedItem & { categoryName: string; categoryId: string | null; subtotal: number })[];
  totalMaterial: number;
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  optsByItem: Map<string, QuoteOptionRow[]>;
  selByItem: Map<string, SelectionRow>;
  isPending: boolean;
  onAction: RunAction;
  criticalPending: (EnrichedItem & { categoryName: string; subtotal: number })[];
  stats: { manualFixCount: number };
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
}) {
  const { rows, purchaseCase, suppliers, optsByItem, selByItem, isPending, onAction, criticalPending, activeStrategy, caseId, globalUsdRate, globalUsdMode, equilibrioThreshold } = props;

  // Agrupar por categoría preservando orden (rows ya viene ordenado por impacto)
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, typeof rows>();
    for (const r of rows) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((cat) => ({ cat, items: map.get(cat)! }));
  }, [rows]);

  return (
    <div className="space-y-4">
      {/* Críticos pendientes */}
      {criticalPending.length > 0 && (
        <div className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-[11px]">
          <p className="font-semibold text-warn mb-1">Críticos pendientes — top {criticalPending.length} por impacto</p>
          <ul className="space-y-0.5 text-warn">
            {criticalPending.map((r) => (
              <li key={r.id}>· {r.categoryName} — {r.free_description ?? '—'} <span className="text-warn tabular-nums">{fmt(r.subtotal)}</span></li>
            ))}
          </ul>
        </div>
      )}

      {grouped.length === 0 ? (
        <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
          Esta revisión no tiene ítems materiales cargados.
        </p>
      ) : grouped.map((g) => (
        <CategoryGrid
          key={g.cat}
          category={g.cat}
          items={g.items}
          optsByItem={optsByItem}
          selByItem={selByItem}
          suppliers={suppliers}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={onAction}
          activeStrategy={activeStrategy}
          caseId={caseId}
          globalUsdRate={globalUsdRate}
          globalUsdMode={globalUsdMode}
          equilibrioThreshold={equilibrioThreshold}
        />
      ))}
    </div>
  );
}

// ── CategoryGrid ────────────────────────────────────────────────────────────

function CategoryGrid(props: {
  category: string;
  items: (EnrichedItem & { categoryName: string; subtotal: number })[];
  optsByItem: Map<string, QuoteOptionRow[]>;
  selByItem: Map<string, SelectionRow>;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: RunAction;
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
}) {
  const { category, items, optsByItem, selByItem, suppliers, purchaseCase, isPending, onAction, activeStrategy, caseId, globalUsdRate, globalUsdMode, equilibrioThreshold } = props;
  const [editing, setEditing] = useState<{ itemId: string; slot: number } | null>(null);

  // After each save/delete, re-apply active strategy (skips fixed_manually items)
  function onSaveOrDelete<T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) {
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
  const catTotal = items.reduce((s, i) => s + i.subtotal, 0);
  const lockedCase = purchaseCase.status === 'closed' || purchaseCase.status === 'strategy_approved' || purchaseCase.status === 'tracking' || (purchaseCase.status as string) === 'superseded';

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-baseline justify-between px-4 py-2 bg-inset border-b border-line">
        <h3 className="text-[12px] font-semibold text-fg">{category}</h3>
        <span className="text-[10px] text-muted tabular-nums">{fmt(catTotal)} · {items.length} ítems</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full text-[11px] border-collapse min-w-[1280px]">
          <thead>
            <tr className="bg-inset text-[9px] uppercase tracking-wider text-muted">
              <th className="text-left px-2 py-1.5 font-semibold sticky left-0 bg-inset z-10">Designación</th>
              <th className="text-right px-1.5 py-1.5 font-semibold">Cant.</th>
              <th className="text-left px-1 py-1.5 font-semibold">Un.</th>
              {/* Zona referencia: compacta, P. cot. más prominente que Total cot. */}
              <th className="text-right px-1.5 py-1.5 font-semibold text-muted bg-raise">P. cot.</th>
              <th className="text-right px-1.5 py-1.5 font-semibold text-faint bg-raise italic">Total</th>
              <th className="text-left px-1.5 py-1.5 font-semibold text-faint bg-raise">Prov.</th>
              <th className="text-left px-1.5 py-1.5 font-semibold text-faint bg-raise">Marca</th>
              <th className="text-center px-1 py-1.5 font-semibold text-faint bg-raise">Obs.</th>
              {[1, 2, 3].map((s) => (
                <th key={s} className="text-left px-2 py-1.5 font-semibold border-l border-line bg-blue-50/30">
                  Prov. {s}
                </th>
              ))}
              <th className="text-left px-2 py-1.5 font-semibold border-l border-line bg-accent-soft">Selección</th>
              <th className="text-left px-1.5 py-1.5 font-semibold">Estado</th>
            </tr>
          </thead>
          <tbody>
            {items.map((it) => {
              const opts = optsByItem.get(it.id) ?? [];
              const sel = selByItem.get(it.id);
              const selOpt = opts.find((o) => o.id === sel?.selected_option_id);
              // (V1.5) Para min usar el neto efectivo: USD que sigue global se
              // recalcula con globalUsdRate vivo; override usa su rate stored.
              const minNet = opts.reduce((m, o) => {
                const eff = effectiveNetArs(o, globalUsdRate);
                return eff > 0 && (m === 0 || eff < m) ? eff : m;
              }, 0);
              return (
                <ItemGridRow
                  key={it.id}
                  item={it}
                  options={opts}
                  selOpt={selOpt ?? null}
                  selection={sel}
                  minNet={minNet}
                  editing={editing && editing.itemId === it.id ? editing.slot : null}
                  onEdit={(slot) => setEditing({ itemId: it.id, slot })}
                  onCloseEdit={() => setEditing(null)}
                  suppliers={suppliers}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
                  onAction={onAction}
                  onSaveOrDelete={onSaveOrDelete}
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

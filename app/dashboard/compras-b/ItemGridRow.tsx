'use client';

import { useContext } from 'react';
import type { EnrichedItem, CaseRow, SupplierLite, QuoteOptionRow, SelectionRow } from './types';
import { setItemSelection, saveQuoteOption, deleteQuoteOption } from './actions';
import {
  fmt, fmtUsd, usdTag, netUsdUnit, effectiveNetArs, effectiveRate, rateSourceLabel,
  REASON_LABEL, CaseMutateContext, type RunAction,
} from './caseShared';
import { SlotEditor } from './SlotEditor';

// ── ItemGridRow ─────────────────────────────────────────────────────────────

export function ItemGridRow(props: {
  item: EnrichedItem & { subtotal: number };
  options: QuoteOptionRow[];
  selOpt: QuoteOptionRow | null;
  selection: SelectionRow | undefined;
  minNet: number;
  editing: number | null;
  onEdit: (slot: number) => void;
  onCloseEdit: () => void;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
  onSaveOrDelete: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
}) {
  const { item, options, selOpt, selection, minNet, editing, onEdit, onCloseEdit, suppliers, purchaseCase, isPending, lockedCase, onAction, onSaveOrDelete, globalUsdRate, globalUsdMode } = props;
  const mut = useContext(CaseMutateContext);

  // Badge 1: prices count (independent of selection)
  const priceBadge = (() => {
    const n = options.length;
    if (n === 0) return { label: '0 prov.', cls: 'bg-gray-100 text-gray-400 border-gray-200' };
    if (n === 1) return { label: '1 prov.', cls: 'bg-amber-50 text-amber-600 border-amber-200' };
    if (n === 2) return { label: '2 prov.', cls: 'bg-blue-50 text-blue-600 border-blue-200' };
    return { label: '3 prov.', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
  })();

  // Badge 2: selection mode (what was chosen and why) — usa neto efectivo
  const selBadge = (() => {
    if (!selection?.selected_option_id) {
      return options.length > 0
        ? { label: 'Sin sel.', cls: 'bg-amber-50 text-amber-700 border-amber-200' }
        : null;
    }
    if (selection.fixed_manually && selection.reason)
      return { label: 'Fijado', cls: 'bg-purple-50 text-purple-700 border-purple-200' };
    const selEff = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
    if (selOpt && minNet > 0 && selEff > minNet * 1.05)
      return { label: 'Sobrecosto', cls: 'bg-red-50 text-red-700 border-red-200' };
    if (selOpt && (item.unit_price ?? 0) > 0 && selEff < (item.unit_price ?? 0) * 0.999)
      return { label: 'Ahorro', cls: 'bg-emerald-50 text-emerald-700 border-emerald-200' };
    return { label: 'OK', cls: 'bg-blue-50 text-blue-700 border-blue-200' };
  })();

  const isEditing = editing !== null;

  return (
    <>
      <tr className="border-t border-gray-100 hover:bg-gray-50/40">
        <td className="px-2 py-1.5 sticky left-0 bg-white z-10">
          <div className="flex items-center gap-1.5">
            <div className="font-medium text-gray-900 truncate max-w-[220px]" title={item.free_description ?? ''}>
              {item.free_description ?? '—'}
            </div>
            {item.grouped_count && item.grouped_count > 1 && (
              <span
                title={`Agrupado: ${item.grouped_count} ítems origen (mismo catálogo o manual idéntico). Cantidad sumada.`}
                className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-indigo-50 text-indigo-700 border border-indigo-200 cursor-help tabular-nums"
              >
                ×{item.grouped_count}
              </span>
            )}
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-gray-700">
          {Number.isInteger(item.applied_quantity) ? item.applied_quantity : item.applied_quantity.toFixed(2)}
        </td>
        <td className="px-1 py-1.5 text-gray-500">{item.unit_symbol ?? ''}</td>
        {/* Zona referencia compacta — P. cot. visualmente más prominente */}
        <td className="px-1.5 py-1.5 text-right tabular-nums text-gray-700 font-medium bg-gray-50/40">
          {item.unit_price != null ? fmt(item.unit_price) : '—'}
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-gray-400 bg-gray-50/40 italic">{fmt(item.subtotal)}</td>
        <td className="px-1.5 py-1.5 text-gray-400 truncate max-w-[90px] bg-gray-50/40" title={item.quoted_supplier_name ?? ''}>
          {item.quoted_supplier_name ?? <span className="text-gray-200">—</span>}
        </td>
        <td className="px-1.5 py-1.5 text-gray-400 truncate max-w-[70px] bg-gray-50/40" title={item.quoted_brand ?? ''}>
          {item.quoted_brand ?? '—'}
        </td>
        <td className="px-1 py-1.5 text-center bg-gray-50/40">
          {item.notes ? (
            <span
              title={item.notes}
              className="inline-block text-[8px] rounded px-1 py-0.5 bg-amber-100 text-amber-700 border border-amber-200 cursor-help"
            >
              Obs.
            </span>
          ) : (
            <span className="text-gray-200">—</span>
          )}
        </td>
        {[1, 2, 3].map((slot) => {
          const opt = options.find((o) => o.slot === slot);
          const eff = opt ? effectiveNetArs(opt, globalUsdRate) : 0;
          const isMin = opt && minNet > 0 && eff === minNet;
          const isSel = opt && selOpt?.id === opt.id;
          const isEditingThis = editing === slot;
          const effRate = opt ? effectiveRate(opt, globalUsdRate) : null;
          return (
            <td
              key={slot}
              className={[
                'px-2 py-1.5 border-l border-gray-100 cursor-pointer hover:bg-blue-50/40',
                isSel ? 'bg-emerald-50/50' : '',
                isEditingThis ? 'ring-2 ring-blue-400 ring-inset bg-blue-50/60' : '',
              ].join(' ')}
              onClick={() => !lockedCase && onEdit(slot)}
            >
              {opt ? (
                <div className="space-y-0.5">
                  <div className="font-medium text-gray-700 truncate max-w-[120px]">{opt.supplier_name_snapshot ?? '—'}</div>
                  {(opt.alt_brand || opt.brand) && (
                    <div className="text-[9px] text-gray-500 truncate max-w-[120px]">
                      {opt.alt_brand ? <span className="text-amber-600">↻ {opt.alt_brand}</span> : opt.brand}
                    </div>
                  )}
                  <div className="text-[10px] tabular-nums text-gray-700 font-medium">
                    {fmt(eff)}
                    {isMin && <span className="ml-1 text-emerald-600">★</span>}
                  </div>
                  {opt.currency === 'USD' && (
                    <div
                      className="text-[9px] tabular-nums text-gray-400"
                      title={`Bruto: ${fmtUsd(opt.unit_price)} USD · Desc: ${opt.discount_pct ?? 0}% · Neto: ${fmtUsd(netUsdUnit(opt))} USD`}
                    >
                      ({usdTag(netUsdUnit(opt))}{effRate != null ? ` @ ${effRate} ${rateSourceLabel(opt, globalUsdMode)}` : ''})
                    </div>
                  )}
                  {opt.lead_time_days != null && (
                    <div className="text-[9px] text-gray-400">{opt.lead_time_days}d</div>
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-gray-300 italic">+ cargar</span>
              )}
            </td>
          );
        })}
        <td className="px-2 py-1.5 border-l border-gray-200 bg-emerald-50/20">
          {selOpt ? (
            <div className="space-y-0.5">
              <div className="font-medium text-gray-800 truncate max-w-[140px]">{selOpt.supplier_name_snapshot ?? '—'}</div>
              <div className="text-[10px] tabular-nums text-gray-700">
                {fmt(effectiveNetArs(selOpt, globalUsdRate) * item.applied_quantity)}
              </div>
              {selOpt.currency === 'USD' && (
                <div className="text-[9px] tabular-nums text-gray-400">
                  ({usdTag(netUsdUnit(selOpt) * item.applied_quantity)} · {rateSourceLabel(selOpt, globalUsdMode)})
                </div>
              )}
              {selection?.fixed_manually && selection.reason && (
                <div className="text-[9px] text-purple-700">Fijado: {REASON_LABEL[selection.reason]}</div>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-gray-300 italic">—</span>
          )}
        </td>
        <td className="px-2 py-1.5">
          <div className="flex flex-col gap-0.5">
            <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${priceBadge.cls}`}>{priceBadge.label}</span>
            {selBadge && <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${selBadge.cls}`}>{selBadge.label}</span>}
          </div>
          {selection?.selected_option_id && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => onAction(() => setItemSelection({
                caseId: purchaseCase.id, budgetItemId: item.id,
                optionId: null, fixedManually: false, reason: null, reasonText: null,
                siblingItemIds: item.sibling_item_ids,
              }), () => {
                const ids = [item.id, ...(item.sibling_item_ids ?? [])];
                mut.upsertSelections(ids.map((bid) => ({
                  id: selection?.budget_item_id === bid ? selection.id : `tmp-${bid}`,
                  case_id: purchaseCase.id, budget_item_id: bid,
                  selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
                })));
              })}
              className="block mt-1 text-[9px] text-gray-400 hover:text-red-600 underline"
              title="Limpiar selección y fijación"
            >
              Limpiar
            </button>
          )}
        </td>
      </tr>
      {isEditing && editing != null && (
        <tr>
          <td colSpan={13} className="bg-gray-50 px-4 py-3 border-t border-gray-200">
            <SlotEditor
              key={`${item.id}-slot-${editing}`}
              slot={editing}
              option={options.find((o) => o.slot === editing)}
              item={item}
              suppliers={suppliers}
              caseId={purchaseCase.id}
              isSelected={!!selOpt && selOpt.slot === editing}
              isPending={isPending}
              lockedCase={lockedCase}
              minNet={minNet}
              onSelect={(reason, reasonText, fixed) => {
                const opt = options.find((o) => o.slot === editing);
                onAction(() => setItemSelection({
                  caseId: purchaseCase.id,
                  budgetItemId: item.id,
                  optionId: opt?.id ?? null,
                  fixedManually: fixed,
                  reason: reason ?? null,
                  reasonText: reasonText ?? null,
                  siblingItemIds: item.sibling_item_ids,
                }), () => {
                  // Reflejo exacto del ítem primario; los siblings los resuelve
                  // el server (matchea por slot) y los trae reloadCase.
                  mut.upsertSelections([{
                    id: selection?.id ?? `tmp-${item.id}`,
                    case_id: purchaseCase.id, budget_item_id: item.id,
                    selected_option_id: opt?.id ?? null, fixed_manually: fixed,
                    reason: reason ?? null, reason_text: reasonText ?? null,
                  }]);
                });
              }}
              onSave={(payload) => onSaveOrDelete(() => saveQuoteOption({
                caseId: purchaseCase.id,
                budgetItemId: item.id,
                slot: editing,
                ...payload,
                siblingItemIds: item.sibling_item_ids,
              }))}
              onDelete={(id) => onSaveOrDelete(
                () => deleteQuoteOption(id, item.sibling_item_ids),
                () => mut.removeOptions((o) =>
                  o.id === id ||
                  (!!item.sibling_item_ids?.includes(o.budget_item_id) && o.slot === editing)),
              )}
              currentSelection={selection}
              onClose={onCloseEdit}
              globalUsdRate={globalUsdRate}
              globalUsdMode={globalUsdMode}
            />
          </td>
        </tr>
      )}
    </>
  );
}

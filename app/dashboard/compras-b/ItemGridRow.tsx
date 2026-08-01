'use client';

import { useContext } from 'react';
import { netPriceArs } from '@/lib/money';
import type { CaseRow, SupplierLite, CaseLineRow, QuoteOptionRow, SelectionRow } from './types';
import { setItemSelection, saveQuoteOption, deleteQuoteOption } from './actions';
import {
  fmt, fmtUsd, usdTag, netUsdUnit, effectiveNetArs, effectiveRate, rateSourceLabel,
  REASON_LABEL, CaseMutateContext, type RunAction,
} from './caseShared';
import { SlotEditor } from './SlotEditor';
import { Badge } from '@/components/ui/Badge';
import { maturityLabel, maturityTone, type PriceMaturity } from '@/lib/priceMaturity';

// ── ItemGridRow — una LÍNEA de la planilla congelada ────────────────────────

type Line = CaseLineRow & { categoryName: string; subtotal: number };

export function ItemGridRow(props: {
  line: Line;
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
  const { line, options, selOpt, selection, minNet, editing, onEdit, onCloseEdit, suppliers, purchaseCase, isPending, lockedCase, onAction, onSaveOrDelete, globalUsdRate, globalUsdMode } = props;
  const mut = useContext(CaseMutateContext);

  // Badge 1: prices count (independent of selection)
  const priceBadge = (() => {
    const n = options.length;
    if (n === 0) return { label: '0 prov.', cls: 'bg-raise text-faint border-line' };
    if (n === 1) return { label: '1 prov.', cls: 'bg-warn-soft text-warn border-warn' };
    if (n === 2) return { label: '2 prov.', cls: 'bg-info-soft text-info border-info' };
    return { label: '3 prov.', cls: 'bg-accent-soft text-accent-ink border-accent' };
  })();

  // Badge 2: selection mode — usa neto efectivo (USD live recalc)
  const selBadge = (() => {
    if (!selection?.selected_option_id) {
      return options.length > 0
        ? { label: 'Sin sel.', cls: 'bg-warn-soft text-warn border-warn' }
        : null;
    }
    if (selection.fixed_manually && selection.reason)
      return { label: 'Fijado', cls: 'bg-info-violet-soft text-info-violet border-transparent' };
    const selEff = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
    if (selOpt && minNet > 0 && selEff > minNet * 1.05)
      return { label: 'Sobrecosto', cls: 'bg-neg-soft text-neg border-neg' };
    if (selOpt && (line.ref_unit_price_ars ?? 0) > 0 && selEff < (line.ref_unit_price_ars ?? 0) * 0.999)
      return { label: 'Ahorro', cls: 'bg-accent-soft text-accent-ink border-accent' };
    return { label: 'OK', cls: 'bg-info-soft text-info border-info' };
  })();

  const isEditing = editing !== null;

  return (
    <>
      <tr className="border-t border-line hover:bg-row-hover">
        <td className="px-2 py-1.5 sticky left-0 bg-surface-2 z-10">
          <div className="flex items-center gap-1.5">
            <div className="font-medium text-fg truncate max-w-[220px]" title={line.designation}>
              {line.designation}
            </div>
            {line.is_component && (
              <span
                title="Cantidad consolidada: incluye componentes de compuestos (ver vista Por compuesto)"
                className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-raise text-muted border border-transparent cursor-help"
              >
                comp.
              </span>
            )}
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-fg">
          {Number.isInteger(line.qty_total) ? line.qty_total.toLocaleString('es-AR') : line.qty_total.toFixed(2)}
        </td>
        <td className="px-1 py-1.5 text-muted">{line.unit_symbol ?? ''}</td>
        {/* Zona referencia congelada — madurez REAL, sin maquillar */}
        <td className="px-1.5 py-1.5 bg-inset">
          <Badge tone={maturityTone(line.ref_maturity as PriceMaturity)}>
            {maturityLabel(line.ref_maturity as PriceMaturity)}
          </Badge>
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-fg font-medium bg-inset">
          {line.ref_unit_price_ars != null ? fmt(line.ref_unit_price_ars) : <span className="text-faint">—</span>}
          {line.ref_currency === 'USD' && line.ref_unit_price_usd != null && (
            <div className="text-[8px] text-faint">({usdTag(line.ref_unit_price_usd)})</div>
          )}
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-faint bg-inset italic">
          {line.ref_unit_price_ars != null ? fmt(line.subtotal) : '—'}
        </td>
        <td className="px-1.5 py-1.5 text-faint truncate max-w-[90px] bg-inset" title={line.ref_supplier_name ?? ''}>
          {line.ref_supplier_name ?? <span className="text-faint">—</span>}
        </td>
        <td className="px-1.5 py-1.5 text-faint truncate max-w-[70px] bg-inset" title={line.brand ?? ''}>
          {line.brand ?? '—'}
        </td>
        <td className="px-1 py-1.5 text-center bg-inset">
          {line.notes ? (
            <span
              title={line.notes}
              className="inline-block text-[8px] rounded px-1 py-0.5 bg-warn-soft text-warn border border-warn cursor-help"
            >
              Obs.
            </span>
          ) : (
            <span className="text-faint">—</span>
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
                'px-2 py-1.5 border-l border-line cursor-pointer hover:bg-row-hover',
                isSel ? 'bg-accent-soft' : '',
                isEditingThis ? 'ring-2 ring-info ring-inset bg-info-soft' : '',
              ].join(' ')}
              onClick={() => !lockedCase && onEdit(slot)}
            >
              {opt ? (
                <div className="space-y-0.5">
                  <div className="font-medium text-fg truncate max-w-[120px]">{opt.supplier_name_snapshot ?? '—'}</div>
                  {(opt.alt_brand || opt.brand) && (
                    <div className="text-[9px] text-muted truncate max-w-[120px]">
                      {opt.alt_brand ? <span className="text-warn">↻ {opt.alt_brand}</span> : opt.brand}
                    </div>
                  )}
                  <div className="text-[10px] tabular-nums text-fg font-medium">
                    {fmt(eff)}
                    {isMin && <span className="ml-1 text-accent-ink">★</span>}
                  </div>
                  {opt.currency === 'USD' && (
                    <div
                      className="text-[9px] tabular-nums text-faint"
                      title={`Bruto: ${fmtUsd(opt.unit_price)} USD · Desc: ${opt.discount_pct ?? 0}% · Neto: ${fmtUsd(netUsdUnit(opt))} USD`}
                    >
                      ({usdTag(netUsdUnit(opt))}{effRate != null ? ` @ ${effRate} ${rateSourceLabel(opt, globalUsdMode)}` : ''})
                    </div>
                  )}
                  {opt.lead_time_days != null && (
                    <div className="text-[9px] text-faint">{opt.lead_time_days}d</div>
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-faint italic">+ cargar</span>
              )}
            </td>
          );
        })}
        <td className="px-2 py-1.5 border-l border-line bg-accent-soft">
          {selOpt ? (
            <div className="space-y-0.5">
              <div className="font-medium text-fg truncate max-w-[140px]">{selOpt.supplier_name_snapshot ?? '—'}</div>
              <div className="text-[10px] tabular-nums text-fg">
                {fmt(effectiveNetArs(selOpt, globalUsdRate) * line.qty_total)}
              </div>
              {selOpt.currency === 'USD' && (
                <div className="text-[9px] tabular-nums text-faint">
                  ({usdTag(netUsdUnit(selOpt) * line.qty_total)} · {rateSourceLabel(selOpt, globalUsdMode)})
                </div>
              )}
              {selection?.fixed_manually && selection.reason && (
                <div className="text-[9px] text-info-violet">Fijado: {REASON_LABEL[selection.reason]}</div>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-faint italic">—</span>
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
                caseId: purchaseCase.id, lineId: line.id,
                optionId: null, fixedManually: false, reason: null, reasonText: null,
              }), () => {
                mut.upsertSelections([{
                  id: selection?.id ?? `tmp-${line.id}`,
                  case_id: purchaseCase.id, line_id: line.id, budget_item_id: null,
                  selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
                }]);
              })}
              className="block mt-1 text-[9px] text-faint hover:text-neg underline"
              title="Limpiar selección y fijación"
            >
              Limpiar
            </button>
          )}
        </td>
      </tr>
      {isEditing && editing != null && (
        <tr>
          <td colSpan={14} className="bg-inset px-4 py-3 border-t border-line">
            <SlotEditor
              key={`${line.id}-slot-${editing}`}
              slot={editing}
              option={options.find((o) => o.slot === editing)}
              line={line}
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
                  lineId: line.id,
                  optionId: opt?.id ?? null,
                  fixedManually: fixed,
                  reason: reason ?? null,
                  reasonText: reasonText ?? null,
                }), () => {
                  mut.upsertSelections([{
                    id: selection?.id ?? `tmp-${line.id}`,
                    case_id: purchaseCase.id, line_id: line.id, budget_item_id: null,
                    selected_option_id: opt?.id ?? null, fixed_manually: fixed,
                    reason: reason ?? null, reason_text: reasonText ?? null,
                  }]);
                });
              }}
              onSave={(payload) => {
                // §3.1 — reflejo INMEDIATO del precio guardado (espejo exacto de
                // lo que el server va a escribir; lib/money para el neto, §7).
                const existing = options.find((o) => o.slot === editing);
                const usdRate = payload.currency === 'USD' ? (payload.usdRate ?? null) : null;
                onSaveOrDelete(() => saveQuoteOption({
                  caseId: purchaseCase.id,
                  lineId: line.id,
                  slot: editing,
                  ...payload,
                }), () => mut.upsertOptions([{
                  id: existing?.id ?? `tmp-${line.id}-${editing}`,
                  case_id: purchaseCase.id, line_id: line.id, budget_item_id: null,
                  slot: editing,
                  supplier_id: payload.supplierId ?? null,
                  supplier_name_snapshot: payload.supplierName?.trim() || null,
                  brand: payload.brand?.trim() || null,
                  alt_brand: payload.altBrand?.trim() || null,
                  currency: payload.currency,
                  unit_price: payload.unitPrice,
                  discount_pct: payload.discountPct,
                  net_price_ars: netPriceArs({
                    unitPrice: payload.unitPrice, discountPct: payload.discountPct,
                    currency: payload.currency, usdRate,
                  }),
                  usd_rate: usdRate,
                  usd_rate_source: payload.currency === 'USD' ? (payload.usdRateSource ?? 'manual') : null,
                  lead_time_days: payload.leadTimeDays ?? null,
                  availability: payload.availability?.trim() || null,
                  notes: payload.notes?.trim() || null,
                  price_date: existing?.price_date ?? new Date().toISOString().slice(0, 10),
                }]));
              }}
              onDelete={(id) => onSaveOrDelete(
                () => deleteQuoteOption(id),
                () => mut.removeOptions((o) => o.id === id),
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

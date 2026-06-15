'use client';

import { Fragment } from 'react';
import { ChevronRight, Plus } from 'lucide-react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { MATURITY_TONE, TONE_BADGE_CLASS, maturityLabel } from '@/lib/priceMaturity';
import { Button } from '@/components/ui/Button';
import {
  calcStatus, pickBestForRow, MoneyDual, fmtDate, COST_LABEL, STATUS_TO_MATURITY,
  BTN_S, EMPTY_COMPOSITE_INFO,
} from './helpers';
import { CompositeItemRow } from './CompositeRows';
import { PriceListView } from './PriceListView';
import { PriceAddForm } from './PriceAddForm';
import { QuickAddForm } from './QuickAddForm';
import type { Item, Supplier, Unit, Price, CompositeInfo } from './types';

// ── ItemsSection ──────────────────────────────────────────────────────────────
export function ItemsSection({
  items, catId, famId, unitMap, supMap, pricesByItem,
  priceViewId, priceFormId, toggleView, toggleForm,
  showQuickAdd, setShowQuickAdd, units, suppliers, usdRateInfo,
  compositeInfoByItemId, onItemCreated,
}: {
  items: Item[];
  catId: string;
  famId: string;
  unitMap: Record<string, string>;
  supMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  priceViewId: string | null;
  priceFormId: string | null;
  toggleView: (id: string) => void;
  toggleForm: (id: string) => void;
  showQuickAdd: boolean;
  setShowQuickAdd: (v: boolean) => void;
  units: Unit[];
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  compositeInfoByItemId: Record<string, CompositeInfo>;
  // Reflejo local del ítem nuevo (sin router.refresh global).
  onItemCreated: (item: Item) => void;
}) {
  return (
    <div className="p-4 space-y-3">
      {/* Quick-add toggle */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] text-faint tabular-nums">
          {items.length} ítem{items.length !== 1 ? 's' : ''} en esta familia
        </p>
        {showQuickAdd ? (
          <Button variant="secondary" size="sm" onClick={() => setShowQuickAdd(false)}>
            Cancelar
          </Button>
        ) : (
          <Button variant="primary" size="sm" onClick={() => setShowQuickAdd(true)}>
            <Plus size={15} strokeWidth={2} aria-hidden className="text-accent" />
            Nuevo ítem
          </Button>
        )}
      </div>

      {showQuickAdd && (
        <QuickAddForm
          catId={catId}
          famId={famId}
          units={units}
          onCreated={onItemCreated}
          onDone={() => setShowQuickAdd(false)}
        />
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-line bg-surface-2 py-12 text-center">
          <p className="text-sm text-faint italic">
            Sin ítems en esta familia. Creá el primero con el botón de arriba.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-line overflow-hidden bg-surface-2">
          <table className="w-full text-xs table-fixed">
            <colgroup>
              <col className="w-auto" />
              <col className="w-[46px]" />
              <col className="w-[84px]" />
              <col className="w-[118px]" />
              <col className="w-[120px]" />
              <col className="w-[118px]" />
              <col className="w-[54px]" />
              <col className="w-[108px]" />
              <col className="w-[140px]" />
            </colgroup>
            <thead>
              <tr className="bg-inset text-muted text-left">
                <th className="px-3 py-2 font-medium">Designación</th>
                <th className="px-3 py-2 font-medium">Un.</th>
                <th className="px-3 py-2 font-medium">Tipo</th>
                <th className="px-3 py-2 font-medium">Estado</th>
                <th className="px-3 py-2 font-medium">Marca</th>
                <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Mejor precio</th>
                <th className="px-3 py-2 font-medium text-right">Prov.</th>
                <th className="px-3 py-2 font-medium">Actualizado</th>
                <th className="px-3 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((item) => {
                // Fase 2.E (B4/B7) — compuesto: readonly + cascada, sin "+ Proveedor".
                if (item.kind === 'composite') {
                  return (
                    <CompositeItemRow
                      key={item.id}
                      item={item}
                      info={compositeInfoByItemId[item.id] ?? EMPTY_COMPOSITE_INFO}
                      expanded={priceViewId === item.id}
                      onToggle={() => toggleView(item.id)}
                      unitMap={unitMap}
                      pricesByItem={pricesByItem}
                      suppliers={suppliers}
                      units={units}
                      usdRateInfo={usdRateInfo}
                    />
                  );
                }
                const itemPrices = pricesByItem[item.id] ?? [];
                const status     = calcStatus(itemPrices);
                const best       = pickBestForRow(itemPrices, item.unit_id ?? null);
                const isOpen     = priceViewId === item.id;
                const provCount  = itemPrices.length > 0
                  ? new Set(itemPrices.map((p) => p.supplier_id ?? '__none__')).size
                  : 0;
                return (
                  <Fragment key={item.id}>
                    <tr
                      onClick={() => toggleView(item.id)}
                      className={`cursor-pointer transition-theme ${isOpen ? 'bg-row-hover' : 'hover:bg-row-hover'}`}
                    >
                      <td className="px-3 py-2 text-fg font-medium truncate" title={item.designation}>
                        <ChevronRight
                          size={13}
                          strokeWidth={2}
                          aria-hidden
                          className={`mr-1.5 inline-block shrink-0 align-[-2px] transition-transform duration-200 ${
                            isOpen ? 'rotate-90 text-accent-ink' : 'text-faint'
                          }`}
                        />
                        {item.designation}
                      </td>
                      <td className="px-3 py-2 font-mono text-muted truncate">
                        {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                      </td>
                      <td className="px-3 py-2 text-muted truncate">
                        {COST_LABEL[item.cost_type]}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[MATURITY_TONE[STATUS_TO_MATURITY[status]]]}`}>
                          {maturityLabel(STATUS_TO_MATURITY[status])}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-faint truncate" title={best?.brand ?? '—'}>
                        {best?.brand ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-medium text-fg text-right whitespace-nowrap">
                        {best ? (
                          <MoneyDual p={best} />
                        ) : itemPrices.length > 0 ? (
                          <span className="text-[10px] text-warn italic font-normal">
                            Solo packs cargados
                          </span>
                        ) : (
                          <span className="text-faint">—</span>
                        )}
                      </td>
                      <td className="px-3 py-2 text-muted text-right tabular-nums whitespace-nowrap">
                        {provCount > 0 ? provCount : <span className="text-faint">—</span>}
                      </td>
                      <td className="px-3 py-2 text-faint tabular-nums truncate">
                        {best ? fmtDate(best.price_date) : '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex gap-1 justify-end">
                          {itemPrices.length > 0 && (
                            <button
                              onClick={(e) => { e.stopPropagation(); toggleView(item.id); }}
                              className={BTN_S}
                            >
                              {isOpen ? 'Cerrar' : `Precios (${itemPrices.length})`}
                            </button>
                          )}
                          <button
                            onClick={(e) => { e.stopPropagation(); toggleForm(item.id); }}
                            className={BTN_S}
                          >
                            {priceFormId === item.id ? 'Cerrar' : '+ Proveedor'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {priceViewId === item.id && (
                      <tr>
                        <td colSpan={9} className="px-4 py-3 bg-inset border-b border-line">
                          <PriceListView
                            prices={itemPrices}
                            supMap={supMap}
                            suppliers={suppliers}
                            usdRateInfo={usdRateInfo}
                            itemUnitSymbol={item.unit_id ? (unitMap[item.unit_id] ?? null) : null}
                            units={units}
                            unitMap={unitMap}
                          />
                        </td>
                      </tr>
                    )}
                    {priceFormId === item.id && (
                      <tr>
                        <td colSpan={9} className="px-4 py-3 bg-warn-soft border-b border-warn">
                          <PriceAddForm
                            itemId={item.id}
                            suppliers={suppliers}
                            usdRateInfo={usdRateInfo}
                            itemUnitSymbol={item.unit_id ? (unitMap[item.unit_id] ?? null) : null}
                            units={units}
                            onDone={() => toggleForm(item.id)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

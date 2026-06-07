'use client';

import { Fragment } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { MATURITY_TONE, TONE_BADGE_CLASS, maturityLabel } from '@/lib/priceMaturity';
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
        <p className="text-[10px] text-faint">
          {items.length} ítem{items.length !== 1 ? 's' : ''} en esta familia
        </p>
        <button
          onClick={() => setShowQuickAdd(!showQuickAdd)}
          className={`rounded border px-2.5 py-1 text-xs transition-theme ${
            showQuickAdd
              ? 'bg-raise text-fg border-line-2'
              : 'border-line-2 text-muted hover:bg-row-hover'
          }`}
        >
          {showQuickAdd ? '✕ Cancelar' : '+ Nuevo ítem'}
        </button>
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
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-inset text-muted text-left">
                <th className="px-3 py-2 font-medium">Designación</th>
                <th className="px-3 py-2 font-medium">Un.</th>
                <th className="px-3 py-2 font-medium">Tipo</th>
                <th className="px-3 py-2 font-medium">Estado</th>
                <th className="px-3 py-2 font-medium">Marca</th>
                <th className="px-3 py-2 font-medium whitespace-nowrap">Mejor precio (ARS)</th>
                <th className="px-3 py-2 font-medium">Proveedor</th>
                <th className="px-3 py-2 font-medium">Fecha</th>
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
                return (
                  <Fragment key={item.id}>
                    <tr className="hover:bg-row-hover">
                      <td className="px-3 py-2 text-fg">{item.designation}</td>
                      <td className="px-3 py-2 font-mono text-muted whitespace-nowrap">
                        {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                      </td>
                      <td className="px-3 py-2 text-muted whitespace-nowrap">
                        {COST_LABEL[item.cost_type]}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[MATURITY_TONE[STATUS_TO_MATURITY[status]]]}`}>
                          {maturityLabel(STATUS_TO_MATURITY[status])}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-faint whitespace-nowrap">
                        {best?.brand ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-fg whitespace-nowrap">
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
                      <td className="px-3 py-2 text-muted whitespace-nowrap">
                        {best?.supplier_id
                          ? (supMap[best.supplier_id] ?? '—')
                          : (best ? 'Sin prov.' : '—')}
                      </td>
                      <td className="px-3 py-2 text-faint whitespace-nowrap">
                        {best ? fmtDate(best.price_date) : '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex gap-1 justify-end">
                          {itemPrices.length > 0 && (
                            <button onClick={() => toggleView(item.id)} className={BTN_S}>
                              {priceViewId === item.id ? 'Cerrar' : `Precios (${itemPrices.length})`}
                            </button>
                          )}
                          <button onClick={() => toggleForm(item.id)} className={BTN_S}>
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

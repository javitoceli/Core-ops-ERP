'use client';

import { Fragment } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { MATURITY_TONE, TONE_BADGE_CLASS, maturityLabel } from '@/lib/priceMaturity';
import {
  calcStatus, pickBestForRow, MoneyDual, STATUS_TO_MATURITY, BTN_S, EMPTY_COMPOSITE_INFO,
} from './helpers';
import { CompositeListRow } from './CompositeRows';
import { PriceListView } from './PriceListView';
import { PriceAddForm } from './PriceAddForm';
import type { Item, Fam, Supplier, Unit, Price, CompositeInfo } from './types';

// ── SearchSection ─────────────────────────────────────────────────────────────
export function SearchSection({
  results, catMap, famMap, unitMap, units, supMap,
  pricesByItem, priceViewId, priceFormId, toggleView, toggleForm, suppliers,
  usdRateInfo, compositeInfoByItemId,
}: {
  results: Item[];
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  // V2.1 — units catálogo para selector de formato del proveedor.
  units: Unit[];
  supMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  priceViewId: string | null;
  priceFormId: string | null;
  toggleView: (id: string) => void;
  toggleForm: (id: string) => void;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  compositeInfoByItemId: Record<string, CompositeInfo>;
}) {
  if (results.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-gray-400 italic">Sin resultados para esa búsqueda.</p>
      </div>
    );
  }

  return (
    <div className="p-4">
      <p className="text-[10px] text-gray-400 mb-2">
        {results.length} resultado{results.length !== 1 ? 's' : ''}
      </p>
      <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 text-gray-500 text-left">
              <th className="px-3 py-2 font-medium">Designación</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Categoría · Familia</th>
              <th className="px-3 py-2 font-medium">Un.</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium">Marca</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Mejor precio (ARS)</th>
              <th className="px-3 py-2 font-medium">Proveedor</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {results.map((item) => {
              // Fase 2.E (B4/B7) — compuesto: fila readonly + cascada, sin "+ Proveedor".
              if (item.kind === 'composite') {
                return (
                  <CompositeListRow
                    key={item.id} item={item}
                    info={compositeInfoByItemId[item.id] ?? EMPTY_COMPOSITE_INFO}
                    catMap={catMap} famMap={famMap} unitMap={unitMap}
                    pricesByItem={pricesByItem} suppliers={suppliers} units={units}
                    usdRateInfo={usdRateInfo}
                    expanded={priceViewId === item.id} onToggle={() => toggleView(item.id)}
                  />
                );
              }
              const itemPrices = pricesByItem[item.id] ?? [];
              const status     = calcStatus(itemPrices);
              const best       = pickBestForRow(itemPrices, item.unit_id ?? null);
              return (
                <Fragment key={item.id}>
                  <tr className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 text-gray-900">{item.designation}</td>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                      {catMap[item.category_id] ?? '—'}
                      {item.family_id && famMap[item.family_id] && (
                        <span className="text-gray-400"> · {famMap[item.family_id].name}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
                      {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[MATURITY_TONE[STATUS_TO_MATURITY[status]]]}`}>
                        {maturityLabel(STATUS_TO_MATURITY[status])}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                      {best?.brand ?? '—'}
                    </td>
                    <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">
                      {best ? (
                        <MoneyDual p={best} />
                      ) : itemPrices.length > 0 ? (
                        <span className="text-[10px] text-amber-600 italic font-normal">
                          Solo packs cargados
                        </span>
                      ) : (
                        <span className="text-gray-300">—</span>
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {best?.supplier_id ? (supMap[best.supplier_id] ?? '—') : (best ? 'Sin prov.' : '—')}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex gap-1 justify-end">
                        {itemPrices.length > 0 && (
                          <button onClick={() => toggleView(item.id)} className={BTN_S}>
                            {priceViewId === item.id ? 'Cerrar' : `Ver (${itemPrices.length})`}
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
                      <td colSpan={8} className="px-4 py-3 bg-sky-50/30 border-b border-sky-100">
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
                      <td colSpan={8} className="px-4 py-3 bg-amber-50/20 border-b border-amber-100">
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
    </div>
  );
}

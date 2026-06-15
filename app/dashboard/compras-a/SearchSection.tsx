'use client';

import { Fragment } from 'react';
import { ChevronRight } from 'lucide-react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { MATURITY_TONE, maturityLabel } from '@/lib/priceMaturity';
import { Badge } from '@/components/ui/Badge';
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
        <p className="text-sm text-faint italic">Sin resultados para esa búsqueda.</p>
      </div>
    );
  }

  return (
    <div className="p-4">
      <p className="text-[10px] text-faint mb-2 tabular-nums">
        {results.length} resultado{results.length !== 1 ? 's' : ''}
      </p>
      <div className="rounded-lg border border-line overflow-hidden bg-surface-2">
        <table className="w-full text-xs table-fixed">
          <colgroup>
            <col className="w-auto" />
            <col className="w-[180px]" />
            <col className="w-[46px]" />
            <col className="w-[118px]" />
            <col className="w-[120px]" />
            <col className="w-[118px]" />
            <col className="w-[54px]" />
            <col className="w-[140px]" />
          </colgroup>
          <thead>
            <tr className="bg-inset text-muted text-left">
              <th className="px-3 py-2 font-medium">Designación</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Categoría · Familia</th>
              <th className="px-3 py-2 font-medium">Un.</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium">Marca</th>
              <th className="px-3 py-2 font-medium text-right whitespace-nowrap">Mejor precio</th>
              <th className="px-3 py-2 font-medium text-right">Prov.</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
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
                    <td className="px-3 py-2 text-muted truncate">
                      {catMap[item.category_id] ?? '—'}
                      {item.family_id && famMap[item.family_id] && (
                        <span className="text-faint"> · {famMap[item.family_id].name}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-muted truncate">
                      {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <Badge tone={MATURITY_TONE[STATUS_TO_MATURITY[status]]}>
                        {maturityLabel(STATUS_TO_MATURITY[status])}
                      </Badge>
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
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex gap-1 justify-end">
                        {itemPrices.length > 0 && (
                          <button
                            onClick={(e) => { e.stopPropagation(); toggleView(item.id); }}
                            className={BTN_S}
                          >
                            {isOpen ? 'Cerrar' : `Ver (${itemPrices.length})`}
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
                      <td colSpan={8} className="px-4 py-3 bg-inset border-b border-line">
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
                      <td colSpan={8} className="px-4 py-3 bg-warn-soft border-b border-warn">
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

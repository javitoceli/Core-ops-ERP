'use client';

import { useState, useEffect, useContext } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { updateSupplierPrice, getCatalogItemUsage } from './actions';
import { PriceMutationContext } from './PriceMutationContext';
import { fmtPrice, BTN_S } from './helpers';
import type { Supplier, Unit, Price } from './types';

// ── PriceEditForm ────────────────────────────────────────────────────────────
// Edición inline de un supplier_price activo. Reusa el shape visual de
// PriceAddForm pero llama a updateSupplierPrice y prepoblá los defaults
// con la fila existente. Si el usuario solo cambia metadata (proveedor,
// marca, notes), la action mantiene price_date original — no infla la
// vigencia artificialmente.
export function PriceEditForm({
  price, suppliers, usdRateInfo, onDone, onError, itemUnitSymbol, units,
}: {
  price: Price;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  onDone: () => void;
  // Fase 2.G (B2) — el error se reporta al padre (el form se cierra optimista).
  onError?: (msg: string) => void;
  itemUnitSymbol?: string | null;
  units: Unit[];
}) {
  const [unitPrice, setUnitPrice] = useState(String(price.unit_price));
  const [discPct,   setDiscPct]   = useState(String(price.discount_pct));
  const [currency,  setCurrency]  = useState(price.currency);
  const [usdRate,   setUsdRate]   = useState(price.usd_rate ? String(price.usd_rate) : '');

  // Fase 2.G (B4) — la fecha se refresca a hoy cuando cambia el monto (dato
  // económico), salvo que el usuario la edite a mano. Antes el form mandaba la
  // fecha vieja siempre, y el precio quedaba "actualizado" con fecha caduca.
  const todayStr = new Date().toISOString().slice(0, 10);
  const [priceDate,   setPriceDate]   = useState(price.price_date);
  const [dateTouched, setDateTouched] = useState(false);
  const economicChangedLocal =
    (parseFloat(unitPrice) || 0) !== Number(price.unit_price) ||
    (parseFloat(discPct) || 0) !== Number(price.discount_pct) ||
    currency !== price.currency ||
    (parseFloat(usdRate) || 0) !== Number(price.usd_rate ?? 0);
  const effectiveDate = dateTouched ? priceDate : (economicChangedLocal ? todayStr : price.price_date);

  // Fase 2.H (B12) — aviso NO bloqueante: si el ítem se usa en otros compuestos/
  // revisiones, el cambio de precio impacta en todos (el precio vive en el
  // catálogo). Se consulta el uso al abrir el form (una sola vez).
  const [usage, setUsage] = useState<{ recipes: number; budgetItems: number } | null>(null);
  useEffect(() => {
    let active = true;
    getCatalogItemUsage(price.catalog_item_id)
      .then((u) => { if (active) setUsage(u); })
      .catch(() => {});
    return () => { active = false; };
  }, [price.catalog_item_id]);
  const shared = !!usage && (usage.recipes + usage.budgetItems) > 0;

  const netPrice = (parseFloat(unitPrice) || 0) * (1 - (parseFloat(discPct) || 0) / 100);
  const arsEquiv = currency === 'USD' && usdRate
    ? netPrice * (parseFloat(usdRate) || 0)
    : null;

  const mutatePrices = useContext(PriceMutationContext);
  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // Fase 2.G (B2) — optimista: cerrar el form al instante (no congelar la UI
    // esperando el round-trip); persistir en background. Si el server falla, el
    // error se muestra en el banner del padre (PriceView). El precio editado se
    // refleja en el estado local (sin router.refresh global).
    onDone();
    void (async () => {
      const r = await updateSupplierPrice(price.id, fd);
      if (r.error) { onError?.(r.error); return; }
      if (r.price) mutatePrices({ kind: 'update', price: r.price as unknown as Price });
    })();
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Editar precio
      </p>
      {shared && usage && (
        <p
          className="mb-2 rounded border border-amber-200 bg-amber-50/60 px-2 py-1.5 text-[10px] text-amber-800"
          data-testid="shared-component-warning"
        >
          Este ítem se usa en{usage.recipes > 0 ? ` ${usage.recipes} composición${usage.recipes !== 1 ? 'es' : ''}` : ''}
          {usage.recipes > 0 && usage.budgetItems > 0 ? ' y' : ''}
          {usage.budgetItems > 0 ? ` ${usage.budgetItems} ítem${usage.budgetItems !== 1 ? 's' : ''} de revisión` : ''}.
          El cambio de precio impacta en todos.
        </p>
      )}
      <form onSubmit={onSubmit}>
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Proveedor</label>
            <select name="supplier_id" className={SEL} defaultValue={price.supplier_id ?? ''}>
              <option value="">Sin proveedor</option>
              {suppliers.filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Marca</label>
            <input name="brand" maxLength={100} defaultValue={price.brand ?? ''} className={IN} />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Moneda</label>
            <select
              name="currency"
              className={SEL}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio informado *</label>
            <input
              name="unit_price"
              type="number"
              step="0.01"
              min="0"
              required
              className={IN}
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Desc. %</label>
            <input
              name="discount_pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className={IN}
              value={discPct}
              onChange={(e) => setDiscPct(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio neto</label>
            <div className="w-full rounded border border-gray-200 bg-gray-50 px-2 py-1.5 text-xs font-mono text-gray-700">
              {fmtPrice(netPrice, currency)}
            </div>
          </div>
        </div>

        {currency === 'USD' && (
          <div className="mt-2 mb-2 flex gap-3 items-end rounded border border-amber-200 bg-amber-50/60 p-2">
            <div className="w-36">
              <label className="block text-[10px] text-gray-600 mb-1 font-medium">
                Cotización USD * <span className="text-gray-400 font-normal">(ARS por USD)</span>
              </label>
              <input
                name="usd_rate"
                type="number"
                step="0.01"
                min="0.01"
                required
                className={IN}
                value={usdRate}
                onChange={(e) => setUsdRate(e.target.value)}
              />
              {usdRateInfo.available && usdRateInfo.rate && (
                <button
                  type="button"
                  onClick={() => setUsdRate(String(usdRateInfo.rate))}
                  className="mt-1 text-[10px] text-amber-700 underline hover:text-amber-900"
                >
                  Usar oficial: {usdRateInfo.rate}
                </button>
              )}
            </div>
            <div className="flex-1">
              <p className="text-[10px] text-gray-500 mb-1">Equivalente ARS (precio neto)</p>
              <div className="w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-xs font-mono font-medium text-amber-800">
                {arsEquiv !== null ? fmtPrice(arsEquiv, 'ARS') : '—'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Fecha</label>
            <input
              name="price_date"
              type="date"
              value={effectiveDate}
              onChange={(e) => { setDateTouched(true); setPriceDate(e.target.value); }}
              className={IN}
            />
            <p className="mt-0.5 text-[9px] text-gray-400">
              {economicChangedLocal && !dateTouched
                ? 'Cambió el monto → fecha actualizada a hoy.'
                : 'Si solo cambia metadata, mantenemos esta fecha.'}
            </p>
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Observación</label>
            <input name="notes" maxLength={300} defaultValue={price.notes ?? ''} className={IN} />
          </div>
        </div>

        {/* V2.1 — variante / formato de venta del proveedor (opcional, desde catálogo). */}
        <div className="mt-2 mb-1 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4 rounded border border-gray-100 bg-gray-50/40 px-2 py-2">
          <div className="col-span-full text-[10px] text-gray-600">
            ¿El proveedor vende en pack/rollo/caja? <span className="text-gray-400 italic">(opcional)</span>
            {itemUnitSymbol && (
              <span className="text-gray-400">
                {' '}— si vende por {itemUnitSymbol} suelto, dejá &ldquo;Por unidad base&rdquo;.
              </span>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Formato de venta</label>
            <select name="pack_unit_id" defaultValue={price.pack_unit_id ?? ''} className={SEL}>
              <option value="">— Por unidad base —</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            {price.pack_size_label && !price.pack_unit_id && (
              <p className="mt-0.5 text-[9px] text-amber-600">
                Legacy: &ldquo;{price.pack_size_label}&rdquo;. Elegí unidad para migrar.
              </p>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">
              ¿Cuántos <span className="font-mono text-gray-700">{itemUnitSymbol ?? 'u base'}</span> trae cada pack?
            </label>
            <input
              name="pack_quantity" type="number" step="0.01" min="0.01"
              defaultValue={price.pack_quantity != null ? String(price.pack_quantity) : ''}
              placeholder="ej: 100"
              className={IN}
            />
            <p className="mt-0.5 text-[9px] text-gray-400">
              Cambiarlo re-pinea budget_items en revisiones editables.
            </p>
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2 flex items-center gap-2 pt-1">
            <button type="submit" className={BTN}>
              Guardar cambios
            </button>
            <button type="button" onClick={onDone} className={BTN_S}>
              Cancelar
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}

'use client';

import { useState, useEffect, useContext } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { updateSupplierPrice, getCatalogItemUsage } from './actions';
import { PriceMutationContext } from './PriceMutationContext';
import { fmtPrice, fmtArsInt, BTN_S } from './helpers';
import { priceLoadWarning, type PriceLoadWarning } from '@/lib/priceGuards';
import { Modal } from '@/components/ui/Modal';
import type { Supplier, Unit, Price } from './types';

// ── PriceEditForm ────────────────────────────────────────────────────────────
// Edición inline de un supplier_price activo. Reusa el shape visual de
// PriceAddForm pero llama a updateSupplierPrice y prepoblá los defaults
// con la fila existente. Si el usuario solo cambia metadata (proveedor,
// marca, notes), la action mantiene price_date original — no infla la
// vigencia artificialmente.
export function PriceEditForm({
  price, suppliers, usdRateInfo, onDone, onError, itemUnitSymbol, units, currentBestArs,
}: {
  price: Price;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  onDone: () => void;
  // Fase 2.G (B2) — el error se reporta al padre (el form se cierra optimista).
  onError?: (msg: string) => void;
  itemUnitSymbol?: string | null;
  units: Unit[];
  // Tanda 5c — menor precio comparable actual del ítem (ARS por unidad base).
  // Si se pasa, el submit se intercepta cuando el valor editado es groseramente
  // atípico (faltó un cero / valor ≥4×) y se pide confirmación ANTES del cierre
  // optimista. Sin la prop → sin guarda.
  currentBestArs?: number | null;
}) {
  const [unitPrice, setUnitPrice] = useState(String(price.unit_price));
  const [discPct,   setDiscPct]   = useState(String(price.discount_pct));
  const [currency,  setCurrency]  = useState(price.currency);
  const [packQty,   setPackQty]   = useState(price.pack_quantity != null ? String(price.pack_quantity) : '');

  // 058 — la cotización NO se tipea: el peso de un precio USD se deriva SIEMPRE
  // del dólar oficial vivo (el server la resuelve; acá sólo display informativo).
  const liveRate = usdRateInfo.available && usdRateInfo.rate ? usdRateInfo.rate : null;

  // Fase 2.G (B4) — la fecha se refresca a hoy cuando cambia el monto (dato
  // económico), salvo que el usuario la edite a mano. Antes el form mandaba la
  // fecha vieja siempre, y el precio quedaba "actualizado" con fecha caduca.
  // 058 — el movimiento del dólar NO es cambio económico (no reinicia el reloj).
  const todayStr = new Date().toISOString().slice(0, 10);
  const [priceDate,   setPriceDate]   = useState(price.price_date);
  const [dateTouched, setDateTouched] = useState(false);
  const economicChangedLocal =
    (parseFloat(unitPrice) || 0) !== Number(price.unit_price) ||
    (parseFloat(discPct) || 0) !== Number(price.discount_pct) ||
    currency !== price.currency;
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
  const arsEquiv = currency === 'USD' && liveRate
    ? netPrice * liveRate
    : null;

  // Tanda 5c — neto por unidad base en ARS del valor editado, con las MISMAS
  // reglas que `comparableArs` (neto·tasa oficial viva si USD; /pack si pack > 1).
  const netArsTyped = currency === 'USD'
    ? netPrice * (liveRate ?? 0)
    : netPrice;
  const packN = parseFloat(packQty) || 0;
  const newPerBaseArs = packN > 1 ? netArsTyped / packN : netArsTyped;
  const [warn, setWarn] = useState<PriceLoadWarning | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  // FormData capturada al interceptar por warning, para reenviar al confirmar.
  const [pendingFd, setPendingFd] = useState<FormData | null>(null);

  const mutatePrices = useContext(PriceMutationContext);

  function save(fd: FormData) {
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

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    // Tanda 5c — el chequeo va ARRIBA del cierre optimista: si el valor es
    // groseramente atípico y aún no se confirmó, abrir el modal y NO cerrar el
    // form ni guardar. No cambia la resolución de precios.
    if (!confirmed) {
      const w = priceLoadWarning(newPerBaseArs, currentBestArs ?? null);
      if (w) { setWarn(w); setPendingFd(fd); return; }
    }
    save(fd);
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
        Editar precio
      </p>
      {shared && usage && (
        <p
          className="mb-2 rounded border border-warn bg-warn-soft px-2 py-1.5 text-[10px] text-warn"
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
            <label className="block text-[10px] text-muted mb-1">Proveedor</label>
            <select name="supplier_id" className={SEL} defaultValue={price.supplier_id ?? ''}>
              <option value="">Sin proveedor</option>
              {suppliers.filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-muted mb-1">Marca</label>
            <input name="brand" maxLength={100} defaultValue={price.brand ?? ''} className={IN} />
          </div>
          <div>
            <label className="block text-[10px] text-muted mb-1">Moneda</label>
            <select
              name="currency"
              className={SEL}
              value={currency}
              onChange={(e) => { setConfirmed(false); setCurrency(e.target.value); }}
            >
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-muted mb-1">Precio informado *</label>
            <input
              name="unit_price"
              type="number"
              step="0.01"
              min="0"
              required
              className={IN}
              value={unitPrice}
              onChange={(e) => { setConfirmed(false); setUnitPrice(e.target.value); }}
            />
          </div>
          <div>
            <label className="block text-[10px] text-muted mb-1">Desc. %</label>
            <input
              name="discount_pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className={IN}
              value={discPct}
              onChange={(e) => { setConfirmed(false); setDiscPct(e.target.value); }}
            />
          </div>
          <div>
            <label className="block text-[10px] text-muted mb-1">Precio neto</label>
            <div className="w-full rounded border border-line bg-inset px-2 py-1.5 text-xs tabular-nums text-fg">
              {fmtPrice(netPrice, currency)}
            </div>
          </div>
        </div>

        {/* 058 — informativo, sin input: el peso sigue al dólar oficial vivo. */}
        {currency === 'USD' && (
          <div className="mt-2 mb-2 flex gap-3 items-end rounded border border-warn bg-warn-soft p-2">
            <div className="w-40">
              <p className="text-[10px] text-muted mb-1 font-medium">
                Dólar oficial vigente <span className="text-faint font-normal">(ARS por USD)</span>
              </p>
              <div className="w-full rounded border border-warn bg-surface-2 px-2 py-1.5 text-xs tabular-nums font-medium text-fg">
                {liveRate != null ? `$ ${liveRate.toLocaleString('es-AR')}` : 'No disponible'}
              </div>
              <p className="mt-1 text-[9px] text-faint">
                {liveRate != null
                  ? `Fuente: ${usdRateInfo.source}`
                  : 'Fuente caída: se usará la última cotización guardada.'}
              </p>
            </div>
            <div className="flex-1">
              <p className="text-[10px] text-muted mb-1">Equivalente ARS hoy (precio neto)</p>
              <div className="w-full rounded border border-warn bg-surface-2 px-2 py-1.5 text-xs tabular-nums font-medium text-warn">
                {arsEquiv !== null ? fmtPrice(arsEquiv, 'ARS') : '—'}
              </div>
              <p className="mt-1 text-[9px] text-faint">
                Se guarda el precio en USD; el peso sigue al dólar oficial del día.
              </p>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] text-muted mb-1">Fecha</label>
            <input
              name="price_date"
              type="date"
              value={effectiveDate}
              onChange={(e) => { setDateTouched(true); setPriceDate(e.target.value); }}
              className={IN}
            />
            <p className="mt-0.5 text-[9px] text-faint">
              {economicChangedLocal && !dateTouched
                ? 'Cambió el monto → fecha actualizada a hoy.'
                : 'Si solo cambia metadata, mantenemos esta fecha.'}
            </p>
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-muted mb-1">Observación</label>
            <input name="notes" maxLength={300} defaultValue={price.notes ?? ''} className={IN} />
          </div>
        </div>

        {/* V2.1 — variante / formato de venta del proveedor (opcional, desde catálogo). */}
        <div className="mt-2 mb-1 grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4 rounded border border-line bg-inset px-2 py-2">
          <div className="col-span-full text-[10px] text-muted">
            ¿El proveedor vende en pack/rollo/caja? <span className="text-faint italic">(opcional)</span>
            {itemUnitSymbol && (
              <span className="text-faint">
                {' '}— si vende por {itemUnitSymbol} suelto, dejá &ldquo;Por unidad base&rdquo;.
              </span>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-muted mb-1">Formato de venta</label>
            <select name="pack_unit_id" defaultValue={price.pack_unit_id ?? ''} className={SEL}>
              <option value="">— Por unidad base —</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            {price.pack_size_label && !price.pack_unit_id && (
              <p className="mt-0.5 text-[9px] text-warn">
                Legacy: &ldquo;{price.pack_size_label}&rdquo;. Elegí unidad para migrar.
              </p>
            )}
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-muted mb-1">
              ¿Cuántos <span className="text-fg">{itemUnitSymbol ?? 'u base'}</span> trae cada pack?
            </label>
            <input
              name="pack_quantity" type="number" step="0.01" min="0.01"
              value={packQty}
              onChange={(e) => { setConfirmed(false); setPackQty(e.target.value); }}
              placeholder="ej: 100"
              className={IN}
            />
            <p className="mt-0.5 text-[9px] text-faint">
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

      {/* Tanda 5c — aviso anti-error: el precio editado es groseramente atípico
          vs el menor comparable actual. El chequeo corre ANTES del cierre
          optimista, así que el form sigue abierto mientras el modal está visible.
          "Revisar" cierra sin guardar; "Sí, es correcto" marca confirmado y
          reenvía el guardado capturado (que recién ahí dispara el onDone optimista). */}
      {warn && (
        <Modal onClose={() => { setWarn(null); setPendingFd(null); }} ariaLabel="Revisá el precio">
          <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-sm">
            <h3 className="text-sm font-semibold text-fg mb-1">Revisá el precio</h3>
            <p className="text-xs text-muted mb-3">
              El menor precio actual es{' '}
              <span className="font-medium text-fg tabular-nums">{fmtArsInt(currentBestArs ?? 0)}</span>.
              Estás cargando{' '}
              <span className="font-medium text-fg tabular-nums">{fmtArsInt(newPerBaseArs)}</span>{' '}
              (<span className="tabular-nums">{warn.pct}%</span> {warn.kind === 'drop' ? 'menor' : 'mayor'}). ¿Es correcto?
            </p>
            <div className="flex justify-end gap-2">
              <button
                type="button"
                onClick={() => { setWarn(null); setPendingFd(null); }}
                className="text-xs text-muted hover:text-fg px-2 py-1.5"
              >
                Revisar
              </button>
              <button
                type="button"
                onClick={() => {
                  const fd = pendingFd;
                  setConfirmed(true);
                  setWarn(null);
                  setPendingFd(null);
                  if (fd) save(fd);
                }}
                className={BTN}
              >
                Sí, es correcto
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

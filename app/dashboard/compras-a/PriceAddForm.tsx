'use client';

import { useState, useEffect, useContext } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { addSupplierPrice } from './actions';
import { PriceMutationContext } from './PriceMutationContext';
import { fmtPrice, fmtArsInt, BTN_S } from './helpers';
import { priceLoadWarning, type PriceLoadWarning } from '@/lib/priceGuards';
import { Modal } from '@/components/ui/Modal';
import type { Supplier, Unit, Price } from './types';

// ── PriceAddForm ──────────────────────────────────────────────────────────────
// Form unificado para alta y carga desde solicitud:
//   · sin requestItemId: alta libre.
//   · con requestItemId: la action server-side propaga el precio al budget_item
//     solicitante y revalida OT (ver compras-a/actions.ts addSupplierPrice).
export function PriceAddForm({
  itemId, suppliers, onDone, onSaved, requestItemId, usdRateInfo, itemUnitSymbol, units,
  lockedSupplierId, lockedSupplierName, defaultPackUnitId, lockedBrand, allowVariant,
  currentBestArs,
}: {
  itemId: string;
  suppliers: Supplier[];
  onDone: () => void;
  // Fase 2.J (regresión) — reflejo "solo lo que cambió": el caller marca al
  // instante los price_request_items que el trigger resolvió (ids exactos), en
  // vez de adivinar por catalog_item_id (que causaba falso resuelto + rollback).
  onSaved?: (resolvedItemIds: string[]) => void;
  requestItemId?: string;
  usdRateInfo: UsdRateInfo;
  // V2 stabilization — unidad base para clarificar labels de variante.
  itemUnitSymbol?: string | null;
  // V2.1 — catálogo de unidades para selector de formato del proveedor.
  units: Unit[];
  // V2.2 — cuando el flujo es "+ Formato" dentro de un proveedor ya
  // existente, el supplier viene fijo y NO se muestra el selector.
  lockedSupplierId?: string | null;
  lockedSupplierName?: string | null;
  // V2.4 — preseleccionar formato pedido por OT cuando se abre desde
  // una solicitud con unit_symbol_snapshot que es un formato (no base).
  defaultPackUnitId?: string | null;
  // Fase 2.E (B7) — marca fijada por OT en un componente de receta o en una
  // solicitud de cómputo simple: Compras carga el precio de ESA marca y no
  // puede cambiarla por defecto.
  lockedBrand?: string;
  // 2.K — Variante: cuando el form se abre desde una solicitud de ítem SIMPLE
  // (no componente de receta), Compras puede asignar OTRA marca. Tildar el
  // checkbox habilita el input de marca y, al guardar, la action server-side
  // resuelve el pedido con esa marca y la propaga a los hermanos de la revisión
  // que pedían la marca original. Para componentes de receta: false (la marca
  // fija del componente vive en catálogo, no se reasigna por pedido).
  allowVariant?: boolean;
  // Tanda 5c — menor precio comparable actual del ítem (ARS por unidad base,
  // = pb[0]?.ars de PriceListView). Si se pasa, el submit se intercepta cuando
  // el valor tipeado es groseramente atípico (faltó un cero / valor ≥4×) y se
  // pide confirmación. Los call-sites que no la pasan → sin guarda.
  currentBestArs?: number | null;
}) {
  const [unitPrice, setUnitPrice] = useState('');
  const [discPct,   setDiscPct]   = useState('0');
  const [packQty,   setPackQty]   = useState('');
  const [currency,  setCurrency]  = useState('ARS');
  // Pre-poblamos con cotización oficial vía dolarapi (venta) cuando el form
  // arranca en USD. El usuario puede sobrescribir manualmente. No hay
  // persistencia auto/manual a nivel fila (ver USD global en deudas).
  const [usdRate,   setUsdRate]   = useState(
    usdRateInfo.available && usdRateInfo.rate ? String(usdRateInfo.rate) : ''
  );
  const [error,     setError]     = useState<string | null>(null);
  // Fase 2.J (regresión) — `saving` simple (no useTransition): la escritura se
  // awaitea; al confirmar, el form se CIERRA al instante (urgente, no detrás de
  // un router.refresh pesado) y el caller refleja sólo lo que cambió. El botón
  // queda deshabilitado mientras guarda → reintentar no duplica.
  const [saving,    setSaving]    = useState(false);
  const mutatePrices = useContext(PriceMutationContext);

  // 2.K — Asignar variante: solo significativo si el form está bloqueado a una
  // marca (lockedBrand) Y el caller permite variante (allowVariant=true, p. ej.
  // solicitudes de ítems simples). Tildado → el input "Marca" se habilita vacío
  // y la action resuelve el pedido con la nueva marca propagando a hermanos.
  const variantEligible = !!lockedBrand && !!allowVariant;
  const [variantOn, setVariantOn] = useState(false);
  // Si cambia el contexto (otro request_item, otra marca pedida): resetear.
  useEffect(() => { setVariantOn(false); }, [requestItemId, lockedBrand]);

  const netPrice = (parseFloat(unitPrice) || 0) * (1 - (parseFloat(discPct) || 0) / 100);
  const arsEquiv = currency === 'USD' && usdRate
    ? netPrice * (parseFloat(usdRate) || 0)
    : null;
  const today    = new Date().toISOString().slice(0, 10);

  // Tanda 5c — guarda anti-error: neto por unidad base en ARS del valor tipeado,
  // con las MISMAS reglas que `comparableArs` (neto = informado·(1−desc/100); si
  // USD → ·usd_rate; si pack > 1 → /pack). Si es groseramente atípico vs el menor
  // comparable actual, se intercepta el submit y se pide confirmación.
  const netArsTyped = currency === 'USD'
    ? netPrice * (parseFloat(usdRate) || 0)
    : netPrice;
  const packN = parseFloat(packQty) || 0;
  const newPerBaseArs = packN > 1 ? netArsTyped / packN : netArsTyped;
  const [warn, setWarn] = useState<PriceLoadWarning | null>(null);
  const [confirmed, setConfirmed] = useState(false);
  // Tanda 5c — FormData capturada al interceptar el submit por warning, para
  // reenviar el guardado al confirmar desde el modal (los valores no cambian:
  // tocar cualquier campo resetea `confirmed` y cierra el warning).
  const [pendingFd, setPendingFd] = useState<FormData | null>(null);

  function save(fd: FormData) {
    setSaving(true);
    // Plain async (NO useTransition): así el cierre del form (onDone) es una
    // actualización URGENTE que se ve al instante, no queda detrás del refetch.
    (async () => {
      const r = await addSupplierPrice(fd);
      if ('error' in r && r.error) { setSaving(false); setError(r.error); return; }
      // Reflejo local "solo lo que cambió" (sin router.refresh global):
      //  · agregar el precio nuevo al estado → aparece al instante en la lista de
      //    proveedores y en los radios de la cascada;
      //  · marcar los price_request_items que el trigger 029 resolvió (ids exactos
      //    devueltos por el server → sin falso "resuelto"+rollback).
      const newPrice = ('price' in r ? r.price : null);
      if (newPrice) mutatePrices({ kind: 'add', price: newPrice as unknown as Price });
      const resolvedIds = ('resolvedItemIds' in r ? r.resolvedItemIds : []) ?? [];
      onSaved?.(resolvedIds);
      onDone();
    })();
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (saving) return; // idempotencia: ya hay un guardado en curso
    setError(null);
    const fd = new FormData(e.currentTarget);
    // 2.K — Validación variant: con el toggle tildado la marca DEBE venir tipeada
    // (no podemos resolver el pedido con marca vacía + propagar a hermanos).
    if (variantEligible && variantOn) {
      const brandTyped = ((fd.get('brand') as string) ?? '').trim();
      if (!brandTyped) {
        setError('Marca requerida cuando asignás variante');
        return;
      }
    }
    // Tanda 5c — si el valor es groseramente atípico y el usuario aún no
    // confirmó, abrir el modal y NO guardar. No cambia la resolución de precios.
    if (!confirmed) {
      const w = priceLoadWarning(newPerBaseArs, currentBestArs ?? null);
      if (w) { setWarn(w); setPendingFd(fd); return; }
    }
    save(fd);
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
        {lockedSupplierId
          ? <>Agregar formato / precio · <span className="text-fg normal-case tracking-normal">{lockedSupplierName ?? 'proveedor'}</span></>
          : 'Agregar proveedor (con su primer formato/precio)'}
        {itemUnitSymbol && (
          <span className="ml-2 text-muted normal-case tracking-normal font-normal">
            · unidad base del ítem: <span className="font-mono font-medium text-fg">{itemUnitSymbol}</span>
          </span>
        )}
      </p>
      {!lockedSupplierId && suppliers.length === 0 && (
        <p className="mb-2 text-[10px] text-warn bg-warn-soft border border-warn rounded px-2 py-1">
          No hay proveedores. Cerrá este panel, abrí &quot;Proveedores&quot; y creá uno primero.
        </p>
      )}
      <form onSubmit={onSubmit}>
        <input type="hidden" name="catalog_item_id" value={itemId} />
        {requestItemId && (
          <input type="hidden" name="request_item_id" value={requestItemId} />
        )}
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          {lockedSupplierId ? (
            <input type="hidden" name="supplier_id" value={lockedSupplierId} />
          ) : (
            <div className="col-span-2">
              <label className="block text-[10px] text-muted mb-1">Proveedor *</label>
              <select name="supplier_id" className={SEL} defaultValue="" required>
                <option value="">— Elegí proveedor —</option>
                {suppliers.filter((s) => s.active).map((s) => (
                  <option key={s.id} value={s.id}>{s.name}</option>
                ))}
              </select>
            </div>
          )}
          <div className={lockedSupplierId ? 'col-span-2' : ''}>
            <label className="block text-[10px] text-muted mb-1">Marca</label>
            {lockedBrand && !variantOn ? (
              // Marca pedida por OT — readonly. Si variantEligible, debajo se
              // muestra el toggle para asignar variante.
              <>
                <input type="hidden" name="brand" value={lockedBrand} />
                <input
                  value={lockedBrand}
                  readOnly
                  title="Marca fijada por Oficina Técnica"
                  className={`${IN} bg-raise text-muted cursor-not-allowed`}
                />
              </>
            ) : variantEligible && variantOn ? (
              // Variante: input habilitado, vacío y requerido. La marca pedida
              // original viaja al server vía el flag `variant` (no como hidden).
              <input
                name="brand"
                maxLength={100}
                placeholder="Otra marca (variante)"
                required
                className={`${IN} border-violet-300 focus:border-violet-500`}
                autoFocus
              />
            ) : (
              <input name="brand" maxLength={100} placeholder="Opcional" className={IN} />
            )}
            {variantEligible && (
              <label className="mt-1 flex items-center gap-1.5 text-[10px] text-violet-700 cursor-pointer select-none">
                <input
                  type="checkbox"
                  checked={variantOn}
                  onChange={(e) => setVariantOn(e.target.checked)}
                  className="accent-violet-600"
                />
                Asignar variante (otra marca)
              </label>
            )}
            {variantEligible && variantOn && (
              <p className="mt-1 text-[9px] text-violet-700">
                Cierra el pedido con esta marca y la propaga a los ítems hermanos
                de la revisión que pedían <span className="font-medium">{lockedBrand}</span>.
              </p>
            )}
            <input type="hidden" name="variant" value={variantEligible && variantOn ? 'true' : 'false'} />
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
              placeholder="0,00"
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
            <div className="w-full rounded border border-line bg-inset px-2 py-1.5 text-xs font-mono text-fg">
              {unitPrice ? fmtPrice(netPrice, currency) : '—'}
            </div>
          </div>
        </div>

        {/* Bloque cotización USD — solo visible cuando la moneda es USD */}
        {currency === 'USD' && (
          <div className="mt-2 mb-2 flex gap-3 items-end rounded border border-warn bg-warn-soft p-2">
            <div className="w-36">
              <label className="block text-[10px] text-muted mb-1 font-medium">
                Cotización USD * <span className="text-faint font-normal">(ARS por USD)</span>
              </label>
              <input
                name="usd_rate"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="Ej: 1450"
                className={IN}
                value={usdRate}
                onChange={(e) => { setConfirmed(false); setUsdRate(e.target.value); }}
              />
              {usdRateInfo.available && usdRateInfo.rate && (
                <button
                  type="button"
                  onClick={() => { setConfirmed(false); setUsdRate(String(usdRateInfo.rate)); }}
                  className="mt-1 text-[10px] text-warn underline hover:brightness-110"
                >
                  Usar oficial: {usdRateInfo.rate}
                </button>
              )}
            </div>
            <div className="flex-1">
              <p className="text-[10px] text-muted mb-1">Equivalente ARS (precio neto)</p>
              <div className="w-full rounded border border-warn bg-surface-2 px-2 py-1.5 text-xs font-mono font-medium text-warn">
                {arsEquiv !== null && unitPrice ? fmtPrice(arsEquiv, 'ARS') : '—'}
              </div>
              {usdRateInfo.available && (
                <p className="mt-1 text-[9px] text-faint">
                  Oficial vigente: {usdRateInfo.source}
                </p>
              )}
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] text-muted mb-1">Fecha *</label>
            <input
              name="price_date"
              type="date"
              defaultValue={today}
              required
              className={IN}
            />
          </div>

          <div className="col-span-2">
            <label className="block text-[10px] text-muted mb-1">Observación</label>
            <input name="notes" maxLength={300} placeholder="Opcional" className={IN} />
          </div>
        </div>

        {/* V2.1 — variante / formato de venta del proveedor (opcional).
            El formato se elige desde Catálogo (catalog_units), no texto libre.
            Si la unidad que querés no existe, hay que crearla primero en Catálogo. */}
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
            <select name="pack_unit_id" defaultValue={defaultPackUnitId ?? ''} className={SEL}>
              <option value="">— Por unidad base —</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            <p className="mt-0.5 text-[9px] text-faint">
              Desde catálogo. Si falta, crearla en Catálogo.
            </p>
          </div>
          <div className="col-span-2">
            <label className="block text-[10px] text-muted mb-1">
              ¿Cuántos <span className="font-mono text-fg">{itemUnitSymbol ?? 'u base'}</span> trae cada pack?
            </label>
            <input
              name="pack_quantity" type="number" step="0.01" min="0.01"
              placeholder="ej: 100"
              className={IN}
              value={packQty}
              onChange={(e) => { setConfirmed(false); setPackQty(e.target.value); }}
            />
          </div>
        </div>

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2 flex items-center gap-2 pt-1">
            <button type="submit" disabled={saving} className={BTN}>
              {saving ? 'Guardando…' : 'Guardar precio'}
            </button>
            <button type="button" onClick={onDone} className={BTN_S}>
              Cancelar
            </button>
          </div>
        </div>
        {error && <p className="mt-1.5 text-[10px] text-neg">{error}</p>}
      </form>

      {/* Tanda 5c — aviso anti-error: el precio tipeado es groseramente atípico
          vs el menor comparable actual. "Revisar" cierra sin guardar; "Sí, es
          correcto" marca confirmado y reenvía el guardado capturado. */}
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

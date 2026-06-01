'use client';

import { useState, useTransition, useContext, Fragment } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { deletePrice, deactivatePrice } from './actions';
import { PriceMutationContext } from './PriceMutationContext';
import { fmtPrice, fmtDate } from './helpers';
import { PriceAddForm } from './PriceAddForm';
import { PriceEditForm } from './PriceEditForm';
import type { Supplier, Unit, Price } from './types';

// ── PriceListView V2 base ──────────────────────────────────────────────────
// Precios agrupados por proveedor. Dentro de cada grupo, una fila por variante
// (formato de venta: metro, rollo, bobina, etc). Si la variante tiene
// pack_quantity > 0, se muestra el equivalente por unidad base junto al precio.
//
// is_min_price se mantiene como ESTRELLA en la fila ganadora (sin cambio de
// trigger). Para variantes con pack distinto, el ganador absoluto puede no
// coincidir con el ganador per-base — esto es intencional y conservador.
export function PriceListView({
  prices, supMap, suppliers, usdRateInfo, itemUnitSymbol, units, unitMap,
}: {
  prices: Price[];
  supMap: Record<string, string>;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  // V2 stabilization — unidad base del ítem (desde catalog_items.unit_id).
  // Se muestra en el header del grupo y como "Formato" implícito de variantes
  // sin pack, para no confundir la unidad base con un formato de venta.
  itemUnitSymbol: string | null;
  // V2.1 — catálogo de unidades para selector de formato del proveedor.
  units: Unit[];
  // V2.1 — id → symbol para resolver pack_unit_id en display.
  unitMap: Record<string, string>;
}) {
  // useTransition idiomático para el "pending" de eliminar/desactivar (acción
  // puntual, no una estrategia optimista que compita): el reflejo en la lista va
  // por PriceMutationContext (estado local), sin router.refresh global.
  const [pending, start] = useTransition();
  const mutatePrices = useContext(PriceMutationContext);
  const [err,     setErr] = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  // V2.2 — supplierId del grupo donde el usuario clickeó "+ Formato".
  // Render inline PriceAddForm con lockedSupplierId para que no vuelva a
  // pedir proveedor (ya estamos dentro de ese bloque).
  const [addFormatFor, setAddFormatFor] = useState<{ supplierId: string; supplierName: string } | null>(null);
  // itemId derivado de la primera fila — todas comparten catalog_item.
  const itemId = prices[0]?.catalog_item_id ?? null;

  // Fase 2.H (B5) — "Eliminar" (no "Desactivar"): elimina de verdad si el precio
  // no está en uso; si está pinneado en revisiones, abre una alerta con la lista
  // y ofrece marcarlo "sin precio" (desactivar) en vez de borrarlo silenciosamente.
  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [inUseModal, setInUseModal] = useState<{ priceId: string; count: number; revisions: string[] } | null>(null);

  function confirmDelete() {
    const id = confirmDeleteId;
    if (!id) return;
    setConfirmDeleteId(null);
    start(async () => {
      const r = await deletePrice(id);
      if ('error' in r && r.error) { setErr(r.error); return; }
      if ('inUse' in r && r.inUse) {
        setInUseModal({ priceId: id, count: r.count, revisions: r.revisions ?? [] });
        return;
      }
      mutatePrices({ kind: 'remove', id }); // borrado → sale de la lista al instante
    });
  }
  function handleMarkNoPrice() {
    const id = inUseModal?.priceId;
    if (!id) return;
    setInUseModal(null);
    start(async () => {
      const r = await deactivatePrice(id);
      if (r?.error) { setErr(r.error); return; }
      mutatePrices({ kind: 'remove', id }); // desactivado → sale de la lista (active-only)
    });
  }

  // Agrupar por supplier_id. null → "Sin proveedor".
  type SupplierGroup = { id: string | null; name: string; rows: Price[] };
  const groups: SupplierGroup[] = (() => {
    const map = new Map<string, SupplierGroup>();
    for (const p of prices) {
      const key = p.supplier_id ?? '__none__';
      const name = p.supplier_id ? (supMap[p.supplier_id] ?? '—') : 'Sin proveedor';
      if (!map.has(key)) map.set(key, { id: p.supplier_id, name, rows: [] });
      map.get(key)!.rows.push(p);
    }
    // Orden interno por precio neto absoluto ARS asc.
    for (const g of map.values()) {
      g.rows.sort((a, b) => {
        const aA = a.currency === 'USD' && a.usd_rate && a.net_price != null
          ? a.net_price * a.usd_rate
          : (a.net_price ?? 0);
        const bA = b.currency === 'USD' && b.usd_rate && b.net_price != null
          ? b.net_price * b.usd_rate
          : (b.net_price ?? 0);
        return aA - bA;
      });
    }
    // Orden de grupos: el que tiene el min_price arriba, luego por nombre.
    return Array.from(map.values()).sort((a, b) => {
      const aHasMin = a.rows.some((r) => r.is_min_price);
      const bHasMin = b.rows.some((r) => r.is_min_price);
      if (aHasMin !== bHasMin) return aHasMin ? -1 : 1;
      return a.name.localeCompare(b.name);
    });
  })();

  const hasActiveOfficial = prices.some((p) => !p.source || p.source === 'oficial');

  return (
    <div>
      <div className="flex items-baseline justify-between mb-2">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
          Precios por proveedor
        </p>
        {itemUnitSymbol && (
          <p className="text-[10px] text-gray-500">
            Unidad base del ítem: <span className="font-mono font-medium text-gray-700">{itemUnitSymbol}</span>
            <span className="text-gray-400"> · los formatos del proveedor (rollo/caja/etc.) no la reemplazan.</span>
          </p>
        )}
      </div>
      {err && <p className="mb-2 text-[10px] text-red-600">{err}</p>}
      {groups.length === 0 ? (
        <p className="text-[11px] text-gray-400 italic">Sin precios cargados.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.id ?? '__none__'} className="rounded border border-gray-200 overflow-hidden">
              <div className="px-3 py-1.5 bg-gray-50 border-b border-gray-200 flex items-center gap-2">
                <span className="text-xs font-semibold text-gray-800">{g.name}</span>
                <span className="text-[10px] text-gray-400">
                  {g.rows.length} formato{g.rows.length !== 1 ? 's' : ''}
                </span>
                {g.rows.some((r) => r.is_min_price) && (
                  <span className="text-[10px] text-emerald-600 font-medium">★ mejor precio</span>
                )}
                {g.id && itemId && (
                  <button
                    type="button"
                    onClick={() => {
                      const gid = g.id as string;
                      setAddFormatFor(
                        addFormatFor?.supplierId === gid ? null : { supplierId: gid, supplierName: g.name }
                      );
                    }}
                    className="ml-auto text-[10px] rounded border border-emerald-300 bg-emerald-50 px-2 py-0.5 text-emerald-700 hover:bg-emerald-100 transition-colors"
                  >
                    {addFormatFor?.supplierId === g.id ? 'Cerrar' : '+ Formato'}
                  </button>
                )}
              </div>
              {addFormatFor?.supplierId === g.id && itemId && (
                <div className="px-3 py-3 bg-emerald-50/30 border-b border-emerald-100">
                  <PriceAddForm
                    itemId={itemId}
                    suppliers={suppliers}
                    usdRateInfo={usdRateInfo}
                    itemUnitSymbol={itemUnitSymbol}
                    units={units}
                    lockedSupplierId={g.id}
                    lockedSupplierName={g.name}
                    onDone={() => setAddFormatFor(null)}
                  />
                </div>
              )}
              <div className="overflow-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-gray-400 text-left border-b border-gray-100">
                      <th className="px-3 py-1 font-medium whitespace-nowrap">Formato</th>
                      <th className="px-3 py-1 font-medium">Marca</th>
                      <th className="px-3 py-1 font-medium">Mon.</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">P. informado</th>
                      <th className="px-3 py-1 font-medium">Desc.</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">P. neto</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">≈ /unidad base</th>
                      <th className="px-3 py-1 font-medium whitespace-nowrap">Fecha</th>
                      <th className="px-3 py-1 font-medium">Obs.</th>
                      <th className="px-3 py-1 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-gray-100">
                    {g.rows.map((p) => {
                      const isOficial = !p.source || p.source === 'oficial';
                      const subordinated = !isOficial && hasActiveOfficial;
                      const isEditing = editingId === p.id;
                      const netArs = p.currency === 'USD' && p.usd_rate && p.net_price != null
                        ? p.net_price * p.usd_rate
                        : (p.net_price ?? 0);
                      const hasPack = !!p.pack_quantity && p.pack_quantity > 0;
                      const perBaseArs = hasPack && p.pack_quantity ? netArs / p.pack_quantity : null;
                      return (
                        <Fragment key={p.id}>
                          <tr className={
                            p.is_min_price
                              ? 'bg-emerald-50/40'
                              : subordinated
                                ? 'bg-gray-50/40 text-gray-400'
                                : !isOficial ? 'bg-amber-50/30' : ''
                          }>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              {(() => {
                                // V2.1 — fuente de verdad: pack_unit_id (FK catalog_units).
                                // Fallback: pack_size_label (legacy). Sino: unidad base del ítem.
                                const packSym = p.pack_unit_id ? unitMap[p.pack_unit_id] : null;
                                if (packSym) {
                                  return (
                                    <span className="text-violet-700 font-medium">
                                      {packSym}
                                      {p.pack_quantity && p.pack_quantity > 1 && (
                                        <span className="text-gray-500"> × {p.pack_quantity}</span>
                                      )}
                                    </span>
                                  );
                                }
                                if (p.pack_size_label && p.pack_size_label.trim() !== '') {
                                  return <span className="text-violet-700 font-medium">{p.pack_size_label}</span>;
                                }
                                if (itemUnitSymbol) {
                                  return <span className="text-gray-600 font-mono">{itemUnitSymbol}</span>;
                                }
                                return <span className="text-gray-400 italic">simple</span>;
                              })()}
                              {p.is_min_price && (
                                <span className="ml-1 text-[9px] text-emerald-600 font-bold">★</span>
                              )}
                              {!isOficial && (
                                <span className={`ml-1 text-[9px] border rounded px-1 py-0.5 font-medium ${
                                  subordinated
                                    ? 'text-gray-500 border-gray-200 bg-gray-50'
                                    : 'text-amber-700 border-amber-300 bg-amber-50'
                                }`}>
                                  {p.source === 'manual_ot' ? (subordinated ? 'OT (ref.)' : 'OT') : (p.source ?? '?')}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-gray-500">{p.brand || '—'}</td>
                            <td className="px-3 py-1.5 font-mono text-gray-500">{p.currency}</td>
                            <td className="px-3 py-1.5 font-mono text-gray-700 whitespace-nowrap">
                              {p.unit_price.toLocaleString('es-AR', {
                                minimumFractionDigits: 2, maximumFractionDigits: 2,
                              })}
                            </td>
                            <td className="px-3 py-1.5 text-gray-500">
                              {p.discount_pct > 0 ? `${p.discount_pct}%` : '—'}
                            </td>
                            <td className="px-3 py-1.5 font-mono font-medium text-gray-900 whitespace-nowrap">
                              {fmtPrice(p.net_price, p.currency)}
                              {p.currency === 'USD' && p.usd_rate && p.net_price !== null && (
                                <div className="text-[9px] text-gray-400">
                                  ≈ {fmtPrice(netArs, 'ARS')}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-emerald-700 whitespace-nowrap">
                              {perBaseArs != null ? (
                                <>
                                  <span>{fmtPrice(perBaseArs, 'ARS')}</span>
                                  <span className="text-[9px] text-gray-400 ml-0.5">/u base</span>
                                </>
                              ) : (
                                <span className="text-gray-300">—</span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-gray-400 whitespace-nowrap">
                              {fmtDate(p.price_date)}
                            </td>
                            <td className="px-3 py-1.5 text-gray-400 max-w-[140px] truncate">
                              {p.notes || '—'}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              <div className="flex gap-1 justify-end">
                                <button
                                  onClick={() => setEditingId((cur) => (cur === p.id ? null : p.id))}
                                  disabled={pending}
                                  className="rounded border border-gray-300 px-2 py-0.5 text-[10px] text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50"
                                >
                                  {isEditing ? 'Cerrar' : 'Editar'}
                                </button>
                                <button
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  disabled={pending}
                                  className="rounded border border-red-200 px-2 py-0.5 text-[10px] text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                                >
                                  Eliminar
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isEditing && (
                            <tr>
                              <td colSpan={10} className="py-3 px-2 bg-amber-50/20 border-y border-amber-100">
                                <PriceEditForm
                                  price={p}
                                  suppliers={suppliers}
                                  usdRateInfo={usdRateInfo}
                                  itemUnitSymbol={itemUnitSymbol}
                                  units={units}
                                  onDone={() => setEditingId(null)}
                                  onError={setErr}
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
          ))}
        </div>
      )}

      {/* Fase 2.H (B5) — confirmación de eliminación (reemplaza window.confirm). */}
      {confirmDeleteId && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => setConfirmDeleteId(null)}>
          <div className="bg-white rounded-lg border border-gray-200 p-4 w-full max-w-sm" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-gray-900 mb-1">Eliminar precio</h3>
            <p className="text-xs text-gray-500 mb-3">
              Se elimina el precio del catálogo. Si está en uso en alguna revisión, te avisamos antes.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-gray-500 hover:text-gray-900 px-2 py-1.5">Cancelar</button>
              <button onClick={confirmDelete} disabled={pending} className="rounded bg-red-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-red-700 disabled:opacity-40">Eliminar</button>
            </div>
          </div>
        </div>
      )}

      {/* Fase 2.H (B5) — alerta de uso: el precio está pinneado en revisiones. */}
      {inUseModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30" onClick={() => setInUseModal(null)}>
          <div className="bg-white rounded-lg border border-gray-200 p-4 w-full max-w-md" onClick={(e) => e.stopPropagation()}>
            <h3 className="text-sm font-semibold text-gray-900 mb-1">Precio en uso</h3>
            <p className="text-xs text-gray-600 mb-2">
              Este precio se usa en {inUseModal.count} ítem{inUseModal.count !== 1 ? 's' : ''} de revisión
              {inUseModal.revisions.length > 0 ? ':' : '.'} No se elimina silenciosamente.
            </p>
            {inUseModal.revisions.length > 0 && (
              <ul className="mb-3 max-h-28 overflow-y-auto text-[11px] text-gray-500 list-disc pl-4">
                {inUseModal.revisions.map((r) => <li key={r}>{r}</li>)}
              </ul>
            )}
            <p className="text-[11px] text-gray-500 mb-3">
              Podés marcarlo como <strong>sin precio</strong> (se desactiva; los compuestos que lo usan quedan
              &ldquo;Incompletos&rdquo; y los técnicos lo ven al computar).
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setInUseModal(null)} className="text-xs text-gray-500 hover:text-gray-900 px-2 py-1.5">Cancelar</button>
              <button onClick={handleMarkNoPrice} disabled={pending} className="rounded bg-amber-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-amber-700 disabled:opacity-40">
                Marcar sin precio
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

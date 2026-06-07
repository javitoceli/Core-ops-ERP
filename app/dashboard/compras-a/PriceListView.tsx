'use client';

import { useState, useTransition, useContext, Fragment } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { deletePrice, deactivatePrice } from './actions';
import { PriceMutationContext } from './PriceMutationContext';
import { fmtPrice, fmtDate } from './helpers';
import { PriceAddForm } from './PriceAddForm';
import { PriceEditForm } from './PriceEditForm';
import type { Supplier, Unit, Price } from './types';
import { Modal } from '@/components/ui/Modal';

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
        <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
          Precios por proveedor
        </p>
        {itemUnitSymbol && (
          <p className="text-[10px] text-muted">
            Unidad base del ítem: <span className="font-mono font-medium text-fg">{itemUnitSymbol}</span>
            <span className="text-faint"> · los formatos del proveedor (rollo/caja/etc.) no la reemplazan.</span>
          </p>
        )}
      </div>
      {err && <p className="mb-2 text-[10px] text-neg">{err}</p>}
      {groups.length === 0 ? (
        <p className="text-[11px] text-faint italic">Sin precios cargados.</p>
      ) : (
        <div className="space-y-3">
          {groups.map((g) => (
            <div key={g.id ?? '__none__'} className="rounded border border-line overflow-hidden">
              <div className="px-3 py-1.5 bg-inset border-b border-line flex items-center gap-2">
                <span className="text-xs font-semibold text-fg">{g.name}</span>
                <span className="text-[10px] text-faint">
                  {g.rows.length} formato{g.rows.length !== 1 ? 's' : ''}
                </span>
                {g.rows.some((r) => r.is_min_price) && (
                  <span className="text-[10px] text-accent-ink font-medium">★ mejor precio</span>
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
                    className="ml-auto text-[10px] rounded border border-accent bg-accent-soft px-2 py-0.5 text-accent-ink hover:brightness-110 transition-theme"
                  >
                    {addFormatFor?.supplierId === g.id ? 'Cerrar' : '+ Formato'}
                  </button>
                )}
              </div>
              {addFormatFor?.supplierId === g.id && itemId && (
                <div className="px-3 py-3 bg-accent-soft border-b border-accent">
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
                    <tr className="text-faint text-left border-b border-line">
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
                  <tbody className="divide-y divide-line">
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
                              ? 'bg-accent-soft'
                              : subordinated
                                ? 'bg-raise text-faint'
                                : !isOficial ? 'bg-warn-soft' : ''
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
                                        <span className="text-muted"> × {p.pack_quantity}</span>
                                      )}
                                    </span>
                                  );
                                }
                                if (p.pack_size_label && p.pack_size_label.trim() !== '') {
                                  return <span className="text-violet-700 font-medium">{p.pack_size_label}</span>;
                                }
                                if (itemUnitSymbol) {
                                  return <span className="text-muted font-mono">{itemUnitSymbol}</span>;
                                }
                                return <span className="text-faint italic">simple</span>;
                              })()}
                              {p.is_min_price && (
                                <span className="ml-1 text-[9px] text-accent-ink font-bold">★</span>
                              )}
                              {!isOficial && (
                                <span className={`ml-1 text-[9px] border rounded px-1 py-0.5 font-medium ${
                                  subordinated
                                    ? 'text-muted border-line bg-raise'
                                    : 'text-warn border-warn bg-warn-soft'
                                }`}>
                                  {p.source === 'manual_ot' ? (subordinated ? 'OT (ref.)' : 'OT') : (p.source ?? '?')}
                                </span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-muted">{p.brand || '—'}</td>
                            <td className="px-3 py-1.5 font-mono text-muted">{p.currency}</td>
                            <td className="px-3 py-1.5 font-mono text-fg whitespace-nowrap">
                              {p.unit_price.toLocaleString('es-AR', {
                                minimumFractionDigits: 2, maximumFractionDigits: 2,
                              })}
                            </td>
                            <td className="px-3 py-1.5 text-muted">
                              {p.discount_pct > 0 ? `${p.discount_pct}%` : '—'}
                            </td>
                            <td className="px-3 py-1.5 font-mono font-medium text-fg whitespace-nowrap">
                              {fmtPrice(p.net_price, p.currency)}
                              {p.currency === 'USD' && p.usd_rate && p.net_price !== null && (
                                <div className="text-[9px] text-faint">
                                  ≈ {fmtPrice(netArs, 'ARS')}
                                </div>
                              )}
                            </td>
                            <td className="px-3 py-1.5 font-mono text-accent-ink whitespace-nowrap">
                              {perBaseArs != null ? (
                                <>
                                  <span>{fmtPrice(perBaseArs, 'ARS')}</span>
                                  <span className="text-[9px] text-faint ml-0.5">/u base</span>
                                </>
                              ) : (
                                <span className="text-faint">—</span>
                              )}
                            </td>
                            <td className="px-3 py-1.5 text-faint whitespace-nowrap">
                              {fmtDate(p.price_date)}
                            </td>
                            <td className="px-3 py-1.5 text-faint max-w-[140px] truncate">
                              {p.notes || '—'}
                            </td>
                            <td className="px-3 py-1.5 whitespace-nowrap">
                              <div className="flex gap-1 justify-end">
                                <button
                                  onClick={() => setEditingId((cur) => (cur === p.id ? null : p.id))}
                                  disabled={pending}
                                  className="rounded border border-line-2 px-2 py-0.5 text-[10px] text-muted hover:bg-row-hover transition-theme disabled:opacity-50"
                                >
                                  {isEditing ? 'Cerrar' : 'Editar'}
                                </button>
                                <button
                                  onClick={() => setConfirmDeleteId(p.id)}
                                  disabled={pending}
                                  className="rounded border border-neg-soft px-2 py-0.5 text-[10px] text-neg hover:bg-neg-soft transition-theme disabled:opacity-50"
                                >
                                  Eliminar
                                </button>
                              </div>
                            </td>
                          </tr>
                          {isEditing && (
                            <tr>
                              <td colSpan={10} className="py-3 px-2 bg-warn-soft border-y border-warn">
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
        <Modal onClose={() => setConfirmDeleteId(null)} ariaLabel="Eliminar precio">
          <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-sm">
            <h3 className="text-sm font-semibold text-fg mb-1">Eliminar precio</h3>
            <p className="text-xs text-muted mb-3">
              Se elimina el precio del catálogo. Si está en uso en alguna revisión, te avisamos antes.
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setConfirmDeleteId(null)} className="text-xs text-muted hover:text-fg px-2 py-1.5">Cancelar</button>
              <button onClick={confirmDelete} disabled={pending} className="rounded bg-neg px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40">Eliminar</button>
            </div>
          </div>
        </Modal>
      )}

      {/* Fase 2.H (B5) — alerta de uso: el precio está pinneado en revisiones. */}
      {inUseModal && (
        <Modal onClose={() => setInUseModal(null)} ariaLabel="Precio en uso">
          <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-md">
            <h3 className="text-sm font-semibold text-fg mb-1">Precio en uso</h3>
            <p className="text-xs text-muted mb-2">
              Este precio se usa en {inUseModal.count} ítem{inUseModal.count !== 1 ? 's' : ''} de revisión
              {inUseModal.revisions.length > 0 ? ':' : '.'} No se elimina silenciosamente.
            </p>
            {inUseModal.revisions.length > 0 && (
              <ul className="mb-3 max-h-28 overflow-y-auto text-[11px] text-muted list-disc pl-4">
                {inUseModal.revisions.map((r) => <li key={r}>{r}</li>)}
              </ul>
            )}
            <p className="text-[11px] text-muted mb-3">
              Podés marcarlo como <strong>sin precio</strong> (se desactiva; los compuestos que lo usan quedan
              &ldquo;Incompletos&rdquo; y los técnicos lo ven al computar).
            </p>
            <div className="flex justify-end gap-2">
              <button onClick={() => setInUseModal(null)} className="text-xs text-muted hover:text-fg px-2 py-1.5">Cancelar</button>
              <button onClick={handleMarkNoPrice} disabled={pending} className="rounded bg-warn px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40">
                Marcar sin precio
              </button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

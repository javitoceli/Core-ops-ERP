'use client';

import { useState, useTransition, useContext, Fragment } from 'react';
import { Star, Plus, Pencil, Trash2 } from 'lucide-react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { deletePrice, deactivatePrice } from './actions';
import { PriceMutationContext } from './PriceMutationContext';
import { fmtPrice, fmtDate, fmtArsInt, providerBests } from './helpers';
import { PriceAddForm } from './PriceAddForm';
import { PriceEditForm } from './PriceEditForm';
import { PriceDispersion } from '@/components/ui/charts/PriceDispersion';
import type { Supplier, Unit, Price } from './types';
import { Modal } from '@/components/ui/Modal';

// ── PriceListView V2 base ──────────────────────────────────────────────────
// Detalle del ítem: resumen + dispersión + un GLOBO por proveedor (idioma OT).
// Precios agrupados por proveedor. Dentro de cada globo, una fila por variante
// (formato de venta: metro, rollo, bobina, etc). Si la variante tiene
// pack_quantity > 0, se muestra el equivalente por unidad base junto al precio.
//
// is_min_price se mantiene como ESTRELLA en la fila ganadora (sin cambio de
// trigger). Para variantes con pack distinto, el ganador absoluto puede no
// coincidir con el ganador per-base — esto es intencional y conservador.
export function PriceListView({
  prices, itemId, supMap, suppliers, usdRateInfo, itemUnitSymbol, itemUnitId, units, unitMap,
}: {
  prices: Price[];
  // Tanda 3a — catalog_item.id del ítem abierto. Se pasa por prop (no se deriva
  // de prices[0]) para que el alta funcione también con 0 precios cargados:
  // el footer "Agregar proveedor" necesita el itemId aun cuando no hay filas.
  itemId: string;
  supMap: Record<string, string>;
  suppliers: Supplier[];
  usdRateInfo: UsdRateInfo;
  // V2 stabilization — unidad base del ítem (desde catalog_items.unit_id).
  // Se muestra en el header del grupo y como "Formato" implícito de variantes
  // sin pack, para no confundir la unidad base con un formato de venta.
  itemUnitSymbol: string | null;
  // Tanda 3a — id de la unidad base del ítem (para resumen + dispersión, que
  // sólo comparan ofertas en la unidad base via providerBests).
  itemUnitId: string | null;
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
  // Tanda 3a — footer "Agregar proveedor": PriceAddForm SIN lock (alta de
  // proveedor nuevo / primer precio del ítem desde el detalle).
  const [showAddProvider, setShowAddProvider] = useState(false);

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

  // Tanda 3a — resumen + dispersión: mejor comparable por proveedor (unidad base).
  const pb = providerBests(prices, itemUnitId, supMap);
  const summN = pb.length;
  const summBest = pb[0]?.ars;
  const summMax = pb[pb.length - 1]?.ars;
  const summAhorro = (summMax != null && summMax > 0 && summBest != null && summN > 1)
    ? Math.round((summMax - summBest) / summMax * 100)
    : 0;

  // Precio del grupo = menor neto ARS de sus filas (las filas vienen ordenadas asc).
  function groupArs(g: SupplierGroup): number {
    const p = g.rows[0];
    if (!p) return 0;
    return p.currency === 'USD' && p.usd_rate && p.net_price != null
      ? p.net_price * p.usd_rate
      : (p.net_price ?? 0);
  }

  return (
    <div>
      <div className="flex items-baseline justify-between gap-3 mb-3 flex-wrap">
        <div className="flex items-baseline gap-3 flex-wrap">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
            Ofertas por proveedor
          </p>
          {summN >= 1 ? (
            <p className="text-[11px] text-muted">
              <span className="tabular-nums text-fg">{summN}</span> proveedor{summN !== 1 ? 'es' : ''}
              {summBest != null && (
                <>
                  {' · '}mejor <span className="tabular-nums text-fg">{fmtArsInt(summBest)}</span>
                </>
              )}
              {summN > 1 && summMax != null && (
                <>
                  {' · '}
                  <span className="text-accent-ink font-semibold">
                    ahorro <span className="tabular-nums">{summAhorro}%</span> vs más caro (
                    <span className="tabular-nums">{fmtArsInt(summMax)}</span>)
                  </span>
                </>
              )}
            </p>
          ) : (
            <p className="text-[11px] text-faint italic">Sin ofertas comparables en la unidad base.</p>
          )}
        </div>
        {itemUnitSymbol && (
          <p className="text-[10px] text-faint">
            unidad base: <span className="font-medium text-muted">{itemUnitSymbol}</span>
            <span> · sólo compiten ofertas en la misma unidad base</span>
          </p>
        )}
      </div>
      {err && <p className="mb-2 text-[10px] text-neg">{err}</p>}

      <PriceDispersion points={pb} />

      {groups.length === 0 ? (
        <p className="text-[11px] text-faint italic">Sin precios cargados.</p>
      ) : (
        <div className="flex flex-col gap-2.5">
          {groups.map((g) => {
            const groupHasMin = g.rows.some((r) => r.is_min_price);
            return (
              <div
                key={g.id ?? '__none__'}
                className={`rounded-card border bg-surface overflow-hidden transition-theme ${
                  groupHasMin ? 'border-win' : 'border-line'
                }`}
              >
                <div className="flex items-center gap-2.5 px-3 py-2 bg-surface-2 border-b border-line">
                  <span className="text-[13px] font-semibold text-fg">{g.name}</span>
                  <span className="text-[11px] text-faint tabular-nums">
                    {g.rows.length} formato{g.rows.length !== 1 ? 's' : ''}
                  </span>
                  {groupHasMin && (
                    <span className="inline-flex items-center gap-1 text-[10.5px] font-semibold text-accent-ink">
                      <Star size={11} strokeWidth={2} aria-hidden className="text-accent" />
                      mejor precio
                    </span>
                  )}
                  <span className="ml-auto flex items-center gap-2.5">
                    <span className="text-[14px] font-bold tabular-nums text-fg">
                      {fmtPrice(groupArs(g), 'ARS')}
                    </span>
                    {g.id && itemId && (
                      <button
                        type="button"
                        onClick={() => {
                          const gid = g.id as string;
                          setAddFormatFor(
                            addFormatFor?.supplierId === gid ? null : { supplierId: gid, supplierName: g.name }
                          );
                        }}
                        className="inline-flex items-center gap-1 rounded-btn border border-cta-border bg-accent-soft px-2.5 py-1 text-[11px] font-semibold text-accent-ink hover:brightness-110 transition-theme"
                      >
                        {addFormatFor?.supplierId === g.id ? (
                          'Cerrar'
                        ) : (
                          <>
                            <Plus size={12} strokeWidth={2} aria-hidden />
                            Formato
                          </>
                        )}
                      </button>
                    )}
                  </span>
                </div>
                {addFormatFor?.supplierId === g.id && itemId && (
                  <div className="px-3 py-3 bg-accent-soft border-b border-cta-border">
                    <PriceAddForm
                      itemId={itemId}
                      suppliers={suppliers}
                      usdRateInfo={usdRateInfo}
                      itemUnitSymbol={itemUnitSymbol}
                      units={units}
                      lockedSupplierId={g.id}
                      lockedSupplierName={g.name}
                      currentBestArs={pb[0]?.ars ?? null}
                      onDone={() => setAddFormatFor(null)}
                    />
                  </div>
                )}
                <div className="overflow-auto">
                  <table className="w-full text-xs table-fixed">
                    {/* Anchos compartidos entre TODOS los globos: colgroup idéntico
                        + table-fixed → las columnas caen alineadas verticalmente de
                        un globo al siguiente (Obs. absorbe el sobrante). */}
                    <colgroup>
                      <col className="w-[150px]" /> {/* Formato */}
                      <col className="w-[112px]" /> {/* Marca */}
                      <col className="w-[48px]" />  {/* Mon. */}
                      <col className="w-[104px]" /> {/* P. informado */}
                      <col className="w-[60px]" />  {/* Desc. */}
                      <col className="w-[116px]" /> {/* P. neto */}
                      <col className="w-[122px]" /> {/* ≈ /unidad base */}
                      <col className="w-[78px]" />  {/* Fecha */}
                      <col />                        {/* Obs. (flex) */}
                      <col className="w-[64px]" />  {/* acciones */}
                    </colgroup>
                    <thead>
                      <tr className="text-faint text-left border-b border-line">
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide whitespace-nowrap">Formato</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide">Marca</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide">Mon.</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide whitespace-nowrap">P. informado</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide">Desc.</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide whitespace-nowrap">P. neto</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide whitespace-nowrap">≈ /unidad base</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide whitespace-nowrap">Fecha</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide">Obs.</th>
                        <th className="px-3 py-1.5 font-semibold uppercase text-[9.5px] tracking-wide"></th>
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
                                ? 'bg-win-soft'
                                : subordinated
                                  ? 'bg-raise text-faint'
                                  : !isOficial ? 'bg-warn-soft' : ''
                            }>
                              <td className="px-3 py-1.5 whitespace-nowrap overflow-hidden">
                                {(() => {
                                  // V2.1 — fuente de verdad: pack_unit_id (FK catalog_units).
                                  // Fallback: pack_size_label (legacy). Sino: unidad base del ítem.
                                  const packSym = p.pack_unit_id ? unitMap[p.pack_unit_id] : null;
                                  if (packSym) {
                                    return (
                                      <span className="text-info-violet font-semibold">
                                        {packSym}
                                        {p.pack_quantity && p.pack_quantity > 1 && (
                                          <span className="text-muted tabular-nums"> × {p.pack_quantity}</span>
                                        )}
                                      </span>
                                    );
                                  }
                                  if (p.pack_size_label && p.pack_size_label.trim() !== '') {
                                    return <span className="text-info-violet font-semibold">{p.pack_size_label}</span>;
                                  }
                                  if (itemUnitSymbol) {
                                    return <span className="text-muted">{itemUnitSymbol}</span>;
                                  }
                                  return <span className="text-faint italic">simple</span>;
                                })()}
                                {p.is_min_price && (
                                  <Star size={10} strokeWidth={2} aria-hidden className="ml-1 inline-block align-[-1px] text-accent" />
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
                              <td className="px-3 py-1.5 text-muted truncate" title={p.brand || undefined}>{p.brand || '—'}</td>
                              <td className="px-3 py-1.5 text-muted">{p.currency}</td>
                              <td className="px-3 py-1.5 tabular-nums text-fg whitespace-nowrap">
                                {p.unit_price.toLocaleString('es-AR', {
                                  minimumFractionDigits: 2, maximumFractionDigits: 2,
                                })}
                              </td>
                              <td className="px-3 py-1.5 text-muted tabular-nums">
                                {p.discount_pct > 0 ? `${p.discount_pct}%` : '—'}
                              </td>
                              <td className="px-3 py-1.5 tabular-nums font-medium text-fg whitespace-nowrap">
                                {fmtPrice(p.net_price, p.currency)}
                                {p.currency === 'USD' && p.usd_rate && p.net_price !== null && (
                                  <div className="text-[9px] text-faint tabular-nums">
                                    ≈ {fmtPrice(netArs, 'ARS')}
                                  </div>
                                )}
                              </td>
                              <td className="px-3 py-1.5 tabular-nums text-accent-ink whitespace-nowrap">
                                {perBaseArs != null ? (
                                  <>
                                    <span>{fmtPrice(perBaseArs, 'ARS')}</span>
                                    <span className="text-[9px] text-faint ml-0.5">/u base</span>
                                  </>
                                ) : (
                                  <span className="text-faint">—</span>
                                )}
                              </td>
                              <td className="px-3 py-1.5 text-faint tabular-nums whitespace-nowrap">
                                {fmtDate(p.price_date)}
                              </td>
                              <td className="px-3 py-1.5 text-faint truncate" title={p.notes || undefined}>
                                {p.notes || '—'}
                              </td>
                              <td className="px-3 py-1.5 whitespace-nowrap">
                                <div className="flex gap-1 justify-end">
                                  <button
                                    onClick={() => setEditingId((cur) => (cur === p.id ? null : p.id))}
                                    disabled={pending}
                                    title={isEditing ? 'Cerrar' : 'Editar'}
                                    className="grid place-items-center w-6 h-6 rounded-input border border-transparent text-faint hover:bg-raise hover:text-fg transition-theme disabled:opacity-50"
                                  >
                                    <Pencil size={13} strokeWidth={2} aria-hidden />
                                  </button>
                                  <button
                                    onClick={() => setConfirmDeleteId(p.id)}
                                    disabled={pending}
                                    title="Eliminar"
                                    className="grid place-items-center w-6 h-6 rounded-input border border-transparent text-faint hover:bg-neg-soft hover:text-neg transition-theme disabled:opacity-50"
                                  >
                                    <Trash2 size={13} strokeWidth={2} aria-hidden />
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
                                    currentBestArs={pb[0]?.ars ?? null}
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
            );
          })}
        </div>
      )}

      {/* Tanda 3a — footer del detalle: alta de proveedor nuevo (primer precio del
          ítem desde el detalle). Siempre presente, incl. cuando no hay precios. */}
      <div className="mt-3 pt-3 border-t border-line">
        {itemId && (
          <>
            <button
              type="button"
              onClick={() => setShowAddProvider((v) => !v)}
              className="inline-flex items-center gap-1.5 rounded-btn border border-cta-border bg-accent-soft px-3 py-1.5 text-[11px] font-semibold text-accent-ink hover:brightness-110 transition-theme"
            >
              {showAddProvider ? (
                'Cerrar'
              ) : (
                <>
                  <Plus size={13} strokeWidth={2} aria-hidden />
                  Agregar proveedor
                </>
              )}
            </button>
            {showAddProvider && (
              <div className="mt-3 px-3 py-3 rounded-card border border-cta-border bg-accent-soft">
                <PriceAddForm
                  itemId={itemId}
                  suppliers={suppliers}
                  usdRateInfo={usdRateInfo}
                  itemUnitSymbol={itemUnitSymbol}
                  units={units}
                  currentBestArs={pb[0]?.ars ?? null}
                  onDone={() => setShowAddProvider(false)}
                />
              </div>
            )}
          </>
        )}
      </div>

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

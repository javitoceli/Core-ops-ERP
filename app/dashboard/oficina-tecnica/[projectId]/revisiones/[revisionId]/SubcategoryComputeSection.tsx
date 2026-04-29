'use client';

import { useId, useState, useTransition } from 'react';
import { createBudgetItem, updateBudgetItem, deleteBudgetItem } from './actions';

// ── Types exported for parent components ─────────────────────────────────────

export type BestPriceEntry = {
  id: string; net_price: number | null; brand: string | null;
  currency: string; usd_rate: number | null; price_date: string;
};

export type CatalogData = {
  categories: { id: string; name: string }[];
  families:   { id: string; code: string; name: string }[];
  items:      { id: string; designation: string; family_id: string | null; unit_id: string | null; category_id: string | null }[];
  unitMap:    Record<string, string>;          // unit_id → symbol
  bestPrices: Record<string, BestPriceEntry>;  // catalog_item_id → best price
};

// ── Price status helpers ──────────────────────────────────────────────────────

type PriceStatus = 'sin_precio' | 'actualizado' | 'a_revisar' | 'vencido';

const STATUS_LABEL: Record<PriceStatus, string> = {
  sin_precio: 'Sin precio', actualizado: 'Actualizado',
  a_revisar: 'A revisar', vencido: 'Vencido',
};
const STATUS_STYLE: Record<PriceStatus, string> = {
  sin_precio:  'text-gray-400 bg-gray-100 border-gray-200',
  actualizado: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  a_revisar:   'text-amber-700 bg-amber-50 border-amber-200',
  vencido:     'text-red-700 bg-red-50 border-red-200',
};

function comparableArs(p: BestPriceEntry | undefined): number | null {
  if (!p) return null;
  if (p.currency === 'ARS') return p.net_price;
  if (p.currency === 'USD' && p.usd_rate && p.net_price !== null) return p.net_price * p.usd_rate;
  return null;
}

function calcPriceStatus(p: BestPriceEntry | undefined): PriceStatus {
  if (!p || comparableArs(p) === null) return 'sin_precio';
  const days = Math.floor(
    (Date.now() - new Date(p.price_date + 'T12:00:00').getTime()) / 86_400_000,
  );
  if (days <= 30) return 'actualizado';
  if (days <= 60) return 'a_revisar';
  return 'vencido';
}

// CSS shorthands for the assisted form (compact)
const IN_S  = 'w-full rounded border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400';
const SEL_S = 'w-full rounded border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 bg-white';

export type ManualItemRow = {
  id: string;
  typology_id: string;
  subcategory_key: string | null;
  family_code: string | null;
  free_description: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  display_order: number;
};

const TABLE_HEADERS = [
  'Código / Familia',
  'Designación',
  'Marca',
  'Unidad',
  'Cantidad',
  'Precio unit.',
  'Total base',
  'Observación',
  'Acciones',
];

const RIGHT_ALIGN = new Set(['Cantidad', 'Precio unit.', 'Total base']);

function fmtNum(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  return n.toLocaleString('es-AR', {
    minimumFractionDigits: 0,
    maximumFractionDigits: 4,
  });
}

function fmtPesos(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

export default function SubcategoryComputeSection({
  subcategoryKey,
  subcategoryLabel,
  items,
  projectId,
  revisionId,
  typologyId,
  levelMultiplier,
  typologyMultiplier,
  locked,
  catalogData,
  catalogCategoryId,
}: {
  subcategoryKey: string;
  subcategoryLabel: string;
  items: ManualItemRow[];
  projectId: string;
  revisionId: string;
  typologyId: string;
  levelMultiplier: number;
  typologyMultiplier: number;
  locked: boolean;
  catalogData: CatalogData | null;
  /** Direct category UUID from DB template — preferred over name-matching. */
  catalogCategoryId: string | null;
}) {
  const formId = useId();
  const editFormId = useId();
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  const [editPending, startEditTransition] = useTransition();
  const [deletePending, startDeleteTransition] = useTransition();

  // ── Carga asistida desde catálogo ─────────────────────────────────────────
  const [mode,      setMode]      = useState<'manual' | 'assisted'>('manual');
  const [asstFamId, setAsstFamId] = useState('');
  const [asstItemId, setAsstItemId] = useState('');
  const [asstQty,   setAsstQty]   = useState('1');
  const [asstNotes, setAsstNotes] = useState('');
  const [asstError, setAsstError] = useState<string | null>(null);

  function handleAssistedAdd() {
    setAsstError(null);
    const item = catalogData?.items.find((i) => i.id === asstItemId);
    if (!item) { setAsstError('Seleccioná un ítem del catálogo'); return; }
    const fam = catalogData?.families.find((f) => f.id === asstFamId);
    const bp  = catalogData?.bestPrices[asstItemId];
    const sym = item.unit_id ? (catalogData?.unitMap[item.unit_id] ?? '') : '';
    const ars = comparableArs(bp);

    const fd = new FormData();
    fd.set('free_description', item.designation);
    fd.set('family_code',      fam?.code ?? '');
    fd.set('brand',            bp?.brand ?? '');
    fd.set('unit_symbol',      sym);
    fd.set('quantity_base',    asstQty || '1');
    fd.set('unit_price',       ars !== null ? String(Math.round(ars)) : '0');
    fd.set('notes',            asstNotes);
    fd.set('catalog_item_id',  item.id);
    if (bp?.id) fd.set('supplier_price_id', bp.id);

    startTransition(async () => {
      const result = await createBudgetItem(projectId, revisionId, typologyId, subcategoryKey, fd);
      if (result.error) setAsstError(result.error);
      else { setAsstItemId(''); setAsstQty('1'); setAsstNotes(''); }
    });
  }

  // ── Derived values for assisted panel ────────────────────────────────────────
  // catalogCategoryId comes directly from the DB template (preferred).
  // Name-matching was a temporary workaround (ADR-014); now it's the prop.

  // Families that have at least one item in this category (or all if no category match)
  const familiesInCategory: Set<string> | null = catalogCategoryId
    ? new Set(
        (catalogData?.items ?? [])
          .filter((i) => i.category_id === catalogCategoryId && i.family_id)
          .map((i) => i.family_id!)
      )
    : null;

  const asstFamiliesForSection = familiesInCategory
    ? (catalogData?.families.filter((f) => familiesInCategory.has(f.id)) ?? [])
    : (catalogData?.families ?? []);

  const asstSelItem       = catalogData?.items.find((i) => i.id === asstItemId) ?? null;
  const asstBp            = asstSelItem ? catalogData?.bestPrices[asstSelItem.id] : undefined;
  const asstStatus        = calcPriceStatus(asstBp);
  const asstArsPrice      = comparableArs(asstBp);
  const asstUnitSym       = asstSelItem?.unit_id ? (catalogData?.unitMap[asstSelItem.unit_id] ?? '') : '';
  const asstFilteredItems = asstFamId
    ? (catalogData?.items.filter((i) => i.family_id === asstFamId) ?? [])
    : catalogCategoryId
      ? (catalogData?.items.filter((i) => i.category_id === catalogCategoryId) ?? [])
      : (catalogData?.items ?? []);

  const totalMultiplier = levelMultiplier * typologyMultiplier;

  // Total base de esta subcategoría (sin multiplicadores)
  const totalBase = items.reduce(
    (s, i) => s + i.quantity_base * (i.unit_price ?? 0),
    0
  );

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await createBudgetItem(
        projectId,
        revisionId,
        typologyId,
        subcategoryKey,
        new FormData(form)
      );
      if (result.error) setError(result.error);
      else form.reset();
    });
  }

  function handleEditSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingId) return;
    setEditError(null);
    const form = e.currentTarget;
    startEditTransition(async () => {
      const result = await updateBudgetItem(projectId, revisionId, editingId, new FormData(form));
      if (result.error) setEditError(result.error);
      else setEditingId(null);
    });
  }

  function handleDelete(itemId: string) {
    if (!window.confirm('¿Eliminar este ítem? Esta acción no se puede deshacer.')) return;
    startDeleteTransition(async () => {
      await deleteBudgetItem(projectId, revisionId, itemId);
    });
  }

  return (
    <div className="rounded-md border border-gray-200 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
      >
        <span className="text-xs font-medium text-gray-700">
          {subcategoryLabel}
          {items.length > 0 && (
            <span className="ml-2 text-[10px] text-gray-400">({items.length})</span>
          )}
        </span>
        <span className="text-[10px] text-gray-400 ml-2">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="bg-white border-t border-gray-200">
          {/* Mode toggle tabs */}
          {catalogData && !locked && (
            <div className="flex border-b border-gray-100 text-[10px]">
              <button type="button" onClick={() => setMode('manual')}
                className={`px-3 py-1.5 transition-colors ${mode === 'manual' ? 'font-semibold text-gray-900 bg-white border-b-2 border-gray-700' : 'text-gray-500 bg-gray-50 hover:text-gray-700'}`}>
                Manual
              </button>
              <button type="button" onClick={() => setMode('assisted')}
                className={`px-3 py-1.5 transition-colors ${mode === 'assisted' ? 'font-semibold text-gray-900 bg-white border-b-2 border-gray-700' : 'text-gray-500 bg-gray-50 hover:text-gray-700'}`}>
                ⊕ Desde catálogo
              </button>
            </div>
          )}

          {/* Assisted panel */}
          {mode === 'assisted' && catalogData && !locked && (
            <div className="border-b border-gray-100 bg-sky-50/20 px-3 py-3 space-y-2">
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-gray-500 mb-0.5">Familia</label>
                  <select value={asstFamId}
                    onChange={(e) => { setAsstFamId(e.target.value); setAsstItemId(''); }}
                    className={SEL_S}>
                    <option value="">Todas</option>
                    {asstFamiliesForSection.map((f) => (
                      <option key={f.id} value={f.id}>{f.code} — {f.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-gray-500 mb-0.5">Ítem *</label>
                  <select value={asstItemId} onChange={(e) => setAsstItemId(e.target.value)} className={SEL_S}>
                    <option value="">Seleccionar…</option>
                    {asstFilteredItems.map((i) => (
                      <option key={i.id} value={i.id}>{i.designation}</option>
                    ))}
                  </select>
                </div>
              </div>

              {asstSelItem && (
                <div className="rounded border border-gray-200 bg-white px-3 py-2 text-[10px] space-y-0.5">
                  <div className="flex items-center gap-2">
                    <span className="font-medium text-gray-900 flex-1">{asstSelItem.designation}</span>
                    <span className={`rounded border px-1.5 py-0.5 font-medium ${STATUS_STYLE[asstStatus]}`}>
                      {STATUS_LABEL[asstStatus]}
                    </span>
                  </div>
                  <div className="flex flex-wrap gap-4 text-gray-500">
                    {asstUnitSym && <span>Unidad: <span className="text-gray-700">{asstUnitSym}</span></span>}
                    {asstBp?.brand && <span>Marca: <span className="text-gray-700">{asstBp.brand}</span></span>}
                    {asstArsPrice !== null && (
                      <span>
                        Precio:{' '}
                        <span className="font-mono text-gray-900">
                          $ {Math.round(asstArsPrice).toLocaleString('es-AR')}
                        </span>
                        {asstBp?.currency === 'USD' && asstBp.net_price !== null && (
                          <span className="ml-1 text-gray-400">
                            (USD {Math.round(asstBp.net_price).toLocaleString('es-AR')})
                          </span>
                        )}
                      </span>
                    )}
                  </div>
                  {(asstStatus === 'a_revisar' || asstStatus === 'vencido') && (
                    <p className="text-amber-600">⚠ Precio desactualizado — verificar antes de cerrar revisión.</p>
                  )}
                  {asstStatus === 'sin_precio' && (
                    <p className="text-gray-400 italic">Sin precio registrado en Compras A.</p>
                  )}
                </div>
              )}

              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-gray-500 mb-0.5">Cantidad</label>
                  <input type="text" inputMode="decimal" value={asstQty}
                    onChange={(e) => setAsstQty(e.target.value)} className={IN_S} />
                </div>
                <div>
                  <label className="block text-[10px] text-gray-500 mb-0.5">Observación</label>
                  <input type="text" maxLength={300} value={asstNotes}
                    onChange={(e) => setAsstNotes(e.target.value)} className={IN_S} />
                </div>
              </div>

              {asstError && <p className="text-[10px] text-red-600">{asstError}</p>}

              <button type="button" onClick={handleAssistedAdd} disabled={isPending}
                className="rounded-md bg-sky-700 px-3 py-1 text-xs font-medium text-white hover:bg-sky-600 disabled:opacity-50 transition-colors">
                {isPending ? 'Agregando…' : '+ Agregar desde catálogo'}
              </button>
            </div>
          )}

          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-500">
                  {TABLE_HEADERS.map((h) => (
                    <th
                      key={h}
                      className={`px-3 py-2 font-medium whitespace-nowrap ${
                        RIGHT_ALIGN.has(h) ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={TABLE_HEADERS.length}
                      className="px-3 py-4 text-center text-gray-400 italic"
                    >
                      Sin ítems cargados.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const qtyTotal = item.quantity_base * totalMultiplier;
                    const itemBase = item.quantity_base * (item.unit_price ?? 0);

                    // ── Modo edición ──────────────────────────────────────────
                    if (editingId === item.id) {
                      return (
                        <tr key={item.id} className="border-t border-gray-100 bg-amber-50/40">
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="family_code" type="text" maxLength={50}
                              defaultValue={item.family_code ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="free_description" type="text" required maxLength={300}
                              defaultValue={item.free_description ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="brand" type="text" maxLength={100}
                              defaultValue={item.brand ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="unit_symbol" type="text" maxLength={20}
                              defaultValue={item.unit_symbol ?? ''}
                              className="w-20 rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input form={editFormId} name="quantity_base" type="text" inputMode="decimal"
                              defaultValue={String(item.quantity_base)}
                              className="w-24 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input form={editFormId} name="unit_price" type="text" inputMode="decimal"
                              defaultValue={item.unit_price != null ? String(item.unit_price) : ''}
                              placeholder="—"
                              className="w-28 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 text-right text-gray-300 text-xs">—</td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="notes" type="text" maxLength={300}
                              defaultValue={item.notes ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <button form={editFormId} type="submit" disabled={editPending}
                              className="rounded bg-gray-900 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors mr-1">
                              {editPending ? '…' : 'Guardar'}
                            </button>
                            <button type="button" onClick={() => { setEditingId(null); setEditError(null); }}
                              className="text-[10px] text-gray-500 hover:text-gray-900 transition-colors">
                              Cancelar
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    // ── Modo vista ────────────────────────────────────────────
                    return (
                      <tr key={item.id} className="border-t border-gray-100">
                        <td className="px-3 py-2 text-gray-700 whitespace-nowrap">
                          {item.family_code || '—'}
                        </td>
                        <td className="px-3 py-2 text-gray-900">{item.free_description || '—'}</td>
                        <td className="px-3 py-2 text-gray-700">{item.brand || '—'}</td>
                        <td className="px-3 py-2 text-gray-700">{item.unit_symbol || '—'}</td>
                        <td className="px-3 py-2 text-right text-gray-700 whitespace-nowrap">
                          <div>{fmtNum(item.quantity_base)}</div>
                          <div className="text-[10px] text-gray-400">Total: {fmtNum(qtyTotal)}</div>
                        </td>
                        <td className="px-3 py-2 text-right text-gray-700 whitespace-nowrap">
                          {fmtPesos(item.unit_price)}
                        </td>
                        <td className="px-3 py-2 text-right font-medium text-gray-900 whitespace-nowrap">
                          {item.unit_price == null ? '—' : fmtPesos(itemBase)}
                        </td>
                        <td className="px-3 py-2 text-gray-500">{item.notes || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {!locked && (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => { setEditingId(item.id); setEditError(null); }}
                                className="text-[10px] text-gray-400 hover:text-gray-700 transition-colors">
                                Editar
                              </button>
                              <button type="button"
                                onClick={() => handleDelete(item.id)}
                                disabled={deletePending}
                                className="text-[10px] text-red-400 hover:text-red-600 disabled:opacity-40 transition-colors">
                                Eliminar
                              </button>
                            </div>
                          )}
                        </td>
                      </tr>
                    );
                  })
                )}

                {/* Fila de carga manual (inputs asociados al form via attribute `form`) */}
                {mode === 'manual' && !locked && (
                <tr className="border-t border-gray-200 bg-gray-50">
                  <td className="px-2 py-1.5">
                    <input
                      form={formId}
                      name="family_code"
                      type="text"
                      maxLength={50}
                      placeholder="—"
                      className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      form={formId}
                      name="free_description"
                      type="text"
                      required
                      maxLength={300}
                      placeholder="Designación *"
                      className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      form={formId}
                      name="brand"
                      type="text"
                      maxLength={100}
                      placeholder="—"
                      className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5">
                    <input
                      form={formId}
                      name="unit_symbol"
                      type="text"
                      maxLength={20}
                      placeholder="m, u, kg…"
                      className="w-20 rounded border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      form={formId}
                      name="quantity_base"
                      type="text"
                      inputMode="decimal"
                      defaultValue="0"
                      placeholder="0"
                      className="w-24 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right">
                    <input
                      form={formId}
                      name="unit_price"
                      type="text"
                      inputMode="decimal"
                      defaultValue=""
                      placeholder="0.00"
                      className="w-28 rounded border border-gray-200 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5 text-right text-gray-300">—</td>
                  <td className="px-2 py-1.5">
                    <input
                      form={formId}
                      name="notes"
                      type="text"
                      maxLength={300}
                      placeholder="—"
                      className="w-full rounded border border-gray-200 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                    />
                  </td>
                  <td className="px-2 py-1.5" />
                </tr>
                )}
              </tbody>
            </table>
          </div>

          {mode === 'manual' && (
            <form
              id={formId}
              onSubmit={handleSubmit}
              className="flex items-center justify-between gap-3 border-t border-gray-100 px-3 py-2"
            >
              <p className="text-xs text-red-600 truncate">{error || ''}</p>
              {!locked && (
                <button
                  type="submit"
                  disabled={isPending}
                  className="shrink-0 rounded-md bg-gray-800 px-3 py-1 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
                >
                  {isPending ? 'Guardando…' : '+ Agregar ítem'}
                </button>
              )}
            </form>
          )}

          {/* Formulario oculto para edición de ítem existente */}
          <form id={editFormId} onSubmit={handleEditSubmit} className="hidden" />
          {editError && (
            <p className="px-3 pb-2 text-[10px] text-red-600">{editError}</p>
          )}

          {items.length > 0 && (
            <div className="flex items-center justify-end gap-6 border-t border-gray-100 bg-gray-50 px-4 py-2 text-xs">
              <div className="flex items-baseline gap-1.5">
                <span className="text-gray-400">Total base subcategoría:</span>
                <span className="font-semibold text-gray-900">{fmtPesos(totalBase)}</span>
              </div>
            </div>
          )}
        </div>
      )}
    </div>
  );
}

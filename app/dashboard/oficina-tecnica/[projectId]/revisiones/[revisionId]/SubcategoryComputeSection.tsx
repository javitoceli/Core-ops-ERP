'use client';

import { useId, useState, useTransition } from 'react';
import { createBudgetItem, updateBudgetItem, deleteBudgetItem } from './actions';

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
              </tbody>
            </table>
          </div>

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

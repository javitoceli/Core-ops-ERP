'use client';

import { useMemo, useState, useTransition } from 'react';
import { addComponent, createManualSimpleItem } from '../actions';

type ItemSlim = {
  id: string;
  designation: string;
  category_id: string;
  family_id: string | null;
  unit_id: string | null;
  kind: 'simple' | 'composite';
};

type Category = { id: string; name: string };
type Family = { id: string; name: string; category_id: string; kind: string };
type Unit = { id: string; symbol: string; name: string };

type SupplierPrice = {
  catalog_item_id: string;
  brand: string | null;
  net_price: number;
  currency: string;
  usd_rate: number | null;
  pack_quantity: number | null;
};

/**
 * Combobox para buscar componente a agregar a una receta.
 * Versión Fase A: búsqueda full-text plana (sin drill-down jerárquico).
 * Resultados muestran [Categoría > Familia] como prefijo. Click → agrega.
 * Opción "+ Crear ítem manual" al final cuando no hay match exacto.
 */
export default function ComponentSearchCombobox({
  recipeId,
  composite,
  allItems,
  categories,
  families,
  units,
  supplierPrices,
  onAdded,
  disabled,
}: {
  recipeId: string;
  composite: { id: string; category_id: string; family_id: string | null };
  allItems: ItemSlim[];
  categories: Category[];
  families: Family[];
  units: Unit[];
  supplierPrices: SupplierPrice[];
  onAdded: () => void;
  disabled: boolean;
}) {
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState(false);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Estado del mini-form "crear manual".
  const [showManual, setShowManual] = useState(false);
  const [manualDesignation, setManualDesignation] = useState('');
  const [manualUnit, setManualUnit] = useState('');
  const [manualCategoryId, setManualCategoryId] = useState(composite.category_id);

  const catName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of categories) m[c.id] = c.name;
    return m;
  }, [categories]);
  const famName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const f of families) m[f.id] = f.name;
    return m;
  }, [families]);

  // Precio referencial más bajo por ítem para mostrar en resultados.
  const refPriceByItem = useMemo(() => {
    const m: Record<string, number> = {};
    for (const p of supplierPrices) {
      const ars = p.currency === 'USD' ? p.net_price * (p.usd_rate ?? 1) : p.net_price;
      const perBase = p.pack_quantity && p.pack_quantity > 0 ? ars / p.pack_quantity : ars;
      const cur = m[p.catalog_item_id];
      if (cur == null || perBase < cur) m[p.catalog_item_id] = perBase;
    }
    return m;
  }, [supplierPrices]);

  const q = query.trim().toLowerCase();
  const results = useMemo(() => {
    if (q.length < 2) return [];
    return allItems
      .filter((i) => {
        // Excluir el propio compuesto (no se puede agregar a sí mismo).
        if (i.id === composite.id) return false;
        return (
          i.designation.toLowerCase().includes(q) ||
          (i.family_id && (famName[i.family_id] ?? '').toLowerCase().includes(q)) ||
          (catName[i.category_id] ?? '').toLowerCase().includes(q)
        );
      })
      .slice(0, 50);
  }, [allItems, q, catName, famName, composite.id]);

  function add(itemId: string) {
    setError(null);
    startTransition(async () => {
      const res = await addComponent(recipeId, itemId, 1);
      if ('error' in res && res.error) {
        setError(res.error);
      } else {
        setQuery('');
        setOpen(false);
        onAdded();
      }
    });
  }

  function submitManual() {
    setError(null);
    if (!manualDesignation.trim()) {
      setError('Designación obligatoria');
      return;
    }
    if (!manualCategoryId) {
      setError('Categoría obligatoria');
      return;
    }
    startTransition(async () => {
      const fd = new FormData();
      fd.set('designation', manualDesignation);
      fd.set('category_id', manualCategoryId);
      fd.set('unit_id', manualUnit);
      const res = await createManualSimpleItem(fd);
      if ('error' in res && res.error) {
        setError(res.error);
        return;
      }
      if ('itemId' in res && res.itemId) {
        // Auto-agregar como componente.
        const addRes = await addComponent(recipeId, res.itemId, 1);
        if ('error' in addRes && addRes.error) {
          setError(`Ítem creado, pero falló al agregar: ${addRes.error}`);
          return;
        }
      }
      setShowManual(false);
      setManualDesignation('');
      setManualUnit('');
      setManualCategoryId(composite.category_id);
      setQuery('');
      setOpen(false);
      onAdded();
    });
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={() => setOpen((v) => !v)}
        disabled={disabled || pending}
        className="text-xs font-medium text-blue-700 hover:text-blue-900 disabled:opacity-40"
      >
        + Agregar componente
      </button>

      {open && (
        <div className="mt-2 rounded-md border border-gray-200 bg-white shadow-sm p-2">
          {showManual ? (
            <div>
              <h4 className="text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-2">
                Crear ítem manual
              </h4>
              <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_1fr] gap-2 mb-2">
                <input
                  autoFocus
                  type="text"
                  value={manualDesignation}
                  onChange={(e) => setManualDesignation(e.target.value)}
                  placeholder="Designación"
                  maxLength={300}
                  className="rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                />
                <select
                  value={manualUnit}
                  onChange={(e) => setManualUnit(e.target.value)}
                  className="rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
                >
                  <option value="">— Sin unidad —</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>{u.symbol}</option>
                  ))}
                </select>
                <select
                  value={manualCategoryId}
                  onChange={(e) => setManualCategoryId(e.target.value)}
                  className="rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
                >
                  {categories.map((c) => (
                    <option key={c.id} value={c.id}>{c.name}</option>
                  ))}
                </select>
              </div>
              <p className="text-[10px] text-gray-400 mb-2">
                Se crea en la familia &quot;Varios&quot; de la categoría seleccionada. Si la categoría
                no tiene familia &quot;Varios&quot;, queda sin familia (editable después en el catálogo).
              </p>
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setShowManual(false)}
                  className="text-[11px] text-gray-500 hover:text-gray-900"
                >
                  Cancelar
                </button>
                <button
                  onClick={submitManual}
                  disabled={pending}
                  className="rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-40"
                >
                  Crear y agregar
                </button>
              </div>
            </div>
          ) : (
            <>
              <input
                autoFocus
                type="text"
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="Buscar por nombre, categoría o familia… (mín 2 caracteres)"
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
              />

              <div className="mt-2 max-h-72 overflow-y-auto">
                {q.length < 2 && (
                  <p className="text-[11px] text-gray-400 italic px-2 py-2">
                    Escribí al menos 2 caracteres para buscar.
                  </p>
                )}

                {q.length >= 2 && results.length === 0 && (
                  <p className="text-[11px] text-gray-400 italic px-2 py-2">
                    Sin coincidencias.
                  </p>
                )}

                {results.map((i) => {
                  const refPrice = refPriceByItem[i.id];
                  return (
                    <button
                      key={i.id}
                      type="button"
                      onClick={() => add(i.id)}
                      disabled={pending}
                      className="w-full text-left rounded px-2 py-1.5 hover:bg-gray-50 disabled:opacity-40 flex items-center gap-2"
                    >
                      {i.kind === 'composite' && (
                        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                             className="w-3 h-3 shrink-0 text-blue-600">
                          <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
                          <path d="M4 12l8 4l8 -4" />
                          <path d="M4 16l8 4l8 -4" />
                        </svg>
                      )}
                      <div className="flex-1 min-w-0">
                        <div className="text-[10px] text-gray-400 truncate">
                          {catName[i.category_id] ?? '—'}
                          {i.family_id && ` › ${famName[i.family_id] ?? '—'}`}
                        </div>
                        <div className="text-xs text-gray-900 truncate">{i.designation}</div>
                      </div>
                      {refPrice != null && (
                        <span className="text-[10px] text-gray-500 shrink-0 font-mono">
                          ${Math.round(refPrice).toLocaleString('es-AR')}
                        </span>
                      )}
                    </button>
                  );
                })}
              </div>

              <div className="border-t border-gray-100 mt-2 pt-2">
                <button
                  type="button"
                  onClick={() => setShowManual(true)}
                  className="text-[11px] text-blue-700 hover:text-blue-900"
                >
                  + Crear ítem manual
                </button>
              </div>
            </>
          )}

          {error && (
            <div className="mt-2 text-[11px] text-red-700 bg-red-50 border border-red-200 rounded px-2 py-1">
              {error}
            </div>
          )}

          <div className="border-t border-gray-100 mt-2 pt-2 flex justify-end">
            <button
              type="button"
              onClick={() => { setOpen(false); setShowManual(false); setError(null); }}
              className="text-[11px] text-gray-400 hover:text-gray-700"
            >
              Cerrar
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

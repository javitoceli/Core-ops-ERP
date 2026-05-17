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

/**
 * Selector jerárquico de componentes a agregar a una receta.
 * Cuatro columnas progresivas: Categoría → Familia → Ítem → Unidad → Agregar.
 *
 * - El input de Ítem es un combobox con <datalist>: lista los ítems de la
 *   familia seleccionada y permite tipear texto libre para crear manual.
 * - Si el texto coincide con un ítem existente de la familia (match case-
 *   insensitive sobre `designation`), se interpreta como selección y la
 *   columna Unidad queda deshabilitada (autocompletada del ítem).
 * - Si no coincide, se interpreta como creación manual: la columna Unidad
 *   se habilita y es obligatoria. Al agregar, primero crea el ítem como
 *   simple en familia "Varios" de la categoría (replica patrón existente),
 *   luego lo agrega como componente.
 * - Excluye el propio compuesto en edición (evita ciclos directos en UI;
 *   el trigger DB es garantía dura adicional).
 */
export default function HierarchicalComponentSelector({
  recipeId,
  composite,
  allItems,
  categories,
  families,
  units,
  onAdded,
}: {
  recipeId: string;
  composite: { id: string; category_id: string; family_id: string | null };
  allItems: ItemSlim[];
  categories: Category[];
  families: Family[];
  units: Unit[];
  onAdded: () => void;
}) {
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  // Pre-seleccionamos la categoría del compuesto editado para minimizar clicks.
  const [categoryId, setCategoryId] = useState(composite.category_id);
  const [familyId, setFamilyId]     = useState<string>('');
  const [itemText, setItemText]     = useState('');
  const [unitId, setUnitId]         = useState('');

  // Familias filtradas por categoría seleccionada.
  const familyOptions = useMemo(
    () => families.filter((f) => f.category_id === categoryId),
    [families, categoryId],
  );

  // Ítems filtrados por familia seleccionada (excluyendo el propio compuesto).
  const itemOptions = useMemo(() => {
    if (!familyId) return [];
    return allItems.filter((i) => i.family_id === familyId && i.id !== composite.id);
  }, [allItems, familyId, composite.id]);

  // Resolución: el texto tipeado ¿matchea un ítem existente?
  const matchedItem = useMemo(() => {
    const t = itemText.trim().toLowerCase();
    if (!t) return null;
    return itemOptions.find((i) => i.designation.toLowerCase() === t) ?? null;
  }, [itemText, itemOptions]);

  const isManual = !!itemText.trim() && !matchedItem;

  // Unidad efectiva: existente → fija del ítem; manual → la elegida (obligatoria).
  const effectiveUnitId = matchedItem ? (matchedItem.unit_id ?? '') : unitId;

  const canAdd = !!itemText.trim()
    && !!familyId
    && (matchedItem ? true : !!unitId);

  // Reset en cascada al cambiar nivel superior.
  function selectCategory(id: string) {
    setCategoryId(id);
    setFamilyId('');
    setItemText('');
    setUnitId('');
    setError(null);
  }
  function selectFamily(id: string) {
    setFamilyId(id);
    setItemText('');
    setUnitId('');
    setError(null);
  }
  function changeItem(text: string) {
    setItemText(text);
    setUnitId('');
    setError(null);
  }

  async function handleAdd() {
    setError(null);
    if (!canAdd) return;

    startTransition(async () => {
      let componentItemId: string;

      if (matchedItem) {
        componentItemId = matchedItem.id;
      } else {
        // Crear manual primero.
        const fd = new FormData();
        fd.set('designation', itemText.trim());
        fd.set('category_id', categoryId);
        fd.set('unit_id', unitId);
        const created = await createManualSimpleItem(fd);
        if ('error' in created && created.error) {
          setError(created.error);
          return;
        }
        if (!('itemId' in created) || !created.itemId) {
          setError('No se obtuvo el id del ítem manual creado');
          return;
        }
        componentItemId = created.itemId;
      }

      const res = await addComponent(recipeId, componentItemId, 1);
      if ('error' in res && res.error) {
        setError(res.error);
        return;
      }

      // Reset post-add. Mantenemos categoría seleccionada para agregar varios
      // ítems de la misma área sin tener que volver a elegir.
      setItemText('');
      setUnitId('');
      onAdded();
    });
  }

  // datalist id único por instancia para que el browser no mezcle.
  const listId = `items-list-${recipeId}`;

  // Símbolo de unidad fijo del ítem matched (solo display).
  const matchedUnitSym = matchedItem
    ? units.find((u) => u.id === matchedItem.unit_id)?.symbol ?? '—'
    : null;

  return (
    <div>
      <div className="flex flex-wrap items-end gap-2">
        {/* Categoría */}
        <div className="flex-1 min-w-[140px]">
          <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
            Categoría
          </label>
          <select
            value={categoryId}
            onChange={(e) => selectCategory(e.target.value)}
            className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
          >
            <option value="">—</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        {/* Familia */}
        <div className="flex-1 min-w-[140px]">
          <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
            Familia
          </label>
          <select
            value={familyId}
            onChange={(e) => selectFamily(e.target.value)}
            disabled={!categoryId}
            className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400 disabled:bg-gray-50 disabled:opacity-50"
          >
            <option value="">—</option>
            {familyOptions.map((f) => (
              <option key={f.id} value={f.id}>
                {f.name}{f.kind === 'varios' ? ' (varios)' : ''}
              </option>
            ))}
          </select>
        </div>

        {/* Ítem */}
        <div className="flex-[2] min-w-[200px]">
          <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
            Ítem {isManual && <span className="text-blue-700 normal-case tracking-normal">· crear manual</span>}
          </label>
          <input
            type="text"
            list={familyId ? listId : undefined}
            value={itemText}
            onChange={(e) => changeItem(e.target.value)}
            placeholder={familyId ? 'Elegir o tipear nuevo…' : 'Elegí familia primero'}
            disabled={!familyId}
            className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 disabled:bg-gray-50 disabled:opacity-50"
          />
          <datalist id={listId}>
            {itemOptions.map((i) => (
              <option key={i.id} value={i.designation} />
            ))}
          </datalist>
        </div>

        {/* Unidad */}
        <div className="flex-1 min-w-[110px]">
          <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
            Unidad
          </label>
          {matchedItem ? (
            <div className="rounded border border-gray-200 bg-gray-50 px-2 py-1.5 text-xs text-gray-700">
              {matchedUnitSym} <span className="text-[10px] text-gray-400">(auto)</span>
            </div>
          ) : (
            <select
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
              disabled={!isManual}
              className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400 disabled:bg-gray-50 disabled:opacity-50"
            >
              <option value="">—</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
          )}
        </div>

        {/* Agregar */}
        <div>
          <button
            type="button"
            onClick={handleAdd}
            disabled={!canAdd || pending}
            className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 transition-colors"
          >
            {pending ? '…' : 'Agregar'}
          </button>
        </div>
      </div>

      {/* Hint contextual */}
      <p className="mt-1.5 text-[10px] text-gray-400">
        {!familyId
          ? 'Elegí categoría y familia para ver los ítems disponibles.'
          : isManual
          ? `Se creará un ítem manual en familia "Varios ${categories.find((c) => c.id === categoryId)?.name ?? ''}" y se agregará como componente.`
          : matchedItem
          ? `Ítem catalogado, unidad base ${matchedUnitSym}.`
          : 'Elegí un ítem del listado o tipeá uno nuevo para crear manual.'}
      </p>

      {error && (
        <div className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700">
          {error}
        </div>
      )}
    </div>
  );
}

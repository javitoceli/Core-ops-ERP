'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { updateManualSimpleItem } from '../actions';

type Category = { id: string; name: string };
type Family = { id: string; name: string; category_id: string; kind: string };
type Unit = { id: string; symbol: string; name: string };

/**
 * Popover inline para editar un ítem simple manual (familia kind='varios')
 * directamente desde el editor de receta. Sin modal — usa createPortal con
 * fixed positioning anclado al botón disparador.
 *
 * Solo se muestra el disparador (ícono lápiz) cuando el ítem es manual.
 * La decisión "manual vs catalogado" la toma el padre via prop `isManual`.
 */
export default function InlineManualItemEditor({
  itemId,
  itemDesignation,
  itemCategoryId,
  itemFamilyId,
  itemUnitId,
  categories,
  families,
  units,
  onSaved,
}: {
  itemId: string;
  itemDesignation: string;
  itemCategoryId: string;
  itemFamilyId: string | null;
  itemUnitId: string | null;
  categories: Category[];
  families: Family[];
  units: Unit[];
  onSaved: () => void;
}) {
  const [open, setOpen] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | null>(null);
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [designation, setDesignation] = useState(itemDesignation);
  const [categoryId, setCategoryId]   = useState(itemCategoryId);
  const [familyId, setFamilyId]       = useState(itemFamilyId ?? '');
  const [unitId, setUnitId]           = useState(itemUnitId ?? '');

  const anchorRef = useRef<HTMLButtonElement>(null);

  // Reset al recibir nuevos props (otro item).
  useEffect(() => {
    setDesignation(itemDesignation);
    setCategoryId(itemCategoryId);
    setFamilyId(itemFamilyId ?? '');
    setUnitId(itemUnitId ?? '');
  }, [itemId, itemDesignation, itemCategoryId, itemFamilyId, itemUnitId]);

  // Cuando se abre, posicionar el popover debajo del anchor.
  useEffect(() => {
    if (!open) return;
    function updatePos() {
      const el = anchorRef.current;
      if (!el) return;
      const r = el.getBoundingClientRect();
      const POPOVER_W = 340;
      const POPOVER_H = 280;
      const safe = 8;
      // Preferimos abrir hacia abajo y a la derecha del anchor.
      let top = r.bottom + 4;
      let left = r.left;
      // Si se sale por abajo, abrir arriba.
      if (top + POPOVER_H > window.innerHeight - safe) {
        top = Math.max(safe, r.top - POPOVER_H - 4);
      }
      // Si se sale por derecha, alinear a derecha del viewport.
      if (left + POPOVER_W > window.innerWidth - safe) {
        left = Math.max(safe, window.innerWidth - POPOVER_W - safe);
      }
      setPos({ top, left });
    }
    updatePos();
    window.addEventListener('scroll', updatePos, { capture: true, passive: true });
    window.addEventListener('resize', updatePos, { passive: true });
    return () => {
      window.removeEventListener('scroll', updatePos, { capture: true });
      window.removeEventListener('resize', updatePos);
    };
  }, [open]);

  const familyOptions = useMemo(
    () => families.filter((f) => f.category_id === categoryId),
    [families, categoryId],
  );

  function submit() {
    setError(null);
    if (!designation.trim()) { setError('Designación obligatoria'); return; }
    if (!categoryId) { setError('Categoría obligatoria'); return; }

    startTransition(async () => {
      const fd = new FormData();
      fd.set('id', itemId);
      fd.set('designation', designation);
      fd.set('category_id', categoryId);
      fd.set('family_id', familyId);
      fd.set('unit_id', unitId);
      const res = await updateManualSimpleItem(fd);
      if ('error' in res && res.error) {
        setError(res.error);
        return;
      }
      setOpen(false);
      onSaved();
    });
  }

  return (
    <>
      <button
        ref={anchorRef}
        type="button"
        onClick={() => setOpen((v) => !v)}
        className="shrink-0 text-gray-400 hover:text-blue-600 transition-colors"
        title="Editar ítem manual"
      >
        <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
             strokeLinecap="round" strokeLinejoin="round" className="w-3 h-3">
          <path d="M12 20h9" />
          <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
        </svg>
      </button>

      {open && pos && typeof document !== 'undefined' && createPortal(
        <>
          {/* Backdrop transparente para cerrar al click fuera */}
          <div
            className="fixed inset-0 z-40"
            onClick={() => setOpen(false)}
          />
          <div
            className="fixed z-50 w-[340px] rounded-md border border-gray-200 bg-white shadow-lg p-3"
            style={{ top: pos.top, left: pos.left }}
            onClick={(e) => e.stopPropagation()}
          >
            <h4 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
              Editar ítem manual
            </h4>

            <div className="space-y-2">
              <div>
                <label className="block text-[10px] text-gray-400 mb-0.5">Designación</label>
                <input
                  autoFocus
                  type="text"
                  value={designation}
                  onChange={(e) => setDesignation(e.target.value)}
                  maxLength={300}
                  className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                />
              </div>
              <div className="grid grid-cols-2 gap-2">
                <div>
                  <label className="block text-[10px] text-gray-400 mb-0.5">Categoría</label>
                  <select
                    value={categoryId}
                    onChange={(e) => {
                      setCategoryId(e.target.value);
                      // Si cambia la categoría, limpiar familia (no aplica).
                      if (!families.find((f) => f.id === familyId && f.category_id === e.target.value)) {
                        setFamilyId('');
                      }
                    }}
                    className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
                  >
                    {categories.map((c) => (
                      <option key={c.id} value={c.id}>{c.name}</option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[10px] text-gray-400 mb-0.5">Familia</label>
                  <select
                    value={familyId}
                    onChange={(e) => setFamilyId(e.target.value)}
                    className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
                  >
                    <option value="">— Sin familia —</option>
                    {familyOptions.map((f) => (
                      <option key={f.id} value={f.id}>
                        {f.name}{f.kind === 'varios' ? ' (varios)' : ''}
                      </option>
                    ))}
                  </select>
                </div>
              </div>
              <div>
                <label className="block text-[10px] text-gray-400 mb-0.5">Unidad</label>
                <select
                  value={unitId}
                  onChange={(e) => setUnitId(e.target.value)}
                  className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
                >
                  <option value="">— Sin unidad —</option>
                  {units.map((u) => (
                    <option key={u.id} value={u.id}>{u.symbol} — {u.name}</option>
                  ))}
                </select>
              </div>
            </div>

            {error && (
              <div className="mt-2 rounded border border-red-200 bg-red-50 px-2 py-1 text-[11px] text-red-700">
                {error}
              </div>
            )}

            <div className="flex justify-end gap-2 mt-3">
              <button
                type="button"
                onClick={() => setOpen(false)}
                className="text-[11px] text-gray-500 hover:text-gray-900"
              >
                Cancelar
              </button>
              <button
                type="button"
                onClick={submit}
                disabled={pending}
                className="rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-40"
              >
                {pending ? '…' : 'Guardar'}
              </button>
            </div>
          </div>
        </>,
        document.body,
      )}
    </>
  );
}

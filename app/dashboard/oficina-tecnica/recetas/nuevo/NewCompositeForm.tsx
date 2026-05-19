'use client';

import { useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { createCompositeItem } from '../actions';

type Category = { id: string; name: string };
type Family = { id: string; name: string; category_id: string; kind: string };
type Unit = { id: string; symbol: string; name: string };

export default function NewCompositeForm({
  categories,
  families,
  units,
}: {
  categories: Category[];
  families: Family[];
  units: Unit[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);

  const [designation, setDesignation] = useState('');
  const [categoryId, setCategoryId] = useState(categories[0]?.id ?? '');
  const [familyId, setFamilyId] = useState('');
  const [unitId, setUnitId] = useState('');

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
      fd.set('designation', designation);
      fd.set('category_id', categoryId);
      fd.set('family_id', familyId);
      fd.set('unit_id', unitId);
      const res = await createCompositeItem(fd);
      if ('error' in res && res.error) {
        setError(res.error);
        return;
      }
      if ('compositeId' in res && res.compositeId) {
        router.push(`/dashboard/oficina-tecnica/recetas/${res.compositeId}`);
      }
    });
  }

  return (
    <div className="px-6 py-6">
      <div className="mx-auto max-w-2xl">
        <Link
          href="/dashboard/oficina-tecnica/recetas"
          className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-gray-700 mb-4"
        >
          ← Composiciones y compuestos
        </Link>

        <h1 className="text-lg font-semibold text-gray-900 mb-1">Nuevo compuesto</h1>
        <p className="text-xs text-gray-500 mb-6">
          Se crea el ítem como <code className="text-[10px] bg-gray-100 px-1 rounded">kind=composite</code>
          {' '}con una composición &quot;Default&quot; vacía en estado borrador. Después agregás componentes desde
          el editor.
        </p>

        {error && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {error}
          </div>
        )}

        <div className="rounded-lg border border-gray-200 bg-white px-4 py-4 space-y-4">
          <div>
            <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
              Designación *
            </label>
            <input
              autoFocus
              type="text"
              value={designation}
              onChange={(e) => setDesignation(e.target.value)}
              maxLength={300}
              placeholder="Ej: Módulo Llave Simple 1 módulo"
              className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gray-400"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
                Categoría *
              </label>
              <select
                value={categoryId}
                onChange={(e) => {
                  setCategoryId(e.target.value);
                  setFamilyId('');
                }}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
              >
                <option value="">— Elegir —</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
            </div>
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
                Familia
              </label>
              <select
                value={familyId}
                onChange={(e) => setFamilyId(e.target.value)}
                disabled={!categoryId}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-gray-400 disabled:opacity-50"
              >
                <option value="">— Sin familia específica —</option>
                {familyOptions.map((f) => (
                  <option key={f.id} value={f.id}>
                    {f.name}{f.kind === 'varios' ? ' (varios)' : ''}
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div>
            <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
              Unidad
            </label>
            <select
              value={unitId}
              onChange={(e) => setUnitId(e.target.value)}
              className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
            >
              <option value="">— Sin unidad —</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol} — {u.name}</option>
              ))}
            </select>
            <p className="mt-1 text-[10px] text-gray-400">
              La unidad típica de un compuesto es la misma que tendrían sus &quot;copias&quot; al consumirse
              (ej. &quot;uni&quot; para un módulo, &quot;m&quot; para un cable preparado).
            </p>
          </div>
        </div>

        <div className="flex justify-end gap-2 mt-4">
          <Link
            href="/dashboard/oficina-tecnica/recetas"
            className="rounded border border-gray-300 px-3 py-1.5 text-xs font-medium text-gray-700 hover:bg-gray-50"
          >
            Cancelar
          </Link>
          <button
            type="button"
            onClick={submit}
            disabled={pending}
            className="rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-40"
          >
            {pending ? 'Creando…' : 'Crear y editar componentes →'}
          </button>
        </div>
      </div>
    </div>
  );
}

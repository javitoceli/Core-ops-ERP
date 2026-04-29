'use client';

import { useState, useTransition } from 'react';
import type { CostType } from '@/types';
import { COST_TYPE_GROUP_LABEL } from '@/lib/constants';
import { addRevisionComputeSection } from './actions';

type Category = { id: string; name: string };

export default function AddSectionForm({
  projectId,
  revisionId,
  categories,
  usedCategoryIds,
  locked,
}: {
  projectId: string;
  revisionId: string;
  categories: Category[];
  usedCategoryIds: Set<string>;
  locked: boolean;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  if (locked) return null;

  const available = categories.filter((c) => !usedCategoryIds.has(c.id));

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await addRevisionComputeSection(
        projectId, revisionId, new FormData(form),
      );
      if (result.error) setError(result.error);
      else { form.reset(); setOpen(false); }
    });
  }

  if (!open) {
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        disabled={available.length === 0}
        title={available.length === 0 ? 'No hay categorías disponibles' : ''}
        className="text-xs text-gray-500 hover:text-gray-900 hover:bg-gray-100 rounded px-2 py-1 disabled:opacity-40 disabled:cursor-not-allowed transition-colors"
      >
        + Agregar sección
      </button>
    );
  }

  // Cost type options — solo Materiales y MdO en esta etapa.
  // service/equipment/subcontract reservados para analítica futura (ver ADR-017).
  const costTypes: CostType[] = ['material', 'labor'];

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded border border-gray-200 bg-gray-50 px-3 py-2.5 flex flex-wrap items-end gap-2"
    >
      <div className="flex-1 min-w-[180px]">
        <label className="block text-[10px] text-gray-500 mb-0.5">Categoría *</label>
        <select
          name="catalog_category_id"
          required
          defaultValue=""
          className="w-full rounded border border-gray-300 px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
        >
          <option value="" disabled>Seleccionar…</option>
          {available.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      <div className="min-w-[140px]">
        <label className="block text-[10px] text-gray-500 mb-0.5">Tipo de costo *</label>
        <select
          name="cost_type"
          required
          defaultValue="material"
          className="w-full rounded border border-gray-300 px-2 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
        >
          {costTypes.map((c) => (
            <option key={c} value={c}>{COST_TYPE_GROUP_LABEL[c] ?? c}</option>
          ))}
        </select>
      </div>
      <div className="flex items-center gap-2">
        <button
          type="submit"
          disabled={isPending}
          className="rounded bg-gray-900 px-3 py-1 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-50"
        >
          {isPending ? 'Agregando…' : 'Agregar'}
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); setError(null); }}
          className="text-xs text-gray-500 hover:text-gray-900"
        >
          Cancelar
        </button>
      </div>
      {error && <p className="w-full text-[10px] text-red-600">{error}</p>}
    </form>
  );
}

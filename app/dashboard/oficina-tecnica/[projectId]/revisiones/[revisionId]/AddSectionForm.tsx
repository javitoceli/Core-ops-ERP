'use client';

import { useState, useTransition } from 'react';
import { Plus } from 'lucide-react';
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
        className="inline-flex items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-ui-base font-semibold text-white transition-theme hover:brightness-110 disabled:opacity-40 disabled:cursor-not-allowed"
      >
        <Plus size={16} strokeWidth={2} className="text-accent" aria-hidden /> Agregar categoría
      </button>
    );
  }

  // Cost type options — solo Materiales y MdO en esta etapa.
  // service/equipment/subcontract reservados para analítica futura (ver ADR-017).
  const costTypes: CostType[] = ['material', 'labor'];

  return (
    <form
      onSubmit={handleSubmit}
      className="rounded border border-line bg-inset px-3 py-2.5 flex flex-wrap items-end gap-2"
    >
      <div className="flex-1 min-w-[180px]">
        <label className="block text-[10px] text-muted mb-0.5">Categoría *</label>
        <select
          name="catalog_category_id"
          required
          defaultValue=""
          className="w-full rounded border border-line-2 px-2 py-1 text-xs bg-surface-2 focus:outline-none focus:ring-1 focus:ring-accent"
        >
          <option value="" disabled>Seleccionar…</option>
          {available.map((c) => (
            <option key={c.id} value={c.id}>{c.name}</option>
          ))}
        </select>
      </div>
      <div className="min-w-[140px]">
        <label className="block text-[10px] text-muted mb-0.5">Tipo de costo *</label>
        <select
          name="cost_type"
          required
          defaultValue="material"
          className="w-full rounded border border-line-2 px-2 py-1 text-xs bg-surface-2 focus:outline-none focus:ring-1 focus:ring-accent"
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
          className="rounded bg-cta-bg border border-cta-border px-3 py-1 text-xs font-medium text-white hover:brightness-110 disabled:opacity-50 transition-theme"
        >
          {isPending ? 'Agregando…' : 'Agregar'}
        </button>
        <button
          type="button"
          onClick={() => { setOpen(false); setError(null); }}
          className="text-xs text-muted hover:text-fg"
        >
          Cancelar
        </button>
      </div>
      {error && <p className="w-full text-[10px] text-neg">{error}</p>}
    </form>
  );
}

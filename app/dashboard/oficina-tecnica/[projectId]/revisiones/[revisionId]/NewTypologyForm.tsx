'use client';

import { useState, useTransition } from 'react';
import { createTypology } from './actions';

export default function NewTypologyForm({
  projectId,
  revisionId,
  levelId,
}: {
  projectId: string;
  revisionId: string;
  levelId: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await createTypology(projectId, revisionId, levelId, new FormData(form));
      if (result.error) setError(result.error);
      else { form.reset(); setOpen(false); }
    });
  }

  return (
    <div className="mt-2">
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="text-xs text-faint hover:text-fg transition-theme"
        >
          + Nueva tipología
        </button>
      )}

      {open && (
        <div className="mt-2 rounded-md border border-line bg-inset p-4">
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid gap-3">
              <div>
                <label className="block text-xs font-medium text-fg mb-1">
                  Nombre <span className="text-neg">*</span>
                </label>
                <input
                  name="name"
                  type="text"
                  required
                  autoFocus
                  maxLength={200}
                  placeholder="Ej: Monoambiente, Local tipo A…"
                  className="w-full rounded-md border border-line-2 bg-surface-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-fg mb-1">
                  Multiplicador
                </label>
                <input
                  name="multiplier"
                  type="number"
                  step="0.001"
                  min="0"
                  defaultValue="1"
                  className="w-full rounded-md border border-line-2 bg-surface-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-fg mb-1">
                Descripción
              </label>
              <input
                name="description"
                type="text"
                maxLength={300}
                placeholder="Descripción breve de la tipología"
                className="w-full rounded-md border border-line-2 bg-surface-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            {error && <p className="text-xs text-neg">{error}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isPending}
                className="rounded-md bg-cta-bg border border-cta-border px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-50 transition-theme"
              >
                {isPending ? 'Guardando...' : 'Guardar tipología'}
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); setError(null); }}
                className="text-xs text-muted hover:text-fg"
              >
                Cancelar
              </button>
            </div>
          </form>
        </div>
      )}
    </div>
  );
}

'use client';

import { useState, useTransition } from 'react';
import { createLevel } from './actions';

export default function NewLevelForm({
  projectId,
  revisionId,
}: {
  projectId: string;
  revisionId: string;
}) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await createLevel(projectId, revisionId, new FormData(form));
      if (result.error) setError(result.error);
      else { form.reset(); setOpen(false); }
    });
  }

  return (
    <div>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded-md bg-cta-bg border border-cta-border px-3 py-1.5 text-sm font-medium text-white hover:brightness-110 transition-theme"
        >
          + Nuevo nivel
        </button>
      )}

      {open && (
        <div className="mb-4 rounded-lg border border-line bg-surface p-5">
          <h3 className="text-sm font-semibold text-fg mb-4">Nuevo nivel</h3>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4">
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
                  placeholder="Ej: Planta Baja, Piso 1…"
                  className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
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
                  className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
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
                placeholder="Descripción breve del nivel"
                className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
              />
            </div>

            {error && <p className="text-sm text-neg">{error}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isPending}
                className="rounded-md bg-cta-bg border border-cta-border px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50 transition-theme"
              >
                {isPending ? 'Guardando...' : 'Guardar nivel'}
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); setError(null); }}
                className="text-sm text-muted hover:text-fg"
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

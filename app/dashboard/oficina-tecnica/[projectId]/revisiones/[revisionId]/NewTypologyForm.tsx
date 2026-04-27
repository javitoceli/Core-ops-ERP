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
          className="text-xs text-gray-400 hover:text-gray-700 transition-colors"
        >
          + Nueva tipología
        </button>
      )}

      {open && (
        <div className="mt-2 rounded-md border border-gray-200 bg-gray-50 p-4">
          <form onSubmit={handleSubmit} className="space-y-3">
            <div className="grid gap-3">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Nombre <span className="text-red-500">*</span>
                </label>
                <input
                  name="name"
                  type="text"
                  required
                  autoFocus
                  maxLength={200}
                  placeholder="Ej: Monoambiente, Local tipo A…"
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Multiplicador
                </label>
                <input
                  name="multiplier"
                  type="number"
                  step="0.001"
                  min="0"
                  defaultValue="1"
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
                />
              </div>
            </div>
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Descripción
              </label>
              <input
                name="description"
                type="text"
                maxLength={300}
                placeholder="Descripción breve de la tipología"
                className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
              />
            </div>

            {error && <p className="text-xs text-red-600">{error}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isPending}
                className="rounded-md bg-gray-800 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
              >
                {isPending ? 'Guardando...' : 'Guardar tipología'}
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); setError(null); }}
                className="text-xs text-gray-500 hover:text-gray-900"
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

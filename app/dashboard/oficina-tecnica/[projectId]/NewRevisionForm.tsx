'use client';

import { useState, useTransition } from 'react';
import { createRevision } from './actions';

export default function NewRevisionForm({ projectId }: { projectId: string }) {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;

    startTransition(async () => {
      const result = await createRevision(projectId, new FormData(form));
      if (result.error) {
        setError(result.error);
      } else {
        form.reset();
        setOpen(false);
      }
    });
  }

  return (
    <div>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 transition-colors"
        >
          + Nueva revisión
        </button>
      )}

      {open && (
        <div className="mb-4 rounded-lg border border-gray-200 bg-white p-5">
          <h3 className="text-sm font-semibold text-gray-900 mb-4">Nueva revisión</h3>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Etiqueta <span className="text-gray-400 font-normal">(opcional)</span>
              </label>
              <input
                name="name"
                type="text"
                autoFocus
                maxLength={120}
                placeholder="Ej: Primera entrega, Ajuste de precios…"
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
              />
              <p className="mt-1 text-xs text-gray-400">
                El número de revisión se asigna automáticamente.
              </p>
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isPending}
                className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
              >
                {isPending ? 'Creando...' : 'Crear revisión'}
              </button>
              <button
                type="button"
                onClick={() => { setOpen(false); setError(null); }}
                className="text-sm text-gray-500 hover:text-gray-900"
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

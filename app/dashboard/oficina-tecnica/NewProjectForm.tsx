'use client';

import { useState, useTransition } from 'react';
import { createProject } from './actions';

export default function NewProjectForm() {
  const [open, setOpen] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;

    startTransition(async () => {
      const result = await createProject(new FormData(form));
      if (result.error) {
        setError(result.error);
      } else {
        form.reset();
        setOpen(false);
      }
    });
  }

  function handleCancel() {
    setOpen(false);
    setError(null);
  }

  return (
    <div>
      {!open && (
        <button
          onClick={() => setOpen(true)}
          className="inline-flex items-center gap-1 rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 transition-colors"
        >
          + Nuevo proyecto
        </button>
      )}

      {open && (
        <div className="mt-0 mb-6 rounded-lg border border-gray-200 bg-white p-5">
          <h2 className="text-sm font-semibold text-gray-900 mb-4">Nuevo proyecto</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Nombre del proyecto <span className="text-red-500">*</span>
                </label>
                <input
                  name="name"
                  type="text"
                  required
                  autoFocus
                  maxLength={200}
                  placeholder="Ej: Instalación eléctrica local comercial"
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Cliente / Destinatario
                </label>
                <input
                  name="client"
                  type="text"
                  maxLength={200}
                  placeholder="Nombre del cliente o empresa"
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Autor / Cotizante
                </label>
                <input
                  name="cotizante"
                  type="text"
                  maxLength={200}
                  placeholder="Nombre de quien realiza la cotización"
                  className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-gray-700 mb-1">
                  Área operativa <span className="text-red-500">*</span>
                </label>
                <select
                  name="operating_area"
                  required
                  defaultValue="oficina_tecnica_privada"
                  className="w-full rounded-md border border-gray-300 bg-white px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
                >
                  <option value="oficina_tecnica_privada">Oficina Técnica Privada</option>
                  <option value="oficina_tecnica_publica">Oficina Técnica Pública</option>
                </select>
                <p className="mt-1 text-[10px] text-gray-400">
                  Define cómo aparece el proyecto en Gerencia.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-gray-700 mb-1">
                Descripción
              </label>
              <textarea
                name="description"
                rows={2}
                maxLength={1000}
                placeholder="Breve descripción del alcance o la obra"
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400 resize-none"
              />
            </div>

            {error && <p className="text-sm text-red-600">{error}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isPending}
                className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
              >
                {isPending ? 'Guardando...' : 'Guardar proyecto'}
              </button>
              <button
                type="button"
                onClick={handleCancel}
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

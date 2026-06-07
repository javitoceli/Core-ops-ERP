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
          className="inline-flex items-center gap-1 rounded-md bg-cta-bg border border-cta-border px-3 py-1.5 text-sm font-medium text-white hover:brightness-110 transition-theme"
        >
          + Nuevo proyecto
        </button>
      )}

      {open && (
        <div className="mt-0 mb-6 rounded-lg border border-line bg-surface-2 p-5">
          <h2 className="text-sm font-semibold text-fg mb-4">Nuevo proyecto</h2>
          <form onSubmit={handleSubmit} className="space-y-4">
            <div className="grid gap-4 sm:grid-cols-2">
              <div>
                <label className="block text-xs font-medium text-muted mb-1">
                  Nombre del proyecto <span className="text-neg">*</span>
                </label>
                <input
                  name="name"
                  type="text"
                  required
                  autoFocus
                  maxLength={200}
                  placeholder="Ej: Instalación eléctrica local comercial"
                  className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">
                  Cliente / Destinatario
                </label>
                <input
                  name="client"
                  type="text"
                  maxLength={200}
                  placeholder="Nombre del cliente o empresa"
                  className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">
                  Autor / Cotizante
                </label>
                <input
                  name="cotizante"
                  type="text"
                  maxLength={200}
                  placeholder="Nombre de quien realiza la cotización"
                  className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                />
              </div>
              <div>
                <label className="block text-xs font-medium text-muted mb-1">
                  Área operativa <span className="text-neg">*</span>
                </label>
                <select
                  name="operating_area"
                  required
                  defaultValue="oficina_tecnica_privada"
                  className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent"
                >
                  <option value="oficina_tecnica_privada">Oficina Técnica Privada</option>
                  <option value="oficina_tecnica_publica">Oficina Técnica Pública</option>
                </select>
                <p className="mt-1 text-[10px] text-faint">
                  Define cómo aparece el proyecto en Gerencia.
                </p>
              </div>
            </div>

            <div>
              <label className="block text-xs font-medium text-muted mb-1">
                Descripción
              </label>
              <textarea
                name="description"
                rows={2}
                maxLength={1000}
                placeholder="Breve descripción del alcance o la obra"
                className="w-full rounded-md border border-line-2 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-accent resize-none"
              />
            </div>

            {error && <p className="text-sm text-neg">{error}</p>}

            <div className="flex items-center gap-3">
              <button
                type="submit"
                disabled={isPending}
                className="rounded-md bg-cta-bg border border-cta-border px-4 py-2 text-sm font-medium text-white hover:brightness-110 disabled:opacity-50 transition-theme"
              >
                {isPending ? 'Guardando...' : 'Guardar proyecto'}
              </button>
              <button
                type="button"
                onClick={handleCancel}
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

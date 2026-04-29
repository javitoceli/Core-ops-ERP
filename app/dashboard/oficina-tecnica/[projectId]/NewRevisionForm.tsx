'use client';

import { useState, useTransition } from 'react';
import {
  createRevisionEmpty,
  createRevisionFromTemplate,
  createRevisionDuplicate,
} from './actions';

type Template = { id: string; name: string };
type ExistingRevision = { id: string; revision_number: number; name: string | null };

type Mode = 'empty' | 'from_template' | 'duplicate';

export default function NewRevisionForm({
  projectId,
  templates,
  existingRevisions,
}: {
  projectId: string;
  templates: Template[];
  existingRevisions: ExistingRevision[];
}) {
  const [open, setOpen] = useState(false);
  const [mode, setMode] = useState<Mode>('empty');
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function reset() {
    setError(null);
    setMode('empty');
  }

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;

    startTransition(async () => {
      const fd = new FormData(form);
      let result;
      if (mode === 'empty') {
        result = await createRevisionEmpty(projectId, fd);
      } else if (mode === 'from_template') {
        result = await createRevisionFromTemplate(projectId, fd);
      } else {
        result = await createRevisionDuplicate(projectId, fd);
      }
      if ('error' in result) {
        setError(result.error);
      } else {
        form.reset();
        reset();
        setOpen(false);
      }
    });
  }

  if (!open) {
    return (
      <button
        onClick={() => setOpen(true)}
        className="inline-flex items-center gap-1 rounded-md bg-gray-900 px-3 py-1.5 text-sm font-medium text-white hover:bg-gray-700 transition-colors"
      >
        + Nueva revisión
      </button>
    );
  }

  const modeOptions: { id: Mode; label: string; subtitle: string }[] = [
    { id: 'empty',         label: 'Vacía',           subtitle: 'Sin secciones predefinidas' },
    { id: 'from_template', label: 'Desde plantilla', subtitle: 'Categorías de una plantilla configurada' },
    { id: 'duplicate',     label: 'Duplicar',        subtitle: 'Copiar niveles, tipologías e ítems de otra revisión' },
  ];

  return (
    <div className="mb-4 rounded-lg border border-gray-200 bg-white p-5 max-w-2xl">
      <h3 className="text-sm font-semibold text-gray-900 mb-4">Nueva revisión</h3>

      {/* Selector de modo */}
      <div className="grid grid-cols-3 gap-2 mb-4">
        {modeOptions.map((opt) => (
          <button
            key={opt.id}
            type="button"
            onClick={() => { setMode(opt.id); setError(null); }}
            className={`rounded border px-3 py-2 text-left transition-colors ${
              mode === opt.id
                ? 'border-gray-700 bg-gray-50'
                : 'border-gray-200 hover:border-gray-300'
            }`}
          >
            <div className="text-xs font-semibold text-gray-900">{opt.label}</div>
            <div className="text-[10px] text-gray-500 mt-0.5">{opt.subtitle}</div>
          </button>
        ))}
      </div>

      <form onSubmit={handleSubmit} className="space-y-3">
        <div>
          <label className="block text-xs font-medium text-gray-700 mb-1">
            Etiqueta <span className="text-gray-400 font-normal">(opcional)</span>
          </label>
          <input
            name="name"
            type="text"
            maxLength={120}
            placeholder="Ej: Primera entrega, Ajuste de precios…"
            className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm focus:outline-none focus:ring-2 focus:ring-gray-400"
          />
          <p className="mt-1 text-xs text-gray-400">
            El número de revisión se asigna automáticamente.
          </p>
        </div>

        {mode === 'from_template' && (
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Plantilla <span className="text-red-500">*</span>
            </label>
            {templates.length === 0 ? (
              <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                No hay plantillas activas en la organización. Pedile a un administrador
                que cree una plantilla en Catálogo, o ejecutá{' '}
                <code className="font-mono">create_default_iec_template(org_id)</code>{' '}
                en Supabase.
              </p>
            ) : (
              <select
                name="template_id"
                required
                defaultValue=""
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gray-400"
              >
                <option value="" disabled>Seleccionar plantilla…</option>
                {templates.map((t) => (
                  <option key={t.id} value={t.id}>{t.name}</option>
                ))}
              </select>
            )}
          </div>
        )}

        {mode === 'duplicate' && (
          <div>
            <label className="block text-xs font-medium text-gray-700 mb-1">
              Revisión a duplicar <span className="text-red-500">*</span>
            </label>
            {existingRevisions.length === 0 ? (
              <p className="rounded border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                Este proyecto todavía no tiene revisiones para duplicar.
              </p>
            ) : (
              <select
                name="source_revision_id"
                required
                defaultValue=""
                className="w-full rounded-md border border-gray-300 px-3 py-2 text-sm bg-white focus:outline-none focus:ring-2 focus:ring-gray-400"
              >
                <option value="" disabled>Seleccionar revisión fuente…</option>
                {existingRevisions.map((r) => (
                  <option key={r.id} value={r.id}>
                    Rev. {String(r.revision_number).padStart(2, '0')}
                    {r.name ? ` — ${r.name}` : ''}
                  </option>
                ))}
              </select>
            )}
            <p className="mt-1 text-xs text-gray-400">
              Se copian niveles, tipologías e ítems. La plantilla del origen se hereda.
            </p>
          </div>
        )}

        {error && <p className="text-sm text-red-600">{error}</p>}

        <div className="flex items-center gap-3 pt-1">
          <button
            type="submit"
            disabled={
              isPending ||
              (mode === 'from_template' && templates.length === 0) ||
              (mode === 'duplicate'    && existingRevisions.length === 0)
            }
            className="rounded-md bg-gray-900 px-4 py-2 text-sm font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {isPending ? 'Creando…' : 'Crear revisión'}
          </button>
          <button
            type="button"
            onClick={() => { setOpen(false); reset(); }}
            className="text-sm text-gray-500 hover:text-gray-900"
          >
            Cancelar
          </button>
        </div>
      </form>
    </div>
  );
}

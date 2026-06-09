'use client';

import { useState, useTransition } from 'react';
import { Modal } from '@/components/ui/Modal';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { createTypology, duplicateTypology } from './actions';

type TypologyLite = { id: string; name: string };
type LevelLite = { id: string; name: string; budget_typologies: TypologyLite[] };

export default function NewTypologyModal({
  open,
  onClose,
  projectId,
  revisionId,
  levelId,
  levels,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  revisionId: string;
  levelId: string;
  levels: LevelLite[];
}) {
  const [mode, setMode] = useState<'blank' | 'duplicate'>('blank');
  const [sourceId, setSourceId] = useState('');
  // F1 — al duplicar: cantidades 'empty' (en 0, default) o 'same' (iguales al origen).
  const [qtyMode, setQtyMode] = useState<'empty' | 'same'>('empty');
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  // Todas las tipologías de la revisión (de cualquier nivel) como orígenes.
  const sources = levels.flatMap((l) =>
    l.budget_typologies.map((t) => ({ id: t.id, label: `${l.name} · ${t.name}` })),
  );
  const canDuplicate = sources.length > 0;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    if (mode === 'duplicate') fd.set('quantity_mode', qtyMode);
    start(async () => {
      const result =
        mode === 'duplicate'
          ? await duplicateTypology(projectId, revisionId, levelId, sourceId, fd)
          : await createTypology(projectId, revisionId, levelId, fd);
      if ('error' in result && result.error) setError(result.error);
      else { onClose(); setMode('blank'); setSourceId(''); setQtyMode('empty'); }
    });
  }

  if (!open) return null;

  return (
    <Modal onClose={onClose} ariaLabel="Nueva tipología">
      <div className="w-[480px] max-w-[calc(100vw-2rem)] rounded-card border border-line bg-surface p-6 shadow-pop">
        <h2 className="mb-4 text-ui-body font-semibold text-fg">Nueva tipología</h2>
        <form onSubmit={handleSubmit} className="space-y-4">
          {/* Selector de modo */}
          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => setMode('blank')}
              className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme ${
                mode === 'blank' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'
              }`}
            >
              En blanco
            </button>
            <button
              type="button"
              disabled={!canDuplicate}
              onClick={() => setMode('duplicate')}
              title={canDuplicate ? '' : 'No hay tipologías para copiar'}
              className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme disabled:opacity-40 ${
                mode === 'duplicate' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'
              }`}
            >
              Duplicar existente
            </button>
          </div>

          {mode === 'duplicate' && (
            <div>
              <label className="mb-1 block text-ui-sm font-medium text-fg">
                Copiar de <span className="text-neg">*</span>
              </label>
              <select
                required
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                className={SEL}
              >
                <option value="" disabled>Elegí una tipología…</option>
                {sources.map((s) => (
                  <option key={s.id} value={s.id}>{s.label}</option>
                ))}
              </select>
              {/* F1 — elegir cantidades de la copia (in-app, sin window.confirm). */}
              <div className="mt-3">
                <span className="mb-1 block text-ui-sm font-medium text-fg">Cantidades</span>
                <div className="flex gap-2">
                  <button
                    type="button"
                    onClick={() => setQtyMode('empty')}
                    className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme ${
                      qtyMode === 'empty' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'
                    }`}
                  >
                    Vacías
                  </button>
                  <button
                    type="button"
                    onClick={() => setQtyMode('same')}
                    className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme ${
                      qtyMode === 'same' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'
                    }`}
                  >
                    Iguales al origen
                  </button>
                </div>
                <p className="mt-1 text-ui-sm text-faint">
                  {qtyMode === 'empty'
                    ? 'Copia los ítems (familia + ítem) con cantidades en 0. Recargás sólo las cantidades.'
                    : 'Copia los ítems con las mismas cantidades del origen (útil si la tipología es casi idéntica).'}
                </p>
              </div>
            </div>
          )}

          <div className="grid grid-cols-[1fr_auto] gap-3">
            <div>
              <label className="mb-1 block text-ui-sm font-medium text-fg">
                Nombre <span className="text-neg">*</span>
              </label>
              <input name="name" type="text" required autoFocus maxLength={200}
                placeholder="Ej: Monoambiente, Local tipo A…" className={IN} />
            </div>
            <div>
              <label className="mb-1 block text-ui-sm font-medium text-fg">Multiplicador</label>
              <input name="multiplier" type="number" step="0.001" min="0" defaultValue="1"
                className={`${IN} w-24`} />
            </div>
          </div>
          <div>
            <label className="mb-1 block text-ui-sm font-medium text-fg">Descripción</label>
            <input name="description" type="text" maxLength={300}
              placeholder="Descripción breve" className={IN} />
          </div>

          {error && <p className="text-ui-sm text-neg">{error}</p>}

          <div className="flex items-center gap-3">
            <button type="submit" disabled={isPending || (mode === 'duplicate' && !sourceId)} className={BTN}>
              {isPending ? 'Guardando…' : mode === 'duplicate' ? 'Duplicar tipología' : 'Crear tipología'}
            </button>
            <button type="button" onClick={onClose} className="text-ui-base text-muted hover:text-fg">
              Cancelar
            </button>
          </div>
        </form>
      </div>
    </Modal>
  );
}

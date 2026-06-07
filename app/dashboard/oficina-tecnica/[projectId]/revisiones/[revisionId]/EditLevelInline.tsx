'use client';

import { useState, useTransition } from 'react';
import { updateLevel } from './actions';

type LevelData = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  budget_typologies: { id: string }[];
};

function fmtMult(m: number | string) {
  return `×${parseFloat(String(m))}`;
}

export default function EditLevelInline({
  level,
  isActive,
  onSelect,
  projectId,
  revisionId,
  locked,
  startEditing = false,
  onDone,
}: {
  level: LevelData;
  isActive: boolean;
  onSelect: () => void;
  projectId: string;
  revisionId: string;
  locked: boolean;
  startEditing?: boolean;
  onDone?: () => void;
}) {
  const [editing, setEditing] = useState(startEditing);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await updateLevel(projectId, revisionId, level.id, new FormData(form));
      if (result.error) setError(result.error);
      else { setEditing(false); onDone?.(); }
    });
  }

  if (editing) {
    return (
      <div className="px-3 py-3 border-b border-line bg-surface">
        <form onSubmit={handleSubmit} className="space-y-2">
          <input
            name="name"
            type="text"
            required
            maxLength={200}
            defaultValue={level.name}
            autoFocus
            placeholder="Nombre *"
            className="w-full rounded border border-line-2 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <input
            name="description"
            type="text"
            maxLength={300}
            defaultValue={level.description ?? ''}
            placeholder="Descripción"
            className="w-full rounded border border-line-2 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
          />
          <div className="flex items-center gap-2">
            <input
              name="multiplier"
              type="text"
              inputMode="decimal"
              defaultValue={String(level.multiplier)}
              className="w-20 rounded border border-line-2 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <span className="text-[10px] text-faint">multiplicador</span>
          </div>
          {error && <p className="text-[10px] text-neg">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded bg-cta-bg border border-cta-border px-2.5 py-1 text-[10px] font-medium text-white hover:brightness-110 disabled:opacity-50 transition-theme"
            >
              {isPending ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              onClick={() => { setEditing(false); setError(null); onDone?.(); }}
              className="text-[10px] text-muted hover:text-fg transition-theme"
            >
              Cancelar
            </button>
          </div>
        </form>
      </div>
    );
  }

  return (
    <div className="relative">
      <button
        type="button"
        onClick={onSelect}
        className={`w-full text-left px-4 py-2.5 pr-14 transition-theme ${
          isActive ? 'bg-raise text-fg' : 'text-fg hover:bg-row-hover'
        }`}
      >
        <p className="text-xs font-medium leading-snug">{level.name}</p>
        {level.description && (
          <p className={`text-[11px] mt-0.5 leading-snug text-faint`}>
            {level.description}
          </p>
        )}
        <p className={`text-[10px] mt-0.5 ${isActive ? 'text-muted' : 'text-faint'}`}>
          {fmtMult(level.multiplier)} · {level.budget_typologies.length} tip.
        </p>
      </button>
      {!locked && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={`absolute right-2 top-2 text-[10px] px-1.5 py-0.5 rounded hover:bg-black/10 transition-theme ${
            isActive ? 'text-faint hover:text-fg' : 'text-faint hover:text-muted'
          }`}
        >
          editar
        </button>
      )}
    </div>
  );
}

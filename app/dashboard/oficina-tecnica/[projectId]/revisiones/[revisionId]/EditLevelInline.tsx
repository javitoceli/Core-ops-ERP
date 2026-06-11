'use client';

import { useState, useTransition } from 'react';
import { IN } from '@/lib/ui-classes';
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
  locked: _locked, // reservado para uso futuro del modo vista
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
          {/* Inputs con la fuente única IN (bg-inset + text-fg + foco acento):
             las clases sueltas previas no fijaban fondo ni color de texto y el
             tipeo quedaba ilegible sobre superficie oscura. */}
          <input
            name="name"
            type="text"
            required
            maxLength={200}
            defaultValue={level.name}
            autoFocus
            placeholder="Nombre *"
            className={IN}
          />
          <input
            name="description"
            type="text"
            maxLength={300}
            defaultValue={level.description ?? ''}
            placeholder="Descripción"
            className={IN}
          />
          <div className="flex items-center gap-2">
            <input
              name="multiplier"
              type="text"
              inputMode="decimal"
              defaultValue={String(level.multiplier)}
              className={`${IN} max-w-20`}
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

  // modo vista — no se usa desde StructureColumn (siempre startEditing), pero se mantiene por robustez
  return (
    <div className="relative">
      <button
        type="button"
        onClick={onSelect}
        className={`w-full text-left px-4 py-2.5 transition-theme ${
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
    </div>
  );
}

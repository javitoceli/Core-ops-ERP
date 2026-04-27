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
}: {
  level: LevelData;
  isActive: boolean;
  onSelect: () => void;
  projectId: string;
  revisionId: string;
  locked: boolean;
}) {
  const [editing, setEditing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [isPending, startTransition] = useTransition();

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const form = e.currentTarget;
    startTransition(async () => {
      const result = await updateLevel(projectId, revisionId, level.id, new FormData(form));
      if (result.error) setError(result.error);
      else setEditing(false);
    });
  }

  if (editing) {
    return (
      <div className="px-3 py-3 border-b border-gray-100 bg-white">
        <form onSubmit={handleSubmit} className="space-y-2">
          <input
            name="name"
            type="text"
            required
            maxLength={200}
            defaultValue={level.name}
            autoFocus
            placeholder="Nombre *"
            className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
          />
          <input
            name="description"
            type="text"
            maxLength={300}
            defaultValue={level.description ?? ''}
            placeholder="Descripción"
            className="w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
          />
          <div className="flex items-center gap-2">
            <input
              name="multiplier"
              type="text"
              inputMode="decimal"
              defaultValue={String(level.multiplier)}
              className="w-20 rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
            />
            <span className="text-[10px] text-gray-400">multiplicador</span>
          </div>
          {error && <p className="text-[10px] text-red-600">{error}</p>}
          <div className="flex items-center gap-2">
            <button
              type="submit"
              disabled={isPending}
              className="rounded bg-gray-900 px-2.5 py-1 text-[10px] font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors"
            >
              {isPending ? 'Guardando…' : 'Guardar'}
            </button>
            <button
              type="button"
              onClick={() => { setEditing(false); setError(null); }}
              className="text-[10px] text-gray-500 hover:text-gray-900 transition-colors"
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
        className={`w-full text-left px-4 py-2.5 pr-14 transition-colors ${
          isActive ? 'bg-gray-900 text-white' : 'text-gray-700 hover:bg-gray-50'
        }`}
      >
        <p className="text-xs font-medium leading-snug">{level.name}</p>
        {level.description && (
          <p className={`text-[11px] mt-0.5 leading-snug ${isActive ? 'text-gray-400' : 'text-gray-400'}`}>
            {level.description}
          </p>
        )}
        <p className={`text-[10px] mt-0.5 ${isActive ? 'text-gray-500' : 'text-gray-300'}`}>
          {fmtMult(level.multiplier)} · {level.budget_typologies.length} tip.
        </p>
      </button>
      {!locked && (
        <button
          type="button"
          onClick={() => setEditing(true)}
          className={`absolute right-2 top-2 text-[10px] px-1.5 py-0.5 rounded hover:bg-black/10 transition-colors ${
            isActive ? 'text-gray-400 hover:text-gray-200' : 'text-gray-300 hover:text-gray-600'
          }`}
        >
          editar
        </button>
      )}
    </div>
  );
}

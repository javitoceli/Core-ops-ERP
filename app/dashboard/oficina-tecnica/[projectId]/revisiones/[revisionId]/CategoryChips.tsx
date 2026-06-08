'use client';

import { ChevronsDownUp, ChevronsUpDown } from 'lucide-react';
import type { ComputeSection } from '@/lib/constants';

export default function CategoryChips({
  sections,
  isOpen,
  onSelect,
  onExpandAll,
  onCollapseAll,
  itemCount,
  rightAddSlot,
}: {
  sections: ComputeSection[];
  // B1 — apertura en paralelo: predicado de membresía del set de abiertas.
  isOpen: (key: string) => boolean;
  onSelect: (key: string) => void;
  onExpandAll: () => void;
  onCollapseAll: () => void;
  itemCount: number;
  rightAddSlot: React.ReactNode; // AddSectionForm (reusa la lógica existente)
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {sections.map((s) => {
        const on = isOpen(s.key);
        return (
          <button
            key={s.key}
            type="button"
            onClick={() => onSelect(s.key)}
            aria-pressed={on}
            className={`inline-flex items-center gap-1.5 rounded-btn border px-3 py-1.5 text-ui-sm transition-theme ${
              on ? 'border-cta-border text-fg' : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
            }`}
          >
            {on && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />}
            {s.label}
          </button>
        );
      })}
      <div className="text-faint">{rightAddSlot}</div>

      {/* B1 — controles de apertura masiva (alineados a la derecha). */}
      <div className="ml-auto flex items-center gap-2">
        <span className="text-ui-label uppercase tracking-label text-faint">
          {itemCount} ítems · {sections.length} categorías
        </span>
        <button
          type="button"
          onClick={onExpandAll}
          className="inline-flex items-center gap-1 rounded-btn border border-line-2 bg-surface-2 px-2 py-1 text-ui-sm text-muted transition-theme hover:text-fg"
          title="Desplegar todas las categorías"
        >
          <ChevronsUpDown size={14} strokeWidth={2} aria-hidden /> Desplegar todo
        </button>
        <button
          type="button"
          onClick={onCollapseAll}
          className="inline-flex items-center gap-1 rounded-btn border border-line-2 bg-surface-2 px-2 py-1 text-ui-sm text-muted transition-theme hover:text-fg"
          title="Contraer todas las categorías"
        >
          <ChevronsDownUp size={14} strokeWidth={2} aria-hidden /> Contraer todo
        </button>
      </div>
    </div>
  );
}

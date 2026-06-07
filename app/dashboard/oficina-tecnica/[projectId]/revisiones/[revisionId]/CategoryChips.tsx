'use client';

import type { ComputeSection } from '@/lib/constants';

export default function CategoryChips({
  sections,
  // Reservado para conteos por sección (futuro). Se recibe pero aún no se
  // muestra en los chips; el resumen usa `itemCount`/`sections.length`.
  itemsCountBySection: _itemsCountBySection,
  activeKey,
  onSelect,
  itemCount,
  rightAddSlot,
}: {
  sections: ComputeSection[];
  itemsCountBySection: Record<string, number>;
  activeKey: string | null;
  onSelect: (key: string) => void;
  itemCount: number;
  rightAddSlot: React.ReactNode; // AddSectionForm (reusa la lógica existente)
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {sections.map((s) => {
        const on = activeKey === s.key;
        return (
          <button
            key={s.key}
            type="button"
            onClick={() => onSelect(s.key)}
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
      <span className="ml-auto text-ui-label uppercase tracking-label text-faint">
        {itemCount} ítems · {sections.length} categorías
      </span>
    </div>
  );
}

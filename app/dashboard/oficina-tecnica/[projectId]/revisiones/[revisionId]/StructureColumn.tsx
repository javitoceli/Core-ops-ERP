'use client';

import { useState } from 'react';
import { ChevronRight, ChevronDown, Plus, PanelLeftClose, PanelLeftOpen } from 'lucide-react';
import EditLevelInline from './EditLevelInline';
import EditTypologyInline from './EditTypologyInline';
import NewLevelForm from './NewLevelForm';
import NewTypologyModal from './NewTypologyModal';

type TypologyRow = { id: string; name: string; description: string | null; multiplier: number; display_order: number };
type LevelRow = { id: string; name: string; description: string | null; multiplier: number; display_order: number; budget_typologies: TypologyRow[] };

function fmtMult(m: number | string) { return `×${parseFloat(String(m))}`; }

export default function StructureColumn({
  levels,
  displayLevelId,
  displayTypologyId,
  onSelectLevel,
  onSelectTypology,
  projectId,
  revisionId,
  locked,
  collapsed,
  onToggleCollapse,
}: {
  levels: LevelRow[];
  displayLevelId: string | null;
  displayTypologyId: string | null;
  onSelectLevel: (level: LevelRow) => void;
  onSelectTypology: (typ: TypologyRow) => void;
  projectId: string;
  revisionId: string;
  locked: boolean;
  /** B9 — colapso de la columna (estado vive en RevisionWorkspace). */
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  const [editingLevelId, setEditingLevelId] = useState<string | null>(null);
  const [editingTypId, setEditingTypId] = useState<string | null>(null);
  const [newTypOpen, setNewTypOpen] = useState(false);

  // B9 — colapsada: tira fina vertical full-height con flecha para re-abrir.
  if (collapsed) {
    return (
      <aside className="flex w-8 shrink-0 flex-col items-center border-r border-line bg-surface py-3 transition-theme">
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex h-7 w-7 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
          title="Mostrar estructura"
          aria-label="Mostrar estructura"
        >
          <PanelLeftOpen size={18} strokeWidth={2} aria-hidden />
        </button>
      </aside>
    );
  }

  return (
    <aside className="flex w-56 shrink-0 flex-col overflow-hidden border-r border-line bg-surface transition-theme">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-ui-label font-semibold uppercase tracking-label text-faint">Estructura</p>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex h-6 w-6 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
          title="Ocultar estructura"
          aria-label="Ocultar estructura"
        >
          <PanelLeftClose size={18} strokeWidth={2} aria-hidden />
        </button>
      </div>

      <ul className="flex-1 overflow-y-auto py-1.5">
        {levels.length === 0 ? (
          <li className="px-4 py-4 text-ui-base text-faint">Sin niveles.</li>
        ) : (
          levels.map((level) => {
            const isActiveLevel = displayLevelId === level.id;
            if (editingLevelId === level.id) {
              return (
                <li key={level.id}>
                  <EditLevelInline
                    level={level}
                    isActive={isActiveLevel}
                    onSelect={() => onSelectLevel(level)}
                    projectId={projectId}
                    revisionId={revisionId}
                    locked={locked}
                    startEditing
                    onDone={() => setEditingLevelId(null)}
                  />
                </li>
              );
            }
            return (
              <li key={level.id}>
                {/* Fila de NIVEL (vista nueva) */}
                <div className="group relative flex items-center gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onSelectLevel(level)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {isActiveLevel
                      ? <ChevronDown size={13} strokeWidth={2} className="shrink-0 text-accent-ink" aria-hidden />
                      : <ChevronRight size={13} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />}
                    <span className={`truncate text-ui-base font-semibold ${isActiveLevel ? 'text-accent-ink' : 'text-fg'}`} title={level.name}>
                      {level.name}
                    </span>
                  </button>
                  {/* Slot derecho: ×N en reposo, "editar" al hover (swap) */}
                  <div className="shrink-0 w-[38px] text-right">
                    {locked ? (
                      <span className="font-mono text-ui-label text-faint">{fmtMult(level.multiplier)}</span>
                    ) : (
                      <>
                        <span className="font-mono text-ui-label text-faint transition-theme group-hover:hidden">{fmtMult(level.multiplier)}</span>
                        <button type="button" onClick={() => setEditingLevelId(level.id)}
                          className="hidden text-ui-label text-faint transition-theme hover:text-fg group-hover:inline">
                          editar
                        </button>
                      </>
                    )}
                  </div>
                </div>

                {/* Tipologías del nivel activo (indentadas + guía gris sutil:
                    hairline por rol `border-line`, no el borde fuerte `border-line-2`;
                    el neón verde de la tipología activa se dibuja por encima y manda). */}
                {isActiveLevel && (
                  <div className="ml-[22px] border-l border-line py-0.5">
                    {level.budget_typologies.length === 0 ? (
                      <p className="px-3 py-1.5 text-ui-sm text-faint">Sin tipologías.</p>
                    ) : (
                      level.budget_typologies.map((typ) => {
                        const on = displayTypologyId === typ.id;
                        if (editingTypId === typ.id) {
                          return (
                            <EditTypologyInline
                              key={typ.id}
                              typology={typ}
                              isActive={on}
                              onSelect={() => onSelectTypology(typ)}
                              projectId={projectId}
                              revisionId={revisionId}
                              locked={locked}
                              startEditing
                              onDone={() => setEditingTypId(null)}
                            />
                          );
                        }
                        return (
                          <div key={typ.id} className={`group relative flex items-center gap-1 rounded-r-input pr-3 transition-theme ${on ? 'bg-raise' : 'hover:bg-row-hover'}`}>
                            <button
                              type="button"
                              onClick={() => onSelectTypology(typ)}
                              className={`relative flex min-w-0 flex-1 items-center gap-2 py-1.5 pl-4 text-left text-ui-sm transition-theme ${
                                on ? 'font-semibold text-accent-ink' : 'text-muted hover:text-fg'
                              }`}
                            >
                              {on && (
                                <span aria-hidden className="absolute -left-px top-1.5 bottom-1.5 w-[2.5px] rounded bg-accent animate-navglow" />
                              )}
                              <span className="truncate" title={typ.name}>{typ.name}</span>
                            </button>
                            {/* Slot derecho: ×N en reposo, "editar" al hover (swap) */}
                            <div className="shrink-0 w-[38px] text-right">
                              {locked ? (
                                <span className={`font-mono text-ui-label ${on ? 'text-muted' : 'text-faint'}`}>{fmtMult(typ.multiplier)}</span>
                              ) : (
                                <>
                                  <span className={`font-mono text-ui-label ${on ? 'text-muted' : 'text-faint'} transition-theme group-hover:hidden`}>{fmtMult(typ.multiplier)}</span>
                                  <button type="button" onClick={() => setEditingTypId(typ.id)}
                                    className="hidden text-ui-label text-faint transition-theme hover:text-fg group-hover:inline">
                                    editar
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        );
                      })
                    )}
                    {!locked && (
                      <button type="button" onClick={() => setNewTypOpen(true)}
                        className="flex items-center gap-1 py-1.5 pl-4 pr-3 text-ui-sm text-faint transition-theme hover:text-fg">
                        <Plus size={13} strokeWidth={2} aria-hidden /> Nueva tipología
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })
        )}
      </ul>

      {!locked && (
        <div className="border-t border-line px-3 py-3">
          <NewLevelForm projectId={projectId} revisionId={revisionId} />
        </div>
      )}

      {displayLevelId && (
        <NewTypologyModal
          open={newTypOpen}
          onClose={() => setNewTypOpen(false)}
          projectId={projectId}
          revisionId={revisionId}
          levelId={displayLevelId}
          levels={levels}
        />
      )}
    </aside>
  );
}

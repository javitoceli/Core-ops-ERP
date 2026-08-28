'use client';

// ── ObrasHomeB — PANTALLA INICIAL de Compras B (Tanda C1) ───────────────────
// Equivalente a la pantalla "Proyectos" de Oficina Técnica: lista las obras
// con solicitudes, agrupadas por PROCEDENCIA (Compras A / Oficina Técnica /
// Gerencia = qué área originó la solicitud), con nombre, cliente, chip de
// estado y totales mínimos. La sección NO cambia con el estado: una obra
// pertenece para siempre a la sección de quien la envió; el avance se lee en
// el chip de la derecha. Click en una obra → entra a su espacio de trabajo
// (rail de estructura + solicitud).

import { useState } from 'react';
import { Search, TriangleAlert, RefreshCw } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import { IN } from '@/lib/ui-classes';
import { fmt, fmtRev, pctStr, CASE_STATUS_CHIP } from './caseShared';
import type { ProjectRow, RevisionRow, CaseRow } from './types';

export type ObraStats = {
  materialTotal: number;
  progressPct: number;
  diff: number;
  pricedTotal: number;
  sinPrecioCount: number;
  linesCount: number;
};

export type ObraEntry = {
  revision: RevisionRow;
  project: ProjectRow;
  purchaseCase: CaseRow | null;
  stats: ObraStats | null;
};

export function ObrasHomeB({
  activas, archivo, onOpen,
}: {
  activas: { comprasA: ObraEntry[]; oficinaTecnica: ObraEntry[]; gerencia: ObraEntry[] };
  archivo: ObraEntry[];
  onOpen: (revisionId: string) => void;
}) {
  const [query, setQuery] = useState('');
  const match = (e: ObraEntry) =>
    !query || matchesQuery(`${e.project.name} ${e.project.client ?? ''}`, query);

  const sources: { key: string; label: string; entries: ObraEntry[]; emptyHint: string }[] = [
    { key: 'compras_a', label: 'Compras A', entries: activas.comprasA.filter(match), emptyHint: 'Sin compras originadas en Compras A todavía.' },
    { key: 'oficina_tecnica', label: 'Oficina Técnica', entries: activas.oficinaTecnica.filter(match), emptyHint: 'Sin obras aceptadas por el cliente.' },
    { key: 'gerencia', label: 'Gerencia', entries: activas.gerencia.filter(match), emptyHint: 'Sin compras originadas en Gerencia todavía.' },
  ];
  const archivoFiltered = archivo.filter(match);

  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">
        {/* Header */}
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <h1 className="text-xl font-semibold text-fg">Obras</h1>
            <p className="mt-0.5 text-sm text-muted">Compras B — Compras para Obra</p>
          </div>
          <div className="relative w-64">
            <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" strokeWidth={2} />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="Buscar obra o cliente…"
              className={`${IN} pl-8`}
            />
          </div>
        </div>

        {/* Fuentes */}
        <div className="space-y-6">
          {sources.map((s) => (
            <section key={s.key}>
              <h2 className="mb-2 text-ui-label font-semibold uppercase tracking-label text-muted">
                {s.label}
                {s.entries.length > 0 && (
                  <span className="ml-1.5 tabular-nums text-faint">({s.entries.length})</span>
                )}
              </h2>
              {s.entries.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line bg-surface-2 px-5 py-4 text-ui-base text-faint">
                  {query ? 'Sin resultados para la búsqueda.' : s.emptyHint}
                </p>
              ) : (
                <div className="space-y-2">
                  {s.entries.map((e) => (
                    <ObraRow key={e.revision.id} entry={e} onOpen={() => onOpen(e.revision.id)} />
                  ))}
                </div>
              )}
            </section>
          ))}

          {/* Archivo (obras de proyectos finalizados/cancelados) */}
          {archivo.length > 0 && (
            <section>
              <h2 className="mb-2 text-ui-label font-semibold uppercase tracking-label text-muted">
                Archivo
                <span className="ml-1.5 tabular-nums text-faint">({archivo.length})</span>
              </h2>
              {archivoFiltered.length === 0 ? (
                <p className="rounded-lg border border-dashed border-line bg-surface-2 px-5 py-4 text-ui-base text-faint">
                  Sin resultados para la búsqueda.
                </p>
              ) : (
                <div className="space-y-2">
                  {archivoFiltered.map((e) => (
                    <ObraRow key={e.revision.id} entry={e} onOpen={() => onOpen(e.revision.id)} archived />
                  ))}
                </div>
              )}
            </section>
          )}
        </div>
      </div>
    </div>
  );
}

function ObraRow({ entry, onOpen, archived = false }: {
  entry: ObraEntry;
  onOpen: () => void;
  archived?: boolean;
}) {
  const { revision, project, purchaseCase: pc, stats } = entry;
  const chip = pc ? CASE_STATUS_CHIP[pc.status] ?? null : null;
  const urgent = !!pc?.urgent_authorization_at;

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`flex w-full items-start justify-between gap-4 rounded-lg border border-line bg-surface-2 px-5 py-4 text-left transition-theme hover:border-line-2 hover:shadow-sm ${
        archived ? 'opacity-75 hover:opacity-100' : ''
      }`}
    >
      <div className="min-w-0">
        <div className="flex items-center gap-2">
          <p className="truncate text-sm font-medium text-fg">{project.name}</p>
          {urgent && (
            <span className="inline-flex shrink-0 items-center gap-1 text-ui-label text-warn" title="Autorización urgente">
              <TriangleAlert className="h-3 w-3" strokeWidth={2} aria-hidden /> urgente
            </span>
          )}
          {revision.replaces_revision_id && (
            <span className="inline-flex shrink-0 items-center gap-1 text-ui-label text-warn" title="Revisión de reemplazo">
              <RefreshCw className="h-3 w-3" strokeWidth={2} aria-hidden /> reemplazo
            </span>
          )}
        </div>
        <p className="mt-0.5 truncate text-xs text-muted">
          {[project.client, fmtRev(revision.revision_number)].filter(Boolean).join(' · ')}
        </p>
        {stats && stats.linesCount > 0 && (
          <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-0.5 text-xs">
            <span className="tabular-nums text-fg">{fmt(stats.materialTotal)}</span>
            <span className="tabular-nums text-muted">{pctStr(stats.progressPct)} avance</span>
            {stats.diff !== 0 && stats.pricedTotal > 0 && (
              <span className={`tabular-nums ${stats.diff < 0 ? 'text-accent-ink' : 'text-neg'}`}>
                {stats.diff < 0 ? '−' : '+'}{fmt(Math.abs(stats.diff))} vs cotizado
              </span>
            )}
            {stats.sinPrecioCount > 0 && (
              <span className="tabular-nums text-warn">{stats.sinPrecioCount} sin precio</span>
            )}
          </div>
        )}
      </div>
      <div className="flex shrink-0 items-center gap-3">
        {chip ? (
          <span className={`rounded border px-1.5 py-0.5 text-[10px] font-medium ${chip.cls}`}>
            {chip.label}
          </span>
        ) : !archived ? (
          <span className="rounded border border-transparent bg-raise px-1.5 py-0.5 text-[10px] font-medium text-muted">
            Nuevo
          </span>
        ) : null}
        <span className="text-xs text-faint">→</span>
      </div>
    </button>
  );
}

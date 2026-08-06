'use client';

// ── ObrasPanelB — panel izquierdo de obras de Compras B ─────────────────────
// Patrón de navegación establecido en Compras A · Solicitudes (ObrasPanel):
// segmento Activas / Archivo + buscador tokenizado (motor único matchesQuery) +
// lista de cards de obra. Las obras activas se agrupan bajo TRES FUENTES FIJAS:
// "Compras A" (flujo futuro, hoy vacío), "Oficina Técnica" (unificada — sin
// dividir privada/pública) y "Gerencia" (casos con estrategia en revisión).
// "Archivo" es un estado (obras de proyectos finalizados/cancelados), no una
// fuente paralela. Dentro de cada fuente: la obra con su nombre y cliente (y,
// desde la Tanda 2, sus órdenes de compra).

import { useState } from 'react';
import { Search, TriangleAlert, RefreshCw, ChevronDown, ChevronRight, Hourglass } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import { Tab } from '@/components/ui/Tabs';
import { IN } from '@/lib/ui-classes';
import { fmt, fmtRev, pctStr, type CaseStageKey } from './caseShared';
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

// ── B8 — cascada del rail: solicitud → órdenes → pedidos ────────────────────
// La obra seleccionada despliega su(s) solicitud(es) y, dentro, sus órdenes.
// Los pedidos NO se listan fijos: aparecen al hacer click en una orden. Click
// en cualquier nodo navega la interfaz a ese contexto (patrón niveles/
// tipologías de OT). El VM lo arma ComprasBClient (dueño de los datos).

export type CascadePedido = {
  orderId: string;
  label: string;
  stateLabel: string;
  stateCls: string;
};
export type CascadeOrden = {
  approvalId: string;
  label: string;
  meta: string;
  pedidos: CascadePedido[];
};
export type CascadeVM = {
  solicitudLabel: string;
  inReview: boolean;
  ordenes: CascadeOrden[];
};

type TabKey = 'activas' | 'archivo';

const CASE_STATUS_CHIP: Record<string, { label: string; cls: string }> = {
  pending_pricing:   { label: 'Carga precios',   cls: 'bg-warn-soft text-warn border-warn' },
  strategy_review:   { label: 'Rev. estrategia', cls: 'bg-info-soft text-info border-info' },
  strategy_approved: { label: 'Aprobado',        cls: 'bg-accent-soft text-accent-ink border-accent' },
  tracking:          { label: 'Seguimiento',     cls: 'bg-accent-soft text-accent-ink border-accent' },
  closed:            { label: 'Cerrado',         cls: 'bg-raise text-muted border-line' },
  superseded:        { label: 'Reemplazado',     cls: 'bg-warn-soft text-warn border-warn' },
};

export function ObrasPanelB({
  activas, archivo, selectedRevId, onSelect, cascades, onNavigate,
}: {
  /** Obras activas ya clasificadas por fuente. */
  activas: { comprasA: ObraEntry[]; oficinaTecnica: ObraEntry[]; gerencia: ObraEntry[] };
  archivo: ObraEntry[];
  selectedRevId: string | null;
  onSelect: (revisionId: string) => void;
  /** B8 — cascada solicitud→órdenes→pedidos por revisión (sólo obras con flujo). */
  cascades: Map<string, CascadeVM>;
  onNavigate: (revisionId: string, stage: CaseStageKey, target?: { approvalId?: string; orderId?: string }) => void;
}) {
  const [tab, setTab] = useState<TabKey>('activas');
  const [query, setQuery] = useState('');

  const totalActivas =
    activas.comprasA.length + activas.oficinaTecnica.length + activas.gerencia.length;

  const match = (e: ObraEntry) =>
    !query || matchesQuery(`${e.project.name} ${e.project.client ?? ''}`, query);

  const sources: { key: string; label: string; entries: ObraEntry[]; emptyHint: string | null }[] = [
    {
      key: 'compras_a',
      label: 'Compras A',
      entries: activas.comprasA.filter(match),
      emptyHint: 'Sin flujos desde Compras A todavía.',
    },
    {
      key: 'oficina_tecnica',
      label: 'Oficina Técnica',
      entries: activas.oficinaTecnica.filter(match),
      emptyHint: 'Sin obras aceptadas por el cliente.',
    },
    {
      key: 'gerencia',
      label: 'Gerencia',
      entries: activas.gerencia.filter(match),
      emptyHint: 'Sin estrategias en revisión.',
    },
  ];

  const archivoFiltered = archivo.filter(match);

  return (
    <aside className="flex w-[300px] shrink-0 flex-col border-r border-line bg-surface transition-theme">
      {/* Segmento Activas / Archivo */}
      <div className="flex items-center gap-1 border-b border-line px-3 pt-2">
        <Tab active={tab === 'activas'} onClick={() => setTab('activas')}>
          Activas {totalActivas > 0 ? `(${totalActivas})` : ''}
        </Tab>
        <Tab active={tab === 'archivo'} onClick={() => setTab('archivo')}>
          Archivo {archivo.length > 0 ? `(${archivo.length})` : ''}
        </Tab>
      </div>

      {/* Buscador */}
      <div className="border-b border-line px-3 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" strokeWidth={2} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar obra o cliente…"
            className={`${IN} pl-8`}
          />
        </div>
      </div>

      {/* Lista */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {tab === 'activas' ? (
          <div className="space-y-3">
            {sources.map((s) => (
              <section key={s.key}>
                <h3 className="px-1.5 pb-1.5 text-ui-label font-semibold uppercase tracking-label text-muted">
                  {s.label}
                  {s.entries.length > 0 && (
                    <span className="ml-1.5 tabular-nums text-faint">({s.entries.length})</span>
                  )}
                </h3>
                {s.entries.length === 0 ? (
                  <p className="px-1.5 pb-1 text-ui-sm text-faint">{query ? 'Sin resultados.' : s.emptyHint}</p>
                ) : (
                  <ul className="space-y-1.5">
                    {s.entries.map((e) => (
                      <ObraCardB
                        key={e.revision.id}
                        entry={e}
                        selected={e.revision.id === selectedRevId}
                        onSelect={() => onSelect(e.revision.id)}
                        cascade={cascades.get(e.revision.id) ?? null}
                        onNavigate={onNavigate}
                      />
                    ))}
                  </ul>
                )}
              </section>
            ))}
          </div>
        ) : archivoFiltered.length === 0 ? (
          <p className="px-2 py-6 text-center text-ui-base text-faint">
            {archivo.length === 0 ? 'Sin obras archivadas.' : 'Sin resultados para la búsqueda.'}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {archivoFiltered.map((e) => (
              <ObraCardB
                key={e.revision.id}
                entry={e}
                selected={e.revision.id === selectedRevId}
                onSelect={() => onSelect(e.revision.id)}
                cascade={cascades.get(e.revision.id) ?? null}
                onNavigate={onNavigate}
                archived
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

function ObraCardB({
  entry, selected, onSelect, cascade, onNavigate, archived = false,
}: {
  entry: ObraEntry;
  selected: boolean;
  onSelect: () => void;
  cascade: CascadeVM | null;
  onNavigate: (revisionId: string, stage: CaseStageKey, target?: { approvalId?: string; orderId?: string }) => void;
  archived?: boolean;
}) {
  const { revision, project, purchaseCase: pc, stats } = entry;
  const chip = pc ? CASE_STATUS_CHIP[pc.status] ?? null : null;
  const urgent = !!pc?.urgent_authorization_at;
  // B8 — los pedidos aparecen al hacer click en una orden (no se listan fijos).
  const [expandedOrden, setExpandedOrden] = useState<string | null>(null);

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={`w-full rounded-card border px-2.5 py-2.5 text-left transition-theme duration-200 ${
          selected
            ? 'border-accent bg-row-hover'
            : archived
              ? 'border-line bg-inset opacity-80 hover:opacity-100 hover:bg-row-hover'
              : 'border-line bg-card hover:bg-row-hover'
        } ${selected && cascade ? 'rounded-b-none border-b-0' : ''}`}
      >
        <div className="flex items-start justify-between gap-2">
          <span className="min-w-0 truncate text-ui-body font-medium text-fg">{project.name}</span>
          {chip ? (
            <span className={`shrink-0 rounded-chip border px-1.5 py-0.5 text-ui-label font-medium ${chip.cls}`}>
              {chip.label}
            </span>
          ) : !archived ? (
            <span className="shrink-0 rounded-chip border border-line-2 bg-surface-2 px-1.5 py-0.5 text-ui-label font-medium text-muted">
              Nuevo
            </span>
          ) : null}
        </div>
        {project.client && (
          <p className="mt-0.5 truncate text-ui-sm text-muted">{project.client}</p>
        )}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ui-sm text-muted">
          <span className="tabular-nums">{fmtRev(revision.revision_number)}</span>
          {urgent && (
            <span className="inline-flex items-center gap-1 text-warn" title="Autorización urgente">
              <TriangleAlert className="h-3 w-3" strokeWidth={2} aria-hidden /> urgente
            </span>
          )}
          {revision.replaces_revision_id && (
            <span className="inline-flex items-center gap-1 text-warn" title="Revisión de reemplazo">
              <RefreshCw className="h-3 w-3" strokeWidth={2} aria-hidden /> reemplazo
            </span>
          )}
        </div>
        {stats && stats.linesCount > 0 && (
          <div className="mt-2">
            <div className="flex items-baseline justify-between text-ui-sm text-muted">
              <span className="tabular-nums">{fmt(stats.materialTotal)}</span>
              <span className="tabular-nums">{pctStr(stats.progressPct)}</span>
            </div>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-bar-track">
              <div className="h-full bg-pos" style={{ width: `${Math.min(100, stats.progressPct)}%` }} />
            </div>
            <div className="mt-1 flex flex-wrap items-center gap-x-2 text-ui-sm">
              {stats.diff !== 0 && stats.pricedTotal > 0 && (
                <span className={`tabular-nums ${stats.diff < 0 ? 'text-accent-ink' : 'text-neg'}`}>
                  {stats.diff < 0 ? '−' : '+'}{fmt(Math.abs(stats.diff))} vs cotizado
                </span>
              )}
              {stats.sinPrecioCount > 0 && (
                <span className="tabular-nums text-warn">{stats.sinPrecioCount} sin precio</span>
              )}
            </div>
          </div>
        )}
      </button>

      {/* B8 — cascada visible al tocar la obra: solicitud → órdenes → pedidos.
          Click en cualquier nodo navega la interfaz a ese contexto. */}
      {selected && cascade && (
        <div className="rounded-b-card border border-t-0 border-accent bg-row-hover px-2.5 pb-2 pt-0.5">
          <button
            type="button"
            onClick={() => onNavigate(revision.id, 'pricing')}
            className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-ui-sm font-medium text-fg hover:bg-raise transition-theme"
            title="Ir a la carga de precios de la solicitud"
          >
            {cascade.solicitudLabel}
            {cascade.inReview && (
              <span className="inline-flex items-center gap-1 rounded-chip border border-info bg-info-soft px-1.5 py-0.5 text-[9px] font-medium text-info">
                <Hourglass className="h-2.5 w-2.5" strokeWidth={2} aria-hidden />
                orden en revisión
              </span>
            )}
          </button>
          {cascade.ordenes.length === 0 ? (
            <p className="border-l border-line-2 pl-3 ml-2 py-0.5 text-ui-label text-faint italic">
              sin órdenes aprobadas todavía
            </p>
          ) : (
            <ul className="ml-2 space-y-0.5 border-l border-line-2 pl-2">
              {cascade.ordenes.map((o) => {
                const isOpen = expandedOrden === o.approvalId;
                return (
                  <li key={o.approvalId}>
                    <button
                      type="button"
                      onClick={() => {
                        setExpandedOrden(isOpen ? null : o.approvalId);
                        onNavigate(revision.id, 'orders', { approvalId: o.approvalId });
                      }}
                      className="flex w-full items-center gap-1 rounded px-1 py-0.5 text-left hover:bg-raise transition-theme"
                      title="Ir a esta orden en la pestaña Órdenes de compra"
                    >
                      {isOpen
                        ? <ChevronDown className="h-3 w-3 shrink-0 text-faint" strokeWidth={2} aria-hidden />
                        : <ChevronRight className="h-3 w-3 shrink-0 text-faint" strokeWidth={2} aria-hidden />}
                      <span className="text-ui-sm font-medium text-fg">{o.label}</span>
                      <span className="min-w-0 truncate text-ui-label tabular-nums text-faint">{o.meta}</span>
                    </button>
                    {isOpen && (
                      <ul className="ml-3 space-y-0.5 border-l border-line-2 pl-2 py-0.5">
                        {o.pedidos.length === 0 ? (
                          <li className="px-1 text-ui-label text-faint italic">sin pedidos todavía</li>
                        ) : o.pedidos.map((p) => (
                          <li key={p.orderId}>
                            <button
                              type="button"
                              onClick={() => onNavigate(revision.id, 'tracking', { orderId: p.orderId })}
                              className="flex w-full items-center gap-1.5 rounded px-1 py-0.5 text-left hover:bg-raise transition-theme"
                              title="Ir a este pedido en la pestaña Seguimiento"
                            >
                              <span className="min-w-0 truncate text-ui-label text-fg">{p.label}</span>
                              <span className={`shrink-0 rounded px-1 py-px text-[8px] border ${p.stateCls}`}>{p.stateLabel}</span>
                            </button>
                          </li>
                        ))}
                      </ul>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      )}
    </li>
  );
}

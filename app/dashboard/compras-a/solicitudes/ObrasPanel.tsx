'use client';

// ── ObrasPanel — panel izquierdo de Obras ───────────────────────────────────
// Segmento Activas / Historial · buscador tokenizado (motor único matchesQuery) ·
// FILTROS como CHIPS (área multi-toggle + "Con urgencia") · lista de cards de obra
// recuperando la riqueza del boceto: título + badge de estado + área + quién pidió
// + fecha + barritas de 3 estados (una por pedido) + "N pedidos · M con precio ·
// X/Y listos". NOVEDAD (≠ urgencia): la novedad usa punto celeste + barrita con
// pulse; la urgencia, resplandor naranja-rojizo que respira (animate-breathe-urgent).

import { useMemo, useState } from 'react';
import { Search, TriangleAlert, Filter } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import { REQUEST_STATUS_LABEL, REQUEST_STATUS_STYLE } from '@/lib/priceRequests';
import { Tab } from '@/components/ui/Tabs';
import { IN } from '@/lib/ui-classes';
import type { PriceRequestStatus } from '@/types';
import type { ObraVM, CarrilVM, TabKey } from './types';
import { carrilCardState, obraSummary, urgentSummary } from './carrilSummary';

function fmtDateAr(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

const STATUS_ORDER: Record<PriceRequestStatus, number> = {
  open: 0, in_progress: 1, resolved: 2, cancelled: 3,
};
function worstStatus(carriles: CarrilVM[]): PriceRequestStatus {
  if (carriles.length === 0) return 'open';
  return [...carriles]
    .map((c) => c.headerStatus)
    .sort((a, b) => STATUS_ORDER[a] - STATUS_ORDER[b])[0];
}

export function ObrasPanel({
  obrasActivas, obrasHistorial, tab, onTabChange, areas, selectedObraId, onSelectObra,
}: {
  obrasActivas: ObraVM[];
  obrasHistorial: ObraVM[];
  tab: TabKey;
  onTabChange: (t: TabKey) => void;
  areas: string[];
  selectedObraId: string | null;
  onSelectObra: (id: string) => void;
}) {
  const [query, setQuery] = useState('');
  const [areaSet, setAreaSet] = useState<Set<string>>(new Set());
  const [urgentOnly, setUrgentOnly] = useState(false);

  const source = tab === 'activas' ? obrasActivas : obrasHistorial;
  const filtered = useMemo(() => {
    return source.filter((o) => {
      if (areaSet.size > 0 && !areaSet.has(o.operatingArea)) return false;
      if (urgentOnly && !o.hasUrgent) return false;
      if (query && !matchesQuery(`${o.name} ${o.client ?? ''}`, query)) return false;
      return true;
    });
  }, [source, areaSet, urgentOnly, query]);

  function toggleArea(a: string) {
    setAreaSet((prev) => {
      const next = new Set(prev);
      if (next.has(a)) next.delete(a); else next.add(a);
      return next;
    });
  }

  return (
    <aside className="flex w-[300px] shrink-0 flex-col border-r border-line bg-surface transition-theme">
      {/* Segmento Activas / Historial */}
      <div className="flex items-center gap-1 border-b border-line px-3 pt-2">
        <Tab active={tab === 'activas'} onClick={() => onTabChange('activas')}>
          Activas {obrasActivas.length > 0 ? `(${obrasActivas.length})` : ''}
        </Tab>
        <Tab active={tab === 'historial'} onClick={() => onTabChange('historial')}>
          Historial {obrasHistorial.length > 0 ? `(${obrasHistorial.length})` : ''}
        </Tab>
      </div>

      {/* Buscador + filtros (chips) */}
      <div className="space-y-2.5 border-b border-line px-3 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" strokeWidth={2} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar obra o cliente…"
            className={`${IN} pl-8`}
          />
        </div>
        <div className="flex flex-wrap items-center gap-1.5">
          <span className="inline-flex items-center gap-1 pr-0.5 text-ui-label uppercase tracking-label text-faint">
            <Filter className="h-3 w-3" strokeWidth={2} aria-hidden />
            Filtrar
          </span>
          {areas.map((a) => {
            const on = areaSet.has(a);
            return (
              <button
                key={a}
                type="button"
                onClick={() => toggleArea(a)}
                aria-pressed={on}
                className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-ui-sm font-medium transition-theme duration-200 ${
                  on
                    ? 'border-line-2 bg-raise text-fg'
                    : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
                }`}
              >
                <span className="h-1.5 w-1.5 rounded-full bg-current" />
                {a}
              </button>
            );
          })}
          {tab === 'activas' && (
            <button
              type="button"
              onClick={() => setUrgentOnly((p) => !p)}
              aria-pressed={urgentOnly}
              title="Mostrar sólo obras con urgencia"
              className={`inline-flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-ui-sm font-medium transition-theme duration-200 ${
                urgentOnly
                  ? 'border-warn bg-warn-soft text-warn'
                  : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              <TriangleAlert className="h-3 w-3" strokeWidth={2} aria-hidden />
              Con urgencia
            </button>
          )}
        </div>
      </div>

      {/* Lista de cards */}
      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {filtered.length === 0 ? (
          <p className="px-2 py-6 text-center text-ui-base text-faint">
            {source.length === 0
              ? (tab === 'activas' ? 'Sin obras activas.' : 'Sin obras en el historial.')
              : 'Sin resultados para el filtro.'}
          </p>
        ) : (
          <ul className="space-y-1.5">
            {filtered.map((o) => (
              <ObraCard
                key={o.projectId}
                obra={o}
                selected={o.projectId === selectedObraId}
                onSelect={() => onSelectObra(o.projectId)}
              />
            ))}
          </ul>
        )}
      </div>
    </aside>
  );
}

function ObraCard({
  obra, selected, onSelect,
}: {
  obra: ObraVM;
  selected: boolean;
  onSelect: () => void;
}) {
  const isHistorial = obra.estado === 'historial';
  const status = worstStatus(obra.carriles);
  const summary = obraSummary(obra.carriles);
  const urgent = urgentSummary(obra.carriles);
  // Carriles vivos (no cancelados) para las barritas; uno por pedido.
  const bars = obra.carriles.filter((c) => c.stage !== 'cancelado');

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={`w-full rounded-card border px-2.5 py-2.5 text-left transition-theme duration-200 ${
          selected
            ? 'border-accent bg-row-hover'
            : isHistorial
              ? 'border-line bg-inset opacity-80 hover:opacity-100 hover:bg-row-hover'
              : 'border-line bg-card hover:bg-row-hover'
        } ${obra.hasUrgent && !isHistorial ? 'animate-breathe-urgent' : ''}`}
      >
        {/* Título + badge de estado */}
        <div className="flex items-start justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            {obra.hasNovelty && (
              <span
                className="h-2 w-2 shrink-0 rounded-full bg-info"
                title="Solicitud recién llegada"
                aria-label="Novedad"
              />
            )}
            <span className="truncate text-ui-body font-medium text-fg">{obra.name}</span>
          </div>
          {!isHistorial && obra.carriles.length > 0 && (
            <span className={`shrink-0 rounded-chip border px-1.5 py-0.5 text-ui-label font-medium ${REQUEST_STATUS_STYLE[status]}`}>
              {REQUEST_STATUS_LABEL[status]}
            </span>
          )}
        </div>

        {obra.client && (
          <p className="mt-0.5 truncate text-ui-sm text-faint">{obra.client}</p>
        )}

        {/* Meta: área · quién pidió · fecha */}
        <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ui-sm text-muted">
          <span className="rounded-chip bg-surface-2 px-1.5 py-0.5 text-ui-label text-muted">
            {obra.operatingArea}
          </span>
          {obra.cotizante && <span className="truncate">{obra.cotizante}</span>}
          <span className="tabular-nums text-faint">{fmtDateAr(obra.createdAt)}</span>
        </div>

        {/* Barritas de 3 estados (una por pedido) — sólo Activas (con detalle) */}
        {!isHistorial && bars.length > 0 && (
          <div className="mt-2 flex gap-0.5">
            {bars.map((c) => {
              const st = carrilCardState(c);
              const cls =
                st === 'listo'
                  ? 'bg-pos'
                  : st === 'listoBorrador'
                    ? 'bg-warn'
                    : st === 'noVisto'
                      ? 'bg-info animate-pulse'
                      : 'bg-info';
              return <span key={c.requestId} className={`h-1.5 flex-1 rounded-full ${cls}`} />;
            })}
          </div>
        )}

        {/* Conteo / actividad */}
        {isHistorial ? (
          <p className="mt-1.5 flex items-center justify-between text-ui-sm text-faint">
            <span className="tabular-nums">
              {obra.pedidoCount} pedido{obra.pedidoCount !== 1 ? 's' : ''}
            </span>
            <span className="tabular-nums">{fmtDateAr(obra.lastActivityAt)}</span>
          </p>
        ) : (
          <>
            <p className="mt-1.5 flex flex-wrap items-center gap-x-2 text-ui-sm text-muted">
              <span className="tabular-nums">
                {summary.pedidos} pedido{summary.pedidos !== 1 ? 's' : ''}
              </span>
              <span className="tabular-nums">· {summary.itemsConPrecio}/{summary.itemsTotal} con precio</span>
              {summary.listos > 0 && (
                <span className="tabular-nums text-accent-ink">· {summary.listos}/{summary.pedidos} listos</span>
              )}
            </p>
            {urgent.count > 0 && (
              <p className="mt-1 flex items-center gap-1.5 text-ui-sm font-medium text-warn">
                <TriangleAlert className="h-3.5 w-3.5 shrink-0" strokeWidth={2} aria-hidden />
                {urgent.count} pedido{urgent.count !== 1 ? 's' : ''} urgente{urgent.count !== 1 ? 's' : ''}
                {urgent.nextDue && <span className="tabular-nums">· vence {fmtDateAr(urgent.nextDue)}</span>}
              </p>
            )}
          </>
        )}
      </button>
    </li>
  );
}

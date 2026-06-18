'use client';

// ── ObrasPanel — panel izquierdo de Obras ───────────────────────────────────
// Segmento Activas / Historial (ambos habilitados) · buscador tokenizado (motor
// único matchesQuery) · filtros (área + Con urgencia) · lista de globos de obra.
// Activas: badge de estado, conteo, progreso, SEÑAL DE NOVEDAD (≠ urgencia) y
// aviso de urgencia (banda que respira). Historial: cabecera atenuada (conteo +
// última actividad; el detalle se carga al abrir).

import { useMemo, useState } from 'react';
import { Search, TriangleAlert } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import { REQUEST_STATUS_LABEL, REQUEST_STATUS_STYLE } from '@/lib/priceRequests';
import { Tab } from '@/components/ui/Tabs';
import { IN, SEL } from '@/lib/ui-classes';
import type { PriceRequestStatus } from '@/types';
import type { ObraVM, CarrilVM, TabKey } from './types';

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
  const [area, setArea] = useState<string>('');
  const [urgentOnly, setUrgentOnly] = useState(false);

  const source = tab === 'activas' ? obrasActivas : obrasHistorial;
  const filtered = useMemo(() => {
    return source.filter((o) => {
      if (area && o.operatingArea !== area) return false;
      if (urgentOnly && !o.hasUrgent) return false;
      if (query && !matchesQuery(`${o.name} ${o.client ?? ''}`, query)) return false;
      return true;
    });
  }, [source, area, urgentOnly, query]);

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

      {/* Buscador + filtros */}
      <div className="space-y-2 border-b border-line px-3 py-2.5">
        <div className="relative">
          <Search className="pointer-events-none absolute left-2 top-1/2 h-4 w-4 -translate-y-1/2 text-faint" strokeWidth={2} />
          <input
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar obra o cliente…"
            className={`${IN} pl-8`}
          />
        </div>
        <div className="flex items-center gap-2">
          <select value={area} onChange={(e) => setArea(e.target.value)} className={SEL}>
            <option value="">Todas las áreas</option>
            {areas.map((a) => (
              <option key={a} value={a}>{a}</option>
            ))}
          </select>
          {tab === 'activas' && (
            <button
              type="button"
              onClick={() => setUrgentOnly((p) => !p)}
              title="Mostrar sólo obras con urgencia"
              className={`inline-flex shrink-0 items-center gap-1 rounded-btn border px-2 py-1.5 text-ui-base font-medium transition-theme duration-200 ${
                urgentOnly
                  ? 'border-warn bg-warn-soft text-warn'
                  : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
              }`}
            >
              <TriangleAlert className="h-3.5 w-3.5" strokeWidth={2} />
              Urgencia
            </button>
          )}
        </div>
      </div>

      {/* Lista de globos */}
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
              <ObraGlobe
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

function ObraGlobe({
  obra, selected, onSelect,
}: {
  obra: ObraVM;
  selected: boolean;
  onSelect: () => void;
}) {
  const isHistorial = obra.estado === 'historial';
  const status = worstStatus(obra.carriles);
  const listos = obra.carriles.filter((c) => c.stage === 'listo').length;

  return (
    <li>
      <button
        type="button"
        onClick={onSelect}
        className={`w-full rounded-card border px-2.5 py-2 text-left transition-theme duration-200 ${
          selected
            ? 'border-accent bg-row-hover'
            : isHistorial
              ? 'border-line bg-inset opacity-80 hover:opacity-100 hover:bg-row-hover'
              : 'border-line bg-card hover:bg-row-hover'
        } ${obra.hasUrgent ? 'animate-breathe' : ''}`}
      >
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

        <div className="mt-1.5 flex items-center gap-2 text-ui-sm text-muted">
          <span className="rounded-chip bg-surface-2 px-1.5 py-0.5 text-ui-label text-muted">
            {obra.operatingArea}
          </span>
          <span className="tabular-nums">
            {obra.pedidoCount} pedido{obra.pedidoCount !== 1 ? 's' : ''}
          </span>
          {isHistorial ? (
            <span className="ml-auto tabular-nums text-faint">{fmtDateAr(obra.lastActivityAt)}</span>
          ) : (
            <>
              {listos > 0 && (
                <span className="tabular-nums text-accent-ink">{listos} listo{listos !== 1 ? 's' : ''}</span>
              )}
              {obra.hasUrgent && (
                <TriangleAlert className="ml-auto h-3.5 w-3.5 text-warn" strokeWidth={2} aria-label="Con urgencia" />
              )}
            </>
          )}
        </div>
      </button>
    </li>
  );
}

'use client';

// ── CarrilesBoard — tablero de carriles de una obra ─────────────────────────
// Cabecera de la obra + barra de avance global + un carril por pedido. Cada
// carril avanza por las 4 etapas (STAGE_ORDER); nodo ✓ sobre riel sólido en las
// recorridas, nodo hueco sobre riel punteado en las pendientes. Los cancelados se
// dibujan atenuados, DETENIDOS en su etapa real (cancelledAtStage). Click en un
// carril → abre el drawer del pedido. Todo por tokens (3 temas), Inter + tabular.

import { Fragment } from 'react';
import { Check, Ban, Clock, TriangleAlert } from 'lucide-react';
import { REQUEST_STATUS_LABEL, REQUEST_STATUS_STYLE } from '@/lib/priceRequests';
import type { ObraVM, CarrilVM, CarrilStage } from './types';
import { STAGE_ORDER, STAGE_LABEL } from './types';

function fmtDateAr(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

type Bucket = { conPrecio: number; esperando: number; porPedir: number; total: number };
function bucketCarril(c: CarrilVM): Bucket {
  const live = c.items.filter((i) => !i.superseded && i.status !== 'cancelled');
  let conPrecio = 0, esperando = 0, porPedir = 0;
  for (const i of live) {
    if (i.status === 'resolved') conPrecio++;
    else if (i.askedAt) esperando++;
    else porPedir++;
  }
  return { conPrecio, esperando, porPedir, total: live.length };
}

export function CarrilesBoard({
  obra, onOpenPedido,
}: {
  obra: ObraVM;
  onOpenPedido: (requestId: string) => void;
}) {
  // Avance global de la obra (suma de todos los carriles vivos).
  const totals = obra.carriles.reduce<Bucket>(
    (acc, c) => {
      const b = bucketCarril(c);
      return {
        conPrecio: acc.conPrecio + b.conPrecio,
        esperando: acc.esperando + b.esperando,
        porPedir: acc.porPedir + b.porPedir,
        total: acc.total + b.total,
      };
    },
    { conPrecio: 0, esperando: 0, porPedir: 0, total: 0 },
  );
  const pct = totals.total > 0 ? Math.round((totals.conPrecio / totals.total) * 100) : 0;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* Cabecera de la obra */}
      <header className="shrink-0 border-b border-line bg-surface px-6 py-4 transition-theme">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-ui-heading font-semibold tracking-ui-tight text-fg">
              {obra.name}
            </h1>
            <p className="mt-0.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-ui-base text-muted">
              {obra.client && <span>{obra.client}</span>}
              <span className="rounded-chip bg-surface-2 px-1.5 py-0.5 text-ui-label">{obra.operatingArea}</span>
              {obra.cotizante && <span>· pidió {obra.cotizante}</span>}
              <span className="text-faint">· creada {fmtDateAr(obra.createdAt)}</span>
            </p>
          </div>
        </div>

        {/* Barra de avance global */}
        <div className="mt-3">
          <div className="flex items-center justify-between text-ui-sm text-muted">
            <span className="tabular-nums">
              {totals.conPrecio}/{totals.total} con precio
            </span>
            <span className="flex items-center gap-2 tabular-nums">
              {totals.esperando > 0 && <span className="text-warn">{totals.esperando} esperando</span>}
              {totals.porPedir > 0 && <span className="text-faint">{totals.porPedir} por pedir</span>}
            </span>
          </div>
          <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-bar-track">
            <div className="h-full rounded-full bg-bar-fill transition-[width] duration-300" style={{ width: `${pct}%` }} />
          </div>
        </div>
      </header>

      {/* Tablero de carriles */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        <div className="space-y-2.5">
          {obra.carriles.map((c) => (
            <CarrilRow key={c.requestId} carril={c} onOpen={() => onOpenPedido(c.requestId)} />
          ))}
        </div>
      </div>
    </div>
  );
}

function CarrilRow({ carril, onOpen }: { carril: CarrilVM; onOpen: () => void }) {
  const cancelled = carril.stage === 'cancelado';
  const effectiveStage: CarrilStage = cancelled ? (carril.cancelledAtStage ?? 'solicitud') : carril.stage;
  const currentIndex = STAGE_ORDER.indexOf(effectiveStage as Exclude<CarrilStage, 'cancelado'>);
  const b = bucketCarril(carril);

  return (
    <button
      type="button"
      onClick={onOpen}
      className={`block w-full rounded-card border px-4 py-3 text-left transition-theme duration-200 ${
        cancelled
          ? 'border-line bg-inset opacity-60'
          : 'border-line bg-card hover:bg-row-hover hover:shadow-card'
      } ${carril.isUrgent && !cancelled ? 'animate-breathe' : ''}`}
    >
      {/* Meta del pedido */}
      <div className="mb-2.5 flex items-center justify-between gap-3">
        <div className="flex min-w-0 items-center gap-2">
          {carril.isNew && !cancelled && (
            <span className="h-2 w-2 shrink-0 rounded-full bg-info" title="Recién llegado" aria-label="Novedad" />
          )}
          <span className="truncate text-ui-body font-medium text-fg">
            {carril.revisionLabel ?? (carril.requestType === 'composition' ? 'Compuesto' : 'Solicitud')}
          </span>
          <span className={`shrink-0 rounded-chip border px-1.5 py-0.5 text-ui-label font-medium ${REQUEST_STATUS_STYLE[carril.headerStatus]}`}>
            {REQUEST_STATUS_LABEL[carril.headerStatus]}
          </span>
          {carril.isUrgent && (
            <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} aria-label="Urgente" />
          )}
        </div>
        <div className="flex shrink-0 items-center gap-3 text-ui-sm text-muted">
          {carril.targetDate && (
            <span className="flex items-center gap-1">
              <Clock className="h-3.5 w-3.5" strokeWidth={2} />
              {fmtDateAr(carril.targetDate)}
            </span>
          )}
          <span className="tabular-nums">{b.total} ítem{b.total !== 1 ? 's' : ''}</span>
        </div>
      </div>

      {/* Riel de 4 etapas */}
      <div className="flex items-center">
        {STAGE_ORDER.map((st, i) => {
          const done = i < currentIndex;
          const current = i === currentIndex;
          return (
            <Fragment key={st}>
              {i > 0 && (
                <div
                  className={
                    i <= currentIndex
                      ? 'h-0.5 flex-1 bg-accent'
                      : 'flex-1 border-t-2 border-dotted border-line-2'
                  }
                />
              )}
              <div className="flex flex-col items-center gap-1" style={{ flex: '0 0 auto' }}>
                <span
                  className={`flex h-6 w-6 items-center justify-center rounded-full text-ui-label font-semibold transition-theme ${
                    cancelled && current
                      ? 'border-2 border-muted bg-surface text-muted'
                      : done
                        ? 'bg-accent text-white'
                        : current
                          ? 'border-2 border-accent bg-surface text-accent-ink'
                          : 'border border-line-2 bg-surface text-faint'
                  }`}
                >
                  {cancelled && current ? (
                    <Ban className="h-3.5 w-3.5" strokeWidth={2.5} />
                  ) : done ? (
                    <Check className="h-3.5 w-3.5" strokeWidth={3} />
                  ) : (
                    i + 1
                  )}
                </span>
                <span
                  className={`whitespace-nowrap text-ui-label ${
                    current ? 'font-medium text-fg' : 'text-faint'
                  }`}
                >
                  {STAGE_LABEL[st]}
                </span>
              </div>
            </Fragment>
          );
        })}
      </div>

      {/* Conteo por estado */}
      {!cancelled && (
        <div className="mt-2 flex items-center gap-3 text-ui-sm text-muted">
          {b.conPrecio > 0 && <span className="text-accent-ink tabular-nums">{b.conPrecio} con precio</span>}
          {b.esperando > 0 && <span className="text-warn tabular-nums">{b.esperando} esperando</span>}
          {b.porPedir > 0 && <span className="text-faint tabular-nums">{b.porPedir} por pedir</span>}
        </div>
      )}
    </button>
  );
}

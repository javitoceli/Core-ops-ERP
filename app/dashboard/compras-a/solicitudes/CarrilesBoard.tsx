'use client';

// ── CarrilesBoard — tablero de carriles de una obra (swimlanes, boceto) ──────
// Globo de la obra (título + cliente + área + quién pidió + fecha) + gadget
// "Cotización de la obra" (avance bicolor verde/naranja + %) + "Cerrar y archivar".
// Debajo, un CARRIL por pedido: columna de etiqueta (Ticket · Rev · área · técnico ·
// fecha) + 4 celdas de etapa con RIEL (recorrido sólido / pendiente en GUIONES que
// llegan al círculo) y, en la etapa actual, una tarjeta con globitos (un punto por
// ítem: gris→naranja→verde). Etapas: solicitud=gris · proceso=CELESTE · prov=NARANJA
// · listo=VERDE (verde exclusivo de "listo"). Cancelado se dibuja DETENIDO en su
// etapa real (deriveCancelledStageAt) y atenuado. Click en un carril → drawer.

import { useMemo, useState, type CSSProperties } from 'react';
import {
  Check, Ban, Clock, TriangleAlert, Mail, Truck, CheckCircle2, ArrowRight,
  Package, Snowflake,
} from 'lucide-react';
import type { ObraVM, CarrilVM, CarrilStage, ItemVM } from './types';
import { STAGE_ORDER, STAGE_LABEL } from './types';
import { bucketCarril, obraSummary } from './carrilSummary';
import { ReasonPromptModal } from './ReasonPromptModal';

function fmtDateAr(iso: string): string {
  const d = new Date(iso.length === 10 ? iso + 'T00:00:00' : iso);
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}
function fmtDateTimeAr(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit', hour: '2-digit', minute: '2-digit',
  });
}

// Color de cada etapa (los cuatro). Verde reservado para "listo".
type StageKey = Exclude<CarrilStage, 'cancelado'>;
const STAGE_DOT: Record<StageKey, string> = {
  solicitud: 'bg-faint', proceso: 'bg-info', prov: 'bg-warn', listo: 'bg-pos',
};
const STAGE_LEFT: Record<StageKey, string> = {
  solicitud: 'border-l-faint', proceso: 'border-l-info', prov: 'border-l-warn', listo: 'border-l-pos',
};
const STAGE_ICON_COLOR: Record<StageKey, string> = {
  solicitud: 'text-muted', proceso: 'text-info', prov: 'text-warn', listo: 'text-pos',
};

const GRID = 'grid grid-cols-[230px_repeat(4,minmax(140px,1fr))]';

export function CarrilesBoard({
  obra, onOpenPedido, onArchive,
}: {
  obra: ObraVM;
  onOpenPedido: (requestId: string) => void;
  onArchive: (reason: string) => void;
}) {
  const [archiveOpen, setArchiveOpen] = useState(false);
  const isHistorial = obra.estado === 'historial';
  const totals = obraSummary(obra.carriles);

  // Número de ticket estable por obra: por orden de creación (más viejo = 001).
  const ticketByReq = useMemo(() => {
    const byCreated = [...obra.carriles].sort((a, b) => a.createdAt.localeCompare(b.createdAt));
    const m = new Map<string, number>();
    byCreated.forEach((c, i) => m.set(c.requestId, i + 1));
    return m;
  }, [obra.carriles]);

  // Orden de filas FIJO por número de ticket ASCENDENTE (001 arriba; cada ticket
  // nuevo se agrega al final), independiente de la etapa: un pedido avanza dentro
  // de su carril y nunca cambia de fila (el usuario no pierde de vista el que está
  // trabajando). Mismo criterio que el número de ticket: orden de creación.
  const lanes = [...obra.carriles].sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  const unfinished = obra.carriles.filter(
    (c) => c.headerStatus === 'open' || c.headerStatus === 'in_progress',
  ).length;

  return (
    <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
      {/* ── Globo de la obra ── */}
      <header className="shrink-0 border-b border-line bg-surface px-6 py-4 transition-theme">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h1 className="truncate text-2xl font-bold tracking-ui-tight text-fg">{obra.name}</h1>
            <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-ui-base text-muted">
              <span className="rounded-chip bg-raise px-2 py-0.5 text-ui-sm font-medium text-fg">
                {obra.operatingArea}
              </span>
              {obra.cotizante && <span>pidió {obra.cotizante}</span>}
              <span className="text-faint">creada {fmtDateAr(obra.createdAt)}</span>
              {obra.client && <span className="font-medium text-fg">{obra.client}</span>}
            </div>
          </div>
          {!isHistorial && (
            <button
              type="button"
              onClick={() => setArchiveOpen(true)}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-line-2 bg-surface-2 px-3 py-1.5 text-ui-base font-medium text-muted transition-theme hover:bg-raise hover:text-fg"
            >
              <Package className="h-4 w-4" strokeWidth={2} aria-hidden />
              Cerrar y archivar
            </button>
          )}
        </div>

        {/* Gadget "Cotización de la obra" */}
        <div className="mt-3.5 grid grid-cols-1 items-center gap-3 border-t border-line pt-3.5 sm:grid-cols-[minmax(170px,220px)_1fr_auto]">
          <div className="text-ui-sm text-muted">
            <span className="block text-ui-label uppercase tracking-label text-faint">Cotización de la obra</span>
            <span className="tabular-nums text-fg">{totals.itemsTotal}</span> ítems ·{' '}
            <span className="tabular-nums text-fg">{totals.pedidos}</span> pedido{totals.pedidos !== 1 ? 's' : ''}
          </div>
          <div className="flex h-3 gap-0.5 overflow-hidden rounded-full bg-bar-track">
            <div className="h-full bg-pos" style={{ width: `${totals.itemsTotal ? (totals.itemsConPrecio / totals.itemsTotal) * 100 : 0}%` }} />
            <div className="h-full bg-warn" style={{ width: `${totals.itemsTotal ? (totals.itemsEsperando / totals.itemsTotal) * 100 : 0}%` }} />
          </div>
          <div className="text-right">
            <div className="text-2xl font-bold leading-none tracking-ui-tight text-accent-ink tabular-nums">{totals.pct}%</div>
            <div className="mt-1 text-ui-sm text-muted tabular-nums">
              {totals.itemsConPrecio} con precio · {totals.itemsEsperando} esperando · {totals.itemsPorPedir} por pedir
            </div>
          </div>
        </div>
      </header>

      {/* ── Tablero ── */}
      <div className="min-h-0 flex-1 overflow-y-auto px-6 py-4">
        {isHistorial && (
          <div className="mb-4 flex items-center gap-2.5 rounded-card border border-dashed border-line-2 bg-inset px-4 py-2.5">
            <Snowflake className="h-4 w-4 shrink-0 text-muted" strokeWidth={2} aria-hidden />
            <p className="text-ui-base text-muted">
              Obra <span className="font-medium text-fg">archivada</span> — el tablero quedó congelado tal como se trabajó.
            </p>
          </div>
        )}

        <div className="overflow-x-auto">
          <div className="min-w-[760px] overflow-hidden rounded-card border border-line-2 bg-surface-2 shadow-card">
            {/* Cabecera de etapas */}
            <div className={`${GRID} bg-inset`}>
              <div className="px-3.5 py-2.5 text-ui-label uppercase tracking-label text-faint">
                Pedido ↓ / Etapa →
              </div>
              {STAGE_ORDER.map((st) => (
                <div key={st} className="flex items-center justify-center gap-1.5 border-l border-line px-3 py-2.5 text-center text-ui-sm font-medium text-fg">
                  <span className={`h-2 w-2 shrink-0 rounded-full ${STAGE_DOT[st]}`} />
                  {STAGE_LABEL[st]}
                </div>
              ))}
            </div>

            {lanes.map((c) => (
              <CarrilLane
                key={c.requestId}
                carril={c}
                ticket={ticketByReq.get(c.requestId) ?? 0}
                onOpen={() => onOpenPedido(c.requestId)}
              />
            ))}
          </div>
        </div>

        {/* Leyenda */}
        <div className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-1.5 border-t border-line pt-3 text-ui-sm text-muted">
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-pos" /> ítem con precio</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-warn" /> esperando proveedor · borrador</span>
          <span className="flex items-center gap-1.5"><span className="h-2.5 w-2.5 rounded-sm bg-bar-track" /> por pedir</span>
          <span className="flex items-center gap-1.5">
            <Check className="h-3.5 w-3.5 text-accent-ink" strokeWidth={2.5} /> etapa recorrida
            <span className="ml-1 inline-block h-0 w-5 border-t-2 border-dotted border-line-2" /> por recorrer
          </span>
        </div>
      </div>

      {archiveOpen && (
        <ReasonPromptModal
          title="Cerrar y archivar la obra"
          message={
            unfinished > 0
              ? `Hay ${unfinished} pedido${unfinished !== 1 ? 's' : ''} sin terminar. Al archivar se cierran y la obra pasa al Historial. ¿Seguro? (podés dejar un motivo, opcional)`
              : 'La obra pasa al Historial. ¿Seguro? (podés dejar un motivo, opcional)'
          }
          confirmLabel="Cerrar y archivar"
          placeholder="Motivo del archivado (opcional)…"
          onConfirm={(reason) => { onArchive(reason); setArchiveOpen(false); }}
          onClose={() => setArchiveOpen(false)}
        />
      )}
    </div>
  );
}

// ── Un carril (fila) ─────────────────────────────────────────────────────────
function CarrilLane({ carril, ticket, onOpen }: { carril: CarrilVM; ticket: number; onOpen: () => void }) {
  const cancelled = carril.stage === 'cancelado';
  const effectiveStage: StageKey = cancelled ? (carril.cancelledAtStage ?? 'solicitud') : (carril.stage as StageKey);
  const currentIndex = STAGE_ORDER.indexOf(effectiveStage);
  const revShort = carril.revisionLabel ? carril.revisionLabel.split('—')[0].trim() : null;

  return (
    <div className={`${GRID} border-t border-line ${cancelled ? 'opacity-60' : ''}`}>
      {/* Etiqueta del carril */}
      <button
        type="button"
        onClick={onOpen}
        className="flex flex-col gap-1 px-3.5 py-3 text-left transition-theme hover:bg-raise"
      >
        <div className="flex items-center gap-2">
          <span className={`text-ui-body font-semibold tracking-ui-tight text-fg ${cancelled ? 'line-through' : ''}`}>
            Ticket {String(ticket).padStart(3, '0')}
          </span>
          {revShort && (
            <span className="shrink-0 rounded-chip border border-line bg-inset px-1.5 py-0.5 text-ui-label font-medium text-muted">
              {revShort}
            </span>
          )}
          {carril.isUrgent && !cancelled && (
            <TriangleAlert className="h-3.5 w-3.5 shrink-0 text-warn" strokeWidth={2} aria-label="Urgente" />
          )}
        </div>
        <div className="text-ui-sm text-muted">
          {carril.requestType === 'composition' ? 'Compuesto' : 'Of. Técnica'}
          {' · '}
          <span className="tabular-nums">{fmtDateTimeAr(carril.createdAt)}</span>
        </div>
        {carril.isUrgent && carril.targetDate && !cancelled && (
          <div className="flex items-center gap-1 text-ui-sm font-medium text-warn">
            <Clock className="h-3 w-3" strokeWidth={2} aria-hidden />
            vence <span className="tabular-nums">{fmtDateAr(carril.targetDate)}</span>
          </div>
        )}
        {carril.cancelRequested && !cancelled && (
          <div className="mt-0.5 inline-flex w-fit items-center gap-1 rounded-chip border border-neg bg-neg-soft px-1.5 py-0.5 text-ui-label font-medium text-neg">
            <Ban className="h-3 w-3" strokeWidth={2} aria-hidden /> OT pidió cancelar
          </div>
        )}
      </button>

      {/* 4 celdas de etapa */}
      {STAGE_ORDER.map((st, i) => (
        <StageCell
          key={st}
          carril={carril}
          stageKey={st}
          index={i}
          currentIndex={currentIndex}
          cancelled={cancelled}
          onOpen={onOpen}
        />
      ))}
    </div>
  );
}

function railStyle(done: boolean, current: boolean, cancelled: boolean): CSSProperties {
  if (done) return { background: 'var(--accent)' };
  if (current) {
    return {
      backgroundImage: cancelled
        ? 'linear-gradient(90deg, var(--neg) 0 50%, transparent 50%)'
        : 'linear-gradient(90deg, var(--accent) 0 50%, transparent 50%)',
    };
  }
  // future
  return { backgroundImage: 'repeating-linear-gradient(90deg, var(--line-2) 0 5px, transparent 5px 11px)' };
}

function StageCell({
  carril, stageKey, index, currentIndex, cancelled, onOpen,
}: {
  carril: CarrilVM;
  stageKey: StageKey;
  index: number;
  currentIndex: number;
  cancelled: boolean;
  onOpen: () => void;
}) {
  const done = index < currentIndex;
  const current = index === currentIndex;

  return (
    <div className="relative grid min-h-[108px] place-items-center border-l border-line px-3 py-3">
      {/* Riel horizontal */}
      <span
        aria-hidden
        className="absolute inset-x-0 top-1/2 h-0.5 -translate-y-1/2"
        style={railStyle(done, current, cancelled)}
      />
      {current ? (
        cancelled ? (
          <CancelCard carril={carril} stageKey={stageKey} onOpen={onOpen} />
        ) : (
          <StageCard carril={carril} stageKey={stageKey} onOpen={onOpen} />
        )
      ) : (
        <Node done={done} />
      )}
    </div>
  );
}

function Node({ done }: { done: boolean }) {
  if (done) {
    return (
      <span className="relative z-[1] flex h-6 w-6 items-center justify-center rounded-full bg-accent text-white">
        <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden />
      </span>
    );
  }
  return <span className="relative z-[1] h-5 w-5 rounded-full border-2 border-dashed border-line-2 bg-surface-2" />;
}

// Globitos: un punto por ítem vivo (gris=por pedir / naranja=esperando o borrador
// / verde=oficial). Acumulación tipo "batería": lo terminado (verde) se agrupa al
// principio, luego lo pedido/esperando o con borrador (naranja) y lo por pedir
// (gris) al final → de un vistazo se ve cuánto falta (todo verde salvo las últimas
// = faltan esas). Anchas iguales (flex-1), ancladas (no flotan según la cantidad).
function Globitos({ items }: { items: ItemVM[] }) {
  const live = items.filter((i) => i.status !== 'cancelled' && !i.superseded);
  if (live.length === 0) return null;
  const rank = (it: ItemVM) => (it.status === 'resolved' ? 0 : it.askedAt || it.draftPrice != null ? 1 : 2);
  const sorted = [...live].sort((a, b) => rank(a) - rank(b));
  return (
    <div className="mt-1.5 flex gap-0.5">
      {sorted.map((it) => {
        const cls = it.status === 'resolved' ? 'bg-pos' : it.askedAt || it.draftPrice != null ? 'bg-warn' : 'bg-bar-track';
        return <span key={it.id} className={`h-1.5 flex-1 rounded-full ${cls}`} />;
      })}
    </div>
  );
}

function StageCard({ carril, stageKey, onOpen }: { carril: CarrilVM; stageKey: StageKey; onOpen: () => void }) {
  const b = bucketCarril(carril);
  // Listo con borradores: el pedido llegó a "listo" porque todos sus ítems tienen
  // precio, pero N son borrador (no oficial). Tono warn propio (≠ verde del listo
  // resuelto sólo con oficiales) para que nunca se confundan.
  const listoConBorrador = stageKey === 'listo' && b.borrador > 0;
  const leftCls = listoConBorrador ? 'border-l-warn' : STAGE_LEFT[stageKey];
  return (
    <button
      type="button"
      onClick={onOpen}
      // Novedad: el recuadro de la etapa "Solicitud" de un pedido recién llegado
      // (isNew, aún sin abrir) respira con el halo de novedad (anillo + glow azul
      // por token --info, en los 3 temas). Al abrirlo pasa a "proceso" y el halo se
      // apaga. ≠ urgencia (naranja-rojizo). La card en sí no cambia.
      className={`relative z-[1] w-full max-w-[210px] rounded-input border border-l-[3px] border-line-2 ${leftCls} bg-card px-2.5 py-2 text-left shadow-card transition-theme hover:shadow-pop ${
        carril.isNew && stageKey === 'solicitud' ? 'motion-safe:animate-breathe-novelty' : ''
      }`}
    >
      {stageKey === 'solicitud' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <Mail className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.solicitud}`} strokeWidth={2} aria-hidden />
            Llegó {carril.note ? 'con nota' : 'de O. Técnica'}
          </div>
          {carril.note && (
            <p className="mt-1 line-clamp-2 text-ui-sm italic text-muted">&ldquo;{carril.note}&rdquo;</p>
          )}
          <p className="mt-1 text-ui-sm text-muted tabular-nums">{b.total} ítem{b.total !== 1 ? 's' : ''}</p>
          <span className="mt-1.5 inline-flex items-center gap-1 text-ui-sm font-medium text-accent-ink">
            <ArrowRight className="h-3 w-3" strokeWidth={2} aria-hidden /> abrir → pasa a proceso
          </span>
        </>
      )}
      {stageKey === 'proceso' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <Clock className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.proceso}`} strokeWidth={2} aria-hidden />
            Analizando
          </div>
          <Globitos items={carril.items} />
          <p className="mt-1 text-ui-sm text-muted tabular-nums">{b.conPrecio}/{b.total} con precio · sin pedir aún</p>
        </>
      )}
      {stageKey === 'prov' && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <Truck className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.prov}`} strokeWidth={2} aria-hidden />
            Esperando precios
          </div>
          <Globitos items={carril.items} />
          <p className="mt-1 text-ui-sm text-muted tabular-nums">
            {b.esperando} esperando{b.porPedir > 0 ? ` · faltan ${b.porPedir} por pedir` : ''}
          </p>
        </>
      )}
      {stageKey === 'listo' && !listoConBorrador && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <CheckCircle2 className={`h-3.5 w-3.5 ${STAGE_ICON_COLOR.listo}`} strokeWidth={2} aria-hidden />
            Precio listo
          </div>
          <Globitos items={carril.items} />
          <p className="mt-1 text-ui-sm text-muted tabular-nums">{b.conPrecio}/{b.total} con precio · cotización lista</p>
        </>
      )}
      {listoConBorrador && (
        <>
          <div className="flex items-center gap-1.5 text-ui-base font-semibold text-fg">
            <CheckCircle2 className="h-3.5 w-3.5 text-warn" strokeWidth={2} aria-hidden />
            Listo
            <span className="rounded-chip border border-warn bg-warn-soft px-1.5 py-0.5 text-ui-label font-semibold tabular-nums text-warn">
              {b.borrador} borrador{b.borrador !== 1 ? 'es' : ''}
            </span>
          </div>
          <Globitos items={carril.items} />
          <p className="mt-1 text-ui-sm text-muted tabular-nums">
            {b.conPrecio}/{b.total} oficial · {b.borrador} borrador{b.borrador !== 1 ? 'es' : ''} (no oficial)
          </p>
        </>
      )}
    </button>
  );
}

function CancelCard({ carril, stageKey, onOpen }: { carril: CarrilVM; stageKey: StageKey; onOpen: () => void }) {
  void stageKey;
  return (
    <button
      type="button"
      onClick={onOpen}
      className="relative z-[1] w-full max-w-[210px] rounded-input border border-dashed border-neg bg-neg-soft px-2.5 py-2 text-left transition-theme"
    >
      <div className="flex items-center gap-1.5 text-ui-base font-semibold text-neg">
        <Ban className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
        Cancelado
        {carril.cancelledAt && <span className="font-normal text-muted tabular-nums">· {fmtDateAr(carril.cancelledAt)}</span>}
      </div>
      {carril.cancelReason && (
        <p className="mt-1 line-clamp-2 text-ui-sm text-muted">{carril.cancelReason}</p>
      )}
    </button>
  );
}

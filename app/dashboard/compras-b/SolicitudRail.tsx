'use client';

// ── SolicitudRail — rail lateral del espacio de trabajo (Tanda C1) ──────────
// Réplica del patrón "Estructura" de OT (StructureColumn): texto + barra de
// neón en el nodo activo, guía hairline en los hijos, colapso a tira fina.
// Árbol: SOLICITUD como nodo de primer nivel (equivalente a "nivel") → sus
// ÓRDENES como hijos (equivalente a "tipologías") → los PEDIDOS se despliegan
// SOLO al hacer click en una orden (no fijos). Click en cada nodo navega la
// interfaz a ese contexto. Reemplaza el listado de fuentes+obras en columna,
// que no escalaba con muchas obras activas (esa lista vive en ObrasHomeB).

import { useEffect, useState } from 'react';
import { ChevronLeft, ChevronRight, ChevronDown, ArrowLeft, Hourglass } from 'lucide-react';
import type { CaseStageKey } from './caseShared';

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

export function SolicitudRail({
  obraName, obraClient, cascade, activeStage, focusApprovalId, focusOrderId,
  onNavigate, onBack, collapsed, onToggleCollapse,
}: {
  obraName: string;
  obraClient: string | null;
  /** Cascada solicitud → órdenes → pedidos (null mientras el caso se congela). */
  cascade: CascadeVM | null;
  activeStage: CaseStageKey;
  focusApprovalId: string | null;
  focusOrderId: string | null;
  onNavigate: (stage: CaseStageKey, target?: { approvalId?: string; orderId?: string }) => void;
  onBack: () => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
}) {
  // Los pedidos aparecen al hacer click en una orden (despliegue por orden).
  const [expandedOrdenes, setExpandedOrdenes] = useState<Set<string>>(new Set());

  // El pedido enfocado siempre queda visible: desplegar su orden.
  useEffect(() => {
    if (!focusOrderId || !cascade) return;
    const owner = cascade.ordenes.find((o) => o.pedidos.some((p) => p.orderId === focusOrderId));
    if (!owner) return;
    setExpandedOrdenes((prev) => (prev.has(owner.approvalId) ? prev : new Set(prev).add(owner.approvalId)));
  }, [focusOrderId, cascade]);

  // Nodo activo derivado del contexto actual de la interfaz.
  const activeOrdenId = activeStage === 'orders' ? focusApprovalId : null;
  const activePedidoId = activeStage === 'tracking' ? focusOrderId : null;
  const solicitudActive = !activeOrdenId && !activePedidoId;

  // Colapsado: tira fina vertical con flecha para re-abrir (patrón B9 de OT).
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
          <ChevronRight size={18} strokeWidth={2} aria-hidden />
        </button>
      </aside>
    );
  }

  function toggleOrdenExpanded(approvalId: string) {
    setExpandedOrdenes((prev) => {
      const next = new Set(prev);
      if (next.has(approvalId)) next.delete(approvalId);
      else next.add(approvalId);
      return next;
    });
  }

  return (
    <aside className="flex w-60 shrink-0 flex-col overflow-hidden border-r border-line bg-surface transition-theme">
      {/* Volver a la pantalla de obras + colapso */}
      <div className="flex items-center justify-between border-b border-line px-3 py-2.5">
        <button
          type="button"
          onClick={onBack}
          className="flex items-center gap-1.5 rounded-input px-1.5 py-1 text-ui-sm font-medium text-muted transition-theme hover:bg-raise hover:text-fg"
          title="Volver a la lista de obras"
        >
          <ArrowLeft size={14} strokeWidth={2} aria-hidden />
          Obras
        </button>
        <button
          type="button"
          onClick={onToggleCollapse}
          className="flex h-6 w-6 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
          title="Ocultar estructura"
          aria-label="Ocultar estructura"
        >
          <ChevronLeft size={18} strokeWidth={2} aria-hidden />
        </button>
      </div>

      {/* Obra activa */}
      <div className="border-b border-line px-4 py-2.5">
        <p className="truncate text-ui-base font-semibold text-fg" title={obraName}>{obraName}</p>
        {obraClient && <p className="truncate text-ui-sm text-muted">{obraClient}</p>}
      </div>

      <div className="flex-1 overflow-y-auto py-1.5">
        {!cascade ? (
          <p className="px-4 py-3 text-ui-sm text-faint">Congelando la planilla…</p>
        ) : (
          <>
            {/* Nodo SOLICITUD (primer nivel — equivalente a "nivel" de OT) */}
            <button
              type="button"
              onClick={() => onNavigate('request')}
              className="group relative flex w-full items-center gap-2 px-3 py-2 text-left"
              title="Ir a la solicitud (paso 1 — la bolsa)"
            >
              {solicitudActive && (
                <span aria-hidden className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded bg-accent animate-navglow" />
              )}
              <span className={`truncate text-ui-base font-semibold ${solicitudActive ? 'text-accent-ink' : 'text-fg group-hover:text-accent-ink'}`}>
                {cascade.solicitudLabel}
              </span>
              {cascade.inReview && (
                <Hourglass className="h-3 w-3 shrink-0 text-info" strokeWidth={2} aria-label="Orden en revisión de Gerencia" />
              )}
            </button>

            {/* ÓRDENES (hijos — equivalente a "tipologías"; guía hairline) */}
            <div className="ml-[18px] border-l border-line py-0.5">
              {cascade.ordenes.length === 0 ? (
                <p className="px-3 py-1.5 text-ui-sm italic text-faint">
                  {cascade.inReview ? 'orden en revisión de Gerencia' : 'sin órdenes aprobadas todavía'}
                </p>
              ) : (
                cascade.ordenes.map((o) => {
                  const isExpanded = expandedOrdenes.has(o.approvalId);
                  const on = activeOrdenId === o.approvalId;
                  return (
                    <div key={o.approvalId}>
                      <div className={`group relative flex items-center gap-1 rounded-r-input pr-2 transition-theme ${on ? 'bg-raise' : 'hover:bg-row-hover'}`}>
                        <button
                          type="button"
                          onClick={() => toggleOrdenExpanded(o.approvalId)}
                          className={`-my-1 flex shrink-0 items-center py-1 pl-2 transition-theme ${on ? 'text-accent-ink' : 'text-faint hover:text-fg'}`}
                          title={isExpanded ? 'Ocultar pedidos' : 'Ver pedidos'}
                          aria-label={isExpanded ? 'Ocultar pedidos' : 'Ver pedidos'}
                          aria-expanded={isExpanded}
                        >
                          {isExpanded
                            ? <ChevronDown size={13} strokeWidth={2} className="shrink-0" aria-hidden />
                            : <ChevronRight size={13} strokeWidth={2} className="shrink-0" aria-hidden />}
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            setExpandedOrdenes((prev) => (prev.has(o.approvalId) ? prev : new Set(prev).add(o.approvalId)));
                            onNavigate('orders', { approvalId: o.approvalId });
                          }}
                          className="relative flex min-w-0 flex-1 items-baseline gap-1.5 py-1.5 text-left"
                          title="Ir a esta orden en la pestaña Órdenes de compra"
                        >
                          {on && (
                            <span aria-hidden className="absolute -left-[23px] top-1.5 bottom-1.5 w-[2.5px] rounded bg-accent animate-navglow" />
                          )}
                          <span className={`shrink-0 text-ui-sm ${on ? 'font-semibold text-accent-ink' : 'font-medium text-muted group-hover:text-fg'}`}>
                            {o.label}
                          </span>
                          <span className="min-w-0 truncate text-ui-label tabular-nums text-faint">{o.meta}</span>
                        </button>
                      </div>

                      {/* PEDIDOS de la orden desplegada (sólo al click) */}
                      {isExpanded && (
                        <div className="ml-[15px] border-l border-line py-0.5">
                          {o.pedidos.length === 0 ? (
                            <p className="px-3 py-1 text-ui-label italic text-faint">sin pedidos todavía</p>
                          ) : (
                            o.pedidos.map((p) => {
                              const pOn = activePedidoId === p.orderId;
                              return (
                                <button
                                  key={p.orderId}
                                  type="button"
                                  onClick={() => onNavigate('tracking', { orderId: p.orderId })}
                                  className={`relative flex w-full items-center gap-1.5 py-1 pl-3 pr-2 text-left transition-theme ${pOn ? 'bg-raise' : 'hover:bg-row-hover'}`}
                                  title="Ir a este pedido en la pestaña Seguimiento"
                                >
                                  {pOn && (
                                    <span aria-hidden className="absolute -left-px top-1 bottom-1 w-[2.5px] rounded bg-accent animate-navglow" />
                                  )}
                                  <span className={`min-w-0 truncate text-ui-sm ${pOn ? 'font-semibold text-accent-ink' : 'text-muted hover:text-fg'}`} title={p.label}>
                                    {p.label}
                                  </span>
                                  <span className={`shrink-0 rounded border px-1 py-px text-[8px] ${p.stateCls}`}>{p.stateLabel}</span>
                                </button>
                              );
                            })
                          )}
                        </div>
                      )}
                    </div>
                  );
                })
              )}
            </div>
          </>
        )}
      </div>
    </aside>
  );
}

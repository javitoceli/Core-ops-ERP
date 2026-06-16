'use client';

// ── RevisionRequestsTab (Tanda 3 — feature Solicitudes) ───────────────────────
// Pestaña "Solicitudes" del panel de Análisis. Muestra los ítems enviados a
// Compras agrupados en globos (un globo = una price_review_request). Cada globo
// lleva fecha/hora de envío, target_date, estado de workflow canónico
// (Pendiente / En proceso / Realizado / Cancelada) y la lista de sus ítems.
//
// · Activas (Pendiente / En proceso) arriba, prominentes.
// · Realizadas atenuadas debajo (registro histórico — línea de tiempo para
//   reclamar demoras). El globo realizado NO se disuelve.
// · Canceladas bajo toggle (ocultas por defecto).
// · Ítem con budget_item_id null → "ya no está en la cotización".
// · Compuestos: los ítems-componente se agrupan bajo su compuesto (recipe_id_
//   snapshot + designación viva del budget_item).
//
// Sólo lectura + cancelar (decisión de alcance OT). El estado se sincroniza con
// Compras vía el rollup server-side; acá se LEE (la única fuente de verdad es la DB).

import { useMemo, useState } from 'react';
import {
  maturityLabel, maturityTone, TONE_BADGE_CLASS,
  type PriceMaturity,
} from '@/lib/priceMaturity';
import {
  REQUEST_STATUS_LABEL, REQUEST_STATUS_STYLE, REQUEST_ITEM_STATUS_LABEL,
  isRequestActive,
} from '@/lib/priceRequests';
import type { OtRequestRow, OtRequestItemRow } from './PriceRequestPanel';

type Props = {
  requests: OtRequestRow[];
  requestItems: OtRequestItemRow[];
  /** budget_item_id → designación viva del compuesto (para agrupar componentes). */
  liveDesignationByBudgetItem: Record<string, string>;
  onCancelRequest: (requestId: string) => void;
  onCancelItem: (requestId: string, itemId: string) => void;
  busy: boolean;
};

// ── Helpers de formato ────────────────────────────────────────────────────────

function fmtCurrency(n: number) {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}
function fmtDateTime(iso: string) {
  const d = new Date(iso);
  return d.toLocaleString('es-AR', {
    day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit',
  });
}
function fmtDate(isoDate: string) {
  // isoDate = 'YYYY-MM-DD' (target_date) o timestamptz; mostramos solo la fecha.
  const d = new Date(isoDate.length === 10 ? isoDate + 'T00:00:00' : isoDate);
  return d.toLocaleDateString('es-AR');
}
function daysSince(iso: string): number {
  const ms = Date.now() - new Date(iso).getTime();
  return Math.max(0, Math.floor(ms / 86_400_000));
}
function isOverdue(targetDate: string | null): boolean {
  if (!targetDate) return false;
  const target = new Date(targetDate.length === 10 ? targetDate + 'T00:00:00' : targetDate);
  const today = new Date();
  today.setHours(0, 0, 0, 0);
  return target.getTime() < today.getTime();
}

// Orden de presentación: activas primero, luego realizadas, luego canceladas.
const STATUS_ORDER: Record<OtRequestRow['status'], number> = {
  open: 0, in_progress: 1, resolved: 2, cancelled: 3,
};

export default function RevisionRequestsTab({
  requests, requestItems, liveDesignationByBudgetItem,
  onCancelRequest, onCancelItem, busy,
}: Props) {
  const [showCancelled, setShowCancelled] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);

  // Ítems por globo.
  const itemsByRequest = useMemo(() => {
    const map: Record<string, OtRequestItemRow[]> = {};
    for (const it of requestItems) (map[it.request_id] ??= []).push(it);
    return map;
  }, [requestItems]);

  const visibleRequests = useMemo(() => {
    const list = requests.filter((r) => showCancelled ? true : r.status !== 'cancelled');
    return [...list].sort((a, b) => {
      const so = STATUS_ORDER[a.status] - STATUS_ORDER[b.status];
      if (so !== 0) return so;
      return b.created_at.localeCompare(a.created_at);
    });
  }, [requests, showCancelled]);

  const activeCount = requests.filter((r) => isRequestActive(r.status)).length;
  const cancelledCount = requests.filter((r) => r.status === 'cancelled').length;

  if (requests.length === 0) {
    return (
      <div className="flex-1 overflow-y-auto px-5 py-8">
        <div className="rounded-md border border-dashed border-line py-12 text-center">
          <p className="text-sm font-medium text-fg">Sin solicitudes</p>
          <p className="mt-1 text-xs text-faint max-w-md mx-auto">
            Cuando envíes ítems a pedir precio desde la pestaña Análisis, aparecerán
            acá agrupados por solicitud, con su estado y fecha de envío.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="flex-1 overflow-y-auto px-5 py-4 space-y-3 text-xs">
      {/* Resumen + toggle de canceladas */}
      <div className="flex items-center justify-between">
        <p className="text-[11px] text-muted">
          {activeCount} activa{activeCount !== 1 ? 's' : ''} · {requests.length} en total
        </p>
        {cancelledCount > 0 && (
          <button
            type="button"
            onClick={() => setShowCancelled((p) => !p)}
            className="text-[10px] rounded border border-line px-2 py-0.5 text-muted hover:bg-row-hover"
          >
            {showCancelled ? 'Ocultar canceladas' : `Ver canceladas (${cancelledCount})`}
          </button>
        )}
      </div>

      {visibleRequests.map((req) => {
        const items = itemsByRequest[req.id] ?? [];
        const liveItems = items.filter((i) => !i.superseded_at);
        const openItems      = liveItems.filter((i) => i.status === 'open').length;
        const resolvedItems  = liveItems.filter((i) => i.status === 'resolved').length;
        const cancelledItems = liveItems.filter((i) => i.status === 'cancelled').length;
        const orphanItems    = liveItems.filter((i) => i.budget_item_id === null).length;
        const totalImpact    = liveItems.reduce((s, i) => s + (Number(i.estimated_impact_ars) || 0), 0);
        const isActive   = isRequestActive(req.status);
        const isExpanded = openId === req.id;
        const overdue    = isActive && isOverdue(req.target_date);

        return (
          <div
            key={req.id}
            data-testid="ot-request-globe"
            className={`rounded-lg border overflow-hidden transition-shadow ${
              isActive
                ? 'border-indigo-200 bg-surface hover:shadow-sm'
                : 'border-line bg-inset opacity-70'
            } ${isExpanded ? 'shadow-md' : ''}`}
          >
            {/* Cabecera del globo */}
            <button
              type="button"
              data-testid="ot-request-toggle"
              onClick={() => setOpenId((cur) => (cur === req.id ? null : req.id))}
              className="w-full text-left px-4 py-3 hover:bg-row-hover transition-theme"
            >
              <div className="flex items-start justify-between gap-2">
                <p className="text-[10px] text-muted">
                  Enviada {fmtDateTime(req.created_at)}
                  {req.target_date && (
                    <span className={overdue ? 'ml-2 text-neg font-medium' : 'ml-2 text-warn'}>
                      · necesaria para {fmtDate(req.target_date)}{overdue ? ' (atrasada)' : ''}
                    </span>
                  )}
                </p>
                <span className={`shrink-0 text-[10px] border rounded px-1.5 py-0.5 font-medium ${REQUEST_STATUS_STYLE[req.status]}`}>
                  {REQUEST_STATUS_LABEL[req.status]}
                </span>
              </div>
              <div className="flex items-center gap-3 mt-1.5 text-[11px] flex-wrap">
                <span className="text-muted">
                  {liveItems.length} ítem{liveItems.length !== 1 ? 's' : ''}
                </span>
                {openItems > 0 && <span className="text-warn">{openItems} pendiente{openItems !== 1 ? 's' : ''}</span>}
                {resolvedItems > 0 && <span className="text-accent-ink">{resolvedItems} resuelto{resolvedItems !== 1 ? 's' : ''}</span>}
                {cancelledItems > 0 && <span className="text-muted">{cancelledItems} de baja</span>}
                {orphanItems > 0 && <span className="text-neg">{orphanItems} fuera de cotización</span>}
                {totalImpact > 0 && (
                  <span className="ml-auto tabular-nums text-fg">Impacto ≈ {fmtCurrency(totalImpact)}</span>
                )}
              </div>
              {req.status === 'resolved' && req.resolved_at && (
                <p className="mt-1 text-[10px] text-accent-ink">
                  ✓ Realizada {fmtDate(req.resolved_at)} · {daysSince(req.created_at)} día{daysSince(req.created_at) !== 1 ? 's' : ''} desde el envío
                </p>
              )}
              {isActive && (
                <p className="mt-1 text-[10px] text-faint">
                  {daysSince(req.created_at)} día{daysSince(req.created_at) !== 1 ? 's' : ''} desde el envío
                </p>
              )}
              {req.note && (
                <p className="mt-1.5 text-[11px] text-muted italic line-clamp-2">&ldquo;{req.note}&rdquo;</p>
              )}
            </button>

            {/* Detalle expandible */}
            {isExpanded && (
              <div className="border-t border-line px-4 py-3 bg-inset space-y-2">
                <RequestItemList
                  items={liveItems}
                  liveDesignationByBudgetItem={liveDesignationByBudgetItem}
                  canCancel={isActive && !busy}
                  onCancelItem={(itemId) => onCancelItem(req.id, itemId)}
                />
                {isActive && (
                  <div className="flex justify-end pt-1">
                    <button
                      type="button"
                      data-testid="ot-request-cancel"
                      disabled={busy}
                      onClick={() => onCancelRequest(req.id)}
                      className="text-[10px] rounded border border-neg bg-neg-soft px-2 py-1 text-neg hover:brightness-110 disabled:opacity-50"
                    >
                      Cancelar solicitud
                    </button>
                  </div>
                )}
              </div>
            )}
          </div>
        );
      })}
    </div>
  );
}

// ── Lista de ítems de un globo (simples + compuestos agrupados) ────────────────

function RequestItemList({
  items, liveDesignationByBudgetItem, canCancel, onCancelItem,
}: {
  items: OtRequestItemRow[];
  liveDesignationByBudgetItem: Record<string, string>;
  canCancel: boolean;
  onCancelItem: (itemId: string) => void;
}) {
  // Compuestos: ítems-componente con recipe_id_snapshot + budget_item_id → se
  // agrupan bajo el compuesto. Simples / huérfanos → fila plana.
  const { compositeGroups, simples } = useMemo(() => {
    const groups = new Map<string, { name: string; leaves: OtRequestItemRow[] }>();
    const flat: OtRequestItemRow[] = [];
    for (const it of items) {
      if (it.recipe_id_snapshot && it.budget_item_id) {
        const key = `${it.budget_item_id}::${it.recipe_id_snapshot}`;
        const g = groups.get(key) ?? {
          name: liveDesignationByBudgetItem[it.budget_item_id] ?? 'Compuesto',
          leaves: [],
        };
        g.leaves.push(it);
        groups.set(key, g);
      } else {
        flat.push(it);
      }
    }
    return { compositeGroups: Array.from(groups.values()), simples: flat };
  }, [items, liveDesignationByBudgetItem]);

  return (
    <div className="space-y-2">
      {compositeGroups.map((g, gi) => (
        <div key={`comp-${gi}`} className="rounded border border-line bg-surface overflow-hidden">
          <div className="bg-inset px-2.5 py-1 border-b border-line flex items-center gap-1.5">
            <span className="text-blue-600 text-[10px]">▣</span>
            <span className="text-[11px] font-medium text-fg truncate">{g.name}</span>
            <span className="text-[10px] text-faint ml-auto">
              {g.leaves.length} componente{g.leaves.length !== 1 ? 's' : ''}
            </span>
          </div>
          <div className="divide-y divide-line">
            {g.leaves.map((it) => (
              <ItemRow key={it.id} it={it} indented canCancel={canCancel} onCancel={() => onCancelItem(it.id)} />
            ))}
          </div>
        </div>
      ))}

      {simples.length > 0 && (
        <div className="rounded border border-line bg-surface divide-y divide-line overflow-hidden">
          {simples.map((it) => (
            <ItemRow key={it.id} it={it} canCancel={canCancel} onCancel={() => onCancelItem(it.id)} />
          ))}
        </div>
      )}
    </div>
  );
}

function ItemRow({
  it, indented = false, canCancel, onCancel,
}: {
  it: OtRequestItemRow;
  indented?: boolean;
  canCancel: boolean;
  onCancel: () => void;
}) {
  const source: PriceMaturity = it.current_source;
  const orphan = it.budget_item_id === null;
  return (
    <div data-testid="ot-request-item" className={`flex items-center gap-2 px-2.5 py-1.5 ${indented ? 'pl-4' : ''}`}>
      <div className="min-w-0 flex-1">
        <span className={`text-[11px] ${orphan ? 'text-faint line-through' : 'text-fg'}`}>
          {it.designation_snapshot}
        </span>
        {orphan && (
          <span className="ml-1.5 text-[9px] text-neg italic">ya no está en la cotización</span>
        )}
      </div>
      <span className={`shrink-0 text-[9px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[maturityTone(source)]}`}>
        {maturityLabel(source)}
      </span>
      <span className={`shrink-0 text-[10px] w-16 text-right ${
        it.status === 'resolved' ? 'text-accent-ink'
          : it.status === 'cancelled' ? 'text-faint'
          : 'text-warn'
      }`}>
        {REQUEST_ITEM_STATUS_LABEL[it.status]}
      </span>
      {it.estimated_impact_ars != null && Number(it.estimated_impact_ars) > 0 && (
        <span className="shrink-0 text-[10px] tabular-nums text-muted w-24 text-right">
          {fmtCurrency(Number(it.estimated_impact_ars))}
        </span>
      )}
      {canCancel && it.status === 'open' && (
        <button
          type="button"
          data-testid="ot-item-cancel"
          onClick={onCancel}
          title="Dar de baja este ítem de la solicitud"
          className="shrink-0 text-[10px] text-neg hover:brightness-110 px-1"
        >
          ✕
        </button>
      )}
    </div>
  );
}

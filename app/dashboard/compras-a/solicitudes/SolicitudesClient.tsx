'use client';

// ── SolicitudesClient — shell del tablero de carriles ───────────────────────
// Panel de Obras (izq.) + tablero de carriles de la obra seleccionada (main) +
// drawer del pedido (overlay). Estado local ESPEJO de las props (resync por
// useEffect) + Optimistic UI en toda mutación (espejo inmediato + revert si el
// server falla), SIN router.refresh global (CLAUDE.md §3.1 / Master Plan §6/§11).

import { useEffect, useMemo, useState, useCallback } from 'react';
import {
  computeRequestStatus, deriveCarrilStage, deriveCancelledStageAt,
} from '@/lib/priceRequests';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { Supplier, Unit } from '../types';
import {
  markRequestItemAsked, unmarkRequestItemAsked,
  markRequestOpenedByCompras, setRequestUrgent,
} from './actions';
import { cancelPriceRequest, cancelPriceRequestItem } from '../actions';
import { ObrasPanel } from './ObrasPanel';
import { CarrilesBoard } from './CarrilesBoard';
import { PedidoDrawer } from './PedidoDrawer';
import type { ObraVM, CarrilVM, ItemVM } from './types';

type Props = {
  obrasActivas: ObraVM[];
  areas: string[];
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
};

// Re-deriva headerStatus / stage / novedad de un carril tras una mutación local.
function rederiveCarril(carril: CarrilVM): CarrilVM {
  const rollup = carril.items.map((i) => ({
    status: i.status,
    superseded_at: i.superseded ? 'x' : null,
    cancelled_at: i.status === 'cancelled' ? 'x' : null,
  }));
  const headerStatus =
    carril.headerStatus === 'cancelled' ? 'cancelled' : computeRequestStatus(rollup);
  const stageItems = carril.items.map((i) => ({
    status: i.status,
    superseded_at: i.superseded ? 'x' : null,
    cancelled_at: i.status === 'cancelled' ? 'x' : null,
    asked_at: i.askedAt,
  }));
  const req = { status: headerStatus, compras_opened_at: carril.comprasOpenedAt };
  return {
    ...carril,
    headerStatus,
    stage: deriveCarrilStage(req, stageItems),
    cancelledAtStage: headerStatus === 'cancelled' ? deriveCancelledStageAt(req, stageItems) : null,
    isNew: headerStatus === 'open' && !carril.comprasOpenedAt,
  };
}

// Re-deriva los flags de novedad/urgencia de una obra tras tocar sus carriles.
function rederiveObra(obra: ObraVM): ObraVM {
  return {
    ...obra,
    hasNovelty: obra.carriles.some((c) => c.isNew),
    hasUrgent: obra.carriles.some((c) => c.isUrgent),
  };
}

export default function SolicitudesClient({
  obrasActivas, areas, suppliers, units, usdRateInfo,
}: Props) {
  const [obras, setObras] = useState<ObraVM[]>(obrasActivas);
  const [selectedObraId, setSelectedObraId] = useState<string | null>(
    obrasActivas[0]?.projectId ?? null,
  );
  const [openRequestId, setOpenRequestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Resync con el server (revalidatePath) sin pisar selección.
  useEffect(() => { setObras(obrasActivas); }, [obrasActivas]);

  const selectedObra = useMemo(
    () => obras.find((o) => o.projectId === selectedObraId) ?? null,
    [obras, selectedObraId],
  );
  const openCarril = useMemo(
    () => selectedObra?.carriles.find((c) => c.requestId === openRequestId) ?? null,
    [selectedObra, openRequestId],
  );

  // ── Helper de mutación optimista con revert ───────────────────────────────
  // Aplica `mutate` al estado local al instante; corre la action; si falla,
  // revierte al snapshot y muestra el error inline.
  const optimistic = useCallback(
    async (
      mutate: (obras: ObraVM[]) => ObraVM[],
      run: () => Promise<{ error: string } | { success: boolean }>,
    ) => {
      setError(null);
      let snapshot: ObraVM[] = [];
      setObras((prev) => { snapshot = prev; return mutate(prev); });
      try {
        const res = await run();
        if ('error' in res) { setObras(snapshot); setError(res.error); }
      } catch (e) {
        setObras(snapshot);
        setError(e instanceof Error ? e.message : 'Error de red');
      }
    },
    [],
  );

  // Map de transformación sobre un carril concreto de una obra concreta.
  function mapCarril(
    obras: ObraVM[], projectId: string, requestId: string,
    fn: (c: CarrilVM) => CarrilVM,
  ): ObraVM[] {
    return obras.map((o) => {
      if (o.projectId !== projectId) return o;
      return rederiveObra({
        ...o,
        carriles: o.carriles.map((c) => (c.requestId === requestId ? rederiveCarril(fn(c)) : c)),
      });
    });
  }

  // ── Handlers ──────────────────────────────────────────────────────────────
  const onOpenPedido = useCallback((projectId: string, requestId: string) => {
    setOpenRequestId(requestId);
    // Sellar compras_opened_at (solicitud→proceso) si estaba sin abrir.
    const carril = obras.find((o) => o.projectId === projectId)
      ?.carriles.find((c) => c.requestId === requestId);
    if (carril && !carril.comprasOpenedAt) {
      const nowIso = new Date().toISOString();
      void optimistic(
        (prev) => mapCarril(prev, projectId, requestId, (c) => ({ ...c, comprasOpenedAt: nowIso })),
        () => markRequestOpenedByCompras(requestId),
      );
    }
  }, [obras, optimistic]);

  const onToggleAsked = useCallback((
    projectId: string, requestId: string, itemId: string,
    asked: boolean, supplier: { id: string | null; text: string | null },
  ) => {
    const nowIso = asked ? new Date().toISOString() : null;
    const apply = (item: ItemVM): ItemVM => ({
      ...item,
      askedAt: nowIso,
      askedSupplierId: asked ? supplier.id : null,
      askedSupplierText: asked ? supplier.text : null,
    });
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c, items: c.items.map((it) => (it.id === itemId ? apply(it) : it)),
      })),
      () => (asked ? markRequestItemAsked(itemId, supplier) : unmarkRequestItemAsked(itemId)),
    );
  }, [optimistic]);

  const onSetUrgent = useCallback((
    projectId: string, requestId: string, isUrgent: boolean, targetDate: string | null,
  ) => {
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({ ...c, isUrgent, targetDate })),
      () => setRequestUrgent(requestId, isUrgent, targetDate),
    );
  }, [optimistic]);

  // El precio ya lo persistió addSupplierPrice (+ trigger 029); sólo reflejamos.
  const onPriceSaved = useCallback((
    projectId: string, requestId: string, resolvedItemIds: string[],
  ) => {
    const ids = new Set(resolvedItemIds);
    setObras((prev) => mapCarril(prev, projectId, requestId, (c) => ({
      ...c,
      items: c.items.map((it) =>
        ids.has(it.id) ? { ...it, status: 'resolved' as const } : it),
    })));
  }, []);

  const onCancelItem = useCallback((projectId: string, requestId: string, itemId: string) => {
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c, items: c.items.map((it) =>
          it.id === itemId ? { ...it, status: 'cancelled' as const } : it),
      })),
      () => cancelPriceRequestItem(itemId),
    );
  }, [optimistic]);

  const onCancelPedido = useCallback((projectId: string, requestId: string) => {
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c,
        headerStatus: 'cancelled',
        items: c.items.map((it) =>
          it.status === 'open' ? { ...it, status: 'cancelled' as const } : it),
      })),
      () => cancelPriceRequest(requestId),
    );
    setOpenRequestId(null);
  }, [optimistic]);

  return (
    <div className="flex h-full min-h-0 flex-1 bg-bg text-fg transition-theme">
      <ObrasPanel
        obras={obras}
        areas={areas}
        selectedObraId={selectedObraId}
        onSelectObra={setSelectedObraId}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {error && (
          <div className="absolute inset-x-0 top-0 z-20 mx-auto mt-2 w-fit rounded-btn border border-neg bg-neg-soft px-3 py-1.5 text-ui-sm text-neg shadow-pop">
            {error}
          </div>
        )}
        {selectedObra ? (
          <CarrilesBoard
            obra={selectedObra}
            onOpenPedido={(requestId) => onOpenPedido(selectedObra.projectId, requestId)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center px-8">
            <div className="max-w-md rounded-card border border-dashed border-line bg-surface px-8 py-12 text-center transition-theme">
              <p className="text-ui-body font-medium text-fg">Sin solicitudes activas</p>
              <p className="mt-1.5 text-ui-base text-faint">
                Cuando Oficina Técnica envíe ítems a pedir precio, las obras con trabajo
                pendiente aparecerán acá como carriles.
              </p>
            </div>
          </div>
        )}
      </main>

      {selectedObra && openCarril && (
        <PedidoDrawer
          obra={selectedObra}
          carril={openCarril}
          suppliers={suppliers}
          units={units}
          usdRateInfo={usdRateInfo}
          onClose={() => setOpenRequestId(null)}
          onToggleAsked={(itemId, asked, supplier) =>
            onToggleAsked(selectedObra.projectId, openCarril.requestId, itemId, asked, supplier)}
          onSetUrgent={(isUrgent, targetDate) =>
            onSetUrgent(selectedObra.projectId, openCarril.requestId, isUrgent, targetDate)}
          onPriceSaved={(resolvedItemIds) =>
            onPriceSaved(selectedObra.projectId, openCarril.requestId, resolvedItemIds)}
          onCancelItem={(itemId) =>
            onCancelItem(selectedObra.projectId, openCarril.requestId, itemId)}
          onCancelPedido={() => onCancelPedido(selectedObra.projectId, openCarril.requestId)}
        />
      )}
    </div>
  );
}

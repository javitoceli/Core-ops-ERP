'use client';

// ── SolicitudesClient — shell del tablero de carriles ───────────────────────
// Panel de Obras (Activas / Historial) + tablero de carriles de la obra
// seleccionada (main) + drawer del pedido (overlay). Estado local ESPEJO de las
// props (resync por useEffect) + Optimistic UI en toda mutación (espejo inmediato
// + revert si el server falla), SIN router.refresh global (CLAUDE.md §3.1).
//
// Historial = CARGA PEREZOSA: la lista trae sólo cabeceras; el detalle (carriles)
// de una obra cerrada se lee al abrirla (fetchObraHistorialDetail) y se cachea.
// Reactivación automática: es pura derivación en el server (deriveObraEstado) —
// al llegar un pedido open la obra reaparece en Activas en el próximo resync.

import { useEffect, useMemo, useRef, useState, useCallback } from 'react';
import { useRouter } from 'next/navigation';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import { createFallbackPoller, stableSignature, pickStr, createDebouncer } from '@/lib/realtimeFallback';
import {
  computeRequestStatus, deriveCarrilStage, deriveCancelledStageAt,
} from '@/lib/priceRequests';
import { agedMaturity } from '@/lib/priceAging';
import { comparableArs } from '@/lib/priceCompare';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { Supplier, Unit, Price } from '../types';
import {
  markRequestItemAsked, unmarkRequestItemAsked,
  markRequestOpenedByCompras, fetchObraHistorialDetail, archiveObra,
  saveDraftPrice, clearDraftPrice,
} from './actions';
import { cancelPriceRequest, cancelPriceRequestItem } from '../actions';
import { ObrasPanel } from './ObrasPanel';
import { CarrilesBoard } from './CarrilesBoard';
import { PedidoDrawer } from './PedidoDrawer';
import type { ObraVM, CarrilVM, ItemVM, TabKey } from './types';

type Props = {
  orgId: string;
  obrasActivas: ObraVM[];
  obrasHistorial: ObraVM[];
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
    draft_price: i.draftPrice,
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

function rederiveObra(obra: ObraVM): ObraVM {
  return {
    ...obra,
    hasNovelty: obra.carriles.some((c) => c.isNew),
    hasUrgent: obra.carriles.some((c) => c.isUrgent),
  };
}

// Abre en abanico una acción de servidor sobre las N instancias (abiertas) de un
// ítem consolidado: el ítem llega a la solicitud N veces (una por uso) pero para
// Compras es uno solo; pedir/cargar-borrador/cancelar impactan a todas. Devuelve el
// primer error, o success si todas ok. (Cargar PRECIO no usa esto: el trigger 029
// ya resuelve todas las instancias del catalog_item de una.)
async function fanOut(
  ids: string[],
  fn: (id: string) => Promise<{ error: string } | { success: boolean }>,
): Promise<{ error: string } | { success: boolean }> {
  const results = await Promise.all(ids.map(fn));
  return results.find((r) => 'error' in r) ?? { success: true };
}

export default function SolicitudesClient({
  orgId, obrasActivas, obrasHistorial, areas, suppliers, units, usdRateInfo,
}: Props) {
  const router = useRouter();
  const [activas, setActivas] = useState<ObraVM[]>(obrasActivas);
  const [historial, setHistorial] = useState<ObraVM[]>(obrasHistorial);
  const [detail, setDetail] = useState<Record<string, CarrilVM[]>>({}); // cache perezoso
  const [loadingId, setLoadingId] = useState<string | null>(null);
  const [tab, setTab] = useState<TabKey>('activas');
  const [selectedObraId, setSelectedObraId] = useState<string | null>(
    obrasActivas[0]?.projectId ?? null,
  );
  const [openRequestId, setOpenRequestId] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  // Resync con el server (revalidatePath) sin pisar selección.
  useEffect(() => { setActivas(obrasActivas); }, [obrasActivas]);
  useEffect(() => { setHistorial(obrasHistorial); }, [obrasHistorial]);

  // Tiempo real (ley MASTER_PLAN §11): el tablero refleja EN VIVO la llegada y el
  // cambio de estado de solicitudes/ítems y los mensajes de chat de la org —sin
  // recargar—. Canal postgres_changes filtrado por organization_id + debounce →
  // router.refresh (reconciliación eventual; reusa el resync por props de arriba).
  // Fallback barato si el canal cae. Espejo del patrón de RevisionWorkspace.
  useEffect(() => {
    const refresh = createDebouncer(() => router.refresh(), 400);
    const fallbackPoller = createFallbackPoller({
      fetchSignature: async () => {
        const { data, error } = await supabaseBrowser
          .from('price_review_requests')
          .select('id, status, updated_at, compras_opened_at, is_urgent, target_date')
          .eq('organization_id', orgId)
          .order('id');
        if (error) return null;
        return stableSignature([data ?? []]);
      },
      onChange: () => router.refresh(),
    });

    const mine = (payload: { new: unknown; old: unknown }) =>
      pickStr(payload.new, 'organization_id') === orgId ||
      pickStr(payload.old, 'organization_id') === orgId;

    const channel = supabaseBrowser
      .channel('solicitudes-realtime')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_review_requests' },
        (payload) => { if (mine(payload)) refresh.trigger(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_request_items' },
        (payload) => { if (mine(payload)) refresh.trigger(); })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_request_item_messages' },
        (payload) => { if (mine(payload)) refresh.trigger(); });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') fallbackPoller.stop();
      else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') fallbackPoller.start();
    });

    return () => {
      refresh.cancel();
      fallbackPoller.dispose();
      void supabaseBrowser.removeChannel(channel);
    };
  }, [orgId, router]);

  // Obra mostrada en el main: Activas trae carriles inline; Historial los toma del
  // cache perezoso (vacío hasta que se carga al abrir).
  const selectedObra = useMemo<ObraVM | null>(() => {
    if (tab === 'activas') return activas.find((o) => o.projectId === selectedObraId) ?? null;
    const base = historial.find((o) => o.projectId === selectedObraId);
    if (!base) return null;
    return { ...base, carriles: detail[base.projectId] ?? [] };
  }, [tab, activas, historial, detail, selectedObraId]);

  const openCarril = useMemo(
    () => selectedObra?.carriles.find((c) => c.requestId === openRequestId) ?? null,
    [selectedObra, openRequestId],
  );

  // Carga perezosa del detalle de una obra de Historial. Vive en un EFECTO
  // post-commit (no dentro de un updater de setState — eso era impuro y disparaba
  // el warning "Cannot update a component (Router) while rendering"). Guard por ref
  // (cache + en vuelo) para no relanzar; .catch revierte "cargando" y avisa si el
  // server falla (permitiendo reintento al reabrir la obra).
  const requestedHistorial = useRef<Set<string>>(new Set());
  useEffect(() => {
    if (tab !== 'historial' || !selectedObraId) return;
    const projectId = selectedObraId;
    if (detail[projectId] || requestedHistorial.current.has(projectId)) return;
    requestedHistorial.current.add(projectId);
    let active = true;
    setLoadingId(projectId);
    fetchObraHistorialDetail(projectId)
      .then((res) => {
        if (!active) return;
        setLoadingId((c) => (c === projectId ? null : c));
        if ('error' in res) {
          requestedHistorial.current.delete(projectId); // permitir reintento
          setError(res.error);
        } else {
          setDetail((prev) => ({ ...prev, [projectId]: res.carriles }));
        }
      })
      .catch((e) => {
        if (!active) return;
        setLoadingId((c) => (c === projectId ? null : c));
        requestedHistorial.current.delete(projectId);
        setError(e instanceof Error ? e.message : 'No se pudo cargar el detalle de la obra');
      });
    return () => { active = false; };
  }, [tab, selectedObraId, detail]);

  const onSelectObra = useCallback((id: string) => {
    setSelectedObraId(id);
    setOpenRequestId(null);
  }, []);

  const onTabChange = useCallback((t: TabKey) => {
    setTab(t);
    setOpenRequestId(null);
    const first = (t === 'activas' ? obrasActivas : obrasHistorial)[0]?.projectId ?? null;
    setSelectedObraId(first);
  }, [obrasActivas, obrasHistorial]);

  // ── Optimistic con revert (sólo sobre Activas; Historial es de lectura) ─────
  const optimistic = useCallback(
    async (
      mutate: (obras: ObraVM[]) => ObraVM[],
      run: () => Promise<{ error: string } | { success: boolean }>,
    ) => {
      setError(null);
      let snapshot: ObraVM[] = [];
      setActivas((prev) => { snapshot = prev; return mutate(prev); });
      try {
        const res = await run();
        if ('error' in res) { setActivas(snapshot); setError(res.error); }
      } catch (e) {
        setActivas(snapshot);
        setError(e instanceof Error ? e.message : 'Error de red');
      }
    },
    [],
  );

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

  const onOpenPedido = useCallback((requestId: string) => {
    setOpenRequestId(requestId);
    if (tab !== 'activas' || !selectedObra) return;
    const carril = selectedObra.carriles.find((c) => c.requestId === requestId);
    const isActive = carril?.headerStatus === 'open' || carril?.headerStatus === 'in_progress';
    if (carril && isActive && !carril.comprasOpenedAt) {
      const nowIso = new Date().toISOString();
      void optimistic(
        (prev) => mapCarril(prev, selectedObra.projectId, requestId, (c) => ({ ...c, comprasOpenedAt: nowIso })),
        () => markRequestOpenedByCompras(requestId),
      );
    }
  }, [tab, selectedObra, optimistic]);

  const onToggleAsked = useCallback((
    projectId: string, requestId: string, instanceIds: string[],
    asked: boolean, supplier: { id: string | null; text: string | null },
  ) => {
    if (instanceIds.length === 0) return;
    const nowIso = asked ? new Date().toISOString() : null;
    const apply = (item: ItemVM): ItemVM => ({
      ...item,
      askedAt: nowIso,
      askedSupplierId: asked ? supplier.id : null,
      askedSupplierText: asked ? supplier.text : null,
    });
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c, items: c.items.map((it) => (it.id === instanceIds[0] ? apply(it) : it)),
      })),
      () => fanOut(instanceIds, (id) => (asked ? markRequestItemAsked(id, supplier) : unmarkRequestItemAsked(id))),
    );
  }, [optimistic]);

  // El precio ya lo persistió addSupplierPrice (+ trigger 029); sólo reflejamos.
  // El oficial gana al borrador: el ítem resuelto deja de mostrar su borrador.
  const onPriceSaved = useCallback((
    projectId: string, requestId: string, resolvedItemIds: string[],
  ) => {
    const ids = new Set(resolvedItemIds);
    setActivas((prev) => mapCarril(prev, projectId, requestId, (c) => ({
      ...c,
      items: c.items.map((it) =>
        (ids.has(it.id) || it.instanceIds.some((id) => ids.has(id)))
          ? {
              ...it, status: 'resolved' as const, instanceIds: [],
              draftPrice: null, draftCurrency: null, draftAt: null, draftNote: null,
            }
          : it),
    })));
  }, []);

  // "Actualizar precio": updateSupplierPrice ya sobrescribió el precio vivo; sólo
  // reflejamos el precio referenciado y re-derivamos la madurez (Proyectado/
  // Desactualizado → Actualizado al refrescar la fecha) y la referencia.
  // 058 — madurez con moneda (USD: 2 estados) y ARS con la tasa oficial viva.
  const onPriceUpdated = useCallback((
    projectId: string, requestId: string, itemId: string, price: Price,
  ) => {
    const liveRate = usdRateInfo.available ? usdRateInfo.rate : null;
    setActivas((prev) => mapCarril(prev, projectId, requestId, (c) => ({
      ...c,
      items: c.items.map((it) => (it.id === itemId
        ? {
            ...it,
            referencedPrice: price,
            maturity: agedMaturity(price.source, price.price_date, undefined, undefined, price.currency),
            referenceArs: comparableArs(price, liveRate),
          }
        : it)),
    })));
  }, [usdRateInfo]);

  // Precio borrador (sub-tanda F): optimista en el ítem; NO toca stage ni buckets.
  const onSaveDraft = useCallback((
    projectId: string, requestId: string, instanceIds: string[],
    currency: 'ARS' | 'USD', price: number, note: string | null,
  ) => {
    if (instanceIds.length === 0) return;
    const nowIso = new Date().toISOString();
    const noteText = note?.trim() ? note.trim() : null;
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c, items: c.items.map((it) => (it.id === instanceIds[0]
          ? { ...it, draftPrice: price, draftCurrency: currency, draftAt: nowIso, draftNote: noteText }
          : it)),
      })),
      () => fanOut(instanceIds, (id) => saveDraftPrice(id, currency, price, noteText)),
    );
  }, [optimistic]);

  const onClearDraft = useCallback((projectId: string, requestId: string, instanceIds: string[]) => {
    if (instanceIds.length === 0) return;
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c, items: c.items.map((it) => (it.id === instanceIds[0]
          ? { ...it, draftPrice: null, draftCurrency: null, draftAt: null, draftNote: null }
          : it)),
      })),
      () => fanOut(instanceIds, (id) => clearDraftPrice(id)),
    );
  }, [optimistic]);

  const onCancelItem = useCallback((projectId: string, requestId: string, instanceIds: string[]) => {
    if (instanceIds.length === 0) return;
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c, items: c.items.map((it) =>
          it.id === instanceIds[0] ? { ...it, status: 'cancelled' as const, instanceIds: [] } : it),
      })),
      () => fanOut(instanceIds, (id) => cancelPriceRequestItem(id)),
    );
  }, [optimistic]);

  const onCancelPedido = useCallback((projectId: string, requestId: string, reason: string) => {
    const nowIso = new Date().toISOString();
    const reasonText = reason.trim() ? reason.trim() : null;
    void optimistic(
      (prev) => mapCarril(prev, projectId, requestId, (c) => ({
        ...c,
        headerStatus: 'cancelled',
        cancelledAt: nowIso,
        cancelReason: reasonText,
        items: c.items.map((it) =>
          it.status === 'open' ? { ...it, status: 'cancelled' as const } : it),
      })),
      () => cancelPriceRequest(requestId, reasonText),
    );
    setOpenRequestId(null);
  }, [optimistic]);

  // Cerrar y archivar la obra: cancela todos los pedidos sin terminar (optimista) →
  // en el resync la obra cae a Historial (deriveObraEstado). Avisa a OT (cancelación).
  const onArchiveObra = useCallback((projectId: string, reason: string) => {
    const nowIso = new Date().toISOString();
    const reasonText = reason.trim() ? reason.trim() : null;
    void optimistic(
      (prev) => prev.map((o) => {
        if (o.projectId !== projectId) return o;
        return rederiveObra({
          ...o,
          carriles: o.carriles.map((c) => {
            if (c.headerStatus !== 'open' && c.headerStatus !== 'in_progress') return c;
            return rederiveCarril({
              ...c,
              headerStatus: 'cancelled',
              cancelledAt: nowIso,
              cancelReason: reasonText,
              items: c.items.map((it) =>
                it.status === 'open' ? { ...it, status: 'cancelled' as const } : it),
            });
          }),
        });
      }),
      () => archiveObra(projectId, reasonText),
    );
    setOpenRequestId(null);
  }, [optimistic]);

  const boardLoading = tab === 'historial' && !!selectedObraId && loadingId === selectedObraId;

  return (
    <div className="flex h-full min-h-0 flex-1 bg-bg text-fg transition-theme">
      <ObrasPanel
        obrasActivas={activas}
        obrasHistorial={historial}
        tab={tab}
        onTabChange={onTabChange}
        areas={areas}
        selectedObraId={selectedObraId}
        onSelectObra={onSelectObra}
      />

      <main className="relative flex min-w-0 flex-1 flex-col overflow-hidden">
        {error && (
          <div className="absolute inset-x-0 top-0 z-20 mx-auto mt-2 w-fit rounded-btn border border-neg bg-neg-soft px-3 py-1.5 text-ui-sm text-neg shadow-pop">
            {error}
          </div>
        )}
        {boardLoading ? (
          <div className="flex flex-1 items-center justify-center text-ui-base text-faint">
            Cargando el detalle de la obra…
          </div>
        ) : selectedObra ? (
          <CarrilesBoard
            obra={selectedObra}
            onOpenPedido={onOpenPedido}
            onArchive={(reason) => onArchiveObra(selectedObra.projectId, reason)}
          />
        ) : (
          <div className="flex flex-1 items-center justify-center px-8">
            <div className="max-w-md rounded-card border border-dashed border-line bg-surface px-8 py-12 text-center transition-theme">
              <p className="text-ui-body font-medium text-fg">
                {tab === 'activas' ? 'Sin solicitudes activas' : 'Sin obras en el historial'}
              </p>
              <p className="mt-1.5 text-ui-base text-faint">
                {tab === 'activas'
                  ? 'Cuando Oficina Técnica envíe ítems a pedir precio, las obras con trabajo pendiente aparecerán acá como carriles.'
                  : 'Las obras con todas sus solicitudes resueltas o canceladas se archivan acá automáticamente.'}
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
          onToggleAsked={(instanceIds, asked, supplier) =>
            onToggleAsked(selectedObra.projectId, openCarril.requestId, instanceIds, asked, supplier)}
          onPriceSaved={(resolvedItemIds) =>
            onPriceSaved(selectedObra.projectId, openCarril.requestId, resolvedItemIds)}
          onPriceUpdated={(itemId, price) =>
            onPriceUpdated(selectedObra.projectId, openCarril.requestId, itemId, price)}
          onCancelItem={(instanceIds) =>
            onCancelItem(selectedObra.projectId, openCarril.requestId, instanceIds)}
          onCancelPedido={(reason) => onCancelPedido(selectedObra.projectId, openCarril.requestId, reason)}
          onSaveDraft={(instanceIds, currency, price, note) =>
            onSaveDraft(selectedObra.projectId, openCarril.requestId, instanceIds, currency, price, note)}
          onClearDraft={(instanceIds) =>
            onClearDraft(selectedObra.projectId, openCarril.requestId, instanceIds)}
        />
      )}
    </div>
  );
}

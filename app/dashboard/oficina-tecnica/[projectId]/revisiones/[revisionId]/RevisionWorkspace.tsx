'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, Calculator, FileText, Focus, MessagesSquare } from 'lucide-react';
import IconRail from '@/components/layout/IconRail';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import { createFallbackPoller, stableSignature, pickStr, createDebouncer } from '@/lib/realtimeFallback';
import type { RevisionStatus } from '@/types';
import { REVISION_LOCKED_STATUSES, REV_STATUS_LABEL, type ComputeSection } from '@/lib/constants';
import StructureColumn from './StructureColumn';
import InsightGadget from './InsightGadget';
import TypologyComputeBlock from './TypologyComputeBlock';
import PriceRequestPanel, { type OtRequestRow, type OtRequestItemRow, type OtRequestMessageRow } from './PriceRequestPanel';
import RevisionSummaryPanel, { type SummaryLevel } from './RevisionSummaryPanel';
import ComprasBThreadsPanel, {
  otUnreadByLine, type ComprasBLineLite, type ComprasBLineMessageRow,
} from './ComprasBThreadsPanel';
import { markComprasBLinesRead } from './actions';
import type {
  ManualItemRow,
  CatalogData,
  NewItemFields,
  EditItemPatch,
} from './SubcategoryComputeSection';
import { createBudgetItem, updateBudgetItem, deleteBudgetItem, updateBudgetItemRecipe, addRevisionComputeSection } from './actions';

// ── Tipos ─────────────────────────────────────────────────────────────────────

type TypologyRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
};

type LevelRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
  budget_typologies: TypologyRow[];
};

type Props = {
  projectId: string;
  revisionId: string;
  project: { id: string; name: string; client: string | null };
  revision: {
    id: string;
    revision_number: number;
    name: string | null;
    status: RevisionStatus;
    replaces_revision_id?: string | null;
    replacement_reason?: string | null;
    replaces_revision_number?: number | null;
    // 058 — dólar oficial capturado al enviar al cliente (snapshot comercial).
    usd_rate_at_send?: number | null;
  };
  levels: LevelRow[];
  items: ManualItemRow[];
  catalogData: CatalogData | null;
  computeSections: ComputeSection[];
  sectionsOrigin: 'owned' | 'legacy_fallback' | 'empty';
  existingRequests: OtRequestRow[];
  existingRequestItems: OtRequestItemRow[];
  existingRequestMessages: OtRequestMessageRow[];
  /** Fase 2.B — IDs relevantes para suscripción Realtime acotada. */
  realtimeCatalogItemIds?: string[];
  realtimeRecipeIds?: string[];
  /** Tanda 3 Compras B (mig 062) — hilos por línea de la planilla del caso de
   *  compra de esta revisión (pestaña espejo). null = sin caso todavía. */
  comprasBCaseId?: string | null;
  comprasBLines?: ComprasBLineLite[];
  comprasBMessages?: ComprasBLineMessageRow[];
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtRev(n: number) {
  return `Rev. ${String(n).padStart(2, '0')}`;
}

function fmtMult(m: number | string) {
  return `×${parseFloat(String(m))}`;
}

// ── Componente ────────────────────────────────────────────────────────────────

export default function RevisionWorkspace({
  projectId,
  revisionId,
  project,
  revision,
  levels,
  items,
  catalogData,
  computeSections,
  sectionsOrigin,
  existingRequests,
  existingRequestItems,
  existingRequestMessages,
  realtimeCatalogItemIds = [],
  realtimeRecipeIds = [],
  comprasBCaseId = null,
  comprasBLines = [],
  comprasBMessages = [],
}: Props) {
  // null = sin selección explícita; la derivación usa el primer elemento disponible
  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null);
  const [selectedTypologyId, setSelectedTypologyId] = useState<string | null>(null);
  // El gadget de tipología ya no se togglea desde la topbar (Tanda 2): se muestra
  // siempre que haya una tipología seleccionada. Se conserva el flag para la
  // condición de render y para reintroducir un toggle en una tanda posterior.
  const [gadgetOpen, setGadgetOpen] = useState(true);
  // B9 — colapso de la columna Estructura (independiente del modo Foco).
  const [structureOpen, setStructureOpen] = useState(true);
  const [showSummary, setShowSummary] = useState(false);
  const [showPriceRequest, setShowPriceRequest] = useState(false);
  const [focusMode, setFocusMode] = useState(false);
  // Tanda 3 Compras B — pestaña espejo del chat por línea + read-state optimista
  // (el sello real lo escribe markComprasBLinesRead; el override apaga el badge
  // al instante, patrón 056).
  const [showComprasB, setShowComprasB] = useState(false);
  const [otReadOverride, setOtReadOverride] = useState<Record<string, string>>({});
  const comprasBUnreadTotal = useMemo(() => {
    if (!comprasBCaseId) return 0;
    let t = 0;
    for (const n of otUnreadByLine(comprasBLines, comprasBMessages, otReadOverride).values()) t += n;
    return t;
  }, [comprasBCaseId, comprasBLines, comprasBMessages, otReadOverride]);
  const handleComprasBMarkRead = useCallback((lineId: string) => {
    setOtReadOverride((prev) => ({ ...prev, [lineId]: new Date().toISOString() }));
    void markComprasBLinesRead([lineId]);
  }, []);

  // ── Estado lifted: items y secciones ───────────────────────────────────────
  // Antes los hijos llamaban router.refresh() después de cada mutación → re-fetch
  // completo del page server-side (auth + 9 queries + render). Ahora:
  //  · `itemsState`: snapshot inicial del prop, mutado optimísticamente.
  //  · `sectionsState`: idem para Varios % por sección.
  //  · resyncing por `revisionId` cuando se navega a otra revisión.
  const [itemsState, setItemsState] = useState<ManualItemRow[]>(items);
  const [sectionsState, setSectionsState] = useState<ComputeSection[]>(computeSections);
  // B1 — categorías abiertas en PARALELO (varias a la vez). Antes era un único
  // `activeSectionKey`; ahora un Set de keys abiertas. El omnibar AGREGA la key
  // destino al set (no reemplaza); los chips y el header togglean membresía.
  const [openSections, setOpenSections] = useState<Set<string>>(() => new Set());
  const onToggleSection = useCallback((key: string) => {
    setOpenSections((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  }, []);
  const onExpandAllSections = useCallback(() => {
    setOpenSections(new Set(computeSections.map((s) => s.key)));
  }, [computeSections]);
  const onCollapseAllSections = useCallback(() => {
    setOpenSections(new Set());
  }, []);
  useEffect(() => { setItemsState(items); }, [items, revisionId]);
  useEffect(() => { setSectionsState(computeSections); }, [computeSections, revisionId]);

  // ── Fase 2.B — Realtime acotado ────────────────────────────────────────
  // Suscribe a 3 tablas (supplier_prices, catalog_item_components,
  // catalog_item_recipes) y dispara router.refresh() SOLO si el evento
  // toca un id relevante para esta revisión. Si la suscripción falla o se
  // cae, activa el fallback de polling barato (MASTER_PLAN §11): firma
  // mínima scoped a los ids relevantes + backoff; refresca SOLO si algo
  // cambió. Se cancela al restablecerse la suscripción.
  const router = useRouter();
  const itemIdsKey = realtimeCatalogItemIds.join(',');
  const recipeIdsKey = realtimeRecipeIds.join(',');
  const itemIdsSet = useMemo(() => new Set(realtimeCatalogItemIds), [itemIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const recipeIdsSet = useMemo(() => new Set(realtimeRecipeIds), [recipeIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  // Tiempo real del CHAT de consulta (ley §11): ids de los request_items de esta
  // revisión, para refrescar cuando Compras escribe un mensaje (el resync de
  // messagesByItem por props lo muestra solo, sin F5).
  const requestItemIdsKey = existingRequestItems.map((i) => i.id).join(',');
  const requestItemIdsSet = useMemo(() => new Set(existingRequestItems.map((i) => i.id)), [requestItemIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    // R8: coalescer ráfagas de eventos Realtime en un solo router.refresh (varios
    // postgres_changes seguidos no disparan N refresh). Ya está filtrado por IDs
    // relevantes; el debounce sólo reduce refreshes redundantes en ráfaga.
    const refresh = createDebouncer(() => router.refresh(), 400);

    // MASTER_PLAN §11 — fallback barato cuando el canal Realtime se cae.
    // Firma mínima sobre las 3 tablas del canal, scoped a los ids relevantes
    // de ESTA revisión (recetas publicadas/pinneadas + sus ítems);
    // router.refresh() SOLO si la firma cambió. Prohibido reintroducir el
    // poll que re-ejecutaba la página entera cada 30s.
    // `.order('id')`: ante el cap de 1000 filas de PostgREST (CLAUDE.md §13)
    // el subconjunto devuelto queda determinista → la firma no flapea. A
    // escala piloto los sets están muy por debajo del cap.
    const itemIds = Array.from(itemIdsSet);
    const recipeIds = Array.from(recipeIdsSet);
    const fallbackPoller = createFallbackPoller({
      fetchSignature: async () => {
        const [prices, comps, recs, cbMsgs] = await Promise.all([
          itemIds.length > 0
            ? supabaseBrowser
                .from('supplier_prices')
                .select('id, net_price, currency, usd_rate, source, brand, price_date, pack_quantity, pack_unit_id')
                .in('catalog_item_id', itemIds)
                .eq('active', true)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
          recipeIds.length > 0
            ? supabaseBrowser
                .from('catalog_item_components')
                .select('id, recipe_id, component_item_id, quantity, brand_text, brand_locked, supplier_id, supplier_locked, selected_supplier_price_id, selected_recipe_id, pending_delete')
                .in('recipe_id', recipeIds)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
          recipeIds.length > 0
            ? supabaseBrowser
                .from('catalog_item_recipes')
                .select('id, name, is_default, state')
                .in('id', recipeIds)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
          // Tanda 3 Compras B: el chat por línea también entra en la firma —
          // con el canal caído, la consulta nueva de Compras B llega igual.
          comprasBCaseId
            ? supabaseBrowser
                .from('purchase_line_messages')
                .select('id, attachments:purchase_line_message_attachments(id)')
                .eq('case_id', comprasBCaseId)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (prices.error || comps.error || recs.error || cbMsgs.error) return null;
        return stableSignature([prices.data ?? [], comps.data ?? [], recs.data ?? [], cbMsgs.data ?? []]);
      },
      onChange: () => router.refresh(),
    });

    const channel = supabaseBrowser
      .channel(`revision-realtime-${revisionId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supplier_prices' }, (payload) => {
        const ciId =
          pickStr(payload.new, 'catalog_item_id') ??
          pickStr(payload.old, 'catalog_item_id');
        if (ciId && itemIdsSet.has(ciId)) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catalog_item_components' }, (payload) => {
        const recId =
          pickStr(payload.new, 'recipe_id') ??
          pickStr(payload.old, 'recipe_id');
        const compId =
          pickStr(payload.new, 'component_item_id') ??
          pickStr(payload.old, 'component_item_id');
        if ((recId && recipeIdsSet.has(recId)) || (compId && itemIdsSet.has(compId))) {
          refresh.trigger();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catalog_item_recipes' }, (payload) => {
        const recId =
          pickStr(payload.new, 'id') ??
          pickStr(payload.old, 'id');
        if (recId && recipeIdsSet.has(recId)) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_request_item_messages' }, (payload) => {
        const itemId =
          pickStr(payload.new, 'request_item_id') ??
          pickStr(payload.old, 'request_item_id');
        if (itemId && requestItemIdsSet.has(itemId)) refresh.trigger();
      })
      // Tanda 3 Compras B (mig 062): chat por línea de la planilla del caso de
      // compra de esta revisión — el mensaje del otro lado entra sin F5.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_line_messages' }, (payload) => {
        const caseId =
          pickStr(payload.new, 'case_id') ??
          pickStr(payload.old, 'case_id');
        if (caseId && caseId === comprasBCaseId) refresh.trigger();
      })
      // A4 (mig 064): los adjuntos se insertan DESPUÉS del mensaje en la misma
      // action — sin esta suscripción un refresh temprano podría perderlos.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_line_message_attachments' }, () => {
        if (comprasBCaseId) refresh.trigger();
      });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        fallbackPoller.stop();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        fallbackPoller.start();
      }
    });

    return () => {
      refresh.cancel();
      // dispose ANTES de removeChannel: el CLOSED tardío que dispara el
      // removeChannel no puede revivir el poller (antes quedaban intervals
      // huérfanos refrescando la página desmontada).
      fallbackPoller.dispose();
      void supabaseBrowser.removeChannel(channel);
    };
  }, [revisionId, itemIdsSet, recipeIdsSet, requestItemIdsSet, comprasBCaseId, router]);

  // ── catalog_items creados en sesión vía promoción a Varios family ──────────
  // Al cargar un ítem manual, createBudgetItem puede devolver un catalog_item
  // nuevo. Lo acumulamos aquí para que aparezca de inmediato en el combobox
  // de otras tipologías sin esperar un page reload. Se resetea al cambiar revisión.
  const [extraCatalogItems, setExtraCatalogItems] = useState<NonNullable<Props['catalogData']>['items']>([]);
  useEffect(() => { setExtraCatalogItems([]); }, [revisionId]);

  const effectiveCatalogData = useMemo(
    () =>
      catalogData
        ? {
            ...catalogData,
            items:
              extraCatalogItems.length === 0
                ? catalogData.items
                : [
                    // Existing items: override con extraCatalogItems si hay update para el mismo id
                    ...catalogData.items.map(
                      (ci) => extraCatalogItems.find((ni) => ni.id === ci.id) ?? ci,
                    ),
                    // Nuevos ítems provisionales (no estaban en el loader)
                    ...extraCatalogItems.filter(
                      (ni) => !catalogData.items.some((ci) => ci.id === ni.id),
                    ),
                  ],
          }
        : null,
    [catalogData, extraCatalogItems],
  );

  // ── Optimistic mutation lifecycle (local-first) ────────────────────────
  // El padre dispara las actions del server y maneja TODO el ciclo:
  // pintar fila temp con estado "saving", reconciliar cuando vuelve, y
  // mostrar "failed" con retry/descartar si hay error. La UI de la sección
  // hija nunca espera al servidor: forms se resetean instantáneamente.

  const buildCreateFormData = (fields: NewItemFields): FormData => {
    const fd = new FormData();
    fd.set('free_description', fields.free_description);
    if (fields.family_code) fd.set('family_code', fields.family_code);
    if (fields.brand) fd.set('brand', fields.brand);
    if (fields.unit_symbol) fd.set('unit_symbol', fields.unit_symbol);
    fd.set('quantity_base', String(fields.quantity_base));
    fd.set('unit_price', fields.unit_price == null ? '' : String(fields.unit_price));
    if (fields.notes) fd.set('notes', fields.notes);
    if (fields.catalog_item_id) fd.set('catalog_item_id', fields.catalog_item_id);
    if (fields.supplier_price_id) fd.set('supplier_price_id', fields.supplier_price_id);
    // V2.6 — derivación al crear (manual edit antes de "+ Agregar").
    if (fields.derived_from_catalog_item_id) {
      fd.set('derived_from_catalog_item_id', fields.derived_from_catalog_item_id);
    }
    if (fields.derived_from_supplier_price_id) {
      fd.set('derived_from_supplier_price_id', fields.derived_from_supplier_price_id);
    }
    // Fase 2.B — pin de receta para composites. Si null/undefined, el
    // server resuelve la default usable como defensa en profundidad.
    if (fields.recipe_id) {
      fd.set('recipe_id', fields.recipe_id);
    }
    return fd;
  };

  const buildEditFormData = (patch: EditItemPatch): FormData => {
    const fd = new FormData();
    fd.set('free_description', patch.free_description);
    if (patch.family_code) fd.set('family_code', patch.family_code);
    if (patch.brand) fd.set('brand', patch.brand);
    if (patch.unit_symbol) fd.set('unit_symbol', patch.unit_symbol);
    fd.set('quantity_base', String(patch.quantity_base));
    fd.set('unit_price', patch.unit_price == null ? '' : String(patch.unit_price));
    if (patch.notes) fd.set('notes', patch.notes);
    // V1.2.4 — supplier_price_id: solo lo incluimos si el cliente lo declaró
    // explícitamente (string o null). Si patch.supplier_price_id es undefined,
    // omitimos la key → server preserva el valor actual (compat legacy).
    if (patch.supplier_price_id !== undefined) {
      fd.set('supplier_price_id', patch.supplier_price_id ?? '');
    }
    // Á2.1 — re-link explícito a otro catalog_item (selector de ítem por fila).
    if (patch.catalog_item_id) fd.set('relink_catalog_item_id', patch.catalog_item_id);
    return fd;
  };

  const fireCreate = useCallback(
    (tempId: string, typologyId: string, subcategoryKey: string, fd: FormData) => {
      // fire-and-forget: no await, no transición que bloquee UI.
      void (async () => {
        try {
          const result = await createBudgetItem(projectId, revisionId, typologyId, subcategoryKey, fd);
          if (result.error || !result.row) {
            setItemsState((prev) =>
              prev.map((it) =>
                it.id === tempId
                  ? { ...it, __draftStatus: 'failed', __draftError: result.error || 'Error desconocido' }
                  : it,
              ),
            );
          } else {
            // reemplazo del temp por la fila real del DB
            setItemsState((prev) =>
              prev.map((it) => (it.id === tempId ? (result.row as ManualItemRow) : it)),
            );
            // Si la acción creó un catalog_item nuevo (promoción Varios), agregarlo
            // al catálogo en-sesión para que aparezca en combobox sin page reload.
            if ('newCatalogItem' in result && result.newCatalogItem) {
              const ni = result.newCatalogItem;
              setExtraCatalogItems((prev) =>
                prev.some((i) => i.id === ni.id) ? prev : [...prev, ni],
              );
            }
          }
        } catch (e) {
          setItemsState((prev) =>
            prev.map((it) =>
              it.id === tempId
                ? { ...it, __draftStatus: 'failed', __draftError: e instanceof Error ? e.message : String(e) }
                : it,
            ),
          );
        }
      })();
    },
    [projectId, revisionId],
  );

  const onItemCreate = useCallback(
    (typologyId: string, subcategoryKey: string, fields: NewItemFields) => {
      const tempId = `temp-${
        typeof crypto !== 'undefined' && crypto.randomUUID
          ? crypto.randomUUID()
          : Math.random().toString(36).slice(2)
      }`;
      const tempRow: ManualItemRow = {
        id: tempId,
        typology_id: typologyId,
        subcategory_key: subcategoryKey,
        family_code: fields.family_code,
        free_description: fields.free_description,
        brand: fields.brand,
        unit_symbol: fields.unit_symbol,
        quantity_base: fields.quantity_base,
        unit_price: fields.unit_price,
        notes: fields.notes,
        // Fase 2.D.1 — preservar el link al catálogo y la receta en la fila
        // optimista. Sin esto, la detección de compuesto (catalog_item_id →
        // kind='composite') falla en el primer render y el ícono Stack2 no
        // aparece hasta que el server reconcilia. Con esto, el compuesto se
        // reconoce al instante (Optimistic UI).
        catalog_item_id: fields.catalog_item_id ?? null,
        recipe_id: fields.recipe_id ?? null,
        supplier_price_id: fields.supplier_price_id ?? null,
        display_order: Number.MAX_SAFE_INTEGER, // se renderiza al final
        __draftStatus: 'saving',
      };
      setItemsState((prev) => [...prev, tempRow]);
      fireCreate(tempId, typologyId, subcategoryKey, buildCreateFormData(fields));
    },
    [fireCreate],
  );

  const onItemRetryCreate = useCallback(
    (tempId: string) => {
      const draft = itemsState.find((it) => it.id === tempId);
      if (!draft || !draft.id.startsWith('temp-')) return;
      setItemsState((prev) =>
        prev.map((it) =>
          it.id === tempId ? { ...it, __draftStatus: 'saving', __draftError: undefined } : it,
        ),
      );
      const fd = buildCreateFormData({
        free_description: draft.free_description ?? '',
        family_code: draft.family_code,
        brand: draft.brand,
        unit_symbol: draft.unit_symbol,
        quantity_base: draft.quantity_base,
        unit_price: draft.unit_price,
        notes: draft.notes,
        catalog_item_id: null, // perdemos el link al catálogo si lo había; el item queda libre
        supplier_price_id: null,
      });
      fireCreate(tempId, draft.typology_id, draft.subcategory_key ?? '', fd);
    },
    [itemsState, fireCreate],
  );

  const onItemDiscardDraft = useCallback((tempId: string) => {
    setItemsState((prev) => prev.filter((it) => it.id !== tempId));
  }, []);

  const onItemEdit = useCallback(
    (itemId: string, patch: EditItemPatch) => {
      // snapshot para revertir si falla
      let snapshot: ManualItemRow | undefined;
      setItemsState((prev) => {
        const found = prev.find((it) => it.id === itemId);
        if (found) snapshot = { ...found };
        return prev.map((it) =>
          it.id === itemId ? { ...it, ...patch, __draftStatus: 'saving', __draftError: undefined } : it,
        );
      });
      const fd = buildEditFormData(patch);
      void (async () => {
        try {
          const result = await updateBudgetItem(projectId, revisionId, itemId, fd);
          if (result.error || !result.row) {
            const snap = snapshot;
            const errMsg = result.error || 'Error desconocido';
            // revertir + mark failed para que el usuario vea el error
            setItemsState((prev) =>
              prev.map((it) =>
                it.id === itemId
                  ? snap
                    ? { ...snap, __draftStatus: 'failed', __draftError: errMsg }
                    : { ...it, __draftStatus: 'failed', __draftError: errMsg }
                  : it,
              ),
            );
          } else {
            setItemsState((prev) =>
              prev.map((it) => (it.id === itemId ? (result.row as ManualItemRow) : it)),
            );
            // Si la edición actualizó un catalog_item provisional (Varios), reflejar en catálogo.
            if ('updatedCatalogItem' in result && result.updatedCatalogItem) {
              const uc = result.updatedCatalogItem;
              setExtraCatalogItems((prev) =>
                prev.some((i) => i.id === uc.id)
                  ? prev.map((i) => (i.id === uc.id ? { ...i, ...uc } : i))
                  : [...prev, uc],
              );
            }
          }
        } catch (e) {
          const msg = e instanceof Error ? e.message : String(e);
          const snap = snapshot;
          setItemsState((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? snap
                  ? { ...snap, __draftStatus: 'failed', __draftError: msg }
                  : { ...it, __draftStatus: 'failed', __draftError: msg }
                : it,
            ),
          );
        }
      })();
    },
    [projectId, revisionId],
  );

  const onItemDelete = useCallback(
    (itemId: string) => {
      // Si era una draft temp que falló al crearse, sólo descartar local.
      if (itemId.startsWith('temp-')) {
        setItemsState((prev) => prev.filter((it) => it.id !== itemId));
        return;
      }
      // Snapshot para restaurar si falla.
      let snapshot: ManualItemRow | undefined;
      setItemsState((prev) => {
        const found = prev.find((it) => it.id === itemId);
        if (found) snapshot = { ...found };
        return prev.filter((it) => it.id !== itemId);
      });
      void (async () => {
        try {
          const result = await deleteBudgetItem(projectId, revisionId, itemId);
          if (result.error) {
            // restaurar la fila con marca de error
            const snap = snapshot;
            if (snap) {
              const restored: ManualItemRow = {
                ...snap,
                __draftStatus: 'failed',
                __draftError: result.error,
              };
              setItemsState((prev) => [...prev, restored]);
            }
          }
          // success: la fila ya se removió localmente.
        } catch (e) {
          const snap = snapshot;
          if (snap) {
            const msg = e instanceof Error ? e.message : String(e);
            const restored: ManualItemRow = {
              ...snap,
              __draftStatus: 'failed',
              __draftError: msg,
            };
            setItemsState((prev) => [...prev, restored]);
          }
        }
      })();
    },
    [projectId, revisionId],
  );

  const onItemDismissError = useCallback((itemId: string) => {
    setItemsState((prev) =>
      prev.map((it) =>
        it.id === itemId ? { ...it, __draftStatus: undefined, __draftError: undefined } : it,
      ),
    );
  }, []);

  const onVariosChanged = useCallback((sectionId: string, pct: number) => {
    setSectionsState((prev) =>
      prev.map((s) => (s.sectionId === sectionId ? { ...s, variosPct: pct } : s)),
    );
  }, []);

  // Fase 2.B — cambio optimista de recipe_id pinneado en un budget_item
  // composite. También actualiza unit_price local con el precio precomputado
  // de la receta nueva (si está disponible). Server rollbackea ambos si falla.
  //
  // Single source of truth: el render lee siempre `item.recipe_id` desde
  // `itemsState`. La optimistic update muta itemsState; cuando el server
  // confirma + revalidatePath dispara el resync de props.items, el useEffect
  // [items] reemplaza itemsState con el snapshot del server (que ya incluye
  // recipe_id gracias al SELECT actualizado en page.tsx). Si el SELECT
  // omite recipe_id, el resync sobreescribe la optimistic con undefined
  // y la fila vuelve a "— sin receta —". Mantener ambos en sync es crítico.
  // R4: ref-espejo de itemsState. Permite leer el snapshot actual del ítem sin
  // capturar `itemsState` en las deps del callback (lo mantiene estable entre
  // renders). Actualizar `.current` en cada render es el patrón seguro de
  // "valor más reciente" (la lectura del updater de setState no sirve acá: no es
  // síncrona y el snapshot se necesita fuera, para gatear el server y el rollback).
  const itemsStateRef = useRef(itemsState);
  itemsStateRef.current = itemsState;
  const onItemRecipeChange = useCallback(
    (itemId: string, newRecipeId: string) => {
      const snapshot = itemsStateRef.current.find((i) => i.id === itemId);
      if (!snapshot) return;
      // Guard: si el usuario eligió la misma receta ya pinneada, no-op.
      if (snapshot.recipe_id === newRecipeId) return;
      const newPrice = catalogData?.recipePricesById?.[newRecipeId]?.total ?? null;
      setItemsState((prev) =>
        prev.map((it) =>
          it.id === itemId
            ? { ...it, recipe_id: newRecipeId, unit_price: newPrice }
            : it,
        ),
      );
      void (async () => {
        const result = await updateBudgetItemRecipe(projectId, revisionId, itemId, newRecipeId);
        if (result.error) {
          setItemsState((prev) =>
            prev.map((it) =>
              it.id === itemId
                ? { ...snapshot, __draftStatus: 'failed', __draftError: result.error || 'Error desconocido' }
                : it,
            ),
          );
        }
      })();
    },
    [catalogData?.recipePricesById, projectId, revisionId],
  );

  // ── Selecciones derivadas (auto-selecciona el primero si no hay selección) ──
  const displayLevelId = selectedLevelId ?? levels[0]?.id ?? null;
  const displayLevel = levels.find((l) => l.id === displayLevelId) ?? null;
  const displayTypologies = displayLevel?.budget_typologies ?? [];
  const displayTypologyId = selectedTypologyId ?? displayTypologies[0]?.id ?? null;
  const displayTypology = displayTypologies.find((t) => t.id === displayTypologyId) ?? null;

  const revLocked = REVISION_LOCKED_STATUSES.includes(revision.status);

  // Tanda 4 — alta rápida desde el omnibar. Resuelve la sección de la categoría
  // del ítem; si no existe, la crea (operación estructural → única espera
  // permitida) y luego alta optimista del ítem. Si la sección ya existe, todo el
  // flujo es 100% optimista (reusa onItemCreate con su ciclo __draftStatus).
  // Se monta en TypologyComputeBlock (omnibar de carga rápida).
  const onOmnibarAdd = useCallback(
    async (catalogItemId: string, fields: NewItemFields) => {
      if (!displayTypology) return { error: 'No hay tipología seleccionada' };
      const item = effectiveCatalogData?.items.find((i) => i.id === catalogItemId);
      const categoryId = item?.category_id ?? null;
      // Sección existente para esa categoría (subcategory_key === catalog_category_id).
      const existing = sectionsState.find((s) => s.catalogCategoryId === categoryId);

      if (existing) {
        // Caso común: la categoría ya está en el cómputo → alta 100% optimista
        // (NO bloquea la UI; el padre pinta la draft row y reconcilia).
        onItemCreate(displayTypology.id, existing.key, fields);
        setOpenSections((prev) => new Set(prev).add(existing.key));
        return { ok: true };
      }

      if (!categoryId) return { error: 'No se pudo resolver la categoría del ítem' };

      // C5 — categoría NUEVA con Optimistic UI (instantáneo). Sección temporal al
      // toque (key = categoryId = subcategory_key que asigna el server).
      const tempSection: ComputeSection = {
        key: categoryId,
        label: catalogData?.categories.find((c) => c.id === categoryId)?.name ?? categoryId,
        costType: 'material',
        catalogCategoryId: categoryId,
        sectionId: null,
        variosPct: 0.15,
      };
      setSectionsState((prev) =>
        prev.some((s) => s.key === categoryId) ? prev : [...prev, tempSection],
      );
      setOpenSections((prev) => new Set(prev).add(categoryId));

      // Persistir la sección SIN revalidate: el revalidate refrescaría props antes
      // de que exista el ítem y borraría su fila optimista (B16). El createBudgetItem
      // del ítem (vía onItemCreate) revalida al final, con sección + ítem ya en DB.
      const secFd = new FormData();
      secFd.set('catalog_category_id', categoryId);
      secFd.set('cost_type', 'material'); // default material; las de M.O. por "+ Categoría"
      const secRes = await addRevisionComputeSection(projectId, revisionId, secFd, { skipRevalidate: true });
      if ('error' in secRes && secRes.error && !/ya está agregada/i.test(secRes.error)) {
        // Falla real creando la sección: revertir la sección optimista (sin id).
        setSectionsState((prev) => prev.filter((s) => !(s.key === categoryId && s.sectionId == null)));
        return { error: secRes.error };
      }
      if ('sectionId' in secRes && secRes.sectionId) {
        setSectionsState((prev) =>
          prev.map((s) => (s.key === categoryId ? { ...s, sectionId: secRes.sectionId as string } : s)),
        );
      }

      // Ítem 100% optimista (reusa el ciclo __draftStatus de onItemCreate).
      onItemCreate(displayTypology.id, categoryId, fields);
      return { ok: true };
    },
    [
      effectiveCatalogData,
      sectionsState,
      catalogData,
      projectId,
      revisionId,
      onItemCreate,
      displayTypology,
    ],
  );

  // ── Totales calculados (memoizados) ───────────────────────────────────────
  // Antes: cada render recomputaba TODO. Cada sumVariosApplied/Base era
  // O(items × typs × sections). Con muchos ítems eso se nota al tipear o
  // cambiar de tipología. Ahora:
  //  · Una sola useMemo con deps estables (props) → solo recompute si cambian
  //    ítems, niveles, secciones o la selección activa.
  //  · Pre-agregamos `sumByTypKey` (Σ base por (typología, sección)) en una
  //    única pasada → variosBase/variosApplied caen a O(typs × matSections).
  //  · El `levelSummary` para el overlay también se precomputa, evitando
  //    iteraciones inline en JSX.
  const totals = useMemo(() => {
    const subCostType: Record<string, string> = {};
    const subVariosPct: Record<string, number> = {};
    for (const sec of sectionsState) {
      subCostType[sec.key] = sec.costType;
      subVariosPct[sec.key] = sec.variosPct ?? 0;
    }

    const typMults: Record<string, { typ: number; lvl: number }> = {};
    for (const level of levels) {
      const lvl = parseFloat(String(level.multiplier));
      for (const typ of level.budget_typologies) {
        typMults[typ.id] = { typ: parseFloat(String(typ.multiplier)), lvl };
      }
    }

    // Pre-agregado para Varios: para cada (typId, subKey), Σ qty*price.
    // O(items) una sola vez, y luego cualquier variosBase es O(1).
    const sumByTypKey: Record<string, Record<string, number>> = {};
    for (const it of itemsState) {
      if (it.unit_price == null) continue;
      const tid = it.typology_id;
      const skey = it.subcategory_key ?? '';
      if (!sumByTypKey[tid]) sumByTypKey[tid] = {};
      sumByTypKey[tid][skey] = (sumByTypKey[tid][skey] || 0) + it.quantity_base * it.unit_price;
    }

    const matSecKeys: string[] = [];
    for (const sec of sectionsState) {
      if (sec.costType === 'material') matSecKeys.push(sec.key);
    }

    function variosBaseFor(typId: string): number {
      const byKey = sumByTypKey[typId];
      if (!byKey) return 0;
      let total = 0;
      for (const k of matSecKeys) {
        const sum = byKey[k];
        if (!sum) continue;
        total += sum * (subVariosPct[k] ?? 0);
      }
      return total;
    }
    function variosAppliedFor(typId: string): number {
      const m = typMults[typId];
      if (!m) return 0;
      return variosBaseFor(typId) * m.typ * m.lvl;
    }
    function sumVariosApplied(typIds: Iterable<string>): number {
      let total = 0;
      for (const tid of typIds) total += variosAppliedFor(tid);
      return total;
    }
    // A1 — Varios aplicado de UNA sección, sumado sobre las tipologías indicadas.
    // Sirve para el "Peso por rubro" del gadget (que debe incluir el 15% Varios,
    // igual que el subtotal visible de cada categoría). Material aporta Varios;
    // labor tiene subVariosPct=0, así que no suma.
    function variosAppliedForSection(secKey: string, typIds: Iterable<string>): number {
      const vp = subVariosPct[secKey] ?? 0;
      if (vp <= 0) return 0;
      let v = 0;
      for (const tid of typIds) {
        const m = typMults[tid];
        if (!m) continue;
        v += (sumByTypKey[tid]?.[secKey] ?? 0) * vp * m.typ * m.lvl;
      }
      return v;
    }

    // Pasada única sobre items: revisionTotalItems + totalMatl/Labor + counters.
    let revisionTotalItems = 0;
    let totalMatlItems = 0;
    let totalLaborItems = 0;
    let revMissingCount = 0;
    for (const it of itemsState) {
      if (it.unit_price == null || it.unit_price === 0) revMissingCount++;
      const m = typMults[it.typology_id];
      if (!m || it.unit_price == null) continue;
      const applied = it.quantity_base * m.typ * m.lvl * it.unit_price;
      revisionTotalItems += applied;
      const cost = subCostType[it.subcategory_key ?? ''];
      if (cost === 'material') totalMatlItems += applied;
      else if (cost === 'labor') totalLaborItems += applied;
    }

    const allTypIds = Object.keys(typMults);
    const revisionVariosApplied = sumVariosApplied(allTypIds);
    const revisionTotal = revisionTotalItems + revisionVariosApplied;
    const totalMatl = totalMatlItems + revisionVariosApplied;
    const totalLabor = totalLaborItems;

    // Per-level (selección activa)
    const levelTypIds = new Set(displayLevel?.budget_typologies.map((t) => t.id) ?? []);
    let levelTotalItems = 0;
    for (const it of itemsState) {
      if (!levelTypIds.has(it.typology_id)) continue;
      const m = typMults[it.typology_id];
      if (!m || it.unit_price == null) continue;
      levelTotalItems += it.quantity_base * m.typ * m.lvl * it.unit_price;
    }
    const levelVariosApplied = sumVariosApplied(levelTypIds);
    const levelTotal = levelTotalItems + levelVariosApplied;

    // Per-typology (selección activa)
    let typologyBaseItems = 0;
    let typBaseMatlItems = 0;
    let typBaseLaborItems = 0;
    let typMissingCount = 0;
    if (displayTypology) {
      for (const it of itemsState) {
        if (it.typology_id !== displayTypology.id) continue;
        if (it.unit_price == null || it.unit_price === 0) typMissingCount++;
        const base = it.unit_price == null ? 0 : it.quantity_base * it.unit_price;
        typologyBaseItems += base;
        const cost = subCostType[it.subcategory_key ?? ''];
        if (cost === 'material') typBaseMatlItems += base;
        else if (cost === 'labor') typBaseLaborItems += base;
      }
    }
    const typologyVariosBase = displayTypology ? variosBaseFor(displayTypology.id) : 0;
    const typBaseMatl = typBaseMatlItems + typologyVariosBase;
    const typBaseLabor = typBaseLaborItems;
    const typologyBase = typologyBaseItems + typologyVariosBase;
    const typologyTimesN = displayTypology
      ? typologyBase * parseFloat(String(displayTypology.multiplier))
      : 0;

    // Contadores + secciones para gadget
    let typItemCount = 0;
    let typCatsWithCompute = 0;
    if (displayTypology) {
      const catsSet = new Set<string>();
      for (const it of itemsState) {
        if (it.typology_id !== displayTypology.id) continue;
        typItemCount++;
        if (it.unit_price != null && it.unit_price > 0 && it.subcategory_key) {
          catsSet.add(it.subcategory_key);
        }
      }
      typCatsWithCompute = catsSet.size;
    }
    // Secciones de la tipología activa con su base (sin multiplicadores)
    // Usa sumByTypKey ya preagregado → O(sections)
    const typSectionBase = displayTypology
      ? sectionsState
          .map((sec) => ({ sec, base: sumByTypKey[displayTypology.id]?.[sec.key] ?? 0 }))
          .filter(({ base }) => base > 0)
      : [];

    // Rediseño Resumen — estructura Nivel→Tipología con split Material/MdO
    // APLICADO (con multiplicadores; Varios incluido en material, igual que
    // totalMatl). Alimenta la comparación de niveles (barras %) y la tabla de
    // estructura del panel Resumen. Reemplaza a los viejos levelSummary/
    // typologySummary del overlay anterior (mismo criterio de costType:
    // material/labor; lo no clasificado no suma, como antes).
    const summaryLevels: SummaryLevel[] = levels.map((lvl) => {
      const typologies = lvl.budget_typologies.map((typ) => {
        const m = typMults[typ.id];
        let mat = 0;
        let lab = 0;
        for (const it of itemsState) {
          if (it.typology_id !== typ.id) continue;
          if (!m || it.unit_price == null) continue;
          const applied = it.quantity_base * m.typ * m.lvl * it.unit_price;
          const cost = subCostType[it.subcategory_key ?? ''];
          if (cost === 'material') mat += applied;
          else if (cost === 'labor') lab += applied;
        }
        mat += variosAppliedFor(typ.id);
        return {
          id: typ.id,
          name: typ.name,
          description: typ.description ?? null,
          multiplier: parseFloat(String(typ.multiplier)),
          mat, lab, total: mat + lab,
        };
      });
      const mat = typologies.reduce((s, t) => s + t.mat, 0);
      const lab = typologies.reduce((s, t) => s + t.lab, 0);
      return {
        id: lvl.id,
        name: lvl.name,
        description: lvl.description ?? null,
        multiplier: parseFloat(String(lvl.multiplier)),
        mat, lab, total: mat + lab,
        typologies,
      };
    });

    // Resumen por sección (para overlay) — idem.
    const itemsBySec: Record<string, ManualItemRow[]> = {};
    for (const it of itemsState) {
      const k = it.subcategory_key ?? '_unclassified';
      (itemsBySec[k] ??= []).push(it);
    }
    const sectionSummary = sectionsState.map((sec) => {
      const secItems = itemsBySec[sec.key] ?? [];
      let tot = 0;
      let missing = 0;
      for (const it of secItems) {
        if (it.unit_price == null || it.unit_price === 0) missing++;
        const m = typMults[it.typology_id];
        if (!m || it.unit_price == null) continue;
        tot += it.quantity_base * m.typ * m.lvl * it.unit_price;
      }
      return { sec, tot, missing };
    });

    // ── A1 — agregados del gadget ──────────────────────────────────────────
    // Scope Tipología = tipología INDIVIDUAL (×1): SIN multiplicador de
    // repetición de la tipología ni del nivel. Son los montos base (que ya
    // incluyen el 15% Varios), tal como el usuario quiere ver lo que cuesta ESA
    // tipología sola mientras computa. Scope Revisión (revisionTotal/totalMatl/
    // totalLabor) sigue con todos los multiplicadores.
    const typTotal = typologyBase;     // base + 15% Varios, sin factores
    const typMatl = typBaseMatl;       // typBaseMatl ya incluye Varios (material)
    const typLabor = typBaseLabor;

    // Peso por rubro (con Varios) — Revisión: items aplicados + Varios de la
    // sección sobre TODAS las tipologías. `sectionBreakdownRev` agrega tipo de
    // costo y conteo sin precio para el panel Resumen (que muestra también los
    // rubros en $0 con anomalías); el gadget sigue consumiendo sólo los > 0.
    const sectionBreakdownRev = sectionSummary.map(({ sec, tot, missing }) => ({
      key: sec.key,
      label: sec.label,
      costType: sec.costType,
      value: tot + variosAppliedForSection(sec.key, allTypIds),
      missing,
    }));
    const sectionWeightsRev = sectionBreakdownRev
      .map(({ key, label, value }) => ({ key, label, value }))
      .filter((s) => s.value > 0);
    // Peso por rubro — Tipología activa, INDIVIDUAL ×1 (A1): base + Varios base
    // de la sección, SIN factores (material: subVariosPct=0.15; labor: 0).
    const sectionWeightsTyp = displayTypology
      ? sectionsState
          .map((sec) => {
            const base = sumByTypKey[displayTypology.id]?.[sec.key] ?? 0;
            const value = base * (1 + (subVariosPct[sec.key] ?? 0));
            return { key: sec.key, label: sec.label, value };
          })
          .filter((s) => s.value > 0)
      : [];

    return {
      revisionTotal, totalMatl, totalLabor,
      levelTotal, typologyBase, typologyTimesN, typBaseMatl, typBaseLabor,
      revMissingCount, typMissingCount,
      summaryLevels, sectionBreakdownRev,
      typItemCount, typCatsWithCompute, typSectionBase,
      // A1 — gadget (con Varios)
      typTotal, typMatl, typLabor, sectionWeightsRev, sectionWeightsTyp,
    };
  }, [itemsState, levels, sectionsState, displayLevel, displayTypology]);

  const {
    revisionTotal, totalMatl, totalLabor,
    revMissingCount,
    summaryLevels, sectionBreakdownRev,
    typTotal, typMatl, typLabor, sectionWeightsRev, sectionWeightsTyp,
  } = totals;

  function handleSelectLevel(level: LevelRow) {
    setSelectedLevelId(level.id);
    setSelectedTypologyId(null); // auto-selecciona la primera tipología del nivel
  }

  function handleSelectTypology(typ: TypologyRow, level: LevelRow) {
    // Punto 3 — seleccionar una tipología fija su nivel padre como activo (la
    // columna Estructura lo despliega vía efecto), para ver el cómputo en un click.
    setSelectedLevelId(level.id);
    setSelectedTypologyId(typ.id);
  }

  // B5 — "ir a" desde la tabla de estructura del Resumen: misma semántica de
  // selección que el rail (typologyId null → auto primera tipología del nivel),
  // reabriendo la columna Estructura si estaba colapsada (p. ej. modo Foco) y
  // cerrando el panel para ver el cómputo destino.
  function handleSummaryNavigate(levelId: string, typologyId?: string) {
    setSelectedLevelId(levelId);
    setSelectedTypologyId(typologyId ?? null);
    setStructureOpen(true);
    setShowSummary(false);
  }

  return (
    <div className="h-screen flex overflow-hidden bg-raise">

      {/* ── Rail de área (full-height, leftmost) ─────────────────────────── */}
      {!focusMode && <IconRail activeKey="computo" />}

      {/* ── Columna media: topbar + contenido ────────────────────────────── */}
      <div className="flex flex-1 min-w-0 flex-col overflow-hidden">

        {/* ── Topbar (dentro de la columna media) ───────────────────────── */}
        <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 min-w-0">
          <Link
            href={`/dashboard/oficina-tecnica/${projectId}`}
            className="shrink-0 text-muted transition-theme hover:text-fg"
            title={`Volver a ${project.name}`}
            aria-label={`Volver a ${project.name}`}
          >
            <ChevronLeft size={18} strokeWidth={2} aria-hidden />
          </Link>

          {/* Breadcrumb — único (B8): incluye ×N de nivel y tipología */}
          <div className="flex min-w-0 items-center gap-2 text-ui-base">
            <span className="truncate font-semibold text-fg">{project.name}</span>
            <span className="shrink-0 text-faint">·</span>
            <span className="shrink-0 tabular-nums font-semibold text-fg">{fmtRev(revision.revision_number)}</span>
            {displayLevel && (
              <span className="hidden shrink-0 items-center gap-1 rounded-chip border border-cta-border bg-surface-2 px-2 py-0.5 text-ui-sm text-accent-ink md:inline-flex">
                <span className="text-faint">NIVEL</span> {displayLevel.name}
                <span className="tabular-nums text-faint">{fmtMult(displayLevel.multiplier)}</span>
              </span>
            )}
            {displayTypology && (
              <span className="hidden shrink-0 items-center gap-1 rounded-chip border border-cta-border bg-surface-2 px-2 py-0.5 text-ui-sm text-accent-ink lg:inline-flex">
                <span className="text-faint">TIP</span> {displayTypology.name}
                <span className="tabular-nums text-faint">{fmtMult(displayTypology.multiplier)}</span>
              </span>
            )}
          </div>

          {/* Chip de estado (tokenizado; Borrador = warn) */}
          <StatusChip status={revision.status} />

          {/* 058 — dólar de referencia del snapshot comercial: visible sólo en
              revisiones congeladas que capturaron tasa al enviarse. */}
          {revLocked && revision.usd_rate_at_send != null && (
            <span
              className="hidden shrink-0 items-center gap-1 rounded-chip border border-line-2 bg-surface-2 px-2 py-0.5 text-ui-sm text-muted sm:inline-flex"
              title="Cotización USD oficial capturada al enviar al cliente (los ítems USD quedaron congelados a este dólar)"
            >
              <span className="text-faint">DÓLAR REF.</span>
              <span className="tabular-nums text-fg">
                $ {Number(revision.usd_rate_at_send).toLocaleString('es-AR')}
              </span>
            </span>
          )}

          <div className="ml-auto flex shrink-0 items-center gap-1">
            {/* Los paneles son modales centrados: el botón ALTERNA (reabrir =
               cerrar) y abre uno solo a la vez (cierra al otro). */}
            <button
              type="button"
              onClick={() => { setShowPriceRequest((p) => !p); setShowSummary(false); }}
              className="inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
              title="Solicitud de precio: madurez de precios y envíos a Compras"
            >
              <Calculator size={16} strokeWidth={2} aria-hidden /> Solicitud de precio
            </button>
            <button
              type="button"
              onClick={() => { setShowSummary((p) => !p); setShowPriceRequest(false); }}
              className="inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
            >
              <FileText size={16} strokeWidth={2} aria-hidden /> Resumen
            </button>
            {comprasBCaseId && (
              <button
                type="button"
                onClick={() => { setShowComprasB((p) => !p); setShowPriceRequest(false); setShowSummary(false); }}
                className="relative inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
                title="Consultas de Compras B por ítem de la planilla de compra"
              >
                <MessagesSquare size={16} strokeWidth={2} aria-hidden /> Compras B
                {comprasBUnreadTotal > 0 && (
                  <span className="inline-flex items-center rounded-chip bg-info-soft border border-info px-1.5 py-0.5 text-[9px] font-semibold tabular-nums text-info motion-safe:animate-pulse">
                    {comprasBUnreadTotal}
                  </span>
                )}
              </button>
            )}
            <ThemeToggle />
            <button
              type="button"
              onClick={() =>
                setFocusMode((p) => {
                  const next = !p;
                  // E2 — al entrar en Foco: Estructura y gadget minimizados
                  // (reabribles) + rail oculto; al salir, ambos reabren.
                  setStructureOpen(!next);
                  setGadgetOpen(!next);
                  return next;
                })
              }
              className={`inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base transition-theme ${
                focusMode
                  ? 'border border-line-2 bg-raise font-medium text-fg'
                  : 'text-muted hover:bg-raise hover:text-fg'
              }`}
              title={focusMode ? 'Salir de modo foco' : 'Modo foco: solo la tabla de cómputo'}
            >
              <Focus size={16} strokeWidth={2} aria-hidden /> {focusMode ? 'Salir' : 'Foco'}
            </button>
          </div>
        </header>

        {/* ── Cuerpo (debajo de la topbar): Estructura + cómputo ────────── */}
        <div className="flex flex-1 min-h-0 overflow-hidden">

          {/* ── Columna Estructura ── E2: siempre montada; en Foco arranca
              colapsada (tira reabrible), no se remueve. ───────────────────── */}
          <StructureColumn
            levels={levels}
            displayLevelId={displayLevelId}
            displayTypologyId={displayTypologyId}
            onSelectLevel={handleSelectLevel}
            onSelectTypology={handleSelectTypology}
            projectId={projectId}
            revisionId={revisionId}
            locked={revLocked}
            collapsed={!structureOpen}
            onToggleCollapse={() => setStructureOpen((p) => !p)}
          />

          {/* ── Panel principal: Cómputo ────────────────────────────────── */}
          <main className="flex-1 overflow-y-auto bg-inset">
            {revision.replaces_revision_id && (
              <div className="px-6 pt-4">
                <div className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-xs text-warn">
                  Esta es una <strong>revisión de reemplazo</strong>
                  {revision.replaces_revision_number != null && (
                    <> de <span className="tabular-nums">{fmtRev(revision.replaces_revision_number)}</span></>
                  )}
                  {revision.replacement_reason && <> — {revision.replacement_reason}</>}
                </div>
              </div>
            )}
            {!displayTypology ? (
              <div className="flex h-[40vh] items-center justify-center">
                <p className="text-sm text-faint">
                  {levels.length === 0
                    ? 'Creá el primer nivel para comenzar.'
                    : displayTypologies.length === 0
                    ? 'Creá la primera tipología en el panel lateral.'
                    : 'Seleccioná una tipología para ver el cómputo.'}
                </p>
              </div>
            ) : (
              <div className="px-6 pb-5 pt-5">
                <TypologyComputeBlock
                  key={displayTypologyId ?? 'none'}
                  projectId={projectId}
                  revisionId={revisionId}
                  typologyId={displayTypology.id}
                  levelMultiplier={parseFloat(String(displayLevel?.multiplier ?? 1))}
                  typologyMultiplier={parseFloat(String(displayTypology.multiplier))}
                  items={itemsState.filter((i) => i.typology_id === displayTypology.id)}
                  locked={revLocked}
                  catalogData={effectiveCatalogData}
                  computeSections={sectionsState}
                  sectionsOrigin={sectionsOrigin}
                  onItemCreate={onItemCreate}
                  onItemEdit={onItemEdit}
                  onItemDelete={onItemDelete}
                  onItemRetryCreate={onItemRetryCreate}
                  onItemDiscardDraft={onItemDiscardDraft}
                  onItemDismissError={onItemDismissError}
                  onItemRecipeChange={onItemRecipeChange}
                  onVariosChanged={onVariosChanged}
                  allRevisionItems={itemsState}
                  onOmnibarAdd={onOmnibarAdd}
                  openSections={openSections}
                  onToggleSection={onToggleSection}
                  onExpandAllSections={onExpandAllSections}
                  onCollapseAllSections={onCollapseAllSections}
                />
              </div>
            )}
          </main>

          {/* ── Gadget de insight (columna derecha, bajo la topbar full-width) ── */}
          <InsightGadget
            revisionTotal={revisionTotal}
            totalMatl={totalMatl}
            totalLabor={totalLabor}
            typTotal={typTotal}
            typMatl={typMatl}
            typLabor={typLabor}
            sectionWeightsRev={sectionWeightsRev}
            sectionWeightsTyp={sectionWeightsTyp}
            items={itemsState}
            levels={levels}
            catalogData={effectiveCatalogData}
            displayTypologyId={displayTypologyId}
            revMissingCount={revMissingCount}
            collapsed={!gadgetOpen}
            onToggleCollapse={() => setGadgetOpen((p) => !p)}
          />

        </div>
      </div>

      {/* ── Solicitud de precio (panel separado, madurez + solicitudes) ───────── */}
      <PriceRequestPanel
        open={showPriceRequest}
        onClose={() => setShowPriceRequest(false)}
        projectId={projectId}
        revisionId={revisionId}
        revisionLabel={`${fmtRev(revision.revision_number)}${revision.name ? ` · ${revision.name}` : ''}`}
        items={itemsState}
        levels={levels}
        catalogData={effectiveCatalogData}
        existingRequests={existingRequests}
        existingRequestItems={existingRequestItems}
        existingRequestMessages={existingRequestMessages}
      />

      {/* ── Consultas de Compras B (pestaña espejo del chat por línea, mig 062) ── */}
      {comprasBCaseId && (
        <ComprasBThreadsPanel
          open={showComprasB}
          onClose={() => setShowComprasB(false)}
          revisionLabel={`${fmtRev(revision.revision_number)}${revision.name ? ` · ${revision.name}` : ''}`}
          lines={comprasBLines}
          messages={comprasBMessages}
          readOverride={otReadOverride}
          onMarkRead={handleComprasBMarkRead}
        />
      )}

      {/* ── Resumen del cómputo (panel hi-fi, 3 capas) ───────────────────────── */}
      <RevisionSummaryPanel
        open={showSummary}
        onClose={() => setShowSummary(false)}
        onNavigate={handleSummaryNavigate}
        revisionId={revisionId}
        revisionLabel={`${fmtRev(revision.revision_number)}${revision.name ? ` · ${revision.name}` : ''}`}
        status={revision.status}
        revisionTotal={revisionTotal}
        totalMatl={totalMatl}
        totalLabor={totalLabor}
        summaryLevels={summaryLevels}
        sections={sectionBreakdownRev}
        revMissingCount={revMissingCount}
        items={itemsState}
        levels={levels}
        catalogData={effectiveCatalogData}
      />
    </div>
  );
}

function StatusChip({ status }: { status: RevisionStatus }) {
  // Tokenizado local (no toca REV_STATUS_STYLE legacy). Borrador = warn con punto;
  // resto = neutro. La etiqueta sale del catálogo canónico.
  const isDraft = status === 'borrador';
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-chip border px-2 py-0.5 text-ui-sm font-medium ${
        isDraft
          ? 'border-transparent bg-warn-soft text-warn'
          : 'border-line-2 bg-surface-2 text-muted'
      }`}
    >
      {isDraft && <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden />}
      {REV_STATUS_LABEL[status]}
    </span>
  );
}

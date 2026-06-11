'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import { createFallbackPoller, stableSignature } from '@/lib/realtimeFallback';
import type { RevisionStatus } from '@/types';
import { REVISION_LOCKED_STATUSES, REV_STATUS_LABEL, REV_STATUS_STYLE, type ComputeSection } from '@/lib/constants';
import NewLevelForm from './NewLevelForm';
import NewTypologyForm from './NewTypologyForm';
import TypologyComputeBlock from './TypologyComputeBlock';
import EditLevelInline from './EditLevelInline';
import EditTypologyInline from './EditTypologyInline';
import RevisionFlowControls from './RevisionFlowControls';
import RevisionAnalysisPanel, { type OtRequestRow, type OtRequestItemRow } from './RevisionAnalysisPanel';
import type {
  ManualItemRow,
  CatalogData,
  NewItemFields,
  EditItemPatch,
} from './SubcategoryComputeSection';
import { createBudgetItem, updateBudgetItem, deleteBudgetItem, updateBudgetItemRecipe } from './actions';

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
  };
  levels: LevelRow[];
  items: ManualItemRow[];
  catalogData: CatalogData | null;
  computeSections: ComputeSection[];
  sectionsOrigin: 'owned' | 'legacy_fallback' | 'empty';
  existingRequests: OtRequestRow[];
  existingRequestItems: OtRequestItemRow[];
  /** Fase 2.B — IDs relevantes para suscripción Realtime acotada. */
  realtimeCatalogItemIds?: string[];
  realtimeRecipeIds?: string[];
};

// ── Helpers ───────────────────────────────────────────────────────────────────

function fmtRev(n: number) {
  return `Rev. ${String(n).padStart(2, '0')}`;
}

function fmtMult(m: number | string) {
  return `×${parseFloat(String(m))}`;
}

function fmtCurrency(n: number) {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

function pctStr(part: number, total: number): string {
  if (total === 0) return '—';
  return `${Math.round((part / total) * 100)}%`;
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
  realtimeCatalogItemIds = [],
  realtimeRecipeIds = [],
}: Props) {
  // null = sin selección explícita; la derivación usa el primer elemento disponible
  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null);
  const [selectedTypologyId, setSelectedTypologyId] = useState<string | null>(null);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [gadgetOpen, setGadgetOpen] = useState(true);
  const [showSummary, setShowSummary] = useState(false);
  const [showAnalysis, setShowAnalysis] = useState(false);
  const [focusMode, setFocusMode] = useState(false);

  // ── Estado lifted: items y secciones ───────────────────────────────────────
  // Antes los hijos llamaban router.refresh() después de cada mutación → re-fetch
  // completo del page server-side (auth + 9 queries + render). Ahora:
  //  · `itemsState`: snapshot inicial del prop, mutado optimísticamente.
  //  · `sectionsState`: idem para Varios % por sección.
  //  · resyncing por `revisionId` cuando se navega a otra revisión.
  const [itemsState, setItemsState] = useState<ManualItemRow[]>(items);
  const [sectionsState, setSectionsState] = useState<ComputeSection[]>(computeSections);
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

  useEffect(() => {
    // R8: coalescer ráfagas de eventos Realtime en un solo router.refresh (varios
    // postgres_changes seguidos no disparan N refresh). Ya está filtrado por IDs
    // relevantes; el debounce sólo reduce refreshes redundantes en ráfaga.
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { refreshTimer = null; router.refresh(); }, 400);
    };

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
        const [prices, comps, recs] = await Promise.all([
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
        ]);
        if (prices.error || comps.error || recs.error) return null;
        return stableSignature([prices.data ?? [], comps.data ?? [], recs.data ?? []]);
      },
      onChange: () => router.refresh(),
    });

    type RtRow = Record<string, unknown>;
    const pickStr = (row: RtRow | null | undefined, key: string): string | undefined => {
      if (!row) return undefined;
      const v = row[key];
      return typeof v === 'string' ? v : undefined;
    };

    const channel = supabaseBrowser
      .channel(`revision-realtime-${revisionId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supplier_prices' }, (payload) => {
        const ciId =
          pickStr(payload.new as RtRow | null, 'catalog_item_id') ??
          pickStr(payload.old as RtRow | null, 'catalog_item_id');
        if (ciId && itemIdsSet.has(ciId)) debouncedRefresh();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catalog_item_components' }, (payload) => {
        const recId =
          pickStr(payload.new as RtRow | null, 'recipe_id') ??
          pickStr(payload.old as RtRow | null, 'recipe_id');
        const compId =
          pickStr(payload.new as RtRow | null, 'component_item_id') ??
          pickStr(payload.old as RtRow | null, 'component_item_id');
        if ((recId && recipeIdsSet.has(recId)) || (compId && itemIdsSet.has(compId))) {
          debouncedRefresh();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catalog_item_recipes' }, (payload) => {
        const recId =
          pickStr(payload.new as RtRow | null, 'id') ??
          pickStr(payload.old as RtRow | null, 'id');
        if (recId && recipeIdsSet.has(recId)) debouncedRefresh();
      });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        fallbackPoller.stop();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        fallbackPoller.start();
      }
    });

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      // dispose ANTES de removeChannel: el CLOSED tardío que dispara el
      // removeChannel no puede revivir el poller (antes quedaban intervals
      // huérfanos refrescando la página desmontada).
      fallbackPoller.dispose();
      void supabaseBrowser.removeChannel(channel);
    };
  }, [revisionId, itemIdsSet, recipeIdsSet, router]);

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

    // Resumen por nivel (para overlay) — precomputado para evitar iteraciones
    // inline en JSX que se re-evaluarían en cada render del overlay.
    const levelSummary = levels.map((lvl) => {
      const ids = new Set(lvl.budget_typologies.map((t) => t.id));
      let mat = 0;
      let lab = 0;
      for (const it of itemsState) {
        if (!ids.has(it.typology_id)) continue;
        const m = typMults[it.typology_id];
        if (!m || it.unit_price == null) continue;
        const applied = it.quantity_base * m.typ * m.lvl * it.unit_price;
        const cost = subCostType[it.subcategory_key ?? ''];
        if (cost === 'material') mat += applied;
        else if (cost === 'labor') lab += applied;
      }
      mat += sumVariosApplied(ids);
      return { lvl, mat, lab, total: mat + lab };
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

    // Por tipología (para resumen overlay) — incluye base (sin mult) para mostrar la cadena
    const typologySummary = levels.map((lvl) => {
      const lvlMult = parseFloat(String(lvl.multiplier));
      return {
        lvl,
        lvlMult,
        typologies: lvl.budget_typologies.map((typ) => {
          const typMult = parseFloat(String(typ.multiplier));
          let base = 0;
          let tot = 0;
          let missing = 0;
          for (const it of itemsState) {
            if (it.typology_id !== typ.id) continue;
            if (it.unit_price == null || it.unit_price === 0) missing++;
            const m = typMults[typ.id];
            if (!m || it.unit_price == null) continue;
            const itemBase = it.quantity_base * it.unit_price;
            base += itemBase;
            tot += itemBase * m.typ * m.lvl;
          }
          const variosB = variosBaseFor(typ.id);
          base += variosB;
          tot += variosAppliedFor(typ.id);
          return { typ, typMult, base, tot, effectiveMult: typMult * lvlMult, missing };
        }),
      };
    });

    return {
      revisionTotal, totalMatl, totalLabor,
      levelTotal, typologyBase, typologyTimesN, typBaseMatl, typBaseLabor,
      revMissingCount, typMissingCount,
      levelSummary, sectionSummary,
      typItemCount, typCatsWithCompute, typSectionBase, typologySummary,
    };
  }, [itemsState, levels, sectionsState, displayLevel, displayTypology]);

  const {
    revisionTotal, totalMatl, totalLabor,
    levelTotal, typologyBase, typologyTimesN, typBaseMatl, typBaseLabor,
    revMissingCount, typMissingCount,
    levelSummary, sectionSummary,
    typItemCount, typCatsWithCompute, typSectionBase, typologySummary,
  } = totals;

  function handleSelectLevel(level: LevelRow) {
    setSelectedLevelId(level.id);
    setSelectedTypologyId(null); // auto-selecciona la primera tipología del nivel
  }

  function handleSelectTypology(typ: TypologyRow) {
    setSelectedTypologyId(typ.id);
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-raise">

      {/* ── Header ────────────────────────────────────────────────────────── */}
      <header className="h-12 shrink-0 flex items-center gap-3 px-4 bg-surface border-b border-line min-w-0">
        <Link
          href={`/dashboard/oficina-tecnica/${projectId}`}
          className="shrink-0 text-sm text-faint hover:text-fg transition-theme"
          title={`Volver a ${project.name}`}
          aria-label={`Volver a ${project.name}`}
        >
          ←
        </Link>

        <span className="text-sm font-medium text-fg truncate min-w-0">
          {project.name}
        </span>

        <span className="shrink-0 text-faint text-sm">·</span>

        <span className="shrink-0 text-sm font-mono font-semibold text-fg">
          {fmtRev(revision.revision_number)}
        </span>

        {revision.name && (
          <span className="text-sm text-faint truncate min-w-0 hidden md:block">
            {revision.name}
          </span>
        )}

        <span
          className={`shrink-0 text-[10px] font-medium border rounded px-1.5 py-0.5 ${REV_STATUS_STYLE[revision.status]}`}
        >
          {REV_STATUS_LABEL[revision.status]}
        </span>

        <div className="ml-auto flex items-center gap-1 shrink-0">
          <button
            type="button"
            onClick={() => setShowAnalysis(true)}
            className="text-xs text-muted hover:text-fg px-2.5 py-1 rounded hover:bg-raise transition-theme"
            title="Análisis de madurez de precios y solicitudes a Compras"
          >
            Análisis
          </button>
          <button
            type="button"
            onClick={() => setShowSummary(true)}
            className="text-xs text-muted hover:text-fg px-2.5 py-1 rounded hover:bg-raise transition-theme"
          >
            Resumen
          </button>
          <button
            type="button"
            onClick={() => setGadgetOpen((p) => !p)}
            className={`text-xs px-2.5 py-1 rounded transition-theme ${
              gadgetOpen
                ? 'text-muted hover:text-fg hover:bg-raise'
                : 'text-faint hover:text-fg hover:bg-raise'
            }`}
            title={gadgetOpen ? 'Ocultar panel de tipología' : 'Mostrar panel de tipología'}
            aria-label={gadgetOpen ? 'Ocultar panel de tipología' : 'Mostrar panel de tipología'}
            aria-expanded={gadgetOpen}
          >
            {gadgetOpen ? '⊙' : '○'}
          </button>
          <button
            type="button"
            onClick={() => setFocusMode((p) => !p)}
            className={`text-xs px-2.5 py-1 rounded transition-theme ${
              focusMode
                ? 'bg-raise text-fg font-medium border border-line-2'
                : 'text-muted hover:text-fg hover:bg-raise'
            }`}
            title={focusMode ? 'Salir de modo foco (mostrar paneles)' : 'Modo foco: solo cómputo, sin paneles'}
          >
            {focusMode ? '× Foco' : 'Foco'}
          </button>
        </div>
      </header>

      {/* ── Cuerpo: 3 paneles ─────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* ── Panel izquierdo: Niveles ──────────────────────────────────── */}
        {!navCollapsed && !focusMode && (
          <aside className="w-56 shrink-0 flex flex-col bg-surface border-r border-line overflow-hidden">
            <div className="px-4 py-3 border-b border-line shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                Niveles
              </p>
            </div>

            <ul className="flex-1 overflow-y-auto py-1">
              {levels.length === 0 ? (
                <li className="px-4 py-4 text-xs text-faint">Sin niveles.</li>
              ) : (
                levels.map((level) => (
                  <li key={level.id}>
                    <EditLevelInline
                      level={level}
                      isActive={displayLevelId === level.id}
                      onSelect={() => handleSelectLevel(level)}
                      projectId={projectId}
                      revisionId={revisionId}
                      locked={revLocked}
                    />
                  </li>
                ))
              )}
            </ul>

            <div className="border-t border-line px-3 py-3 shrink-0">
              <NewLevelForm projectId={projectId} revisionId={revisionId} />
            </div>
          </aside>
        )}

        {/* ── Panel central: Tipologías ─────────────────────────────────── */}
        {!navCollapsed && !focusMode && (
          <aside className="w-52 shrink-0 flex flex-col bg-surface border-r border-line overflow-hidden">
            <div className="px-4 py-3 border-b border-line shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint">
                Tipologías
              </p>
              {displayLevel ? (
                <p className="text-xs text-muted mt-0.5 truncate">{displayLevel.name}</p>
              ) : (
                <p className="text-xs text-faint mt-0.5">—</p>
              )}
            </div>

            <ul className="flex-1 overflow-y-auto py-1">
              {!displayLevel ? (
                <li className="px-4 py-4 text-xs text-faint">Seleccioná un nivel.</li>
              ) : displayTypologies.length === 0 ? (
                <li className="px-4 py-4 text-xs text-faint">Sin tipologías.</li>
              ) : (
                displayTypologies.map((typ) => (
                  <li key={typ.id}>
                    <EditTypologyInline
                      typology={typ}
                      isActive={displayTypologyId === typ.id}
                      onSelect={() => handleSelectTypology(typ)}
                      projectId={projectId}
                      revisionId={revisionId}
                      locked={revLocked}
                    />
                  </li>
                ))
              )}
            </ul>

            {displayLevel && (
              <div className="border-t border-line px-3 py-3 shrink-0">
                <NewTypologyForm
                  projectId={projectId}
                  revisionId={revisionId}
                  levelId={displayLevel.id}
                />
              </div>
            )}
          </aside>
        )}

        {/* ── Strip de colapso de nav (borde entre nav y cómputo) ─────── */}
        {!focusMode && (
          <button
            type="button"
            onClick={() => setNavCollapsed((p) => !p)}
            className="w-4 shrink-0 flex items-center justify-center bg-surface border-r border-line hover:bg-row-hover transition-theme group cursor-col-resize"
            title={navCollapsed ? 'Expandir paneles de navegación' : 'Contraer paneles de navegación'}
            aria-label={navCollapsed ? 'Expandir paneles de navegación' : 'Contraer paneles de navegación'}
            aria-expanded={!navCollapsed}
          >
            <span className="text-[10px] text-faint group-hover:text-muted select-none">
              {navCollapsed ? '›' : '‹'}
            </span>
          </button>
        )}

        {/* ── Panel principal: Cómputo ──────────────────────────────────── */}
        <main className="flex-1 overflow-y-auto bg-inset">
          {revision.replaces_revision_id && (
            <div className="px-6 pt-4">
              <div className="rounded-md border border-warn bg-warn-soft px-3 py-2 text-xs text-warn">
                Esta es una <strong>revisión de reemplazo</strong>
                {revision.replaces_revision_number != null && (
                  <> de <span className="font-mono">{fmtRev(revision.replaces_revision_number)}</span></>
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
            <div className="px-6 pb-5">
              {/* Ruta de contexto */}
              <div className="mb-5 flex flex-wrap items-center gap-x-1.5 gap-y-1 text-xs">
                <span className="text-muted">{project.name}</span>
                <span className="text-faint">›</span>
                <span className="font-mono font-semibold text-fg">
                  {fmtRev(revision.revision_number)}
                </span>
                <span className="text-faint">›</span>
                <span className="text-muted">{displayLevel?.name}</span>
                <span className="text-faint text-[10px]">{fmtMult(displayLevel?.multiplier ?? 1)}</span>
                <span className="text-faint">›</span>
                <span className="font-medium text-fg">{displayTypology.name}</span>
                <span className="text-faint text-[10px]">{fmtMult(displayTypology.multiplier)}</span>
              </div>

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
              />
            </div>
          )}
        </main>

        {/* ── Gadget lateral: tipología activa ─────────────────────────── */}
        {gadgetOpen && displayTypology && !focusMode && (
          <aside className="w-60 shrink-0 flex flex-col bg-surface border-l border-line overflow-y-auto">
            {/* Cabecera: identidad de la tipología */}
            <div className="px-3 py-2.5 border-b border-line shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-0.5">
                Tipología activa
              </p>
              <p className="text-xs font-medium text-fg truncate">{displayTypology.name}</p>
              <p className="text-[10px] text-muted mt-0.5">
                {displayLevel?.name}
                <span className="mx-1 text-faint">·</span>
                <span className="font-mono">{fmtMult(displayLevel?.multiplier ?? 1)}</span>
              </p>
            </div>

            <div className="px-3 py-3 space-y-4 text-xs flex-1">

              {/* Composición Mat / MdO */}
              <div>
                <p className="text-[10px] font-medium text-muted mb-1.5">Composición</p>
                {typologyBase > 0 ? (
                  <>
                    {/* Barra apilada */}
                    <div className="h-2 rounded overflow-hidden flex bg-bar-track mb-1.5">
                      <div
                        className="h-full bg-blue-400"
                        style={{ width: `${Math.round((typBaseMatl / typologyBase) * 100)}%` }}
                      />
                      <div
                        className="h-full bg-emerald-400"
                        style={{ width: `${Math.round((typBaseLabor / typologyBase) * 100)}%` }}
                      />
                    </div>
                    <div className="flex justify-between text-[10px]">
                      <span className="text-blue-600">■ Mat {pctStr(typBaseMatl, typologyBase)}</span>
                      <span className="text-emerald-600">■ MdO {pctStr(typBaseLabor, typologyBase)}</span>
                    </div>
                    <div className="flex justify-between text-[10px] text-faint mt-0.5">
                      <span>{fmtCurrency(typBaseMatl)}</span>
                      <span>{fmtCurrency(typBaseLabor)}</span>
                    </div>
                  </>
                ) : (
                  <p className="text-[10px] text-faint">Sin ítems con precio</p>
                )}
              </div>

              {/* Cadena de multiplicación */}
              <div className="border-t border-line pt-3 space-y-1.5">
                <p className="text-[10px] font-medium text-muted mb-1.5">Aplicación</p>
                <div className="flex justify-between items-baseline">
                  <span className="text-faint">Base tip.</span>
                  <span className="font-medium text-fg tabular-nums">{fmtCurrency(typologyBase)}</span>
                </div>
                <div className="flex justify-between items-baseline">
                  <span className="text-faint">× tip. {fmtMult(displayTypology.multiplier)}</span>
                  <span className="font-medium text-fg tabular-nums">{fmtCurrency(typologyTimesN)}</span>
                </div>
                <div className="flex justify-between items-baseline">
                  <span className="text-faint">× nivel {fmtMult(displayLevel?.multiplier ?? 1)}</span>
                  <span className="font-semibold text-fg tabular-nums">{fmtCurrency(levelTotal)}</span>
                </div>
                <div className="flex justify-between items-baseline border-t border-line pt-1.5 mt-1">
                  <span className="text-muted font-medium">Total rev.</span>
                  <span className="text-sm font-bold text-fg tabular-nums">{fmtCurrency(revisionTotal)}</span>
                </div>
              </div>

              {/* Secciones cargadas — barras proporcionales */}
              {typSectionBase.length > 0 && (
                <div className="border-t border-line pt-3">
                  <p className="text-[10px] font-medium text-muted mb-2">Secciones cargadas</p>
                  <div className="space-y-2">
                    {[...typSectionBase]
                      .sort((a, b) => {
                        const aLab = a.sec.costType === 'labor';
                        const bLab = b.sec.costType === 'labor';
                        if (aLab !== bLab) return aLab ? 1 : -1;
                        return b.base - a.base;
                      })
                      .map(({ sec, base }, idx, arr) => {
                        const showSep = sec.costType === 'labor' && idx > 0 && arr[idx - 1].sec.costType !== 'labor';
                        return (
                          <div key={sec.key}>
                            {showSep && <div className="border-t border-line my-1" />}
                            <div className="flex justify-between text-[10px] mb-0.5">
                              <span className="text-muted truncate max-w-[130px]">{sec.label}</span>
                              <span className="text-faint shrink-0 tabular-nums ml-1">
                                {pctStr(base, typologyBase)}
                              </span>
                            </div>
                            <div className="h-1 rounded bg-bar-track overflow-hidden">
                              <div
                                className={`h-full rounded ${
                                  sec.costType === 'material' ? 'bg-blue-300' : 'bg-emerald-300'
                                }`}
                                style={{ width: typologyBase > 0 ? `${Math.round((base / typologyBase) * 100)}%` : '0%' }}
                              />
                            </div>
                          </div>
                        );
                      })}
                  </div>
                </div>
              )}

              {/* Contadores + alertas */}
              <div className="border-t border-line pt-3">
                <div className="flex gap-5">
                  <div>
                    <p className="text-[10px] text-faint">Ítems</p>
                    <p className="font-semibold text-fg">{typItemCount}</p>
                  </div>
                  <div>
                    <p className="text-[10px] text-faint">Categ. activas</p>
                    <p className="font-semibold text-fg">{typCatsWithCompute}</p>
                  </div>
                </div>
                {typMissingCount > 0 && (
                  <p className="text-[10px] font-medium text-warn mt-2">
                    ⚠ {typMissingCount} ítem{typMissingCount !== 1 ? 's' : ''} sin precio
                  </p>
                )}
              </div>

            </div>
          </aside>
        )}

      </div>

      {/* ── Análisis de revisión (panel separado, madurez + solicitudes) ─────── */}
      <RevisionAnalysisPanel
        open={showAnalysis}
        onClose={() => setShowAnalysis(false)}
        projectId={projectId}
        revisionId={revisionId}
        revisionLabel={`${fmtRev(revision.revision_number)}${revision.name ? ` · ${revision.name}` : ''}`}
        items={itemsState}
        levels={levels}
        catalogData={effectiveCatalogData}
        existingRequests={existingRequests}
        existingRequestItems={existingRequestItems}
      />

      {/* ── Resumen de revisión (panel lateral) ──────────────────────────────── */}
      {showSummary && (
        <div
          className="fixed inset-0 z-50 flex items-start justify-end bg-black/30"
          onClick={() => setShowSummary(false)}
        >
          <div
            className="h-full w-full max-w-3xl bg-surface shadow-2xl flex flex-col"
            onClick={(e) => e.stopPropagation()}
          >
            {/* Header */}
            <div className="flex items-center justify-between px-5 py-3 border-b border-line shrink-0">
              <p className="text-sm font-semibold text-fg">
                Resumen — {fmtRev(revision.revision_number)}
                {revision.name && <span className="font-normal text-muted ml-1.5">{revision.name}</span>}
              </p>
              <button
                type="button"
                onClick={() => setShowSummary(false)}
                className="text-faint hover:text-fg text-sm transition-theme px-2 py-1 rounded hover:bg-raise"
                aria-label="Cerrar resumen"
              >
                ✕
              </button>
            </div>

            {/* Contenido scrolleable */}
            <div className="flex-1 overflow-y-auto px-5 py-5 space-y-6 text-xs">

              {/* Totales con barras */}
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
                  Totales
                </p>
                <div className="rounded-md border border-line bg-inset px-4 py-3 mb-3">
                  <p className="text-[10px] text-faint mb-0.5">Total cómputo</p>
                  <p className="text-xl font-bold text-fg">{fmtCurrency(revisionTotal)}</p>
                </div>
                <div className="grid grid-cols-2 gap-3">
                  <div className="rounded-md border border-line bg-inset px-3 py-2">
                    <p className="text-[10px] text-faint">Materiales</p>
                    <p className="text-sm font-semibold text-fg mt-0.5">{fmtCurrency(totalMatl)}</p>
                    <p className="text-[10px] text-muted mb-1.5">{pctStr(totalMatl, revisionTotal)}</p>
                    <div className="h-1 rounded bg-bar-track overflow-hidden">
                      <div
                        className="h-full rounded bg-blue-400 transition-all"
                        style={{ width: revisionTotal > 0 ? `${Math.round((totalMatl / revisionTotal) * 100)}%` : '0%' }}
                      />
                    </div>
                  </div>
                  <div className="rounded-md border border-line bg-inset px-3 py-2">
                    <p className="text-[10px] text-faint">Mano de Obra</p>
                    <p className="text-sm font-semibold text-fg mt-0.5">{fmtCurrency(totalLabor)}</p>
                    <p className="text-[10px] text-muted mb-1.5">{pctStr(totalLabor, revisionTotal)}</p>
                    <div className="h-1 rounded bg-bar-track overflow-hidden">
                      <div
                        className="h-full rounded bg-emerald-400 transition-all"
                        style={{ width: revisionTotal > 0 ? `${Math.round((totalLabor / revisionTotal) * 100)}%` : '0%' }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Niveles */}
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1.5">
                  Niveles
                </p>
                <table className="w-full">
                  <thead>
                    <tr className="bg-inset text-muted">
                      <th className="px-3 py-1.5 text-left font-medium">Nivel</th>
                      <th className="px-3 py-1.5 text-center font-medium">Mult</th>
                      <th className="px-3 py-1.5 text-right font-medium">Total</th>
                      <th className="px-3 py-1.5 text-right font-medium">%</th>
                      <th className="px-3 py-1.5 text-right font-medium">Mat.</th>
                      <th className="px-3 py-1.5 text-right font-medium">MdO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {levelSummary.map(({ lvl, mat, lab, total }) => (
                      <tr key={lvl.id} className="border-t border-line">
                        <td className="px-3 py-1.5 text-fg">{lvl.name}</td>
                        <td className="px-3 py-1.5 text-center text-muted">{fmtMult(lvl.multiplier)}</td>
                        <td className="px-3 py-1.5 text-right font-medium text-fg">{fmtCurrency(total)}</td>
                        <td className="px-3 py-1.5 text-right text-muted">{pctStr(total, revisionTotal)}</td>
                        <td className="px-3 py-1.5 text-right text-muted">{fmtCurrency(mat)}</td>
                        <td className="px-3 py-1.5 text-right text-muted">{fmtCurrency(lab)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Tipologías por nivel — muestra la cadena base × mult = aplicado */}
              {typologySummary.some((ls) => ls.typologies.length > 0) && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
                    Tipologías
                  </p>
                  {typologySummary.map(({ lvl, lvlMult, typologies }) => {
                    if (typologies.length === 0) return null;
                    const levelTot = typologies.reduce((acc, t) => acc + t.tot, 0);
                    return (
                      <div key={lvl.id} className="mb-5">
                        {/* Encabezado de nivel con su total */}
                        <div className="flex items-baseline gap-2 mb-1.5 px-3 py-1.5 bg-inset rounded">
                          <span className="text-xs font-semibold text-fg">{lvl.name}</span>
                          <span className="text-[10px] font-mono text-faint">{fmtMult(lvlMult)}</span>
                          <span className="ml-auto text-xs font-bold text-fg tabular-nums">
                            {fmtCurrency(levelTot)}
                          </span>
                          <span className="text-[10px] text-faint">{pctStr(levelTot, revisionTotal)}</span>
                        </div>
                        {/* Tipologías del nivel — cada una con su cadena de multiplicación */}
                        <table className="w-full">
                          <thead>
                            <tr className="text-faint">
                              <th className="px-3 py-1 text-left font-normal text-[10px]">Tipología</th>
                              <th className="px-3 py-1 text-right font-normal text-[10px]">Base → Aplicado</th>
                              <th className="px-3 py-1 text-right font-normal text-[10px]">%</th>
                              <th className="px-3 py-1 text-right font-normal text-[10px]">⚠</th>
                            </tr>
                          </thead>
                          <tbody>
                            {typologies.map(({ typ, typMult, base, tot, effectiveMult, missing }) => (
                              <tr key={typ.id} className="border-t border-line">
                                <td className="px-3 py-2">
                                  <span className="text-fg font-medium">{typ.name}</span>
                                  <span className="ml-1 text-[10px] font-mono text-faint">{fmtMult(typMult)}</span>
                                </td>
                                <td className="px-3 py-2 text-right leading-snug">
                                  <span className="text-faint text-[10px] tabular-nums">{fmtCurrency(base)}</span>
                                  <span className="text-faint text-[10px] mx-1">×{effectiveMult % 1 === 0 ? effectiveMult.toFixed(0) : effectiveMult.toFixed(1)}→</span>
                                  <span className="font-semibold text-fg tabular-nums">{fmtCurrency(tot)}</span>
                                </td>
                                <td className="px-3 py-2 text-right text-[10px] text-muted tabular-nums">
                                  {pctStr(tot, revisionTotal)}
                                </td>
                                <td className={`px-3 py-2 text-right text-[10px] ${missing > 0 ? 'text-warn font-medium' : 'text-faint'}`}>
                                  {missing > 0 ? `⚠ ${missing}` : '—'}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </table>
                      </div>
                    );
                  })}
                </div>
              )}

              {/* Secciones de cómputo */}
              {computeSections.length > 0 && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-1.5">
                    Secciones de cómputo
                  </p>
                  <table className="w-full">
                    <thead>
                      <tr className="bg-inset text-muted">
                        <th className="px-3 py-1.5 text-left font-medium">Sección</th>
                        <th className="px-3 py-1.5 text-center font-medium">Tipo</th>
                        <th className="px-3 py-1.5 text-right font-medium">Total</th>
                        <th className="px-3 py-1.5 text-right font-medium">%</th>
                        <th className="px-3 py-1.5 text-right font-medium">Sin precio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {[...sectionSummary]
                        .sort((a, b) => {
                          const aLab = a.sec.costType === 'labor';
                          const bLab = b.sec.costType === 'labor';
                          if (aLab !== bLab) return aLab ? 1 : -1;
                          return b.tot - a.tot;
                        })
                        .map(({ sec, tot, missing }, idx, arr) => {
                          const showSep = sec.costType === 'labor' && idx > 0 && arr[idx - 1].sec.costType !== 'labor';
                          return (
                            <tr key={sec.key} className={`border-t ${showSep ? 'border-line-2' : 'border-line'}`}>
                              <td className="px-3 py-1.5 text-fg">{sec.label}</td>
                              <td className="px-3 py-1.5 text-center text-muted">
                                {sec.costType === 'material' ? 'Mat' : 'MdO'}
                              </td>
                              <td className="px-3 py-1.5 text-right font-medium text-fg">{fmtCurrency(tot)}</td>
                              <td className="px-3 py-1.5 text-right text-muted">{pctStr(tot, revisionTotal)}</td>
                              <td className={`px-3 py-1.5 text-right ${missing > 0 ? 'text-warn font-medium' : 'text-faint'}`}>
                                {missing > 0 ? `⚠ ${missing}` : '—'}
                              </td>
                            </tr>
                          );
                        })}
                    </tbody>
                  </table>
                </div>
              )}

              {revMissingCount > 0 && (
                <div className="rounded-md border border-warn bg-warn-soft px-3 py-2">
                  <p className="text-warn font-medium">
                    ⚠ {revMissingCount} ítem{revMissingCount !== 1 ? 's' : ''} sin precio en toda la revisión
                  </p>
                </div>
              )}
            </div>

            {/* Acciones de flujo — fijo al pie del panel */}
            <div className="shrink-0 border-t border-line px-5 py-4 bg-inset">
              <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
                Avanzar flujo
              </p>
              <RevisionFlowControls
                projectId={projectId}
                revisionId={revisionId}
                status={revision.status}
              />
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

'use client';

import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { ChevronLeft, Calculator, FileText, Focus, PanelRight, PanelRightClose, X } from 'lucide-react';
import IconRail from '@/components/layout/IconRail';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import type { RevisionStatus } from '@/types';
import { REVISION_LOCKED_STATUSES, REV_STATUS_LABEL, type ComputeSection } from '@/lib/constants';
import StructureColumn from './StructureColumn';
import InsightGadget from './InsightGadget';
import TypologyComputeBlock from './TypologyComputeBlock';
import RevisionFlowControls from './RevisionFlowControls';
import RevisionAnalysisPanel, { type OtRequestRow, type OtRequestItemRow } from './RevisionAnalysisPanel';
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
  // El gadget de tipología ya no se togglea desde la topbar (Tanda 2): se muestra
  // siempre que haya una tipología seleccionada. Se conserva el flag para la
  // condición de render y para reintroducir un toggle en una tanda posterior.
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
  // toca un id relevante para esta revisión. Si la suscripción falla o
  // se cae, activa setInterval de 30s como fallback; cancela el interval
  // si la suscripción se restablece.
  const router = useRouter();
  const itemIdsKey = realtimeCatalogItemIds.join(',');
  const recipeIdsKey = realtimeRecipeIds.join(',');
  const itemIdsSet = useMemo(() => new Set(realtimeCatalogItemIds), [itemIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps
  const recipeIdsSet = useMemo(() => new Set(realtimeRecipeIds), [recipeIdsKey]); // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    let fallbackInterval: ReturnType<typeof setInterval> | null = null;
    // R8: coalescer ráfagas de eventos Realtime en un solo router.refresh (varios
    // postgres_changes seguidos no disparan N refresh). Ya está filtrado por IDs
    // relevantes; el debounce sólo reduce refreshes redundantes en ráfaga.
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { refreshTimer = null; router.refresh(); }, 400);
    };
    const startFallback = () => {
      if (fallbackInterval) return;
      fallbackInterval = setInterval(() => router.refresh(), 30_000);
    };
    const stopFallback = () => {
      if (fallbackInterval) {
        clearInterval(fallbackInterval);
        fallbackInterval = null;
      }
    };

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
        stopFallback();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        startFallback();
      }
    });

    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      stopFallback();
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

      // B16 — categoría NUEVA: hay que crearla. El `revalidatePath` de
      // addRevisionComputeSection re-sincroniza itemsState desde props y borraría
      // una fila optimista en vuelo (createBudgetItem todavía sin reconciliar) →
      // el ítem quedaba huérfano y la omnibar se sentía colgada. Por eso en este
      // caso creamos sección + ítem en el server y esperamos: el revalidate final
      // los renderiza juntos. Es una espera breve, sólo para la categoría nueva.
      const secFd = new FormData();
      secFd.set('catalog_category_id', categoryId);
      secFd.set('cost_type', 'material'); // default material; las de M.O. por "+ Categoría"
      const secRes = await addRevisionComputeSection(projectId, revisionId, secFd);
      if ('error' in secRes && secRes.error) return { error: secRes.error };

      // Sección optimista para que aparezca de inmediato (key = categoryId =
      // subcategory_key que asigna el server).
      const tempSection: ComputeSection = {
        key: categoryId,
        label: catalogData?.categories.find((c) => c.id === categoryId)?.name ?? categoryId,
        costType: 'material',
        catalogCategoryId: categoryId,
        sectionId: 'sectionId' in secRes ? (secRes.sectionId as string) : null,
        variosPct: 0.15,
      };
      setSectionsState((prev) =>
        prev.some((s) => s.key === categoryId) ? prev : [...prev, tempSection],
      );

      // Ítem en el server (esperado, sin fila optimista que el revalidate borre).
      const itemRes = await createBudgetItem(
        projectId, revisionId, displayTypology.id, categoryId, buildCreateFormData(fields),
      );
      if (itemRes.error) return { error: itemRes.error };
      setOpenSections((prev) => new Set(prev).add(categoryId));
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

    // ── A1 — agregados CON Varios para el gadget ───────────────────────────
    // El gadget debe mostrar el mismo total que la suma de los subtotales de
    // categoría (base + 15% Varios) × factores. Para scope Revisión ya están
    // revisionTotal/totalMatl/totalLabor (incluyen Varios). Acá agregamos:
    //  · el total/mat/labor de la TIPOLOGÍA activa (con Varios), y
    //  · el "Peso por rubro" por sección (con Varios) para ambos scopes.
    const lvlMultActive = displayLevel ? parseFloat(String(displayLevel.multiplier)) : 1;
    const tMultActive = displayTypology ? parseFloat(String(displayTypology.multiplier)) : 1;
    const typAppliedFactor = tMultActive * lvlMultActive;
    const typTotal = typologyBase * typAppliedFactor;     // = typologyTimesN × lvlMult, incluye Varios
    const typMatl = typBaseMatl * typAppliedFactor;       // typBaseMatl ya incluye Varios (material)
    const typLabor = typBaseLabor * typAppliedFactor;

    // Peso por rubro (con Varios) — Revisión: items aplicados + Varios de la
    // sección sobre TODAS las tipologías.
    const sectionWeightsRev = sectionSummary
      .map(({ sec, tot }) => ({
        key: sec.key,
        label: sec.label,
        value: tot + variosAppliedForSection(sec.key, allTypIds),
      }))
      .filter((s) => s.value > 0);
    // Peso por rubro (con Varios) — Tipología activa.
    const sectionWeightsTyp = displayTypology
      ? sectionsState
          .map((sec) => {
            const base = sumByTypKey[displayTypology.id]?.[sec.key] ?? 0;
            const value = base * typAppliedFactor
              + variosAppliedForSection(sec.key, [displayTypology.id]);
            return { key: sec.key, label: sec.label, value };
          })
          .filter((s) => s.value > 0)
      : [];

    return {
      revisionTotal, totalMatl, totalLabor,
      levelTotal, typologyBase, typologyTimesN, typBaseMatl, typBaseLabor,
      revMissingCount, typMissingCount,
      levelSummary, sectionSummary,
      typItemCount, typCatsWithCompute, typSectionBase, typologySummary,
      // A1 — gadget (con Varios)
      typTotal, typMatl, typLabor, sectionWeightsRev, sectionWeightsTyp,
    };
  }, [itemsState, levels, sectionsState, displayLevel, displayTypology]);

  const {
    revisionTotal, totalMatl, totalLabor,
    revMissingCount,
    levelSummary, sectionSummary,
    typologySummary,
    typTotal, typMatl, typLabor, sectionWeightsRev, sectionWeightsTyp,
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

      {/* ── Topbar ─────────────────────────────────────────────────────────── */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 min-w-0">
        <Link
          href={`/dashboard/oficina-tecnica/${projectId}`}
          className="shrink-0 text-muted transition-theme hover:text-fg"
          title={`Volver a ${project.name}`}
          aria-label={`Volver a ${project.name}`}
        >
          <ChevronLeft size={18} strokeWidth={2} aria-hidden />
        </Link>

        {/* Breadcrumb */}
        <div className="flex min-w-0 items-center gap-2 text-ui-base">
          <span className="truncate font-semibold text-fg">{project.name}</span>
          <span className="shrink-0 text-faint">·</span>
          <span className="shrink-0 font-mono font-semibold text-fg">{fmtRev(revision.revision_number)}</span>
          {displayLevel && (
            <span className="hidden shrink-0 items-center gap-1 rounded-chip border border-cta-border bg-surface-2 px-2 py-0.5 text-ui-sm text-accent-ink md:inline-flex">
              <span className="text-faint">NIVEL</span> {displayLevel.name}
            </span>
          )}
          {displayTypology && (
            <span className="hidden shrink-0 items-center gap-1 rounded-chip border border-cta-border bg-surface-2 px-2 py-0.5 text-ui-sm text-accent-ink lg:inline-flex">
              <span className="text-faint">TIP</span> {displayTypology.name}
            </span>
          )}
        </div>

        {/* Chip de estado (tokenizado; Borrador = warn) */}
        <StatusChip status={revision.status} />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowAnalysis(true)}
            className="inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
            title="Análisis de madurez de precios y solicitudes a Compras"
          >
            <Calculator size={16} strokeWidth={2} aria-hidden /> Análisis
          </button>
          <button
            type="button"
            onClick={() => setShowSummary(true)}
            className="inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
          >
            <FileText size={16} strokeWidth={2} aria-hidden /> Resumen
          </button>
          <ThemeToggle />
          <button type="button" onClick={() => setGadgetOpen((p) => !p)}
            className="inline-flex items-center rounded-input px-2 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
            title={gadgetOpen ? 'Ocultar panel' : 'Mostrar panel'} aria-pressed={gadgetOpen}>
            {gadgetOpen
              ? <PanelRightClose size={18} strokeWidth={2} aria-hidden />
              : <PanelRight size={18} strokeWidth={2} aria-hidden />}
          </button>
          <button
            type="button"
            onClick={() => setFocusMode((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base transition-theme ${
              focusMode
                ? 'border border-line-2 bg-raise font-medium text-fg'
                : 'text-muted hover:bg-raise hover:text-fg'
            }`}
            title={focusMode ? 'Salir de modo foco' : 'Modo foco: solo cómputo y panel'}
          >
            <Focus size={16} strokeWidth={2} aria-hidden /> {focusMode ? 'Salir' : 'Foco'}
          </button>
        </div>
      </header>

      {/* ── Cuerpo: rail + paneles ───────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {!focusMode && <IconRail activeKey="computo" />}

        {/* ── Columna Estructura (niveles + tipologías anidadas) ────────── */}
        {!focusMode && (
          <StructureColumn
            levels={levels}
            displayLevelId={displayLevelId}
            displayTypologyId={displayTypologyId}
            onSelectLevel={handleSelectLevel}
            onSelectTypology={handleSelectTypology}
            projectId={projectId}
            revisionId={revisionId}
            locked={revLocked}
          />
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
                onOmnibarAdd={onOmnibarAdd}
                openSections={openSections}
                onToggleSection={onToggleSection}
                onExpandAllSections={onExpandAllSections}
                onCollapseAllSections={onCollapseAllSections}
              />
            </div>
          )}
        </main>

        {/* ── Gadget lateral: insight de revisión ──────────────────────── */}
        {gadgetOpen && (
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
          />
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
                <X size={16} strokeWidth={2} aria-hidden />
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
                        className="h-full rounded bg-accent transition-theme"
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
                        className="h-full rounded bg-muted transition-theme"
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

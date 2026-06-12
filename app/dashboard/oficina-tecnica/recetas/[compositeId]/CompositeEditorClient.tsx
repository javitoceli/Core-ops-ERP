'use client';

import { useEffect, useMemo, useRef, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import { createFallbackPoller, stableSignature } from '@/lib/realtimeFallback';
import { Modal } from '@/components/ui/Modal';
import type { RecipeState, ComputeRecipePriceResult } from '@/types';
import {
  updateCompositeItem,
  createRecipe,
  replicateRecipe,
  renameRecipe,
  setDefaultRecipe,
  deleteRecipe,
  getRecipeUsage,
  publishCompositionForPricing,
  notifyCompositionUpdate,
  updateComponent,
  removeComponent,
  selectComponentPrice,
  selectComponentRecipe,
} from '../actions';
import HierarchicalComponentSelector from './HierarchicalComponentSelector';
import InlineManualItemEditor from './InlineManualItemEditor';

// ── Types (espejo de page.tsx) ─────────────────────────────────────────────

type Composite = {
  id: string;
  designation: string;
  category_id: string;
  subcategory_id: string;
  family_id: string | null;
  unit_id: string | null;
  kind: 'simple' | 'composite';
  notes: string | null;
};

type Recipe = {
  id: string;
  name: string;
  is_default: boolean;
  state: RecipeState;
  created_at: string;
  updated_at: string;
  // Fase 2.H (B2/B8) — rol autor: 'compras' = variante solo-marcas, estructura
  // congelada (sin alta/baja de componentes ni cambio de cantidades).
  created_by_role: 'ot' | 'compras';
};

type ComponentRow = {
  id: string;
  recipe_id: string;
  component_item_id: string;
  quantity: number;
  brand_locked: boolean;
  brand_text: string | null;
  supplier_locked: boolean;
  supplier_id: string | null;
  notes: string | null;
  display_order: number;
  created_at: string;
  // Fase 2.D — tracking de cambios sin avisar + soft-delete.
  has_unsent_changes?: boolean;
  pending_delete?: boolean;
  // Fase 2.F (B7) — precio elegido explícito para el componente.
  selected_supplier_price_id?: string | null;
  // Fase 2.G (B9) — receta elegida cuando el componente es un compuesto anidado.
  selected_recipe_id?: string | null;
};

type Category = { id: string; name: string };
type Family = { id: string; name: string; category_id: string; kind: string };
type Unit = { id: string; symbol: string; name: string };

type ItemSlim = {
  id: string;
  designation: string;
  category_id: string;
  family_id: string | null;
  unit_id: string | null;
  kind: 'simple' | 'composite';
};

// Solo se usa para extraer marcas distintas por catalog_item_id
// (sugerencias del input de marca). El SELECT del server trae exactamente
// estas 2 columnas para minimizar bytes al wire.
type SupplierPrice = {
  id: string;
  catalog_item_id: string;
  brand: string | null;
  unit_price: number;
  discount_pct: number;
  net_price: number | null;
  currency: string;
  pack_quantity: number | null;
  source: string | null;
  price_date: string;
};

// ── Pill helpers ───────────────────────────────────────────────────────────

const STATE_LABEL: Record<RecipeState, string> = {
  borrador: 'Borrador', pendiente: 'Pendiente', listo: 'Listo',
};
const STATE_CLASS: Record<RecipeState, string> = {
  borrador:  'text-muted bg-raise border-transparent',
  pendiente: 'text-warn bg-warn-soft border-transparent',
  listo:     'text-accent-ink bg-accent-soft border-transparent',
};
const STATE_ORDER: Record<RecipeState, number> = {
  borrador: 0, pendiente: 1, listo: 2,
};
function worstState(rs: Recipe[]): RecipeState {
  if (rs.length === 0) return 'borrador';
  return rs.reduce<RecipeState>((a, r) =>
    STATE_ORDER[r.state] < STATE_ORDER[a] ? r.state : a, 'listo');
}

// ── Iconos ─────────────────────────────────────────────────────────────────

function StackIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}
function EditIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}
function TrashIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

// ── Formato de moneda (ARS) ────────────────────────────────────────────────

function fmtArs(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return new Intl.NumberFormat('es-AR', {
    style: 'currency', currency: 'ARS', maximumFractionDigits: 2,
  }).format(Number(n));
}

// ──────────────────────────────────────────────────────────────────────────

export default function CompositeEditorClient({
  composite,
  recipes,
  components,
  recipePrices,
  categories,
  families,
  units,
  allItems,
  supplierPrices,
  nestedRecipesByComposite,
}: {
  composite: Composite;
  recipes: Recipe[];
  components: ComponentRow[];
  recipePrices: Record<string, ComputeRecipePriceResult | null>;
  categories: Category[];
  families: Family[];
  units: Unit[];
  allItems: ItemSlim[];
  supplierPrices: SupplierPrice[];
  // Fase 2.G (B9) — recetas seleccionables por cada compuesto anidado.
  nestedRecipesByComposite: Record<string, { id: string; name: string; isDefault: boolean }[]>;
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // ── Estado local optimista de componentes ────────────────────────────────
  // Patrón replicado de RevisionWorkspace (cómputo OT):
  //  · `__draftStatus: 'saving'` → render con opacidad reducida.
  //  · `__draftStatus: 'failed'` → banner rojo inline + revert al snapshot.
  // Sync al recibir nuevos `components` desde el server (router.refresh).
  type LocalComponent = ComponentRow & {
    __draftStatus?: 'saving' | 'failed';
    __draftError?: string;
  };
  const [localComponents, setLocalComponents] = useState<LocalComponent[]>(components);
  useEffect(() => { setLocalComponents(components); }, [components]);

  // Estado local optimista de nombre de recetas (rename inmediato).
  const [recipeNameOverrides, setRecipeNameOverrides] = useState<Record<string, string>>({});

  // Realtime sobre supplier_prices + tablas de recetas para reflejar cambios
  // de precios desde Compras A casi en vivo. Si la suscripción cae, fallback
  // de polling barato (MASTER_PLAN §11): firma mínima scoped a ESTE compuesto
  // (sus recetas, sus componentes y los precios de esos ítems) + backoff;
  // router.refresh() SOLO si la firma cambió — nunca re-ejecutar la página
  // entera por reloj. Trae precios nuevos del server (source of truth); el
  // total que ve el usuario se computa localmente (ver localTotal) para no
  // mostrar un número stale mientras llega el refresh.
  //
  // Refs (no deps): el efecto monta canal+poller UNA vez por composite; tanto
  // el filtro del canal como la firma del fallback leen los ids vigentes del
  // último render sin re-suscribir en cada cambio de props (alta/baja de
  // componente, nueva receta).
  const signatureIdsRef = useRef<{ recipeIds: string[]; itemIds: string[] }>({
    recipeIds: [],
    itemIds: [],
  });
  signatureIdsRef.current = {
    recipeIds: recipes.map((r) => r.id),
    itemIds: Array.from(new Set(components.map((c) => c.component_item_id))),
  };
  useEffect(() => {
    // R8 (idéntico a RevisionWorkspace): coalescer ráfagas de eventos Realtime
    // en un solo router.refresh; ya está filtrado por ids, el debounce sólo
    // reduce refreshes redundantes en ráfaga.
    let refreshTimer: ReturnType<typeof setTimeout> | null = null;
    const debouncedRefresh = () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      refreshTimer = setTimeout(() => { refreshTimer = null; router.refresh(); }, 400);
    };

    type RtRow = Record<string, unknown>;
    const pickStr = (row: RtRow | null | undefined, key: string): string | undefined => {
      if (!row) return undefined;
      const v = row[key];
      return typeof v === 'string' ? v : undefined;
    };

    // `.order('id')`: subconjunto determinista ante el cap de 1000 filas de
    // PostgREST (CLAUDE.md §13) → la firma no flapea. Sets chicos a escala
    // piloto (recetas/componentes/precios de UN compuesto).
    const fallbackPoller = createFallbackPoller({
      fetchSignature: async () => {
        const { recipeIds, itemIds } = signatureIdsRef.current;
        const [recs, comps, prices] = await Promise.all([
          supabaseBrowser
            .from('catalog_item_recipes')
            .select('id, name, is_default, state')
            .eq('composite_item_id', composite.id)
            .order('id'),
          recipeIds.length > 0
            ? supabaseBrowser
                .from('catalog_item_components')
                .select('id, recipe_id, component_item_id, quantity, brand_text, brand_locked, supplier_id, supplier_locked, selected_supplier_price_id, selected_recipe_id, pending_delete')
                .in('recipe_id', recipeIds)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
          itemIds.length > 0
            ? supabaseBrowser
                .from('supplier_prices')
                .select('id, net_price, currency, usd_rate, source, brand, price_date, pack_quantity')
                .in('catalog_item_id', itemIds)
                .eq('active', true)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (recs.error || comps.error || prices.error) return null;
        return stableSignature([recs.data ?? [], comps.data ?? [], prices.data ?? []]);
      },
      onChange: () => router.refresh(),
    });
    // Canal scopeado a ESTE compuesto: nombre único por `composite.id` (evita
    // colisión entre instancias / suscripciones zombi) y FILTRADO por los ids
    // vigentes de la pantalla (mismo criterio que RevisionWorkspace). Refresca
    // SOLO si el evento toca una receta/componente/precio de este compuesto,
    // nunca por un cambio org-wide. Los ids se leen del ref vivo → el canal
    // monta una sola vez por composite y no re-suscribe en cada edición.
    const channel = supabaseBrowser
      .channel(`composite-editor-${composite.id}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'supplier_prices' }, (payload) => {
        const ciId =
          pickStr(payload.new as RtRow | null, 'catalog_item_id') ??
          pickStr(payload.old as RtRow | null, 'catalog_item_id');
        if (ciId && signatureIdsRef.current.itemIds.includes(ciId)) debouncedRefresh();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catalog_item_components' }, (payload) => {
        const recId =
          pickStr(payload.new as RtRow | null, 'recipe_id') ??
          pickStr(payload.old as RtRow | null, 'recipe_id');
        const compId =
          pickStr(payload.new as RtRow | null, 'component_item_id') ??
          pickStr(payload.old as RtRow | null, 'component_item_id');
        const { recipeIds, itemIds } = signatureIdsRef.current;
        if ((recId && recipeIds.includes(recId)) || (compId && itemIds.includes(compId))) {
          debouncedRefresh();
        }
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'catalog_item_recipes' }, (payload) => {
        // Recetas de ESTE compuesto: por composite_item_id (cubre el alta de una
        // receta nueva, aún no en el ref) o por id ∈ recetas vigentes (cubre la
        // baja, donde OLD trae sólo la PK sin composite_item_id).
        const compositeId =
          pickStr(payload.new as RtRow | null, 'composite_item_id') ??
          pickStr(payload.old as RtRow | null, 'composite_item_id');
        const recId =
          pickStr(payload.new as RtRow | null, 'id') ??
          pickStr(payload.old as RtRow | null, 'id');
        if (compositeId === composite.id || (recId && signatureIdsRef.current.recipeIds.includes(recId))) {
          debouncedRefresh();
        }
      })
      .subscribe((status) => {
        if (status === 'SUBSCRIBED') fallbackPoller.stop();
        else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') fallbackPoller.start();
      });
    return () => {
      if (refreshTimer) clearTimeout(refreshTimer);
      // dispose ANTES de removeChannel: el CLOSED tardío no revive el poller.
      fallbackPoller.dispose();
      void supabaseBrowser.removeChannel(channel);
    };
  }, [composite.id, router]);

  const itemsById = useMemo(() => {
    const m: Record<string, ItemSlim> = {};
    for (const i of allItems) m[i.id] = i;
    return m;
  }, [allItems]);

  const catName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of categories) m[c.id] = c.name;
    return m;
  }, [categories]);
  const famName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const f of families) m[f.id] = f.name;
    return m;
  }, [families]);
  // Map family_id → kind, para distinguir items "manuales" (familia 'varios').
  const famKind = useMemo(() => {
    const m: Record<string, string> = {};
    for (const f of families) m[f.id] = f.kind;
    return m;
  }, [families]);
  const unitSym = useMemo(() => {
    const m: Record<string, string> = {};
    for (const u of units) m[u.id] = u.symbol;
    return m;
  }, [units]);

  // Marcas conocidas por catalog_item_id (para sugerir en el control de marca).
  const brandsByItem = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const p of supplierPrices) {
      if (!p.brand) continue;
      (m[p.catalog_item_id] ??= []);
      if (!m[p.catalog_item_id].includes(p.brand)) {
        m[p.catalog_item_id].push(p.brand.trim());
      }
    }
    return m;
  }, [supplierPrices]);

  // Fase 2.F (B7) — precios existentes por catalog_item_id, ordenados por
  // per-base ARS asc (el primero ≈ el más barato/default). Para ofrecer
  // marcas/precios seleccionables al cargar un componente.
  const pricesByItem = useMemo(() => {
    const perBase = (p: SupplierPrice) => {
      const net = p.net_price ?? (p.unit_price * (1 - (p.discount_pct || 0) / 100));
      return net / (p.pack_quantity && p.pack_quantity > 0 ? p.pack_quantity : 1);
    };
    const m: Record<string, SupplierPrice[]> = {};
    for (const p of supplierPrices) (m[p.catalog_item_id] ??= []).push(p);
    for (const k of Object.keys(m)) m[k].sort((a, b) => perBase(a) - perBase(b));
    return m;
  }, [supplierPrices]);

  // Tabs de recetas
  const [activeRecipeId, setActiveRecipeId] = useState<string>(
    recipes[0]?.id ?? '',
  );
  // Modal "Renombrar receta"
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Modales in-app (reemplazo de window.prompt / window.confirm)
  type ConfirmState = {
    title: string;
    message: string;
    confirmLabel: string;
    danger?: boolean;
    onConfirm: () => void;
  } | null;
  const [confirmModal, setConfirmModal] = useState<ConfirmState>(null);
  const [newRecipeOpen, setNewRecipeOpen] = useState(false);

  // Fase 2.B — modal de bloqueo al borrar receta en uso.
  type RecipeUsageEntry = {
    projectId: string;
    projectName: string;
    revisionId: string;
    revisionLabel: string;
    revisionStatus: string;
    itemCount: number;
  };
  type UsageBlockedState = {
    recipeName: string;
    usage: RecipeUsageEntry[];
  } | null;
  const [usageBlockedModal, setUsageBlockedModal] = useState<UsageBlockedState>(null);

  // Reset activo si la receta dejó de existir.
  useEffect(() => {
    if (recipes.length === 0) {
      setActiveRecipeId('');
    } else if (!recipes.find((r) => r.id === activeRecipeId)) {
      setActiveRecipeId(recipes[0].id);
    }
  }, [recipes, activeRecipeId]);

  const activeRecipe = recipes.find((r) => r.id === activeRecipeId);
  const activeComponents = localComponents.filter((c) => c.recipe_id === activeRecipeId);
  // Fase 2.H (B2) — variante creada por Compras: estructura congelada. OT (y
  // Compras) ven la composición readonly: sin alta/baja de componentes ni
  // cambio de cantidades; sólo se eligen marcas/precios. La estructura es de OT.
  const structureFrozen = activeRecipe?.created_by_role === 'compras';
  const activePrice = activeRecipeId ? recipePrices[activeRecipeId] : null;

  // ── Total OPTIMISTA de la composición ──────────────────────────────────────
  // El total = Σ (cantidad_local × unit_price). Las cantidades vienen del
  // array de componentes en memoria (localComponents, optimistic: cambian al
  // instante sin esperar al server). Los unit_price vienen del último compute
  // del server (components_resolved), keyed por component_id. Cuando llega un
  // precio nuevo (Realtime / carga desde Compras A → router.refresh), activePrice
  // se actualiza y el total se recalcula. Nunca mostramos el total stale del
  // server mientras el usuario edita cantidades o llega un precio.
  const unitPriceByComp = useMemo(() => {
    const m = new Map<string, number | null>();
    for (const c of activePrice?.components_resolved ?? []) {
      m.set(c.component_id, c.unit_price_ars);
    }
    return m;
  }, [activePrice]);

  const localTotal = useMemo(() => {
    let total = 0;
    for (const c of activeComponents) {
      const up = unitPriceByComp.get(c.id);
      if (up != null) total += c.quantity * up;
    }
    return total;
  }, [activeComponents, unitPriceByComp]);

  const localMissingCount = useMemo(() => {
    let n = 0;
    for (const c of activeComponents) {
      if (unitPriceByComp.get(c.id) == null) n++;
    }
    return n;
  }, [activeComponents, unitPriceByComp]);

  // ── Fase 2.D — cambios sin avisar a Compras ─────────────────────────────────
  // La composición tuvo que haberse publicado al menos una vez (state != borrador)
  // para que tenga sentido "avisar". El flag has_unsent_changes lo prende el
  // trigger DB ante cambios estructurales (marca/lock/alta/baja).
  const hasUnsentChanges = useMemo(
    () => activeRecipe?.state !== 'borrador' && activeComponents.some((c) => c.has_unsent_changes),
    [activeRecipe, activeComponents],
  );
  const [notifyModalOpen, setNotifyModalOpen] = useState(false);
  const [notifyReason, setNotifyReason] = useState('');
  const [toast, setToast] = useState<string | null>(null);

  // ── Acciones (no-optimistic, para flujos no críticos) ───────────────────

  const [headerError, setHeaderError] = useState<string | null>(null);

  function runAction(fn: () => Promise<{ error?: string } | { success: true }>) {
    startTransition(async () => {
      const res = await fn();
      if (res && 'error' in res && res.error) {
        setHeaderError(res.error);
      } else {
        setHeaderError(null);
        router.refresh();
      }
    });
  }

  // ── Acciones optimistas (componentes) ───────────────────────────────────
  // Patrón: snapshot previo → mutación optimista → server → revert si falla.
  // Si el componente está ya en draft 'failed', un update nuevo lo limpia.

  type ComponentPatch = {
    quantity?: number;
    brand_locked?: boolean;
    brand_text?: string | null;
    notes?: string | null;
  };

  async function patchComponentOptimistic(id: string, patch: ComponentPatch) {
    const prev = localComponents.find((c) => c.id === id);
    if (!prev) return;
    setLocalComponents((cs) => cs.map((c) =>
      c.id === id
        ? { ...c, ...patch, __draftStatus: 'saving' as const, __draftError: undefined }
        : c,
    ));
    const res = await updateComponent(id, patch);
    if ('error' in res && res.error) {
      const errMsg = res.error;
      setLocalComponents((cs) => cs.map((c) =>
        c.id === id
          ? { ...prev, __draftStatus: 'failed' as const, __draftError: errMsg }
          : c,
      ));
    } else {
      setLocalComponents((cs) => cs.map((c) =>
        c.id === id
          ? { ...c, __draftStatus: undefined, __draftError: undefined }
          : c,
      ));
      // No router.refresh() acá — el servidor ya está consistente, el state
      // local ya refleja el patch. Refresh solo si el precio recompute hace
      // falta (lo trae el auto-refresh de 30s o cualquier add/delete).
    }
  }

  async function removeComponentOptimistic(id: string) {
    const prev = localComponents.find((c) => c.id === id);
    if (!prev) return;
    setLocalComponents((cs) => cs.filter((c) => c.id !== id));
    const res = await removeComponent(id);
    if ('error' in res && res.error) {
      const errMsg = res.error;
      setLocalComponents((cs) => [
        ...cs,
        { ...prev, __draftStatus: 'failed' as const, __draftError: errMsg },
      ]);
    } else {
      router.refresh();  // refresca recipePrices del server.
    }
  }

  async function dismissComponentFailure(id: string) {
    setLocalComponents((cs) => cs.map((c) =>
      c.id === id ? { ...c, __draftStatus: undefined, __draftError: undefined } : c,
    ));
  }

  async function renameRecipeOptimistic(recipeId: string, newName: string) {
    const trimmed = newName.trim();
    if (!trimmed) return;
    setRecipeNameOverrides((m) => ({ ...m, [recipeId]: trimmed }));
    const res = await renameRecipe(recipeId, trimmed);
    if ('error' in res && res.error) {
      setHeaderError(res.error);
      setRecipeNameOverrides((m) => {
        const n = { ...m }; delete n[recipeId]; return n;
      });
    } else {
      setHeaderError(null);
      router.refresh();
    }
  }

  function recipeDisplayName(r: Recipe): string {
    return recipeNameOverrides[r.id] ?? r.name;
  }

  // ── Form de ítem (designación + unidad) ──────────────────────────────────

  const [designation, setDesignation] = useState(composite.designation);
  const [unitId, setUnitId] = useState(composite.unit_id ?? '');
  const dirty =
    designation.trim() !== composite.designation ||
    (unitId || null) !== composite.unit_id;

  function saveItemFields() {
    const fd = new FormData();
    fd.set('id', composite.id);
    fd.set('designation', designation);
    fd.set('unit_id', unitId);
    runAction(() => updateCompositeItem(fd));
  }

  // ── Render ───────────────────────────────────────────────────────────────

  const globalState = worstState(recipes);

  return (
    <div className="px-6 py-6">
      <div className="mx-auto max-w-5xl">

        {/* Back */}
        <Link
          href="/dashboard/oficina-tecnica/recetas"
          className="inline-flex items-center gap-1 text-xs text-faint hover:text-fg mb-4"
        >
          ← Ítems compuestos
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-2 min-w-0">
            <EditIcon className="w-5 h-5 text-muted" />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-fg truncate">
                Editar compuesto · {composite.designation}
              </h1>
              <p className="mt-0.5 text-xs text-muted">
                {catName[composite.category_id] ?? '—'}
                {composite.family_id && ` · ${famName[composite.family_id] ?? '—'}`}
              </p>
            </div>
          </div>
          <span
            className={[
              'shrink-0 text-[10px] font-medium border rounded px-1.5 py-0.5',
              STATE_CLASS[globalState],
            ].join(' ')}
          >
            {STATE_LABEL[globalState]}
          </span>
        </div>

        {headerError && (
          <div className="mb-4 rounded-md border border-neg bg-neg-soft px-3 py-2 text-xs text-neg">
            {headerError}
          </div>
        )}

        {/* Form de ítem */}
        <div className="rounded-lg border border-line bg-surface-2 px-4 py-3 mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_auto] gap-3 items-end">
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wider text-faint mb-1">
                Designación
              </label>
              <input
                type="text"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                maxLength={300}
                className="w-full rounded border border-line-2 px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-accent"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wider text-faint mb-1">
                Unidad
              </label>
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="w-full rounded border border-line-2 px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-accent"
              >
                <option value="">— Sin unidad —</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.symbol} — {u.name}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={saveItemFields}
              disabled={!dirty || pending}
              className="rounded bg-cta-bg border border-cta-border px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40 transition-theme"
            >
              Guardar
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] text-faint">
            <StackIcon className="w-3.5 h-3.5 text-blue-600" />
            <span>kind = composite (no editable)</span>
          </div>
        </div>

        {/* Fase 2.D — banner de cambios sin avisar a Compras */}
        {hasUnsentChanges && (
          <div className="mb-4 flex items-center gap-3 rounded-md border border-warn bg-warn-soft px-3 py-2">
            <span className="text-xs text-warn flex-1">
              Tenés cambios sin avisar a Compras en esta composición.
            </span>
            <button
              type="button"
              onClick={() => { setNotifyReason(''); setNotifyModalOpen(true); }}
              disabled={pending}
              className="shrink-0 rounded bg-warn px-3 py-1 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40 transition-theme"
            >
              Avisar actualización
            </button>
          </div>
        )}
        {toast && (
          <div className="mb-4 rounded-md border border-accent bg-accent-soft px-3 py-2 text-xs text-accent-ink">
            {toast}
          </div>
        )}

        {/* Sección recetas */}
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-fg">Composiciones del compuesto</h2>
          <button
            type="button"
            onClick={() => setNewRecipeOpen(true)}
            disabled={pending}
            className="text-xs font-medium text-blue-700 hover:text-blue-900 disabled:opacity-40"
          >
            + Nueva composición
          </button>
        </div>

        {/* Tabs de recetas */}
        {recipes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-line bg-surface-2 py-8 text-center mb-4">
            <p className="text-xs text-muted">Sin composiciones. Creá la primera con &quot;+ Nueva composición&quot;.</p>
          </div>
        ) : (
          <div className="flex gap-1 mb-3 border-b border-line overflow-x-auto">
            {recipes.map((r) => {
              const active = r.id === activeRecipeId;
              return (
                <button
                  key={r.id}
                  onClick={() => setActiveRecipeId(r.id)}
                  className={[
                    'flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition-theme -mb-px shrink-0',
                    active
                      ? 'border-blue-600 text-blue-700 bg-blue-50'
                      : 'border-transparent text-muted hover:text-fg hover:border-line-2',
                  ].join(' ')}
                >
                  <span
                    className={[
                      'w-1.5 h-1.5 rounded-full',
                      r.state === 'borrador'  ? 'bg-bar-fill'    :
                      r.state === 'pendiente' ? 'bg-warn'        :
                                                'bg-pos',
                    ].join(' ')}
                  />
                  <span>{recipeDisplayName(r)}</span>
                  {r.is_default && (
                    <span className="text-[9px] uppercase tracking-wider text-faint">default</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Acciones de receta activa */}
        {activeRecipe && (
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-3 text-xs text-muted">
              <span>
                Composición <strong className="text-fg">{recipeDisplayName(activeRecipe)}</strong>
                {' · '}
                <span className={['inline-block text-[10px] font-medium border rounded px-1.5 py-0.5',
                  STATE_CLASS[activeRecipe.state]].join(' ')}>
                  {STATE_LABEL[activeRecipe.state]}
                </span>
                {' · '}
                <span className="text-[10px] text-faint" data-testid="recipe-author">
                  Elaborado por {activeRecipe.created_by_role === 'compras' ? 'Compras' : 'Oficina Técnica'}
                </span>
              </span>
              {activeComponents.length > 0 && (
                <span>
                  Total: <strong className="text-fg">{fmtArs(localTotal)}</strong>
                  {localMissingCount > 0 && (
                    <span className="ml-1 text-warn">
                      · {localMissingCount} sin precio
                    </span>
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setRenamingId(activeRecipe.id);
                  setRenameValue(recipeDisplayName(activeRecipe));
                }}
                className="text-[11px] text-muted hover:text-fg"
              >
                Renombrar
              </button>
              {!activeRecipe.is_default && (
                <button
                  type="button"
                  onClick={() => runAction(() => setDefaultRecipe(activeRecipe.id))}
                  disabled={pending}
                  className="text-[11px] text-muted hover:text-fg disabled:opacity-40"
                >
                  Marcar como default
                </button>
              )}
              {recipes.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    // Fase 2.B — chequeo previo de uso. Si la receta está
                    // pinneada en algún budget_item, bloquear con modal
                    // de error. Si no, mostrar el confirm de siempre.
                    runAction(async () => {
                      const res = await getRecipeUsage(activeRecipe.id);
                      if ('error' in res && res.error) return res;
                      const usage = ('usage' in res ? res.usage : []) ?? [];
                      if (usage.length > 0) {
                        setUsageBlockedModal({
                          recipeName: recipeDisplayName(activeRecipe),
                          usage,
                        });
                        return { success: true } as const;
                      }
                      setConfirmModal({
                        title: 'Borrar composición',
                        message: `¿Seguro que querés borrar la composición "${recipeDisplayName(activeRecipe)}"? Esta acción no se puede deshacer.`,
                        confirmLabel: 'Borrar',
                        danger: true,
                        onConfirm: () => runAction(() => deleteRecipe(activeRecipe.id)),
                      });
                      return { success: true } as const;
                    });
                  }}
                  disabled={pending}
                  className="text-[11px] text-neg hover:text-neg disabled:opacity-40"
                >
                  Borrar composición
                </button>
              )}
            </div>
          </div>
        )}

        {/* Modal renombrar */}
        {renamingId && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
            <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-sm">
              <h3 className="text-sm font-semibold text-fg mb-3">Renombrar composición</h3>
              <input
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    void renameRecipeOptimistic(renamingId!, renameValue);
                    setRenamingId(null);
                  } else if (e.key === 'Escape') {
                    setRenamingId(null);
                  }
                }}
                className="w-full rounded border border-line-2 px-2 py-1.5 text-sm mb-3 focus:outline-none focus:ring-1 focus:ring-accent"
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setRenamingId(null)}
                  className="text-xs text-muted hover:text-fg"
                >
                  Cancelar
                </button>
                <button
                  onClick={() => {
                    void renameRecipeOptimistic(renamingId!, renameValue);
                    setRenamingId(null);
                  }}
                  className="rounded bg-cta-bg border border-cta-border px-3 py-1.5 text-xs font-medium text-white hover:brightness-110"
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tabla de componentes de la receta activa */}
        {activeRecipe && (
          <div className="rounded-lg bg-inset border border-line p-3 mb-4">
            {activeComponents.length === 0 ? (
              <p className="text-xs text-faint italic px-2 py-4 text-center">
                Sin componentes. Agregá el primero con &quot;+ Agregar componente&quot; abajo.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[10px] font-medium uppercase tracking-wider text-faint border-b border-line">
                      <th className="py-1.5 pl-2 pr-2">Componente</th>
                      <th className="py-1.5 px-2 text-right w-20">Cant.</th>
                      <th className="py-1.5 px-2 w-52">Marca</th>
                      <th className="py-1.5 px-2 w-48">Observación</th>
                      <th className="py-1.5 px-2 text-right w-28">Subtotal</th>
                      <th className="py-1.5 px-2 w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {activeComponents.map((cmp) => {
                      const item = itemsById[cmp.component_item_id];
                      const resolved = activePrice?.components_resolved
                        .find((r) => r.component_id === cmp.id);
                      return (
                        <ComponentRow
                          key={cmp.id}
                          component={cmp}
                          item={item}
                          isManualItem={
                            !!item
                            && item.kind === 'simple'
                            && !!item.family_id
                            && famKind[item.family_id] === 'varios'
                          }
                          resolvedUnitPrice={resolved?.unit_price_ars ?? null}
                          missing={resolved?.missing ?? true}
                          brands={item ? (brandsByItem[item.id] ?? []) : []}
                          pricesForItem={item ? (pricesByItem[item.id] ?? []) : []}
                          selectedSupplierPriceId={cmp.selected_supplier_price_id ?? null}
                          nestedRecipes={item && item.kind === 'composite' ? (nestedRecipesByComposite[item.id] ?? []) : []}
                          selectedRecipeId={cmp.selected_recipe_id ?? null}
                          structureFrozen={structureFrozen}
                          unitSym={unitSym}
                          catName={catName}
                          categories={categories}
                          families={families}
                          units={units}
                          onUpdate={(patch) => patchComponentOptimistic(cmp.id, patch)}
                          onRemove={() => setConfirmModal({
                            title: 'Eliminar componente',
                            message: `¿Eliminar "${item?.designation ?? 'este componente'}" de la composición?`,
                            confirmLabel: 'Eliminar',
                            danger: true,
                            onConfirm: () => void removeComponentOptimistic(cmp.id),
                          })}
                          onDismissFailure={() => dismissComponentFailure(cmp.id)}
                          onItemSaved={() => router.refresh()}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Selector jerárquico para agregar — sólo en recetas de OT. Las
                variantes de Compras (estructura congelada) no agregan componentes. */}
            {structureFrozen ? (
              <div className="mt-3 pt-3 border-t border-line">
                <p className="text-[11px] text-blue-700 bg-blue-50/60 border border-blue-100 rounded px-2 py-1.5" data-testid="frozen-structure-note">
                  Variante de <strong>Compras</strong> — estructura congelada (la define Oficina Técnica).
                  Acá sólo se eligen marcas/precios de los componentes; no se agregan, quitan ni cambian cantidades.
                </p>
              </div>
            ) : (
              <div className="mt-3 pt-3 border-t border-line">
                <HierarchicalComponentSelector
                  recipeId={activeRecipe.id}
                  composite={composite}
                  allItems={allItems}
                  categories={categories}
                  families={families}
                  units={units}
                  onAdded={() => router.refresh()}
                />
              </div>
            )}
          </div>
        )}

        {/* Footer con botones de transición */}
        {activeRecipe && (
          <div className="flex justify-end gap-2 mt-4">
            {activeRecipe.state === 'borrador' && (
              <button
                type="button"
                onClick={() => {
                  startTransition(async () => {
                    const res = await publishCompositionForPricing(activeRecipe.id);
                    if ('error' in res && res.error) {
                      setHeaderError(res.error);
                      return;
                    }
                    setHeaderError(null);
                    // Banner distinto según haya o no solicitud creada.
                    const notice = ('requested' in res && res.requested)
                      ? 'enviada'        // creó solicitud de precios a Compras
                      : 'publicada';     // todo oficial → publicada sin solicitud
                    router.push(`/dashboard/oficina-tecnica/recetas?notice=${notice}`);
                  });
                }}
                disabled={pending || activeComponents.length === 0}
                className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 transition-theme"
              >
                Crear y solicitar precios
              </button>
            )}
            {/* Fase 2.H (B6) — botón "Solicitar actualización de precio" PERSISTENTE:
                aparece siempre que la composición ya publicada tenga >=1 componente
                sin precio, sin depender del flag has_unsent_changes. Idempotente:
                si ya hay una solicitud abierta avisa; si Compras la canceló, crea una nueva. */}
            {activeRecipe.state !== 'borrador' && localMissingCount > 0 && (
              <button
                type="button"
                data-testid="solicitar-precio-btn"
                onClick={() => {
                  startTransition(async () => {
                    const res = await publishCompositionForPricing(activeRecipe.id);
                    if ('error' in res && res.error) { setHeaderError(res.error); return; }
                    setHeaderError(null);
                    const msg = ('requested' in res && res.requested)
                      ? 'Solicitud de precios enviada a Compras.'
                      : (('message' in res && res.message) ? res.message : 'Ya estaba solicitado.');
                    setToast(msg);
                    setTimeout(() => setToast(null), 4000);
                    router.refresh();
                  });
                }}
                disabled={pending}
                className="rounded bg-warn px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40 transition-theme"
              >
                Solicitar actualización de precio
              </button>
            )}
            {/* Sin botón "Volver a borrador": las ediciones en pendiente/listo
                no cambian el state. El trigger DB ya re-evalúa pendiente↔listo
                automáticamente al cambiar componentes/precios. */}
          </div>
        )}
      </div>

      {/* Modales in-app (reemplazan window.prompt / window.confirm) */}
      <NewRecipeModal
        open={newRecipeOpen}
        existingRecipes={recipes.map((r) => ({ id: r.id, name: recipeDisplayName(r) }))}
        onCancel={() => setNewRecipeOpen(false)}
        onConfirm={(name, sourceRecipeId) => {
          setNewRecipeOpen(false);
          runAction(async () => {
            const res = sourceRecipeId
              ? await replicateRecipe(sourceRecipeId, name)
              : await createRecipe(composite.id, name);
            if ('success' in res && res.recipeId) {
              setActiveRecipeId(res.recipeId);
            }
            return res;
          });
        }}
      />
      <ConfirmModal
        state={confirmModal}
        onClose={() => setConfirmModal(null)}
      />
      <RecipeUsageBlockedModal
        state={usageBlockedModal}
        onClose={() => setUsageBlockedModal(null)}
      />
      {/* Fase 2.D — modal "Avisar actualización" */}
      {notifyModalOpen && activeRecipe && (
        <ModalOverlay onClickOutside={() => setNotifyModalOpen(false)}>
          <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-md">
            <h3 className="text-sm font-semibold text-fg mb-1">Avisar actualización a Compras</h3>
            <p className="text-xs text-muted mb-3">
              Se notifican los cambios estructurales (marca, alta/baja de componentes) de esta composición. Compras verá los componentes afectados para recargar precios.
            </p>
            <label className="block text-[10px] font-medium uppercase tracking-wider text-faint mb-1">
              Motivo del cambio (opcional)
            </label>
            <textarea
              autoFocus
              value={notifyReason}
              onChange={(e) => setNotifyReason(e.target.value)}
              rows={3}
              placeholder="Ej: el pliego pide una marca específica…"
              className="w-full rounded border border-line-2 px-2 py-1.5 text-sm mb-3 focus:outline-none focus:ring-1 focus:ring-accent"
            />
            <div className="flex justify-end gap-2">
              <button
                onClick={() => setNotifyModalOpen(false)}
                className="text-xs text-muted hover:text-fg px-2 py-1.5"
              >
                Cancelar
              </button>
              <button
                onClick={() => {
                  const reason = notifyReason;
                  setNotifyModalOpen(false);
                  startTransition(async () => {
                    const res = await notifyCompositionUpdate(activeRecipe.id, reason || undefined);
                    if ('error' in res && res.error) {
                      setHeaderError(res.error);
                      return;
                    }
                    setHeaderError(null);
                    setToast(('message' in res && res.message) ? res.message : 'Cambios avisados a Compras.');
                    setTimeout(() => setToast(null), 4000);
                    router.refresh();
                  });
                }}
                disabled={pending}
                className="rounded bg-warn px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40"
              >
                Avisar
              </button>
            </div>
          </div>
        </ModalOverlay>
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────
// Modales reutilizables (reemplazo de window.prompt / window.confirm)
// ──────────────────────────────────────────────────────────────────────────

// Adaptador sobre el Modal base (<dialog>): conserva la API previa
// (onClickOutside) para no tocar los consumidores; el focus trap, aria-modal y
// el cierre con ESC los aporta el <dialog> nativo de Modal.
function ModalOverlay({
  children, onClickOutside,
}: { children: React.ReactNode; onClickOutside?: () => void }) {
  return <Modal onClose={onClickOutside}>{children}</Modal>;
}

function ConfirmModal({
  state, onClose,
}: {
  state: { title: string; message: string; confirmLabel: string; danger?: boolean; onConfirm: () => void } | null;
  onClose: () => void;
}) {
  if (!state) return null;
  return (
    <ModalOverlay onClickOutside={onClose}>
      <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-sm">
        <h3 className="text-sm font-semibold text-fg mb-2">{state.title}</h3>
        <p className="text-xs text-muted mb-4">{state.message}</p>
        <div className="flex justify-end gap-2">
          <button
            onClick={onClose}
            className="text-xs text-muted hover:text-fg px-2 py-1.5"
          >
            Cancelar
          </button>
          <button
            onClick={() => { state.onConfirm(); onClose(); }}
            autoFocus
            className={[
              'rounded px-3 py-1.5 text-xs font-medium text-white transition-theme',
              state.danger
                ? 'bg-neg hover:brightness-110'
                : 'bg-cta-bg border border-cta-border hover:brightness-110',
            ].join(' ')}
          >
            {state.confirmLabel}
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}

function NewRecipeModal({
  open, existingRecipes, onCancel, onConfirm,
}: {
  open: boolean;
  /** Recetas existentes del compuesto (para opción "replicar"). */
  existingRecipes: { id: string; name: string }[];
  onCancel: () => void;
  /** sourceRecipeId presente sólo si el usuario eligió "replicar". */
  onConfirm: (name: string, sourceRecipeId?: string) => void;
}) {
  const [name, setName] = useState('');
  const [mode, setMode] = useState<'empty' | 'replicate'>('empty');
  const [sourceId, setSourceId] = useState<string>('');

  const canReplicate = existingRecipes.length > 0;

  // Reset al abrir + autoselect modo según disponibilidad.
  useEffect(() => {
    if (open) {
      setName('');
      setMode('empty');
      setSourceId(existingRecipes[0]?.id ?? '');
    }
  }, [open, existingRecipes]);

  if (!open) return null;

  const canSubmit =
    name.trim().length > 0 &&
    (mode === 'empty' || (mode === 'replicate' && !!sourceId));

  function submit() {
    if (!canSubmit) return;
    if (mode === 'replicate') onConfirm(name.trim(), sourceId);
    else onConfirm(name.trim());
  }

  return (
    <ModalOverlay onClickOutside={onCancel}>
      <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-md">
        <h3 className="text-sm font-semibold text-fg mb-3">Nueva composición</h3>

        <label className="block text-[10px] font-medium uppercase tracking-wider text-faint mb-1">
          Nombre
        </label>
        <input
          autoFocus
          value={name}
          onChange={(e) => setName(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && canSubmit) submit();
            else if (e.key === 'Escape') onCancel();
          }}
          placeholder="Ej: Teclastar, Vision, Cambre…"
          className="w-full rounded border border-line-2 px-2 py-1.5 text-sm mb-4 focus:outline-none focus:ring-1 focus:ring-accent"
        />

        <div className="space-y-2 mb-4">
          <label className="flex items-start gap-2 cursor-pointer text-xs text-fg">
            <input
              type="radio"
              name="recipe-mode"
              checked={mode === 'empty'}
              onChange={() => setMode('empty')}
              className="mt-0.5"
            />
            <span>
              <span className="font-medium">Crear composición vacía</span>
              <span className="block text-[10px] text-faint">
                Sin componentes. Se agregan después manualmente.
              </span>
            </span>
          </label>

          <label
            className={[
              'flex items-start gap-2 text-xs',
              canReplicate ? 'cursor-pointer text-fg' : 'cursor-not-allowed text-faint',
            ].join(' ')}
            title={canReplicate ? undefined : 'No hay composiciones previas para replicar'}
          >
            <input
              type="radio"
              name="recipe-mode"
              checked={mode === 'replicate'}
              onChange={() => setMode('replicate')}
              disabled={!canReplicate}
              className="mt-0.5"
            />
            <span className="flex-1 min-w-0">
              <span className="font-medium">Replicar composición existente</span>
              <span className="block text-[10px] text-faint mb-1">
                Copia todos los componentes (cantidad, marca, observación) de la composición origen.
              </span>
              <select
                value={sourceId}
                onChange={(e) => setSourceId(e.target.value)}
                disabled={!canReplicate || mode !== 'replicate'}
                className="w-full rounded border border-line-2 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent disabled:bg-inset disabled:opacity-50"
              >
                {existingRecipes.map((r) => (
                  <option key={r.id} value={r.id}>{r.name}</option>
                ))}
                {existingRecipes.length === 0 && (
                  <option value="">— sin composiciones previas —</option>
                )}
              </select>
            </span>
          </label>
        </div>

        <div className="flex justify-end gap-2">
          <button
            onClick={onCancel}
            className="text-xs text-muted hover:text-fg px-2 py-1.5"
          >
            Cancelar
          </button>
          <button
            onClick={submit}
            disabled={!canSubmit}
            className="rounded bg-cta-bg border border-cta-border px-3 py-1.5 text-xs font-medium text-white hover:brightness-110 disabled:opacity-40"
          >
            {mode === 'replicate' ? 'Crear y replicar' : 'Crear'}
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}

// Fase 2.B — modal de bloqueo al intentar borrar una receta en uso.
// Sin opción de "borrar igual" (bloqueo duro). Cada fila de uso abre la
// revisión en tab nueva para que el usuario desvincule los items
// manualmente desde el cómputo.
//
// TODO Fase 2.D: cuando se persistan snapshots de receta en
// catalog_recipe_snapshots, las revisiones enviada_cliente / aceptada_cliente
// quedan blindadas (snapshot propio) y deberían excluirse de este uso.
function RecipeUsageBlockedModal({
  state, onClose,
}: {
  state: {
    recipeName: string;
    usage: Array<{
      projectId: string;
      projectName: string;
      revisionId: string;
      revisionLabel: string;
      revisionStatus: string;
      itemCount: number;
    }>;
  } | null;
  onClose: () => void;
}) {
  if (!state) return null;
  const totalItems = state.usage.reduce((acc, u) => acc + u.itemCount, 0);
  const revCount = state.usage.length;
  return (
    <ModalOverlay onClickOutside={onClose}>
      <div className="bg-surface-2 rounded-lg border border-line p-4 w-full max-w-lg">
        <h3 className="text-sm font-semibold text-fg mb-2">
          No se puede borrar esta composición
        </h3>
        <p className="text-xs text-muted mb-3">
          La composición <strong>{state.recipeName}</strong> está siendo usada en{' '}
          <strong>{totalItems}</strong> ítem{totalItems === 1 ? '' : 's'} de{' '}
          <strong>{revCount}</strong> revisión{revCount === 1 ? '' : 'es'}. Para
          borrarla, primero hay que desvincular esos ítems (cambiándolos a otra
          composición) o esperar a que las revisiones cierren.
        </p>
        <div className="mb-3">
          <p className="text-[10px] font-medium uppercase tracking-wider text-faint mb-1.5">
            ¿Dónde se usa?
          </p>
          <div className="max-h-56 overflow-y-auto border border-line rounded">
            {state.usage.map((u) => (
              <a
                key={u.revisionId}
                href={`/dashboard/oficina-tecnica/${u.projectId}/revisiones/${u.revisionId}`}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-between gap-2 px-3 py-2 border-b border-line last:border-0 hover:bg-row-hover text-xs"
              >
                <div className="min-w-0 flex-1">
                  <div className="text-fg truncate">{u.projectName}</div>
                  <div className="text-[10px] text-muted truncate">
                    {u.revisionLabel}
                    <span className="ml-1 text-faint">· {u.revisionStatus}</span>
                  </div>
                </div>
                <span className="shrink-0 text-[10px] text-muted">
                  {u.itemCount} ítem{u.itemCount === 1 ? '' : 's'}
                </span>
                <span className="shrink-0 text-[10px] text-faint">↗</span>
              </a>
            ))}
          </div>
        </div>
        <div className="flex justify-end">
          <button
            onClick={onClose}
            autoFocus
            className="rounded bg-cta-bg border border-cta-border px-3 py-1.5 text-xs font-medium text-white hover:brightness-110"
          >
            Cerrar
          </button>
        </div>
      </div>
    </ModalOverlay>
  );
}

// ──────────────────────────────────────────────────────────────────────────
// Fila editable de un componente
// ──────────────────────────────────────────────────────────────────────────

function ComponentRow({
  component,
  item,
  isManualItem,
  resolvedUnitPrice,
  missing,
  brands,
  pricesForItem,
  selectedSupplierPriceId,
  nestedRecipes,
  selectedRecipeId,
  structureFrozen,
  unitSym,
  catName,
  categories,
  families,
  units,
  onUpdate,
  onRemove,
  onDismissFailure,
  onItemSaved,
}: {
  component: ComponentRow & { __draftStatus?: 'saving' | 'failed'; __draftError?: string };
  item: ItemSlim | undefined;
  isManualItem: boolean;
  /** unit_price del componente resuelto server-side (ARS). El subtotal se
   * calcula en render = cantidad_local × resolvedUnitPrice, para que la
   * columna Subtotal escale instantáneamente al cambiar la cantidad sin
   * esperar el round-trip al server. */
  resolvedUnitPrice: number | null;
  missing: boolean;
  brands: string[];
  // Fase 2.F (B7) — precios existentes del componente (ordenados ≈ más barato
  // primero) + el precio elegido actual, para ofrecer selección.
  pricesForItem: SupplierPrice[];
  selectedSupplierPriceId: string | null;
  // Fase 2.G (B9) — recetas del compuesto anidado + la elegida (si es composite).
  nestedRecipes: { id: string; name: string; isDefault: boolean }[];
  selectedRecipeId: string | null;
  // Fase 2.H (B2) — variante de Compras: cantidad readonly + sin tachito.
  structureFrozen: boolean;
  unitSym: Record<string, string>;
  catName: Record<string, string>;
  categories: Category[];
  families: Family[];
  units: Unit[];
  onUpdate: (patch: {
    quantity?: number;
    brand_locked?: boolean;
    brand_text?: string | null;
    notes?: string | null;
  }) => void;
  onRemove: () => void;
  onDismissFailure: () => void;
  onItemSaved: () => void;
}) {
  const [quantity, setQuantity] = useState(String(component.quantity));
  const [brandText, setBrandText] = useState(component.brand_text ?? '');
  const [notes, setNotes]         = useState(component.notes ?? '');
  const [, startSelPrice]         = useTransition();

  // Fase 2.F (B7) — precios ofrecidos para elegir (filtrados a la marca si OT la
  // fijó). El primero (más barato) es el default.
  const lockedBrandNorm = component.brand_locked && component.brand_text
    ? component.brand_text.trim().toLowerCase() : null;
  const offeredPrices = lockedBrandNorm
    ? pricesForItem.filter((p) => (p.brand ?? '').trim().toLowerCase() === lockedBrandNorm)
    : pricesForItem;
  const perBaseArs = (p: SupplierPrice) => {
    const net = p.net_price ?? (p.unit_price * (1 - (p.discount_pct || 0) / 100));
    return net / (p.pack_quantity && p.pack_quantity > 0 ? p.pack_quantity : 1);
  };
  // Fase 2.H (B10) — marca del más barato, para mostrarla junto a "default".
  const cheapestOffered = offeredPrices.length > 0
    ? offeredPrices.reduce((a, b) => (perBaseArs(a) <= perBaseArs(b) ? a : b))
    : null;
  const cheapestBrand = cheapestOffered?.brand?.trim() || null;

  useEffect(() => { setQuantity(String(component.quantity)); }, [component.quantity]);
  useEffect(() => { setBrandText(component.brand_text ?? ''); }, [component.brand_text]);
  useEffect(() => { setNotes(component.notes ?? ''); }, [component.notes]);

  const isComposite = item?.kind === 'composite';
  const isSaving = component.__draftStatus === 'saving';
  const isFailed = component.__draftStatus === 'failed';
  // Replicamos visual del cómputo OT (RevisionWorkspace):
  //   saving → opacity 60%; failed → tinte rojo. Sin disabled en inputs
  //   para permitir edición continua.
  const rowCls = isFailed
    ? 'border-b border-neg bg-neg-soft last:border-0'
    : isSaving
    ? 'border-b border-line last:border-0 opacity-60'
    : 'border-b border-line last:border-0 hover:bg-surface-2';

  return (
    <tr className={rowCls}>
      {/* Componente */}
      <td className="py-2 pl-2 pr-2">
        <div className="flex items-center gap-2 min-w-0">
          {isComposite && (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 className="w-3.5 h-3.5 shrink-0 text-blue-600">
              <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
              <path d="M4 12l8 4l8 -4" />
              <path d="M4 16l8 4l8 -4" />
            </svg>
          )}
          <div className="min-w-0">
            <div className="text-fg truncate flex items-center gap-1.5">
              <span className="truncate">{item?.designation ?? '— ítem desconocido —'}</span>
              {item && isManualItem && (
                <InlineManualItemEditor
                  itemId={item.id}
                  itemDesignation={item.designation}
                  itemCategoryId={item.category_id}
                  itemFamilyId={item.family_id}
                  itemUnitId={item.unit_id}
                  categories={categories}
                  families={families}
                  units={units}
                  onSaved={onItemSaved}
                />
              )}
            </div>
            <div className="text-[10px] text-faint">
              [{item ? (catName[item.category_id] ?? '—') : '—'}]
              {item?.unit_id && ` · u. base ${unitSym[item.unit_id] ?? '—'}`}
              {isManualItem && <span className="ml-1 text-blue-600">· manual</span>}
            </div>
            {isFailed && component.__draftError && (
              <div className="text-[10px] text-neg mt-0.5">
                ✕ {component.__draftError}
              </div>
            )}
          </div>
        </div>
      </td>

      {/* Cantidad — readonly en variantes de Compras (estructura congelada). */}
      <td className="py-2 px-2 text-right">
        {structureFrozen ? (
          <span className="inline-block w-16 px-1.5 py-1 text-xs text-right text-muted tabular-nums" data-testid="component-quantity-frozen">
            {component.quantity}
          </span>
        ) : (
          <input
            type="text"
            inputMode="decimal"
            value={quantity}
            onChange={(e) => setQuantity(e.target.value)}
            onKeyDown={(e) => {
              // Enter confirma igual que el blur (dispara el mismo commit).
              if (e.key === 'Enter') {
                e.preventDefault();
                e.currentTarget.blur();
              }
            }}
            onBlur={() => {
              const n = parseFloat(quantity.replace(',', '.'));
              if (!Number.isFinite(n) || n <= 0) {
                setQuantity(String(component.quantity));
                return;
              }
              if (n !== component.quantity) onUpdate({ quantity: n });
            }}
            data-testid="component-quantity-input"
            className="w-16 rounded border border-line-2 px-1.5 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-accent"
          />
        )}
      </td>

      {/* Marca — input editable (simple) / selector de receta (compuesto anidado) */}
      <td className="py-2 px-2">
        {isComposite ? (
          // Fase 2.G (B9) — elegir qué receta del anidado usa este componente.
          // Un solo nivel: sólo la receta del componente directo. Default = la
          // receta default del compuesto anidado.
          nestedRecipes.length > 1 ? (
            <select
              value={selectedRecipeId ?? ''}
              onChange={(e) => {
                const v = e.target.value || null;
                startSelPrice(async () => { await selectComponentRecipe(component.id, v); onItemSaved(); });
              }}
              title="Elegí qué receta del compuesto anidado usar (default = la receta default)"
              data-testid="component-recipe-select"
              className="w-full rounded border border-line-2 px-1 py-1 text-[11px] focus:outline-none focus:ring-1 focus:ring-accent"
            >
              <option value="">
                Default{(() => { const d = nestedRecipes.find((r) => r.isDefault); return d ? ` · ${d.name}` : ''; })()}
              </option>
              {nestedRecipes.map((r) => (
                <option key={r.id} value={r.id}>{r.name}{r.isDefault ? ' (default)' : ''}</option>
              ))}
            </select>
          ) : (
            <span className="text-[10px] text-faint">— receta única —</span>
          )
        ) : (
          <div className="space-y-1">
            <div className="flex items-center gap-2">
              <input
                type="text"
                list={brands.length > 0 ? `brands-${component.id}` : undefined}
                value={brandText}
                onChange={(e) => setBrandText(e.target.value)}
                onBlur={() => {
                  if (brandText !== (component.brand_text ?? '')) {
                    onUpdate({ brand_text: brandText.trim() || null });
                  }
                  if (!brandText.trim() && component.brand_locked) {
                    onUpdate({ brand_locked: false });
                  }
                }}
                placeholder="Tipear marca (opcional)"
                className="flex-1 min-w-0 rounded border border-line-2 px-1.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
              />
              {brands.length > 0 && (
                <datalist id={`brands-${component.id}`}>
                  {brands.map((b) => <option key={b} value={b} />)}
                </datalist>
              )}
              <label
                className={[
                  'flex items-center gap-1 text-[10px] shrink-0 select-none',
                  !brandText.trim() ? 'text-faint' : 'text-muted cursor-pointer',
                ].join(' ')}
                title={!brandText.trim()
                  ? 'Tipeá una marca antes de poder fijarla'
                  : 'Si se fija, Compras A debe respetarla; si no, es sugerencia'}
              >
                <input
                  type="checkbox"
                  checked={component.brand_locked}
                  onChange={(e) => onUpdate({ brand_locked: e.target.checked })}
                  disabled={!brandText.trim()}
                  className="shrink-0"
                />
                Fijar
              </label>
            </div>
            {/* Fase 2.F (B7) — elegir entre los precios/marcas que YA existen para
                el componente (default = más barato). Si no hay, queda la marca libre. */}
            {offeredPrices.length > 0 && (
              <select
                value={selectedSupplierPriceId ?? ''}
                onChange={(e) => {
                  const v = e.target.value || null;
                  startSelPrice(async () => { await selectComponentPrice(component.id, v); onItemSaved(); });
                }}
                title="Elegí qué precio/marca usa este componente (default = más barato)"
                data-testid="component-price-select"
                className="w-full rounded border border-line-2 px-1 py-1 text-[11px] focus:outline-none focus:ring-1 focus:ring-accent"
              >
                <option value="">Más barato (default) · {cheapestBrand ?? 'sin marca'}</option>
                {offeredPrices.map((p) => (
                  <option key={p.id} value={p.id}>{(p.brand || '—')} · {fmtArs(perBaseArs(p))}</option>
                ))}
              </select>
            )}
          </div>
        )}
      </td>

      {/* Observación */}
      <td className="py-2 px-2">
        <input
          type="text"
          value={notes}
          onChange={(e) => setNotes(e.target.value)}
          onBlur={() => {
            const v = notes.trim();
            const prev = component.notes ?? '';
            if (v !== prev) onUpdate({ notes: v || null });
          }}
          placeholder="Notas para Compras (opcional)"
          className="w-full rounded border border-line-2 px-1.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
        />
      </td>

      {/* Subtotal = cantidad_local × unit_price. Vivo: refleja la cantidad
          que el usuario está tipeando antes de que blur dispare onUpdate.
          B4 — además del subtotal (peso visual principal), mostramos el
          precio unitario en una línea tenue debajo para evitar confusión. */}
      <td className="py-2 px-2 text-right" data-testid="component-subtotal">
        {missing || resolvedUnitPrice == null ? (
          <span className="text-warn text-[11px]">Sin precio</span>
        ) : (() => {
            const parsed = parseFloat(quantity.replace(',', '.'));
            const liveQty = Number.isFinite(parsed) && parsed > 0
              ? parsed
              : component.quantity;
            return (
              <div className="leading-tight">
                <span className="text-fg font-mono text-xs">
                  {fmtArs(resolvedUnitPrice * liveQty)}
                </span>
                <div
                  className="text-[10px] text-faint font-mono"
                  data-testid="component-unit-price"
                >
                  {liveQty.toLocaleString('es-AR', { maximumFractionDigits: 2 })} × {fmtArs(resolvedUnitPrice)}
                </div>
              </div>
            );
          })()}
      </td>

      {/* Acciones — sin tachito en variantes de Compras (estructura congelada). */}
      <td className="py-2 px-2">
        {isFailed ? (
          <button
            type="button"
            onClick={onDismissFailure}
            className="text-neg hover:text-neg text-[10px] font-medium"
            title="Descartar error"
          >
            ✕
          </button>
        ) : structureFrozen ? null : (
          <button
            type="button"
            onClick={onRemove}
            className="text-faint hover:text-neg"
            title="Eliminar componente"
          >
            <TrashIcon className="w-3.5 h-3.5" />
          </button>
        )}
      </td>
    </tr>
  );
}

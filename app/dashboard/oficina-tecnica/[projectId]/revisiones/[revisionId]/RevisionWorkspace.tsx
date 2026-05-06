'use client';

import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import type { RevisionStatus } from '@/types';
import { REVISION_LOCKED_STATUSES, REV_STATUS_LABEL, REV_STATUS_STYLE, type ComputeSection } from '@/lib/constants';
import NewLevelForm from './NewLevelForm';
import NewTypologyForm from './NewTypologyForm';
import TypologyComputeBlock from './TypologyComputeBlock';
import EditLevelInline from './EditLevelInline';
import EditTypologyInline from './EditTypologyInline';
import RevisionFlowControls from './RevisionFlowControls';
import type {
  ManualItemRow,
  CatalogData,
  NewItemFields,
  EditItemPatch,
} from './SubcategoryComputeSection';
import { createBudgetItem, updateBudgetItem, deleteBudgetItem } from './actions';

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
}: Props) {
  // null = sin selección explícita; la derivación usa el primer elemento disponible
  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null);
  const [selectedTypologyId, setSelectedTypologyId] = useState<string | null>(null);
  const [navCollapsed, setNavCollapsed] = useState(false);
  const [gadgetOpen, setGadgetOpen] = useState(true);
  const [showSummary, setShowSummary] = useState(false);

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

    return {
      revisionTotal, totalMatl, totalLabor,
      levelTotal, typologyBase, typologyTimesN, typBaseMatl, typBaseLabor,
      revMissingCount, typMissingCount,
      levelSummary, sectionSummary,
    };
  }, [itemsState, levels, sectionsState, displayLevel, displayTypology]);

  const {
    revisionTotal, totalMatl, totalLabor,
    levelTotal, typologyBase, typologyTimesN, typBaseMatl, typBaseLabor,
    revMissingCount, typMissingCount,
    levelSummary, sectionSummary,
  } = totals;

  function handleSelectLevel(level: LevelRow) {
    setSelectedLevelId(level.id);
    setSelectedTypologyId(null); // auto-selecciona la primera tipología del nivel
  }

  function handleSelectTypology(typ: TypologyRow) {
    setSelectedTypologyId(typ.id);
  }

  return (
    <div className="h-screen flex flex-col overflow-hidden bg-gray-100">

      {/* ── Header ────────────────────────────────────────────────────────── */}
      <header className="h-12 shrink-0 flex items-center gap-3 px-4 bg-white border-b border-gray-200 min-w-0">
        <Link
          href={`/dashboard/oficina-tecnica/${projectId}`}
          className="shrink-0 text-sm text-gray-400 hover:text-gray-700 transition-colors"
          title={`Volver a ${project.name}`}
        >
          ←
        </Link>

        <span className="text-sm font-medium text-gray-700 truncate min-w-0">
          {project.name}
        </span>

        <span className="shrink-0 text-gray-300 text-sm">·</span>

        <span className="shrink-0 text-sm font-mono font-semibold text-gray-900">
          {fmtRev(revision.revision_number)}
        </span>

        {revision.name && (
          <span className="text-sm text-gray-400 truncate min-w-0 hidden md:block">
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
            onClick={() => setShowSummary(true)}
            className="text-xs text-gray-500 hover:text-gray-700 px-2.5 py-1 rounded hover:bg-gray-100 transition-colors"
          >
            Resumen
          </button>
          <button
            type="button"
            onClick={() => setGadgetOpen((p) => !p)}
            className="text-xs text-gray-400 hover:text-gray-700 px-2.5 py-1 rounded hover:bg-gray-100 transition-colors"
            title={gadgetOpen ? 'Ocultar gadget' : 'Mostrar gadget de tipología'}
          >
            {gadgetOpen ? '⊙' : '○'}
          </button>
          <button
            type="button"
            onClick={() => setNavCollapsed((p) => !p)}
            className="text-xs text-gray-400 hover:text-gray-700 px-2.5 py-1 rounded hover:bg-gray-100 transition-colors"
            title={navCollapsed ? 'Expandir paneles laterales' : 'Contraer paneles laterales'}
          >
            {navCollapsed ? '›› Paneles' : '‹‹ Contraer'}
          </button>
        </div>
      </header>

      {/* ── Cuerpo: 3 paneles ─────────────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">

        {/* ── Panel izquierdo: Niveles ──────────────────────────────────── */}
        {!navCollapsed && (
          <aside className="w-56 shrink-0 flex flex-col bg-white border-r border-gray-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">
                Niveles
              </p>
            </div>

            <ul className="flex-1 overflow-y-auto py-1">
              {levels.length === 0 ? (
                <li className="px-4 py-4 text-xs text-gray-400">Sin niveles.</li>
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

            <div className="border-t border-gray-100 px-3 py-3 shrink-0">
              <NewLevelForm projectId={projectId} revisionId={revisionId} />
            </div>
          </aside>
        )}

        {/* ── Panel central: Tipologías ─────────────────────────────────── */}
        {!navCollapsed && (
          <aside className="w-52 shrink-0 flex flex-col bg-white border-r border-gray-200 overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400">
                Tipologías
              </p>
              {displayLevel ? (
                <p className="text-xs text-gray-600 mt-0.5 truncate">{displayLevel.name}</p>
              ) : (
                <p className="text-xs text-gray-300 mt-0.5">—</p>
              )}
            </div>

            <ul className="flex-1 overflow-y-auto py-1">
              {!displayLevel ? (
                <li className="px-4 py-4 text-xs text-gray-400">Seleccioná un nivel.</li>
              ) : displayTypologies.length === 0 ? (
                <li className="px-4 py-4 text-xs text-gray-400">Sin tipologías.</li>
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
              <div className="border-t border-gray-100 px-3 py-3 shrink-0">
                <NewTypologyForm
                  projectId={projectId}
                  revisionId={revisionId}
                  levelId={displayLevel.id}
                />
              </div>
            )}
          </aside>
        )}

        {/* ── Panel principal: Cómputo ──────────────────────────────────── */}
        <main className="flex-1 overflow-y-auto bg-gray-50">
          <div className="px-6 pt-5">
            {revision.replaces_revision_id && (
              <div className="mb-3 rounded-md border border-amber-200 bg-amber-50 px-3 py-2 text-xs text-amber-700">
                Esta es una <strong>revisión de reemplazo</strong>
                {revision.replaces_revision_number != null && (
                  <> de <span className="font-mono">{fmtRev(revision.replaces_revision_number)}</span></>
                )}
                {revision.replacement_reason && <> — {revision.replacement_reason}</>}
              </div>
            )}

            <RevisionFlowControls
              projectId={projectId}
              revisionId={revisionId}
              status={revision.status}
            />
          </div>
          {!displayTypology ? (
            <div className="flex h-[40vh] items-center justify-center">
              <p className="text-sm text-gray-400">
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
                <span className="text-gray-500">{project.name}</span>
                <span className="text-gray-300">›</span>
                <span className="font-mono font-semibold text-gray-700">
                  {fmtRev(revision.revision_number)}
                </span>
                <span className="text-gray-300">›</span>
                <span className="text-gray-600">{displayLevel?.name}</span>
                <span className="text-gray-300 text-[10px]">{fmtMult(displayLevel?.multiplier ?? 1)}</span>
                <span className="text-gray-300">›</span>
                <span className="font-medium text-gray-800">{displayTypology.name}</span>
                <span className="text-gray-300 text-[10px]">{fmtMult(displayTypology.multiplier)}</span>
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
                catalogData={catalogData}
                computeSections={sectionsState}
                sectionsOrigin={sectionsOrigin}
                onItemCreate={onItemCreate}
                onItemEdit={onItemEdit}
                onItemDelete={onItemDelete}
                onItemRetryCreate={onItemRetryCreate}
                onItemDiscardDraft={onItemDiscardDraft}
                onItemDismissError={onItemDismissError}
                onVariosChanged={onVariosChanged}
              />
            </div>
          )}
        </main>

        {/* ── Gadget lateral: tipología activa ─────────────────────────── */}
        {gadgetOpen && displayTypology && (
          <aside className="w-48 shrink-0 flex flex-col bg-white border-l border-gray-200 overflow-y-auto">
            <div className="px-3 py-2.5 border-b border-gray-100 shrink-0">
              <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-0.5">
                Tipología activa
              </p>
              <p className="text-xs font-medium text-gray-800 truncate">{displayTypology.name}</p>
              <p className="text-[10px] text-gray-500">
                {displayLevel?.name} {fmtMult(displayLevel?.multiplier ?? 1)}
              </p>
            </div>
            <div className="px-3 py-2.5 space-y-3 text-xs flex-1">
              <div>
                <p className="text-[10px] text-gray-400 mb-0.5">Tip. base</p>
                <p className="font-semibold text-gray-900">{fmtCurrency(typologyBase)}</p>
                <p className="text-[10px] text-gray-500 mt-0.5">Mat: {fmtCurrency(typBaseMatl)}</p>
                <p className="text-[10px] text-gray-500">MdO: {fmtCurrency(typBaseLabor)}</p>
              </div>
              <div className="border-t border-gray-100 pt-2.5">
                <p className="text-[10px] text-gray-400 mb-0.5">
                  Tip. {fmtMult(displayTypology.multiplier)}
                </p>
                <p className="font-semibold text-gray-900">{fmtCurrency(typologyTimesN)}</p>
              </div>
              <div className="border-t border-gray-100 pt-2.5">
                <p className="text-[10px] text-gray-400 mb-0.5">Nivel aplicado</p>
                <p className="font-semibold text-gray-900">{fmtCurrency(levelTotal)}</p>
              </div>
              <div className="border-t border-gray-100 pt-2.5">
                <p className="text-[10px] text-gray-400 mb-0.5">Total revisión</p>
                <p className="text-sm font-bold text-gray-900">{fmtCurrency(revisionTotal)}</p>
              </div>
              {typMissingCount > 0 && (
                <div className="border-t border-amber-100 pt-2.5">
                  <p className="text-[10px] font-medium text-amber-600">
                    ⚠ {typMissingCount} ítem{typMissingCount !== 1 ? 's' : ''} sin precio
                  </p>
                </div>
              )}
            </div>
          </aside>
        )}

      </div>

      {/* ── Resumen de revisión (overlay) ─────────────────────────────────── */}
      {showSummary && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-black/40"
          onClick={() => setShowSummary(false)}
        >
          <div
            className="w-full max-w-2xl max-h-[80vh] overflow-y-auto bg-white rounded-lg shadow-xl mx-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between px-5 py-3 border-b border-gray-100">
              <p className="text-sm font-semibold text-gray-800">
                Resumen — {fmtRev(revision.revision_number)}
                {revision.name && <span className="font-normal text-gray-500 ml-1.5">{revision.name}</span>}
              </p>
              <button
                type="button"
                onClick={() => setShowSummary(false)}
                className="text-gray-400 hover:text-gray-700 text-sm transition-colors px-2"
              >
                ✕
              </button>
            </div>
            <div className="px-5 py-4 space-y-5 text-xs">
              {/* Totales globales */}
              <div className="grid grid-cols-3 gap-3">
                <div className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                  <p className="text-[10px] text-gray-400">Total cómputo</p>
                  <p className="text-base font-bold text-gray-900">{fmtCurrency(revisionTotal)}</p>
                </div>
                <div className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                  <p className="text-[10px] text-gray-400">Materiales</p>
                  <p className="text-sm font-semibold text-gray-800">{fmtCurrency(totalMatl)}</p>
                  <p className="text-[10px] text-gray-500">{pctStr(totalMatl, revisionTotal)}</p>
                </div>
                <div className="rounded-md border border-gray-100 bg-gray-50 px-3 py-2">
                  <p className="text-[10px] text-gray-400">Mano de Obra</p>
                  <p className="text-sm font-semibold text-gray-800">{fmtCurrency(totalLabor)}</p>
                  <p className="text-[10px] text-gray-500">{pctStr(totalLabor, revisionTotal)}</p>
                </div>
              </div>

              {/* Niveles */}
              <div>
                <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-1.5">
                  Niveles
                </p>
                <table className="w-full">
                  <thead>
                    <tr className="bg-gray-50 text-gray-500">
                      <th className="px-3 py-1.5 text-left font-medium">Nivel</th>
                      <th className="px-3 py-1.5 text-center font-medium">Mult</th>
                      <th className="px-3 py-1.5 text-right font-medium">Total</th>
                      <th className="px-3 py-1.5 text-right font-medium">Mat.</th>
                      <th className="px-3 py-1.5 text-right font-medium">MdO</th>
                    </tr>
                  </thead>
                  <tbody>
                    {levelSummary.map(({ lvl, mat, lab, total }) => (
                      <tr key={lvl.id} className="border-t border-gray-100">
                        <td className="px-3 py-1.5 text-gray-800">{lvl.name}</td>
                        <td className="px-3 py-1.5 text-center text-gray-500">
                          {fmtMult(lvl.multiplier)}
                        </td>
                        <td className="px-3 py-1.5 text-right font-medium text-gray-900">
                          {fmtCurrency(total)}
                        </td>
                        <td className="px-3 py-1.5 text-right text-gray-600">
                          {fmtCurrency(mat)}
                        </td>
                        <td className="px-3 py-1.5 text-right text-gray-600">
                          {fmtCurrency(lab)}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>

              {/* Secciones */}
              {computeSections.length > 0 && (
                <div>
                  <p className="text-[10px] font-semibold uppercase tracking-widest text-gray-400 mb-1.5">
                    Secciones de cómputo
                  </p>
                  <table className="w-full">
                    <thead>
                      <tr className="bg-gray-50 text-gray-500">
                        <th className="px-3 py-1.5 text-left font-medium">Sección</th>
                        <th className="px-3 py-1.5 text-center font-medium">Tipo</th>
                        <th className="px-3 py-1.5 text-right font-medium">Total</th>
                        <th className="px-3 py-1.5 text-right font-medium">Sin precio</th>
                      </tr>
                    </thead>
                    <tbody>
                      {sectionSummary.map(({ sec, tot, missing }) => (
                        <tr key={sec.key} className="border-t border-gray-100">
                          <td className="px-3 py-1.5 text-gray-800">{sec.label}</td>
                          <td className="px-3 py-1.5 text-center text-gray-500">
                            {sec.costType === 'material' ? 'Mat' : 'MdO'}
                          </td>
                          <td className="px-3 py-1.5 text-right font-medium text-gray-900">
                            {fmtCurrency(tot)}
                          </td>
                          <td
                            className={`px-3 py-1.5 text-right ${
                              missing > 0 ? 'text-amber-600 font-medium' : 'text-gray-400'
                            }`}
                          >
                            {missing > 0 ? `⚠ ${missing}` : '—'}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}

              {revMissingCount > 0 && (
                <div className="rounded-md border border-amber-100 bg-amber-50 px-3 py-2">
                  <p className="text-amber-700 font-medium">
                    ⚠ {revMissingCount} ítem{revMissingCount !== 1 ? 's' : ''} sin precio en toda la revisión
                  </p>
                </div>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

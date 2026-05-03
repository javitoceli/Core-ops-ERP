'use client';

import { useState } from 'react';
import Link from 'next/link';
import type { RevisionStatus } from '@/types';
import { REVISION_LOCKED_STATUSES, REV_STATUS_LABEL, REV_STATUS_STYLE, type ComputeSection } from '@/lib/constants';
import NewLevelForm from './NewLevelForm';
import NewTypologyForm from './NewTypologyForm';
import TypologyComputeBlock from './TypologyComputeBlock';
import EditLevelInline from './EditLevelInline';
import EditTypologyInline from './EditTypologyInline';
import RevisionFlowControls from './RevisionFlowControls';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';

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

  // ── Selecciones derivadas (auto-selecciona el primero si no hay selección) ──
  const displayLevelId = selectedLevelId ?? levels[0]?.id ?? null;
  const displayLevel = levels.find((l) => l.id === displayLevelId) ?? null;
  const displayTypologies = displayLevel?.budget_typologies ?? [];
  const displayTypologyId = selectedTypologyId ?? displayTypologies[0]?.id ?? null;
  const displayTypology = displayTypologies.find((t) => t.id === displayTypologyId) ?? null;

  const revLocked = REVISION_LOCKED_STATUSES.includes(revision.status);

  // Mapa subcategory_key → costType (derivado dinámicamente de computeSections)
  const subCostType: Record<string, string> = {};
  for (const sec of computeSections) subCostType[sec.key] = sec.costType;

  // ── Totales calculados ────────────────────────────────────────────────────
  // Mapa typologyId → multiplicadores para evitar búsqueda O(n²)
  const typMults: Record<string, { typ: number; lvl: number }> = {};
  for (const level of levels) {
    const lvl = parseFloat(String(level.multiplier));
    for (const typ of level.budget_typologies) {
      typMults[typ.id] = { typ: parseFloat(String(typ.multiplier)), lvl };
    }
  }

  function itemApplied(item: ManualItemRow): number {
    const m = typMults[item.typology_id];
    if (!m || item.unit_price == null) return 0;
    return item.quantity_base * m.typ * m.lvl * item.unit_price;
  }

  // Total cómputo (= revisión completa, todos los niveles)
  const revisionTotal = items.reduce((s, i) => s + itemApplied(i), 0);

  // Nivel aplicado: sum(typ_base × typ_mult) × lvl_mult para el nivel activo
  const levelTypIds = new Set(displayLevel?.budget_typologies.map((t) => t.id) ?? []);
  const levelTotal = items
    .filter((i) => levelTypIds.has(i.typology_id))
    .reduce((s, i) => s + itemApplied(i), 0);

  // Tipología base: sum(qty_base × unit_price) sin multiplicadores
  const typologyBase = displayTypology
    ? items
        .filter((i) => i.typology_id === displayTypology.id)
        .reduce((s, i) => s + i.quantity_base * (i.unit_price ?? 0), 0)
    : 0;

  // Tipología ×N: base × multiplicador_tipología
  const typologyTimesN = displayTypology
    ? typologyBase * parseFloat(String(displayTypology.multiplier))
    : 0;

  // ── Splits Materiales / Mano de Obra ────────────────────────────────────────
  const isMat = (key: string | null) => !!key && subCostType[key] === 'material';
  const isLabor = (key: string | null) => !!key && subCostType[key] === 'labor';

  const typBaseMatl = displayTypology
    ? items.filter((i) => i.typology_id === displayTypology.id && isMat(i.subcategory_key))
        .reduce((s, i) => s + i.quantity_base * (i.unit_price ?? 0), 0)
    : 0;
  const typBaseLabor = displayTypology
    ? items.filter((i) => i.typology_id === displayTypology.id && isLabor(i.subcategory_key))
        .reduce((s, i) => s + i.quantity_base * (i.unit_price ?? 0), 0)
    : 0;

  const lvlAppliedMatl = items
    .filter((i) => levelTypIds.has(i.typology_id) && isMat(i.subcategory_key))
    .reduce((s, i) => s + itemApplied(i), 0);
  const lvlAppliedLabor = items
    .filter((i) => levelTypIds.has(i.typology_id) && isLabor(i.subcategory_key))
    .reduce((s, i) => s + itemApplied(i), 0);

  const totalMatl = items
    .filter((i) => isMat(i.subcategory_key))
    .reduce((s, i) => s + itemApplied(i), 0);
  const totalLabor = items
    .filter((i) => isLabor(i.subcategory_key))
    .reduce((s, i) => s + itemApplied(i), 0);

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

        <button
          type="button"
          onClick={() => setNavCollapsed((p) => !p)}
          className="ml-auto shrink-0 text-xs text-gray-400 hover:text-gray-700 px-2.5 py-1 rounded hover:bg-gray-100 transition-colors"
          title={navCollapsed ? 'Expandir paneles laterales' : 'Contraer paneles laterales'}
        >
          {navCollapsed ? '›› Paneles' : '‹‹ Contraer'}
        </button>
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

              {/* Barra de totales */}
              <div className="mb-5 flex flex-wrap items-center gap-x-6 gap-y-2 rounded-lg border border-gray-200 bg-white px-4 py-2.5 text-xs">
                <div className="flex items-baseline gap-1.5">
                  <span className="text-gray-400">Tip. base</span>
                  <span className="font-semibold text-gray-700">{fmtCurrency(typologyBase)}</span>
                </div>
                <span className="text-gray-200">|</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-gray-400">
                    Tip. ×{parseFloat(String(displayTypology?.multiplier ?? 1))}
                  </span>
                  <span className="font-semibold text-gray-900">{fmtCurrency(typologyTimesN)}</span>
                </div>
                <span className="text-gray-200">|</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-gray-400">Nivel aplicado</span>
                  <span className="font-semibold text-gray-700">{fmtCurrency(levelTotal)}</span>
                </div>
                <span className="text-gray-200">|</span>
                <div className="flex items-baseline gap-1.5">
                  <span className="text-gray-400">Total cómputo</span>
                  <span className="font-semibold text-gray-700">{fmtCurrency(revisionTotal)}</span>
                </div>
              </div>

              {/* Segunda barra: desglose Materiales / Mano de Obra */}
              <div className="mb-5 overflow-hidden rounded-lg border border-gray-200 bg-white text-xs">
                <div className="grid grid-cols-4 border-b border-gray-100 bg-gray-50">
                  <div className="px-3 py-1.5" />
                  <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Tip. base</div>
                  <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Nivel aplicado</div>
                  <div className="px-3 py-1.5 text-[10px] font-semibold uppercase tracking-wider text-gray-400">Total cómputo</div>
                </div>
                <div className="grid grid-cols-4 border-b border-gray-100">
                  <div className="px-3 py-2 text-gray-500">Materiales</div>
                  <div className="px-3 py-2 text-gray-800">
                    {fmtCurrency(typBaseMatl)}
                    <span className="ml-1.5 text-[10px] text-gray-400">{pctStr(typBaseMatl, typologyBase)}</span>
                  </div>
                  <div className="px-3 py-2 text-gray-800">
                    {fmtCurrency(lvlAppliedMatl)}
                    <span className="ml-1.5 text-[10px] text-gray-400">{pctStr(lvlAppliedMatl, levelTotal)}</span>
                  </div>
                  <div className="px-3 py-2 text-gray-800">
                    {fmtCurrency(totalMatl)}
                    <span className="ml-1.5 text-[10px] text-gray-400">{pctStr(totalMatl, revisionTotal)}</span>
                  </div>
                </div>
                <div className="grid grid-cols-4">
                  <div className="px-3 py-2 text-gray-500">Mano de Obra</div>
                  <div className="px-3 py-2 text-gray-800">
                    {fmtCurrency(typBaseLabor)}
                    <span className="ml-1.5 text-[10px] text-gray-400">{pctStr(typBaseLabor, typologyBase)}</span>
                  </div>
                  <div className="px-3 py-2 text-gray-800">
                    {fmtCurrency(lvlAppliedLabor)}
                    <span className="ml-1.5 text-[10px] text-gray-400">{pctStr(lvlAppliedLabor, levelTotal)}</span>
                  </div>
                  <div className="px-3 py-2 text-gray-800">
                    {fmtCurrency(totalLabor)}
                    <span className="ml-1.5 text-[10px] text-gray-400">{pctStr(totalLabor, revisionTotal)}</span>
                  </div>
                </div>
              </div>

              <TypologyComputeBlock
                key={displayTypologyId ?? 'none'}
                projectId={projectId}
                revisionId={revisionId}
                typologyId={displayTypology.id}
                levelMultiplier={parseFloat(String(displayLevel?.multiplier ?? 1))}
                typologyMultiplier={parseFloat(String(displayTypology.multiplier))}
                items={items.filter((i) => i.typology_id === displayTypology.id)}
                locked={revLocked}
                catalogData={catalogData}
                computeSections={computeSections}
                sectionsOrigin={sectionsOrigin}
              />
            </div>
          )}
        </main>

      </div>
    </div>
  );
}

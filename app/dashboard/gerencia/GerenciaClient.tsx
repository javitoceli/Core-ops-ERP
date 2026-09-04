'use client';

import { useMemo, useState, useEffect, useCallback } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import { createDebouncer } from '@/lib/realtimeFallback';
import ProjectDashboard from './ProjectDashboard';
import ComprasBApprovalDashboard from './ComprasBApprovalDashboard';
import { getCaseData } from '@/app/dashboard/compras-b/actions';
import type {
  ProjectRow, RevisionRow, LevelRow, TypologyRow,
  ItemRow, SectionRow, CategoryRow,
} from './types';
import type {
  CaseRow as PurchaseCaseRow, CaseLineRow, QuoteOptionRow, SelectionRow,
  ApprovedItemRow, ApprovalRow, ApprovalLineRow, SupplierLite, SegmentRow,
} from '@/app/dashboard/compras-b/types';
import type { UsdRateInfo } from '@/lib/usd-rate';

// ── Áreas de la columna izquierda ────────────────────────────────────────────

type AreaId = 'inicio' | 'ot_privada' | 'ot_publica' | 'compras_b' | 'obras' | 'archivo';

const AREAS: { id: AreaId; label: string; helper: string }[] = [
  { id: 'inicio',     label: 'Inicio',                  helper: 'Todos los proyectos' },
  { id: 'ot_privada', label: 'Oficina Técnica Privada', helper: 'Obras privadas' },
  { id: 'ot_publica', label: 'Oficina Técnica Pública', helper: 'Licitaciones / públicas' },
  { id: 'compras_b',  label: 'Compras B',               helper: 'Aprobación de estrategia' },
  { id: 'obras',      label: 'Obras',                   helper: 'En ejecución' },
  { id: 'archivo',    label: 'Archivo',                 helper: 'Cerradas / canceladas' },
];

const AREA_LABEL: Record<AreaId, string> = AREAS.reduce(
  (acc, a) => ({ ...acc, [a.id]: a.label }),
  {} as Record<AreaId, string>,
);

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmtRev(n: number): string { return `Rev. ${String(n).padStart(2, '0')}`; }

const PROJ_DOT: Record<string, string> = {
  activo: 'bg-pos', pausado: 'bg-warn',
  finalizado: 'bg-bar-fill', cancelado: 'bg-neg',
};

// ── Component ────────────────────────────────────────────────────────────────

export default function GerenciaClient(props: {
  projects: ProjectRow[]; revisions: RevisionRow[]; levels: LevelRow[];
  typologies: TypologyRow[]; items: ItemRow[];
  sections: SectionRow[]; categories: CategoryRow[];
  purchaseCases: PurchaseCaseRow[];
  caseLines: CaseLineRow[];
  quoteOptions: QuoteOptionRow[];
  selections: SelectionRow[];
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  /** TRAMOS (mig 069): la unidad de compra que aprueba Gerencia. */
  segments: SegmentRow[];
  approved: ApprovedItemRow[];
  suppliers: SupplierLite[];
  usdRateInfo: UsdRateInfo;
}) {
  const {
    projects, revisions, levels, typologies, items, sections, categories,
    usdRateInfo,
  } = props;

  const [area, setArea]               = useState<AreaId>('inicio');
  const [projectId, setProjectId]     = useState<string | null>(null);
  const [revisionId, setRevisionId]   = useState<string | null>(null);
  const [focus, setFocus]             = useState(false);

  // Tanda C — Optimistic UI: las colecciones que mutan desde la aprobación de
  // estrategia viven en estado local (espejo de props). Las acciones de Gerencia
  // reflejan al instante y reconcilian con getCaseData (reload acotado del caso),
  // sin revalidatePath global. Resync con props al navegar/revalidar.
  const [purchaseCases, setPurchaseCases] = useState(props.purchaseCases);
  const [caseLines, setCaseLines]         = useState(props.caseLines);
  const [quoteOptions, setQuoteOptions]   = useState(props.quoteOptions);
  const [selections, setSelections]       = useState(props.selections);
  const [approvals, setApprovals]         = useState(props.approvals);
  const [approvalLines, setApprovalLines] = useState(props.approvalLines);
  const [segments, setSegments]           = useState(props.segments);
  const [approved, setApproved]           = useState(props.approved);
  useEffect(() => { setPurchaseCases(props.purchaseCases); }, [props.purchaseCases]);
  useEffect(() => { setCaseLines(props.caseLines); }, [props.caseLines]);
  useEffect(() => { setQuoteOptions(props.quoteOptions); }, [props.quoteOptions]);
  useEffect(() => { setSelections(props.selections); }, [props.selections]);
  useEffect(() => { setApprovals(props.approvals); }, [props.approvals]);
  useEffect(() => { setApprovalLines(props.approvalLines); }, [props.approvalLines]);
  useEffect(() => { setSegments(props.segments); }, [props.segments]);
  useEffect(() => { setApproved(props.approved); }, [props.approved]);

  const patchCase = useCallback((caseId: string, patch: Partial<PurchaseCaseRow>) => {
    setPurchaseCases((prev) => prev.map((c) => (c.id === caseId ? { ...c, ...patch } : c)));
  }, []);

  // Guardian/B1 — reflejo optimista de la resolución de una ORDEN (devolver/
  // aprobar): la lista y el dashboard reaccionan al instante; reloadCase
  // reconcilia con la verdad del server.
  const patchApproval = useCallback((approvalId: string, patch: Partial<ApprovalRow>) => {
    setApprovals((prev) => prev.map((a) => (a.id === approvalId ? { ...a, ...patch } : a)));
  }, []);

  // Ley §11 — las solicitudes de aprobación llegan EN VIVO (el diff re-trabajó
  // este dashboard → nace en tiempo real): canal sobre purchase_approvals →
  // debounce → refresh del server component (patrón RevisionWorkspace de OT).
  const router = useRouter();
  useEffect(() => {
    const refresh = createDebouncer(() => { router.refresh(); }, 500);
    const channel = supabaseBrowser
      .channel('gerencia-purchase-approvals')
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_approvals' }, () => {
        refresh.trigger();
      });
    channel.subscribe();
    return () => {
      refresh.cancel();
      void supabaseBrowser.removeChannel(channel);
    };
  }, [router]);

  // T2 (E1+E8) — reloadCase NUNCA traga el error: si el reload acotado del caso
  // falla (o lanza), se expone en un banner inline en vez de dejar el estado
  // optimista no confirmado en silencio. Sin router.refresh global. Al ser
  // no-lanzante, también cubre el `finally` de handleApprove en
  // ComprasBApprovalDashboard (E8): un fallo de sync se ve, no se pierde.
  const [syncError, setSyncError] = useState<string | null>(null);
  const reloadCase = useCallback(async (caseId: string) => {
    try {
      const r = await getCaseData(caseId);
      if ('error' in r) {
        setSyncError('No se pudo sincronizar el caso con el servidor — recargá la página.');
        return;
      }
      setSyncError(null);
      const d = r.data;
      if (d.case) setPurchaseCases((prev) => prev.map((c) => (c.id === caseId ? d.case! : c)));
      setCaseLines((prev) => [...prev.filter((l) => l.case_id !== caseId), ...d.lines]);
      setQuoteOptions((prev) => [...prev.filter((o) => o.case_id !== caseId), ...d.options]);
      setSelections((prev) => [...prev.filter((s) => s.case_id !== caseId), ...d.selections]);
      setApprovals((prev) => [...prev.filter((a) => a.case_id !== caseId), ...d.approvals]);
      setApprovalLines((prev) => [...prev.filter((l) => l.case_id !== caseId), ...d.approvalLines]);
      setSegments((prev) => [...prev.filter((s) => s.case_id !== caseId), ...d.segments]);
      setApproved((prev) => [...prev.filter((a) => a.case_id !== caseId), ...d.approved]);
    } catch {
      setSyncError('No se pudo sincronizar el caso con el servidor — recargá la página.');
    }
  }, []);

  // ── Última revisión por proyecto ──────────────────────────────────────────
  const latestRevByProject = useMemo(() => {
    const m: Record<string, RevisionRow> = {};
    for (const r of revisions) {
      const cur = m[r.project_id];
      if (!cur || r.revision_number > cur.revision_number) m[r.project_id] = r;
    }
    return m;
  }, [revisions]);

  // Mapa case por revision_id — para filtrar Compras B y obras por estado real.
  const caseByRevision = useMemo(() => {
    const m = new Map<string, PurchaseCaseRow>();
    for (const c of purchaseCases) m.set(c.revision_id, c);
    return m;
  }, [purchaseCases]);

  // B1 — órdenes de compra pendientes de aprobación por caso (la unidad de
  // revisión de Gerencia dejó de ser el caso: es la ORDEN).
  const pendingApprovalByCase = useMemo(() => {
    const m = new Map<string, ApprovalRow>();
    for (const a of approvals) if (a.status === 'review') m.set(a.case_id, a);
    return m;
  }, [approvals]);

  // ── Filtro de proyectos por área ──────────────────────────────────────────
  // Privada/Pública usan el campo real `operating_area` (migración 013).
  // Compras B: muestra proyectos cuyo caso de compra está en strategy_review,
  //   strategy_approved, tracking o pending_pricing — Gerencia ve el flujo
  //   completo de adjudicaciones, ordenadas con los pendientes de aprobación
  //   primero (lista ordenada en col 2).
  // Obras se derivan del estado de la última revisión.
  // Archivo se basa en project.status.
  const filteredProjects = useMemo(() => {
    return projects.filter((p) => {
      if (area === 'archivo')   return p.status === 'finalizado' || p.status === 'cancelado';
      if (p.status === 'cancelado' || p.status === 'finalizado') return false;
      const lr = latestRevByProject[p.id];
      const lrSt = lr?.status;
      switch (area) {
        case 'inicio':     return true;
        case 'ot_privada': return p.operating_area === 'oficina_tecnica_privada';
        case 'ot_publica': return p.operating_area === 'oficina_tecnica_publica';
        case 'compras_b': {
          // Mostrar proyectos con un caso de compra activo (cualquier estado del
          // flujo de Compras B). La columna central destacará los pendientes
          // de aprobación.
          const lrId = lr?.id;
          return !!(lrId && caseByRevision.get(lrId));
        }
        case 'obras':      return lrSt === 'aceptado' || lrSt === 'emitido';
      }
    });
  }, [projects, area, latestRevByProject, caseByRevision]);

  // ── Selección sincronizada ────────────────────────────────────────────────
  const selectedProject  = projects.find((p) => p.id === projectId)  ?? null;
  const selectedRevision = revisions.find((r) => r.id === revisionId) ?? null;
  const projectRevisions = projectId ? revisions.filter((r) => r.project_id === projectId) : [];
  const selectedCase     = selectedRevision ? caseByRevision.get(selectedRevision.id) ?? null : null;

  // Orden por prioridad cuando area = compras_b: ÓRDENES pendientes primero (B1).
  const sortedFiltered = useMemo(() => {
    if (area !== 'compras_b') return filteredProjects;
    const rank = (p: ProjectRow) => {
      const lr = latestRevByProject[p.id];
      const c = lr ? caseByRevision.get(lr.id) : null;
      if (c && pendingApprovalByCase.has(c.id)) return 0;
      switch (c?.status) {
        case 'pending_pricing':   return 1;
        case 'strategy_approved': return 2;
        case 'tracking':          return 3;
        case 'closed':            return 4;
        default:                  return 5;
      }
    };
    return [...filteredProjects].sort((a, b) => rank(a) - rank(b));
  }, [filteredProjects, area, latestRevByProject, caseByRevision, pendingApprovalByCase]);

  function selectProject(pid: string) {
    setProjectId(pid);
    const lr = latestRevByProject[pid];
    setRevisionId(lr?.id ?? null);
  }

  // ── Stats rápidas para cada proyecto en la lista ──────────────────────────
  const itemTotalsByRev = useMemo(() => {
    const levelToRev: Record<string, string> = {};
    for (const l of levels) levelToRev[l.id] = l.revision_id;
    const typoToRev: Record<string, string> = {};
    const typoMul:   Record<string, number> = {};
    const lvlMul:    Record<string, number> = {};
    for (const l of levels) lvlMul[l.id] = l.multiplier ?? 1;
    for (const t of typologies) {
      typoToRev[t.id] = levelToRev[t.level_id] ?? '';
      typoMul[t.id]   = (t.multiplier ?? 1) * (lvlMul[t.level_id] ?? 1);
    }
    const totals: Record<string, number> = {};
    for (const it of items) {
      const revId = typoToRev[it.typology_id];
      if (!revId) continue;
      const m   = typoMul[it.typology_id] ?? 1;
      const sub = (it.quantity_base ?? 0) * (it.unit_price ?? 0) * m;
      totals[revId] = (totals[revId] ?? 0) + sub;
    }
    return totals;
  }, [items, levels, typologies]);

  // ── Render ────────────────────────────────────────────────────────────────

  // T2 (E1) — aviso de error de sincronización (banner flotante, no bloqueante).
  const syncErrorToast = syncError ? (
    <div className="fixed top-4 right-4 z-[60] flex items-center gap-2 rounded-btn border border-neg bg-neg-soft px-3 py-2 text-ui-sm text-neg shadow-pop">
      <span>{syncError}</span>
      <button
        onClick={() => setSyncError(null)}
        className="text-neg hover:brightness-110"
        aria-label="Cerrar aviso"
      >
        ✕
      </button>
    </div>
  ) : null;

  // Modo foco: solo dashboard a ancho completo + breadcrumb
  if (focus && selectedProject && selectedRevision) {
    return (
      <div className="min-h-screen bg-bg">
        {syncErrorToast}
        <FocusHeader
          area={AREA_LABEL[area]}
          projectName={selectedProject.name}
          revisionLabel={fmtRev(selectedRevision.revision_number)}
          onExit={() => setFocus(false)}
        />
        <div className="px-6 py-6">
          {area === 'compras_b' && selectedCase ? (
            <ComprasBApprovalDashboard
              key={selectedCase.id}
              project={selectedProject}
              revision={selectedRevision}
              purchaseCase={selectedCase}
              lines={caseLines.filter((l) => l.case_id === selectedCase.id)}
              options={quoteOptions.filter((o) => o.case_id === selectedCase.id)}
              selections={selections.filter((s) => s.case_id === selectedCase.id)}
              approvals={approvals.filter((a) => a.case_id === selectedCase.id)}
              approvalLines={approvalLines.filter((l) => l.case_id === selectedCase.id)}
              segments={segments.filter((s) => s.case_id === selectedCase.id)}
              approved={approved.filter((a) => a.case_id === selectedCase.id)}
              usdRateInfo={usdRateInfo}
              onPatchCase={patchCase}
              onPatchApproval={patchApproval}
              onReloadCase={reloadCase}
            />
          ) : (
            <ProjectDashboard
              key={selectedRevision.id}
              project={selectedProject}
              revision={selectedRevision}
              allRevisionsForProject={projectRevisions}
              onSelectRevision={setRevisionId}
              levels={levels.filter((l) => l.revision_id === selectedRevision.id)}
              typologies={typologies}
              items={items}
              sections={sections.filter((s) => s.revision_id === selectedRevision.id)}
              categories={categories}
            />
          )}
        </div>
      </div>
    );
  }

  return (
    <div className="min-h-[calc(100vh-3rem)] bg-bg">
      {syncErrorToast}
      <div className="grid grid-cols-[200px_280px_1fr] gap-0 min-h-[calc(100vh-3rem)]">

        {/* ── Columna 1: Áreas ─────────────────────────────────────────── */}
        <aside className="border-r border-line bg-surface px-3 py-5">
          <div className="px-2 mb-3">
            <h2 className="text-ui-label font-semibold uppercase tracking-label text-faint">
              Gerencia
            </h2>
          </div>
          <nav className="space-y-0.5">
            {AREAS.map((a) => {
              const active = area === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => { setArea(a.id); setProjectId(null); setRevisionId(null); }}
                  className={[
                    'relative w-full text-left px-2.5 py-2 rounded-btn transition-theme',
                    active
                      ? 'bg-nav-on text-accent-ink'
                      : 'text-muted hover:bg-raise hover:text-fg',
                  ].join(' ')}
                >
                  {active && (
                    <span aria-hidden className="absolute left-0 top-1.5 bottom-1.5 w-[2.5px] rounded bg-accent animate-navglow" />
                  )}
                  <div className="text-ui-base font-medium leading-tight">{a.label}</div>
                  <div className="text-ui-label mt-0.5 text-faint">
                    {a.helper}
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>

        {/* ── Columna 2: Lista de proyectos ─────────────────────────────── */}
        <aside className="border-r border-line bg-surface-2">
          <div className="px-4 py-4 border-b border-line">
            <h2 className="text-ui-sm font-semibold text-fg">{AREA_LABEL[area]}</h2>
            <p className="text-ui-label text-faint mt-0.5">
              {filteredProjects.length} proyecto{filteredProjects.length !== 1 ? 's' : ''}
            </p>
          </div>
          <div className="overflow-y-auto" style={{ maxHeight: 'calc(100vh - 9rem)' }}>
            {sortedFiltered.length === 0 ? (
              <p className="px-4 py-10 text-center text-ui-sm text-faint italic">
                {area === 'compras_b'
                  ? 'Sin casos de compra. Compras B aún no envió estrategias para aprobar.'
                  : 'Sin proyectos en esta vista.'}
              </p>
            ) : (
              <ul className="divide-y divide-line">
                {sortedFiltered.map((p) => {
                  const lr     = latestRevByProject[p.id];
                  const total  = lr ? itemTotalsByRev[lr.id] ?? 0 : 0;
                  const active = projectId === p.id;
                  const pcase  = lr ? caseByRevision.get(lr.id) : null;
                  return (
                    <li key={p.id}>
                      <button
                        onClick={() => selectProject(p.id)}
                        className={[
                          'relative w-full text-left px-4 py-3 transition-theme',
                          active ? 'bg-raise' : 'hover:bg-row-hover',
                        ].join(' ')}
                      >
                        {active && (
                          <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded bg-accent animate-navglow" />
                        )}
                        <div className="flex items-start gap-2">
                          <span className={`mt-1.5 shrink-0 w-1.5 h-1.5 rounded-full ${PROJ_DOT[p.status] ?? 'bg-bar-fill'}`} />
                          <div className="min-w-0 flex-1">
                            <div className={`text-ui-base font-medium truncate ${active ? 'text-accent-ink' : 'text-fg'}`}>{p.name}</div>
                            {p.client && (
                              <div className="text-ui-label text-faint mt-0.5 truncate">{p.client}</div>
                            )}
                            <div className="flex items-center gap-2 mt-1.5 flex-wrap">
                              {lr ? (
                                <span className="text-ui-label tabular-nums text-muted">{fmtRev(lr.revision_number)}</span>
                              ) : (
                                <span className="text-ui-label text-faint italic">sin revisiones</span>
                              )}
                              {total > 0 && (
                                <span className="text-ui-label tabular-nums text-muted">
                                  · {fmtCompact(total)}
                                </span>
                              )}
                              {area === 'compras_b' && pcase && (
                                <CaseStatusPill status={pendingApprovalByCase.has(pcase.id) ? 'order_review' : pcase.status} />
                              )}
                            </div>
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>

        {/* ── Columna 3: Dashboard ──────────────────────────────────────── */}
        <main className="bg-bg overflow-y-auto" style={{ maxHeight: 'calc(100vh - 3rem)' }}>
          {!selectedProject || !selectedRevision ? (
            <EmptyDashboard
              hasProjects={filteredProjects.length > 0}
              areaLabel={AREA_LABEL[area]}
            />
          ) : (
            <div className="px-6 py-5">
              {/* Breadcrumb + foco */}
              <div className="flex items-center justify-between gap-3 mb-5">
                <div className="text-ui-sm text-muted">
                  <span className="text-faint">Gerencia</span>
                  <span className="mx-1.5 text-faint">/</span>
                  <span className="text-muted">{AREA_LABEL[area]}</span>
                  <span className="mx-1.5 text-faint">/</span>
                  <span className="text-fg font-medium">{selectedProject.name}</span>
                  <span className="mx-1.5 text-faint">/</span>
                  <span className="text-fg tabular-nums">{fmtRev(selectedRevision.revision_number)}</span>
                </div>
                <button
                  onClick={() => setFocus(true)}
                  className="text-ui-label font-medium text-muted hover:text-fg px-2.5 py-1 rounded-btn border border-line-2 bg-surface-2 hover:bg-raise transition-theme"
                  title="Modo foco — colapsa columnas laterales"
                >
                  Modo foco ⤢
                </button>
              </div>
              {area === 'compras_b' && selectedCase ? (
                <ComprasBApprovalDashboard
                  key={selectedCase.id}
                  project={selectedProject}
                  revision={selectedRevision}
                  purchaseCase={selectedCase}
                  lines={caseLines.filter((l) => l.case_id === selectedCase.id)}
                  options={quoteOptions.filter((o) => o.case_id === selectedCase.id)}
                  selections={selections.filter((s) => s.case_id === selectedCase.id)}
                  approvals={approvals.filter((a) => a.case_id === selectedCase.id)}
                  approvalLines={approvalLines.filter((l) => l.case_id === selectedCase.id)}
                  segments={segments.filter((s) => s.case_id === selectedCase.id)}
                  approved={approved.filter((a) => a.case_id === selectedCase.id)}
                  usdRateInfo={usdRateInfo}
                  onPatchCase={patchCase}
                  onPatchApproval={patchApproval}
                  onReloadCase={reloadCase}
                />
              ) : (
                <ProjectDashboard
                  key={selectedRevision.id}
                  project={selectedProject}
                  revision={selectedRevision}
                  allRevisionsForProject={projectRevisions}
                  onSelectRevision={setRevisionId}
                  levels={levels.filter((l) => l.revision_id === selectedRevision.id)}
                  typologies={typologies}
                  items={items}
                  sections={sections.filter((s) => s.revision_id === selectedRevision.id)}
                  categories={categories}
                />
              )}
            </div>
          )}
        </main>
      </div>
    </div>
  );
}

// ── Sub-vistas ───────────────────────────────────────────────────────────────

function FocusHeader({
  area, projectName, revisionLabel, onExit,
}: { area: string; projectName: string; revisionLabel: string; onExit: () => void }) {
  return (
    <div className="sticky top-0 z-10 bg-surface border-b border-line px-6 py-3 flex items-center justify-between">
      <div className="text-ui-sm text-muted">
        <span className="text-faint">Gerencia</span>
        <span className="mx-1.5 text-faint">/</span>
        <span>{area}</span>
        <span className="mx-1.5 text-faint">/</span>
        <span className="text-fg font-medium">{projectName}</span>
        <span className="mx-1.5 text-faint">/</span>
        <span className="text-fg tabular-nums">{revisionLabel}</span>
      </div>
      <button
        onClick={onExit}
        className="text-ui-label font-medium text-muted hover:text-fg px-2.5 py-1 rounded-btn border border-line-2 bg-surface-2 hover:bg-raise transition-theme"
      >
        Salir foco ⤡
      </button>
    </div>
  );
}

function EmptyDashboard({ hasProjects, areaLabel }: { hasProjects: boolean; areaLabel: string }) {
  return (
    <div className="h-full flex items-center justify-center px-8 py-20">
      <div className="max-w-sm text-center">
        <div className="mx-auto w-10 h-10 rounded-full bg-raise border border-line mb-4" />
        <h3 className="text-ui-body font-medium text-fg">
          {hasProjects ? 'Seleccioná un proyecto' : 'Sin proyectos en esta área'}
        </h3>
        <p className="mt-1 text-ui-sm text-faint leading-relaxed">
          {hasProjects
            ? `Mostrando "${areaLabel}". Elegí un proyecto en la columna central para ver su dashboard ejecutivo.`
            : `No hay proyectos clasificados como "${areaLabel}". Probá otra área.`}
        </p>
        <div className="mt-6">
          <Link
            href="/dashboard"
            className="text-ui-label text-faint hover:text-fg font-medium"
          >
            ← Volver al panel general
          </Link>
        </div>
      </div>
    </div>
  );
}

function CaseStatusPill({ status }: { status: string }) {
  // Tonos = los del chip canónico de la solicitud en Compras B (caseShared
  // CASE_STATUS_CHIP) y de la orden en revisión (segments.segmentChip): un
  // mismo estado, la misma señal en toda la app (MP §5).
  const map: Record<string, { label: string; cls: string }> = {
    // B1 — la unidad de revisión es la ORDEN de compra (no el caso).
    order_review:      { label: 'Orden pendiente', cls: 'bg-info-soft text-info border-info' },
    pending_pricing:   { label: 'Carga precios', cls: 'bg-warn-soft text-warn border-transparent' },
    strategy_review:   { label: 'Pendiente',     cls: 'bg-info-soft text-info border-transparent' },
    strategy_approved: { label: 'Aprobada',      cls: 'bg-accent-soft text-accent-ink border-transparent' },
    tracking:          { label: 'Seguim.',       cls: 'bg-accent-soft text-accent-ink border-transparent' },
    closed:            { label: 'Cerrado',       cls: 'bg-raise text-muted border-transparent' },
    superseded:        { label: 'Reemplazado',   cls: 'bg-warn-soft text-warn border-transparent' },
  };
  const m = map[status] ?? { label: status, cls: 'bg-surface text-muted border-line' };
  return <span className={`text-[9px] font-medium rounded-chip px-1.5 py-0.5 border ${m.cls}`}>{m.label}</span>;
}

// ── Helpers locales ──────────────────────────────────────────────────────────

function fmtCompact(n: number): string {
  if (!n) return '$ 0';
  if (n >= 1_000_000) return '$ ' + (n / 1_000_000).toFixed(1).replace('.', ',') + 'M';
  if (n >= 10_000)    return '$ ' + Math.round(n / 1_000) + 'k';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

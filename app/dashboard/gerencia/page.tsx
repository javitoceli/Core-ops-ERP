import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { ProjectStatus, RevisionStatus } from '@/types';

// ── Labels / styles ───────────────────────────────────────────────────────────

const PROJ_LABEL: Record<ProjectStatus, string> = {
  activo: 'Activo', pausado: 'Pausado', finalizado: 'Finalizado', cancelado: 'Cancelado',
};
const PROJ_STYLE: Record<ProjectStatus, string> = {
  activo:     'text-emerald-700 bg-emerald-50 border-emerald-200',
  pausado:    'text-amber-700 bg-amber-50 border-amber-200',
  finalizado: 'text-gray-500 bg-gray-100 border-gray-200',
  cancelado:  'text-red-700 bg-red-50 border-red-200',
};
const REV_LABEL: Record<RevisionStatus, string> = {
  borrador:              'Borrador',
  en_revision_tecnica:   'Rev. Técnica',
  en_revision_gerencial: 'Rev. Gerencial',
  aprobado:              'Aprobado',
  emitido:               'Emitido',
  aceptado:              'Aceptado',
  rechazado:             'Rechazado',
  recotizado:            'Recotizado',
  anulado:               'Anulado',
};
const REV_STYLE: Record<RevisionStatus, string> = {
  borrador:              'text-gray-600 bg-gray-100 border-gray-200',
  en_revision_tecnica:   'text-blue-700 bg-blue-50 border-blue-200',
  en_revision_gerencial: 'text-purple-700 bg-purple-50 border-purple-200',
  aprobado:              'text-emerald-700 bg-emerald-50 border-emerald-200',
  emitido:               'text-teal-700 bg-teal-50 border-teal-200',
  aceptado:              'text-green-700 bg-green-50 border-green-200',
  rechazado:             'text-red-700 bg-red-50 border-red-200',
  recotizado:            'text-amber-700 bg-amber-50 border-amber-200',
  anulado:               'text-gray-400 bg-gray-50 border-gray-200',
};

// ── Helpers ───────────────────────────────────────────────────────────────────

/** Formato compacto para tablas */
function fmtPesos(n: number | null): string {
  if (!n) return '—';
  if (n >= 1_000_000) return '$ ' + (n / 1_000_000).toFixed(1).replace('.', ',') + 'M';
  if (n >= 10_000)    return '$ ' + Math.round(n / 1_000) + 'k';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

/** Formato completo para el banner ejecutivo */
function fmtPesosFull(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

function fmtDate(iso: string): string {
  return new Date(iso).toLocaleDateString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
  });
}

function fmtRev(n: number): string {
  return `Rev. ${String(n).padStart(2, '0')}`;
}

// ── Sub-components ────────────────────────────────────────────────────────────

function SummaryCard({
  label, value, sub, accent,
}: {
  label: string; value: string; sub?: string;
  accent?: 'amber' | 'blue' | 'green';
}) {
  const valueStyle =
    accent === 'amber' ? 'text-amber-700' :
    accent === 'blue'  ? 'text-blue-700'  :
    accent === 'green' ? 'text-emerald-700' :
    'text-gray-900';
  return (
    <div className="rounded-lg border border-gray-200 bg-white px-4 py-4">
      <p className="text-[10px] text-gray-500 leading-none">{label}</p>
      <p className={`mt-2 text-2xl font-semibold tabular-nums ${valueStyle}`}>{value}</p>
      {sub && <p className="mt-0.5 text-[10px] text-gray-400">{sub}</p>}
    </div>
  );
}

function AlertRow({
  level, message, action,
}: {
  level: 'info' | 'warn';
  message: string;
  action?: { label: string; href: string };
}) {
  const border = level === 'warn' ? 'border-amber-200 bg-amber-50/40' : 'border-gray-200 bg-gray-50';
  const dot    = level === 'warn' ? 'bg-amber-400' : 'bg-gray-300';
  return (
    <div className={`flex items-center gap-3 rounded-lg border px-4 py-2.5 text-xs ${border}`}>
      <span className={`shrink-0 w-1.5 h-1.5 rounded-full ${dot}`} />
      <span className="flex-1 text-gray-700">{message}</span>
      {action && (
        <Link
          href={action.href}
          className="shrink-0 text-[10px] text-gray-500 hover:text-gray-900 font-medium transition-colors whitespace-nowrap"
        >
          {action.label} →
        </Link>
      )}
    </div>
  );
}

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function GerenciaPage() {
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!membership) redirect('/setup');

  const orgId = membership.organization_id as string;

  // ── Fetch en paralelo ─────────────────────────────────────────────────────
  const [
    { data: projectsRaw },
    { data: revisionsRaw },
    { data: levelsRaw },
    { data: typologiesRaw },
    { data: itemsRaw },
  ] = await Promise.all([
    supabase
      .from('projects')
      .select('id, name, client, status, created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase
      .from('budget_revisions')
      .select('id, project_id, revision_number, name, status, created_at')
      .eq('organization_id', orgId)
      .order('revision_number', { ascending: false }),
    supabase
      .from('budget_levels')
      .select('id, revision_id')
      .eq('organization_id', orgId),
    supabase
      .from('budget_typologies')
      .select('id, level_id')
      .eq('organization_id', orgId),
    supabase
      .from('budget_items')
      .select('id, typology_id, quantity_base, unit_price')
      .eq('organization_id', orgId),
  ]);

  const projects   = projectsRaw   ?? [];
  const revisions  = revisionsRaw  ?? [];
  const levels     = levelsRaw     ?? [];
  const typologies = typologiesRaw ?? [];
  const items      = itemsRaw      ?? [];

  // ── Mapas de lookup ───────────────────────────────────────────────────────
  const levelRevMap: Record<string, string> = {};
  for (const l of levels) levelRevMap[l.id] = l.revision_id;

  const typoRevMap: Record<string, string> = {};
  for (const t of typologies) {
    const revId = levelRevMap[t.level_id];
    if (revId) typoRevMap[t.id] = revId;
  }

  const projMap: Record<string, typeof projects[0]> = {};
  for (const p of projects) projMap[p.id] = p;

  // ── Stats por revisión ────────────────────────────────────────────────────
  type RevStats = {
    levels: number; typologies: number; items: number;
    totalBase: number; zeroPrice: number;
  };
  const stats: Record<string, RevStats> = {};
  for (const r of revisions) {
    stats[r.id] = { levels: 0, typologies: 0, items: 0, totalBase: 0, zeroPrice: 0 };
  }
  for (const l of levels) {
    if (stats[l.revision_id]) stats[l.revision_id].levels++;
  }
  for (const t of typologies) {
    const revId = levelRevMap[t.level_id];
    if (revId && stats[revId]) stats[revId].typologies++;
  }
  for (const item of items) {
    const revId = typoRevMap[item.typology_id];
    if (!revId || !stats[revId]) continue;
    stats[revId].items++;
    stats[revId].totalBase += item.quantity_base * (item.unit_price ?? 0);
    if (!item.unit_price || item.unit_price === 0) stats[revId].zeroPrice++;
  }

  // Última revisión por proyecto
  const latestRevByProject: Record<string, typeof revisions[0]> = {};
  for (const r of revisions) {
    const cur = latestRevByProject[r.project_id];
    if (!cur || r.revision_number > cur.revision_number) latestRevByProject[r.project_id] = r;
  }

  // ── Resumen ejecutivo ─────────────────────────────────────────────────────
  const totalProjects  = projects.length;
  const activeProjects = projects.filter((p) => p.status === 'activo').length;
  const cntBorrador    = revisions.filter((r) => r.status === 'borrador').length;
  const cntEnCurso     = revisions.filter((r) =>
    ['en_revision_tecnica', 'en_revision_gerencial', 'aprobado'].includes(r.status)
  ).length;
  const cntEmitidos    = revisions.filter((r) =>
    ['emitido', 'aceptado'].includes(r.status)
  ).length;
  const totalEstimado  = revisions
    .filter((r) => r.status !== 'anulado')
    .reduce((s, r) => s + (stats[r.id]?.totalBase ?? 0), 0);

  // ── Alertas ───────────────────────────────────────────────────────────────
  const projectRevSet  = new Set(revisions.map((r) => r.project_id));
  const projectsNoRevs = projects.filter((p) => !projectRevSet.has(p.id));
  const SKIP_STATUSES  = new Set(['anulado', 'aceptado', 'rechazado']);
  const revsEmptyItems = revisions.filter((r) =>
    !SKIP_STATUSES.has(r.status) && (stats[r.id]?.items ?? 0) === 0
  );
  const revsZeroPrice  = revisions.filter((r) =>
    !SKIP_STATUSES.has(r.status) && (stats[r.id]?.zeroPrice ?? 0) > 0
  );
  const totalAlerts = projectsNoRevs.length + revsEmptyItems.length + revsZeroPrice.length;

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-6xl space-y-8">

        {/* Header */}
        <div className="flex items-start justify-between">
          <div>
            <h1 className="text-lg font-semibold text-gray-900">Gerencia</h1>
            <p className="mt-0.5 text-sm text-gray-500">
              Vista ejecutiva · {totalProjects} proyecto{totalProjects !== 1 ? 's' : ''} ·{' '}
              {revisions.length} revisión{revisions.length !== 1 ? 'es' : ''}
            </p>
          </div>
          <span className="text-[10px] text-gray-400 italic mt-1">Solo lectura</span>
        </div>

        {/* Cards resumen */}
        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <SummaryCard
            label="Proyectos activos"
            value={String(activeProjects)}
            sub={`de ${totalProjects} total`}
          />
          <SummaryCard
            label="En borrador"
            value={String(cntBorrador)}
            sub="revisiones"
            accent="amber"
          />
          <SummaryCard
            label="En curso / Aprobadas"
            value={String(cntEnCurso)}
            sub="revisiones"
            accent="blue"
          />
          <SummaryCard
            label="Emitidas / Aceptadas"
            value={String(cntEmitidos)}
            sub="revisiones"
            accent="green"
          />
        </div>

        {/* Banner total estimado */}
        {totalEstimado > 0 && (
          <div className="rounded-lg border border-gray-200 bg-white px-5 py-4">
            <div className="flex flex-wrap items-baseline gap-3">
              <span className="text-xs text-gray-400">Total estimado revisiones activas</span>
              <span className="text-2xl font-semibold text-gray-900 tabular-nums">
                {fmtPesosFull(totalEstimado)}
              </span>
              <span className="text-xs text-gray-400 italic">
                base bruta · sin mayores ni beneficio
              </span>
            </div>
          </div>
        )}

        {/* Tabla de proyectos */}
        <section>
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
            Proyectos
          </h2>
          {projects.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-400 italic border border-dashed border-gray-200 rounded-lg">
              Sin proyectos creados.
            </p>
          ) : (
            <div className="rounded-lg border border-gray-200 overflow-hidden">
              <table className="w-full text-xs">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 text-left">
                    <th className="px-4 py-2.5 font-medium">Proyecto</th>
                    <th className="px-4 py-2.5 font-medium">Estado</th>
                    <th className="px-4 py-2.5 font-medium">Última revisión</th>
                    <th className="px-4 py-2.5 font-medium text-right">Total est.</th>
                    <th className="px-4 py-2.5 font-medium text-right">Niveles</th>
                    <th className="px-4 py-2.5 font-medium text-right">Ítems</th>
                    <th className="px-4 py-2.5 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {projects.map((project) => {
                    const lastRev = latestRevByProject[project.id];
                    const s       = lastRev ? stats[lastRev.id] : null;
                    const pStatus = project.status as ProjectStatus;
                    return (
                      <tr key={project.id} className="hover:bg-gray-50/60 transition-colors">
                        <td className="px-4 py-3">
                          <div className="font-medium text-gray-900">{project.name}</div>
                          {project.client && (
                            <div className="text-[10px] text-gray-400 mt-0.5">{project.client}</div>
                          )}
                        </td>
                        <td className="px-4 py-3">
                          <span className={`inline-block text-[10px] font-medium border rounded px-1.5 py-0.5 ${PROJ_STYLE[pStatus]}`}>
                            {PROJ_LABEL[pStatus]}
                          </span>
                        </td>
                        <td className="px-4 py-3">
                          {lastRev ? (
                            <div className="flex items-center gap-2 flex-wrap">
                              <span className="font-mono text-gray-600">{fmtRev(lastRev.revision_number)}</span>
                              <span className={`text-[10px] font-medium border rounded px-1.5 py-0.5 ${REV_STYLE[lastRev.status as RevisionStatus]}`}>
                                {REV_LABEL[lastRev.status as RevisionStatus]}
                              </span>
                              <span className="text-[10px] text-gray-400">{fmtDate(lastRev.created_at)}</span>
                            </div>
                          ) : (
                            <span className="text-gray-400 italic">Sin revisiones</span>
                          )}
                        </td>
                        <td className="px-4 py-3 text-right font-mono text-gray-700">
                          {s && s.totalBase > 0 ? fmtPesos(s.totalBase) : '—'}
                        </td>
                        <td className="px-4 py-3 text-right text-gray-600">
                          {s != null ? s.levels : '—'}
                        </td>
                        <td className="px-4 py-3 text-right text-gray-600">
                          {s != null ? s.items : '—'}
                        </td>
                        <td className="px-4 py-3 text-right">
                          <Link
                            href={`/dashboard/oficina-tecnica/${project.id}`}
                            className="text-[10px] text-gray-400 hover:text-gray-900 font-medium transition-colors whitespace-nowrap"
                          >
                            Abrir OT →
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Tabla completa de revisiones */}
        <section>
          <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
            Todas las revisiones
          </h2>
          {revisions.length === 0 ? (
            <p className="py-10 text-center text-sm text-gray-400 italic border border-dashed border-gray-200 rounded-lg">
              Sin revisiones.
            </p>
          ) : (
            <div className="rounded-lg border border-gray-200 overflow-x-auto">
              <table className="w-full text-xs min-w-[680px]">
                <thead>
                  <tr className="bg-gray-50 text-gray-500 text-left">
                    <th className="px-4 py-2.5 font-medium">Revisión</th>
                    <th className="px-4 py-2.5 font-medium">Proyecto</th>
                    <th className="px-4 py-2.5 font-medium">Estado</th>
                    <th className="px-4 py-2.5 font-medium text-right">Total est.</th>
                    <th className="px-4 py-2.5 font-medium text-right">Niv.</th>
                    <th className="px-4 py-2.5 font-medium text-right">Tip.</th>
                    <th className="px-4 py-2.5 font-medium text-right">Ítems</th>
                    <th className="px-4 py-2.5 font-medium text-right">Sin precio</th>
                    <th className="px-4 py-2.5 font-medium" />
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100 bg-white">
                  {revisions.map((rev) => {
                    const s   = stats[rev.id];
                    const proj = projMap[rev.project_id];
                    const rSt = rev.status as RevisionStatus;
                    return (
                      <tr key={rev.id} className="hover:bg-gray-50/60 transition-colors">
                        <td className="px-4 py-2.5">
                          <div className="font-mono font-medium text-gray-700">{fmtRev(rev.revision_number)}</div>
                          {rev.name && (
                            <div className="text-[10px] text-gray-400 mt-0.5 max-w-[160px] truncate">{rev.name}</div>
                          )}
                          <div className="text-[10px] text-gray-400 mt-0.5">{fmtDate(rev.created_at)}</div>
                        </td>
                        <td className="px-4 py-2.5 text-gray-700">{proj?.name ?? '—'}</td>
                        <td className="px-4 py-2.5">
                          <span className={`inline-block text-[10px] font-medium border rounded px-1.5 py-0.5 ${REV_STYLE[rSt]}`}>
                            {REV_LABEL[rSt]}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-right font-mono text-gray-700">
                          {s?.totalBase ? fmtPesos(s.totalBase) : '—'}
                        </td>
                        <td className="px-4 py-2.5 text-right text-gray-600">{s?.levels ?? 0}</td>
                        <td className="px-4 py-2.5 text-right text-gray-600">{s?.typologies ?? 0}</td>
                        <td className="px-4 py-2.5 text-right text-gray-600">{s?.items ?? 0}</td>
                        <td className="px-4 py-2.5 text-right">
                          {(s?.zeroPrice ?? 0) > 0 ? (
                            <span className="font-medium text-amber-700">{s!.zeroPrice}</span>
                          ) : (
                            <span className="text-gray-300">—</span>
                          )}
                        </td>
                        <td className="px-4 py-2.5 text-right">
                          <Link
                            href={`/dashboard/oficina-tecnica/${rev.project_id}/revisiones/${rev.id}`}
                            className="text-[10px] text-gray-400 hover:text-gray-900 font-medium transition-colors"
                          >
                            Abrir →
                          </Link>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          )}
        </section>

        {/* Requiere atención */}
        {totalAlerts > 0 && (
          <section>
            <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
              Requiere atención
              <span className="ml-2 font-normal text-gray-300">{totalAlerts}</span>
            </h2>
            <div className="space-y-2">
              {projectsNoRevs.map((p) => (
                <AlertRow
                  key={p.id}
                  level="info"
                  message={`"${p.name}" no tiene revisiones creadas.`}
                  action={{ label: 'Ir a OT', href: `/dashboard/oficina-tecnica/${p.id}` }}
                />
              ))}
              {revsEmptyItems.map((r) => {
                const proj = projMap[r.project_id];
                return (
                  <AlertRow
                    key={r.id}
                    level="warn"
                    message={`${fmtRev(r.revision_number)}${r.name ? ` "${r.name}"` : ''} (${proj?.name ?? '—'}) — sin ítems cargados.`}
                    action={{
                      label: 'Ir a revisión',
                      href: `/dashboard/oficina-tecnica/${r.project_id}/revisiones/${r.id}`,
                    }}
                  />
                );
              })}
              {revsZeroPrice.map((r) => {
                const proj  = projMap[r.project_id];
                const count = stats[r.id]?.zeroPrice ?? 0;
                return (
                  <AlertRow
                    key={r.id}
                    level="warn"
                    message={`${fmtRev(r.revision_number)} (${proj?.name ?? '—'}) — ${count} ítem${count !== 1 ? 's' : ''} sin precio cargado.`}
                    action={{
                      label: 'Revisar',
                      href: `/dashboard/oficina-tecnica/${r.project_id}/revisiones/${r.id}`,
                    }}
                  />
                );
              })}
            </div>
          </section>
        )}

        <p className="text-[10px] text-gray-300 pb-4">
          Totales = base bruta (cantidad × precio unitario). Sin mayores, beneficio ni impuestos. Datos en tiempo real.
        </p>

      </div>
    </div>
  );
}

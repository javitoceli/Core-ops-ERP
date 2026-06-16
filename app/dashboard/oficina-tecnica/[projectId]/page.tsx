import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import type { ProjectStatus, RevisionStatus } from '@/types';
import { REV_STATUS_LABEL, REV_STATUS_STYLE } from '@/lib/constants';
import NewRevisionForm from './NewRevisionForm';

// ── Labels y estilos ─────────────────────────────────────────────────────────

const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  activo: 'Activo',
  pausado: 'Pausado',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

const PROJECT_STATUS_STYLE: Record<ProjectStatus, string> = {
  activo: 'text-accent-ink bg-accent-soft border-transparent',
  pausado: 'text-warn bg-warn-soft border-transparent',
  finalizado: 'text-muted bg-raise border-transparent',
  cancelado: 'text-neg bg-neg-soft border-transparent',
};

function fmtRev(n: number) {
  return `Rev. ${String(n).padStart(2, '0')}`;
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleDateString('es-AR', {
    day: '2-digit',
    month: '2-digit',
    year: 'numeric',
  });
}

// ── Page ─────────────────────────────────────────────────────────────────────

export default async function ProjectDetailPage({
  params,
}: {
  params: Promise<{ projectId: string }>;
}) {
  const { projectId } = await params;
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  const supabase = await createServerSupabaseClient();

  // Proyecto — verifica que pertenece a la organización
  const { data: project } = await supabase
    .from('projects')
    .select('id, name, client, cotizante, description, status, created_at')
    .eq('id', projectId)
    .eq('organization_id', orgId)
    .maybeSingle();

  if (!project) notFound();

  // Revisiones del proyecto + plantillas activas (en paralelo)
  const [
    { data: revisions, error: revError },
    { data: templates },
  ] = await Promise.all([
    supabase
      .from('budget_revisions')
      .select('id, revision_number, name, status, created_at')
      .eq('project_id', projectId)
      .order('revision_number', { ascending: false }),
    supabase
      .from('load_templates')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('name', { ascending: true }),
  ]);

  const templateList   = (templates  ?? []) as { id: string; name: string }[];
  const existingRevs   = (revisions  ?? []).map((r) => ({
    id: r.id, revision_number: r.revision_number, name: r.name,
  }));

  const projectStatus = project.status as ProjectStatus;

  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">

        {/* Back */}
        <Link
          href="/dashboard/oficina-tecnica"
          className="inline-flex items-center gap-1 text-xs text-faint hover:text-fg mb-6"
        >
          ← Oficina Técnica
        </Link>

        {/* Encabezado del proyecto */}
        <div className="rounded-lg border border-line bg-surface-2 px-6 py-5 mb-8">
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-xl font-semibold text-fg leading-snug">
              {project.name}
            </h1>
            <span
              className={`shrink-0 text-[10px] font-medium border rounded px-1.5 py-0.5 ${PROJECT_STATUS_STYLE[projectStatus]}`}
            >
              {PROJECT_STATUS_LABEL[projectStatus]}
            </span>
          </div>

          <dl className="mt-4 grid gap-x-8 gap-y-2 sm:grid-cols-3 text-xs">
            {project.client && (
              <div>
                <dt className="text-faint">Cliente</dt>
                <dd className="mt-0.5 text-fg font-medium">{project.client}</dd>
              </div>
            )}
            {project.cotizante && (
              <div>
                <dt className="text-faint">Cotizante</dt>
                <dd className="mt-0.5 text-fg font-medium">{project.cotizante}</dd>
              </div>
            )}
            <div>
              <dt className="text-faint">Creado</dt>
              <dd className="mt-0.5 text-fg font-medium">{fmtDate(project.created_at)}</dd>
            </div>
            {project.description && (
              <div className="sm:col-span-3">
                <dt className="text-faint">Descripción</dt>
                <dd className="mt-0.5 text-fg">{project.description}</dd>
              </div>
            )}
          </dl>
        </div>

        {/* Sección revisiones */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-fg">Revisiones</h2>
            {revisions && revisions.length > 0 && (
              <p className="text-xs text-faint mt-0.5">
                {revisions.length} {revisions.length === 1 ? 'revisión' : 'revisiones'}
              </p>
            )}
          </div>
          <NewRevisionForm
            projectId={projectId}
            templates={templateList}
            existingRevisions={existingRevs}
          />
        </div>

        {revError && (
          <div className="rounded-md border border-neg bg-neg-soft px-4 py-3 text-sm text-neg">
            Error al cargar revisiones: {revError.message}
          </div>
        )}

        {/* Estado vacío */}
        {!revError && (!revisions || revisions.length === 0) && (
          <div className="rounded-lg border border-dashed border-line bg-surface-2 py-14 text-center">
            <p className="text-sm font-medium text-fg">Sin revisiones</p>
            <p className="mt-1 text-xs text-muted">
              Creá la primera revisión con el botón &quot;+ Nueva revisión&quot;.
            </p>
          </div>
        )}

        {/* Lista de revisiones */}
        {revisions && revisions.length > 0 && (
          <div className="space-y-2">
            {revisions.map((rev) => {
              const revStatus = rev.status as RevisionStatus;
              return (
                <div
                  key={rev.id}
                  className="flex items-center justify-between gap-4 rounded-lg border border-line bg-surface-2 px-5 py-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-sm tabular-nums font-semibold text-fg shrink-0">
                      {fmtRev(rev.revision_number)}
                    </span>
                    {rev.name && (
                      <span className="text-sm text-muted truncate">{rev.name}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-[10px] font-medium border rounded px-1.5 py-0.5 ${REV_STATUS_STYLE[revStatus]}`}
                    >
                      {REV_STATUS_LABEL[revStatus]}
                    </span>
                    <span className="text-xs text-faint">{fmtDate(rev.created_at)}</span>
                    <Link
                      href={`/dashboard/oficina-tecnica/${projectId}/revisiones/${rev.id}`}
                      className="text-xs text-muted hover:text-fg font-medium transition-theme"
                    >
                      Abrir →
                    </Link>
                  </div>
                </div>
              );
            })}
          </div>
        )}

      </div>
    </div>
  );
}

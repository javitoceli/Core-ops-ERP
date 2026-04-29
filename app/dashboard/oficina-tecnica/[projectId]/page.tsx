import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { ProjectStatus, RevisionStatus } from '@/types';
import NewRevisionForm from './NewRevisionForm';

// ── Labels y estilos ─────────────────────────────────────────────────────────

const PROJECT_STATUS_LABEL: Record<ProjectStatus, string> = {
  activo: 'Activo',
  pausado: 'Pausado',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

const PROJECT_STATUS_STYLE: Record<ProjectStatus, string> = {
  activo: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  pausado: 'text-amber-700 bg-amber-50 border-amber-200',
  finalizado: 'text-gray-500 bg-gray-100 border-gray-200',
  cancelado: 'text-red-700 bg-red-50 border-red-200',
};

const REV_STATUS_LABEL: Record<RevisionStatus, string> = {
  borrador: 'Borrador',
  en_revision_tecnica: 'Rev. Técnica',
  en_revision_gerencial: 'Rev. Gerencial',
  aprobado: 'Aprobado',
  emitido: 'Emitido',
  aceptado: 'Aceptado',
  rechazado: 'Rechazado',
  recotizado: 'Recotizado',
  anulado: 'Anulado',
};

const REV_STATUS_STYLE: Record<RevisionStatus, string> = {
  borrador: 'text-gray-600 bg-gray-100 border-gray-200',
  en_revision_tecnica: 'text-blue-700 bg-blue-50 border-blue-200',
  en_revision_gerencial: 'text-purple-700 bg-purple-50 border-purple-200',
  aprobado: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  emitido: 'text-teal-700 bg-teal-50 border-teal-200',
  aceptado: 'text-green-700 bg-green-50 border-green-200',
  rechazado: 'text-red-700 bg-red-50 border-red-200',
  recotizado: 'text-amber-700 bg-amber-50 border-amber-200',
  anulado: 'text-gray-400 bg-gray-50 border-gray-200',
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
  const supabase = await createServerSupabaseClient();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!membership) redirect('/setup');

  // Proyecto — verifica que pertenece a la organización
  const { data: project } = await supabase
    .from('projects')
    .select('id, name, client, cotizante, description, status, created_at')
    .eq('id', projectId)
    .eq('organization_id', membership.organization_id)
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
      .eq('organization_id', membership.organization_id)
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
          className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-gray-700 mb-6"
        >
          ← Oficina Técnica
        </Link>

        {/* Encabezado del proyecto */}
        <div className="rounded-lg border border-gray-200 bg-white px-6 py-5 mb-8">
          <div className="flex items-start justify-between gap-4">
            <h1 className="text-xl font-semibold text-gray-900 leading-snug">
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
                <dt className="text-gray-400">Cliente</dt>
                <dd className="mt-0.5 text-gray-700 font-medium">{project.client}</dd>
              </div>
            )}
            {project.cotizante && (
              <div>
                <dt className="text-gray-400">Cotizante</dt>
                <dd className="mt-0.5 text-gray-700 font-medium">{project.cotizante}</dd>
              </div>
            )}
            <div>
              <dt className="text-gray-400">Creado</dt>
              <dd className="mt-0.5 text-gray-700 font-medium">{fmtDate(project.created_at)}</dd>
            </div>
            {project.description && (
              <div className="sm:col-span-3">
                <dt className="text-gray-400">Descripción</dt>
                <dd className="mt-0.5 text-gray-700">{project.description}</dd>
              </div>
            )}
          </dl>
        </div>

        {/* Sección revisiones */}
        <div className="flex items-center justify-between mb-4">
          <div>
            <h2 className="text-base font-semibold text-gray-900">Revisiones</h2>
            {revisions && revisions.length > 0 && (
              <p className="text-xs text-gray-400 mt-0.5">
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
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            Error al cargar revisiones: {revError.message}
          </div>
        )}

        {/* Estado vacío */}
        {!revError && (!revisions || revisions.length === 0) && (
          <div className="rounded-lg border border-dashed border-gray-200 bg-white py-14 text-center">
            <p className="text-sm font-medium text-gray-900">Sin revisiones</p>
            <p className="mt-1 text-xs text-gray-500">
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
                  className="flex items-center justify-between gap-4 rounded-lg border border-gray-200 bg-white px-5 py-3.5"
                >
                  <div className="flex items-center gap-3 min-w-0">
                    <span className="text-sm font-mono font-semibold text-gray-700 shrink-0">
                      {fmtRev(rev.revision_number)}
                    </span>
                    {rev.name && (
                      <span className="text-sm text-gray-600 truncate">{rev.name}</span>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-[10px] font-medium border rounded px-1.5 py-0.5 ${REV_STATUS_STYLE[revStatus]}`}
                    >
                      {REV_STATUS_LABEL[revStatus]}
                    </span>
                    <span className="text-xs text-gray-400">{fmtDate(rev.created_at)}</span>
                    <Link
                      href={`/dashboard/oficina-tecnica/${projectId}/revisiones/${rev.id}`}
                      className="text-xs text-gray-500 hover:text-gray-900 font-medium transition-colors"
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

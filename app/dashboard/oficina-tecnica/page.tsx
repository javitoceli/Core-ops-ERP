import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import type { ProjectStatus } from '@/types';
import NewProjectForm from './NewProjectForm';
import OtSubNav from './_components/OtSubNav';

const STATUS_LABEL: Record<ProjectStatus, string> = {
  activo: 'Activo',
  pausado: 'Pausado',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

const STATUS_STYLE: Record<ProjectStatus, string> = {
  activo: 'text-accent-ink bg-accent-soft border-transparent',
  pausado: 'text-warn bg-warn-soft border-transparent',
  finalizado: 'text-muted bg-raise border-transparent',
  cancelado: 'text-neg bg-neg-soft border-transparent',
};

export default async function OficinaTecnicaPage() {
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  const supabase = await createServerSupabaseClient();
  const { data: projects, error } = await supabase
    .from('projects')
    .select('id, name, client, cotizante, description, status, created_at')
    .eq('organization_id', orgId)
    .order('created_at', { ascending: false });

  return (
    <>
    <OtSubNav />
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl font-semibold text-fg">Proyectos</h1>
            <p className="mt-0.5 text-sm text-muted">Oficina Técnica</p>
          </div>
          <NewProjectForm />
        </div>

        {/* Error de carga */}
        {error && (
          <div className="rounded-md border border-neg bg-neg-soft px-4 py-3 text-sm text-neg">
            Error al cargar proyectos: {error.message}
          </div>
        )}

        {/* Estado vacío */}
        {!error && (!projects || projects.length === 0) && (
          <div className="rounded-lg border border-dashed border-line bg-surface-2 py-16 text-center">
            <p className="text-sm font-medium text-fg">Sin proyectos</p>
            <p className="mt-1 text-xs text-muted">
              Creá el primer proyecto con el botón &quot;+ Nuevo proyecto&quot;.
            </p>
          </div>
        )}

        {/* Lista */}
        {projects && projects.length > 0 && (
          <div className="space-y-2">
            {projects.map((project) => {
              const status = project.status as ProjectStatus;
              return (
                <Link
                  key={project.id}
                  href={`/dashboard/oficina-tecnica/${project.id}`}
                  className="flex items-start justify-between gap-4 rounded-lg border border-line bg-surface-2 px-5 py-4 hover:border-line-2 hover:shadow-sm transition-theme"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-fg truncate">
                      {project.name}
                    </p>
                    {(project.client || project.cotizante) && (
                      <p className="mt-0.5 text-xs text-muted">
                        {[project.client, project.cotizante ? `Cotizante: ${project.cotizante}` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {project.description && (
                      <p className="mt-1 text-xs text-faint line-clamp-1">
                        {project.description}
                      </p>
                    )}
                  </div>
                  <div className="flex items-center gap-3 shrink-0">
                    <span
                      className={`text-[10px] font-medium border rounded px-1.5 py-0.5 ${STATUS_STYLE[status]}`}
                    >
                      {STATUS_LABEL[status]}
                    </span>
                    <span className="text-xs text-faint">
                      {new Date(project.created_at).toLocaleDateString('es-AR', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      })}
                    </span>
                    <span className="text-xs text-faint">→</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

      </div>
    </div>
    </>
  );
}

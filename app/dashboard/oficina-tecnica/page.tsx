import Link from 'next/link';
import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { ProjectStatus } from '@/types';
import NewProjectForm from './NewProjectForm';

const STATUS_LABEL: Record<ProjectStatus, string> = {
  activo: 'Activo',
  pausado: 'Pausado',
  finalizado: 'Finalizado',
  cancelado: 'Cancelado',
};

const STATUS_STYLE: Record<ProjectStatus, string> = {
  activo: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  pausado: 'text-amber-700 bg-amber-50 border-amber-200',
  finalizado: 'text-gray-500 bg-gray-100 border-gray-200',
  cancelado: 'text-red-700 bg-red-50 border-red-200',
};

export default async function OficinaTecnicaPage() {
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

  const { data: projects, error } = await supabase
    .from('projects')
    .select('id, name, client, cotizante, description, status, created_at')
    .eq('organization_id', membership.organization_id)
    .order('created_at', { ascending: false });

  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-6">
          <div>
            <h1 className="text-xl font-semibold text-gray-900">Proyectos</h1>
            <p className="mt-0.5 text-sm text-gray-500">Oficina Técnica</p>
          </div>
          <NewProjectForm />
        </div>

        {/* Error de carga */}
        {error && (
          <div className="rounded-md border border-red-200 bg-red-50 px-4 py-3 text-sm text-red-700">
            Error al cargar proyectos: {error.message}
          </div>
        )}

        {/* Estado vacío */}
        {!error && (!projects || projects.length === 0) && (
          <div className="rounded-lg border border-dashed border-gray-200 bg-white py-16 text-center">
            <p className="text-sm font-medium text-gray-900">Sin proyectos</p>
            <p className="mt-1 text-xs text-gray-500">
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
                  className="flex items-start justify-between gap-4 rounded-lg border border-gray-200 bg-white px-5 py-4 hover:border-gray-300 hover:shadow-sm transition-colors"
                >
                  <div className="min-w-0">
                    <p className="text-sm font-medium text-gray-900 truncate">
                      {project.name}
                    </p>
                    {(project.client || project.cotizante) && (
                      <p className="mt-0.5 text-xs text-gray-500">
                        {[project.client, project.cotizante ? `Cotizante: ${project.cotizante}` : null]
                          .filter(Boolean)
                          .join(' · ')}
                      </p>
                    )}
                    {project.description && (
                      <p className="mt-1 text-xs text-gray-400 line-clamp-1">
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
                    <span className="text-xs text-gray-400">
                      {new Date(project.created_at).toLocaleDateString('es-AR', {
                        day: '2-digit',
                        month: '2-digit',
                        year: 'numeric',
                      })}
                    </span>
                    <span className="text-xs text-gray-400">→</span>
                  </div>
                </Link>
              );
            })}
          </div>
        )}

      </div>
    </div>
  );
}

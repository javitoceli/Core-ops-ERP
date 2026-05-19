'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

/**
 * Sub-navegación del módulo Oficina Técnica.
 * Aparece sólo en las rutas root del módulo (lista de proyectos y dashboard
 * de recetas). Dentro de un proyecto / revisión específica no se muestra
 * (eso tiene su propio breadcrumb).
 */
export default function OtSubNav() {
  const pathname = usePathname();

  const tabs = [
    { href: '/dashboard/oficina-tecnica',         label: 'Proyectos' },
    { href: '/dashboard/oficina-tecnica/recetas', label: 'Composiciones' },
  ];

  function isActive(href: string) {
    if (href === '/dashboard/oficina-tecnica') {
      // Activo solo en la lista de proyectos, no en /recetas ni en /[projectId].
      return pathname === '/dashboard/oficina-tecnica';
    }
    return pathname.startsWith(href);
  }

  return (
    <div className="border-b border-gray-200 bg-white">
      <div className="px-6">
        <nav className="flex gap-6">
          {tabs.map((tab) => {
            const active = isActive(tab.href);
            return (
              <Link
                key={tab.href}
                href={tab.href}
                className={[
                  'inline-flex items-center px-1 py-3 text-sm font-medium border-b-2 transition-colors',
                  active
                    ? 'border-gray-900 text-gray-900'
                    : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300',
                ].join(' ')}
              >
                {tab.label}
              </Link>
            );
          })}
        </nav>
      </div>
    </div>
  );
}

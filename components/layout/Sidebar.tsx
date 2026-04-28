'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';

type NavItem = {
  label: string;
  href: string;
  available: boolean;
};

const NAV_ITEMS: NavItem[] = [
  { label: 'Panel General',               href: '/dashboard',                  available: true  },
  { label: 'Oficina Técnica',             href: '/dashboard/oficina-tecnica',   available: true  },
  { label: 'Compras A — Cotización',      href: '/dashboard/compras-a',         available: true  },
  { label: 'Compras B — Obra',            href: '/dashboard/compras-b',         available: true  },
  { label: 'Gerencia',                    href: '/dashboard/gerencia',          available: true  },
  { label: 'Catálogo',                    href: '/dashboard/catalogo',          available: true  },
  { label: 'Pañol',                       href: '/dashboard/panol',             available: false },
  { label: 'Técnicos de Obra',            href: '/dashboard/tecnicos',          available: false },
];

interface SidebarProps {
  open: boolean;
  onClose: () => void;
}

export default function Sidebar({ open, onClose }: SidebarProps) {
  const pathname = usePathname();

  function isActive(href: string) {
    if (href === '/dashboard') return pathname === '/dashboard';
    return pathname.startsWith(href);
  }

  return (
    <>
      {/* Overlay mobile */}
      {open && (
        <div
          className="fixed inset-0 z-20 bg-black/20 lg:hidden"
          onClick={onClose}
        />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-30 flex w-60 flex-col bg-white border-r border-gray-200',
          'transition-transform duration-200 ease-in-out',
          'lg:static lg:translate-x-0 lg:z-auto',
          open ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        {/* Brand */}
        <div className="flex h-14 shrink-0 items-center px-5 border-b border-gray-100">
          <span className="text-sm font-bold text-gray-900 tracking-tight leading-tight">
            IEC Obras<br />
            <span className="font-normal text-gray-400">&amp; Servicios</span>
          </span>
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto py-3 px-2">
          <ul className="space-y-0.5">
            {NAV_ITEMS.map((item) => {
              if (!item.available) {
                return (
                  <li key={item.href}>
                    <span className="flex items-center justify-between rounded-md px-3 py-2">
                      <span className="text-xs text-gray-400">{item.label}</span>
                      <span className="text-[10px] text-gray-300 font-medium">Pronto</span>
                    </span>
                  </li>
                );
              }

              const active = isActive(item.href);
              return (
                <li key={item.href}>
                  <Link
                    href={item.href}
                    onClick={onClose}
                    className={[
                      'flex items-center rounded-md px-3 py-2 text-sm transition-colors',
                      active
                        ? 'bg-gray-100 text-gray-900 font-medium'
                        : 'text-gray-600 hover:bg-gray-50 hover:text-gray-900',
                    ].join(' ')}
                  >
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Footer */}
        <div className="shrink-0 border-t border-gray-100 px-5 py-3">
          <p className="text-[10px] text-gray-300">ERP MVP 01</p>
        </div>
      </aside>
    </>
  );
}

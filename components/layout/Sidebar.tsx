'use client';

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import {
  LayoutGrid,
  Calculator,
  ShoppingCart,
  Package,
  Handshake,
  Layers,
  Warehouse,
  HardHat,
  type LucideIcon,
} from 'lucide-react';

type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  available: boolean;
};

const NAV_ITEMS: NavItem[] = [
  { label: 'Panel General',          href: '/dashboard',                  icon: LayoutGrid,   available: true  },
  { label: 'Oficina Técnica',        href: '/dashboard/oficina-tecnica',  icon: Calculator,   available: true  },
  { label: 'Compras A — Cotización', href: '/dashboard/compras-a',        icon: ShoppingCart, available: true  },
  { label: 'Compras B — Obra',       href: '/dashboard/compras-b',        icon: Package,      available: true  },
  { label: 'Gerencia',               href: '/dashboard/gerencia',         icon: Handshake,    available: true  },
  { label: 'Catálogo',               href: '/dashboard/catalogo',         icon: Layers,       available: true  },
  { label: 'Pañol',                  href: '/dashboard/panol',            icon: Warehouse,    available: false },
  { label: 'Técnicos de Obra',       href: '/dashboard/tecnicos',         icon: HardHat,      available: false },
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
          className="fixed inset-0 z-20 bg-black/40 lg:hidden"
          onClick={onClose}
        />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-30 flex w-60 flex-col border-r border-line bg-surface',
          'transition-transform duration-200 ease-in-out',
          'lg:static lg:translate-x-0 lg:z-auto',
          open ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        {/* Brand */}
        <div className="flex h-14 shrink-0 items-center border-b border-line px-5">
          <Image
            src="/brand/iec-logo.png"
            alt="IEC Obras & Servicios"
            width={300}
            height={49}
            priority
            className="app-logo h-[22px] w-auto"
          />
        </div>

        {/* Nav */}
        <nav className="flex-1 overflow-y-auto px-3 py-3">
          <ul className="space-y-0.5">
            {NAV_ITEMS.map((item) => {
              const Icon = item.icon;

              if (!item.available) {
                return (
                  <li key={item.href}>
                    <span className="flex h-[42px] items-center gap-3 rounded-input px-3">
                      <Icon size={18} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />
                      <span className="text-ui-body text-faint">{item.label}</span>
                      <span className="ml-auto text-ui-label font-medium uppercase tracking-label text-faint">
                        Pronto
                      </span>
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
                    aria-current={active ? 'page' : undefined}
                    className={[
                      'relative flex h-[42px] items-center gap-3 rounded-input px-3 text-ui-body transition-theme duration-200',
                      active
                        ? 'bg-[linear-gradient(90deg,var(--nav-on),transparent_72%)] font-semibold text-fg'
                        : 'text-muted hover:bg-raise hover:text-fg',
                    ].join(' ')}
                  >
                    {active && (
                      <span
                        aria-hidden
                        className="absolute -left-3 top-1/2 h-[22px] w-[3px] -translate-y-1/2 rounded-r bg-accent animate-navglow"
                      />
                    )}
                    <Icon
                      size={18}
                      strokeWidth={2}
                      className={`shrink-0 ${active ? 'text-accent-ink' : 'text-faint'}`}
                      aria-hidden
                    />
                    {item.label}
                  </Link>
                </li>
              );
            })}
          </ul>
        </nav>

        {/* Footer */}
        <div className="shrink-0 border-t border-line px-5 py-3">
          <p className="text-ui-label uppercase tracking-label text-faint">ERP MVP 01</p>
        </div>
      </aside>
    </>
  );
}

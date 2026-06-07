'use client';

import Link from 'next/link';
import { Table2, LayoutGrid, Layers, CalendarClock, User, Settings, type LucideIcon } from 'lucide-react';

type RailKey = 'home' | 'computo' | 'compuestos' | 'obra' | 'perfil' | 'config';

type RailItem = {
  key: RailKey;
  label: string;
  href: string;
  icon: LucideIcon;
  disabled?: boolean;
};

const ITEMS: RailItem[] = [
  { key: 'home',       label: 'Inicio',                    href: '/dashboard',                   icon: LayoutGrid },
  { key: 'computo',    label: 'Cómputo',                   href: '#',                            icon: Table2 },
  { key: 'compuestos', label: 'Ítems compuestos',          href: '/dashboard/oficina-tecnica/recetas', icon: Layers },
  { key: 'obra',       label: 'Coordinación de Obra',      href: '#',                            icon: CalendarClock, disabled: true },
];

function RailIcon({ item, active }: { item: RailItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <div className="group relative flex justify-center">
      <span
        className={[
          'relative flex h-9 w-9 items-center justify-center rounded-btn transition-theme duration-200',
          item.disabled
            ? 'text-faint/40 cursor-default'
            : active
              ? 'text-accent-ink'
              : 'text-faint hover:text-fg hover:bg-raise',
        ].join(' ')}
      >
        {active && (
          <span
            aria-hidden
            className="absolute -left-[11px] top-1/2 h-[22px] w-[3px] -translate-y-1/2 rounded-r bg-accent animate-navglow"
          />
        )}
        <Icon size={19} strokeWidth={2} aria-hidden />
      </span>
      {/* Tooltip */}
      <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-input border border-line-2 bg-card px-2 py-1 text-ui-sm text-fg opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100">
        {item.label}{item.disabled ? ' · Pronto' : ''}
      </span>
    </div>
  );
}

export default function IconRail({ activeKey }: { activeKey: RailKey }) {
  return (
    <nav
      aria-label="Áreas"
      className="flex w-[52px] shrink-0 flex-col items-center border-r border-line bg-surface py-3"
    >
      {/* Marca colapsada — placeholder "IEC" hasta tener el SVG vectorizado */}
      <div className="mb-4 flex h-[30px] w-[30px] items-center justify-center rounded-input bg-cta-bg text-ui-sm font-bold tracking-ui-tight text-accent app-logo">
        IEC
      </div>

      <div className="flex flex-1 flex-col items-center gap-1.5">
        {ITEMS.map((item) =>
          item.disabled || item.key === activeKey ? (
            <RailIcon key={item.key} item={item} active={item.key === activeKey} />
          ) : (
            <Link key={item.key} href={item.href} aria-label={item.label}>
              <RailIcon item={item} active={false} />
            </Link>
          ),
        )}
      </div>

      <div className="flex flex-col items-center gap-1.5 border-t border-line pt-3">
        <RailIcon item={{ key: 'perfil', label: 'Perfil', href: '#', icon: User }} active={false} />
        <RailIcon item={{ key: 'config', label: 'Configuración', href: '#', icon: Settings }} active={false} />
      </div>
    </nav>
  );
}

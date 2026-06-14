'use client';

// ── components/layout/Sidebar.tsx ────────────────────────────────────────────
// Sidebar derivado de la fuente única `lib/nav` (Cambios 1 y 2). Arma una barra
// distinta según la vista activa (NavViewContext):
//  - Vista ADMIN: todas las áreas; la activa despliega sus sub-items (cascada).
//  - Vista de ÁREA: sólo los items de esa área, en plano; su "Inicio" ocupa el
//    lugar que en admin tiene el Panel General.
// Las áreas en construcción (`enabled: false`) se muestran como "Pronto".

import Image from 'next/image';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import type { LucideIcon } from 'lucide-react';
import { NAV_AREAS } from '@/lib/nav/config';
import { activeAreaId, activeItemHref } from '@/lib/nav/match';
import type { NavArea } from '@/lib/nav/types';
import { useNavView } from './NavViewContext';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
}

export default function Sidebar({ open, onClose }: SidebarProps) {
  const pathname = usePathname();
  const { view } = useNavView();

  const currentAreaId = activeAreaId(pathname);
  const activeHref = activeItemHref(pathname);
  const areaInView = view === 'admin' ? null : NAV_AREAS.find((a) => a.id === view) ?? null;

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
          {areaInView ? (
            <AreaView area={areaInView} activeHref={activeHref} onNavigate={onClose} />
          ) : (
            <AdminView
              currentAreaId={currentAreaId}
              activeHref={activeHref}
              onNavigate={onClose}
            />
          )}
        </nav>

        {/* Footer */}
        <div className="shrink-0 border-t border-line px-5 py-3">
          <p className="text-ui-label uppercase tracking-label text-faint">ERP MVP 01</p>
        </div>
      </aside>
    </>
  );
}

/* ── Vista ADMIN: todas las áreas; la activa despliega sus sub-items ────────── */

function AdminView({
  currentAreaId,
  activeHref,
  onNavigate,
}: {
  currentAreaId: string | null;
  activeHref: string | null;
  onNavigate: () => void;
}) {
  return (
    <ul className="space-y-0.5">
      {NAV_AREAS.map((area) => {
        if (!area.enabled) {
          return <ComingSoonRow key={area.id} label={area.label} icon={area.icon} />;
        }

        const landing = area.items[0];
        if (!landing) return null;

        const isCurrentArea = currentAreaId === area.id;
        // Sub-items (todo menos "Inicio") se revelan al estar en el área.
        const subItems = area.items.slice(1);

        return (
          <li key={area.id}>
            <NavRow
              href={landing.href}
              label={area.label}
              icon={area.icon}
              active={activeHref === landing.href}
              onNavigate={onNavigate}
            />

            {isCurrentArea && subItems.length > 0 && (
              <ul className="mt-0.5 space-y-0.5">
                {subItems.map((item) => (
                  <li key={item.href}>
                    <NavRow
                      href={item.href}
                      label={item.label}
                      icon={item.icon}
                      active={activeHref === item.href}
                      onNavigate={onNavigate}
                      indented
                    />
                  </li>
                ))}
              </ul>
            )}
          </li>
        );
      })}
    </ul>
  );
}

/* ── Vista de ÁREA: sólo los items del área, en plano ──────────────────────── */

function AreaView({
  area,
  activeHref,
  onNavigate,
}: {
  area: NavArea;
  activeHref: string | null;
  onNavigate: () => void;
}) {
  return (
    <>
      <p className="px-3 pb-2 text-ui-label uppercase tracking-label text-faint">{area.label}</p>
      <ul className="space-y-0.5">
        {area.items.map((item) => (
          <li key={item.href}>
            <NavRow
              href={item.href}
              label={item.label}
              icon={item.icon}
              active={activeHref === item.href}
              onNavigate={onNavigate}
            />
          </li>
        ))}
      </ul>
    </>
  );
}

/* ── Fila de navegación (link) ─────────────────────────────────────────────── */

function NavRow({
  href,
  label,
  icon: Icon,
  active,
  onNavigate,
  indented = false,
}: {
  href: string;
  label: string;
  icon: LucideIcon;
  active: boolean;
  onNavigate: () => void;
  indented?: boolean;
}) {
  return (
    <Link
      href={href}
      onClick={onNavigate}
      aria-current={active ? 'page' : undefined}
      className={[
        'relative flex items-center gap-3 rounded-input text-ui-body transition-theme duration-200',
        indented ? 'h-[38px] pl-11 pr-3' : 'h-[42px] px-3',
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
        size={indented ? 16 : 18}
        strokeWidth={2}
        className={`shrink-0 ${active ? 'text-accent-ink' : 'text-faint'}`}
        aria-hidden
      />
      {label}
    </Link>
  );
}

/* ── Fila de área en construcción ("Pronto") ───────────────────────────────── */

function ComingSoonRow({ label, icon: Icon }: { label: string; icon: LucideIcon }) {
  return (
    <li>
      <span className="flex h-[42px] items-center gap-3 rounded-input px-3">
        <Icon size={18} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />
        <span className="text-ui-body text-faint">{label}</span>
        <span className="ml-auto text-ui-label font-medium uppercase tracking-label text-faint">
          Pronto
        </span>
      </span>
    </li>
  );
}

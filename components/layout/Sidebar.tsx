'use client';

// ── components/layout/Sidebar.tsx ────────────────────────────────────────────
// Navegación del dashboard derivada de la fuente única `lib/nav`. Patrón de
// navegación de área (Design System §7 "App shell"):
//  - RAIL GLOBAL icon-only (izq., ~52px): marca "IEC" arriba + un ícono por área.
//    El área activa lleva la regla de acento con respiración; las áreas en
//    construcción (`enabled:false`) se ven atenuadas con tooltip "Pronto". Es el
//    mismo lenguaje que el icon-rail de Oficina Técnica.
//  - COLUMNA DE NAV DEL ÁREA (der., expandida): las pestañas del área activa
//    (su "Inicio" + secciones). Los items `disabled` se ven atenuados con
//    "Pronto" y no navegan.
// El selector dev "Ver como…" (NavViewContext) restringe el rail a la única área
// previsualizada y fija su columna; en producción la vista es siempre admin.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { NAV_AREAS } from '@/lib/nav/config';
import { activeAreaId, activeItemHref, areaLanding, getArea } from '@/lib/nav/match';
import type { NavArea, NavItem } from '@/lib/nav/types';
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

  // Rail global: en admin se ven todas las áreas; en preview de área, sólo esa
  // (simula al usuario que sólo tiene acceso a ese mundo).
  const railAreas = view === 'admin' ? NAV_AREAS : NAV_AREAS.filter((a) => a.id === view);

  // Columna de nav: el área previsualizada, o la activa por pathname, o el Panel
  // General como fallback.
  const columnArea: NavArea | null =
    (view !== 'admin' ? getArea(view) ?? null : null) ??
    (currentAreaId ? getArea(currentAreaId) ?? null : null) ??
    getArea('panel-general') ??
    null;

  return (
    <>
      {/* Overlay mobile */}
      {open && (
        <div className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={onClose} />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-30 flex border-r border-line bg-surface',
          'transition-transform duration-200 ease-in-out',
          'lg:static lg:translate-x-0 lg:z-auto',
          open ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        <GlobalRail areas={railAreas} currentAreaId={currentAreaId} onNavigate={onClose} />
        <AreaColumn area={columnArea} activeHref={activeHref} onNavigate={onClose} />
      </aside>
    </>
  );
}

/* ── Rail global icon-only (áreas) ─────────────────────────────────────────── */

function GlobalRail({
  areas,
  currentAreaId,
  onNavigate,
}: {
  areas: NavArea[];
  currentAreaId: string | null;
  onNavigate: () => void;
}) {
  return (
    <nav
      aria-label="Áreas"
      className="flex w-[52px] shrink-0 flex-col items-center border-r border-line bg-surface py-3"
    >
      {/* Marca colapsada — "IEC" chico (no el logo grande); enlaza al Panel General. */}
      <Link
        href="/dashboard"
        onClick={onNavigate}
        aria-label="IEC · Panel General"
        className="mb-4 flex h-[30px] w-[30px] items-center justify-center rounded-input bg-cta-bg text-ui-sm font-bold tracking-ui-tight text-accent transition-theme duration-200 hover:brightness-110"
      >
        IEC
      </Link>

      <div className="flex flex-1 flex-col items-center gap-1.5">
        {areas.map((area) => (
          <RailIcon
            key={area.id}
            area={area}
            active={area.id === currentAreaId}
            onNavigate={onNavigate}
          />
        ))}
      </div>
    </nav>
  );
}

function RailIcon({
  area,
  active,
  onNavigate,
}: {
  area: NavArea;
  active: boolean;
  onNavigate: () => void;
}) {
  const Icon = area.icon;
  const landing = areaLanding(area);
  const inner = (
    <div className="group relative flex justify-center">
      <span
        className={[
          'relative flex h-9 w-9 items-center justify-center rounded-btn transition-theme duration-200',
          !area.enabled
            ? 'text-faint/40 cursor-default'
            : active
              ? 'text-accent-ink'
              : 'text-faint hover:bg-raise hover:text-fg',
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
      {/* Tooltip a la derecha (por encima de todo). */}
      <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-input border border-line-2 bg-card px-2 py-1 text-ui-sm text-fg opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100">
        {area.label}
        {!area.enabled ? ' · Pronto' : ''}
      </span>
    </div>
  );

  if (!area.enabled || !landing) {
    return <span aria-label={area.label}>{inner}</span>;
  }
  return (
    <Link
      href={landing}
      onClick={onNavigate}
      aria-label={area.label}
      aria-current={active ? 'page' : undefined}
    >
      {inner}
    </Link>
  );
}

/* ── Columna de nav del área (pestañas) ────────────────────────────────────── */

function AreaColumn({
  area,
  activeHref,
  onNavigate,
}: {
  area: NavArea | null;
  activeHref: string | null;
  onNavigate: () => void;
}) {
  return (
    <div className="flex w-[196px] shrink-0 flex-col">
      <nav className="flex-1 overflow-y-auto px-3 py-3">
        {area && (
          <>
            <p className="px-3 pb-2 text-ui-label uppercase tracking-label text-faint">
              {area.label}
            </p>
            <ul className="space-y-0.5">
              {area.items.map((item) => (
                <li key={item.disabled ? `disabled-${item.label}` : item.href}>
                  <AreaNavRow
                    item={item}
                    active={!item.disabled && activeHref === item.href}
                    onNavigate={onNavigate}
                  />
                </li>
              ))}
            </ul>
          </>
        )}
      </nav>
      <div className="shrink-0 border-t border-line px-5 py-3">
        <p className="text-ui-label uppercase tracking-label text-faint">ERP MVP 01</p>
      </div>
    </div>
  );
}

function AreaNavRow({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.icon;

  // Pestaña deshabilitada (en construcción): atenuada, no-clickeable, con "Pronto".
  if (item.disabled) {
    return (
      <span className="flex h-[42px] cursor-default items-center gap-3 rounded-input px-3">
        <Icon size={18} strokeWidth={2} className="shrink-0 text-faint/50" aria-hidden />
        <span className="text-ui-body text-faint/70">{item.label}</span>
        <span className="ml-auto text-ui-label font-medium uppercase tracking-label text-faint">
          Pronto
        </span>
      </span>
    );
  }

  return (
    <Link
      href={item.href}
      onClick={onNavigate}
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
  );
}

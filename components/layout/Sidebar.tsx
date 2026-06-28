'use client';

// ── components/layout/Sidebar.tsx ────────────────────────────────────────────
// Navegación del dashboard de DOS ESTADOS (Design System §7 "nav del área"),
// derivada de la fuente única `lib/nav`. Una sola columna de navegación —la del
// área activa— que cambia de forma según dónde estás:
//  · LANDING del área (Inicio): columna ANCHA, logo "IEC" grande arriba, las
//    pestañas del área con ÍCONO + nombre completo. Es el menú del área.
//  · DENTRO de una pantalla (Precios/Catálogo/Solicitudes…): la columna COLAPSA
//    a un rail de íconos ("IEC" chico arriba + un ícono por pestaña, con tooltip
//    al hover). El contenido pasa a ser primario. Dos columnas, no tres.
// El cruce ENTRE áreas vive en el Panel General (hub con tarjetas); el logo "IEC"
// siempre vuelve ahí. El selector dev "Ver como…" (flotante, fuera de la barra —
// ver AppShell) fija qué área se previsualiza.

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { activeAreaId, activeItemHref, areaLanding, getArea } from '@/lib/nav/match';
import type { NavArea, NavItem } from '@/lib/nav/types';
import { useNavView } from './NavViewContext';
import AccountMenu from './AccountMenu';

interface SidebarProps {
  open: boolean;
  onClose: () => void;
  userEmail: string | null;
}

export default function Sidebar({ open, onClose, userEmail }: SidebarProps) {
  const pathname = usePathname();
  const { view } = useNavView();

  const currentAreaId = activeAreaId(pathname);
  const activeHref = activeItemHref(pathname);

  // Área cuya navegación se muestra: la previsualizada (dev), o la activa por
  // pathname, o el Panel General como fallback.
  const area: NavArea | null =
    (view !== 'admin' ? getArea(view) ?? null : null) ??
    (currentAreaId ? getArea(currentAreaId) ?? null : null) ??
    getArea('panel-general') ??
    null;

  const landing = area ? areaLanding(area) : null;
  // Expandida en la landing del área; colapsada dentro de cualquier pantalla más
  // profunda del área.
  const expanded = !!landing && pathname === landing;

  return (
    <>
      {/* Overlay mobile */}
      {open && (
        <div className="fixed inset-0 z-20 bg-black/40 lg:hidden" onClick={onClose} />
      )}

      <aside
        className={[
          'fixed inset-y-0 left-0 z-30 flex flex-col border-r border-line bg-surface',
          'transition-transform duration-200 ease-in-out',
          'lg:static lg:translate-x-0 lg:z-auto',
          expanded ? 'w-[232px]' : 'w-[56px]',
          open ? 'translate-x-0' : '-translate-x-full',
        ].join(' ')}
      >
        {area &&
          (expanded ? (
            <AreaNavExpanded area={area} activeHref={activeHref} onNavigate={onClose} userEmail={userEmail} />
          ) : (
            <AreaNavCollapsed area={area} activeHref={activeHref} onNavigate={onClose} userEmail={userEmail} />
          ))}
      </aside>
    </>
  );
}

/* ── Estado EXPANDIDO (landing del área) ───────────────────────────────────── */

function AreaNavExpanded({
  area,
  activeHref,
  onNavigate,
  userEmail,
}: {
  area: NavArea;
  activeHref: string | null;
  onNavigate: () => void;
  userEmail: string | null;
}) {
  return (
    <>
      {/* Marca grande — siempre vuelve al Panel General (hub entre áreas). */}
      <Link
        href="/dashboard"
        onClick={onNavigate}
        aria-label="IEC · Panel General"
        className="flex h-16 shrink-0 items-center px-5 transition-theme"
      >
        <span className="app-logo text-2xl font-extrabold tracking-ui-tight text-fg">IEC</span>
      </Link>

      <nav aria-label={area.label} className="flex-1 overflow-y-auto px-3 pb-3">
        <p className="px-3 pb-2 text-ui-label uppercase tracking-label text-faint">{area.label}</p>
        <ul className="space-y-0.5">
          {area.items.map((item) => (
            <li key={item.disabled ? `disabled-${item.label}` : item.href}>
              <ExpandedRow
                item={item}
                active={!item.disabled && activeHref === item.href}
                onNavigate={onNavigate}
              />
            </li>
          ))}
        </ul>
      </nav>

      {/* Control de cuenta al pie (tema + cerrar sesión + configuración). */}
      <div className="shrink-0 border-t border-line px-3 py-2.5">
        <AccountMenu email={userEmail} collapsed={false} />
      </div>
    </>
  );
}

function ExpandedRow({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.icon;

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

/* ── Estado COLAPSADO (dentro de una pantalla) ─────────────────────────────── */

function AreaNavCollapsed({
  area,
  activeHref,
  onNavigate,
  userEmail,
}: {
  area: NavArea;
  activeHref: string | null;
  onNavigate: () => void;
  userEmail: string | null;
}) {
  return (
    <>
      {/* Marca chica — vuelve al Panel General. */}
      <div className="flex h-16 shrink-0 items-center justify-center">
        <Link
          href="/dashboard"
          onClick={onNavigate}
          aria-label="IEC · Panel General"
          className="flex h-[30px] w-[30px] items-center justify-center rounded-input bg-cta-bg text-ui-sm font-bold tracking-ui-tight text-accent transition-theme duration-200 hover:brightness-110"
        >
          IEC
        </Link>
      </div>

      <nav
        aria-label={area.label}
        className="flex flex-1 flex-col items-center gap-1.5 px-1.5 pb-3"
      >
        {area.items.map((item) => (
          <CollapsedIcon
            key={item.disabled ? `disabled-${item.label}` : item.href}
            item={item}
            active={!item.disabled && activeHref === item.href}
            onNavigate={onNavigate}
          />
        ))}
      </nav>

      {/* Control de cuenta al pie del rail (mismo control que en expandido). */}
      <div className="flex shrink-0 justify-center border-t border-line px-1.5 py-2.5">
        <AccountMenu email={userEmail} collapsed />
      </div>
    </>
  );
}

function CollapsedIcon({
  item,
  active,
  onNavigate,
}: {
  item: NavItem;
  active: boolean;
  onNavigate: () => void;
}) {
  const Icon = item.icon;

  const inner = (
    <div className="group relative flex w-full justify-center">
      <span
        className={[
          'relative flex h-9 w-9 items-center justify-center rounded-btn transition-theme duration-200',
          item.disabled
            ? 'cursor-default text-faint/40'
            : active
              ? 'bg-nav-on text-accent-ink'
              : 'text-faint hover:bg-raise hover:text-fg',
        ].join(' ')}
      >
        {active && (
          <span
            aria-hidden
            className="absolute -left-[10px] top-1/2 h-[22px] w-[3px] -translate-y-1/2 rounded-r bg-accent animate-navglow"
          />
        )}
        <Icon size={19} strokeWidth={2} aria-hidden />
      </span>
      {/* Tooltip a la derecha — por encima de todo (z alto, sin overflow que lo recorte). */}
      <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-input border border-line-2 bg-card px-2 py-1 text-ui-sm text-fg opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100">
        {item.label}
        {item.disabled ? ' · Pronto' : ''}
      </span>
    </div>
  );

  if (item.disabled) {
    return <span aria-label={item.label}>{inner}</span>;
  }
  return (
    <Link
      href={item.href}
      onClick={onNavigate}
      aria-label={item.label}
      aria-current={active ? 'page' : undefined}
      className="w-full"
    >
      {inner}
    </Link>
  );
}

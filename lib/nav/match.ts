// ── lib/nav/match.ts ─────────────────────────────────────────────────────────
// Helpers de "ítem/área activa" derivados de la config. Se basan en el pathname
// y eligen el mejor match por prefijo más largo, para que un landing (p. ej.
// `/dashboard/oficina-tecnica`) no quede activo cuando estás en una sub-ruta
// más específica (`/dashboard/oficina-tecnica/recetas`).

import { NAV_AREAS } from './config';
import type { AreaId, NavArea } from './types';

/** ¿El pathname cae bajo `href`? `/dashboard` matchea sólo exacto (es el landing
 *  del Panel General y prefijo de todo lo demás). */
export function hrefMatchesPath(pathname: string, href: string): boolean {
  if (href === '/dashboard') return pathname === '/dashboard';
  return pathname === href || pathname.startsWith(`${href}/`);
}

/** Href del item con el prefijo coincidente más largo (mejor match), o `null`. */
export function activeItemHref(pathname: string): string | null {
  let best: string | null = null;
  for (const area of NAV_AREAS) {
    for (const item of area.items) {
      if (hrefMatchesPath(pathname, item.href)) {
        if (best === null || item.href.length > best.length) best = item.href;
      }
    }
  }
  return best;
}

/** Id del área dueña del item activo (mejor match), o `null`. */
export function activeAreaId(pathname: string): AreaId | null {
  const href = activeItemHref(pathname);
  if (href === null) return null;
  const area = NAV_AREAS.find((a) => a.items.some((it) => it.href === href));
  return area?.id ?? null;
}

/** Landing (inicio) de un área: href de su primer item, o `null` si no tiene
 *  navegación (áreas en construcción). */
export function areaLanding(area: NavArea): string | null {
  return area.items[0]?.href ?? null;
}

/** Busca un área por id. */
export function getArea(id: AreaId): NavArea | undefined {
  return NAV_AREAS.find((a) => a.id === id);
}

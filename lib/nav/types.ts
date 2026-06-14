// ── lib/nav/types.ts ─────────────────────────────────────────────────────────
// Tipos de la fuente única de navegación (Cambio 1 — nav por área/rol).
// El sidebar y el selector de previsualización se derivan SIEMPRE de esta capa;
// ninguna pantalla hardcodea áreas ni rutas. Andamiaje listo-para-permisos:
// hoy NO hay enforcement de acceso — sólo deriva qué nav se muestra.

import type { LucideIcon } from 'lucide-react';

/** Identificador estable de cada área. No es un nombre de producto (el rename
 *  a nombres definitivos es una pasada futura aparte). */
export type AreaId =
  | 'panel-general'
  | 'oficina-tecnica'
  | 'compras-a'
  | 'compras-b'
  | 'gerencia'
  | 'catalogo'
  | 'panol'
  | 'tecnicos';

/** Item de navegación interno de un área. `href` apunta SIEMPRE a una ruta real
 *  ya existente en `app/`. */
export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
};

/** Un área del ERP con su navegación interna. */
export type NavArea = {
  id: AreaId;
  label: string;
  icon: LucideIcon;
  /** `false` → área en construcción: se muestra como "Pronto", deshabilitada y
   *  sin navegación accesible. */
  enabled: boolean;
  /** Navegación interna del área. El primer item es siempre "Inicio" (landing).
   *  Áreas en construcción quedan con `items: []`. Extensible: agregar items
   *  acá los hace aparecer en el sidebar sin tocar componentes. */
  items: NavItem[];
};

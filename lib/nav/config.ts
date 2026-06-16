// ── lib/nav/config.ts ────────────────────────────────────────────────────────
// Fuente ÚNICA de la navegación del ERP (Cambio 1). El sidebar (admin y vista de
// área) y el selector dev de previsualización leen exclusivamente de acá.
//
// Reglas de poblado:
//  - Universo de áreas = las que el sidebar mostraba históricamente.
//  - Cada `href` es una ruta REAL ya existente en `app/`. No se inventan
//    secciones ni pantallas: donde un área aún no tiene navegación interna
//    propia, queda sólo su "Inicio" (landing actual).
//  - El primer item de cada área habilitada es "Inicio" → su landing.

import {
  LayoutGrid,
  Calculator,
  ShoppingCart,
  Package,
  Handshake,
  Layers,
  Warehouse,
  HardHat,
  Home,
  Tags,
  FileText,
} from 'lucide-react';
import type { NavArea } from './types';

export const NAV_AREAS: NavArea[] = [
  {
    id: 'panel-general',
    label: 'Panel General',
    icon: LayoutGrid,
    enabled: true,
    items: [{ label: 'Inicio', href: '/dashboard', icon: Home }],
  },
  {
    id: 'oficina-tecnica',
    label: 'Oficina Técnica',
    icon: Calculator,
    enabled: true,
    items: [
      { label: 'Inicio', href: '/dashboard/oficina-tecnica', icon: Home },
      { label: 'Ítems compuestos', href: '/dashboard/oficina-tecnica/recetas', icon: Layers },
    ],
  },
  {
    id: 'compras-a',
    label: 'Compras A — Cotización',
    icon: ShoppingCart,
    enabled: true,
    items: [
      { label: 'Inicio', href: '/dashboard/compras-a', icon: Home },
      { label: 'Precios', href: '/dashboard/compras-a/precios', icon: Tags },
      // Catálogo es pestaña de Compras A (la ruta /dashboard/catalogo sigue
      // existiendo; se accede sólo desde acá — ya no es área del rail).
      { label: 'Catálogo', href: '/dashboard/catalogo', icon: Layers },
      // Solicitudes: se diseña en otra etapa. Atenuada/no-clickeable por ahora.
      { label: 'Solicitudes', href: '#', icon: FileText, disabled: true },
    ],
  },
  {
    id: 'compras-b',
    label: 'Compras B — Obra',
    icon: Package,
    enabled: true,
    items: [{ label: 'Inicio', href: '/dashboard/compras-b', icon: Home }],
  },
  {
    id: 'gerencia',
    label: 'Gerencia',
    icon: Handshake,
    enabled: true,
    items: [{ label: 'Inicio', href: '/dashboard/gerencia', icon: Home }],
  },
  {
    id: 'panol',
    label: 'Pañol',
    icon: Warehouse,
    enabled: false,
    items: [],
  },
  {
    id: 'tecnicos',
    label: 'Técnicos de Obra',
    icon: HardHat,
    enabled: false,
    items: [],
  },
];

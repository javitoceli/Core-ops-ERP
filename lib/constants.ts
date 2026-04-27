import type {
  UserRole,
  ProjectStatus,
  RevisionStatus,
  CostType,
  PriceMode,
  PendingReason,
} from '@/types';

// ── Plantilla visual de cómputo ──────────────────────────────────────────────
// Estructura inicial para IEC (electricidad). En el futuro vendrá de
// load_templates / load_template_subcategories configurables por organización.

export type ComputeSubcategoryTemplate = {
  id: string;
  label: string;
};

export type ComputeGroupTemplate = {
  id: string;
  label: string;
  costType: CostType;
  subcategories: ComputeSubcategoryTemplate[];
};

export const COMPUTE_TEMPLATE_DEFAULT: ComputeGroupTemplate[] = [
  {
    id: 'materiales',
    label: 'Materiales',
    costType: 'material',
    subcategories: [
      { id: 'canalizacion', label: 'Canalización' },
      { id: 'cables', label: 'Cables' },
      { id: 'modulos', label: 'Módulos' },
      { id: 'cajas_paso', label: 'Cajas de Paso' },
      { id: 'artefactos', label: 'Artefactos' },
      { id: 'tableros', label: 'Tableros y Protecciones' },
      { id: 'pat', label: 'Protección Atmosférica / PAT' },
    ],
  },
  {
    id: 'mano_de_obra',
    label: 'Mano de Obra',
    costType: 'labor',
    subcategories: [
      { id: 'mano_de_obra', label: 'Mano de Obra' },
    ],
  },
];

// ── Enum arrays ──────────────────────────────────────────────────────────────

export const USER_ROLES: UserRole[] = [
  'admin',
  'oficina_tecnica',
  'compras',
  'gerencia',
];

export const PROJECT_STATUSES: ProjectStatus[] = [
  'activo',
  'pausado',
  'finalizado',
  'cancelado',
];

export const REVISION_STATUSES: RevisionStatus[] = [
  'borrador',
  'en_revision_tecnica',
  'en_revision_gerencial',
  'aprobado',
  'emitido',
  'aceptado',
  'rechazado',
  'recotizado',
  'anulado',
];

export const REVISION_EDITABLE_STATUSES: RevisionStatus[] = [
  'borrador',
  'en_revision_tecnica',
  'en_revision_gerencial',
];

export const REVISION_LOCKED_STATUSES: RevisionStatus[] = [
  'aprobado',
  'emitido',
  'aceptado',
  'rechazado',
  'recotizado',
  'anulado',
];

export const COST_TYPES: CostType[] = [
  'material',
  'labor',
  'service',
  'equipment',
  'subcontract',
];

export const PRICE_MODES: PriceMode[] = ['auto', 'forzado'];

export const PENDING_REASONS: PendingReason[] = [
  'sin_precio',
  'precio_cero',
  'varios',
  'precio_vencido',
];

// ── Dashboard ────────────────────────────────────────────────────────────────

export type DashboardArea = {
  id: string;
  title: string;
  description: string;
  href: string;
  available: boolean;
};

export const DASHBOARD_AREAS: DashboardArea[] = [
  {
    id: 'oficina_tecnica',
    title: 'Oficina Técnica',
    description: 'Cómputo, presupuestos y revisiones de proyectos.',
    href: '/dashboard/oficina-tecnica',
    available: true,
  },
  {
    id: 'compras_a',
    title: 'Compras A — Precios para Cotizar',
    description: 'Búsqueda rápida y carga de precios para armar presupuestos.',
    href: '/dashboard/compras-a',
    available: true,
  },
  {
    id: 'compras_b',
    title: 'Compras B — Compras para Obra',
    description: 'Compras reales cuando la obra fue aceptada.',
    href: '/dashboard/compras-b',
    available: true,
  },
  {
    id: 'gerencia',
    title: 'Gerencia',
    description: 'Resúmenes económicos, estados y alertas por proyecto.',
    href: '/dashboard/gerencia',
    available: true,
  },
  {
    id: 'panol',
    title: 'Pañol',
    description: 'Stock y movimientos de materiales en obra.',
    href: '/dashboard/panol',
    available: false,
  },
  {
    id: 'tecnicos',
    title: 'Técnicos de Obra',
    description: 'App mobile para relevamientos y avance en campo.',
    href: '/dashboard/tecnicos',
    available: false,
  },
];

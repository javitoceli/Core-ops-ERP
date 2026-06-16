import type {
  UserRole,
  ProjectStatus,
  RevisionStatus,
  CostType,
  PriceMode,
  PendingReason,
} from '@/types';

// ── Plantilla de cómputo ──────────────────────────────────────────────────────
//
// ComputeSection es la unidad de renderizado en el workspace de OT.
// En runtime se construye desde load_template_subcategories + catalog_categories.
// Si la org no tiene plantilla configurada, se usa COMPUTE_TEMPLATE_DEFAULT como
// fallback (deuda técnica — ver ADR-014).

export type ComputeSection = {
  key: string;               // budget_items.subcategory_key; UUID si viene de DB, string si es fallback
  label: string;             // display label de la tarjeta
  costType: CostType;        // clasifica para split Materiales / Mano de Obra
  catalogCategoryId: string | null; // catalog_categories.id (null en fallback)
  /** id de la fila en budget_revision_compute_sections — null en fallback legacy */
  sectionId?: string | null;
  /** % "Varios" aplicado al subtotal de la categoría dentro de cada tipología.
   *  Default: 0.15 para material, 0 para labor (ver migración 017). */
  variosPct?: number;
};

// ── Grupos de display (agrupa ComputeSection por costType) ────────────────────
export const COST_TYPE_GROUP_LABEL: Partial<Record<CostType, string>> = {
  material:    'Materiales',
  labor:       'Mano de Obra',
  service:     'Servicios',
  equipment:   'Equipos',
  subcontract: 'Subcontratos',
};

// ── Fallback hardcodeado (DEUDA TÉCNICA — ADR-014) ──────────────────────────
// Usado cuando la org no tiene una load_template en la DB.
// Eliminar cuando todas las orgs tengan plantilla configurada.

/** @deprecated Usar create_default_iec_template() en Supabase y plantillas dinámicas. */
export type ComputeSubcategoryTemplate = { id: string; label: string };
/** @deprecated */
export type ComputeGroupTemplate = { id: string; label: string; costType: CostType; subcategories: ComputeSubcategoryTemplate[] };

/** @deprecated */
export const COMPUTE_TEMPLATE_DEFAULT: ComputeGroupTemplate[] = [
  {
    id: 'materiales', label: 'Materiales', costType: 'material',
    subcategories: [
      { id: 'canalizacion', label: 'Canalización' },
      { id: 'cables',       label: 'Cables' },
      { id: 'modulos',      label: 'Módulos' },
      { id: 'cajas_paso',   label: 'Cajas de Paso' },
      { id: 'artefactos',   label: 'Artefactos' },
      { id: 'tableros',     label: 'Tableros y Protecciones' },
      { id: 'pat',          label: 'Protección Atmosférica / PAT' },
    ],
  },
  {
    id: 'mano_de_obra', label: 'Mano de Obra', costType: 'labor',
    subcategories: [{ id: 'mano_de_obra', label: 'Mano de Obra' }],
  },
];

/** Convierte COMPUTE_TEMPLATE_DEFAULT al nuevo tipo ComputeSection[]. */
export function defaultComputeSections(): ComputeSection[] {
  return COMPUTE_TEMPLATE_DEFAULT.flatMap((group) =>
    group.subcategories.map((sub) => ({
      key:               sub.id,
      label:             sub.label,
      costType:          group.costType,
      catalogCategoryId: null,
      sectionId:         null,
      variosPct:         group.costType === 'material' ? 0.15 : 0,
    }))
  );
}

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
  // Flujo nuevo
  'borrador',
  'en_revision_gerencia',
  'observada',
  'aprobada_para_enviar',
  'enviada_cliente',
  'aceptada_cliente',
  'rechazada_cliente',
  'reemplazada',
  'cancelada',
  // Legacy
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
  'observada',
  'en_revision_gerencia',
  // Legacy editables
  'en_revision_tecnica',
  'en_revision_gerencial',
];

export const REVISION_LOCKED_STATUSES: RevisionStatus[] = [
  // Nuevos: cierre comercial o post-aceptación
  'aprobada_para_enviar',
  'enviada_cliente',
  'aceptada_cliente',
  'rechazada_cliente',
  'reemplazada',
  'cancelada',
  // Legacy
  'aprobado',
  'emitido',
  'aceptado',
  'rechazado',
  'recotizado',
  'anulado',
];

// Estados que habilitan Compras B operativo (creación/edición de purchase_case).
// Sólo aceptada_cliente ahora; 'aceptado' legacy se mantiene como compatibilidad
// transitoria para datos previos a la migración 015.
export const COMPRAS_B_ENABLED_STATUSES: RevisionStatus[] = [
  'aceptada_cliente',
  'aceptado',
];

// Estados visibles en Compras B como preview/no operables (sólo lectura).
export const COMPRAS_B_PREVIEW_STATUSES: RevisionStatus[] = [
  'aprobada_para_enviar',
  'enviada_cliente',
];

export const REV_STATUS_LABEL: Record<RevisionStatus, string> = {
  borrador: 'Borrador',
  en_revision_gerencia: 'En revisión Gerencia',
  observada: 'Observada',
  aprobada_para_enviar: 'Aprobada p/ enviar',
  enviada_cliente: 'Enviada al cliente',
  aceptada_cliente: 'Aceptada por cliente',
  rechazada_cliente: 'Rechazada por cliente',
  reemplazada: 'Reemplazada',
  cancelada: 'Cancelada',
  // Legacy
  en_revision_tecnica: 'Rev. Técnica',
  en_revision_gerencial: 'Rev. Gerencial',
  aprobado: 'Aprobado (legacy)',
  emitido: 'Emitido (legacy)',
  aceptado: 'Aceptado (legacy)',
  rechazado: 'Rechazado (legacy)',
  recotizado: 'Recotizado (legacy)',
  anulado: 'Anulado (legacy)',
};

export const REV_STATUS_STYLE: Record<RevisionStatus, string> = {
  borrador: 'text-gray-600 bg-gray-100 border-gray-200',
  en_revision_gerencia: 'text-purple-700 bg-purple-50 border-purple-200',
  observada: 'text-amber-700 bg-amber-50 border-amber-200',
  aprobada_para_enviar: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  enviada_cliente: 'text-teal-700 bg-teal-50 border-teal-200',
  aceptada_cliente: 'text-green-700 bg-green-50 border-green-200',
  rechazada_cliente: 'text-red-700 bg-red-50 border-red-200',
  reemplazada: 'text-amber-700 bg-amber-50 border-amber-200',
  cancelada: 'text-gray-400 bg-gray-50 border-gray-200',
  // Legacy
  en_revision_tecnica: 'text-blue-700 bg-blue-50 border-blue-200',
  en_revision_gerencial: 'text-purple-700 bg-purple-50 border-purple-200',
  aprobado: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  emitido: 'text-teal-700 bg-teal-50 border-teal-200',
  aceptado: 'text-green-700 bg-green-50 border-green-200',
  rechazado: 'text-red-700 bg-red-50 border-red-200',
  recotizado: 'text-amber-700 bg-amber-50 border-amber-200',
  anulado: 'text-gray-400 bg-gray-50 border-gray-200',
};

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
    href: '/dashboard/compras-a/precios',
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

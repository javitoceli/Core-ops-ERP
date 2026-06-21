// ── Enums (mirrors SQL) ──────────────────────────────────────────────────────

export type UserRole = 'admin' | 'oficina_tecnica' | 'compras' | 'gerencia';
export type ProjectStatus = 'activo' | 'pausado' | 'finalizado' | 'cancelado';
export type OperatingArea = 'oficina_tecnica_privada' | 'oficina_tecnica_publica';
export type CostType = 'material' | 'labor' | 'service' | 'equipment' | 'subcontract';
export type CatalogItemStatus = 'activo' | 'inactivo' | 'sin_precio' | 'varios';
// Mig 032: ítem simple (comercial directo) vs composite (ensamble armado por recetas).
export type CompositeKind = 'simple' | 'composite';
// Mig 032: estado de madurez de una receta de compuesto.
export type RecipeState = 'borrador' | 'pendiente' | 'listo';
export type RevisionStatus =
  // Flujo nuevo (migración 015)
  | 'borrador'
  | 'en_revision_gerencia'
  | 'observada'
  | 'aprobada_para_enviar'
  | 'enviada_cliente'
  | 'aceptada_cliente'
  | 'rechazada_cliente'
  | 'reemplazada'
  | 'cancelada'
  // Legacy (datos previos a 015 — siguen siendo válidos en DB)
  | 'en_revision_tecnica'
  | 'en_revision_gerencial'
  | 'aprobado'
  | 'emitido'
  | 'aceptado'
  | 'rechazado'
  | 'recotizado'
  | 'anulado';
export type PriceMode = 'auto' | 'forzado';
export type MinorRuleScope = 'global' | 'subcategoria';
export type PendingReason = 'sin_precio' | 'precio_cero' | 'varios' | 'precio_vencido';
// Origen del precio (migración 020). 'oficial' = cargado/validado por Compras.
// 'manual_ot' = cargado por Oficina Técnica para no frenar el cómputo, pendiente
// de validación. 'proyectado' = derivado de un oficial viejo + factor (no
// implementado en V1, modelo preparado). 'sugerido' = referencial web/manual
// no confiable (no implementado en V1).
export type PriceSource = 'oficial' | 'manual_ot' | 'proyectado' | 'sugerido';

// ── Interfaces (mirrors SQL tables) ─────────────────────────────────────────

export interface Organization {
  id: string;
  name: string;
  slug: string | null;
  created_at: string;
  updated_at: string;
}

export interface Profile {
  id: string;
  full_name: string | null;
  email: string | null;
  created_at: string;
  updated_at: string;
}

export interface OrganizationMember {
  id: string;
  organization_id: string;
  user_id: string;
  role: UserRole;
  created_at: string;
}

export interface CatalogCategory {
  id: string;
  organization_id: string;
  name: string;
  display_order: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CatalogSubcategory {
  id: string;
  organization_id: string;
  category_id: string;
  name: string;
  display_order: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CatalogFamily {
  id: string;
  organization_id: string;
  name: string;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface CatalogSubcategoryFamily {
  id: string;
  organization_id: string;
  subcategory_id: string;
  family_id: string;
  active: boolean;
  created_at: string;
}

export interface CatalogUnit {
  id: string;
  organization_id: string;
  symbol: string;
  name: string;
  active: boolean;
  created_at: string;
}

export interface CatalogItem {
  id: string;
  organization_id: string;
  internal_code: string | null;
  category_id: string;
  subcategory_id: string;
  family_id: string | null;
  designation: string;
  unit_id: string | null;
  cost_type: CostType;
  status: CatalogItemStatus;
  // Mig 032: 'simple' (default) | 'composite' (ensamble vía catalog_item_recipes).
  kind: CompositeKind;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

// ── Ítems compuestos / recetas / BOM (migración 032) ────────────────────────

export interface CatalogItemRecipe {
  id: string;
  organization_id: string;
  composite_item_id: string;
  name: string;
  is_default: boolean;
  state: RecipeState;
  created_at: string;
  updated_at: string;
}

export interface CatalogItemComponent {
  id: string;
  organization_id: string;
  recipe_id: string;
  component_item_id: string;
  quantity: number;
  brand_locked: boolean;
  brand_text: string | null;
  supplier_locked: boolean;
  supplier_id: string | null;
  notes: string | null;
  display_order: number;
  created_at: string;
}

export interface CatalogRecipeSnapshot {
  id: string;
  organization_id: string;
  recipe_id: string;
  revision_id: string;
  components_json: RecipeComponentResolved[];
  total_unit_price: number;
  snapshotted_at: string;
}

/**
 * Forma de cada elemento en `components_resolved` (jsonb) que devuelve
 * `compute_recipe_unit_price()` y que se persiste en
 * `catalog_recipe_snapshots.components_json`. Contrato estable consumido
 * por UI del prompt 2 y por reconstrucción de snapshots históricos.
 */
export interface RecipeComponentResolved {
  component_id: string;
  component_item_id: string;
  designation: string;
  quantity: number;
  brand_locked: boolean;
  brand_text: string | null;
  /** Marca resuelta del precio elegido (puede diferir de brand_text si no estaba lockeada). */
  brand_resolved: string | null;
  supplier_locked: boolean;
  /** supplier_id resuelto (si hay lock, coincide con el lockeado). */
  supplier_id: string | null;
  supplier_name: string | null;
  /** Precio unitario per-base en ARS, o null si no se encontró precio. */
  unit_price_ars: number | null;
  /** quantity * unit_price_ars (0 si missing). */
  line_subtotal: number;
  /** Origen del precio encontrado. Hoy 'oficial' o null. */
  price_source: 'oficial' | null;
  /** Estado del precio: 'oficial' (resuelto) | 'sin_precio'. Reservado para futuras
   *  fuentes (oficial_desactualizado, manual, proyectado, sugerido). */
  price_state: 'oficial' | 'sin_precio';
  /** true si no se encontró precio para este componente. */
  missing: boolean;
}

/** Resultado de `compute_recipe_unit_price(p_recipe_id uuid)`. */
export interface ComputeRecipePriceResult {
  total: number;
  components_resolved: RecipeComponentResolved[];
  missing_count: number;
  is_ready: boolean;
}

// ── Solicitudes de revisión de precios OT → Compras A (migración 023) ────
export type PriceRequestStatus = 'open' | 'in_progress' | 'resolved' | 'cancelled';
export type PriceRequestItemStatus = 'open' | 'resolved' | 'cancelled';
// Incluye 'desactualizado' (madurez derivada de un oficial viejo): es un
// current_source válido para un pedido (OT pide porque el precio caducó).
export type PriceRequestItemSource = PriceSource | 'sin_precio' | 'desactualizado';

export interface PriceReviewRequest {
  id: string;
  organization_id: string;
  project_id: string;
  revision_id: string | null;
  requested_by: string | null;
  status: PriceRequestStatus;
  note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  // mig 025: fecha "necesaria para" del pedido.
  target_date: string | null;
  // mig 051 (carriles de Compras A): urgencia manual + "Compras tomó/abrió" el
  // pedido (solicitud→proceso). NULL/false = comportamiento previo.
  is_urgent: boolean;
  compras_opened_at: string | null;
}

export interface PriceRequestItem {
  id: string;
  organization_id: string;
  request_id: string;
  catalog_item_id: string | null;
  budget_item_id: string | null;
  designation_snapshot: string;
  category_name_snapshot: string | null;
  family_code_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  current_source: PriceRequestItemSource;
  current_price_ars: number | null;
  estimated_impact_ars: number | null;
  ot_note: string | null;
  status: PriceRequestItemStatus;
  resolved_supplier_price_id: string | null;
  resolved_at: string | null;
  // V1.2 (migración 024): trazabilidad cuando el ítem viene de un oficial
  // modificado por OT (variante derivada). Compras A los lee para distinguir
  // manual puro de oficial modificado en la UI.
  derived_from_catalog_item_id: string | null;
  derived_from_supplier_price_id: string | null;
  // Snapshots adicionales (mig 028/038/047) usados por la pantalla de carriles.
  brand_snapshot: string | null;
  brand_locked_snapshot: boolean | null;
  recipe_id_snapshot: string | null;
  superseded_at: string | null;
  cancelled_at: string | null;
  // mig 051 (carriles): "pedí al proveedor" (workflow / ayuda-memoria; NO es un
  // precio). NULL = comportamiento previo.
  asked_at: string | null;
  asked_supplier_id: string | null;
  asked_supplier_text: string | null;
  created_at: string;
  updated_at: string;
}

// ── Hilo de consulta por ítem Compras↔OT (migración 052) ─────────────────
export interface PriceRequestItemMessage {
  id: string;
  organization_id: string;
  request_item_id: string;
  author_role: 'compras' | 'ot';
  author_id: string | null;
  body: string;
  created_at: string;
}

export interface Supplier {
  id: string;
  organization_id: string;
  name: string;
  contact: string | null;
  notes: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface SupplierPrice {
  id: string;
  organization_id: string;
  catalog_item_id: string;
  supplier_id: string | null;
  brand: string | null;
  unit_price: number;
  discount_pct: number;
  net_price: number;
  currency: string;
  price_date: string;
  is_min_price: boolean;
  active: boolean;
  // Origen y validación (migración 020). Default DB = 'oficial'.
  source: PriceSource;
  validated_at: string | null;
  validated_by: string | null;
  // V2 base (mig 027): variantes comerciales por formato de venta.
  // Null/0 → "unidad simple", se trata como 1 unidad base.
  pack_size_label: string | null;
  pack_quantity: number | null;
  // V2.1 (mig 028): FK a catalog_units para el formato del proveedor.
  // Reemplaza a pack_size_label como fuente de verdad de la unidad.
  // pack_size_label queda para compat de filas legacy.
  pack_unit_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface LoadTemplate {
  id: string;
  organization_id: string;
  name: string;
  rubro: string | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface LoadTemplateSubcategory {
  id: string;
  template_id: string;
  subcategory_id: string;
  display_order: number;
  required: boolean;
}

export interface Project {
  id: string;
  organization_id: string;
  name: string;
  client: string | null;
  description: string | null;
  rubro: string | null;
  cotizante: string | null;
  status: ProjectStatus;
  operating_area: OperatingArea;
  created_by: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetRevision {
  id: string;
  organization_id: string;
  project_id: string;
  revision_number: number;
  name: string | null;
  status: RevisionStatus;
  global_minor_pct: number | null;
  benefit_materials_pct: number | null;
  benefit_general_pct: number | null;
  emitted_at: string | null;
  closed_at: string | null;
  closed_by: string | null;
  created_by: string | null;
  created_at: string;
  updated_at: string;
  replaces_revision_id?: string | null;
  replacement_reason?: string | null;
}

export interface RevisionStatusEvent {
  id: string;
  organization_id: string;
  revision_id: string;
  from_status: RevisionStatus | null;
  to_status: RevisionStatus;
  action: string;
  comment: string | null;
  metadata: Record<string, unknown> | null;
  created_by: string | null;
  created_at: string;
}

export interface RevisionCommercialSnapshot {
  id: string;
  organization_id: string;
  revision_id: string;
  approved_by: string | null;
  approved_at: string;
  materials_cost: number | null;
  labor_cost: number | null;
  direct_cost: number | null;
  materials_profit_pct: number | null;
  general_profit_pct: number | null;
  extra_adjustments_json: Record<string, unknown> | null;
  final_quote_price: number | null;
  snapshot_data: Record<string, unknown> | null;
  created_at: string;
}

export interface BudgetLevel {
  id: string;
  organization_id: string;
  revision_id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
  created_at: string;
  updated_at: string;
}

export interface BudgetTypology {
  id: string;
  organization_id: string;
  level_id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
  template_id: string | null;
  created_at: string;
  updated_at: string;
}

export interface BudgetItem {
  id: string;
  organization_id: string;
  typology_id: string;
  subcategory_id: string | null;
  subcategory_key: string | null;
  catalog_item_id: string | null;
  free_description: string | null;
  family_code: string | null;
  brand: string | null;
  unit_id: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  display_order: number;
  // V1.2 (migración 024): si OT modificó un ítem oficial, el catalog_item_id
  // se desvincula y el origen queda guardado acá para auditoría/Compras.
  derived_from_catalog_item_id?: string | null;
  derived_from_supplier_price_id?: string | null;
  supplier_price_id?: string | null;
  created_at: string;
  updated_at: string;
}

export interface FinancialRule {
  id: string;
  organization_id: string;
  name: string;
  benefit_materials_pct: number | null;
  benefit_general_pct: number | null;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface MinorMaterialRule {
  id: string;
  organization_id: string;
  scope: MinorRuleScope;
  subcategory_id: string | null;
  percentage: number;
  active: boolean;
  created_at: string;
  updated_at: string;
}

export interface PriceSnapshot {
  id: string;
  organization_id: string;
  revision_id: string;
  budget_item_id: string;
  designation_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  unit_price: number;
  supplier_name: string | null;
  brand: string | null;
  price_date: string | null;
  price_mode: PriceMode;
  forced_reason: string | null;
  forced_by: string | null;
  forced_at: string | null;
  minor_material_pct: number | null;
  financial_rule_snapshot: Record<string, unknown> | null;
  quantity_base: number;
  quantity_total: number;
  subtotal: number;
  created_at: string;
}

export interface PendingCatalogItem {
  id: string;
  organization_id: string;
  catalog_item_id: string | null;
  budget_item_id: string | null;
  reason: PendingReason;
  resolved: boolean;
  resolved_at: string | null;
  resolved_by: string | null;
  notes: string | null;
  created_at: string;
  updated_at: string;
}

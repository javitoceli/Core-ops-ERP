// Tipos de filas Supabase compartidos entre server page y client.

export type ProjectRow = {
  id: string; name: string; client: string | null;
  status: string;
  operating_area: 'oficina_tecnica_privada' | 'oficina_tecnica_publica';
};

export type RevisionRow = {
  id: string; project_id: string; revision_number: number;
  name: string | null; status: string; created_at: string;
  replaces_revision_id?: string | null;
};

export type CaseRow = {
  id: string; project_id: string; revision_id: string; status: string;
  urgent_authorization_at: string | null;
  urgent_authorization_note: string | null;
  approved_at: string | null;
  notes: string | null;
};

export type BudgetItemRow = {
  id: string; typology_id: string;
  subcategory_key: string | null;
  family_code: string | null;
  free_description: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  catalog_item_id: string | null;
  display_order: number;
};

export type LevelLite  = { id: string; revision_id: string; name: string };
export type TypologyLite = { id: string; level_id: string; name: string };
export type CategoryLite = { id: string; name: string };
export type ComputeSectionRow = {
  revision_id: string;
  catalog_category_id: string;
  cost_type: string;
  display_order: number;
};

export type SupplierLite = { id: string; name: string };

export type QuoteOptionRow = {
  id: string;
  case_id: string;
  budget_item_id: string;
  slot: number;
  supplier_id: string | null;
  supplier_name_snapshot: string | null;
  brand: string | null;
  alt_brand: string | null;
  currency: 'ARS' | 'USD';
  unit_price: number;
  discount_pct: number;
  net_price_ars: number;
  usd_rate: number | null;
  usd_rate_source: 'auto' | 'manual' | null;
  lead_time_days: number | null;
  availability: string | null;
  notes: string | null;
  price_date: string;
};

export type SelectionRow = {
  id: string;
  case_id: string;
  budget_item_id: string;
  selected_option_id: string | null;
  fixed_manually: boolean;
  reason: string | null;
  reason_text: string | null;
};

export type ApprovedItemRow = {
  id: string;
  case_id: string;
  budget_item_id: string | null;
  designation_snapshot: string;
  family_code_snapshot: string | null;
  category_name_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  quantity_approved: number;
  supplier_name_snapshot: string | null;
  brand_snapshot: string | null;
  currency: 'ARS' | 'USD';
  unit_price_approved: number;
  discount_pct_approved: number;
  net_price_ars_approved: number;
  usd_rate_used: number | null;
  lead_time_days_approved: number | null;
  approved_at: string;
  reason: string | null;
  reason_text: string | null;
  tracking_status: string;
  purchase_date: string | null;
  invoice_number: string | null;
  invoiced_price_ars: number | null;
  eta_date: string | null;
  tracking_notes: string | null;
  stage_label: string | null;
  purchase_kind: string;
};

export type ConsultationRow = {
  id: string;
  case_id: string;
  target: 'gerencia' | 'oficina_tecnica';
  consultation_type: string | null;
  message: string;
  budget_item_ids: string[];
  status: 'abierta' | 'respondida' | 'cerrada';
  response: string | null;
  created_at: string;
  resolved_at: string | null;
};

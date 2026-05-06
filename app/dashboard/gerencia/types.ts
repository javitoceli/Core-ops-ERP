// Tipos de filas Supabase compartidos entre el server page y el client.

export type ProjectRow = {
  id: string;
  name: string;
  client: string | null;
  rubro: string | null;
  cotizante: string | null;
  status: string;
  /** Clasificación operativa explícita — proviene de projects.operating_area (migración 013). */
  operating_area: 'oficina_tecnica_privada' | 'oficina_tecnica_publica';
  created_at: string;
};

export type RevisionRow = {
  id: string;
  project_id: string;
  revision_number: number;
  name: string | null;
  status: string;
  created_at: string;
};

export type LevelRow = {
  id: string;
  revision_id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
};

export type TypologyRow = {
  id: string;
  level_id: string;
  name: string;
  multiplier: number;
};

export type ItemRow = {
  id: string;
  typology_id: string;
  subcategory_key: string | null;
  family_code: string | null;
  free_description: string | null;
  brand?: string | null;
  unit_symbol?: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes?: string | null;
  catalog_item_id?: string | null;
  display_order?: number;
};

export type SectionRow = {
  revision_id: string;
  catalog_category_id: string;
  cost_type: string;
  display_order: number;
  /** % "Varios" (0..1) por sección (migración 017). 0 si labor o sin migración. */
  varios_pct?: number | null;
};

export type CategoryRow = {
  id: string;
  name: string;
};

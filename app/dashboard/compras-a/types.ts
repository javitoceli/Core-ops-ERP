// Tipos compartidos de Compras A (extraídos de PurchasesClient en T8).
// Fuente única de los shapes que cruzan secciones (catálogo, solicitudes, cascada,
// compuestos). page.tsx importa los Composite* desde acá para armar las props.
import type {
  CostType, PriceSource, PriceRequestStatus, PriceRequestItemStatus, PriceRequestItemSource,
} from '@/types';
import type { CompositeState } from '@/lib/priceMaturity';

// ── Types ─────────────────────────────────────────────────────────────────────
export type Cat      = { id: string; name: string; active: boolean };
export type Sub      = { id: string; category_id: string };
export type SubFam   = { subcategory_id: string; family_id: string };
export type Fam      = { id: string; name: string; kind?: 'normal' | 'varios' };
export type Unit     = { id: string; symbol: string };
export type Item     = {
  id: string; designation: string; category_id: string;
  family_id: string | null; unit_id: string | null; cost_type: CostType;
  kind: 'simple' | 'composite';   // Fase 2.E (B4/B7)
};
export type Supplier = { id: string; name: string; contact: string | null; active: boolean };
export type Price    = {
  id: string; catalog_item_id: string; supplier_id: string | null;
  brand: string | null; unit_price: number; discount_pct: number;
  net_price: number | null; currency: string; usd_rate: number | null;
  price_date: string; is_min_price: boolean; notes: string | null;
  source?: PriceSource;        // default 'oficial' por compatibilidad
  validated_at?: string | null;
  // V2 base (mig 027) — variante comercial / formato de venta.
  // Null/0 → "unidad simple", se trata como 1 a efectos de cálculo.
  pack_size_label?: string | null;
  pack_quantity?: number | null;
  // V2.1 (mig 028) — FK a catalog_units. Manda sobre pack_size_label cuando está set.
  pack_unit_id?: string | null;
};
export type ProjectRow  = { id: string; name: string; client: string | null };
export type RevisionRow = { id: string; revision_number: number; name: string | null };
export type RequestRow  = {
  id: string; project_id: string | null; revision_id: string | null;
  // Fase 2.C — tipo de solicitud + receta (sólo para 'composition').
  request_type?: 'revision' | 'composition';
  recipe_id?: string | null;
  requested_by: string | null; status: PriceRequestStatus;
  note: string | null; created_at: string; resolved_at: string | null;
  target_date: string | null;
};
export type RequestItemRow = {
  id: string; request_id: string;
  catalog_item_id: string | null; budget_item_id: string | null;
  designation_snapshot: string;
  category_name_snapshot: string | null;
  family_code_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  // V2.1 (mig 028) — marca pedida por OT, para diff visual en derivadas.
  brand_snapshot: string | null;
  // Fase 2.C (mig 037) — locks del componente para badges en la tarjeta.
  brand_locked_snapshot?: boolean | null;
  supplier_locked_snapshot?: boolean | null;
  current_source: PriceRequestItemSource;
  current_price_ars: number | null;
  estimated_impact_ars: number | null;
  ot_note: string | null;
  status: PriceRequestItemStatus;
  resolved_supplier_price_id: string | null;
  resolved_at: string | null;
  // Fase 2.D — supersede / cancelación cuando OT revisa un pedido enviado.
  superseded_at?: string | null;
  superseded_by?: string | null;
  cancelled_at?: string | null;
  change_reason?: string | null;
  derived_from_catalog_item_id: string | null;
  derived_from_supplier_price_id: string | null;
  // Mig 047 — receta pedida congelada (compuestos). Null en pedidos legacy y
  // en items simples (no aplica). Compras arma el árbol del pedido usando este
  // snapshot; si OT cambia la receta del compuesto después, no afecta al pedido.
  recipe_id_snapshot?: string | null;
};
export type PriceStatus = 'sin_precio' | 'actualizado' | 'a_revisar' | 'vencido';

// ── Fase 2.D.3 — árbol recursivo de un compuesto (lo arma page.tsx) ───────────
export type CompositeTreeNode = {
  catalogItemId: string;
  designation: string;
  kind: 'simple' | 'composite';
  quantity: number;
  isOfficial?: boolean;       // hoja simple
  recipeId?: string | null;   // compuesto anidado
  children?: CompositeTreeNode[];
  // Fase 2.E (B7) — para la cascada editable de catálogo (hoja simple):
  unitId?: string | null;
  brandLocked?: boolean;      // OT fijó la marca → Compras carga ESA marca, no la cambia
  brandText?: string | null;  // marca fijada por OT
  // Fase 2.F (B1) — selección de precio por componente.
  componentId?: string;                  // catalog_item_components.id (la fila componente-en-receta)
  selectedSupplierPriceId?: string | null;
};
export type CompositeTree = {
  budgetItemId: string;
  recipeId: string;
  designation: string;
  nodes: CompositeTreeNode[];
};
// Fase 2.E (B7) — info de un compuesto del catálogo (receta default + total +
// madurez derivada + árbol) para mostrarlo readonly en la lista de Compras A.
export type CompositeInfo = {
  recipeId: string | null;
  recipeName: string | null;
  total: number;
  // maturity = PEOR estado entre componentes (alimenta el breakdown interno).
  maturity: 'oficial' | 'manual_ot' | 'proyectado' | 'desactualizado' | 'sugerido' | 'sin_precio';
  // §5 — estado canónico de 3 valores del compuesto (lo único que se muestra como
  // etiqueta): 'actualizado' (todos oficiales) · 'sin_precio' (todos sin precio) ·
  // 'incompleto' (cualquier otra mezcla, incl. todos con precio pero no oficiales).
  compositeState: CompositeState;
  nodes: CompositeTreeNode[];
  // Fase 2.F (B6) — todas las recetas publicadas del compuesto (para que Compras
  // pueda ver/editar/duplicar recetas alternativas desde la cascada).
  recipes: { id: string; name: string; isDefault: boolean }[];
};

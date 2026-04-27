-- ==========================================================================
-- 005_manual_budget_items.sql
-- IEC Obras & Servicios — Soporte para ítems manuales en el cómputo.
--
-- Permite cargar ítems en budget_items sin depender todavía del catálogo
-- (catalog_subcategories, catalog_units, catalog_items). Mantiene
-- compatibilidad: cuando exista catálogo, los ítems podrán vincularse vía
-- subcategory_id, unit_id y catalog_item_id.
--
-- Cambios:
--   1. subcategory_id deja de ser obligatorio (modo manual).
--   2. Se agrega subcategory_key (text) para agrupar visualmente los ítems
--      según la plantilla configurable (lib/constants.ts COMPUTE_TEMPLATE_DEFAULT).
--   3. Se agregan columnas manuales: family_code, brand, unit_symbol, unit_price.
--   4. CHECKs nuevos: unit_price >= 0, y al menos uno entre subcategory_id /
--      subcategory_key debe estar presente.
--   5. Índice (typology_id, subcategory_key) para listados de cómputo.
-- ==========================================================================

alter table budget_items alter column subcategory_id drop not null;

alter table budget_items add column if not exists subcategory_key text;
alter table budget_items add column if not exists family_code     text;
alter table budget_items add column if not exists brand           text;
alter table budget_items add column if not exists unit_symbol     text;
alter table budget_items add column if not exists unit_price      numeric(14,4);

alter table budget_items
  add constraint budget_items_unit_price_nonneg
  check (unit_price is null or unit_price >= 0);

alter table budget_items
  add constraint budget_items_subcat_classification
  check (subcategory_id is not null or subcategory_key is not null);

create index if not exists idx_bitems_subkey
  on budget_items(typology_id, subcategory_key);

-- ==========================================================================
-- FIN 005_manual_budget_items.sql
-- ==========================================================================

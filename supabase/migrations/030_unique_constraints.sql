-- ==========================================================================
-- 030_unique_constraints.sql
-- Core Ops ERP — fase-0 cleanup: prevenir duplicados a nivel DB.
--
-- Pre-check (ejecutado antes de aplicar): 0 duplicados en cada tabla.
--   · catalog_items: 58 filas, 0 colisiones por (family_id, unit_id, designation_norm).
--   · catalog_units: 9 filas, 0 colisiones por (organization_id, symbol_norm).
--
-- Constraints:
--   a) catalog_items: unicidad por familia + unidad + designación normalizada
--      (lower(trim(...))). Previene que dos ítems de la misma familia/unidad
--      sean el mismo concepto con diferente casing/espacios.
--      Nota: NO incluye organization_id porque family_id ya es org-scoped
--      (familias pertenecen a una org).
--
--   b) catalog_units: unicidad de símbolo dentro de una org, case/whitespace
--      insensitive. Complementa el unique (organization_id, symbol) ya
--      existente, que es case-sensitive y permite "kg" + "KG".
--
-- Rollback:
--   DROP INDEX IF EXISTS catalog_items_family_unit_designation_norm_uidx;
--   DROP INDEX IF EXISTS catalog_units_org_symbol_norm_uidx;
-- ==========================================================================

CREATE UNIQUE INDEX IF NOT EXISTS catalog_items_family_unit_designation_norm_uidx
  ON public.catalog_items (family_id, unit_id, lower(trim(designation)));

CREATE UNIQUE INDEX IF NOT EXISTS catalog_units_org_symbol_norm_uidx
  ON public.catalog_units (organization_id, lower(trim(symbol)));

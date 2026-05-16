-- ==========================================================================
-- 031_drop_catalog_families_code.sql
-- Core Ops ERP — Deprecación de catalog_families.code.
--
-- Motivación:
--   El campo `code` duplicaba el `name` (era un slug), ensuciaba la UI
--   y no cumplía función operativa. Se reemplaza por unicidad por
--   (organization_id, category_id, lower(trim(name))) — coherente con
--   cómo el usuario identifica una familia en la UI.
--
-- Cambios:
--   1. Drop unique constraint (organization_id, code).
--   2. Drop column `code`.
--   3. Add unique index (organization_id, category_id, lower(trim(name)))
--      como `catalog_families_org_category_name_key`.
--
-- Snapshots NO se tocan: budget_items.family_code, price_request_items.
-- family_code_snapshot y compras_b_executions.family_code_snapshot son
-- columnas independientes (text snapshots históricos), no FK a code.
--
-- Restricciones del nuevo unique:
--   · category_id es nullable. NULL se trata distinto (NULLS DISTINCT),
--     por lo que familias sin categoría no se chequean unicidad entre sí.
--     Aceptable: nuevas familias siempre tienen category_id (createFamily
--     y ensureVariosFamily lo setean post-mig).
-- ==========================================================================

-- 1. Drop unique constraint que dependía de code.
alter table public.catalog_families
  drop constraint if exists catalog_families_organization_id_code_key;

-- 2. Drop column code.
alter table public.catalog_families
  drop column if exists code;

-- 3. Nuevo unique index por (org, category, name normalizado).
create unique index if not exists catalog_families_org_category_name_key
  on public.catalog_families (organization_id, category_id, lower(trim(name)));

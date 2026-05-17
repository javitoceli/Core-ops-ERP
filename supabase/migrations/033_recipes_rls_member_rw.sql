-- ==========================================================================
-- 033_recipes_rls_member_rw.sql
-- Core Ops ERP — relajar RLS de tablas de recetas a member-rw.
--
-- Motivo:
--   La mig 032 puso admin-write en catalog_item_recipes /
--   catalog_item_components / catalog_recipe_snapshots replicando el
--   patrón de catalog_categories/subcategories/families/units.
--
--   Pero las RECETAS son contenido editable del catálogo (más cercano a
--   catalog_items, que usa member-rw — única policy 'all' con is_org_member),
--   no estructura organizacional. OT necesita crear/editar recetas como
--   parte de su flujo normal de trabajo; bloquearlo a admin rompe el flujo.
--
--   Este cambio replica exactamente el patrón de catalog_items
--   (mig 001 línea 734):
--     create policy cat_items_all on catalog_items
--       for all using (is_org_member(organization_id))
--       with check (is_org_member(organization_id));
--
-- Cambio neto:
--   - DROP de las 2 policies por tabla (member_read + admin_write).
--   - CREATE de una sola policy '_all' con member-rw.
--
-- Las tablas siguen con RLS habilitado (mig 032).
-- ==========================================================================

-- catalog_item_recipes
drop policy if exists catalog_item_recipes_member_read  on catalog_item_recipes;
drop policy if exists catalog_item_recipes_admin_write  on catalog_item_recipes;

create policy catalog_item_recipes_all on catalog_item_recipes
  for all
  using       (is_org_member(organization_id))
  with check  (is_org_member(organization_id));

-- catalog_item_components
drop policy if exists catalog_item_components_member_read on catalog_item_components;
drop policy if exists catalog_item_components_admin_write on catalog_item_components;

create policy catalog_item_components_all on catalog_item_components
  for all
  using       (is_org_member(organization_id))
  with check  (is_org_member(organization_id));

-- catalog_recipe_snapshots
drop policy if exists catalog_recipe_snapshots_member_read on catalog_recipe_snapshots;
drop policy if exists catalog_recipe_snapshots_admin_write on catalog_recipe_snapshots;

create policy catalog_recipe_snapshots_all on catalog_recipe_snapshots
  for all
  using       (is_org_member(organization_id))
  with check  (is_org_member(organization_id));

-- ==========================================================================
-- FIN 033_recipes_rls_member_rw.sql
-- ==========================================================================

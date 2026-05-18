-- ==========================================================================
-- 036_realtime_publish_recipe_tables.sql
-- Core Ops ERP — Fase 2.B: habilitar Realtime para 3 tablas que el cómputo
-- de OT necesita observar en vivo.
--
-- Tablas:
--   · supplier_prices         → Compras A carga / edita precios → invalida
--                               compute_recipe_unit_price de recetas que usan
--                               ese catalog_item_id.
--   · catalog_item_components → Modificar componentes (cant, lock, etc.)
--                               desde el editor de recetas afecta el cómputo
--                               de la receta y derivados.
--   · catalog_item_recipes    → Cambio de state (borrador→pendiente→listo)
--                               o renombre afecta lo que ve el cómputo
--                               (chevron del RecipeSelectorInline, label
--                               del compuesto en el combobox).
--
-- Idempotente: chequea pg_publication_tables antes de ADD TABLE, evita
-- error si ya están publicadas (Supabase puede tener algunas por defecto).
-- ==========================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'supplier_prices'
  ) then
    alter publication supabase_realtime add table public.supplier_prices;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'catalog_item_components'
  ) then
    alter publication supabase_realtime add table public.catalog_item_components;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'catalog_item_recipes'
  ) then
    alter publication supabase_realtime add table public.catalog_item_recipes;
  end if;
end
$$;

-- ==========================================================================
-- FIN 036_realtime_publish_recipe_tables.sql
-- ==========================================================================

-- ==========================================================================
-- 045_recipe_author_role.sql
-- Core Ops ERP — Fase 2.H: autoría de receta (OT vs Compras) + estructura
-- congelada para variantes de Compras.
-- ==========================================================================
-- Concepto (modelo de roles sobre compuestos):
--   · ESTRUCTURA (qué componentes, cantidades, anidados, ítems nuevos) → sólo
--     Oficina Técnica, en su editor.
--   · PRECIO + MARCA de componentes existentes → Compras, desde el catálogo.
--   · Compras puede DUPLICAR una receta SÓLO para cambiar marcas, con la
--     estructura CONGELADA (readonly): mismos componentes y cantidades.
--
--   Para persistir quién creó cada receta (y derivar "estructura congelada"
--   cuando la creó Compras) agregamos una columna de rol-autor.
--
-- Cambios:
--   1. catalog_item_recipes.created_by_role text DEFAULT 'ot'
--      con CHECK ('ot' | 'compras'). Todas las recetas existentes quedan 'ot'
--      (las arma OT; las que Compras duplicó en 2.F son pocas y se tratan como
--      OT a efectos de edición — no rompe nada).
--
-- NO toca _compute_recipe_impl, triggers, RLS ni el cálculo de precios. Es una
-- columna de metadata pura.
-- ==========================================================================

alter table catalog_item_recipes
  add column if not exists created_by_role text not null default 'ot';

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'catalog_item_recipes_created_by_role_chk'
  ) then
    alter table catalog_item_recipes
      add constraint catalog_item_recipes_created_by_role_chk
      check (created_by_role in ('ot', 'compras'));
  end if;
end $$;

comment on column catalog_item_recipes.created_by_role is
  'Fase 2.H: rol que creó la receta. ''ot'' = estructura editable por Oficina Técnica; ''compras'' = variante solo-marcas con estructura congelada (readonly). Usado para autoría visible y para bloquear edición de estructura.';

-- ==========================================================================
-- FIN 045_recipe_author_role.sql
-- ==========================================================================

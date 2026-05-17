-- ==========================================================================
-- 034_budget_items_recipe_override.sql
-- Core Ops ERP — Ítems compuestos: override de receta por budget_item.
--
-- Permite que un budget_item que apunta a un compuesto seleccione una
-- receta específica distinta de la is_default. Coherente con el pin de
-- supplier_price_id (mig 009): la OT decide qué variante usa.
--
--   - recipe_id IS NULL  → usa la receta is_default del compuesto.
--   - recipe_id IS NOT NULL → usa esa receta específica.
--
-- Trigger valida tres condiciones cuando recipe_id se setea no-null:
--   1. catalog_item_id apunta a un catalog_items con kind='composite'.
--   2. la receta pertenece a ese mismo compuesto (composite_item_id match).
--   3. la receta no está en state='borrador' (sólo recetas usables).
--
-- Compatibilidad:
--   - Filas existentes quedan con recipe_id=null (default).
--   - El FK con ON DELETE SET NULL evita perder budget_items si se borra
--     una receta usada (vuelve a usar la default automáticamente).
-- ==========================================================================

alter table budget_items
  add column if not exists recipe_id uuid
    references catalog_item_recipes(id) on delete set null;

comment on column budget_items.recipe_id is
  'Override opcional de la receta efectiva (mig 034). NULL = usar receta is_default del compuesto.';

create or replace function validate_budget_item_recipe_override()
returns trigger language plpgsql as $$
declare
  v_kind            text;
  v_recipe_composite uuid;
  v_recipe_state    text;
begin
  -- Sin override → nada que validar.
  if new.recipe_id is null then
    return new;
  end if;

  -- catalog_item_id debe estar set para tener override.
  if new.catalog_item_id is null then
    raise exception 'budget_items.recipe_id requiere catalog_item_id no-null';
  end if;

  -- 1) el catalog_item debe ser composite.
  select kind into v_kind
  from catalog_items
  where id = new.catalog_item_id;

  if v_kind is null then
    raise exception 'catalog_item_id % no existe', new.catalog_item_id;
  end if;
  if v_kind <> 'composite' then
    raise exception 'budget_items.recipe_id sólo se permite cuando catalog_item es composite (es %)', v_kind;
  end if;

  -- 2) la receta debe pertenecer al mismo compuesto.
  select composite_item_id, state
    into v_recipe_composite, v_recipe_state
  from catalog_item_recipes
  where id = new.recipe_id;

  if v_recipe_composite is null then
    raise exception 'recipe_id % no existe en catalog_item_recipes', new.recipe_id;
  end if;
  if v_recipe_composite <> new.catalog_item_id then
    raise exception 'recipe_id % pertenece a otro compuesto (%); no se puede usar como override de %',
      new.recipe_id, v_recipe_composite, new.catalog_item_id;
  end if;

  -- 3) la receta no puede estar en borrador (no es usable aún).
  if v_recipe_state = 'borrador' then
    raise exception 'recipe_id % está en borrador y no se puede usar en cómputo. Cambiarla a pendiente o listo primero.',
      new.recipe_id;
  end if;

  return new;
end;
$$;

create trigger trg_validate_budget_item_recipe_override
  before insert or update of recipe_id, catalog_item_id on budget_items
  for each row execute function validate_budget_item_recipe_override();

-- ==========================================================================
-- FIN 034_budget_items_recipe_override.sql
-- ==========================================================================

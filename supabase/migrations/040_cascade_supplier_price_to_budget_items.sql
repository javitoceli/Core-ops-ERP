-- ==========================================================================
-- 040_cascade_supplier_price_to_budget_items.sql
-- Core Ops ERP — Fase 2.D.1 (Bug 1, complemento)
-- ==========================================================================
-- Complemento de la mig 039. La 039 propaga el precio vivo de una receta a
-- budget_items cuando cambia la COMPOSICIÓN (catalog_item_components). Pero el
-- precio de una receta también cambia cuando cambia el PRECIO de uno de sus
-- componentes (supplier_prices) — típicamente cuando Compras carga/edita un
-- precio oficial. En ese caso budget_items.unit_price seguía quedando con el
-- valor viejo cacheado.
--
-- Solución:
--   Reusar refresh_budget_items_for_recipe() (mig 039) desde el trigger ya
--   existente trg_recompute_recipes_on_supplier_prices (mig 032), que ya
--   identifica todas las recetas afectadas por un cambio en supplier_prices y
--   filtra por columnas económicamente relevantes. Para cada receta afectada,
--   además de recomputar su state, propagamos el precio vivo a budget_items.
--
-- Cobertura de fuentes: el recálculo aplica a cualquier supplier_price
-- económicamente relevante (oficial, manual_ot, proyectado, sugerido), igual
-- que compute_recipe_unit_price, no sólo oficiales — un cambio en el fallback
-- también puede mover el total de la receta si no hay oficial.
--
-- Guards de seguridad: idénticos a la 039. refresh_budget_items_for_recipe()
-- ya excluye revisiones snapshot/cerradas/legacy-bloqueadas, así que el
-- cascade nunca aborta por enforce_revision_lock ni pisa un snapshot. Sin
-- loops: budget_items sólo tiene triggers BEFORE y el UPDATE setea solo
-- unit_price.
-- ==========================================================================

create or replace function trg_recompute_recipes_on_supplier_prices()
returns trigger language plpgsql as $$
declare
  v_recipe_id uuid;
  v_changed   boolean := true;
begin
  if tg_op = 'UPDATE' then
    -- Solo dispara si cambió algo económicamente relevante para recetas.
    v_changed := (
      old.source           is distinct from new.source
      or old.active        is distinct from new.active
      or old.net_price     is distinct from new.net_price
      or old.usd_rate      is distinct from new.usd_rate
      or old.pack_quantity is distinct from new.pack_quantity
      or old.brand         is distinct from new.brand
      or old.supplier_id   is distinct from new.supplier_id
      or old.catalog_item_id is distinct from new.catalog_item_id
    );
    if not v_changed then
      return new;
    end if;
  end if;

  -- Identificar todas las recetas con componentes que usan el catalog_item
  -- afectado. En UPDATE con cambio de catalog_item_id, recompute ambos sets.
  for v_recipe_id in
    select distinct c.recipe_id
    from catalog_item_components c
    where c.component_item_id = coalesce(new.catalog_item_id, old.catalog_item_id)
    union
    select distinct c.recipe_id
    from catalog_item_components c
    where tg_op = 'UPDATE'
      and c.component_item_id = old.catalog_item_id
      and old.catalog_item_id is distinct from new.catalog_item_id
  loop
    perform recompute_recipe_state(v_recipe_id);
    -- Fase 2.D.1 — propagar el precio vivo a los budget_items que pinnean
    -- esta receta (revisiones no snapshoteadas/bloqueadas).
    perform refresh_budget_items_for_recipe(v_recipe_id);
  end loop;

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

-- El trigger trg_supplier_prices_recompute_recipes (mig 032) ya está creado y
-- apunta a esta función; create or replace basta, no hace falta recrearlo.

-- ==========================================================================
-- FIN 040_cascade_supplier_price_to_budget_items.sql
-- ==========================================================================

-- ==========================================================================
-- 041_recursive_recipe_price_cascade.sql
-- Core Ops ERP — Fase 2.D.3 (compuestos anidados)
-- ==========================================================================
-- Problema:
--   Las migs 039/040 propagan el precio vivo de una receta a budget_items
--   cuando cambia su composición o el precio de un componente, pero SOLO un
--   nivel: identifican las recetas cuyo componente DIRECTO cambió. En una
--   cadena anidada (Compuesto A → Compuesto B → simple S), cuando cambia el
--   precio de S sólo se recalcula la receta de B; la de A (cuyo componente es
--   B, no S) nunca se toca, y el budget_items.unit_price del compuesto externo
--   queda stale. compute_recipe_unit_price ya es recursiva (el precio VIVO es
--   correcto), pero el invariante 2.D.1 (cache fresco en budget_items) se
--   rompía para anidados ≥2 niveles.
--
-- Solución:
--   Función recursiva cascade_recipe_recompute() que, dada una receta cuyo
--   precio cambió, recompone su estado + refresca sus budget_items, y luego
--   SUBE por la cadena de anidación: encuentra las recetas que usan el
--   compuesto de esta receta como componente y se aplica recursivamente
--   (cap de profundidad 5, igual que compute_recipe_unit_price). Se cablea en
--   los triggers de catalog_item_components (039) y supplier_prices (032/040).
--
-- ── Excepción documentada a la restricción "no modificar triggers" ─────────
--   Esta migración hace create-or-replace de dos funciones de trigger
--   existentes (trg_refresh_bitems_on_components de mig 039 y
--   trg_recompute_recipes_on_supplier_prices de mig 032/040) para que llamen
--   a la cascada recursiva en lugar de la versión de un solo nivel. La
--   excepción está justificada: preserva el invariante 2.D.1 (precio cacheado
--   de compuesto = precio vivo) sin importar la profundidad de anidación, que
--   es exactamente lo que esas funciones intentan garantizar. El
--   comportamiento es un superconjunto del anterior (un nivel ⊂ recursivo);
--   no hay regresión para el caso plano.
--
-- ── Garantías de seguridad ─────────────────────────────────────────────────
--   · Sin recursión infinita: check_recipe_not_cyclic (mig 032) prohíbe ciclos
--     en la composición; el cap de profundidad 5 es defensa secundaria.
--   · Sin loops de trigger: cascade sólo lee (compute_recipe_unit_price es
--     STABLE) y escribe budget_items.unit_price (que sólo dispara triggers
--     BEFORE) y catalog_item_recipes.state (sin triggers que reescriban
--     componentes). Nada vuelve a catalog_item_components.
--   · Guards de exclusión de estados (snapshot/cerrados/legacy-locked) viven
--     en refresh_budget_items_for_recipe (mig 039) y se respetan en cada nivel.
-- ==========================================================================

-- 1. Cascada recursiva hacia arriba por la cadena de anidación.
create or replace function cascade_recipe_recompute(p_recipe_id uuid, p_depth int default 0)
returns void
language plpgsql
as $$
declare
  v_composite     uuid;
  v_parent_recipe uuid;
begin
  if p_recipe_id is null or p_depth > 5 then
    return;
  end if;

  -- Nivel actual: estado + propagación a budget_items.
  perform recompute_recipe_state(p_recipe_id);
  perform refresh_budget_items_for_recipe(p_recipe_id);

  -- Compuesto al que pertenece esta receta.
  select composite_item_id into v_composite
  from catalog_item_recipes
  where id = p_recipe_id;
  if v_composite is null then
    return;
  end if;

  -- Subir: recetas que usan este compuesto como componente.
  for v_parent_recipe in
    select distinct c.recipe_id
    from catalog_item_components c
    where c.component_item_id = v_composite
  loop
    perform cascade_recipe_recompute(v_parent_recipe, p_depth + 1);
  end loop;
end;
$$;

comment on function cascade_recipe_recompute(uuid, int) is
  'Fase 2.D.3: recompone estado + budget_items de una receta y sube recursivamente por la cadena de anidación (cap 5). Reemplaza la propagación de un solo nivel de migs 039/040.';

-- 2. Re-cablear el trigger de catalog_item_components (mig 039) a la cascada.
create or replace function trg_refresh_bitems_on_components()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    perform cascade_recipe_recompute(old.recipe_id, 0);
    return old;

  elsif tg_op = 'UPDATE' then
    if (
      old.quantity         is distinct from new.quantity
      or old.component_item_id is distinct from new.component_item_id
      or old.brand_locked    is distinct from new.brand_locked
      or old.brand_text      is distinct from new.brand_text
      or old.supplier_locked is distinct from new.supplier_locked
      or old.supplier_id     is distinct from new.supplier_id
      or old.recipe_id       is distinct from new.recipe_id
    ) then
      perform cascade_recipe_recompute(new.recipe_id, 0);
      if old.recipe_id is distinct from new.recipe_id then
        perform cascade_recipe_recompute(old.recipe_id, 0);
      end if;
    end if;
    return new;

  else -- INSERT
    perform cascade_recipe_recompute(new.recipe_id, 0);
    return new;
  end if;
end;
$$;

-- 3. Re-cablear el trigger de supplier_prices (mig 032/040) a la cascada.
create or replace function trg_recompute_recipes_on_supplier_prices()
returns trigger language plpgsql as $$
declare
  v_recipe_id uuid;
  v_changed   boolean := true;
begin
  if tg_op = 'UPDATE' then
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
    -- Cascada recursiva: recompone esta receta + sube por anidación.
    perform cascade_recipe_recompute(v_recipe_id, 0);
  end loop;

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

-- ==========================================================================
-- FIN 041_recursive_recipe_price_cascade.sql
-- ==========================================================================

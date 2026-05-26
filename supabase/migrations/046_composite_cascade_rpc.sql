-- ==========================================================================
-- 046_composite_cascade_rpc.sql
-- Core Ops ERP — Performance del árbol de cascada: RPC única.
-- ==========================================================================
-- Problema:
--   Abrir/cambiar la cascada de un compuesto en Compras A llamaba a un walk
--   N+1 SERIAL en el server action (`buildCascade` en actions.ts y su gemelo
--   `buildRecipeTree` en page.tsx): ~32 round-trips PostgREST en fila para
--   re-recorrer un árbol que cabe en 1 consulta. Medido: 94% del tiempo
--   (~6.8s) era ese walk; el RPC de precio ya devuelve todo en 1 round-trip.
--
-- Solución:
--   Dos funciones nuevas que arman el árbol ANOTADO completo server-side en
--   UN round-trip. Puro SELECT, recursivas (cap 5), STABLE, SECURITY INVOKER
--   (la RLS del usuario aplica igual que en las consultas que reemplazan).
--
--   · `_cascade_nodes(recipe_id, depth, seen[])` → jsonb con la ESTRUCTURA
--     recursiva (designación, kind, cantidad, display_order, anidados, brand
--     lock, ids elegidos) + `isOfficial` por hoja simple. El PRECIO mostrado
--     lo sigue calculando el cliente desde sus precios ya cargados (para
--     mantener el comportamiento visual idéntico: el display usa "más barato
--     por ARS", distinto del total que prioriza por source).
--   · `compute_composite_cascade(recipe_id)` → jsonb { recipeId, recipeName,
--     total, maturity, nodes }. `total` y `maturity` salen de
--     `_compute_recipe_impl` (REUSADO, no duplicado) → idénticos a hoy.
--
-- Paridad garantizada con el walk que reemplaza:
--   · `isOfficial`: EXISTS oficial activo de la marca fijada (si brand_locked),
--     mismo predicado que `buildCascade` (sin filtro de supplier_lock). Marca
--     normalizada con lower(btrim()) como en _compute_recipe_impl / trigger 029.
--   · Recursión por `selected_recipe_id` válida ?? `is_default` (igual que hoy).
--   · `maturity` = peor estado entre componentes top-level (igual que el TS de
--     getRecipeCascade).
--
-- Naturaleza:
--   · ADITIVA: sólo CREATE FUNCTION. No toca _compute_recipe_impl, triggers,
--     cálculo de precio, RLS ni columnas.
--   · REVERSIBLE: DROP FUNCTION compute_composite_cascade(uuid); DROP FUNCTION
--     _cascade_nodes(uuid, int, uuid[]);
-- ==========================================================================

-- 1. Helper recursivo: estructura del árbol (sin precio de display).
create or replace function _cascade_nodes(p_recipe_id uuid, p_depth int, p_seen uuid[])
returns jsonb
language plpgsql
stable
as $$
declare
  v_nodes       jsonb := '[]'::jsonb;
  v_comp        record;
  v_chosen      uuid;
  v_is_official boolean;
  v_children    jsonb;
begin
  if p_depth > 5 or p_recipe_id = any(p_seen) then
    return '[]'::jsonb;
  end if;
  p_seen := p_seen || p_recipe_id;

  for v_comp in
    select c.id, c.component_item_id, c.quantity, c.display_order,
           c.brand_locked, c.brand_text, c.selected_supplier_price_id, c.selected_recipe_id,
           ci.kind, ci.designation, ci.unit_id
    from catalog_item_components c
    join catalog_items ci on ci.id = c.component_item_id
    where c.recipe_id = p_recipe_id
    order by c.display_order, c.created_at
  loop
    if v_comp.kind = 'composite' then
      -- Receta elegida (selected_recipe_id válida para este compuesto) ?? is_default.
      v_chosen := null;
      if v_comp.selected_recipe_id is not null then
        select id into v_chosen
        from catalog_item_recipes
        where id = v_comp.selected_recipe_id
          and composite_item_id = v_comp.component_item_id;
      end if;
      if v_chosen is null then
        select id into v_chosen
        from catalog_item_recipes
        where composite_item_id = v_comp.component_item_id
          and is_default = true;
      end if;

      v_children := case
        when v_chosen is not null then _cascade_nodes(v_chosen, p_depth + 1, p_seen)
        else '[]'::jsonb
      end;

      v_nodes := v_nodes || jsonb_build_object(
        'catalogItemId', v_comp.component_item_id,
        'designation',   v_comp.designation,
        'kind',          'composite',
        'quantity',      v_comp.quantity,
        'displayOrder',  v_comp.display_order,
        'recipeId',      v_chosen,
        'componentId',   v_comp.id,
        'children',      v_children
      );
    else
      -- isOfficial: EXISTS oficial activo de la marca fijada (si brand_locked).
      -- MISMO predicado que buildCascade (sin supplier_lock); marca con lower(btrim()).
      select exists(
        select 1 from supplier_prices sp
        where sp.catalog_item_id = v_comp.component_item_id
          and sp.source = 'oficial'
          and sp.active = true
          and (
            not v_comp.brand_locked
            or v_comp.brand_text is null
            or btrim(v_comp.brand_text) = ''
            or lower(btrim(sp.brand)) = lower(btrim(v_comp.brand_text))
          )
      ) into v_is_official;

      v_nodes := v_nodes || jsonb_build_object(
        'catalogItemId',           v_comp.component_item_id,
        'designation',             v_comp.designation,
        'kind',                    'simple',
        'quantity',                v_comp.quantity,
        'displayOrder',            v_comp.display_order,
        'isOfficial',              v_is_official,
        'unitId',                  v_comp.unit_id,
        'brandLocked',             v_comp.brand_locked,
        'brandText',               v_comp.brand_text,
        'componentId',             v_comp.id,
        'selectedSupplierPriceId', v_comp.selected_supplier_price_id
      );
    end if;
  end loop;

  return v_nodes;
end;
$$;

-- 2. RPC pública: estructura + total + maturity en 1 round-trip.
create or replace function compute_composite_cascade(p_recipe_id uuid)
returns jsonb
language plpgsql
stable
as $$
declare
  v_name     text;
  v_total    numeric := 0;
  v_comps    jsonb   := '[]'::jsonb;
  v_maturity text    := 'oficial';
  v_elem     jsonb;
  v_state    text;
  v_m        text;
  v_rank     int;
  v_worst    int := 0;
begin
  select name into v_name from catalog_item_recipes where id = p_recipe_id;
  if not found then
    return null;
  end if;

  -- total + componentes (depth 0) vía la MISMA función de precio (fuente única).
  select t.total, t.components_resolved
    into v_total, v_comps
  from _compute_recipe_impl(p_recipe_id, 0) t;

  -- maturity = peor estado entre componentes top-level (igual que getRecipeCascade hoy).
  if v_comps is null or jsonb_array_length(v_comps) = 0 then
    v_maturity := 'sin_precio';
  else
    for v_elem in select * from jsonb_array_elements(v_comps)
    loop
      if coalesce((v_elem->>'missing')::boolean, true) then
        v_m := 'sin_precio';
      else
        v_state := v_elem->>'price_state';
        v_m := case v_state
          when 'oficial'    then 'oficial'
          when 'manual'     then 'manual_ot'
          when 'proyectado' then 'proyectado'
          when 'sugerido'   then 'sugerido'
          else 'sin_precio'
        end;
      end if;
      v_rank := case v_m
        when 'oficial'    then 0
        when 'manual_ot'  then 1
        when 'proyectado' then 2
        when 'sugerido'   then 3
        else 4
      end;
      if v_rank > v_worst then
        v_worst := v_rank;
        v_maturity := v_m;
      end if;
    end loop;
  end if;

  return jsonb_build_object(
    'recipeId',   p_recipe_id,
    'recipeName', v_name,
    'total',      coalesce(v_total, 0),
    'maturity',   v_maturity,
    'nodes',      _cascade_nodes(p_recipe_id, 0, array[]::uuid[])
  );
end;
$$;

grant execute on function _cascade_nodes(uuid, int, uuid[]) to authenticated, service_role;
grant execute on function compute_composite_cascade(uuid) to authenticated, service_role;

-- ==========================================================================
-- FIN 046_composite_cascade_rpc.sql
-- ==========================================================================

-- ==========================================================================
-- 044_component_selected_recipe.sql
-- Core Ops ERP — Fase 2.G (B9): elección de receta de un compuesto anidado.
-- ==========================================================================
-- Concepto:
--   Cuando un compuesto X se agrega como componente de otro compuesto Y, hasta
--   ahora Y resolvía X SIEMPRE por la receta is_default de X. Ahora cada
--   componente-compuesto puede ELEGIR qué receta de X usar (igual que un simple
--   elige marca/precio). La elección es por componente-en-receta
--   (catalog_item_components). UN SOLO NIVEL: se elige la receta de X (el
--   componente directo); las recetas de los compuestos DENTRO de X ya quedaron
--   fijadas cuando se armó X. Default (NULL) = receta is_default (igual a hoy).
--
-- Cambios:
--   1. catalog_item_components.selected_recipe_id uuid NULL
--      → FK a catalog_item_recipes(id), ON DELETE SET NULL (si borran la receta
--        elegida, el componente vuelve a la default automáticamente).
--   2. _compute_recipe_impl (CREATE OR REPLACE): para un componente compuesto,
--      si hay receta elegida y sigue siendo válida (existe y pertenece a ese
--      compuesto) → la usa; si no → cae a la is_default (lógica de mig 043
--      intacta para el resto). Sin cambios para componentes simples.
--   3. trg_refresh_bitems_on_components (CREATE OR REPLACE): agrega
--      selected_recipe_id al gate de UPDATE para que cambiar la receta elegida
--      dispare la cascada de recompute (039/041) y refresque budget_items.
--
-- ── Excepción documentada a "no modificar _compute_recipe_impl/triggers" ────
--   Autorizada por el usuario para esta fase (mismo criterio que mig 043). El
--   comportamiento es un superconjunto del anterior: sin selección (NULL) el
--   resultado es idéntico al de mig 043. La selección sólo redirige qué receta
--   de un compuesto anidado se computa, respetando recursión y cap de profundidad.
-- ==========================================================================

-- 1. Columna de selección explícita de receta para un componente compuesto.
alter table catalog_item_components
  add column if not exists selected_recipe_id uuid
  references catalog_item_recipes(id) on delete set null;

comment on column catalog_item_components.selected_recipe_id is
  'Fase 2.G: receta elegida para este componente cuando es un compuesto anidado. NULL = usar la receta is_default del compuesto (default).';

-- 2. _compute_recipe_impl respetando la receta elegida del compuesto anidado.
create or replace function _compute_recipe_impl(p_recipe_id uuid, p_depth int)
returns table (
  total numeric,
  components_resolved jsonb,
  missing_count int,
  is_ready boolean
)
language plpgsql stable
as $$
declare
  v_max_depth constant int := 5;
  v_total       numeric := 0;
  v_missing     int     := 0;
  v_components  jsonb   := '[]'::jsonb;
  v_comp        record;
  v_default_recipe uuid;
  v_unit_price       numeric;
  v_brand_resolved   text;
  v_supplier_resolved uuid;
  v_supplier_name    text;
  v_source           text;
  v_state            text;
  v_line             numeric;
  v_inner_total      numeric;
  v_inner_ready      boolean;
begin
  if p_depth > v_max_depth then
    raise warning 'compute_recipe_unit_price: max_depth (%) excedida en recipe_id=%, rama tratada como sin_precio',
      v_max_depth, p_recipe_id;
    return query select 0::numeric, '[]'::jsonb, 1, false;
    return;
  end if;

  for v_comp in
    select c.*, ci.kind as item_kind, ci.designation as item_designation
    from catalog_item_components c
    join catalog_items ci on ci.id = c.component_item_id
    where c.recipe_id = p_recipe_id
    order by c.display_order, c.created_at
  loop
    v_unit_price        := null;
    v_brand_resolved    := null;
    v_supplier_resolved := null;
    v_supplier_name     := null;
    v_source            := null;
    v_state             := 'sin_precio';

    if v_comp.item_kind = 'composite' then
      -- Fase 2.G — componente compuesto: resolver vía la receta ELEGIDA
      -- (selected_recipe_id) si sigue siendo válida para este compuesto; si no,
      -- vía la receta is_default. NULL = comportamiento de mig 043.
      v_default_recipe := null;
      if v_comp.selected_recipe_id is not null then
        select id into v_default_recipe
        from catalog_item_recipes
        where id = v_comp.selected_recipe_id
          and composite_item_id = v_comp.component_item_id;
      end if;
      if v_default_recipe is null then
        select id into v_default_recipe
        from catalog_item_recipes
        where composite_item_id = v_comp.component_item_id
          and is_default = true;
      end if;

      if v_default_recipe is not null then
        select t.total, t.is_ready
          into v_inner_total, v_inner_ready
        from _compute_recipe_impl(v_default_recipe, p_depth + 1) t;
        if coalesce(v_inner_ready, false) then
          v_unit_price := v_inner_total;
          v_source     := 'oficial';
          v_state      := 'oficial';
        end if;
      end if;

    else
      -- Fase 2.F — componente simple con precio ELEGIDO explícitamente.
      -- Sólo si sigue vigente (activo, source válido, matchea locks).
      if v_comp.selected_supplier_price_id is not null then
        select
          case when sp.currency = 'USD'
               then sp.net_price * coalesce(sp.usd_rate, 1)
               else sp.net_price
          end / coalesce(nullif(sp.pack_quantity, 0), 1),
          sp.brand, sp.supplier_id, s.name, sp.source
        into v_unit_price, v_brand_resolved, v_supplier_resolved, v_supplier_name, v_source
        from supplier_prices sp
        left join suppliers s on s.id = sp.supplier_id
        where sp.id = v_comp.selected_supplier_price_id
          and sp.catalog_item_id = v_comp.component_item_id
          and sp.active = true
          and sp.source in ('oficial', 'manual_ot', 'proyectado', 'sugerido')
          and (
            not v_comp.brand_locked
            or lower(trim(coalesce(sp.brand, ''))) = lower(trim(coalesce(v_comp.brand_text, '')))
          )
          and (
            not v_comp.supplier_locked
            or sp.supplier_id = v_comp.supplier_id
          )
        limit 1;
      end if;

      -- Fallback (sin selección o selección no vigente): más barato por
      -- prioridad de source. Lógica original de mig 035, intacta.
      if v_unit_price is null then
        select
          case when sp.currency = 'USD'
               then sp.net_price * coalesce(sp.usd_rate, 1)
               else sp.net_price
          end / coalesce(nullif(sp.pack_quantity, 0), 1) as per_base_ars,
          sp.brand,
          sp.supplier_id,
          s.name,
          sp.source
        into
          v_unit_price,
          v_brand_resolved,
          v_supplier_resolved,
          v_supplier_name,
          v_source
        from supplier_prices sp
        left join suppliers s on s.id = sp.supplier_id
        where sp.catalog_item_id = v_comp.component_item_id
          and sp.active = true
          and sp.source in ('oficial', 'manual_ot', 'proyectado', 'sugerido')
          and (
            not v_comp.brand_locked
            or lower(trim(coalesce(sp.brand, ''))) = lower(trim(coalesce(v_comp.brand_text, '')))
          )
          and (
            not v_comp.supplier_locked
            or sp.supplier_id = v_comp.supplier_id
          )
        order by
          case sp.source
            when 'oficial'    then 1
            when 'manual_ot'  then 2
            when 'proyectado' then 3
            when 'sugerido'   then 4
            else 5
          end asc,
          (case when sp.currency = 'USD'
                then sp.net_price * coalesce(sp.usd_rate, 1)
                else sp.net_price
           end / coalesce(nullif(sp.pack_quantity, 0), 1)) asc,
          sp.price_date desc
        limit 1;
      end if;

      if v_unit_price is not null then
        v_state := case v_source
          when 'oficial'    then 'oficial'
          when 'manual_ot'  then 'manual'
          when 'proyectado' then 'proyectado'
          when 'sugerido'   then 'sugerido'
          else 'sin_precio'
        end;
      end if;
    end if;

    if v_unit_price is null then
      v_missing := v_missing + 1;
      v_line := 0;
    else
      v_line  := v_comp.quantity * v_unit_price;
      v_total := v_total + v_line;
    end if;

    v_components := v_components || jsonb_build_object(
      'component_id',       v_comp.id,
      'component_item_id',  v_comp.component_item_id,
      'designation',        v_comp.item_designation,
      'quantity',           v_comp.quantity,
      'brand_locked',       v_comp.brand_locked,
      'brand_text',         v_comp.brand_text,
      'brand_resolved',     v_brand_resolved,
      'supplier_locked',    v_comp.supplier_locked,
      'supplier_id',        coalesce(v_supplier_resolved, v_comp.supplier_id),
      'supplier_name',      v_supplier_name,
      'unit_price_ars',     v_unit_price,
      'line_subtotal',      v_line,
      'price_source',       v_source,
      'price_state',        v_state,
      'selected_supplier_price_id', v_comp.selected_supplier_price_id,
      'selected_recipe_id', v_comp.selected_recipe_id,
      'missing',            v_unit_price is null
    );
  end loop;

  return query select v_total, v_components, v_missing, (v_missing = 0);
end;
$$;

-- 3. Re-cablear el gate del trigger de catalog_item_components para que un
--    cambio de receta elegida dispare la cascada de recompute.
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
      or old.selected_supplier_price_id is distinct from new.selected_supplier_price_id
      or old.selected_recipe_id is distinct from new.selected_recipe_id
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

-- ==========================================================================
-- FIN 044_component_selected_recipe.sql
-- ==========================================================================

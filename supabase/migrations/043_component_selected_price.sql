-- ==========================================================================
-- 043_component_selected_price.sql
-- Core Ops ERP — Fase 2.F: selección explícita de precio por componente.
-- ==========================================================================
-- Concepto:
--   Hasta ahora una receta tomaba, por cada componente simple, el precio MÁS
--   BARATO dentro de la mejor fuente (oficial > manual_ot > proyectado >
--   sugerido). Ahora cada componente puede ELEGIR explícitamente qué
--   supplier_price usar (ej. una caja Schneider más cara por calidad). La
--   elección es por componente-en-receta (catalog_item_components), así el
--   mismo simple en dos recetas puede elegir distinto. Default (NULL) =
--   comportamiento actual (más barato).
--
-- Cambios:
--   1. catalog_item_components.selected_supplier_price_id uuid NULL
--      → FK a supplier_prices, ON DELETE SET NULL (si borran el precio elegido,
--        la receta vuelve al default automáticamente).
--   2. _compute_recipe_impl (CREATE OR REPLACE): para un componente simple, si
--      hay precio elegido y sigue VIGENTE (activo, source válido, matchea los
--      locks de marca/proveedor que puso OT) → usa ese; si no → cae al más
--      barato (lógica original intacta). Sin cambios para componentes compuestos.
--   3. trg_refresh_bitems_on_components (CREATE OR REPLACE): agrega
--      selected_supplier_price_id al gate de UPDATE para que cambiar la
--      selección dispare la cascada de recompute (039/041) y refresque
--      budget_items.
--
-- ── Excepción documentada a "no modificar _compute_recipe_impl/triggers" ────
--   Autorizada por el usuario para esta fase. El comportamiento es un
--   superconjunto del anterior: sin selección (NULL) el resultado es idéntico
--   bit a bit al de mig 035. La selección sólo redirige el matching de un
--   componente a un supplier_price concreto, respetando los mismos filtros de
--   lock y de source. No cambia firma, recursión, ni el cap de profundidad.
-- ==========================================================================

-- 1. Columna de selección explícita.
alter table catalog_item_components
  add column if not exists selected_supplier_price_id uuid
  references supplier_prices(id) on delete set null;

comment on column catalog_item_components.selected_supplier_price_id is
  'Fase 2.F: supplier_price elegido explícitamente para este componente en esta receta. NULL = usar el más barato vigente (default).';

-- 2. _compute_recipe_impl con respeto de la selección explícita.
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
      -- Componente compuesto: resolver vía receta is_default del compuesto.
      select id into v_default_recipe
      from catalog_item_recipes
      where composite_item_id = v_comp.component_item_id
        and is_default = true;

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
      'missing',            v_unit_price is null
    );
  end loop;

  return query select v_total, v_components, v_missing, (v_missing = 0);
end;
$$;

-- 3. Re-cablear el gate del trigger de catalog_item_components (mig 041) para
--    que un cambio de selección dispare la cascada de recompute.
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
-- FIN 043_component_selected_price.sql
-- ==========================================================================

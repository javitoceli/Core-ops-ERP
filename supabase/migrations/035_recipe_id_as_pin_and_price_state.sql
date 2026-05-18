-- ==========================================================================
-- 035_recipe_id_as_pin_and_price_state.sql
-- Core Ops ERP — Fase 2.B: recipe_id como pin explícito + price_state
-- granular en compute_recipe_unit_price.
--
-- Cambio conceptual #1 (recipe_id como pin):
--   `budget_items.recipe_id` deja de ser "override opcional" y pasa a ser
--   "pin explícito" (mismo patrón que supplier_price_id, mig 009). Es decir:
--   cuando se inserta un budget_item que apunta a un compuesto, la app debe
--   resolver la receta is_default usable (state IN ('pendiente','listo')) y
--   pinearla. Cambiar la default del compuesto NO afecta revisiones ya
--   creadas.
--
--   La FK (ON DELETE SET NULL) no cambia. La columna sigue NULLABLE
--   (compatibilidad con budget_items de ítems simples y con filas legacy
--   sin pin).
--
-- Cambio conceptual #2 (price_state granular):
--   _compute_recipe_impl amplía el matching de precios para componentes
--   simples: prioridad oficial > manual_ot > proyectado > sugerido. Reporta
--   el source efectivo en `price_state` (valores posibles: 'oficial',
--   'manual', 'proyectado', 'sugerido', 'sin_precio'). El cálculo del
--   total sigue siendo MIN per-base ARS dentro de la mejor fuente
--   disponible. Si no hay precio en ninguna fuente → 'sin_precio'.
--
--   `price_source` interno mantiene el valor crudo del enum
--   `supplier_prices.source` para no romper consumidores que ya leen ese
--   campo. `price_state` es el normalizado que consume el tooltip de UI.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Backfill de budget_items.recipe_id
-- --------------------------------------------------------------------------
-- Recorre budget_items con recipe_id IS NULL cuyo catalog_item es composite.
-- Para cada uno, busca la receta is_default usable (state IN ('pendiente',
-- 'listo')) y la setea como pin. Si todas las recetas del compuesto están en
-- 'borrador', emite RAISE NOTICE con el id y deja la fila como está
-- (no fail — datos legacy o compuestos que se cargaron antes de publicar
-- sus recetas).

do $backfill$
declare
  r record;
  v_recipe_id uuid;
begin
  for r in
    select bi.id as bi_id, bi.catalog_item_id, ci.designation
    from budget_items bi
    join catalog_items ci on ci.id = bi.catalog_item_id
    where bi.recipe_id is null
      and bi.catalog_item_id is not null
      and ci.kind = 'composite'
  loop
    select id into v_recipe_id
    from catalog_item_recipes
    where composite_item_id = r.catalog_item_id
      and is_default = true
      and state in ('pendiente', 'listo')
    limit 1;

    if v_recipe_id is not null then
      update budget_items set recipe_id = v_recipe_id where id = r.bi_id;
    else
      raise notice
        'Backfill 035: budget_item % (%) sin receta default usable (todas en borrador o sin recetas). recipe_id queda NULL.',
        r.bi_id, r.designation;
    end if;
  end loop;
end
$backfill$;

-- --------------------------------------------------------------------------
-- 2. compute_recipe_unit_price con price_state granular
-- --------------------------------------------------------------------------
-- Reemplaza _compute_recipe_impl para:
--   · matchear precios con prioridad oficial > manual_ot > proyectado > sugerido,
--   · respetar locks brand/supplier en todas las fuentes,
--   · devolver price_state normalizado por la UI:
--       'oficial' / 'manual' / 'proyectado' / 'sugerido' / 'sin_precio'
--   · mantener price_source = source crudo de supplier_prices (para
--     consumidores existentes).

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
      -- Locks no aplican. Para el anidado solo tomamos precio si is_ready.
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
      -- Componente simple: matching por prioridad oficial → manual_ot →
      -- proyectado → sugerido. CASE en ORDER BY garantiza el orden;
      -- empate dentro de tier desempata por MIN per-base + price_date desc.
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
      'missing',            v_unit_price is null
    );
  end loop;

  return query select v_total, v_components, v_missing, (v_missing = 0);
end;
$$;

-- ==========================================================================
-- FIN 035_recipe_id_as_pin_and_price_state.sql
-- ==========================================================================

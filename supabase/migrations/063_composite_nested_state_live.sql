-- ==========================================================================
-- 063_composite_nested_state_live.sql
-- Core Ops ERP — Estado de un componente COMPUESTO ANIDADO: propagar el peor
-- estado REAL de su sub-árbol (madurez viva), no un 'oficial' hardcodeado.
-- ==========================================================================
-- Bug (post-smoke 2026-08): en _compute_recipe_impl, la rama de componente
-- compuesto anidado seteaba `v_state := 'oficial'` siempre que el sub-árbol
-- estuviera completo (is_ready), sin mirar la madurez interna. Un anidado con
-- todas sus hojas Proyectadas / Manual OT / Desactualizadas entraba al padre
-- como 'oficial' → el padre podía rotularse "Actualizado" con componentes que
-- en su fila real figuran Proyectado (criterio pre-madurez, quedó al escribir
-- la mig 032 y nunca se actualizó con el aging de la 054).
--
-- Fix: tras resolver el sub-árbol, derivar el price_state del componente
-- anidado como el PEOR estado entre sus components_resolved (misma jerarquía
-- canónica de 054/lib/revisionMaturity: oficial < proyectado < desactualizado
-- < manual < sugerido). Va de la mano del endurecimiento de compositeState en
-- lib/priceMaturity (Actualizado ⇔ todos los componentes Actualizados VIVOS):
-- juntos hacen que el estado del compuesto sea espejo del ítem vivo en TODAS
-- las vistas (catálogo Compras A, cómputo/Análisis OT, cascada).
--
-- Naturaleza:
--   · Reescribe UNA función existente (create or replace, misma firma).
--     Base = versión de la mig 058 (USD vivo); el ÚNICO cambio es la rama
--     `item_kind = 'composite'` (propagación del peor estado interno) y las
--     variables auxiliares que necesita.
--   · NO cambia precios ni totales: v_unit_price/v_total idénticos. Sólo el
--     price_state reportado del componente anidado.
--   · Consumidores: compute_recipe_totals (048), compute_recipe_prices (049),
--     compute_recipe_unit_price (032), compute_composite_cascade (054) — todos
--     delegan acá; ningún cambio de firma.
--
-- Reversibilidad: restaurar la versión de la mig 058 (create or replace).
-- ==========================================================================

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
  -- 063 — components_resolved del sub-árbol anidado + acumuladores de peor estado.
  v_inner_components jsonb;
  v_elem             jsonb;
  v_m                text;
  v_m_rank           int;
  v_state_rank       int;
  -- Caducidad por antigüedad (config de la org de la receta).
  v_org        uuid;
  v_t1         int     := 30;
  v_t2         int     := 90;
  v_coef       numeric := 1.0;
  v_threshold  int;
  v_price_date date;
  v_age        int;
  -- 058 — tasa oficial viva (null si nunca se guardó → fallback sp.usd_rate).
  v_usd_rate   numeric := null;
  v_currency   text;
begin
  if p_depth > v_max_depth then
    raise warning 'compute_recipe_unit_price: max_depth (%) excedida en recipe_id=%, rama tratada como sin_precio',
      v_max_depth, p_recipe_id;
    return query select 0::numeric, '[]'::jsonb, 1, false;
    return;
  end if;

  -- Config de caducidad + tasa viva de la org dueña de la receta.
  select organization_id into v_org from catalog_item_recipes where id = p_recipe_id;
  if v_org is not null then
    select t1_days, t2_days, projection_coefficient
      into v_t1, v_t2, v_coef
    from org_price_aging_settings
    where organization_id = v_org;
    if not found then
      v_t1 := 30; v_t2 := 90; v_coef := 1.0;
    end if;
    select rate into v_usd_rate from org_usd_rate where organization_id = v_org;
    if v_usd_rate is not null and v_usd_rate <= 0 then
      v_usd_rate := null;
    end if;
  end if;
  v_threshold := v_t1 + v_t2;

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
    v_price_date        := null;
    v_currency          := null;

    if v_comp.item_kind = 'composite' then
      -- Componente compuesto: resolver vía la receta ELEGIDA (selected_recipe_id)
      -- si sigue siendo válida para este compuesto; si no, vía is_default.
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
        select t.total, t.is_ready, t.components_resolved
          into v_inner_total, v_inner_ready, v_inner_components
        from _compute_recipe_impl(v_default_recipe, p_depth + 1) t;
        if coalesce(v_inner_ready, false) then
          v_unit_price := v_inner_total;
          v_source     := 'oficial';
          -- 063 — el estado del anidado ya NO se hardcodea 'oficial': se
          -- propaga el PEOR estado real de su sub-árbol (jerarquía canónica
          -- 054: oficial < proyectado < desactualizado < manual < sugerido),
          -- para que el padre derive su estado como espejo del ítem vivo.
          v_state := 'oficial';
          v_state_rank := 0;
          for v_elem in select * from jsonb_array_elements(coalesce(v_inner_components, '[]'::jsonb))
          loop
            v_m := coalesce(v_elem->>'price_state', 'sin_precio');
            v_m_rank := case v_m
              when 'oficial'        then 0
              when 'proyectado'     then 1
              when 'desactualizado' then 2
              when 'manual'         then 3
              when 'sugerido'       then 4
              else 5
            end;
            if v_m_rank > v_state_rank then
              v_state_rank := v_m_rank;
              v_state      := v_m;
            end if;
          end loop;
        end if;
      end if;

    else
      -- Componente simple con precio ELEGIDO explícitamente (mig 043).
      -- Sólo si sigue vigente (activo, source válido, matchea locks).
      -- 058: conversión USD con tasa viva (fallback snapshot de la fila).
      if v_comp.selected_supplier_price_id is not null then
        select
          case when sp.currency = 'USD'
               then sp.net_price * coalesce(v_usd_rate, sp.usd_rate, 1)
               else sp.net_price
          end / coalesce(nullif(sp.pack_quantity, 0), 1),
          sp.brand, sp.supplier_id, s.name, sp.source, sp.price_date::date, sp.currency
        into v_unit_price, v_brand_resolved, v_supplier_resolved, v_supplier_name, v_source, v_price_date, v_currency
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

      -- Fallback (sin selección o selección no vigente): el más barato entre los
      -- que COMPITEN. Tiering: (1) oficial Actualizado+Proyectado (edad ≤ T1+T2),
      -- (2) oficial Desactualizado (real pero viejo), (3) manual_ot, (4) sugerido.
      -- Dentro de cada tier, menor precio comparable per-base (al proyectado ARS
      -- se le aplica el coeficiente para comparar; USD nunca lo lleva) y luego
      -- price_date desc.
      if v_unit_price is null then
        select
          case when sp.currency = 'USD'
               then sp.net_price * coalesce(v_usd_rate, sp.usd_rate, 1)
               else sp.net_price
          end / coalesce(nullif(sp.pack_quantity, 0), 1) as per_base_ars,
          sp.brand,
          sp.supplier_id,
          s.name,
          sp.source,
          sp.price_date::date,
          sp.currency
        into
          v_unit_price,
          v_brand_resolved,
          v_supplier_resolved,
          v_supplier_name,
          v_source,
          v_price_date,
          v_currency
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
          -- tier de competencia
          case
            when sp.source = 'oficial' and coalesce(current_date - sp.price_date::date, 0) <= v_threshold then 1
            when sp.source = 'oficial'   then 2   -- desactualizado
            when sp.source = 'manual_ot' then 3
            when sp.source = 'sugerido'  then 4
            else 5
          end asc,
          -- valor comparable (proyectado ARS: × coeficiente; USD nunca — el
          -- dólar vivo ya ajusta el peso, sin doble ajuste)
          ((case when sp.currency = 'USD'
                 then sp.net_price * coalesce(v_usd_rate, sp.usd_rate, 1)
                 else sp.net_price
            end / coalesce(nullif(sp.pack_quantity, 0), 1))
           * case
               when sp.source = 'oficial'
                    and sp.currency <> 'USD'
                    and coalesce(current_date - sp.price_date::date, 0) >  v_t1
                    and coalesce(current_date - sp.price_date::date, 0) <= v_threshold
               then v_coef else 1 end) asc,
          sp.price_date desc
        limit 1;
      end if;

      -- Estado derivado por antigüedad.
      --   ARS oficial: Actualizado (≤T1) → Proyectado (≤T1+T2, × coef) →
      --                Desactualizado.
      --   USD oficial (058): Actualizado (≤T1+T2) → Desactualizado. Sin
      --                Proyectado y sin coeficiente.
      if v_unit_price is not null then
        if v_source = 'oficial' then
          v_age := coalesce(current_date - v_price_date, 0);
          if v_currency = 'USD' then
            if v_age <= v_threshold then
              v_state := 'oficial';                        -- Actualizado
            else
              v_state := 'desactualizado';                 -- viejo, no compite
            end if;
          elsif v_age <= v_t1 then
            v_state := 'oficial';                          -- Actualizado
          elsif v_age <= v_threshold then
            v_state := 'proyectado';
            v_unit_price := v_unit_price * v_coef;         -- precio proyectado (≥ raw)
          else
            v_state := 'desactualizado';                   -- viejo, no compite (fallback)
          end if;
        elsif v_source = 'manual_ot' then
          v_state := 'manual';
        elsif v_source = 'sugerido' then
          v_state := 'sugerido';
        else
          v_state := 'sin_precio';
        end if;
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

grant execute on function _compute_recipe_impl(uuid, int) to authenticated, service_role;

-- ==========================================================================
-- FIN 063_composite_nested_state_live.sql
-- ==========================================================================

-- ==========================================================================
-- 054_price_aging_competition.sql
-- Core Ops ERP — Caducidad del precio por antigüedad + nueva regla de
-- competencia (reemplaza el "oficial-first").
-- ==========================================================================
-- Decisión de negocio (ciclo de vida del precio OFICIAL por antigüedad):
--   · Actualizado   : edad ≤ T1            → COMPITE por menor precio.
--   · Proyectado    : T1 < edad ≤ T1+T2    → COMPITE (precio × coeficiente, ≥ 1).
--   · Desactualizado: edad > T1+T2         → NO compite; referencia de riesgo.
--   manual_ot / sugerido NO compiten. (El precio "borrador" de mig 053 es una
--   categoría aparte que tampoco compite y no toca supplier_prices.)
--
-- Resolución del ganador (reemplaza oficial-first): entre los que COMPITEN
-- (Actualizado + Proyectado) gana el MENOR; Desactualizado/Manual OT/Sugerido
-- quedan como fallback (Desactualizado real-pero-viejo por encima de manual_ot).
--
-- T1/T2/coeficiente son CONFIGURABLES con default IEC (1 mes / 3 meses / 1.0),
-- en la tabla org_price_aging_settings (este archivo). Un futuro panel de OT la
-- editará (NO se construye ahora). El coeficiente es un PLACEHOLDER identidad
-- (1.0, monótono ≥ 1 — nunca reduce un precio) hasta definir la fórmula real.
--
-- Naturaleza:
--   · ADITIVA en datos: CREATE TABLE + RLS + seed. No borra ni reescribe filas.
--   · Reescribe DOS funciones existentes (create or replace, misma firma):
--       _compute_recipe_impl(uuid,int)  — versión vigente = mig 044.
--       compute_composite_cascade(uuid) — versión vigente = mig 046.
--     La madurez del precio se DERIVA por antigüedad dentro del cálculo; con el
--     coeficiente default (1.0) los TOTALES no cambian (sólo cambia qué precio
--     gana cuando hay un desactualizado más barato que un fresco, y las
--     etiquetas de madurez). Snapshots congelados intactos (este cálculo es
--     VIVO; las revisiones congeladas leen su snapshot, no esta RPC).
--   · is_min_price (mig 020) NO cambia de comportamiento: queda como pista
--     "★ oficial más barato", NO como autoridad de competencia (la competencia
--     Actualizado+Proyectado se resuelve read-time / acá). Se reetiqueta su
--     comentario.
--
-- Reversibilidad:
--   drop table org_price_aging_settings;  -- (cascade no necesario)
--   y restaurar _compute_recipe_impl / compute_composite_cascade a mig 044/046.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Tabla de configuración de caducidad por organización (default IEC).
-- --------------------------------------------------------------------------
create table if not exists org_price_aging_settings (
  organization_id uuid primary key references organizations(id) on delete cascade,
  t1_days int not null default 30,                 -- Actualizado: 0..T1 (≈ 1 mes)
  t2_days int not null default 90,                 -- Proyectado: T1..T1+T2 (≈ 3 meses)
  projection_coefficient numeric not null default 1.0,  -- ≥ 1 (sólo sube); placeholder identidad
  updated_at timestamptz not null default now(),
  constraint org_price_aging_t1_pos  check (t1_days > 0),
  constraint org_price_aging_t2_pos  check (t2_days > 0),
  constraint org_price_aging_coef_ge1 check (projection_coefficient >= 1.0)
);

comment on table org_price_aging_settings is
  'Parámetros de caducidad del precio por org: T1 (Actualizado), T2 (Proyectado) y coeficiente de proyección (≥1, sólo sube). Default IEC 30/90/1.0. Editable por un futuro panel de OT.';

alter table org_price_aging_settings enable row level security;

create policy org_price_aging_settings_rw on org_price_aging_settings
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

grant select, insert, update, delete on org_price_aging_settings to authenticated, service_role;

-- Seed: default IEC para toda org existente (idempotente).
insert into org_price_aging_settings (organization_id, t1_days, t2_days, projection_coefficient)
select id, 30, 90, 1.0 from organizations
on conflict (organization_id) do nothing;

-- --------------------------------------------------------------------------
-- 2. _compute_recipe_impl — competencia por antigüedad (reemplaza oficial-first).
--    Base: mig 044 (selección explícita de precio/receta + locks + recursión).
--    Cambios: tiering por antigüedad (compiten Actualizado+Proyectado; el viejo
--    Desactualizado y manual_ot/sugerido caen como fallback), price_state
--    derivado por edad ('oficial'/'proyectado'/'desactualizado'), y precio del
--    proyectado × coeficiente (≥1).
-- --------------------------------------------------------------------------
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
  -- Caducidad por antigüedad (config de la org de la receta).
  v_org        uuid;
  v_t1         int     := 30;
  v_t2         int     := 90;
  v_coef       numeric := 1.0;
  v_threshold  int;
  v_price_date date;
  v_age        int;
begin
  if p_depth > v_max_depth then
    raise warning 'compute_recipe_unit_price: max_depth (%) excedida en recipe_id=%, rama tratada como sin_precio',
      v_max_depth, p_recipe_id;
    return query select 0::numeric, '[]'::jsonb, 1, false;
    return;
  end if;

  -- Config de caducidad de la org dueña de la receta (fallback a default IEC).
  select organization_id into v_org from catalog_item_recipes where id = p_recipe_id;
  if v_org is not null then
    select t1_days, t2_days, projection_coefficient
      into v_t1, v_t2, v_coef
    from org_price_aging_settings
    where organization_id = v_org;
    if not found then
      v_t1 := 30; v_t2 := 90; v_coef := 1.0;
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
      -- Componente simple con precio ELEGIDO explícitamente (mig 043).
      -- Sólo si sigue vigente (activo, source válido, matchea locks).
      if v_comp.selected_supplier_price_id is not null then
        select
          case when sp.currency = 'USD'
               then sp.net_price * coalesce(sp.usd_rate, 1)
               else sp.net_price
          end / coalesce(nullif(sp.pack_quantity, 0), 1),
          sp.brand, sp.supplier_id, s.name, sp.source, sp.price_date::date
        into v_unit_price, v_brand_resolved, v_supplier_resolved, v_supplier_name, v_source, v_price_date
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
      -- Dentro de cada tier, menor precio comparable per-base (al proyectado se le
      -- aplica el coeficiente para comparar) y luego price_date desc.
      if v_unit_price is null then
        select
          case when sp.currency = 'USD'
               then sp.net_price * coalesce(sp.usd_rate, 1)
               else sp.net_price
          end / coalesce(nullif(sp.pack_quantity, 0), 1) as per_base_ars,
          sp.brand,
          sp.supplier_id,
          s.name,
          sp.source,
          sp.price_date::date
        into
          v_unit_price,
          v_brand_resolved,
          v_supplier_resolved,
          v_supplier_name,
          v_source,
          v_price_date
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
          -- valor comparable (proyectado: × coeficiente)
          ((case when sp.currency = 'USD'
                 then sp.net_price * coalesce(sp.usd_rate, 1)
                 else sp.net_price
            end / coalesce(nullif(sp.pack_quantity, 0), 1))
           * case
               when sp.source = 'oficial'
                    and coalesce(current_date - sp.price_date::date, 0) >  v_t1
                    and coalesce(current_date - sp.price_date::date, 0) <= v_threshold
               then v_coef else 1 end) asc,
          sp.price_date desc
        limit 1;
      end if;

      -- Estado derivado por antigüedad + precio del proyectado × coeficiente.
      if v_unit_price is not null then
        if v_source = 'oficial' then
          v_age := coalesce(current_date - v_price_date, 0);
          if v_age <= v_t1 then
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

-- --------------------------------------------------------------------------
-- 3. compute_composite_cascade — madurez (peor estado) con la nueva jerarquía.
--    Base: mig 046. Cambio: el ranking incluye 'desactualizado' y trata
--    Proyectado como competidor (peor que Actualizado pero mejor que el resto).
--    _cascade_nodes (mig 046) no cambia.
-- --------------------------------------------------------------------------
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

  -- maturity = peor estado entre componentes top-level. Jerarquía (competidores
  -- primero): oficial < proyectado < desactualizado < manual_ot < sugerido < sin_precio.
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
          when 'oficial'        then 'oficial'
          when 'proyectado'     then 'proyectado'
          when 'desactualizado' then 'desactualizado'
          when 'manual'         then 'manual_ot'
          when 'sugerido'       then 'sugerido'
          else 'sin_precio'
        end;
      end if;
      v_rank := case v_m
        when 'oficial'        then 0
        when 'proyectado'     then 1
        when 'desactualizado' then 2
        when 'manual_ot'      then 3
        when 'sugerido'       then 4
        else 5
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

grant execute on function _compute_recipe_impl(uuid, int) to authenticated, service_role;
grant execute on function compute_composite_cascade(uuid) to authenticated, service_role;

-- --------------------------------------------------------------------------
-- 4. price_request_items.current_source: admitir 'desactualizado' (ahora es una
--    madurez canónica; OT puede pedir un precio porque el actual caducó).
--    Aditivo: sólo amplía el conjunto permitido del check (mig 023).
-- --------------------------------------------------------------------------
alter table price_request_items
  drop constraint if exists price_request_items_current_source_check;
alter table price_request_items
  add constraint price_request_items_current_source_check
  check (current_source in ('oficial', 'manual_ot', 'proyectado', 'desactualizado', 'sugerido', 'sin_precio'));

-- --------------------------------------------------------------------------
-- 5. is_min_price: re-etiquetar su rol (ya NO es autoridad de competencia).
-- --------------------------------------------------------------------------
comment on function refresh_min_price_for_item(uuid) is
  'Mantiene is_min_price = oficial más barato del ítem. Es una PISTA (★), NO la autoridad de competencia: la regla Actualizado+Proyectado compiten / Desactualizado no se resuelve read-time (lib/priceAging) y en _compute_recipe_impl (mig 054). No representa "oficial-first".';

-- ==========================================================================
-- FIN 054_price_aging_competition.sql
-- ==========================================================================

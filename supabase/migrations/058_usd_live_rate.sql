-- ==========================================================================
-- 058_usd_live_rate.sql
-- Core Ops ERP — El peso de un precio USD se deriva SIEMPRE del dólar oficial
-- VIVO (no del snapshot por fila supplier_prices.usd_rate).
-- ==========================================================================
-- Decisión de producto:
--   · Lo único que se persiste de un precio USD es el monto en USD. El peso se
--     deriva de la cotización oficial vigente en todos lados: display de
--     Compras A, competencia de menor precio, RPC de compuestos y el ARS
--     cacheado en budget_items de revisiones NO congeladas.
--   · ÚNICA excepción: el snapshot comercial. Al enviar la revisión al cliente
--     se congela el peso al dólar de ese momento (columna
--     budget_revisions.usd_rate_at_send, escrita por markRevisionSentToClient)
--     y no se mueve nunca más (las cascadas ya excluyen estados congelados).
--   · Madurez de un precio USD: SOLO 2 estados — Actualizado (edad ≤ T1+T2) →
--     Desactualizado (> T1+T2). NUNCA Proyectado y NUNCA se aplica el
--     coeficiente de proyección (el dólar ya ajusta el peso; sería doble ajuste).
--     El umbral reusa T1+T2 de org_price_aging_settings (no hay parámetro nuevo).
--
-- Arquitectura ("caché que sigue al dólar", precedente Compras B V1.5):
--   · Tabla org_usd_rate = cotización oficial vigente por org. La escribe la app
--     (helper getLiveUsdRate) cuando el fetch vivo (dolarapi/argentinadatos,
--     cache 1h) devuelve un valor distinto al guardado.
--   · Toda conversión USD→ARS en SQL usa coalesce(tasa viva, sp.usd_rate, 1):
--     la fila cae al snapshot histórico SOLO si nunca se guardó tasa viva
--     (degradación, no comportamiento normal).
--   · Trigger en org_usd_rate: al cambiar la tasa se refresca el ARS cacheado
--     (budget_items de simples pinneados a precios USD + cascada de recetas con
--     componentes USD + is_min_price), respetando la exclusión de revisiones
--     congeladas de mig 039. budget_items.unit_price sigue siendo el ARS fuente
--     de verdad que leen todos los consumidores — nadie más cambia.
--
-- Naturaleza:
--   · ADITIVA en datos: CREATE TABLE org_usd_rate + RLS (sin seed: hasta el
--     primer fetch, el SQL cae al snapshot por fila = comportamiento previo;
--     aplicar esta migración NO cambia ningún número por sí sola).
--   · ALTER budget_revisions: columna usd_rate_at_send (null = sin USD/legacy).
--   · Reescribe DOS funciones existentes (create or replace, misma firma):
--       _compute_recipe_impl(uuid,int)   — versión vigente = mig 054.
--       refresh_min_price_for_item(uuid) — versión vigente = mig 020.
--   · Snapshots congelados intactos: catalog_recipe_snapshots /
--     revision_commercial_snapshots / purchase_approved_items no se tocan, y
--     refresh_usd_budget_items excluye los mismos estados que mig 039.
--
-- Reversibilidad:
--   drop trigger trg_org_usd_rate_refresh on org_usd_rate;
--   drop function trg_org_usd_rate_refresh(), refresh_usd_budget_items(uuid);
--   drop table org_usd_rate;
--   alter table budget_revisions drop column usd_rate_at_send;
--   y restaurar _compute_recipe_impl (mig 054) y refresh_min_price_for_item (mig 020).
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Tabla org_usd_rate — cotización oficial vigente por organización.
-- --------------------------------------------------------------------------
create table if not exists org_usd_rate (
  organization_id uuid primary key references organizations(id) on delete cascade,
  rate       numeric(14,4) not null check (rate > 0),
  rate_date  text,          -- fecha reportada por la fuente (ISO / YYYY-MM-DD)
  source     text,          -- etiqueta de la fuente ('oficial · venta')
  fetched_at timestamptz not null default now()
);

comment on table org_usd_rate is
  'Cotización USD oficial VIGENTE por org (cache DB de la fuente viva dolarapi/argentinadatos, refresco ~1h vía getLiveUsdRate). Fuente única de conversión USD→ARS para precios vivos; supplier_prices.usd_rate queda como referencia histórica/fallback.';

alter table org_usd_rate enable row level security;

create policy org_usd_rate_rw on org_usd_rate
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

grant select, insert, update, delete on org_usd_rate to authenticated, service_role;

-- --------------------------------------------------------------------------
-- 2. budget_revisions.usd_rate_at_send — dólar de referencia del snapshot
--    comercial (capturado al enviar al cliente; inmutable de facto porque la
--    revisión queda congelada). NULL = enviada sin captura (legacy) o sin USD.
-- --------------------------------------------------------------------------
alter table budget_revisions
  add column if not exists usd_rate_at_send numeric(14,4);

comment on column budget_revisions.usd_rate_at_send is
  'Cotización USD oficial capturada al enviar la revisión al cliente (markRevisionSentToClient). Dólar de referencia de la cotización congelada; NULL en revisiones legacy o nunca enviadas.';

-- --------------------------------------------------------------------------
-- 3. _compute_recipe_impl — conversión USD con tasa VIVA + madurez USD 2 estados.
--    Base: mig 054 (tiering por antigüedad + coeficiente). Cambios:
--      · v_usd_rate := org_usd_rate.rate (junto a la config T1/T2/coef).
--      · Conversión: sp.net_price * coalesce(v_usd_rate, sp.usd_rate, 1).
--      · Madurez USD: edad ≤ T1+T2 → 'oficial' (Actualizado); > T1+T2 →
--        'desactualizado'. NUNCA 'proyectado', NUNCA × coeficiente.
--      · El coeficiente del ORDER BY comparable tampoco se aplica a filas USD.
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

-- --------------------------------------------------------------------------
-- 4. refresh_min_price_for_item — la pista ★ también compara con la tasa viva.
--    Base: mig 020 (sólo source='oficial'). Cambio: comparable USD =
--    net_price * coalesce(tasa viva, usd_rate); elegible si hay ALGUNA tasa.
-- --------------------------------------------------------------------------
create or replace function refresh_min_price_for_item(p_item_id uuid)
returns void language plpgsql as $$
declare
  v_rate numeric;
begin
  -- Tasa viva de la org del ítem (null → fallback al snapshot por fila).
  select r.rate into v_rate
  from org_usd_rate r
  join catalog_items ci on ci.organization_id = r.organization_id
  where ci.id = p_item_id;
  if v_rate is not null and v_rate <= 0 then
    v_rate := null;
  end if;

  update supplier_prices
  set is_min_price = false
  where catalog_item_id = p_item_id and is_min_price = true;

  update supplier_prices
  set is_min_price = true
  where id = (
    select id from supplier_prices
    where catalog_item_id = p_item_id
      and active = true
      and source = 'oficial'
      and (
        currency = 'ARS'
        or (currency = 'USD' and (coalesce(v_rate, usd_rate) is not null and coalesce(v_rate, usd_rate) > 0))
      )
    order by
      case
        when currency = 'ARS' then net_price
        else net_price * coalesce(v_rate, usd_rate)
      end asc,
      price_date desc
    limit 1
  );
end;
$$;

-- --------------------------------------------------------------------------
-- 5. refresh_usd_budget_items(org) — re-deriva el ARS cacheado de los ítems USD
--    en revisiones NO congeladas cuando cambia la tasa viva.
--      (a) Simples pinneados a un supplier_price USD: replica el pin de
--          pinPriceToBudgetItem (V2.5): fila en formato pack (unit_symbol del
--          budget_item == símbolo del pack_unit) → ARS absoluto del pack;
--          si no → per-unidad-base. Redondeo a centavos como netPriceArs.
--      (b) Recetas con componentes de ítems con precio USD activo: cascada
--          recursiva existente (mig 041) — misma maquinaria que un cambio de
--          precio; respeta la exclusión de estados congelados de mig 039.
--      (c) is_min_price de los ítems con precios USD (pista ★).
-- --------------------------------------------------------------------------
create or replace function refresh_usd_budget_items(p_org uuid)
returns void
language plpgsql
as $$
declare
  v_rate   numeric;
  v_recipe uuid;
  v_item   uuid;
begin
  if p_org is null then
    return;
  end if;

  select rate into v_rate from org_usd_rate where organization_id = p_org;
  if v_rate is null or v_rate <= 0 then
    return;
  end if;

  -- (a) Simples pinneados a precio USD (misma lista de exclusión que mig 039).
  update budget_items bi
     set unit_price = round(
       case when cu.symbol is not null
                 and lower(trim(coalesce(bi.unit_symbol, ''))) = lower(trim(cu.symbol))
            then round(sp.net_price * v_rate, 2)                                        -- pack completo
            else round(sp.net_price * v_rate, 2) / coalesce(nullif(sp.pack_quantity, 0), 1)  -- per unidad base
       end, 2)
    from supplier_prices sp
    left join catalog_units cu on cu.id = sp.pack_unit_id,
    budget_typologies bt
    join budget_levels bl on bl.id = bt.level_id
    join budget_revisions br on br.id = bl.revision_id
   where bi.supplier_price_id = sp.id
     and bi.typology_id = bt.id
     and bi.organization_id = p_org
     and bi.recipe_id is null
     and sp.currency = 'USD'
     and sp.active = true
     and br.status not in (
       'enviada_cliente'::revision_status,
       'aceptada_cliente'::revision_status,
       'rechazada_cliente'::revision_status,
       'reemplazada'::revision_status,
       'cancelada'::revision_status,
       'aprobado'::revision_status,
       'emitido'::revision_status,
       'aceptado'::revision_status,
       'rechazado'::revision_status,
       'recotizado'::revision_status,
       'anulado'::revision_status
     )
     and bi.unit_price is distinct from round(
       case when cu.symbol is not null
                 and lower(trim(coalesce(bi.unit_symbol, ''))) = lower(trim(cu.symbol))
            then round(sp.net_price * v_rate, 2)
            else round(sp.net_price * v_rate, 2) / coalesce(nullif(sp.pack_quantity, 0), 1)
       end, 2);

  -- (b) Recetas cuyo árbol incluye ítems con precio USD activo → cascada
  --     recursiva (recompone estado + budget_items y sube por anidación).
  for v_recipe in
    select distinct c.recipe_id
    from catalog_item_components c
    where c.organization_id = p_org
      and exists (
        select 1 from supplier_prices sp
        where sp.catalog_item_id = c.component_item_id
          and sp.organization_id = p_org
          and sp.active = true
          and sp.currency = 'USD'
      )
  loop
    perform cascade_recipe_recompute(v_recipe, 0);
  end loop;

  -- (c) Pista ★ de menor oficial en ítems con precios USD.
  for v_item in
    select distinct sp.catalog_item_id
    from supplier_prices sp
    where sp.organization_id = p_org
      and sp.active = true
      and sp.currency = 'USD'
  loop
    perform refresh_min_price_for_item(v_item);
  end loop;
end;
$$;

comment on function refresh_usd_budget_items(uuid) is
  '058: re-deriva el ARS cacheado (budget_items, cascada de recetas, is_min_price) de los precios USD con la tasa viva de org_usd_rate. Disparado por trigger al cambiar la tasa. Excluye revisiones congeladas (misma lista que mig 039).';

-- --------------------------------------------------------------------------
-- 6. Trigger: cambio de tasa viva → refresh del ARS cacheado.
-- --------------------------------------------------------------------------
create or replace function trg_org_usd_rate_refresh()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'INSERT' or old.rate is distinct from new.rate then
    perform refresh_usd_budget_items(new.organization_id);
  end if;
  return new;
end;
$$;

drop trigger if exists trg_org_usd_rate_refresh on org_usd_rate;
create trigger trg_org_usd_rate_refresh
  after insert or update on org_usd_rate
  for each row execute function trg_org_usd_rate_refresh();

grant execute on function refresh_usd_budget_items(uuid) to authenticated, service_role;

-- ==========================================================================
-- FIN 058_usd_live_rate.sql
-- ==========================================================================

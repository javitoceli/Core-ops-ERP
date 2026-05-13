-- ==========================================================================
-- 029_resolve_requests_strict_identity.sql
-- Core Ops ERP — V2.5: corrección crítica del trigger de auto-resolución.
--
-- Problema previo:
--   resolve_price_requests_for_official cerraba TODOS los price_request_items
--   abiertos del mismo catalog_item cuando llegaba un supplier_price oficial,
--   sin importar si el formato/unidad o la marca pedida coincidían. Eso
--   resolvía pedidos distintos con un precio que no les correspondía.
--
-- Fix:
--   El trigger ahora exige match estricto por:
--     · catalog_item_id (igual que antes),
--     · unidad/formato efectivo del nuevo precio (pack_unit symbol si hay
--       pack_unit_id; sino unidad base del catalog_item) contra el
--       unit_symbol_snapshot del request_item (normalizado),
--     · brand_snapshot vs new.brand (case/whitespace insensitive).
--
--   Snapshots vacíos:
--     · unit_symbol_snapshot vacío → solo matchea si el oficial es base
--       (pack_unit_id null);
--     · brand_snapshot vacío → cualquier marca cierra (pedido genérico).
--
-- Compatibilidad:
--   · Mismo nombre y signatura. Trigger ya está registrado desde mig 023.
--   · No requiere backfill. Funciona con datos existentes (los pedidos
--     más viejos sin brand_snapshot pasan por la rama "cualquier marca").
--   · La acción addSupplierPrice ya itera `touched` (request_items con
--     resolved_supplier_price_id = inserted.id); con menos resoluciones,
--     menos cascade pin. No requiere cambio en el código que itera.
-- ==========================================================================

create or replace function resolve_price_requests_for_official()
returns trigger language plpgsql as $$
declare
  v_pack_sym  text;
  v_base_sym  text;
  v_eff_sym   text;
  v_brand_n   text;
begin
  if new.source = 'oficial' and new.active = true and new.catalog_item_id is not null then
    -- Símbolo del pack_unit_id (si tiene)
    if new.pack_unit_id is not null then
      select symbol into v_pack_sym
      from catalog_units
      where id = new.pack_unit_id;
    end if;
    -- Símbolo de la unidad base del catalog_item
    select cu.symbol into v_base_sym
    from catalog_items ci
    left join catalog_units cu on cu.id = ci.unit_id
    where ci.id = new.catalog_item_id;
    -- Unidad efectiva del nuevo precio: pack si lo hay, sino base
    v_eff_sym := coalesce(v_pack_sym, v_base_sym);
    -- Marca normalizada del nuevo precio
    v_brand_n := lower(trim(coalesce(new.brand, '')));

    update price_request_items
    set status = 'resolved',
        resolved_supplier_price_id = new.id,
        resolved_at = now()
    where catalog_item_id = new.catalog_item_id
      and status = 'open'
      and organization_id = new.organization_id
      and (
        -- Match por unidad/formato
        lower(trim(coalesce(unit_symbol_snapshot, ''))) =
          lower(trim(coalesce(v_eff_sym, '')))
        or (
          -- Snapshot vacío → solo matchea si el oficial es base
          (unit_symbol_snapshot is null or trim(unit_symbol_snapshot) = '')
          and v_pack_sym is null
        )
      )
      and (
        -- Match por marca (snapshot vacío = pedido genérico, cualquier marca)
        brand_snapshot is null
        or trim(brand_snapshot) = ''
        or lower(trim(brand_snapshot)) = v_brand_n
      );
  end if;
  return new;
end;
$$;

-- El trigger trg_resolve_price_requests ya existe (mig 023). CREATE OR REPLACE
-- actualiza la función; el trigger sigue apuntando a este nombre.

-- ==========================================================================
-- FIN 029_resolve_requests_strict_identity.sql
-- ==========================================================================

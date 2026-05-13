-- ==========================================================================
-- 020_price_provenance.sql
-- Core Ops ERP — Origen y validación de precios (Compras A V1).
--
-- Objetivo:
--   Distinguir precios según origen y estado de validación, sin romper la
--   semántica histórica. Toda fila previa queda como 'oficial' validada.
--
-- Cambios (aditivos, no destructivos):
--   1. supplier_prices.source: enum-like text ('oficial'|'manual_ot'|
--      'proyectado'|'sugerido'). Default 'oficial' para preservar histórico.
--   2. supplier_prices.validated_at / validated_by: trazabilidad de quién y
--      cuándo confirmó el precio como oficial. Backfill: precios existentes
--      → validated_at = created_at (asumimos que cualquier precio anterior
--      fue cargado por Compras y por ende validado).
--   3. Reescritura del trigger refresh_min_price_for_item: el flag
--      is_min_price SOLO puede ganarlo un precio source='oficial'. Los
--      precios manual_ot/proyectado/sugerido NUNCA contaminan el "mejor
--      precio" del catálogo, aunque sean numéricamente menores.
--   4. Index parcial para queries de pendientes de validación (no-oficial).
--
-- Reversibilidad:
--   Las columnas se pueden droppar; el trigger se puede revertir a la
--   versión 008. No hay borrado ni reescritura de datos.
-- ==========================================================================

-- 1. Origen del precio
alter table supplier_prices
  add column if not exists source text not null default 'oficial';

alter table supplier_prices
  drop constraint if exists supplier_prices_source_chk;
alter table supplier_prices
  add constraint supplier_prices_source_chk
  check (source in ('oficial', 'manual_ot', 'proyectado', 'sugerido'));

-- 2. Trazabilidad de validación
alter table supplier_prices
  add column if not exists validated_at timestamptz;

alter table supplier_prices
  add column if not exists validated_by uuid
    references auth.users(id) on delete set null;

-- Backfill: precios existentes son oficiales y se consideran validados al crearse.
update supplier_prices
set validated_at = created_at
where source = 'oficial' and validated_at is null;

-- 3. Index para listado de pendientes de validación
create index if not exists idx_sup_prices_pending
  on supplier_prices(catalog_item_id, source)
  where source <> 'oficial' and active = true;

-- 4. Trigger refresh_min_price: filtra por source='oficial'.
--    Un precio manual_ot/proyectado/sugerido nunca gana is_min_price,
--    aunque sea numéricamente menor. is_min_price representa "mejor
--    precio confiable", no "menor número".
create or replace function refresh_min_price_for_item(p_item_id uuid)
returns void language plpgsql as $$
begin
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
        or (currency = 'USD' and usd_rate is not null and usd_rate > 0)
      )
    order by
      case
        when currency = 'ARS' then net_price
        else net_price * usd_rate
      end asc,
      price_date desc
    limit 1
  );
end;
$$;

-- ==========================================================================
-- FIN 020_price_provenance.sql
-- ==========================================================================

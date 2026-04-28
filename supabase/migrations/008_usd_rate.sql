-- Migración 008 — Cotización USD en supplier_prices + comparación correcta ARS/USD
--
-- Causa del bug: refresh_min_price_for_item() ordena por net_price crudo sin
-- importar la moneda. USD 51 < ARS 47.000 → USD gana falsamente.
--
-- Fix:
--   1. Agregar usd_rate a supplier_prices (cotización usada al cargar el precio).
--   2. Reescribir refresh_min_price_for_item() para comparar por valor
--      comparable en ARS: ARS → net_price; USD → net_price * usd_rate.
--   3. Precios USD sin usd_rate quedan excluidos del cálculo de is_min_price
--      (no se puede comparar con precios ARS sin cotización).

alter table supplier_prices
  add column if not exists usd_rate numeric(14,4);

-- Reescribe la función de recálculo usando comparable ARS.
create or replace function refresh_min_price_for_item(p_item_id uuid)
returns void language plpgsql as $$
begin
  -- Primero limpia todas las flags del ítem
  update supplier_prices
  set is_min_price = false
  where catalog_item_id = p_item_id and is_min_price = true;

  -- Marca el ganador usando precio comparable en ARS:
  --   ARS: comparable = net_price
  --   USD con cotización: comparable = net_price * usd_rate
  --   USD sin cotización: excluido (no comparable)
  update supplier_prices
  set is_min_price = true
  where id = (
    select id from supplier_prices
    where catalog_item_id = p_item_id
      and active = true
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

-- Corrige "stack depth limit exceeded" al guardar supplier_prices.
--
-- Causa: trg_sup_prices_minprice dispara trg_refresh_min_price(), que llama a
-- refresh_min_price_for_item(), que hace UPDATE sobre supplier_prices, lo cual
-- vuelve a disparar el mismo trigger → recursión infinita.
--
-- Fix: verificar pg_trigger_depth() al inicio de trg_refresh_min_price.
-- Si ya estamos en profundidad > 1 (es decir, el trigger fue disparado por un
-- UPDATE interno de refresh_min_price_for_item), retornar inmediatamente sin
-- volver a llamar a la función. El valor de is_min_price ya fue establecido
-- correctamente por la invocación de nivel 1.

create or replace function trg_refresh_min_price()
returns trigger language plpgsql as $$
begin
  -- Prevenir recursión: los UPDATEs internos de refresh_min_price_for_item
  -- dispararían este mismo trigger con pg_trigger_depth() = 2. Los ignoramos.
  if pg_trigger_depth() > 1 then
    if tg_op = 'DELETE' then return old; else return new; end if;
  end if;

  if tg_op = 'DELETE' then
    perform refresh_min_price_for_item(old.catalog_item_id);
    return old;
  else
    perform refresh_min_price_for_item(new.catalog_item_id);
    if tg_op = 'UPDATE' and old.catalog_item_id <> new.catalog_item_id then
      perform refresh_min_price_for_item(old.catalog_item_id);
    end if;
    return new;
  end if;
end;
$$;

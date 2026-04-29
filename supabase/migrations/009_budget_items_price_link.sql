-- Migración 009 — Vincula budget_items con el supplier_price elegido
--
-- Permite rastrear cuál precio de Compras A se usó al cargar un ítem
-- desde catálogo al workspace de cómputo. Útil para:
--   · Mostrar "precio elegido vs precio actual" al revisar una cotización.
--   · Poblar price_snapshots con el supplier_id correcto al cerrar revisión.
--
-- Es nullable: ítems cargados manualmente no tienen precio de referencia.

alter table budget_items
  add column if not exists supplier_price_id uuid
    references supplier_prices(id) on delete set null;

create index if not exists idx_bitems_supplier_price
  on budget_items(supplier_price_id)
  where supplier_price_id is not null;

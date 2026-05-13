-- ==========================================================================
-- 024_price_review_v12.sql
-- Core Ops ERP — V1.2 del flujo OT ⇄ Compras A.
--
-- Cambios (todos aditivos / no destructivos):
--   1. budget_items.derived_from_catalog_item_id
--      budget_items.derived_from_supplier_price_id
--        Trazabilidad cuando OT modifica designación / unidad / marca / precio
--        de un ítem que estaba vinculado al catálogo oficial: el budget_item
--        se desvincula del catalog_item (catalog_item_id ← null) y guarda en
--        estos campos el origen, para auditoría y para que Compras vea que la
--        variante deriva de un oficial existente cuando llega como solicitud.
--
--   2. price_request_items.derived_from_catalog_item_id
--      price_request_items.derived_from_supplier_price_id
--        Snapshot del origen al momento de pedir revisión. Compras A los lee
--        para distinguir "manual puro" de "oficial modificado" en la UI.
--
--   3. Sin cambios en supplier_prices ni en RLS ni en triggers.
--
-- Reversibilidad: las columnas se pueden droppar; no hay backfill destructivo.
-- ==========================================================================

-- 1. budget_items — derivación de oficial
alter table budget_items
  add column if not exists derived_from_catalog_item_id uuid
    references catalog_items(id) on delete set null;

alter table budget_items
  add column if not exists derived_from_supplier_price_id uuid
    references supplier_prices(id) on delete set null;

create index if not exists idx_budget_items_derived_catalog
  on budget_items(derived_from_catalog_item_id)
  where derived_from_catalog_item_id is not null;

-- 2. price_request_items — origen para Compras A
alter table price_request_items
  add column if not exists derived_from_catalog_item_id uuid
    references catalog_items(id) on delete set null;

alter table price_request_items
  add column if not exists derived_from_supplier_price_id uuid
    references supplier_prices(id) on delete set null;

create index if not exists idx_price_request_items_derived
  on price_request_items(derived_from_catalog_item_id)
  where derived_from_catalog_item_id is not null;

-- ==========================================================================
-- FIN 024_price_review_v12.sql
-- ==========================================================================

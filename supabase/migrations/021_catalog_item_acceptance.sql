-- ==========================================================================
-- 021_catalog_item_acceptance.sql
-- Core Ops ERP — Aceptación/normalización de ítems del catálogo (separada
-- de la validación de precios).
--
-- Objetivo:
--   Distinguir explícitamente "Compras reconoció el ítem como válido" de
--   "Compras validó un precio como oficial". Son dos eventos independientes:
--     · Aceptar un ítem manual creado por OT (familia Varios) NO convierte
--       su precio manual_ot en oficial.
--     · Cargar un supplier_price oficial NO requiere haber aceptado el ítem.
--   El flag de aceptación queda como info al lado del ítem; los precios
--   siguen viviendo en supplier_prices con su propio source/validation.
--
-- Cambios (aditivos, no destructivos):
--   1. catalog_items.accepted_at TIMESTAMPTZ — cuándo Compras lo reconoció.
--   2. catalog_items.accepted_by UUID — quién lo aceptó.
--   Default null en ambos. Items existentes no se backfillean: la app
--   los considera "no marcados" hasta que un usuario actúe.
--
-- Reversibilidad: drop columns. Sin riesgo de pérdida de datos.
-- ==========================================================================

alter table catalog_items
  add column if not exists accepted_at timestamptz;

alter table catalog_items
  add column if not exists accepted_by uuid
    references auth.users(id) on delete set null;

-- Index parcial: lookup rápido de items pendientes de aceptación
create index if not exists idx_cat_items_unaccepted
  on catalog_items(organization_id)
  where accepted_at is null;

-- ==========================================================================
-- FIN 021_catalog_item_acceptance.sql
-- ==========================================================================

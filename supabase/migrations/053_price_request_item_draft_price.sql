-- ==========================================================================
-- 053_price_request_item_draft_price.sql
-- Core Ops ERP — Precio BORRADOR por ítem de solicitud (no oficial).
--
-- Caso de uso: en cotizaciones urgentes Compras a veces no consigue un precio
-- oficial a tiempo (proveedores no responden) y necesita cargar un precio informal
-- (ej. Mercado Libre) para no pasar "cero" y destrabar la urgencia. NO es oficial:
-- es un "precio borrador" que vive SÓLO en la cotización/ticket que lo pidió. NO
-- escribe supplier_prices, NO crea/actualiza precio oficial y NO cuenta en la
-- cobertura de precios del catálogo. El ítem en "varios" sigue figurando SIN
-- precio oficial; otras cotizaciones lo ven sin precio y deben volver a pedirlo.
-- El aislamiento ES el punto (empuja a cargar oficial eventualmente).
--
-- Naturaleza:
--   · ADITIVA y NULL-compatible: 4 columnas nuevas en price_request_items, todas
--     NULL = comportamiento previo. No toca catálogo, supplier_prices, la máquina
--     de estados (open/in_progress/resolved/cancelled), el trigger 029 ni RLS.
--   · REVERSIBLE: drop de las 4 columnas.
--
-- Reverso:
--   alter table price_request_items
--     drop column if exists draft_price,
--     drop column if exists draft_currency,
--     drop column if exists draft_at,
--     drop column if exists draft_note;
-- ==========================================================================

alter table price_request_items
  add column if not exists draft_price    numeric(14,2),
  add column if not exists draft_currency text check (draft_currency in ('ARS', 'USD')),
  add column if not exists draft_at        timestamptz,
  add column if not exists draft_note      text;

-- ==========================================================================
-- FIN 053_price_request_item_draft_price.sql
-- ==========================================================================

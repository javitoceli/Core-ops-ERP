-- ==========================================================================
-- 032_items_compuestos.sql
-- Core Ops ERP — Ítems Compuestos / Recetas / BOM (prompt 1 backend).
--
-- Introduce el concepto de ítem compuesto en catalog_items mediante una
-- nueva columna `kind` ('simple' | 'composite'), y agrega 3 tablas para
-- modelar recetas, componentes y snapshots:
--
--   · catalog_item_recipes      → variantes alternativas de un compuesto
--                                  (ej: receta Teclastar / Vision / Cambre).
--   · catalog_item_components   → componentes de cada receta (otros items
--                                  del catálogo, cantidad, locks opcionales
--                                  de marca/proveedor).
--   · catalog_recipe_snapshots  → snapshot inmutable de cada receta cuando
--                                  la revisión que la usa pasa a 'enviada'
--                                  (la lógica de disparo se implementa en
--                                  otro prompt; esta tabla queda vacía).
--
-- También: trigger anti-ciclos en componentes, función para computar
-- precio en vivo, y recálculo automático de state ('borrador' / 'pendiente'
-- / 'listo') cuando cambian componentes o precios oficiales.
--
-- Compatibilidad:
--   · Todos los items existentes quedan con kind='simple' (default).
--   · Sin cambios destructivos sobre tablas existentes.
--   · Marcas siguen siendo texto libre en supplier_prices.brand; los locks
--     de marca aquí referencian texto (catalog_item_components.brand_text).
--     Si más adelante se normaliza marcas a tabla, se migra.
--
-- RLS: patrón uniforme del catálogo existente (member_read + admin_write
--      vía is_org_member + org_role='admin'). Recetas y componentes son
--      contenido de catálogo; snapshots también (admin puede corregir
--      excepciones).
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. ALTER catalog_items: kind
-- --------------------------------------------------------------------------
-- Default 'simple' para no romper datos existentes. CHECK garantiza que
-- solo se acepten los dos valores soportados hoy.

alter table catalog_items
  add column if not exists kind text not null default 'simple'
  check (kind in ('simple', 'composite'));

comment on column catalog_items.kind is
  'simple = ítem comercial directo; composite = ensamble armado por recetas (catalog_item_recipes).';

-- ==========================================================================
-- FIN 032_items_compuestos.sql (se completará en commits siguientes)
-- ==========================================================================

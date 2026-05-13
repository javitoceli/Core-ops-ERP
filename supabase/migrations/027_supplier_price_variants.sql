-- ==========================================================================
-- 027_supplier_price_variants.sql
-- Core Ops ERP — Compras A V2 base: variantes comerciales por proveedor.
--
-- Permite que un mismo catalog_item tenga múltiples supplier_prices del
-- mismo proveedor que difieren en formato/unidad de venta (metro, rollo,
-- bobina, paquete, caño, etc).
--
-- Cambios aditivos / no destructivos:
--   1. supplier_prices.pack_size_label : etiqueta humana del formato de venta
--                                         (ej: "rollo 100 m", "bobina 5000 m").
--                                         Null o vacío = "unidad simple".
--   2. supplier_prices.pack_quantity   : cantidad EN UNIDAD BASE por pack
--                                         (ej: 100 para "rollo 100 m").
--                                         Null = sin equivalencia, se trata
--                                         como 1 a efectos de cálculo.
--
-- Compatibilidad:
--   · Filas existentes quedan con pack_size_label=null, pack_quantity=null.
--     Se siguen tratando como "unidad simple" (sin equivalencia), idéntico
--     al comportamiento previo.
--   · is_min_price trigger NO se toca: sigue comparando raw comparable_ars.
--     La comparación per-base-unit queda como info en la UI / cliente.
--   · RLS, sources (oficial / manual_ot / proyectado / sugerido),
--     validated_at, supplier_price_id en budget_items, triggers de
--     auto-resolución de solicitudes: intactos.
--
-- Reversibilidad: las columnas son opcionales y se pueden droppar sin
-- pérdida de datos.
-- ==========================================================================

alter table supplier_prices
  add column if not exists pack_size_label text;

alter table supplier_prices
  add column if not exists pack_quantity numeric(14, 4);

-- Defensivo: si pack_quantity está seteado, debe ser > 0.
alter table supplier_prices
  drop constraint if exists supplier_prices_pack_quantity_chk;
alter table supplier_prices
  add constraint supplier_prices_pack_quantity_chk
  check (pack_quantity is null or pack_quantity > 0);

-- ==========================================================================
-- FIN 027_supplier_price_variants.sql
-- ==========================================================================

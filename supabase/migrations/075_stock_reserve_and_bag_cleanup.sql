-- ==========================================================================
-- 075_stock_reserve_and_bag_cleanup.sql
-- Core Ops ERP — Compras B · Reestructura de seis pasos:
--   (1) reserva de la porción de STOCK en Seguimiento (B.6) y
--   (2) migración del demo al modelo "la bolsa": un tramo existe SOLO si el
--       usuario asignó cantidad (B.2) — los placeholders vacíos se disuelven.
-- ==========================================================================
-- MODELO (reestructura de seis pasos)
--   · La cantidad a comprar se decide en el paso 1 (Solicitud): asignar
--     cantidad crea el tramo; quitarla lo elimina. Deja de existir el "tramo 1
--     automático por el total" que creaba caseFreeze §5-bis (se elimina en el
--     mismo cierre): una línea sin asignación no tiene tramos y su cantidad es
--     saldo disponible DERIVADO (nunca persistido).
--   · B.6 — la porción de stock de un tramo dentro de un pedido no tiene
--     proveedor ni espera: es una RESERVA marcable (reservada / entregada).
--     No es inventario: dos sellos de fecha, sin descuento de existencias.
--
-- EL GUARDIÁN NO SE TOCA
--   `enforce_approved_price_immutable` (mig 014) queda intacto. Las columnas
--   nuevas son aditivas y de seguimiento (no tocan precios ni cantidades
--   congeladas). El DELETE de datos demo afecta EXCLUSIVAMENTE tramos EN
--   COTIZACIÓN sin ningún trabajo asociado (sin cotizaciones, sin selección
--   activa, sin paso por ninguna orden ni pedido): nada congelado se borra.
--
-- MIGRACIÓN DE DATOS (demo local: se migra, no se regenera)
--   Se disuelven los tramos en cotización VACÍOS (placeholders del backfill
--   069 / caseFreeze §5-bis, más los dos tramos espurios de "Aislador Pampaco"
--   creados durante el bug 42P10). Su cantidad vuelve al saldo sin asignar de
--   la bolsa (derivado — no hay nada que escribir). Los tramos en cotización
--   CON cotizaciones o selección quedan: son el paquete en armado real.
--   Las filas de selección vacías (selected_option_id null) de esos tramos se
--   van solas por FK on delete cascade.
--
-- Reverso:
--   alter table purchase_case_line_segments
--     drop column stock_reserved_at, drop column stock_delivered_at;
--   (los tramos disueltos no se restauran: eran derivables — un tramo abierto
--    por el saldo completo de cada línea sin trabajo.)
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Reserva de stock (B.6): dos sellos de seguimiento, nullable.
-- --------------------------------------------------------------------------
alter table purchase_case_line_segments
  add column if not exists stock_reserved_at timestamptz,
  add column if not exists stock_delivered_at timestamptz;

comment on column purchase_case_line_segments.stock_reserved_at is
  'B.6 — la porción de stock del tramo fue RESERVADA (checkbox de Seguimiento). Sello de seguimiento, no inventario; nunca toca precios ni cantidades congeladas.';
comment on column purchase_case_line_segments.stock_delivered_at is
  'B.6 — la porción de stock del tramo fue ENTREGADA a obra. Sello de seguimiento, no inventario.';

-- --------------------------------------------------------------------------
-- 2. Demo — disolver los tramos EN COTIZACIÓN sin trabajo: su cantidad vuelve
--    al saldo de la bolsa. "En cotización" = sin paso por NINGUNA orden
--    (approval_lines, cualquiera sea su estado) ni pedido (order_items).
-- --------------------------------------------------------------------------
delete from purchase_case_line_segments s
where not exists (
    select 1 from purchase_quote_options o where o.segment_id = s.id
  )
  and not exists (
    select 1 from purchase_item_selections sel
    where sel.segment_id = s.id and sel.selected_option_id is not null
  )
  and not exists (
    select 1 from purchase_approval_lines al where al.segment_id = s.id
  )
  and not exists (
    select 1 from purchase_order_items oi where oi.segment_id = s.id
  );

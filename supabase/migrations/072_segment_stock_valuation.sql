-- ==========================================================================
-- 072_segment_stock_valuation.sql
-- Core Ops ERP — Compras B · T5: valorización del STOCK sellada con el tramo.
-- ==========================================================================
-- MODELO (T5)
--   El stock es PARTE del tramo (qty_stock convive con qty_buy desde la mig
--   069): una cantidad declarada al cotizar, sin módulo de inventario. Su
--   valorización sigue EXACTAMENTE el ciclo de vida del coeficiente de índice
--   (mig 070):
--     · tramo vivo sin proveedor elegido → referencia vigente indexada (vivo,
--       nada persistido);
--     · tramo vivo con proveedor elegido → precio unitario de ese proveedor
--       (vivo: cambiar de proveedor mueve el valor al instante);
--     · al ENVIAR a aprobación → se SELLA acá (`stock_unit_value_ars`, el
--       precio del proveedor elegido al momento del envío) junto con el resto
--       del sello del tramo;
--     · devuelto/anulado → el sello se descarta, vuelve a vivo;
--     · pagado → definitivo e inmutable.
--
--   CAJA vs VALOR: monto a caja = qty_buy × precio elegido (el stock aporta
--   CERO a caja); valor de referencia del tramo = (qty_stock + qty_buy) ×
--   valor unitario. Conviven y NUNCA se suman. Gerencia autoriza sólo caja.
--
-- EL GUARDIÁN NO SE TOCA: columna aditiva nullable en
-- purchase_case_line_segments (tabla de trabajo vivo, mig 069).
--
-- Sin migración de datos: el demo local no tiene stock declarado
-- (Σ qty_stock = 0 verificado antes de esta migración).
--
-- Reverso: alter table purchase_case_line_segments drop column stock_unit_value_ars;
-- ==========================================================================

alter table purchase_case_line_segments
  add column if not exists stock_unit_value_ars numeric(14,2);

alter table purchase_case_line_segments
  drop constraint if exists pcls_stock_unit_value_pos;
alter table purchase_case_line_segments
  add constraint pcls_stock_unit_value_pos
  check (stock_unit_value_ars is null or stock_unit_value_ars > 0);

comment on column purchase_case_line_segments.stock_unit_value_ars is
  'Valor unitario del STOCK sellado al ENVIAR el tramo a aprobación (precio del proveedor elegido en ese momento). NULL = tramo vivo: el stock se valoriza en vivo (proveedor elegido, o referencia indexada si no hay). Se descarta con el resto del sello si la orden se devuelve o se anula. El stock aporta cero a caja: este valor NUNCA se suma al monto a caja.';

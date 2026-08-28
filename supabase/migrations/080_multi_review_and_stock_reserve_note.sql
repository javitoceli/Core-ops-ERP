-- ==========================================================================
-- 080 — N órdenes en espera de aprobación + observación de la reserva de stock.
--
-- 1) VARIAS ÓRDENES EN REVISIÓN POR SOLICITUD. Se levanta el bloqueo "una
--    sola orden en revisión por caso" (índice parcial de la mig 065): se puede
--    armar y enviar una solicitud de orden NUEVA aunque existan otras en
--    espera de Gerencia. La protección contra el doble envío del mismo tramo
--    no depende de este índice: un tramo dentro de una orden en revisión o
--    aprobada está lockeado (`purchase_approval_lines`) y no vuelve a la
--    mesa de trabajo hasta que su orden se devuelve o se anula.
--
-- 2) OBSERVACIÓN DE LA RESERVA DE STOCK (Seguimiento). Nota corta opcional
--    junto a los sellos reservada / entregada del tramo ("paquete listo",
--    "en el galpón 2"…). Seguimiento puro: no toca precios ni cantidades.
--
-- Naturaleza: drop de índice + columna nueva. Reversa: recrear el índice
-- parcial (fallaría si hay más de una orden en revisión por caso) y drop de
-- la columna.
-- ==========================================================================

drop index if exists purchase_approvals_one_review_uq;

alter table purchase_case_line_segments
  add column if not exists stock_reserve_note text;

comment on column purchase_case_line_segments.stock_reserve_note is
  'Observación corta y opcional de la reserva de stock del tramo (Seguimiento). Acompaña a stock_reserved_at / stock_delivered_at; no es inventario.';

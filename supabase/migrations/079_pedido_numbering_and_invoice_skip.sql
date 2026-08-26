-- ==========================================================================
-- 079 — Numeración de pedidos POR ORDEN + avance sin factura (F.1 / F.3).
--
-- 1) NUMERACIÓN POR ORDEN (F.1). El número de pedido deja de ser acumulativo
--    global del caso: se reinicia en cada orden de compra (Orden 01 → Pedido
--    01, 02…; Orden 02 → Pedido 01…). El identificador completo de display es
--    «Orden 0X · Pedido 0Y». Se reemplaza el unique (case_id, order_number)
--    por (approval_id, order_number) — NULLs distinct cubre los pedidos
--    legacy sin orden asociada — y se RENUMERAN los pedidos existentes dentro
--    de cada orden (por su número previo, que preserva el orden de creación).
--
-- 2) AVANZAR SIN FACTURA (F.3). La etapa Facturas deja de ser un bloqueo:
--    `invoice_skipped_at` registra que el usuario eligió continuar sin
--    comprobante (con confirmación en la UI). La factura sigue siendo lo
--    esperado; cargar una después no borra el sello (ya no gobierna nada).
--
-- Naturaleza: swap de unique + backfill de renumeración + columna nueva.
-- Reversa (si hiciera falta): recrear unique (case_id, order_number) previa
-- renumeración global por caso; drop column invoice_skipped_at.
-- ==========================================================================

alter table purchase_orders
  drop constraint if exists purchase_orders_case_id_order_number_key;

-- Renumerar DENTRO de cada orden, preservando el orden previo.
with ranked as (
  select id, row_number() over (
    partition by approval_id order by order_number, created_at, id
  ) as rn
  from purchase_orders
  where approval_id is not null
)
update purchase_orders o
set order_number = r.rn
from ranked r
where o.id = r.id and o.order_number <> r.rn;

-- Único COMPLETO (sin WHERE — regla dura mig 074): árbitro válido si algún
-- día un upsert lo necesita; NULLS DISTINCT deja pasar los legacy sin orden.
create unique index if not exists purchase_orders_approval_number_uq
  on purchase_orders (approval_id, order_number);

comment on column purchase_orders.order_number is
  'Nº de PEDIDO dentro de su ORDEN de compra (mig 079: se reinicia por orden; display «Orden 0X · Pedido 0Y»). Los legacy sin approval_id conservan su numeración por caso.';

alter table purchase_orders
  add column if not exists invoice_skipped_at timestamptz;

comment on column purchase_orders.invoice_skipped_at is
  'F.3 — el usuario eligió continuar a Envío sin factura ni comprobante (confirmado en la UI). La etapa Facturas se considera pasada con ≥1 adjunto O con este sello; cargar la factura después sigue siendo lo esperado.';

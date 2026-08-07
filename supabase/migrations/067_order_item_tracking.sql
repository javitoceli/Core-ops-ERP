-- ==========================================================================
-- 067_order_item_tracking.sql
-- Core Ops ERP — Compras B · Tanda C (C6: seguimiento de pedidos como tablero
-- de carriles Pago → Facturas → Envío → Listo).
--
-- Seguimiento POR ÍTEM del pedido (purchase_order_items):
--   · real_supplier_name — proveedor REAL por ítem (vacío = igual al aprobado;
--     cargado y distinto = dispara la señal "≠ aprobado"). Reemplaza en UI al
--     proveedor real a nivel pedido (D3, columnas legacy que se conservan).
--   · delivery_days — días de entrega editables (default de UI = plazo del
--     proveedor aprobado; el proveedor pudo cambiar el plazo al confirmar).
--   · cancelled_at / cancel_kind / cancel_note — resolución sin entrega de un
--     ítem ("cancelado" o "devuelto", con nota); no afecta los cálculos del
--     resto y habilita el cierre del pedido (etapa Listo).
--
-- Facturas (purchase_order_invoices):
--   · order_item_id — adjunto asociable a un ítem específico del pedido
--     (null = asociado al pedido entero).
--
-- Naturaleza: ADITIVA (columnas nullable). RLS: heredan las policies de sus
-- tablas (061). Realtime: las tablas ya están publicadas (061).
--
-- Reverso:
--   alter table purchase_order_invoices drop column if exists order_item_id;
--   alter table purchase_order_items
--     drop column if exists real_supplier_name,
--     drop column if exists delivery_days,
--     drop column if exists cancelled_at,
--     drop column if exists cancel_kind,
--     drop column if exists cancel_note;
-- ==========================================================================

alter table purchase_order_items
  add column if not exists real_supplier_name text,
  add column if not exists delivery_days integer
    check (delivery_days is null or delivery_days >= 0),
  add column if not exists cancelled_at timestamptz,
  add column if not exists cancel_kind text
    check (cancel_kind in ('cancelado', 'devuelto')),
  add column if not exists cancel_note text;

alter table purchase_order_invoices
  add column if not exists order_item_id uuid
    references purchase_order_items(id) on delete set null;

create index if not exists idx_purchase_order_invoices_item
  on purchase_order_invoices(order_item_id);

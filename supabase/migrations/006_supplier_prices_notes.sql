-- Agrega campo de observación a precios de proveedor.
-- Requerido por el workspace de Compras A — Precios para Cotizar.
alter table supplier_prices
  add column if not exists notes text;

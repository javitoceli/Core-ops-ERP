-- ==========================================================================
-- 051_solicitudes_carriles_workflow.sql
-- Core Ops ERP — Datos aditivos para el tablero de carriles de Compras A.
--   · price_request_items:  "pedí al proveedor" (asked_at + a quién).
--   · price_review_requests: urgencia manual + "Compras tomó/abrió el pedido".
--
-- Naturaleza:
--   · ADITIVA: agrega columnas nullable / con default. NULL/false = comportamiento
--     IDÉNTICO a hoy (flujos OT/Compras existentes intactos). Cero cambios en la
--     máquina de estados canónica, en el trigger 029, en RLS ni en otras columnas.
--   · Estas columnas alimentan la capa DERIVADA de presentación (las 4 etapas del
--     carril + la señal de novedad). La verdad para OT/rollup sigue siendo
--     price_review_requests.status (open/in_progress/resolved/cancelled).
--   · REVERSIBLE.
--
-- Reverso:
--   drop index if exists idx_price_request_items_asked;
--   alter table price_request_items
--     drop column if exists asked_at,
--     drop column if exists asked_supplier_id,
--     drop column if exists asked_supplier_text;
--   alter table price_review_requests
--     drop column if exists is_urgent,
--     drop column if exists compras_opened_at;
-- ==========================================================================

-- ── 1. price_request_items — "pedí al proveedor" ────────────────────────────
alter table price_request_items
  add column if not exists asked_at timestamptz,
  add column if not exists asked_supplier_id uuid references suppliers(id) on delete set null,
  add column if not exists asked_supplier_text text;

-- ── 2. price_review_requests — urgencia + Compras abrió ─────────────────────
alter table price_review_requests
  add column if not exists is_urgent boolean not null default false,
  add column if not exists compras_opened_at timestamptz;

-- ── 3. Índice de soporte para "faltan N por pedir" ──────────────────────────
-- Ítems abiertos aún sin pedir a un proveedor.
create index if not exists idx_price_request_items_asked
  on price_request_items(request_id)
  where status = 'open' and asked_at is null;

-- ==========================================================================
-- FIN 051_solicitudes_carriles_workflow.sql
-- ==========================================================================

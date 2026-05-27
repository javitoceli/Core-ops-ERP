-- ==========================================================================
-- 047_price_request_recipe_snapshot.sql
-- Core Ops ERP — Congelamiento de la receta pedida por compuesto.
-- ==========================================================================
-- Problema:
--   Cuando OT pedía revisión de un compuesto, los price_request_items se
--   creaban con `catalog_item_id` = hoja simple pendiente, pero el ÁRBOL
--   que Compras mostraba en la tarjeta se reconstruía en cada page load
--   desde `budget_items.recipe_id` VIVO. Si OT cambiaba la receta del
--   compuesto después de solicitar (de "12" a "test3"), el árbol cambiaba
--   en Compras y mostraba "ya oficial" para componentes de la nueva
--   receta, mientras los request_items pendientes seguían siendo los de la
--   receta original — estado mezclado/incoherente.
--
-- Solución:
--   Snapshot de la receta pedida por price_request_item. Compras agrupa
--   por (budget_item_id, recipe_id_snapshot) y arma el árbol con la receta
--   CONGELADA, no la viva. Los cambios post-solicitud de OT no afectan al
--   pedido.
--
-- Naturaleza:
--   · ADITIVA: agrega una columna nullable. Cero cambios en RLS, triggers,
--     constraints, otras columnas. NO toca price_review_requests, NO toca
--     trigger 029, NO toca compute_composite_cascade (RPC 046).
--   · SIN BACKFILL DESTRUCTIVO: pedidos existentes quedan con
--     recipe_id_snapshot = NULL → el cliente cae al recipe_id vivo del
--     budget_item (comportamiento previo preservado).
--   · REVERSIBLE: drop index + drop column.
--
-- Reverso:
--   drop index if exists idx_price_request_items_recipe_snapshot;
--   alter table price_request_items drop column if exists recipe_id_snapshot;
-- ==========================================================================

alter table price_request_items
  add column if not exists recipe_id_snapshot uuid
    references catalog_item_recipes(id) on delete set null;

create index if not exists idx_price_request_items_recipe_snapshot
  on price_request_items(recipe_id_snapshot)
  where recipe_id_snapshot is not null;

-- ==========================================================================
-- FIN 047_price_request_recipe_snapshot.sql
-- ==========================================================================

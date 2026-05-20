-- ==========================================================================
-- 037_price_requests_composition.sql
-- Core Ops ERP — Fase 2.C: solicitudes de precio de tipo "composición".
--
-- Hasta ahora `price_review_requests` modelaba SOLO solicitudes de revisión
-- (OT pide precios para ítems de una revisión concreta). Fase 2.C agrega un
-- segundo tipo: cuando OT publica una composición de catálogo desde el editor
-- ("Crear y solicitar precios"), se genera una solicitud que pide a Compras A
-- cargar los oficiales de los componentes que todavía no tienen precio.
--
-- Diferencia clave: una composición es una entidad de CATÁLOGO, no de un
-- proyecto/revisión. Por eso:
--   · request_type = 'composition'
--   · recipe_id seteado (FK a catalog_item_recipes)
--   · revision_id = NULL  (ya era nullable desde mig 023)
--   · project_id  = NULL  (esta migración lo hace nullable)
--
-- La resolución automática NO requiere lógica nueva: el trigger
-- resolve_price_requests_for_official (mig 029) cierra los price_request_items
-- por catalog_item_id + unidad + marca, y rollupPriceRequest (genérico, por
-- request_id) pasa la cabecera a 'resolved' cuando todos los items cierran.
--
-- RLS: sin cambios — las policies member-all por organization_id de mig 023
-- siguen aplicando a ambos tipos.
-- ==========================================================================

-- ── 1. price_review_requests: tipo + recipe_id + project_id nullable ────────

alter table price_review_requests
  add column if not exists request_type text not null default 'revision'
    check (request_type in ('revision', 'composition'));

alter table price_review_requests
  add column if not exists recipe_id uuid
    references catalog_item_recipes(id) on delete set null;

-- Una composición no pertenece a un proyecto. project_id pasa a nullable.
-- Las solicitudes de revisión lo siguen seteando siempre desde la action.
alter table price_review_requests
  alter column project_id drop not null;

-- revision_id ya es nullable desde mig 023 (no se toca).

-- Forma coherente según el tipo. Las filas existentes (todas request_type
-- 'revision' por default, con revision_id seteado y recipe_id null) cumplen.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'price_review_requests_type_shape'
  ) then
    alter table price_review_requests
      add constraint price_review_requests_type_shape check (
        (request_type = 'revision'    and revision_id is not null and recipe_id is null)
        or
        (request_type = 'composition' and recipe_id   is not null and revision_id is null)
      );
  end if;
end $$;

-- Index para que Compras A liste rápido las solicitudes de composición.
create index if not exists idx_price_requests_recipe
  on price_review_requests(recipe_id)
  where recipe_id is not null;

-- ── 2. price_request_items: snapshots de locks del componente ───────────────
-- Para las solicitudes de composición guardamos si la marca / proveedor del
-- componente estaban lockeados al momento de publicar. Es metadata de display
-- (badges en la tarjeta de Compras) y no altera el matching del trigger 029,
-- que sigue usando brand_snapshot (vacío = cualquier marca cierra el item).

alter table price_request_items
  add column if not exists brand_locked_snapshot boolean default false;

alter table price_request_items
  add column if not exists supplier_locked_snapshot boolean default false;

-- ==========================================================================
-- FIN 037_price_requests_composition.sql
-- ==========================================================================

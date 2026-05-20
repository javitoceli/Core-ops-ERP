-- ==========================================================================
-- 038_snapshots_and_supersede.sql
-- Core Ops ERP — Fase 2.D: snapshots de composición al enviar a cliente +
-- revisiones de OT sobre pedidos ya enviados a Compras.
--
-- Tres áreas:
--   1. catalog_recipe_snapshots: la tabla ya existe (mig 032). Sólo se le
--      agrega taken_by + unique(revision_id, recipe_id) y se relaja su RLS a
--      member-all (la escribe una server action de OT al transicionar la
--      revisión a 'enviada_cliente'; el OT no necesariamente es admin).
--      Las columnas existentes se reutilizan: components_json (árbol de la
--      composición), total_unit_price, snapshotted_at.
--   2. price_request_items: supersede / cancelación de items cuando OT revisa
--      una composición ya enviada a Compras.
--   3. catalog_item_components: tracking de cambios sin avisar + pending_delete
--      (soft-delete para no perder el vínculo con su price_request_item).
-- ==========================================================================

-- ── 1. catalog_recipe_snapshots ─────────────────────────────────────────────

alter table catalog_recipe_snapshots
  add column if not exists taken_by uuid references auth.users(id) on delete set null;

-- Un snapshot por (revisión, receta). Idempotencia del trigger/action.
do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'catalog_recipe_snapshots_rev_recipe_uniq'
  ) then
    alter table catalog_recipe_snapshots
      add constraint catalog_recipe_snapshots_rev_recipe_uniq unique (revision_id, recipe_id);
  end if;
end $$;

-- Relajar RLS a member-all: la escribe la action de envío a cliente (OT).
drop policy if exists catalog_recipe_snapshots_admin_write on catalog_recipe_snapshots;
drop policy if exists catalog_recipe_snapshots_member_read on catalog_recipe_snapshots;
create policy catalog_recipe_snapshots_member_all on catalog_recipe_snapshots
  for all
  using       (is_org_member(organization_id))
  with check  (is_org_member(organization_id));

-- ── 2. price_request_items: supersede / cancel ──────────────────────────────

alter table price_request_items
  add column if not exists superseded_at timestamptz;
alter table price_request_items
  add column if not exists superseded_by uuid references price_request_items(id) on delete set null;
alter table price_request_items
  add column if not exists cancelled_at timestamptz;
alter table price_request_items
  add column if not exists change_reason text;

-- Index para listar rápido los items vivos (no superseded ni cancelled) de un request.
create index if not exists idx_price_request_items_live
  on price_request_items(request_id)
  where superseded_at is null and cancelled_at is null;

-- ── 3. catalog_item_components: tracking + pending_delete ────────────────────

alter table catalog_item_components
  add column if not exists has_unsent_changes boolean not null default false;
alter table catalog_item_components
  add column if not exists pending_delete boolean not null default false;

create index if not exists idx_components_unsent
  on catalog_item_components(recipe_id)
  where has_unsent_changes = true;

-- Trigger: prende has_unsent_changes ante cambios ESTRUCTURALES (marca, lock,
-- proveedor, alta del componente, o marca para borrar). NO lo prende si solo
-- cambia quantity / notes / display_order (esos no requieren re-cotización).
-- El flag se apaga explícitamente desde las actions (publishCompositionForPricing
-- / notifyCompositionUpdate) cuando OT avisa a Compras.
create or replace function flag_component_unsent_changes()
returns trigger language plpgsql as $$
begin
  if tg_op = 'INSERT' then
    new.has_unsent_changes := true;
    return new;
  end if;
  -- UPDATE
  if (new.brand_text     is distinct from old.brand_text)
     or (new.brand_locked    is distinct from old.brand_locked)
     or (new.supplier_locked is distinct from old.supplier_locked)
     or (new.supplier_id     is distinct from old.supplier_id)
     or (new.pending_delete  is distinct from old.pending_delete and new.pending_delete = true)
  then
    new.has_unsent_changes := true;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_flag_component_unsent on catalog_item_components;
create trigger trg_flag_component_unsent
  before insert or update on catalog_item_components
  for each row execute function flag_component_unsent_changes();

-- ==========================================================================
-- FIN 038_snapshots_and_supersede.sql
-- ==========================================================================

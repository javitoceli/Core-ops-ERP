-- ==========================================================================
-- 023_price_review_requests.sql
-- Core Ops ERP — Solicitudes de revisión de precios OT → Compras A.
--
-- Reemplaza la lista global plana de "pendientes" en Compras A por un flujo
-- explícito: Oficina Técnica selecciona un puñado de ítems con impacto real
-- en una revisión y los manda como SOLICITUD a Compras. Compras los ve como
-- tarjetas/burbujas por proyecto/revisión, no como bolsa infinita.
--
-- Diseño:
--   · price_review_requests: cabecera por proyecto/revisión, con estado y
--     usuario solicitante.
--   · price_request_items: detalle de cada ítem solicitado, con snapshot de
--     designación/categoría/familia/unidad/precio/source al momento de pedir
--     (resiste cambios posteriores en catálogo). Cada item lleva nota de OT
--     y se cierra cuando llega un supplier_price oficial activo.
--
-- Estados de cabecera:
--   open         → recién creada, sin actividad aún de Compras
--   in_progress  → al menos un item resuelto, pero quedan abiertos
--   resolved     → todos los items resueltos
--   cancelled    → OT/Compras la cierra sin trabajar
--
-- Estados de item:
--   open         → pendiente
--   resolved     → llegó precio oficial activo (resolved_supplier_price_id)
--   cancelled    → no se va a trabajar (ítem fuera de alcance, error, etc.)
--
-- RLS: misma política org-member en ambas tablas.
-- ==========================================================================

-- ── 1. price_review_requests ────────────────────────────────────────────────

create table if not exists price_review_requests (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  revision_id uuid references budget_revisions(id) on delete cascade,
  requested_by uuid references auth.users(id) on delete set null,
  status text not null default 'open'
    check (status in ('open', 'in_progress', 'resolved', 'cancelled')),
  note text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  resolved_at timestamptz
);

create index if not exists idx_price_requests_org_status
  on price_review_requests(organization_id, status);

create index if not exists idx_price_requests_project_revision
  on price_review_requests(project_id, revision_id);

create trigger trg_price_review_requests_updated_at
  before update on price_review_requests
  for each row execute function set_updated_at();

alter table price_review_requests enable row level security;

create policy price_review_requests_member_all on price_review_requests
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 2. price_request_items ──────────────────────────────────────────────────

create table if not exists price_request_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  request_id uuid not null references price_review_requests(id) on delete cascade,
  catalog_item_id uuid references catalog_items(id) on delete set null,
  budget_item_id uuid references budget_items(id) on delete set null,
  -- Snapshot de identidad al momento del pedido (para que el detalle siga
  -- siendo legible aunque el catálogo cambie después).
  designation_snapshot text not null,
  category_name_snapshot text,
  family_code_snapshot text,
  unit_symbol_snapshot text,
  -- Estado del precio en el momento del pedido. 'sin_precio' es un valor
  -- válido (no enum DB para evitar otra enum global por algo tan localizado).
  current_source text not null default 'sin_precio'
    check (current_source in ('oficial', 'manual_ot', 'proyectado', 'sugerido', 'sin_precio')),
  current_price_ars numeric(14, 2),
  estimated_impact_ars numeric(14, 2),
  ot_note text,
  status text not null default 'open'
    check (status in ('open', 'resolved', 'cancelled')),
  resolved_supplier_price_id uuid references supplier_prices(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists idx_price_request_items_request
  on price_request_items(request_id, status);

create index if not exists idx_price_request_items_catalog_item
  on price_request_items(catalog_item_id)
  where catalog_item_id is not null and status = 'open';

create trigger trg_price_request_items_updated_at
  before update on price_request_items
  for each row execute function set_updated_at();

alter table price_request_items enable row level security;

create policy price_request_items_member_all on price_request_items
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 3. Trigger: auto-resolver items cuando llega oficial activo ─────────────
-- Cuando se inserta o reactiva un supplier_price oficial activo, todos los
-- price_request_items abiertos para ese catalog_item pasan a 'resolved' y
-- guardan el id del supplier_price. La cabecera del request se actualiza por
-- separado (cron/UI) según necesidad — acá solo cerramos al detalle.

create or replace function resolve_price_requests_for_official()
returns trigger language plpgsql as $$
begin
  if new.source = 'oficial' and new.active = true and new.catalog_item_id is not null then
    update price_request_items
    set status = 'resolved',
        resolved_supplier_price_id = new.id,
        resolved_at = now()
    where catalog_item_id = new.catalog_item_id
      and status = 'open'
      and organization_id = new.organization_id;
  end if;
  return new;
end;
$$;

drop trigger if exists trg_resolve_price_requests on supplier_prices;
create trigger trg_resolve_price_requests
  after insert or update of active, source on supplier_prices
  for each row execute function resolve_price_requests_for_official();

-- ==========================================================================
-- FIN 023_price_review_requests.sql
-- ==========================================================================

-- ==========================================================================
-- 016_compras_b_execution.sql
-- Compras B V1.9 — Ejecución de compra por bloques (proveedor)
--
-- Modelo:
--   purchase_execution_batches      → bloques de compra (uno por proveedor real,
--                                     o ad-hoc) que ejecutan la estrategia aprobada.
--   purchase_execution_batch_items  → ítems dentro del bloque (cantidad real,
--                                     precio real, estado de compra).
--
-- Idea: la estrategia aprobada (purchase_approved_items) es inmutable. Los
-- bloques son el plano operativo donde se materializa la compra real, con
-- sus diferencias contra el aprobado. Pendiente = aprobado − Σ comprado.
-- ==========================================================================

create type purchase_execution_batch_status as enum (
  'draft',
  'ordered',
  'partially_purchased',
  'purchased',
  'cancelled'
);

create type purchase_execution_batch_item_status as enum (
  'pending',
  'partial',
  'purchased',
  'cancelled'
);

create type purchase_execution_diff_level as enum (
  'minor',
  'medium',
  'major'
);

-- ── 1. purchase_execution_batches ──────────────────────────────────────────

create table purchase_execution_batches (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  purchase_case_id uuid not null references purchase_cases(id) on delete cascade,

  supplier_id uuid references suppliers(id) on delete set null,
  supplier_name text not null,                       -- snapshot visible
  approved_supplier_name text,                       -- proveedor aprobado del cluster (ref)

  title text not null,                               -- "Compra — Feiro"
  status purchase_execution_batch_status not null default 'draft',

  planned_total_ars numeric(18,2) not null default 0,
  actual_total_ars  numeric(18,2) not null default 0,

  difference_total_ars numeric(18,2) not null default 0,
  difference_pct       numeric(8,4) not null default 0,
  difference_level     purchase_execution_diff_level,
  difference_reason    text,
  gerencia_alert_required boolean not null default false,

  purchase_date date,
  eta_date      date,
  invoice_number text,
  remito_number  text,
  attachment_url text,                               -- placeholder para Storage
  notes text,

  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index peb_case_idx     on purchase_execution_batches(purchase_case_id);
create index peb_org_idx      on purchase_execution_batches(organization_id);
create index peb_supplier_idx on purchase_execution_batches(supplier_id);

create trigger trg_peb_updated_at
  before update on purchase_execution_batches
  for each row execute function set_updated_at();

alter table purchase_execution_batches enable row level security;

create policy peb_member_all on purchase_execution_batches
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 2. purchase_execution_batch_items ──────────────────────────────────────

create table purchase_execution_batch_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  batch_id uuid not null references purchase_execution_batches(id) on delete cascade,
  purchase_case_id uuid not null references purchase_cases(id) on delete cascade,
  approved_item_id uuid not null references purchase_approved_items(id) on delete cascade,

  designation_snapshot text not null,
  category_snapshot    text,
  unit_snapshot        text,
  supplier_snapshot    text,             -- proveedor aprobado (referencia)

  approved_quantity        numeric(18,4) not null,
  approved_unit_price_ars  numeric(18,4) not null,
  approved_subtotal_ars    numeric(18,2) not null,

  planned_quantity   numeric(18,4) not null default 0,
  purchased_quantity numeric(18,4) not null default 0,

  real_unit_price_ars numeric(18,4),
  real_subtotal_ars   numeric(18,2),

  status purchase_execution_batch_item_status not null default 'pending',
  notes  text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),

  unique (batch_id, approved_item_id)
);

create index pebi_batch_idx    on purchase_execution_batch_items(batch_id);
create index pebi_approved_idx on purchase_execution_batch_items(approved_item_id);
create index pebi_case_idx     on purchase_execution_batch_items(purchase_case_id);

create trigger trg_pebi_updated_at
  before update on purchase_execution_batch_items
  for each row execute function set_updated_at();

alter table purchase_execution_batch_items enable row level security;

create policy pebi_member_all on purchase_execution_batch_items
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ==========================================================================
-- FIN 016_compras_b_execution.sql
-- ==========================================================================

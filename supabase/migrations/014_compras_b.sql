-- ==========================================================================
-- 014_compras_b.sql
-- IEC Obras & Servicios — Módulo Compras B (compra real de obra).
--
-- Compras B inicia cuando una revisión está adjudicada/aceptada. Modela:
--   1) purchase_cases             — caso de compra por revisión
--   2) purchase_quote_options     — hasta 3 opciones de proveedor por ítem
--   3) purchase_item_selections   — selección/fijación por ítem (auto o manual)
--   4) purchase_approved_items    — snapshot inmutable al aprobar estrategia
--   5) purchase_tracking_events   — historial de eventos de compra/entrega
--   6) purchase_consultations     — consultas a Gerencia / Oficina Técnica
--
-- Regla crítica: una vez aprobado un ítem, su precio/proveedor/cantidad es
-- inmutable. La factura/remito real va a tracking_events con diferencia.
-- ==========================================================================

-- ── Enums ───────────────────────────────────────────────────────────────────

create type purchase_case_status as enum (
  'pending_pricing',     -- carga de precios y opciones
  'strategy_review',     -- estrategia enviada a Gerencia
  'strategy_approved',   -- Gerencia aprobó → seguimiento habilitado
  'tracking',            -- compra en curso (alias de approved cuando hay actividad)
  'closed'               -- caso cerrado
);

create type purchase_currency as enum ('ARS', 'USD');
create type usd_rate_source  as enum ('auto', 'manual');

create type selection_reason_code as enum (
  'marca_obligatoria',
  'mejor_plazo',
  'proveedor_confiable',
  'urgencia',
  'reemplazo_aprobado',
  'promo_valida',
  'otro'
);

create type purchase_tracking_status as enum (
  'a_comprar',
  'comprado',
  'entrega_parcial',
  'recibido',
  'con_problema',
  'cerrado'
);

create type consultation_status as enum ('abierta', 'respondida', 'cerrada');
create type consultation_target as enum ('gerencia', 'oficina_tecnica');

create type purchase_kind as enum (
  'compra_inicial',
  'compra_extra',
  'material_menor_agrupado'
);

-- ── 1. purchase_cases ───────────────────────────────────────────────────────

create table purchase_cases (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  revision_id uuid not null references budget_revisions(id) on delete restrict,
  status purchase_case_status not null default 'pending_pricing',
  urgent_authorization_at timestamptz,
  urgent_authorization_by uuid references auth.users(id) on delete set null,
  urgent_authorization_note text,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (revision_id)
);

create index purchase_cases_org_idx on purchase_cases(organization_id, status);
create index purchase_cases_project_idx on purchase_cases(project_id);

create trigger trg_purchase_cases_updated_at
  before update on purchase_cases
  for each row execute function set_updated_at();

alter table purchase_cases enable row level security;

create policy purchase_cases_member_all on purchase_cases
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 2. purchase_quote_options ──────────────────────────────────────────────

create table purchase_quote_options (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  budget_item_id uuid not null references budget_items(id) on delete cascade,
  slot smallint not null check (slot between 1 and 3),
  supplier_id uuid references suppliers(id) on delete set null,
  supplier_name_snapshot text,    -- copia visible (independiente de cambios futuros)
  brand text,
  alt_brand text,                 -- reemplazo / marca alternativa
  currency purchase_currency not null default 'ARS',
  unit_price numeric(18,4) not null default 0,
  discount_pct numeric(6,2) not null default 0,
  net_price_ars numeric(18,2) not null default 0,    -- precio neto en ARS (calculado por la app)
  usd_rate numeric(12,4),
  usd_rate_source usd_rate_source,
  lead_time_days integer,
  availability text,              -- 'stock' | 'fabricación' | texto libre
  notes text,
  price_date date not null default current_date,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, budget_item_id, slot)
);

create index pqo_case_item_idx on purchase_quote_options(case_id, budget_item_id);
create index pqo_case_idx on purchase_quote_options(case_id);

create trigger trg_pqo_updated_at
  before update on purchase_quote_options
  for each row execute function set_updated_at();

alter table purchase_quote_options enable row level security;

create policy pqo_member_all on purchase_quote_options
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 3. purchase_item_selections ────────────────────────────────────────────

create table purchase_item_selections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  budget_item_id uuid not null references budget_items(id) on delete cascade,
  selected_option_id uuid references purchase_quote_options(id) on delete set null,
  fixed_manually boolean not null default false,
  reason selection_reason_code,
  reason_text text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, budget_item_id)
);

create index pis_case_idx on purchase_item_selections(case_id);

create trigger trg_pis_updated_at
  before update on purchase_item_selections
  for each row execute function set_updated_at();

alter table purchase_item_selections enable row level security;

create policy pis_member_all on purchase_item_selections
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 4. purchase_approved_items ─────────────────────────────────────────────
-- Snapshot inmutable. Se crea al aprobar la estrategia. El precio aprobado
-- nunca cambia aunque después se mueva el dólar o el precio maestro.

create table purchase_approved_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  budget_item_id uuid references budget_items(id) on delete set null,
  catalog_item_id uuid references catalog_items(id) on delete set null,
  designation_snapshot text not null,
  family_code_snapshot text,
  category_name_snapshot text,
  unit_symbol_snapshot text,
  quantity_approved numeric(18,4) not null,
  supplier_id_snapshot uuid,
  supplier_name_snapshot text,
  brand_snapshot text,
  currency purchase_currency not null,
  unit_price_approved numeric(18,4) not null,
  discount_pct_approved numeric(6,2) not null default 0,
  net_price_ars_approved numeric(18,2) not null,
  usd_rate_used numeric(12,4),
  lead_time_days_approved integer,
  approved_at timestamptz not null default now(),
  approved_by uuid references auth.users(id) on delete set null,
  reason selection_reason_code,
  reason_text text,

  -- Estado actual de seguimiento (mutable: cambios van a purchase_tracking_events)
  tracking_status purchase_tracking_status not null default 'a_comprar',
  purchase_date date,
  invoice_number text,
  invoice_attachment_url text,        -- preparado para futuro storage
  invoiced_price_ars numeric(18,2),
  eta_date date,
  tracking_notes text,
  stage_label text,                   -- "Planta Baja" | "Niveles 1-3" | "Etapa 1" | libre
  purchase_kind purchase_kind not null default 'compra_inicial',

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index pai_case_idx on purchase_approved_items(case_id);
create index pai_budget_item_idx on purchase_approved_items(budget_item_id);

create trigger trg_pai_updated_at
  before update on purchase_approved_items
  for each row execute function set_updated_at();

-- Inmutabilidad de campos críticos (precio/proveedor/cantidad/designación)
create or replace function enforce_approved_price_immutable()
returns trigger language plpgsql as $$
begin
  if old.unit_price_approved      is distinct from new.unit_price_approved
  or old.net_price_ars_approved   is distinct from new.net_price_ars_approved
  or old.usd_rate_used            is distinct from new.usd_rate_used
  or old.discount_pct_approved    is distinct from new.discount_pct_approved
  or old.currency                 is distinct from new.currency
  or old.quantity_approved        is distinct from new.quantity_approved
  or old.supplier_name_snapshot   is distinct from new.supplier_name_snapshot
  or old.supplier_id_snapshot     is distinct from new.supplier_id_snapshot
  or old.brand_snapshot           is distinct from new.brand_snapshot
  or old.designation_snapshot     is distinct from new.designation_snapshot
  or old.lead_time_days_approved  is distinct from new.lead_time_days_approved
  then
    raise exception
      'Compra aprobada %: precio/proveedor/cantidad son inmutables (regla crítica Compras B). Registrar diferencias en purchase_tracking_events.',
      old.id
      using errcode = 'check_violation';
  end if;
  return new;
end;
$$;

create trigger trg_pai_immutable
  before update on purchase_approved_items
  for each row execute function enforce_approved_price_immutable();

alter table purchase_approved_items enable row level security;

create policy pai_member_all on purchase_approved_items
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 5. purchase_tracking_events ────────────────────────────────────────────

create table purchase_tracking_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  approved_item_id uuid not null references purchase_approved_items(id) on delete cascade,
  status_to purchase_tracking_status,
  event_date date not null default current_date,
  invoice_number text,
  invoiced_price_ars numeric(18,2),
  difference_ars numeric(18,2),                          -- = invoiced - approved (calculado por app)
  difference_reason text,  -- 'oferta_vencida'|'error_proveedor'|'cambio_previo'|'urgencia'|'impuesto_extra'|'otro'
  notes text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index pte_approved_item_idx on purchase_tracking_events(approved_item_id);

alter table purchase_tracking_events enable row level security;

create policy pte_member_all on purchase_tracking_events
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 6. purchase_consultations ──────────────────────────────────────────────

create table purchase_consultations (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  target consultation_target not null,
  consultation_type text,                                -- libre: 'pliego' | 'plazo' | 'urgencia' | etc
  message text not null,
  budget_item_ids uuid[] not null default '{}',
  status consultation_status not null default 'abierta',
  response text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null
);

create index pcons_case_idx on purchase_consultations(case_id);
create index pcons_status_idx on purchase_consultations(organization_id, status);

alter table purchase_consultations enable row level security;

create policy pcons_member_all on purchase_consultations
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ==========================================================================
-- FIN 014_compras_b.sql
-- ==========================================================================

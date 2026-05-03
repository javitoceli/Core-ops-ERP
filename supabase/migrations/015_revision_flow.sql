-- ==========================================================================
-- 015_revision_flow.sql
-- IEC Obras & Servicios — Flujo de revisión/cotización + snapshots comerciales
--
-- Implementa los estados nuevos del ciclo borrador → aceptada_cliente, eventos
-- de transición, snapshot comercial al aprobar, y vínculo de reemplazo entre
-- revisiones para cambios post-aceptación.
--
-- Política con datos existentes:
--   · NO se renombran los enum values existentes (aprobado/emitido/aceptado/...).
--     Postgres no permite rename de enum values a futuro de forma segura.
--   · Se AGREGAN los nuevos valores. Datos viejos siguen siendo válidos.
--   · Compras B operativo se restringe en código a 'aceptada_cliente' (+ legacy
--     'aceptado' como compatibilidad transitoria).
--   · 'aprobado'/'emitido' del esquema viejo NO habilitan más Compras B real.
-- ==========================================================================

-- ── 1. Enum revision_status — agregar nuevos valores ───────────────────────
-- ALTER TYPE ADD VALUE no se puede correr dentro de un block transaccional,
-- por eso se hace con IF NOT EXISTS individual.

alter type revision_status add value if not exists 'en_revision_gerencia';
alter type revision_status add value if not exists 'observada';
alter type revision_status add value if not exists 'aprobada_para_enviar';
alter type revision_status add value if not exists 'enviada_cliente';
alter type revision_status add value if not exists 'aceptada_cliente';
alter type revision_status add value if not exists 'rechazada_cliente';
alter type revision_status add value if not exists 'reemplazada';
alter type revision_status add value if not exists 'cancelada';

-- ── 2. budget_revisions — vínculo de reemplazo ─────────────────────────────

alter table budget_revisions
  add column if not exists replaces_revision_id uuid
    references budget_revisions(id) on delete set null;

alter table budget_revisions
  add column if not exists replacement_reason text;

create index if not exists idx_revs_replaces
  on budget_revisions(replaces_revision_id)
  where replaces_revision_id is not null;

comment on column budget_revisions.replaces_revision_id is
  'Apunta a la revisión original cuando ésta es de reemplazo por cambio post-aceptación.';
comment on column budget_revisions.replacement_reason is
  'Motivo del reemplazo (texto libre).';

-- ── 3. revision_status_events ──────────────────────────────────────────────

create table if not exists revision_status_events (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revision_id uuid not null references budget_revisions(id) on delete cascade,
  from_status revision_status,
  to_status revision_status not null,
  action text not null,                          -- 'send_to_management' | 'request_changes' | etc.
  comment text,
  metadata jsonb,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists rse_revision_idx
  on revision_status_events(revision_id, created_at desc);
create index if not exists rse_org_idx
  on revision_status_events(organization_id, created_at desc);

alter table revision_status_events enable row level security;

create policy rse_member_all on revision_status_events
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

comment on table revision_status_events is
  'Bitácora inmutable de transiciones de estado de cada revisión/cotización.';

-- ── 4. revision_commercial_snapshots ───────────────────────────────────────

create table if not exists revision_commercial_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revision_id uuid not null references budget_revisions(id) on delete cascade,
  approved_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz not null default now(),
  materials_cost numeric(18,2),
  labor_cost numeric(18,2),
  direct_cost numeric(18,2),
  materials_profit_pct numeric(6,3),
  general_profit_pct numeric(6,3),
  extra_adjustments_json jsonb,
  final_quote_price numeric(18,2),
  snapshot_data jsonb,                          -- ítems + precios al momento de aprobar
  created_at timestamptz not null default now(),
  unique (revision_id)                          -- 1 snapshot por revisión (re-aprobar reemplaza)
);

create index if not exists rcs_org_idx
  on revision_commercial_snapshots(organization_id, approved_at desc);

alter table revision_commercial_snapshots enable row level security;

create policy rcs_member_all on revision_commercial_snapshots
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

comment on table revision_commercial_snapshots is
  'Snapshot del número comercial cerrado al aprobar la revisión para enviar al cliente.';

-- ── 5. purchase_cases — estado superseded por reemplazo ────────────────────

alter type purchase_case_status add value if not exists 'superseded';

-- ==========================================================================
-- FIN 015_revision_flow.sql
-- ==========================================================================

-- ==========================================================================
-- 065_purchase_approvals.sql
-- Core Ops ERP — Compras B · Reestructura Solicitud → Orden → Pedido (B1).
--
-- Modelo nuevo (nombres de UI):
--   · SOLICITUD DE COMPRA  = purchase_cases (re-mapeo; hoy 1:1 con la revisión
--     = "Solicitud 01"; `request_number` deja la entidad lista para que el
--     panel futuro de OT cree la 02/03 sin reestructura).
--   · ORDEN DE COMPRA      = purchase_approvals (NUEVA): aprobación PARCIAL
--     congelada de un subconjunto de líneas. Se crea al pedir aprobación
--     (status 'review'; las líneas del subconjunto quedan lockeadas), Gerencia
--     la aprueba ('approved' + Nº de orden + fecha + dólar del momento) o la
--     devuelve ('returned', libera las líneas). 'annulled' = anulación
--     posterior (D2 — sólo sin pedidos; reemplaza al reopenStrategy global).
--   · PEDIDO               = purchase_orders (mig 061, re-mapeo de nombre en
--     UI; el nombre interno de tabla queda con el sentido viejo, DOCUMENTADO):
--     cuelga de una orden (approval_id) y gana el evento de pago (paid_at/by),
--     el "proveedor real" opcional (D3) y el reprecio por ítem (B6:
--     real_unit_price_ars en purchase_order_items; supera al real_total_ars
--     por orden, que queda legacy — D5).
--
-- purchase_approved_items pasa a ser "los ítems congelados de la Orden"
-- (approval_id aditivo); conserva su trigger de inmutabilidad.
--
-- Naturaleza: ADITIVA + un swap de unique en purchase_cases (revision_id →
-- revision_id+request_number; sin pérdida: todas las filas quedan con
-- request_number=1) + BACKFILL idempotente: cada caso ya aprobado recibe su
-- "Orden 01" retroactiva (status approved) con sus approved items y sus
-- pedidos existentes colgados de ella.
--
-- Reverso:
--   alter table purchase_order_items drop column if exists real_unit_price_ars;
--   alter table purchase_orders drop column if exists approval_id,
--     drop column if exists paid_at, drop column if exists paid_by,
--     drop column if exists real_supplier_id, drop column if exists real_supplier_name;
--   alter table purchase_approved_items drop column if exists approval_id;
--   drop table if exists purchase_approval_lines;
--   drop table if exists purchase_approvals;
--   alter table purchase_cases drop column if exists request_number;
--   -- (restaurar unique(revision_id) si se revierte request_number)
-- ==========================================================================

-- ── 1. purchase_cases ≡ SOLICITUD DE COMPRA ────────────────────────────────

alter table purchase_cases
  add column if not exists request_number integer not null default 1;

-- unique(revision_id) → unique(revision_id, request_number): el panel futuro
-- de OT podrá crear la Solicitud 02 de la misma obra sin reestructura.
alter table purchase_cases
  drop constraint if exists purchase_cases_revision_id_key;
create unique index if not exists purchase_cases_rev_request_uq
  on purchase_cases(revision_id, request_number);

-- ── 2. purchase_approvals ≡ ORDEN DE COMPRA (aprobación parcial) ───────────

create table if not exists purchase_approvals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  -- Nº de ORDEN: se asigna AL APROBAR ("al aprobarse se crea la Orden 01").
  -- Solicitudes devueltas/anuladas antes de aprobar no consumen número.
  order_number integer,
  status text not null default 'review'
    check (status in ('review', 'approved', 'returned', 'annulled')),
  requested_at timestamptz not null default now(),
  requested_by uuid references auth.users(id) on delete set null,
  approved_at timestamptz,
  approved_by uuid references auth.users(id) on delete set null,
  -- Dólar del momento de la aprobación (referencia congelada de la orden; los
  -- ítems USD guardan además su usd_rate_used propio en el snapshot).
  usd_rate_at_approval numeric(12,4),
  return_comment text,
  annul_reason text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists purchase_approvals_case_idx on purchase_approvals(case_id);
create index if not exists purchase_approvals_org_idx  on purchase_approvals(organization_id, status);
create unique index if not exists purchase_approvals_case_order_uq
  on purchase_approvals(case_id, order_number) where order_number is not null;
-- D1 — UNA sola orden en revisión por vez por solicitud (garantía en DB).
create unique index if not exists purchase_approvals_one_review_uq
  on purchase_approvals(case_id) where status = 'review';

create trigger trg_purchase_approvals_updated_at
  before update on purchase_approvals
  for each row execute function set_updated_at();

alter table purchase_approvals enable row level security;

create policy purchase_approvals_member_all on purchase_approvals
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 3. purchase_approval_lines — subconjunto de líneas de la orden ─────────
-- Se escriben al PEDIR aprobación (lockean la línea); el snapshot financiero
-- (purchase_approved_items con approval_id) recién se escribe al APROBAR.

create table if not exists purchase_approval_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  approval_id uuid not null references purchase_approvals(id) on delete cascade,
  line_id uuid not null references purchase_case_lines(id) on delete cascade,
  created_at timestamptz not null default now(),
  unique (approval_id, line_id)
);

create index if not exists pal_case_idx on purchase_approval_lines(case_id);
create index if not exists pal_line_idx on purchase_approval_lines(line_id);

alter table purchase_approval_lines enable row level security;

create policy purchase_approval_lines_member_all on purchase_approval_lines
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 4. Re-key aditivo: snapshot y pedidos cuelgan de la orden ──────────────

alter table purchase_approved_items
  add column if not exists approval_id uuid references purchase_approvals(id) on delete set null;
create index if not exists pai_approval_idx on purchase_approved_items(approval_id);

alter table purchase_orders
  add column if not exists approval_id uuid references purchase_approvals(id) on delete set null,
  add column if not exists paid_at timestamptz,
  add column if not exists paid_by uuid references auth.users(id) on delete set null,
  add column if not exists real_supplier_id uuid references suppliers(id) on delete set null,
  add column if not exists real_supplier_name text;
create index if not exists purchase_orders_approval_idx on purchase_orders(approval_id);

alter table purchase_order_items
  add column if not exists real_unit_price_ars numeric(18,2);

-- ── 5. BACKFILL — Orden 01 retroactiva por caso ya aprobado (idempotente) ──

do $$
declare
  c record;
  new_approval uuid;
begin
  for c in
    select pc.id as case_id, pc.organization_id, pc.approved_at, pc.approved_by
    from purchase_cases pc
    where exists (select 1 from purchase_approved_items pai where pai.case_id = pc.id)
      and not exists (select 1 from purchase_approvals pa where pa.case_id = pc.id)
  loop
    insert into purchase_approvals (
      organization_id, case_id, order_number, status,
      requested_at, requested_by, approved_at, approved_by
    ) values (
      c.organization_id, c.case_id, 1, 'approved',
      coalesce(c.approved_at, now()), c.approved_by,
      coalesce(c.approved_at, now()), c.approved_by
    )
    returning id into new_approval;

    update purchase_approved_items
      set approval_id = new_approval
      where case_id = c.case_id and approval_id is null;

    insert into purchase_approval_lines (organization_id, case_id, approval_id, line_id)
    select distinct c.organization_id, c.case_id, new_approval, pai.line_id
    from purchase_approved_items pai
    where pai.case_id = c.case_id and pai.line_id is not null
    on conflict (approval_id, line_id) do nothing;

    update purchase_orders
      set approval_id = new_approval
      where case_id = c.case_id and approval_id is null;
  end loop;
end
$$;

-- ── 6. Realtime (aprobaciones = estado entre áreas — ley §11; patrón 057) ──

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_approvals'
  ) then
    alter publication supabase_realtime add table public.purchase_approvals;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_approval_lines'
  ) then
    alter publication supabase_realtime add table public.purchase_approval_lines;
  end if;
end
$$;

-- ==========================================================================
-- FIN 065_purchase_approvals.sql
-- ==========================================================================

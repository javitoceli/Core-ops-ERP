-- ==========================================================================
-- 061_purchase_orders.sql
-- Core Ops ERP — Compras B · Tanda 2: órdenes de compra sobre la planilla
-- aprobada (patrón globo con llegadas reversibles y facturas por orden).
--
-- Modelo:
--   1) purchase_orders          — orden de compra por caso (Nº secuencial por
--                                 caso; proveedor snapshot; campos opcionales
--                                 que NUNCA bloquean: fecha esperada, notas,
--                                 total real facturado para la diferencia
--                                 aprobado vs real SIMPLIFICADA a nivel orden).
--   2) purchase_order_items     — ítems de la orden: referencia al snapshot
--                                 aprobado (purchase_approved_items) + cantidad
--                                 ordenada (parcial o total del pendiente).
--   3) purchase_order_arrivals  — llegadas por ítem de orden: se RESTAN del
--                                 pendiente y son SIEMPRE reversibles (delete).
--   4) purchase_order_invoices  — facturas adjuntas POR ORDEN (imagen/PDF,
--                                 bucket privado `ordenes-facturas`, 8 MB).
--
-- Naturaleza: ADITIVA. No toca purchase_approved_items (snapshot inmutable) ni
-- estados existentes. El estado de la orden (pendiente/parcial/completa) es
-- DERIVADO de llegadas en la app — no se persiste (sin doble verdad).
-- Realtime: las 4 tablas se publican (ley de tiempo real en estados y
-- comunicación, MASTER_PLAN §11 — las llegadas/órdenes son estado operativo).
--
-- Reverso:
--   drop table if exists purchase_order_invoices;
--   drop table if exists purchase_order_arrivals;
--   drop table if exists purchase_order_items;
--   drop table if exists purchase_orders;
--   drop policy if exists "ordenes_facturas_member_select" on storage.objects;
--   drop policy if exists "ordenes_facturas_member_insert" on storage.objects;
--   drop policy if exists "ordenes_facturas_member_delete" on storage.objects;
--   delete from storage.buckets where id = 'ordenes-facturas';
-- ==========================================================================

-- ── 1. purchase_orders ─────────────────────────────────────────────────────

create table if not exists purchase_orders (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  order_number integer not null,
  supplier_id uuid references suppliers(id) on delete set null,
  supplier_name text,                 -- snapshot visible (o texto libre)
  expected_date date,                 -- opcional, nunca bloquea
  notes text,                         -- opcional
  real_total_ars numeric(18,2),       -- opcional: total real facturado de la
                                      -- orden (diferencia vs aprobado simplificada)
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (case_id, order_number)
);

create index if not exists purchase_orders_case_idx on purchase_orders(case_id);
create index if not exists purchase_orders_org_idx on purchase_orders(organization_id);

create trigger trg_purchase_orders_updated_at
  before update on purchase_orders
  for each row execute function set_updated_at();

alter table purchase_orders enable row level security;

create policy purchase_orders_member_all on purchase_orders
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 2. purchase_order_items ────────────────────────────────────────────────

create table if not exists purchase_order_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  order_id uuid not null references purchase_orders(id) on delete cascade,
  approved_item_id uuid not null references purchase_approved_items(id) on delete cascade,
  line_id uuid references purchase_case_lines(id) on delete set null,
  qty_ordered numeric(18,4) not null check (qty_ordered > 0),
  created_at timestamptz not null default now(),
  unique (order_id, approved_item_id)
);

create index if not exists poi_order_idx on purchase_order_items(order_id);
create index if not exists poi_approved_idx on purchase_order_items(approved_item_id);

alter table purchase_order_items enable row level security;

create policy poi_member_all on purchase_order_items
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 3. purchase_order_arrivals ─────────────────────────────────────────────
-- Una llegada resta del pendiente del ítem de orden. Reversible: borrar la
-- fila restituye el pendiente. Sin estado persistido (derivado en app).

create table if not exists purchase_order_arrivals (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  order_item_id uuid not null references purchase_order_items(id) on delete cascade,
  qty_arrived numeric(18,4) not null check (qty_arrived > 0),
  arrived_on date not null default current_date,
  note text,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists poa_order_item_idx on purchase_order_arrivals(order_item_id);

alter table purchase_order_arrivals enable row level security;

create policy poa_member_all on purchase_order_arrivals
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 4. purchase_order_invoices ─────────────────────────────────────────────
-- Facturas adjuntas por ORDEN (no por ítem). Imagen/PDF ≤ 8 MB, bucket privado.

create table if not exists purchase_order_invoices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  order_id uuid not null references purchase_orders(id) on delete cascade,
  -- Ruta en el bucket: {organization_id}/{order_id}/{uuid}.{ext}. El primer
  -- segmento (org) es lo que acotan las policies de storage.objects.
  storage_path text not null,
  file_name text not null,
  mime_type text not null
    check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 8388608),
  invoice_number text,                -- opcional
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now()
);

create index if not exists pinv_order_idx on purchase_order_invoices(order_id, created_at);

alter table purchase_order_invoices enable row level security;

create policy purchase_order_invoices_member_select
  on purchase_order_invoices
  for select using (is_org_member(organization_id));

create policy purchase_order_invoices_member_insert
  on purchase_order_invoices
  for insert with check (is_org_member(organization_id));

create policy purchase_order_invoices_member_delete
  on purchase_order_invoices
  for delete using (is_org_member(organization_id));

-- ── 5. Bucket privado de facturas (imagen/PDF, 8 MB) ───────────────────────

insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'ordenes-facturas',
  'ordenes-facturas',
  false,
  8388608,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

drop policy if exists "ordenes_facturas_member_select" on storage.objects;
create policy "ordenes_facturas_member_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'ordenes-facturas'
    and is_org_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "ordenes_facturas_member_insert" on storage.objects;
create policy "ordenes_facturas_member_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'ordenes-facturas'
    and is_org_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "ordenes_facturas_member_delete" on storage.objects;
create policy "ordenes_facturas_member_delete" on storage.objects
  for delete to authenticated
  using (
    bucket_id = 'ordenes-facturas'
    and is_org_member(((storage.foldername(name))[1])::uuid)
  );

-- ── 6. Realtime (estados operativos — ley §11; idempotente, patrón 057) ────

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_orders'
  ) then
    alter publication supabase_realtime add table public.purchase_orders;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_order_items'
  ) then
    alter publication supabase_realtime add table public.purchase_order_items;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_order_arrivals'
  ) then
    alter publication supabase_realtime add table public.purchase_order_arrivals;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_order_invoices'
  ) then
    alter publication supabase_realtime add table public.purchase_order_invoices;
  end if;
end
$$;

-- ==========================================================================
-- FIN 061_purchase_orders.sql
-- ==========================================================================

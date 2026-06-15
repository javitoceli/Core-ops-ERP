-- ==========================================================================
-- 050_item_price_min_weekly.sql
-- Core Ops ERP — muestreo semanal del menor precio comparable por ítem.
--
-- item_price_min_weekly: congela, por semana y por ítem, el MENOR precio
-- comparable expresado en unidad BASE y ARS (la misma noción de "mejor precio"
-- que usa la lista de Compras A: lib/priceCompare.bestComparableArs). Sirve para
-- dibujar la serie histórica del precio de un ítem (sparkline / mini-gráfico).
--
-- Convención de tiempo:
--   · week_start = lunes (ISO) de la semana, en formato date.
--   · La semana EN CURSO se computa viva en el cliente/server desde supplier_prices
--     (no se persiste como histórico hasta que cierra); las semanas PASADAS quedan
--     congeladas en esta tabla. Identidad viva intacta para la semana actual.
--
-- Naturaleza:
--   · ADITIVA: sólo CREATE TABLE + RLS + índice. No toca tablas, triggers ni datos
--     existentes.
--   · REVERSIBLE: drop table public.item_price_min_weekly;
-- ==========================================================================

create table if not exists public.item_price_min_weekly (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  catalog_item_id uuid not null references public.catalog_items(id) on delete cascade,
  week_start date not null,                       -- lunes (ISO) de la semana
  best_net_ars numeric not null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  supplier_name text,
  updated_at timestamptz not null default now(),
  unique (organization_id, catalog_item_id, week_start)
);

alter table public.item_price_min_weekly enable row level security;

create policy item_price_min_weekly_rw on public.item_price_min_weekly
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

create index item_price_min_weekly_lookup
  on public.item_price_min_weekly (organization_id, catalog_item_id, week_start desc);

grant select, insert, update, delete on public.item_price_min_weekly to authenticated, service_role;

comment on table public.item_price_min_weekly is
  'Muestreo semanal del menor precio comparable (unidad base, ARS) por ítem. La semana en curso se computa viva; las pasadas se congelan acá.';

-- ==========================================================================
-- FIN 050_item_price_min_weekly.sql
-- Reversión: drop table public.item_price_min_weekly;
-- ==========================================================================

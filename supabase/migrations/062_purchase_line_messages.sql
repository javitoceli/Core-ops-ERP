-- ==========================================================================
-- 062_purchase_line_messages.sql
-- Core Ops ERP — Compras B · Tanda 3: hilo de consulta por LÍNEA de la
-- planilla congelada, entre Compras B y Oficina Técnica (pestaña espejo en la
-- revisión de OT). Mismo criterio que el chat Compras A ↔ OT (mig 052/056):
--   · Mensajes texto por línea (author_role compras_b | ot). Sin adjuntos en
--     esta tanda (el hilo 052 los tiene; acá se agregan si el uso lo pide).
--   · Read-state por lado en la línea (aditiva): last_read_compras_b_at /
--     last_read_ot_at → contador de no-leídos derivado read-time.
--   · Realtime: mensajes publicados (ley de tiempo real en comunicación,
--     MASTER_PLAN §11; patrón idempotente de 057).
--
-- Naturaleza: ADITIVA (tabla nueva + 2 columnas nullable). RLS espejo de
-- is_org_member (select/insert; sin update/delete — el hilo es registro).
--
-- Reverso:
--   drop table if exists purchase_line_messages;
--   alter table purchase_case_lines
--     drop column if exists last_read_compras_b_at,
--     drop column if exists last_read_ot_at;
-- ==========================================================================

create table if not exists purchase_line_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  line_id uuid not null references purchase_case_lines(id) on delete cascade,
  author_role text not null check (author_role in ('compras_b', 'ot')),
  author_id uuid references auth.users(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists plm_line_idx on purchase_line_messages(line_id, created_at);
create index if not exists plm_case_idx on purchase_line_messages(case_id);

alter table purchase_line_messages enable row level security;

create policy purchase_line_messages_member_select
  on purchase_line_messages
  for select using (is_org_member(organization_id));

create policy purchase_line_messages_member_insert
  on purchase_line_messages
  for insert with check (is_org_member(organization_id));

-- Read-state por lado (no-leído = mensajes del OTRO lado posteriores al sello).
alter table purchase_case_lines
  add column if not exists last_read_compras_b_at timestamptz,
  add column if not exists last_read_ot_at timestamptz;

-- Realtime (comunicación entre áreas — ley §11; idempotente, patrón 057).
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'purchase_line_messages'
  ) then
    alter publication supabase_realtime add table public.purchase_line_messages;
  end if;
end
$$;

-- ==========================================================================
-- FIN 062_purchase_line_messages.sql
-- ==========================================================================

-- ==========================================================================
-- 052_price_request_item_messages.sql
-- Core Ops ERP — Hilo de consulta por ítem entre Compras y OT.
--
-- Caso de uso: al pedir precio, el proveedor le hace a Compras preguntas técnicas
-- que Compras (no técnico) no puede contestar. Parado en el ítem de la solicitud,
-- Compras abre el globito de consulta, escribe la pregunta y le llega a OT EN ESE
-- ÍTEM, con contexto. OT responde (lado OT: sub-tanda 4, con brainstorm previo).
--
-- Naturaleza:
--   · ADITIVA: tabla nueva. No toca ninguna tabla existente, ni la máquina de
--     estados, ni el trigger 029, ni RLS de otras tablas.
--   · SIN notificación push (el hilo se ve in-app; avisos cruzados diferidos a beta).
--   · RLS is_org_member (select/insert; sin update/delete por ahora).
--   · REVERSIBLE: drop table.
--
-- Reverso:
--   drop table if exists price_request_item_messages;
-- ==========================================================================

create table if not exists price_request_item_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  request_item_id uuid not null references price_request_items(id) on delete cascade,
  author_role text not null check (author_role in ('compras', 'ot')),
  author_id uuid references auth.users(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_price_request_item_messages_item
  on price_request_item_messages(request_item_id, created_at);

alter table price_request_item_messages enable row level security;

create policy price_request_item_messages_member_select on price_request_item_messages
  for select using (is_org_member(organization_id));

create policy price_request_item_messages_member_insert on price_request_item_messages
  for insert with check (is_org_member(organization_id));

-- ==========================================================================
-- FIN 052_price_request_item_messages.sql
-- ==========================================================================

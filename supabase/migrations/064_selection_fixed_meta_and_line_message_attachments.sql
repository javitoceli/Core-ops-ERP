-- ==========================================================================
-- 064_selection_fixed_meta_and_line_message_attachments.sql
-- Core Ops ERP — Compras B · Tanda A (pulidos pre-reestructura).
--
-- Dos piezas aditivas:
--   1) A1 — quién/cuándo fijó una selección: fixed_by / fixed_at en
--      purchase_item_selections. El registro es automático (lo estampa la
--      action al fijar); el "fijado" pasa a definirse por fixed_manually solo
--      (el motivo es opcional — A2 — y ya no forma parte de la definición).
--   2) A4 — adjuntos (imagen/PDF) del hilo por línea Compras B ↔ OT (mig 062):
--      tabla espejo de la 055 (price_request_item_message_attachments) que
--      REUSA el bucket privado existente `consulta-adjuntos` (mismos límites
--      8 MB / imagen+PDF; las policies de storage.objects ya acotan por org
--      con el primer segmento del path {organization_id}/{message_id}/...).
--      No se crea bucket ni policies de storage nuevas.
--
-- Naturaleza: ADITIVA (2 columnas nullable + 1 tabla nueva + publish realtime).
-- RLS espejo de is_org_member (select/insert; sin update/delete — registro).
--
-- Reverso:
--   drop table if exists purchase_line_message_attachments;
--   alter table purchase_item_selections
--     drop column if exists fixed_by,
--     drop column if exists fixed_at;
-- ==========================================================================

-- ── 1. A1 — metadata de fijado ─────────────────────────────────────────────

alter table purchase_item_selections
  add column if not exists fixed_by uuid references auth.users(id) on delete set null,
  add column if not exists fixed_at timestamptz;

-- ── 2. A4 — adjuntos del hilo por línea (espejo 055, bucket reusado) ───────

create table if not exists purchase_line_message_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  message_id uuid not null references purchase_line_messages(id) on delete cascade,
  -- Ruta en el bucket `consulta-adjuntos`: {organization_id}/{message_id}/{uuid}.{ext}.
  -- El primer segmento (org) es lo que acotan las policies de storage.objects (055).
  storage_path text not null,
  file_name text not null,
  mime_type text not null
    check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  -- Límite duro 8 MB por archivo (también lo validan la action y el bucket).
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 8388608),
  created_at timestamptz not null default now()
);

create index if not exists idx_purchase_line_message_attachments_msg
  on purchase_line_message_attachments(message_id, created_at);

alter table purchase_line_message_attachments enable row level security;

create policy purchase_line_message_attachments_member_select
  on purchase_line_message_attachments
  for select using (is_org_member(organization_id));

create policy purchase_line_message_attachments_member_insert
  on purchase_line_message_attachments
  for insert with check (is_org_member(organization_id));

-- ── 3. Realtime (comunicación entre áreas — ley §11; idempotente, patrón 057)

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'purchase_line_message_attachments'
  ) then
    alter publication supabase_realtime add table public.purchase_line_message_attachments;
  end if;
end
$$;

-- ==========================================================================
-- FIN 064_selection_fixed_meta_and_line_message_attachments.sql
-- ==========================================================================

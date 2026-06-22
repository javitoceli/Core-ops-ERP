-- ==========================================================================
-- 055_price_request_item_message_attachments.sql
-- Core Ops ERP — Adjuntos (imagen / PDF) del hilo de consulta por ítem.
--
-- Caso de uso: en la consulta a OT (parado en el ítem del pedido), Compras puede
-- adjuntar una foto o un PDF (ficha del proveedor, foto del tablero, etc.) además
-- del texto. Cada adjunto cuelga de un mensaje del hilo (mig 052).
--
-- Naturaleza:
--   · ADITIVA: tabla nueva + bucket de storage nuevo. No toca tablas/estados/
--     triggers/RLS existentes. El cuerpo del mensaje (052) pasa a poder ir vacío
--     a nivel app cuando el mensaje es sólo-adjunto (la columna ya era nullable a
--     efectos de cadena vacía; no se altera el esquema de 052).
--   · Storage PRIVADO: bucket `consulta-adjuntos`, límite 8 MB, sólo imagen/PDF.
--   · RLS espejo de is_org_member (select/insert; sin update/delete por ahora),
--     igual que 052. El acceso a los objetos del bucket se acota por la org dueña
--     de la carpeta (primer segmento del path = organization_id).
--   · REVERSIBLE: drop table + drop policies + delete bucket.
--
-- Reverso:
--   drop table if exists price_request_item_message_attachments;
--   drop policy if exists "consulta_adjuntos_member_select" on storage.objects;
--   drop policy if exists "consulta_adjuntos_member_insert" on storage.objects;
--   delete from storage.buckets where id = 'consulta-adjuntos';
-- ==========================================================================

-- 1) Tabla de metadatos de adjuntos (un adjunto cuelga de un mensaje del hilo).
create table if not exists price_request_item_message_attachments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  message_id uuid not null references price_request_item_messages(id) on delete cascade,
  -- Ruta en el bucket: {organization_id}/{message_id}/{uuid}.{ext}. El primer
  -- segmento (org) es lo que acotan las policies de storage.objects.
  storage_path text not null,
  file_name text not null,
  mime_type text not null
    check (mime_type in ('image/png', 'image/jpeg', 'image/webp', 'application/pdf')),
  -- Límite duro 8 MB por archivo (también lo valida la action y el bucket).
  size_bytes integer not null check (size_bytes > 0 and size_bytes <= 8388608),
  created_at timestamptz not null default now()
);

create index if not exists idx_price_request_item_message_attachments_msg
  on price_request_item_message_attachments(message_id, created_at);

alter table price_request_item_message_attachments enable row level security;

create policy price_request_item_message_attachments_member_select
  on price_request_item_message_attachments
  for select using (is_org_member(organization_id));

create policy price_request_item_message_attachments_member_insert
  on price_request_item_message_attachments
  for insert with check (is_org_member(organization_id));

-- 2) Bucket privado de adjuntos (sólo imagen/PDF, 8 MB).
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'consulta-adjuntos',
  'consulta-adjuntos',
  false,
  8388608,
  array['image/png', 'image/jpeg', 'image/webp', 'application/pdf']
)
on conflict (id) do nothing;

-- 3) RLS de los objetos del bucket: sólo miembros de la org dueña de la carpeta
--    (primer segmento del path = organization_id). Espejo de is_org_member.
drop policy if exists "consulta_adjuntos_member_select" on storage.objects;
create policy "consulta_adjuntos_member_select" on storage.objects
  for select to authenticated
  using (
    bucket_id = 'consulta-adjuntos'
    and is_org_member(((storage.foldername(name))[1])::uuid)
  );

drop policy if exists "consulta_adjuntos_member_insert" on storage.objects;
create policy "consulta_adjuntos_member_insert" on storage.objects
  for insert to authenticated
  with check (
    bucket_id = 'consulta-adjuntos'
    and is_org_member(((storage.foldername(name))[1])::uuid)
  );

-- ==========================================================================
-- FIN 055_price_request_item_message_attachments.sql
-- ==========================================================================

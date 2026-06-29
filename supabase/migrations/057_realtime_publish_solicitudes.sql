-- ==========================================================================
-- 057_realtime_publish_solicitudes.sql
-- Core Ops ERP — Habilitar Realtime para el chat de consulta Compras↔OT y para
-- la llegada/actualización de solicitudes en el tablero (Parte 3 + ley de tiempo
-- real, MASTER_PLAN §11).
--
-- Tablas:
--   · price_request_item_messages            → chat de consulta por ítem: el otro
--                                              lado ve el mensaje sin recargar.
--   · price_request_item_message_attachments → adjuntos (imagen/PDF) del chat.
--   · price_review_requests                  → llegada de una solicitud nueva /
--                                              cambio de estado del pedido en el
--                                              tablero (tren de estados).
--   · price_request_items                    → cambios de estado de ítems (pedido,
--                                              resuelto, cancelado, borrador, leído).
--
-- Idempotente: chequea pg_publication_tables antes de ADD TABLE (mismo patrón que
-- mig 036), evita error si ya están publicadas.
-- ==========================================================================

do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'price_request_item_messages'
  ) then
    alter publication supabase_realtime add table public.price_request_item_messages;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'price_request_item_message_attachments'
  ) then
    alter publication supabase_realtime add table public.price_request_item_message_attachments;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'price_review_requests'
  ) then
    alter publication supabase_realtime add table public.price_review_requests;
  end if;

  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'price_request_items'
  ) then
    alter publication supabase_realtime add table public.price_request_items;
  end if;
end
$$;

-- ==========================================================================
-- FIN 057_realtime_publish_solicitudes.sql
-- ==========================================================================

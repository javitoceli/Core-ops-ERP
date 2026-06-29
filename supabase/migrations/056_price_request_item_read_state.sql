-- ==========================================================================
-- 056_price_request_item_read_state.sql
-- Core Ops ERP — Estado de LECTURA del hilo de consulta por ítem, por rol.
--
-- Indicador "mensaje no leído" (Parte 2): hasta que exista el sistema de
-- notificaciones completo, cada lado (Compras / OT) marca cuándo leyó por última
-- vez el hilo de consulta de un ítem. "No leído para el rol X" = existe un mensaje
-- del OTRO rol con created_at > last_read_X_at (o last_read_X_at null = nunca leído).
--
-- Aditiva: dos timestamps nullables en price_request_items. null = nunca leído por
-- ese rol. Se setean a now() cuando ese rol abre el hilo (markThreadRead*). No toca
-- RLS (la tabla ya está acotada por organization_id / is_org_member).
-- ==========================================================================

alter table price_request_items
  add column if not exists last_read_compras_at timestamptz,
  add column if not exists last_read_ot_at      timestamptz;

comment on column price_request_items.last_read_compras_at is
  'Última vez que Compras leyó el hilo de consulta de este ítem (indicador de no-leído, Parte 2).';
comment on column price_request_items.last_read_ot_at is
  'Última vez que OT leyó el hilo de consulta de este ítem (indicador de no-leído, Parte 2).';

-- ==========================================================================
-- FIN 056_price_request_item_read_state.sql
-- ==========================================================================

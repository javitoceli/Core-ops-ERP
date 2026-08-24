-- ==========================================================================
-- 078 — Autorización directa de una orden con observación de respaldo (F.3).
--
-- El paso «4. Órdenes de compra» permite aprobar una orden que está EN
-- REVISIÓN sin salir de la pantalla (autorización directa). Al hacerlo se
-- OFRECE —nunca se exige— registrar una observación con el respaldo real de
-- esa autorización: por qué medio llegó el OK de Gerencia (mail, WhatsApp,
-- llamada) y una nota libre. Es registro administrativo: si falta, la
-- aprobación procede igual (mismo criterio que el motivo de desvío, T7).
--
-- Naturaleza: ADITIVA (dos columnas nullable en purchase_approvals).
-- Reversa (si hiciera falta):
--   alter table purchase_approvals
--     drop column authorization_channel, drop column authorization_note;
-- ==========================================================================

alter table purchase_approvals
  add column if not exists authorization_channel text,
  add column if not exists authorization_note text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'pa_authorization_channel_chk'
  ) then
    alter table purchase_approvals
      add constraint pa_authorization_channel_chk
      check (authorization_channel is null
             or authorization_channel in ('mail', 'whatsapp', 'llamada', 'otro'));
  end if;
end $$;

comment on column purchase_approvals.authorization_channel is
  'Medio por el que llegó el OK de Gerencia en una autorización directa desde Compras B (mail / whatsapp / llamada / otro). NULL = sin registrar: nunca bloquea la aprobación.';
comment on column purchase_approvals.authorization_note is
  'Observación libre del respaldo de la autorización directa (quién autorizó, referencia del mail/mensaje). Opcional siempre.';

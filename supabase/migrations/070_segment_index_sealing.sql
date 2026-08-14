-- ==========================================================================
-- 070_segment_index_sealing.sql
-- Core Ops ERP — Compras B · Ciclo de vida del coeficiente de índice (Parte A
-- de la tanda de blindaje): VIVO en cotización, SELLADO al ENVIAR a aprobación.
-- ==========================================================================
-- CAMBIO DE MODELO (anula la regla anterior "se congela al cotizar")
--   La referencia indexada es una ayuda para quien cotiza, no un instrumento
--   de facturación: debe moverse mientras se trabaja y quedarse fija sólo
--   cuando la decisión sale de manos de Compras B.
--     · Tramo EN COTIZACIÓN  → coeficiente VIVO, calculado al vuelo con la
--       configuración vigente de la solicitud. NO se persiste.
--     · Tramo ENVIADO a aprobación → coeficiente SELLADO en la transición de
--       ENVÍO (Gerencia revisa un número que no se mueve). Se persiste junto
--       con código, modo, mes base, mes aplicado y el VALOR de índice de ambos
--       extremos (alimenta el resumen de la solicitud).
--     · Devuelto / anulado → el sello se DESCARTA y el tramo vuelve a vivo.
--     · Aprobado / pagado → sigue sellado; nunca se recalcula.
--
-- EL GUARDIÁN NO SE TOCA
--   `enforce_approved_price_immutable` (mig 014) queda intacto. Esta migración
--   sólo agrega columnas nullable a `purchase_case_line_segments` (tabla nueva
--   de la mig 069, fuera de toda inmutabilidad) y reescribe los campos de
--   índice de esa MISMA tabla. Ninguna columna protegida de
--   `purchase_approved_items` ni ningún `ref_*` congelado se lee o escribe.
--
-- MIGRACIÓN DE DATOS (demo local: se migra, no se regenera)
--   1. Tramos EN COTIZACIÓN (sin orden en revisión/aprobada que los retenga):
--      pierden el coeficiente que la mig 069 les estampó — bajo el modelo
--      nuevo el vivo no persiste nada.
--   2. Tramos SELLADOS (en órdenes en revisión o aprobadas): conservan su
--      coeficiente 1.00 histórico y se les completa código/modo/sello con el
--      mejor dato disponible. Los VALORES de índice de los extremos del pasado
--      son desconocidos → quedan NULL (la UI lo tolera).
--
-- Reverso:
--   alter table purchase_case_line_segments
--     drop column index_mode, drop column index_base_value,
--     drop column index_applied_value, drop column index_sealed_at;
--   (los campos de índice limpiados en tramos vivos no se restauran: eran
--    datos derivables del backfill 069, coeficiente 1.00.)
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Columnas del REGISTRO SELLADO (aditivas, nullable: null = tramo vivo).
-- --------------------------------------------------------------------------
alter table purchase_case_line_segments
  add column if not exists index_mode text,
  add column if not exists index_base_value numeric(14,4),
  add column if not exists index_applied_value numeric(14,4),
  add column if not exists index_sealed_at timestamptz;

alter table purchase_case_line_segments
  drop constraint if exists pcls_index_mode_chk;
alter table purchase_case_line_segments
  add constraint pcls_index_mode_chk
  check (index_mode is null or index_mode in ('auto', 'manual'));

alter table purchase_case_line_segments
  drop constraint if exists pcls_index_base_value_pos;
alter table purchase_case_line_segments
  add constraint pcls_index_base_value_pos
  check (index_base_value is null or index_base_value > 0);

alter table purchase_case_line_segments
  drop constraint if exists pcls_index_applied_value_pos;
alter table purchase_case_line_segments
  add constraint pcls_index_applied_value_pos
  check (index_applied_value is null or index_applied_value > 0);

comment on column purchase_case_line_segments.index_coefficient is
  'Coeficiente de indexación SELLADO al ENVIAR el tramo a aprobación (no al cotizar). NULL = tramo vivo: usa el coeficiente vigente de la solicitud, calculado al vuelo. Se descarta si la orden se devuelve o se anula; nunca se recalcula una vez aprobado/pagado.';
comment on column purchase_case_line_segments.index_mode is
  'Origen de serie (auto/manual) activo al sellar. Parte del registro sellado.';
comment on column purchase_case_line_segments.index_base_value is
  'Valor del índice del MES BASE usado al sellar (denominador). NULL en sellos históricos anteriores a esta migración.';
comment on column purchase_case_line_segments.index_applied_value is
  'Valor del índice del MES APLICADO usado al sellar (numerador). NULL en sellos históricos anteriores a esta migración.';
comment on column purchase_case_line_segments.index_sealed_at is
  'Momento del sellado (transición de ENVÍO a aprobación). NULL = tramo vivo.';

-- --------------------------------------------------------------------------
-- 2. Datos demo — tramos EN COTIZACIÓN: el coeficiente vivo NO se persiste.
--    Sellado = retenido por una orden en revisión o aprobada (mismo derive que
--    la app: purchase_approval_lines + estado de la aprobación).
-- --------------------------------------------------------------------------
update purchase_case_line_segments s
set index_code          = null,
    index_coefficient   = null,
    index_base_month    = null,
    index_applied_month = null,
    quoted_at           = null
where s.index_coefficient is not null
  and not exists (
    select 1
    from purchase_approval_lines al
    join purchase_approvals ap on ap.id = al.approval_id
    where al.segment_id = s.id
      and ap.status in ('review', 'approved')
  );

-- --------------------------------------------------------------------------
-- 3. Datos demo — tramos SELLADOS: completar código/modo/sello del registro.
--    El coeficiente 1.00 del backfill 069 se conserva (el pasado no se
--    reinterpreta); los valores de los extremos quedan NULL (desconocidos).
-- --------------------------------------------------------------------------
update purchase_case_line_segments s
set index_code      = coalesce(s.index_code, pc.index_code, 'CAC_MATERIALES'),
    index_mode      = coalesce(s.index_mode, pc.index_mode, 'manual'),
    index_sealed_at = coalesce(s.index_sealed_at, s.quoted_at, s.created_at)
from purchase_cases pc
where pc.id = s.case_id
  and s.index_coefficient is not null;

-- ==========================================================================
-- 068_price_index_series.sql
-- Core Ops ERP — Compras B · Rediseño por TRAMOS (T1): serie mensual de
-- ÍNDICE + mes base de la solicitud. Infraestructura pura: en esta migración
-- NINGÚN cálculo de la app cambia (el coeficiente entra en juego en T3).
-- ==========================================================================
-- PROBLEMA QUE RESUELVE
--   La referencia congelada de una solicitud (purchase_case_lines.ref_*) se
--   escribe una vez y no envejece. Cuando una misma solicitud se compra en
--   tramos separados por meses, todo lo comprado tarde aparece como sobrecosto
--   aunque la compra haya sido buena. La referencia VIGENTE pasa a ser una
--   FUNCIÓN, no un dato almacenado:
--
--     referenciaVigente = precioCongelado × coeficiente
--     coeficiente       = índice(mes aplicado) / índice(mes base)
--
-- EL GUARDIÁN NO SE TOCA
--   enforce_approved_price_immutable (mig 014) y todo mecanismo de
--   inmutabilidad de precios/cantidades congelados quedan intactos. Esta
--   migración NO escribe una sola fila de purchase_case_lines ni de
--   purchase_approved_items: crea una tabla nueva y agrega columnas nullable a
--   purchase_cases. El precio de referencia que llega de Oficina Técnica se LEE,
--   nunca se reescribe ni se recalcula.
--
-- SEPARACIÓN OBLIGATORIA CON projectionCoefficient (org_price_aging_settings)
--   Son DOS coeficientes distintos y NO se unifican:
--     · projection_coefficient (mig 054, hoy 1.0) — envejece un precio del
--       CATÁLOGO al ELEGIRLO como referencia, ANTES/DURANTE el congelado.
--       Vive en lib/priceAging. Este trabajo NO lo toca.
--     · coeficiente de índice (este archivo) — actualiza una referencia YA
--       CONGELADA, DESPUÉS del congelado. Vive en lib/priceIndex.
--   Si se unifican, el índice queda aplicado dos veces.
--
-- EXCEPCIÓN DECLARADA — EL COEFICIENTE SÍ CORRE SOBRE ÍTEMS USD
--   lib/priceAging y MASTER_PLAN §3.4/§5 excluyen al USD del coeficiente
--   ("su peso ya se deriva del dólar oficial vivo — sería doble ajuste").
--   Para el índice de la referencia congelada rige lo contrario, por pedido
--   explícito: la referencia USD YA QUEDÓ PESIFICADA al congelar
--   (ref_unit_price_ars con su ref_usd_rate), y el coeficiente corre sobre ese
--   PESO CONGELADO. Queda PROHIBIDO reconvertir con dólar vivo y además aplicar
--   el coeficiente. ref_currency / ref_usd_rate / ref_unit_price_usd quedan
--   sólo como trazabilidad visible.
--
-- CÓDIGOS DE ÍNDICE (varios, no uno)
--   · ICC_MATERIALES — INDEC, capítulo Materiales. Previsto para carga
--     automática. VERIFICADO 2026-08-09 contra apis.datos.gob.ar: la única
--     serie ICC-Materiales publicada (109.3_I1M_1993_A_19) está DISCONTINUADA
--     desde 2015-10, y las series "ICC" vigentes del catálogo (dataset 380)
--     son del Índice de Confianza del Consumidor — colisión de sigla, no
--     sirven. => el automático nace DESACTIVADO (sin serie configurada) y el
--     sistema funciona con carga manual. Detalle en lib/priceIndexSource.ts.
--   · CAC_MATERIALES — CAMARCO, materiales. Carga MANUAL únicamente.
--   Los códigos son texto libre validado en la app (no enum): agregar uno no
--   necesita migración.
--
-- Naturaleza:
--   · ADITIVA. CREATE TABLE nueva + columnas nullable en purchase_cases.
--   · Backfill NO destructivo del mes base de casos existentes desde
--     budget_revisions.emitted_at (sello del envío al cliente; se reescribe en
--     cada reenvío ⇒ es el ÚLTIMO envío congelado, que es lo que pide el
--     modelo). Sin emitted_at el mes base queda NULL y la app lo dice: sin mes
--     base no hay indexación (coeficiente 1,00), nunca se adivina.
--   · Realtime: price_index_values nace publicada (ley permanente MP §11).
--
-- Reverso:
--   alter table purchase_cases
--     drop column if exists base_index_month,
--     drop column if exists base_index_month_source,
--     drop column if exists index_code,
--     drop column if exists index_mode;
--   drop table if exists price_index_values;
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Serie mensual del índice, por organización y por CÓDIGO.
--    Una fila = (código, mes, origen). auto y manual CONVIVEN para el mismo
--    mes: el usuario alterna el modo y ve los dos números (el manual es un
--    override, incluso para anular la indexación cargando el mismo valor que
--    el mes base ⇒ coeficiente 1,00).
-- --------------------------------------------------------------------------
create table if not exists price_index_values (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  index_code text not null,
  -- Escalón MENSUAL: siempre día 1. Sin progresión diaria, sin interpolación.
  period_month date not null,
  value numeric(16,6) not null,
  -- 'auto' = traído de la fuente oficial; 'manual' = cargado a mano (override).
  source text not null default 'manual',
  -- Trazabilidad de la fuente automática (id de serie / endpoint).
  source_ref text,
  -- Fecha de publicación oficial del dato (opcional, informativa).
  published_at date,
  note text,
  loaded_by uuid references auth.users(id) on delete set null,
  loaded_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint price_index_values_code_len   check (char_length(index_code) between 2 and 40),
  constraint price_index_values_value_pos  check (value > 0),
  constraint price_index_values_source_chk check (source in ('auto', 'manual')),
  constraint price_index_values_month_day1 check (extract(day from period_month) = 1),
  constraint price_index_values_uq unique (organization_id, index_code, period_month, source)
);

comment on table price_index_values is
  'Serie mensual de índices de actualización de la referencia congelada de Compras B (T1). Una fila por (org, código, mes, origen); auto y manual conviven para el mismo mes. El coeficiente = valor(mes aplicado) / valor(mes base) se calcula en lib/priceIndex — NO se almacena. Distinto de org_price_aging_settings.projection_coefficient (que envejece precios del catálogo ANTES del congelado).';
comment on column price_index_values.period_month is
  'Mes del dato, siempre día 1 (escalón mensual, sin progresión diaria ni extrapolación).';
comment on column price_index_values.source is
  'auto = traído de la fuente oficial; manual = override cargado a mano. Conviven para el mismo mes; el modo activo de la solicitud decide cuál gobierna.';

create index if not exists idx_price_index_values_lookup
  on price_index_values(organization_id, index_code, period_month desc);

alter table price_index_values enable row level security;

drop policy if exists price_index_values_member_all on price_index_values;
create policy price_index_values_member_all on price_index_values
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

grant select, insert, update, delete on price_index_values to authenticated, service_role;

drop trigger if exists trg_price_index_values_updated_at on price_index_values;
create trigger trg_price_index_values_updated_at
  before update on price_index_values
  for each row execute function set_updated_at();

-- --------------------------------------------------------------------------
-- 2. Mes base + código + modo en la SOLICITUD.
--    · base_index_month — mes de congelamiento de la cotización al ENVIARLA al
--      cliente (transición enviada_cliente, donde también se congela
--      usd_rate_at_send). Si hubo actualización de cotización, es el mes del
--      ÚLTIMO envío congelado.
--    · base_index_month_source — 'cotizacion' (derivado del envío) o 'manual'
--      (editado explícitamente en la tarjeta de índice).
--    · index_code / index_mode — qué código gobierna esta solicitud y con qué
--      origen (auto/manual) se lee la serie.
-- --------------------------------------------------------------------------
alter table purchase_cases
  add column if not exists base_index_month date,
  add column if not exists base_index_month_source text,
  add column if not exists index_code text,
  add column if not exists index_mode text;

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'purchase_cases_base_month_day1'
  ) then
    alter table purchase_cases add constraint purchase_cases_base_month_day1
      check (base_index_month is null or extract(day from base_index_month) = 1);
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'purchase_cases_base_month_source_chk'
  ) then
    alter table purchase_cases add constraint purchase_cases_base_month_source_chk
      check (base_index_month_source is null or base_index_month_source in ('cotizacion', 'manual'));
  end if;
  if not exists (
    select 1 from pg_constraint where conname = 'purchase_cases_index_mode_chk'
  ) then
    alter table purchase_cases add constraint purchase_cases_index_mode_chk
      check (index_mode is null or index_mode in ('auto', 'manual'));
  end if;
end
$$;

comment on column purchase_cases.base_index_month is
  'Mes base de la indexación: mes del ÚLTIMO envío congelado de la cotización al cliente (budget_revisions.emitted_at). NULL = sin mes base ⇒ sin indexación (coeficiente 1,00); nunca se adivina.';
comment on column purchase_cases.index_code is
  'Código de índice que gobierna esta solicitud (ej. CAC_MATERIALES). NULL = default de la app.';
comment on column purchase_cases.index_mode is
  'Origen activo de la serie para esta solicitud: auto | manual. NULL = default de la app (manual).';

-- Backfill NO destructivo del mes base de las solicitudes existentes.
-- Sólo escribe donde está NULL; no toca ninguna referencia congelada.
update purchase_cases pc
set base_index_month = date_trunc('month', br.emitted_at)::date,
    base_index_month_source = 'cotizacion'
from budget_revisions br
where br.id = pc.revision_id
  and pc.base_index_month is null
  and br.emitted_at is not null;

-- --------------------------------------------------------------------------
-- 3. Realtime — la tabla nueva nace publicada (MP §11 / CRITERIO §8).
-- --------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public' and tablename = 'price_index_values'
  ) then
    alter publication supabase_realtime add table public.price_index_values;
  end if;
end
$$;

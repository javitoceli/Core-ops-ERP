-- ==========================================================================
-- 076 — Pulido mayor de Compras B: tramos durmientes, mes aplicado elegible
--        y asignación por compuesto en la bolsa.
--
-- 1) TRAMO DURMIENTE (cantidad 0). Bajar a cero la cantidad asignada de un
--    ítem ya NO destruye los proveedores y precios cargados: el tramo queda
--    con qty 0 (durmiente) reteniendo sus cotizaciones marcadas como
--    heredadas sin validar. Se relaja el check de cantidad total (> 0 → >= 0).
--    Un tramo durmiente no participa del paquete ni del envío a aprobación.
--
-- 2) MES APLICADO de la indexación, por solicitud. La tarjeta de índice CAC
--    permite elegir el mes aplicado (antes era siempre el mes corriente); se
--    persiste para que el coeficiente vivo y el sellado usen el MISMO mes.
--    NULL = mes corriente (comportamiento previo).
--
-- 3) ASIGNACIÓN POR COMPUESTO en la bolsa. En «1. Solicitud» los compuestos
--    llegan armados como una sola línea y la cantidad se asigna sobre el
--    compuesto entero; al pasar a «2. Carga de precios» se explotan y se
--    fusionan por producto. Para que ese reparto sea EXACTO (y reversible) se
--    registra qué parte de la cantidad de cada tramo proviene de cada
--    compuesto: purchase_case_segment_composite_shares. El resto del tramo es
--    cantidad "suelta" (directa). La clave del compuesto es el catalog_item
--    del compuesto (o su designación para compuestos sin ítem de catálogo).
--
-- Naturaleza: ADITIVA (+ swap de un check por su versión relajada).
-- Reversa (si hiciera falta):
--   alter table purchase_case_line_segments drop constraint pcls_qty_total_pos,
--     add constraint pcls_qty_total_pos check (qty_stock + qty_buy > 0);
--   alter table purchase_cases drop column applied_index_month;
--   drop table purchase_case_segment_composite_shares;
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Tramos durmientes: cantidad total >= 0.
-- --------------------------------------------------------------------------
alter table purchase_case_line_segments
  drop constraint if exists pcls_qty_total_pos;
alter table purchase_case_line_segments
  add constraint pcls_qty_total_pos check (qty_stock + qty_buy >= 0);

comment on constraint pcls_qty_total_pos on purchase_case_line_segments is
  'Cantidad total del tramo >= 0. Un tramo con cantidad 0 es DURMIENTE: retiene las cotizaciones cargadas (marcadas heredadas) para no perder trabajo al editar la cantidad; no participa del paquete ni del envío.';

-- --------------------------------------------------------------------------
-- 2. Mes aplicado de la indexación, por solicitud.
-- --------------------------------------------------------------------------
alter table purchase_cases
  add column if not exists applied_index_month date;

comment on column purchase_cases.applied_index_month is
  'Mes APLICADO elegido en la tarjeta de índice (escalón mensual, día 1). NULL = mes corriente. Gobierna el coeficiente vivo y el que se sella al enviar a aprobación.';

-- --------------------------------------------------------------------------
-- 3. Reparto por compuesto de la cantidad de un tramo.
-- --------------------------------------------------------------------------
create table if not exists purchase_case_segment_composite_shares (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  segment_id uuid not null references purchase_case_line_segments(id) on delete cascade,
  -- Clave estable del compuesto dentro del caso: catalog_item_id del compuesto
  -- o, si no tiene, su designación (mismo criterio que los origins).
  composite_key text not null,
  composite_catalog_item_id uuid references catalog_items(id) on delete set null,
  composite_designation text,
  qty numeric(14,4) not null,
  created_at timestamptz not null default now(),
  constraint pcscs_qty_pos check (qty >= 0)
);

comment on table purchase_case_segment_composite_shares is
  'Parte de la cantidad de un TRAMO que proviene de la asignación de un COMPUESTO armado en la bolsa (paso 1). El resto del tramo es cantidad suelta (directa). Exacto y derivable: asignación del compuesto = share / cantidad-por-unidad; lo comprometido del compuesto = shares de tramos sellados.';

-- Único COMPLETO (sin WHERE): árbitro válido de ON CONFLICT vía PostgREST
-- (regla dura incorporada en la mig 074 — un índice parcial rompe el upsert).
create unique index if not exists pcscs_segment_composite_uq
  on purchase_case_segment_composite_shares (segment_id, composite_key);
create index if not exists idx_pcscs_case on purchase_case_segment_composite_shares (case_id);

alter table purchase_case_segment_composite_shares enable row level security;

drop policy if exists pcscs_member_all on purchase_case_segment_composite_shares;
create policy pcscs_member_all on purchase_case_segment_composite_shares
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

grant select, insert, update, delete on purchase_case_segment_composite_shares to authenticated, service_role;

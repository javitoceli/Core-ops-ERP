-- ==========================================================================
-- 077 — Pulido final Compras B (pasos 1-3): categoría del compuesto en la
--        bolsa + enlace de consulta del índice editable por organización.
--
-- 1) CATEGORÍA DEL COMPUESTO (B.3). Los compuestos armados dejan de vivir en
--    una sección aparte de la bolsa: cada uno aparece DENTRO de la categoría
--    en la que fue computado en Oficina Técnica. Esa categoría es la del
--    budget_item raíz (subcategory_key → catalog_categories) y se congela en
--    purchase_case_line_origins.composite_category_name (snapshot declarado,
--    mismo criterio que composite_designation). Backfill desde budget_items
--    para los casos ya congelados.
--
-- 2) ENLACE DE CONSULTA DEL ÍNDICE (D.6). La tarjeta de índice CAC ofrece un
--    botón que abre la fuente de consulta en pestaña nueva. La URL es editable
--    desde la propia interfaz y se guarda POR ORGANIZACIÓN (si la fuente
--    cambia no hace falta tocar código). Sin fila ⇒ la app usa la URL default
--    (https://www.cifrasonline.com.ar/indice-cac/), definida en código.
--
-- Naturaleza: ADITIVA (columna nueva + tabla nueva; backfill sólo completa
-- NULL). Reversa (si hiciera falta):
--   alter table purchase_case_line_origins drop column composite_category_name;
--   drop table org_index_settings;
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. Categoría del compuesto en los orígenes de la planilla congelada.
-- --------------------------------------------------------------------------
alter table purchase_case_line_origins
  add column if not exists composite_category_name text;

comment on column purchase_case_line_origins.composite_category_name is
  'Categoría (nombre congelado) en la que el COMPUESTO fue computado en Oficina Técnica (budget_items.subcategory_key → catalog_categories.name al congelar). Sólo filas origin_kind=component. La bolsa (paso 1) agrupa el compuesto armado dentro de esta categoría.';

-- Backfill de casos ya congelados: la categoría vive en el budget_item raíz.
update purchase_case_line_origins o
set composite_category_name = cc.name
from budget_items bi, catalog_categories cc
where o.origin_kind = 'component'
  and o.composite_category_name is null
  and bi.id = o.budget_item_id
  and cc.id::text = bi.subcategory_key
  and cc.organization_id = o.organization_id;

-- --------------------------------------------------------------------------
-- 2. Enlace de consulta del índice, por organización.
-- --------------------------------------------------------------------------
create table if not exists org_index_settings (
  organization_id uuid primary key references organizations(id) on delete cascade,
  consult_url text,
  updated_at timestamptz not null default now()
);

comment on table org_index_settings is
  'Ajustes de la fuente de consulta del índice de actualización por org. consult_url = URL que abre el botón de consulta de la tarjeta de índice (editable desde la UI); NULL o sin fila ⇒ default en código (cifrasonline.com.ar/indice-cac).';

alter table org_index_settings enable row level security;

drop policy if exists org_index_settings_rw on org_index_settings;
create policy org_index_settings_rw on org_index_settings
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

grant select, insert, update, delete on org_index_settings to authenticated, service_role;

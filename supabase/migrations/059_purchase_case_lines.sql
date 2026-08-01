-- ==========================================================================
-- 059_purchase_case_lines.sql
-- Compras B — PLANILLA DE COMPRAS CONGELADA por caso (Tanda 1 del cierre).
--
-- Problema que resuelve:
--   Compras B trabajaba directo sobre budget_items VIVOS (cascadas 039/040/041
--   les siguen actualizando el precio) y con la "agrupación conservadora V1.3"
--   (siblings replicados). El diseño funcional aprobado exige lo contrario:
--   los precios que llegan desde la cotización aceptada son DATOS DE REFERENCIA
--   (el "cotizado"), congelados, y los ítems compuestos se EXPLOTAN
--   recursivamente a componentes simples consolidados por identidad con los
--   ítems sueltos (un renglón por identidad, cantidad total, trazabilidad de
--   qué compuesto originó cada parte).
--
-- Modelo:
--   1) purchase_case_lines        — planilla congelada: una fila por identidad
--        consolidada (multiplicadores nivel×tipología ya aplicados), con precio
--        de referencia + madurez REAL al momento de crear el caso (snapshot
--        declarado, MASTER_PLAN §8: no se actualiza en vivo por diseño).
--   2) purchase_case_line_origins — trazabilidad: qué budget_item (directo) o
--        qué compuesto (explosión) aportó cuánta cantidad a cada línea, y con
--        qué precio de referencia contribuyó (para totales exactos por
--        compuesto en la "vista por compuesto").
--   3) line_id (aditivo, nullable) en purchase_quote_options /
--        purchase_item_selections / purchase_approved_items: las opciones,
--        selecciones y aprobados pasan a colgar de la línea consolidada.
--        budget_item_id queda nullable (las filas nuevas no lo usan; las
--        legacy lo conservan). La replicación por siblings muere.
--
-- La explosión/consolidación la ejecuta la app (caseFreeze.ts) al crear el
-- caso; esta migración sólo agrega el esquema.
--
-- Naturaleza: ADITIVA (2 tablas nuevas + columnas nullable + índices únicos
-- nuevos; el único ALTER sobre columnas existentes es DROP NOT NULL, que no
-- rompe datos ni constraints previos — los unique viejos sobre budget_item_id
-- admiten NULLs múltiples). REVERSIBLE:
--   alter table purchase_quote_options   alter column budget_item_id set not null;  -- (si no hay filas nuevas)
--   alter table purchase_item_selections alter column budget_item_id set not null;
--   drop index if exists pqo_case_line_slot_uq;
--   drop index if exists pis_case_line_uq;
--   alter table purchase_quote_options   drop column if exists line_id;
--   alter table purchase_item_selections drop column if exists line_id;
--   alter table purchase_approved_items  drop column if exists line_id;
--   drop table if exists purchase_case_line_origins;
--   drop table if exists purchase_case_lines;
-- ==========================================================================

-- ── 1. purchase_case_lines ─────────────────────────────────────────────────

create table if not exists purchase_case_lines (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,

  catalog_item_id uuid references catalog_items(id) on delete set null,
  designation text not null,
  family_code text,
  category_id uuid,                 -- catalog_categories.id (agrupación/filtros)
  category_name text,               -- snapshot de display
  unit_symbol text,
  brand text,                       -- marca de la identidad (null = cualquiera)

  -- Cantidad consolidada TOTAL (multiplicadores nivel×tipología aplicados).
  qty_total numeric(18,4) not null,

  -- Referencia congelada ("cotizado"): null = SIN PRECIO (no aporta al total;
  -- la brecha debe ser visible). Madurez REAL al momento del congelado, con
  -- las etiquetas canónicas de lib/priceMaturity.
  ref_unit_price_ars numeric(18,2),
  ref_maturity text not null default 'sin_precio'
    check (ref_maturity in ('oficial','proyectado','manual_ot','desactualizado','sugerido','sin_precio')),
  ref_supplier_name text,
  ref_currency text check (ref_currency in ('ARS','USD')),
  ref_unit_price_usd numeric(18,4),  -- neto USD por unidad base (si la ref era USD)
  ref_usd_rate numeric(12,4),        -- tasa usada al congelar
  ref_price_date date,

  is_component boolean not null default false,  -- ¿alguna parte vino de explosión?
  display_order integer not null default 0,
  notes text,

  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index if not exists pcl_case_idx on purchase_case_lines(case_id);
create index if not exists pcl_org_idx  on purchase_case_lines(organization_id);

create trigger trg_pcl_updated_at
  before update on purchase_case_lines
  for each row execute function set_updated_at();

alter table purchase_case_lines enable row level security;

create policy pcl_member_all on purchase_case_lines
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 2. purchase_case_line_origins ──────────────────────────────────────────

create table if not exists purchase_case_line_origins (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  line_id uuid not null references purchase_case_lines(id) on delete cascade,

  budget_item_id uuid references budget_items(id) on delete set null,
  origin_kind text not null check (origin_kind in ('direct','component')),

  -- Sólo para origin_kind='component': el compuesto RAÍZ (nivel budget_item)
  -- que originó esta contribución, cuántas unidades del compuesto hay y cuánto
  -- componente lleva cada unidad (qty = composite_qty × per_unit_qty).
  composite_catalog_item_id uuid references catalog_items(id) on delete set null,
  composite_designation text,
  composite_qty numeric(18,4),
  per_unit_qty numeric(18,6),

  qty numeric(18,4) not null,
  ref_unit_price_ars numeric(18,2),  -- precio con el que contribuyó (totales exactos por compuesto)

  created_at timestamptz not null default now()
);

create index if not exists pclo_line_idx on purchase_case_line_origins(line_id);
create index if not exists pclo_case_idx on purchase_case_line_origins(case_id);

alter table purchase_case_line_origins enable row level security;

create policy pclo_member_all on purchase_case_line_origins
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── 3. Re-key aditivo de opciones / selecciones / aprobados ────────────────

alter table purchase_quote_options
  add column if not exists line_id uuid references purchase_case_lines(id) on delete cascade;
alter table purchase_quote_options
  alter column budget_item_id drop not null;
create unique index if not exists pqo_case_line_slot_uq
  on purchase_quote_options(case_id, line_id, slot);
create index if not exists pqo_line_idx on purchase_quote_options(line_id);

alter table purchase_item_selections
  add column if not exists line_id uuid references purchase_case_lines(id) on delete cascade;
alter table purchase_item_selections
  alter column budget_item_id drop not null;
create unique index if not exists pis_case_line_uq
  on purchase_item_selections(case_id, line_id);
create index if not exists pis_line_idx on purchase_item_selections(line_id);

alter table purchase_approved_items
  add column if not exists line_id uuid references purchase_case_lines(id) on delete set null;
create index if not exists pai_line_idx on purchase_approved_items(line_id);

comment on table purchase_case_lines is
  'Planilla de compras CONGELADA por caso (snapshot declarado §8): identidades consolidadas con compuestos explotados, referencia cotizada y madurez real al crear el caso.';
comment on table purchase_case_line_origins is
  'Trazabilidad de cada línea consolidada: qué budget_item directo o qué compuesto (explosión) aportó cuánta cantidad y con qué referencia.';

-- ==========================================================================
-- FIN 059_purchase_case_lines.sql
-- ==========================================================================

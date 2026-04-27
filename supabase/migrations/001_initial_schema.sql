-- ==========================================================================
-- 001_initial_schema.sql
-- IEC Obras & Servicios — Esquema inicial MVP 01
--
-- Modelo: Organization → Project → BudgetRevision → Level → Typology → Item
--   · projects:          contenedor de obra/cotización.
--   · budget_revisions:  cada versión/revisión del presupuesto del proyecto.
-- Catálogo agnóstico al rubro: Categoría → Subcategoría → Familia → Item.
-- Plantillas de carga (load_templates) precargan subcategorías por rubro.
-- Snapshots de precio congelados al cerrar revisión.
-- Bloqueo en DB de UPDATE/DELETE sobre cómputo cuando la revisión está cerrada.
-- RLS: lectura por miembro de organización; escritura de tablas de
-- configuración del catálogo y plantillas restringida a rol 'admin'.
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 0. EXTENSIONES
-- --------------------------------------------------------------------------
create extension if not exists "pgcrypto";

-- --------------------------------------------------------------------------
-- 1. ENUMS
-- --------------------------------------------------------------------------
create type user_role as enum ('admin', 'oficina_tecnica', 'compras', 'gerencia');

create type project_status as enum ('activo', 'pausado', 'finalizado', 'cancelado');

create type cost_type as enum ('material', 'labor', 'service', 'equipment', 'subcontract');

create type catalog_item_status as enum ('activo', 'inactivo', 'sin_precio', 'varios');

create type revision_status as enum (
  'borrador',
  'en_revision_tecnica',
  'en_revision_gerencial',
  'aprobado',
  'emitido',
  'aceptado',
  'rechazado',
  'recotizado',
  'anulado'
);

create type price_mode as enum ('auto', 'forzado');

create type minor_rule_scope as enum ('global', 'subcategoria');

create type pending_reason as enum ('sin_precio', 'precio_cero', 'varios', 'precio_vencido');

-- --------------------------------------------------------------------------
-- 2. UTILIDADES
-- --------------------------------------------------------------------------
create or replace function set_updated_at()
returns trigger language plpgsql as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

-- ==========================================================================
-- 3. IDENTIDAD Y MULTI-TENANT
-- ==========================================================================

create table organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null,
  slug text unique,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_organizations_updated_at
  before update on organizations
  for each row execute function set_updated_at();

-- profiles: extiende auth.users (Supabase). 1:1 con id.
create table profiles (
  id uuid primary key references auth.users(id) on delete cascade,
  full_name text,
  email text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create trigger trg_profiles_updated_at
  before update on profiles
  for each row execute function set_updated_at();

-- organization_members: membresía + rol por organización.
-- El rol se evalúa en RLS futuras; por ahora solo se lee.
create table organization_members (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  user_id uuid not null references auth.users(id) on delete cascade,
  role user_role not null,
  created_at timestamptz not null default now(),
  unique (organization_id, user_id)
);

create index idx_org_members_org on organization_members(organization_id);
create index idx_org_members_user on organization_members(user_id);

-- ==========================================================================
-- 4. CATÁLOGO (agnóstico al rubro, configurable por admin)
-- ==========================================================================

-- Categorías (ej: "Materiales", "Mano de Obra"). No hardcodeadas en código.
create table catalog_categories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  display_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create index idx_cat_categories_org on catalog_categories(organization_id);

create trigger trg_cat_categories_updated_at
  before update on catalog_categories
  for each row execute function set_updated_at();

-- Subcategorías. Configurables por admin; "fijas" para el usuario operativo
-- (Oficina Técnica no las modifica desde la UI de cómputo).
create table catalog_subcategories (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  category_id uuid not null references catalog_categories(id) on delete restrict,
  name text not null,
  display_order integer not null default 0,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (category_id, name)
);

create index idx_cat_subcat_org on catalog_subcategories(organization_id);
create index idx_cat_subcat_cat on catalog_subcategories(category_id);

create trigger trg_cat_subcat_updated_at
  before update on catalog_subcategories
  for each row execute function set_updated_at();

-- Familias / códigos. Agrupan ítems del catálogo (ej: "Bandeja portacables").
create table catalog_families (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  code text not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, code)
);

create index idx_cat_families_org on catalog_families(organization_id);

create trigger trg_cat_families_updated_at
  before update on catalog_families
  for each row execute function set_updated_at();

-- Vinculación subcategoría ↔ familia. Controla el selector en cascada:
-- al elegir subcategoría, solo aparecen las familias vinculadas activas.
create table catalog_subcategory_families (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  subcategory_id uuid not null references catalog_subcategories(id) on delete cascade,
  family_id uuid not null references catalog_families(id) on delete cascade,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (subcategory_id, family_id)
);

create index idx_cat_subcat_fam_sub on catalog_subcategory_families(subcategory_id);
create index idx_cat_subcat_fam_fam on catalog_subcategory_families(family_id);

-- Unidades de medida. Configurables; ningún campo asume rubro eléctrico.
create table catalog_units (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  symbol text not null,
  name text not null,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  unique (organization_id, symbol)
);

create index idx_cat_units_org on catalog_units(organization_id);

-- Ítems del catálogo. cost_type='labor' representa mano de obra;
-- el dominio no separa mano de obra en otra tabla.
create table catalog_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  internal_code text,
  category_id uuid not null references catalog_categories(id) on delete restrict,
  subcategory_id uuid not null references catalog_subcategories(id) on delete restrict,
  family_id uuid references catalog_families(id) on delete set null,
  designation text not null,
  unit_id uuid references catalog_units(id) on delete restrict,
  cost_type cost_type not null,
  status catalog_item_status not null default 'sin_precio',
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, internal_code)
);

create index idx_cat_items_org on catalog_items(organization_id);
create index idx_cat_items_cat on catalog_items(category_id);
create index idx_cat_items_sub on catalog_items(subcategory_id);
create index idx_cat_items_fam on catalog_items(family_id);
create index idx_cat_items_cost_type on catalog_items(cost_type);
create index idx_cat_items_status on catalog_items(status);

create trigger trg_cat_items_updated_at
  before update on catalog_items
  for each row execute function set_updated_at();

-- ==========================================================================
-- 5. PROVEEDORES Y PRECIOS
-- ==========================================================================

create table suppliers (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  contact text,
  notes text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create index idx_suppliers_org on suppliers(organization_id);

create trigger trg_suppliers_updated_at
  before update on suppliers
  for each row execute function set_updated_at();

-- Precios por proveedor. Hasta 3 opciones activas por ítem (regla aplicada
-- en capa de aplicación; el schema no la fuerza para no perder flexibilidad).
-- net_price es columna calculada y se usa para elegir el menor precio.
create table supplier_prices (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  catalog_item_id uuid not null references catalog_items(id) on delete cascade,
  supplier_id uuid references suppliers(id) on delete set null,
  brand text,
  unit_price numeric(14,4) not null check (unit_price >= 0),
  discount_pct numeric(6,3) not null default 0 check (discount_pct >= 0 and discount_pct <= 100),
  net_price numeric(14,4) generated always as (unit_price * (1 - discount_pct/100)) stored,
  currency text not null default 'ARS',
  price_date date not null default current_date,
  is_min_price boolean not null default false,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_sup_prices_org on supplier_prices(organization_id);
create index idx_sup_prices_item on supplier_prices(catalog_item_id);
create index idx_sup_prices_sup on supplier_prices(supplier_id);
create index idx_sup_prices_active on supplier_prices(catalog_item_id, active);
create index idx_sup_prices_min on supplier_prices(catalog_item_id) where is_min_price = true;

create trigger trg_sup_prices_updated_at
  before update on supplier_prices
  for each row execute function set_updated_at();

-- Trigger: recalcula is_min_price para todos los precios activos del ítem
-- cada vez que cambia un precio. Mantiene la flag consistente.
create or replace function refresh_min_price_for_item(p_item_id uuid)
returns void language plpgsql as $$
begin
  update supplier_prices set is_min_price = false
  where catalog_item_id = p_item_id and is_min_price = true;

  update supplier_prices set is_min_price = true
  where id = (
    select id from supplier_prices
    where catalog_item_id = p_item_id and active = true
    order by net_price asc, price_date desc
    limit 1
  );
end;
$$;

create or replace function trg_refresh_min_price()
returns trigger language plpgsql as $$
begin
  if (tg_op = 'DELETE') then
    perform refresh_min_price_for_item(old.catalog_item_id);
    return old;
  else
    perform refresh_min_price_for_item(new.catalog_item_id);
    if (tg_op = 'UPDATE' and old.catalog_item_id <> new.catalog_item_id) then
      perform refresh_min_price_for_item(old.catalog_item_id);
    end if;
    return new;
  end if;
end;
$$;

create trigger trg_sup_prices_minprice
  after insert or update or delete on supplier_prices
  for each row execute function trg_refresh_min_price();

-- ==========================================================================
-- 6. PLANTILLAS DE CARGA (por rubro)
-- ==========================================================================

create table load_templates (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  rubro text,
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (organization_id, name)
);

create index idx_load_templ_org on load_templates(organization_id);

create trigger trg_load_templ_updated_at
  before update on load_templates
  for each row execute function set_updated_at();

create table load_template_subcategories (
  id uuid primary key default gen_random_uuid(),
  template_id uuid not null references load_templates(id) on delete cascade,
  subcategory_id uuid not null references catalog_subcategories(id) on delete cascade,
  display_order integer not null default 0,
  required boolean not null default false,
  unique (template_id, subcategory_id)
);

create index idx_load_templ_subcat_templ on load_template_subcategories(template_id);
create index idx_load_templ_subcat_sub on load_template_subcategories(subcategory_id);

-- ==========================================================================
-- 7. PROYECTOS Y REVISIONES
-- ==========================================================================

create table projects (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  client text,
  description text,
  rubro text, -- 'electricidad', 'gas', 'civil', etc. — solo etiqueta
  status project_status not null default 'activo',
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_projects_org on projects(organization_id);
create index idx_projects_status on projects(status);

create trigger trg_projects_updated_at
  before update on projects
  for each row execute function set_updated_at();

-- budget_revisions: cada versión/revisión del presupuesto del proyecto.
-- 'projects' funciona como contenedor de obra/cotización; budget_revisions
-- guarda la historia inmutable de cada cierre. Ver CHANGELOG_DECISIONS.md.
-- Estados terminales/cerrados (aprobado, emitido, aceptado, rechazado,
-- recotizado, anulado) bloquean UPDATE/DELETE en datos de cómputo
-- (budget_levels/typologies/items y price_snapshots) vía triggers en §14.
-- Los snapshots de precio viven en price_snapshots.
create table budget_revisions (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  project_id uuid not null references projects(id) on delete cascade,
  revision_number integer not null,
  name text,
  status revision_status not null default 'borrador',
  -- Snapshots de reglas financieras al cerrar:
  global_minor_pct numeric(6,3),
  benefit_materials_pct numeric(6,3),
  benefit_general_pct numeric(6,3),
  emitted_at timestamptz,
  closed_at timestamptz,
  closed_by uuid references auth.users(id) on delete set null,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (project_id, revision_number)
);

create index idx_revs_org on budget_revisions(organization_id);
create index idx_revs_project on budget_revisions(project_id);
create index idx_revs_status on budget_revisions(status);

create trigger trg_revs_updated_at
  before update on budget_revisions
  for each row execute function set_updated_at();

-- Niveles ("árbol" en Excel original).
create table budget_levels (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revision_id uuid not null references budget_revisions(id) on delete cascade,
  name text not null,
  description text,
  multiplier numeric(10,4) not null default 1 check (multiplier >= 0),
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_levels_rev on budget_levels(revision_id);

create trigger trg_levels_updated_at
  before update on budget_levels
  for each row execute function set_updated_at();

-- Tipologías ("rama" en Excel original).
-- IMPORTANTE: no existe capa "sector" debajo de tipología (ADR-002).
-- La profundidad se logra creando más niveles o más tipologías.
create table budget_typologies (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  level_id uuid not null references budget_levels(id) on delete cascade,
  name text not null,
  multiplier numeric(10,4) not null default 1 check (multiplier >= 0),
  display_order integer not null default 0,
  template_id uuid references load_templates(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_typols_level on budget_typologies(level_id);

create trigger trg_typols_updated_at
  before update on budget_typologies
  for each row execute function set_updated_at();

-- Ítems estructurales dentro de una tipología.
-- subcategory_id está fijo al ingresar el ítem (define el carril del selector
-- en cascada). catalog_item_id puede ser null si el usuario carga un "varios"
-- con free_description (que luego Compras A debe resolver).
create table budget_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  typology_id uuid not null references budget_typologies(id) on delete cascade,
  subcategory_id uuid not null references catalog_subcategories(id) on delete restrict,
  catalog_item_id uuid references catalog_items(id) on delete restrict,
  free_description text,
  unit_id uuid references catalog_units(id) on delete restrict,
  quantity_base numeric(14,4) not null default 0 check (quantity_base >= 0),
  notes text,
  display_order integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (catalog_item_id is not null or free_description is not null)
);

create index idx_bitems_typol on budget_items(typology_id);
create index idx_bitems_catitem on budget_items(catalog_item_id);
create index idx_bitems_sub on budget_items(subcategory_id);

create trigger trg_bitems_updated_at
  before update on budget_items
  for each row execute function set_updated_at();

-- ==========================================================================
-- 8. REGLAS FINANCIERAS
-- ==========================================================================

-- Beneficios (catálogo de configuraciones reutilizables).
create table financial_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  name text not null,
  benefit_materials_pct numeric(6,3),
  benefit_general_pct numeric(6,3),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_finrules_org on financial_rules(organization_id);

create trigger trg_finrules_updated_at
  before update on financial_rules
  for each row execute function set_updated_at();

-- Materiales menores: regla global o sobrescritura por subcategoría.
-- Resolución: si hay entrada activa con scope='subcategoria' para esa
-- subcategoría, gana la local; si no, gana la global.
create table minor_material_rules (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  scope minor_rule_scope not null,
  subcategory_id uuid references catalog_subcategories(id) on delete cascade,
  percentage numeric(6,3) not null check (percentage >= 0 and percentage <= 100),
  active boolean not null default true,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  check (
    (scope = 'global' and subcategory_id is null) or
    (scope = 'subcategoria' and subcategory_id is not null)
  )
);

create index idx_mmr_org on minor_material_rules(organization_id);
create index idx_mmr_sub on minor_material_rules(subcategory_id);

-- Solo una global activa por organización.
create unique index idx_mmr_one_global_active
  on minor_material_rules(organization_id)
  where scope = 'global' and active = true;

-- Solo una sobrescritura activa por subcategoría.
create unique index idx_mmr_one_sub_active
  on minor_material_rules(subcategory_id)
  where scope = 'subcategoria' and active = true;

create trigger trg_mmr_updated_at
  before update on minor_material_rules
  for each row execute function set_updated_at();

-- ==========================================================================
-- 9. SNAPSHOTS DE PRECIO (inmutables al cerrar revisión)
-- ==========================================================================

-- 1:1 con budget_items por revisión. Al cerrar la revisión, la app
-- pobla esta tabla con la foto exacta de precio/proveedor/marca/regla.
-- La inmutabilidad post-cierre se hace cumplir en capa de aplicación
-- (no agregamos updated_at a propósito).
create table price_snapshots (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revision_id uuid not null references budget_revisions(id) on delete cascade,
  budget_item_id uuid not null references budget_items(id) on delete cascade,
  -- Identidad del ítem congelada
  designation_snapshot text,
  unit_symbol_snapshot text,
  -- Precio congelado
  unit_price numeric(14,4) not null check (unit_price >= 0),
  supplier_name text,
  brand text,
  price_date date,
  price_mode price_mode not null default 'auto',
  forced_reason text,
  forced_by uuid references auth.users(id) on delete set null,
  forced_at timestamptz,
  -- Reglas congeladas
  minor_material_pct numeric(6,3),
  financial_rule_snapshot jsonb,
  -- Cantidades congeladas
  quantity_base numeric(14,4) not null default 0,
  quantity_total numeric(14,4) not null default 0,
  subtotal numeric(16,4) not null default 0,
  created_at timestamptz not null default now(),
  unique (revision_id, budget_item_id),
  check (price_mode = 'auto' or forced_reason is not null)
);

create index idx_psnap_rev on price_snapshots(revision_id);
create index idx_psnap_bitem on price_snapshots(budget_item_id);
create index idx_psnap_org on price_snapshots(organization_id);

-- ==========================================================================
-- 10. BANDEJA DE ÍTEMS PENDIENTES (Compras A — preparación MVP 02)
-- ==========================================================================

create table pending_catalog_items (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  catalog_item_id uuid references catalog_items(id) on delete cascade,
  budget_item_id uuid references budget_items(id) on delete set null,
  reason pending_reason not null,
  resolved boolean not null default false,
  resolved_at timestamptz,
  resolved_by uuid references auth.users(id) on delete set null,
  notes text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index idx_pending_org on pending_catalog_items(organization_id);
create index idx_pending_item on pending_catalog_items(catalog_item_id);
create index idx_pending_bitem on pending_catalog_items(budget_item_id);
create index idx_pending_unresolved on pending_catalog_items(organization_id) where resolved = false;

create trigger trg_pending_updated_at
  before update on pending_catalog_items
  for each row execute function set_updated_at();

-- ==========================================================================
-- 11. RLS — HELPERS
-- ==========================================================================

-- SECURITY DEFINER para evitar recursión cuando estos helpers se invocan
-- dentro de políticas que aplican sobre organization_members.
create or replace function is_org_member(p_org uuid)
returns boolean
language sql stable security definer
set search_path = public
as $$
  select exists (
    select 1 from organization_members
    where organization_id = p_org and user_id = auth.uid()
  );
$$;

create or replace function org_role(p_org uuid)
returns user_role
language sql stable security definer
set search_path = public
as $$
  select role from organization_members
  where organization_id = p_org and user_id = auth.uid()
  limit 1;
$$;

-- ==========================================================================
-- 12. RLS — HABILITACIÓN
-- ==========================================================================

alter table organizations                 enable row level security;
alter table profiles                      enable row level security;
alter table organization_members          enable row level security;
alter table catalog_categories            enable row level security;
alter table catalog_subcategories         enable row level security;
alter table catalog_families              enable row level security;
alter table catalog_subcategory_families  enable row level security;
alter table catalog_units                 enable row level security;
alter table catalog_items                 enable row level security;
alter table suppliers                     enable row level security;
alter table supplier_prices               enable row level security;
alter table load_templates                enable row level security;
alter table load_template_subcategories   enable row level security;
alter table projects                      enable row level security;
alter table budget_revisions              enable row level security;
alter table budget_levels                 enable row level security;
alter table budget_typologies             enable row level security;
alter table budget_items                  enable row level security;
alter table financial_rules               enable row level security;
alter table minor_material_rules          enable row level security;
alter table price_snapshots               enable row level security;
alter table pending_catalog_items         enable row level security;

-- ==========================================================================
-- 13. RLS — POLÍTICAS MÍNIMAS POR MEMBRESÍA
--
-- Regla general MVP: cualquier miembro de la organización puede leer y
-- escribir sus filas. El refinamiento por rol (oficina_tecnica vs compras
-- vs gerencia) se hace en iteraciones siguientes usando org_role().
-- ==========================================================================

-- profiles: cada usuario gestiona su propio perfil.
create policy profiles_self_select on profiles
  for select using (id = auth.uid());
create policy profiles_self_insert on profiles
  for insert with check (id = auth.uid());
create policy profiles_self_update on profiles
  for update using (id = auth.uid()) with check (id = auth.uid());

-- organizations: solo miembros leen.
create policy orgs_member_select on organizations
  for select using (is_org_member(id));

-- organization_members: el usuario ve membresías de orgs en las que está.
-- Modificación queda fuera de RLS (se hará vía panel de admin con SDK admin).
create policy org_members_select on organization_members
  for select using (
    user_id = auth.uid() or is_org_member(organization_id)
  );

-- ----------------------------------------------------------------
-- Tablas de configuración del catálogo y plantillas:
-- lectura por miembro, escritura solo por rol 'admin'.
-- Las dos políticas se combinan con OR; admin puede SELECT (vía
-- xxx_admin_write) y miembro común puede SELECT (vía xxx_member_read),
-- pero solo admin pasa el WITH CHECK para INSERT/UPDATE/DELETE.
-- ----------------------------------------------------------------

-- catalog_categories
create policy cat_categories_member_read on catalog_categories
  for select using (is_org_member(organization_id));
create policy cat_categories_admin_write on catalog_categories
  for all
  using (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- catalog_subcategories
create policy cat_subcat_member_read on catalog_subcategories
  for select using (is_org_member(organization_id));
create policy cat_subcat_admin_write on catalog_subcategories
  for all
  using (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- catalog_families
create policy cat_families_member_read on catalog_families
  for select using (is_org_member(organization_id));
create policy cat_families_admin_write on catalog_families
  for all
  using (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- catalog_subcategory_families
create policy cat_subcat_fam_member_read on catalog_subcategory_families
  for select using (is_org_member(organization_id));
create policy cat_subcat_fam_admin_write on catalog_subcategory_families
  for all
  using (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- catalog_units
create policy cat_units_member_read on catalog_units
  for select using (is_org_member(organization_id));
create policy cat_units_admin_write on catalog_units
  for all
  using (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- ----------------------------------------------------------------
-- Tablas con política MVP por membresía (lectura y escritura por
-- cualquier miembro de la organización). Refinamiento por rol queda
-- para iteración siguiente cuando esté definida la matriz por área.
-- ----------------------------------------------------------------

-- catalog_items
create policy cat_items_all on catalog_items
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- suppliers
create policy suppliers_all on suppliers
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- supplier_prices
create policy sup_prices_all on supplier_prices
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- load_templates: configuración → solo admin escribe.
create policy load_templ_member_read on load_templates
  for select using (is_org_member(organization_id));
create policy load_templ_admin_write on load_templates
  for all
  using (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- load_template_subcategories: hereda org via template; solo admin escribe.
create policy load_templ_sub_member_read on load_template_subcategories
  for select using (
    exists (select 1 from load_templates t
            where t.id = template_id and is_org_member(t.organization_id))
  );
create policy load_templ_sub_admin_write on load_template_subcategories
  for all
  using (
    exists (select 1 from load_templates t
            where t.id = template_id
              and is_org_member(t.organization_id)
              and org_role(t.organization_id) = 'admin')
  )
  with check (
    exists (select 1 from load_templates t
            where t.id = template_id
              and is_org_member(t.organization_id)
              and org_role(t.organization_id) = 'admin')
  );

-- projects
create policy projects_all on projects
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- budget_revisions
create policy revs_all on budget_revisions
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- budget_levels
create policy levels_all on budget_levels
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- budget_typologies
create policy typols_all on budget_typologies
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- budget_items
create policy bitems_all on budget_items
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- financial_rules
create policy finrules_all on financial_rules
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- minor_material_rules
create policy mmr_all on minor_material_rules
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- price_snapshots: lectura libre para miembros. Inserción solo desde la
-- acción de cierre de revisión (capa de aplicación). El delete vía cascade
-- cuando se elimina la revisión está permitido por la política.
create policy psnap_all on price_snapshots
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- pending_catalog_items
create policy pending_all on pending_catalog_items
  for all using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ==========================================================================
-- 14. BLOQUEO DE REVISIONES CERRADAS
--
-- Estados editables:    borrador, en_revision_tecnica, en_revision_gerencial.
-- Estados cerrados:     aprobado, emitido, aceptado, rechazado, recotizado,
--                       anulado.
--
-- Cuando la revisión está en un estado cerrado, los triggers BEFORE UPDATE
-- y BEFORE DELETE bloquean cambios en:
--   · budget_levels       (vía revision_id)
--   · budget_typologies   (vía level_id → revision_id)
--   · budget_items        (vía typology_id → level_id → revision_id)
--   · price_snapshots     (vía revision_id; INSERT permitido durante cierre)
--
-- Nota: financial_rules y minor_material_rules son tablas org-scope sin
-- revision_id. Sus valores ya quedan congelados al cerrar la revisión en
-- budget_revisions.global_minor_pct/benefit_*_pct y en
-- price_snapshots.minor_material_pct/financial_rule_snapshot. Por eso no
-- se aplica el bloqueo a esas dos tablas. Ver CHANGELOG_DECISIONS.md.
--
-- Escape hatch: para operaciones administrativas (ej. eliminar una revisión
-- 'anulado' con sus hijos en cascada), un proceso autorizado puede ejecutar
-- antes, en la misma transacción:
--     set local app.bypass_revision_lock = 'on';
-- ==========================================================================

create or replace function is_revision_locked(p_revision_id uuid)
returns boolean
language sql stable
as $$
  select status in (
    'aprobado'::revision_status,
    'emitido'::revision_status,
    'aceptado'::revision_status,
    'rechazado'::revision_status,
    'recotizado'::revision_status,
    'anulado'::revision_status
  )
  from budget_revisions
  where id = p_revision_id;
$$;

create or replace function enforce_revision_lock()
returns trigger
language plpgsql
as $$
declare
  v_rev_id uuid;
  v_bypass text;
begin
  -- Escape hatch para operaciones administrativas autorizadas
  begin
    v_bypass := current_setting('app.bypass_revision_lock', true);
  exception when others then
    v_bypass := null;
  end;
  if v_bypass = 'on' then
    return coalesce(new, old);
  end if;

  -- Resolver el revision_id afectado según la tabla
  if tg_table_name = 'budget_levels' then
    v_rev_id := coalesce(new.revision_id, old.revision_id);

  elsif tg_table_name = 'budget_typologies' then
    select bl.revision_id into v_rev_id
    from budget_levels bl
    where bl.id = coalesce(new.level_id, old.level_id);

  elsif tg_table_name = 'budget_items' then
    select bl.revision_id into v_rev_id
    from budget_typologies bt
    join budget_levels bl on bl.id = bt.level_id
    where bt.id = coalesce(new.typology_id, old.typology_id);

  elsif tg_table_name = 'price_snapshots' then
    v_rev_id := coalesce(new.revision_id, old.revision_id);

  else
    return coalesce(new, old);
  end if;

  if v_rev_id is null then
    return coalesce(new, old);
  end if;

  if is_revision_locked(v_rev_id) then
    raise exception
      'Revisión % está cerrada: % bloqueado en %',
      v_rev_id, tg_op, tg_table_name
      using errcode = 'check_violation';
  end if;

  return coalesce(new, old);
end;
$$;

-- Triggers BEFORE UPDATE OR DELETE (INSERT permitido en todos)
create trigger trg_levels_revision_lock
  before update or delete on budget_levels
  for each row execute function enforce_revision_lock();

create trigger trg_typols_revision_lock
  before update or delete on budget_typologies
  for each row execute function enforce_revision_lock();

create trigger trg_bitems_revision_lock
  before update or delete on budget_items
  for each row execute function enforce_revision_lock();

create trigger trg_psnap_revision_lock
  before update or delete on price_snapshots
  for each row execute function enforce_revision_lock();

-- ==========================================================================
-- FIN 001_initial_schema.sql
-- ==========================================================================

-- ==========================================================================
-- 032_items_compuestos.sql
-- Core Ops ERP — Ítems Compuestos / Recetas / BOM (prompt 1 backend).
--
-- Introduce el concepto de ítem compuesto en catalog_items mediante una
-- nueva columna `kind` ('simple' | 'composite'), y agrega 3 tablas para
-- modelar recetas, componentes y snapshots:
--
--   · catalog_item_recipes      → variantes alternativas de un compuesto
--                                  (ej: receta Teclastar / Vision / Cambre).
--   · catalog_item_components   → componentes de cada receta (otros items
--                                  del catálogo, cantidad, locks opcionales
--                                  de marca/proveedor).
--   · catalog_recipe_snapshots  → snapshot inmutable de cada receta cuando
--                                  la revisión que la usa pasa a 'enviada'
--                                  (la lógica de disparo se implementa en
--                                  otro prompt; esta tabla queda vacía).
--
-- También: trigger anti-ciclos en componentes, función para computar
-- precio en vivo, y recálculo automático de state ('borrador' / 'pendiente'
-- / 'listo') cuando cambian componentes o precios oficiales.
--
-- Compatibilidad:
--   · Todos los items existentes quedan con kind='simple' (default).
--   · Sin cambios destructivos sobre tablas existentes.
--   · Marcas siguen siendo texto libre en supplier_prices.brand; los locks
--     de marca aquí referencian texto (catalog_item_components.brand_text).
--     Si más adelante se normaliza marcas a tabla, se migra.
--
-- RLS: patrón uniforme del catálogo existente (member_read + admin_write
--      vía is_org_member + org_role='admin'). Recetas y componentes son
--      contenido de catálogo; snapshots también (admin puede corregir
--      excepciones).
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. ALTER catalog_items: kind
-- --------------------------------------------------------------------------
-- Default 'simple' para no romper datos existentes. CHECK garantiza que
-- solo se acepten los dos valores soportados hoy.

alter table catalog_items
  add column if not exists kind text not null default 'simple'
  check (kind in ('simple', 'composite'));

comment on column catalog_items.kind is
  'simple = ítem comercial directo; composite = ensamble armado por recetas (catalog_item_recipes).';

-- --------------------------------------------------------------------------
-- 2. catalog_item_recipes — variantes de un compuesto
-- --------------------------------------------------------------------------
-- Cada compuesto puede tener N recetas alternativas (por fabricante o
-- estrategia comercial). Exactamente una puede ser is_default por compuesto.
-- state controla la madurez: 'borrador' (OT armando) → 'pendiente' (en uso
-- pero con precio parcial / $0) → 'listo' (todos los componentes resueltos).

create table if not exists catalog_item_recipes (
  id                  uuid        primary key default gen_random_uuid(),
  organization_id     uuid        not null references organizations(id) on delete cascade,
  composite_item_id   uuid        not null references catalog_items(id) on delete cascade,
  name                text        not null,
  is_default          boolean     not null default false,
  state               text        not null default 'borrador'
                                  check (state in ('borrador', 'pendiente', 'listo')),
  created_at          timestamptz not null default now(),
  updated_at          timestamptz not null default now()
);

-- Unicidad por nombre dentro del mismo compuesto (case/whitespace insensitive).
create unique index if not exists catalog_item_recipes_composite_name_uidx
  on catalog_item_recipes (composite_item_id, lower(trim(name)));

-- Una sola receta is_default=true por compuesto.
create unique index if not exists catalog_item_recipes_one_default_uidx
  on catalog_item_recipes (composite_item_id)
  where is_default = true;

-- Index para listados por org/compuesto (UI de admin de recetas).
create index if not exists catalog_item_recipes_org_composite_idx
  on catalog_item_recipes (organization_id, composite_item_id);

-- Trigger: validar que composite_item_id referencie un catalog_item con kind='composite'.
create or replace function validate_recipe_composite_kind()
returns trigger language plpgsql as $$
declare
  v_kind text;
begin
  select kind into v_kind
  from catalog_items
  where id = new.composite_item_id;

  if v_kind is null then
    raise exception 'composite_item_id % no existe en catalog_items', new.composite_item_id;
  end if;
  if v_kind <> 'composite' then
    raise exception 'Receta inválida: catalog_items.% tiene kind=% (debe ser composite)',
      new.composite_item_id, v_kind;
  end if;
  return new;
end;
$$;

create trigger trg_validate_recipe_composite_kind
  before insert or update of composite_item_id on catalog_item_recipes
  for each row execute function validate_recipe_composite_kind();

-- Trigger: si es la primera receta del compuesto, is_default=true automático.
-- Solo aplica en INSERT y solo si el caller no lo pidió ya.
create or replace function auto_default_first_recipe()
returns trigger language plpgsql as $$
declare
  v_count int;
begin
  if new.is_default = false then
    select count(*) into v_count
    from catalog_item_recipes
    where composite_item_id = new.composite_item_id;
    if v_count = 0 then
      new.is_default := true;
    end if;
  end if;
  return new;
end;
$$;

create trigger trg_auto_default_first_recipe
  before insert on catalog_item_recipes
  for each row execute function auto_default_first_recipe();

-- updated_at — reutiliza set_updated_at() global (mig 001).
create trigger trg_catalog_item_recipes_updated_at
  before update on catalog_item_recipes
  for each row execute function set_updated_at();

-- --------------------------------------------------------------------------
-- 3. catalog_item_components — componentes de cada receta
-- --------------------------------------------------------------------------
-- Cada componente apunta a otro catalog_item (simple o composite, sin
-- restricción de profundidad). quantity está expresada en la unidad base
-- del component_item_id (catalog_items.unit_id). brand_text / supplier_id
-- son locks opcionales que restringen qué supplier_prices cuentan en el
-- cálculo de precio del compuesto (ver §5).

create table if not exists catalog_item_components (
  id                  uuid        primary key default gen_random_uuid(),
  organization_id     uuid        not null references organizations(id) on delete cascade,
  recipe_id           uuid        not null references catalog_item_recipes(id) on delete cascade,
  component_item_id   uuid        not null references catalog_items(id),
  quantity            numeric(12, 4) not null check (quantity > 0),
  brand_locked        boolean     not null default false,
  brand_text          text,
  supplier_locked     boolean     not null default false,
  supplier_id         uuid        references suppliers(id),
  notes               text,
  display_order       int         not null default 0,
  created_at          timestamptz not null default now(),

  -- Si se lockea marca, brand_text es obligatorio.
  constraint catalog_item_components_brand_lock_chk
    check (not brand_locked or brand_text is not null),

  -- Si se lockea proveedor, supplier_id es obligatorio y brand también debe estar lockeada.
  -- (Lock de proveedor sin lock de marca no tiene sentido operativo:
  -- un mismo proveedor puede vender varias marcas.)
  constraint catalog_item_components_supplier_lock_chk
    check (not supplier_locked or (supplier_id is not null and brand_locked))
);

-- Index para listado ordenado al renderizar componentes de una receta.
create index if not exists catalog_item_components_recipe_display_idx
  on catalog_item_components (recipe_id, display_order);

-- Index crítico para el trigger en supplier_prices que recalcula recetas
-- afectadas cuando cambia un precio: identifica todas las recetas que usan
-- un catalog_item dado vía sus componentes.
create index if not exists catalog_item_components_component_item_idx
  on catalog_item_components (component_item_id);

-- --------------------------------------------------------------------------
-- 4. catalog_recipe_snapshots — snapshot inmutable por revisión
-- --------------------------------------------------------------------------
-- Cuando una revisión pasa a estado 'enviada_cliente' (lógica que vive en
-- el prompt de UI / server actions), se persiste un snapshot de la receta
-- aplicada con su precio resuelto del momento. Esto garantiza que cambios
-- posteriores en supplier_prices o en la receta no alteren históricamente
-- lo que se envió al cliente.
--
-- components_json: array jsonb con la estructura de cada componente
-- resuelto al momento del snapshot (ver components_resolved de
-- compute_recipe_unit_price para contrato exacto).
--
-- Nota: la FK a budget_revisions usa el nombre real de la tabla del
-- proyecto (mig 001). Si se renombra, ajustar acá.

create table if not exists catalog_recipe_snapshots (
  id                  uuid        primary key default gen_random_uuid(),
  organization_id     uuid        not null references organizations(id) on delete cascade,
  recipe_id           uuid        not null references catalog_item_recipes(id),
  revision_id         uuid        not null references budget_revisions(id) on delete cascade,
  components_json     jsonb       not null,
  total_unit_price    numeric(14, 2) not null,
  snapshotted_at      timestamptz not null default now()
);

-- Lookups frecuentes: por revisión (para reconstruir totales históricos)
-- y por receta (para auditoría de cuándo se snapshotteó cada receta).
create index if not exists catalog_recipe_snapshots_revision_idx
  on catalog_recipe_snapshots (revision_id);
create index if not exists catalog_recipe_snapshots_recipe_idx
  on catalog_recipe_snapshots (recipe_id);

-- ==========================================================================
-- FIN 032_items_compuestos.sql (se completará en commits siguientes)
-- ==========================================================================

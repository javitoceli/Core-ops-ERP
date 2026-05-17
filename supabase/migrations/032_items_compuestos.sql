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

-- --------------------------------------------------------------------------
-- 5. compute_recipe_unit_price — cálculo en vivo del precio del compuesto
-- --------------------------------------------------------------------------
-- Resolución de precio por componente (catalog_item_components):
--   · componente simple (catalog_items.kind='simple'):
--       — sin locks               → MIN per-base entre supplier_prices oficiales
--                                    activos con component_item_id.
--       — brand_locked            → MIN per-base oficiales activos con
--                                    component_item_id + brand (case-insensitive).
--       — brand_locked +
--         supplier_locked         → MIN per-base oficiales activos con
--                                    component_item_id + brand + supplier_id.
--   · componente composite        → recursa a la receta is_default de ese
--                                    compuesto. Sin receta default →
--                                    sin_precio. Profundidad máxima 5 (defensa
--                                    adicional al trigger anti-ciclos del §6).
--
-- Per-base ARS = (currency='USD' ? net_price * usd_rate : net_price)
--               / NULLIF(pack_quantity, 0)  (default 1 si pack_quantity null/0).
--
-- components_resolved: array jsonb con un elemento por componente. Contrato
-- consumido por la UI del prompt 2; respetar nombres de campos.
--
-- "Vigente": el proyecto no distingue oficial vigente vs desactualizado hoy.
-- price_state queda como 'oficial' (precio encontrado) o 'sin_precio'.
-- Otros valores (manual, proyectado, sugerido, oficial_desactualizado) se
-- agregarán cuando exista lógica de vencimiento o cuando otras fuentes de
-- precio entren al cómputo de recetas (fuera de alcance de mig 032).

create or replace function _compute_recipe_impl(p_recipe_id uuid, p_depth int)
returns table (
  total numeric,
  components_resolved jsonb,
  missing_count int,
  is_ready boolean
)
language plpgsql stable
as $$
declare
  v_max_depth constant int := 5;
  v_total      numeric := 0;
  v_missing    int     := 0;
  v_components jsonb   := '[]'::jsonb;
  v_comp       record;
  v_default_recipe uuid;
  v_unit_price       numeric;
  v_brand_resolved   text;
  v_supplier_resolved uuid;
  v_supplier_name    text;
  v_source           text;
  v_state            text;
  v_line             numeric;
  v_inner_total      numeric;
  v_inner_ready      boolean;
begin
  -- Defensa adicional al trigger anti-ciclos (§6): si por cualquier motivo
  -- (datos previamente inconsistentes, race) se llega a max_depth, abortar
  -- la rama como sin_precio y loguear.
  if p_depth > v_max_depth then
    raise warning 'compute_recipe_unit_price: max_depth (%) excedida en recipe_id=%, rama tratada como sin_precio',
      v_max_depth, p_recipe_id;
    return query select 0::numeric, '[]'::jsonb, 1, false;
    return;
  end if;

  for v_comp in
    select c.*, ci.kind as item_kind, ci.designation as item_designation
    from catalog_item_components c
    join catalog_items ci on ci.id = c.component_item_id
    where c.recipe_id = p_recipe_id
    order by c.display_order, c.created_at
  loop
    -- reset por iteración
    v_unit_price        := null;
    v_brand_resolved    := null;
    v_supplier_resolved := null;
    v_supplier_name     := null;
    v_source            := null;
    v_state             := 'sin_precio';

    if v_comp.item_kind = 'composite' then
      -- Componente compuesto: resolver vía receta is_default del compuesto.
      -- Los locks (brand/supplier) NO aplican a compuestos — la resolución
      -- es recursiva por receta anidada.
      select id into v_default_recipe
      from catalog_item_recipes
      where composite_item_id = v_comp.component_item_id
        and is_default = true;

      if v_default_recipe is not null then
        select t.total, t.is_ready
          into v_inner_total, v_inner_ready
        from _compute_recipe_impl(v_default_recipe, p_depth + 1) t;
        if coalesce(v_inner_ready, false) then
          v_unit_price := v_inner_total;
          v_source     := 'oficial';
          v_state      := 'oficial';
        end if;
        -- Si la receta anidada no está lista, v_unit_price queda null → missing.
      end if;
      -- Sin receta default → unit_price null → missing.

    else
      -- Componente simple: buscar precio oficial activo con MIN per-base.
      select
        case when sp.currency = 'USD'
             then sp.net_price * coalesce(sp.usd_rate, 1)
             else sp.net_price
        end / coalesce(nullif(sp.pack_quantity, 0), 1) as per_base_ars,
        sp.brand,
        sp.supplier_id,
        s.name
      into
        v_unit_price,
        v_brand_resolved,
        v_supplier_resolved,
        v_supplier_name
      from supplier_prices sp
      left join suppliers s on s.id = sp.supplier_id
      where sp.catalog_item_id = v_comp.component_item_id
        and sp.source = 'oficial'
        and sp.active = true
        and (
          not v_comp.brand_locked
          or lower(trim(coalesce(sp.brand, ''))) = lower(trim(coalesce(v_comp.brand_text, '')))
        )
        and (
          not v_comp.supplier_locked
          or sp.supplier_id = v_comp.supplier_id
        )
      order by
        (case when sp.currency = 'USD'
              then sp.net_price * coalesce(sp.usd_rate, 1)
              else sp.net_price
         end / coalesce(nullif(sp.pack_quantity, 0), 1)) asc,
        sp.price_date desc
      limit 1;

      if v_unit_price is not null then
        v_source := 'oficial';
        v_state  := 'oficial';
      end if;
    end if;

    if v_unit_price is null then
      v_missing := v_missing + 1;
      v_line := 0;
    else
      v_line  := v_comp.quantity * v_unit_price;
      v_total := v_total + v_line;
    end if;

    v_components := v_components || jsonb_build_object(
      'component_id',       v_comp.id,
      'component_item_id',  v_comp.component_item_id,
      'designation',        v_comp.item_designation,
      'quantity',           v_comp.quantity,
      'brand_locked',       v_comp.brand_locked,
      'brand_text',         v_comp.brand_text,
      'brand_resolved',     v_brand_resolved,
      'supplier_locked',    v_comp.supplier_locked,
      'supplier_id',        coalesce(v_supplier_resolved, v_comp.supplier_id),
      'supplier_name',      v_supplier_name,
      'unit_price_ars',     v_unit_price,
      'line_subtotal',      v_line,
      'price_source',       v_source,
      'price_state',        v_state,
      'missing',            v_unit_price is null
    );
  end loop;

  return query select v_total, v_components, v_missing, (v_missing = 0);
end;
$$;

-- Wrapper público: firma estable que consume la UI / RPCs futuras.
create or replace function compute_recipe_unit_price(p_recipe_id uuid)
returns table (
  total numeric,
  components_resolved jsonb,
  missing_count int,
  is_ready boolean
)
language plpgsql stable
as $$
begin
  return query select * from _compute_recipe_impl(p_recipe_id, 0);
end;
$$;

-- --------------------------------------------------------------------------
-- 6. Trigger anti-ciclos en catalog_item_components
-- --------------------------------------------------------------------------
-- Garantía dura contra recetas circulares. Una CTE recursiva expande todos
-- los descendientes (component_item_id por receta) desde el componente que
-- se intenta insertar; si en cualquier nivel aparece el composite_item_id
-- de la receta destino, se rechaza con EXCEPTION.
--
-- Funciona para auto-referencia directa (componente apunta al mismo
-- compuesto de su receta) y para ciclos indirectos vía compuestos
-- anidados de cualquier profundidad. Esta garantía permite que
-- compute_recipe_unit_price recurse sin riesgo (max_depth=5 es defensa
-- secundaria por si datos pre-existentes fueran inconsistentes).

create or replace function check_recipe_not_cyclic()
returns trigger language plpgsql as $$
declare
  v_target_composite uuid;
  v_target_name      text;
  v_component_name   text;
begin
  -- Compuesto al que pertenece la receta destino (lo que NO puede aparecer
  -- en la cadena descendente del nuevo componente).
  select r.composite_item_id, ci.designation
    into v_target_composite, v_target_name
  from catalog_item_recipes r
  left join catalog_items ci on ci.id = r.composite_item_id
  where r.id = new.recipe_id;

  if v_target_composite is null then
    raise exception 'recipe_id % no existe en catalog_item_recipes', new.recipe_id;
  end if;

  -- Caso trivial: el componente apunta directo al compuesto contenedor.
  if new.component_item_id = v_target_composite then
    raise exception 'Ciclo detectado: el compuesto % no puede contenerse a sí mismo directamente',
      coalesce(v_target_name, v_target_composite::text);
  end if;

  -- Caso recursivo: el componente apunta a otro compuesto que (directa o
  -- indirectamente, vía cualquier receta) contiene al compuesto destino.
  if exists (
    with recursive descendants(item_id, depth) as (
      select new.component_item_id, 0
      union
      select c.component_item_id, d.depth + 1
      from descendants d
      join catalog_item_recipes r on r.composite_item_id = d.item_id
      join catalog_item_components c on c.recipe_id = r.id
      where d.depth < 20  -- safety cap muy por encima del max_depth=5 operativo
    )
    select 1 from descendants where item_id = v_target_composite
  ) then
    select designation into v_component_name from catalog_items where id = new.component_item_id;
    raise exception 'Ciclo detectado: % contiene (directa o indirectamente) al compuesto % vía recetas anidadas',
      coalesce(v_component_name, new.component_item_id::text),
      coalesce(v_target_name, v_target_composite::text);
  end if;

  return new;
end;
$$;

create trigger trg_check_recipe_cycles
  before insert or update on catalog_item_components
  for each row execute function check_recipe_not_cyclic();

-- --------------------------------------------------------------------------
-- 7. recompute_recipe_state + triggers de recálculo
-- --------------------------------------------------------------------------
-- recompute_recipe_state ajusta automáticamente el state de la receta
-- según si todos sus componentes tienen precio resuelto:
--   · state='borrador' → no se toca (transición a 'pendiente' es manual desde UI).
--   · state='pendiente' o 'listo':
--       — is_ready=true  → state='listo'.
--       — is_ready=false → state='pendiente'.
--
-- Se invoca desde dos triggers:
--   a) AFTER INSERT/UPDATE/DELETE en catalog_item_components → recompute
--      la receta cuyo componente cambió.
--   b) AFTER INSERT/UPDATE/DELETE en supplier_prices → identifica TODAS
--      las recetas con componentes que usan ese catalog_item_id y recompute
--      cada una. Solo se dispara si cambian campos económicamente relevantes
--      (source/active/net_price/usd_rate/pack_quantity/brand/supplier_id/
--      catalog_item_id).

create or replace function recompute_recipe_state(p_recipe_id uuid)
returns text
language plpgsql
as $$
declare
  v_current_state text;
  v_ready         boolean;
  v_new_state     text;
begin
  select state into v_current_state
  from catalog_item_recipes
  where id = p_recipe_id;

  if v_current_state is null then
    return null;  -- receta no existe
  end if;

  -- Borrador no se ajusta automáticamente: la transición a 'pendiente' es
  -- decisión explícita del usuario (UI). Mientras esté en borrador, el
  -- valor de is_ready no impacta state.
  if v_current_state = 'borrador' then
    return v_current_state;
  end if;

  select is_ready into v_ready
  from compute_recipe_unit_price(p_recipe_id);

  v_new_state := case when coalesce(v_ready, false) then 'listo' else 'pendiente' end;

  if v_new_state <> v_current_state then
    update catalog_item_recipes
       set state = v_new_state
     where id = p_recipe_id;
  end if;

  return v_new_state;
end;
$$;

-- Trigger en catalog_item_components: cualquier cambio toca recompute.
create or replace function trg_recompute_recipe_on_components()
returns trigger language plpgsql as $$
begin
  if tg_op = 'DELETE' then
    perform recompute_recipe_state(old.recipe_id);
    return old;
  else
    perform recompute_recipe_state(new.recipe_id);
    -- Si el UPDATE cambió recipe_id (raro), también recompute el original.
    if tg_op = 'UPDATE' and old.recipe_id is distinct from new.recipe_id then
      perform recompute_recipe_state(old.recipe_id);
    end if;
    return new;
  end if;
end;
$$;

create trigger trg_components_recompute_state
  after insert or update or delete on catalog_item_components
  for each row execute function trg_recompute_recipe_on_components();

-- Trigger en supplier_prices: identifica recetas afectadas y recompute.
-- Filtra UPDATE para evitar trabajo innecesario cuando cambian campos
-- no económicos (notes, validated_at, etc.). El index
-- catalog_item_components_component_item_idx hace eficiente el lookup.
create or replace function trg_recompute_recipes_on_supplier_prices()
returns trigger language plpgsql as $$
declare
  v_recipe_id uuid;
  v_changed   boolean := true;
begin
  if tg_op = 'UPDATE' then
    -- Solo dispara si cambió algo económicamente relevante para recetas.
    v_changed := (
      old.source           is distinct from new.source
      or old.active        is distinct from new.active
      or old.net_price     is distinct from new.net_price
      or old.usd_rate      is distinct from new.usd_rate
      or old.pack_quantity is distinct from new.pack_quantity
      or old.brand         is distinct from new.brand
      or old.supplier_id   is distinct from new.supplier_id
      or old.catalog_item_id is distinct from new.catalog_item_id
    );
    if not v_changed then
      return new;
    end if;
  end if;

  -- Identificar todas las recetas con componentes que usan el catalog_item
  -- afectado. En UPDATE con cambio de catalog_item_id, recompute ambos sets.
  for v_recipe_id in
    select distinct c.recipe_id
    from catalog_item_components c
    where c.component_item_id = coalesce(new.catalog_item_id, old.catalog_item_id)
    union
    select distinct c.recipe_id
    from catalog_item_components c
    where tg_op = 'UPDATE'
      and c.component_item_id = old.catalog_item_id
      and old.catalog_item_id is distinct from new.catalog_item_id
  loop
    perform recompute_recipe_state(v_recipe_id);
  end loop;

  if tg_op = 'DELETE' then return old; else return new; end if;
end;
$$;

create trigger trg_supplier_prices_recompute_recipes
  after insert or update or delete on supplier_prices
  for each row execute function trg_recompute_recipes_on_supplier_prices();

-- --------------------------------------------------------------------------
-- 8. RLS — políticas uniformes (patrón admin-write del catálogo)
-- --------------------------------------------------------------------------
-- Replica el patrón de catalog_categories/subcategories/families/units:
--   · _member_read → todos los miembros de la org pueden SELECT.
--   · _admin_write → solo org_role='admin' puede INSERT/UPDATE/DELETE.
--
-- Nota: catalog_items usa member-rw (patrón distinto del resto del catálogo
-- estructural). Si en operación OT/Compras necesita crear recetas o
-- componentes y resulta bloqueado, considerar relajar estas policies a
-- member-rw siguiendo el precedente de catalog_items.

alter table catalog_item_recipes      enable row level security;
alter table catalog_item_components   enable row level security;
alter table catalog_recipe_snapshots  enable row level security;

-- catalog_item_recipes
create policy catalog_item_recipes_member_read on catalog_item_recipes
  for select using (is_org_member(organization_id));
create policy catalog_item_recipes_admin_write on catalog_item_recipes
  for all
  using       (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check  (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- catalog_item_components
create policy catalog_item_components_member_read on catalog_item_components
  for select using (is_org_member(organization_id));
create policy catalog_item_components_admin_write on catalog_item_components
  for all
  using       (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check  (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- catalog_recipe_snapshots
-- Admin-write permite corregir snapshots erróneos si urgiera (no se bloquea
-- con USING(false)). En operación normal solo se INSERTan desde server
-- actions al transicionar revisión a 'enviada_cliente'.
create policy catalog_recipe_snapshots_member_read on catalog_recipe_snapshots
  for select using (is_org_member(organization_id));
create policy catalog_recipe_snapshots_admin_write on catalog_recipe_snapshots
  for all
  using       (is_org_member(organization_id) and org_role(organization_id) = 'admin')
  with check  (is_org_member(organization_id) and org_role(organization_id) = 'admin');

-- ==========================================================================
-- FIN 032_items_compuestos.sql
-- ==========================================================================

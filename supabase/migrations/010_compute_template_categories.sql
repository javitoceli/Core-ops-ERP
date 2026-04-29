-- Migración 010 — Vincula load_template_subcategories directamente a catalog_categories
--
-- Contexto (ADR-014): Categoría = tarjeta/sección de cómputo.
-- El schema original usaba subcategory_id como granularidad (capa interna, no visible en UI).
-- Ahora category_id es el vínculo directo.
--
-- Cambios:
--   · Agrega category_id (nullable) a load_template_subcategories
--   · Agrega cost_type (material/labor/…) por sección — necesario para split Materiales/MdO
--   · subcategory_id pasa a ser opcional (backward compat)
--   · Unique constraint reemplazado por partial unique indexes
--   · Función create_default_iec_template(p_org_id) para seed inicial

-- 1. Agregar category_id (FK nullable)
alter table load_template_subcategories
  add column if not exists category_id uuid
    references catalog_categories(id) on delete cascade;

-- 2. Agregar cost_type por sección (usa el enum ya existente en el schema)
alter table load_template_subcategories
  add column if not exists cost_type cost_type not null default 'material';

-- 3. Hacer subcategory_id opcional (antes NOT NULL)
--    Primero hay que eliminar el unique constraint que lo incluye.
alter table load_template_subcategories
  drop constraint if exists load_template_subcategories_template_id_subcategory_id_key;

alter table load_template_subcategories
  alter column subcategory_id drop not null;

-- 4. Partial unique indexes (uno por modo: category-first vs subcategory-first)
create unique index if not exists idx_load_templ_categ_uniq
  on load_template_subcategories(template_id, category_id)
  where category_id is not null;

create unique index if not exists idx_load_templ_sub_uniq
  on load_template_subcategories(template_id, subcategory_id)
  where subcategory_id is not null;

create index if not exists idx_load_templ_sub_categ
  on load_template_subcategories(category_id)
  where category_id is not null;

-- ==========================================================================
-- Función semilla: create_default_iec_template(p_org_id uuid)
--
-- Crea las categorías base del rubro eléctrico y la plantilla "IEC Eléctrico
-- Estándar" para la organización indicada.
-- Idempotente: ON CONFLICT DO NOTHING en cada INSERT.
--
-- Invocar después de bootstrap:
--   SELECT create_default_iec_template('<uuid-de-org>');
-- ==========================================================================

create or replace function create_default_iec_template(p_org_id uuid)
returns void language plpgsql security definer as $func$
declare
  v_template_id uuid;
  v_cat_id      uuid;
  v_sub_id      uuid;
  v_names       text[]      := array[
    'Canalización',
    'Cables',
    'Módulos',
    'Cajas de Paso',
    'Artefactos',
    'Tableros y Protecciones',
    'Protección Atmosférica / PAT',
    'Mano de Obra'
  ];
  v_cost_types  cost_type[] := array[
    'material','material','material','material',
    'material','material','material','labor'
  ];
  i int;
begin
  -- Crear plantilla (idempotente)
  insert into load_templates(organization_id, name)
    values (p_org_id, 'IEC Eléctrico Estándar')
    on conflict (organization_id, name) do nothing;

  select id into v_template_id
    from load_templates
   where organization_id = p_org_id
     and name = 'IEC Eléctrico Estándar';

  for i in 1..array_length(v_names, 1) loop
    -- Crear categoría (idempotente)
    insert into catalog_categories(organization_id, name, display_order)
      values (p_org_id, v_names[i], i - 1)
      on conflict (organization_id, name) do nothing;

    select id into v_cat_id
      from catalog_categories
     where organization_id = p_org_id
       and name = v_names[i];

    -- Crear subcategoría interna (required por FK en catalog_items; idempotente)
    insert into catalog_subcategories(organization_id, category_id, name, display_order)
      values (p_org_id, v_cat_id, v_names[i], 0)
      on conflict (category_id, name) do nothing;

    -- Vincular a la plantilla (category-first)
    insert into load_template_subcategories(template_id, category_id, cost_type, display_order)
      values (v_template_id, v_cat_id, v_cost_types[i], i - 1)
      on conflict do nothing;
  end loop;
end;
$func$;

comment on function create_default_iec_template(uuid) is
  'Crea categorías y plantilla "IEC Eléctrico Estándar" para una organización. '
  'Invocar manualmente tras bootstrap_user_setup o desde Configuración.';

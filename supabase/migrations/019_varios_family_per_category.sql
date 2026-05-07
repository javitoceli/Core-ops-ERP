-- ==========================================================================
-- 019_varios_family_per_category.sql
-- Core Ops ERP — Familia "Varios <categoría>" automática por categoría.
--
-- Objetivo:
--   Cada catalog_category tiene una catalog_family especial llamada
--   "Varios <nombre categoría>" usada como canasta de ítems manuales
--   valorizados que conviene reutilizar.
--
-- Cambios:
--   1. catalog_families.kind: enum-like text ('normal' | 'varios').
--   2. catalog_families.category_id: nullable, sólo se usa cuando kind='varios'
--      para garantizar 1 Varios por (organization_id, category_id).
--   3. Partial unique index para enforce 1 Varios por categoría.
--   4. Backfill: para cada categoría existente, crear su familia "Varios <name>"
--      (idempotente; salta si ya existe) y vincularla a la subcategoría interna
--      auto-creada por la app (la primera de cada categoría — patrón vigente).
--
-- Reversible en concepto:
--   - Para revertir: drop index, drop columns, dejar familias creadas como
--     normales (no se pierde data; sólo el flag).
-- ==========================================================================

-- 1. Columnas nuevas
alter table catalog_families
  add column if not exists kind text not null default 'normal'
    check (kind in ('normal', 'varios'));

alter table catalog_families
  add column if not exists category_id uuid
    references catalog_categories(id) on delete cascade;

-- 2. Constraint de coherencia: kind='varios' ⇒ category_id no nulo
alter table catalog_families
  drop constraint if exists catalog_families_varios_requires_category;
alter table catalog_families
  add constraint catalog_families_varios_requires_category
  check (kind = 'normal' or category_id is not null);

-- 3. Unicidad: una sola Varios por (org, categoría)
create unique index if not exists ux_catalog_families_varios_per_category
  on catalog_families(organization_id, category_id)
  where kind = 'varios';

-- 4. Backfill — DO block idempotente.
--    Para cada categoría: encuentra/crea la subcategoría interna (patrón
--    findOrCreateSubcategory) y la familia "Varios <nombre>". Vincula vía
--    catalog_subcategory_families.
do $$
declare
  cat record;
  v_sub_id uuid;
  v_fam_id uuid;
  v_code text;
begin
  for cat in
    select c.id, c.organization_id, c.name
    from catalog_categories c
  loop
    -- Subcategoría interna: la primera (display_order asc), o crearla.
    select id into v_sub_id
    from catalog_subcategories
    where organization_id = cat.organization_id
      and category_id = cat.id
    order by display_order, created_at
    limit 1;

    if v_sub_id is null then
      insert into catalog_subcategories(
        organization_id, category_id, name, display_order
      ) values (
        cat.organization_id, cat.id, cat.name, 0
      )
      returning id into v_sub_id;
    end if;

    -- Si ya existe la Varios para esta categoría, saltar.
    select id into v_fam_id
    from catalog_families
    where organization_id = cat.organization_id
      and category_id = cat.id
      and kind = 'varios'
    limit 1;

    if v_fam_id is null then
      -- Generar code único: VAR-<slug>. Si choca con un code existente
      -- (familia normal con mismo code), agregar sufijo numérico.
      v_code := 'VAR-' || regexp_replace(upper(cat.name), '[^A-Z0-9]+', '-', 'g');
      v_code := trim(both '-' from v_code);
      if v_code = '' then v_code := 'VAR'; end if;

      -- Resolver colisión de code (organization_id, code) unique
      declare
        v_suffix int := 1;
        v_try text := v_code;
      begin
        while exists (
          select 1 from catalog_families
          where organization_id = cat.organization_id and code = v_try
        ) loop
          v_suffix := v_suffix + 1;
          v_try := v_code || '-' || v_suffix;
        end loop;
        v_code := v_try;
      end;

      insert into catalog_families(
        organization_id, code, name, kind, category_id, active
      ) values (
        cat.organization_id, v_code, 'Varios ' || cat.name, 'varios', cat.id, true
      )
      returning id into v_fam_id;
    end if;

    -- Vincular Varios family a la subcategoría interna (idempotente)
    insert into catalog_subcategory_families(
      organization_id, subcategory_id, family_id
    )
    select cat.organization_id, v_sub_id, v_fam_id
    where not exists (
      select 1 from catalog_subcategory_families
      where subcategory_id = v_sub_id and family_id = v_fam_id
    );
  end loop;
end $$;

-- ==========================================================================
-- FIN 019_varios_family_per_category.sql
-- ==========================================================================

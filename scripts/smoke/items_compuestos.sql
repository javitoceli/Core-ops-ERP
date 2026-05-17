-- ==========================================================================
-- Smoke test — Ítems Compuestos / Recetas / BOM (migración 032)
--
-- Cómo correr:
--   psql "$DATABASE_URL" -f scripts/smoke/items_compuestos.sql
--   o copiar/pegar todo en Supabase Studio → SQL Editor → Run.
--
-- Qué hace:
--   1. Crea un compuesto de prueba (designation con prefijo [SMOKE]),
--      una receta default 'Smoke Default' y 3 componentes referenciando
--      items simples reales del catálogo (los primeros 3 que encuentre).
--   2. Test 1: compute_recipe_unit_price devuelve la estructura esperada.
--   3. Test 2: recompute_recipe_state respeta 'borrador' y ajusta al
--      cambiar a 'pendiente'.
--   4. Test 3: trigger anti-ciclos rechaza auto-referencia.
--   5. Test 4: CHECK constraint rechaza brand_locked sin brand_text.
--   6. Test 5: partial unique index rechaza segunda receta is_default.
--   7. Cleanup: borra todo lo creado (CASCADE).
--
-- Idempotente: si falla en cualquier punto, ROLLBACK descarta todo.
--
-- Requisitos del entorno:
--   - La organización debe tener ≥3 catalog_items con kind='simple'.
--   - Los precios no son obligatorios: los componentes pueden quedar
--     'missing' y los tests siguen pasando (solo verifican estructura).
-- ==========================================================================

begin;

create temporary table smoke_ids (
  k text primary key,
  v uuid not null
) on commit drop;

create temporary table smoke_results (
  test_name text primary key,
  ok        boolean not null,
  detail    text
) on commit drop;

-- --------------------------------------------------------------------------
-- SETUP: compuesto + receta + 3 componentes
-- --------------------------------------------------------------------------
do $setup$
declare
  v_org_id        uuid;
  v_composite_id  uuid;
  v_recipe_id     uuid;
  v_simple_a      uuid;
  v_simple_b      uuid;
  v_simple_c      uuid;
  v_cat_id        uuid;
  v_sub_id        uuid;
  v_fam_id        uuid;
  v_unit_id       uuid;
  v_supplier_id   uuid;
  v_brand_for_b   text;
begin
  select id into v_org_id from organizations limit 1;
  if v_org_id is null then
    raise exception 'Smoke: no hay organizaciones (esperaba al menos una)';
  end if;

  -- Tres items simples cualesquiera de la org.
  select id into v_simple_a
  from catalog_items
  where kind = 'simple' and organization_id = v_org_id
  order by created_at asc
  limit 1;

  select id into v_simple_b
  from catalog_items
  where kind = 'simple' and organization_id = v_org_id and id <> v_simple_a
  order by created_at asc
  limit 1;

  select id into v_simple_c
  from catalog_items
  where kind = 'simple' and organization_id = v_org_id and id not in (v_simple_a, v_simple_b)
  order by created_at asc
  limit 1;

  if v_simple_c is null then
    raise exception 'Smoke requiere ≥3 catalog_items simples en la org (encontrados < 3)';
  end if;

  -- Categoría/subcategoría/familia/unidad: tomamos las del primer simple.
  select category_id, subcategory_id, family_id, unit_id
    into v_cat_id, v_sub_id, v_fam_id, v_unit_id
  from catalog_items
  where id = v_simple_a;

  -- Algún supplier existente para el lock supplier_id del componente C.
  select id into v_supplier_id from suppliers where organization_id = v_org_id limit 1;

  -- Crear el compuesto.
  insert into catalog_items (
    organization_id, category_id, subcategory_id, family_id,
    designation, unit_id, cost_type, status, kind
  ) values (
    v_org_id, v_cat_id, v_sub_id, v_fam_id,
    '[SMOKE] Compuesto items compuestos — borrar tras test',
    v_unit_id, 'material', 'activo', 'composite'
  )
  returning id into v_composite_id;

  insert into smoke_ids values ('composite', v_composite_id);
  insert into smoke_ids values ('simple_a',  v_simple_a);
  insert into smoke_ids values ('simple_b',  v_simple_b);
  insert into smoke_ids values ('simple_c',  v_simple_c);

  -- Receta 'Smoke Default' en borrador. El trigger auto_default_first_recipe
  -- la marca is_default=true al ser la primera del compuesto.
  insert into catalog_item_recipes (organization_id, composite_item_id, name, state)
  values (v_org_id, v_composite_id, 'Smoke Default', 'borrador')
  returning id into v_recipe_id;

  insert into smoke_ids values ('recipe', v_recipe_id);

  -- Componente A: sin locks.
  insert into catalog_item_components (
    organization_id, recipe_id, component_item_id, quantity, brand_locked, display_order
  ) values (
    v_org_id, v_recipe_id, v_simple_a, 2.0, false, 0
  );

  -- Componente B: brand_locked. Si hay una marca real en oficial, usar esa;
  -- si no, usar texto arbitrario (resolverá como missing, ok para test).
  select brand into v_brand_for_b
  from supplier_prices
  where catalog_item_id = v_simple_b
    and source = 'oficial' and active = true and brand is not null
  limit 1;

  insert into catalog_item_components (
    organization_id, recipe_id, component_item_id, quantity,
    brand_locked, brand_text, display_order
  ) values (
    v_org_id, v_recipe_id, v_simple_b, 1.5,
    true, coalesce(v_brand_for_b, '[Marca inexistente smoke]'), 1
  );

  -- Componente C: si hay supplier, lockear ambos; sino sin locks.
  if v_supplier_id is not null then
    insert into catalog_item_components (
      organization_id, recipe_id, component_item_id, quantity,
      brand_locked, brand_text, supplier_locked, supplier_id, display_order
    ) values (
      v_org_id, v_recipe_id, v_simple_c, 1.0,
      true, '[Marca smoke C]', true, v_supplier_id, 2
    );
  else
    insert into catalog_item_components (
      organization_id, recipe_id, component_item_id, quantity,
      brand_locked, display_order
    ) values (
      v_org_id, v_recipe_id, v_simple_c, 1.0, false, 2
    );
  end if;

  raise notice 'SETUP OK: composite=%, recipe=%', v_composite_id, v_recipe_id;
end
$setup$;

-- --------------------------------------------------------------------------
-- TEST 1: compute_recipe_unit_price devuelve estructura esperada
-- --------------------------------------------------------------------------
do $t1$
declare
  v_recipe_id  uuid;
  v_total      numeric;
  v_components jsonb;
  v_missing    int;
  v_is_ready   boolean;
begin
  select v into v_recipe_id from smoke_ids where k = 'recipe';

  select total, components_resolved, missing_count, is_ready
    into v_total, v_components, v_missing, v_is_ready
  from compute_recipe_unit_price(v_recipe_id);

  insert into smoke_results values (
    'compute_returns_structure',
    v_components is not null
      and jsonb_typeof(v_components) = 'array'
      and jsonb_array_length(v_components) = 3
      and v_total is not null
      and v_missing is not null
      and v_is_ready is not null,
    format('total=%s, components.length=%s, missing=%s, is_ready=%s',
      v_total, jsonb_array_length(v_components), v_missing, v_is_ready)
  );
end
$t1$;

-- Mostrar resultado verbose (visible en psql / Supabase Studio).
select 'Compute result:' as label,
       total,
       jsonb_pretty(components_resolved) as components,
       missing_count,
       is_ready
from compute_recipe_unit_price((select v from smoke_ids where k = 'recipe'));

-- --------------------------------------------------------------------------
-- TEST 2: recompute_recipe_state respeta 'borrador' y ajusta en otros
-- --------------------------------------------------------------------------
do $t2$
declare
  v_recipe_id        uuid;
  v_state_initial    text;
  v_state_after_borr text;
  v_state_after_pend text;
begin
  select v into v_recipe_id from smoke_ids where k = 'recipe';

  select state into v_state_initial from catalog_item_recipes where id = v_recipe_id;
  perform recompute_recipe_state(v_recipe_id);
  select state into v_state_after_borr from catalog_item_recipes where id = v_recipe_id;

  update catalog_item_recipes set state = 'pendiente' where id = v_recipe_id;
  perform recompute_recipe_state(v_recipe_id);
  select state into v_state_after_pend from catalog_item_recipes where id = v_recipe_id;

  insert into smoke_results values (
    'recompute_borrador_unchanged',
    v_state_initial = 'borrador' and v_state_after_borr = 'borrador',
    format('initial=%s, after_recompute=%s', v_state_initial, v_state_after_borr)
  );
  insert into smoke_results values (
    'recompute_ajusta_pendiente_o_listo',
    v_state_after_pend in ('pendiente', 'listo'),
    format('state_final=%s (depende de si hay precios para los componentes)', v_state_after_pend)
  );
end
$t2$;

-- --------------------------------------------------------------------------
-- TEST 3: trigger anti-ciclos rechaza auto-referencia
-- --------------------------------------------------------------------------
do $t3$
declare
  v_recipe_id    uuid;
  v_composite_id uuid;
  v_org_id       uuid;
  v_caught       boolean := false;
  v_msg          text;
begin
  select v into v_recipe_id from smoke_ids where k = 'recipe';
  select v into v_composite_id from smoke_ids where k = 'composite';
  select organization_id into v_org_id from catalog_item_recipes where id = v_recipe_id;

  begin
    insert into catalog_item_components (
      organization_id, recipe_id, component_item_id, quantity, display_order
    ) values (
      v_org_id, v_recipe_id, v_composite_id, 1.0, 99
    );
  exception when others then
    v_caught := true;
    v_msg    := SQLERRM;
  end;

  insert into smoke_results values (
    'anticiclos_rechaza_autoref',
    v_caught,
    coalesce(v_msg, 'no se lanzó excepción (debería haber fallado)')
  );
end
$t3$;

-- --------------------------------------------------------------------------
-- TEST 4: CHECK rechaza brand_locked=true con brand_text=null
-- --------------------------------------------------------------------------
do $t4$
declare
  v_recipe_id uuid;
  v_simple_c  uuid;
  v_org_id    uuid;
  v_caught    boolean := false;
  v_msg       text;
begin
  select v into v_recipe_id from smoke_ids where k = 'recipe';
  select v into v_simple_c  from smoke_ids where k = 'simple_c';
  select organization_id into v_org_id from catalog_item_recipes where id = v_recipe_id;

  begin
    insert into catalog_item_components (
      organization_id, recipe_id, component_item_id, quantity,
      brand_locked, brand_text, display_order
    ) values (
      v_org_id, v_recipe_id, v_simple_c, 1.0,
      true, null, 100
    );
  exception when others then
    v_caught := true;
    v_msg    := SQLERRM;
  end;

  insert into smoke_results values (
    'check_brand_lock_sin_text',
    v_caught,
    coalesce(v_msg, 'no se lanzó excepción')
  );
end
$t4$;

-- --------------------------------------------------------------------------
-- TEST 5: partial unique rechaza segunda receta is_default=true
-- --------------------------------------------------------------------------
do $t5$
declare
  v_composite_id uuid;
  v_org_id       uuid;
  v_caught       boolean := false;
  v_msg          text;
begin
  select v into v_composite_id from smoke_ids where k = 'composite';
  select organization_id into v_org_id from catalog_items where id = v_composite_id;

  begin
    insert into catalog_item_recipes (
      organization_id, composite_item_id, name, is_default, state
    ) values (
      v_org_id, v_composite_id, 'Smoke Segunda Default', true, 'borrador'
    );
  exception when others then
    v_caught := true;
    v_msg    := SQLERRM;
  end;

  insert into smoke_results values (
    'unique_one_default_per_composite',
    v_caught,
    coalesce(v_msg, 'no se lanzó excepción')
  );
end
$t5$;

-- --------------------------------------------------------------------------
-- RESUMEN
-- --------------------------------------------------------------------------
select test_name,
       case when ok then 'OK' else 'FAIL' end as status,
       detail
from smoke_results
order by test_name;

select format(
  'SMOKE: %s tests, %s OK, %s FAIL',
  count(*),
  count(*) filter (where ok),
  count(*) filter (where not ok)
) as resumen
from smoke_results;

-- --------------------------------------------------------------------------
-- CLEANUP: borrar el compuesto cascadea a recetas, componentes y snapshots.
-- --------------------------------------------------------------------------
delete from catalog_items
where id = (select v from smoke_ids where k = 'composite');

commit;

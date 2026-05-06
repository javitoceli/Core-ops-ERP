-- ==========================================================================
-- scripts/scale_test_seed_10k.sql — Escenario 10 000 ítems para benchmark extremo.
--
-- ⚠ EJECUTAR SÓLO si el escenario 5K (scale_test_seed.sql) ya pasó sin problemas.
--   10 000 ítems en una sola revisión es ~20× el máximo esperado en producción.
--   Puede causar carga notable en la base y lentitud severa en el browser.
--
-- Marcado como [SCALE-TEST-10K] para distinguirlo del escenario 5K.
-- Idempotente: cada corrida crea un proyecto nuevo con timestamp en el nombre.
--
-- ¿Qué crea?
--   · 1 proyecto       [SCALE-TEST-10K] Obra de prueba YYYY-MM-DD HH:MM
--   · 1 revisión       "Sintética inicial"
--   · 10 niveles       (PB, P1..P9)
--   · 5 tipologías     por nivel (T1..T5) → 50 tipologías
--   · hasta 8 secciones de cómputo (5 material, 3 labor) tomando categorías
--     activas del catálogo de la org.
--   · 200 ítems        por tipología → 50 × 200 = 10 000 budget_items.
--     (10 % sin precio para simular ítems pendientes de cotización)
--
-- ⚠ Requisitos:
--   1. Al menos 1 categoría activa en catalog_categories para esa org.
--      Si hay menos de 8, se crean menos secciones y puede haber menos ítems
--      (los que no encuentran sección se descartan por la cláusula WHERE final).
--   2. Reemplazar :ORG_ID al ejecutar (psql --variable, o reemplazo manual).
--
-- Cómo ejecutar (psql):
--   psql "$DATABASE_URL" \
--     -v ORG_ID="'00000000-0000-0000-0000-000000000000'" \
--     -f supabase/scripts/scale_test_seed_10k.sql
--
-- Cómo limpiar (ambas variantes, 5K y 10K):
--   psql "$DATABASE_URL" -c "delete from projects where name like '[SCALE-TEST%';"
--   (FK on-delete-cascade limpia revisiones, niveles, tipologías, secciones e ítems.)
--
-- Ver también: scale_test_seed.sql para el escenario de 5 000 ítems (recomendado primero).
-- ⚠ NO ejecutar en producción salvo para benchmarking explícito.
-- ==========================================================================

begin;

-- 1) Project
with new_project as (
  insert into projects (organization_id, name, client, cotizante, status, operating_area)
  values (
    :ORG_ID,
    '[SCALE-TEST-10K] Obra de prueba ' || to_char(now(), 'YYYY-MM-DD HH24:MI'),
    'Cliente Sintético S.A.',
    'Cotizante Sintético',
    'activo',
    'oficina_tecnica_privada'
  )
  returning id
),
new_rev as (
  insert into budget_revisions (organization_id, project_id, revision_number, name, status)
  select :ORG_ID, np.id, 1, 'Sintética inicial', 'borrador' from new_project np
  returning id, project_id
),
-- 2) Levels (10)
new_levels as (
  insert into budget_levels (organization_id, revision_id, name, multiplier, display_order)
  select :ORG_ID, nr.id,
         case n when 0 then 'PB' else 'P' || n end,
         (1.00 + n * 0.05)::numeric,
         n
  from new_rev nr,
       generate_series(0, 9) as n
  returning id, revision_id, display_order
),
-- 3) Typologies (5 per level → 50)
new_typs as (
  insert into budget_typologies (organization_id, level_id, name, multiplier, display_order)
  select :ORG_ID, nl.id, 'T' || (n + 1), 1.00 + n * 0.02, n
  from new_levels nl,
       generate_series(0, 4) as n
  returning id, level_id
),
-- 4) Compute sections — toma hasta 8 categorías activas de la org
top_cats as (
  select id, row_number() over (order by display_order, id) as rn
  from catalog_categories
  where organization_id = :ORG_ID and active = true
  limit 8
),
new_secs as (
  insert into budget_revision_compute_sections (organization_id, revision_id, catalog_category_id, cost_type, display_order, varios_pct)
  select :ORG_ID, nr.id, tc.id,
         case when tc.rn <= 5 then 'material' else 'labor' end,
         tc.rn::int,
         case when tc.rn <= 5 then 0.15 else 0 end
  from new_rev nr, top_cats tc
  returning id, revision_id, catalog_category_id, cost_type
)
-- 5) Items: 200 por tipología → 10 000 total
insert into budget_items (
  organization_id, typology_id, subcategory_key, free_description,
  family_code, brand, unit_symbol, quantity_base, unit_price, display_order
)
select
  :ORG_ID,
  nt.id,
  ns.catalog_category_id::text,
  '[SCALE-TEST] item ' || i || ' / typ ' || left(nt.id::text, 8),
  'F' || lpad((i % 50)::text, 3, '0'),
  case (i % 4) when 0 then 'Acme' when 1 then 'Globex' when 2 then 'Soylent' else null end,
  case (i % 3) when 0 then 'u' when 1 then 'm' else 'kg' end,
  round((random() * 50 + 1)::numeric, 2),
  -- 10% sin precio para simular ítems pendientes
  case when random() < 0.1 then null
       else round((random() * 50000 + 100)::numeric, 2)
  end,
  i
from new_typs nt
cross join generate_series(1, 200) as i
-- distribuir los 200 ítems entre las 8 secciones de la revisión
left join lateral (
  select s.catalog_category_id
  from new_secs s
  where s.revision_id in (select revision_id from new_typs lim where lim.id = nt.id)
  order by s.cost_type, s.catalog_category_id
  offset (i - 1) % 8
  limit 1
) ns on true
where ns.catalog_category_id is not null;

commit;

-- ==========================================================================
-- Verificación rápida (opcional, ejecutar luego):
-- select p.name, count(bi.*) as total_items
-- from projects p
-- left join budget_revisions br on br.project_id = p.id
-- left join budget_levels     bl on bl.revision_id = br.id
-- left join budget_typologies bt on bt.level_id = bl.id
-- left join budget_items      bi on bi.typology_id = bt.id
-- where p.name like '[SCALE-TEST%'
-- group by p.name
-- order by p.name;
-- Resultado esperado: ~10 000 ítems (puede ser menos si la org tiene < 8 categorías).
-- ==========================================================================

-- ==========================================================================
-- CLEANUP — borra TODOS los proyectos de prueba de ambas variantes (5K y 10K):
--
-- begin;
-- delete from projects where name like '[SCALE-TEST%';
-- commit;
--
-- (FK on-delete-cascade limpia revisiones, niveles, tipologías,
-- secciones de cómputo, ítems y cualquier purchase_case asociado.)
-- ==========================================================================

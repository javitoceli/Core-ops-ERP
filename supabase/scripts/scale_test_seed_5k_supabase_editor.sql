-- ══════════════════════════════════════════════════════════════════════════════
-- scale_test_seed_5k_supabase_editor.sql
-- IEC ERP — Seed de escala ~5 000 ítems para benchmark de Oficina Técnica.
--
-- DISEÑADO PARA: Supabase SQL Editor (Dashboard → SQL Editor → New query).
-- NO requiere psql, DATABASE_URL ni variables de entorno.
--
-- ┌─────────────────────────────────────────────────────────────────────────┐
-- │ CÓMO USARLO                                                             │
-- │                                                                         │
-- │ 1. Abrí Supabase → SQL Editor → New query.                             │
-- │ 2. Pegá este archivo completo.                                          │
-- │ 3. Si tu base tiene UNA sola organización: ejecutá directo (Run).       │
-- │    Si tiene MÁS DE UNA: editá target_org_id en la sección CONFIGURACIÓN │
-- │    (línea ~40) con el UUID de la organización deseada.                  │
-- │ 4. El script termina con un SELECT resumen. Revisá los resultados.      │
-- │ 5. Luego podés navegar al proyecto [SCALE-TEST-5K] en la app.           │
-- └─────────────────────────────────────────────────────────────────────────┘
--
-- QUÉ CREA:
--   · 1 proyecto         [SCALE-TEST-5K] Obra de prueba YYYY-MM-DD HH:MM
--   · 1 revisión         "Sintética inicial" (status = borrador, editable)
--   · 10 niveles         PB, P1…P9
--   · 5 tipologías       por nivel → 50 tipologías totales
--   · hasta 8 secciones  de cómputo (5 material + 3 labor)
--   · ~5 000 ítems       (50 tipologías × 100 ítems; 10% sin precio)
--
-- CATEGORÍAS:
--   · Si la org ya tiene ≥ 8 categorías activas → las usa directamente.
--   · Si tiene menos → crea categorías de prueba "[SCALE-TEST] Categoría NN"
--     solo para completar las 8, sin tocar las reales.
--
-- SEGURIDAD:
--   · Solo hace INSERTs. Nunca borra ni modifica datos existentes.
--   · Todos los objetos creados llevan el prefijo [SCALE-TEST] para distinguirlos.
--   · El script puede correrse varias veces sin romper nada: cada corrida crea
--     un proyecto nuevo con timestamp distinto.
--   · El SQL Editor de Supabase corre como superuser (bypassa RLS).
--
-- LIMPIEZA (ver bloque comentado al final del script).
-- ══════════════════════════════════════════════════════════════════════════════

DO $$
DECLARE
  -- ╔═════════════════════════════════════════════════════════════════════════╗
  -- ║ CONFIGURACIÓN — EDITAR ESTA SECCIÓN SI ES NECESARIO                   ║
  -- ║                                                                         ║
  -- ║  · Una organización  → dejar en NULL (se detecta automáticamente).    ║
  -- ║  · Más de una org    → reemplazar null con el UUID entre comillas:     ║
  -- ║      target_org_id uuid := 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx';    ║
  -- ╚═════════════════════════════════════════════════════════════════════════╝
  target_org_id  uuid := null;

  -- ── Parámetros de volumen (no es necesario cambiarlos) ─────────────────────
  items_per_typ  int  := 100;   -- 50 tipologías × 100 = 5 000 ítems
  cats_needed    int  := 8;     -- secciones de cómputo a generar

  -- ── Variables internas ─────────────────────────────────────────────────────
  v_org_count    int;
  v_cat_count    int;
  v_cats_created int  := 0;
  v_project_id   uuid;
  v_rev_id       uuid;
  v_level_ids    uuid[] := '{}';
  v_typ_ids      uuid[] := '{}';
  v_sec_cat_ids  uuid[];
  v_item_count   int;
  v_sec_count    int  := 0;
  n              int;
  lvl_id         uuid;
  typ_id         uuid;
  cat_id         uuid;
  new_cat_id     uuid;
  cat_name       text;

BEGIN

  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 1 — Resolver organización
  -- ══════════════════════════════════════════════════════════════════════════
  IF target_org_id IS NULL THEN
    SELECT COUNT(*) INTO v_org_count FROM organizations;

    IF v_org_count = 0 THEN
      RAISE EXCEPTION
        'No se encontró ninguna organización en la base de datos. '
        'Verificá que la base esté inicializada.';

    ELSIF v_org_count = 1 THEN
      SELECT id INTO target_org_id FROM organizations LIMIT 1;
      RAISE NOTICE '[1/5] Organización auto-detectada: %', target_org_id;

    ELSE
      RAISE EXCEPTION
        'Hay % organizaciones en la base. '
        'Editá la variable target_org_id al comienzo del script y pegá el UUID de la organización deseada. '
        'Podés consultarlos con: SELECT id, name FROM organizations;',
        v_org_count;
    END IF;
  ELSE
    -- Verificar que el UUID ingresado existe
    IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = target_org_id) THEN
      RAISE EXCEPTION
        'No se encontró una organización con id = %. '
        'Verificá el UUID en target_org_id.',
        target_org_id;
    END IF;
    RAISE NOTICE '[1/5] Usando organización: %', target_org_id;
  END IF;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 2 — Verificar y completar categorías activas
  -- ══════════════════════════════════════════════════════════════════════════
  SELECT COUNT(*) INTO v_cat_count
  FROM catalog_categories
  WHERE organization_id = target_org_id
    AND active = true;

  RAISE NOTICE '[2/5] Categorías activas existentes: %', v_cat_count;

  IF v_cat_count < cats_needed THEN
    RAISE NOTICE '      Faltan %. Creando categorías de prueba [SCALE-TEST]...', (cats_needed - v_cat_count);

    FOR n IN 1..(cats_needed - v_cat_count) LOOP
      cat_name := '[SCALE-TEST] Categoría ' || lpad(n::text, 2, '0');

      -- Si ya existe (por corrida anterior) reutilizarla sin error
      INSERT INTO catalog_categories (organization_id, name, display_order, active)
      VALUES (target_org_id, cat_name, 1000 + n, true)
      ON CONFLICT (organization_id, name) DO NOTHING;

      v_cats_created := v_cats_created + 1;
    END LOOP;

    RAISE NOTICE '      % categoría(s) de prueba creadas/reutilizadas.', v_cats_created;
  END IF;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 3 — Recolectar las 8 categorías para las secciones de cómputo
  --
  -- Prioridad: primero categorías reales (sin prefijo [SCALE-TEST]),
  -- luego las sintéticas, para usar las reales en la mayoría de secciones.
  -- ══════════════════════════════════════════════════════════════════════════
  SELECT ARRAY(
    SELECT id
    FROM catalog_categories
    WHERE organization_id = target_org_id
      AND active = true
    ORDER BY
      CASE WHEN name LIKE '[SCALE-TEST]%' THEN 1 ELSE 0 END,
      display_order,
      id
    LIMIT cats_needed
  ) INTO v_sec_cat_ids;

  IF v_sec_cat_ids IS NULL OR array_length(v_sec_cat_ids, 1) = 0 THEN
    RAISE EXCEPTION
      'No se encontraron categorías activas para la organización %. '
      'Revisá catalog_categories o bajá cats_needed.',
      target_org_id;
  END IF;

  RAISE NOTICE '      Usando % categoría(s) como secciones de cómputo.', array_length(v_sec_cat_ids, 1);


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 4 — Crear proyecto y revisión
  -- ══════════════════════════════════════════════════════════════════════════
  INSERT INTO projects (organization_id, name, client, cotizante, status, operating_area)
  VALUES (
    target_org_id,
    '[SCALE-TEST-5K] Obra de prueba ' || to_char(now(), 'YYYY-MM-DD HH24:MI'),
    'Cliente Sintético S.A.',
    'Cotizante Sintético',
    'activo',
    'oficina_tecnica_privada'
  )
  RETURNING id INTO v_project_id;

  INSERT INTO budget_revisions (organization_id, project_id, revision_number, name, status)
  VALUES (target_org_id, v_project_id, 1, 'Sintética inicial', 'borrador')
  RETURNING id INTO v_rev_id;

  RAISE NOTICE '[3/5] Proyecto creado: % (id=%)', '[SCALE-TEST-5K]', v_project_id;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 5a — Secciones de cómputo (1 por categoría recolectada)
  -- ══════════════════════════════════════════════════════════════════════════
  FOR n IN 1..array_length(v_sec_cat_ids, 1) LOOP
    INSERT INTO budget_revision_compute_sections
      (organization_id, revision_id, catalog_category_id, cost_type, display_order, varios_pct)
    VALUES (
      target_org_id,
      v_rev_id,
      v_sec_cat_ids[n],
      CASE WHEN n <= 5 THEN 'material'::cost_type ELSE 'labor'::cost_type END,
      n,
      CASE WHEN n <= 5 THEN 0.15 ELSE 0.00 END
    );
    v_sec_count := v_sec_count + 1;
  END LOOP;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 5b — Niveles (10: PB + P1…P9)
  -- ══════════════════════════════════════════════════════════════════════════
  FOR n IN 0..9 LOOP
    INSERT INTO budget_levels (organization_id, revision_id, name, multiplier, display_order)
    VALUES (
      target_org_id,
      v_rev_id,
      CASE n WHEN 0 THEN 'PB' ELSE 'P' || n::text END,
      round((1.00 + n * 0.05)::numeric, 2),
      n
    )
    RETURNING id INTO lvl_id;
    v_level_ids := array_append(v_level_ids, lvl_id);
  END LOOP;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 5c — Tipologías (5 por nivel → 50 total)
  -- ══════════════════════════════════════════════════════════════════════════
  FOREACH lvl_id IN ARRAY v_level_ids LOOP
    FOR n IN 0..4 LOOP
      INSERT INTO budget_typologies (organization_id, level_id, name, multiplier, display_order)
      VALUES (
        target_org_id,
        lvl_id,
        'T' || (n + 1),
        round((1.00 + n * 0.02)::numeric, 2),
        n
      )
      RETURNING id INTO typ_id;
      v_typ_ids := array_append(v_typ_ids, typ_id);
    END LOOP;
  END LOOP;

  RAISE NOTICE '[4/5] Estructura: % niveles, % tipologías, % secciones.',
    array_length(v_level_ids, 1),
    array_length(v_typ_ids,   1),
    v_sec_count;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 6 — Ítems (set-based, un solo INSERT masivo)
  --
  -- · 100 ítems × 50 tipologías = 5 000 filas.
  -- · Distribuidos entre secciones por (i-1) % cantidad_secciones.
  -- · 10% de los ítems sin precio (simula pendientes de cotización).
  -- · Descripción "[SCALE-TEST] item N / typ XXXXXXXX" facilita identificarlos.
  -- ══════════════════════════════════════════════════════════════════════════
  INSERT INTO budget_items (
    organization_id,
    typology_id,
    subcategory_key,
    free_description,
    family_code,
    brand,
    unit_symbol,
    quantity_base,
    unit_price,
    display_order
  )
  SELECT
    target_org_id,
    tid,
    -- Distribuir entre secciones de manera uniforme
    v_sec_cat_ids[ ((i - 1) % array_length(v_sec_cat_ids, 1)) + 1 ]::text,
    '[SCALE-TEST] item ' || i || ' / typ ' || left(tid::text, 8),
    'F' || lpad((i % 50)::text, 3, '0'),
    CASE (i % 4)
      WHEN 0 THEN 'Acme'
      WHEN 1 THEN 'Globex'
      WHEN 2 THEN 'Soylent'
      ELSE null
    END,
    CASE (i % 3) WHEN 0 THEN 'u' WHEN 1 THEN 'm' ELSE 'kg' END,
    round((random() * 50 + 1)::numeric, 2),
    -- 10% sin precio para simular ítems pendientes de cotización
    CASE WHEN random() < 0.10
         THEN null
         ELSE round((random() * 50000 + 100)::numeric, 2)
    END,
    i
  FROM unnest(v_typ_ids)        AS tid
  CROSS JOIN generate_series(1, items_per_typ) AS i;

  GET DIAGNOSTICS v_item_count = ROW_COUNT;

  RAISE NOTICE '[5/5] Ítems insertados: %.', v_item_count;
  RAISE NOTICE '';
  RAISE NOTICE '✓ Seed completado. Buscá [SCALE-TEST-5K] en Oficina Técnica.';
  RAISE NOTICE '  project_id = %', v_project_id;
  RAISE NOTICE '  revision_id = %', v_rev_id;

END $$;


-- ══════════════════════════════════════════════════════════════════════════════
-- RESUMEN FINAL — resultado visible en la grilla de Supabase SQL Editor
-- ══════════════════════════════════════════════════════════════════════════════
SELECT
  p.name                                                              AS "Proyecto creado",
  p.id                                                                AS "project_id",
  br.id                                                               AS "revision_id",
  COUNT(DISTINCT bl.id)                                               AS "Niveles",
  COUNT(DISTINCT bt.id)                                               AS "Tipologías",
  COUNT(DISTINCT brcs.id)                                             AS "Secciones de cómputo",
  COUNT(bi.id)                                                        AS "Ítems creados",
  COUNT(DISTINCT brcs.catalog_category_id)
    FILTER (WHERE cc.name LIKE '[SCALE-TEST]%')                       AS "Categ. sintéticas usadas"
FROM projects p
JOIN  budget_revisions                  br   ON br.project_id   = p.id
LEFT JOIN budget_levels                 bl   ON bl.revision_id  = br.id
LEFT JOIN budget_typologies             bt   ON bt.level_id     = bl.id
LEFT JOIN budget_revision_compute_sections brcs ON brcs.revision_id = br.id
LEFT JOIN catalog_categories            cc   ON cc.id = brcs.catalog_category_id
LEFT JOIN budget_items                  bi   ON bi.typology_id  = bt.id
WHERE p.id = (
  -- El proyecto más reciente del seed (en caso de corridas múltiples)
  SELECT id FROM projects
  WHERE name LIKE '[SCALE-TEST-5K]%'
  ORDER BY created_at DESC
  LIMIT 1
)
GROUP BY p.name, p.id, br.id;


-- ══════════════════════════════════════════════════════════════════════════════
-- CLEANUP — copiar y ejecutar por separado cuando quieras borrar los datos
-- ══════════════════════════════════════════════════════════════════════════════
--
-- ⚠ ADVERTENCIA: borra TODOS los proyectos y categorías marcados [SCALE-TEST].
--    Revisá el SELECT antes de ejecutar el DELETE para confirmar qué borra.
--
-- -- Ver qué se va a borrar:
-- SELECT 'proyecto' AS tipo, id, name FROM projects         WHERE name LIKE '[SCALE-TEST%'
-- UNION ALL
-- SELECT 'categoria',        id, name FROM catalog_categories WHERE name LIKE '[SCALE-TEST%';
--
-- -- Borrar proyectos (cascade elimina revisiones, niveles, tipologías, secciones e ítems):
-- BEGIN;
-- DELETE FROM projects          WHERE name LIKE '[SCALE-TEST%';
-- DELETE FROM catalog_categories WHERE name LIKE '[SCALE-TEST%';
-- COMMIT;
--
-- ══════════════════════════════════════════════════════════════════════════════

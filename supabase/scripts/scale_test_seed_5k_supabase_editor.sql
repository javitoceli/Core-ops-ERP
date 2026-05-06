-- ══════════════════════════════════════════════════════════════════════════════
-- scale_test_seed_5k_supabase_editor.sql
-- IEC ERP — Seed de escala 5 000 ítems para benchmark de Oficina Técnica.
--
-- FÓRMULA EXACTA:
--   10 niveles × 5 tipologías/nivel = 50 tipologías
--   50 tipologías × 100 ítems/tipología = 5 000 ítems totales
--
-- Las secciones/categorías distribuyen ítems pero NO los multiplican.
-- Cada ítem pertenece a exactamente UNA sección. El total es siempre 5 000.
--
-- CÓMO USARLO:
--   1. Supabase Dashboard → SQL Editor → New query.
--   2. Pegá este archivo completo.
--   3. Una organización  → Run directo.
--      Más de una org    → editá target_org_id (línea ~50) con tu UUID.
--   4. Revisá la grilla de resultados al final.
--   5. Navegá a Oficina Técnica y abrí el proyecto [SCALE-TEST-5K].
--
-- VER TAMBIÉN: scale_test_seed_10k_supabase_editor.sql (10 000 ítems)
--              scale_test_seed_40k_supabase_editor.sql (40 000 ítems — stress extremo)
--              docs/SCALE_TESTING.md — orden de ejecución y métricas recomendadas
--
-- LIMPIEZA: ver bloque comentado al final.
-- ══════════════════════════════════════════════════════════════════════════════


-- Tablas temporales de apoyo (idempotentes: DROP IF EXISTS antes de recrear)
DROP TABLE IF EXISTS _st_secs;
CREATE TEMP TABLE _st_secs (
  sec_n  int  PRIMARY KEY,
  cat_id uuid NOT NULL
);


DO $$
DECLARE
  -- ╔══════════════════════════════════════════════════════════════════════════╗
  -- ║  CONFIGURACIÓN                                                          ║
  -- ║  · Una organización  → dejar target_org_id en NULL (auto-detección).  ║
  -- ║  · Más de una org    → reemplazar NULL con el UUID de la org deseada:  ║
  -- ║      target_org_id uuid := 'xxxxxxxx-xxxx-xxxx-xxxx-xxxxxxxxxxxx';    ║
  -- ╚══════════════════════════════════════════════════════════════════════════╝
  target_org_id  uuid := null;

  -- Parámetros de volumen — NO modificar en este script
  items_per_typ  int  := 100;    -- ítems por tipología
  v_n_typs       int  := 50;     -- tipologías esperadas (10 niveles × 5)
  v_expected     int  := 5000;   -- 50 × 100 = 5 000  ← la verificación usa este valor
  cats_needed    int  := 8;

  -- Variables internas
  v_org_count    int;
  v_cat_count    int;
  v_cats_added   int  := 0;
  v_project_id   uuid;
  v_rev_id       uuid;
  v_level_ids    uuid[] := '{}';
  v_typ_ids      uuid[] := '{}';
  v_sec_cat_ids  uuid[];
  v_n_secs       int;
  v_item_count   int;
  v_sec_count    int  := 0;
  n              int;
  lvl_id         uuid;
  typ_id         uuid;
  cat_name       text;

BEGIN

  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 1 — Resolver organización
  -- ══════════════════════════════════════════════════════════════════════════
  IF target_org_id IS NULL THEN
    SELECT COUNT(*) INTO v_org_count FROM organizations;
    IF v_org_count = 0 THEN
      RAISE EXCEPTION 'No hay organizaciones en la base. Verificá la inicialización.';
    ELSIF v_org_count = 1 THEN
      SELECT id INTO target_org_id FROM organizations LIMIT 1;
      RAISE NOTICE '[1/6] Organización auto-detectada: %', target_org_id;
    ELSE
      RAISE EXCEPTION
        'Hay % organizaciones. Editá target_org_id en la línea ~50 del script '
        'con el UUID deseado. Consultá con: SELECT id, name FROM organizations;',
        v_org_count;
    END IF;
  ELSE
    IF NOT EXISTS (SELECT 1 FROM organizations WHERE id = target_org_id) THEN
      RAISE EXCEPTION 'UUID % no encontrado en organizations.', target_org_id;
    END IF;
    RAISE NOTICE '[1/6] Usando organización: %', target_org_id;
  END IF;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 2 — Verificar/completar categorías activas (mínimo 8)
  -- ══════════════════════════════════════════════════════════════════════════
  SELECT COUNT(*) INTO v_cat_count
  FROM catalog_categories
  WHERE organization_id = target_org_id AND active = true;

  RAISE NOTICE '[2/6] Categorías activas existentes: %', v_cat_count;

  IF v_cat_count < cats_needed THEN
    RAISE NOTICE '      Creando % categoría(s) de prueba [SCALE-TEST]...', (cats_needed - v_cat_count);
    FOR n IN 1..(cats_needed - v_cat_count) LOOP
      cat_name := '[SCALE-TEST] Categoría ' || lpad(n::text, 2, '0');
      INSERT INTO catalog_categories (organization_id, name, display_order, active)
      VALUES (target_org_id, cat_name, 1000 + n, true)
      ON CONFLICT (organization_id, name) DO NOTHING;
      v_cats_added := v_cats_added + 1;
    END LOOP;
    RAISE NOTICE '      % categoría(s) de prueba listas.', v_cats_added;
  END IF;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 3 — Materializar secciones en tabla temporal
  --
  -- IMPORTANTE: se usa una tabla temporal (_st_secs) en vez de indexar el array
  -- de PL/pgSQL dentro del INSERT masivo. Esto evita el bug donde la expresión
  --   v_sec_cat_ids[((i-1) % n) + 1]
  -- no resuelve 'i' (alias SQL de generate_series) en el contexto PL/pgSQL,
  -- produciendo resultados incorrectos o multiplicación inesperada de filas.
  --
  -- El JOIN posterior garantiza exactamente 1 sección por ítem.
  -- ══════════════════════════════════════════════════════════════════════════
  SELECT ARRAY(
    SELECT id
    FROM catalog_categories
    WHERE organization_id = target_org_id AND active = true
    ORDER BY
      CASE WHEN name LIKE '[SCALE-TEST]%' THEN 1 ELSE 0 END,  -- reales primero
      display_order, id
    LIMIT cats_needed
  ) INTO v_sec_cat_ids;

  IF v_sec_cat_ids IS NULL OR array_length(v_sec_cat_ids, 1) = 0 THEN
    RAISE EXCEPTION 'No hay categorías activas para org %. Verificá catalog_categories.', target_org_id;
  END IF;

  -- Volcar el array a la tabla temporal; a partir de aquí el SQL no toca el array PL/pgSQL
  INSERT INTO _st_secs (sec_n, cat_id)
  SELECT ordinality::int, cat_id
  FROM unnest(v_sec_cat_ids) WITH ORDINALITY AS t(cat_id, ordinality);

  SELECT COUNT(*)::int INTO v_n_secs FROM _st_secs;
  RAISE NOTICE '      % sección(es) materializadas en _st_secs.', v_n_secs;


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

  RAISE NOTICE '[3/6] Proyecto y revisión creados. project_id=%', v_project_id;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 5 — Secciones de cómputo + Niveles + Tipologías
  -- ══════════════════════════════════════════════════════════════════════════

  -- 5a. Secciones de cómputo (una por categoría)
  FOR n IN 1..v_n_secs LOOP
    INSERT INTO budget_revision_compute_sections
      (organization_id, revision_id, catalog_category_id, cost_type, display_order, varios_pct)
    SELECT
      target_org_id, v_rev_id, cat_id,
      CASE WHEN n <= 5 THEN 'material'::cost_type ELSE 'labor'::cost_type END,
      n,
      CASE WHEN n <= 5 THEN 0.15 ELSE 0.00 END
    FROM _st_secs WHERE sec_n = n;
    v_sec_count := v_sec_count + 1;
  END LOOP;

  -- 5b. Niveles (10: PB, P1…P9)
  FOR n IN 0..9 LOOP
    INSERT INTO budget_levels (organization_id, revision_id, name, multiplier, display_order)
    VALUES (
      target_org_id, v_rev_id,
      CASE n WHEN 0 THEN 'PB' ELSE 'P' || n::text END,
      round((1.00 + n * 0.05)::numeric, 2), n
    )
    RETURNING id INTO lvl_id;
    v_level_ids := array_append(v_level_ids, lvl_id);
  END LOOP;

  -- 5c. Tipologías (5 por nivel → 50 total)
  FOREACH lvl_id IN ARRAY v_level_ids LOOP
    FOR n IN 0..4 LOOP
      INSERT INTO budget_typologies (organization_id, level_id, name, multiplier, display_order)
      VALUES (
        target_org_id, lvl_id,
        'T' || (n + 1), round((1.00 + n * 0.02)::numeric, 2), n
      )
      RETURNING id INTO typ_id;
      v_typ_ids := array_append(v_typ_ids, typ_id);
    END LOOP;
  END LOOP;

  -- Verificación de estructura antes de insertar ítems
  IF array_length(v_typ_ids, 1) != v_n_typs THEN
    RAISE EXCEPTION
      'Error interno: se esperaban % tipologías, se crearon %. Haciendo rollback.',
      v_n_typs, array_length(v_typ_ids, 1);
  END IF;

  RAISE NOTICE '[4/6] Estructura OK: % niveles, % tipologías, % secciones.',
    array_length(v_level_ids, 1), array_length(v_typ_ids, 1), v_sec_count;


  -- ══════════════════════════════════════════════════════════════════════════
  -- PASO 6 — Insertar ítems (INSERT masivo — fórmula verificada)
  --
  -- FUENTE DE FILAS:
  --   unnest(v_typ_ids)              → 50 filas  (una por tipología)
  --   CROSS JOIN generate_series(1, items_per_typ)  → × 100 = 5 000 filas totales
  --
  -- ASIGNACIÓN DE SECCIÓN (distribución round-robin):
  --   JOIN _st_secs ON sec_n = ((i-1) % v_n_secs) + 1
  --   → cada ítem i se une a UNA sola fila de _st_secs
  --   → el JOIN no agrega filas, solo determina a qué categoría pertenece el ítem
  --
  -- TOTAL ESPERADO: 50 tipologías × 100 ítems = 5 000 filas exactas
  -- ══════════════════════════════════════════════════════════════════════════
  INSERT INTO budget_items (
    organization_id, typology_id, subcategory_key, free_description,
    family_code, brand, unit_symbol, quantity_base, unit_price, display_order
  )
  SELECT
    target_org_id,
    tid,
    s.cat_id::text,
    '[SCALE-TEST] item ' || i || ' / typ ' || left(tid::text, 8),
    'F' || lpad((i % 50)::text, 3, '0'),
    CASE (i % 4) WHEN 0 THEN 'Acme' WHEN 1 THEN 'Globex' WHEN 2 THEN 'Soylent' ELSE null END,
    CASE (i % 3) WHEN 0 THEN 'u' WHEN 1 THEN 'm' ELSE 'kg' END,
    round((random() * 50 + 1)::numeric, 2),
    CASE WHEN random() < 0.10 THEN null
         ELSE round((random() * 50000 + 100)::numeric, 2) END,
    i
  FROM unnest(v_typ_ids)                  AS tid      -- 50 tipologías
  CROSS JOIN generate_series(1, items_per_typ) AS i   -- × 100 = 5 000 filas
  JOIN _st_secs s ON s.sec_n = ((i - 1) % v_n_secs) + 1;  -- 1 sección por ítem

  GET DIAGNOSTICS v_item_count = ROW_COUNT;

  -- Verificación de exactitud — si falla, el DO block hace rollback automático
  IF v_item_count != v_expected THEN
    RAISE EXCEPTION
      'CONTEO INCORRECTO: se esperaban % ítems, se insertaron %. '
      'Verificá la fórmula. Haciendo rollback.',
      v_expected, v_item_count;
  END IF;

  RAISE NOTICE '[5/6] Ítems insertados: % (verificado ✓)', v_item_count;
  RAISE NOTICE '[6/6] Seed completado exitosamente.';
  RAISE NOTICE '  project_id  = %', v_project_id;
  RAISE NOTICE '  revision_id = %', v_rev_id;

END $$;


-- ══════════════════════════════════════════════════════════════════════════════
-- RESUMEN FINAL (grilla visible en SQL Editor)
-- ══════════════════════════════════════════════════════════════════════════════
SELECT
  p.name                                                                AS "Proyecto",
  p.id                                                                  AS "project_id",
  br.id                                                                 AS "revision_id",
  COUNT(DISTINCT bl.id)                                                 AS "Niveles",
  COUNT(DISTINCT bt.id)                                                 AS "Tipologías",
  COUNT(DISTINCT brcs.id)                                               AS "Secciones",
  COUNT(bi.id)                                                          AS "Ítems",
  COUNT(DISTINCT brcs.catalog_category_id)
    FILTER (WHERE cc.name LIKE '[SCALE-TEST]%')                         AS "Categ. sintéticas"
FROM projects p
JOIN  budget_revisions                   br   ON br.project_id   = p.id
LEFT JOIN budget_levels                  bl   ON bl.revision_id  = br.id
LEFT JOIN budget_typologies              bt   ON bt.level_id     = bl.id
LEFT JOIN budget_revision_compute_sections brcs ON brcs.revision_id = br.id
LEFT JOIN catalog_categories             cc   ON cc.id = brcs.catalog_category_id
LEFT JOIN budget_items                   bi   ON bi.typology_id  = bt.id
WHERE p.id = (
  SELECT id FROM projects
  WHERE name LIKE '[SCALE-TEST-5K]%'
  ORDER BY created_at DESC LIMIT 1
)
GROUP BY p.name, p.id, br.id;


-- ══════════════════════════════════════════════════════════════════════════════
-- CLEANUP — copiar y ejecutar por separado
--
-- ⚠  Borra TODOS los proyectos y categorías marcados [SCALE-TEST*].
--    Ejecutar siempre el SELECT primero para confirmar qué se va a borrar.
--
-- -- Ver qué se borra:
-- SELECT 'proyecto'  AS tipo, id::text, name FROM projects          WHERE name LIKE '[SCALE-TEST%'
-- UNION ALL
-- SELECT 'categoria',         id::text, name FROM catalog_categories WHERE name LIKE '[SCALE-TEST%';
--
-- -- Borrar (cascade elimina revisiones, niveles, tipologías, secciones, ítems):
-- BEGIN;
-- DELETE FROM projects           WHERE name LIKE '[SCALE-TEST%';
-- DELETE FROM catalog_categories WHERE name LIKE '[SCALE-TEST%';
-- COMMIT;
-- ══════════════════════════════════════════════════════════════════════════════

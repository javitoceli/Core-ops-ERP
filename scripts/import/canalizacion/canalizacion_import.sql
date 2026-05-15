-- =========================================================================
-- IMPORTACIÓN CANALIZACIÓN — Piloto Core Ops ERP
-- Generado: 2026-05-15T03:31:23.223097
-- Fuente: /mnt/project/TC_P3_F6__DATOS_GENERALES__Rev_01.xlsm
-- Hoja: B-CANALIZACION
--
-- ESTRATEGIA:
-- 1. Se usa la organización 'default' (debe ser la única en la DB tras el reset).
-- 2. Catálogo: 1 categoría 'Canalización', 19 familias, ~485 ítems.
-- 3. Compras A: 4 proveedores, ~10 marcas, ~457 supplier_prices.
-- 4. Todo en una transacción única. Si falla algo, rollback automático.
-- 5. source='oficial' en todos los precios (vienen de Compras A real).
-- =========================================================================

BEGIN;

-- Variable temporal: org_id
DO $$
DECLARE
    v_org_id uuid;
    v_cat_id uuid;
    v_unit_uni_id uuid;
    v_unit_m_id uuid;
BEGIN
    -- 1. Obtener organización (asumimos una sola tras el reset)
    SELECT id INTO v_org_id FROM organizations LIMIT 1;
    IF v_org_id IS NULL THEN RAISE EXCEPTION 'No hay organización en la DB'; END IF;
    RAISE NOTICE 'Usando organization_id = %', v_org_id;

    -- 2. Crear unidades (idempotente: si ya existen, las recupera)
    INSERT INTO catalog_units (organization_id, symbol)
    VALUES (v_org_id, 'uni') ON CONFLICT DO NOTHING;
    INSERT INTO catalog_units (organization_id, symbol)
    VALUES (v_org_id, 'm') ON CONFLICT DO NOTHING;
    SELECT id INTO v_unit_uni_id FROM catalog_units WHERE organization_id=v_org_id AND symbol='uni';
    SELECT id INTO v_unit_m_id   FROM catalog_units WHERE organization_id=v_org_id AND symbol='m';

    -- 3. Crear categoría Canalización
    INSERT INTO catalog_categories (organization_id, name)
    VALUES (v_org_id, 'Canalización')
    RETURNING id INTO v_cat_id;
    RAISE NOTICE 'Categoría Canalización creada: %', v_cat_id;
END $$;

-- =========================================================================
-- 4. Crear familias (19 familias)
-- =========================================================================
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'BPC Perforada'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'BPC Perforada — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'BPC Perforada — Tapas'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'BPC Escalera'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'BPC Escalera — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'BPC Escalera — Tapas'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Soportes y Fijación'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Acero Negro'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Acero Negro — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Acero Galvanizado'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Acero Galvanizado — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Plástico Rígido'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Plástico Rígido — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Caño Plástico Corrugado'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Tubo PVC para Cañero'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Tubo PVC para Cañero — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Pisoducto'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Pisoducto — Accesorios'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';
INSERT INTO catalog_families (organization_id, category_id, code)
SELECT o.id, c.id, 'Cablecanal'
FROM organizations o, catalog_categories c
WHERE c.organization_id=o.id AND c.name='Canalización';

-- =========================================================================
-- 5. Crear proveedores
-- =========================================================================
INSERT INTO suppliers (organization_id, name)
SELECT id, 'Darsie' FROM organizations LIMIT 1;
INSERT INTO suppliers (organization_id, name)
SELECT id, 'Feyro' FROM organizations LIMIT 1;
INSERT INTO suppliers (organization_id, name)
SELECT id, 'Genrod' FROM organizations LIMIT 1;

-- =========================================================================
-- 6. Crear ítems y precios por familia
-- =========================================================================

-- ---- Familia: BPC Perforada (7 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    13551.11::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-01-01',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    15603.56::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-22',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    20277.94::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-29',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    22198.59::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-29',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    27039.48::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-22',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    46277.24::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-29',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    57620.45::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-29',
    'oficial'
FROM new_item ni
;


-- ---- Familia: BPC Perforada — Accesorios (77 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    3650.0::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-22',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    7249.15::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-18',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    5000.74::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    4749.77::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-18',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    5864.48::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    9463.33::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    9463.33::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    7512.09::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    11400.59::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-22',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Derivación'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Embudo paralelo'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Embudo perpendicular'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: BPC Perforada — Tapas (56 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    7154.43::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 50mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    10055.43::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-25',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 100mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 150mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    16014.25::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-13',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 200mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    23073.07::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-25',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 300mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 450mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    52736.36::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/curva eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/curva vertical ascendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/curva vertical descendente'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Perforada 600mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Perforada — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: BPC Escalera (4 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    43720.7239::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-01',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    44913.6::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-27',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    48165.4::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-27',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    52110.22::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;


-- ---- Familia: BPC Escalera — Accesorios (40 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Curva plana ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Curva vertical eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    26287.2::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Curva plana ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Curva vertical eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    18575.98::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Reducción central 300→150mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Reducción lateral 300→150mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Curva plana ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Curva vertical eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    19394.05::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-16',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Reducción central 450→150mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Reducción central 450→300mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Reducción lateral 450→150mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Reducción lateral 450→300mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    53058.63::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-16',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Curva plana 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Curva plana 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    31930.33::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Curva plana ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Curva vertical eslabonada'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    21179.4::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción / Final'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción central 600→150mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción central 600→300mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    24526.4::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción central 600→450mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción lateral 600→150mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción lateral 600→300mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Reducción lateral 600→450mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    53746.91::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: BPC Escalera — Tapas (36 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/curva ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/eslabón universal'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Piso p/tramo recto ciego'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 150mm — Piso p/tramo recto perforado'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    24108.89::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/curva ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/eslabón universal'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Piso p/tramo recto ciego'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 300mm — Piso p/tramo recto perforado'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/curva ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/eslabón universal'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Piso p/tramo recto ciego'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 450mm — Piso p/tramo recto perforado'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/tramo recto'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Ind. Básica',
    53629.78::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-02-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/curva 45°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/curva 90°'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/curva ajustable'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/eslabón universal'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/unión T'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Tapa p/unión cruz'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Piso p/tramo recto ciego'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'BPC Escalera 600mm — Piso p/tramo recto perforado'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='BPC Escalera — Tapas'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Soportes y Fijación (37 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa p/suspensión de varilla G-08'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Varilla Roscada ¼" × 1m (Ø6,35mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Varilla Roscada 5/16" × 1m (Ø7,94mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Varilla Roscada ⅜" × 1m (Ø9,53mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Varilla Roscada ½" × 1m (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Varilla Roscada ⅝" × 1m (Ø15,88mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Niple p/unión de varilla ¼" (Ø6,35mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Niple p/unión de varilla 5/16" (Ø7,94mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Niple p/unión de varilla ⅜" (Ø9,53mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Niple p/unión de varilla ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Niple p/unión de varilla ⅝" (Ø15,88mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tuerca Hexagonal ¼" (Ø6,35mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tuerca Hexagonal 5/16" (Ø7,94mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tuerca Hexagonal ⅜" (Ø9,53mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tuerca Hexagonal ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tuerca Hexagonal ⅝" (Ø15,88mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela ¼" (Ø6,35mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela 5/16" (Ø7,94mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela ⅜" (Ø9,53mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela ⅝" (Ø15,88mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela Grower ¼" (Ø6,35mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela Grower 5/16" (Ø7,94mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela Grower ⅜" (Ø9,53mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela Grower ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Arandela Grower ⅝" (Ø15,88mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Trapecio (riel Olmar 44×28×1,22m)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Ménsula 130mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Ménsula 180mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Ménsula 230mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Ménsula reforzada 330mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Ménsula reforzada 480mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Ménsula reforzada 630mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Suspensión p/BPC Perforada 60mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Suspensión p/BPC Perforada 110mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Suspensión p/BPC Perforada 160mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Soporte Suspensión p/BPC Perforada 210mm'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Soportes y Fijación'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Caño Acero Negro (8 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Negro 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Caño Acero Negro — Accesorios (48 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Fuccenecco',
    70.84::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-01',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión c/tornillos 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1709.92::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-01',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión roscada 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1433.37::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-17',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1709.92::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-17',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector c/tornillos 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector roscado 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    NULL,
    3918.0::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-01',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Negro — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Caño Acero Galvanizado (8 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'GC',
    2649.4::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-16',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    NULL,
    3051.3::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Acero Galvanizado 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Caño Acero Galvanizado — Accesorios (48 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Fuccenecco',
    70.84::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-16',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Fuccenecco',
    85.01::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega galvanizada 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1880.69::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada c/tornillos 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1709.92::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-17',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión galvanizada roscada 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1433.37::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-16',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    1697.79::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado c/tornillos 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector galvanizado roscado 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado ½" (Ø12,70mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado ¾" (Ø19,05mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado ⅞" (Ø22,23mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    3918.0::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-16',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado 1" (Ø25,40mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Daisa',
    2409.52::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-24',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado 1⅛" (Ø28,58mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado 1¼" (Ø31,75mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado 1⅜" (Ø34,93mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo galvanizado 2" (Ø50,80mm)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Acero Galvanizado — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Caño Plástico Rígido (6 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Plástico Rígido Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    3353.58::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Plástico Rígido Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    3971.44::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Plástico Rígido Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    4320.04::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Plástico Rígido Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    6783.1::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Plástico Rígido Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    9632.44::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Plástico Rígido Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    13479.66::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;


-- ---- Familia: Caño Plástico Rígido — Accesorios (24 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa PVC Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa PVC Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa PVC Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa PVC Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa PVC Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa PVC Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector PVC Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector PVC Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector PVC Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector PVC Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector PVC Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Conector PVC Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo PVC Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo PVC Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo PVC Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo PVC Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo PVC Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo PVC Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Rígido — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Caño Plástico Corrugado (12 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Semipesado Gris Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    751.54::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Semipesado Gris Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    893.12::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Semipesado Gris Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    1121.96::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Semipesado Gris Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    1490.76::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Semipesado Gris Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    1859.3::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Semipesado Gris Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    2659.38::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-02-07',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Liviano Blanco Ø20'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    429.9::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-03-04',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Liviano Blanco Ø22'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    543.98::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-03-04',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Liviano Blanco Ø25'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    695.54::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-03-04',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Liviano Blanco Ø32'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    1033.8::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-03-04',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Liviano Blanco Ø40'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    1384.36::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-03-04',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caño Corrugado Liviano Blanco Ø50'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Caño Plástico Corrugado'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='m'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Genrod'),
    'Genrod',
    1953.32::numeric,
    0.4544,
    'ARS',
    NULL,
    '2026-03-04',
    'oficial'
FROM new_item ni
;


-- ---- Familia: Tubo PVC para Cañero (8 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø63 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Darsie'),
    'Darsie',
    13677.0::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-03-11',
    'oficial'
FROM new_item ni
;

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø75 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø90 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø110 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø125 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø140 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø160 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tubo PVC Ø200 × 4m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Tubo PVC para Cañero — Accesorios (32 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø63'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø75'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø90'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø110'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø125'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø140'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø160'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Unión PVC Ø200'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø63'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø75'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø90'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø110'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø125'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø140'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø160'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 45° PVC Ø200'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø63'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø75'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø90'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø110'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø125'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø140'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø160'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Codo 90° PVC Ø200'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø63'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø75'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø90'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø110'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø125'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø140'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø160'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Grampa Omega PVC Ø200'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Tubo PVC para Cañero — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Pisoducto (12 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tramo recto (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Curva plana 45° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Curva plana 90° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Curva vertical (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Unión T (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Unión cruz (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tramo recto (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Curva plana 45° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Curva plana 90° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Curva vertical (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Unión T (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Unión cruz (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Pisoducto — Accesorios (21 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caja de distribución 30×15 para BOX C1 (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Caja de distribución 30×30 para BOX C3 (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Banda de sujeción 150mm (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Banda de sujeción 300mm (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tabique de sujeción p/banda divisoria 150mm (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tabique de sujeción p/banda divisoria 300mm (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Banda divisoria (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tapa p/BOX C1 30×15 (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Tapa p/BOX C1 30×30 (SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tapa p/tramo recto (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tapa p/curva plana 45° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tapa p/curva plana 90° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tapa p/curva vertical (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tapa p/unión T (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 150mm — Tapa p/unión cruz (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tapa p/tramo recto (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tapa p/curva plana 45° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tapa p/curva plana 90° (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tapa p/curva vertical (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tapa p/unión T (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios

WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Pisoducto Ciego 300mm — Tapa p/unión cruz (Smarttray SAMET)'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Pisoducto — Accesorios'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
SELECT id FROM new_item;  -- sin precios


-- ---- Familia: Cablecanal (1 ítems) ----
WITH new_item AS (
    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)
    SELECT o.id, c.id, f.id,
           u.id, 'Canaleta PVC 40×40mm × 2m'
    FROM organizations o
    JOIN catalog_categories c ON c.organization_id=o.id AND c.name='Canalización'
    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code='Cablecanal'
    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol='uni'
    RETURNING id, organization_id
)
INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,
    unit_price, discount_pct, currency, usd_rate, price_date, source)
SELECT
    ni.organization_id, ni.id,
    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name='Feyro'),
    'Hoyos',
    7616.22::numeric,
    NULL,
    'ARS',
    NULL,
    '2026-04-07',
    'oficial'
FROM new_item ni
;



-- =========================================================================
-- 7. Cierre
-- =========================================================================
COMMIT;

-- TOTALES generados:
--   Familias: 19
--   Ítems:    485
--   Precios:  70
--   Proveedores: 3
--   Marcas únicas: 7
--   Ítems salteados: 0
--   Precios salteados: 0
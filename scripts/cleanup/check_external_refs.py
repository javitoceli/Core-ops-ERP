"""Chequeo READ-ONLY de FKs externas que apuntan HACIA adentro de Módulos.

La limpieza sólo es segura si NADA fuera de Módulos depende de items/recetas
de Módulos (salvo lo ya contemplado: budget_items, supplier_prices, requests).
Busca referencias no contempladas y, si las hay, hay que PAUSAR.
"""
from __future__ import annotations
import os, sys
from pathlib import Path
for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(encoding='utf-8')
    except Exception: pass
REPO = Path(__file__).resolve().parent.parent.parent
try:
    from dotenv import load_dotenv; load_dotenv(REPO / '.env.local')
except ImportError: pass
import psycopg2
conn = psycopg2.connect(os.environ['DATABASE_URL']); conn.autocommit = True
cur = conn.cursor()
cur.execute("SELECT id FROM catalog_categories WHERE lower(name) LIKE '%dulos%'")
cat = cur.fetchone()[0]

print('Categoría Módulos:', cat)

# 1. Recetas EXTERNAS (composite NO en Módulos) que usan un item de Módulos como componente.
cur.execute("""
  SELECT r.id, ext.designation AS receta_externa, mi.designation AS componente_modulos
  FROM catalog_item_components c
  JOIN catalog_items mi ON mi.id = c.component_item_id AND mi.category_id = %s
  JOIN catalog_item_recipes r ON r.id = c.recipe_id
  JOIN catalog_items ext ON ext.id = r.composite_item_id AND ext.category_id <> %s
""", (cat, cat))
ext_recipes = cur.fetchall()
print(f'\n[1] Recetas externas que usan un componente de Módulos: {len(ext_recipes)}')
for r in ext_recipes: print('   ⚠', r)

# 2. budget_items.derived_from_catalog_item_id apuntando a Módulos.
cur.execute("""
  SELECT bi.id FROM budget_items bi
  JOIN catalog_items mi ON mi.id = bi.derived_from_catalog_item_id AND mi.category_id = %s
""", (cat,))
der = cur.fetchall()
print(f'[2] budget_items derived_from un item de Módulos: {len(der)}')

# 3. price_request_items.catalog_item_id apuntando a Módulos (sin budget_item de Módulos).
cur.execute("""
  SELECT pri.id FROM price_request_items pri
  JOIN catalog_items mi ON mi.id = pri.catalog_item_id AND mi.category_id = %s
""", (cat,))
pri = cur.fetchall()
print(f'[3] price_request_items.catalog_item_id en Módulos: {len(pri)}')

# 4. supplier_prices de items de Módulos que estén pinneados por budget_items externos.
cur.execute("""
  SELECT bi.id FROM budget_items bi
  JOIN supplier_prices sp ON sp.id = bi.supplier_price_id
  JOIN catalog_items mi ON mi.id = sp.catalog_item_id AND mi.category_id = %s
  WHERE bi.catalog_item_id IS NULL OR bi.catalog_item_id NOT IN (SELECT id FROM catalog_items WHERE category_id=%s)
""", (cat, cat))
pin = cur.fetchall()
print(f'[4] budget_items externos pinneando un supplier_price de Módulos: {len(pin)}')

# 5. compute_sections que referencian la categoría Módulos (NO bloquea si mantenemos la categoría).
cur.execute("SELECT COUNT(*) FROM budget_revision_compute_sections WHERE catalog_category_id=%s", (cat,))
print(f'[5] compute_sections que referencian la categoría Módulos: {cur.fetchone()[0]} (se preservan: NO borramos la categoría)')

total_blockers = len(ext_recipes) + len(der) + len(pri) + len(pin)
print(f'\n{"❌ BLOCKERS externos: " + str(total_blockers) + " → PAUSAR" if total_blockers else "✅ Sin refs externas no contempladas. Limpieza segura."}')
cur.close(); conn.close()

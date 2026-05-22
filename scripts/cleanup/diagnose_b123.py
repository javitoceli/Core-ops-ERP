"""Diagnóstico READ-ONLY para Bloques 1/2/3 (rename receta, flag dirty, spam E2E)."""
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
mod = cur.fetchone()[0]

print('== B1 — recetas de Módulos con nombre Default ==')
cur.execute("""SELECT r.name, COUNT(*) FROM catalog_item_recipes r
               JOIN catalog_items ci ON ci.id=r.composite_item_id
               WHERE ci.category_id=%s GROUP BY r.name ORDER BY 2 DESC""", (mod,))
for n, c in cur.fetchall(): print(f'   {n!r}: {c}')

print('\n== B2 — componentes de Módulos con has_unsent_changes=true ==')
cur.execute("""SELECT COUNT(*) FROM catalog_item_components c
               JOIN catalog_item_recipes r ON r.id=c.recipe_id
               JOIN catalog_items ci ON ci.id=r.composite_item_id
               WHERE ci.category_id=%s AND c.has_unsent_changes=true""", (mod,))
print('   componentes dirty:', cur.fetchone()[0])

print('\n== B3 — spam E2E (designation LIKE [E2E%) ==')
cur.execute("SELECT kind, COUNT(*) FROM catalog_items WHERE designation LIKE '[E2E%%' GROUP BY kind")
for k, c in cur.fetchall(): print(f'   kind={k}: {c}')
cur.execute("SELECT COUNT(*) FROM catalog_items WHERE designation LIKE '[E2E%%'")
total = cur.fetchone()[0]
print('   TOTAL catalog_items E2E:', total)
cur.execute("""SELECT cc.name, COUNT(*) FROM catalog_items ci
               LEFT JOIN catalog_categories cc ON cc.id=ci.category_id
               WHERE ci.designation LIKE '[E2E%%' GROUP BY cc.name ORDER BY 2 DESC""")
print('   por categoría:')
for n, c in cur.fetchall(): print(f'     {n!r}: {c}')
# muestras
cur.execute("SELECT designation FROM catalog_items WHERE designation LIKE '[E2E%%' ORDER BY designation LIMIT 8")
print('   muestras:')
for (d,) in cur.fetchall(): print(f'     {d!r}')

# Dependencias del spam
e2e = "(SELECT id FROM catalog_items WHERE designation LIKE '[E2E%%')"
cur.execute(f"SELECT COUNT(*) FROM catalog_item_recipes WHERE composite_item_id IN {e2e}")
print('\n   recetas E2E (composite):', cur.fetchone()[0])
cur.execute(f"SELECT COUNT(*) FROM catalog_item_components WHERE recipe_id IN (SELECT id FROM catalog_item_recipes WHERE composite_item_id IN {e2e}) OR component_item_id IN {e2e}")
print('   componentes E2E (por receta o por ser componente):', cur.fetchone()[0])
cur.execute(f"SELECT COUNT(*) FROM supplier_prices WHERE catalog_item_id IN {e2e}")
print('   supplier_prices E2E:', cur.fetchone()[0])
cur.execute(f"SELECT COUNT(*) FROM catalog_recipe_snapshots WHERE recipe_id IN (SELECT id FROM catalog_item_recipes WHERE composite_item_id IN {e2e})")
print('   snapshots E2E:', cur.fetchone()[0])
cur.execute(f"SELECT COUNT(*) FROM budget_items WHERE catalog_item_id IN {e2e}")
print('   budget_items que apuntan a E2E:', cur.fetchone()[0])
# budget_items E2E en revisiones NO testing (no borrador)
cur.execute(f"""SELECT br.status, COUNT(*) FROM budget_items bi
   JOIN catalog_items ci ON ci.id=bi.catalog_item_id
   JOIN budget_typologies bt ON bt.id=bi.typology_id
   JOIN budget_levels bl ON bl.id=bt.level_id
   JOIN budget_revisions br ON br.id=bl.revision_id
   WHERE ci.designation LIKE '[E2E%%' GROUP BY br.status""")
rows = cur.fetchall()
print('   budget_items E2E por status de revisión:', rows or '—')
# componente E2E usado por receta NO-E2E (ej. import productivo)? (no debería)
cur.execute(f"""SELECT COUNT(*) FROM catalog_item_components c
   JOIN catalog_item_recipes r ON r.id=c.recipe_id
   JOIN catalog_items host ON host.id=r.composite_item_id
   WHERE c.component_item_id IN {e2e} AND host.designation NOT LIKE '[E2E%%'""")
print('   componentes E2E usados por receta NO-E2E:', cur.fetchone()[0])
cur.close(); conn.close()

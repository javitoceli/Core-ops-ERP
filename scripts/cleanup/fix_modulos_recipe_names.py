"""B1 — Renombra la composición default 'Default' → 'TeclaStar' en los compuestos
de la categoría Módulos (la marca con la que se importaron). El cómputo muestra
el nombre de la receta como marca del compuesto → pasa a mostrar 'TeclaStar'.

  python scripts/cleanup/fix_modulos_recipe_names.py            # dry-run
  python scripts/cleanup/fix_modulos_recipe_names.py --execute
"""
from __future__ import annotations
import argparse, os, sys
from pathlib import Path
for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(encoding='utf-8')
    except Exception: pass
REPO = Path(__file__).resolve().parent.parent.parent
try:
    from dotenv import load_dotenv; load_dotenv(REPO / '.env.local')
except ImportError: pass
import psycopg2

ap = argparse.ArgumentParser(); ap.add_argument('--execute', action='store_true')
args = ap.parse_args()
conn = psycopg2.connect(os.environ['DATABASE_URL']); conn.autocommit = False
cur = conn.cursor()
cur.execute("SELECT id FROM catalog_categories WHERE lower(name) LIKE '%dulos%'")
mod = cur.fetchone()[0]
SQL = """UPDATE catalog_item_recipes SET name='TeclaStar'
         WHERE name='Default' AND composite_item_id IN (SELECT id FROM catalog_items WHERE category_id=%s)"""
cur.execute(f"SELECT COUNT(*) FROM catalog_item_recipes WHERE name='Default' AND composite_item_id IN (SELECT id FROM catalog_items WHERE category_id=%s)", (mod,))
n = cur.fetchone()[0]
print(f"Recetas 'Default' en Módulos a renombrar → 'TeclaStar': {n}")
if args.execute:
    cur.execute(SQL, (mod,)); conn.commit()
    print(f'✅ COMMIT. Renombradas: {cur.rowcount}')
else:
    conn.rollback(); print('💡 Dry-run. --execute para aplicar.')
conn.close()

"""Backup READ-ONLY de todas las filas ligadas a la categoría Módulos.

Snapshot equivalente a pg_dump pero acotado a los datos que la limpieza va a
borrar (data de testing, ~decenas de filas). Escribe un JSON restaurable en
backups/pre_modulos_import_<timestamp>.json. No modifica nada.
"""
from __future__ import annotations
import os, sys, json, datetime as _dt
from pathlib import Path
for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(encoding='utf-8')
    except Exception: pass
REPO = Path(__file__).resolve().parent.parent.parent
try:
    from dotenv import load_dotenv; load_dotenv(REPO / '.env.local')
except ImportError: pass
import psycopg2
from psycopg2.extras import RealDictCursor

conn = psycopg2.connect(os.environ['DATABASE_URL']); conn.autocommit = True
cur = conn.cursor(cursor_factory=RealDictCursor)
cur.execute("SELECT id FROM catalog_categories WHERE lower(name) LIKE '%dulos%'")
cat = cur.fetchone()['id']

def q(sql, args=()):
    cur.execute(sql, args); return cur.fetchall()

snap = {'category_id': str(cat), 'taken_at': _dt.datetime.now().isoformat(), 'tables': {}}
snap['tables']['catalog_categories'] = q("SELECT * FROM catalog_categories WHERE id=%s", (cat,))
snap['tables']['catalog_subcategories'] = q("SELECT * FROM catalog_subcategories WHERE category_id=%s", (cat,))
snap['tables']['catalog_families'] = q("SELECT * FROM catalog_families WHERE category_id=%s", (cat,))
snap['tables']['catalog_subcategory_families'] = q("SELECT * FROM catalog_subcategory_families WHERE family_id IN (SELECT id FROM catalog_families WHERE category_id=%s)", (cat,))
snap['tables']['catalog_items'] = q("SELECT * FROM catalog_items WHERE category_id=%s", (cat,))
snap['tables']['catalog_item_recipes'] = q("SELECT * FROM catalog_item_recipes WHERE composite_item_id IN (SELECT id FROM catalog_items WHERE category_id=%s)", (cat,))
snap['tables']['catalog_item_components'] = q("SELECT * FROM catalog_item_components WHERE recipe_id IN (SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id=%s)", (cat,))
snap['tables']['catalog_recipe_snapshots'] = q("SELECT * FROM catalog_recipe_snapshots WHERE recipe_id IN (SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id=%s)", (cat,))
snap['tables']['supplier_prices'] = q("SELECT * FROM supplier_prices WHERE catalog_item_id IN (SELECT id FROM catalog_items WHERE category_id=%s)", (cat,))
snap['tables']['budget_items'] = q("SELECT * FROM budget_items WHERE catalog_item_id IN (SELECT id FROM catalog_items WHERE category_id=%s)", (cat,))
snap['tables']['price_review_requests'] = q("SELECT * FROM price_review_requests WHERE recipe_id IN (SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id=%s)", (cat,))
snap['tables']['price_request_items'] = q("""SELECT * FROM price_request_items WHERE request_id IN (
        SELECT id FROM price_review_requests WHERE recipe_id IN (SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id=%s)
    ) OR budget_item_id IN (SELECT id FROM budget_items WHERE catalog_item_id IN (SELECT id FROM catalog_items WHERE category_id=%s))""", (cat, cat))

ts = _dt.datetime.now().strftime('%Y%m%d_%H%M%S')
outdir = REPO / 'backups'; outdir.mkdir(exist_ok=True)
out = outdir / f'pre_modulos_import_{ts}.json'
with open(out, 'w', encoding='utf-8') as f:
    json.dump(snap, f, ensure_ascii=False, indent=2, default=str)

print('Backup escrito:', out.relative_to(REPO))
for t, rows in snap['tables'].items():
    print(f'  {t}: {len(rows)} filas')
cur.close(); conn.close()

"""B2 — Apaga el flag has_unsent_changes en los componentes de las recetas de
Módulos. El import masivo lo dejó prendido (el trigger lo enciende en cada
INSERT de componente), lo que disparaba el banner 'cambios sin avisar a Compras'
al solo abrir un compuesto. El banner debe aparecer únicamente tras una edición
real (el trigger lo vuelve a prender en cualquier cambio posterior).

  python scripts/cleanup/fix_modulos_dirty_flag.py            # dry-run
  python scripts/cleanup/fix_modulos_dirty_flag.py --execute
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
WHERE = """has_unsent_changes=true AND recipe_id IN (
    SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id=%s)"""
cur.execute(f"SELECT COUNT(*) FROM catalog_item_components WHERE {WHERE}", (mod,))
n = cur.fetchone()[0]
print(f"Componentes de Módulos con has_unsent_changes=true a limpiar: {n}")
if args.execute:
    cur.execute(f"UPDATE catalog_item_components SET has_unsent_changes=false WHERE {WHERE}", (mod,))
    conn.commit(); print(f'✅ COMMIT. Limpiados: {cur.rowcount}')
else:
    conn.rollback(); print('💡 Dry-run. --execute para aplicar.')
conn.close()

"""Verificación + reporte post-import D-MODULOS (READ-ONLY).

Escribe scripts/cleanup/modulos_post_import_report.txt con:
  · items por familia, compuestos con #componentes + estado/total de receta,
    supplier_prices por proveedor, items simples sin precio.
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

L = []
def p(s=''):
    print(s); L.append(s)

conn = psycopg2.connect(os.environ['DATABASE_URL']); conn.autocommit = True
cur = conn.cursor()
cur.execute("SELECT id FROM catalog_categories WHERE lower(name) LIKE '%dulos%'")
cat = cur.fetchone()[0]

p('=' * 78)
p('REPORTE POST-IMPORT — categoría Módulos')
p('=' * 78)

cur.execute("""SELECT cf.name, COUNT(ci.id), COUNT(ci.id) FILTER (WHERE ci.kind='composite')
               FROM catalog_families cf LEFT JOIN catalog_items ci ON ci.family_id=cf.id
               WHERE cf.category_id=%s GROUP BY cf.name ORDER BY cf.name""", (cat,))
p('\nItems por familia (total / compuestos):')
tot = 0
for name, n, nc in cur.fetchall():
    p(f'  · {name:28s} {n:3d}  (compuestos: {nc})'); tot += n
p(f'  TOTAL: {tot}  (esperado 54)')

# Compuestos: #componentes + estado receta + total + is_ready
cur.execute("""SELECT ci.designation, r.id, r.state
               FROM catalog_items ci JOIN catalog_item_recipes r ON r.composite_item_id=ci.id
               WHERE ci.category_id=%s AND ci.kind='composite' ORDER BY ci.designation""", (cat,))
recs = cur.fetchall()
p(f'\nCompuestos ({len(recs)}) — #componentes · estado · total · is_ready:')
state_count = {}
for desg, rid, state in recs:
    cur.execute("SELECT COUNT(*) FROM catalog_item_components WHERE recipe_id=%s", (rid,))
    nc = cur.fetchone()[0]
    cur.execute("SELECT total, is_ready FROM compute_recipe_unit_price(%s)", (rid,))
    total, ready = cur.fetchone()
    mat = 'oficial/listo' if ready else 'sin_precio'
    state_count[mat] = state_count.get(mat, 0) + 1
    p(f'  · {desg:40s} comp={nc} state={state:9s} total=${float(total):>12,.2f} ready={ready}')
p(f'\n  Resumen estado: {state_count}')

# supplier_prices por proveedor (de items de Módulos)
cur.execute("""SELECT s.name, COUNT(*) FROM supplier_prices sp
               JOIN catalog_items ci ON ci.id=sp.catalog_item_id
               LEFT JOIN suppliers s ON s.id=sp.supplier_id
               WHERE ci.category_id=%s GROUP BY s.name ORDER BY s.name""", (cat,))
p('\nsupplier_prices por proveedor (items de Módulos):')
for name, n in cur.fetchall():
    p(f'  · {name}: {n}')

# Simples sin precio
cur.execute("""SELECT ci.designation FROM catalog_items ci
               WHERE ci.category_id=%s AND ci.kind='simple'
                 AND NOT EXISTS (SELECT 1 FROM supplier_prices sp WHERE sp.catalog_item_id=ci.id AND sp.active=true)
               ORDER BY ci.designation""", (cat,))
sinp = cur.fetchall()
p(f'\nSimples SIN precio ({len(sinp)}):')
for (d,) in sinp: p(f'  · {d}')

# Caja Embutir 5×5 en Cajas
cur.execute("""SELECT ci.designation, ci.status FROM catalog_items ci
               JOIN catalog_categories cc ON cc.id=ci.category_id
               WHERE lower(cc.name)='cajas' AND ci.designation ILIKE '%Embutir 5×5%'""")
p('\nPrerequisito Cajas:')
for d, st in cur.fetchall(): p(f'  · {d!r} status={st}')

with open(Path(__file__).resolve().parent / 'modulos_post_import_report.txt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(L) + '\n')
p('\n(report → scripts/cleanup/modulos_post_import_report.txt)')
cur.close(); conn.close()

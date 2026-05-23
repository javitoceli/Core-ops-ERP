"""B2 — Crea la familia 'Varios Módulos' (que el import salteó porque creó la
categoría por script, sin pasar por createCategory/ensureVariosFamily) y reubica
los ítems de Módulos que quedaron 'sin familia' para que aparezcan en cómputo.

  python scripts/cleanup/fix_varios_modulos.py            # dry-run
  python scripts/cleanup/fix_varios_modulos.py --execute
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
try:
    cur.execute("SELECT id, name FROM catalog_categories WHERE lower(name) LIKE '%dulos%'")
    cat_id, cat_name = cur.fetchone()
    cur.execute("SELECT organization_id FROM catalog_categories WHERE id=%s", (cat_id,))
    org = cur.fetchone()[0]

    # ¿Ya existe la familia varios?
    cur.execute("SELECT id FROM catalog_families WHERE organization_id=%s AND category_id=%s AND kind='varios'", (org, cat_id))
    row = cur.fetchone()
    varios_id = row[0] if row else None
    print(f"Familia 'Varios {cat_name}': {'existe ' + str(varios_id) if varios_id else 'NO existe → se crea'}")

    cur.execute("SELECT COUNT(*) FROM catalog_items WHERE category_id=%s AND family_id IS NULL", (cat_id,))
    n_sin = cur.fetchone()[0]
    print(f"Ítems sin familia en {cat_name}: {n_sin}")

    if not args.execute:
        conn.rollback(); print("\n💡 Dry-run. --execute para aplicar."); sys.exit(0)

    if not varios_id:
        cur.execute("""INSERT INTO catalog_families (organization_id, name, kind, category_id, active)
                       VALUES (%s, %s, 'varios', %s, true) RETURNING id""", (org, f'Varios {cat_name}', cat_id))
        varios_id = cur.fetchone()[0]
        print(f"  Creada familia 'Varios {cat_name}' = {varios_id}")
    # Link a una subcategoría de la categoría.
    cur.execute("SELECT id FROM catalog_subcategories WHERE organization_id=%s AND category_id=%s LIMIT 1", (org, cat_id))
    sub = cur.fetchone()
    if sub:
        cur.execute("""INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                       VALUES (%s, %s, %s) ON CONFLICT (subcategory_id, family_id) DO NOTHING""", (org, sub[0], varios_id))

    cur.execute("UPDATE catalog_items SET family_id=%s WHERE category_id=%s AND family_id IS NULL", (varios_id, cat_id))
    print(f"  Ítems reubicados a 'Varios {cat_name}': {cur.rowcount}")
    conn.commit(); print("✅ COMMIT.")
except Exception as e:
    conn.rollback(); print(f"❌ ROLLBACK: {e}", file=sys.stderr); raise
finally:
    conn.close()

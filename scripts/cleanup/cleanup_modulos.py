"""cleanup_modulos.py — Limpieza quirúrgica de la categoría Módulos.

Borra TODA la data de testing dentro de Módulos (items, recetas, componentes,
snapshots, budget_items, supplier_prices, solicitudes de composición, familias,
subcategorías). PRESERVA la categoría Módulos (evita cascada sobre
budget_revision_compute_sections que la referencian; el objetivo —limpiar el
contenido— se cumple igual).

Pre-requisito de seguridad: correr antes diagnose_modulos.py + check_external_refs.py
(ambos deben dar verde: sin revisiones bloqueadas, sin refs externas).

Modos:
  python scripts/cleanup/cleanup_modulos.py            # dry-run (cuenta, no borra)
  python scripts/cleanup/cleanup_modulos.py --execute  # transacción atómica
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

# Orden de borrado (respeta FKs). Cada paso: (label, sql_count, sql_delete)
def steps(cat_ph: str):
    mod_items = f"(SELECT id FROM catalog_items WHERE category_id={cat_ph})"
    mod_recipes = f"(SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id={cat_ph})"
    mod_bitems = f"(SELECT id FROM budget_items WHERE catalog_item_id IN {mod_items})"
    mod_reqs = f"(SELECT id FROM price_review_requests WHERE recipe_id IN {mod_recipes})"
    mod_fams = f"(SELECT id FROM catalog_families WHERE category_id={cat_ph})"
    return [
        ('price_request_items',        f"FROM price_request_items WHERE request_id IN {mod_reqs} OR budget_item_id IN {mod_bitems}"),
        ('price_review_requests',      f"FROM price_review_requests WHERE recipe_id IN {mod_recipes}"),
        ('catalog_recipe_snapshots',   f"FROM catalog_recipe_snapshots WHERE recipe_id IN {mod_recipes}"),
        ('budget_items',               f"FROM budget_items WHERE catalog_item_id IN {mod_items}"),
        ('catalog_item_components',    f"FROM catalog_item_components WHERE recipe_id IN {mod_recipes}"),
        ('catalog_item_recipes',       f"FROM catalog_item_recipes WHERE composite_item_id IN {mod_items}"),
        ('supplier_prices',            f"FROM supplier_prices WHERE catalog_item_id IN {mod_items}"),
        ('catalog_subcategory_families', f"FROM catalog_subcategory_families WHERE family_id IN {mod_fams}"),
        ('catalog_items',              f"FROM catalog_items WHERE category_id={cat_ph}"),
        ('catalog_families',           f"FROM catalog_families WHERE category_id={cat_ph}"),
        ('catalog_subcategories',      f"FROM catalog_subcategories WHERE category_id={cat_ph}"),
    ]


def main():
    ap = argparse.ArgumentParser()
    ap.add_argument('--execute', action='store_true')
    args = ap.parse_args()

    conn = psycopg2.connect(os.environ['DATABASE_URL'])
    conn.autocommit = False
    cur = conn.cursor()
    cur.execute("SELECT id, name FROM catalog_categories WHERE lower(name) LIKE '%dulos%'")
    row = cur.fetchone()
    if not row:
        print('No existe categoría Módulos; nada que limpiar.'); return
    cat_id, cat_name = row
    print('=' * 70)
    print(f'LIMPIEZA categoría {cat_name!r} ({cat_id}) — {"EXECUTE" if args.execute else "DRY-RUN"}')
    print('La categoría se PRESERVA; se borra todo su contenido.')
    print('=' * 70)

    # Guard de seguridad: ningún budget_item de Módulos en revisión bloqueada.
    cur.execute("""
        SELECT br.status, COUNT(*) FROM budget_items bi
        JOIN catalog_items ci ON ci.id=bi.catalog_item_id
        JOIN budget_typologies bt ON bt.id=bi.typology_id
        JOIN budget_levels bl ON bl.id=bt.level_id
        JOIN budget_revisions br ON br.id=bl.revision_id
        WHERE ci.category_id=%s GROUP BY br.status""", (cat_id,))
    LOCKED = {'enviada_cliente','aceptada_cliente','aprobado','emitido','aceptado','rechazado','recotizado','anulado','rechazada_cliente','reemplazada','cancelada'}
    blocked = [(st, n) for st, n in cur.fetchall() if st in LOCKED]
    if blocked:
        print('❌ ABORT: budget_items en revisiones bloqueadas:', blocked, file=sys.stderr)
        conn.rollback(); conn.close(); sys.exit(7)

    total = 0
    try:
        for label, frm in steps('%s'):
            params = (cat_id,) * frm.count('%s')
            cur.execute(f"SELECT COUNT(*) {frm}", params)
            n = cur.fetchone()[0]
            if args.execute and n:
                cur.execute(f"DELETE {frm}", params)
            print(f"  {'DELETE' if args.execute else 'count '} {label:32s} {n}")
            total += n
        if args.execute:
            conn.commit()
            print(f'\n✅ COMMIT. Filas borradas: {total}. Categoría {cat_name!r} preservada.')
        else:
            conn.rollback()
            print(f'\n💡 Dry-run. Filas que se borrarían: {total}. Para ejecutar: --execute')
    except Exception as e:
        conn.rollback(); print(f'\n❌ ROLLBACK: {e}', file=sys.stderr); raise
    finally:
        conn.close()


if __name__ == '__main__':
    main()

"""B3 — Borra el spam de compuestos/simples E2E del playtest (designation
LIKE '[E2E%'). Diagnóstico previo + backup JSON + borrado transaccional en
orden de FKs. NO toca data productiva. Aborta si algún budget_item E2E vive en
una revisión NO-borrador (productiva).

  python scripts/cleanup/cleanup_e2e_spam.py            # dry-run + reporte
  python scripts/cleanup/cleanup_e2e_spam.py --execute  # backup + transacción
"""
from __future__ import annotations
import argparse, os, sys, json, datetime as _dt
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

E2E = "(SELECT id FROM catalog_items WHERE designation LIKE '[E2E%%')"
E2E_REC = f"(SELECT id FROM catalog_item_recipes WHERE composite_item_id IN {E2E})"

# (label, FROM+WHERE) en orden de borrado.
STEPS = [
    ('price_request_items',      f"FROM price_request_items WHERE request_id IN (SELECT id FROM price_review_requests WHERE recipe_id IN {E2E_REC}) OR budget_item_id IN (SELECT id FROM budget_items WHERE catalog_item_id IN {E2E}) OR catalog_item_id IN {E2E}"),
    ('price_review_requests',    f"FROM price_review_requests WHERE recipe_id IN {E2E_REC}"),
    ('catalog_recipe_snapshots', f"FROM catalog_recipe_snapshots WHERE recipe_id IN {E2E_REC}"),
    ('budget_items',             f"FROM budget_items WHERE catalog_item_id IN {E2E}"),
    ('catalog_item_components',  f"FROM catalog_item_components WHERE recipe_id IN {E2E_REC} OR component_item_id IN {E2E}"),
    ('catalog_item_recipes',     f"FROM catalog_item_recipes WHERE composite_item_id IN {E2E}"),
    ('supplier_prices',          f"FROM supplier_prices WHERE catalog_item_id IN {E2E}"),
    ('catalog_items',            f"FROM catalog_items WHERE designation LIKE '[E2E%%'"),
]
LOCKED = {'enviada_cliente','aceptada_cliente','aprobado','emitido','aceptado','rechazado','recotizado','anulado','rechazada_cliente','reemplazada','cancelada'}


def main():
    ap = argparse.ArgumentParser(); ap.add_argument('--execute', action='store_true')
    args = ap.parse_args()
    conn = psycopg2.connect(os.environ['DATABASE_URL']); conn.autocommit = False
    cur = conn.cursor()

    # Guard: budget_items E2E en revisión productiva (no borrador).
    cur.execute("""SELECT br.status, COUNT(*) FROM budget_items bi
        JOIN catalog_items ci ON ci.id=bi.catalog_item_id
        JOIN budget_typologies bt ON bt.id=bi.typology_id
        JOIN budget_levels bl ON bl.id=bt.level_id
        JOIN budget_revisions br ON br.id=bl.revision_id
        WHERE ci.designation LIKE '[E2E%%' GROUP BY br.status""")
    statuses = cur.fetchall()
    non_draft = [(s, n) for s, n in statuses if s != 'borrador']
    print('budget_items E2E por status de revisión:', statuses or '—')
    if non_draft:
        print('❌ ABORT: budget_items E2E en revisiones NO-borrador (productivas):', non_draft, file=sys.stderr)
        conn.rollback(); conn.close(); sys.exit(7)

    # Reporte / conteo.
    lines = [f'CLEANUP E2E SPAM — {_dt.datetime.now().isoformat(timespec="seconds")}']
    counts = {}
    try:
        for label, frm in STEPS:
            cur.execute(f"SELECT COUNT(*) {frm}")
            counts[label] = cur.fetchone()[0]
            lines.append(f'  {label}: {counts[label]}')
        for ln in lines: print(ln)
        with open(Path(__file__).resolve().parent / 'e2e_spam_cleanup_report.txt', 'w', encoding='utf-8') as f:
            f.write('\n'.join(lines) + '\n')

        if not args.execute:
            conn.rollback()
            print(f'\n💡 Dry-run. Total filas a borrar: {sum(counts.values())}. --execute para aplicar.')
            return

        # Backup JSON (gitignored) antes de borrar.
        rc = conn.cursor(cursor_factory=RealDictCursor)
        snap = {'taken_at': _dt.datetime.now().isoformat(), 'tables': {}}
        for label, frm in STEPS:
            rc.execute(f"SELECT * {frm}")
            snap['tables'][label] = rc.fetchall()
        ts = _dt.datetime.now().strftime('%Y%m%d_%H%M%S')
        (REPO / 'backups').mkdir(exist_ok=True)
        bpath = REPO / 'backups' / f'e2e_spam_backup_{ts}.json'
        with open(bpath, 'w', encoding='utf-8') as f:
            json.dump(snap, f, ensure_ascii=False, default=str)
        print(f'\nBackup: {bpath.relative_to(REPO)}')

        total = 0
        for label, frm in STEPS:
            cur.execute(f"DELETE {frm}")
            print(f'  DELETE {label}: {cur.rowcount}')
            total += cur.rowcount
        conn.commit()
        print(f'\n✅ COMMIT. Filas borradas: {total}')
    except Exception as e:
        conn.rollback(); print(f'\n❌ ROLLBACK: {e}', file=sys.stderr); raise
    finally:
        conn.close()


if __name__ == '__main__':
    main()

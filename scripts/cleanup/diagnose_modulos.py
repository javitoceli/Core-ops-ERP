"""Diagnóstico READ-ONLY de la categoría Módulos + prerequisitos del import.

No borra ni modifica nada. Imprime a stdout y escribe
scripts/cleanup/modulos_pre_limpieza_report.txt.

Cubre:
  · categoría Módulos (variantes de nombre) + familias + items.
  · recipes / components / snapshots / budget_items / supplier_prices /
    price_review_requests / price_request_items ligados.
  · status de las revisiones de los budget_items (flag de bloqueadas).
  · prerequisito: ¿existen "Caja 5×5" / "Caja 5×10" en categoría Cajas?
  · suppliers (TeclaStar, Feyro, Starligh) y marcas (Tecnova, Exultt, Kalop).
"""
from __future__ import annotations
import os, sys, datetime as _dt
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(encoding='utf-8')
    except Exception: pass

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent
try:
    from dotenv import load_dotenv
    load_dotenv(REPO / '.env.local')
except ImportError:
    pass

import psycopg2

LOCKED = ('enviada_cliente','aceptada_cliente','aprobado','emitido','aceptado',
          'rechazado','recotizado','anulado','rechazada_cliente','reemplazada','cancelada')

out_lines = []
def p(s=''):
    print(s)
    out_lines.append(s)

db = os.environ.get('DATABASE_URL')
if not db:
    print('FALTA DATABASE_URL en .env.local', file=sys.stderr); sys.exit(4)

conn = psycopg2.connect(db); conn.autocommit = True
cur = conn.cursor()

p('='*80)
p(f'DIAGNÓSTICO PRE-LIMPIEZA categoría Módulos — {_dt.datetime.now().isoformat(timespec="seconds")}')
p('='*80)

# Categoría Módulos (variantes)
cur.execute("SELECT id, name FROM catalog_categories WHERE lower(name) LIKE '%dulos%' OR lower(name) LIKE 'm_dulos'")
cats = cur.fetchall()
p(f'\nCategorías candidatas a "Módulos": {cats}')
if not cats:
    p('  → No existe categoría Módulos. (Quizás el playtest usó otra categoría existente.)')
cat_ids = [c[0] for c in cats]

if cat_ids:
    ph = ','.join(['%s']*len(cat_ids))
    cur.execute(f"SELECT cf.name, cf.kind, COUNT(ci.id) FROM catalog_families cf LEFT JOIN catalog_items ci ON ci.family_id=cf.id WHERE cf.category_id IN ({ph}) GROUP BY cf.name, cf.kind ORDER BY cf.name", cat_ids)
    fams = cur.fetchall()
    p(f'\nFamilias en Módulos ({len(fams)}):')
    for f in fams: p(f'  · {f[0]!r} kind={f[1]} items={f[2]}')
    cur.execute(f"SELECT COUNT(*), COUNT(*) FILTER (WHERE kind='composite') FROM catalog_items WHERE category_id IN ({ph})", cat_ids)
    tot, comp = cur.fetchone()
    p(f'\ncatalog_items en Módulos: {tot} (composite={comp}, simple={tot-comp})')

    # recipes con composite en Módulos
    cur.execute(f"SELECT COUNT(*) FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id IN ({ph})", cat_ids)
    n_rec = cur.fetchone()[0]
    cur.execute(f"SELECT COUNT(*) FROM catalog_item_components c JOIN catalog_item_recipes r ON r.id=c.recipe_id JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id IN ({ph})", cat_ids)
    n_comp = cur.fetchone()[0]
    cur.execute(f"SELECT COUNT(*) FROM catalog_recipe_snapshots s JOIN catalog_item_recipes r ON r.id=s.recipe_id JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id IN ({ph})", cat_ids)
    n_snap = cur.fetchone()[0]
    cur.execute(f"SELECT COUNT(*) FROM supplier_prices sp JOIN catalog_items ci ON ci.id=sp.catalog_item_id WHERE ci.category_id IN ({ph})", cat_ids)
    n_sp = cur.fetchone()[0]
    p(f'\nLigados a Módulos:')
    p(f'  · catalog_item_recipes:    {n_rec}')
    p(f'  · catalog_item_components: {n_comp}')
    p(f'  · catalog_recipe_snapshots:{n_snap}')
    p(f'  · supplier_prices:         {n_sp}')

    # budget_items que apuntan a items de Módulos (por catalog_item_id) + status revisión
    cur.execute(f"""
        SELECT br.status, COUNT(DISTINCT bi.id)
        FROM budget_items bi
        JOIN catalog_items ci ON ci.id = bi.catalog_item_id
        JOIN budget_typologies bt ON bt.id = bi.typology_id
        JOIN budget_levels bl ON bl.id = bt.level_id
        JOIN budget_revisions br ON br.id = bl.revision_id
        WHERE ci.category_id IN ({ph})
        GROUP BY br.status ORDER BY br.status
    """, cat_ids)
    bi_rows = cur.fetchall()
    n_bi = sum(r[1] for r in bi_rows)
    p(f'\nbudget_items que apuntan a items de Módulos: {n_bi}')
    locked_hit = []
    for st, n in bi_rows:
        flag = '  ⚠ BLOQUEADA' if st in LOCKED else ''
        p(f'  · status={st!r}: {n}{flag}')
        if st in LOCKED: locked_hit.append((st, n))

    # price_request_items / requests ligados (por budget_item de Módulos o por recipe de Módulos)
    cur.execute(f"""
        SELECT COUNT(DISTINCT pri.id)
        FROM price_request_items pri
        JOIN budget_items bi ON bi.id = pri.budget_item_id
        JOIN catalog_items ci ON ci.id = bi.catalog_item_id
        WHERE ci.category_id IN ({ph})
    """, cat_ids)
    n_pri = cur.fetchone()[0]
    cur.execute(f"""
        SELECT COUNT(*) FROM price_review_requests pr
        WHERE pr.recipe_id IN (
            SELECT r.id FROM catalog_item_recipes r JOIN catalog_items ci ON ci.id=r.composite_item_id WHERE ci.category_id IN ({ph})
        )
    """, cat_ids)
    n_pr_comp = cur.fetchone()[0]
    p(f'\nprice_request_items ligados a budget_items de Módulos: {n_pri}')
    p(f'price_review_requests de composición sobre recetas de Módulos: {n_pr_comp}')

    if locked_hit:
        p('\n❌ HAY budget_items en revisiones BLOQUEADAS (enviada/aceptada/etc). PAUSAR.')
    else:
        p('\n✅ Ningún budget_item de Módulos en revisión bloqueada (todo borrador/testing).')
else:
    p('\n(Sin categoría Módulos: nada que limpiar; la limpieza sería no-op.)')

# Prerequisito: Caja 5×5 / Caja 5×10 en Cajas
p('\n' + '='*80)
p('PREREQUISITO — cajas referenciadas por las recetas (Caja 5×5 / Caja 5×10)')
p('='*80)
cur.execute("SELECT id FROM catalog_categories WHERE lower(name)='cajas'")
row = cur.fetchone()
if not row:
    p('  ⚠ No existe categoría Cajas.')
else:
    caja_cat = row[0]
    cur.execute("""SELECT ci.id, ci.designation FROM catalog_items ci
                   WHERE ci.category_id=%s AND (ci.designation ILIKE '%%5x5%%' OR ci.designation ILIKE '%%5×5%%'
                       OR ci.designation ILIKE '%%5x10%%' OR ci.designation ILIKE '%%5×10%%')
                   ORDER BY ci.designation""", (caja_cat,))
    cajas = cur.fetchall()
    p(f'  Items en Cajas que matchean 5x5 / 5x10 ({len(cajas)}):')
    for c in cajas: p(f'    · {c[1]!r}')
    # match exacto
    for needle in ('Caja 5×5','Caja 5x5','Caja 5×10','Caja 5x10'):
        cur.execute("SELECT id FROM catalog_items WHERE category_id=%s AND lower(trim(designation))=lower(trim(%s))", (caja_cat, needle))
        p(f'    match exacto {needle!r}: {"SÍ" if cur.fetchone() else "NO"}')

# Suppliers / brands
p('\n' + '='*80)
p('SUPPLIERS / MARCAS')
p('='*80)
for s in ('TeclaStar','Feyro','Starligh','Tecnova','Exultt','Kalop'):
    cur.execute("SELECT name FROM suppliers WHERE lower(trim(name)) LIKE lower(trim(%s))", (f'%{s}%',))
    rows = cur.fetchall()
    p(f'  supplier ~{s!r}: {[r[0] for r in rows] if rows else "—"}')

with open(HERE / 'modulos_pre_limpieza_report.txt', 'w', encoding='utf-8') as f:
    f.write('\n'.join(out_lines) + '\n')
p('\n(report escrito a scripts/cleanup/modulos_pre_limpieza_report.txt)')
cur.close(); conn.close()

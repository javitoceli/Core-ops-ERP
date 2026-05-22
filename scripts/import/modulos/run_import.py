# -*- coding: utf-8 -*-
"""run_import.py — Importador D-MODULOS (categoría Módulos).

Crea, en una transacción atómica:
  · Prerequisito en Cajas: "Caja Embutir 5×5" (sin precio) si no existe;
    reusa "Caja Embutir 5×10".
  · Categoría Módulos (reusa) + subcategoría + 5 familias.
  · 16 componentes (Familia 1) con precio TeclaStar.
  · 12 + 3 + 13 = 28 compuestos con su receta (is_default, pendiente→recompute).
  · 6 simples en Tomacorrientes (capsulado/trifásico Feyro + 2 sueltos).
  · 4 simples en Sistema Contra Incendio (Starligh).

Idempotente (lookup antes de insertar). Modos:
  python scripts/import/modulos/run_import.py            # dry-run (no toca DB)
  python scripts/import/modulos/run_import.py --execute  # transacción atómica
"""
from __future__ import annotations
import argparse, os, sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try: _s.reconfigure(encoding='utf-8')
    except Exception: pass

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent.parent
sys.path.insert(0, str(HERE))
try:
    from dotenv import load_dotenv; load_dotenv(REPO / '.env.local')
except ImportError:
    pass

import data as D

CURRENCY = 'ARS'


# ── Dry-run: validación de la data en memoria ───────────────────────────────
def validate() -> list[str]:
    errs: list[str] = []
    known = {desg for desg, _ in D.COMPONENTS} | {D.CAJA_5X5, D.CAJA_5X10}
    for fam, desg, comps in D.RECIPES:
        for ref, qty in comps:
            if ref not in known:
                errs.append(f'Receta {desg!r}: ref desconocido {ref!r}')
            if qty <= 0:
                errs.append(f'Receta {desg!r}: cantidad inválida {qty} en {ref!r}')
    # conteos
    n_comp = len(D.COMPONENTS)
    n_llaves = sum(1 for f, _, _ in D.RECIPES if f == D.FAM_LLAVES)
    n_tomas_comp = sum(1 for f, _, _ in D.RECIPES if f == D.FAM_TOMAS)
    n_senales = sum(1 for f, _, _ in D.RECIPES if f == D.FAM_SENALES)
    if n_comp != D.EXPECTED[D.FAM_COMPONENTES]: errs.append(f'Componentes: {n_comp} != {D.EXPECTED[D.FAM_COMPONENTES]}')
    if n_llaves != D.EXPECTED[D.FAM_LLAVES]: errs.append(f'Llaves: {n_llaves} != {D.EXPECTED[D.FAM_LLAVES]}')
    if n_tomas_comp + len(D.SIMPLES_F3) != D.EXPECTED[D.FAM_TOMAS]: errs.append(f'Tomacorrientes: {n_tomas_comp}+{len(D.SIMPLES_F3)} != {D.EXPECTED[D.FAM_TOMAS]}')
    if n_senales != D.EXPECTED[D.FAM_SENALES]: errs.append(f'Señales: {n_senales} != {D.EXPECTED[D.FAM_SENALES]}')
    if len(D.SIMPLES_F5) != D.EXPECTED[D.FAM_INCENDIO]: errs.append(f'Incendio: {len(D.SIMPLES_F5)} != {D.EXPECTED[D.FAM_INCENDIO]}')
    return errs


def print_plan() -> None:
    print('=' * 78)
    print(f"PLAN IMPORT — categoría '{D.CATEGORY_NAME}'  (hoja D-MODULOS)")
    print('=' * 78)
    n_price = sum(1 for _, p in D.COMPONENTS if p is not None)
    print(f"\nFamilia 1 — {D.FAM_COMPONENTES}: {len(D.COMPONENTS)} simples ({n_price} con precio, {len(D.COMPONENTS)-n_price} sin)")
    for desg, p in D.COMPONENTS:
        print(f"   · {desg:34s} {('$'+format(p, ',.4f')) if p is not None else 'sin precio'}")
    print(f"\nFamilia 2 — {D.FAM_LLAVES}: {sum(1 for f,_,_ in D.RECIPES if f==D.FAM_LLAVES)} compuestos")
    print(f"Familia 3 — {D.FAM_TOMAS}: {sum(1 for f,_,_ in D.RECIPES if f==D.FAM_TOMAS)} compuestos + {len(D.SIMPLES_F3)} simples")
    print(f"Familia 4 — {D.FAM_SENALES}: {sum(1 for f,_,_ in D.RECIPES if f==D.FAM_SENALES)} compuestos")
    print(f"Familia 5 — {D.FAM_INCENDIO}: {len(D.SIMPLES_F5)} simples")
    print("\nRecetas (compuesto → componentes):")
    for fam, desg, comps in D.RECIPES:
        parts = ', '.join(f"{ref}×{qty}" for ref, qty in comps)
        print(f"   [{fam[:12]:12s}] {desg:38s} = {parts}")
    print("\nSimples Tomacorrientes (capsulado/trifásico + sueltos):")
    for desg, sup, brand, p, dt in D.SIMPLES_F3:
        print(f"   · {desg:48s} {sup}/{brand or '—'} {('$'+format(p, ',.2f')) if p else 'sin precio'} {dt or ''}")
    print("\nSimples Incendio (Starligh):")
    for desg, p in D.SIMPLES_F5:
        print(f"   · {desg:54s} ${p:,.2f}")
    print(f"\nTOTAL catalog_items en Módulos esperado: {D.EXPECTED_TOTAL_ITEMS} ({D.EXPECTED_COMPOSITES} compuestos + {D.EXPECTED_TOTAL_ITEMS-D.EXPECTED_COMPOSITES} simples)")
    print("Prerequisito en Cajas: crear 'Caja Embutir 5×5' (sin precio) si falta; reusar 'Caja Embutir 5×10'.")


# ── Ejecución ───────────────────────────────────────────────────────────────
def _get_or_create_supplier(cur, org_id, name) -> str:
    cur.execute("SELECT id FROM suppliers WHERE organization_id=%s AND lower(trim(name))=lower(trim(%s))", (org_id, name))
    row = cur.fetchone()
    if row:
        return row[0]
    cur.execute("INSERT INTO suppliers (organization_id, name, active) VALUES (%s,%s,true) RETURNING id", (org_id, name))
    return cur.fetchone()[0]


def _get_or_create_item(cur, org_id, cat_id, sub_id, fam_id, unit_id, designation, kind, status) -> tuple[str, bool]:
    cur.execute("""SELECT id FROM catalog_items WHERE family_id=%s AND unit_id=%s
                   AND lower(trim(designation))=lower(trim(%s))""", (fam_id, unit_id, designation))
    row = cur.fetchone()
    if row:
        return row[0], False
    cur.execute("""INSERT INTO catalog_items
                   (organization_id, category_id, subcategory_id, family_id, unit_id, designation, cost_type, status, kind)
                   VALUES (%s,%s,%s,%s,%s,%s,'material',%s,%s) RETURNING id""",
                (org_id, cat_id, sub_id, fam_id, unit_id, designation, status, kind))
    return cur.fetchone()[0], True


def _add_price(cur, org_id, item_id, supplier_id, brand, price, price_date):
    cur.execute("""INSERT INTO supplier_prices
                   (organization_id, catalog_item_id, supplier_id, brand, unit_price, discount_pct, currency, usd_rate, price_date, source)
                   VALUES (%s,%s,%s,%s,%s,0,%s,NULL,%s,'oficial')""",
                (org_id, item_id, supplier_id, brand, price, CURRENCY, price_date))


def execute() -> dict:
    import psycopg2
    db = os.environ.get('DATABASE_URL')
    if not db:
        print('❌ Falta DATABASE_URL', file=sys.stderr); sys.exit(4)
    conn = psycopg2.connect(db); conn.autocommit = False
    s = {'items': 0, 'composites': 0, 'recipes': 0, 'components': 0, 'prices': 0,
         'caja_5x5_created': False, 'suppliers_created': []}
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM organizations")
            rows = cur.fetchall()
            if len(rows) != 1:
                raise RuntimeError(f'Se esperaba 1 organización, hay {len(rows)}')
            org = rows[0][0]

            cur.execute("SELECT id FROM catalog_units WHERE organization_id=%s AND symbol=%s", (org, D.UNIT_SYMBOL))
            unit_id = cur.fetchone()[0]

            # ── Prerequisito: cajas en categoría Cajas ──
            cur.execute("SELECT id FROM catalog_categories WHERE organization_id=%s AND lower(name)=lower(%s)", (org, D.CAJAS_CATEGORY))
            caja_cat = cur.fetchone()
            if not caja_cat:
                raise RuntimeError('No existe la categoría Cajas')
            caja_cat = caja_cat[0]
            cur.execute("""SELECT id FROM catalog_families WHERE organization_id=%s AND category_id=%s
                           AND lower(trim(name))=lower(trim(%s))""", (org, caja_cat, D.CAJAS_EMBUTIR_FAMILY))
            row = cur.fetchone()
            if not row:
                raise RuntimeError(f'No existe la familia {D.CAJAS_EMBUTIR_FAMILY!r} en Cajas')
            embutir_fam = row[0]
            cur.execute("SELECT subcategory_id FROM catalog_subcategory_families WHERE family_id=%s LIMIT 1", (embutir_fam,))
            embutir_sub = cur.fetchone()[0]
            # Caja 5×10 debe existir
            cur.execute("""SELECT id FROM catalog_items WHERE category_id=%s AND lower(trim(designation))=lower(trim(%s))""", (caja_cat, D.CAJA_5X10))
            row = cur.fetchone()
            if not row:
                raise RuntimeError(f'No existe {D.CAJA_5X10!r} en Cajas (esperado)')
            caja_5x10_id = row[0]
            # Caja 5×5: crear sin precio si falta
            caja_5x5_id, created = _get_or_create_item(cur, org, caja_cat, embutir_sub, embutir_fam, unit_id, D.CAJA_5X5, 'simple', 'sin_precio')
            s['caja_5x5_created'] = created

            # ── Categoría Módulos (reusa) ──
            cur.execute("SELECT id FROM catalog_categories WHERE organization_id=%s AND lower(name) LIKE '%%dulos%%'", (org,))
            cat = cur.fetchone()
            if cat:
                cat = cat[0]
            else:
                cur.execute("INSERT INTO catalog_categories (organization_id, name) VALUES (%s,%s) RETURNING id", (org, D.CATEGORY_NAME))
                cat = cur.fetchone()[0]

            # subcategoría
            cur.execute("""INSERT INTO catalog_subcategories (organization_id, category_id, name, display_order)
                           VALUES (%s,%s,%s,0) ON CONFLICT (category_id, name) DO NOTHING RETURNING id""", (org, cat, D.SUBCATEGORY_NAME))
            row = cur.fetchone()
            if row:
                sub = row[0]
            else:
                cur.execute("SELECT id FROM catalog_subcategories WHERE category_id=%s AND name=%s", (cat, D.SUBCATEGORY_NAME))
                sub = cur.fetchone()[0]

            # familias
            fam_ids = {}
            for i, fam in enumerate(D.FAMILIES_ORDER):
                cur.execute("""SELECT id FROM catalog_families WHERE organization_id=%s AND category_id=%s
                               AND lower(trim(name))=lower(trim(%s))""", (org, cat, fam))
                row = cur.fetchone()
                if row:
                    fid = row[0]
                else:
                    cur.execute("""INSERT INTO catalog_families (organization_id, name, kind, category_id, active)
                                   VALUES (%s,%s,'normal',%s,true) RETURNING id""", (org, fam, cat))
                    fid = cur.fetchone()[0]
                fam_ids[fam] = fid
                cur.execute("""INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                               VALUES (%s,%s,%s) ON CONFLICT (subcategory_id, family_id) DO NOTHING""", (org, sub, fid))

            # suppliers
            sup_tecla = _get_or_create_supplier(cur, org, D.SUP_TECLASTAR)
            sup_feyro = _get_or_create_supplier(cur, org, D.SUP_FEYRO)
            cur.execute("SELECT id FROM suppliers WHERE organization_id=%s AND lower(trim(name))=lower(trim(%s))", (org, D.SUP_STARLIGH))
            if not cur.fetchone():
                s['suppliers_created'].append(D.SUP_STARLIGH)
            sup_star = _get_or_create_supplier(cur, org, D.SUP_STARLIGH)

            # ── Familia 1 — componentes ──
            ref_to_id = {D.CAJA_5X5: caja_5x5_id, D.CAJA_5X10: caja_5x10_id}
            for desg, price in D.COMPONENTS:
                status = 'activo' if price is not None else 'sin_precio'
                iid, created = _get_or_create_item(cur, org, cat, sub, fam_ids[D.FAM_COMPONENTES], unit_id, desg, 'simple', status)
                ref_to_id[desg] = iid
                if created:
                    s['items'] += 1
                if price is not None:
                    _add_price(cur, org, iid, sup_tecla, D.BRAND_TECLASTAR, price, D.DATE_DEFAULT)
                    s['prices'] += 1

            # ── Familia 3 — simples sueltos ──
            for desg, supname, brand, price, dt in D.SIMPLES_F3:
                status = 'activo' if price is not None else 'sin_precio'
                iid, created = _get_or_create_item(cur, org, cat, sub, fam_ids[D.FAM_TOMAS], unit_id, desg, 'simple', status)
                if created:
                    s['items'] += 1
                if price is not None:
                    sid = sup_feyro if supname == D.SUP_FEYRO else _get_or_create_supplier(cur, org, supname)
                    _add_price(cur, org, iid, sid, brand, price, dt)
                    s['prices'] += 1

            # ── Familia 5 — incendio ──
            for desg, price in D.SIMPLES_F5:
                iid, created = _get_or_create_item(cur, org, cat, sub, fam_ids[D.FAM_INCENDIO], unit_id, desg, 'simple', 'activo')
                if created:
                    s['items'] += 1
                _add_price(cur, org, iid, sup_star, D.SUP_STARLIGH, price, D.DATE_INCENDIO)
                s['prices'] += 1

            # ── Compuestos + recetas ──
            for fam, desg, comps in D.RECIPES:
                cid, created = _get_or_create_item(cur, org, cat, sub, fam_ids[fam], unit_id, desg, 'composite', 'sin_precio')
                if created:
                    s['items'] += 1; s['composites'] += 1
                # ¿ya tiene receta? (idempotencia)
                cur.execute("SELECT id FROM catalog_item_recipes WHERE composite_item_id=%s", (cid,))
                rrow = cur.fetchone()
                if rrow:
                    recipe_id = rrow[0]
                else:
                    cur.execute("""INSERT INTO catalog_item_recipes (organization_id, composite_item_id, name, state, is_default)
                                   VALUES (%s,%s,'Default','pendiente',true) RETURNING id""", (org, cid))
                    recipe_id = cur.fetchone()[0]
                    s['recipes'] += 1
                    order = 0
                    for ref, qty in comps:
                        comp_id = ref_to_id.get(ref)
                        if not comp_id:
                            raise RuntimeError(f'Ref no resuelto {ref!r} en receta {desg!r}')
                        is_caja = ref in (D.CAJA_5X5, D.CAJA_5X10)
                        cur.execute("""INSERT INTO catalog_item_components
                                       (organization_id, recipe_id, component_item_id, quantity, brand_locked, brand_text, supplier_locked, supplier_id, display_order)
                                       VALUES (%s,%s,%s,%s,%s,%s,false,NULL,%s)""",
                                    (org, recipe_id, comp_id, qty,
                                     (False if is_caja else True),
                                     (None if is_caja else D.BRAND_TECLASTAR),
                                     order))
                        s['components'] += 1
                        order += 1
                    cur.execute("SELECT recompute_recipe_state(%s)", (recipe_id,))

            conn.commit()
            print('\n✅ COMMIT exitoso.')
            s['_ids'] = {'cat': cat, 'caja_5x5': caja_5x5_id, 'caja_5x10': caja_5x10_id}
    except Exception as e:
        conn.rollback()
        print(f'\n❌ ROLLBACK por error: {e}', file=sys.stderr)
        raise
    finally:
        conn.close()
    return s


def main() -> None:
    ap = argparse.ArgumentParser(description='Importer D-MODULOS')
    ap.add_argument('--execute', action='store_true', help='Ejecuta (default: dry-run)')
    args = ap.parse_args()

    errs = validate()
    print_plan()
    if errs:
        print('\n❌ Errores de validación:')
        for e in errs: print('   ·', e)
        sys.exit(5)
    print('\n✅ Validación de data OK.')

    if not args.execute:
        print('\n💡 Dry-run. Para importar: --execute')
        return

    print('\n' + '=' * 78)
    print('EJECUTANDO IMPORT (transacción atómica)')
    print('=' * 78)
    s = execute()
    print('\nResumen:')
    print(f"  Caja Embutir 5×5: {'CREADA' if s['caja_5x5_created'] else 'ya existía'}")
    print(f"  suppliers nuevos: {s['suppliers_created'] or '—'}")
    print(f"  catalog_items insertados: {s['items']} (compuestos: {s['composites']})")
    print(f"  recetas: {s['recipes']}  componentes de receta: {s['components']}")
    print(f"  supplier_prices: {s['prices']}")


if __name__ == '__main__':
    main()

"""
run_import.py — Importador CANALIZACION (piloto Core Ops ERP)
=============================================================

Lee el Excel TC_P3_F6 (hoja B-CANALIZACION), aplica los generadores
de designaciones de generate_sql.py, y mete los datos en la DB
remota de Supabase en UNA transacción.

Diferencias vs generate_sql.py:
- Conecta a la DB y ejecuta de verdad (con --execute) o sólo reporta
  (con --dry-run, default).
- Adapta los INSERTs al schema real verificado en mig 001..030:
  * catalog_families requiere code + name (no sólo code).
  * catalog_items requiere subcategory_id + cost_type (no sólo
    category_id/family_id/unit_id/designation).
  * catalog_units requiere name (no sólo symbol).
  * Cada familia se linkea a la subcategoría interna vía
    catalog_subcategory_families (idempotente).
- "Varios Canalización" se crea idempotente con el mismo patrón
  de mig 019 (la mig hace BACKFILL de categorías existentes; al
  crear una categoría nueva post-mig nadie la crea, hay que
  generarla acá).

Conexión:
- Usa DATABASE_URL desde .env.local (psycopg2). Es la URL de Direct
  Connection del Dashboard → Project Settings → Database.
- Preferimos psycopg2 (transacciones atómicas) sobre el SERVICE_ROLE_KEY
  + REST (no soporta una transacción única atravesando 500+ inserts).

Uso:
    python scripts/import/canalizacion/run_import.py            # dry-run
    python scripts/import/canalizacion/run_import.py --execute  # importa

Requisitos:
- python -m pip install openpyxl psycopg2-binary python-dotenv
- DATABASE_URL en .env.local
- Excel en scripts/import/canalizacion/source/TC_P3_F6__DATOS_GENERALES__Rev_01.xlsm

Idempotencia parcial:
- Categoría, subcategoría, varios family, unidades, familias normales,
  proveedores: idempotentes (ON CONFLICT DO NOTHING o IF NOT EXISTS).
- catalog_items + supplier_prices: NO idempotentes. Si ya existen ítems
  (e.g. re-run después de éxito), el script falla por el unique constraint
  de mig 030 (family_id, unit_id, lower(trim(designation))). Re-run sólo
  después de TRUNCATE de catalog_items + supplier_prices.
"""

from __future__ import annotations

import argparse
import os
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent.parent

# .env.local loader — antes de importar generate_sql para evitar side-effects.
try:
    from dotenv import load_dotenv
    load_dotenv(REPO_ROOT / '.env.local')
except ImportError:
    pass  # dotenv opcional; el script igual lee os.environ

sys.path.insert(0, str(HERE))
# Importamos las piezas reutilizables de generate_sql sin ejecutar su main().
import generate_sql as gsql  # noqa: E402

# Aceptamos cualquier .xlsm en source/. En la práctica el archivo del usuario
# se llama "TC.P3.F6 - DATOS GENERALES - Rev.01.xlsm" (con puntos y espacios).
def _find_excel() -> Path:
    matches = sorted((HERE / 'source').glob('*.xlsm'))
    if not matches:
        return HERE / 'source' / 'TC_P3_F6__DATOS_GENERALES__Rev_01.xlsm'
    return matches[0]

EXCEL_PATH = _find_excel()


# ---------------------------------------------------------------------------
# Mapeo de unidades del Excel → (symbol, name) del schema
# ---------------------------------------------------------------------------
UNIT_NAMES = {
    'uni': 'Unidad',
    'm':   'Metro',
}


# ---------------------------------------------------------------------------
# Slug del nombre de familia → catalog_families.code
# Reglas: minúsculas, sin tildes, espacios→guión, símbolos removidos,
#         guiones consecutivos colapsados, sin guiones al inicio/fin.
# ---------------------------------------------------------------------------
import re
import unicodedata


def slugify(text: str) -> str:
    # Normalize unicode → strip diacritics. NFKD descompone ñ/á/é/...
    # ñ se trata aparte (NFKD lo deja como 'n' + tilde combining, igual al resto).
    normalized = unicodedata.normalize('NFKD', text)
    ascii_text = normalized.encode('ascii', 'ignore').decode('ascii')
    # lowercase
    ascii_text = ascii_text.lower()
    # cualquier no [a-z0-9] → guión
    ascii_text = re.sub(r'[^a-z0-9]+', '-', ascii_text)
    # colapsar múltiples guiones
    ascii_text = re.sub(r'-{2,}', '-', ascii_text)
    # trim guiones extremos
    return ascii_text.strip('-')


# ---------------------------------------------------------------------------
# Lectura + validación (delega en generate_sql)
# ---------------------------------------------------------------------------

def load_excel_data() -> dict:
    if not EXCEL_PATH.exists():
        print(f"❌ No se encontró el Excel en: {EXCEL_PATH}", file=sys.stderr)
        print(
            "   Copialo a esa ruta y corré de nuevo. El archivo NO se commitea "
            "(es proprietary).",
            file=sys.stderr,
        )
        sys.exit(2)
    # Override del path hardcodeado en generate_sql.
    gsql.EXCEL_PATH = str(EXCEL_PATH)
    return gsql.read_excel_items()


def report(excel_data: dict) -> dict:
    """Imprime conteos + valida. Devuelve dict con totales."""
    print(f"Leyendo Excel: {EXCEL_PATH}")
    print(f"Hoja: {gsql.SHEET}\n")

    print(f"Familias detectadas en Excel: {len(excel_data)}")
    for fam_code, items in excel_data.items():
        marker = "🚫 SKIP" if fam_code in gsql.SKIP_FAMILIES else "       "
        print(f"  {marker}  {fam_code}: {len(items)} ítems")
    print()

    if not gsql.validate_counts(excel_data):
        sys.exit(1)
    print()

    # Conteos planeados para inserción.
    total_items = 0
    total_prices = 0
    skipped_no_unit = 0
    suppliers = set()
    brands = set()
    for fam_code, items in excel_data.items():
        if fam_code in gsql.SKIP_FAMILIES:
            continue
        for it in items:
            if not it['unit'] or it['unit'] not in UNIT_NAMES:
                skipped_no_unit += 1
                continue
            total_items += 1
            for p in it['precios']:
                total_prices += 1
                if p['supplier']:
                    suppliers.add(p['supplier'])
                if p['brand']:
                    brands.add(p['brand'])

    totals = {
        'categories': 1,
        'subcategories': 1,
        'varios_families': 1,
        'normal_families': len([f for f in gsql.FAMILY_NAMES if f not in gsql.SKIP_FAMILIES]),
        'units': len(UNIT_NAMES),
        'suppliers': len(suppliers),
        'brands': sorted(brands),
        'items': total_items,
        'prices': total_prices,
        'skipped_no_unit': skipped_no_unit,
    }

    print("=" * 75)
    print("REPORTE — a insertar si --execute")
    print("=" * 75)
    print(f"  Categorías:         {totals['categories']}  (Canalización)")
    print(f"  Subcategorías:      {totals['subcategories']}  (Canalización)")
    print(f"  Familias 'varios':  {totals['varios_families']}  (Varios Canalización)")
    print(f"  Familias 'normal':  {totals['normal_families']}")
    print(f"  Unidades:           {totals['units']}  → {list(UNIT_NAMES.keys())}")
    print(f"  Proveedores:        {totals['suppliers']}  → {sorted(suppliers)}")
    print(f"  Marcas únicas:      {len(totals['brands'])}  → {totals['brands']}")
    print(f"  catalog_items:      {totals['items']}")
    print(f"  supplier_prices:    {totals['prices']}")
    print(f"  Ítems salteados (sin unidad): {totals['skipped_no_unit']}")
    print()
    print("  Mapeo nombre → slug (code de catalog_families):")
    for fc, fn in gsql.FAMILY_NAMES.items():
        if fc in gsql.SKIP_FAMILIES:
            continue
        print(f"    {fn:50s} → {slugify(fn)}")
    return totals


# ---------------------------------------------------------------------------
# Inserción atómica vía psycopg2
# ---------------------------------------------------------------------------

def execute_import(excel_data: dict) -> dict:
    try:
        import psycopg2
        from psycopg2.extras import execute_values
    except ImportError:
        print(
            "❌ Falta psycopg2. Instalá con: "
            "python -m pip install psycopg2-binary",
            file=sys.stderr,
        )
        sys.exit(3)

    db_url = os.environ.get('DATABASE_URL')
    if not db_url:
        print(
            "❌ Falta DATABASE_URL en .env.local.\n"
            "   Obtenelo en Supabase Dashboard → Project Settings → Database\n"
            "   → 'Connection string' (URI). Usar el 'Session pooler' o\n"
            "   'Direct connection'. Pegar en .env.local como:\n"
            "     DATABASE_URL=postgres://postgres.<ref>:<pwd>@<host>:5432/postgres",
            file=sys.stderr,
        )
        sys.exit(4)

    conn = psycopg2.connect(db_url)
    conn.autocommit = False  # transacción única para todo el import

    inserted = {
        'category_id': None,
        'subcategory_id': None,
        'varios_family_id': None,
        'units': {},               # symbol → id
        'normal_families': {},     # fam_code → id
        'suppliers': {},           # name → id
        'items': 0,
        'prices': 0,
    }

    try:
        with conn.cursor() as cur:
            # 1. Org única
            cur.execute("SELECT id FROM organizations")
            rows = cur.fetchall()
            if len(rows) != 1:
                raise RuntimeError(f"Se esperaba 1 organización, hay {len(rows)}")
            org_id = rows[0][0]
            print(f"organization_id = {org_id}")

            # 2. Categoría (idempotente)
            cur.execute(
                """INSERT INTO catalog_categories (organization_id, name)
                   VALUES (%s, %s)
                   ON CONFLICT (organization_id, name) DO NOTHING
                   RETURNING id""",
                (org_id, gsql.CATEGORY_NAME),
            )
            row = cur.fetchone()
            if row:
                cat_id = row[0]
            else:
                cur.execute(
                    "SELECT id FROM catalog_categories WHERE organization_id=%s AND name=%s",
                    (org_id, gsql.CATEGORY_NAME),
                )
                cat_id = cur.fetchone()[0]
            inserted['category_id'] = cat_id

            # 3. Subcategoría interna (mismo nombre que la categoría, patrón mig 019)
            cur.execute(
                """INSERT INTO catalog_subcategories (organization_id, category_id, name, display_order)
                   VALUES (%s, %s, %s, 0)
                   ON CONFLICT (category_id, name) DO NOTHING
                   RETURNING id""",
                (org_id, cat_id, gsql.CATEGORY_NAME),
            )
            row = cur.fetchone()
            if row:
                sub_id = row[0]
            else:
                cur.execute(
                    "SELECT id FROM catalog_subcategories WHERE category_id=%s AND name=%s",
                    (cat_id, gsql.CATEGORY_NAME),
                )
                sub_id = cur.fetchone()[0]
            inserted['subcategory_id'] = sub_id

            # 4. Varios family (idempotente — replica mig 019 / actions.ts ensureVariosFamily)
            cur.execute(
                """SELECT id FROM catalog_families
                   WHERE organization_id=%s AND category_id=%s AND kind='varios'""",
                (org_id, cat_id),
            )
            row = cur.fetchone()
            if row:
                varios_id = row[0]
            else:
                cur.execute(
                    """INSERT INTO catalog_families
                       (organization_id, code, name, kind, category_id, active)
                       VALUES (%s, 'VAR-CANALIZACION', 'Varios Canalización', 'varios', %s, true)
                       RETURNING id""",
                    (org_id, cat_id),
                )
                varios_id = cur.fetchone()[0]
            inserted['varios_family_id'] = varios_id
            # link varios → subcategoría
            cur.execute(
                """INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (subcategory_id, family_id) DO NOTHING""",
                (org_id, sub_id, varios_id),
            )

            # 5. Unidades (idempotentes)
            for symbol, name in UNIT_NAMES.items():
                cur.execute(
                    """INSERT INTO catalog_units (organization_id, symbol, name)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (organization_id, symbol) DO NOTHING
                       RETURNING id""",
                    (org_id, symbol, name),
                )
                row = cur.fetchone()
                if row:
                    unit_id = row[0]
                else:
                    cur.execute(
                        "SELECT id FROM catalog_units WHERE organization_id=%s AND symbol=%s",
                        (org_id, symbol),
                    )
                    unit_id = cur.fetchone()[0]
                inserted['units'][symbol] = unit_id

            # 6. Familias normales (19) + link a subcategoría
            #    code = slug del name (decisión usuario, no códigos legacy del Excel).
            for fam_code, fam_name in gsql.FAMILY_NAMES.items():
                if fam_code in gsql.SKIP_FAMILIES:
                    continue
                slug = slugify(fam_name)
                cur.execute(
                    """INSERT INTO catalog_families
                       (organization_id, code, name, kind, category_id, active)
                       VALUES (%s, %s, %s, 'normal', %s, true)
                       ON CONFLICT (organization_id, code) DO NOTHING
                       RETURNING id""",
                    (org_id, slug, fam_name, cat_id),
                )
                row = cur.fetchone()
                if row:
                    fam_id = row[0]
                else:
                    cur.execute(
                        "SELECT id FROM catalog_families WHERE organization_id=%s AND code=%s",
                        (org_id, slug),
                    )
                    fam_id = cur.fetchone()[0]
                inserted['normal_families'][fam_code] = fam_id
                cur.execute(
                    """INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (subcategory_id, family_id) DO NOTHING""",
                    (org_id, sub_id, fam_id),
                )

            # 7. Proveedores
            all_suppliers = set()
            for fam_code, items in excel_data.items():
                if fam_code in gsql.SKIP_FAMILIES:
                    continue
                for it in items:
                    for p in it['precios']:
                        if p['supplier']:
                            all_suppliers.add(p['supplier'])
            for sup_name in sorted(all_suppliers):
                cur.execute(
                    """INSERT INTO suppliers (organization_id, name, active)
                       VALUES (%s, %s, true)
                       ON CONFLICT (organization_id, name) DO NOTHING
                       RETURNING id""",
                    (org_id, sup_name),
                )
                row = cur.fetchone()
                if row:
                    sup_id = row[0]
                else:
                    cur.execute(
                        "SELECT id FROM suppliers WHERE organization_id=%s AND name=%s",
                        (org_id, sup_name),
                    )
                    sup_id = cur.fetchone()[0]
                inserted['suppliers'][sup_name] = sup_id

            # 8. Ítems + precios
            import datetime as _dt
            default_date = _dt.date(2026, 1, 1)
            for fam_code, items in excel_data.items():
                if fam_code in gsql.SKIP_FAMILIES:
                    continue
                fam_name = gsql.FAMILY_NAMES[fam_code]
                designs = gsql.FAMILY_GENERATORS[fam_code]()
                if len(items) != len(designs):
                    raise RuntimeError(
                        f"Mismatch en {fam_code}: excel={len(items)} vs generado={len(designs)}"
                    )
                fam_id = inserted['normal_families'][fam_code]
                for idx, it in enumerate(items):
                    unit_sym = it['unit']
                    if not unit_sym or unit_sym not in UNIT_NAMES:
                        continue  # salteamos sin unidad
                    unit_id = inserted['units'][unit_sym]
                    designation = designs[idx]
                    has_prices = bool(it['precios'])
                    status = 'activo' if has_prices else 'sin_precio'
                    cur.execute(
                        """INSERT INTO catalog_items
                           (organization_id, category_id, subcategory_id, family_id, unit_id,
                            designation, cost_type, status)
                           VALUES (%s, %s, %s, %s, %s, %s, 'material', %s)
                           RETURNING id""",
                        (org_id, cat_id, sub_id, fam_id, unit_id, designation, status),
                    )
                    item_id = cur.fetchone()[0]
                    inserted['items'] += 1

                    for p in it['precios']:
                        if p['precio'] <= 0:
                            continue
                        sup_id = inserted['suppliers'][p['supplier']] if p['supplier'] else None
                        discount = p['desc'] if p['desc'] is not None else 0
                        # discount_pct está en [0, 100]; el Excel usa decimal (0.4544).
                        # Convertimos a porcentaje (45.44) si viene como fracción <= 1.
                        if discount and discount <= 1:
                            discount = float(discount) * 100
                        price_date = p['fecha'] or default_date
                        cur.execute(
                            """INSERT INTO supplier_prices
                               (organization_id, catalog_item_id, supplier_id, brand,
                                unit_price, discount_pct, currency, usd_rate, price_date, source)
                               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'oficial')""",
                            (org_id, item_id, sup_id, p['brand'],
                             p['precio'], discount, p['currency'], p['usd_rate'], price_date),
                        )
                        inserted['prices'] += 1

        conn.commit()
        print("\n✅ COMMIT exitoso.")
    except Exception as e:
        conn.rollback()
        print(f"\n❌ ROLLBACK por error: {e}", file=sys.stderr)
        raise
    finally:
        conn.close()
    return inserted


def verify(inserted: dict) -> None:
    """Queries post-import: conteos + sample joineado."""
    try:
        import psycopg2
    except ImportError:
        return
    db_url = os.environ.get('DATABASE_URL')
    if not db_url:
        return
    conn = psycopg2.connect(db_url)
    try:
        with conn.cursor() as cur:
            print("\n" + "=" * 75)
            print("VERIFICACIÓN POST-IMPORT")
            print("=" * 75)
            for t in ('catalog_categories', 'catalog_subcategories',
                      'catalog_families', 'catalog_subcategory_families',
                      'catalog_units', 'catalog_items', 'suppliers',
                      'supplier_prices'):
                cur.execute(f"SELECT count(*) FROM {t}")
                print(f"  {t:35s} = {cur.fetchone()[0]}")
            print()
            cur.execute(
                """SELECT ci.designation, cu.symbol, sp.unit_price, sp.currency,
                          sp.discount_pct, s.name AS supplier
                   FROM catalog_items ci
                   JOIN catalog_units cu ON cu.id = ci.unit_id
                   LEFT JOIN supplier_prices sp ON sp.catalog_item_id = ci.id
                   LEFT JOIN suppliers s ON s.id = sp.supplier_id
                   WHERE sp.id IS NOT NULL
                   ORDER BY random()
                   LIMIT 5"""
            )
            print("  Muestra random (5 ítems con precio):")
            for r in cur.fetchall():
                print(f"    · {r[0][:55]:55s} {r[1]} {r[3]} {r[2]} desc={r[4]} prov={r[5]}")
    finally:
        conn.close()


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main() -> None:
    parser = argparse.ArgumentParser(description='Importer CANALIZACION pilot.')
    parser.add_argument('--execute', action='store_true',
                        help='Ejecuta el import (default: dry-run, sólo reporte).')
    args = parser.parse_args()

    excel_data = load_excel_data()
    totals = report(excel_data)

    if not args.execute:
        print("\n💡 Dry-run completado. Para importar de verdad: --execute")
        return

    print("\n" + "=" * 75)
    print("EJECUTANDO IMPORT (transacción atómica)")
    print("=" * 75)
    inserted = execute_import(excel_data)
    print(f"\nResumen insertado: items={inserted['items']} prices={inserted['prices']}")
    verify(inserted)


if __name__ == '__main__':
    main()

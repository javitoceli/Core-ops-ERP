"""
run_import.py — Importador CAJAS (categoría Cajas)
==================================================

Tercera importación al catálogo desde el Excel F6. Importa hoja E-CAJAS
a una categoría 'Cajas' con 5 familias normales + 'Varios Cajas'.

Patrón heredado del script de Cables, con diferencias:
- Lectura por rango de FILAS explícito (no por block prefix), porque las
  designaciones se reescriben con un mapa manual por 'orden' (excepto IP65,
  que se autogenera reemplazando 'x' entre dígitos por '×').
- 'Cajas — Tapas' y 'Varios Cajas' provienen del MISMO bloque Excel
  (E_zCajas_Varios, filas 74-82). Se splittean por 'orden':
    orden 1-6 → Varios Cajas (kind='varios')
    orden 7-9 → Cajas — Tapas (kind='normal')
- Marcas: 'Metalurgica' y 'AG Metaluriga' (typo Excel) → 'AG Metalúrgica'.
- Proveedores: Genrod y Feyro ya existen (lookup case/whitespace insensitive).
- Unidad única: 'uni' (existe).
- Mig 031 ya aplicada → no insertamos `code` en catalog_families.

Excel fuente: mismo archivo que Canalización/Cables (no se duplica).

Modos:
- python run_import.py            # dry-run
- python run_import.py --execute  # transacción atómica
"""

from __future__ import annotations

import argparse
import datetime as _dt
import os
import re
import sys
import warnings
from collections import defaultdict
from pathlib import Path

warnings.filterwarnings('ignore')

# Windows cp1252 no soporta emojis; reconfigurar stdout/stderr a UTF-8.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8')
    except (AttributeError, Exception):
        pass

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent.parent

try:
    from dotenv import load_dotenv
    load_dotenv(REPO_ROOT / '.env.local')
except ImportError:
    pass

EXCEL_DIR = REPO_ROOT / 'scripts' / 'import' / 'canalizacion' / 'source'


def _find_excel() -> Path:
    matches = sorted(EXCEL_DIR.glob('*.xlsm'))
    if not matches:
        return EXCEL_DIR / 'TC_P3_F6__DATOS_GENERALES__Rev_01.xlsm'
    return matches[0]


EXCEL_PATH = _find_excel()
DEFAULT_DATE = _dt.date(2026, 1, 1)
DEFAULT_USD_RATE = 1425

SHEET = 'E-CAJAS'
CATEGORY_NAME = 'Cajas'
SUBCATEGORY_NAME = 'Cajas'
UNIT_NAMES = {'uni': 'Unidad'}

# Familias en el orden esperado. La última es 'varios'; las otras son 'normal'.
FAMILIES_ORDER = [
    ('Cajas PVC — Embutir',      'normal'),
    ('Cajas PVC — Pase Embutir', 'normal'),
    ('Cajas PVC — Sobreponer',   'normal'),
    ('Cajas PVC — Pase IP65',    'normal'),
    ('Cajas — Tapas',            'normal'),
    ('Varios Cajas',             'varios'),
]
VARIOS_FAMILY_NAME = 'Varios Cajas'

# ---------------------------------------------------------------------------
# Mapas explícitos por 'orden' (decididos en chat principal)
# ---------------------------------------------------------------------------

EMBUTIR_MAP = {
    1: 'Caja Embutir 5×10',
    2: 'Caja Embutir 10×10',
    3: 'Caja Embutir Mignon',
    4: 'Caja Embutir Octogonal Chica',
    5: 'Caja Embutir Octogonal Grande',
}

PASE_EMBUTIR_MAP = {
    1: 'Caja Pase Embutir 10×10',
    2: 'Caja Pase Embutir 10×16',
    3: 'Caja Pase Embutir 16×18',
    4: 'Caja Pase Embutir 18×25',
    5: 'Caja Pase Embutir 18×32',
    6: 'Caja Pase Embutir 25×30',
    7: 'Caja Pase Embutir 25×42',
    8: 'Caja Pase Embutir 32×42',
}

SOBREPONER_MAP = {
    1: 'Caja Sobreponer Rectangular — Gris',
    2: 'Caja Sobreponer Rectangular — Blanca',
    3: 'Caja Sobreponer Octogonal c/Tapa — Gris',
    4: 'Caja Sobreponer Cuadrada c/Tapa — Gris (85×85×45)',
    5: 'Caja Sobreponer Cuadrada c/Tapa — Blanca (85×85×45)',
    6: 'Caja Sobreponer Monoblock Rectangular — Gris',
    7: 'Caja Sobreponer Monoblock Rectangular — Blanca',
}

# Bloque mixto Varios + Tapas (filas 74-82). (family_name, designation)
VARIOS_TAPAS_MAP = {
    1: ('Varios Cajas',   'Caja Toma 200A c/3 Bases NH T1'),
    2: ('Varios Cajas',   'Caja Medidor Trifásica c/Reset'),
    3: ('Varios Cajas',   'Caja Pase Chapa 10×10 c/Tapa'),
    4: ('Varios Cajas',   'Caja Pase Chapa 20×20 c/Tapa'),
    5: ('Varios Cajas',   'Caja Aluminio 5×10'),
    6: ('Varios Cajas',   'Caja Octogonal Metálica Galvanizada 80×80'),
    7: ('Cajas — Tapas',  'Tapa Ciega p/Caja Rectangular'),
    8: ('Cajas — Tapas',  'Tapa Ciega p/Caja Mignon'),
    9: ('Cajas — Tapas',  'Tapa Ciega p/Caja Octogonal Grande'),
}

# Rangos de filas → callable que devuelve (family_name, designation)
def _embutir_row(orden, raw):       return ('Cajas PVC — Embutir',      EMBUTIR_MAP[orden])
def _pase_embutir_row(orden, raw):  return ('Cajas PVC — Pase Embutir', PASE_EMBUTIR_MAP[orden])
def _sobreponer_row(orden, raw):    return ('Cajas PVC — Sobreponer',   SOBREPONER_MAP[orden])

_IP65_X_RE = re.compile(r'(?<=\d)\s*[xX]\s*(?=\d)')

def _ip65_row(orden, raw):
    desig = _IP65_X_RE.sub('×', raw.strip())
    return ('Cajas PVC — Pase IP65', desig)

def _varios_tapas_row(orden, raw):
    return VARIOS_TAPAS_MAP[orden]

ROW_RANGES = [
    (range(11, 16), _embutir_row),
    (range(21, 29), _pase_embutir_row),
    (range(34, 41), _sobreponer_row),
    (range(46, 69), _ip65_row),
    (range(74, 83), _varios_tapas_row),
]


def row_dispatch(row_num: int, orden: int, raw: str):
    """Devuelve (family_name, designation) o None si la fila está fuera de
    rango / sin mapeo (ej. fila 83 con orden=10 sin descripción)."""
    for rng, fn in ROW_RANGES:
        if row_num in rng:
            try:
                return fn(orden, raw)
            except KeyError:
                return None
    return None


# ---------------------------------------------------------------------------
# Normalización supplier / brand
# ---------------------------------------------------------------------------

SUPPLIER_NORMALIZATION = {
    'genrod': 'Genrod',
    'feyro':  'Feyro',
}

BRAND_NORMALIZATION = {
    'genrod':         'Genrod',
    'metalurgica':    'AG Metalúrgica',
    'ag metaluriga':  'AG Metalúrgica',
    'gabexel':        'Gabexel',
    'daisa':          'Daisa',
}


def normalize_supplier(raw):
    if not raw or not isinstance(raw, str):
        return None
    key = raw.strip().lower()
    if not key:
        return None
    return SUPPLIER_NORMALIZATION.get(key, raw.strip())


def normalize_brand(raw):
    if not raw or not isinstance(raw, str):
        return None
    key = raw.strip().lower()
    if not key:
        return None
    return BRAND_NORMALIZATION.get(key, raw.strip())


# ---------------------------------------------------------------------------
# Lectura del Excel
# ---------------------------------------------------------------------------

def read_excel_rows():
    """Devuelve lista de tuplas (row_num, orden, designation_raw, unit, precios)."""
    try:
        from openpyxl import load_workbook
    except ImportError:
        print("❌ Falta openpyxl. Instalá con: python -m pip install openpyxl", file=sys.stderr)
        sys.exit(3)

    wb = load_workbook(EXCEL_PATH, data_only=True, read_only=True)
    ws = wb[SHEET]
    out = []
    for row_num, row in enumerate(ws.iter_rows(values_only=True), start=1):
        c2 = row[1] if len(row) > 1 else None  # Orden
        c3 = row[2] if len(row) > 2 else None  # Items
        if not isinstance(c2, (int, float)):
            continue
        if not (isinstance(c3, str) and len(c3.strip()) > 3):
            continue
        unit = row[3] if len(row) > 3 else None
        if unit and isinstance(unit, str):
            unit = unit.strip()
        precios = []
        # 3 bloques de proveedor: cols 4-10, 11-17, 18-24
        for start in (4, 11, 18):
            if len(row) <= start + 6:
                continue
            prov   = row[start]
            desc   = row[start + 1]
            brand  = row[start + 2]
            precio = row[start + 3]
            moneda = row[start + 4]
            fecha  = row[start + 6]
            sup = normalize_supplier(prov)
            if not sup:
                continue
            if not isinstance(precio, (int, float)) or precio <= 0:
                continue
            currency = 'ARS'
            usd_rate = None
            if isinstance(moneda, str) and 'U$D' in moneda.upper().replace('USD', 'U$D'):
                currency = 'USD'
                usd_rate = DEFAULT_USD_RATE
            disc = None
            if isinstance(desc, (int, float)) and desc > 0:
                disc = float(desc)
            fdate = None
            if isinstance(fecha, _dt.datetime):
                fdate = fecha.date()
            precios.append({
                'supplier': sup,
                'desc': disc,
                'brand': normalize_brand(brand),
                'precio': float(precio),
                'currency': currency,
                'usd_rate': usd_rate,
                'fecha': fdate,
            })
        out.append((row_num, int(c2), c3.strip(), unit, precios))
    wb.close()
    return out


# ---------------------------------------------------------------------------
# Plan
# ---------------------------------------------------------------------------

def build_plan() -> dict:
    plan = {
        'items_by_family': defaultdict(list),
        'suppliers': set(),
        'brands': set(),
        'unmapped_rows': [],          # fila Excel sin mapeo
        'skipped_no_unit': [],
        'skipped_bad_unit': [],
        'total_items': 0,
        'total_prices': 0,
    }
    for row_num, orden, raw, unit, precios in read_excel_rows():
        mapped = row_dispatch(row_num, orden, raw)
        if mapped is None:
            plan['unmapped_rows'].append((row_num, orden, raw))
            continue
        family_name, designation = mapped
        if not unit:
            plan['skipped_no_unit'].append((row_num, designation))
            continue
        if unit not in UNIT_NAMES:
            plan['skipped_bad_unit'].append((row_num, designation, unit))
            continue
        plan['items_by_family'][family_name].append({
            'orden': orden,
            'designation': designation,
            'designation_raw': raw,
            'unit': unit,
            'precios': precios,
        })
        plan['total_items'] += 1
        for p in precios:
            plan['total_prices'] += 1
            if p['supplier']:
                plan['suppliers'].add(p['supplier'])
            if p['brand']:
                plan['brands'].add(p['brand'])
    return plan


# Conteos esperados (vienen del spec de producto)
EXPECTED_COUNTS = {
    'Cajas PVC — Embutir':       5,
    'Cajas PVC — Pase Embutir':  8,
    'Cajas PVC — Sobreponer':    7,
    'Cajas PVC — Pase IP65':    23,
    'Cajas — Tapas':             3,
    'Varios Cajas':              6,
}
EXPECTED_TOTAL_ITEMS = sum(EXPECTED_COUNTS.values())  # 52
EXPECTED_TOTAL_PRICES = 52


def print_report(plan: dict) -> None:
    print("=" * 75)
    print(f"PLAN DE IMPORT — categoría '{CATEGORY_NAME}'")
    print(f"Excel: {EXCEL_PATH}")
    print(f"Hoja:  {SHEET}")
    print("=" * 75)

    print("\nFamilias (esperado vs detectado):")
    all_ok = True
    for fam, _kind in FAMILIES_ORDER:
        got = len(plan['items_by_family'].get(fam, []))
        expected = EXPECTED_COUNTS.get(fam, 0)
        mark = '✅' if got == expected else '❌'
        if got != expected:
            all_ok = False
        with_prices = sum(1 for it in plan['items_by_family'].get(fam, []) if it['precios'])
        print(f"  {mark} {fam:40s} esperado={expected:3d}  detectado={got:3d}  con-precio={with_prices}")

    print(f"\nTotales:")
    print(f"  catalog_items:   esperado={EXPECTED_TOTAL_ITEMS}  detectado={plan['total_items']}")
    print(f"  supplier_prices: esperado={EXPECTED_TOTAL_PRICES}  detectado={plan['total_prices']}")

    print(f"\nProveedores únicos detectados ({len(plan['suppliers'])}):")
    for s in sorted(plan['suppliers']):
        print(f"  · {s}")

    print(f"\nMarcas únicas detectadas ({len(plan['brands'])}):")
    for b in sorted(plan['brands']):
        print(f"  · {b}")

    if plan['unmapped_rows']:
        print(f"\n⚠️  Filas sin mapeo ({len(plan['unmapped_rows'])}):")
        for rn, o, raw in plan['unmapped_rows']:
            print(f"  · fila {rn}, orden={o}: {raw!r}")

    if plan['skipped_no_unit']:
        print(f"\n⚠️  Ítems salteados por unidad vacía ({len(plan['skipped_no_unit'])}):")
        for rn, d in plan['skipped_no_unit']:
            print(f"  · fila {rn}: {d!r}")

    if plan['skipped_bad_unit']:
        print(f"\n⚠️  Ítems salteados por unidad desconocida ({len(plan['skipped_bad_unit'])}):")
        for rn, d, u in plan['skipped_bad_unit']:
            print(f"  · fila {rn}: {d!r} unit={u!r}")

    # Muestra de designaciones por familia (primeras 3 de cada)
    print("\nMuestra de designaciones generadas:")
    for fam, _kind in FAMILIES_ORDER:
        items = plan['items_by_family'].get(fam, [])
        if not items:
            continue
        print(f"  [{fam}]")
        for it in items[:3]:
            print(f"    · {it['designation']}")
        if len(items) > 3:
            print(f"    ... y {len(items) - 3} más")

    if not all_ok:
        print("\n❌ Hay desfasajes de conteo. Revisar antes de --execute.")


# ---------------------------------------------------------------------------
# Ejecución contra DB
# ---------------------------------------------------------------------------

def execute_import(plan: dict) -> dict:
    try:
        import psycopg2
    except ImportError:
        print("❌ Falta psycopg2. Instalá con: python -m pip install psycopg2-binary",
              file=sys.stderr)
        sys.exit(3)

    db_url = os.environ.get('DATABASE_URL')
    if not db_url:
        print("❌ Falta DATABASE_URL en .env.local.", file=sys.stderr)
        sys.exit(4)

    conn = psycopg2.connect(db_url)
    conn.autocommit = False

    summary = {
        'category': {'reused': False, 'id': None},
        'subcategory': {'reused': False, 'id': None},
        'units_reused': 0,
        'units_inserted': 0,
        'normal_families_inserted': 0,
        'normal_families_reused': 0,
        'varios_inserted': False,
        'varios_reused': False,
        'varios_id': None,
        'suppliers_reused': [],
        'suppliers_inserted': [],
        'items_inserted': 0,
        'items_reused': 0,
        'prices_inserted': 0,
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

            # 2. Categoría Cajas
            cur.execute(
                """INSERT INTO catalog_categories (organization_id, name)
                   VALUES (%s, %s)
                   ON CONFLICT (organization_id, name) DO NOTHING
                   RETURNING id""",
                (org_id, CATEGORY_NAME),
            )
            row = cur.fetchone()
            if row:
                cat_id = row[0]
                summary['category']['reused'] = False
            else:
                cur.execute(
                    "SELECT id FROM catalog_categories WHERE organization_id=%s AND name=%s",
                    (org_id, CATEGORY_NAME),
                )
                cat_id = cur.fetchone()[0]
                summary['category']['reused'] = True
            summary['category']['id'] = cat_id

            # 3. Subcategoría Cajas
            cur.execute(
                """INSERT INTO catalog_subcategories (organization_id, category_id, name, display_order)
                   VALUES (%s, %s, %s, 0)
                   ON CONFLICT (category_id, name) DO NOTHING
                   RETURNING id""",
                (org_id, cat_id, SUBCATEGORY_NAME),
            )
            row = cur.fetchone()
            if row:
                sub_id = row[0]
                summary['subcategory']['reused'] = False
            else:
                cur.execute(
                    "SELECT id FROM catalog_subcategories WHERE category_id=%s AND name=%s",
                    (cat_id, SUBCATEGORY_NAME),
                )
                sub_id = cur.fetchone()[0]
                summary['subcategory']['reused'] = True
            summary['subcategory']['id'] = sub_id

            # 4. Unidad 'uni' (reusa de Canalización si ya existe)
            unit_ids = {}
            for symbol, name in UNIT_NAMES.items():
                cur.execute(
                    "SELECT id FROM catalog_units WHERE organization_id=%s AND symbol=%s",
                    (org_id, symbol),
                )
                row = cur.fetchone()
                if row:
                    unit_ids[symbol] = row[0]
                    summary['units_reused'] += 1
                else:
                    cur.execute(
                        """INSERT INTO catalog_units (organization_id, symbol, name)
                           VALUES (%s, %s, %s) RETURNING id""",
                        (org_id, symbol, name),
                    )
                    unit_ids[symbol] = cur.fetchone()[0]
                    summary['units_inserted'] += 1

            # 5. Familias en orden (1 'varios' + 5 'normal'). Idempotente.
            family_ids = {}
            for fam_name, kind in FAMILIES_ORDER:
                if kind == 'varios':
                    cur.execute(
                        """SELECT id FROM catalog_families
                           WHERE organization_id=%s AND category_id=%s AND kind='varios'""",
                        (org_id, cat_id),
                    )
                    row = cur.fetchone()
                    if row:
                        fam_id = row[0]
                        summary['varios_reused'] = True
                    else:
                        cur.execute(
                            """INSERT INTO catalog_families
                               (organization_id, name, kind, category_id, active)
                               VALUES (%s, %s, 'varios', %s, true) RETURNING id""",
                            (org_id, fam_name, cat_id),
                        )
                        fam_id = cur.fetchone()[0]
                        summary['varios_inserted'] = True
                    summary['varios_id'] = fam_id
                else:
                    cur.execute(
                        """SELECT id FROM catalog_families
                           WHERE organization_id=%s AND category_id=%s
                             AND lower(trim(name))=lower(trim(%s))""",
                        (org_id, cat_id, fam_name),
                    )
                    row = cur.fetchone()
                    if row:
                        fam_id = row[0]
                        summary['normal_families_reused'] += 1
                    else:
                        cur.execute(
                            """INSERT INTO catalog_families
                               (organization_id, name, kind, category_id, active)
                               VALUES (%s, %s, 'normal', %s, true) RETURNING id""",
                            (org_id, fam_name, cat_id),
                        )
                        fam_id = cur.fetchone()[0]
                        summary['normal_families_inserted'] += 1
                family_ids[fam_name] = fam_id
                # link a subcategoría
                cur.execute(
                    """INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (subcategory_id, family_id) DO NOTHING""",
                    (org_id, sub_id, fam_id),
                )

            # 6. Suppliers (reusa Genrod y Feyro)
            supplier_ids = {}
            for sup_name in sorted(plan['suppliers']):
                cur.execute(
                    """SELECT id, name FROM suppliers
                       WHERE organization_id=%s
                         AND lower(trim(name))=lower(trim(%s))""",
                    (org_id, sup_name),
                )
                row = cur.fetchone()
                if row:
                    supplier_ids[sup_name] = row[0]
                    summary['suppliers_reused'].append(f'{sup_name} (existente: {row[1]!r})')
                else:
                    cur.execute(
                        """INSERT INTO suppliers (organization_id, name, active)
                           VALUES (%s, %s, true) RETURNING id""",
                        (org_id, sup_name),
                    )
                    supplier_ids[sup_name] = cur.fetchone()[0]
                    summary['suppliers_inserted'].append(sup_name)

            # 7. catalog_items + supplier_prices
            for fam_name, _kind in FAMILIES_ORDER:
                fam_id = family_ids[fam_name]
                for it in plan['items_by_family'].get(fam_name, []):
                    unit_id = unit_ids[it['unit']]
                    designation = it['designation']
                    cur.execute(
                        """SELECT id FROM catalog_items
                           WHERE family_id=%s AND unit_id=%s
                             AND lower(trim(designation))=lower(trim(%s))""",
                        (fam_id, unit_id, designation),
                    )
                    row = cur.fetchone()
                    if row:
                        item_id = row[0]
                        summary['items_reused'] += 1
                    else:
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
                        summary['items_inserted'] += 1
                    for p in it['precios']:
                        if p['precio'] <= 0:
                            continue
                        sup_id = supplier_ids[p['supplier']]
                        discount = p['desc'] if p['desc'] is not None else 0
                        if discount and discount <= 1:
                            discount = float(discount) * 100
                        price_date = p['fecha'] or DEFAULT_DATE
                        cur.execute(
                            """INSERT INTO supplier_prices
                               (organization_id, catalog_item_id, supplier_id, brand,
                                unit_price, discount_pct, currency, usd_rate, price_date, source)
                               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'oficial')""",
                            (org_id, item_id, sup_id, p['brand'],
                             p['precio'], discount, p['currency'], p['usd_rate'], price_date),
                        )
                        summary['prices_inserted'] += 1

        conn.commit()
        print("\n✅ COMMIT exitoso.")
    except Exception as e:
        conn.rollback()
        print(f"\n❌ ROLLBACK por error: {e}", file=sys.stderr)
        raise
    finally:
        conn.close()
    return summary


def verify(_summary: dict) -> None:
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
            print("VERIFICACIÓN POST-COMMIT")
            print("=" * 75)
            cur.execute("""
                SELECT cc.name, COUNT(DISTINCT cf.id) AS fams, COUNT(DISTINCT ci.id) AS items
                FROM catalog_categories cc
                LEFT JOIN catalog_families cf ON cf.category_id = cc.id
                LEFT JOIN catalog_items ci ON ci.category_id = cc.id
                GROUP BY cc.name ORDER BY cc.name
            """)
            for r in cur.fetchall():
                print(f"  Categoría {r[0]!r}: familias={r[1]}, ítems={r[2]}")
            cur.execute("""
                SELECT cf.name, COUNT(ci.id)
                FROM catalog_families cf
                JOIN catalog_categories cc ON cc.id = cf.category_id
                LEFT JOIN catalog_items ci ON ci.family_id = cf.id
                WHERE cc.name = %s
                GROUP BY cf.name ORDER BY cf.name
            """, (CATEGORY_NAME,))
            print(f"  Familias en '{CATEGORY_NAME}':")
            for r in cur.fetchall():
                print(f"    · {r[0]:40s} ítems={r[1]}")
            cur.execute("SELECT COUNT(*) FROM supplier_prices")
            print(f"  supplier_prices total: {cur.fetchone()[0]}")
            cur.execute("SELECT name FROM suppliers ORDER BY name")
            print("  suppliers en DB:", [r[0] for r in cur.fetchall()])
            print(f"\n  Muestra random (5 ítems Cajas con precio):")
            cur.execute("""
                SELECT ci.designation, cu.symbol, sp.unit_price, sp.currency,
                       sp.discount_pct, s.name AS supplier, sp.brand
                FROM catalog_items ci
                JOIN catalog_categories cc ON cc.id = ci.category_id
                JOIN catalog_units cu ON cu.id = ci.unit_id
                JOIN supplier_prices sp ON sp.catalog_item_id = ci.id
                LEFT JOIN suppliers s ON s.id = sp.supplier_id
                WHERE cc.name = %s
                ORDER BY random() LIMIT 5
            """, (CATEGORY_NAME,))
            for r in cur.fetchall():
                print(f"    · {r[0][:55]:55s} {r[1]} {r[3]} {r[2]} desc={r[4]} prov={r[5]} marca={r[6]}")
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description='Importer CAJAS.')
    parser.add_argument('--execute', action='store_true',
                        help='Ejecuta el import (default: dry-run, sin tocar DB).')
    args = parser.parse_args()

    if not EXCEL_PATH.exists():
        print(f"❌ Excel no encontrado: {EXCEL_PATH}", file=sys.stderr)
        sys.exit(2)

    plan = build_plan()
    print_report(plan)

    if plan['unmapped_rows']:
        print("\n❌ Hay filas sin mapeo. Abortando.", file=sys.stderr)
        sys.exit(5)

    if not args.execute:
        print("\n💡 Dry-run completado. Para importar de verdad: --execute")
        return

    # Guard: si conteos no matchean, no ejecuto.
    mismatch = False
    for fam, _kind in FAMILIES_ORDER:
        got = len(plan['items_by_family'].get(fam, []))
        if got != EXPECTED_COUNTS.get(fam, 0):
            mismatch = True
            break
    if mismatch:
        print("\n❌ Conteos no coinciden con lo esperado. Abortando --execute.", file=sys.stderr)
        sys.exit(6)

    print("\n" + "=" * 75)
    print("EJECUTANDO IMPORT (transacción atómica)")
    print("=" * 75)
    summary = execute_import(plan)

    print("\nResumen de inserts:")
    print(f"  categoría:          {'reusada' if summary['category']['reused'] else 'INSERT'}")
    print(f"  subcategoría:       {'reusada' if summary['subcategory']['reused'] else 'INSERT'}")
    print(f"  unidades:           reusadas={summary['units_reused']}, insertadas={summary['units_inserted']}")
    print(f"  familias normales:  insertadas={summary['normal_families_inserted']}, reusadas={summary['normal_families_reused']}")
    print(f"  Varios Cajas:       {'INSERT' if summary['varios_inserted'] else 'reusada'}")
    print(f"  suppliers reusados: {summary['suppliers_reused']}")
    print(f"  suppliers nuevos:   {summary['suppliers_inserted']}")
    print(f"  catalog_items:      insertados={summary['items_inserted']}, reusados={summary['items_reused']}")
    print(f"  supplier_prices:    insertados={summary['prices_inserted']}")

    verify(summary)


if __name__ == '__main__':
    main()

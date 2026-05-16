"""
run_import.py — Importador CABLES (categoría Cables = AL + CU)
==============================================================

Segunda importación al catálogo desde el Excel F6. Importa hojas
C-ALUMINIO + C-COBRE en UNA sola categoría "Cables" con 20 familias
normales (10 AL + 10 CU) + "Varios Cables" auto-creada.

Excel fuente:
    scripts/import/canalizacion/source/TC.P3.F6 - DATOS GENERALES - Rev.01.xlsm
(no se duplica acá; es el mismo archivo del piloto Canalización).

Cambios desde Canalización:
- Mig 031 dropeó catalog_families.code → este script ya no inserta `code`,
  sólo `name` + `category_id`. Unicidad por (org, category_id, lower(trim(name))).
- Reutiliza catalog_units (m, Unidad), suppliers existentes (Feyro), categoría
  inexistente (Cables) y subcategoría inexistente.

Normalizaciones aplicadas:
- Designación: trim, collapse espacios, r'\s*-\s*' → ' — ' (em-dash con espacios).
- SUBT., UNIPOLAR/.../PENTAPOLAR, V/A, LS0H, X/x: NO se transforman.
- Proveedores: trim. "Radielectron" (typo) → "Radioelectron". "Feyro"
  matchea case/whitespace-insensitive con el ya existente.
- Marcas: "Wentick"/"Wentinck" → "Wentinck". Resto tal cual.

Idempotencia:
- Categoría, subcategoría, familias (normales + varios), suppliers, units:
  busca antes de insertar (lookup case/whitespace insensitive donde aplica).
- catalog_items: busca por (family_id, unit_id, lower(trim(designation))).
- supplier_prices: siempre INSERT (no hay unique constraint).

Modos:
- python run_import.py                # dry-run: lee, valida, reporta, no toca DB.
- python run_import.py --execute      # ejecuta dentro de una transacción única.

Requisitos: openpyxl, psycopg2-binary, python-dotenv. DATABASE_URL en .env.local.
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

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent.parent

try:
    from dotenv import load_dotenv
    load_dotenv(REPO_ROOT / '.env.local')
except ImportError:
    pass

# Excel está en el directorio de canalización (mismo archivo); no se duplica.
EXCEL_DIR = REPO_ROOT / 'scripts' / 'import' / 'canalizacion' / 'source'


def _find_excel() -> Path:
    matches = sorted(EXCEL_DIR.glob('*.xlsm'))
    if not matches:
        return EXCEL_DIR / 'TC_P3_F6__DATOS_GENERALES__Rev_01.xlsm'
    return matches[0]


EXCEL_PATH = _find_excel()
DEFAULT_DATE = _dt.date(2026, 1, 1)
DEFAULT_USD_RATE = 1425  # mismo Excel CATEGORIAS

CATEGORY_NAME = 'Cables'
SUBCATEGORY_NAME = 'Cables'  # patrón: subcategoría interna con mismo nombre

# ---------------------------------------------------------------------------
# Mapeo: bloque Excel → familia destino (name, sin code; mig 031)
# ---------------------------------------------------------------------------

FAMILY_MAP = {
    # ALUMINIO (hoja C-ALUMINIO)
    'C_Cable_AL_01_UNI':              'Cable Unipolar AL',
    'C_Cable_AL_02_LS0H':             'Cable Unipolar AL LS0H',
    'C_Cable_AL_03_VA':               'Cable Unipolar AL V/A',
    'C_Cable_AL_04_VA_LS0H':          'Cable Unipolar AL V/A LS0H',
    'C_Cable_AL_05_SUBT_UNIPOLAR':    'Cable Subterráneo AL Unipolar',
    'C_Cable_AL_06_SUBT_BIPOLAR':     'Cable Subterráneo AL Bipolar',
    'C_Cable_AL_07_SUBT_TRIPOLAR':    'Cable Subterráneo AL Tripolar',
    'C_Cable_AL_08_SUBT_TETRAPOLAR':  'Cable Subterráneo AL Tetrapolar',
    'C_Cable_AL_09_SUBT_PENTAPOLAR':  'Cable Subterráneo AL Pentapolar',
    'C_Cable_AL_10_SUBT_LS0H':        'Cable Subterráneo AL LS0H',
    # COBRE (hoja C-COBRE)
    'C_Cable_CU_01_UNI':              'Cable Unipolar CU',
    'C_Cable_CU_02_LS0H':             'Cable Unipolar CU LS0H',
    'C_Cable_CU_03_VA':               'Cable Unipolar CU V/A',
    'C_Cable_CU_04_VA_LS0H':          'Cable Unipolar CU V/A LS0H',
    'C_Cable_CU_05_SUBT_UNIPOLAR':    'Cable Subterráneo CU Unipolar',
    'C_Cable_CU_06_SUBT_BIPOLAR':     'Cable Subterráneo CU Bipolar',
    'C_Cable_CU_07_SUBT_TRIPOLAR':    'Cable Subterráneo CU Tripolar',
    'C_Cable_CU_08_SUBT_TETRAPOLAR':  'Cable Subterráneo CU Tetrapolar',
    'C_Cable_CU_09_SUBT_PENTAPOLAR':  'Cable Subterráneo CU Pentapolar',
    'C_Cable_CU_10_SUBT_LS0H':        'Cable Subterráneo CU LS0H',
}

# Bloque que routea ítems sueltos a Varios Cables (no a una familia normal).
VARIOS_BLOCK = 'C_zCable_Varios'
VARIOS_FAMILY_NAME = 'Varios Cables'

SHEETS = ['C-ALUMINIO', 'C-COBRE']

UNIT_NAMES = {'uni': 'Unidad', 'm': 'Metro'}

# ---------------------------------------------------------------------------
# Normalización supplier / brand
# ---------------------------------------------------------------------------

SUPPLIER_NORMALIZATION = {
    # key lower(trim(raw)) → canónico
    'feyro':         'Feyro',
    'radielectron':  'Radioelectron',  # typo del Excel
    'radioelectron': 'Radioelectron',
}

BRAND_NORMALIZATION = {
    'wentick':  'Wentinck',
    'wentinck': 'Wentinck',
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
# Normalización designación
# ---------------------------------------------------------------------------

_DASH_RE = re.compile(r'\s*-\s*')
_WS_RE = re.compile(r'\s+')


def normalize_designation(raw: str) -> str:
    s = raw.strip()
    # `\s*-\s*` → ` — ` (em-dash con un único espacio a cada lado).
    s = _DASH_RE.sub(' — ', s)
    # Colapsar espacios múltiples (puede haber doble espacio en LS0H rows).
    s = _WS_RE.sub(' ', s).strip()
    return s


# ---------------------------------------------------------------------------
# Lectura del Excel — devuelve {block_code: [items]}
# ---------------------------------------------------------------------------

def read_excel_items(sheetname: str) -> dict:
    try:
        from openpyxl import load_workbook
    except ImportError:
        print("❌ Falta openpyxl. Instalá con: python -m pip install openpyxl",
              file=sys.stderr)
        sys.exit(3)

    wb = load_workbook(EXCEL_PATH, data_only=True, read_only=True)
    ws = wb[sheetname]
    out = defaultdict(list)
    current = None
    for row in ws.iter_rows(values_only=True):
        c2 = row[1] if len(row) > 1 else None  # Orden
        c3 = row[2] if len(row) > 2 else None  # Items / block code
        # Block header row: col2 starts with 'C_' (mismo patrón que canalización
        # con prefijo 'B_').
        if c3 and isinstance(c3, str) and c3.strip().startswith('C_') and '_' in c3.strip():
            current = c3.strip()
            continue
        if not current:
            continue
        # Item row: col1 numérico (Orden) + col2 con designación > 3 chars.
        if not (isinstance(c2, (int, float)) and c3 and isinstance(c3, str) and len(c3.strip()) > 3):
            continue
        unit = row[3] if len(row) > 3 else None  # col3 Unidad
        if unit and isinstance(unit, str):
            unit = unit.strip()
        precios = []
        # Tres bloques de proveedor: cols 4, 11, 18 (mismo layout que canalización).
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
        out[current].append({
            'orden': int(c2),
            'designacion_raw': c3.strip(),
            'designation': normalize_designation(c3),
            'unit': unit,
            'precios': precios,
        })
    wb.close()
    return dict(out)


# ---------------------------------------------------------------------------
# Reporte
# ---------------------------------------------------------------------------

def build_plan() -> dict:
    """Lee ambas hojas y arma el plan completo de inserción (sin tocar DB)."""
    plan = {
        'items_by_family': defaultdict(list),  # family_name → [item dicts]
        'suppliers': set(),
        'brands': set(),
        'unknown_blocks': [],                  # blocks Excel sin mapeo
        'skipped_no_unit': [],
        'skipped_bad_unit': [],
        'total_items': 0,
        'total_prices': 0,
    }

    for sheet in SHEETS:
        data = read_excel_items(sheet)
        for block_code, items in data.items():
            if block_code == VARIOS_BLOCK:
                family_name = VARIOS_FAMILY_NAME
            elif block_code in FAMILY_MAP:
                family_name = FAMILY_MAP[block_code]
            else:
                plan['unknown_blocks'].append((sheet, block_code, len(items)))
                continue
            for it in items:
                if not it['unit']:
                    plan['skipped_no_unit'].append((sheet, block_code, it['designation']))
                    continue
                if it['unit'] not in UNIT_NAMES:
                    plan['skipped_bad_unit'].append((sheet, block_code, it['designation'], it['unit']))
                    continue
                plan['items_by_family'][family_name].append(it)
                plan['total_items'] += 1
                for p in it['precios']:
                    plan['total_prices'] += 1
                    if p['supplier']:
                        plan['suppliers'].add(p['supplier'])
                    if p['brand']:
                        plan['brands'].add(p['brand'])
    return plan


def print_report(plan: dict) -> None:
    print("=" * 75)
    print(f"PLAN DE IMPORT — categoría '{CATEGORY_NAME}'")
    print(f"Excel: {EXCEL_PATH}")
    print(f"Hojas: {', '.join(SHEETS)}")
    print("=" * 75)

    if plan['unknown_blocks']:
        print("\n❌ Bloques Excel sin mapeo (PARAR):")
        for sh, bc, n in plan['unknown_blocks']:
            print(f"  · {sh} / {bc}: {n} ítems")
        return

    print(f"\nFamilias con ítems ({len(plan['items_by_family'])}):")
    # Mantengo orden: primero AL en orden de FAMILY_MAP, luego CU, luego Varios.
    expected_order = [v for v in FAMILY_MAP.values()] + [VARIOS_FAMILY_NAME]
    seen = set()
    for fam in expected_order:
        if fam in plan['items_by_family']:
            count = len(plan['items_by_family'][fam])
            with_prices = sum(1 for it in plan['items_by_family'][fam] if it['precios'])
            print(f"  · {fam:42s} {count:3d} ítems  ({with_prices} con precio)")
            seen.add(fam)
    extras = [f for f in plan['items_by_family'] if f not in seen]
    for fam in extras:
        count = len(plan['items_by_family'][fam])
        print(f"  · {fam:42s} {count:3d} ítems  (sin mapeo en expected_order)")

    print(f"\nTotales:")
    print(f"  catalog_items:   {plan['total_items']}")
    print(f"  supplier_prices: {plan['total_prices']}")

    print(f"\nProveedores únicos detectados ({len(plan['suppliers'])}):")
    for s in sorted(plan['suppliers']):
        print(f"  · {s}")

    print(f"\nMarcas únicas detectadas ({len(plan['brands'])}):")
    for b in sorted(plan['brands']):
        print(f"  · {b}")

    if plan['skipped_no_unit']:
        print(f"\n⚠️  Ítems salteados por unidad vacía ({len(plan['skipped_no_unit'])}):")
        for sh, bc, d in plan['skipped_no_unit'][:5]:
            print(f"  · {sh}/{bc}: {d!r}")
        if len(plan['skipped_no_unit']) > 5:
            print(f"  ... y {len(plan['skipped_no_unit']) - 5} más")

    if plan['skipped_bad_unit']:
        print(f"\n⚠️  Ítems salteados por unidad desconocida ({len(plan['skipped_bad_unit'])}):")
        for sh, bc, d, u in plan['skipped_bad_unit'][:5]:
            print(f"  · {sh}/{bc}: {d!r} unit={u!r}")
        if len(plan['skipped_bad_unit']) > 5:
            print(f"  ... y {len(plan['skipped_bad_unit']) - 5} más")


# ---------------------------------------------------------------------------
# Ejecución contra DB (psycopg2, transacción atómica)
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

            # 2. Categoría Cables (idempotente por unique (org, name))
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

            # 3. Subcategoría Cables (unique (category_id, name))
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

            # 4. Unidades (reutiliza m + Unidad si ya están de Canalización)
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
                           VALUES (%s, %s, %s)
                           RETURNING id""",
                        (org_id, symbol, name),
                    )
                    unit_ids[symbol] = cur.fetchone()[0]
                    summary['units_inserted'] += 1

            # 5. Varios Cables (idempotente — partial index ya garantiza unicidad)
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
                       (organization_id, name, kind, category_id, active)
                       VALUES (%s, %s, 'varios', %s, true)
                       RETURNING id""",
                    (org_id, VARIOS_FAMILY_NAME, cat_id),
                )
                varios_id = cur.fetchone()[0]
                summary['varios_inserted'] = True
            summary['varios_id'] = varios_id
            cur.execute(
                """INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (subcategory_id, family_id) DO NOTHING""",
                (org_id, sub_id, varios_id),
            )

            # 6. Familias normales (20). Idempotente por (org, category_id,
            #    lower(trim(name))) — mig 031 unique.
            family_ids = {VARIOS_FAMILY_NAME: varios_id}
            for fam_name in FAMILY_MAP.values():
                cur.execute(
                    """SELECT id FROM catalog_families
                       WHERE organization_id=%s
                         AND category_id=%s
                         AND lower(trim(name))=lower(trim(%s))""",
                    (org_id, cat_id, fam_name),
                )
                row = cur.fetchone()
                if row:
                    family_ids[fam_name] = row[0]
                    summary['normal_families_reused'] += 1
                else:
                    cur.execute(
                        """INSERT INTO catalog_families
                           (organization_id, name, kind, category_id, active)
                           VALUES (%s, %s, 'normal', %s, true)
                           RETURNING id""",
                        (org_id, fam_name, cat_id),
                    )
                    family_ids[fam_name] = cur.fetchone()[0]
                    summary['normal_families_inserted'] += 1
                # link a subcategoría
                cur.execute(
                    """INSERT INTO catalog_subcategory_families (organization_id, subcategory_id, family_id)
                       VALUES (%s, %s, %s)
                       ON CONFLICT (subcategory_id, family_id) DO NOTHING""",
                    (org_id, sub_id, family_ids[fam_name]),
                )

            # 7. Suppliers (case/whitespace insensitive lookup — reusa Feyro)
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
                           VALUES (%s, %s, true)
                           RETURNING id""",
                        (org_id, sup_name),
                    )
                    supplier_ids[sup_name] = cur.fetchone()[0]
                    summary['suppliers_inserted'].append(sup_name)

            # 8. catalog_items + supplier_prices
            for fam_name, items in plan['items_by_family'].items():
                fam_id = family_ids[fam_name]
                for it in items:
                    unit_id = unit_ids[it['unit']]
                    designation = it['designation']
                    # Idempotente por mig 030: (family_id, unit_id, lower(trim(designation)))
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
                    # Precios: siempre INSERT (no hay unique constraint)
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
            cur.execute("SELECT COUNT(*) FROM supplier_prices")
            print(f"  supplier_prices total: {cur.fetchone()[0]}")
            cur.execute("SELECT id, name FROM suppliers ORDER BY name")
            for r in cur.fetchall():
                print(f"  supplier: {r[1]}")
            print("\n  Muestra random (5 ítems Cables con precio):")
            cur.execute("""
                SELECT ci.designation, cu.symbol, sp.unit_price, sp.currency,
                       sp.discount_pct, s.name AS supplier, sp.brand
                FROM catalog_items ci
                JOIN catalog_categories cc ON cc.id = ci.category_id
                JOIN catalog_units cu ON cu.id = ci.unit_id
                JOIN supplier_prices sp ON sp.catalog_item_id = ci.id
                LEFT JOIN suppliers s ON s.id = sp.supplier_id
                WHERE cc.name = %s
                ORDER BY random()
                LIMIT 5
            """, (CATEGORY_NAME,))
            for r in cur.fetchall():
                print(f"    · {r[0][:55]:55s} {r[1]} {r[3]} {r[2]} desc={r[4]} prov={r[5]} marca={r[6]}")
    finally:
        conn.close()


def main() -> None:
    parser = argparse.ArgumentParser(description='Importer CABLES (AL + CU).')
    parser.add_argument('--execute', action='store_true',
                        help='Ejecuta el import (default: dry-run, sin tocar DB).')
    args = parser.parse_args()

    if not EXCEL_PATH.exists():
        print(f"❌ Excel no encontrado: {EXCEL_PATH}", file=sys.stderr)
        sys.exit(2)

    plan = build_plan()
    print_report(plan)

    if plan['unknown_blocks']:
        print("\n❌ Hay bloques sin mapeo. Abortando.", file=sys.stderr)
        sys.exit(5)

    if not args.execute:
        print("\n💡 Dry-run completado. Para importar de verdad: --execute")
        return

    print("\n" + "=" * 75)
    print("EJECUTANDO IMPORT (transacción atómica)")
    print("=" * 75)
    summary = execute_import(plan)

    print("\nResumen de inserts:")
    print(f"  categoría:          {'reusada' if summary['category']['reused'] else 'INSERT'}")
    print(f"  subcategoría:       {'reusada' if summary['subcategory']['reused'] else 'INSERT'}")
    print(f"  unidades:           reusadas={summary['units_reused']}, insertadas={summary['units_inserted']}")
    print(f"  familias normales:  insertadas={summary['normal_families_inserted']}, reusadas={summary['normal_families_reused']}")
    print(f"  Varios Cables:      {'INSERT' if summary['varios_inserted'] else 'reusada'}")
    print(f"  suppliers reusados: {summary['suppliers_reused']}")
    print(f"  suppliers nuevos:   {summary['suppliers_inserted']}")
    print(f"  catalog_items:      insertados={summary['items_inserted']}, reusados={summary['items_reused']}")
    print(f"  supplier_prices:    insertados={summary['prices_inserted']}")

    verify(summary)


if __name__ == '__main__':
    main()

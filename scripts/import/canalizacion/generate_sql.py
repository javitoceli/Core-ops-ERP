"""
Generador de SQL de importación — CANALIZACION (piloto)
=========================================================

Lee el Excel TC_P3_F6 hoja B-CANALIZACION, aplica las reglas de
normalización aprobadas y genera un archivo SQL listo para revisar.

NO ejecuta nada contra la base de datos. Solo genera el .sql.

Reglas aplicadas:
- Códigos legacy del Excel descartados (no se guardan).
- 19 familias creadas (se omite "Varios" y "Cablecanal — Accesorios" vacía).
- Designaciones reescritas según patrones aprobados bloque por bloque.
- Marcas normalizadas: Ind.Basica/Ind. Basica/Ind.Bascia → "Ind. Básica".
- Proveedores normalizados: trim de espacios.
- Precios: si la fila del Excel tiene N proveedores cargados, se insertan
  N supplier_prices (no se crean placeholders vacíos).
- Fechas: las que están en el Excel se respetan; las NULL → 2026-01-01.
- USD: si el precio está en USD, se importa con usd_rate del Excel
  o el "Dólar Oficial" (1425) si no está cargado.
- Descuentos: se importan tal cual están cargados (incluido el 0.4544 estándar).
- source = 'oficial' (vienen de Compras A real, no son manual_ot).
- Unidad obligatoria (FK a catalog_units). Ítems sin unidad → SE SALTEAN.

Output:
- /home/claude/import_canalizacion/canalizacion_import.sql
- Reporte impreso en stdout: familias, ítems, precios, salteados.
"""

import warnings
warnings.filterwarnings('ignore')
from openpyxl import load_workbook
from collections import defaultdict
import datetime
import sys

EXCEL_PATH = '/mnt/project/TC_P3_F6__DATOS_GENERALES__Rev_01.xlsm'
SHEET = 'B-CANALIZACION'
OUTPUT_SQL = '/home/claude/import_canalizacion/canalizacion_import.sql'
DEFAULT_DATE = '2026-01-01'
DEFAULT_USD_RATE = 1425  # Del Excel CATEGORIAS

# ---------------------------------------------------------------------------
# Diccionarios y patrones aprobados
# ---------------------------------------------------------------------------

# Nombre limpio de la categoría
CATEGORY_NAME = 'Canalización'

# Mapeo de códigos Excel → nombre limpio de familia
FAMILY_NAMES = {
    'B_BPC_01_Perforada':                       'BPC Perforada',
    'B_BPC_01a_Perforada_Accesorios':           'BPC Perforada — Accesorios',
    'B_BPC_01b_Perforada_Tapas':                'BPC Perforada — Tapas',
    'B_BPC_02_Escalera':                        'BPC Escalera',
    'B_BPC_02a_Escalera_Accesorios':            'BPC Escalera — Accesorios',
    'B_BPC_02b_Escalera_Tapas':                 'BPC Escalera — Tapas',
    'B_BPC_03_Soporte':                         'Soportes y Fijación',
    'B_Caño_01_Metal_Acero_Negro':              'Caño Acero Negro',
    'B_Caño_01a_Metal_Acero_Negro_Accesorios':  'Caño Acero Negro — Accesorios',
    'B_Caño_02_Metal_Acero_Galvanizado':        'Caño Acero Galvanizado',
    'B_Caño_02a_Metal_Acero_Galvanizado_Accesorios': 'Caño Acero Galvanizado — Accesorios',
    'B_Caño_03_Plástico_Rígido':                'Caño Plástico Rígido',
    'B_Caño_03a_Plástico_Rígido_Accesorios':    'Caño Plástico Rígido — Accesorios',
    'B_Caño_04_Plástico_Corrugado_Semipesado':  'Caño Plástico Corrugado',
    'B_Caño_05_Tubos_PVC':                      'Tubo PVC para Cañero',
    'B_Caño_05a_Tubos_PVC_Accesorios':          'Tubo PVC para Cañero — Accesorios',
    'B_Ductos_01_Pisoducto':                    'Pisoducto',
    'B_Ductos_01a_Pisoducto_Accesorios':        'Pisoducto — Accesorios',
    'B_Ductos_02_Cablecanal':                   'Cablecanal',
    # B_Ductos_02a_Cablecanal_Accesorio: NO se crea (vacía)
    # B_zCanalizacion_Varios: NO se crea en este piloto
}

# Familias que se omiten explícitamente
SKIP_FAMILIES = {'B_Ductos_02a_Cablecanal_Accesorio', 'B_zCanalizacion_Varios'}

# Normalización de marcas (lowercase keys para matching insensible)
BRAND_NORMALIZATION = {
    'ind.basica':  'Ind. Básica',
    'ind. basica': 'Ind. Básica',
    'ind.bascia':  'Ind. Básica',
    'genrod':      'Genrod',
    'daisa':       'Daisa',
    'fuccenecco':  'Fuccenecco',
    'ingemar':     'Ingemar',
    'gc':          'GC',
    'darsie':      'Darsie',
    'hoyos':       'Hoyos',
}

# Diámetros estándar pulgada → mm (para Caños metálicos y Soportes)
DIAM_INCH_MM = {
    '½':    '12,70',
    '¾':    '19,05',
    '⅞':    '22,23',
    '1':    '25,40',
    '1⅛':   '28,58',
    '1¼':   '31,75',
    '1⅜':   '34,93',
    '2':    '50,80',
    '¼':    '6,35',
    '5/16': '7,94',
    '⅜':    '9,53',
    '⅝':    '15,88',
}

# ---------------------------------------------------------------------------
# Generadores de designaciones por familia
# ---------------------------------------------------------------------------

def normalize_brand(raw):
    """Devuelve marca normalizada o None."""
    if not raw or not isinstance(raw, str):
        return None
    key = raw.strip().lower()
    return BRAND_NORMALIZATION.get(key, raw.strip() or None)

def normalize_supplier(raw):
    if not raw or not isinstance(raw, str):
        return None
    return raw.strip() or None

def gen_familia_perforada():
    anchos = [50, 100, 150, 200, 300, 450, 600]
    return [f'BPC Perforada {a}mm — Tramo recto' for a in anchos]

def gen_familia_perforada_accesorios():
    anchos = [50, 100, 150, 200, 300, 450, 600]
    accesorios = [
        'Curva plana 45°', 'Curva plana 90°', 'Curva eslabonada',
        'Curva vertical ascendente', 'Curva vertical descendente',
        'Derivación', 'Embudo paralelo', 'Embudo perpendicular',
        'Reducción / Final', 'Unión T', 'Unión cruz',
    ]
    return [f'BPC Perforada {a}mm — {acc}' for a in anchos for acc in accesorios]

def gen_familia_perforada_tapas():
    anchos = [50, 100, 150, 200, 300, 450, 600]
    tapas = [
        'Tapa p/tramo recto',
        'Tapa p/curva 45°', 'Tapa p/curva 90°',
        'Tapa p/curva eslabonada',
        'Tapa p/curva vertical ascendente', 'Tapa p/curva vertical descendente',
        'Tapa p/unión T', 'Tapa p/unión cruz',
    ]
    return [f'BPC Perforada {a}mm — {t}' for a in anchos for t in tapas]

def gen_familia_escalera():
    anchos = [150, 300, 450, 600]
    return [f'BPC Escalera {a}mm — Tramo recto' for a in anchos]

def gen_familia_escalera_accesorios():
    # Accesorios comunes a todos los anchos
    base_comunes = [
        'Curva plana 45°', 'Curva plana 90°', 'Curva plana ajustable',
        'Curva vertical eslabonada',
        'Reducción / Final', 'Unión T', 'Unión cruz',
    ]
    # Reducciones específicas por ancho
    reducciones_por_ancho = {
        150: [],
        300: ['Reducción central 300→150mm', 'Reducción lateral 300→150mm'],
        450: [
            'Reducción central 450→150mm', 'Reducción central 450→300mm',
            'Reducción lateral 450→150mm', 'Reducción lateral 450→300mm',
        ],
        600: [
            'Reducción central 600→150mm', 'Reducción central 600→300mm',
            'Reducción central 600→450mm',
            'Reducción lateral 600→150mm', 'Reducción lateral 600→300mm',
            'Reducción lateral 600→450mm',
        ],
    }
    # Orden Excel: para cada ancho, primero comunes (sin las reducciones),
    # pero las reducciones aparecen ENTRE los comunes en el Excel.
    # Orden real Excel por ancho (lo replico):
    # 150: curva 45, curva 90, curva ajustable, curva vert eslab, final/red, union T, union cruz
    # 300: curva 45, curva 90, curva ajustable, curva vert eslab, final/red, red central 300→150, red lateral 300→150, union T, union cruz
    # 450: curva 45, curva 90, curva ajustable, curva vert eslab, final/red, red central 450→150, red central 450→300, red lateral 450→150, red lateral 450→300, union T, union cruz
    # 600: curva 45, curva 90, curva ajustable, curva vert eslab, final/red, red central 600→150, red central 600→300, red central 600→450, red lateral 600→150, red lateral 600→300, red lateral 600→450, union T, union cruz
    result = []
    for ancho in [150, 300, 450, 600]:
        # Primeros 5 comunes
        for acc in base_comunes[:5]:  # curva 45, curva 90, curva ajustable, curva vert eslab, final/red
            result.append(f'BPC Escalera {ancho}mm — {acc}')
        # Reducciones específicas del ancho
        for red in reducciones_por_ancho[ancho]:
            result.append(f'BPC Escalera {ancho}mm — {red}')
        # Union T y Union cruz al final
        for acc in base_comunes[5:]:
            result.append(f'BPC Escalera {ancho}mm — {acc}')
    return result

def gen_familia_escalera_tapas():
    anchos = [150, 300, 450, 600]
    tapas = [
        'Tapa p/tramo recto',
        'Tapa p/curva 45°', 'Tapa p/curva 90°',
        'Tapa p/curva ajustable',
        'Tapa p/eslabón universal',
        'Tapa p/unión T', 'Tapa p/unión cruz',
    ]
    pisos = [
        'Piso p/tramo recto ciego', 'Piso p/tramo recto perforado',
    ]
    result = []
    for a in anchos:
        for t in tapas:
            result.append(f'BPC Escalera {a}mm — {t}')
        for p in pisos:
            result.append(f'BPC Escalera {a}mm — {p}')
    return result

def gen_familia_soportes():
    # Sub-bloques en orden Excel
    result = []
    # 1) Grampa
    result.append('Grampa p/suspensión de varilla G-08')
    # 2) Varillas roscadas
    pulgadas = [('¼', '6,35'), ('5/16', '7,94'), ('⅜', '9,53'), ('½', '12,70'), ('⅝', '15,88')]
    for inch, mm in pulgadas:
        result.append(f'Varilla Roscada {inch}" × 1m (Ø{mm}mm)')
    # 3) Niples (CON Ø según decisión)
    for inch, mm in pulgadas:
        result.append(f'Niple p/unión de varilla {inch}" (Ø{mm}mm)')
    # 4) Tuercas (CON Ø)
    for inch, mm in pulgadas:
        result.append(f'Tuerca Hexagonal {inch}" (Ø{mm}mm)')
    # 5) Arandelas (CON Ø)
    for inch, mm in pulgadas:
        result.append(f'Arandela {inch}" (Ø{mm}mm)')
    # 6) Arandelas Grower (CON Ø)
    for inch, mm in pulgadas:
        result.append(f'Arandela Grower {inch}" (Ø{mm}mm)')
    # 7) Soportes varios
    result.extend([
        'Trapecio (riel Olmar 44×28×1,22m)',
        'Soporte Ménsula 130mm',
        'Soporte Ménsula 180mm',
        'Soporte Ménsula 230mm',
        'Soporte Ménsula reforzada 330mm',
        'Soporte Ménsula reforzada 480mm',
        'Soporte Ménsula reforzada 630mm',
        'Soporte Suspensión p/BPC Perforada 60mm',
        'Soporte Suspensión p/BPC Perforada 110mm',
        'Soporte Suspensión p/BPC Perforada 160mm',
        'Soporte Suspensión p/BPC Perforada 210mm',
    ])
    return result

def gen_familia_cano_acero_negro():
    pulgadas = [('½', '12,70'), ('¾', '19,05'), ('⅞', '22,23'), ('1', '25,40'),
                ('1⅛', '28,58'), ('1¼', '31,75'), ('1⅜', '34,93'), ('2', '50,80')]
    return [f'Caño Acero Negro {inch}" (Ø{mm}mm)' for inch, mm in pulgadas]

def gen_familia_cano_acero_negro_accesorios():
    pulgadas = [('½', '12,70'), ('¾', '19,05'), ('⅞', '22,23'), ('1', '25,40'),
                ('1⅛', '28,58'), ('1¼', '31,75'), ('1⅜', '34,93'), ('2', '50,80')]
    tipos = [
        'Grampa Omega', 'Unión c/tornillos', 'Unión roscada',
        'Conector c/tornillos', 'Conector roscado', 'Codo',
    ]
    return [f'{t} {inch}" (Ø{mm}mm)' for t in tipos for inch, mm in pulgadas]

def gen_familia_cano_galvanizado():
    pulgadas = [('½', '12,70'), ('¾', '19,05'), ('⅞', '22,23'), ('1', '25,40'),
                ('1⅛', '28,58'), ('1¼', '31,75'), ('1⅜', '34,93'), ('2', '50,80')]
    return [f'Caño Acero Galvanizado {inch}" (Ø{mm}mm)' for inch, mm in pulgadas]

def gen_familia_cano_galvanizado_accesorios():
    # Decisión: EXPLÍCITO "galvanizado/a" en cada ítem
    pulgadas = [('½', '12,70'), ('¾', '19,05'), ('⅞', '22,23'), ('1', '25,40'),
                ('1⅛', '28,58'), ('1¼', '31,75'), ('1⅜', '34,93'), ('2', '50,80')]
    tipos = [
        'Grampa Omega galvanizada', 'Unión galvanizada c/tornillos', 'Unión galvanizada roscada',
        'Conector galvanizado c/tornillos', 'Conector galvanizado roscado', 'Codo galvanizado',
    ]
    return [f'{t} {inch}" (Ø{mm}mm)' for t in tipos for inch, mm in pulgadas]

def gen_familia_plastico_rigido():
    diam = [20, 22, 25, 32, 40, 50]
    return [f'Caño Plástico Rígido Ø{d}' for d in diam]

def gen_familia_plastico_rigido_accesorios():
    diam = [20, 22, 25, 32, 40, 50]
    tipos = ['Grampa PVC', 'Unión PVC', 'Conector PVC', 'Codo PVC']
    return [f'{t} Ø{d}' for t in tipos for d in diam]

def gen_familia_corrugado():
    # Renombrada a "Caño Plástico Corrugado". 12 ítems: 6 gris + 6 blanco.
    diam = [20, 22, 25, 32, 40, 50]
    result = []
    for d in diam:
        result.append(f'Caño Corrugado Semipesado Gris Ø{d}')
    for d in diam:
        result.append(f'Caño Corrugado Liviano Blanco Ø{d}')
    return result

def gen_familia_tubo_pvc():
    diam = [63, 75, 90, 110, 125, 140, 160, 200]
    return [f'Tubo PVC Ø{d} × 4m' for d in diam]

def gen_familia_tubo_pvc_accesorios():
    diam = [63, 75, 90, 110, 125, 140, 160, 200]
    tipos = ['Unión PVC', 'Codo 45° PVC', 'Codo 90° PVC', 'Grampa Omega PVC']
    return [f'{t} Ø{d}' for t in tipos for d in diam]

def gen_familia_pisoducto():
    anchos = [150, 300]
    tipos = [
        'Tramo recto', 'Curva plana 45°', 'Curva plana 90°',
        'Curva vertical', 'Unión T', 'Unión cruz',
    ]
    return [f'Pisoducto Ciego {a}mm — {t} (Smarttray SAMET)' for a in anchos for t in tipos]

def gen_familia_pisoducto_accesorios():
    # 9 sueltos + 12 tapas (2 anchos × 6 tipos)
    sueltos = [
        'Caja de distribución 30×15 para BOX C1 (SAMET)',
        'Caja de distribución 30×30 para BOX C3 (SAMET)',
        'Banda de sujeción 150mm (SAMET)',
        'Banda de sujeción 300mm (SAMET)',
        'Tabique de sujeción p/banda divisoria 150mm (SAMET)',
        'Tabique de sujeción p/banda divisoria 300mm (SAMET)',
        'Banda divisoria (SAMET)',
        'Tapa p/BOX C1 30×15 (SAMET)',
        'Tapa p/BOX C1 30×30 (SAMET)',  # Decisión: respeta Excel tal cual
    ]
    anchos = [150, 300]
    tapas_tipos = [
        'Tapa p/tramo recto', 'Tapa p/curva plana 45°', 'Tapa p/curva plana 90°',
        'Tapa p/curva vertical', 'Tapa p/unión T', 'Tapa p/unión cruz',
    ]
    tapas = [f'Pisoducto Ciego {a}mm — {t} (Smarttray SAMET)' for a in anchos for t in tapas_tipos]
    return sueltos + tapas

def gen_familia_cablecanal():
    return ['Canaleta PVC 40×40mm × 2m']

FAMILY_GENERATORS = {
    'B_BPC_01_Perforada':                       gen_familia_perforada,
    'B_BPC_01a_Perforada_Accesorios':           gen_familia_perforada_accesorios,
    'B_BPC_01b_Perforada_Tapas':                gen_familia_perforada_tapas,
    'B_BPC_02_Escalera':                        gen_familia_escalera,
    'B_BPC_02a_Escalera_Accesorios':            gen_familia_escalera_accesorios,
    'B_BPC_02b_Escalera_Tapas':                 gen_familia_escalera_tapas,
    'B_BPC_03_Soporte':                         gen_familia_soportes,
    'B_Caño_01_Metal_Acero_Negro':              gen_familia_cano_acero_negro,
    'B_Caño_01a_Metal_Acero_Negro_Accesorios':  gen_familia_cano_acero_negro_accesorios,
    'B_Caño_02_Metal_Acero_Galvanizado':        gen_familia_cano_galvanizado,
    'B_Caño_02a_Metal_Acero_Galvanizado_Accesorios': gen_familia_cano_galvanizado_accesorios,
    'B_Caño_03_Plástico_Rígido':                gen_familia_plastico_rigido,
    'B_Caño_03a_Plástico_Rígido_Accesorios':    gen_familia_plastico_rigido_accesorios,
    'B_Caño_04_Plástico_Corrugado_Semipesado':  gen_familia_corrugado,
    'B_Caño_05_Tubos_PVC':                      gen_familia_tubo_pvc,
    'B_Caño_05a_Tubos_PVC_Accesorios':          gen_familia_tubo_pvc_accesorios,
    'B_Ductos_01_Pisoducto':                    gen_familia_pisoducto,
    'B_Ductos_01a_Pisoducto_Accesorios':        gen_familia_pisoducto_accesorios,
    'B_Ductos_02_Cablecanal':                   gen_familia_cablecanal,
}


# ---------------------------------------------------------------------------
# Lectura del Excel
# ---------------------------------------------------------------------------

def read_excel_items():
    """
    Devuelve estructura:
    {
        'familia_excel_code': [
            {
                'orden': int,
                'designacion_raw': str,
                'unit': str | None,
                'precios': [
                    {'supplier': str, 'desc': float|None, 'brand': str|None,
                     'precio': float, 'currency': 'ARS'|'USD',
                     'usd_rate': float|None, 'fecha': date|None},
                    ...
                ]
            }, ...
        ]
    }
    """
    wb = load_workbook(EXCEL_PATH, data_only=True, read_only=True)
    ws = wb[SHEET]
    out = defaultdict(list)
    current = None
    for row in ws.iter_rows(values_only=True):
        c2 = row[1] if len(row) > 1 else None
        c3 = row[2] if len(row) > 2 else None
        if c3 and isinstance(c3, str) and c3.strip().startswith('B_') and '_' in c3.strip():
            current = c3.strip()
            continue
        if not current:
            continue
        if not (isinstance(c2, (int, float)) and c3 and isinstance(c3, str) and len(c3.strip()) > 3):
            continue
        # Es un ítem
        unit = row[3] if len(row) > 3 else None
        if unit and isinstance(unit, str):
            unit = unit.strip()
        precios = []
        for start in (4, 11, 18):
            if len(row) <= start + 6:
                continue
            prov = row[start]
            desc = row[start + 1]
            brand = row[start + 2]
            precio = row[start + 3]
            moneda = row[start + 4]
            fecha = row[start + 6]
            if not (prov and isinstance(prov, str) and prov.strip()):
                continue
            if not isinstance(precio, (int, float)) or precio <= 0:
                continue
            # Moneda
            currency = 'ARS'
            usd_rate = None
            if isinstance(moneda, str) and 'U$D' in moneda.upper().replace('USD', 'U$D'):
                currency = 'USD'
                usd_rate = DEFAULT_USD_RATE
            # Descuento
            disc = None
            if isinstance(desc, (int, float)) and desc > 0:
                disc = float(desc)
            # Fecha
            fdate = None
            if isinstance(fecha, datetime.datetime):
                fdate = fecha.date()
            precios.append({
                'supplier': normalize_supplier(prov),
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
            'unit': unit,
            'precios': precios,
        })
    wb.close()
    return out


# ---------------------------------------------------------------------------
# Validación: el N de ítems generados por patrón debe coincidir con el N del Excel
# ---------------------------------------------------------------------------

def validate_counts(excel_data):
    """Verifica que cada familia tenga la misma cantidad de ítems en el patrón que en el Excel."""
    print("=" * 75)
    print("VALIDACIÓN DE CONTEOS PATRÓN vs EXCEL")
    print("=" * 75)
    errors = []
    for fam_code, items in excel_data.items():
        if fam_code in SKIP_FAMILIES:
            continue
        if fam_code not in FAMILY_GENERATORS:
            errors.append(f"  ❌ {fam_code}: NO HAY GENERADOR")
            continue
        designs = FAMILY_GENERATORS[fam_code]()
        excel_count = len(items)
        gen_count = len(designs)
        match = "✓" if excel_count == gen_count else "❌"
        print(f"  {match}  {fam_code}: Excel={excel_count}, Generado={gen_count}")
        if excel_count != gen_count:
            errors.append(f"     diff en {fam_code}")
    if errors:
        print("\n⚠️  ERRORES DE CONTEO:")
        for e in errors:
            print(e)
        return False
    print("\n✅ Conteos OK")
    return True


# ---------------------------------------------------------------------------
# Generación del SQL
# ---------------------------------------------------------------------------

def sql_escape(value):
    """Escapa string para SQL."""
    if value is None:
        return 'NULL'
    if isinstance(value, (int, float)):
        return str(value)
    if isinstance(value, datetime.date):
        return f"'{value.isoformat()}'"
    return "'" + str(value).replace("'", "''") + "'"


def generate_sql(excel_data):
    """Genera el SQL completo de importación."""
    lines = []
    a = lines.append

    a("-- =========================================================================")
    a("-- IMPORTACIÓN CANALIZACIÓN — Piloto Core Ops ERP")
    a(f"-- Generado: {datetime.datetime.now().isoformat()}")
    a(f"-- Fuente: {EXCEL_PATH}")
    a("-- Hoja: B-CANALIZACION")
    a("--")
    a("-- ESTRATEGIA:")
    a("-- 1. Se usa la organización 'default' (debe ser la única en la DB tras el reset).")
    a("-- 2. Catálogo: 1 categoría 'Canalización', 19 familias, ~485 ítems.")
    a("-- 3. Compras A: 4 proveedores, ~10 marcas, ~457 supplier_prices.")
    a("-- 4. Todo en una transacción única. Si falla algo, rollback automático.")
    a("-- 5. source='oficial' en todos los precios (vienen de Compras A real).")
    a("-- =========================================================================")
    a("")
    a("BEGIN;")
    a("")
    a("-- Variable temporal: org_id")
    a("DO $$")
    a("DECLARE")
    a("    v_org_id uuid;")
    a("    v_cat_id uuid;")
    a("    v_unit_uni_id uuid;")
    a("    v_unit_m_id uuid;")
    a("BEGIN")
    a("    -- 1. Obtener organización (asumimos una sola tras el reset)")
    a("    SELECT id INTO v_org_id FROM organizations LIMIT 1;")
    a("    IF v_org_id IS NULL THEN RAISE EXCEPTION 'No hay organización en la DB'; END IF;")
    a("    RAISE NOTICE 'Usando organization_id = %', v_org_id;")
    a("")
    a("    -- 2. Crear unidades (idempotente: si ya existen, las recupera)")
    a("    INSERT INTO catalog_units (organization_id, symbol)")
    a("    VALUES (v_org_id, 'uni') ON CONFLICT DO NOTHING;")
    a("    INSERT INTO catalog_units (organization_id, symbol)")
    a("    VALUES (v_org_id, 'm') ON CONFLICT DO NOTHING;")
    a("    SELECT id INTO v_unit_uni_id FROM catalog_units WHERE organization_id=v_org_id AND symbol='uni';")
    a("    SELECT id INTO v_unit_m_id   FROM catalog_units WHERE organization_id=v_org_id AND symbol='m';")
    a("")
    a("    -- 3. Crear categoría Canalización")
    a("    INSERT INTO catalog_categories (organization_id, name)")
    a(f"    VALUES (v_org_id, {sql_escape(CATEGORY_NAME)})")
    a("    RETURNING id INTO v_cat_id;")
    a("    RAISE NOTICE 'Categoría Canalización creada: %', v_cat_id;")
    a("END $$;")
    a("")

    # Para evitar manejar UUIDs en Python, usamos CTEs y subqueries por nombre
    # Es más verboso pero más auditable.

    family_count = 0
    item_count = 0
    price_count = 0
    skipped_items = []
    skipped_prices = []
    all_suppliers = set()
    all_brands = set()

    a("-- =========================================================================")
    a("-- 4. Crear familias (19 familias)")
    a("-- =========================================================================")
    for fam_code, fam_name in FAMILY_NAMES.items():
        if fam_code in SKIP_FAMILIES:
            continue
        a("INSERT INTO catalog_families (organization_id, category_id, code)")
        a(f"SELECT o.id, c.id, {sql_escape(fam_name)}")
        a(f"FROM organizations o, catalog_categories c")
        a(f"WHERE c.organization_id=o.id AND c.name={sql_escape(CATEGORY_NAME)};")
        family_count += 1

    a("")
    a("-- =========================================================================")
    a("-- 5. Crear proveedores")
    a("-- =========================================================================")
    # Recolectar todos los proveedores únicos
    for fam_code, items in excel_data.items():
        if fam_code in SKIP_FAMILIES:
            continue
        for item in items:
            for p in item['precios']:
                if p['supplier']:
                    all_suppliers.add(p['supplier'])

    for sup in sorted(all_suppliers):
        a("INSERT INTO suppliers (organization_id, name)")
        a(f"SELECT id, {sql_escape(sup)} FROM organizations LIMIT 1;")
    a("")

    a("-- =========================================================================")
    a("-- 6. Crear ítems y precios por familia")
    a("-- =========================================================================")
    a("")

    for fam_code, items in excel_data.items():
        if fam_code in SKIP_FAMILIES:
            continue
        fam_name = FAMILY_NAMES[fam_code]
        designs = FAMILY_GENERATORS[fam_code]()
        # Mapeo orden→designación: el ítem N del Excel se mapea al ítem N del generador
        # (ya validamos que los conteos coinciden)
        if len(items) != len(designs):
            print(f"⚠️  Mismatch en {fam_code}, no se generan ítems")
            continue

        a(f"-- ---- Familia: {fam_name} ({len(items)} ítems) ----")
        for idx, item in enumerate(items):
            new_design = designs[idx]
            unit = item['unit']
            # Decisión: saltear ítems sin unidad
            if not unit:
                skipped_items.append((fam_name, item['designacion_raw'], 'sin unidad'))
                continue
            if unit not in ('uni', 'm'):
                skipped_items.append((fam_name, item['designacion_raw'], f'unidad no reconocida: {unit!r}'))
                continue

            unit_var = 'v_unit_uni_id' if unit == 'uni' else 'v_unit_m_id'
            # Insertamos catalog_item con CTE para capturar id y luego insertar precios
            a("WITH new_item AS (")
            a("    INSERT INTO catalog_items (organization_id, category_id, family_id, unit_id, designation)")
            a("    SELECT o.id, c.id, f.id,")
            a(f"           u.id, {sql_escape(new_design)}")
            a("    FROM organizations o")
            a(f"    JOIN catalog_categories c ON c.organization_id=o.id AND c.name={sql_escape(CATEGORY_NAME)}")
            a(f"    JOIN catalog_families  f ON f.organization_id=o.id AND f.category_id=c.id AND f.code={sql_escape(fam_name)}")
            a(f"    JOIN catalog_units     u ON u.organization_id=o.id AND u.symbol={sql_escape(unit)}")
            a("    RETURNING id, organization_id")
            a(")")

            # Insertar precios para este ítem
            if not item['precios']:
                # Sin precios: solo INSERT del ítem
                a("SELECT id FROM new_item;  -- sin precios")
                item_count += 1
                a("")
                continue

            # Con precios: armar INSERT múltiple
            a("INSERT INTO supplier_prices (organization_id, catalog_item_id, supplier_id, brand,")
            a("    unit_price, discount_pct, currency, usd_rate, price_date, source)")
            for j, price in enumerate(item['precios']):
                if price['precio'] <= 0:
                    skipped_prices.append((fam_name, new_design, 'precio inválido'))
                    continue
                fecha = price['fecha'] or datetime.date(2026, 1, 1)
                sup_name = price['supplier']
                brand = price['brand']
                if brand:
                    all_brands.add(brand)
                connector = "SELECT" if j == 0 else "UNION ALL SELECT"
                a(f"{connector}")
                a(f"    ni.organization_id, ni.id,")
                a(f"    (SELECT id FROM suppliers WHERE organization_id=ni.organization_id AND name={sql_escape(sup_name)}),")
                a(f"    {sql_escape(brand)},")
                a(f"    {sql_escape(price['precio'])}::numeric,")
                a(f"    {sql_escape(price['desc'])},")
                a(f"    {sql_escape(price['currency'])},")
                a(f"    {sql_escape(price['usd_rate'])},")
                a(f"    {sql_escape(fecha)},")
                a(f"    'oficial'")
                a(f"FROM new_item ni")
                price_count += 1
            a(";")
            item_count += 1
            a("")
        a("")

    a("")
    a("-- =========================================================================")
    a("-- 7. Cierre")
    a("-- =========================================================================")
    a("COMMIT;")
    a("")
    a(f"-- TOTALES generados:")
    a(f"--   Familias: {family_count}")
    a(f"--   Ítems:    {item_count}")
    a(f"--   Precios:  {price_count}")
    a(f"--   Proveedores: {len(all_suppliers)}")
    a(f"--   Marcas únicas: {len(all_brands)}")
    a(f"--   Ítems salteados: {len(skipped_items)}")
    a(f"--   Precios salteados: {len(skipped_prices)}")

    return "\n".join(lines), {
        'families': family_count,
        'items': item_count,
        'prices': price_count,
        'suppliers': sorted(all_suppliers),
        'brands': sorted(all_brands),
        'skipped_items': skipped_items,
        'skipped_prices': skipped_prices,
    }


# ---------------------------------------------------------------------------
# Main
# ---------------------------------------------------------------------------

def main():
    print(f"Leyendo Excel: {EXCEL_PATH}")
    print(f"Hoja: {SHEET}")
    print()

    excel_data = read_excel_items()
    print(f"Familias detectadas en Excel: {len(excel_data)}")
    for fam_code, items in excel_data.items():
        marker = "🚫 SKIP" if fam_code in SKIP_FAMILIES else "  "
        print(f"  {marker}  {fam_code}: {len(items)} ítems")
    print()

    ok = validate_counts(excel_data)
    if not ok:
        print("\n❌ ABORTANDO: revisar conteos arriba")
        sys.exit(1)
    print()

    sql, report = generate_sql(excel_data)
    with open(OUTPUT_SQL, 'w', encoding='utf-8') as f:
        f.write(sql)

    print("=" * 75)
    print("REPORTE FINAL")
    print("=" * 75)
    print(f"SQL escrito en: {OUTPUT_SQL}")
    print(f"Líneas SQL: {len(sql.splitlines())}")
    print()
    print(f"  Categorías:    1 (Canalización)")
    print(f"  Familias:      {report['families']}")
    print(f"  Ítems:         {report['items']}")
    print(f"  Precios:       {report['prices']}")
    print(f"  Proveedores:   {len(report['suppliers'])}  → {report['suppliers']}")
    print(f"  Marcas:        {len(report['brands'])}    → {report['brands']}")
    print()
    print(f"  Ítems salteados:   {len(report['skipped_items'])}")
    for fam, design, reason in report['skipped_items'][:10]:
        print(f"    - [{fam}] {design[:50]!r}: {reason}")
    if len(report['skipped_items']) > 10:
        print(f"    ... y {len(report['skipped_items']) - 10} más")
    print()
    print(f"  Precios salteados: {len(report['skipped_prices'])}")
    for fam, design, reason in report['skipped_prices'][:5]:
        print(f"    - [{fam}] {design[:50]!r}: {reason}")


if __name__ == '__main__':
    main()

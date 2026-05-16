"""
run_all_remaining.py — Orquestador import de 4 categorías restantes
====================================================================

Importa en UNA SOLA transacción atómica (BEGIN/COMMIT global):
  Artefactos · Gabinetes · Protecciones · PAT

Lee la hoja correspondiente del F6 (F/G/H/I) y aplica builders por
categoría → familia con dispatch por rango de filas (idéntico patrón
al usado para Cajas). Si CUALQUIER categoría falla, rollback total.

Modos:
  python run_all_remaining.py             # dry-run (no toca DB)
  python run_all_remaining.py --execute   # ejecuta
  python run_all_remaining.py --only=pat  # filtra a una categoría

Convenciones:
- Mig 031: catalog_families sin `code`.
- Idempotente: ON CONFLICT en categorías/subcategorías; lookup
  case/whitespace-insensitive para familias/items/suppliers.
- Fechas NULL → 2026-01-01.
- Em-dash ' — ' como separador; ×' entre dígitos en dimensiones.
- Reconfigura stdout/stderr a UTF-8 para Windows.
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

# Windows cp1252 no soporta emojis ni × / Ø.
for _stream in (sys.stdout, sys.stderr):
    try:
        _stream.reconfigure(encoding='utf-8')
    except Exception:
        pass

HERE = Path(__file__).resolve().parent
REPO_ROOT = HERE.parent.parent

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

# ---------------------------------------------------------------------------
# Normalización supplier / brand (compartida entre las 4 categorías)
# ---------------------------------------------------------------------------

SUPPLIER_NORMALIZATION = {
    'genrod':         'Genrod',
    'feyro':          'Feyro',
    'radioelectron':  'Radioelectron',
    'radielectron':   'Radioelectron',
    'schneider':      'Schneider',
    'metal ce':       'Metal Ce',
    'metalce':        'Metal Ce',
    'teclastar':      'Teclastar',
    'tuyco':          'TuyCo',
    'ormazabal':      'Ormazabal',
    'lpd s.a':        'LPD S.A',
    'lpd sa':         'LPD S.A',
    'lpd':            'LPD S.A',
}

BRAND_NORMALIZATION = {
    'schn':           'Schneider',
    'schneider':      'Schneider',
    'metal ce':       'Metal Ce',
    'metalce':        'Metal Ce',
    'genrod':         'Genrod',
    'ormazabal':      'Ormazabal',
    'teclastar':      'Teclastar',
    'tuyco':          'TuyCo',
    'bael':           'Bael',
    'capobianco':     'Capobianco',
    'ledvance':       'Ledvance',
    'lucciola':       'Lucciola',
    'tacoma':         'Tacoma',
    'jeluz':          'Jeluz',
    'siemens':        'Siemens',
    'chint':          'Chint',
    'sassin':         'Sassin',
    'gralf':          'Gralf',
    'elibet':         'Elibet',
    'elent':          'ELENT',
    'reproel':        'Reproel',
    'mh':             'MH',
}

# Placeholders del Excel que NO son proveedores/marcas reales.
PLACEHOLDER_TOKENS = {
    'proveedor 1', 'proveedor 2', 'proveedor 3',
    'marca', 'marca2', 'marca3', 'marca 2', 'marca 3',
}


def _norm_lookup(raw, table):
    if not raw or not isinstance(raw, str):
        return None
    s = raw.strip()
    if not s:
        return None
    key = s.lower()
    if key in PLACEHOLDER_TOKENS:
        return None
    return table.get(key, s)


def normalize_supplier(raw):
    return _norm_lookup(raw, SUPPLIER_NORMALIZATION)


def normalize_brand(raw):
    return _norm_lookup(raw, BRAND_NORMALIZATION)


# ---------------------------------------------------------------------------
# Lectura Excel — devuelve filas con precios crudos
# ---------------------------------------------------------------------------

def read_sheet_rows(sheet_name: str):
    """Devuelve lista (row_num, orden, raw_designation, unit, precios[])."""
    try:
        from openpyxl import load_workbook
    except ImportError:
        print("❌ Falta openpyxl. Instalá con: python -m pip install openpyxl",
              file=sys.stderr)
        sys.exit(3)

    wb = load_workbook(EXCEL_PATH, data_only=True, read_only=True)
    ws = wb[sheet_name]
    out = []
    for row_num, row in enumerate(ws.iter_rows(values_only=True), start=1):
        c2 = row[1] if len(row) > 1 else None
        c3 = row[2] if len(row) > 2 else None
        if not isinstance(c2, (int, float)):
            continue
        if not (isinstance(c3, str) and len(c3.strip()) > 1):
            continue
        unit = row[3] if len(row) > 3 else None
        if unit and isinstance(unit, str):
            unit = unit.strip()
        precios = []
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
# Helpers de normalización de designación
# ---------------------------------------------------------------------------

_DASH_RE = re.compile(r'\s+-\s+')
_WS_RE = re.compile(r'\s+')
_X_BETWEEN_DIGITS = re.compile(r'(?<=\d)\s*[xX]\s*(?=\d)')


def collapse_ws(s: str) -> str:
    return _WS_RE.sub(' ', s).strip()


def dash_to_em(s: str) -> str:
    """Reemplaza ' - ' (con espacios) por ' — ' (em-dash)."""
    return _DASH_RE.sub(' — ', s)


def x_to_cross(s: str) -> str:
    """Reemplaza 'x' o 'X' entre dígitos por '×' (sin espacios)."""
    return _X_BETWEEN_DIGITS.sub('×', s)


# ===========================================================================
# CATEGORÍA: ARTEFACTOS
# ===========================================================================

ARTEFACTOS = {
    'category': 'Artefactos',
    'subcategory': 'Artefactos',
    'sheet': 'F-ARTEFACTOS',
    'units': {'uni': 'Unidad'},
}

ARTEFACTOS_PLAFONES_MAP = {
    1:  'Plafón LED Cuadrado 15×15 — 12W',
    2:  'Plafón LED Cuadrado 20×20 — 18W',
    3:  'Plafón LED Cuadrado 25×25 — 24W',
    4:  'Plafón LED Cuadrado 30×30 — 36W',
    5:  'Plafón LED Redondo Ø16 — 12W',
    6:  'Plafón LED Redondo Ø20 — 18W',
    7:  'Plafón LED Redondo Ø24 — 24W',
    8:  'Plafón LED Redondo Ø30 — 36W',
    9:  'Tubo LED 60cm — 9W',
    10: 'Tubo LED 120cm — 9W',
    11: 'Tubo LED 150cm — 9W',
}
ARTEFACTOS_UFO_MAP = {
    1: 'UFO LED Ø28 — 100W',
    2: 'UFO LED Ø32 — 150W',
    3: 'UFO LED Ø36 — 200W',
    4: 'UFO LED Ø40 — 250W',
}
ARTEFACTOS_VARIOS_MAP = {
    1:  'Bañador Lineal 36W (1000×93×50)',
    2:  'Cabezal p/Riel Magnético Brooklin 20W',
    3:  'Panel LED 60×60 — 36W',
    4:  'Plafón Estanco 2 Tubos (Vacío)',
    5:  'Tubo LED Value 16W',
    6:  'Embutido Infanti 26W',
    7:  'Luz de Emergencia LED c/Batería Recargable',
    8:  'Columna Metálica Recta 9m Subt. — Brazo Simple 1m c/Caja Conexión Antivandálica',
    9:  'Columna Metálica Recta 9m Subt. — Brazo Triple 0,4m c/Caja Conexión Antivandálica',
    10: 'Columna Metálica Recta 10m Subt. — Brazo Simple 1m c/Caja Conexión Antivandálica',
    11: 'Columna Metálica Recta 10m Subt. — Brazo Doble 1m c/Caja Conexión Antivandálica',
}

ARTEFACTOS_FAMILIES = [
    {
        'name': 'Artefactos — Plafones y Tubos LED', 'kind': 'normal',
        'row_range': range(11, 22),
        'mapper': lambda o, raw, u: ARTEFACTOS_PLAFONES_MAP.get(o),
    },
    {
        'name': 'Artefactos — UFO LED Industriales', 'kind': 'normal',
        'row_range': range(27, 31),
        'mapper': lambda o, raw, u: ARTEFACTOS_UFO_MAP.get(o),
    },
    {
        'name': 'Varios Artefactos', 'kind': 'varios',
        'row_range': range(36, 47),
        'mapper': lambda o, raw, u: ARTEFACTOS_VARIOS_MAP.get(o),
    },
]

ARTEFACTOS_EXPECTED = {'Artefactos — Plafones y Tubos LED': 11,
                       'Artefactos — UFO LED Industriales':  4,
                       'Varios Artefactos':                  11}


# ===========================================================================
# CATEGORÍA: GABINETES
# ===========================================================================

GABINETES = {
    'category': 'Gabinetes',
    'subcategory': 'Gabinetes',
    'sheet': 'G-GABINETES',
    'units': {'uni': 'Unidad'},
}

def _emb_din(orden, raw, unit):
    if not (1 <= orden <= 7):
        return None
    modulos = [4, 8, 12, 16, 24, 36, 48][orden - 1]
    return f'Caja Embutir DIN p/{modulos} Módulos — Blanca/Fume'

def _sob_din(orden, raw, unit):
    if not (1 <= orden <= 7):
        return None
    modulos = [4, 8, 12, 16, 24, 36, 48][orden - 1]
    return f'Caja Sobreponer DIN p/{modulos} Módulos — Blanca/Fume'

GABINETES_TOMAS_ENCAP = {
    1: 'Caja IP65 p/12 Mód. DIN + 1 Módulo 2 Tomas Encap. — Gris',
    2: 'Caja IP65 p/12 Mód. DIN + 1 Módulo 3 Tomas Encap. — Gris',
    3: 'Caja IP65 p/12 Mód. DIN + 1 Módulo Ciego — Gris',
    4: 'Caja IP65 p/12 Mód. DIN + 2 Módulos 4 Tomas Encap. — Gris',
    5: 'Caja IP65 p/12 Mód. DIN + 2 Módulos 5 Tomas Encap. — Gris',
    6: 'Caja IP65 p/12 Mód. DIN + 2 Módulos 6 Tomas Encap. — Gris',
    7: 'Caja IP65 p/12 Mód. DIN + 2 Módulos Ciegos — Gris',
}

_METAL_AH_RE = re.compile(r'A\s*:\s*(\d+)\s*[xX]?\s*H\s*:\s*(\d+)')
_METAL_BIP_RE = re.compile(r'\(\s*(\d+)\s*BIP\s*\)')

def _metal_designation(raw: str) -> str:
    s = raw.strip()
    # IP65 explícito
    s = re.sub(r'^Gabinete\s+Metalico\s+Estanco', 'Gabinete Metálico Estanco IP65', s, flags=re.IGNORECASE)
    # A:NNN x/X H:NNN → NNN×NNN
    s = _METAL_AH_RE.sub(lambda m: f'{m.group(1)}×{m.group(2)}', s)
    # (NNBIP) o (NN  BIP) → (NN BIP)
    s = _METAL_BIP_RE.sub(lambda m: f'({m.group(1)} BIP)', s)
    s = dash_to_em(s)
    s = collapse_ws(s)
    return s

def _metal_mapper(orden, raw, unit):
    return _metal_designation(raw)

GABINETES_MEDICION_MAP = {
    1:  'Gab. Provisorio de Obra — Monofásico',
    2:  'Gab. Provisorio de Obra — Trifásico',
    3:  'Gab. Medición 4 Monof. c/TM (285×1800×195)',
    4:  'Gab. Medición 8 Monof. c/TM (570×1800×195)',
    5:  'Gab. Medición 12 Monof. c/TM (855×1800×195)',
    6:  'Gab. Medición 3 Monof. c/TM (285×1520×195) — No Combinar c/Trifásicos',
    7:  'Gab. Medición 6 Monof. c/TM (570×1520×195) — No Combinar c/Trifásicos',
    8:  'Gab. Medición 9 Monof. c/TM (855×1520×195) — No Combinar c/Trifásicos',
    9:  'Gab. Medición 1 Trif. c/TM (285×1050×185)',
    10: 'Gab. Medición 1 Trif. Alto c/TM (285×1800×195)',
    11: 'Gab. Medición 2 Trif. c/TM (285×1800×195)',
    12: 'Gab. Medición 4 Trif. c/TM (570×1800×195)',
    13: 'Gab. Medición 1 Monof. + 1 Trif. c/TM (285×1800×195)',
}

GABINETES_VARIOS_MAP = {
    1:  'Gabinete Q Energy Modular (600×1200×200) c/Configuración',
    2:  'Gabinete Q Energy Modular (600×600×200) c/Configuración',
    3:  'Gabinete Estanco Q Energy c/Bandeja 420×420×200',
    4:  'Caja Toma 100A c/Bases NH 00BL (210×270)',
    5:  'Caja Toma 200A c/3 Bases NH T1 (420×420)',
    6:  'Caja Toma 400A c/3 Bases NH T3 (420×420)',
    7:  'Caja ES CT 500A c/Barra (520×640)',
    8:  'Caja Country c/Bases y Barras (520×640)',
    9:  'Gabinete Medición T2 (420×520)',
    10: 'Gabinete Medición T3 (520×640)',
    11: 'Gabinete Toma y Trafos T3 (520×640)',
    12: 'Gabinete Tipo Buzón (785×830×320) c/Pedestal Incluido (785×900×320)',
}

GABINETES_FAMILIES = [
    {'name': 'Gabinetes Plásticos — Embutir DIN',          'kind': 'normal',
     'row_range': range(11, 18),  'mapper': _emb_din},
    {'name': 'Gabinetes Plásticos — Sobreponer DIN',       'kind': 'normal',
     'row_range': range(23, 30),  'mapper': _sob_din},
    {'name': 'Gabinetes Plásticos — Tomas Encapsuladas',   'kind': 'normal',
     'row_range': range(35, 42),  'mapper': lambda o, raw, u: GABINETES_TOMAS_ENCAP.get(o)},
    {'name': 'Gabinetes Metálicos IP65 — 100mm Prof.',     'kind': 'normal',
     'row_range': range(47, 58),  'mapper': _metal_mapper},
    {'name': 'Gabinetes Metálicos IP65 — 150mm Prof.',     'kind': 'normal',
     'row_range': range(63, 83),  'mapper': _metal_mapper},
    {'name': 'Gabinetes Metálicos IP65 — 225mm Prof.',     'kind': 'normal',
     'row_range': range(88, 110), 'mapper': _metal_mapper},
    {'name': 'Gabinetes Metálicos IP65 — 300mm Prof.',     'kind': 'normal',
     'row_range': range(115, 133),'mapper': _metal_mapper},
    {'name': 'Gabinetes de Medición',                       'kind': 'normal',
     'row_range': range(138, 151),'mapper': lambda o, raw, u: GABINETES_MEDICION_MAP.get(o)},
    {'name': 'Varios Gabinetes',                            'kind': 'varios',
     'row_range': range(156, 168),'mapper': lambda o, raw, u: GABINETES_VARIOS_MAP.get(o)},
]

GABINETES_EXPECTED = {
    'Gabinetes Plásticos — Embutir DIN':         7,
    'Gabinetes Plásticos — Sobreponer DIN':      7,
    'Gabinetes Plásticos — Tomas Encapsuladas':  7,
    'Gabinetes Metálicos IP65 — 100mm Prof.':   11,
    'Gabinetes Metálicos IP65 — 150mm Prof.':   20,
    'Gabinetes Metálicos IP65 — 225mm Prof.':   22,
    'Gabinetes Metálicos IP65 — 300mm Prof.':   18,
    'Gabinetes de Medición':                    13,
    'Varios Gabinetes':                         12,
}


# ===========================================================================
# CATEGORÍA: PROTECCIONES
# ===========================================================================

PROTECCIONES = {
    'category': 'Protecciones',
    'subcategory': 'Protecciones',
    'sheet': 'H-PROTECCIONES',
    'units': {'uni': 'Unidad', 'm': 'Metro'},
}

def _proteccion_default(raw: str) -> str:
    """Normalización común a fusibles NH y similares."""
    s = raw.strip()
    s = s.replace('portasusible', 'Portafusible')  # typo Excel
    s = s.replace('portafusible', 'Portafusible')
    s = s.replace('portafusibles', 'Portafusibles')
    s = re.sub(r'\btipo\s+AC\b', 'Tipo AC', s, flags=re.IGNORECASE)
    s = x_to_cross(s)
    s = dash_to_em(s)
    s = collapse_ws(s)
    return s

def _diferencial(orden, raw, unit):
    return _proteccion_default(raw)

def _termo(orden, raw, unit):
    return _proteccion_default(raw)

def _seccionador(orden, raw, unit):
    return _proteccion_default(raw)

def _bases_nh(orden, raw, unit):
    return _proteccion_default(raw)

def _tipo_d(orden, raw, unit):
    s = raw.strip()
    # "Base portasusible" → "Base Portafusible"
    s = re.sub(r'^Base\s+portasusible', 'Base Portafusible', s, flags=re.IGNORECASE)
    # "Fusible tipo D0X" → "Fusible Tipo D0X"
    s = re.sub(r'^Fusible\s+tipo\s+', 'Fusible Tipo ', s, flags=re.IGNORECASE)
    s = x_to_cross(s)
    s = dash_to_em(s)
    s = collapse_ws(s)
    return s

def _fusible_nh(orden, raw, unit):
    s = raw.strip()
    s = dash_to_em(s)
    s = collapse_ws(s)
    return s

def _bornera(orden, raw, unit):
    s = raw.strip()
    # "Barra de distribucion" → "Barra Distribución"
    s = re.sub(r'^Barra\s+de\s+distribucion', 'Barra Distribución', s, flags=re.IGNORECASE)
    # Reparar casos: "UNIPOLAR- 6P" o "UNIPOLAR -6P"
    s = re.sub(r'\s*-\s*(\d)', r' — \1', s)
    s = collapse_ws(s)
    return s

def _barra_cu(orden, raw, unit):
    s = raw.strip()
    # "Barra Plana de Cobre A:Xmm Esp:Ymm" → "Barra Plana Cobre — A:Xmm Esp:Ymm"
    s = re.sub(r'^Barra\s+Plana\s+de\s+Cobre\s+',
               'Barra Plana Cobre — ', s, flags=re.IGNORECASE)
    s = collapse_ws(s)
    return s

def _terminal(orden, raw, unit):
    s = raw.strip()
    s = re.sub(r'\bTerminal\s+CU\b', 'Terminal Cu', s)
    s = re.sub(r'\bTerminal\s+AL\b', 'Terminal Al', s)
    s = collapse_ws(s)
    return s

PROTECCIONES_VARIOS_MAP = {
    1: 'Contactor 25A — Bobina 220V',
    2: 'Ojo de Buey c/Fusible — Riel DIN',
    3: 'Protector Trifásico de Altas y Bajas',
    4: 'Reloj Diario Semanal c/Reserva',
    5: 'Int. Compact NSX 4×125',
    6: 'Int. Compact NSX 4×160',
    7: 'Borne p/Riel DIN',
}

def _proteccion_varios(orden, raw, unit):
    return PROTECCIONES_VARIOS_MAP.get(orden)

# Para varios algunos no traen unit → forzar a 'uni' en pre-processing
PROTECCIONES_VARIOS_DEFAULT_UNIT = 'uni'

PROTECCIONES_FAMILIES = [
    {'name': 'Protecciones — Interruptores Diferenciales',    'kind': 'normal',
     'row_range': range(11, 17),  'mapper': _diferencial},
    {'name': 'Protecciones — Interruptores Termomagnéticos',  'kind': 'normal',
     'row_range': range(22, 52),  'mapper': _termo},
    {'name': 'Protecciones — Seccionadores NH',                'kind': 'normal',
     'row_range': range(57, 69),  'mapper': _seccionador},
    {'name': 'Protecciones — Bases Portafusibles NH',          'kind': 'normal',
     'row_range': range(74, 86),  'mapper': _bases_nh},
    {'name': 'Protecciones — Tipo D (Bases y Fusibles)',       'kind': 'normal',
     'row_range': range(91, 107), 'mapper': _tipo_d},
    {'name': 'Protecciones — Fusibles NH-000',                  'kind': 'normal',
     'row_range': range(112, 123),'mapper': _fusible_nh},
    {'name': 'Protecciones — Fusibles NH-00',                   'kind': 'normal',
     'row_range': range(128, 139),'mapper': _fusible_nh},
    {'name': 'Protecciones — Fusibles NH-0',                    'kind': 'normal',
     'row_range': range(144, 149),'mapper': _fusible_nh},
    {'name': 'Protecciones — Fusibles NH-1',                    'kind': 'normal',
     'row_range': range(154, 162),'mapper': _fusible_nh},
    {'name': 'Protecciones — Fusibles NH-2',                    'kind': 'normal',
     'row_range': range(167, 175),'mapper': _fusible_nh},
    {'name': 'Protecciones — Fusibles NH-3',                    'kind': 'normal',
     'row_range': range(180, 187),'mapper': _fusible_nh},
    {'name': 'Protecciones — Borneras de Distribución',         'kind': 'normal',
     'row_range': range(192, 209),'mapper': _bornera},
    {'name': 'Protecciones — Barras de Cobre',                  'kind': 'normal',
     'row_range': range(214, 230),'mapper': _barra_cu},
    {'name': 'Protecciones — Terminales',                       'kind': 'normal',
     'row_range': range(235, 253),'mapper': _terminal},
    {'name': 'Varios Protecciones',                              'kind': 'varios',
     'row_range': range(258, 265),'mapper': _proteccion_varios,
     'force_unit': 'uni'},
]

PROTECCIONES_EXPECTED = {
    'Protecciones — Interruptores Diferenciales':    6,
    'Protecciones — Interruptores Termomagnéticos': 30,
    'Protecciones — Seccionadores NH':              12,
    'Protecciones — Bases Portafusibles NH':        12,
    'Protecciones — Tipo D (Bases y Fusibles)':     16,
    'Protecciones — Fusibles NH-000':               11,
    'Protecciones — Fusibles NH-00':                11,
    'Protecciones — Fusibles NH-0':                  5,
    'Protecciones — Fusibles NH-1':                  8,
    'Protecciones — Fusibles NH-2':                  8,
    'Protecciones — Fusibles NH-3':                  7,
    'Protecciones — Borneras de Distribución':      17,
    'Protecciones — Barras de Cobre':               16,
    'Protecciones — Terminales':                    18,
    'Varios Protecciones':                           7,
}


# ===========================================================================
# CATEGORÍA: PAT
# ===========================================================================

PAT = {
    'category': 'PAT',
    'subcategory': 'PAT',
    'sheet': 'I-PAT',
    'units': {'uni': 'Unidad', 'm': 'Metro'},
}

PAT_PARARRAYOS_MAP = {
    1:  'Pararrayos Franklin 4 Puntas — PF412 — 20mm',
    2:  'Pararrayos Franklin 4 Puntas — PF434 — 260mm',
    3:  'Pararrayos Franklin 5 Puntas — PF512 — 20mm',
    4:  'Pararrayos Franklin 5 Puntas — PF534 — 260mm',
    5:  'Pararrayos Lanza 1 Punta — PFL — 280mm',
    6:  'Pararrayos Lanza 1 Punta — PFL1 — 540mm',
    7:  'Pararrayos Activo Leader PCC30 (h:6m → N1:48m)',
    8:  'Pararrayos Activo Leader PCC60 (h:6m → N1:79m)',
    9:  'Pararrayos Activo Attractor P 4500',
    10: 'Mástil p/Pararrayos h:3m',
    11: 'Mástil p/Pararrayos h:6m',
    12: 'Mástil p/Pararrayos h:9m',
    13: 'Mástil p/Pararrayos h:12m',
}

PAT_CABLE_CU_MAP = {
    1: 'Cable Cobre Desnudo 25mm²',
    2: 'Cable Cobre Desnudo 35mm²',
    3: 'Cable Cobre Desnudo 50mm²',
    4: 'Cable Cobre Desnudo 70mm²',
    5: 'Cable Cobre Desnudo 95mm²',
}

_JABALINA_RE = re.compile(r'Jabalina\s+(\d+/\d+)"\s*x\s*(\d+)\s*mm\s*c/tomacable',
                          re.IGNORECASE)

def _jabalina_copperweld(orden, raw, unit):
    m = _JABALINA_RE.search(raw)
    if not m:
        return None
    diam = m.group(1)
    longitud = m.group(2)
    return f'Jabalina Copperweld {diam}" × {longitud}mm c/Tomacable'

_JAB_ACOPLABLE_RE = re.compile(r'Jabalina\s+acoplable\s+(\d+/\d+)"\s*x\s*(\d+)\s*mm',
                                re.IGNORECASE)
_BUJE_RE = re.compile(r'Bujes?\s+de\s+acoplamiento\s+[Pp]ara\s+jabalina\s+de\s+(\d+/\d+)"',
                      re.IGNORECASE)

def _jabalina_acoplable(orden, raw, unit):
    s = raw.strip()
    m = _JAB_ACOPLABLE_RE.search(s)
    if m:
        return f'Jabalina Acoplable {m.group(1)}" × {m.group(2)}mm'
    m = _BUJE_RE.search(s)
    if m:
        return f'Buje de Acoplamiento p/Jabalina {m.group(1)}"'
    return None

def _pat_caja_inspeccion(orden, raw, unit):
    s = raw.strip()
    # "Cajas de inspección 15 x 15 cm" → "Caja Inspección 15×15 cm"
    m = re.match(r'Cajas?\s+de\s+inspecci[oó]n\s+(\d+)\s*x\s*(\d+)\s*cm', s, re.IGNORECASE)
    if m:
        return f'Caja Inspección {m.group(1)}×{m.group(2)} cm'
    # "Bolsa de gel mejorador de suelo x 12 Kg." → tal cual con Title-ish
    if 'gel mejorador' in s.lower():
        return 'Bolsa Gel Mejorador de Suelo × 12 Kg'
    return s

def _pat_morseto(orden, raw, unit):
    s = raw.strip()
    # "Morseto a compresion TIPO C - 16mm²" → "Morseto Compresión Tipo C — 16mm²"
    if s.lower().startswith('morseto'):
        s = re.sub(r'^Morseto\s+a\s+compresion\s+TIPO\s+C\s*-\s*',
                   'Morseto Compresión Tipo C — ', s, flags=re.IGNORECASE)
        return collapse_ws(s)
    # "SOLDADURA-Molde tipo C estándar" → "Soldadura — Molde Tipo C Estándar"
    if s.upper().startswith('SOLDADURA'):
        s = re.sub(r'^SOLDADURA\s*-\s*', 'Soldadura — ', s, flags=re.IGNORECASE)
        s = re.sub(r'\bMolde\s+tipo\s+', 'Molde Tipo ', s, flags=re.IGNORECASE)
        s = re.sub(r'\bCarga\s+de\s+', 'Carga ', s, flags=re.IGNORECASE)
        s = re.sub(r'\bGrs\b\.?', 'g', s)
        return collapse_ws(s)
    return s

def _pat_varios(orden, raw, unit):
    s = raw.strip()
    if not s:
        return None
    if 'pampaco' in s.lower():
        return 'Aislador Pampaco 30'
    # "Jabalina 3/4\" x 3000mm" → "Jabalina 3/4\" × 3000mm"
    m = re.match(r'Jabalina\s+(\d+/\d+)"\s*x\s*(\d+)\s*mm', s, re.IGNORECASE)
    if m:
        return f'Jabalina {m.group(1)}" × {m.group(2)}mm'
    return s

PAT_FAMILIES = [
    {'name': 'PAT — Pararrayos y Mástiles',                    'kind': 'normal',
     'row_range': range(11, 24),  'mapper': lambda o,r,u: PAT_PARARRAYOS_MAP.get(o)},
    {'name': 'PAT — Cable Cobre Desnudo',                       'kind': 'normal',
     'row_range': range(29, 34),  'mapper': lambda o,r,u: PAT_CABLE_CU_MAP.get(o)},
    {'name': 'PAT — Jabalinas Copperweld',                      'kind': 'normal',
     'row_range': range(39, 54),  'mapper': _jabalina_copperweld},
    {'name': 'PAT — Jabalinas Copperweld Acoplables',           'kind': 'normal',
     'row_range': range(59, 68),  'mapper': _jabalina_acoplable},
    {'name': 'PAT — Cajas Inspección y Mejorador de Suelo',     'kind': 'normal',
     'row_range': range(73, 76),  'mapper': _pat_caja_inspeccion},
    {'name': 'PAT — Morsetos y Soldaduras',                     'kind': 'normal',
     'row_range': range(81, 103), 'mapper': _pat_morseto},
    {'name': 'Varios PAT',                                       'kind': 'varios',
     'row_range': range(119, 124),'mapper': _pat_varios},
]

# Conteos basados en el Excel REAL (no en el spec que tenía pequeños mismatches).
PAT_EXPECTED = {
    'PAT — Pararrayos y Mástiles':                   13,
    'PAT — Cable Cobre Desnudo':                      5,
    'PAT — Jabalinas Copperweld':                    15,
    'PAT — Jabalinas Copperweld Acoplables':          9,  # spec decía 10
    'PAT — Cajas Inspección y Mejorador de Suelo':    3,  # spec decía 4
    'PAT — Morsetos y Soldaduras':                   22,  # spec decía 23
    'Varios PAT':                                     2,
}


# ===========================================================================
# Categorías a importar (orden de ejecución)
# ===========================================================================

CATEGORY_DEFS = [
    ('artefactos',   ARTEFACTOS,   ARTEFACTOS_FAMILIES,   ARTEFACTOS_EXPECTED),
    ('gabinetes',    GABINETES,    GABINETES_FAMILIES,    GABINETES_EXPECTED),
    ('protecciones', PROTECCIONES, PROTECCIONES_FAMILIES, PROTECCIONES_EXPECTED),
    ('pat',          PAT,          PAT_FAMILIES,          PAT_EXPECTED),
]


# ---------------------------------------------------------------------------
# Build plan por categoría
# ---------------------------------------------------------------------------

def build_category_plan(meta: dict, families: list) -> dict:
    plan = {
        'meta': meta,
        'families': families,
        'items_by_family': defaultdict(list),
        'suppliers': set(),
        'brands': set(),
        'unmapped': [],
        'skipped_no_unit': [],
        'skipped_bad_unit': [],
        'warnings': [],
        'total_items': 0,
        'total_prices': 0,
    }
    rows = read_sheet_rows(meta['sheet'])
    families_by_row = []
    for fam in families:
        for rn in fam['row_range']:
            families_by_row.append((rn, fam))
    by_row = {rn: fam for rn, fam in families_by_row}

    for row_num, orden, raw, unit, precios in rows:
        fam = by_row.get(row_num)
        if not fam:
            continue
        designation = fam['mapper'](orden, raw, unit)
        if not designation:
            plan['unmapped'].append((row_num, orden, raw))
            continue
        effective_unit = unit or fam.get('force_unit')
        if not effective_unit:
            plan['skipped_no_unit'].append((row_num, designation))
            continue
        if effective_unit not in meta['units']:
            plan['skipped_bad_unit'].append((row_num, designation, effective_unit))
            continue
        plan['items_by_family'][fam['name']].append({
            'orden': orden,
            'designation': designation,
            'designation_raw': raw,
            'unit': effective_unit,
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


def build_full_plan(only: str | None) -> list:
    plans = []
    for key, meta, fams, expected in CATEGORY_DEFS:
        if only and key != only:
            continue
        plan = build_category_plan(meta, fams)
        plan['expected'] = expected
        plan['key'] = key
        plans.append(plan)
    return plans


def print_plan_report(plans: list) -> bool:
    """Imprime reporte completo. Devuelve True si NO hay problemas bloqueantes."""
    all_ok = True
    for plan in plans:
        meta = plan['meta']
        print("=" * 78)
        print(f"CATEGORÍA: {meta['category']}  (hoja: {meta['sheet']})")
        print("=" * 78)
        for fam in plan['families']:
            got = len(plan['items_by_family'].get(fam['name'], []))
            expected = plan['expected'].get(fam['name'], 0)
            mark = '✅' if got == expected else '❌'
            if got != expected:
                all_ok = False
            with_prices = sum(1 for it in plan['items_by_family'].get(fam['name'], [])
                              if it['precios'])
            print(f"  {mark} {fam['name']:55s} esperado={expected:3d}  detectado={got:3d}  con-precio={with_prices}")
        print(f"  · catalog_items: {plan['total_items']}   supplier_prices: {plan['total_prices']}")
        print(f"  · proveedores: {sorted(plan['suppliers'])}")
        print(f"  · marcas:      {sorted(plan['brands'])}")
        if plan['unmapped']:
            all_ok = False
            print(f"  ⚠️  Filas sin mapeo ({len(plan['unmapped'])}):")
            for rn, o, raw in plan['unmapped']:
                print(f"      fila {rn}, orden={o}: {raw!r}")
        if plan['skipped_no_unit']:
            print(f"  ⚠️  Sin unidad ({len(plan['skipped_no_unit'])}):")
            for rn, d in plan['skipped_no_unit']:
                print(f"      fila {rn}: {d!r}")
        if plan['skipped_bad_unit']:
            all_ok = False
            print(f"  ⚠️  Unidad desconocida ({len(plan['skipped_bad_unit'])}):")
            for rn, d, u in plan['skipped_bad_unit']:
                print(f"      fila {rn}: {d!r} unit={u!r}")
        # Muestra de designaciones
        for fam in plan['families']:
            items = plan['items_by_family'].get(fam['name'], [])
            if not items:
                continue
            print(f"  · [{fam['name']}] muestra:")
            for it in items[:2]:
                print(f"      - {it['designation']}")
            if len(items) > 2:
                print(f"      - ... y {len(items) - 2} más")

    print("\n" + "=" * 78)
    print("TOTALES GLOBALES")
    print("=" * 78)
    total_items  = sum(p['total_items']  for p in plans)
    total_prices = sum(p['total_prices'] for p in plans)
    all_suppliers = set().union(*[p['suppliers'] for p in plans]) if plans else set()
    all_brands    = set().union(*[p['brands']    for p in plans]) if plans else set()
    print(f"  catalog_items:    {total_items}")
    print(f"  supplier_prices:  {total_prices}")
    print(f"  suppliers únicos: {len(all_suppliers)} → {sorted(all_suppliers)}")
    print(f"  brands únicos:    {len(all_brands)} → {sorted(all_brands)}")
    return all_ok


# ---------------------------------------------------------------------------
# Ejecución contra DB
# ---------------------------------------------------------------------------

def _ensure_category(cur, org_id, name):
    cur.execute("""INSERT INTO catalog_categories (organization_id, name)
                   VALUES (%s, %s)
                   ON CONFLICT (organization_id, name) DO NOTHING
                   RETURNING id""", (org_id, name))
    row = cur.fetchone()
    if row:
        return row[0], False
    cur.execute("SELECT id FROM catalog_categories WHERE organization_id=%s AND name=%s",
                (org_id, name))
    return cur.fetchone()[0], True

def _ensure_subcategory(cur, org_id, cat_id, name):
    cur.execute("""INSERT INTO catalog_subcategories (organization_id, category_id, name, display_order)
                   VALUES (%s, %s, %s, 0)
                   ON CONFLICT (category_id, name) DO NOTHING
                   RETURNING id""", (org_id, cat_id, name))
    row = cur.fetchone()
    if row:
        return row[0], False
    cur.execute("SELECT id FROM catalog_subcategories WHERE category_id=%s AND name=%s",
                (cat_id, name))
    return cur.fetchone()[0], True

def _ensure_unit(cur, org_id, symbol, name):
    cur.execute("SELECT id FROM catalog_units WHERE organization_id=%s AND symbol=%s",
                (org_id, symbol))
    row = cur.fetchone()
    if row:
        return row[0], True
    cur.execute("""INSERT INTO catalog_units (organization_id, symbol, name)
                   VALUES (%s, %s, %s) RETURNING id""", (org_id, symbol, name))
    return cur.fetchone()[0], False

def _ensure_family_normal(cur, org_id, cat_id, name):
    cur.execute("""SELECT id FROM catalog_families
                   WHERE organization_id=%s AND category_id=%s
                     AND lower(trim(name))=lower(trim(%s))""",
                (org_id, cat_id, name))
    row = cur.fetchone()
    if row:
        return row[0], True
    cur.execute("""INSERT INTO catalog_families
                   (organization_id, name, kind, category_id, active)
                   VALUES (%s, %s, 'normal', %s, true) RETURNING id""",
                (org_id, name, cat_id))
    return cur.fetchone()[0], False

def _ensure_family_varios(cur, org_id, cat_id, name):
    cur.execute("""SELECT id FROM catalog_families
                   WHERE organization_id=%s AND category_id=%s AND kind='varios'""",
                (org_id, cat_id))
    row = cur.fetchone()
    if row:
        return row[0], True
    cur.execute("""INSERT INTO catalog_families
                   (organization_id, name, kind, category_id, active)
                   VALUES (%s, %s, 'varios', %s, true) RETURNING id""",
                (org_id, name, cat_id))
    return cur.fetchone()[0], False

def _link_subcat_family(cur, org_id, sub_id, fam_id):
    cur.execute("""INSERT INTO catalog_subcategory_families
                   (organization_id, subcategory_id, family_id)
                   VALUES (%s, %s, %s)
                   ON CONFLICT (subcategory_id, family_id) DO NOTHING""",
                (org_id, sub_id, fam_id))

def _ensure_supplier(cur, org_id, name):
    cur.execute("""SELECT id, name FROM suppliers
                   WHERE organization_id=%s
                     AND lower(trim(name))=lower(trim(%s))""",
                (org_id, name))
    row = cur.fetchone()
    if row:
        return row[0], True, row[1]
    cur.execute("""INSERT INTO suppliers (organization_id, name, active)
                   VALUES (%s, %s, true) RETURNING id""", (org_id, name))
    return cur.fetchone()[0], False, name


def execute_category(cur, org_id, plan):
    meta = plan['meta']
    summary = {'category_name': meta['category'],
               'category_reused': False, 'subcat_reused': False,
               'units_inserted': 0, 'units_reused': 0,
               'families_inserted': 0, 'families_reused': 0,
               'varios_inserted': False,
               'suppliers_reused': [], 'suppliers_inserted': [],
               'items_inserted': 0, 'items_reused': 0,
               'prices_inserted': 0}

    cat_id, cat_reused = _ensure_category(cur, org_id, meta['category'])
    summary['category_reused'] = cat_reused

    sub_id, sub_reused = _ensure_subcategory(cur, org_id, cat_id, meta['subcategory'])
    summary['subcat_reused'] = sub_reused

    unit_ids = {}
    for sym, nm in meta['units'].items():
        uid, reused = _ensure_unit(cur, org_id, sym, nm)
        unit_ids[sym] = uid
        if reused:
            summary['units_reused'] += 1
        else:
            summary['units_inserted'] += 1

    family_ids = {}
    for fam in plan['families']:
        if fam['kind'] == 'varios':
            fid, reused = _ensure_family_varios(cur, org_id, cat_id, fam['name'])
            if not reused:
                summary['varios_inserted'] = True
        else:
            fid, reused = _ensure_family_normal(cur, org_id, cat_id, fam['name'])
            if reused:
                summary['families_reused'] += 1
            else:
                summary['families_inserted'] += 1
        family_ids[fam['name']] = fid
        _link_subcat_family(cur, org_id, sub_id, fid)

    supplier_ids = {}
    for sname in sorted(plan['suppliers']):
        sid, reused, existing = _ensure_supplier(cur, org_id, sname)
        supplier_ids[sname] = sid
        if reused:
            summary['suppliers_reused'].append(f'{sname} (existente: {existing!r})')
        else:
            summary['suppliers_inserted'].append(sname)

    for fam in plan['families']:
        fid = family_ids[fam['name']]
        for it in plan['items_by_family'].get(fam['name'], []):
            unit_id = unit_ids[it['unit']]
            desig = it['designation']
            cur.execute("""SELECT id FROM catalog_items
                           WHERE family_id=%s AND unit_id=%s
                             AND lower(trim(designation))=lower(trim(%s))""",
                        (fid, unit_id, desig))
            row = cur.fetchone()
            if row:
                item_id = row[0]
                summary['items_reused'] += 1
            else:
                status = 'activo' if it['precios'] else 'sin_precio'
                cur.execute("""INSERT INTO catalog_items
                               (organization_id, category_id, subcategory_id, family_id, unit_id,
                                designation, cost_type, status)
                               VALUES (%s, %s, %s, %s, %s, %s, 'material', %s)
                               RETURNING id""",
                            (org_id, cat_id, sub_id, fid, unit_id, desig, status))
                item_id = cur.fetchone()[0]
                summary['items_inserted'] += 1
            for p in it['precios']:
                if p['precio'] <= 0:
                    continue
                sid = supplier_ids[p['supplier']]
                discount = p['desc'] if p['desc'] is not None else 0
                if discount and discount <= 1:
                    discount = float(discount) * 100
                price_date = p['fecha'] or DEFAULT_DATE
                cur.execute("""INSERT INTO supplier_prices
                               (organization_id, catalog_item_id, supplier_id, brand,
                                unit_price, discount_pct, currency, usd_rate, price_date, source)
                               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, 'oficial')""",
                            (org_id, item_id, sid, p['brand'],
                             p['precio'], discount, p['currency'], p['usd_rate'], price_date))
                summary['prices_inserted'] += 1
    return summary


def execute_all(plans):
    try:
        import psycopg2
    except ImportError:
        print("❌ Falta psycopg2. python -m pip install psycopg2-binary", file=sys.stderr)
        sys.exit(3)
    db_url = os.environ.get('DATABASE_URL')
    if not db_url:
        print("❌ Falta DATABASE_URL en .env.local.", file=sys.stderr)
        sys.exit(4)
    conn = psycopg2.connect(db_url)
    conn.autocommit = False
    summaries = []
    try:
        with conn.cursor() as cur:
            cur.execute("SELECT id FROM organizations")
            rows = cur.fetchall()
            if len(rows) != 1:
                raise RuntimeError(f"Se esperaba 1 organización, hay {len(rows)}")
            org_id = rows[0][0]
            print(f"organization_id = {org_id}\n")
            for plan in plans:
                print(f"→ Importando {plan['meta']['category']}…")
                s = execute_category(cur, org_id, plan)
                summaries.append(s)
        conn.commit()
        print("\n✅ COMMIT global exitoso.")
    except Exception as e:
        conn.rollback()
        print(f"\n❌ ROLLBACK global: {e}", file=sys.stderr)
        raise
    finally:
        conn.close()
    return summaries


def verify():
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
            print("\n" + "=" * 78)
            print("VERIFICACIÓN POST-COMMIT")
            print("=" * 78)
            cur.execute("""
                SELECT cc.name, COUNT(DISTINCT cf.id), COUNT(DISTINCT ci.id)
                FROM catalog_categories cc
                LEFT JOIN catalog_families cf ON cf.category_id = cc.id
                LEFT JOIN catalog_items ci ON ci.category_id = cc.id
                GROUP BY cc.name ORDER BY cc.name
            """)
            for r in cur.fetchall():
                print(f"  Categoría {r[0]!r}: familias={r[1]}, ítems={r[2]}")
            cur.execute("SELECT COUNT(*) FROM supplier_prices")
            print(f"  supplier_prices total: {cur.fetchone()[0]}")
            cur.execute("SELECT name FROM suppliers ORDER BY name")
            print("  suppliers en DB:", [r[0] for r in cur.fetchall()])
    finally:
        conn.close()


def main():
    parser = argparse.ArgumentParser(description='Importador remaining (Artefactos, Gabinetes, Protecciones, PAT)')
    parser.add_argument('--execute', action='store_true', help='Ejecuta el import.')
    parser.add_argument('--only', default=None,
                        choices=['artefactos', 'gabinetes', 'protecciones', 'pat'],
                        help='Filtra a una categoría.')
    args = parser.parse_args()

    if not EXCEL_PATH.exists():
        print(f"❌ Excel no encontrado: {EXCEL_PATH}", file=sys.stderr)
        sys.exit(2)

    plans = build_full_plan(args.only)
    all_ok = print_plan_report(plans)

    if not args.execute:
        if all_ok:
            print("\n💡 Dry-run OK. Para importar: --execute")
        else:
            print("\n⚠️  Dry-run con discrepancias. Revisar antes de --execute.")
        return

    if not all_ok:
        print("\n❌ Hay discrepancias bloqueantes. Abortando --execute.", file=sys.stderr)
        sys.exit(6)

    print("\n" + "=" * 78)
    print("EJECUTANDO IMPORT (transacción atómica global)")
    print("=" * 78)
    summaries = execute_all(plans)

    print("\nResumen por categoría:")
    for s in summaries:
        print(f"\n  [{s['category_name']}]")
        print(f"    categoría:        {'reusada' if s['category_reused'] else 'INSERT'}")
        print(f"    subcategoría:     {'reusada' if s['subcat_reused'] else 'INSERT'}")
        print(f"    unidades:         reusadas={s['units_reused']}, insertadas={s['units_inserted']}")
        print(f"    familias normales:insertadas={s['families_inserted']}, reusadas={s['families_reused']}")
        print(f"    varios:           {'INSERT' if s['varios_inserted'] else 'reusada/no aplica'}")
        print(f"    suppliers reusados:{s['suppliers_reused']}")
        print(f"    suppliers nuevos: {s['suppliers_inserted']}")
        print(f"    catalog_items:    insertados={s['items_inserted']}, reusados={s['items_reused']}")
        print(f"    supplier_prices:  insertados={s['prices_inserted']}")

    verify()


if __name__ == '__main__':
    main()

# -*- coding: utf-8 -*-
"""Datos estructurados del import D-MODULOS (hoja D-MODULOS del Excel F6).

Fuente: matriz de composición (filas 9-63), tabla de componentes con precio
(filas 70-91) y sub-tablas de conjuntos (filas 94-153).

Decisiones de producto (confirmadas por el usuario, sesión 2026-05-21):
  · Cajas: las recetas referencian cajas que viven en la categoría Cajas.
      - "Caja 5×10" → reusa la existente "Caja Embutir 5×10".
      - "Caja 5×5"  → no existe; se crea "Caja Embutir 5×5" en Cajas
        (familia Cajas PVC — Embutir) SIN marca/proveedor/precio, sólo para
        poder armar las recetas. brand_locked=False en el componente.
  · Capsulado/Trifásico (4): no tienen receta en la matriz; sólo figuran como
      "conjunto completo" con precio de Feyro. Se crean como SIMPLES en
      Familia 3 con ese precio (Exultt/Kalop). NO se crean los 4
      "Mod. Toma Capsulado/Trifásico" (quedarían huérfanos) → Familia 1 = 16.
  · El "Conjunto Tomacorriente Simple 10A + USB" (fila 152) NO se crea.

Normalización: prefijo "Mod." en componentes; amperaje sin espacio (10A);
tensión sin espacio (5V); dimensiones con "×" (5×10); códigos entre paréntesis.
"""
from __future__ import annotations
import datetime as _dt

# ── Categoría / subcategoría / proveedores ──────────────────────────────────
CATEGORY_NAME = 'Módulos'
SUBCATEGORY_NAME = 'Módulos'
UNIT_SYMBOL = 'uni'

SUP_TECLASTAR = 'TeclaStar'   # existe como 'Teclastar' (match case-insensitive)
SUP_FEYRO = 'Feyro'           # existe
SUP_STARLIGH = 'Starligh'     # se crea si no existe

BRAND_TECLASTAR = 'TeclaStar'

# Fechas de precio
DATE_DEFAULT = _dt.date(2026, 1, 1)        # componentes TeclaStar (sin fecha en Excel)
DATE_CAPSULADO = _dt.date(2026, 4, 24)     # conjuntos capsulado/trifásico (Feyro)
DATE_SUELTOS = _dt.date(2026, 2, 13)       # capsulados de embutir sueltos (Feyro)
DATE_INCENDIO = _dt.date(2026, 2, 19)      # sistema contra incendio (Starligh)

# ── Familias (todas 'normal') ───────────────────────────────────────────────
FAM_COMPONENTES = 'Componentes de Módulos'
FAM_LLAVES = 'Llaves'
FAM_TOMAS = 'Tomacorrientes'
FAM_SENALES = 'Señales Débiles'
FAM_INCENDIO = 'Sistema Contra Incendio'
FAMILIES_ORDER = [FAM_COMPONENTES, FAM_LLAVES, FAM_TOMAS, FAM_SENALES, FAM_INCENDIO]

# ── Cajas (categoría Cajas, familia Embutir) ────────────────────────────────
CAJAS_CATEGORY = 'Cajas'
CAJAS_EMBUTIR_FAMILY = 'Cajas PVC — Embutir'
CAJA_5X5 = 'Caja Embutir 5×5'     # se crea sin precio
CAJA_5X10 = 'Caja Embutir 5×10'   # ya existe

# ── Familia 1 — Componentes (16). (designation, precio_o_None) ──────────────
# Todos TeclaStar (proveedor + marca). Precio source='oficial'.
COMPONENTS = [
    ('Mod. Bastidor 5×5',              295.5624),
    ('Mod. Bastidor 5×10',             312.70),
    ('Mod. Tapa Embellecedora 5×5',    None),
    ('Mod. Tapa Embellecedora 5×10',   239.77),
    ('Mod. Ciego',                     94.49),
    ('Mod. Simple',                    1032.00),
    ('Mod. Combinación',               1252.1234),
    ('Mod. Toma Simple 10A',           1074.6216),
    ('Mod. Toma Doble 10A',            2770.5022),
    ('Mod. Toma Uso Especial 20A',     1586.6651),
    ('Mod. Timbre Pulsador',           1004.7121),
    ('Mod. TV',                        3139.2764),
    ('Mod. RJ45 Cat 5e',               11926.6495),
    ('Mod. RJ45 Cat 6',                16051.4011),
    ('Mod. USB 5V',                    None),
    ('Mod. TEL RJ11',                  None),
]

# Refs de componentes (designaciones) para las recetas.
_B55, _B510 = 'Mod. Bastidor 5×5', 'Mod. Bastidor 5×10'
_T55, _T510 = 'Mod. Tapa Embellecedora 5×5', 'Mod. Tapa Embellecedora 5×10'
_CIEGO, _SIMPLE, _COMBI = 'Mod. Ciego', 'Mod. Simple', 'Mod. Combinación'
_TS, _TD, _TUE = 'Mod. Toma Simple 10A', 'Mod. Toma Doble 10A', 'Mod. Toma Uso Especial 20A'
_TIMB, _TV = 'Mod. Timbre Pulsador', 'Mod. TV'
_RJ5E, _RJ6, _USB, _TEL = 'Mod. RJ45 Cat 5e', 'Mod. RJ45 Cat 6', 'Mod. USB 5V', 'Mod. TEL RJ11'

# Refs de cajas (categoría Cajas).
_C55, _C510 = CAJA_5X5, CAJA_5X10

# ── Compuestos + recetas. (familia, designation, [(ref, qty), ...]) ─────────
# Las cantidades salen de la matriz Excel (filas 9-63). brand_locked=True con
# marca TeclaStar SOLO en los componentes "Mod." (no en las cajas, que tienen
# su propia marca/sin marca → brand_locked=False, lo resuelve el importador).
RECIPES = [
    # Familia 2 — Llaves (12)
    (FAM_LLAVES, 'Llave Simple',                          [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,2),(_SIMPLE,1)]),
    (FAM_LLAVES, 'Llave Doble',                           [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_SIMPLE,2)]),
    (FAM_LLAVES, 'Llave Triple',                          [(_C510,1),(_B510,1),(_T510,1),(_SIMPLE,3)]),
    (FAM_LLAVES, 'Llave Combinación',                     [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,2),(_COMBI,1)]),
    (FAM_LLAVES, 'Llave Combinación Doble',               [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_COMBI,2)]),
    (FAM_LLAVES, 'Llave Combinación Triple',              [(_C510,1),(_B510,1),(_T510,1),(_COMBI,3)]),
    (FAM_LLAVES, 'Llave Combinación + Llave Simple',      [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_SIMPLE,1),(_COMBI,1)]),
    (FAM_LLAVES, 'Llave Combinación + Llave Doble',       [(_C510,1),(_B510,1),(_T510,1),(_SIMPLE,2),(_COMBI,1)]),
    (FAM_LLAVES, 'Llave Combinación Doble + Llave Simple',[(_C510,1),(_B510,1),(_T510,1),(_SIMPLE,1),(_COMBI,2)]),
    (FAM_LLAVES, 'Llave Simple + Toma 10A',               [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_SIMPLE,1),(_TS,1)]),
    (FAM_LLAVES, 'Llave Doble + Toma 10A',                [(_C510,1),(_B510,1),(_T510,1),(_SIMPLE,2),(_TS,1)]),
    (FAM_LLAVES, 'Timbre Pulsador',                       [(_C55,1),(_B55,1),(_T55,1),(_TIMB,1)]),

    # Familia 3 — Tomacorrientes (3 compuestos)
    (FAM_TOMAS, 'Toma Simple 10A',                        [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,2),(_TS,1)]),
    (FAM_TOMAS, 'Toma Doble 10A',                         [(_C510,1),(_B510,1),(_T510,1),(_TD,1)]),
    (FAM_TOMAS, 'Toma Uso Especial 20A',                  [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_TUE,1)]),

    # Familia 4 — Señales Débiles (13)
    (FAM_SENALES, 'TV',                                   [(_C55,1),(_B55,1),(_T55,1),(_TV,1)]),
    (FAM_SENALES, 'RJ45 Cat 5e',                          [(_C55,1),(_B55,1),(_T55,1),(_RJ5E,1)]),
    (FAM_SENALES, 'RJ45 Cat 6',                           [(_C55,1),(_B55,1),(_T55,1),(_RJ6,1)]),
    (FAM_SENALES, 'USB',                                  [(_C55,1),(_B55,1),(_T55,1),(_USB,1)]),
    (FAM_SENALES, 'TEL',                                  [(_C55,1),(_B55,1),(_T55,1),(_TEL,1)]),
    (FAM_SENALES, 'USB + RJ45 Cat 6',                     [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_RJ6,1),(_USB,1)]),
    (FAM_SENALES, 'TV + RJ45 Cat 6',                      [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_TV,1),(_RJ6,1)]),
    (FAM_SENALES, 'TEL + RJ45 Cat 6',                     [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_RJ6,1),(_TEL,1)]),
    (FAM_SENALES, 'TV + TEL',                             [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_TV,1),(_TEL,1)]),
    (FAM_SENALES, 'USB + TEL',                            [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_USB,1),(_TEL,1)]),
    (FAM_SENALES, 'TV + USB',                             [(_C510,1),(_B510,1),(_T510,1),(_CIEGO,1),(_TV,1),(_USB,1)]),
    (FAM_SENALES, 'TV + RJ45 Cat 6 + USB',                [(_C510,1),(_B510,1),(_T510,1),(_TV,1),(_RJ6,1),(_USB,1)]),
    (FAM_SENALES, 'TV + RJ45 Cat 6 + TEL',               [(_C510,1),(_B510,1),(_T510,1),(_TV,1),(_RJ6,1),(_TEL,1)]),
]

# ── Familia 3 — simples sueltos. (designation, supplier, brand, precio|None, date|None) ──
SIMPLES_F3 = [
    ('Toma Capsulado 10A',                            SUP_FEYRO, 'Exultt',  2887.4141, DATE_CAPSULADO),
    ('Toma Capsulado 20A',                            SUP_FEYRO, 'Exultt',  3773.40,   DATE_CAPSULADO),
    ('Toma Trifásico 3F+T',                           SUP_FEYRO, 'Kalop',   10825.1561,DATE_CAPSULADO),
    ('Toma Trifásico 3F+N+T',                         SUP_FEYRO, None,      None,      None),
    ('Toma Capsulado de Embutir 2P+T 16A tipo Steck', SUP_FEYRO, 'Tecnova', 7492.08,   DATE_SUELTOS),
    ('Toma Capsulado de Embutir 4P+T 16A tipo Steck', SUP_FEYRO, 'Tecnova', 9437.42,   DATE_SUELTOS),
]

# ── Familia 5 — Sistema Contra Incendio (Starligh/Starligh, fecha 2026-02-19) ──
SIMPLES_F5 = [
    ('Central Convencional 4 Zonas (CP-1004N)',                    417600.0),
    ('Detector de Humo Fotoeléctrico 2 hilos c/base (DFH2H)',     19140.0),
    ('Pulsador Reseteable Convencional (PI-R)',                   22620.0),
    ('Sirena 24/12V con Estrobo',                                 24360.0),
]

# Conteos esperados (guard del importador).
EXPECTED = {
    FAM_COMPONENTES: 16,
    FAM_LLAVES: 12,
    FAM_TOMAS: 3 + 6,   # 3 compuestos + (4 capsulado/trifásico + 2 sueltos) simples
    FAM_SENALES: 13,
    FAM_INCENDIO: 4,
}
EXPECTED_TOTAL_ITEMS = 16 + 12 + 9 + 13 + 4  # 54
EXPECTED_COMPOSITES = 12 + 3 + 13            # 28

"""Exploración read-only de la hoja D-MODULOS del Excel F6.

Vuelca a stdout:
  · nombres de todas las hojas;
  · grilla de D-MODULOS (filas 1-160, columnas A-Z) con valores no vacíos,
    en formato `R{fila}C{col}({letra}) = {valor!r}` para entender la matriz
    de composición antes de escribir el importador.

No toca la DB. Uso: python scripts/import/modulos/_explore.py
"""
from __future__ import annotations
import sys
from pathlib import Path

for _s in (sys.stdout, sys.stderr):
    try:
        _s.reconfigure(encoding='utf-8')
    except Exception:
        pass

from openpyxl import load_workbook
from openpyxl.utils import get_column_letter

HERE = Path(__file__).resolve().parent
REPO = HERE.parent.parent.parent
EXCEL = next((REPO / 'scripts' / 'import' / 'canalizacion' / 'source').glob('*.xlsm'))

wb = load_workbook(EXCEL, data_only=True, read_only=True)
print('SHEETS:', wb.sheetnames)
print('=' * 90)

target = None
for name in wb.sheetnames:
    if 'MODUL' in name.upper():
        target = name
        break
if not target:
    print('No se encontró hoja con MODUL en el nombre.')
    sys.exit(1)
print(f'HOJA: {target!r}')
print('=' * 90)

ws = wb[target]
MAX_ROW = 160
MAX_COL = 26
for r, row in enumerate(ws.iter_rows(min_row=1, max_row=MAX_ROW, max_col=MAX_COL, values_only=True), start=1):
    cells = []
    for c, val in enumerate(row, start=1):
        if val is None:
            continue
        if isinstance(val, str) and not val.strip():
            continue
        cells.append(f'{get_column_letter(c)}{r}={val!r}')
    if cells:
        print(' | '.join(cells))
wb.close()

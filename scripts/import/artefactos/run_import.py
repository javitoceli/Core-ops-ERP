"""
run_import.py — Wrapper que delega al orquestador filtrando a 'artefactos'.
Para correr atómicamente las 4 categorías juntas, usar:
    python scripts/import/run_all_remaining.py [--execute]
"""
from __future__ import annotations
import sys
from pathlib import Path

HERE = Path(__file__).resolve().parent
sys.path.insert(0, str(HERE.parent))

import run_all_remaining  # noqa: E402

if __name__ == '__main__':
    # Inyecta --only=artefactos si no está
    if '--only' not in ' '.join(sys.argv):
        sys.argv.extend(['--only', 'artefactos'])
    run_all_remaining.main()

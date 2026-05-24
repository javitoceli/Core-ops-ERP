#!/usr/bin/env python3
"""Aplica un archivo de migración SQL contra DATABASE_URL (.env.local).

Uso:  python scripts/db/apply_migration.py supabase/migrations/044_component_selected_recipe.sql

Ejecuta el archivo completo en una transacción. El archivo puede contener
varias sentencias y funciones con dollar-quoting ($$...$$).
"""
import os
import sys
import pathlib

try:
    import psycopg2
except ImportError:
    sys.exit("psycopg2 no instalado. Instalá: pip install psycopg2-binary")


def load_env(path: pathlib.Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        os.environ.setdefault(key.strip(), val.strip())


def main() -> None:
    if len(sys.argv) < 2:
        sys.exit("Falta el path de la migración.")
    root = pathlib.Path(__file__).resolve().parents[2]
    load_env(root / ".env.local")
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL no definido en el entorno ni en .env.local")

    mig_path = pathlib.Path(sys.argv[1])
    if not mig_path.is_absolute():
        mig_path = root / mig_path
    sql = mig_path.read_text(encoding="utf-8")

    print(f"Aplicando {mig_path.name} ...")
    conn = psycopg2.connect(db_url)
    try:
        with conn:
            with conn.cursor() as cur:
                cur.execute(sql)
        print("OK — migración aplicada.")
    finally:
        conn.close()


if __name__ == "__main__":
    main()

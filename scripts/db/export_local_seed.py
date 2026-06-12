#!/usr/bin/env python3
"""Exporta los DATOS de la instancia de Supabase (hosted dev) a supabase/seed.sql.

Uso:  python scripts/db/export_local_seed.py [--db-url <url>]

Propósito (egress / dev local): generar el seed que `supabase db reset` carga
en la instancia LOCAL después de aplicar las migraciones, de modo que el stack
local quede con el mismo dataset del piloto (catálogo, recetas, revisiones,
precios) y los mismos usuarios (mismos UUID y password hash → mismas
credenciales). Corre UNA vez (o cuando se quiera refrescar el dataset local);
es la única lectura completa contra la nube de todo el flujo local.

Qué exporta:
  · auth.users + auth.identities (los UUID originales: las FKs de
    organization_members / created_by / requested_by los referencian).
  · TODAS las tablas de public con filas (excluye columnas GENERATED como
    supplier_prices.net_price; se recalculan solas).
  · setval() de las secuencias de public que tengan valor.

Cómo lo carga el local:
  El seed corre dentro de una transacción con session_replication_role=replica
  (psql como superuser local): triggers y FKs desactivados durante la carga →
  los datos quedan EXACTAMENTE como en el origen (sin re-disparar triggers de
  recompute, defaults de recetas, is_min_price, etc.).

Resolución de DATABASE_URL (origen):
  1. --db-url explícito.
  2. .env.hosted.local (perfil hosted guardado por switch-supabase-env.mjs).
  3. .env.local.

El archivo generado (supabase/seed.sql) está GITIGNOREADO: contiene datos del
piloto y hashes de password. No versionar.
"""
import os
import sys
import pathlib
import datetime

try:
    import psycopg2
except ImportError:
    sys.exit("psycopg2 no instalado. Instalá: pip install psycopg2-binary")

ROOT = pathlib.Path(__file__).resolve().parents[2]
OUT_PATH = ROOT / "supabase" / "seed.sql"
BATCH = 200

# Columnas de auth.users que GoTrue lee con scan no-nullable: si vienen NULL
# del origen, romper el login local. Se exportan coalesceadas a ''.
AUTH_USERS_TEXT_COALESCE = {
    "confirmation_token", "recovery_token", "email_change_token_new",
    "email_change", "phone_change", "phone_change_token",
    "email_change_token_current", "reauthentication_token",
}


def load_env_file(path: pathlib.Path) -> dict:
    env = {}
    if not path.exists():
        return env
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        env[key.strip()] = val.strip()
    return env


def resolve_db_url() -> str:
    args = sys.argv[1:]
    if "--db-url" in args:
        i = args.index("--db-url")
        if i + 1 >= len(args):
            sys.exit("--db-url requiere un valor.")
        return args[i + 1]
    for fname in (".env.hosted.local", ".env.local"):
        env = load_env_file(ROOT / fname)
        if env.get("DATABASE_URL"):
            print(f"Origen: DATABASE_URL de {fname}")
            return env["DATABASE_URL"]
    sys.exit("DATABASE_URL no encontrado (.env.hosted.local / .env.local) ni --db-url.")


def quote_ident(name: str) -> str:
    return '"' + name.replace('"', '""') + '"'


def table_columns(cur, schema: str, table: str) -> list:
    """Columnas insertables (excluye GENERATED ALWAYS AS (...) STORED)."""
    cur.execute(
        """
        select column_name, is_identity, identity_generation
        from information_schema.columns
        where table_schema = %s and table_name = %s
          and is_generated = 'NEVER'
        order by ordinal_position
        """,
        (schema, table),
    )
    return cur.fetchall()


def export_table(cur, out, schema: str, table: str, coalesce_empty: set | None = None) -> int:
    cols = table_columns(cur, schema, table)
    if not cols:
        return 0
    col_names = [c[0] for c in cols]
    has_always_identity = any(c[1] == "YES" and c[2] == "ALWAYS" for c in cols)

    select_parts = []
    for name in col_names:
        ident = quote_ident(name)
        if coalesce_empty and name in coalesce_empty:
            select_parts.append(f"coalesce({ident}::text, '')")
        else:
            # ::text uniforme: el INSERT vuelve a coercionar al tipo de la
            # columna (literal → jsonb/uuid/numeric/timestamptz/array/bool).
            select_parts.append(f"{ident}::text")
    cur.execute(f"select {', '.join(select_parts)} from {quote_ident(schema)}.{quote_ident(table)}")
    rows = cur.fetchall()
    if not rows:
        return 0

    qualified = f"{quote_ident(schema)}.{quote_ident(table)}"
    cols_sql = ", ".join(quote_ident(c) for c in col_names)
    overriding = " overriding system value" if has_always_identity else ""
    placeholder = "(" + ", ".join(["%s"] * len(col_names)) + ")"

    out.write(f"\n-- {schema}.{table} ({len(rows)} filas)\n")
    for start in range(0, len(rows), BATCH):
        chunk = rows[start:start + BATCH]
        values = ",\n  ".join(
            cur.mogrify(placeholder, row).decode("utf-8") for row in chunk
        )
        out.write(f"insert into {qualified} ({cols_sql}){overriding} values\n  {values};\n")
    return len(rows)


def main() -> None:
    db_url = resolve_db_url()
    conn = psycopg2.connect(db_url)
    host = conn.get_dsn_parameters().get("host", "?")
    print(f"Conectado a {host}. Exportando a {OUT_PATH} ...")

    total = 0
    with conn, conn.cursor() as cur, open(OUT_PATH, "w", encoding="utf-8", newline="\n") as out:
        stamp = datetime.datetime.now(datetime.timezone.utc).strftime("%Y-%m-%d %H:%M UTC")
        out.write(
            "-- ============================================================\n"
            "-- supabase/seed.sql — GENERADO por scripts/db/export_local_seed.py\n"
            f"-- Origen: {host} · {stamp}\n"
            "-- Datos del piloto + usuarios auth para la instancia LOCAL.\n"
            "-- GITIGNORADO: contiene datos reales y hashes de password.\n"
            "-- Cargado por `supabase db reset` DESPUÉS de las migraciones.\n"
            "-- ============================================================\n"
            "begin;\n"
            "-- Desactiva triggers y FKs durante la carga: los datos quedan\n"
            "-- exactamente como en el origen (sin re-disparar recomputes).\n"
            "set local session_replication_role = 'replica';\n"
        )

        # auth primero (organization_members & co. referencian auth.users).
        for table in ("users", "identities"):
            coalesce = AUTH_USERS_TEXT_COALESCE if table == "users" else None
            n = export_table(cur, out, "auth", table, coalesce)
            print(f"  auth.{table}: {n} filas")
            total += n

        cur.execute(
            """
            select tablename from pg_tables
            where schemaname = 'public'
            order by tablename
            """
        )
        for (table,) in cur.fetchall():
            n = export_table(cur, out, "public", table)
            if n:
                print(f"  public.{table}: {n} filas")
            total += n

        # Secuencias de public con valor corriente (uuid PKs no las usan, pero
        # cualquier serial/identity queda alineado).
        cur.execute(
            "select schemaname, sequencename, last_value from pg_sequences "
            "where schemaname = 'public' and last_value is not null"
        )
        seqs = cur.fetchall()
        if seqs:
            out.write("\n-- Secuencias\n")
            for sch, seq, last in seqs:
                out.write(
                    f"select setval('{quote_ident(sch)}.{quote_ident(seq)}', {last}, true);\n"
                )

        out.write("\ncommit;\n")

    conn.close()
    print(f"OK — {total} filas exportadas a {OUT_PATH}.")


if __name__ == "__main__":
    main()

#!/usr/bin/env python3
"""Espejo COMPLETO de datos local → hosted (demo en Vercel).

Uso:  python scripts/db/mirror_local_to_hosted.py [--dry-run] [--skip-storage]

Repite la "Fase 2" del deploy de demostración (docs/DEPLOY_DEMO.md §4): deja el
Supabase hosted con EXACTAMENTE los datos del local. Lo que haya en hosted se
descarta.

Qué hace, en orden:
  1. Resuelve los dos entornos: LOCAL desde .env.local (+ service role de
     .env.test.local) y HOSTED desde .env.hosted.local. Aborta si el local no
     apunta a 127.0.0.1/localhost o si el hosted no es *.supabase.co.
  2. Verifica paridad de ESQUEMA: mismas tablas de `public` en ambos lados (las
     migraciones van aparte, CLAUDE.md §11.1) y misma última migración trackeada.
  3. Exporta el local en memoria (auth.users + auth.identities + todas las
     tablas de public + setval de secuencias), con el mismo generador que
     supabase/seed.sql (scripts/db/export_local_seed.py).
  4. En hosted, UNA transacción: truncate de todas las tablas de public
     (cascade) + delete de auth.identities/auth.users en modo normal (cascada a
     sesiones/refresh tokens) → `session_replication_role = replica` → inserts
     tal cual el origen (sin re-disparar triggers) → commit.
  5. Verificación numérica tabla por tabla (local vs hosted, auth incluido).
  6. Storage: borra los objetos de hosted de cada bucket del local y copia
     todos los objetos locales vía API (service role, `x-upsert`), verificando
     luego cantidad y tamaño por objeto contra storage.objects de ambos lados.

No toca el esquema ni el tracking de migraciones. Sin dependencias nuevas
(psycopg2 + urllib). Al terminar, el entorno de dev sigue siendo el que era
(el script no swapea .env.local).
"""
from __future__ import annotations

import io
import json
import pathlib
import sys
import urllib.error
import urllib.parse
import urllib.request

try:
    import psycopg2
except ImportError:
    sys.exit("psycopg2 no instalado. Instalá: pip install psycopg2-binary")

ROOT = pathlib.Path(__file__).resolve().parents[2]
sys.path.insert(0, str(pathlib.Path(__file__).resolve().parent))
from export_local_seed import (  # noqa: E402
    AUTH_USERS_TEXT_COALESCE, export_table, load_env_file, quote_ident,
)

DRY_RUN = "--dry-run" in sys.argv
SKIP_STORAGE = "--skip-storage" in sys.argv

# Consola de Windows (cp1252) vs flechas/ticks del reporte.
for _stream in (sys.stdout, sys.stderr):
    if hasattr(_stream, "reconfigure"):
        _stream.reconfigure(encoding="utf-8", errors="replace")


# ── Entornos ────────────────────────────────────────────────────────────────
def resolve_envs() -> tuple[dict, dict]:
    local = load_env_file(ROOT / ".env.local")
    local_test = load_env_file(ROOT / ".env.test.local")
    hosted = load_env_file(ROOT / ".env.hosted.local")

    for k in ("DATABASE_URL", "NEXT_PUBLIC_SUPABASE_URL"):
        if not local.get(k):
            sys.exit(f".env.local sin {k}: el entorno tiene que estar en LOCAL (npm run env:local).")
        if not hosted.get(k):
            sys.exit(f".env.hosted.local sin {k}.")
    if not hosted.get("SUPABASE_SERVICE_ROLE_KEY"):
        sys.exit(".env.hosted.local sin SUPABASE_SERVICE_ROLE_KEY (necesaria para Storage).")
    local["SUPABASE_SERVICE_ROLE_KEY"] = local_test.get("SUPABASE_SERVICE_ROLE_KEY", "")
    if not local["SUPABASE_SERVICE_ROLE_KEY"] and not SKIP_STORAGE:
        sys.exit(".env.test.local sin SUPABASE_SERVICE_ROLE_KEY del local (o usá --skip-storage).")

    lh = urllib.parse.urlparse(local["DATABASE_URL"]).hostname or ""
    hh = urllib.parse.urlparse(hosted["DATABASE_URL"]).hostname or ""
    if lh not in ("127.0.0.1", "localhost"):
        sys.exit(f"DATABASE_URL de .env.local no es local ({lh}). Abortado por seguridad.")
    if not hh.endswith(".supabase.co") and "pooler.supabase.com" not in hh:
        sys.exit(f"DATABASE_URL de .env.hosted.local no es el hosted ({hh}). Abortado.")
    print(f"LOCAL  → {lh}   ({local['NEXT_PUBLIC_SUPABASE_URL']})")
    print(f"HOSTED → {hh[:6]}…{hh[-12:]}   ({hosted['NEXT_PUBLIC_SUPABASE_URL']})")
    return local, hosted


# ── Esquema ─────────────────────────────────────────────────────────────────
def public_tables(cur) -> list[str]:
    cur.execute("select tablename from pg_tables where schemaname = 'public' order by tablename")
    return [r[0] for r in cur.fetchall()]


def last_migration(cur) -> str | None:
    cur.execute(
        "select version from supabase_migrations.schema_migrations order by version desc limit 1"
    )
    row = cur.fetchone()
    return row[0] if row else None


def count_rows(cur, schema: str, table: str) -> int:
    cur.execute(f"select count(*) from {quote_ident(schema)}.{quote_ident(table)}")
    return int(cur.fetchone()[0])


# ── Export en memoria ───────────────────────────────────────────────────────
def export_local(cur, tables: list[str]) -> tuple[str, dict[str, int]]:
    out = io.StringIO()
    counts: dict[str, int] = {}
    for table in ("users", "identities"):
        coalesce = AUTH_USERS_TEXT_COALESCE if table == "users" else None
        counts[f"auth.{table}"] = export_table(cur, out, "auth", table, coalesce)
    for table in tables:
        counts[f"public.{table}"] = export_table(cur, out, "public", table)
    cur.execute(
        "select schemaname, sequencename, last_value from pg_sequences "
        "where schemaname = 'public' and last_value is not null"
    )
    for sch, seq, last in cur.fetchall():
        out.write(f"select setval('{quote_ident(sch)}.{quote_ident(seq)}', {last}, true);\n")
    return out.getvalue(), counts


# ── Storage (API REST con service role) ─────────────────────────────────────
def api(url: str, key: str, method: str, path: str, body: bytes | None = None,
        headers: dict | None = None) -> tuple[int, bytes]:
    req = urllib.request.Request(f"{url}/storage/v1{path}", data=body, method=method)
    req.add_header("Authorization", f"Bearer {key}")
    req.add_header("apikey", key)
    for k, v in (headers or {}).items():
        req.add_header(k, v)
    try:
        with urllib.request.urlopen(req, timeout=120) as r:
            return r.status, r.read()
    except urllib.error.HTTPError as e:
        return e.code, e.read()


def storage_objects(cur) -> list[tuple[str, str, int | None, str | None]]:
    cur.execute(
        "select bucket_id, name, (metadata->>'size')::bigint, metadata->>'mimetype' "
        "from storage.objects where name not like '%/' order by bucket_id, name"
    )
    return cur.fetchall()


def mirror_storage(local: dict, hosted: dict, lcur, hcur) -> bool:
    lobjs = storage_objects(lcur)
    hobjs = storage_objects(hcur)
    buckets = sorted({b for b, *_ in lobjs} | {b for b, *_ in hobjs})
    print(f"\nStorage: {len(lobjs)} objetos en local, {len(hobjs)} en hosted, buckets {buckets}")
    if DRY_RUN:
        return True

    # 1. Vaciar hosted (por bucket, borrado en lote por prefijos = nombres).
    for b in buckets:
        names = [n for bb, n, *_ in hobjs if bb == b]
        if not names:
            continue
        st, body = api(hosted["NEXT_PUBLIC_SUPABASE_URL"], hosted["SUPABASE_SERVICE_ROLE_KEY"],
                       "DELETE", f"/object/{b}", json.dumps({"prefixes": names}).encode(),
                       {"Content-Type": "application/json"})
        print(f"  hosted/{b}: borrados {len(names)} → HTTP {st}")
        if st >= 300:
            print("   ", body[:200])
            return False

    # 2. Copiar local → hosted.
    ok = True
    for b, name, size, mime in lobjs:
        st, data = api(local["NEXT_PUBLIC_SUPABASE_URL"], local["SUPABASE_SERVICE_ROLE_KEY"],
                       "GET", f"/object/{b}/{urllib.parse.quote(name)}")
        if st != 200:
            print(f"  ✖ local {b}/{name}: descarga HTTP {st}")
            ok = False
            continue
        st, body = api(hosted["NEXT_PUBLIC_SUPABASE_URL"], hosted["SUPABASE_SERVICE_ROLE_KEY"],
                       "POST", f"/object/{b}/{urllib.parse.quote(name)}", data,
                       {"Content-Type": mime or "application/octet-stream", "x-upsert": "true"})
        if st >= 300:
            print(f"  ✖ hosted {b}/{name}: subida HTTP {st} {body[:160]!r}")
            ok = False
        else:
            print(f"  ✓ {b}/{name} ({len(data)} bytes)")

    # 3. Verificación: mismo conjunto (bucket, name, size).
    hcur.connection.rollback()  # snapshot fresco
    hobjs2 = storage_objects(hcur)
    lset = {(b, n, s) for b, n, s, _ in lobjs}
    hset = {(b, n, s) for b, n, s, _ in hobjs2}
    if lset == hset:
        print(f"  Storage verificado: {len(hset)} objetos idénticos (bucket, ruta, tamaño).")
    else:
        ok = False
        print("  ✖ Storage difiere:")
        for x in sorted(lset - hset):
            print("    falta en hosted:", x)
        for x in sorted(hset - lset):
            print("    sobra en hosted:", x)
    return ok


# ── Main ────────────────────────────────────────────────────────────────────
def main() -> None:
    local, hosted = resolve_envs()
    lconn = psycopg2.connect(local["DATABASE_URL"])
    hconn = psycopg2.connect(hosted["DATABASE_URL"])
    lconn.autocommit = False
    hconn.autocommit = False
    lcur, hcur = lconn.cursor(), hconn.cursor()

    # 2. Paridad de esquema.
    ltables, htables = public_tables(lcur), public_tables(hcur)
    lmig, hmig = last_migration(lcur), last_migration(hcur)
    print(f"\nEsquema: {len(ltables)} tablas en local, {len(htables)} en hosted · última mig local {lmig}, hosted {hmig}")
    if ltables != htables or lmig != hmig:
        print("  sólo local :", sorted(set(ltables) - set(htables)))
        print("  sólo hosted:", sorted(set(htables) - set(ltables)))
        sys.exit("✖ Sin paridad de esquema: aplicá las migraciones pendientes antes de espejar (CLAUDE.md §11.1).")

    # 3. Export local.
    sql, lcounts = export_local(lcur, ltables)
    total = sum(lcounts.values())
    print(f"Export local: {total} filas en {sum(1 for v in lcounts.values() if v)} tablas ({len(sql) // 1024} KiB de SQL)")
    if DRY_RUN:
        hcounts = {k: count_rows(hcur, *k.split(".", 1)) for k in lcounts}
        for k in lcounts:
            if lcounts[k] or hcounts[k]:
                print(f"  {k:48s} local {lcounts[k]:6d} · hosted {hcounts[k]:6d}")
        print("\n--dry-run: no se escribió nada.")
        return

    # 4. Carga en hosted (una transacción).
    trunc = ", ".join(f"public.{quote_ident(t)}" for t in ltables)
    print("\nHosted: truncate + carga…")
    hcur.execute(f"truncate table {trunc} restart identity cascade")
    hcur.execute("delete from auth.identities")
    hcur.execute("delete from auth.users")
    hcur.execute("set local session_replication_role = 'replica'")
    hcur.execute(sql)
    hconn.commit()
    print("  commit OK.")

    # 5. Verificación numérica.
    hcur.execute("set session_replication_role = 'origin'")
    mismatches = []
    for k, n in lcounts.items():
        schema, table = k.split(".", 1)
        h = count_rows(hcur, schema, table)
        mark = "✓" if h == n else "✖"
        if h != n:
            mismatches.append((k, n, h))
        if n or h:
            print(f"  {mark} {k:48s} local {n:6d} · hosted {h:6d}")
    if mismatches:
        sys.exit(f"✖ {len(mismatches)} tablas con conteo distinto: {mismatches}")
    print(f"Datos verificados: {total} filas, todas las tablas coinciden.")

    # 6. Storage.
    if not SKIP_STORAGE:
        if not mirror_storage(local, hosted, lcur, hcur):
            sys.exit("✖ Storage con diferencias (ver arriba).")

    lconn.close()
    hconn.close()
    print("\nOK — hosted es espejo del local.")


if __name__ == "__main__":
    main()

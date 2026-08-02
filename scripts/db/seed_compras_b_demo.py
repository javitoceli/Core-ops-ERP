#!/usr/bin/env python3
"""Seed extendido de la demo de Compras B (Tanda 5).

Deja el caso DEMO listo para el smoke completo de las Tandas 1-4:
  · resetea el caso a 'pending_pricing' (borra aprobados/selecciones/órdenes
    y opciones previas SOLO del caso demo, identificado por el nombre
    '[DEMO Compras B]' del proyecto);
  · carga 3 opciones de proveedor en las ~12 líneas de mayor impacto con
    variedad real: más barato con plazo largo, más caro con stock inmediato,
    intermedio; una opción USD que sigue al dólar global (source='auto');
    un reemplazo de marca en una línea con marca exigida (señal consciente);
  · deja UNA consulta de Compras B sin leer en una línea con marca exigida
    (el badge "Compras B" de OT arranca encendido para el smoke del chat).

Idempotente: correrlo de nuevo re-arma el mismo estado. Sólo toca el caso
demo; nunca datos reales. Tras correrlo, `npm run db:seed:export` persiste
el estado en el seed local (db:reset lo conserva).

Uso:  python scripts/db/seed_compras_b_demo.py
"""
import os
import pathlib
import sys

try:
    import psycopg2
except ImportError:
    sys.exit("psycopg2 no instalado. Instalá: pip install psycopg2-binary")

ROOT = pathlib.Path(__file__).resolve().parents[2]
DEMO_PROJECT_PREFIX = "[DEMO Compras B]"


def load_env(path: pathlib.Path) -> None:
    if not path.exists():
        return
    for line in path.read_text(encoding="utf-8").splitlines():
        line = line.strip()
        if not line or line.startswith("#") or "=" not in line:
            continue
        key, _, val = line.partition("=")
        os.environ.setdefault(key.strip(), val.strip())


def round2(x: float) -> float:
    return round(x + 1e-9, 2)


def main() -> None:
    load_env(ROOT / ".env.local")
    db_url = os.environ.get("DATABASE_URL")
    if not db_url:
        sys.exit("DATABASE_URL no definido en el entorno ni en .env.local")

    conn = psycopg2.connect(db_url)
    cur = conn.cursor()

    # ── Caso demo ───────────────────────────────────────────────────────────
    cur.execute(
        """
        select pc.id, pc.organization_id
        from purchase_cases pc
        join projects p on p.id = pc.project_id
        where p.name like %s
        limit 1
        """,
        (DEMO_PROJECT_PREFIX + "%",),
    )
    row = cur.fetchone()
    if not row:
        sys.exit(f"No hay caso de compra para un proyecto '{DEMO_PROJECT_PREFIX}…' — abrí la obra demo en Compras B primero.")
    case_id, org_id = row

    # Dólar oficial vigente (para la opción USD 'auto'). Fallback razonable.
    cur.execute("select rate from org_usd_rate where organization_id = %s", (org_id,))
    r = cur.fetchone()
    usd_rate = float(r[0]) if r and r[0] else 1500.0

    # ── Reset del caso demo (sólo demo — identificado arriba por nombre) ────
    cur.execute("delete from purchase_orders where case_id = %s", (case_id,))
    cur.execute("delete from purchase_approved_items where case_id = %s", (case_id,))
    cur.execute("delete from purchase_item_selections where case_id = %s", (case_id,))
    cur.execute("delete from purchase_quote_options where case_id = %s", (case_id,))
    cur.execute("delete from purchase_line_messages where case_id = %s", (case_id,))
    cur.execute(
        """
        update purchase_cases
        set status = 'pending_pricing', approved_at = null, approved_by = null
        where id = %s
        """,
        (case_id,),
    )
    cur.execute(
        "update purchase_case_lines set last_read_compras_b_at = null, last_read_ot_at = null where case_id = %s",
        (case_id,),
    )

    # ── Líneas de mayor impacto (con referencia) + proveedores ──────────────
    cur.execute(
        """
        select id, designation, brand, brand_locked, ref_unit_price_ars
        from purchase_case_lines
        where case_id = %s and ref_unit_price_ars is not null
        order by qty_total * ref_unit_price_ars desc
        limit 12
        """,
        (case_id,),
    )
    lines = cur.fetchall()
    cur.execute(
        "select id, name from suppliers where organization_id = %s and active = true order by name",
        (org_id,),
    )
    sups = cur.fetchall()
    if len(sups) < 3:
        sys.exit("Se necesitan al menos 3 proveedores activos para la demo.")

    def insert_opt(line_id, slot, sup, currency, unit, disc, rate, rate_src,
                   lead, avail, alt_brand=None, brand=None, notes=None):
        # Réplica de lib/money.netPriceArs (neto = unit×(1−desc), USD × rate,
        # redondeo a centavos). Si la fórmula canónica cambia, actualizar acá.
        net = round2(unit * (1 - disc / 100.0))
        if currency == "USD":
            net = round2(net * (rate or usd_rate))
        cur.execute(
            """
            insert into purchase_quote_options
              (organization_id, case_id, line_id, slot, supplier_id,
               supplier_name_snapshot, brand, alt_brand, currency, unit_price,
               discount_pct, net_price_ars, usd_rate, usd_rate_source,
               lead_time_days, availability, notes, price_date)
            values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,current_date)
            """,
            (org_id, case_id, line_id, slot, sup[0], sup[1], brand, alt_brand,
             currency, unit, disc, net, rate, rate_src, lead, avail, notes),
        )

    usd_done = False
    for i, (line_id, designation, brand, brand_locked, ref) in enumerate(lines):
        ref = float(ref)
        s1, s2, s3 = sups[i % len(sups)], sups[(i + 1) % len(sups)], sups[(i + 2) % len(sups)]
        # Slot 1 — más barato, plazo largo, sin stock (fabricación).
        insert_opt(line_id, 1, s1, "ARS", round2(ref * 0.965), 0, None, None,
                   7 + (i % 4), None, brand=brand)
        # Slot 2 — más caro pero con STOCK inmediato (plazo 0-2 días).
        alt = "Sica" if (brand_locked and i % 2 == 0) else None
        insert_opt(line_id, 2, s2, "ARS", round2(ref * 1.045), 0, None, None,
                   i % 3, "stock", alt_brand=alt, brand=None if alt else brand)
        # Slot 3 — intermedio; UNA línea con opción USD que sigue al global.
        if not usd_done and ref > 0:
            insert_opt(line_id, 3, s3, "USD", round2(ref * 0.99 / usd_rate), 0,
                       usd_rate, "auto", 4, None, brand=brand,
                       notes="Cotiza en dólares — sigue al dólar global")
            usd_done = True
        else:
            insert_opt(line_id, 3, s3, "ARS", round2(ref * 1.01), 0, None, None,
                       3 + (i % 3), "stock" if i % 2 else None, brand=brand)

    # ── Consulta de Compras B sin leer (para el badge del espejo de OT) ─────
    cur.execute(
        """
        select id, designation from purchase_case_lines
        where case_id = %s and brand_locked = true
        order by qty_total * coalesce(ref_unit_price_ars, 0) desc
        limit 1
        """,
        (case_id,),
    )
    locked = cur.fetchone()
    if locked:
        cur.execute(
            """
            insert into purchase_line_messages
              (organization_id, case_id, line_id, author_role, body)
            values (%s, %s, %s, 'compras_b', %s)
            """,
            (org_id, case_id, locked[0],
             "La marca exigida viene con 10 días de demora. ¿Autorizan reemplazo "
             "equivalente o esperamos el plazo?"),
        )

    conn.commit()
    print(f"OK — caso demo {str(case_id)[:8]} reseteado a pending_pricing: "
          f"{len(lines)} líneas con 3 opciones c/u (1 USD auto), "
          f"{'1 consulta sin leer' if locked else 'sin líneas con marca exigida'}.")
    conn.close()


if __name__ == "__main__":
    main()

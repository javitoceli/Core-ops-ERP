#!/usr/bin/env python3
"""Seed extendido de la demo de Compras B (reestructura Solicitud→Orden→Pedido).

Deja la SOLICITUD demo lista para recorrer TODO el ciclo nuevo:
  · resetea el caso demo (borra órdenes/aprobaciones/pedidos/selecciones/
    opciones previas SOLO del caso demo, identificado por el nombre
    '[DEMO Compras B]' del proyecto);
  · carga 3 opciones de proveedor en las ~12 líneas de mayor impacto con
    variedad real: más barato con plazo largo, más caro con stock inmediato,
    intermedio; una opción USD que sigue al dólar global (source='auto');
    un reemplazo de marca en una línea con marca exigida (señal consciente);
  · arma DOS ÓRDENES PARCIALES aprobadas (Orden 01: 4 líneas al más barato,
    hace 3 días; Orden 02: 3 líneas al proveedor con stock —con sobrecosto—,
    ayer), con su dólar del momento y sus líneas lockeadas;
  · genera UN PEDIDO MULTI-PROVEEDOR desde la Orden 01 (3 ítems de
    proveedores distintos, cantidades parciales → queda pendiente por pedir)
    en estado 'creado' (para practicar llegadas y pago), y UN PEDIDO PAGADO
    CON REPRECIO desde la Orden 02 (un ítem al precio congelado y otro con
    precio real mayor → alimenta la pestaña 5 Resumen de compra);
  · deja 3 líneas VIVAS con selección fijada (una en sobrecosto, para el chip
    "+ motivo") y el resto sin selección — listas para pedir la Orden 03;
  · deja UNA consulta de Compras B sin leer en una línea con marca exigida
    (el badge "Compras B" de OT arranca encendido para el smoke del chat).

Idempotente: correrlo de nuevo re-arma el mismo estado. Sólo toca el caso
demo; nunca datos reales. Tras correrlo, `npm run db:seed:export` persiste
el estado en el seed local (db:reset lo conserva).

NOTA: el reset completo de arriba es anterior al modelo de TRAMOS (mig 069):
arma órdenes/pedidos por línea, sin `segment_id`. Sigue sirviendo como
arranque, pero para AGREGAR una orden DEVUELTA con comentario de Gerencia al
estado ACTUAL (sin resetear nada) existe el modo `--solo-devuelta`, que sí
usa el modelo de tramos: abre un tramo en cotización sobre 2 líneas con saldo
libre, les carga 3 proveedores y una selección, y crea la orden `returned`
con esos tramos (chip ámbar + «Retomar esta orden» operables en el paso 4).
Idempotente: la devuelta demo previa (identificada por el prefijo
'[DEMO Compras B]' en su comentario) y los tramos que ella creó se borran y se
recrean.

Uso:  python scripts/db/seed_compras_b_demo.py
      python scripts/db/seed_compras_b_demo.py --solo-devuelta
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


DEMO_RETURN_COMMENT = (
    f"{DEMO_PROJECT_PREFIX} Revisar el plazo del proveedor elegido: 12 días no "
    "llega para el montaje. Cotizar una alternativa con entrega inmediata "
    "aunque sea algo más cara y volver a enviar."
)


def sealed_index(cur, case_id, org_id):
    """Registro de indexación con el que se habría enviado la orden (mig 070):
    código, modo, meses y valores de ambos extremos + coeficiente. None si a la
    solicitud le falta algún extremo de la serie."""
    cur.execute(
        """
        select coalesce(index_code, 'cac_materiales'), coalesce(index_mode, 'auto'),
               base_index_month, coalesce(applied_index_month, date_trunc('month', now())::date)
        from purchase_cases where id = %s
        """,
        (case_id,),
    )
    code, mode, base_month, applied_month = cur.fetchone()
    if not base_month:
        return None
    def value_at(month):
        cur.execute(
            """
            select value from price_index_values
            where organization_id = %s and index_code = %s and period_month = %s
            order by case when source = %s then 0 else 1 end
            limit 1
            """,
            (org_id, code, month, mode),
        )
        r = cur.fetchone()
        return float(r[0]) if r else None
    base_v, applied_v = value_at(base_month), value_at(applied_month)
    if not base_v or not applied_v:
        return None
    return {
        "index_code": code, "index_mode": mode,
        "index_coefficient": round(applied_v / base_v, 6),
        "index_base_month": base_month, "index_applied_month": applied_month,
        "index_base_value": base_v, "index_applied_value": applied_v,
    }


def seed_returned_order(cur, case_id, org_id) -> str:
    """Modo --solo-devuelta (modelo de TRAMOS, mig 069+). Deja UNA orden
    DEVUELTA por Gerencia con comentario y CONTENIDO REAL: hasta 4 ítems con
    sus tres proveedores, precios y proveedor elegido, y el índice sellado con
    el que se habría enviado. Mig 081: esos tramos quedan RETENIDOS por la
    orden devuelta (no aparecen en los pasos 2 y 3) hasta que se la retoma
    desde el paso 4 o se elimina su registro. Idempotente sobre el estado
    actual: la devuelta demo previa y sus tramos se rehacen."""
    # Limpieza de la devuelta demo previa + tramos que sólo ella creó.
    cur.execute(
        "select id from purchase_approvals where case_id = %s and status = 'returned' and return_comment like %s",
        (case_id, DEMO_PROJECT_PREFIX + "%"),
    )
    for (ap_id,) in cur.fetchall():
        cur.execute("select segment_id from purchase_approval_lines where approval_id = %s", (ap_id,))
        seg_ids = [r[0] for r in cur.fetchall() if r[0]]
        cur.execute("delete from purchase_approvals where id = %s", (ap_id,))
        for sid in seg_ids:
            cur.execute("select count(*) from purchase_approval_lines where segment_id = %s", (sid,))
            if cur.fetchone()[0] == 0:
                # Cotizaciones y selección caen por FK cascade (mig 069).
                cur.execute("delete from purchase_case_line_segments where id = %s", (sid,))

    # Líneas con saldo libre y SIN tramo en cotización, por impacto.
    cur.execute(
        """
        select l.id, l.designation, l.brand, l.ref_unit_price_ars, l.qty_total,
               coalesce((select sum(s.qty_stock + s.qty_buy) from purchase_case_line_segments s where s.line_id = l.id), 0) as assigned,
               coalesce((select max(s.seq) from purchase_case_line_segments s where s.line_id = l.id), 0) as max_seq
        from purchase_case_lines l
        where l.case_id = %s and l.ref_unit_price_ars is not null and l.is_component = false
          and not exists (
            select 1 from purchase_case_line_segments s
            where s.line_id = l.id and s.qty_stock + s.qty_buy > 0
              and not exists (
                select 1 from purchase_approval_lines al join purchase_approvals a on a.id = al.approval_id
                where al.segment_id = s.id and a.status in ('review', 'approved')))
        order by (l.qty_total - coalesce((select sum(s.qty_stock + s.qty_buy) from purchase_case_line_segments s where s.line_id = l.id), 0)) * l.ref_unit_price_ars desc
        """,
        (case_id,),
    )
    candidates = [r for r in cur.fetchall() if float(r[4]) - float(r[5]) > 0][:4]
    if not candidates:
        return "sin líneas con saldo libre para armar la orden devuelta"

    cur.execute(
        "select id, name from suppliers where organization_id = %s and active = true order by name",
        (org_id,),
    )
    sups = cur.fetchall()
    if len(sups) < 3:
        sys.exit("Se necesitan al menos 3 proveedores activos para la demo.")

    cur.execute(
        """
        insert into purchase_approvals
          (organization_id, case_id, status, requested_at, return_comment)
        values (%s, %s, 'returned', now() - interval '2 days', %s)
        returning id
        """,
        (org_id, case_id, DEMO_RETURN_COMMENT),
    )
    approval_id = cur.fetchone()[0]

    seal = sealed_index(cur, case_id, org_id)
    names = []
    for i, (line_id, designation, brand, ref, qty_total, assigned, max_seq) in enumerate(candidates):
        ref = float(ref)
        free = float(qty_total) - float(assigned)
        # Índice SELLADO al enviar (mig 070): la orden devuelta conserva el suyo
        # hasta que se la retoma (ahí vuelve a seguir el coeficiente vigente).
        cur.execute(
            """
            insert into purchase_case_line_segments
              (organization_id, case_id, line_id, seq, qty_stock, qty_buy,
               index_code, index_mode, index_coefficient, index_base_month,
               index_applied_month, index_base_value, index_applied_value,
               index_sealed_at, quoted_at)
            values (%s, %s, %s, %s, 0, %s, %s, %s, %s, %s, %s, %s, %s,
                    case when %s is null then null else now() - interval '2 days' end,
                    now() - interval '3 days')
            returning id
            """,
            (org_id, case_id, line_id, int(max_seq) + 1, free,
             seal and seal["index_code"], seal and seal["index_mode"],
             seal and seal["index_coefficient"], seal and seal["index_base_month"],
             seal and seal["index_applied_month"], seal and seal["index_base_value"],
             seal and seal["index_applied_value"], seal and seal["index_code"]),
        )
        seg_id = cur.fetchone()[0]
        # 3 proveedores: el elegido es el más barato pero LENTO (12 días) —
        # motivo de la devolución; el 2 tiene stock inmediato, el 3 intermedio.
        opts = []
        for slot, (sup, mult, lead, avail) in enumerate(
            [(sups[i % len(sups)], 0.96, 12, None),
             (sups[(i + 1) % len(sups)], 1.05, 0, "stock"),
             (sups[(i + 2) % len(sups)], 1.01, 4, None)], start=1):
            unit = round2(ref * mult)
            cur.execute(
                """
                insert into purchase_quote_options
                  (organization_id, case_id, line_id, segment_id, slot, supplier_id,
                   supplier_name_snapshot, brand, currency, unit_price, discount_pct,
                   net_price_ars, lead_time_days, availability, notes, price_date)
                values (%s,%s,%s,%s,%s,%s,%s,%s,'ARS',%s,0,%s,%s,%s,%s,current_date)
                returning id
                """,
                (org_id, case_id, line_id, seg_id, slot, sup[0], sup[1], brand,
                 unit, unit, lead, avail, f"{DEMO_PROJECT_PREFIX} orden devuelta"),
            )
            opts.append(cur.fetchone()[0])
        cur.execute(
            """
            insert into purchase_item_selections
              (organization_id, case_id, line_id, segment_id, selected_option_id, fixed_manually)
            values (%s, %s, %s, %s, %s, false)
            """,
            (org_id, case_id, line_id, seg_id, opts[0]),
        )
        cur.execute(
            "insert into purchase_approval_lines (organization_id, case_id, approval_id, line_id, segment_id) values (%s,%s,%s,%s,%s)",
            (org_id, case_id, approval_id, line_id, seg_id),
        )
        names.append(designation)
    cur.execute(
        "update purchase_cases set notes = concat_ws(E'\\n', notes, %s) where id = %s",
        (f"[demo] Orden devuelta por Gerencia: {DEMO_RETURN_COMMENT}", case_id),
    )
    return (
        f"orden devuelta {str(approval_id)[:8]} con {len(names)} tramos RETENIDOS "
        f"(3 proveedores y elegido c/u{'' if seal else '; sin índice sellado — falta la serie'}): "
        + " · ".join(names)
    )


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

    if "--solo-devuelta" in sys.argv[1:]:
        msg = seed_returned_order(cur, case_id, org_id)
        conn.commit()
        conn.close()
        print(f"OK — {msg}.")
        return

    # Dólar oficial vigente (para la opción USD 'auto'). Fallback razonable.
    cur.execute("select rate from org_usd_rate where organization_id = %s", (org_id,))
    r = cur.fetchone()
    usd_rate = float(r[0]) if r and r[0] else 1500.0

    # ── Reset del caso demo (sólo demo — identificado arriba por nombre) ────
    cur.execute("delete from purchase_orders where case_id = %s", (case_id,))
    cur.execute("delete from purchase_approved_items where case_id = %s", (case_id,))
    cur.execute("delete from purchase_approval_lines where case_id = %s", (case_id,))
    cur.execute("delete from purchase_approvals where case_id = %s", (case_id,))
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
        select id, designation, brand, brand_locked, ref_unit_price_ars,
               qty_total, catalog_item_id, family_code, category_name, unit_symbol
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
            returning id
            """,
            (org_id, case_id, line_id, slot, sup[0], sup[1], brand, alt_brand,
             currency, unit, disc, net, rate, rate_src, lead, avail, notes),
        )
        return {
            "id": cur.fetchone()[0], "supplier_id": sup[0], "supplier_name": sup[1],
            "brand": alt_brand or brand, "currency": currency, "unit": unit,
            "disc": disc, "net": net, "rate": rate, "lead": lead,
        }

    usd_done = False
    opts_by_line = {}   # line_id → {slot: payload}
    for i, (line_id, designation, brand, brand_locked, ref, *_rest) in enumerate(lines):
        ref = float(ref)
        s1, s2, s3 = sups[i % len(sups)], sups[(i + 1) % len(sups)], sups[(i + 2) % len(sups)]
        slots = {}
        # Slot 1 — más barato, plazo largo, sin stock (fabricación).
        slots[1] = insert_opt(line_id, 1, s1, "ARS", round2(ref * 0.965), 0, None, None,
                              7 + (i % 4), None, brand=brand)
        # Slot 2 — más caro pero con STOCK inmediato (plazo 0-2 días).
        alt = "Sica" if (brand_locked and i % 2 == 0) else None
        slots[2] = insert_opt(line_id, 2, s2, "ARS", round2(ref * 1.045), 0, None, None,
                              i % 3, "stock", alt_brand=alt, brand=None if alt else brand)
        # Slot 3 — intermedio; UNA línea con opción USD que sigue al global.
        if not usd_done and ref > 0:
            slots[3] = insert_opt(line_id, 3, s3, "USD", round2(ref * 0.99 / usd_rate), 0,
                                  usd_rate, "auto", 4, None, brand=brand,
                                  notes="Cotiza en dólares — sigue al dólar global")
            usd_done = True
        else:
            slots[3] = insert_opt(line_id, 3, s3, "ARS", round2(ref * 1.01), 0, None, None,
                                  3 + (i % 3), "stock" if i % 2 else None, brand=brand)
        opts_by_line[line_id] = slots

    # ── Reestructura: 2 ÓRDENES parciales aprobadas + selecciones ───────────
    # Orden 01 (hace 3 días): las 4 líneas de mayor impacto al MÁS BARATO.
    # Orden 02 (ayer): 3 líneas al proveedor con STOCK (slot 2 → sobrecosto).
    # Líneas 8-10 quedan VIVAS con selección fijada (la 8 al slot 2 → fila en
    # sobrecosto + chip "+ motivo"); el resto vivas sin selección (Orden 03 la
    # arma el usuario en el smoke).
    def insert_selection(line_id, opt, fixed):
        cur.execute(
            """
            insert into purchase_item_selections
              (organization_id, case_id, line_id, selected_option_id,
               fixed_manually, reason, reason_text, fixed_at)
            values (%s,%s,%s,%s,%s,null,null, case when %s then now() end)
            """,
            (org_id, case_id, line_id, opt["id"], fixed, fixed),
        )

    def create_approved_order(number, days_ago, line_slots):
        """line_slots: [(line_row, slot)] → orden aprobada con su snapshot."""
        cur.execute(
            """
            insert into purchase_approvals
              (organization_id, case_id, order_number, status, requested_at,
               approved_at, usd_rate_at_approval)
            values (%s,%s,%s,'approved', now() - (%s || ' days')::interval,
                    now() - (%s || ' days')::interval, %s)
            returning id
            """,
            (org_id, case_id, number, days_ago, days_ago, usd_rate),
        )
        approval_id = cur.fetchone()[0]
        approved_ids = {}
        for line_row, slot in line_slots:
            (line_id, designation, brand, _bl, _ref, qty_total,
             catalog_item_id, family_code, category_name, unit_symbol) = line_row
            opt = opts_by_line[line_id][slot]
            insert_selection(line_id, opt, fixed=False)
            cur.execute(
                "insert into purchase_approval_lines (organization_id, case_id, approval_id, line_id) values (%s,%s,%s,%s)",
                (org_id, case_id, approval_id, line_id),
            )
            cur.execute(
                """
                insert into purchase_approved_items
                  (organization_id, case_id, approval_id, line_id, catalog_item_id,
                   designation_snapshot, family_code_snapshot, category_name_snapshot,
                   unit_symbol_snapshot, quantity_approved, supplier_id_snapshot,
                   supplier_name_snapshot, brand_snapshot, currency,
                   unit_price_approved, discount_pct_approved, net_price_ars_approved,
                   usd_rate_used, lead_time_days_approved,
                   approved_at, tracking_status, purchase_kind)
                values (%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,%s,
                        now() - (%s || ' days')::interval, 'a_comprar', 'compra_inicial')
                returning id
                """,
                (org_id, case_id, approval_id, line_id, catalog_item_id,
                 designation, family_code, category_name, unit_symbol,
                 qty_total, opt["supplier_id"], opt["supplier_name"], opt["brand"],
                 opt["currency"], opt["unit"], opt["disc"], opt["net"],
                 opt["rate"], opt["lead"], days_ago),
            )
            approved_ids[line_id] = cur.fetchone()[0]
        return approval_id, approved_ids

    orden1_lines = [(lines[i], 1) for i in range(0, 4)]
    orden2_lines = [(lines[i], 2) for i in range(4, 7)]
    approval1, approved1 = create_approved_order(1, 3, orden1_lines)
    approval2, approved2 = create_approved_order(2, 1, orden2_lines)

    # Líneas vivas 8-10 con selección FIJADA (toggle A1): la 8 al slot 2
    # (sobrecosto → fila roja + chip "+ motivo"); 9 y 10 al más barato.
    insert_selection(lines[7][0], opts_by_line[lines[7][0]][2], fixed=True)
    insert_selection(lines[8][0], opts_by_line[lines[8][0]][1], fixed=True)
    insert_selection(lines[9][0], opts_by_line[lines[9][0]][1], fixed=True)

    # ── Pedidos ─────────────────────────────────────────────────────────────
    def half_qty(qty):
        q = float(qty)
        return q if q <= 1 else float(int(q // 2)) or q

    def create_pedido(number, approval_id, rows, paid_days_ago=None, notes=None):
        """rows: [(approved_item_id, qty, real_unit | None)]"""
        cur.execute(
            """
            insert into purchase_orders
              (organization_id, case_id, order_number, approval_id, notes,
               paid_at, created_at)
            values (%s,%s,%s,%s,%s,
                    case when %s is not null then now() - (%s || ' days')::interval end,
                    now() - (%s || ' days')::interval)
            returning id
            """,
            (org_id, case_id, number, approval_id, notes,
             paid_days_ago, paid_days_ago, (paid_days_ago or 0) + 0),
        )
        order_id = cur.fetchone()[0]
        for approved_item_id, qty, real_unit in rows:
            cur.execute(
                """
                insert into purchase_order_items
                  (organization_id, order_id, approved_item_id, line_id, qty_ordered, real_unit_price_ars)
                select %s, %s, id, line_id, %s, %s from purchase_approved_items where id = %s
                """,
                (org_id, order_id, qty, real_unit, approved_item_id),
            )
        return order_id

    # Pedido 01 (Orden 01): MULTI-PROVEEDOR — 3 ítems de proveedores distintos
    # (slot 1 rota de proveedor por línea), cantidades PARCIALES → la orden
    # queda con pendiente por pedir. Estado 'creado' (sin pago ni llegadas).
    pedido1_rows = []
    for i in range(0, 3):
        line_row = lines[i]
        qty = half_qty(line_row[5])
        pedido1_rows.append((approved1[line_row[0]], qty, None))
    create_pedido(1, approval1, pedido1_rows,
                  notes="Pedido multi-proveedor de la Orden 01 (parcial)")

    # Pedido 02 (Orden 02): PAGADO CON REPRECIO — un ítem al precio congelado
    # y otro con precio real MAYOR (+6%) → Adicional en rojo en el Resumen.
    l5, l6 = lines[4], lines[5]
    repriced_unit = round2(opts_by_line[l5[0]][2]["net"] * 1.06)
    create_pedido(2, approval2, [
        (approved2[l5[0]], float(l5[5]), repriced_unit),
        (approved2[l6[0]], float(l6[5]), None),
    ], paid_days_ago=0.5,
       notes="Pagado — un ítem salió más caro que lo aprobado")

    # La solicitud con órdenes aprobadas queda en seguimiento.
    cur.execute(
        "update purchase_cases set status = 'tracking', approved_at = now() - interval '1 day' where id = %s",
        (case_id,),
    )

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
    print(f"OK — solicitud demo {str(case_id)[:8]} re-armada para el smoke de la reestructura: "
          f"{len(lines)} líneas con 3 opciones c/u (1 USD auto) · "
          f"Orden 01 (4 líneas, hace 3 días) y Orden 02 (3 líneas con sobrecosto, ayer) aprobadas · "
          f"Pedido 01 multi-proveedor parcial (creado) · Pedido 02 PAGADO con reprecio (+6% en un ítem) · "
          f"3 líneas vivas fijadas (1 en sobrecosto) + resto sin selección para armar la Orden 03 · "
          f"{'1 consulta sin leer' if locked else 'sin líneas con marca exigida'}.")
    conn.close()


if __name__ == "__main__":
    main()

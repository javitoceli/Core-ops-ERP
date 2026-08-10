-- ==========================================================================
-- 069_purchase_case_line_segments.sql
-- Core Ops ERP — Compras B · Rediseño por TRAMOS (T2): la unidad de compra
-- deja de ser la LÍNEA y pasa a ser el TRAMO.
-- ==========================================================================
-- PROBLEMA QUE RESUELVE
--   Una misma solicitud se compra en tramos separados por meses. Hasta acá la
--   estructura lo impedía FÍSICAMENTE: `pqo_case_line_slot_uq` y
--   `pis_case_line_uq` obligaban a una sola cotización y una sola selección por
--   línea. Con esos únicos re-keyeados al tramo, una línea puede tener un tramo
--   cerrado y otro en cotización a la vez.
--
-- EL GUARDIÁN NO SE TOCA
--   `enforce_approved_price_immutable` (mig 014) queda intacto y NO se sortea.
--   Esta migración NO hace UPDATE de ninguna columna protegida de
--   `purchase_approved_items` (`quantity_approved`, precios, snapshots): sólo
--   agrega una columna nueva y nullable (`segment_id`) y la puebla. El precio de
--   referencia congelado de Oficina Técnica (`purchase_case_lines.ref_*`) no se
--   lee ni se escribe acá.
--
-- MODELO
--   · `purchase_case_line_segments` — N por línea. Cada tramo lleva su cantidad
--     partida en `qty_stock` (se cubre con stock, no sale de caja) y `qty_buy`
--     (se compra). CONVIVEN en el mismo tramo: no son tramos distintos.
--   · El coeficiente de índice es ATRIBUTO DEL TRAMO: se estampa al cotizarlo y
--     no se recalcula al aprobar ni al pagar. Si el tramo se libera (anulación
--     de la orden), se descarta y se recalcula al rearmarlo.
--   · El ESTADO del tramo NO se persiste: se deriva de dónde está
--     (`purchase_approval_lines` + estado de la aprobación + pago del pedido),
--     igual que `deriveOrderState`/`derivePedidoStage` (MASTER_PLAN §8, sin
--     doble verdad). Lo único persistido es el hecho de existir y su cantidad.
--   · El SALDO de la línea también es derivado: `qty_total − Σ cantidades de los
--     tramos resueltos`. Nunca se persiste.
--
-- MIGRACIÓN DE DATOS (no hay datos productivos; el demo local se conserva)
--   Los datos demo NO se regeneran: se migran al modelo nuevo acá.
--   1. Un tramo por cada `purchase_order_item` existente, con
--      `qty_buy = qty_ordered` y coeficiente 1.00 (el pasado no se reinterpreta).
--   2. Un tramo por cada `purchase_approved_items` que todavía no generó ningún
--      pedido, con `qty_buy = quantity_approved`.
--   3. Un tramo ABIERTO por línea con el remanente (`qty_total − Σ tramos`), que
--      es el saldo listo para cotizar. La cantidad aprobada y no pedida vuelve
--      al saldo: en el modelo nuevo "lo aprobado se compra completo", así que
--      ese estado intermedio deja de existir.
--   4. Cotizaciones y selecciones existentes se re-keyean al tramo `seq = 1` de
--      su línea (el contexto de precios con el que se aprobó, o el tramo abierto
--      si la línea nunca se aprobó).
--
-- Naturaleza: ADITIVA en tablas + SWAP de dos índices únicos y una constraint
-- única (los de línea se reemplazan por los de tramo). Realtime: la tabla nueva
-- nace publicada (ley permanente MP §11 / CRITERIO §8).
--
-- Reverso:
--   drop index if exists pqo_case_segment_slot_uq;  drop index if exists pis_case_segment_uq;
--   create unique index pqo_case_line_slot_uq on purchase_quote_options(case_id, line_id, slot);
--   create unique index pis_case_line_uq on purchase_item_selections(case_id, line_id);
--   alter table purchase_approval_lines drop constraint purchase_approval_lines_approval_segment_uq,
--     add constraint purchase_approval_lines_approval_id_line_id_key unique (approval_id, line_id);
--   alter table purchase_quote_options drop column segment_id;   (idem selections,
--     approval_lines, approved_items, order_items)
--   drop table purchase_case_line_segments;
-- ==========================================================================

-- --------------------------------------------------------------------------
-- 1. La tabla de TRAMOS.
-- --------------------------------------------------------------------------
create table if not exists purchase_case_line_segments (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  case_id uuid not null references purchase_cases(id) on delete cascade,
  line_id uuid not null references purchase_case_lines(id) on delete cascade,
  -- Orden de apertura dentro de la línea: "Tramo 1", "Tramo 2"…
  seq int not null,
  -- Stock y compra CONVIVEN en el mismo tramo. Total del tramo = suma de ambas.
  qty_stock numeric(14,4) not null default 0,
  qty_buy   numeric(14,4) not null default 0,
  -- Coeficiente de índice CONGELADO al cotizar el tramo (mig 068 / lib/priceIndex).
  index_code text,
  index_coefficient numeric(12,6),
  index_base_month date,
  index_applied_month date,
  quoted_at timestamptz,
  created_by uuid references auth.users(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  constraint pcls_seq_pos       check (seq > 0),
  constraint pcls_qty_stock_pos check (qty_stock >= 0),
  constraint pcls_qty_buy_pos   check (qty_buy >= 0),
  constraint pcls_qty_total_pos check (qty_stock + qty_buy > 0),
  constraint pcls_coef_pos      check (index_coefficient is null or index_coefficient > 0),
  constraint pcls_line_seq_uq   unique (line_id, seq)
);

comment on table purchase_case_line_segments is
  'TRAMO de compra: la unidad de trabajo de Compras B. N por línea de la planilla congelada. qty_stock + qty_buy = cantidad del tramo (stock y compra conviven). El coeficiente de índice se congela al cotizar. El ESTADO y el SALDO de la línea son DERIVADOS, no se persisten.';
comment on column purchase_case_line_segments.qty_stock is
  'Cantidad del tramo que se cubre con stock: aporta valor pero NO sale de caja.';
comment on column purchase_case_line_segments.qty_buy is
  'Cantidad del tramo que se compra: es la que sale de caja y la que va a la orden.';
comment on column purchase_case_line_segments.index_coefficient is
  'Coeficiente de indexación congelado al cotizar este tramo. No se recalcula al aprobar ni al pagar; se descarta si el tramo se libera.';

create index if not exists idx_pcls_case on purchase_case_line_segments(case_id);
create index if not exists idx_pcls_line on purchase_case_line_segments(line_id);

alter table purchase_case_line_segments enable row level security;

drop policy if exists pcls_member_all on purchase_case_line_segments;
create policy pcls_member_all on purchase_case_line_segments
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));

grant select, insert, update, delete on purchase_case_line_segments to authenticated, service_role;

drop trigger if exists trg_pcls_updated_at on purchase_case_line_segments;
create trigger trg_pcls_updated_at
  before update on purchase_case_line_segments
  for each row execute function set_updated_at();

-- --------------------------------------------------------------------------
-- 2. Columnas de enganche al tramo (aditivas, nullable).
-- --------------------------------------------------------------------------
alter table purchase_quote_options
  add column if not exists segment_id uuid references purchase_case_line_segments(id) on delete cascade;
alter table purchase_item_selections
  add column if not exists segment_id uuid references purchase_case_line_segments(id) on delete cascade;
alter table purchase_approval_lines
  add column if not exists segment_id uuid references purchase_case_line_segments(id) on delete cascade;
alter table purchase_approved_items
  add column if not exists segment_id uuid references purchase_case_line_segments(id) on delete set null;
alter table purchase_order_items
  add column if not exists segment_id uuid references purchase_case_line_segments(id) on delete set null;

comment on column purchase_approved_items.segment_id is
  'Tramo cuyo snapshot congela esta fila. NULL en filas anteriores al modelo de tramos cuya línea quedó partida en varios tramos: en ese caso el precio congelado del tramo se resuelve por (approval_id, line_id).';

create index if not exists idx_pqo_segment on purchase_quote_options(segment_id);
create index if not exists idx_pis_segment on purchase_item_selections(segment_id);
create index if not exists idx_pal_segment on purchase_approval_lines(segment_id);
create index if not exists idx_pai_segment on purchase_approved_items(segment_id);
create index if not exists idx_poi_segment on purchase_order_items(segment_id);

-- --------------------------------------------------------------------------
-- 3. BAJA de los únicos POR LÍNEA. Van antes del backfill: mientras
--    `(approval_id, line_id)` siga siendo único, una línea no puede tener dos
--    tramos en la misma orden y el backfill no podría escribirlos.
-- --------------------------------------------------------------------------
drop index if exists pqo_case_line_slot_uq;
drop index if exists pis_case_line_uq;
alter table purchase_approval_lines
  drop constraint if exists purchase_approval_lines_approval_id_line_id_key;

-- --------------------------------------------------------------------------
-- 4. BACKFILL — los datos demo se migran, no se regeneran.
--    Idempotente: sólo corre si todavía no hay ningún tramo.
-- --------------------------------------------------------------------------
do $$
begin
  if exists (select 1 from purchase_case_line_segments) then
    raise notice '069: ya hay tramos — backfill omitido (idempotente).';
    return;
  end if;

  -- 3.1 Origen de los tramos históricos: un tramo por purchase_order_item, más
  --     un tramo por ítem aprobado que nunca generó pedido.
  create temp table _seg_src on commit drop as
  select
    'order_item'::text                       as kind,
    oi.id                                    as src_id,
    oi.line_id                               as line_id,
    oi.organization_id                       as organization_id,
    o.case_id                                as case_id,
    oi.qty_ordered                           as qty,
    o.created_at                             as ord,
    coalesce(o.approval_id, ai.approval_id)  as approval_id
  from purchase_order_items oi
  join purchase_orders o on o.id = oi.order_id
  left join purchase_approved_items ai on ai.id = oi.approved_item_id
  where oi.line_id is not null and oi.qty_ordered > 0
  union all
  select
    'approved_item', ai.id, ai.line_id, ai.organization_id, ai.case_id,
    ai.quantity_approved, ai.approved_at, ai.approval_id
  from purchase_approved_items ai
  where ai.line_id is not null
    and ai.quantity_approved > 0
    and not exists (select 1 from purchase_order_items oi where oi.approved_item_id = ai.id);

  -- 3.2 Alta de los tramos históricos + mapa origen → tramo.
  --     Coeficiente 1.00: el pasado NO se reinterpreta con el índice.
  create temp table _seg_map on commit drop as
  with numbered as (
    select s.*, row_number() over (partition by s.line_id order by s.ord, s.src_id) as seq
    from _seg_src s
  ), ins as (
    insert into purchase_case_line_segments (
      organization_id, case_id, line_id, seq, qty_buy,
      index_coefficient, index_base_month, index_applied_month, quoted_at
    )
    select n.organization_id, n.case_id, n.line_id, n.seq, n.qty,
           1.0, pc.base_index_month, pc.base_index_month, n.ord
    from numbered n
    join purchase_cases pc on pc.id = n.case_id
    returning id, line_id, seq
  )
  select n.kind, n.src_id, n.line_id, n.seq, n.approval_id, i.id as segment_id
  from numbered n
  join ins i on i.line_id = n.line_id and i.seq = n.seq;

  -- 3.3 Enganche de pedidos y snapshots al tramo.
  update purchase_order_items oi
  set segment_id = m.segment_id
  from _seg_map m
  where m.kind = 'order_item' and oi.id = m.src_id;

  --   Ítem aprobado sin pedidos: mapeo 1:1 directo.
  update purchase_approved_items ai
  set segment_id = m.segment_id
  from _seg_map m
  where m.kind = 'approved_item' and ai.id = m.src_id;

  --   Ítem aprobado con UN solo pedido: el tramo de ese pedido es su snapshot.
  update purchase_approved_items ai
  set segment_id = oi.segment_id
  from purchase_order_items oi
  where oi.approved_item_id = ai.id
    and ai.segment_id is null
    and oi.segment_id is not null
    and (select count(*) from purchase_order_items x where x.approved_item_id = ai.id) = 1;
  --   Con varios pedidos queda NULL a propósito: la línea se partió en varios
  --   tramos y un solo snapshot no puede representarlos. El precio congelado de
  --   esos tramos se resuelve por (approval_id, line_id).

  -- 3.4 Tramo ABIERTO por línea con el remanente. La cantidad aprobada y no
  --     pedida vuelve al saldo (en el modelo nuevo lo aprobado se compra completo).
  insert into purchase_case_line_segments (organization_id, case_id, line_id, seq, qty_buy)
  select l.organization_id, l.case_id, l.id,
         coalesce((select max(s.seq) from purchase_case_line_segments s where s.line_id = l.id), 0) + 1,
         l.qty_total - coalesce((select sum(s.qty_stock + s.qty_buy) from purchase_case_line_segments s where s.line_id = l.id), 0)
  from purchase_case_lines l
  where l.qty_total
        - coalesce((select sum(s.qty_stock + s.qty_buy) from purchase_case_line_segments s where s.line_id = l.id), 0)
        > 0.0001;

  -- 3.5 Cotizaciones y selecciones al tramo seq = 1 de su línea (el contexto de
  --     precios con el que se trabajó; si la línea nunca se aprobó, ese tramo 1
  --     es justamente el tramo abierto).
  update purchase_quote_options o
  set segment_id = s.id
  from purchase_case_line_segments s
  where s.line_id = o.line_id and s.seq = 1
    and o.line_id is not null and o.segment_id is null;

  update purchase_item_selections sel
  set segment_id = s.id
  from purchase_case_line_segments s
  where s.line_id = sel.line_id and s.seq = 1
    and sel.line_id is not null and sel.segment_id is null;

  -- 3.6 Líneas de la orden: una por TRAMO. La fila existente toma el primer
  --     tramo de su aprobación y se agregan filas para los tramos restantes.
  update purchase_approval_lines al
  set segment_id = sub.segment_id
  from (
    select distinct on (m.approval_id, m.line_id) m.approval_id, m.line_id, m.segment_id
    from _seg_map m
    where m.approval_id is not null
    order by m.approval_id, m.line_id, m.seq
  ) sub
  where al.approval_id = sub.approval_id and al.line_id = sub.line_id
    and al.segment_id is null;

  insert into purchase_approval_lines (organization_id, case_id, approval_id, line_id, segment_id)
  select al.organization_id, al.case_id, m.approval_id, m.line_id, m.segment_id
  from _seg_map m
  join purchase_approval_lines al
    on al.approval_id = m.approval_id and al.line_id = m.line_id
  where m.approval_id is not null
    and not exists (
      select 1 from purchase_approval_lines x
      where x.approval_id = m.approval_id and x.segment_id = m.segment_id
    )
  group by al.organization_id, al.case_id, m.approval_id, m.line_id, m.segment_id;

  raise notice '069: backfill de tramos completado.';
end
$$;

-- --------------------------------------------------------------------------
-- 5. ALTA de los únicos POR TRAMO. Es el cambio que hace posible el modelo:
--    una línea con dos juegos de cotización/selección simultáneos.
-- --------------------------------------------------------------------------
create unique index if not exists pqo_case_segment_slot_uq
  on purchase_quote_options(case_id, segment_id, slot)
  where segment_id is not null;

create unique index if not exists pis_case_segment_uq
  on purchase_item_selections(case_id, segment_id)
  where segment_id is not null;

create unique index if not exists pal_approval_segment_uq
  on purchase_approval_lines(approval_id, segment_id)
  where segment_id is not null;

-- --------------------------------------------------------------------------
-- 6. Realtime — el tramo cambia de estado y de cantidad: nace publicado.
-- --------------------------------------------------------------------------
do $$
begin
  if not exists (
    select 1 from pg_publication_tables
    where pubname = 'supabase_realtime' and schemaname = 'public'
      and tablename = 'purchase_case_line_segments'
  ) then
    alter publication supabase_realtime add table public.purchase_case_line_segments;
  end if;
end
$$;

-- ==========================================================================
-- 028_unit_from_catalog_and_brand_snapshot.sql
-- Core Ops ERP — Compras A V2.1: correcciones puntuales sobre V2 base.
--
-- (a) supplier_prices.pack_unit_id
--     FK opcional a catalog_units. El formato de venta del proveedor pasa a
--     elegirse desde catálogo (igual que la unidad base del ítem), en vez de
--     ser texto libre en pack_size_label. Convive con pack_size_label
--     (legacy / fallback display).
--
-- (b) price_request_items.brand_snapshot
--     Captura la marca pedida por OT al momento de crear la solicitud, para
--     que Compras A pueda mostrarla y compararla contra la marca original
--     del oficial (cuando es derivada) sin queries extra.
--
-- (c) RPC create_price_review_request_atomic actualizada para grabar
--     brand_snapshot desde el payload de items. Mantiene signatura.
--
-- Compatibilidad:
--   · Filas existentes de supplier_prices: pack_unit_id null, display sigue
--     usando pack_size_label.
--   · Filas existentes de price_request_items: brand_snapshot null, render
--     en Compras A muestra "—" para marca y no resalta como modificado.
--   · is_min_price trigger, RLS, triggers de resolución, V1.2.x, V2: intactos.
-- ==========================================================================

-- 1. supplier_prices.pack_unit_id — FK opcional a catalog_units
alter table supplier_prices
  add column if not exists pack_unit_id uuid references catalog_units(id) on delete set null;

-- 2. price_request_items.brand_snapshot — marca pedida por OT
alter table price_request_items
  add column if not exists brand_snapshot text;

-- 3. RPC create_price_review_request_atomic — grabar brand_snapshot
create or replace function create_price_review_request_atomic(
  p_project_id  uuid,
  p_revision_id uuid,
  p_note        text,
  p_target_date date,
  p_items       jsonb
) returns jsonb
language plpgsql
security invoker
as $$
declare
  v_user_id     uuid := auth.uid();
  v_org_id      uuid;
  v_request_id  uuid;
  v_item        jsonb;
  v_inserted    int := 0;
  v_skipped     int := 0;
  v_rev_status  text;
  v_rev_project uuid;
  v_locked text[] := array[
    'aprobada_para_enviar','enviada_cliente','aceptada_cliente',
    'rechazada_cliente','reemplazada','cancelada',
    -- legacy
    'aprobado','emitido','aceptado','rechazado','recotizado','anulado'
  ];
begin
  if v_user_id is null then
    raise exception 'No autenticado' using errcode = '28000';
  end if;

  select organization_id into v_org_id
  from organization_members
  where user_id = v_user_id
  limit 1;
  if v_org_id is null then
    raise exception 'Sin organización' using errcode = '28000';
  end if;

  -- Validar revisión: existe, pertenece a la org y al proyecto, no está locked.
  select status, project_id into v_rev_status, v_rev_project
  from budget_revisions
  where id = p_revision_id and organization_id = v_org_id;

  if v_rev_status is null then
    raise exception 'Revisión inválida' using errcode = '22023';
  end if;
  if v_rev_project is distinct from p_project_id then
    raise exception 'Revisión no pertenece al proyecto' using errcode = '22023';
  end if;
  if v_rev_status = any(v_locked) then
    raise exception 'La revisión está cerrada — no acepta nuevas solicitudes'
      using errcode = '22023';
  end if;

  if p_items is null or jsonb_typeof(p_items) <> 'array' or jsonb_array_length(p_items) = 0 then
    raise exception 'Seleccioná al menos un ítem' using errcode = '22023';
  end if;

  -- Header
  insert into price_review_requests (
    organization_id, project_id, revision_id, requested_by,
    note, target_date, status
  ) values (
    v_org_id, p_project_id, p_revision_id, v_user_id,
    p_note, p_target_date, 'open'
  )
  returning id into v_request_id;

  -- Items con dedup defensivo (no crear duplicados activos)
  for v_item in select * from jsonb_array_elements(p_items)
  loop
    declare
      v_bi uuid := nullif(v_item->>'budget_item_id','')::uuid;
    begin
      if v_bi is not null and exists (
        select 1
        from price_request_items pri
        join price_review_requests prr on prr.id = pri.request_id
        where pri.budget_item_id = v_bi
          and pri.status = 'open'
          and prr.status in ('open','in_progress')
          and prr.revision_id = p_revision_id
          and prr.organization_id = v_org_id
      ) then
        v_skipped := v_skipped + 1;
        continue;
      end if;

      insert into price_request_items (
        organization_id, request_id,
        catalog_item_id, budget_item_id,
        designation_snapshot, category_name_snapshot,
        family_code_snapshot, unit_symbol_snapshot,
        brand_snapshot,
        current_source, current_price_ars, estimated_impact_ars,
        ot_note, status,
        derived_from_catalog_item_id, derived_from_supplier_price_id
      ) values (
        v_org_id, v_request_id,
        nullif(v_item->>'catalog_item_id','')::uuid,
        v_bi,
        coalesce(v_item->>'designation_snapshot',''),
        v_item->>'category_name_snapshot',
        v_item->>'family_code_snapshot',
        v_item->>'unit_symbol_snapshot',
        v_item->>'brand_snapshot',
        coalesce(v_item->>'current_source','sin_precio'),
        nullif(v_item->>'current_price_ars','')::numeric,
        nullif(v_item->>'estimated_impact_ars','')::numeric,
        v_item->>'ot_note',
        'open',
        nullif(v_item->>'derived_from_catalog_item_id','')::uuid,
        nullif(v_item->>'derived_from_supplier_price_id','')::uuid
      );
      v_inserted := v_inserted + 1;
    end;
  end loop;

  -- Si todos eran duplicados → rollback total (no dejamos header vacío)
  if v_inserted = 0 then
    raise exception 'Todos los ítems ya tienen solicitud abierta en esta revisión'
      using errcode = '23505';
  end if;

  return jsonb_build_object(
    'request_id', v_request_id,
    'inserted',   v_inserted,
    'skipped',    v_skipped
  );
end;
$$;

-- ==========================================================================
-- FIN 028_unit_from_catalog_and_brand_snapshot.sql
-- ==========================================================================

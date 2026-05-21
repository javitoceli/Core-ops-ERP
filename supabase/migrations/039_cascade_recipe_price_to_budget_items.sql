-- ==========================================================================
-- 039_cascade_recipe_price_to_budget_items.sql
-- Core Ops ERP — Fase 2.D.1 (Bug 1)
-- ==========================================================================
-- Problema:
--   Cuando OT modifica la composición de un compuesto (cambia cantidad de un
--   componente, agrega/quita componente, cambia marca/proveedor lockeado), el
--   precio recalculado por compute_recipe_unit_price NO se propagaba a los
--   budget_items que pinnean esa receta. El cómputo de una revisión en borrador
--   quedaba mostrando el precio viejo cacheado en budget_items.unit_price.
--
-- Solución (trigger DB):
--   AFTER INSERT/UPDATE/DELETE en catalog_item_components → recomputar el
--   precio vivo de la receta afectada y propagarlo a budget_items.unit_price
--   de TODAS las filas que pinnean esa receta, EXCEPTO las que viven en una
--   revisión congelada (snapshot), cerrada o legacy-bloqueada.
--
-- Por qué un trigger y no inyección en page.tsx:
--   budget_items.unit_price es la fuente de verdad de dinero leída por el
--   render del cómputo, los subtotales/totales (RevisionWorkspace) y demás
--   consumidores. Mantenerla consistente en DB evita divergencias entre el
--   precio mostrado y el persistido, y cubre cualquier consumidor sin lógica
--   de render duplicada.
--
-- ── Garantías de seguridad analizadas ─────────────────────────────────────
--  · Sin loops: budget_items sólo tiene triggers BEFORE (updated_at,
--    validación de recipe_id/catalog_item_id, enforce_revision_lock). El
--    UPDATE de abajo setea SOLO unit_price ⇒ el trigger de validación
--    (BEFORE UPDATE OF recipe_id, catalog_item_id) NO dispara, y ninguno de
--    los triggers BEFORE escribe de vuelta en catalog_item_components. No hay
--    recursión.
--  · compute_recipe_unit_price es STABLE (read-only) ⇒ llamarla en el trigger
--    no muta nada.
--  · enforce_revision_lock: el WHERE excluye TODOS los estados que esa función
--    bloquea (legacy: aprobado/emitido/aceptado/rechazado/recotizado/anulado)
--    más los snapshot/cerrados nuevos. Así el cascade nunca intenta tocar una
--    revisión bloqueada ⇒ nunca aborta el cambio de composición por
--    'check_violation'.
--  · Performance: index parcial sobre budget_items(recipe_id) acota el UPDATE;
--    el guard `unit_price is distinct from v_total` evita escrituras y churn
--    de updated_at cuando el precio no cambió; el trigger filtra UPDATE a
--    columnas económicamente relevantes (no dispara en flips de
--    has_unsent_changes / notes / display_order).
-- ==========================================================================

-- 1. Index parcial para acotar el cascade por receta.
create index if not exists idx_bitems_recipe
  on budget_items(recipe_id)
  where recipe_id is not null;

-- 2. Helper: recomputa el precio vivo de la receta y lo propaga a budget_items.
create or replace function refresh_budget_items_for_recipe(p_recipe_id uuid)
returns void
language plpgsql
as $$
declare
  v_total numeric;
begin
  if p_recipe_id is null then
    return;
  end if;

  select total into v_total
  from compute_recipe_unit_price(p_recipe_id);

  if v_total is null then
    return;
  end if;

  update budget_items bi
     set unit_price = v_total
    from budget_typologies bt
    join budget_levels bl on bl.id = bt.level_id
    join budget_revisions br on br.id = bl.revision_id
   where bi.recipe_id = p_recipe_id
     and bi.typology_id = bt.id
     and bi.unit_price is distinct from v_total
     -- Excluir revisiones congeladas (snapshot), cerradas y legacy-bloqueadas.
     -- Los estados legacy son los que enforce_revision_lock() bloquea: tocarlos
     -- abortaría el cambio de composición con error de lock. Los snapshot
     -- (enviada/aceptada) se leen del congelado, no del precio vivo.
     and br.status not in (
       'enviada_cliente'::revision_status,
       'aceptada_cliente'::revision_status,
       'rechazada_cliente'::revision_status,
       'reemplazada'::revision_status,
       'cancelada'::revision_status,
       'aprobado'::revision_status,
       'emitido'::revision_status,
       'aceptado'::revision_status,
       'rechazado'::revision_status,
       'recotizado'::revision_status,
       'anulado'::revision_status
     );
end;
$$;

comment on function refresh_budget_items_for_recipe(uuid) is
  'Fase 2.D.1: recomputa compute_recipe_unit_price(recipe) y propaga el total a budget_items.unit_price de las filas que pinnean esa receta en revisiones no congeladas/bloqueadas.';

-- 3. Trigger en catalog_item_components: propaga el precio en cada cambio de
--    composición. En UPDATE sólo dispara si cambió una columna económicamente
--    relevante (mismo criterio que usa compute_recipe_unit_price).
create or replace function trg_refresh_bitems_on_components()
returns trigger
language plpgsql
as $$
begin
  if tg_op = 'DELETE' then
    perform refresh_budget_items_for_recipe(old.recipe_id);
    return old;

  elsif tg_op = 'UPDATE' then
    if (
      old.quantity         is distinct from new.quantity
      or old.component_item_id is distinct from new.component_item_id
      or old.brand_locked    is distinct from new.brand_locked
      or old.brand_text      is distinct from new.brand_text
      or old.supplier_locked is distinct from new.supplier_locked
      or old.supplier_id     is distinct from new.supplier_id
      or old.recipe_id       is distinct from new.recipe_id
    ) then
      perform refresh_budget_items_for_recipe(new.recipe_id);
      if old.recipe_id is distinct from new.recipe_id then
        perform refresh_budget_items_for_recipe(old.recipe_id);
      end if;
    end if;
    return new;

  else -- INSERT
    perform refresh_budget_items_for_recipe(new.recipe_id);
    return new;
  end if;
end;
$$;

drop trigger if exists trg_components_refresh_bitems on catalog_item_components;
create trigger trg_components_refresh_bitems
  after insert or update or delete on catalog_item_components
  for each row execute function trg_refresh_bitems_on_components();

-- ==========================================================================
-- FIN 039_cascade_recipe_price_to_budget_items.sql
-- ==========================================================================

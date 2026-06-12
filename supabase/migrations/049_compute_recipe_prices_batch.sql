-- ==========================================================================
-- 049_compute_recipe_prices_batch.sql
-- Core Ops ERP — batch de precios de recetas por SET de ids en 1 round-trip.
-- ==========================================================================
-- Problema:
--   La pantalla de revisión de OT (revisiones/[revisionId]/page.tsx) precomputa
--   el precio de TODAS las recetas publicadas (decisión B6: precarga del
--   combobox + RecipeSelectorInline) llamando compute_recipe_unit_price UNA VEZ
--   POR RECETA: ~30-40 RPC por render de página. El editor de composiciones
--   (recetas/[compositeId]/page.tsx) repite el patrón a menor escala (1 RPC por
--   receta del compuesto). Mismo O(N) que A1 eliminó de la LISTA de Compras A
--   con compute_recipe_totals (mig 048) — pero 048 sólo cubre la receta
--   is_default de cada compuesto, y estas pantallas necesitan un SET arbitrario
--   (todas las publicadas + las pinneadas, incluidas no-default).
--
-- Solución:
--   compute_recipe_prices(p_recipe_ids uuid[]): devuelve, en UN viaje, el
--   resultado completo de _compute_recipe_impl (total + components_resolved +
--   missing_count + is_ready) para cada receta del set. NO recalcula nada
--   nuevo: delega en _compute_recipe_impl(recipe_id, 0) — EXACTAMENTE la misma
--   función que compute_recipe_unit_price envuelve (mig 032/035/043/044) y que
--   compute_composite_cascade (046) y compute_recipe_totals (048) reusan.
--
-- Paridad garantizada (§11):
--   compute_recipe_unit_price(r)        == select * from _compute_recipe_impl(r, 0)
--   compute_recipe_prices(array[r,...]) == para cada r del set,
--                                          _compute_recipe_impl(r, 0)
--   ⇒ total, components_resolved, missing_count e is_ready IDÉNTICOS por
--     receta. Misma fórmula, mismos números. Solo cambia el nº de viajes.
--
-- NO es caché: no almacena precios; lee la fuente viva en cada llamada, igual
-- que las N RPC que reemplaza. Identidad viva intacta (MASTER_PLAN §8).
--
-- Seguridad:
--   · SECURITY INVOKER (default): _compute_recipe_impl lee bajo la RLS del
--     usuario, igual que en las N llamadas que reemplaza.
--   · El join contra catalog_item_recipes (RLS member_read) filtra ids de
--     recetas no visibles para el caller: para esas no se devuelve fila
--     (exposición MENOR que compute_recipe_unit_price, que computa cualquier id).
--
-- Naturaleza:
--   · ADITIVA: sólo CREATE FUNCTION + GRANT. No toca _compute_recipe_impl,
--     compute_recipe_unit_price, triggers, RLS, columnas ni datos.
--   · REVERSIBLE: DROP FUNCTION compute_recipe_prices(uuid[]);
-- ==========================================================================

create or replace function compute_recipe_prices(p_recipe_ids uuid[])
returns table (
  recipe_id           uuid,
  total               numeric,
  components_resolved jsonb,
  missing_count       int,
  is_ready            boolean
)
language plpgsql
stable
as $$
declare
  v_id   uuid;
  v_impl record;
begin
  -- distinct: tolerar ids repetidos en el input sin duplicar trabajo ni filas.
  -- El join con catalog_item_recipes (bajo RLS) descarta ids inexistentes o de
  -- otra org: el caller recibe filas SOLO de recetas que puede ver.
  for v_id in
    select distinct r.id
    from unnest(p_recipe_ids) as u(id)
    join catalog_item_recipes r on r.id = u.id
  loop
    -- Misma fuente única que compute_recipe_unit_price (delegación, no copia).
    select t.total, t.components_resolved, t.missing_count, t.is_ready
      into v_impl
    from _compute_recipe_impl(v_id, 0) t;

    recipe_id           := v_id;
    total               := coalesce(v_impl.total, 0);
    components_resolved := coalesce(v_impl.components_resolved, '[]'::jsonb);
    missing_count       := coalesce(v_impl.missing_count, 0);
    is_ready            := coalesce(v_impl.is_ready, false);
    return next;
  end loop;
  return;
end;
$$;

grant execute on function compute_recipe_prices(uuid[]) to authenticated, service_role;

-- ==========================================================================
-- FIN 049_compute_recipe_prices_batch.sql
-- ==========================================================================

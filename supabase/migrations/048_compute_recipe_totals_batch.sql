-- ==========================================================================
-- 048_compute_recipe_totals_batch.sql
-- Core Ops ERP — A1: batch de totales+madurez de compuestos en 1 round-trip.
-- ==========================================================================
-- Problema:
--   La LISTA de Compras A (compras-a/page.tsx) calculaba total + madurez de
--   cada compuesto llamando compute_recipe_unit_price(recipe_id) UNA VEZ POR
--   COMPUESTO: ~31 RPC recursivas hoy, patrón O(N) que escala mal al crecer
--   los compuestos (70, 100...). Medido en docs/PERFORMANCE_MEASUREMENTS.md.
--
-- Solución:
--   Una RPC compute_recipe_totals(org) que devuelve, en UN viaje, el total y
--   el components_resolved de la receta is_default de cada compuesto de la org.
--   NO recalcula nada nuevo: delega en _compute_recipe_impl(recipe_id, 0) —
--   EXACTAMENTE la misma función que compute_recipe_unit_price envuelve (mig
--   032) y que compute_composite_cascade reusa (mig 046). La madurez la sigue
--   derivando el cliente desde components_resolved (deriveMaturity en page.tsx,
--   vía lib/priceMaturity), sin cambios.
--
-- Paridad garantizada (§11):
--   compute_recipe_unit_price(r)  ==  select * from _compute_recipe_impl(r, 0)
--   compute_recipe_totals(org)    ==  para cada default r de la org,
--                                     _compute_recipe_impl(r, 0)
--   ⇒ total y components_resolved IDÉNTICOS por receta. Es la misma fórmula,
--     mismo cálculo de precio, mismos números. Solo cambia el nº de viajes.
--
-- NO es caché (A3 descartado): no almacena precios; lee la fuente viva en cada
-- llamada, igual que las 31 RPC que reemplaza. Identidad viva intacta (§8).
--
-- Naturaleza:
--   · ADITIVA: sólo CREATE FUNCTION + GRANT. No toca _compute_recipe_impl,
--     compute_recipe_unit_price, triggers, RLS, columnas ni datos.
--   · SECURITY INVOKER (default): la RLS del usuario aplica igual que en las
--     31 llamadas que reemplaza (catalog_* y supplier_prices son member_read).
--   · REVERSIBLE: DROP FUNCTION compute_recipe_totals(uuid);
-- ==========================================================================

create or replace function compute_recipe_totals(p_org_id uuid)
returns table (
  composite_item_id   uuid,
  recipe_id           uuid,
  total               numeric,
  components_resolved jsonb
)
language plpgsql
stable
as $$
declare
  v_rec  record;
  v_impl record;
begin
  -- Una fila por compuesto con receta is_default (mismo set que el loop de
  -- page.tsx: compositeItemList filtrado por kind + defaultRecipeByComposite).
  -- Los compuestos SIN receta default no se devuelven → el cliente conserva su
  -- fallback 'sin_precio' (idéntico a hoy: esos no llamaban a la RPC).
  for v_rec in
    select r.composite_item_id, r.id as recipe_id
    from catalog_item_recipes r
    join catalog_items ci on ci.id = r.composite_item_id
    where r.organization_id = p_org_id
      and r.is_default = true
      and ci.kind = 'composite'
  loop
    -- Misma fuente única que compute_recipe_unit_price (delegación, no copia).
    select t.total, t.components_resolved
      into v_impl
    from _compute_recipe_impl(v_rec.recipe_id, 0) t;

    composite_item_id   := v_rec.composite_item_id;
    recipe_id           := v_rec.recipe_id;
    total               := coalesce(v_impl.total, 0);
    components_resolved := coalesce(v_impl.components_resolved, '[]'::jsonb);
    return next;
  end loop;
  return;
end;
$$;

grant execute on function compute_recipe_totals(uuid) to authenticated, service_role;

-- ==========================================================================
-- FIN 048_compute_recipe_totals_batch.sql
-- ==========================================================================

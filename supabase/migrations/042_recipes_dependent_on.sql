-- ==========================================================================
-- 042_recipes_dependent_on.sql
-- Core Ops ERP — Fase 2.D.4 (supersede transitivo en compuestos anidados)
-- ==========================================================================
-- Problema:
--   El supersede de solicitudes de REVISIÓN (supersedeRevisionRequestsForRecipe,
--   mig lógica 2.D.3) sólo alcanzaba budget_items que pinnean DIRECTAMENTE la
--   receta editada. Si un compuesto raíz (p.ej. "Tablero") contiene a otro
--   compuesto anidado (p.ej. "Módulo eléctrico") y OT edita la receta del
--   anidado, la solicitud abierta del raíz NO recibía el supersede, porque su
--   budget_item pinnea la receta del raíz, no la del anidado.
--
-- Solución (espejo "hacia arriba" de cascade_recipe_recompute, mig 041):
--   Función recipes_dependent_on(p_recipe_id) que devuelve el conjunto de
--   recetas que dependen transitivamente de la receta dada: la propia receta +
--   todas las que la contienen directa o indirectamente como componente
--   (subiendo por la cadena de anidación, cap de profundidad 5 igual que el
--   resto del subsistema). La capa de aplicación (notifyCompositionUpdate →
--   supersedeRevisionRequestsForRecipe) usa este conjunto para propagar el
--   supersede a TODAS las solicitudes de revisión abiertas cuyos budget_items
--   compuestos pinnean cualquiera de esas recetas.
--
-- ── Garantías de seguridad ─────────────────────────────────────────────────
--   · Sin recursión infinita: check_recipe_not_cyclic (mig 032) prohíbe ciclos
--     en la composición; el predicado `depth < 5` de la CTE es defensa absoluta
--     (acota la profundidad aunque hubiera datos anómalos). El SELECT DISTINCT
--     final colapsa los diamantes (un anidado compartido por dos ancestros que
--     convergen) en un único recipe_id.
--   · Sólo lectura (STABLE): no escribe ninguna tabla, no dispara triggers, no
--     toma locks de escritura. No hay riesgo de dead-lock.
--   · Rights de invocador (no SECURITY DEFINER): respeta RLS de
--     catalog_item_recipes / catalog_item_components (is_org_member), por lo que
--     sólo recorre y devuelve recetas de la organización del llamante.
-- ==========================================================================

create or replace function recipes_dependent_on(p_recipe_id uuid)
returns setof uuid
language sql
stable
as $$
  with recursive deps(recipe_id, composite_item_id, depth) as (
    -- Nivel 0: la receta dada.
    select r.id, r.composite_item_id, 0
    from catalog_item_recipes r
    where r.id = p_recipe_id

    union all

    -- Subir: recetas que usan el compuesto de la receta actual como componente.
    select pr.id, pr.composite_item_id, d.depth + 1
    from deps d
    join catalog_item_components c on c.component_item_id = d.composite_item_id
    join catalog_item_recipes   pr on pr.id = c.recipe_id
    where d.depth < 5
  )
  select distinct recipe_id from deps;
$$;

comment on function recipes_dependent_on(uuid) is
  'Fase 2.D.4: conjunto de recetas que dependen transitivamente de la receta dada (la propia + todas las que la contienen como componente, directa o indirectamente, cap 5). Usada para propagar supersede de solicitudes de revisión a compuestos anidados.';

grant execute on function recipes_dependent_on(uuid) to authenticated, service_role;

-- ==========================================================================
-- FIN 042_recipes_dependent_on.sql
-- ==========================================================================

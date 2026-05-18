'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { RecipeState } from '@/types';

const REVALIDATE_ROOT = '/dashboard/oficina-tecnica/recetas';

async function getOrgId(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  userId: string,
) {
  const { data } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', userId)
    .maybeSingle();
  return data?.organization_id ?? null;
}

async function getAuth() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' as const };
  const orgId = await getOrgId(supabase, user.id);
  if (!orgId) return { error: 'Sin organización' as const };
  return { supabase, user, orgId };
}

// ── Compuesto (catalog_items kind='composite') ──────────────────────────────

/** Crea un catalog_item con kind='composite' + receta vacía is_default. */
export async function createCompositeItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const family_id   = (formData.get('family_id') as string)?.trim() || null;
  const unit_id     = (formData.get('unit_id') as string)?.trim() || null;

  // Resolver subcategory_id desde la familia, o la primera subcat de la categoría.
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    const { data: anySub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = anySub?.id ?? null;
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría' };

  const { data: composite, error: insErr } = await supabase
    .from('catalog_items')
    .insert({
      organization_id: orgId,
      category_id,
      subcategory_id,
      family_id,
      designation,
      unit_id,
      cost_type: 'material',
      status: 'sin_precio',
      kind: 'composite',
    })
    .select('id')
    .single();

  if (insErr || !composite) return { error: insErr?.message ?? 'No se pudo crear el compuesto' };

  // Receta vacía default 'Default' (el trigger auto_default_first_recipe la marca como is_default).
  const { error: recErr } = await supabase
    .from('catalog_item_recipes')
    .insert({
      organization_id: orgId,
      composite_item_id: composite.id,
      name: 'Default',
      state: 'borrador',
    });
  if (recErr) return { error: `Compuesto creado pero falló la receta inicial: ${recErr.message}` };

  revalidatePath(REVALIDATE_ROOT);
  return { success: true, compositeId: composite.id };
}

/** Actualiza designación / unidad del compuesto. */
export async function updateCompositeItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const id = (formData.get('id') as string)?.trim();
  if (!id) return { error: 'Falta id' };
  const designation = (formData.get('designation') as string)?.trim();
  const unit_id     = (formData.get('unit_id') as string)?.trim() || null;

  const patch: Record<string, unknown> = {};
  if (designation) patch.designation = designation;
  patch.unit_id = unit_id;

  const { error } = await supabase
    .from('catalog_items')
    .update(patch)
    .eq('id', id)
    .eq('organization_id', orgId)
    .eq('kind', 'composite');

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE_ROOT);
  revalidatePath(`${REVALIDATE_ROOT}/${id}`);
  return { success: true };
}

// ── Recetas (catalog_item_recipes) ──────────────────────────────────────────

export async function createRecipe(compositeId: string, name: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const trimmed = name.trim();
  if (!trimmed) return { error: 'Nombre obligatorio' };

  const { data, error } = await supabase
    .from('catalog_item_recipes')
    .insert({
      organization_id: orgId,
      composite_item_id: compositeId,
      name: trimmed,
      state: 'borrador',
    })
    .select('id')
    .single();
  if (error) return { error: error.code === '23505' ? 'Ya existe una receta con ese nombre' : error.message };

  revalidatePath(`${REVALIDATE_ROOT}/${compositeId}`);
  return { success: true, recipeId: data!.id };
}

export async function renameRecipe(recipeId: string, name: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const trimmed = name.trim();
  if (!trimmed) return { error: 'Nombre obligatorio' };

  const { data, error } = await supabase
    .from('catalog_item_recipes')
    .update({ name: trimmed })
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .select('composite_item_id')
    .single();
  if (error) return { error: error.code === '23505' ? 'Ya existe una receta con ese nombre' : error.message };

  revalidatePath(`${REVALIDATE_ROOT}/${data!.composite_item_id}`);
  return { success: true };
}

export async function setDefaultRecipe(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  // Buscar el compuesto.
  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Receta no encontrada' };

  // Quitar default actual + setear nueva. Dos UPDATEs porque el partial unique
  // se evalúa al final de cada statement (no del trasaction).
  const { error: e1 } = await supabase
    .from('catalog_item_recipes')
    .update({ is_default: false })
    .eq('composite_item_id', rec.composite_item_id)
    .eq('organization_id', orgId);
  if (e1) return { error: e1.message };

  const { error: e2 } = await supabase
    .from('catalog_item_recipes')
    .update({ is_default: true })
    .eq('id', recipeId)
    .eq('organization_id', orgId);
  if (e2) return { error: e2.message };

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  return { success: true };
}

/**
 * Crea una receta nueva en el mismo compuesto que la receta origen, copiando
 * todos sus componentes (cantidad, brand_text, brand_locked, notes,
 * display_order). La receta nueva arranca en 'borrador' y NO es default.
 * La receta origen no se toca. Si falla la copia de componentes, se
 * rollbackea la receta nueva.
 */
export async function replicateRecipe(sourceRecipeId: string, newName: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const trimmed = newName.trim();
  if (!trimmed) return { error: 'Nombre obligatorio' };

  const { data: source } = await supabase
    .from('catalog_item_recipes')
    .select('id, composite_item_id')
    .eq('id', sourceRecipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!source) return { error: 'Receta origen no encontrada' };

  const { data: newRec, error: e1 } = await supabase
    .from('catalog_item_recipes')
    .insert({
      organization_id: orgId,
      composite_item_id: source.composite_item_id,
      name: trimmed,
      state: 'borrador',
    })
    .select('id')
    .single();
  if (e1 || !newRec) {
    return { error: e1?.code === '23505'
      ? 'Ya existe una receta con ese nombre'
      : (e1?.message ?? 'No se pudo crear la receta') };
  }

  const { data: srcComps } = await supabase
    .from('catalog_item_components')
    .select('component_item_id, quantity, brand_text, brand_locked, notes, display_order')
    .eq('recipe_id', sourceRecipeId)
    .eq('organization_id', orgId)
    .order('display_order');

  if (srcComps && srcComps.length > 0) {
    const newRows = srcComps.map((c) => ({
      organization_id: orgId,
      recipe_id: newRec.id,
      component_item_id: c.component_item_id,
      quantity: c.quantity,
      brand_text: c.brand_text,
      brand_locked: c.brand_locked,
      supplier_locked: false,
      supplier_id: null,
      notes: c.notes,
      display_order: c.display_order,
    }));
    const { error: e2 } = await supabase
      .from('catalog_item_components')
      .insert(newRows);
    if (e2) {
      // Rollback manual: borrar receta nueva.
      await supabase
        .from('catalog_item_recipes')
        .delete()
        .eq('id', newRec.id)
        .eq('organization_id', orgId);
      return { error: `No se pudieron copiar los componentes: ${e2.message}` };
    }
  }

  revalidatePath(`${REVALIDATE_ROOT}/${source.composite_item_id}`);
  return { success: true, recipeId: newRec.id };
}

/**
 * Fase 2.B — devuelve el uso actual de una receta en revisiones existentes.
 * Cada entry: { projectId, projectName, revisionId, revisionLabel,
 * revisionStatus, itemCount }. Vacío = receta segura de borrar.
 *
 * TODO Fase 2.D: cuando exista catalog_recipe_snapshots, excluir las
 * revisiones cuyo estado sea 'enviada_cliente' / 'aceptada_cliente'
 * (tienen snapshot propio y no dependen de la receta viva).
 */
export async function getRecipeUsage(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  type ItemRow = {
    id: string;
    typology_id: string;
    budget_typologies: {
      level_id: string;
      budget_levels: {
        revision_id: string;
        budget_revisions: {
          id: string;
          revision_number: number;
          name: string | null;
          status: string;
          project_id: string;
          projects: { id: string; name: string } | { id: string; name: string }[] | null;
        } | { /* ... */ }[] | null;
      } | unknown[] | null;
    } | unknown[] | null;
  };

  // Anidamiento: budget_items → typology → level → revision → project.
  const { data, error } = await supabase
    .from('budget_items')
    .select(`
      id,
      typology_id,
      budget_typologies!inner(
        level_id,
        budget_levels!inner(
          revision_id,
          budget_revisions!inner(
            id, revision_number, name, status, project_id,
            projects!inner(id, name)
          )
        )
      )
    `)
    .eq('organization_id', orgId)
    .eq('recipe_id', recipeId);

  if (error) return { error: error.message };

  // Agrupar por revisión y contar items.
  type UsageEntry = {
    projectId: string;
    projectName: string;
    revisionId: string;
    revisionLabel: string;
    revisionStatus: string;
    itemCount: number;
  };
  const byRevision = new Map<string, UsageEntry>();

  for (const r of (data ?? []) as unknown as ItemRow[]) {
    const t = Array.isArray(r.budget_typologies)
      ? (r.budget_typologies[0] as ItemRow['budget_typologies'])
      : r.budget_typologies;
    if (!t || Array.isArray(t)) continue;
    const lvl = Array.isArray(t.budget_levels)
      ? (t.budget_levels[0] as typeof t.budget_levels)
      : t.budget_levels;
    if (!lvl || Array.isArray(lvl)) continue;
    const lvlObj = lvl as { revision_id: string; budget_revisions: unknown };
    const rev = Array.isArray(lvlObj.budget_revisions)
      ? lvlObj.budget_revisions[0]
      : lvlObj.budget_revisions;
    if (!rev) continue;
    const r2 = rev as {
      id: string; revision_number: number; name: string | null; status: string; project_id: string;
      projects: { id: string; name: string } | { id: string; name: string }[] | null;
    };
    const proj = Array.isArray(r2.projects) ? r2.projects[0] : r2.projects;
    if (!proj) continue;

    const existing = byRevision.get(r2.id);
    if (existing) {
      existing.itemCount += 1;
    } else {
      byRevision.set(r2.id, {
        projectId: proj.id,
        projectName: proj.name,
        revisionId: r2.id,
        revisionLabel: r2.name ?? `Rev ${String(r2.revision_number).padStart(2, '0')}`,
        revisionStatus: r2.status,
        itemCount: 1,
      });
    }
  }

  return { success: true, usage: Array.from(byRevision.values()) };
}

export async function deleteRecipe(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id, is_default')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Receta no encontrada' };

  if (rec.is_default) {
    // Verificar que hay otra receta para promover.
    const { data: others } = await supabase
      .from('catalog_item_recipes')
      .select('id')
      .eq('composite_item_id', rec.composite_item_id)
      .eq('organization_id', orgId)
      .neq('id', recipeId)
      .limit(1);
    if (!others || others.length === 0) {
      return { error: 'No se puede borrar la única receta del compuesto. Borrá el compuesto entero o creá otra receta primero.' };
    }
    // Promover la primera.
    await supabase
      .from('catalog_item_recipes')
      .update({ is_default: true })
      .eq('id', others[0].id)
      .eq('organization_id', orgId);
  }

  const { error } = await supabase
    .from('catalog_item_recipes')
    .delete()
    .eq('id', recipeId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  return { success: true };
}

export async function transitionRecipeState(recipeId: string, toState: RecipeState) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  // Transición manual: borrador ↔ pendiente. 'listo' lo setea el trigger
  // automático al cargar todos los precios. Si el usuario fuerza 'listo'
  // sin precios, recompute lo va a bajar a 'pendiente' al primer cambio.
  if (toState === 'listo') {
    return { error: "No se puede forzar 'listo': el sistema lo ajusta automáticamente cuando todos los componentes tienen precio." };
  }

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id, state')
    .eq('id', recipeId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!rec) return { error: 'Receta no encontrada' };

  if (toState === 'pendiente') {
    // Requiere al menos un componente.
    const { count } = await supabase
      .from('catalog_item_components')
      .select('id', { count: 'exact', head: true })
      .eq('recipe_id', recipeId);
    if (!count || count === 0) {
      return { error: 'La receta no tiene componentes; agregá al menos uno antes de enviarla.' };
    }
  }

  const { error } = await supabase
    .from('catalog_item_recipes')
    .update({ state: toState })
    .eq('id', recipeId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  // Al pasar a pendiente, el trigger recompute_recipe_state lo va a evaluar
  // (y posiblemente subir a 'listo' si ya hay precios). Le damos una vuelta
  // adicional manual por si acaso.
  if (toState === 'pendiente') {
    await supabase.rpc('recompute_recipe_state', { p_recipe_id: recipeId });
  }

  revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);
  return { success: true };
}

// ── Componentes (catalog_item_components) ──────────────────────────────────

export async function addComponent(
  recipeId: string,
  componentItemId: string,
  quantity: number,
) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  if (!Number.isFinite(quantity) || quantity <= 0) {
    return { error: 'Cantidad debe ser > 0' };
  }

  // display_order = max + 1 dentro de la receta.
  const { data: last } = await supabase
    .from('catalog_item_components')
    .select('display_order')
    .eq('recipe_id', recipeId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data, error } = await supabase
    .from('catalog_item_components')
    .insert({
      organization_id: orgId,
      recipe_id: recipeId,
      component_item_id: componentItemId,
      quantity,
      brand_locked: false,
      supplier_locked: false,
      display_order: (last?.display_order ?? -1) + 1,
    })
    .select('id, recipe_id')
    .single();

  if (error) return { error: error.message };

  // Buscar composite para revalidate path.
  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', data!.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true, componentId: data!.id };
}

type ComponentPatch = {
  quantity?: number;
  brand_locked?: boolean;
  brand_text?: string | null;
  supplier_locked?: boolean;
  supplier_id?: string | null;
  notes?: string | null;
  display_order?: number;
};

export async function updateComponent(componentId: string, patch: ComponentPatch) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  if (patch.quantity != null && (!Number.isFinite(patch.quantity) || patch.quantity <= 0)) {
    return { error: 'Cantidad debe ser > 0' };
  }

  const { data, error } = await supabase
    .from('catalog_item_components')
    .update(patch)
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .select('recipe_id')
    .single();
  if (error) return { error: error.message };

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', data!.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true };
}

export async function removeComponent(componentId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  // Buscar recipe + composite para revalidate.
  const { data: cmp } = await supabase
    .from('catalog_item_components')
    .select('recipe_id')
    .eq('id', componentId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!cmp) return { error: 'Componente no encontrado' };

  const { error } = await supabase
    .from('catalog_item_components')
    .delete()
    .eq('id', componentId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', cmp.recipe_id)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true };
}

export async function reorderComponents(recipeId: string, orderedIds: string[]) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  for (let i = 0; i < orderedIds.length; i++) {
    await supabase
      .from('catalog_item_components')
      .update({ display_order: i })
      .eq('id', orderedIds[i])
      .eq('organization_id', orgId);
  }

  const { data: rec } = await supabase
    .from('catalog_item_recipes')
    .select('composite_item_id')
    .eq('id', recipeId)
    .maybeSingle();
  if (rec) revalidatePath(`${REVALIDATE_ROOT}/${rec.composite_item_id}`);

  return { success: true };
}

// ── Crear ítem simple manual (desde combobox de componentes) ───────────────

/**
 * Crea un catalog_item simple en la familia "Varios" de la categoría dada,
 * o en la familia especificada. Usado por el combobox de componentes cuando
 * el usuario no encuentra el ítem y quiere agregarlo.
 */
export async function createManualSimpleItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const unit_id = (formData.get('unit_id') as string)?.trim() || null;

  let family_id: string | null = (formData.get('family_id') as string)?.trim() || null;

  // Si no se pasó familia, usar la "Varios" de la categoría.
  if (!family_id) {
    const { data: varios } = await supabase
      .from('catalog_families')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .eq('kind', 'varios')
      .maybeSingle();
    family_id = varios?.id ?? null;
  }

  // Resolver subcategory_id.
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    const { data: anySub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = anySub?.id ?? null;
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría' };

  const { data, error } = await supabase
    .from('catalog_items')
    .insert({
      organization_id: orgId,
      category_id,
      subcategory_id,
      family_id,
      designation,
      unit_id,
      cost_type: 'material',
      status: 'sin_precio',
      kind: 'simple',
    })
    .select('id')
    .single();

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE_ROOT);
  return { success: true, itemId: data!.id };
}

/**
 * Actualiza un ítem simple creado manualmente desde el editor de recetas.
 * Vive en una familia kind='varios' (convención: items creados por OT desde
 * el HierarchicalComponentSelector). Permite corregir designación,
 * categoría/familia y unidad sin ir al catálogo principal.
 *
 * Restricciones:
 * - Solo aplica a catalog_items con kind='simple'.
 * - Resuelve subcategory_id automáticamente desde la nueva familia o categoría.
 */
export async function updateManualSimpleItem(formData: FormData) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase, orgId } = auth;

  const id = (formData.get('id') as string)?.trim();
  if (!id) return { error: 'Falta id del ítem' };

  const designation = (formData.get('designation') as string)?.trim();
  if (!designation) return { error: 'La designación es obligatoria' };

  const category_id = (formData.get('category_id') as string)?.trim();
  if (!category_id) return { error: 'La categoría es obligatoria' };

  const family_id_raw = (formData.get('family_id') as string)?.trim();
  const family_id: string | null = family_id_raw || null;
  const unit_id   = (formData.get('unit_id') as string)?.trim() || null;

  const { data: existing } = await supabase
    .from('catalog_items')
    .select('id, kind')
    .eq('id', id)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!existing) return { error: 'Ítem no encontrado' };
  if (existing.kind !== 'simple') {
    return { error: 'Sólo se pueden editar ítems simples desde este editor' };
  }

  // Resolver subcategory_id desde family_id (o desde category_id si no hay familia).
  let subcategory_id: string | null = null;
  if (family_id) {
    const { data: sf } = await supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id')
      .eq('family_id', family_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = sf?.subcategory_id ?? null;
  }
  if (!subcategory_id) {
    const { data: anySub } = await supabase
      .from('catalog_subcategories')
      .select('id')
      .eq('organization_id', orgId)
      .eq('category_id', category_id)
      .limit(1)
      .maybeSingle();
    subcategory_id = anySub?.id ?? null;
  }
  if (!subcategory_id) return { error: 'No se pudo resolver la subcategoría' };

  const { error } = await supabase
    .from('catalog_items')
    .update({
      designation,
      category_id,
      subcategory_id,
      family_id,
      unit_id,
    })
    .eq('id', id)
    .eq('organization_id', orgId);

  if (error) return { error: error.message };
  revalidatePath(REVALIDATE_ROOT);
  return { success: true };
}

// ── Helpers de lectura (RPC compute_recipe_unit_price) ─────────────────────

export async function computeRecipePrice(recipeId: string) {
  const auth = await getAuth();
  if ('error' in auth) return auth;
  const { supabase } = auth;

  const { data, error } = await supabase.rpc('compute_recipe_unit_price', {
    p_recipe_id: recipeId,
  });
  if (error) return { error: error.message };
  // RPC retorna SETOF; data es array.
  const row = Array.isArray(data) ? data[0] : data;
  return { success: true, result: row };
}

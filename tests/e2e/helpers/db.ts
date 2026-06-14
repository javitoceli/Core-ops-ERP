// Helpers de DB para tests E2E. Usan service role key cuando está disponible
// para hacer setup/teardown sin pasar por la UI (creación de compuestos con
// recetas en borrador, cleanup, etc.).
//
// Si SUPABASE_SERVICE_ROLE_KEY no está configurado, las funciones tiran un
// error explícito y el spec que las invoca puede skipearse.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { REVISION_LOCKED_STATUSES, COMPRAS_B_ENABLED_STATUSES } from '@/lib/constants';

const SUPABASE_URL = process.env.NEXT_PUBLIC_SUPABASE_URL ?? '';
const SERVICE_ROLE_KEY = process.env.SUPABASE_SERVICE_ROLE_KEY ?? '';

let cachedClient: SupabaseClient | null = null;

export function hasServiceRole(): boolean {
  return !!(SUPABASE_URL && SERVICE_ROLE_KEY);
}

export function getServiceClient(): SupabaseClient {
  if (!hasServiceRole()) {
    throw new Error(
      'getServiceClient(): falta SUPABASE_SERVICE_ROLE_KEY o NEXT_PUBLIC_SUPABASE_URL en .env.test.local.',
    );
  }
  if (!cachedClient) {
    cachedClient = createClient(SUPABASE_URL, SERVICE_ROLE_KEY, {
      auth: { persistSession: false },
    });
  }
  return cachedClient;
}

// Devuelve la organization_id del usuario de test (la primera asociación).
// Se usa para insertar fixtures con la misma org que verá el user logueado.
export async function getTestUserOrgId(email: string): Promise<string> {
  const sb = getServiceClient();
  const { data: users, error: ue } = await sb.auth.admin.listUsers({ page: 1, perPage: 200 });
  if (ue) throw ue;
  const user = users.users.find((u) => u.email === email);
  if (!user) throw new Error(`Usuario ${email} no encontrado en auth.users.`);

  const { data: mem, error: me } = await sb
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .limit(1)
    .maybeSingle();
  if (me) throw me;
  if (!mem) throw new Error(`Usuario ${email} sin organization_members.`);
  return mem.organization_id as string;
}

// ─────────────────────────────────────────────────────────────────────────────
// Flujo de estados conducido a nivel de datos (service-role).
//
// El rediseño de OT desmontó RevisionFlowControls: el disparador de UI de las
// transiciones post-"Enviar a Gerencia" (aprobar / marcar enviada / aceptar /
// recotizar) se difirió al módulo Gerencia (tren de estados). Hasta que ese UI
// exista, el E2E conduce esas transiciones a nivel de datos, replicando el
// snapshot de composiciones que la action markRevisionSentToClient crea
// (flowActions.takeRecipeSnapshots) para NO debilitar las aserciones de snapshot.
// ─────────────────────────────────────────────────────────────────────────────

// Réplica fiel de flowActions.takeRecipeSnapshots: por cada receta usada por la
// revisión (budget_items.recipe_id), compute_recipe_unit_price → upsert
// idempotente en catalog_recipe_snapshots (onConflict revision_id,recipe_id).
export async function snapshotRevisionCompositions(
  sb: SupabaseClient,
  orgId: string,
  revisionId: string,
): Promise<void> {
  const { data: levels } = await sb.from('budget_levels').select('id').eq('revision_id', revisionId);
  const levelIds = (levels ?? []).map((l) => l.id as string);
  if (levelIds.length === 0) return;
  const { data: typs } = await sb.from('budget_typologies').select('id').in('level_id', levelIds);
  const typIds = (typs ?? []).map((t) => t.id as string);
  if (typIds.length === 0) return;
  const { data: items } = await sb
    .from('budget_items')
    .select('recipe_id')
    .in('typology_id', typIds)
    .not('recipe_id', 'is', null);
  const recipeIds = Array.from(
    new Set((items ?? []).map((i) => i.recipe_id as string).filter(Boolean)),
  );
  for (const recipeId of recipeIds) {
    const { data: pr } = await sb.rpc('compute_recipe_unit_price', { p_recipe_id: recipeId });
    const row = (Array.isArray(pr) ? pr[0] : pr) as
      | { total?: number | string; components_resolved?: unknown }
      | null;
    const components = Array.isArray(row?.components_resolved) ? row!.components_resolved : [];
    const total = Number(row?.total ?? 0);
    await sb.from('catalog_recipe_snapshots').upsert(
      {
        organization_id: orgId,
        revision_id: revisionId,
        recipe_id: recipeId,
        components_json: components,
        total_unit_price: total,
      },
      { onConflict: 'revision_id,recipe_id', ignoreDuplicates: true },
    );
  }
}

// Conduce la revisión a 'enviada_cliente' a nivel de datos (status + snapshots de
// composición), equivalente a markRevisionSentToClient sin el disparador de UI.
export async function driveRevisionToSentViaDb(
  sb: SupabaseClient,
  orgId: string,
  revisionId: string,
): Promise<void> {
  await snapshotRevisionCompositions(sb, orgId, revisionId);
  await sb
    .from('budget_revisions')
    .update({ status: 'enviada_cliente', emitted_at: new Date().toISOString() })
    .eq('id', revisionId);
}

// Conduce la revisión a 'aceptada_cliente' (habilita Compras B).
export async function driveRevisionToAcceptedViaDb(
  sb: SupabaseClient,
  orgId: string,
  revisionId: string,
): Promise<void> {
  await driveRevisionToSentViaDb(sb, orgId, revisionId);
  await sb
    .from('budget_revisions')
    .update({ status: 'aceptada_cliente', closed_at: new Date().toISOString() })
    .eq('id', revisionId);
}

// ─────────────────────────────────────────────────────────────────────────────
// Fixture: crear un compuesto con N recetas todas en borrador.
// Devuelve el catalog_item.id para que el test lo use en el combobox y lo
// limpie al final via deleteCompositeCascade().
// ─────────────────────────────────────────────────────────────────────────────

export async function createDraftOnlyComposite(opts: {
  orgId: string;
  designation: string;
  /** category_id obligatorio (FK NOT NULL en catalog_items). */
  categoryId: string;
  /** family_id opcional. */
  familyId?: string | null;
  /** unit_id opcional. */
  unitId?: string | null;
  /** Cuántas recetas crear, todas en borrador. Mínimo 1. */
  recipeCount?: number;
}): Promise<{ compositeId: string; recipeIds: string[] }> {
  const sb = getServiceClient();
  const count = Math.max(1, opts.recipeCount ?? 1);

  // catalog_items.subcategory_id es NOT NULL. Resolver la primera subcat
  // de la category igual que hace createCompositeItem en actions.ts.
  const { data: anySub } = await sb
    .from('catalog_subcategories')
    .select('id')
    .eq('organization_id', opts.orgId)
    .eq('category_id', opts.categoryId)
    .limit(1)
    .maybeSingle();
  const subcategoryId = (anySub?.id as string) ?? null;
  if (!subcategoryId) {
    throw new Error(
      `createDraftOnlyComposite: la categoría ${opts.categoryId} no tiene subcategorías. ` +
      'Crear al menos una para que el fixture pueda insertar.',
    );
  }

  // 1) Insert catalog_item kind=composite. Trigger auto_default_first_recipe
  //    crea la primera receta default automáticamente.
  const { data: ci, error: ce } = await sb
    .from('catalog_items')
    .insert({
      organization_id: opts.orgId,
      designation: opts.designation,
      category_id: opts.categoryId,
      subcategory_id: subcategoryId,
      family_id: opts.familyId ?? null,
      unit_id: opts.unitId ?? null,
      cost_type: 'material',
      status: 'sin_precio',
      kind: 'composite',
    })
    .select('id')
    .single();
  if (ce || !ci) throw ce ?? new Error('No se pudo crear catalog_item');

  // 2) Recoger la receta default que el trigger creó.
  const { data: existing } = await sb
    .from('catalog_item_recipes')
    .select('id')
    .eq('composite_item_id', ci.id);
  const recipeIds = (existing ?? []).map((r) => r.id as string);

  // 3) Crear las extras si hace falta. Todas en borrador.
  for (let i = recipeIds.length; i < count; i++) {
    const { data: nr } = await sb
      .from('catalog_item_recipes')
      .insert({
        organization_id: opts.orgId,
        composite_item_id: ci.id,
        name: `Borrador ${i + 1}`,
        state: 'borrador',
      })
      .select('id')
      .single();
    if (nr?.id) recipeIds.push(nr.id as string);
  }

  // 4) Forzar todas a borrador (por si alguna quedó en otro estado por trigger).
  await sb
    .from('catalog_item_recipes')
    .update({ state: 'borrador' })
    .eq('composite_item_id', ci.id);

  return { compositeId: ci.id, recipeIds };
}

// Borra un compuesto y todo lo que cuelga (recetas + componentes). FK ON DELETE
// CASCADE ya cubre la cadena, así que basta con borrar el catalog_item.
export async function deleteCompositeCascade(compositeId: string): Promise<void> {
  const sb = getServiceClient();
  // Defensa: limpiar referencias en budget_items por si quedaron (no debería).
  await sb.from('budget_items').update({ recipe_id: null }).eq('catalog_item_id', compositeId);
  await sb.from('catalog_items').delete().eq('id', compositeId);
}

// Devuelve la primera categoría activa de la org (para poder crear compuestos
// sin hardcodear UUIDs).
export async function getAnyActiveCategoryId(orgId: string): Promise<string | null> {
  const sb = getServiceClient();
  const { data } = await sb
    .from('catalog_categories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('active', true)
    .order('display_order', { ascending: true })
    .limit(1)
    .maybeSingle();
  return (data?.id as string) ?? null;
}

// Busca una revisión "editable" (no enviada/aceptada/etc.) que tenga al
// menos un budget_item composite con recipe_id pinneado. Devuelve URL relativa
// lista para `page.goto`. Si no encuentra, devuelve null.
export async function findRevisionWithComposite(orgId: string): Promise<{
  url: string;
  projectId: string;
  revisionId: string;
  itemDesignation: string;
} | null> {
  const sb = getServiceClient();
  // budget_items composite con recipe_id ya pinneado.
  const { data: items } = await sb
    .from('budget_items')
    .select(
      'id, free_description, recipe_id, catalog_item_id, typology_id, ' +
      'budget_typologies(id, level_id, budget_levels(id, revision_id, ' +
      'budget_revisions(id, status, project_id, projects(id, name))))',
    )
    .not('recipe_id', 'is', null)
    .limit(50);

  if (!items || items.length === 0) return null;

  type ItemRow = {
    id: string;
    free_description: string | null;
    recipe_id: string | null;
    catalog_item_id: string | null;
    typology_id: string | null;
    budget_typologies?: unknown;
  };

  for (const raw of items as unknown as ItemRow[]) {
    // Navegar la cadena anidada con safe casts.
    const typ = pickFirst(raw.budget_typologies) as
      | { level_id?: string; budget_levels?: unknown }
      | undefined;
    const lvl = pickFirst(typ?.budget_levels) as
      | { revision_id?: string; budget_revisions?: unknown }
      | undefined;
    const rev = pickFirst(lvl?.budget_revisions) as
      | {
          id?: string;
          status?: string;
          project_id?: string;
          projects?: unknown;
        }
      | undefined;
    const proj = pickFirst(rev?.projects) as { id?: string; name?: string } | undefined;

    if (!rev?.id || !rev?.project_id) continue;
    // Excluir revisiones bloqueadas. La constante REVISION_LOCKED_STATUSES
    // es la fuente de verdad (mig 015 + legacy). Antes había una lista
    // hardcodeada con 'expirada' que no existe en el enum.
    if (rev.status && (REVISION_LOCKED_STATUSES as readonly string[]).includes(rev.status)) continue;
    // Verificar que el catalog_item efectivamente sea composite.
    if (!raw.catalog_item_id) continue;
    const { data: ci } = await sb
      .from('catalog_items')
      .select('kind, designation')
      .eq('id', raw.catalog_item_id)
      .maybeSingle();
    if (ci?.kind !== 'composite') continue;

    return {
      url: `/dashboard/oficina-tecnica/${rev.project_id}/revisiones/${rev.id}`,
      projectId: rev.project_id,
      revisionId: rev.id,
      itemDesignation: raw.free_description ?? (ci?.designation as string) ?? '',
    };
  }

  return null;
}

function pickFirst<T>(v: T | T[] | null | undefined): T | undefined {
  if (Array.isArray(v)) return v[0];
  return v ?? undefined;
}

// Crea un budget_item composite EN una revisión editable y devuelve el
// contexto + un cleanup. Robustece los tests que necesitan "un composite
// pinneado en una revisión" sin depender de que el usuario haya cargado
// uno manualmente desde la UI.
//
// Estrategia:
//   1. Encontrar una receta no-borrador (cualquier composite usable).
//   2. Encontrar una revisión editable (status no en REVISION_LOCKED_STATUSES).
//   3. Encontrar una tipología en esa revisión.
//   4. Insertar budget_item con catalog_item_id + recipe_id + subcategory_id.
//   5. Retornar context + cleanup que borra solo el budget_item creado.
export async function ensureBudgetItemCompositeInRevision(orgId: string): Promise<{
  budgetItemId: string;
  projectId: string;
  revisionId: string;
  url: string;
  designation: string;
  cleanup: () => Promise<void>;
} | null> {
  const sb = getServiceClient();

  // 1. Receta no-borrador.
  const { data: recipes } = await sb
    .from('catalog_item_recipes')
    .select('id, composite_item_id, state')
    .eq('organization_id', orgId)
    .in('state', ['pendiente', 'listo'])
    .limit(1);
  const recipe = (recipes ?? [])[0] as
    | { id: string; composite_item_id: string }
    | undefined;
  if (!recipe) return null;

  // 2. Composite metadata para el budget_item.
  const { data: ci } = await sb
    .from('catalog_items')
    .select('id, designation, subcategory_id, category_id, unit_id')
    .eq('id', recipe.composite_item_id)
    .maybeSingle();
  if (!ci) return null;

  let unitSymbol = 'uni';
  if (ci.unit_id) {
    const { data: u } = await sb
      .from('catalog_units')
      .select('symbol')
      .eq('id', ci.unit_id)
      .maybeSingle();
    if (u?.symbol) unitSymbol = u.symbol as string;
  }

  // 3. Precio resuelto de la receta (para que budget_items.unit_price quede
  //    coherente con la composición).
  const { data: pr } = await sb.rpc('compute_recipe_unit_price', { p_recipe_id: recipe.id });
  const prRow = (Array.isArray(pr) ? pr[0] : pr) as { total?: number | string } | null;
  const unitPrice = Number(prRow?.total ?? 0);

  // 4. Revisión editable que tenga una compute_section para la CATEGORÍA del
  //    composite. Esto es clave: el cómputo agrupa items por
  //    `budget_items.subcategory_key`, que post ADR-016 vale el
  //    `catalog_category_id` de la sección. Si la revisión no tiene sección
  //    para la categoría del composite, el item no se renderiza.
  const lockedList = `(${REVISION_LOCKED_STATUSES.join(',')})`;
  const { data: revs } = await sb
    .from('budget_revisions')
    .select('id, project_id, status')
    .eq('organization_id', orgId)
    .not('status', 'in', lockedList)
    .order('created_at', { ascending: false })
    .limit(20);
  if (!revs || revs.length === 0) return null;

  let chosen: { id: string; project_id: string } | null = null;
  for (const r of revs as Array<{ id: string; project_id: string }>) {
    const { data: sect } = await sb
      .from('budget_revision_compute_sections')
      .select('id')
      .eq('revision_id', r.id)
      .eq('catalog_category_id', ci.category_id)
      .limit(1)
      .maybeSingle();
    if (sect) { chosen = r; break; }
  }
  if (!chosen) return null;

  const { data: lvl } = await sb
    .from('budget_levels')
    .select('id')
    .eq('revision_id', chosen.id)
    .limit(1)
    .maybeSingle();
  if (!lvl) return null;

  const { data: typ } = await sb
    .from('budget_typologies')
    .select('id')
    .eq('level_id', lvl.id)
    .limit(1)
    .maybeSingle();
  if (!typ) return null;

  // 5. Insert budget_item.
  //    - subcategory_id satisface el constraint budget_items_subcat_classification.
  //    - subcategory_key = category_id del composite: es la KEY por la que
  //      el cómputo agrupa items a su sección (ADR-016).
  //    - free_description ÚNICO y marcado [E2E …]: el mismo composite puede estar
  //      pinneado en varias filas de la revisión (misma designación de catálogo),
  //      así que un free_description único permite scopear la fila del fixture sin
  //      ambigüedad (la fila muestra free_description) y cumple §17 (auto-limpieza).
  const uniqueDesc = `${ci.designation} [E2E recipe ${Date.now()}-${Math.random().toString(36).slice(2, 6)}]`;
  const { data: bi, error } = await sb
    .from('budget_items')
    .insert({
      organization_id: orgId,
      typology_id: typ.id,
      subcategory_id: ci.subcategory_id,
      subcategory_key: ci.category_id,
      catalog_item_id: ci.id,
      recipe_id: recipe.id,
      free_description: uniqueDesc,
      unit_symbol: unitSymbol,
      quantity_base: 1,
      unit_price: unitPrice,
      display_order: 9999,
    })
    .select('id')
    .single();
  if (error || !bi) {
    throw error ?? new Error('No se pudo insertar budget_item de fixture');
  }

  return {
    budgetItemId: bi.id as string,
    projectId: chosen.project_id as string,
    revisionId: chosen.id as string,
    url: `/dashboard/oficina-tecnica/${chosen.project_id}/revisiones/${chosen.id}`,
    designation: uniqueDesc,
    cleanup: async () => {
      await sb.from('budget_items').delete().eq('id', bi.id);
    },
  };
}

// Crea un budget_item composite + asegura que el compuesto tenga >= 2
// recetas no-borrador (necesario para Test 3 — selector con >1 opción).
// Si solo hay 1 receta, crea una segunda en pendiente. Devuelve cleanup
// que borra el budget_item y la receta extra creada (preserva las que
// ya existían).
export async function ensureBudgetItemCompositeWithMultipleRecipes(
  orgId: string,
): Promise<(Awaited<ReturnType<typeof ensureBudgetItemCompositeInRevision>> & {
  extraRecipeId: string | null;
}) | null> {
  const base = await ensureBudgetItemCompositeInRevision(orgId);
  if (!base) return null;

  const sb = getServiceClient();
  // ¿Cuántas recetas no-borrador tiene el composite del base?
  const { data: bi } = await sb
    .from('budget_items')
    .select('catalog_item_id')
    .eq('id', base.budgetItemId)
    .maybeSingle();
  const compositeId = bi?.catalog_item_id as string | undefined;
  if (!compositeId) return null;

  const { data: existing } = await sb
    .from('catalog_item_recipes')
    .select('id, state, name')
    .eq('composite_item_id', compositeId)
    .in('state', ['pendiente', 'listo']);

  let extraRecipeId: string | null = null;
  if ((existing?.length ?? 0) < 2) {
    const { data: newRec, error } = await sb
      .from('catalog_item_recipes')
      .insert({
        organization_id: orgId,
        composite_item_id: compositeId,
        name: `E2E extra ${Date.now()}`,
        state: 'pendiente',
      })
      .select('id')
      .single();
    if (error || !newRec) throw error ?? new Error('No se pudo crear receta extra');
    extraRecipeId = newRec.id as string;
  }

  const originalCleanup = base.cleanup;
  return {
    ...base,
    extraRecipeId,
    cleanup: async () => {
      await originalCleanup();
      if (extraRecipeId) {
        await sb.from('catalog_item_recipes').delete().eq('id', extraRecipeId);
      }
    },
  };
}

// Busca un compuesto que tenga al menos una receta no-borrador y al menos un
// componente cuyo precio esté resuelto (compute_recipe_unit_price devuelve
// components_resolved con unit_price_ars != null). Necesario para el test
// de "subtotal escala con cantidad": queremos un componente con precio
// numérico estable.
export async function findCompositeWithPricedComponent(orgId: string): Promise<{
  compositeId: string;
  recipeId: string;
} | null> {
  const sb = getServiceClient();
  const { data: recipes } = await sb
    .from('catalog_item_recipes')
    .select('id, composite_item_id, state')
    .eq('organization_id', orgId)
    .in('state', ['pendiente', 'listo'])
    .limit(50);
  if (!recipes || recipes.length === 0) return null;

  for (const r of recipes as Array<{ id: string; composite_item_id: string }>) {
    const { data: pr } = await sb.rpc('compute_recipe_unit_price', { p_recipe_id: r.id });
    const row = (Array.isArray(pr) ? pr[0] : pr) as
      | { components_resolved?: unknown }
      | null
      | undefined;
    const comps = (row?.components_resolved ?? []) as Array<{
      unit_price_ars?: number | null;
      missing?: boolean;
    }>;
    const hasPriced = comps.some(
      (c) => !c.missing && c.unit_price_ars != null && Number(c.unit_price_ars) > 0,
    );
    if (hasPriced) {
      return { compositeId: r.composite_item_id, recipeId: r.id };
    }
  }
  return null;
}

// Devuelve un (categoryId, familyId, familyName) que pertenece a alguna
// compute_section de la revisión y la familia tiene un mapping de subcategoría
// en esa categoría. Garantiza que al elegir esa familia en el dropdown de
// carga, el combobox de ítems se desbloquee.
export async function pickCategoryAndFamilyForRevision(opts: {
  orgId: string;
  revisionId: string;
}): Promise<{ categoryId: string; familyId: string; familyName: string } | null> {
  const sb = getServiceClient();

  // 1) Categorías cubiertas por compute_sections de la revisión.
  const { data: sects } = await sb
    .from('budget_revision_compute_sections')
    .select('catalog_category_id')
    .eq('revision_id', opts.revisionId);
  const catIds = Array.from(
    new Set(((sects ?? []) as { catalog_category_id: string }[]).map((s) => s.catalog_category_id)),
  );
  if (catIds.length === 0) return null;

  // 2) Subcategorías de esas categorías.
  const { data: subs } = await sb
    .from('catalog_subcategories')
    .select('id, category_id')
    .eq('organization_id', opts.orgId)
    .in('category_id', catIds);
  if (!subs || subs.length === 0) return null;
  const subIds = subs.map((s) => s.id as string);

  // 3) Familias mapeadas a esas subcategorías (junction).
  const { data: junction } = await sb
    .from('catalog_subcategory_families')
    .select('subcategory_id, family_id')
    .eq('organization_id', opts.orgId)
    .in('subcategory_id', subIds);
  if (!junction || junction.length === 0) return null;

  const subToCat = new Map(subs.map((s) => [s.id as string, s.category_id as string]));
  for (const j of junction as { subcategory_id: string; family_id: string }[]) {
    const catId = subToCat.get(j.subcategory_id);
    if (!catId) continue;
    const { data: fam } = await sb
      .from('catalog_families')
      .select('id, name')
      .eq('id', j.family_id)
      .eq('organization_id', opts.orgId)
      .eq('active', true)
      .maybeSingle();
    if (fam?.id) {
      return {
        categoryId: catId,
        familyId: fam.id as string,
        familyName: fam.name as string,
      };
    }
  }
  return null;
}

// ─────────────────────────────────────────────────────────────────────────────
// Compras B / Gerencia — fixtures (Tanda E2E modernizada).
// ─────────────────────────────────────────────────────────────────────────────

// Busca una revisión habilitada para Compras B (status aceptada_cliente/aceptado)
// en un proyecto ACTIVO. Devuelve datos para navegar la UI. null si no hay.
export async function findComprasBReadyRevision(orgId: string): Promise<{
  projectId: string;
  projectName: string;
  revisionId: string;
  operatingArea: string;
  status: string;
} | null> {
  const sb = getServiceClient();
  const { data: revs } = await sb
    .from('budget_revisions')
    .select('id, project_id, status, projects(id, name, status, operating_area)')
    .eq('organization_id', orgId)
    .in('status', COMPRAS_B_ENABLED_STATUSES as unknown as string[])
    .order('created_at', { ascending: false })
    .limit(50);

  type ProjLite = { id?: string; name?: string; status?: string; operating_area?: string };
  type RevLite = { id: string; project_id: string; status: string; projects?: unknown };

  for (const raw of (revs ?? []) as unknown as RevLite[]) {
    const p = pickFirst(raw.projects) as ProjLite | undefined;
    if (!p || p.status !== 'activo') continue;
    // Debe ser la ÚLTIMA revisión del proyecto: Compras B la lista igual, y
    // Gerencia (área Compras B) sólo muestra el caso de la última revisión.
    const { data: latest } = await sb
      .from('budget_revisions')
      .select('id')
      .eq('project_id', raw.project_id)
      .order('revision_number', { ascending: false })
      .limit(1)
      .maybeSingle();
    if (latest?.id !== raw.id) continue;
    return {
      projectId: raw.project_id,
      projectName: p.name ?? '',
      revisionId: raw.id,
      operatingArea: p.operating_area ?? '',
      status: raw.status,
    };
  }
  return null;
}

// Asegura un purchase_case para una revisión. Si YA existe uno (dato real), lo
// devuelve sin cleanup destructivo (created=false). Si lo crea el fixture, el
// cleanup lo borra. Permite fijar el status inicial (ej. 'strategy_review' para
// probar el flujo de Gerencia).
export async function ensurePurchaseCaseFixture(opts: {
  orgId: string;
  projectId: string;
  revisionId: string;
  status?: string;
}): Promise<{ caseId: string; created: boolean; cleanup: () => Promise<void> }> {
  const sb = getServiceClient();
  const { data: existing } = await sb
    .from('purchase_cases')
    .select('id')
    .eq('revision_id', opts.revisionId)
    .maybeSingle();
  if (existing) {
    return { caseId: existing.id as string, created: false, cleanup: async () => {} };
  }

  const { data: mem } = await sb
    .from('organization_members')
    .select('user_id')
    .eq('organization_id', opts.orgId)
    .limit(1)
    .maybeSingle();

  const { data: created, error } = await sb
    .from('purchase_cases')
    .insert({
      organization_id: opts.orgId,
      project_id: opts.projectId,
      revision_id: opts.revisionId,
      status: opts.status ?? 'pending_pricing',
      created_by: (mem?.user_id as string) ?? null,
    })
    .select('id')
    .single();
  if (error || !created) throw error ?? new Error('No se pudo crear purchase_case fixture');
  const caseId = created.id as string;
  return {
    caseId,
    created: true,
    cleanup: async () => {
      // Borrar dependencias creadas por el flujo antes del caso (FK).
      await sb.from('purchase_quote_options').delete().eq('case_id', caseId);
      await sb.from('purchase_item_selections').delete().eq('case_id', caseId);
      await sb.from('purchase_cases').delete().eq('id', caseId);
    },
  };
}

// Devuelve el primer budget_item MATERIAL (no labor) de una revisión, para
// asertar que la grilla de Compras B lista ítems. null si no hay.
export async function findMaterialItemInRevision(opts: {
  orgId: string;
  revisionId: string;
}): Promise<{ budgetItemId: string; designation: string } | null> {
  const sb = getServiceClient();
  const { data: levels } = await sb
    .from('budget_levels')
    .select('id')
    .eq('revision_id', opts.revisionId);
  const levelIds = (levels ?? []).map((l) => l.id as string);
  if (levelIds.length === 0) return null;
  const { data: typs } = await sb
    .from('budget_typologies')
    .select('id')
    .in('level_id', levelIds);
  const typIds = (typs ?? []).map((t) => t.id as string);
  if (typIds.length === 0) return null;
  const { data: items } = await sb
    .from('budget_items')
    .select('id, free_description')
    .eq('organization_id', opts.orgId)
    .in('typology_id', typIds)
    .limit(1);
  const it = (items ?? [])[0] as { id: string; free_description: string | null } | undefined;
  if (!it) return null;
  return { budgetItemId: it.id, designation: it.free_description ?? '' };
}

// ─────────────────────────────────────────────────────────────────────────────
// Compras B — flujo completo (precondición vía acciones reales).
//
// Cubre el hueco real: la suite de Compras B/Gerencia SKIPEABA porque la base de
// prueba no tenía una revisión `aceptada_cliente` en un proyecto activo (lo único
// que habilita Compras B). Este fixture arma un grafo de proyecto DESECHABLE
// (proyecto activo + revisión borrador + nivel + tipología + sección material +
// un ítem material con precio) para que el spec lo conduzca por el flujo REAL de
// OT vía UI (Enviar a Gerencia → Aprobar → Marcar enviada → Aceptada por cliente),
// que es lo que lleva la revisión a `aceptada_cliente`.
//
// Importante (§11): este helper NO setea estados de revisión ni snapshots
// comerciales a mano. Sólo crea el ANDAMIAJE estructural (igual que los demás
// fixtures service-role: catalog_items, budget_items, etc.). Las transiciones de
// estado y el snapshot comercial los genera el flujo real (server actions) que el
// spec dispara por UI.
//
// Limpieza (§17): el proyecto y el ítem se marcan con '[E2E CB]' (projects.name /
// catalog_items.designation / budget_items.free_description). El cleanup borra el
// caso primero (FK purchase_cases→budget_revisions es RESTRICT) y luego el proyecto
// (CASCADE → revisión, niveles, tipologías, items, secciones, snapshots, eventos,
// price_review_requests) y el catalog_item (CASCADE → supplier_prices). La red de
// seguridad de scripts/clean-e2e-data.mjs barre projects.name LIKE '[E2E%'.
export async function createComprasBFlowFixture(orgId: string): Promise<{
  projectId: string;
  projectName: string;
  revisionId: string;
  revisionUrl: string;
  operatingArea: string;
  designation: string;
  cleanup: () => Promise<void>;
} | null> {
  const sb = getServiceClient();
  const stamp = `${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;

  // Categoría + subcategoría + unidad activas (misma resolución que resolveCtx).
  const { data: cat } = await sb
    .from('catalog_categories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('active', true)
    .order('display_order', { ascending: true })
    .limit(1)
    .maybeSingle();
  if (!cat) return null;
  const { data: sub } = await sb
    .from('catalog_subcategories')
    .select('id')
    .eq('organization_id', orgId)
    .eq('category_id', cat.id)
    .limit(1)
    .maybeSingle();
  if (!sub) return null;
  const { data: unit } = await sb
    .from('catalog_units')
    .select('id, symbol')
    .eq('organization_id', orgId)
    .limit(1)
    .maybeSingle();
  const unitId = (unit?.id as string) ?? null;
  const unitSymbol = (unit?.symbol as string) ?? 'uni';

  // Estado mutable para rollback en caso de fallo parcial.
  let projectId: string | null = null;
  let revisionId: string | null = null;
  let catalogItemId: string | null = null;

  const cleanup = async () => {
    // Orden FK-seguro. El caso referencia la revisión con RESTRICT: se borra
    // primero. Luego el proyecto cascadea revisión/niveles/tipologías/items/
    // secciones/snapshots/eventos. Por último el catalog_item (cascade precios).
    if (revisionId) await sb.from('purchase_cases').delete().eq('revision_id', revisionId);
    if (projectId) await sb.from('projects').delete().eq('id', projectId);
    if (catalogItemId) await sb.from('catalog_items').delete().eq('id', catalogItemId);
  };

  try {
    // Ítem simple material [E2E CB] con precio oficial → unit_price real al item.
    const { data: ci, error: ciErr } = await sb
      .from('catalog_items')
      .insert({
        organization_id: orgId, category_id: cat.id, subcategory_id: sub.id,
        designation: `[E2E CB] material ${stamp}`, unit_id: unitId,
        cost_type: 'material', status: 'sin_precio', kind: 'simple',
      })
      .select('id')
      .single();
    if (ciErr || !ci) throw ciErr ?? new Error('No se pudo crear catalog_item');
    catalogItemId = ci.id as string;
    await sb.from('supplier_prices').insert({
      organization_id: orgId, catalog_item_id: catalogItemId, unit_price: 1500,
      discount_pct: 0, currency: 'ARS', price_date: new Date().toISOString().slice(0, 10),
      source: 'oficial', active: true,
    });

    // Proyecto activo (status default 'activo', operating_area default privada).
    const projectName = `[E2E CB] Obra ${stamp}`;
    const { data: proj, error: pErr } = await sb
      .from('projects')
      .insert({ organization_id: orgId, name: projectName })
      .select('id, operating_area')
      .single();
    if (pErr || !proj) throw pErr ?? new Error('No se pudo crear project');
    projectId = proj.id as string;
    const operatingArea = (proj.operating_area as string) ?? 'oficina_tecnica_privada';

    // Revisión borrador (única → será la última del proyecto).
    const { data: rev, error: rErr } = await sb
      .from('budget_revisions')
      .insert({
        organization_id: orgId, project_id: projectId, revision_number: 0,
        name: 'Rev E2E Compras B',
      })
      .select('id')
      .single();
    if (rErr || !rev) throw rErr ?? new Error('No se pudo crear budget_revision');
    revisionId = rev.id as string;

    // Nivel + tipología.
    const { data: lvl, error: lErr } = await sb
      .from('budget_levels')
      .insert({ organization_id: orgId, revision_id: revisionId, name: 'Nivel 1' })
      .select('id')
      .single();
    if (lErr || !lvl) throw lErr ?? new Error('No se pudo crear budget_level');
    const { data: typ, error: tErr } = await sb
      .from('budget_typologies')
      .insert({ organization_id: orgId, level_id: lvl.id, name: 'Tipología 1' })
      .select('id')
      .single();
    if (tErr || !typ) throw tErr ?? new Error('No se pudo crear budget_typology');

    // Sección de cómputo material para la categoría del ítem (ADR-016: la KEY de
    // agrupación es el catalog_category_id de la sección).
    const { error: secErr } = await sb
      .from('budget_revision_compute_sections')
      .insert({
        organization_id: orgId, revision_id: revisionId,
        catalog_category_id: cat.id, cost_type: 'material',
      });
    if (secErr) throw secErr;

    // budget_item material (subcategory_key = category_id → agrupa a la sección).
    const designation = `[E2E CB] item ${stamp}`;
    const { error: biErr } = await sb.from('budget_items').insert({
      organization_id: orgId, typology_id: typ.id, subcategory_id: sub.id,
      subcategory_key: cat.id, catalog_item_id: catalogItemId,
      free_description: designation, unit_symbol: unitSymbol,
      quantity_base: 1, unit_price: 1500, display_order: 0,
    });
    if (biErr) throw biErr;

    return {
      projectId, projectName, revisionId,
      revisionUrl: `/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`,
      operatingArea, designation, cleanup,
    };
  } catch (e) {
    // Rollback de lo creado antes de propagar (no dejar grafo parcial).
    await cleanup().catch(() => {});
    throw e;
  }
}

// Estado actual de una revisión (para gatear/poll del flujo real desde el spec).
export async function getRevisionStatus(revisionId: string): Promise<string | null> {
  const sb = getServiceClient();
  const { data } = await sb
    .from('budget_revisions')
    .select('status')
    .eq('id', revisionId)
    .maybeSingle();
  return (data?.status as string) ?? null;
}

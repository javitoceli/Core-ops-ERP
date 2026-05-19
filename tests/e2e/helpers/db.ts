// Helpers de DB para tests E2E. Usan service role key cuando está disponible
// para hacer setup/teardown sin pasar por la UI (creación de compuestos con
// recetas en borrador, cleanup, etc.).
//
// Si SUPABASE_SERVICE_ROLE_KEY no está configurado, las funciones tiran un
// error explícito y el spec que las invoca puede skipearse.

import { createClient, type SupabaseClient } from '@supabase/supabase-js';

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
    // Excluir revisiones bloqueadas (status que no permite editar).
    const lockedStatuses = ['enviada_cliente', 'aceptada_cliente', 'rechazada_cliente', 'expirada'];
    if (rev.status && lockedStatuses.includes(rev.status)) continue;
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

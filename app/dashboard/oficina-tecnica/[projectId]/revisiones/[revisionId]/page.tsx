import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import type { RevisionStatus } from '@/types';
import { type ComputeSection, defaultComputeSections } from '@/lib/constants';
import { perfStart } from '@/lib/perf';
import RevisionWorkspace from './RevisionWorkspace';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';

// ── Tipos locales (shape esperada de Supabase) ────────────────────────────────

type TypologyRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
};

type LevelRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
  budget_typologies: TypologyRow[];
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function RevisionComputePage({
  params,
}: {
  params: Promise<{ projectId: string; revisionId: string }>;
}) {
  const { projectId, revisionId } = await params;
  const t = perfStart(`revision:${revisionId.slice(0, 8)}`);
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  // Fold de revision + project + 7 queries de soporte en un único Promise.all
  // (antes eran 3 round-trips secuenciales). Ninguna depende de la otra:
  // todas conocen revisionId, projectId, orgId. El check de pertenencia se
  // hace tras await.
  const [
    { data: revision },
    { data: project },
    { data: levelsRaw },
    { data: revisionSectionsRaw },
    { data: categoriesRaw },
    { data: familiesRaw },
    { data: catalogItemsRaw },
    { data: unitsRaw },
    { data: bestPricesRaw },
    { data: subFamiliesRaw },
    { data: subcatsRaw },
  ] = await Promise.all([
    supabase
      .from('budget_revisions')
      .select('id, revision_number, name, status, project_id, load_template_id, replaces_revision_id, replacement_reason')
      .eq('id', revisionId)
      .eq('organization_id', orgId)
      .maybeSingle(),
    supabase
      .from('projects')
      .select('id, name, client')
      .eq('id', projectId)
      .eq('organization_id', orgId)
      .maybeSingle(),
    supabase
      .from('budget_levels')
      .select('id, name, description, multiplier, display_order, budget_typologies(id, name, description, multiplier, display_order)')
      .eq('revision_id', revisionId)
      .order('display_order', { ascending: true }),
    // Secciones de cómputo propias de la revisión (ADR-016).
    // Las tarjetas se renderizan SIEMPRE desde acá, no desde la plantilla viva.
    supabase
      .from('budget_revision_compute_sections')
      .select('id, catalog_category_id, cost_type, display_order, varios_pct, catalog_categories(id, name)')
      .eq('revision_id', revisionId)
      .order('display_order', { ascending: true }),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('display_order', { ascending: true }),
    supabase
      .from('catalog_families')
      .select('id, code, name, kind, category_id')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('code', { ascending: true }),
    supabase
      .from('catalog_items')
      .select('id, designation, family_id, unit_id, category_id')
      .eq('organization_id', orgId)
      .order('designation', { ascending: true }),
    supabase
      .from('catalog_units')
      .select('id, symbol')
      .eq('organization_id', orgId),
    supabase
      .from('supplier_prices')
      .select('id, catalog_item_id, net_price, brand, currency, usd_rate, price_date')
      .eq('organization_id', orgId)
      .eq('is_min_price', true)
      .eq('active', true),
    // Junction familia↔subcategoría — necesaria para listar familias por categoría
    // sin depender de la presencia de ítems (regresión: familias sin ítems no aparecían).
    supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id, family_id')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_subcategories')
      .select('id, category_id')
      .eq('organization_id', orgId),
  ]);
  t.lap('parallel-queries(9)');

  if (!revision || revision.project_id !== projectId) notFound();
  if (!project) notFound();

  // Resolver número de revisión origen si esta es de reemplazo (banner).
  // Sigue siendo sequential porque depende de revision.replaces_revision_id;
  // pero solo dispara cuando hay reemplazo, así que es un costo eventual.
  let replacesRevisionNumber: number | null = null;
  if (revision.replaces_revision_id) {
    const { data: parent } = await supabase
      .from('budget_revisions')
      .select('revision_number')
      .eq('id', revision.replaces_revision_id)
      .maybeSingle();
    replacesRevisionNumber = parent?.revision_number ?? null;
  }

  const levels = (levelsRaw as LevelRow[] | null) ?? [];
  levels.forEach((lvl) => {
    lvl.budget_typologies?.sort((a, b) => a.display_order - b.display_order);
  });

  // Items manuales para todas las tipologías de la revisión
  const typologyIds = levels.flatMap((l) => l.budget_typologies.map((t) => t.id));
  let items: ManualItemRow[] = [];
  if (typologyIds.length > 0) {
    const { data: itemsRaw } = await supabase
      .from('budget_items')
      .select(
        'id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order, catalog_item_id'
      )
      .in('typology_id', typologyIds)
      .order('display_order', { ascending: true });
    items = (itemsRaw as ManualItemRow[] | null) ?? [];
  }
  t.lap(`budget_items(${items.length})`);

  // ── Build ComputeSections ────────────────────────────────────────────────────
  // Reglas (ADR-016):
  //  · Cada revisión tiene SUS PROPIAS secciones en budget_revision_compute_sections.
  //  · Si hay filas → render desde ahí (no desde load_template_subcategories).
  //  · Si no hay filas y los items tienen subcategory_key legacy → fallback hardcodeado.
  //  · Si no hay filas y no hay items legacy → estado vacío.
  //  · La plantilla queda como metadata histórica en revision.load_template_id.

  type RawRevSection = {
    id: string;
    catalog_category_id: string;
    cost_type: string;
    display_order: number;
    varios_pct: number | null;
    catalog_categories: { id: string; name: string } | { id: string; name: string }[] | null;
  };
  const revSections = (revisionSectionsRaw ?? []) as unknown as RawRevSection[];

  const LEGACY_KEYS = new Set([
    'canalizacion', 'cables', 'modulos', 'cajas_paso',
    'artefactos', 'tableros', 'pat', 'mano_de_obra',
  ]);
  const hasLegacyItems = items.some(
    (i) => i.subcategory_key && LEGACY_KEYS.has(i.subcategory_key),
  );

  let computeSections: ComputeSection[];
  let sectionsOrigin: 'owned' | 'legacy_fallback' | 'empty';

  if (revSections.length > 0) {
    computeSections = revSections.map((s) => {
      const cat = Array.isArray(s.catalog_categories)
        ? s.catalog_categories[0]
        : s.catalog_categories;
      return {
        key:               s.catalog_category_id,
        label:             cat?.name ?? s.catalog_category_id,
        costType:          s.cost_type as ComputeSection['costType'],
        catalogCategoryId: s.catalog_category_id,
        sectionId:         s.id,
        variosPct:         Number(s.varios_pct ?? 0),
      };
    });
    sectionsOrigin = 'owned';
  } else if (hasLegacyItems) {
    computeSections = defaultComputeSections();
    sectionsOrigin = 'legacy_fallback';
  } else {
    computeSections = [];
    sectionsOrigin = 'empty';
  }

  // ── Build CatalogData ──────────────────────────────────────────────────────
  const unitMap: Record<string, string> = {};
  for (const u of (unitsRaw ?? []) as { id: string; symbol: string }[]) {
    unitMap[u.id] = u.symbol;
  }

  const bestPrices: CatalogData['bestPrices'] = {};
  for (const p of (bestPricesRaw ?? []) as {
    id: string; catalog_item_id: string; net_price: number | null;
    brand: string | null; currency: string; usd_rate: number | null; price_date: string;
  }[]) {
    if (p.catalog_item_id) bestPrices[p.catalog_item_id] = p;
  }

  // Construir mapping family_id → categoryIds[] desde la junction
  // (catalog_subcategory_families → catalog_subcategories.category_id) +
  // category_id directo de la propia familia (caso Varios).
  const subcatToCategory = new Map<string, string>();
  for (const sc of (subcatsRaw ?? []) as { id: string; category_id: string }[]) {
    subcatToCategory.set(sc.id, sc.category_id);
  }
  const familyCategoriesMap: Record<string, Set<string>> = {};
  for (const sf of (subFamiliesRaw ?? []) as { subcategory_id: string; family_id: string }[]) {
    const catId = subcatToCategory.get(sf.subcategory_id);
    if (!catId) continue;
    (familyCategoriesMap[sf.family_id] ??= new Set()).add(catId);
  }

  type RawFamily = { id: string; code: string; name: string; kind: 'normal' | 'varios' | null; category_id: string | null };
  const families: CatalogData['families'] = ((familiesRaw as RawFamily[] | null) ?? []).map((f) => {
    const set = familyCategoriesMap[f.id] ?? new Set<string>();
    if (f.category_id) set.add(f.category_id); // Varios: relación directa
    return {
      id: f.id,
      code: f.code,
      name: f.name,
      kind: (f.kind ?? 'normal') as 'normal' | 'varios',
      categoryIds: Array.from(set),
    };
  });

  const catalogData: CatalogData = {
    categories: (categoriesRaw as CatalogData['categories'] | null) ?? [],
    families,
    items:      (catalogItemsRaw as CatalogData['items'] | null) ?? [],
    unitMap,
    bestPrices,
  };

  t.end(`levels=${levels.length} typs=${typologyIds.length} items=${items.length}`);

  return (
    <RevisionWorkspace
      projectId={projectId}
      revisionId={revisionId}
      project={project}
      revision={{
        ...revision,
        status: revision.status as RevisionStatus,
        replaces_revision_id: revision.replaces_revision_id ?? null,
        replacement_reason: revision.replacement_reason ?? null,
        replaces_revision_number: replacesRevisionNumber,
      }}
      levels={levels}
      items={items}
      catalogData={catalogData}
      computeSections={computeSections}
      sectionsOrigin={sectionsOrigin}
    />
  );
}

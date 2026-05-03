import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { RevisionStatus } from '@/types';
import { type ComputeSection, defaultComputeSections } from '@/lib/constants';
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
  const supabase = await createServerSupabaseClient();

  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: membership } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!membership) redirect('/setup');

  const orgId = membership.organization_id as string;

  const { data: revision } = await supabase
    .from('budget_revisions')
    .select('id, revision_number, name, status, project_id, load_template_id, replaces_revision_id, replacement_reason')
    .eq('id', revisionId)
    .eq('organization_id', membership.organization_id)
    .maybeSingle();

  if (!revision || revision.project_id !== projectId) notFound();

  // Resolver número de revisión origen si esta es de reemplazo (para banner)
  let replacesRevisionNumber: number | null = null;
  if (revision.replaces_revision_id) {
    const { data: parent } = await supabase
      .from('budget_revisions')
      .select('revision_number')
      .eq('id', revision.replaces_revision_id)
      .maybeSingle();
    replacesRevisionNumber = parent?.revision_number ?? null;
  }

  const { data: project } = await supabase
    .from('projects')
    .select('id, name, client')
    .eq('id', projectId)
    .maybeSingle();

  if (!project) notFound();

  const [
    { data: levelsRaw },
    { data: revisionSectionsRaw },
    { data: categoriesRaw },
    { data: familiesRaw },
    { data: catalogItemsRaw },
    { data: unitsRaw },
    { data: bestPricesRaw },
  ] = await Promise.all([
    supabase
      .from('budget_levels')
      .select('id, name, description, multiplier, display_order, budget_typologies(id, name, description, multiplier, display_order)')
      .eq('revision_id', revisionId)
      .order('display_order', { ascending: true }),
    // Secciones de cómputo propias de la revisión (ADR-016).
    // Las tarjetas se renderizan SIEMPRE desde acá, no desde la plantilla viva.
    supabase
      .from('budget_revision_compute_sections')
      .select('id, catalog_category_id, cost_type, display_order, catalog_categories(id, name)')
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
      .select('id, code, name')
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
  ]);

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

  const catalogData: CatalogData = {
    categories: (categoriesRaw as CatalogData['categories'] | null) ?? [],
    families:   (familiesRaw as CatalogData['families'] | null) ?? [],
    items:      (catalogItemsRaw as CatalogData['items'] | null) ?? [],
    unitMap,
    bestPrices,
  };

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

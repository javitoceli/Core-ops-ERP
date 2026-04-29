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
    .select('id, revision_number, name, status, project_id, load_template_id')
    .eq('id', revisionId)
    .eq('organization_id', membership.organization_id)
    .maybeSingle();

  if (!revision || revision.project_id !== projectId) notFound();

  const { data: project } = await supabase
    .from('projects')
    .select('id, name, client')
    .eq('id', projectId)
    .maybeSingle();

  if (!project) notFound();

  // Template: solo si la revisión declara load_template_id.
  // Sin id explícito NO se usa "primera plantilla activa" — cada revisión
  // declara su origen (vacía / desde plantilla / duplicada).
  type TemplateRow = {
    id: string;
    name: string;
    load_template_subcategories: {
      id: string;
      category_id: string | null;
      cost_type: string;
      display_order: number;
      catalog_categories: { id: string; name: string } | null;
    }[];
  };

  let templateRow: TemplateRow | null = null;
  if (revision.load_template_id) {
    const { data: tplData } = await supabase
      .from('load_templates')
      .select('id, name, load_template_subcategories(id, category_id, cost_type, display_order, catalog_categories(id, name))')
      .eq('id', revision.load_template_id)
      .eq('organization_id', orgId)
      .maybeSingle();
    templateRow = tplData as TemplateRow | null;
  }

  const [
    { data: levelsRaw },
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
  // Reglas (ADR-014, ADR-015):
  //  · Si la revisión tiene load_template_id → secciones vienen de DB.
  //  · Si no → revisión vacía (sin tarjetas) o legacy (con items keyed por strings).
  //  · Solo las legacy usan defaultComputeSections() como fallback explícito.

  const LEGACY_KEYS = new Set([
    'canalizacion', 'cables', 'modulos', 'cajas_paso',
    'artefactos', 'tableros', 'pat', 'mano_de_obra',
  ]);
  const hasLegacyItems = items.some(
    (i) => i.subcategory_key && LEGACY_KEYS.has(i.subcategory_key),
  );

  let computeSections: ComputeSection[];
  let sectionsOrigin: 'template' | 'legacy_fallback' | 'empty';

  if (templateRow?.load_template_subcategories?.length) {
    computeSections = templateRow.load_template_subcategories
      .filter((s) => s.category_id !== null)
      .sort((a, b) => a.display_order - b.display_order)
      .map((s) => ({
        key:               s.category_id!,
        label:             s.catalog_categories?.name ?? s.category_id!,
        costType:          s.cost_type as ComputeSection['costType'],
        catalogCategoryId: s.category_id,
      }));
    sectionsOrigin = 'template';
  } else if (!revision.load_template_id && hasLegacyItems) {
    // Revisión legacy explícitamente: sin plantilla pero con items en formato viejo
    computeSections = defaultComputeSections();
    sectionsOrigin = 'legacy_fallback';
  } else {
    // Revisión vacía (nueva sin plantilla y sin items)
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
      revision={{ ...revision, status: revision.status as RevisionStatus }}
      levels={levels}
      items={items}
      catalogData={catalogData}
      computeSections={computeSections}
      sectionsOrigin={sectionsOrigin}
    />
  );
}

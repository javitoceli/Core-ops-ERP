import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import GerenciaClient from './GerenciaClient';
import type {
  ProjectRow, RevisionRow, LevelRow, TypologyRow,
  ItemRow, SectionRow, CategoryRow,
} from './types';
import type {
  CaseRow as PurchaseCaseRow, CaseLineRow, QuoteOptionRow, SelectionRow,
  ApprovedItemRow, ApprovalRow, ApprovalLineRow, SupplierLite, SegmentRow,
} from '@/app/dashboard/compras-b/types';
import { fetchOfficialUsdRate } from '@/lib/usd-rate';
import { perfStart } from '@/lib/perf';

export default async function GerenciaPage() {
  const t = perfStart('gerencia:page');
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  // Un único Promise.all paraleliza las 13 queries (antes eran 2 round-trips
  // secuenciales + 1 await suelto para usdRate).
  //
  // Deuda de over-fetching (decisión deliberada — NO scopear acá):
  // Gerencia navega TODAS las revisiones de la org (sin filtro de status) y
  // cualquier caso de Compras B; el usuario salta entre revisiones/casos sin
  // recargar la página. Por eso budget_items / purchase_quote_options /
  // typologies / levels se traen org-wide: el scoping por "revisión/caso visible"
  // que sí aplica en compras-b/page.tsx acá sería un no-op (todas las revisiones
  // son visibles) y, peor, arriesga dejar afuera datos que la UI necesita al
  // cambiar de selección (el snapshot comercial y los totales se leen de este
  // conjunto). Si la perf de Gerencia lo amerita en producción, el camino correcto
  // es un endpoint acotado por revisión/caso seleccionado (D6 del plan de
  // remediación), no recortar este fetch inicial.
  const [
    { data: projectsRaw },
    { data: revisionsRaw },
    { data: levelsRaw },
    { data: typologiesRaw },
    { data: itemsRaw },
    { data: sectionsRaw },
    { data: categoriesRaw },
    { data: purchaseCasesRaw },
    { data: caseLinesRaw },
    { data: quoteOptionsRaw },
    { data: selectionsRaw },
    { data: approvalsRaw },
    { data: approvalLinesRaw },
    { data: approvedRaw },
    { data: suppliersRaw },
    { data: segmentsRaw },
    usdRateInfo,
  ] = await Promise.all([
    supabase
      .from('projects')
      .select('id, name, client, rubro, cotizante, status, operating_area, created_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase
      .from('budget_revisions')
      .select('id, project_id, revision_number, name, status, created_at')
      .eq('organization_id', orgId)
      .order('revision_number', { ascending: false }),
    supabase
      .from('budget_levels')
      .select('id, revision_id, name, description, multiplier, display_order')
      .eq('organization_id', orgId)
      .order('display_order', { ascending: true }),
    supabase
      .from('budget_typologies')
      .select('id, level_id, name, multiplier')
      .eq('organization_id', orgId),
    fetchAllRows(() =>
      supabase
        .from('budget_items')
        .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, catalog_item_id, display_order')
        .eq('organization_id', orgId),
    ),

    supabase
      .from('budget_revision_compute_sections')
      .select('revision_id, catalog_category_id, cost_type, display_order, varios_pct'),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId),
    supabase
      .from('purchase_cases')
      .select('id, project_id, revision_id, status, request_number, urgent_authorization_at, urgent_authorization_note, approved_at, notes, base_index_month, base_index_month_source, index_code, index_mode')
      .eq('organization_id', orgId),
    fetchAllRows(() =>
      supabase
        .from('purchase_case_lines')
        .select('id, case_id, catalog_item_id, designation, family_code, category_id, category_name, unit_symbol, brand, brand_locked, qty_total, ref_unit_price_ars, ref_maturity, ref_supplier_name, ref_currency, ref_unit_price_usd, ref_usd_rate, ref_price_date, is_component, display_order, notes, last_read_compras_b_at, last_read_ot_at')
        .eq('organization_id', orgId),
    ),
    fetchAllRows(() =>
      supabase
        .from('purchase_quote_options')
        .select('id, case_id, line_id, segment_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date, inherited_pending')
        .eq('organization_id', orgId),
    ),
    supabase
      .from('purchase_item_selections')
      .select('id, case_id, line_id, segment_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text')
      .eq('organization_id', orgId),
    fetchAllRows(() =>
      supabase
        .from('purchase_approvals')
        .select('id, case_id, order_number, status, requested_at, approved_at, usd_rate_at_approval, return_comment, annul_reason, resumed_at, corrects_approval_id, created_at')
        .eq('organization_id', orgId)
        .order('created_at', { ascending: true }),
    ),
    fetchAllRows(() =>
      supabase
        .from('purchase_approval_lines')
        .select('id, case_id, approval_id, line_id, segment_id')
        .eq('organization_id', orgId),
    ),
    supabase
      .from('purchase_approved_items')
      .select('id, case_id, approval_id, line_id, segment_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_kind')
      .eq('organization_id', orgId),
    supabase
      .from('suppliers')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('name'),
    fetchAllRows(() =>
      supabase
        .from('purchase_case_line_segments')
        .select('id, case_id, line_id, seq, qty_stock, qty_buy, index_code, index_mode, index_coefficient, index_base_month, index_applied_month, index_base_value, index_applied_value, index_sealed_at, stock_unit_value_ars, quoted_at, created_at')
        .eq('organization_id', orgId),
    ),
    fetchOfficialUsdRate(),
  ]);
  t.end(
    `projects=${projectsRaw?.length ?? 0} revs=${revisionsRaw?.length ?? 0} ` +
      `items=${itemsRaw?.length ?? 0} cases=${purchaseCasesRaw?.length ?? 0}`,
  );

  return (
    <GerenciaClient
      projects={(projectsRaw ?? []) as ProjectRow[]}
      revisions={(revisionsRaw ?? []) as RevisionRow[]}
      levels={(levelsRaw ?? []) as LevelRow[]}
      typologies={(typologiesRaw ?? []) as TypologyRow[]}
      items={(itemsRaw ?? []) as ItemRow[]}
      sections={(sectionsRaw ?? []) as SectionRow[]}
      categories={(categoriesRaw ?? []) as CategoryRow[]}
      purchaseCases={(purchaseCasesRaw ?? []) as PurchaseCaseRow[]}
      caseLines={(caseLinesRaw ?? []) as CaseLineRow[]}
      quoteOptions={(quoteOptionsRaw ?? []) as QuoteOptionRow[]}
      selections={(selectionsRaw ?? []) as SelectionRow[]}
      approvals={(approvalsRaw ?? []) as ApprovalRow[]}
      approvalLines={(approvalLinesRaw ?? []) as ApprovalLineRow[]}
      approved={(approvedRaw ?? []) as ApprovedItemRow[]}
      suppliers={(suppliersRaw ?? []) as SupplierLite[]}
      segments={(segmentsRaw ?? []) as SegmentRow[]}
      usdRateInfo={usdRateInfo}
    />
  );
}

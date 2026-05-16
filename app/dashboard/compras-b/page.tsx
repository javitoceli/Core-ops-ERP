import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import ComprasBClient from './ComprasBClient';
import { COMPRAS_B_ENABLED_STATUSES } from '@/lib/constants';
import { fetchOfficialUsdRate } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { perfStart } from '@/lib/perf';
import type { BudgetItemRow, QuoteOptionRow, QuotedPriceRow } from './types';

// Compras B operativo: sólo revisiones aceptada_cliente (+ legacy 'aceptado').
// El preview de revisiones aprobadas/enviadas queda fuera de "Obras habilitadas"
// hasta tener un mejor lugar para mostrarlas (deuda).
const VISIBLE_REV_STATUSES = [...COMPRAS_B_ENABLED_STATUSES];

export default async function ComprasBPage() {
  const t = perfStart('compras-b:page');
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  // Todas las consultas en un único Promise.all para evitar 3 round-trips
  // secuenciales. fetchOfficialUsdRate() también va en paralelo (cache 1h).
  // Comentario histórico: traemos todo del org y filtramos en el cliente
  // (ver deuda de over-fetching documentada en docs/PERFORMANCE_AUDIT.md).
  const [
    { data: revisions },
    { data: projects },
    { data: cases },
    { data: suppliers },
    { data: categories },
    { data: levels },
    { data: typologies },
    { data: items },
    { data: sections },
    { data: options },
    { data: selections },
    { data: approved },
    { data: consultations },
    { data: execBatches },
    { data: execBatchItems },
    { data: quotedPrices },
    usdRateInfo,
  ] = await Promise.all([
    supabase
      .from('budget_revisions')
      .select('id, project_id, revision_number, name, status, created_at, replaces_revision_id')
      .eq('organization_id', orgId)
      .in('status', VISIBLE_REV_STATUSES)
      .order('revision_number', { ascending: false }),
    supabase
      .from('projects')
      .select('id, name, client, status, operating_area')
      .eq('organization_id', orgId),
    supabase
      .from('purchase_cases')
      .select('id, project_id, revision_id, status, urgent_authorization_at, urgent_authorization_note, approved_at, notes')
      .eq('organization_id', orgId),
    supabase
      .from('suppliers')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('name'),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true),
    supabase
      .from('budget_levels')
      .select('id, revision_id, name, multiplier')
      .eq('organization_id', orgId),
    supabase
      .from('budget_typologies')
      .select('id, level_id, name, multiplier')
      .eq('organization_id', orgId),
    fetchAllRows<BudgetItemRow>(() =>
      supabase
        .from('budget_items')
        .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, catalog_item_id, display_order')
        .eq('organization_id', orgId),
    ),
    supabase
      .from('budget_revision_compute_sections')
      .select('revision_id, catalog_category_id, cost_type, display_order'),
    fetchAllRows<QuoteOptionRow>(() =>
      supabase
        .from('purchase_quote_options')
        .select('id, case_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date')
        .eq('organization_id', orgId),
    ),
    supabase
      .from('purchase_item_selections')
      .select('id, case_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text')
      .eq('organization_id', orgId),
    supabase
      .from('purchase_approved_items')
      .select('id, case_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_date, invoice_number, invoiced_price_ars, eta_date, tracking_notes, stage_label, purchase_kind')
      .eq('organization_id', orgId)
      .order('approved_at', { ascending: false }),
    supabase
      .from('purchase_consultations')
      .select('id, case_id, target, consultation_type, message, budget_item_ids, status, response, created_at, resolved_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    supabase
      .from('purchase_execution_batches')
      .select('id, organization_id, purchase_case_id, supplier_id, supplier_name, approved_supplier_name, title, status, planned_total_ars, actual_total_ars, difference_total_ars, difference_pct, difference_level, difference_reason, gerencia_alert_required, purchase_date, eta_date, invoice_number, remito_number, attachment_url, notes, created_at, updated_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: true }),
    supabase
      .from('purchase_execution_batch_items')
      .select('id, organization_id, batch_id, purchase_case_id, approved_item_id, designation_snapshot, category_snapshot, unit_snapshot, supplier_snapshot, approved_quantity, approved_unit_price_ars, approved_subtotal_ars, planned_quantity, purchased_quantity, real_unit_price_ars, real_subtotal_ars, status, notes, created_at, updated_at')
      .eq('organization_id', orgId),
    fetchAllRows<QuotedPriceRow>(() =>
      supabase
        .from('supplier_prices')
        .select('catalog_item_id, supplier_id, brand, currency, usd_rate, net_price, unit_price, price_date')
        .eq('organization_id', orgId)
        .eq('is_min_price', true)
        .eq('active', true),
    ),
    fetchOfficialUsdRate(),
  ]);
  t.end(
    `revs=${revisions?.length ?? 0} cases=${cases?.length ?? 0} ` +
      `items=${items?.length ?? 0} options=${options?.length ?? 0} ` +
      `approved=${approved?.length ?? 0} batches=${execBatches?.length ?? 0}`,
  );

  return (
    <ComprasBClient
      revisions={revisions ?? []}
      projects={projects ?? []}
      cases={cases ?? []}
      suppliers={suppliers ?? []}
      categories={categories ?? []}
      levels={levels ?? []}
      typologies={typologies ?? []}
      items={items ?? []}
      sections={sections ?? []}
      options={options ?? []}
      selections={selections ?? []}
      approved={approved ?? []}
      consultations={consultations ?? []}
      quotedPrices={quotedPrices ?? []}
      usdRateInfo={usdRateInfo}
      execBatches={execBatches ?? []}
      execBatchItems={execBatchItems ?? []}
    />
  );
}

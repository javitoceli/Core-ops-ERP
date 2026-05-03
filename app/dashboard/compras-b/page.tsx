import { redirect } from 'next/navigation';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import ComprasBClient from './ComprasBClient';
import { COMPRAS_B_ENABLED_STATUSES, COMPRAS_B_PREVIEW_STATUSES } from '@/lib/constants';

// Compras B operativo: sólo revisiones aceptada_cliente (+ legacy 'aceptado').
// Aprobada_para_enviar / enviada_cliente se traen como preview (sólo lectura).
const VISIBLE_REV_STATUSES = [
  ...COMPRAS_B_ENABLED_STATUSES,
  ...COMPRAS_B_PREVIEW_STATUSES,
];

export default async function ComprasBPage() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) redirect('/login');

  const { data: m } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!m) redirect('/setup');
  const orgId = m.organization_id as string;

  // Revisiones habilitadas + sus proyectos
  const [
    { data: revisions },
    { data: projects },
    { data: cases },
    { data: suppliers },
    { data: categories },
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
  ]);

  // Para cada revisión cargada, su estructura niveles/tipologías/items + secciones + opciones + selecciones + aprobados + consultas.
  // Para mantener el fetch acotado, traemos todo del org y filtramos en el cliente.
  const [
    { data: levels },
    { data: typologies },
    { data: items },
    { data: sections },
    { data: options },
    { data: selections },
    { data: approved },
    { data: consultations },
  ] = await Promise.all([
    supabase
      .from('budget_levels')
      .select('id, revision_id, name')
      .eq('organization_id', orgId),
    supabase
      .from('budget_typologies')
      .select('id, level_id, name')
      .eq('organization_id', orgId),
    supabase
      .from('budget_items')
      .select('id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, catalog_item_id, display_order')
      .eq('organization_id', orgId),
    supabase
      .from('budget_revision_compute_sections')
      .select('revision_id, catalog_category_id, cost_type, display_order'),
    supabase
      .from('purchase_quote_options')
      .select('id, case_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date')
      .eq('organization_id', orgId),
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
  ]);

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
    />
  );
}

import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import ComprasBClient from '../ComprasBClient';
import { COMPRAS_B_ENABLED_STATUSES } from '@/lib/constants';
import { fetchOfficialUsdRate, fetchUsdRateSeries } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { COMPRAS_B_ATTACHMENTS_EMBED } from '@/lib/consultaAttachments';
import { perfStart } from '@/lib/perf';
import type {
  CaseLineRow, CaseLineOriginRow, QuoteOptionRow, SelectionRow,
  ApprovalRow, ApprovalLineRow, SegmentRow, SegmentCompositeShareRow,
  OrderRow, OrderItemRow, OrderArrivalRow, OrderInvoiceRow, LineMessageRow,
} from '../types';

// Compras B operativo: sólo revisiones aceptada_cliente (+ legacy 'aceptado').
const VISIBLE_REV_STATUSES = [...COMPRAS_B_ENABLED_STATUSES];

// Segmento opcional [[...caso]]: la MISMA página sirve el landing
// (/dashboard/compras-b) y el caso abierto (/dashboard/compras-b/caso/<revId>).
// La ruta profunda hace colapsar el Sidebar compartido al rail de íconos
// (expanded = pathname === landing) igual que en OT y Compras A; la transición
// in-app es shallow (history.pushState en ComprasBClient), sin re-fetch.
export default async function ComprasBPage({ params }: {
  params: Promise<{ caso?: string[] }>;
}) {
  const t = perfStart('compras-b:page');
  const { caso } = await params;
  const initialRevId = caso && caso[0] === 'caso' && caso[1] ? caso[1] : null;
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  // Tanda 1 (mig 059): la página ya NO trae budget_items/levels/typologies —
  // la planilla del caso vive congelada en purchase_case_lines (el congelado lo
  // hace ensurePurchaseCase server-side). Se traen las colecciones scoped a los
  // casos existentes + el esqueleto (revisiones aceptadas, proyectos, casos).
  const [
    { data: revisions },
    { data: projects },
    { data: cases },
    { data: suppliers },
    { data: priceIndexValues },
    usdRateInfo,
  ] = await Promise.all([
    supabase
      .from('budget_revisions')
      .select('id, project_id, revision_number, name, status, created_at, replaces_revision_id, emitted_at')
      .eq('organization_id', orgId)
      .in('status', VISIBLE_REV_STATUSES)
      .order('revision_number', { ascending: false }),
    supabase
      .from('projects')
      .select('id, name, client, status, operating_area')
      .eq('organization_id', orgId),
    supabase
      .from('purchase_cases')
      .select('id, project_id, revision_id, status, request_number, urgent_authorization_at, urgent_authorization_note, approved_at, notes, base_index_month, base_index_month_source, index_code, index_mode, applied_index_month')
      .eq('organization_id', orgId),
    supabase
      .from('suppliers')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('name'),
    // Serie de índice de la org (mig 068): una fila por código/mes/origen. Es
    // pequeña por naturaleza (meses × códigos), no necesita fetchAllRows.
    supabase
      .from('price_index_values')
      .select('id, index_code, period_month, value, source, source_ref, published_at, note, loaded_at')
      .eq('organization_id', orgId)
      .order('period_month', { ascending: true }),
    fetchOfficialUsdRate(),
  ]);
  // D — serie fechada del dólar oficial: alimenta el gráfico de evolución de
  // la tarjeta de dólar (modo automático). Falla blanda: [] ⇒ sin gráfico.
  const usdSeries = await fetchUsdRateSeries();
  // D.6 (mig 077) — URL de consulta del índice de la org (null = default en código).
  const { data: indexSettings } = await supabase
    .from('org_index_settings')
    .select('consult_url')
    .eq('organization_id', orgId)
    .maybeSingle();
  t.lap('skeleton');

  const caseIds = ((cases ?? []) as Array<{ id: string }>).map((c) => c.id);

  const [
    { data: lines },
    { data: origins },
    { data: options },
    { data: selections },
    { data: approvals },
    { data: approvalLines },
    { data: approved },
    { data: consultations },
  ] = await Promise.all([
    caseIds.length
      ? fetchAllRows<CaseLineRow>(() =>
          supabase
            .from('purchase_case_lines')
            .select('id, case_id, catalog_item_id, designation, family_code, category_id, category_name, unit_symbol, brand, brand_locked, qty_total, ref_unit_price_ars, ref_maturity, ref_supplier_name, ref_currency, ref_unit_price_usd, ref_usd_rate, ref_price_date, is_component, display_order, notes, last_read_compras_b_at, last_read_ot_at')
            .eq('organization_id', orgId)
            .in('case_id', caseIds),
        )
      : Promise.resolve({ data: [] as CaseLineRow[], error: null }),
    caseIds.length
      ? fetchAllRows<CaseLineOriginRow>(() =>
          supabase
            .from('purchase_case_line_origins')
            .select('id, case_id, line_id, budget_item_id, origin_kind, composite_catalog_item_id, composite_designation, composite_category_name, composite_qty, per_unit_qty, qty, ref_unit_price_ars')
            .eq('organization_id', orgId)
            .in('case_id', caseIds),
        )
      : Promise.resolve({ data: [] as CaseLineOriginRow[], error: null }),
    caseIds.length
      ? fetchAllRows<QuoteOptionRow>(() =>
          supabase
            .from('purchase_quote_options')
            .select('id, case_id, line_id, segment_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date, inherited_pending')
            .eq('organization_id', orgId)
            .in('case_id', caseIds),
        )
      : Promise.resolve({ data: [] as QuoteOptionRow[], error: null }),
    caseIds.length
      ? fetchAllRows<SelectionRow>(() =>
          supabase
            .from('purchase_item_selections')
            .select('id, case_id, line_id, segment_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text, fixed_by, fixed_at')
            .eq('organization_id', orgId)
            .in('case_id', caseIds),
        )
      : Promise.resolve({ data: [] as SelectionRow[], error: null }),
    caseIds.length
      ? fetchAllRows<ApprovalRow>(() =>
          supabase
            .from('purchase_approvals')
            .select('id, case_id, order_number, status, requested_at, approved_at, usd_rate_at_approval, return_comment, annul_reason, resumed_at, corrects_approval_id, authorization_channel, authorization_note, created_at')
            .eq('organization_id', orgId)
            .in('case_id', caseIds)
            .order('created_at', { ascending: true }),
        )
      : Promise.resolve({ data: [] as ApprovalRow[], error: null }),
    caseIds.length
      ? fetchAllRows<ApprovalLineRow>(() =>
          supabase
            .from('purchase_approval_lines')
            .select('id, case_id, approval_id, line_id, segment_id')
            .eq('organization_id', orgId)
            .in('case_id', caseIds),
        )
      : Promise.resolve({ data: [] as ApprovalLineRow[], error: null }),
    supabase
      .from('purchase_approved_items')
      .select('id, case_id, approval_id, line_id, segment_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_kind')
      .eq('organization_id', orgId)
      .order('approved_at', { ascending: false }),
    supabase
      .from('purchase_consultations')
      .select('id, case_id, target, consultation_type, message, budget_item_ids, status, response, created_at, resolved_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
  ]);
  // Órdenes de compra (Tanda 2, mig 061): llegadas/facturas scoped vía ids.
  // fetchAllRows en las 4 colecciones (§13): son acumulativas (las órdenes y
  // llegadas de todos los casos no se borran) y pueden superar el cap de 1000.
  const { data: orders } = caseIds.length
    ? await fetchAllRows<OrderRow>(() =>
        supabase
          .from('purchase_orders')
          .select('id, case_id, order_number, approval_id, supplier_id, supplier_name, expected_date, notes, real_total_ars, paid_at, invoice_skipped_at, real_supplier_id, real_supplier_name, created_at')
          .eq('organization_id', orgId)
          .in('case_id', caseIds)
          .order('order_number', { ascending: true }),
      )
    : { data: [] as OrderRow[] };
  const orderIds = ((orders ?? []) as OrderRow[]).map((o) => o.id);
  const { data: orderItems } = orderIds.length
    ? await fetchAllRows<OrderItemRow>(() =>
        supabase
          .from('purchase_order_items')
          .select('id, order_id, approved_item_id, line_id, segment_id, qty_ordered, real_unit_price_ars, real_supplier_name, reprice_reason, reprice_reason_text, delivery_days, cancelled_at, cancel_kind, cancel_note, cancel_refunded')
          .eq('organization_id', orgId)
          .in('order_id', orderIds),
      )
    : { data: [] as OrderItemRow[] };
  const orderItemIds = ((orderItems ?? []) as OrderItemRow[]).map((i) => i.id);
  const [{ data: orderArrivals }, { data: orderInvoices }] = await Promise.all([
    orderItemIds.length
      ? fetchAllRows<OrderArrivalRow>(() =>
          supabase
            .from('purchase_order_arrivals')
            .select('id, order_item_id, qty_arrived, arrived_on, note, created_at')
            .eq('organization_id', orgId)
            .in('order_item_id', orderItemIds)
            .order('created_at', { ascending: true }),
        )
      : Promise.resolve({ data: [] as OrderArrivalRow[] }),
    orderIds.length
      ? fetchAllRows<OrderInvoiceRow>(() =>
          supabase
            .from('purchase_order_invoices')
            .select('id, order_id, order_item_id, storage_path, file_name, mime_type, size_bytes, invoice_number, created_at')
            .eq('organization_id', orgId)
            .in('order_id', orderIds)
            .order('created_at', { ascending: true }),
        )
      : Promise.resolve({ data: [] as OrderInvoiceRow[] }),
  ]);
  // TRAMOS de todas las solicitudes visibles (mig 069): la unidad de compra.
  const { data: segments } = caseIds.length
    ? await fetchAllRows<SegmentRow>(() =>
        supabase
          .from('purchase_case_line_segments')
          .select('id, case_id, line_id, seq, qty_stock, qty_buy, index_code, index_mode, index_coefficient, index_base_month, index_applied_month, index_base_value, index_applied_value, index_sealed_at, stock_unit_value_ars, stock_reserved_at, stock_delivered_at, stock_reserve_note, quoted_at, created_at')
          .eq('organization_id', orgId)
          .in('case_id', caseIds),
      )
    : { data: [] as SegmentRow[] };

  // Reparto por compuesto de cada tramo (mig 076): la bolsa asigna compuestos.
  const { data: segmentCompositeShares } = caseIds.length
    ? await fetchAllRows<SegmentCompositeShareRow>(() =>
        supabase
          .from('purchase_case_segment_composite_shares')
          .select('id, case_id, segment_id, composite_key, composite_catalog_item_id, composite_designation, qty')
          .eq('organization_id', orgId)
          .in('case_id', caseIds),
      )
    : { data: [] as SegmentCompositeShareRow[] };

  // Hilo por línea Compras B ↔ OT (Tanda 3, mig 062).
  const { data: lineMessages } = caseIds.length
    ? await fetchAllRows<LineMessageRow>(() =>
        supabase
          .from('purchase_line_messages')
          .select(`id, case_id, line_id, author_role, body, created_at, ${COMPRAS_B_ATTACHMENTS_EMBED}`)
          .eq('organization_id', orgId)
          .in('case_id', caseIds)
          .order('created_at', { ascending: true }),
      )
    : { data: [] as LineMessageRow[] };
  t.end(
    `revs=${revisions?.length ?? 0} cases=${cases?.length ?? 0} ` +
      `lines=${lines?.length ?? 0} options=${options?.length ?? 0} ` +
      `approved=${approved?.length ?? 0} orders=${orders?.length ?? 0}`,
  );

  return (
    <ComprasBClient
      initialRevId={initialRevId}
      revisions={revisions ?? []}
      projects={projects ?? []}
      cases={cases ?? []}
      suppliers={suppliers ?? []}
      lines={lines ?? []}
      origins={origins ?? []}
      options={options ?? []}
      selections={selections ?? []}
      approvals={(approvals ?? []) as ApprovalRow[]}
      approvalLines={approvalLines ?? []}
      approved={approved ?? []}
      consultations={consultations ?? []}
      orders={orders ?? []}
      orderItems={orderItems ?? []}
      orderArrivals={orderArrivals ?? []}
      orderInvoices={orderInvoices ?? []}
      lineMessages={lineMessages ?? []}
      segments={segments ?? []}
      segmentCompositeShares={segmentCompositeShares ?? []}
      priceIndexValues={priceIndexValues ?? []}
      indexConsultUrl={indexSettings?.consult_url ?? null}
      usdRateInfo={usdRateInfo}
      usdSeries={usdSeries}
    />
  );
}

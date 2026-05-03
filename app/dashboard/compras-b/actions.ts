'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';

const PATH = '/dashboard/compras-b';

async function getCtx() {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' as const };
  const { data: m } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  if (!m) return { error: 'Sin organización' as const };
  return { supabase, user, orgId: m.organization_id as string };
}

// ── Casos ────────────────────────────────────────────────────────────────────

/** Crea o devuelve el caso de compra para una revisión adjudicada. */
export async function ensurePurchaseCase(projectId: string, revisionId: string) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  // Verificar revisión y estado autorizado para Compras B
  const { data: rev } = await supabase
    .from('budget_revisions')
    .select('id, project_id, status, organization_id')
    .eq('id', revisionId).eq('organization_id', orgId).maybeSingle();
  if (!rev) return { error: 'Revisión no encontrada' };
  if (rev.project_id !== projectId) return { error: 'Revisión no pertenece al proyecto' };
  // Sólo aceptada_cliente habilita Compras B operativo.
  // 'aceptado' legacy se acepta por compatibilidad con datos previos a 015.
  const ALLOWED = ['aceptada_cliente', 'aceptado'];
  if (!ALLOWED.includes(rev.status))
    return { error: 'La revisión no está habilitada para Compras B (sólo revisiones aceptadas por el cliente)' };

  // ¿Existe ya?
  const { data: existing } = await supabase
    .from('purchase_cases').select('id').eq('revision_id', revisionId).maybeSingle();
  if (existing) {
    revalidatePath(PATH);
    return { success: true, caseId: existing.id };
  }

  const { data: created, error } = await supabase
    .from('purchase_cases')
    .insert({
      organization_id: orgId,
      project_id: projectId,
      revision_id: revisionId,
      status: 'pending_pricing',
      created_by: user.id,
    })
    .select('id').single();
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true, caseId: created.id };
}

/** Autorización urgente: permite trabajar tracking sin OK Gerencia formal. */
export async function setUrgentAuthorization(caseId: string, note: string) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const { error } = await supabase.from('purchase_cases')
    .update({
      urgent_authorization_at: new Date().toISOString(),
      urgent_authorization_by: user.id,
      urgent_authorization_note: note?.trim() || null,
    })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true };
}

/** Solicita revisión de estrategia a Gerencia. */
export async function requestStrategyReview(caseId: string) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase.from('purchase_cases')
    .update({ status: 'strategy_review' })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true };
}

// ── Opciones de proveedor (3 slots por ítem) ────────────────────────────────

type SaveOptionInput = {
  caseId: string;
  budgetItemId: string;
  slot: number;
  supplierId?: string | null;
  supplierName?: string;
  brand?: string;
  altBrand?: string;
  currency: 'ARS' | 'USD';
  unitPrice: number;
  discountPct: number;
  usdRate?: number | null;
  usdRateSource?: 'auto' | 'manual' | null;
  leadTimeDays?: number | null;
  availability?: string;
  notes?: string;
  priceDate?: string;  // ISO date
};

function calcNetArs(currency: 'ARS' | 'USD', unitPrice: number, discountPct: number, usdRate: number | null | undefined): number {
  const gross = unitPrice * (currency === 'USD' && usdRate ? usdRate : 1);
  return Math.round(gross * (1 - (discountPct || 0) / 100) * 100) / 100;
}

export async function saveQuoteOption(input: SaveOptionInput) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  if (input.slot < 1 || input.slot > 3) return { error: 'slot inválido (1-3)' };

  const usdRate = input.currency === 'USD' ? (input.usdRate ?? null) : null;
  const netArs  = calcNetArs(input.currency, input.unitPrice, input.discountPct, usdRate);

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    budget_item_id: input.budgetItemId,
    slot: input.slot,
    supplier_id: input.supplierId || null,
    supplier_name_snapshot: input.supplierName?.trim() || null,
    brand: input.brand?.trim() || null,
    alt_brand: input.altBrand?.trim() || null,
    currency: input.currency,
    unit_price: input.unitPrice,
    discount_pct: input.discountPct,
    net_price_ars: netArs,
    usd_rate: usdRate,
    usd_rate_source: input.currency === 'USD' ? (input.usdRateSource ?? 'manual') : null,
    lead_time_days: input.leadTimeDays ?? null,
    availability: input.availability?.trim() || null,
    notes: input.notes?.trim() || null,
    price_date: input.priceDate ?? new Date().toISOString().slice(0, 10),
  };

  // Upsert por (case, item, slot)
  const { error } = await supabase
    .from('purchase_quote_options')
    .upsert(payload, { onConflict: 'case_id,budget_item_id,slot' });
  if (error) return { error: error.message };

  revalidatePath(PATH);
  return { success: true };
}

export async function deleteQuoteOption(optionId: string) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase.from('purchase_quote_options')
    .delete().eq('id', optionId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true };
}

// ── Selección por ítem ──────────────────────────────────────────────────────

export async function setItemSelection(input: {
  caseId: string;
  budgetItemId: string;
  optionId: string | null;
  fixedManually: boolean;
  reason?: string | null;
  reasonText?: string | null;
}) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const VALID_REASONS = [
    'marca_obligatoria','mejor_plazo','proveedor_confiable',
    'urgencia','reemplazo_aprobado','promo_valida','otro',
  ];
  const reason = input.reason && VALID_REASONS.includes(input.reason) ? input.reason : null;

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    budget_item_id: input.budgetItemId,
    selected_option_id: input.optionId,
    fixed_manually: !!input.fixedManually,
    reason,
    reason_text: input.reasonText?.trim() || null,
  };
  const { error } = await supabase
    .from('purchase_item_selections')
    .upsert(payload, { onConflict: 'case_id,budget_item_id' });
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true };
}

/** Aplica regla automática (menor precio o menor plazo) salvo ítems fijados. */
export async function applyAutoRule(caseId: string, rule: 'min_price' | 'min_lead') {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, budget_item_id, net_price_ars, lead_time_days')
    .eq('case_id', caseId).eq('organization_id', orgId);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('budget_item_id, fixed_manually')
    .eq('case_id', caseId).eq('organization_id', orgId);

  const fixed = new Set(
    (sels ?? []).filter((s) => s.fixed_manually).map((s) => s.budget_item_id)
  );
  const byItem: Record<string, { id: string; net: number; lead: number | null }[]> = {};
  for (const o of opts ?? []) {
    if (!byItem[o.budget_item_id]) byItem[o.budget_item_id] = [];
    byItem[o.budget_item_id].push({ id: o.id, net: o.net_price_ars ?? 0, lead: o.lead_time_days });
  }

  let updated = 0;
  for (const [itemId, list] of Object.entries(byItem)) {
    if (fixed.has(itemId)) continue;
    if (list.length === 0) continue;
    let pick = list[0];
    if (rule === 'min_price') {
      pick = list.reduce((a, b) => (b.net > 0 && (a.net <= 0 || b.net < a.net) ? b : a));
    } else {
      pick = list.reduce((a, b) => {
        if (a.lead == null) return b;
        if (b.lead == null) return a;
        return b.lead < a.lead ? b : a;
      });
    }
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert({
        organization_id: orgId,
        case_id: caseId,
        budget_item_id: itemId,
        selected_option_id: pick.id,
        fixed_manually: false,
        reason: null,
        reason_text: null,
      }, { onConflict: 'case_id,budget_item_id' });
    if (!error) updated++;
  }
  revalidatePath(PATH);
  return { success: true, updated };
}

// ── Aprobación → snapshot inmutable ────────────────────────────────────────

export async function approveStrategy(caseId: string) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  // Cargar caso + revisión + ítems con selección
  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, project_id, revision_id, status')
    .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Caso no encontrado' };
  if (pc.status === 'strategy_approved' || pc.status === 'tracking' || pc.status === 'closed') {
    return { error: 'El caso ya está aprobado o cerrado' };
  }

  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('budget_item_id, selected_option_id, reason, reason_text')
    .eq('case_id', caseId).eq('organization_id', orgId);
  const valid = (sels ?? []).filter((s) => s.selected_option_id);
  if (valid.length === 0) return { error: 'No hay ítems seleccionados — cargá precios y elegí opciones primero' };

  // Cargar todo lo necesario para snapshots
  const optIds = valid.map((s) => s.selected_option_id!) as string[];
  const itemIds = valid.map((s) => s.budget_item_id);
  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, supplier_id, supplier_name_snapshot, brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, lead_time_days')
    .in('id', optIds);
  const { data: items } = await supabase
    .from('budget_items')
    .select('id, free_description, family_code, unit_symbol, quantity_base, catalog_item_id, subcategory_key')
    .in('id', itemIds);
  const { data: cats } = await supabase
    .from('budget_revision_compute_sections')
    .select('catalog_category_id, catalog_categories(id, name)')
    .eq('revision_id', pc.revision_id);

  const optMap = new Map((opts ?? []).map((o) => [o.id, o]));
  const itemMap = new Map((items ?? []).map((i) => [i.id, i]));
  type CatRow = { catalog_category_id: string; catalog_categories: { id: string; name: string } | { id: string; name: string }[] | null };
  const catMap = new Map<string, string>();
  for (const c of (cats ?? []) as unknown as CatRow[]) {
    const cc = Array.isArray(c.catalog_categories) ? c.catalog_categories[0] : c.catalog_categories;
    if (cc) catMap.set(c.catalog_category_id, cc.name);
  }

  const rows = valid.map((s) => {
    const o = optMap.get(s.selected_option_id!);
    const it = itemMap.get(s.budget_item_id);
    if (!o || !it) return null;
    return {
      organization_id: orgId,
      case_id: caseId,
      budget_item_id: it.id,
      catalog_item_id: it.catalog_item_id ?? null,
      designation_snapshot: it.free_description ?? '—',
      family_code_snapshot: it.family_code ?? null,
      category_name_snapshot: it.subcategory_key ? (catMap.get(it.subcategory_key) ?? null) : null,
      unit_symbol_snapshot: it.unit_symbol ?? null,
      quantity_approved: it.quantity_base,
      supplier_id_snapshot: o.supplier_id ?? null,
      supplier_name_snapshot: o.supplier_name_snapshot ?? null,
      brand_snapshot: o.brand ?? null,
      currency: o.currency,
      unit_price_approved: o.unit_price,
      discount_pct_approved: o.discount_pct,
      net_price_ars_approved: o.net_price_ars,
      usd_rate_used: o.usd_rate ?? null,
      lead_time_days_approved: o.lead_time_days ?? null,
      approved_at: new Date().toISOString(),
      approved_by: user.id,
      reason: s.reason ?? null,
      reason_text: s.reason_text ?? null,
      tracking_status: 'a_comprar' as const,
      purchase_kind: 'compra_inicial' as const,
    };
  }).filter(Boolean) as Record<string, unknown>[];

  if (rows.length === 0) return { error: 'No se pudieron preparar snapshots' };

  // Borrar aprobaciones previas (re-aprobación) y reinsertar
  await supabase.from('purchase_approved_items').delete().eq('case_id', caseId);
  const { error: insErr } = await supabase.from('purchase_approved_items').insert(rows);
  if (insErr) return { error: insErr.message };

  const { error: updErr } = await supabase.from('purchase_cases')
    .update({ status: 'strategy_approved', approved_at: new Date().toISOString(), approved_by: user.id })
    .eq('id', caseId);
  if (updErr) return { error: updErr.message };

  revalidatePath(PATH);
  return { success: true, count: rows.length };
}

// ── Seguimiento ────────────────────────────────────────────────────────────

export async function updateTracking(input: {
  approvedItemId: string;
  trackingStatus?: string;
  purchaseDate?: string | null;
  invoiceNumber?: string | null;
  invoicedPriceArs?: number | null;
  etaDate?: string | null;
  trackingNotes?: string | null;
  stageLabel?: string | null;
  purchaseKind?: 'compra_inicial' | 'compra_extra' | 'material_menor_agrupado';
  /** Si difiere del aprobado, se registra evento con motivo. */
  differenceReason?: string | null;
}) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: ai } = await supabase.from('purchase_approved_items')
    .select('id, net_price_ars_approved, case_id, organization_id')
    .eq('id', input.approvedItemId).maybeSingle();
  if (!ai || ai.organization_id !== orgId) return { error: 'Aprobación no encontrada' };

  // Verificar OK Gerencia o autorización urgente
  const { data: pc } = await supabase.from('purchase_cases')
    .select('status, urgent_authorization_at').eq('id', ai.case_id).maybeSingle();
  if (!pc) return { error: 'Caso no encontrado' };
  const okGerencia = pc.status === 'strategy_approved' || pc.status === 'tracking' || pc.status === 'closed';
  if (!okGerencia && !pc.urgent_authorization_at) {
    return { error: 'Seguimiento bloqueado: requiere OK de Gerencia o autorización urgente' };
  }

  const updates: Record<string, unknown> = {};
  if (input.trackingStatus)        updates.tracking_status = input.trackingStatus;
  if (input.purchaseDate !== undefined)     updates.purchase_date = input.purchaseDate;
  if (input.invoiceNumber !== undefined)    updates.invoice_number = input.invoiceNumber?.trim() || null;
  if (input.invoicedPriceArs !== undefined) updates.invoiced_price_ars = input.invoicedPriceArs;
  if (input.etaDate !== undefined)          updates.eta_date = input.etaDate;
  if (input.trackingNotes !== undefined)    updates.tracking_notes = input.trackingNotes?.trim() || null;
  if (input.stageLabel !== undefined)       updates.stage_label = input.stageLabel?.trim() || null;
  if (input.purchaseKind)                   updates.purchase_kind = input.purchaseKind;

  if (Object.keys(updates).length > 0) {
    const { error } = await supabase.from('purchase_approved_items')
      .update(updates).eq('id', input.approvedItemId);
    if (error) return { error: error.message };
  }

  // Evento: si cambió estado o llegó factura, registrar evento con diferencia
  if (input.trackingStatus || input.invoicedPriceArs != null || input.invoiceNumber) {
    const diff = input.invoicedPriceArs != null
      ? input.invoicedPriceArs - (ai.net_price_ars_approved ?? 0)
      : null;
    await supabase.from('purchase_tracking_events').insert({
      organization_id: orgId,
      approved_item_id: input.approvedItemId,
      status_to: input.trackingStatus ?? null,
      event_date: new Date().toISOString().slice(0, 10),
      invoice_number: input.invoiceNumber?.trim() || null,
      invoiced_price_ars: input.invoicedPriceArs ?? null,
      difference_ars: diff,
      difference_reason: input.differenceReason?.trim() || null,
      notes: input.trackingNotes?.trim() || null,
      created_by: user.id,
    });
  }

  // Mover caso a 'tracking' si estaba en 'strategy_approved' y ya hay actividad
  if (pc.status === 'strategy_approved' && (input.trackingStatus || input.purchaseDate || input.invoiceNumber)) {
    await supabase.from('purchase_cases').update({ status: 'tracking' }).eq('id', ai.case_id);
  }

  revalidatePath(PATH);
  return { success: true };
}

// ── Consultas ──────────────────────────────────────────────────────────────

export async function createConsultation(input: {
  caseId: string;
  target: 'gerencia' | 'oficina_tecnica';
  consultationType?: string;
  message: string;
  budgetItemIds?: string[];
}) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  if (!input.message?.trim()) return { error: 'El mensaje es obligatorio' };

  const { error } = await supabase.from('purchase_consultations').insert({
    organization_id: orgId,
    case_id: input.caseId,
    target: input.target,
    consultation_type: input.consultationType?.trim() || null,
    message: input.message.trim(),
    budget_item_ids: input.budgetItemIds ?? [],
    created_by: user.id,
  });
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true };
}

export async function updateConsultationStatus(id: string, status: 'abierta' | 'respondida' | 'cerrada', response?: string) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const updates: Record<string, unknown> = { status };
  if (status !== 'abierta') {
    updates.resolved_at = new Date().toISOString();
    updates.resolved_by = user.id;
    if (response) updates.response = response.trim();
  }
  const { error } = await supabase.from('purchase_consultations')
    .update(updates).eq('id', id).eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(PATH);
  return { success: true };
}

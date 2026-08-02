'use server';

import { getActionCtx } from '@/lib/auth/getActionCtx';
import { netPriceArs } from '@/lib/money';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { freezeCaseLines } from './caseFreeze';
import type {
  CaseRow, CaseLineRow, CaseLineOriginRow, QuoteOptionRow, SelectionRow,
  ApprovedItemRow, ConsultationRow,
} from './types';

// Tanda C — Optimistic UI: las mutaciones NO hacen revalidatePath global.
// El cliente refleja la mutación de forma optimista y reconcilia con
// getCaseData() (reload acotado al caso afectado). La DB es la fuente de verdad.
//
// Tanda 1 (mig 059) — la unidad de trabajo del caso es la LÍNEA de la planilla
// congelada (purchase_case_lines): opciones, selecciones y aprobados cuelgan de
// line_id. La agrupación V1.3 por siblings desaparece (la consolidación es real).

// ── Casos ────────────────────────────────────────────────────────────────────

/** Crea (o devuelve) el caso de compra para una revisión aceptada y congela su
 *  planilla (explosión de compuestos + consolidación + referencia cotizada). */
export async function ensurePurchaseCase(projectId: string, revisionId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: rev } = await supabase
    .from('budget_revisions')
    .select('id, project_id, status, organization_id')
    .eq('id', revisionId).eq('organization_id', orgId).maybeSingle();
  if (!rev) return { error: 'Revisión no encontrada' };
  if (rev.project_id !== projectId) return { error: 'Revisión no pertenece al proyecto' };
  const ALLOWED = ['aceptada_cliente', 'aceptado'];
  if (!ALLOWED.includes(rev.status))
    return { error: 'La revisión no está habilitada para Compras B (sólo revisiones aceptadas por el cliente)' };

  let caseId: string;
  const { data: existing } = await supabase
    .from('purchase_cases').select('id').eq('revision_id', revisionId).maybeSingle();
  if (existing) {
    caseId = existing.id;
  } else {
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
    caseId = created.id;
  }

  // Congelar la planilla si aún no existe (idempotente). Cubre también los
  // casos creados antes de la mig 059.
  const frozen = await freezeCaseLines(supabase, orgId, caseId, revisionId);
  if (frozen.error) return { error: `No se pudo congelar la planilla: ${frozen.error}` };

  return { success: true, caseId };
}

/** Autorización urgente: permite trabajar tracking sin OK Gerencia formal. */
export async function setUrgentAuthorization(caseId: string, note: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const { error } = await supabase.from('purchase_cases')
    .update({
      urgent_authorization_at: new Date().toISOString(),
      urgent_authorization_by: user.id,
      urgent_authorization_note: note?.trim() || null,
    })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** Solicita revisión de estrategia a Gerencia. */
export async function requestStrategyReview(caseId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase.from('purchase_cases')
    .update({ status: 'strategy_review' })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

// ── Opciones de proveedor (3 slots por línea) ───────────────────────────────

type SaveOptionInput = {
  caseId: string;
  lineId: string;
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

export async function saveQuoteOption(input: SaveOptionInput) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  if (input.slot < 1 || input.slot > 3) return { error: 'slot inválido (1-3)' };

  const usdRate = input.currency === 'USD' ? (input.usdRate ?? null) : null;
  const netArs  = netPriceArs({ currency: input.currency, unitPrice: input.unitPrice, discountPct: input.discountPct, usdRate });

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    line_id: input.lineId,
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

  const { error } = await supabase
    .from('purchase_quote_options')
    .upsert(payload, { onConflict: 'case_id,line_id,slot' });
  if (error) return { error: error.message };
  return { success: true };
}

export async function deleteQuoteOption(optionId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase.from('purchase_quote_options')
    .delete().eq('id', optionId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

// ── Selección por línea ─────────────────────────────────────────────────────

export async function setItemSelection(input: {
  caseId: string;
  lineId: string;
  optionId: string | null;
  fixedManually: boolean;
  reason?: string | null;
  reasonText?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const VALID_REASONS = [
    'marca_obligatoria','mejor_plazo','proveedor_confiable',
    'urgencia','reemplazo_aprobado','promo_valida','otro',
  ];
  const reason = input.reason && VALID_REASONS.includes(input.reason) ? input.reason : null;

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    line_id: input.lineId,
    selected_option_id: input.optionId,
    fixed_manually: !!input.fixedManually,
    reason,
    reason_text: input.reasonText?.trim() || null,
  };
  const { error } = await supabase
    .from('purchase_item_selections')
    .upsert(payload, { onConflict: 'case_id,line_id' });
  if (error) return { error: error.message };
  return { success: true };
}

/** Aplica regla automática (menor precio o menor plazo) salvo líneas fijadas.
 *  V1.5: acepta globalUsdRate para recomputar net efectivo de slots USD que
 *  siguen al global (source='auto'); los override (source='manual') usan el
 *  rate stored. Si no se pasa globalUsdRate, cae al stored net_price_ars. */
export async function applyAutoRule(
  caseId: string,
  rule: 'min_price' | 'min_lead',
  globalUsdRate?: number | null,
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, line_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source')
    .eq('case_id', caseId).eq('organization_id', orgId).not('line_id', 'is', null);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('line_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.reason && s.line_id)
      .map((s) => s.line_id as string)
  );
  function effNet(o: { currency: string; unit_price: number; discount_pct: number; net_price_ars: number; usd_rate: number | null; usd_rate_source: string | null }): number {
    if (o.currency !== 'USD') return o.net_price_ars ?? 0;
    if (o.usd_rate_source === 'manual') return o.net_price_ars ?? 0; // override
    if (globalUsdRate == null) return o.net_price_ars ?? 0;
    // A12 — fuente única (§7): misma conversión USD que netPriceArs (redondea a centavos).
    return netPriceArs({ unitPrice: o.unit_price ?? 0, discountPct: o.discount_pct, currency: 'USD', usdRate: globalUsdRate });
  }
  const byLine: Record<string, { id: string; net: number; lead: number | null }[]> = {};
  for (const o of opts ?? []) {
    const key = o.line_id as string;
    if (!byLine[key]) byLine[key] = [];
    byLine[key].push({ id: o.id, net: effNet(o), lead: o.lead_time_days });
  }

  // P9 — un solo upsert batcheado (todo-o-nada, ver nota histórica).
  const rows: {
    organization_id: string; case_id: string; line_id: string;
    selected_option_id: string; fixed_manually: boolean;
    reason: null; reason_text: null;
  }[] = [];
  for (const [lineId, list] of Object.entries(byLine)) {
    if (fixed.has(lineId)) continue;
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
    rows.push({
      organization_id: orgId,
      case_id: caseId,
      line_id: lineId,
      selected_option_id: pick.id,
      fixed_manually: false,
      reason: null,
      reason_text: null,
    });
  }
  if (rows.length > 0) {
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert(rows, { onConflict: 'case_id,line_id' });
    if (error) return { error: error.message };
  }
  return { success: true, updated: rows.length };
}

/** V1.6: Equilibrio simple — elige menor precio salvo que la opción más rápida
 *  ahorre más de `thresholdDays` días vs la más barata. Sin scoring complejo. */
export async function applyEquilibrioRule(
  caseId: string,
  thresholdDays: number,
  globalUsdRate?: number | null,
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, line_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source')
    .eq('case_id', caseId).eq('organization_id', orgId).not('line_id', 'is', null);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('line_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.reason && s.line_id)
      .map((s) => s.line_id as string)
  );
  function effNet(o: { currency: string; unit_price: number; discount_pct: number; net_price_ars: number; usd_rate: number | null; usd_rate_source: string | null }): number {
    if (o.currency !== 'USD') return o.net_price_ars ?? 0;
    if (o.usd_rate_source === 'manual') return o.net_price_ars ?? 0;
    if (globalUsdRate == null) return o.net_price_ars ?? 0;
    return netPriceArs({ unitPrice: o.unit_price ?? 0, discountPct: o.discount_pct, currency: 'USD', usdRate: globalUsdRate });
  }
  const byLine: Record<string, { id: string; net: number; lead: number | null }[]> = {};
  for (const o of opts ?? []) {
    const key = o.line_id as string;
    if (!byLine[key]) byLine[key] = [];
    byLine[key].push({ id: o.id, net: effNet(o), lead: o.lead_time_days });
  }

  const thr = Math.max(0, thresholdDays | 0);
  const rows: {
    organization_id: string; case_id: string; line_id: string;
    selected_option_id: string; fixed_manually: boolean;
    reason: null; reason_text: null;
  }[] = [];
  for (const [lineId, list] of Object.entries(byLine)) {
    if (fixed.has(lineId)) continue;
    if (list.length === 0) continue;
    const cheapest = list.reduce((a, b) => (b.net > 0 && (a.net <= 0 || b.net < a.net) ? b : a));
    const withLead = list.filter((x) => x.lead != null);
    const fastest = withLead.length > 0
      ? withLead.reduce((a, b) => ((b.lead as number) < (a.lead as number) ? b : a))
      : null;
    let pick = cheapest;
    if (fastest && cheapest.lead != null && fastest.lead != null) {
      const daysSaved = (cheapest.lead as number) - (fastest.lead as number);
      if (daysSaved > thr) pick = fastest;
    }
    rows.push({
      organization_id: orgId,
      case_id: caseId,
      line_id: lineId,
      selected_option_id: pick.id,
      fixed_manually: false,
      reason: null,
      reason_text: null,
    });
  }
  if (rows.length > 0) {
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert(rows, { onConflict: 'case_id,line_id' });
    if (error) return { error: error.message };
  }
  return { success: true, updated: rows.length };
}

// ── Aprobación → snapshot inmutable ────────────────────────────────────────

/** Aprueba la estrategia y genera el snapshot inmutable por LÍNEA.
 *  La cantidad aprobada es qty_total de la línea (multiplicadores incluidos —
 *  cierra la deuda histórica de quantity_base sin multiplicar). */
export async function approveStrategy(caseId: string, globalUsdRate?: number | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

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
    .select('line_id, selected_option_id, reason, reason_text')
    .eq('case_id', caseId).eq('organization_id', orgId).not('line_id', 'is', null);
  const valid = (sels ?? []).filter((s) => s.selected_option_id && s.line_id);
  if (valid.length === 0) return { error: 'No hay líneas seleccionadas — cargá precios y elegí opciones primero' };

  const optIds  = valid.map((s) => s.selected_option_id!) as string[];
  const lineIds = valid.map((s) => s.line_id!) as string[];
  const [{ data: opts }, { data: lines }] = await Promise.all([
    supabase.from('purchase_quote_options')
      .select('id, supplier_id, supplier_name_snapshot, brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days')
      .in('id', optIds),
    supabase.from('purchase_case_lines')
      .select('id, catalog_item_id, designation, family_code, category_name, unit_symbol, qty_total')
      .in('id', lineIds),
  ]);

  const optMap  = new Map((opts ?? []).map((o) => [o.id, o]));
  const lineMap = new Map((lines ?? []).map((l) => [l.id, l]));

  const rows = valid.map((s) => {
    const o = optMap.get(s.selected_option_id!);
    const ln = lineMap.get(s.line_id!);
    if (!o || !ln) return null;
    // Rate efectivo (semántica V1.5): 'manual' = override → rate stored;
    // 'auto'/null = sigue al global vivo → globalUsdRate, fallback stored.
    let effectiveRate: number | null = null;
    let effectiveNetArs: number = o.net_price_ars ?? 0;
    if (o.currency === 'USD') {
      if (o.usd_rate_source === 'manual') {
        effectiveRate = o.usd_rate ?? null;
      } else {
        effectiveRate = (typeof globalUsdRate === 'number' && Number.isFinite(globalUsdRate))
          ? globalUsdRate
          : (o.usd_rate ?? null);
      }
      if (effectiveRate != null) {
        // §7 — fuente única (lib/money), mismo redondeo a centavos.
        effectiveNetArs = netPriceArs({
          unitPrice: o.unit_price ?? 0,
          discountPct: o.discount_pct,
          currency: 'USD',
          usdRate: effectiveRate,
        });
      }
    }
    return {
      organization_id: orgId,
      case_id: caseId,
      line_id: ln.id,
      budget_item_id: null,
      catalog_item_id: ln.catalog_item_id ?? null,
      designation_snapshot: ln.designation,
      family_code_snapshot: ln.family_code ?? null,
      category_name_snapshot: ln.category_name ?? null,
      unit_symbol_snapshot: ln.unit_symbol ?? null,
      quantity_approved: ln.qty_total,
      supplier_id_snapshot: o.supplier_id ?? null,
      supplier_name_snapshot: o.supplier_name_snapshot ?? null,
      brand_snapshot: o.brand ?? null,
      currency: o.currency,
      unit_price_approved: o.unit_price,
      discount_pct_approved: o.discount_pct,
      net_price_ars_approved: effectiveNetArs,
      usd_rate_used: effectiveRate,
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
  return { success: true, count: rows.length };
}

/** V1.8: Devuelve el caso desde Gerencia (strategy_review) a Compras B
 *  (pending_pricing) con comentario obligatorio. Trazabilidad case-level. */
export async function returnToCompras(caseId: string, comment: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const trimmed = (comment ?? '').trim();
  if (!trimmed) return { error: 'El comentario es obligatorio' };

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status, notes')
    .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Caso no encontrado' };

  if (pc.status !== 'strategy_review') {
    return { error: 'Sólo se puede devolver casos en revisión gerencial' };
  }

  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const traceLine = `[${stamp}] Devuelto a Compras (strategy_review → pending_pricing) por ${user.id}: ${trimmed}`;
  const newNotes = pc.notes ? `${pc.notes}\n${traceLine}` : traceLine;

  const { error } = await supabase
    .from('purchase_cases')
    .update({ status: 'pending_pricing', notes: newNotes })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** V1.7: Reabre la estrategia aprobada. NO requiere OK Gerencia previo,
 *  pero exige motivo y deja trazabilidad en `purchase_cases.notes`. */
export async function reopenStrategy(caseId: string, reason: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const trimmed = (reason ?? '').trim();
  if (!trimmed) return { error: 'El motivo de reapertura es obligatorio' };

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status, notes')
    .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Caso no encontrado' };

  const REOPENABLE = ['strategy_approved', 'tracking', 'closed'];
  if (!REOPENABLE.includes(pc.status)) {
    return { error: 'Sólo se puede reabrir un caso aprobado/tracking/cerrado' };
  }

  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const traceLine = `[${stamp}] Reabierta (${pc.status} → strategy_review) por ${user.id}: ${trimmed}`;
  const newNotes = pc.notes ? `${pc.notes}\n${traceLine}` : traceLine;

  const { error } = await supabase
    .from('purchase_cases')
    .update({
      status: 'strategy_review',
      notes: newNotes,
      approved_at: null,
      approved_by: null,
    })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };

  // Best-effort: evento por approved_item para trazabilidad operativa.
  const { data: items } = await supabase
    .from('purchase_approved_items')
    .select('id')
    .eq('case_id', caseId).eq('organization_id', orgId);
  if (items && items.length > 0) {
    const events = items.map((a) => ({
      organization_id: orgId,
      approved_item_id: a.id,
      status_to: null,
      event_date: new Date().toISOString().slice(0, 10),
      invoice_number: null,
      invoiced_price_ars: null,
      difference_ars: null,
      difference_reason: null,
      notes: `Estrategia reabierta: ${trimmed}`,
      created_by: user.id,
    }));
    await supabase.from('purchase_tracking_events').insert(events);
  }
  return { success: true, status: 'strategy_review' };
}

// ── Consultas (eje Gerencia↔Compras B; el hilo por ítem a OT llega en Tanda 3) ─

export async function createConsultation(input: {
  caseId: string;
  target: 'gerencia' | 'oficina_tecnica';
  consultationType?: string;
  message: string;
  budgetItemIds?: string[];
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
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
  return { success: true };
}

export async function updateConsultationStatus(id: string, status: 'abierta' | 'respondida' | 'cerrada', response?: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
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
  return { success: true };
}

// ── Reload acotado del caso (Tanda C) ──────────────────────────────────────
// Devuelve TODO lo scoped a un caso para que el cliente reconcilie su espejo
// local tras una mutación, sin recargar la página completa.

export type CaseDataBundle = {
  case: CaseRow | null;
  lines: CaseLineRow[];
  origins: CaseLineOriginRow[];
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
};

export async function getCaseData(
  caseId: string,
): Promise<{ error: string } | { success: true; data: CaseDataBundle }> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;

  // fetchAllRows en las colecciones que pueden superar el cap de 1000 filas de
  // PostgREST (CLAUDE.md §13): lines/origins crecen con la explosión de compuestos.
  const [
    { data: caseRow },
    { data: lines },
    { data: origins },
    { data: options },
    { data: selections },
    { data: approved },
    { data: consultations },
  ] = await Promise.all([
    supabase.from('purchase_cases')
      .select('id, project_id, revision_id, status, urgent_authorization_at, urgent_authorization_note, approved_at, notes')
      .eq('id', caseId).eq('organization_id', orgId).maybeSingle(),
    fetchAllRows<CaseLineRow>(() => supabase.from('purchase_case_lines')
      .select('id, case_id, catalog_item_id, designation, family_code, category_id, category_name, unit_symbol, brand, brand_locked, qty_total, ref_unit_price_ars, ref_maturity, ref_supplier_name, ref_currency, ref_unit_price_usd, ref_usd_rate, ref_price_date, is_component, display_order, notes')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<CaseLineOriginRow>(() => supabase.from('purchase_case_line_origins')
      .select('id, case_id, line_id, budget_item_id, origin_kind, composite_catalog_item_id, composite_designation, composite_qty, per_unit_qty, qty, ref_unit_price_ars')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<QuoteOptionRow>(() => supabase.from('purchase_quote_options')
      .select('id, case_id, line_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<SelectionRow>(() => supabase.from('purchase_item_selections')
      .select('id, case_id, line_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<ApprovedItemRow>(() => supabase.from('purchase_approved_items')
      .select('id, case_id, line_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_kind')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('approved_at', { ascending: false })),
    supabase.from('purchase_consultations')
      .select('id, case_id, target, consultation_type, message, budget_item_ids, status, response, created_at, resolved_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: false }),
  ]);

  const data: CaseDataBundle = {
    case: (caseRow ?? null) as CaseRow | null,
    lines: (lines ?? []) as CaseLineRow[],
    origins: (origins ?? []) as CaseLineOriginRow[],
    options: (options ?? []) as QuoteOptionRow[],
    selections: (selections ?? []) as SelectionRow[],
    approved: (approved ?? []) as ApprovedItemRow[],
    consultations: (consultations ?? []) as ConsultationRow[],
  };
  return { success: true as const, data };
}

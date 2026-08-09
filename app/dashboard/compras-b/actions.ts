'use server';

import { randomUUID } from 'crypto';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import { netPriceArs } from '@/lib/money';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import {
  ORDER_INVOICE_BUCKET, ORDER_INVOICE_MIME, ORDER_INVOICE_MAX_BYTES,
  ORDER_INVOICE_EXT_BY_MIME, signOrderInvoiceUrl,
} from '@/lib/orderInvoices';
import {
  CONSULTA_BUCKET, CONSULTA_MIME, CONSULTA_MAX_BYTES, CONSULTA_EXT_BY_MIME,
  COMPRAS_B_ATTACHMENTS_EMBED,
} from '@/lib/consultaAttachments';
import { monthKey } from '@/lib/priceIndex';
import { freezeCaseLines } from './caseFreeze';
import type {
  CaseRow, CaseLineRow, CaseLineOriginRow, QuoteOptionRow, SelectionRow,
  ApprovedItemRow, ConsultationRow, OrderRow, OrderItemRow, OrderArrivalRow,
  OrderInvoiceRow, LineMessageRow, LineMessageAttachmentRow,
  ApprovalRow, ApprovalLineRow, PriceIndexValueRow,
} from './types';
import type { SupabaseClient } from '@supabase/supabase-js';

// Reestructura B1 (mig 065): la unidad de aprobación es la ORDEN DE COMPRA
// (purchase_approvals) — aprobación PARCIAL de un subconjunto de líneas. Las
// líneas de órdenes en revisión o aprobadas quedan LOCKEADAS para edición de
// selección (siguen vivas para chat); el resto de la solicitud sigue editable.

/** Líneas lockeadas de un caso: las de órdenes en revisión o aprobadas.
 *  excludeApprovalId permite a Gerencia operar el subconjunto que revisa. */
async function lockedLineIds(
  supabase: SupabaseClient,
  orgId: string,
  caseId: string,
  excludeApprovalId?: string,
): Promise<Set<string>> {
  const { data: approvals } = await supabase
    .from('purchase_approvals')
    .select('id, status')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .in('status', ['review', 'approved']);
  const ids = (approvals ?? [])
    .filter((a) => a.id !== excludeApprovalId)
    .map((a) => a.id);
  if (ids.length === 0) return new Set();
  const { data: lines } = await supabase
    .from('purchase_approval_lines')
    .select('line_id')
    .in('approval_id', ids);
  return new Set((lines ?? []).map((l) => l.line_id as string));
}

/** Predicado de elegibilidad para las reglas automáticas: con scopeApprovalId
 *  (Gerencia sobre la orden EN REVISIÓN) el subconjunto se deriva SERVER-SIDE
 *  de purchase_approval_lines (guardian: el cliente no define el scope — sin
 *  puerta lateral hacia líneas de órdenes aprobadas); sin scope, todas las
 *  líneas de la solicitud salvo las lockeadas por órdenes. */
async function eligibleLineFilter(
  supabase: SupabaseClient,
  orgId: string,
  caseId: string,
  scopeApprovalId?: string,
): Promise<{ error: string } | ((lineId: string) => boolean)> {
  if (scopeApprovalId) {
    const { data: ap } = await supabase
      .from('purchase_approvals')
      .select('id, case_id, status')
      .eq('id', scopeApprovalId).eq('organization_id', orgId).maybeSingle();
    if (!ap || ap.case_id !== caseId) return { error: 'Orden no encontrada' };
    if (ap.status !== 'review') return { error: 'La orden no está en revisión' };
    const { data: apLines } = await supabase
      .from('purchase_approval_lines')
      .select('line_id')
      .eq('approval_id', scopeApprovalId).eq('organization_id', orgId);
    const scope = new Set((apLines ?? []).map((l) => l.line_id as string));
    return (id) => scope.has(id);
  }
  const locked = await lockedLineIds(supabase, orgId, caseId);
  return (id) => !locked.has(id);
}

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
    .select('id, project_id, status, organization_id, emitted_at')
    .eq('id', revisionId).eq('organization_id', orgId).maybeSingle();
  if (!rev) return { error: 'Revisión no encontrada' };
  if (rev.project_id !== projectId) return { error: 'Revisión no pertenece al proyecto' };
  const ALLOWED = ['aceptada_cliente', 'aceptado'];
  if (!ALLOWED.includes(rev.status))
    return { error: 'La revisión no está habilitada para Compras B (sólo revisiones aceptadas por el cliente)' };

  // T1 (mig 068) — MES BASE de la indexación: mes del congelamiento de la
  // cotización al ENVIARLA al cliente. `emitted_at` se reescribe en cada envío,
  // así que es el mes del ÚLTIMO envío congelado, que es lo que pide el modelo.
  // Sin emitted_at queda null: sin mes base no hay indexación y la UI lo dice
  // (nunca se adivina un mes).
  const baseIndexMonth = rev.emitted_at ? monthKey(new Date(rev.emitted_at)) : null;

  let caseId: string;
  const { data: existing } = await supabase
    .from('purchase_cases')
    .select('id, base_index_month')
    .eq('revision_id', revisionId).maybeSingle();
  if (existing) {
    caseId = existing.id;
    // Idempotente: completa el mes base de casos creados antes de la mig 068
    // (o de revisiones que se enviaron después de crearse el caso). Sólo
    // escribe donde está vacío — nunca pisa un mes base editado a mano.
    if (!existing.base_index_month && baseIndexMonth) {
      await supabase.from('purchase_cases')
        .update({ base_index_month: baseIndexMonth, base_index_month_source: 'cotizacion' })
        .eq('id', caseId).eq('organization_id', orgId);
    }
  } else {
    const { data: created, error } = await supabase
      .from('purchase_cases')
      .insert({
        organization_id: orgId,
        project_id: projectId,
        revision_id: revisionId,
        status: 'pending_pricing',
        created_by: user.id,
        base_index_month: baseIndexMonth,
        base_index_month_source: baseIndexMonth ? 'cotizacion' : null,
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

/** B1 — Solicita a Gerencia la aprobación de una ORDEN: el subconjunto de
 *  líneas con selección que aún no está en otra orden. Crea la aprobación en
 *  'review' y lockea esas líneas; el resto de la solicitud sigue editable.
 *  D1: una sola orden en revisión por vez (también garantizado en DB).
 *  C3 — scopeLineIds (selección por switches de Estrategia): la orden se
 *  genera SOLO con esas líneas; todas deben estar vivas y con selección de
 *  proveedor (si alguna tildada no tiene selección, error legible). */
export async function requestOrderApproval(caseId: string, scopeLineIds?: string[]) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status')
    .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Solicitud no encontrada' };
  if (pc.status === 'closed' || pc.status === 'superseded') {
    return { error: 'La solicitud está cerrada' };
  }

  const { data: pending } = await supabase
    .from('purchase_approvals')
    .select('id')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .eq('status', 'review')
    .maybeSingle();
  if (pending) return { error: 'Ya hay una orden en revisión de Gerencia — esperá su resolución' };

  const locked = await lockedLineIds(supabase, orgId, caseId);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('line_id, selected_option_id')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .not('line_id', 'is', null)
    .not('selected_option_id', 'is', null);
  const selectedLive = new Set(
    (sels ?? [])
      .map((s) => s.line_id as string)
      .filter((id) => !locked.has(id)),
  );
  let subset: string[];
  if (scopeLineIds && scopeLineIds.length > 0) {
    // C3 — el subconjunto lo define la selección de switches. Validaciones:
    // ninguna tildada puede estar lockeada ni sin selección de proveedor.
    const scoped = Array.from(new Set(scopeLineIds));
    const lockedTicked = scoped.filter((id) => locked.has(id));
    if (lockedTicked.length > 0) {
      return { error: 'Hay ítems tildados que ya están en órdenes — destildalos y volvé a intentar' };
    }
    const withoutSel = scoped.filter((id) => !selectedLive.has(id));
    if (withoutSel.length > 0) {
      return { error: `Hay ${withoutSel.length} ítem${withoutSel.length !== 1 ? 's' : ''} tildado${withoutSel.length !== 1 ? 's' : ''} sin proveedor seleccionado — elegí proveedor o destildalos` };
    }
    // Verificar que las líneas pertenezcan al caso (no se confía el scope del cliente).
    const { data: caseLines } = await supabase
      .from('purchase_case_lines')
      .select('id')
      .eq('case_id', caseId).eq('organization_id', orgId)
      .in('id', scoped);
    if ((caseLines ?? []).length !== scoped.length) {
      return { error: 'Alguna línea tildada no pertenece a la solicitud' };
    }
    subset = scoped;
  } else {
    subset = Array.from(selectedLive);
  }
  if (subset.length === 0) {
    return { error: 'No hay líneas con selección fuera de órdenes — elegí precios primero' };
  }

  const { data: approval, error: apErr } = await supabase
    .from('purchase_approvals')
    .insert({
      organization_id: orgId, case_id: caseId,
      status: 'review', requested_by: user.id,
    })
    .select('id, case_id, order_number, status, requested_at, approved_at, usd_rate_at_approval, return_comment, annul_reason, created_at')
    .single();
  if (apErr) return { error: apErr.message };

  const { error: lnErr } = await supabase
    .from('purchase_approval_lines')
    .insert(subset.map((lineId) => ({
      organization_id: orgId, case_id: caseId,
      approval_id: approval.id, line_id: lineId,
    })));
  if (lnErr) {
    // No dejar la aprobación vacía colgada.
    await supabase.from('purchase_approvals').delete().eq('id', approval.id);
    return { error: lnErr.message };
  }
  return { success: true, approval: approval as ApprovalRow, lineCount: subset.length };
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

  // Guardian/MP §8 — una línea dentro de una orden (en revisión o aprobada)
  // congeló su contexto de precios: el slot no se edita ni server-side (si no,
  // Gerencia aprobaría un número distinto del que está mirando).
  const locked = await lockedLineIds(supabase, orgId, input.caseId);
  if (locked.has(input.lineId)) {
    return { error: 'La línea está en una orden de compra — sus precios quedaron congelados' };
  }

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

  // Guardian/MP §8 — mismo lock que saveQuoteOption (la opción de una línea
  // en órdenes no se borra: es el contexto congelado de la aprobación).
  const { data: opt } = await supabase.from('purchase_quote_options')
    .select('id, case_id, line_id')
    .eq('id', optionId).eq('organization_id', orgId).maybeSingle();
  if (!opt) return { error: 'Opción no encontrada' };
  if (opt.line_id) {
    const locked = await lockedLineIds(supabase, orgId, opt.case_id);
    if (locked.has(opt.line_id)) {
      return { error: 'La línea está en una orden de compra — sus precios quedaron congelados' };
    }
  }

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
  const { supabase, user, orgId } = ctx;

  const VALID_REASONS = [
    'marca_obligatoria','mejor_plazo','proveedor_confiable',
    'urgencia','reemplazo_aprobado','promo_valida','otro',
  ];
  const reason = input.reason && VALID_REASONS.includes(input.reason) ? input.reason : null;

  // B1 — una línea dentro de una orden (en revisión o aprobada) no se re-elige.
  const locked = await lockedLineIds(supabase, orgId, input.caseId);
  if (locked.has(input.lineId)) {
    return { error: 'La línea ya está incluida en una orden de compra — no se puede re-seleccionar' };
  }

  // A1 (mig 064) — quién/cuándo fijó, automático: se estampa al PASAR a fijado
  // y se preserva mientras siga fijado (cargar el motivo después no re-sella);
  // al soltar el fijado se limpia.
  let fixedBy: string | null = null;
  let fixedAt: string | null = null;
  if (input.fixedManually) {
    const { data: prev } = await supabase
      .from('purchase_item_selections')
      .select('fixed_manually, fixed_by, fixed_at')
      .eq('case_id', input.caseId).eq('line_id', input.lineId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (prev?.fixed_manually && prev.fixed_at) {
      fixedBy = prev.fixed_by ?? user.id;
      fixedAt = prev.fixed_at;
    } else {
      fixedBy = user.id;
      fixedAt = new Date().toISOString();
    }
  }

  const payload = {
    organization_id: orgId,
    case_id: input.caseId,
    line_id: input.lineId,
    selected_option_id: input.optionId,
    fixed_manually: !!input.fixedManually,
    reason,
    reason_text: input.reasonText?.trim() || null,
    fixed_by: fixedBy,
    fixed_at: fixedAt,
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
 *  rate stored. Si no se pasa globalUsdRate, cae al stored net_price_ars.
 *  B1: nunca toca líneas dentro de órdenes (locked); scopeApprovalId acota la
 *  regla a la orden EN REVISIÓN (subconjunto derivado server-side). */
export async function applyAutoRule(
  caseId: string,
  rule: 'min_price' | 'min_lead',
  globalUsdRate?: number | null,
  scopeApprovalId?: string,
  scopeLineIds?: string[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const base = await eligibleLineFilter(supabase, orgId, caseId, scopeApprovalId);
  if (typeof base !== 'function') return base;
  // C3 — la selección por switches ACOTA (nunca amplía: se intersecta con la
  // elegibilidad server-side, las lockeadas siguen afuera).
  const scopeSet = scopeLineIds && scopeLineIds.length > 0 ? new Set(scopeLineIds) : null;
  const eligible = scopeSet ? (id: string) => base(id) && scopeSet.has(id) : base;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, line_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source')
    .eq('case_id', caseId).eq('organization_id', orgId).not('line_id', 'is', null);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('line_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  // A1 — fijado = fixed_manually (el motivo es opcional): la regla no lo pisa.
  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.line_id)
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
    reason: null; reason_text: null; fixed_by: null; fixed_at: null;
  }[] = [];
  for (const [lineId, list] of Object.entries(byLine)) {
    if (!eligible(lineId)) continue;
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
      fixed_by: null,
      fixed_at: null,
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
 *  ahorre más de `thresholdDays` días vs la más barata. Sin scoring complejo.
 *  B1: mismo scope/lock que applyAutoRule. */
export async function applyEquilibrioRule(
  caseId: string,
  thresholdDays: number,
  globalUsdRate?: number | null,
  scopeApprovalId?: string,
  scopeLineIds?: string[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const base = await eligibleLineFilter(supabase, orgId, caseId, scopeApprovalId);
  if (typeof base !== 'function') return base;
  // C3 — mismo scope por switches que applyAutoRule (acota, nunca amplía).
  const scopeSet = scopeLineIds && scopeLineIds.length > 0 ? new Set(scopeLineIds) : null;
  const eligible = scopeSet ? (id: string) => base(id) && scopeSet.has(id) : base;

  const { data: opts } = await supabase
    .from('purchase_quote_options')
    .select('id, line_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source')
    .eq('case_id', caseId).eq('organization_id', orgId).not('line_id', 'is', null);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('line_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  // A1 — fijado = fixed_manually (el motivo es opcional): la regla no lo pisa.
  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.line_id)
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
    reason: null; reason_text: null; fixed_by: null; fixed_at: null;
  }[] = [];
  for (const [lineId, list] of Object.entries(byLine)) {
    if (!eligible(lineId)) continue;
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
      fixed_by: null,
      fixed_at: null,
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

/** Á3.9 — limpia las selecciones del caso. respectFixed=true conserva los
 *  ítems fijados manualmente (A1: fixed_manually, motivo opcional — misma
 *  definición que las reglas automáticas); false limpia todo, incluidos fijados. */
export async function clearCaseSelections(caseId: string, respectFixed: boolean) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // B1 — las líneas dentro de órdenes (en revisión/aprobadas) no se limpian:
  // su selección quedó congelada con la orden.
  const locked = await lockedLineIds(supabase, orgId, caseId);

  let q = supabase
    .from('purchase_item_selections')
    .update({ selected_option_id: null, fixed_manually: false, reason: null, reason_text: null, fixed_by: null, fixed_at: null })
    .eq('case_id', caseId)
    .eq('organization_id', orgId);
  if (locked.size > 0) {
    q = q.not('line_id', 'in', `(${Array.from(locked).join(',')})`);
  }
  if (respectFixed) {
    // A1 — fijado = fixed_manually (igual que applyAutoRule): se limpia sólo
    // lo NO fijado.
    q = q.eq('fixed_manually', false);
  }
  const { error } = await q;
  if (error) return { error: error.message };
  return { success: true };
}

// ── Aprobación de ORDEN → snapshot inmutable del subconjunto ───────────────

/** B1 — Aprueba una ORDEN en revisión: congela el snapshot por LÍNEA de su
 *  subconjunto (cantidad = qty_total, multiplicadores incluidos), le asigna
 *  el Nº de orden ("al aprobarse se crea la Orden 01") y estampa el dólar del
 *  momento. NO toca las órdenes previas ni el resto de la solicitud. */
export async function approveOrder(approvalId: string, globalUsdRate?: number | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'review') return { error: 'La orden no está en revisión de Gerencia' };
  const caseId = ap.case_id;

  const { data: apLines } = await supabase
    .from('purchase_approval_lines')
    .select('line_id')
    .eq('approval_id', approvalId).eq('organization_id', orgId);
  const subsetIds = (apLines ?? []).map((l) => l.line_id as string);
  if (subsetIds.length === 0) return { error: 'La orden no tiene líneas' };

  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('line_id, selected_option_id, reason, reason_text')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .in('line_id', subsetIds);
  const valid = (sels ?? []).filter((s) => s.selected_option_id && s.line_id);
  if (valid.length === 0) return { error: 'No hay líneas con selección en la orden' };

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
      approval_id: approvalId,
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

  // Nº de orden = siguiente entre las ya aprobadas del caso.
  const { data: lastNum } = await supabase
    .from('purchase_approvals')
    .select('order_number')
    .eq('case_id', caseId).eq('organization_id', orgId)
    .not('order_number', 'is', null)
    .order('order_number', { ascending: false })
    .limit(1).maybeSingle();
  const orderNumber = (lastNum?.order_number ?? 0) + 1;

  // Snapshot de ESTA orden (por robustez, limpiar restos de un intento previo
  // de la misma aprobación; las órdenes previas NO se tocan).
  await supabase.from('purchase_approved_items').delete().eq('approval_id', approvalId);
  const { error: insErr } = await supabase.from('purchase_approved_items').insert(rows);
  if (insErr) return { error: insErr.message };

  const effectiveGlobal = typeof globalUsdRate === 'number' && Number.isFinite(globalUsdRate)
    ? globalUsdRate : null;
  const nowIso = new Date().toISOString();
  const { error: apErr } = await supabase
    .from('purchase_approvals')
    .update({
      status: 'approved', order_number: orderNumber,
      approved_at: nowIso, approved_by: user.id,
      usd_rate_at_approval: effectiveGlobal,
    })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (apErr) return { error: apErr.message };

  // La solicitud con ≥1 orden aprobada queda en seguimiento (el resto de sus
  // líneas sigue vivo y editable — el lock es POR LÍNEA, no global).
  const { error: updErr } = await supabase.from('purchase_cases')
    .update({ status: 'tracking', approved_at: nowIso, approved_by: user.id })
    .eq('id', caseId).eq('organization_id', orgId)
    .not('status', 'in', '(closed,superseded)');
  if (updErr) return { error: updErr.message };
  return { success: true, count: rows.length, orderNumber };
}

/** B1 — Gerencia devuelve una ORDEN en revisión con comentario obligatorio:
 *  status 'returned' (libera sus líneas para seguir trabajando) + traza en las
 *  notas de la solicitud. La solicitud no cambia de estado. */
export async function returnOrder(approvalId: string, comment: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const trimmed = (comment ?? '').trim();
  if (!trimmed) return { error: 'El comentario es obligatorio' };

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'review') return { error: 'Sólo se puede devolver una orden en revisión' };

  const { error } = await supabase
    .from('purchase_approvals')
    .update({ status: 'returned', return_comment: trimmed })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (error) return { error: error.message };

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, notes')
    .eq('id', ap.case_id).eq('organization_id', orgId).maybeSingle();
  if (pc) {
    const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
    const traceLine = `[${stamp}] Orden devuelta por Gerencia (${user.id}): ${trimmed}`;
    await supabase.from('purchase_cases')
      .update({ notes: pc.notes ? `${pc.notes}\n${traceLine}` : traceLine })
      .eq('id', pc.id).eq('organization_id', orgId);
  }
  return { success: true };
}

/** D2 — Anula una ORDEN aprobada (reemplaza al reopenStrategy global): sólo
 *  si no tiene pedidos; exige motivo; devuelve sus líneas a vivas (el lock se
 *  deriva de status 'approved'/'review', así que basta el cambio de status).
 *  El snapshot queda como historial (los consumidores filtran por órdenes
 *  aprobadas); trazabilidad en notas + purchase_tracking_events. */
export async function annulOrder(approvalId: string, reason: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const trimmed = (reason ?? '').trim();
  if (!trimmed) return { error: 'El motivo de anulación es obligatorio' };

  const { data: ap } = await supabase
    .from('purchase_approvals')
    .select('id, case_id, status, order_number')
    .eq('id', approvalId).eq('organization_id', orgId).maybeSingle();
  if (!ap) return { error: 'Orden no encontrada' };
  if (ap.status !== 'approved') return { error: 'Sólo se puede anular una orden aprobada' };

  const { data: linkedOrders } = await supabase
    .from('purchase_orders')
    .select('id')
    .eq('approval_id', approvalId).eq('organization_id', orgId)
    .limit(1);
  if ((linkedOrders ?? []).length > 0) {
    return { error: 'La orden tiene pedidos generados — eliminá los pedidos antes de anularla' };
  }

  const { error } = await supabase
    .from('purchase_approvals')
    .update({ status: 'annulled', annul_reason: trimmed })
    .eq('id', approvalId).eq('organization_id', orgId);
  if (error) return { error: error.message };

  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const traceLine = `[${stamp}] Orden ${ap.order_number != null ? String(ap.order_number).padStart(2, '0') : '—'} ANULADA por ${user.id}: ${trimmed}`;
  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status, notes')
    .eq('id', ap.case_id).eq('organization_id', orgId).maybeSingle();
  if (pc) {
    // Si era la única orden aprobada, la solicitud vuelve a carga de precios.
    const { data: remaining } = await supabase
      .from('purchase_approvals')
      .select('id')
      .eq('case_id', ap.case_id).eq('organization_id', orgId)
      .eq('status', 'approved')
      .limit(1);
    const patch: Record<string, unknown> = { notes: pc.notes ? `${pc.notes}\n${traceLine}` : traceLine };
    if ((remaining ?? []).length === 0 && pc.status === 'tracking') {
      patch.status = 'pending_pricing';
      patch.approved_at = null;
      patch.approved_by = null;
    }
    await supabase.from('purchase_cases')
      .update(patch)
      .eq('id', pc.id).eq('organization_id', orgId);
  }

  // Best-effort: evento por approved_item de la orden (trazabilidad operativa).
  const { data: items } = await supabase
    .from('purchase_approved_items')
    .select('id')
    .eq('approval_id', approvalId).eq('organization_id', orgId);
  if (items && items.length > 0) {
    await supabase.from('purchase_tracking_events').insert(items.map((a) => ({
      organization_id: orgId,
      approved_item_id: a.id,
      status_to: null,
      event_date: new Date().toISOString().slice(0, 10),
      invoice_number: null,
      invoiced_price_ars: null,
      difference_ars: null,
      difference_reason: null,
      notes: `Orden anulada: ${trimmed}`,
      created_by: user.id,
    })));
  }
  return { success: true };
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

// ── Órdenes de compra (Tanda 2, mig 061) ────────────────────────────────────
// Reglas: los campos opcionales NUNCA bloquean; las llegadas restan del
// pendiente y son SIEMPRE reversibles (delete de la fila); el estado de la
// orden es derivado en la app. La alerta de proveedor distinto al aprobado es
// puro display (no se persiste).

const ORDER_OPERATIVE_STATUSES = ['strategy_approved', 'tracking'];

/** Crea una orden de compra con ítems (cantidades parciales o totales del
 *  pendiente). Valida contra el pendiente real; el primer uso pasa el caso a
 *  'tracking' (compra en curso). */
export async function createPurchaseOrder(input: {
  caseId: string;
  supplierId?: string | null;
  supplierName?: string;
  expectedDate?: string | null;
  notes?: string;
  items: { approvedItemId: string; lineId?: string | null; qty: number }[];
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  if (!input.items?.length) return { error: 'Elegí al menos un ítem para el pedido' };
  for (const it of input.items) {
    if (!(it.qty > 0)) return { error: 'Las cantidades del pedido deben ser mayores a 0' };
  }

  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status')
    .eq('id', input.caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Solicitud no encontrada' };
  if (!ORDER_OPERATIVE_STATUSES.includes(pc.status)) {
    return { error: 'Los pedidos se generan sobre órdenes de compra aprobadas' };
  }

  // Pendiente real por ítem aprobado (aprobado − ya pedido en otros pedidos).
  const approvedIds = input.items.map((i) => i.approvedItemId);
  const [{ data: approvedRows }, { data: existingItems }] = await Promise.all([
    supabase.from('purchase_approved_items')
      .select('id, line_id, approval_id, quantity_approved, designation_snapshot')
      .in('id', approvedIds).eq('case_id', input.caseId).eq('organization_id', orgId),
    supabase.from('purchase_order_items')
      .select('approved_item_id, qty_ordered')
      .in('approved_item_id', approvedIds).eq('organization_id', orgId),
  ]);
  const approvedMap = new Map((approvedRows ?? []).map((a) => [a.id, a]));

  // B1 — sólo se piden ítems de ÓRDENES aprobadas (anuladas quedan afuera).
  const approvalIds = Array.from(new Set(
    (approvedRows ?? []).map((a) => a.approval_id).filter((x): x is string => !!x),
  ));
  if (approvalIds.length > 0) {
    const { data: aps } = await supabase
      .from('purchase_approvals')
      .select('id, status')
      .in('id', approvalIds).eq('organization_id', orgId);
    const bad = (aps ?? []).find((a) => a.status !== 'approved');
    if (bad) return { error: 'Alguno de los ítems pertenece a una orden anulada o no aprobada' };
  }
  // El pedido cuelga de la orden de sus ítems (una sola en el flujo nuevo;
  // null si ítems legacy mezclados — la UI de la pestaña 3 lo garantiza).
  const orderApprovalId = approvalIds.length === 1 ? approvalIds[0] : null;
  const ordered = new Map<string, number>();
  for (const e of existingItems ?? []) {
    ordered.set(e.approved_item_id, (ordered.get(e.approved_item_id) ?? 0) + Number(e.qty_ordered));
  }
  for (const it of input.items) {
    const a = approvedMap.get(it.approvedItemId);
    if (!a) return { error: 'Ítem aprobado no encontrado en el caso' };
    const pending = Number(a.quantity_approved) - (ordered.get(it.approvedItemId) ?? 0);
    if (it.qty > pending + 1e-9) {
      return { error: `"${a.designation_snapshot}": la cantidad supera el pendiente (${pending})` };
    }
  }

  // Nº secuencial por caso.
  const { data: last } = await supabase
    .from('purchase_orders')
    .select('order_number')
    .eq('case_id', input.caseId).eq('organization_id', orgId)
    .order('order_number', { ascending: false })
    .limit(1).maybeSingle();
  const orderNumber = (last?.order_number ?? 0) + 1;

  const { data: order, error: ordErr } = await supabase
    .from('purchase_orders')
    .insert({
      organization_id: orgId,
      case_id: input.caseId,
      order_number: orderNumber,
      approval_id: orderApprovalId,
      supplier_id: input.supplierId || null,
      supplier_name: input.supplierName?.trim() || null,
      expected_date: input.expectedDate || null,
      notes: input.notes?.trim() || null,
      created_by: user.id,
    })
    .select('id, case_id, order_number, approval_id, supplier_id, supplier_name, expected_date, notes, real_total_ars, paid_at, real_supplier_id, real_supplier_name, created_at')
    .single();
  if (ordErr) return { error: ordErr.message };

  const itemRows = input.items.map((it) => ({
    organization_id: orgId,
    order_id: order.id,
    approved_item_id: it.approvedItemId,
    line_id: it.lineId ?? approvedMap.get(it.approvedItemId)?.line_id ?? null,
    qty_ordered: it.qty,
  }));
  const { error: itErr } = await supabase.from('purchase_order_items').insert(itemRows);
  if (itErr) {
    // No dejar la orden vacía colgada.
    await supabase.from('purchase_orders').delete().eq('id', order.id);
    return { error: itErr.message };
  }

  if (pc.status === 'strategy_approved') {
    await supabase.from('purchase_cases')
      .update({ status: 'tracking' })
      .eq('id', input.caseId).eq('organization_id', orgId);
  }
  return { success: true, order: order as OrderRow };
}

/** Edita los campos opcionales del pedido (fecha esperada, notas, total real
 *  legacy y — D3 — el "proveedor real"). Nunca bloquean; vacío = null. */
export async function updateOrderMeta(orderId: string, patch: {
  expectedDate?: string | null;
  notes?: string | null;
  realTotalArs?: number | null;
  realSupplierId?: string | null;
  realSupplierName?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const updates: Record<string, unknown> = {};
  if ('expectedDate' in patch) updates.expected_date = patch.expectedDate || null;
  if ('notes' in patch) updates.notes = patch.notes?.trim() || null;
  if ('realTotalArs' in patch) {
    updates.real_total_ars = (patch.realTotalArs != null && Number.isFinite(patch.realTotalArs))
      ? patch.realTotalArs : null;
  }
  // D3 — proveedor REAL opcional del pedido (editable después de crear; si
  // difiere del aprobado, la UI lo señaliza — misma alerta consciente).
  if ('realSupplierId' in patch) updates.real_supplier_id = patch.realSupplierId || null;
  if ('realSupplierName' in patch) updates.real_supplier_name = patch.realSupplierName?.trim() || null;
  if (Object.keys(updates).length === 0) return { success: true };
  const { error } = await supabase.from('purchase_orders')
    .update(updates).eq('id', orderId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** B6 — evento de PAGO del pedido (no derivable de llegadas). Reversible:
 *  paid=false lo desmarca (los precios reales cargados se conservan —
 *  campos corregibles, sin bloqueos duros). */
export async function setOrderPaid(orderId: string, paid: boolean) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const { error } = await supabase.from('purchase_orders')
    .update(paid
      ? { paid_at: new Date().toISOString(), paid_by: user.id }
      : { paid_at: null, paid_by: null })
    .eq('id', orderId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** B6 — reprecio POR ÍTEM del pedido: precio unitario real pagado (null =
 *  se mantuvo el aprobado). Editable después; la diferencia alimenta la
 *  pestaña "Resumen de compra". C6 — el panel de Pago carga además el
 *  PROVEEDOR REAL por ítem (null = igual al aprobado; distinto = señal
 *  "≠ aprobado"). Valida que los ítems pertenezcan al pedido. */
export async function saveOrderReprices(
  orderId: string,
  rows: { orderItemId: string; realUnitPriceArs: number | null; realSupplierName?: string | null }[],
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (rows.length === 0) return { success: true };

  const { data: items } = await supabase
    .from('purchase_order_items')
    .select('id')
    .eq('order_id', orderId).eq('organization_id', orgId);
  const valid = new Set((items ?? []).map((i) => i.id));
  for (const r of rows) {
    if (!valid.has(r.orderItemId)) return { error: 'Ítem no pertenece al pedido' };
    const v = r.realUnitPriceArs;
    if (v != null && (!Number.isFinite(v) || v < 0)) return { error: 'Precio real inválido' };
  }
  for (const r of rows) {
    const patch: Record<string, unknown> = { real_unit_price_ars: r.realUnitPriceArs };
    if ('realSupplierName' in r) patch.real_supplier_name = r.realSupplierName?.trim() || null;
    const { error } = await supabase
      .from('purchase_order_items')
      .update(patch)
      .eq('id', r.orderItemId).eq('organization_id', orgId);
    if (error) return { error: error.message };
  }
  return { success: true };
}

/** C6 — días de entrega editables por ítem del pedido (null = usar el plazo
 *  del proveedor aprobado). Nunca bloquea. */
export async function setOrderItemDelivery(orderItemId: string, deliveryDays: number | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (deliveryDays != null && (!Number.isInteger(deliveryDays) || deliveryDays < 0)) {
    return { error: 'Días de entrega inválidos' };
  }
  const { error } = await supabase
    .from('purchase_order_items')
    .update({ delivery_days: deliveryDays })
    .eq('id', orderItemId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** C6 — resolución sin entrega de un ítem del pedido: 'cancelado' o 'devuelto'
 *  con nota opcional (kind=null la deshace). No afecta los cálculos del resto;
 *  habilita el cierre del pedido (etapa Listo). */
export async function setOrderItemResolution(
  orderItemId: string,
  kind: 'cancelado' | 'devuelto' | null,
  note?: string,
) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('purchase_order_items')
    .update(kind
      ? { cancelled_at: new Date().toISOString(), cancel_kind: kind, cancel_note: note?.trim() || null }
      : { cancelled_at: null, cancel_kind: null, cancel_note: null })
    .eq('id', orderItemId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** Elimina una orden completa: sus ítems vuelven al pendiente (cascade borra
 *  ítems/llegadas/facturas; los archivos del bucket se limpian primero). */
export async function deletePurchaseOrder(orderId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Guardian — un pedido PAGADO no se elimina (borraría el evento de pago y
  // los reprecios que alimentan el Resumen de compra): deshacer el pago antes.
  const { data: ord } = await supabase
    .from('purchase_orders')
    .select('id, paid_at')
    .eq('id', orderId).eq('organization_id', orgId).maybeSingle();
  if (!ord) return { error: 'Pedido no encontrado' };
  if (ord.paid_at) {
    return { error: 'El pedido está pagado — deshacé el pago antes de eliminarlo' };
  }

  const { data: invoices } = await supabase
    .from('purchase_order_invoices')
    .select('storage_path')
    .eq('order_id', orderId).eq('organization_id', orgId);
  const paths = (invoices ?? []).map((i) => i.storage_path).filter(Boolean);
  if (paths.length > 0) {
    await supabase.storage.from(ORDER_INVOICE_BUCKET).remove(paths);
  }

  const { error } = await supabase.from('purchase_orders')
    .delete().eq('id', orderId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** Registra una llegada (resta del pendiente del ítem de orden). Valida contra
 *  lo que falta llegar; la fecha es opcional (default hoy). */
export async function addOrderArrival(input: {
  orderItemId: string;
  qty: number;
  arrivedOn?: string | null;
  note?: string;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  if (!(input.qty > 0)) return { error: 'La cantidad llegada debe ser mayor a 0' };

  const [{ data: item }, { data: arrivals }] = await Promise.all([
    supabase.from('purchase_order_items')
      .select('id, qty_ordered')
      .eq('id', input.orderItemId).eq('organization_id', orgId).maybeSingle(),
    supabase.from('purchase_order_arrivals')
      .select('qty_arrived')
      .eq('order_item_id', input.orderItemId).eq('organization_id', orgId),
  ]);
  if (!item) return { error: 'Ítem de orden no encontrado' };
  const got = (arrivals ?? []).reduce((s, a) => s + Number(a.qty_arrived), 0);
  const missing = Number(item.qty_ordered) - got;
  if (input.qty > missing + 1e-9) {
    return { error: `La llegada supera lo pendiente de la orden (${missing})` };
  }

  const { data: row, error } = await supabase
    .from('purchase_order_arrivals')
    .insert({
      organization_id: orgId,
      order_item_id: input.orderItemId,
      qty_arrived: input.qty,
      arrived_on: input.arrivedOn || new Date().toISOString().slice(0, 10),
      note: input.note?.trim() || null,
      created_by: user.id,
    })
    .select('id, order_item_id, qty_arrived, arrived_on, note, created_at')
    .single();
  if (error) return { error: error.message };
  return { success: true, arrival: row as OrderArrivalRow };
}

/** Deshace una llegada (SIEMPRE reversible): el pendiente se restituye. */
export async function deleteOrderArrival(arrivalId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase.from('purchase_order_arrivals')
    .delete().eq('id', arrivalId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** Adjunta una o más facturas (imagen/PDF ≤ 8 MB) a un pedido. El número de
 *  factura es opcional y aplica a los archivos de esta subida. C6 — el adjunto
 *  puede asociarse a un ítem específico del pedido (orderItemId; vacío = al
 *  pedido entero). */
export async function uploadOrderInvoice(formData: FormData): Promise<
  { error: string } | { success: true; invoices: OrderInvoiceRow[] }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, user, orgId } = ctx;

  const orderId = String(formData.get('orderId') ?? '');
  if (!orderId) return { error: 'Falta la orden' };
  const invoiceNumber = String(formData.get('invoiceNumber') ?? '').trim() || null;
  const orderItemId = String(formData.get('orderItemId') ?? '').trim() || null;
  const files = formData.getAll('files').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  if (files.length === 0) return { error: 'Adjuntá al menos un archivo' };
  for (const f of files) {
    if (!ORDER_INVOICE_MIME.has(f.type)) return { error: `Tipo no permitido: ${f.name} (sólo imagen o PDF)` };
    if (f.size > ORDER_INVOICE_MAX_BYTES) return { error: `"${f.name}" supera el máximo de 8 MB` };
  }

  const { data: order } = await supabase
    .from('purchase_orders')
    .select('id')
    .eq('id', orderId).eq('organization_id', orgId).maybeSingle();
  if (!order) return { error: 'Orden no encontrada' };

  // C6 — el ítem asociado debe pertenecer al pedido (no se confía el par).
  if (orderItemId) {
    const { data: item } = await supabase
      .from('purchase_order_items')
      .select('id, order_id')
      .eq('id', orderItemId).eq('organization_id', orgId).maybeSingle();
    if (!item || item.order_id !== orderId) return { error: 'El ítem asociado no pertenece al pedido' };
  }

  const inserted: OrderInvoiceRow[] = [];
  for (const f of files) {
    const ext = ORDER_INVOICE_EXT_BY_MIME[f.type] ?? 'bin';
    const path = `${orgId}/${orderId}/${randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(ORDER_INVOICE_BUCKET)
      .upload(path, f, { contentType: f.type, upsert: false });
    if (upErr) return { error: `No se pudo subir ${f.name}: ${upErr.message}` };
    const { data: row, error: rowErr } = await supabase
      .from('purchase_order_invoices')
      .insert({
        organization_id: orgId, order_id: orderId, order_item_id: orderItemId,
        storage_path: path,
        file_name: f.name, mime_type: f.type, size_bytes: f.size,
        invoice_number: invoiceNumber, created_by: user.id,
      })
      .select('id, order_id, order_item_id, storage_path, file_name, mime_type, size_bytes, invoice_number, created_at')
      .single();
    if (rowErr) return { error: rowErr.message };
    inserted.push(row as OrderInvoiceRow);
  }
  return { success: true, invoices: inserted };
}

/** Quita una factura adjunta (fila + archivo del bucket). */
export async function deleteOrderInvoice(invoiceId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { data: inv } = await supabase
    .from('purchase_order_invoices')
    .select('id, storage_path')
    .eq('id', invoiceId).eq('organization_id', orgId).maybeSingle();
  if (!inv) return { error: 'Factura no encontrada' };
  if (inv.storage_path) {
    await supabase.storage.from(ORDER_INVOICE_BUCKET).remove([inv.storage_path]);
  }
  const { error } = await supabase.from('purchase_order_invoices')
    .delete().eq('id', invoiceId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** URL firmada (1 h) de una factura — carga perezosa al tocar el chip. */
export async function getOrderInvoiceUrl(invoiceId: string): Promise<
  { error: string } | { success: true; url: string }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;
  const { data: inv } = await supabase
    .from('purchase_order_invoices')
    .select('storage_path')
    .eq('id', invoiceId).eq('organization_id', orgId).maybeSingle();
  if (!inv) return { error: 'Factura no encontrada' };
  const url = await signOrderInvoiceUrl(supabase, inv.storage_path);
  if (!url) return { error: 'No se pudo firmar la URL de la factura' };
  return { success: true, url };
}

// ── Hilo por línea Compras B ↔ OT (Tanda 3, mig 062) ────────────────────────
// Compras B pregunta parado en la línea de la planilla; OT responde desde la
// pestaña espejo de la revisión. Texto solo (los adjuntos del hilo 052 se
// suman si el uso lo pide). Realtime publicado — el otro lado lo ve en vivo.

/** Compras B escribe un mensaje en el hilo de una línea. El case_id se deriva
 *  de la línea (no se confía el par del cliente — mismo criterio que el lado OT). */
/** A4 (mig 064) — mensaje del hilo por línea con adjuntos opcionales (imagen/
 *  PDF ≤ 8 MB, bucket compartido `consulta-adjuntos`, patrón postConsultaMessage
 *  de Compras A). FormData: caseId, lineId, body, files[]. Devuelve el mensaje
 *  con los adjuntos y sus URLs firmadas listas para mostrar. */
export async function postCaseLineMessage(formData: FormData): Promise<
  { error: string } | { success: true; message: LineMessageRow }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, user, orgId } = ctx;

  const caseId = String(formData.get('caseId') ?? '');
  const lineId = String(formData.get('lineId') ?? '');
  if (!caseId || !lineId) return { error: 'Falta la línea de la consulta' };
  const text = String(formData.get('body') ?? '').trim();
  const files = formData.getAll('files').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  if (!text && files.length === 0) return { error: 'Escribí un mensaje o adjuntá un archivo' };
  for (const f of files) {
    if (!CONSULTA_MIME.has(f.type)) return { error: `Tipo no permitido: ${f.name} (sólo imagen o PDF)` };
    if (f.size > CONSULTA_MAX_BYTES) return { error: `"${f.name}" supera el máximo de 8 MB` };
  }

  const { data: line } = await supabase
    .from('purchase_case_lines')
    .select('id, case_id')
    .eq('id', lineId).eq('organization_id', orgId).maybeSingle();
  if (!line) return { error: 'Línea no encontrada' };
  if (line.case_id !== caseId) return { error: 'La línea no pertenece al caso' };

  const { data: row, error } = await supabase
    .from('purchase_line_messages')
    .insert({
      organization_id: orgId, case_id: line.case_id, line_id: lineId,
      author_role: 'compras_b', author_id: user.id, body: text,
    })
    .select('id, case_id, line_id, author_role, body, created_at')
    .single();
  if (error) return { error: error.message };

  const attachments: LineMessageAttachmentRow[] = [];
  for (const f of files) {
    const ext = CONSULTA_EXT_BY_MIME[f.type] ?? 'bin';
    const path = `${orgId}/${row.id}/${randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(CONSULTA_BUCKET)
      .upload(path, f, { contentType: f.type, upsert: false });
    if (upErr) return { error: `No se pudo subir ${f.name}: ${upErr.message}` };
    const { data: att, error: attErr } = await supabase
      .from('purchase_line_message_attachments')
      .insert({
        organization_id: orgId, message_id: row.id, storage_path: path,
        file_name: f.name, mime_type: f.type, size_bytes: f.size,
      })
      .select('id')
      .single();
    if (attErr) return { error: attErr.message };
    const { data: signed } = await supabase.storage.from(CONSULTA_BUCKET).createSignedUrl(path, 3600);
    attachments.push({
      id: att.id, file_name: f.name, mime_type: f.type, storage_path: path,
      url: signed?.signedUrl ?? null,
    });
  }

  // Escribir también sella la lectura propia (lo propio nunca cuenta como no-leído).
  await supabase.from('purchase_case_lines')
    .update({ last_read_compras_b_at: new Date().toISOString() })
    .eq('id', lineId).eq('organization_id', orgId);
  return { success: true, message: { ...(row as LineMessageRow), attachments } };
}

/** URL firmada (1 h) de un adjunto ya guardado del hilo por línea — carga
 *  perezosa al tocar el chip. La consumen ambos lados (Compras B y OT). */
export async function getLineAttachmentUrl(attachmentId: string): Promise<
  { error: string } | { success: true; url: string }
> {
  const ctx = await getActionCtx(); if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;
  const { data, error } = await supabase
    .from('purchase_line_message_attachments')
    .select('storage_path')
    .eq('id', attachmentId)
    .eq('organization_id', orgId)
    .single();
  if (error || !data) return { error: error?.message ?? 'Adjunto no encontrado' };
  const { data: signed, error: sErr } = await supabase.storage
    .from(CONSULTA_BUCKET)
    .createSignedUrl(data.storage_path, 3600);
  if (sErr || !signed) return { error: sErr?.message ?? 'No se pudo generar el enlace' };
  return { success: true, url: signed.signedUrl };
}

/** Compras B leyó el hilo de una línea: sella la lectura (contador a 0).
 *  Sin revalidate: leer no cambia datos para otros; el cliente apaga optimista. */
export async function markLineReadComprasB(lineIds: string[]) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  if (lineIds.length === 0) return { success: true };
  const { error } = await supabase
    .from('purchase_case_lines')
    .update({ last_read_compras_b_at: new Date().toISOString() })
    .in('id', lineIds).eq('organization_id', orgId);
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
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  orderArrivals: OrderArrivalRow[];
  orderInvoices: OrderInvoiceRow[];
  lineMessages: LineMessageRow[];
  /** Serie de índice de la organización (mig 068). No es del caso, pero viaja
   *  en el mismo reload para que la tarjeta de índice se reconcilie sin F5. */
  priceIndexValues: PriceIndexValueRow[];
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
    { data: approvals },
    { data: approvalLines },
    { data: approved },
    { data: consultations },
    { data: priceIndexValues },
  ] = await Promise.all([
    supabase.from('purchase_cases')
      .select('id, project_id, revision_id, status, request_number, urgent_authorization_at, urgent_authorization_note, approved_at, notes, base_index_month, base_index_month_source, index_code, index_mode')
      .eq('id', caseId).eq('organization_id', orgId).maybeSingle(),
    fetchAllRows<CaseLineRow>(() => supabase.from('purchase_case_lines')
      .select('id, case_id, catalog_item_id, designation, family_code, category_id, category_name, unit_symbol, brand, brand_locked, qty_total, ref_unit_price_ars, ref_maturity, ref_supplier_name, ref_currency, ref_unit_price_usd, ref_usd_rate, ref_price_date, is_component, display_order, notes, last_read_compras_b_at, last_read_ot_at')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<CaseLineOriginRow>(() => supabase.from('purchase_case_line_origins')
      .select('id, case_id, line_id, budget_item_id, origin_kind, composite_catalog_item_id, composite_designation, composite_qty, per_unit_qty, qty, ref_unit_price_ars')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<QuoteOptionRow>(() => supabase.from('purchase_quote_options')
      .select('id, case_id, line_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<SelectionRow>(() => supabase.from('purchase_item_selections')
      .select('id, case_id, line_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text, fixed_by, fixed_at')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    supabase.from('purchase_approvals')
      .select('id, case_id, order_number, status, requested_at, approved_at, usd_rate_at_approval, return_comment, annul_reason, created_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: true }),
    fetchAllRows<ApprovalLineRow>(() => supabase.from('purchase_approval_lines')
      .select('id, case_id, approval_id, line_id')
      .eq('organization_id', orgId).eq('case_id', caseId)),
    fetchAllRows<ApprovedItemRow>(() => supabase.from('purchase_approved_items')
      .select('id, case_id, approval_id, line_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_kind')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('approved_at', { ascending: false })),
    supabase.from('purchase_consultations')
      .select('id, case_id, target, consultation_type, message, budget_item_ids, status, response, created_at, resolved_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: false }),
    supabase.from('price_index_values')
      .select('id, index_code, period_month, value, source, source_ref, published_at, note, loaded_at')
      .eq('organization_id', orgId)
      .order('period_month', { ascending: true }),
  ]);

  // Hilo por línea (Tanda 3, mig 062) + adjuntos embebidos (A4, mig 064).
  const { data: lineMessages } = await fetchAllRows<LineMessageRow>(() =>
    supabase.from('purchase_line_messages')
      .select(`id, case_id, line_id, author_role, body, created_at, ${COMPRAS_B_ATTACHMENTS_EMBED}`)
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: true }));

  // Órdenes (Tanda 2): llegadas/facturas se scopean vía los ids de las órdenes
  // del caso (no llevan case_id propio). fetchAllRows (§13): las colecciones
  // por caso son acumulativas (órdenes/llegadas no se borran al completarse).
  const { data: orders } = await fetchAllRows<OrderRow>(() =>
    supabase.from('purchase_orders')
      .select('id, case_id, order_number, approval_id, supplier_id, supplier_name, expected_date, notes, real_total_ars, paid_at, real_supplier_id, real_supplier_name, created_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('order_number', { ascending: true }));
  const orderIds = (orders ?? []).map((o) => o.id);
  const { data: orderItems } = orderIds.length
    ? await fetchAllRows<OrderItemRow>(() =>
        supabase.from('purchase_order_items')
          .select('id, order_id, approved_item_id, line_id, qty_ordered, real_unit_price_ars, real_supplier_name, delivery_days, cancelled_at, cancel_kind, cancel_note')
          .eq('organization_id', orgId).in('order_id', orderIds))
    : { data: [] as OrderItemRow[] };
  const orderItemIds = (orderItems ?? []).map((i) => i.id);
  const [{ data: orderArrivals }, { data: orderInvoices }] = await Promise.all([
    orderItemIds.length
      ? fetchAllRows<OrderArrivalRow>(() =>
          supabase.from('purchase_order_arrivals')
            .select('id, order_item_id, qty_arrived, arrived_on, note, created_at')
            .eq('organization_id', orgId).in('order_item_id', orderItemIds)
            .order('created_at', { ascending: true }))
      : Promise.resolve({ data: [] as OrderArrivalRow[] }),
    orderIds.length
      ? fetchAllRows<OrderInvoiceRow>(() =>
          supabase.from('purchase_order_invoices')
            .select('id, order_id, order_item_id, storage_path, file_name, mime_type, size_bytes, invoice_number, created_at')
            .eq('organization_id', orgId).in('order_id', orderIds)
            .order('created_at', { ascending: true }))
      : Promise.resolve({ data: [] as OrderInvoiceRow[] }),
  ]);

  const data: CaseDataBundle = {
    case: (caseRow ?? null) as CaseRow | null,
    lines: (lines ?? []) as CaseLineRow[],
    origins: (origins ?? []) as CaseLineOriginRow[],
    options: (options ?? []) as QuoteOptionRow[],
    selections: (selections ?? []) as SelectionRow[],
    approvals: (approvals ?? []) as ApprovalRow[],
    approvalLines: (approvalLines ?? []) as ApprovalLineRow[],
    approved: (approved ?? []) as ApprovedItemRow[],
    consultations: (consultations ?? []) as ConsultationRow[],
    orders: (orders ?? []) as OrderRow[],
    orderItems: (orderItems ?? []) as OrderItemRow[],
    orderArrivals: (orderArrivals ?? []) as OrderArrivalRow[],
    orderInvoices: (orderInvoices ?? []) as OrderInvoiceRow[],
    lineMessages: (lineMessages ?? []) as LineMessageRow[],
    priceIndexValues: (priceIndexValues ?? []) as PriceIndexValueRow[],
  };
  return { success: true as const, data };
}

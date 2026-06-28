'use server';

import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import { classifyDiff } from './execution-constants';
import { netPriceArs } from '@/lib/money';
import type {
  CaseRow, QuoteOptionRow, SelectionRow, ApprovedItemRow,
  ConsultationRow, ExecutionBatchRow, ExecutionBatchItemRow,
} from './types';

// Tanda C — Optimistic UI: las mutaciones ya NO hacen revalidatePath global
// (re-corría toda la página de Compras B, 16 tablas). El cliente refleja la
// mutación de forma optimista y reconcilia con getCaseData() (reload acotado al
// caso afectado), mismo criterio que Compras A (reloadView). La DB sigue siendo
// la única fuente de verdad: el optimista refleja, getCaseData confirma.

// ── Casos ────────────────────────────────────────────────────────────────────

/** Crea o devuelve el caso de compra para una revisión adjudicada. */
export async function ensurePurchaseCase(projectId: string, revisionId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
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
  if (existing) {    return { success: true, caseId: existing.id };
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
  return { success: true, caseId: created.id };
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
  /** V1.3: ítems agrupados (mismo catálogo o manual idéntico). Se replica
   *  la opción a esos budget_items para mantenerlos consistentes en DB. */
  siblingItemIds?: string[];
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

  // V1.3: replicar a siblings (mismo catalog_item_id o manual idéntico).
  // P10 — un solo upsert batcheado (mismo payload, distinto budget_item_id).
  if (input.siblingItemIds && input.siblingItemIds.length > 0) {
    await supabase
      .from('purchase_quote_options')
      .upsert(
        input.siblingItemIds.map((sid) => ({ ...payload, budget_item_id: sid })),
        { onConflict: 'case_id,budget_item_id,slot' },
      );
  }
  return { success: true };
}

export async function deleteQuoteOption(optionId: string, siblingItemIds?: string[]) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  // Primero leer para conocer case_id + slot (necesarios para borrar siblings)
  const { data: opt } = await supabase
    .from('purchase_quote_options')
    .select('case_id, slot')
    .eq('id', optionId).eq('organization_id', orgId)
    .maybeSingle();
  const { error } = await supabase.from('purchase_quote_options')
    .delete().eq('id', optionId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  // V1.3: borrar el mismo slot en los siblings
  if (opt && siblingItemIds && siblingItemIds.length > 0) {
    await supabase.from('purchase_quote_options')
      .delete()
      .eq('organization_id', orgId)
      .eq('case_id', opt.case_id)
      .eq('slot', opt.slot)
      .in('budget_item_id', siblingItemIds);
  }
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
  /** V1.3: replicar selección a siblings (mismo grupo de agrupación). */
  siblingItemIds?: string[];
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

  // V1.3: replicar selección a siblings (cada uno apunta a su propia opción
  // en el mismo slot). Si optionId es null, limpia selección de siblings.
  if (input.siblingItemIds && input.siblingItemIds.length > 0) {
    if (input.optionId) {
      const { data: primaryOpt } = await supabase
        .from('purchase_quote_options')
        .select('slot')
        .eq('id', input.optionId).eq('organization_id', orgId)
        .maybeSingle();
      if (primaryOpt) {
        const { data: sibOpts } = await supabase
          .from('purchase_quote_options')
          .select('id, budget_item_id')
          .eq('organization_id', orgId)
          .eq('case_id', input.caseId)
          .eq('slot', primaryOpt.slot)
          .in('budget_item_id', input.siblingItemIds);
        // P10 — un solo upsert: cada sibling apunta a su propia opción (so.id),
        // pero todas las filas ya están resueltas en sibOpts antes del upsert.
        const sibRows = (sibOpts ?? []).map((so) => ({
          ...payload,
          budget_item_id: so.budget_item_id,
          selected_option_id: so.id,
        }));
        if (sibRows.length > 0) {
          await supabase
            .from('purchase_item_selections')
            .upsert(sibRows, { onConflict: 'case_id,budget_item_id' });
        }
      }
    } else {
      // Limpiar selección en siblings — P10: un solo upsert batcheado.
      await supabase.from('purchase_item_selections').upsert(
        input.siblingItemIds.map((sid) => ({
          ...payload,
          budget_item_id: sid,
          selected_option_id: null,
        })),
        { onConflict: 'case_id,budget_item_id' },
      );
    }
  }
  return { success: true };
}

/** Aplica regla automática (menor precio o menor plazo) salvo ítems fijados.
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
    .select('id, budget_item_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source')
    .eq('case_id', caseId).eq('organization_id', orgId);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('budget_item_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  // Sólo proteger ítems con fixed_manually=true Y un motivo confirmado.
  // Si fixed_manually quedó true sin motivo (estado inconsistente), la regla
  // automática igual lo pisa para auto-corregir.
  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.reason)
      .map((s) => s.budget_item_id)
  );
  function effNet(o: { currency: string; unit_price: number; discount_pct: number; net_price_ars: number; usd_rate: number | null; usd_rate_source: string | null }): number {
    if (o.currency !== 'USD') return o.net_price_ars ?? 0;
    if (o.usd_rate_source === 'manual') return o.net_price_ars ?? 0; // override
    if (globalUsdRate == null) return o.net_price_ars ?? 0;
    // A12 — fuente única (§7): misma conversión USD que netPriceArs (redondea a centavos).
    return netPriceArs({ unitPrice: o.unit_price ?? 0, discountPct: o.discount_pct, currency: 'USD', usdRate: globalUsdRate });
  }
  const byItem: Record<string, { id: string; net: number; lead: number | null }[]> = {};
  for (const o of opts ?? []) {
    if (!byItem[o.budget_item_id]) byItem[o.budget_item_id] = [];
    byItem[o.budget_item_id].push({ id: o.id, net: effNet(o), lead: o.lead_time_days });
  }

  // P9 — un solo upsert batcheado en vez de uno por ítem. Filas homogéneas
  // (mismo onConflict); persiste idéntico en el caso feliz. Diferencia declarada:
  // el batch es todo-o-nada (si falla, no persiste ninguna) vs el loop previo que
  // persistía las que sí podían.
  const rows: {
    organization_id: string; case_id: string; budget_item_id: string;
    selected_option_id: string; fixed_manually: boolean;
    reason: null; reason_text: null;
  }[] = [];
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
    rows.push({
      organization_id: orgId,
      case_id: caseId,
      budget_item_id: itemId,
      selected_option_id: pick.id,
      fixed_manually: false,
      reason: null,
      reason_text: null,
    });
  }
  if (rows.length > 0) {
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert(rows, { onConflict: 'case_id,budget_item_id' });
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
    .select('id, budget_item_id, net_price_ars, lead_time_days, currency, unit_price, discount_pct, usd_rate, usd_rate_source')
    .eq('case_id', caseId).eq('organization_id', orgId);
  const { data: sels } = await supabase
    .from('purchase_item_selections')
    .select('budget_item_id, fixed_manually, reason')
    .eq('case_id', caseId).eq('organization_id', orgId);

  const fixed = new Set(
    (sels ?? [])
      .filter((s) => s.fixed_manually && s.reason)
      .map((s) => s.budget_item_id)
  );
  function effNet(o: { currency: string; unit_price: number; discount_pct: number; net_price_ars: number; usd_rate: number | null; usd_rate_source: string | null }): number {
    if (o.currency !== 'USD') return o.net_price_ars ?? 0;
    if (o.usd_rate_source === 'manual') return o.net_price_ars ?? 0;
    if (globalUsdRate == null) return o.net_price_ars ?? 0;
    // A12 — fuente única (§7): misma conversión USD que netPriceArs (redondea a centavos).
    return netPriceArs({ unitPrice: o.unit_price ?? 0, discountPct: o.discount_pct, currency: 'USD', usdRate: globalUsdRate });
  }
  const byItem: Record<string, { id: string; net: number; lead: number | null }[]> = {};
  for (const o of opts ?? []) {
    if (!byItem[o.budget_item_id]) byItem[o.budget_item_id] = [];
    byItem[o.budget_item_id].push({ id: o.id, net: effNet(o), lead: o.lead_time_days });
  }

  const thr = Math.max(0, thresholdDays | 0);
  // P9 — un solo upsert batcheado (ver nota en applyAutoRule).
  const rows: {
    organization_id: string; case_id: string; budget_item_id: string;
    selected_option_id: string; fixed_manually: boolean;
    reason: null; reason_text: null;
  }[] = [];
  for (const [itemId, list] of Object.entries(byItem)) {
    if (fixed.has(itemId)) continue;
    if (list.length === 0) continue;
    const cheapest = list.reduce((a, b) => (b.net > 0 && (a.net <= 0 || b.net < a.net) ? b : a));
    const withLead = list.filter((x) => x.lead != null);
    const fastest = withLead.length > 0
      ? withLead.reduce((a, b) => ((b.lead as number) < (a.lead as number) ? b : a))
      : null;
    let pick = cheapest;
    // Fallback: si no hay lead suficiente, queda en cheapest
    if (fastest && cheapest.lead != null && fastest.lead != null) {
      const daysSaved = (cheapest.lead as number) - (fastest.lead as number);
      if (daysSaved > thr) pick = fastest;
    }
    rows.push({
      organization_id: orgId,
      case_id: caseId,
      budget_item_id: itemId,
      selected_option_id: pick.id,
      fixed_manually: false,
      reason: null,
      reason_text: null,
    });
  }
  if (rows.length > 0) {
    const { error } = await supabase
      .from('purchase_item_selections')
      .upsert(rows, { onConflict: 'case_id,budget_item_id' });
    if (error) return { error: error.message };
  }
  return { success: true, updated: rows.length };
}

// ── Aprobación → snapshot inmutable ────────────────────────────────────────

/** Aprueba la estrategia y genera el snapshot inmutable.
 *  V1.6: acepta `globalUsdRate` para snapshotear el precio efectivo que el
 *  usuario ve en pantalla en este momento. Para slots USD con
 *  `usd_rate_source='auto'`, recalcula `net_price_ars` con el global vivo;
 *  para `'manual'` (override puntual) usa el rate stored. ARS sin cambios. */
export async function approveStrategy(caseId: string, globalUsdRate?: number | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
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
    .select('id, supplier_id, supplier_name_snapshot, brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days')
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

  // V1.6: precio efectivo al momento de aprobar (no DB stale).
  const rows = valid.map((s) => {
    const o = optMap.get(s.selected_option_id!);
    const it = itemMap.get(s.budget_item_id);
    if (!o || !it) return null;
    // Rate efectivo según semántica V1.5:
    // - 'manual' = override puntual → usa rate stored
    // - 'auto' (o null) = sigue al global vivo → usa globalUsdRate; fallback a stored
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
        // §7 — fuente única (lib/money). Misma fórmula y mismo redondeo a
        // centavos que el resto de los paths de guardado; se reusa en vez de
        // mantener la conversión duplicada inline. Resultado idéntico.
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

  // Sólo se devuelve desde el flujo de revisión gerencial.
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
 *  pero exige motivo y deja trazabilidad en `purchase_cases.notes` (case-level
 *  durable) y opcionalmente eventos por approved_item.
 *
 *  - Conserva los `purchase_approved_items` actuales (histórico). Cuando se
 *    re-apruebe, el `approveStrategy` existente los borra y reinserta. La
 *    traza queda en `purchase_cases.notes`.
 *  - DEUDA: versionado real de aprobaciones (tabla approved_strategies con
 *    versión incremental) + tabla `purchase_case_events` propia.
 */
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

  // Trazabilidad case-level — se preserva aunque luego se reaprueben/borren snapshots.
  const stamp = new Date().toISOString().replace('T', ' ').slice(0, 16);
  const traceLine = `[${stamp}] Reabierta (${pc.status} → strategy_review) por ${user.id}: ${trimmed}`;
  const newNotes = pc.notes ? `${pc.notes}\n${traceLine}` : traceLine;

  const { error } = await supabase
    .from('purchase_cases')
    .update({
      status: 'strategy_review',
      notes: newNotes,
      // Limpiar timestamps de aprobación para que la próxima sea fresh.
      approved_at: null,
      approved_by: null,
    })
    .eq('id', caseId).eq('organization_id', orgId);
  if (error) return { error: error.message };

  // Best-effort: además registrar evento en cada approved_item por trazabilidad
  // operativa. Si la FK lo permite, sobrevivirá hasta el próximo approveStrategy.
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
    // Ignorar error: la traza primaria está en case.notes
    await supabase.from('purchase_tracking_events').insert(events);
  }
  return { success: true, status: 'strategy_review' };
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
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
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

// ── V1.9 Ejecución (bloques) ───────────────────────────────────────────────

/**
 * Genera bloques iniciales agrupados por proveedor aprobado a partir de
 * purchase_approved_items. No duplica si ya existen bloques para el caso.
 */
export async function ensureExecutionBatches(caseId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  // Caso debe estar aprobado/en tracking/cerrado
  const { data: pc } = await supabase
    .from('purchase_cases')
    .select('id, status, organization_id')
    .eq('id', caseId).eq('organization_id', orgId).maybeSingle();
  if (!pc) return { error: 'Caso no encontrado' };
  const allowed = ['strategy_approved', 'tracking', 'closed'];
  if (!allowed.includes(pc.status)) {
    return { error: 'La ejecución se habilita después de aprobar la estrategia.' };
  }

  // Si ya hay bloques, no hacer nada.
  const { data: existing } = await supabase
    .from('purchase_execution_batches')
    .select('id').eq('purchase_case_id', caseId).limit(1);
  if (existing && existing.length > 0) {
    return { success: true, created: 0 };
  }

  // Cargar aprobados
  const { data: approved } = await supabase
    .from('purchase_approved_items')
    .select('id, supplier_id_snapshot, supplier_name_snapshot, designation_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, net_price_ars_approved')
    .eq('case_id', caseId)
    .eq('organization_id', orgId);
  if (!approved || approved.length === 0) {
    return { error: 'No hay ítems aprobados para este caso.' };
  }

  // Agrupar por (supplier_id || supplier_name)
  type Group = {
    supplierId: string | null;
    supplierName: string;
    items: typeof approved;
  };
  const groups = new Map<string, Group>();
  for (const a of approved) {
    const sid = a.supplier_id_snapshot ?? null;
    const sname = (a.supplier_name_snapshot ?? '').trim() || 'Sin proveedor';
    const key = sid ? `id:${sid}` : `name:${sname.toLowerCase()}`;
    if (!groups.has(key)) groups.set(key, { supplierId: sid, supplierName: sname, items: [] });
    groups.get(key)!.items.push(a);
  }

  let created = 0;
  for (const g of groups.values()) {
    const planned = g.items.reduce((s, it) => s + (it.net_price_ars_approved * it.quantity_approved), 0);
    const { data: batch, error: e1 } = await supabase
      .from('purchase_execution_batches')
      .insert({
        organization_id: orgId,
        purchase_case_id: caseId,
        supplier_id: g.supplierId,
        supplier_name: g.supplierName,
        approved_supplier_name: g.supplierName,
        title: `Compra — ${g.supplierName}`,
        status: 'draft',
        planned_total_ars: Math.round(planned * 100) / 100,
        actual_total_ars: 0,
        created_by: user.id,
      })
      .select('id').single();
    if (e1) return { error: e1.message };

    const itemRows = g.items.map((a) => ({
      organization_id: orgId,
      batch_id: batch.id,
      purchase_case_id: caseId,
      approved_item_id: a.id,
      designation_snapshot: a.designation_snapshot,
      category_snapshot: a.category_name_snapshot,
      unit_snapshot: a.unit_symbol_snapshot,
      supplier_snapshot: a.supplier_name_snapshot,
      approved_quantity: a.quantity_approved,
      approved_unit_price_ars: a.net_price_ars_approved,
      approved_subtotal_ars: Math.round(a.net_price_ars_approved * a.quantity_approved * 100) / 100,
      planned_quantity: a.quantity_approved,
      purchased_quantity: 0,
      status: 'pending' as const,
    }));
    const { error: e2 } = await supabase.from('purchase_execution_batch_items').insert(itemRows);
    if (e2) return { error: e2.message };
    created += 1;
  }
  return { success: true, created };
}

/** Crea un bloque vacío adicional (sin ítems). Útil para compras manuales fuera de la estrategia. */
export async function createExecutionBatch(input: {
  caseId: string;
  supplierId?: string | null;
  supplierName: string;
  title?: string;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;
  const sname = input.supplierName.trim();
  if (!sname) return { error: 'Proveedor requerido' };
  const { error } = await supabase.from('purchase_execution_batches').insert({
    organization_id: orgId,
    purchase_case_id: input.caseId,
    supplier_id: input.supplierId ?? null,
    supplier_name: sname,
    title: input.title?.trim() || `Compra — ${sname}`,
    status: 'draft',
    created_by: user.id,
  });
  if (error) return { error: error.message };
  return { success: true };
}

/** Recalcula totales/diferencia/level/alert a partir de los items del bloque. */
async function recomputeBatchTotals(supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>, batchId: string, orgId: string) {
  const { data: items } = await supabase
    .from('purchase_execution_batch_items')
    .select('approved_subtotal_ars, real_subtotal_ars, status')
    .eq('batch_id', batchId).eq('organization_id', orgId);
  if (!items) return;
  const planned = items.reduce((s, i) => s + Number(i.approved_subtotal_ars ?? 0), 0);
  const actual  = items.reduce((s, i) => s + Number(i.real_subtotal_ars ?? 0), 0);
  const { diff, pct, level } = classifyDiff(planned, actual);
  const alert = level === 'major';

  // Status agregado del bloque (heurística — no pisa cancelado/ordered explícito)
  const allCancelled = items.every((i) => i.status === 'cancelled');
  const allPurchased = items.length > 0 && items.every((i) => i.status === 'purchased' || i.status === 'cancelled');
  const anyPurchased = items.some((i) => i.status === 'purchased' || i.status === 'partial');

  const { data: cur } = await supabase
    .from('purchase_execution_batches')
    .select('status, difference_reason')
    .eq('id', batchId).maybeSingle();
  const curStatus = cur?.status ?? 'draft';
  let newStatus = curStatus;
  if (allCancelled)         newStatus = 'cancelled';
  else if (allPurchased)    newStatus = 'purchased';
  else if (anyPurchased)    newStatus = 'partially_purchased';
  else if (curStatus === 'purchased' || curStatus === 'partially_purchased') newStatus = 'ordered';

  await supabase
    .from('purchase_execution_batches')
    .update({
      planned_total_ars: Math.round(planned * 100) / 100,
      actual_total_ars:  Math.round(actual * 100) / 100,
      difference_total_ars: diff,
      difference_pct: pct,
      difference_level: level,
      gerencia_alert_required: alert,
      status: newStatus,
    })
    .eq('id', batchId).eq('organization_id', orgId);
}

/** Edita metadata del bloque (proveedor, fechas, factura/remito, motivo, etc). */
export async function updateExecutionBatch(input: {
  batchId: string;
  supplierId?: string | null;
  supplierName?: string;
  title?: string;
  status?: 'draft' | 'ordered' | 'partially_purchased' | 'purchased' | 'cancelled';
  purchaseDate?: string | null;
  etaDate?: string | null;
  invoiceNumber?: string | null;
  remitoNumber?: string | null;
  attachmentUrl?: string | null;
  notes?: string | null;
  differenceReason?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Cargar para validar diff_level existente: si es medium/major, motivo obligatorio
  const { data: cur } = await supabase
    .from('purchase_execution_batches')
    .select('id, difference_level, difference_reason')
    .eq('id', input.batchId).eq('organization_id', orgId).maybeSingle();
  if (!cur) return { error: 'Bloque no encontrado' };

  const updates: Record<string, unknown> = {};
  if (input.supplierId !== undefined) updates.supplier_id = input.supplierId;
  if (input.supplierName !== undefined) updates.supplier_name = input.supplierName.trim() || 'Sin proveedor';
  if (input.title !== undefined) updates.title = input.title.trim();
  if (input.status !== undefined) updates.status = input.status;
  if (input.purchaseDate !== undefined) updates.purchase_date = input.purchaseDate;
  if (input.etaDate !== undefined) updates.eta_date = input.etaDate;
  if (input.invoiceNumber !== undefined) updates.invoice_number = input.invoiceNumber;
  if (input.remitoNumber !== undefined) updates.remito_number = input.remitoNumber;
  if (input.attachmentUrl !== undefined) updates.attachment_url = input.attachmentUrl;
  if (input.notes !== undefined) updates.notes = input.notes;
  if (input.differenceReason !== undefined) updates.difference_reason = input.differenceReason;

  // Si la diferencia es media/grande y no hay motivo cargado ahora ni antes → bloquear
  const finalReason = input.differenceReason !== undefined
    ? (input.differenceReason ?? '').trim()
    : (cur.difference_reason ?? '').trim();
  if ((cur.difference_level === 'medium' || cur.difference_level === 'major') && !finalReason) {
    return { error: 'Motivo obligatorio para diferencias mayores al umbral menor.' };
  }

  const { error } = await supabase
    .from('purchase_execution_batches')
    .update(updates).eq('id', input.batchId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** Edita un ítem del bloque (cantidad real, precio real, estado, notas). Recalcula totales. */
export async function updateExecutionBatchItem(input: {
  itemId: string;
  plannedQuantity?: number;
  purchasedQuantity?: number;
  realUnitPriceArs?: number | null;
  status?: 'pending' | 'partial' | 'purchased' | 'cancelled';
  notes?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const { data: cur } = await supabase
    .from('purchase_execution_batch_items')
    .select('id, batch_id, approved_quantity, approved_unit_price_ars, planned_quantity, purchased_quantity, real_unit_price_ars, status')
    .eq('id', input.itemId).eq('organization_id', orgId).maybeSingle();
  if (!cur) return { error: 'Ítem no encontrado' };

  const planned = input.plannedQuantity   ?? Number(cur.planned_quantity);
  const bought  = input.purchasedQuantity ?? Number(cur.purchased_quantity);
  const realUp  = input.realUnitPriceArs !== undefined
    ? input.realUnitPriceArs
    : (cur.real_unit_price_ars != null ? Number(cur.real_unit_price_ars) : null);

  // Status auto-derivado si no se manda explícito
  let status = input.status ?? cur.status;
  if (input.status == null) {
    if (bought <= 0)                              status = 'pending';
    else if (bought < Number(cur.approved_quantity)) status = 'partial';
    else                                          status = 'purchased';
  }

  const realSubtotal = realUp != null ? Math.round(realUp * bought * 100) / 100 : null;

  const updates: Record<string, unknown> = {
    planned_quantity: planned,
    purchased_quantity: bought,
    real_unit_price_ars: realUp,
    real_subtotal_ars: realSubtotal,
    status,
  };
  if (input.notes !== undefined) updates.notes = input.notes;

  const { error } = await supabase
    .from('purchase_execution_batch_items')
    .update(updates).eq('id', input.itemId).eq('organization_id', orgId);
  if (error) return { error: error.message };

  await recomputeBatchTotals(supabase, cur.batch_id, orgId);
  return { success: true };
}

export async function deleteExecutionBatch(batchId: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('purchase_execution_batches')
    .delete().eq('id', batchId).eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

// ── Reload acotado del caso (Tanda C) ──────────────────────────────────────
// Devuelve TODO lo scoped a un caso para que el cliente reconcilie su espejo
// local tras una mutación, sin recargar la página completa (reemplaza al
// revalidatePath global). Mismas columnas que page.tsx → las filas matchean los
// tipos del cliente. Equivalente al reloadView() de Compras A.
export type CaseDataBundle = {
  case: CaseRow | null;
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
  execBatches: ExecutionBatchRow[];
  execBatchItems: ExecutionBatchItemRow[];
};

export async function getCaseData(
  caseId: string,
): Promise<{ error: string } | { success: true; data: CaseDataBundle }> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error as string };
  const { supabase, orgId } = ctx;

  const [
    { data: caseRow },
    { data: options },
    { data: selections },
    { data: approved },
    { data: consultations },
    { data: execBatches },
    { data: execBatchItems },
  ] = await Promise.all([
    supabase.from('purchase_cases')
      .select('id, project_id, revision_id, status, urgent_authorization_at, urgent_authorization_note, approved_at, notes')
      .eq('id', caseId).eq('organization_id', orgId).maybeSingle(),
    supabase.from('purchase_quote_options')
      .select('id, case_id, budget_item_id, slot, supplier_id, supplier_name_snapshot, brand, alt_brand, currency, unit_price, discount_pct, net_price_ars, usd_rate, usd_rate_source, lead_time_days, availability, notes, price_date')
      .eq('organization_id', orgId).eq('case_id', caseId),
    supabase.from('purchase_item_selections')
      .select('id, case_id, budget_item_id, selected_option_id, fixed_manually, reason, reason_text')
      .eq('organization_id', orgId).eq('case_id', caseId),
    supabase.from('purchase_approved_items')
      .select('id, case_id, budget_item_id, designation_snapshot, family_code_snapshot, category_name_snapshot, unit_symbol_snapshot, quantity_approved, supplier_name_snapshot, brand_snapshot, currency, unit_price_approved, discount_pct_approved, net_price_ars_approved, usd_rate_used, lead_time_days_approved, approved_at, reason, reason_text, tracking_status, purchase_date, invoice_number, invoiced_price_ars, eta_date, tracking_notes, stage_label, purchase_kind')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('approved_at', { ascending: false }),
    supabase.from('purchase_consultations')
      .select('id, case_id, target, consultation_type, message, budget_item_ids, status, response, created_at, resolved_at')
      .eq('organization_id', orgId).eq('case_id', caseId)
      .order('created_at', { ascending: false }),
    supabase.from('purchase_execution_batches')
      .select('id, organization_id, purchase_case_id, supplier_id, supplier_name, approved_supplier_name, title, status, planned_total_ars, actual_total_ars, difference_total_ars, difference_pct, difference_level, difference_reason, gerencia_alert_required, purchase_date, eta_date, invoice_number, remito_number, attachment_url, notes, created_at, updated_at')
      .eq('organization_id', orgId).eq('purchase_case_id', caseId)
      .order('created_at', { ascending: true }),
    supabase.from('purchase_execution_batch_items')
      .select('id, organization_id, batch_id, purchase_case_id, approved_item_id, designation_snapshot, category_snapshot, unit_snapshot, supplier_snapshot, approved_quantity, approved_unit_price_ars, approved_subtotal_ars, planned_quantity, purchased_quantity, real_unit_price_ars, real_subtotal_ars, status, notes, created_at, updated_at')
      .eq('organization_id', orgId).eq('purchase_case_id', caseId),
  ]);

  const data: CaseDataBundle = {
    case: (caseRow ?? null) as CaseRow | null,
    options: (options ?? []) as QuoteOptionRow[],
    selections: (selections ?? []) as SelectionRow[],
    approved: (approved ?? []) as ApprovedItemRow[],
    consultations: (consultations ?? []) as ConsultationRow[],
    execBatches: (execBatches ?? []) as ExecutionBatchRow[],
    execBatchItems: (execBatchItems ?? []) as ExecutionBatchItemRow[],
  };
  return { success: true as const, data };
}

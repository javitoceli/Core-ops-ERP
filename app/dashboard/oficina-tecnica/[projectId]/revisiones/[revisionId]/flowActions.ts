'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { getLiveUsdRate } from '@/lib/usdRateLive';
import type { RevisionStatus } from '@/types';

// ============================================================================
// Server Actions del flujo de estados de revisión/cotización (migración 015).
// Reglas:
//  · Validan transición permitida server-side, no sólo en UI.
//  · Cada cambio escribe una fila en revision_status_events.
//  · approveRevisionForClient calcula y guarda revision_commercial_snapshots.
//  · createReplacementRevisionFromAccepted duplica la revisión vía la lógica
//    existente y vincula replaces_revision_id.
// ============================================================================

type Ctx = {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  userId: string;
  orgId: string;
};

async function getCtx(): Promise<Ctx | { error: string }> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  return { supabase: ctx.supabase, userId: ctx.user.id, orgId: ctx.orgId };
}

async function loadRevision(ctx: Ctx, revisionId: string) {
  const { data } = await ctx.supabase
    .from('budget_revisions')
    .select('id, project_id, status, organization_id, revision_number')
    .eq('id', revisionId)
    .eq('organization_id', ctx.orgId)
    .maybeSingle();
  return data;
}

async function logEvent(
  ctx: Ctx,
  revisionId: string,
  fromStatus: RevisionStatus | null,
  toStatus: RevisionStatus,
  action: string,
  comment?: string | null,
  metadata?: Record<string, unknown> | null,
) {
  await ctx.supabase.from('revision_status_events').insert({
    organization_id: ctx.orgId,
    revision_id: revisionId,
    from_status: fromStatus,
    to_status: toStatus,
    action,
    comment: comment?.trim() || null,
    metadata: metadata ?? null,
    created_by: ctx.userId,
  });
}

function revalidateRevision(projectId: string, revisionId: string) {
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}`);
  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  revalidatePath('/dashboard/gerencia');
  revalidatePath('/dashboard/compras-b');
}

// ── Fase 2.D — Snapshots de composición al enviar a cliente ──────────────────
// Congela el árbol de cada composición usada por la revisión (precios +
// componentes) al momento de enviar a cliente. La vista de cómputo de
// revisiones enviadas/aceptadas lee de acá, no del catálogo vivo. Idempotente
// vía unique(revision_id, recipe_id): si se reenvía, no duplica.
async function takeRecipeSnapshots(ctx: Ctx, revisionId: string) {
  // Recetas usadas por la revisión: budget_items.recipe_id (no null) de las
  // tipologías → niveles de esta revisión.
  const { data: levels } = await ctx.supabase
    .from('budget_levels')
    .select('id')
    .eq('revision_id', revisionId);
  const levelIds = (levels ?? []).map((l) => l.id as string);
  if (levelIds.length === 0) return;

  const { data: typs } = await ctx.supabase
    .from('budget_typologies')
    .select('id')
    .in('level_id', levelIds);
  const typIds = (typs ?? []).map((t) => t.id as string);
  if (typIds.length === 0) return;

  const { data: items } = await ctx.supabase
    .from('budget_items')
    .select('recipe_id')
    .in('typology_id', typIds)
    .not('recipe_id', 'is', null);
  const recipeIds = Array.from(
    new Set((items ?? []).map((i) => i.recipe_id as string).filter(Boolean)),
  );
  if (recipeIds.length === 0) return;

  // P6 — cada receta es independiente (RPC + upsert idempotente por
  // (revision, recipe)); paralelizamos en vez de serializar. recipeIds está
  // deduplicado, así que dos promesas nunca chocan en la misma key del onConflict.
  await Promise.all(
    recipeIds.map(async (recipeId) => {
      const { data: pr } = await ctx.supabase.rpc('compute_recipe_unit_price', {
        p_recipe_id: recipeId,
      });
      const row = (Array.isArray(pr) ? pr[0] : pr) as
        | { total?: number | string; components_resolved?: unknown }
        | null;
      const components = Array.isArray(row?.components_resolved) ? row!.components_resolved : [];
      const total = Number(row?.total ?? 0);

      // Upsert idempotente: si ya hay snapshot para (revision, recipe), no pisa.
      await ctx.supabase
        .from('catalog_recipe_snapshots')
        .upsert(
          {
            organization_id: ctx.orgId,
            revision_id: revisionId,
            recipe_id: recipeId,
            components_json: components,
            total_unit_price: total,
            taken_by: ctx.userId,
          },
          { onConflict: 'revision_id,recipe_id', ignoreDuplicates: true },
        );
    }),
  );
}

// ── Reglas de transición ────────────────────────────────────────────────────

const SEND_TO_MGMT_FROM: RevisionStatus[] = [
  'borrador', 'observada',
  'en_revision_tecnica', 'en_revision_gerencial',
];

const REQUEST_CHANGES_FROM: RevisionStatus[] = [
  'en_revision_gerencia', 'en_revision_gerencial',
];

const APPROVE_FROM: RevisionStatus[] = [
  'en_revision_gerencia', 'en_revision_gerencial',
];

const SEND_TO_CLIENT_FROM: RevisionStatus[] = [
  'aprobada_para_enviar', 'aprobado',
];

const ACCEPT_BY_CLIENT_FROM: RevisionStatus[] = [
  'enviada_cliente', 'aprobada_para_enviar', 'emitido',
];

const REJECT_OR_CANCEL_FROM: RevisionStatus[] = [
  'borrador', 'observada',
  'en_revision_gerencia', 'en_revision_gerencial', 'en_revision_tecnica',
  'aprobada_para_enviar', 'enviada_cliente',
  'aprobado', 'emitido',
];

const REPLACE_FROM: RevisionStatus[] = [
  'aceptada_cliente', 'enviada_cliente',
  'aceptado', 'emitido',
];

// ── Acciones ────────────────────────────────────────────────────────────────

export async function sendRevisionToManagement(
  revisionId: string,
  comment?: string,
) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!SEND_TO_MGMT_FROM.includes(rev.status as RevisionStatus))
    return { error: `Transición inválida desde ${rev.status}` };

  const { error } = await ctx.supabase
    .from('budget_revisions')
    .update({ status: 'en_revision_gerencia' })
    .eq('id', revisionId);
  if (error) return { error: error.message };

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'en_revision_gerencia',
    'send_to_management', comment);
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

export async function requestRevisionChanges(
  revisionId: string,
  comment: string,
) {
  if (!comment?.trim()) return { error: 'El comentario es obligatorio' };
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!REQUEST_CHANGES_FROM.includes(rev.status as RevisionStatus))
    return { error: `Transición inválida desde ${rev.status}` };

  const { error } = await ctx.supabase
    .from('budget_revisions')
    .update({ status: 'observada' })
    .eq('id', revisionId);
  if (error) return { error: error.message };

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'observada',
    'request_changes', comment);
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

type CommercialInput = {
  materialsProfitPct?: number | null;
  generalProfitPct?: number | null;
  extraAdjustments?: Record<string, unknown> | null;
};

export async function approveRevisionForClient(
  revisionId: string,
  commercial?: CommercialInput,
  comment?: string,
) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!APPROVE_FROM.includes(rev.status as RevisionStatus))
    return { error: `Transición inválida desde ${rev.status}` };

  // Calcular totales desde estructura de cómputo + secciones (cost_type).
  //
  // T1 (plan de remediación, §11): los budget_items se acotan a la revisión
  // ANTES de traerlos. Antes se traían org-wide (sólo .eq('organization_id'))
  // y se filtraba la pertenencia a la revisión en JS, lo que dejaba un cap
  // silencioso de 1000 filas de PostgREST → el snapshot comercial podía
  // generarse TRUNCADO sin error visible. Ahora: (1) niveles + secciones de la
  // revisión, (2) tipologías de esos niveles → typIds, (3) budget_items de esas
  // tipologías con fetchAllRows (snapshot completo aunque supere 1000 filas, §13).
  // No cambia valores: para una revisión < 1000 ítems el conjunto y los totales
  // son idénticos al filtro JS previo (que se conserva abajo como defensa).
  const [
    { data: levels },
    { data: sections },
  ] = await Promise.all([
    ctx.supabase.from('budget_levels').select('id, multiplier').eq('revision_id', revisionId),
    ctx.supabase.from('budget_revision_compute_sections')
      .select('catalog_category_id, cost_type')
      .eq('revision_id', revisionId),
  ]);

  const levelIds = (levels ?? []).map((l) => l.id);

  const { data: typologies, error: typErr } = await ctx.supabase
    .from('budget_typologies')
    .select('id, level_id, multiplier')
    .in('level_id', levelIds);
  // Área §11: si falla la lectura, abortar en vez de generar un snapshot
  // comercial con datos parciales/truncados (objetivo declarado de la tanda).
  if (typErr) return { error: typErr.message };

  const typIds = (typologies ?? []).map((t) => t.id);

  const { data: items, error: itemsErr } = await fetchAllRows<{
    id: string;
    typology_id: string;
    subcategory_key: string | null;
    quantity_base: number | null;
    unit_price: number | null;
    free_description: string | null;
    family_code: string | null;
    brand: string | null;
    unit_symbol: string | null;
  }>(() =>
    ctx.supabase
      .from('budget_items')
      .select('id, typology_id, subcategory_key, quantity_base, unit_price, free_description, family_code, brand, unit_symbol')
      .eq('organization_id', ctx.orgId)
      .in('typology_id', typIds),
  );
  if (itemsErr) return { error: itemsErr.message };

  const lvlMult = new Map<string, number>();
  for (const l of levels ?? []) lvlMult.set(l.id, parseFloat(String(l.multiplier ?? 1)));

  const typLvl = new Map<string, string>();
  const typMult = new Map<string, number>();
  for (const t of typologies ?? []) {
    typLvl.set(t.id, t.level_id);
    typMult.set(t.id, parseFloat(String(t.multiplier ?? 1)));
  }

  // Map subcategory_key (catalog_category_id o key legacy) → cost_type
  const costTypeByKey = new Map<string, string>();
  for (const s of sections ?? []) costTypeByKey.set(s.catalog_category_id, s.cost_type);

  let materialsCost = 0;
  let laborCost = 0;
  const itemsForSnapshot: Array<Record<string, unknown>> = [];
  for (const it of items ?? []) {
    const lvlId = typLvl.get(it.typology_id);
    if (!lvlId) continue;
    if (!lvlMult.has(lvlId)) continue; // tipología fuera de la revisión
    const lm = lvlMult.get(lvlId) ?? 1;
    const tm = typMult.get(it.typology_id) ?? 1;
    const qty = Number(it.quantity_base ?? 0) * tm * lm;
    const price = Number(it.unit_price ?? 0);
    const subtotal = qty * price;
    const cost = it.subcategory_key ? costTypeByKey.get(it.subcategory_key) : null;
    if (cost === 'material') materialsCost += subtotal;
    else if (cost === 'labor') laborCost += subtotal;
    itemsForSnapshot.push({
      id: it.id,
      designation: it.free_description,
      family_code: it.family_code,
      brand: it.brand,
      unit_symbol: it.unit_symbol,
      quantity: qty,
      unit_price: price,
      subtotal,
      cost_type: cost,
    });
  }
  const directCost = materialsCost + laborCost;

  const matPct = commercial?.materialsProfitPct ?? 0;
  const genPct = commercial?.generalProfitPct ?? 0;
  const extras = commercial?.extraAdjustments ?? null;

  const withMat = materialsCost * (1 + (matPct ?? 0) / 100);
  const baseAfterMat = withMat + laborCost;
  const finalPrice = baseAfterMat * (1 + (genPct ?? 0) / 100);

  // Update revision
  const { error: updErr } = await ctx.supabase
    .from('budget_revisions')
    .update({
      status: 'aprobada_para_enviar',
      benefit_materials_pct: matPct,
      benefit_general_pct: genPct,
    })
    .eq('id', revisionId);
  if (updErr) return { error: updErr.message };

  // Upsert snapshot (única por revisión)
  const { error: snapErr } = await ctx.supabase
    .from('revision_commercial_snapshots')
    .upsert({
      organization_id: ctx.orgId,
      revision_id: revisionId,
      approved_by: ctx.userId,
      approved_at: new Date().toISOString(),
      materials_cost: Math.round(materialsCost * 100) / 100,
      labor_cost: Math.round(laborCost * 100) / 100,
      direct_cost: Math.round(directCost * 100) / 100,
      materials_profit_pct: matPct,
      general_profit_pct: genPct,
      extra_adjustments_json: extras,
      final_quote_price: Math.round(finalPrice * 100) / 100,
      snapshot_data: {
        items: itemsForSnapshot,
        totals: { materialsCost, laborCost, directCost, finalPrice },
      },
    }, { onConflict: 'revision_id' });
  if (snapErr) return { error: snapErr.message };

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'aprobada_para_enviar',
    'approve_for_client', comment, { final_quote_price: finalPrice });
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

export async function markRevisionSentToClient(
  revisionId: string,
  comment?: string,
) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!SEND_TO_CLIENT_FROM.includes(rev.status as RevisionStatus))
    return { error: `Transición inválida desde ${rev.status}` };

  // 058 — SNAPSHOT COMERCIAL: capturar el dólar oficial VIVO ANTES de congelar.
  // getLiveUsdRate upsertea org_usd_rate; si la tasa cambió, el trigger DB
  // re-deriva el ARS cacheado de los ítems USD de esta revisión (el estado
  // actual —aprobada_para_enviar— todavía NO está excluido de las cascadas).
  // Recién después se flipea el status: desde ahí el peso queda congelado a
  // este dólar y no se mueve nunca más. Best-effort: si no hay tasa (fuente
  // caída y sin valor guardado), se envía igual con usd_rate_at_send NULL
  // (los ítems conservan su último ARS derivado).
  const liveUsd = await getLiveUsdRate(ctx.supabase, ctx.orgId);
  const usdRateAtSend = liveUsd.available && liveUsd.rate && liveUsd.rate > 0 ? liveUsd.rate : null;

  const { error } = await ctx.supabase
    .from('budget_revisions')
    .update({
      status: 'enviada_cliente',
      emitted_at: new Date().toISOString(),
      // Dólar de referencia de la cotización congelada (columna mig 058).
      usd_rate_at_send: usdRateAtSend,
    })
    .eq('id', revisionId);
  if (error) return { error: error.message };

  // Fase 2.D — congelar snapshots de las composiciones de la revisión.
  // No bloquea el envío si falla un snapshot puntual (best-effort): el estado
  // ya cambió y la revisión está enviada. Errores quedan en consola del server.
  try {
    await takeRecipeSnapshots(ctx, revisionId);
  } catch (e) {
    console.error('takeRecipeSnapshots falló (revisión enviada igual):', e);
  }

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'enviada_cliente',
    'sent_to_client', comment);
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

export async function markRevisionAcceptedByClient(
  revisionId: string,
  comment?: string,
) {
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!ACCEPT_BY_CLIENT_FROM.includes(rev.status as RevisionStatus))
    return { error: `Transición inválida desde ${rev.status}` };

  const { error } = await ctx.supabase
    .from('budget_revisions')
    .update({ status: 'aceptada_cliente', closed_at: new Date().toISOString(), closed_by: ctx.userId })
    .eq('id', revisionId);
  if (error) return { error: error.message };

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'aceptada_cliente',
    'accepted_by_client', comment);
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

export async function rejectOrCancelRevision(
  revisionId: string,
  targetStatus: 'rechazada_cliente' | 'cancelada',
  comment: string,
) {
  if (!comment?.trim()) return { error: 'El comentario es obligatorio' };
  if (targetStatus !== 'rechazada_cliente' && targetStatus !== 'cancelada')
    return { error: 'Estado destino inválido' };
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!REJECT_OR_CANCEL_FROM.includes(rev.status as RevisionStatus))
    return { error: `Transición inválida desde ${rev.status}` };

  const { error } = await ctx.supabase
    .from('budget_revisions')
    .update({ status: targetStatus, closed_at: new Date().toISOString(), closed_by: ctx.userId })
    .eq('id', revisionId);
  if (error) return { error: error.message };

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, targetStatus,
    targetStatus === 'rechazada_cliente' ? 'rejected_by_client' : 'cancelled', comment);
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

// ── Fase 2.D — Recotizar: enviada_cliente → borrador ────────────────────────
// Vuelve una revisión enviada a borrador para re-trabajarla (cliente pidió
// ajuste, cambió un plazo, etc.). Los snapshots NO se borran (quedan como
// histórico). El cómputo vuelve a leer del catálogo vivo automáticamente
// (page.tsx sólo lee del snapshot cuando el status es enviada/aceptada).
const RECOTIZAR_FROM: RevisionStatus[] = ['enviada_cliente'];

export async function recotizarRevision(revisionId: string, motivo: string) {
  const reason = motivo?.trim() ?? '';
  if (reason.length < 20) {
    return { error: 'El motivo es obligatorio (mínimo 20 caracteres).' };
  }
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!RECOTIZAR_FROM.includes(rev.status as RevisionStatus)) {
    return { error: `Sólo se puede recotizar desde enviada_cliente (estado actual: ${rev.status})` };
  }

  const { error } = await ctx.supabase
    .from('budget_revisions')
    .update({ status: 'borrador' })
    .eq('id', revisionId)
    .eq('organization_id', ctx.orgId);
  if (error) return { error: error.message };

  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'borrador',
    'recotizar', reason);
  revalidateRevision(rev.project_id, revisionId);
  return { success: true };
}

// ── Reemplazo por cambio post-aceptación ────────────────────────────────────
// Duplica la revisión usando la lógica existente (createRevisionDuplicate-like)
// en transacción simple por pasos. La nueva revisión queda en 'borrador' con
// replaces_revision_id apuntando a la original. La original NO se modifica
// salvo su status a 'reemplazada' y su purchase_case se marca 'superseded'.

export async function createReplacementRevisionFromAccepted(
  revisionId: string,
  reason: string,
) {
  if (!reason?.trim()) return { error: 'El motivo es obligatorio' };
  const ctx = await getCtx(); if ('error' in ctx) return ctx;
  const rev = await loadRevision(ctx, revisionId);
  if (!rev) return { error: 'Revisión no encontrada' };
  if (!REPLACE_FROM.includes(rev.status as RevisionStatus))
    return { error: `Sólo se puede reemplazar desde aceptada/enviada (estado actual: ${rev.status})` };

  // Próximo número de revisión
  const { data: maxRow } = await ctx.supabase
    .from('budget_revisions')
    .select('revision_number')
    .eq('project_id', rev.project_id)
    .order('revision_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  const nextNumber = maxRow ? maxRow.revision_number + 1 : 0;

  // Cargar source completo
  const { data: source } = await ctx.supabase
    .from('budget_revisions')
    .select('id, name, load_template_id')
    .eq('id', revisionId)
    .maybeSingle();
  if (!source) return { error: 'Revisión origen no encontrada' };

  const newName = source.name
    ? `${source.name} (Reemplazo)`
    : `Reemplazo de Rev. ${rev.revision_number}`;

  // 1. Crear nueva revisión
  const { data: newRev, error: newErr } = await ctx.supabase
    .from('budget_revisions')
    .insert({
      organization_id: ctx.orgId,
      project_id: rev.project_id,
      revision_number: nextNumber,
      name: newName,
      status: 'borrador',
      load_template_id: source.load_template_id,
      replaces_revision_id: revisionId,
      replacement_reason: reason.trim(),
      created_by: ctx.userId,
    })
    .select('id')
    .single();
  if (newErr || !newRev) return { error: newErr?.message ?? 'Error al crear revisión' };

  // 2. Copiar secciones de cómputo (incluyendo varios_pct para preservar
  //    el % editado en la revisión origen; default 15% material si la origen
  //    estaba en 0 — protege contra regresión observada con secciones nuevas)
  const { data: srcSections } = await ctx.supabase
    .from('budget_revision_compute_sections')
    .select('catalog_category_id, cost_type, display_order, source_template_id, source_template_subcategory_id, varios_pct')
    .eq('revision_id', revisionId)
    .order('display_order');
  if (srcSections && srcSections.length > 0) {
    const rows = srcSections.map((s) => {
      const srcPct = Number(s.varios_pct ?? 0);
      const variosPct =
        s.cost_type === 'material' && srcPct === 0 ? 0.15 : srcPct;
      return {
        organization_id: ctx.orgId,
        revision_id: newRev.id,
        catalog_category_id: s.catalog_category_id,
        cost_type: s.cost_type,
        display_order: s.display_order,
        source_template_id: s.source_template_id,
        source_template_subcategory_id: s.source_template_subcategory_id,
        varios_pct: variosPct,
      };
    });
    const { error } = await ctx.supabase.from('budget_revision_compute_sections').insert(rows);
    if (error) return { error: error.message };
  }

  // 3. Niveles
  const { data: srcLevels } = await ctx.supabase
    .from('budget_levels')
    .select('id, name, description, multiplier, display_order')
    .eq('revision_id', revisionId)
    .order('display_order');
  const levelMap: Record<string, string> = {};
  for (const lvl of srcLevels ?? []) {
    const { data: nl, error } = await ctx.supabase
      .from('budget_levels')
      .insert({
        organization_id: ctx.orgId,
        revision_id: newRev.id,
        name: lvl.name,
        description: lvl.description,
        multiplier: lvl.multiplier,
        display_order: lvl.display_order,
      })
      .select('id').single();
    if (error || !nl) return { error: error?.message ?? 'Error al copiar nivel' };
    levelMap[lvl.id] = nl.id;
  }

  // 4. Tipologías
  const oldLvlIds = Object.keys(levelMap);
  const typMap: Record<string, string> = {};
  if (oldLvlIds.length > 0) {
    const { data: srcTyps } = await ctx.supabase
      .from('budget_typologies')
      .select('id, level_id, name, description, multiplier, display_order, template_id')
      .in('level_id', oldLvlIds)
      .order('display_order');
    for (const t of srcTyps ?? []) {
      const { data: nt, error } = await ctx.supabase
        .from('budget_typologies')
        .insert({
          organization_id: ctx.orgId,
          level_id: levelMap[t.level_id],
          name: t.name,
          description: t.description,
          multiplier: t.multiplier,
          display_order: t.display_order,
          template_id: t.template_id,
        })
        .select('id').single();
      if (error || !nt) return { error: error?.message ?? 'Error al copiar tipología' };
      typMap[t.id] = nt.id;
    }
  }

  // 5. Items
  const oldTypIds = Object.keys(typMap);
  if (oldTypIds.length > 0) {
    const { data: srcItems } = await ctx.supabase
      .from('budget_items')
      .select('typology_id, subcategory_id, subcategory_key, catalog_item_id, supplier_price_id, free_description, family_code, brand, unit_id, unit_symbol, quantity_base, unit_price, notes, display_order')
      .in('typology_id', oldTypIds)
      .order('display_order');
    if (srcItems && srcItems.length > 0) {
      const rows = srcItems.map((it) => ({
        organization_id: ctx.orgId,
        typology_id: typMap[it.typology_id],
        subcategory_id: it.subcategory_id,
        subcategory_key: it.subcategory_key,
        catalog_item_id: it.catalog_item_id,
        supplier_price_id: it.supplier_price_id,
        free_description: it.free_description,
        family_code: it.family_code,
        brand: it.brand,
        unit_id: it.unit_id,
        unit_symbol: it.unit_symbol,
        quantity_base: it.quantity_base,
        unit_price: it.unit_price,
        notes: it.notes,
        display_order: it.display_order,
      }));
      const { error } = await ctx.supabase.from('budget_items').insert(rows);
      if (error) return { error: error.message };
    }
  }

  // 6. Marcar la revisión original como reemplazada
  const { error: oldErr } = await ctx.supabase
    .from('budget_revisions')
    .update({ status: 'reemplazada' })
    .eq('id', revisionId);
  if (oldErr) return { error: oldErr.message };

  // 7. Pausar/superseded el purchase_case asociado, si existe
  await ctx.supabase
    .from('purchase_cases')
    .update({ status: 'superseded' })
    .eq('revision_id', revisionId);

  // 8. Eventos en ambas
  await logEvent(ctx, revisionId, rev.status as RevisionStatus, 'reemplazada',
    'replaced_by_revision', reason, { replaced_by: newRev.id });
  await logEvent(ctx, newRev.id, null, 'borrador',
    'created_as_replacement', reason, { replaces: revisionId });

  revalidateRevision(rev.project_id, revisionId);
  revalidateRevision(rev.project_id, newRev.id);
  return { success: true, newRevisionId: newRev.id };
}

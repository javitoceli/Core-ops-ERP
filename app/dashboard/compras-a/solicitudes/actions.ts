'use server';

// ── app/dashboard/compras-a/solicitudes/actions.ts ──────────────────────────
// Server Actions del tablero de carriles de Compras A. Patrón único del proyecto:
// getActionCtx (auth + org) → update scopeado por organization_id → revalidatePath
// → ActionResult. El comportamiento OPTIMISTA vive en el cliente (espejo local +
// revert); estas actions sólo persisten y devuelven { success } / { error }.
//
// Cargar precio y cancelar NO viven acá: se reusan addSupplierPrice (+ trigger 029)
// y cancelPriceRequest / cancelPriceRequestItem de compras-a/actions.ts.

import { randomUUID } from 'crypto';
import { revalidatePath } from 'next/cache';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import { getLiveUsdRate } from '@/lib/usdRateLive';
import type { ActionResult } from '@/lib/types/actions';
import type { CarrilVM, MessageVM } from './types';
import type { ThreadAttachment } from '@/components/ui/ConsultaThread';
import {
  CONSULTA_BUCKET, CONSULTA_MIME, CONSULTA_MAX_BYTES, CONSULTA_MAX_LABEL, CONSULTA_EXT_BY_MIME, signConsultaUrls,
} from '@/lib/consultaAttachments';
import {
  REQUEST_SELECT, ITEM_SELECT, MESSAGE_SELECT, FULL_PRICE_SELECT, resolvedPriceIdsOf,
  buildPriceArsMap, buildReferencedFullMap, buildMessagesByItem, buildOfficialLookups,
  toCarrilVM, groupItemsByRequest, recipeIdsOf,
  type RequestRow, type ItemRow, type RevisionRow, type MessageRow, type SupplierPriceFullRow,
  type RecipeOwnerRow,
} from './buildVM';
import type { Price } from '../types';

const REVALIDATE = '/dashboard/compras-a/solicitudes';

/** Compras marcó "pedí al proveedor" en un ítem (proveedor del catálogo o texto
 *  libre). Mueve la etapa del carril a "Esperando proveedor". Sólo ítems abiertos. */
export async function markRequestItemAsked(
  itemId: string,
  supplier: { id: string | null; text: string | null },
): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_request_items')
    .update({
      asked_at: new Date().toISOString(),
      asked_supplier_id: supplier.id,
      asked_supplier_text: supplier.text,
    })
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .eq('status', 'open');
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Deshacer "pedí al proveedor". */
export async function unmarkRequestItemAsked(itemId: string): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_request_items')
    .update({ asked_at: null, asked_supplier_id: null, asked_supplier_text: null })
    .eq('id', itemId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Cargar un PRECIO BORRADOR (no oficial) en un ítem de solicitud (sub-tanda F,
 *  mig 053). Vive en el price_request_item: NO escribe supplier_prices, NO crea
 *  precio oficial, NO cuenta en la cobertura del catálogo. Sólo ítems abiertos (un
 *  resuelto ya tiene oficial). El borrador "muere" en su cotización. */
export async function saveDraftPrice(
  requestItemId: string,
  currency: 'ARS' | 'USD',
  price: number,
  note: string | null,
): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  if (!(price > 0)) return { error: 'El precio debe ser mayor a 0' };
  if (currency !== 'ARS' && currency !== 'USD') return { error: 'Moneda inválida' };
  const { error } = await supabase
    .from('price_request_items')
    .update({
      draft_price: price,
      draft_currency: currency,
      draft_at: new Date().toISOString(),
      draft_note: note?.trim() ? note.trim() : null,
    })
    .eq('id', requestItemId)
    .eq('organization_id', orgId)
    .eq('status', 'open');
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Quitar el precio borrador de un ítem. */
export async function clearDraftPrice(requestItemId: string): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_request_items')
    .update({ draft_price: null, draft_currency: null, draft_at: null, draft_note: null })
    .eq('id', requestItemId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Compras tomó/abrió el pedido (solicitud → proceso). Idempotente: sólo sella la
 *  marca si estaba null (no la pisa en aperturas posteriores). */
export async function markRequestOpenedByCompras(requestId: string): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_review_requests')
    .update({ compras_opened_at: new Date().toISOString() })
    .eq('id', requestId)
    .eq('organization_id', orgId)
    .is('compras_opened_at', null);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Cerrar y archivar una obra: cancela TODOS sus pedidos sin terminar
 *  (open/in_progress) con un motivo opcional, lo que la manda al Historial
 *  (deriveObraEstado) y le llega el aviso a OT (la cancelación se ve en su pestaña
 *  Solicitudes). Sin restringir: si quedan pedidos sin finalizar, igual archiva
 *  (la confirmación + el motivo los pide la UI). Sin migración: reusa la máquina de
 *  estados canónica (cancelled) + change_reason de los ítems. */
export async function archiveObra(
  projectId: string,
  reason: string | null,
): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const reasonText = reason?.trim() ? reason.trim() : null;
  const now = new Date().toISOString();

  const { data: reqs, error: readErr } = await supabase
    .from('price_review_requests')
    .select('id')
    .eq('organization_id', orgId)
    .eq('project_id', projectId)
    .in('status', ['open', 'in_progress']);
  if (readErr) return { error: readErr.message };

  const ids = (reqs ?? []).map((r) => r.id);
  if (ids.length === 0) return { success: true }; // ya estaba todo terminado

  const { error: reqErr } = await supabase
    .from('price_review_requests')
    .update({ status: 'cancelled', resolved_at: now })
    .in('id', ids)
    .eq('organization_id', orgId);
  if (reqErr) return { error: reqErr.message };

  const { error: itemErr } = await supabase
    .from('price_request_items')
    .update({ status: 'cancelled', cancelled_at: now, change_reason: reasonText })
    .in('request_id', ids)
    .eq('organization_id', orgId)
    .eq('status', 'open');
  if (itemErr) return { error: itemErr.message };

  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Urgencia manual + fecha límite (target_date). El sistema NO reordena ni
 *  prioriza solo; el filtro "Con urgencia" sólo filtra. RESERVADA para el lado OT
 *  (Compras ya no marca urgencia desde su drawer — la urgencia la fija OT). */
export async function setRequestUrgent(
  requestId: string,
  isUrgent: boolean,
  targetDate: string | null,
): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_review_requests')
    .update({ is_urgent: isUrgent, target_date: targetDate })
    .eq('id', requestId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** CARGA PEREZOSA del Historial: detalle (carriles + ítems + precio vivo) de UNA
 *  obra cerrada, calculado server-side con los mismos builders que la vista Activas.
 *  La lista de Historial trae sólo cabeceras; esto se llama al abrir una obra. */
export async function fetchObraHistorialDetail(projectId: string): Promise<
  { error: string } | { success: true; carriles: CarrilVM[] }
> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;

  const [{ data: reqsRaw }, { data: revsRaw }] = await Promise.all([
    supabase
      .from('price_review_requests')
      .select(REQUEST_SELECT)
      .eq('organization_id', orgId)
      .eq('project_id', projectId),
    supabase
      .from('budget_revisions')
      .select('id, revision_number, name')
      .eq('organization_id', orgId),
  ]);
  const requests = (reqsRaw ?? []) as RequestRow[];
  if (requests.length === 0) return { success: true, carriles: [] };

  const { data: itemsRaw } = await supabase
    .from('price_request_items')
    .select(ITEM_SELECT)
    .eq('organization_id', orgId)
    .in('request_id', requests.map((r) => r.id));
  const items = (itemsRaw ?? []) as ItemRow[];

  const itemsByRequest = groupItemsByRequest(items);
  const revisionById = new Map(((revsRaw ?? []) as RevisionRow[]).map((r) => [r.id, r]));

  const priceArsById = new Map<string, number>();
  const resolvedIds = resolvedPriceIdsOf(items);
  let messagesByItem = new Map<string, MessageVM[]>();
  if (items.length > 0) {
    const { data: msgRaw } = await supabase
      .from('price_request_item_messages')
      .select(MESSAGE_SELECT)
      .eq('organization_id', orgId)
      .in('request_item_id', items.map((i) => i.id));
    const rows = (msgRaw ?? []) as MessageRow[];
    const signed = await signConsultaUrls(supabase, rows.flatMap((m) => (m.attachments ?? []).map((a) => a.storage_path)));
    messagesByItem = buildMessagesByItem(rows, signed);
  }
  // Precios vivos + marca/designación/unidad del oficial del que deriva un ítem
  // modificado por OT (sub-tanda E: `anterior → nuevo`).
  const derivedSpIds = Array.from(new Set(
    items.map((i) => i.derived_from_supplier_price_id).filter((x): x is string => !!x),
  ));
  const derivedCatIds = Array.from(new Set(
    items.map((i) => i.derived_from_catalog_item_id).filter((x): x is string => !!x),
  ));
  const spIds = Array.from(new Set([...resolvedIds, ...derivedSpIds]));
  let spRows: SupplierPriceFullRow[] = [];
  const referencedFullById = new Map<string, Price>();
  if (spIds.length > 0) {
    const { data } = await supabase
      .from('supplier_prices')
      .select(FULL_PRICE_SELECT)
      .in('id', spIds)
      .eq('organization_id', orgId);
    spRows = (data ?? []) as SupplierPriceFullRow[];
    // 058 — conversión USD con la tasa oficial viva (fallback snapshot por fila).
    const live = await getLiveUsdRate(supabase, orgId);
    const liveRate = live.available && live.rate && live.rate > 0 ? live.rate : null;
    for (const [k, v] of buildPriceArsMap(spRows, liveRate)) priceArsById.set(k, v);
    for (const [k, v] of buildReferencedFullMap(spRows)) referencedFullById.set(k, v);
  }
  let officialCatRows: Array<{ id: string; designation: string; unit_id: string | null }> = [];
  const unitSymbolById = new Map<string, string>();
  if (derivedCatIds.length > 0) {
    const [{ data: catData }, { data: unitData }] = await Promise.all([
      supabase.from('catalog_items').select('id, designation, unit_id').in('id', derivedCatIds).eq('organization_id', orgId),
      supabase.from('catalog_units').select('id, symbol').eq('organization_id', orgId),
    ]);
    officialCatRows = (catData ?? []) as Array<{ id: string; designation: string; unit_id: string | null }>;
    for (const u of (unitData ?? []) as Array<{ id: string; symbol: string }>) unitSymbolById.set(u.id, u.symbol);
  }
  // Compuesto dueño de cada receta pedida (componentes → "parte de <compuesto>").
  let recipeRows: RecipeOwnerRow[] = [];
  const compositeDesignationById = new Map<string, string>();
  const recipeIds = recipeIdsOf(items);
  if (recipeIds.length > 0) {
    const { data: recData } = await supabase
      .from('catalog_item_recipes')
      .select('id, composite_item_id')
      .in('id', recipeIds)
      .eq('organization_id', orgId);
    recipeRows = (recData ?? []) as RecipeOwnerRow[];
    const compositeIds = Array.from(new Set(recipeRows.map((r) => r.composite_item_id)));
    if (compositeIds.length > 0) {
      const { data: compData } = await supabase
        .from('catalog_items')
        .select('id, designation')
        .in('id', compositeIds)
        .eq('organization_id', orgId);
      for (const c of (compData ?? []) as Array<{ id: string; designation: string }>) {
        compositeDesignationById.set(c.id, c.designation);
      }
    }
  }
  const lookups = buildOfficialLookups(spRows, officialCatRows, unitSymbolById, recipeRows, compositeDesignationById);

  const carriles = requests
    .map((r) => toCarrilVM(r, itemsByRequest, revisionById, priceArsById, messagesByItem, lookups, referencedFullById))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt));
  return { success: true, carriles };
}

// ── Consulta de Compras a OT por ítem (texto + adjuntos imagen/PDF, mig 055) ──
// Constantes del bucket/tipos/tamaño y el firmado: fuente única en lib/consultaAttachments.

/** Compras escribe una consulta con texto y/o adjuntos (imagen/PDF). Inserta el
 *  mensaje, sube cada archivo al bucket privado bajo {org}/{messageId}/ y registra
 *  su metadata; devuelve el mensaje con las URLs firmadas listas para mostrar.
 *  Valida tipo (PNG/JPG/WebP/PDF) y tamaño (≤ 4 MB) por archivo. */
export async function postConsultaMessage(formData: FormData): Promise<
  { error: string } | { success: true; message: MessageVM }
> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, user, orgId } = ctx;

  const requestItemId = String(formData.get('requestItemId') ?? '');
  if (!requestItemId) return { error: 'Falta el ítem de la consulta' };
  const body = String(formData.get('body') ?? '').trim();
  const files = formData.getAll('files').filter((f): f is File => typeof f !== 'string' && f.size > 0);
  if (!body && files.length === 0) return { error: 'Escribí un mensaje o adjuntá un archivo' };
  for (const f of files) {
    if (!CONSULTA_MIME.has(f.type)) return { error: `Tipo no permitido: ${f.name} (sólo imagen o PDF)` };
    if (f.size > CONSULTA_MAX_BYTES) return { error: `"${f.name}" supera el máximo de ${CONSULTA_MAX_LABEL}` };
  }

  const { data: msg, error: msgErr } = await supabase
    .from('price_request_item_messages')
    .insert({
      organization_id: orgId, request_item_id: requestItemId,
      author_role: 'compras', author_id: user.id, body,
    })
    .select('id, created_at')
    .single();
  if (msgErr) return { error: msgErr.message };

  const attachments: ThreadAttachment[] = [];
  for (const f of files) {
    const ext = CONSULTA_EXT_BY_MIME[f.type] ?? 'bin';
    const path = `${orgId}/${msg.id}/${randomUUID()}.${ext}`;
    const { error: upErr } = await supabase.storage
      .from(CONSULTA_BUCKET)
      .upload(path, f, { contentType: f.type, upsert: false });
    if (upErr) return { error: `No se pudo subir ${f.name}: ${upErr.message}` };
    const { data: row, error: rowErr } = await supabase
      .from('price_request_item_message_attachments')
      .insert({
        organization_id: orgId, message_id: msg.id, storage_path: path,
        file_name: f.name, mime_type: f.type, size_bytes: f.size,
      })
      .select('id')
      .single();
    if (rowErr) return { error: rowErr.message };
    const { data: signed } = await supabase.storage.from(CONSULTA_BUCKET).createSignedUrl(path, 3600);
    attachments.push({ id: row.id, name: f.name, mimeType: f.type, url: signed?.signedUrl ?? null });
  }

  revalidatePath(REVALIDATE);
  return {
    success: true,
    message: { id: msg.id, authorRole: 'compras', body, createdAt: msg.created_at, attachments },
  };
}

/** Compras leyó el hilo de consulta de un ítem (consolidado): sella la lectura en
 *  la instancia representativa (now()) → el cómputo de no-leído (mensajes de OT
 *  posteriores a la última lectura) da 0. Indicador de no-leído, Parte 2 (mig 056).
 *  Sin revalidatePath: leer no cambia datos para otros; el cliente apaga optimista. */
export async function markThreadReadCompras(itemIds: string[]): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  if (itemIds.length === 0) return { success: true };
  const { error } = await supabase
    .from('price_request_items')
    .update({ last_read_compras_at: new Date().toISOString() })
    .in('id', itemIds)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  return { success: true };
}

/** URL firmada (1 h) de un adjunto ya guardado — carga perezosa al tocar el chip.
 *  RLS acota a la org del usuario (select sobre la tabla de adjuntos). */
export async function getConsultaAttachmentUrl(attachmentId: string): Promise<
  { error: string } | { success: true; url: string }
> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { data, error } = await supabase
    .from('price_request_item_message_attachments')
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

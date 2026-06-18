'use server';

// ── app/dashboard/compras-a/solicitudes/actions.ts ──────────────────────────
// Server Actions del tablero de carriles de Compras A. Patrón único del proyecto:
// getActionCtx (auth + org) → update scopeado por organization_id → revalidatePath
// → ActionResult. El comportamiento OPTIMISTA vive en el cliente (espejo local +
// revert); estas actions sólo persisten y devuelven { success } / { error }.
//
// Cargar precio y cancelar NO viven acá: se reusan addSupplierPrice (+ trigger 029)
// y cancelPriceRequest / cancelPriceRequestItem de compras-a/actions.ts.

import { revalidatePath } from 'next/cache';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import type { ActionResult } from '@/lib/types/actions';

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

/** Urgencia manual + fecha límite (target_date). El sistema NO reordena ni
 *  prioriza solo; el filtro "Con urgencia" sólo filtra. */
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

// ── lib/orderInvoices.ts ────────────────────────────────────────────────────
// Fuente única de las facturas adjuntas por orden de compra (mig 061):
// bucket, tipos/tamaño permitidos y firmado de URLs. Mismo criterio que
// lib/consultaAttachments (adjuntos del hilo de consulta).

import type { SupabaseClient } from '@supabase/supabase-js';

export const ORDER_INVOICE_BUCKET = 'ordenes-facturas';
export const ORDER_INVOICE_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
// 4 MB: mismo techo que CONSULTA_MAX_BYTES (body de Server Action en Vercel).
export const ORDER_INVOICE_MAX_BYTES = 4 * 1024 * 1024; // 4 MB
export const ORDER_INVOICE_MAX_LABEL = '4 MB';
export const ORDER_INVOICE_EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf',
};
const SIGNED_TTL = 3600; // 1 h

/** URL firmada (1 h) de una factura del bucket privado. */
export async function signOrderInvoiceUrl(
  supabase: SupabaseClient,
  path: string,
): Promise<string | null> {
  const { data } = await supabase.storage.from(ORDER_INVOICE_BUCKET).createSignedUrl(path, SIGNED_TTL);
  return data?.signedUrl ?? null;
}

// ── lib/consultaAttachments.ts ──────────────────────────────────────────────
// Fuente única de los adjuntos (imagen/PDF) del hilo de consulta por ítem
// (mig 055): nombre del bucket, tipos/tamaño permitidos, el fragmento de embed
// para los selects de PostgREST, y el firmado batch de URLs. Lo consumen ambos
// lados (Compras · Solicitudes y OT · revisión) para que el adjunto se vea y se
// pueda abrir desde los dos roles (misma org → RLS is_org_member lo permite).

import type { SupabaseClient } from '@supabase/supabase-js';

export const CONSULTA_BUCKET = 'consulta-adjuntos';
export const CONSULTA_MIME = new Set(['image/png', 'image/jpeg', 'image/webp', 'application/pdf']);
// 4 MB: techo compatible con el body de una Server Action en Vercel (4,5 MB
// duros por función) y con `serverActions.bodySizeLimit` de next.config.ts.
export const CONSULTA_MAX_BYTES = 4 * 1024 * 1024; // 4 MB
export const CONSULTA_MAX_LABEL = '4 MB';
export const CONSULTA_EXT_BY_MIME: Record<string, string> = {
  'image/png': 'png', 'image/jpeg': 'jpg', 'image/webp': 'webp', 'application/pdf': 'pdf',
};
const SIGNED_TTL = 3600; // 1 h

/** Embed de PostgREST para traer la metadata de adjuntos junto con cada mensaje. */
export const ATTACHMENTS_EMBED =
  'attachments:price_request_item_message_attachments(id, file_name, mime_type, storage_path)';

/** Ídem para el hilo por línea de Compras B ↔ OT (mig 064; MISMO bucket). */
export const COMPRAS_B_ATTACHMENTS_EMBED =
  'attachments:purchase_line_message_attachments(id, file_name, mime_type, storage_path)';

/** Firma (batch) las URLs de un conjunto de paths del bucket privado. Devuelve un
 *  mapa path → URL firmada. Una sola llamada para todos los adjuntos cargados. */
export async function signConsultaUrls(
  supabase: SupabaseClient,
  paths: ReadonlyArray<string | null | undefined>,
): Promise<Map<string, string>> {
  const out = new Map<string, string>();
  const uniq = Array.from(new Set(paths.filter((p): p is string => !!p)));
  if (uniq.length === 0) return out;
  const { data } = await supabase.storage.from(CONSULTA_BUCKET).createSignedUrls(uniq, SIGNED_TTL);
  for (const r of data ?? []) {
    if (r.path && r.signedUrl) out.set(r.path, r.signedUrl);
  }
  return out;
}

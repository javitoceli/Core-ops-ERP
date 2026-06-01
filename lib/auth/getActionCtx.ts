import { createServerSupabaseClient } from '@/lib/supabase/server';
import type { User } from '@supabase/supabase-js';

export type ActionCtx = {
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>;
  user: User;
  orgId: string;
};

/**
 * Error de auth con tipos LITERALES (no `string` ancho) a propósito: al volver
 * por `return ctx;` desde una action, TypeScript infiere el retorno con las
 * propiedades complementarias opcionales (`success?: undefined`) y el cliente
 * puede seguir leyendo `result.error` directo, igual que con los helpers
 * locales previos que usaban `as const`. Anchar a `string` rompería ese acceso.
 */
export type ActionAuthError = { error: 'No autenticado' } | { error: 'Sin organización' };

/**
 * Contexto único de autenticación para Server Actions (A1 — fuente única, Master
 * Plan §7). Reemplaza los helpers locales que cada módulo duplicaba
 * (`getAuth`/`getCtx`/`getOrgId`). Una sola consulta a `organization_members`.
 *
 * NO usa `React.cache` a propósito: los Server Actions son requests separados, no
 * comparten render. La versión memoizada para Server Components es
 * `getCurrentUserOrg` en `lib/supabase/server.ts` (ver P12).
 *
 * Devuelve la unión discriminada `{ error } | { supabase, user, orgId }`. El caller
 * hace `if ('error' in ctx) return ctx;` (o mapea el error a su propio shape) y
 * luego destructura. Strings de error: `'No autenticado'` (sin sesión) /
 * `'Sin organización'` (sin membresía), conservando la convención existente.
 */
export async function getActionCtx(): Promise<ActionCtx | ActionAuthError> {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) return { error: 'No autenticado' };
  const { data: m } = await supabase
    .from('organization_members')
    .select('organization_id')
    .eq('user_id', user.id)
    .maybeSingle();
  const orgId = (m?.organization_id ?? null) as string | null;
  if (!orgId) return { error: 'Sin organización' };
  return { supabase, user, orgId };
}

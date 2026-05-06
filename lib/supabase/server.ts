import { createServerClient } from '@supabase/ssr';
import { cookies } from 'next/headers';
import { cache } from 'react';

/**
 * Server-side Supabase client con manejo de cookies para sesiones.
 * Usar en Server Components y Server Actions.
 */
export async function createServerSupabaseClient() {
  const cookieStore = await cookies();

  return createServerClient(
    process.env.NEXT_PUBLIC_SUPABASE_URL!,
    process.env.NEXT_PUBLIC_SUPABASE_ANON_KEY!,
    {
      cookies: {
        getAll() {
          return cookieStore.getAll();
        },
        setAll(cookiesToSet) {
          try {
            cookiesToSet.forEach(({ name, value, options }) =>
              cookieStore.set(name, value, options)
            );
          } catch {
            // Server Component — cookies de solo lectura; el middleware se encarga de refrescarlas.
          }
        },
      },
    }
  );
}

/**
 * Resuelve `user`, `orgId` y `role` para el request actual.
 *
 * Memoizado vía `React.cache` → dentro de un mismo render (layout + page del
 * mismo navegación) los callers comparten el mismo resultado, evitando
 * `auth.getUser()` y la consulta a `organization_members` repetidos.
 *
 * No redirige: cada caller decide. Devuelve `user=null` si no hay sesión,
 * `orgId=null` si la sesión existe pero no hay membresía.
 */
export const getCurrentUserOrg = cache(async () => {
  const supabase = await createServerSupabaseClient();
  const { data: { user } } = await supabase.auth.getUser();
  if (!user) {
    return { user: null, orgId: null as string | null, role: null as string | null };
  }
  const { data: m } = await supabase
    .from('organization_members')
    .select('organization_id, role')
    .eq('user_id', user.id)
    .maybeSingle();
  return {
    user,
    orgId: (m?.organization_id ?? null) as string | null,
    role: (m?.role ?? null) as string | null,
  };
});

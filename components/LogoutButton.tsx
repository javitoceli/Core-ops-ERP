'use client';

import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';

export default function LogoutButton() {
  const router = useRouter();

  async function handleLogout() {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  return (
    <button
      onClick={handleLogout}
      className="rounded-input px-2 py-1 text-ui-body text-muted transition-theme duration-200 hover:text-fg"
    >
      Cerrar sesión
    </button>
  );
}

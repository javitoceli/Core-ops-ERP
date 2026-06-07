'use client';

import { useState } from 'react';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';

export default function SetupForm() {
  const router = useRouter();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const { error } = await supabase.rpc('bootstrap_user_setup', {
      p_org_name: name,
    });

    if (error) {
      setError(
        error.message ||
          'No se pudo crear la organización. Intentá nuevamente.'
      );
      setLoading(false);
      return;
    }

    router.push('/dashboard');
    router.refresh();
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-8 shadow-card">
        <h1 className="mb-1 text-ui-heading font-bold tracking-ui-tight text-fg">
          Configurá tu organización
        </h1>
        <p className="mb-8 text-ui-body text-muted">
          Esta es la cuenta principal de tu empresa. Vas a quedar como
          administrador.
        </p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-ui-body font-medium text-fg">
              Nombre de la organización
            </label>
            <input
              type="text"
              value={name}
              onChange={(e) => setName(e.target.value)}
              required
              autoFocus
              maxLength={120}
              placeholder="Ej: IEC Obras &amp; Servicios"
              className="w-full rounded-input border border-line-2 bg-inset px-3 py-2 text-ui-body text-fg placeholder:text-faint transition-theme duration-200 focus:outline-none focus:border-accent"
            />
          </div>

          {error && <p className="text-ui-body text-neg">{error}</p>}

          <button
            type="submit"
            disabled={loading || !name.trim()}
            className="w-full rounded-btn border border-cta-border bg-cta-bg px-4 py-2 text-ui-body font-semibold text-white transition-theme duration-200 hover:brightness-110 disabled:opacity-50"
          >
            {loading ? 'Creando...' : 'Crear organización'}
          </button>
        </form>
      </div>
    </main>
  );
}

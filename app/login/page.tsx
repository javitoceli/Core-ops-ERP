'use client';

import { useState } from 'react';
import Image from 'next/image';
import { useRouter } from 'next/navigation';
import { supabase } from '@/lib/supabase/client';

const FIELD =
  'w-full rounded-input border border-line-2 bg-inset px-3 py-2 text-ui-body text-fg placeholder:text-faint transition-theme duration-200 focus:outline-none focus:border-accent';

export default function LoginPage() {
  const router = useRouter();
  const [email, setEmail] = useState('');
  const [password, setPassword] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  async function handleSubmit(e: React.FormEvent) {
    e.preventDefault();
    setLoading(true);
    setError(null);

    const { error } = await supabase.auth.signInWithPassword({ email, password });

    if (error) {
      setError('Credenciales incorrectas. Verificá email y contraseña.');
      setLoading(false);
    } else {
      router.push('/dashboard');
      router.refresh();
    }
  }

  return (
    <main className="flex min-h-screen items-center justify-center bg-bg px-4">
      <div className="w-full max-w-sm rounded-card border border-line bg-surface p-8 shadow-card">
        <Image
          src="/brand/iec-logo.png"
          alt="IEC Obras & Servicios"
          width={300}
          height={49}
          priority
          className="app-logo mb-6 h-6 w-auto"
        />
        <p className="mb-8 text-ui-body text-muted">Ingresá con tu cuenta de trabajo.</p>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="mb-1 block text-ui-body font-medium text-fg">
              Email
            </label>
            <input
              type="email"
              value={email}
              onChange={(e) => setEmail(e.target.value)}
              required
              autoComplete="email"
              className={FIELD}
            />
          </div>

          <div>
            <label className="mb-1 block text-ui-body font-medium text-fg">
              Contraseña
            </label>
            <input
              type="password"
              value={password}
              onChange={(e) => setPassword(e.target.value)}
              required
              autoComplete="current-password"
              className={FIELD}
            />
          </div>

          {error && <p className="text-ui-body text-neg">{error}</p>}

          <button
            type="submit"
            disabled={loading}
            className="w-full rounded-btn border border-cta-border bg-cta-bg px-4 py-2 text-ui-body font-semibold text-white transition-theme duration-200 hover:brightness-110 disabled:opacity-50"
          >
            {loading ? 'Ingresando...' : 'Ingresar'}
          </button>
        </form>
      </div>
    </main>
  );
}

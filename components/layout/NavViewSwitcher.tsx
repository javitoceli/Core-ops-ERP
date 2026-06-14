'use client';

// ── components/layout/NavViewSwitcher.tsx ────────────────────────────────────
// Selector "Ver como…" (Cambio 3). SÓLO-DEV: previsualiza el sidebar de cada
// área como lo vería su usuario final, y vuelve a la vista de administrador.
// No enforcea acceso (no toca auth/RLS): sólo cambia qué muestra el sidebar y a
// qué landing salta. En producción no se renderiza.

import { useRouter } from 'next/navigation';
import { Eye } from 'lucide-react';
import { NAV_AREAS } from '@/lib/nav/config';
import { areaLanding, getArea } from '@/lib/nav/match';
import { NAV_PREVIEW_ENABLED, useNavView, type NavView } from './NavViewContext';

export default function NavViewSwitcher() {
  const { view, setView } = useNavView();
  const router = useRouter();

  if (!NAV_PREVIEW_ENABLED) return null;

  // Áreas previsualizables: habilitadas y con landing real. "Panel General" es
  // el landing del propio admin, no se ofrece como área aparte.
  const previewable = NAV_AREAS.filter(
    (a) => a.enabled && a.id !== 'panel-general' && areaLanding(a) !== null,
  );

  function handleChange(next: NavView) {
    setView(next);
    // Cada vista define su landing por defecto: admin → Panel General; un área →
    // su Inicio. Navegar entre secciones no requiere Optimistic UI (Master Plan).
    if (next === 'admin') {
      router.push('/dashboard');
      return;
    }
    const area = getArea(next);
    const landing = area ? areaLanding(area) : null;
    if (landing) router.push(landing);
  }

  return (
    <label
      className="hidden items-center gap-2 sm:flex"
      title="Previsualización de navegación · sólo desarrollo"
    >
      <span className="inline-flex items-center gap-1 rounded-chip border border-line-2 bg-surface-2 px-1.5 py-0.5 text-ui-label uppercase tracking-label text-faint">
        <Eye size={13} strokeWidth={2} aria-hidden />
        Dev · Ver como
      </span>
      <select
        value={view}
        onChange={(e) => handleChange(e.target.value as NavView)}
        aria-label="Previsualizar navegación como"
        className="rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-base text-fg transition-theme duration-200 focus:outline-none focus:border-accent"
      >
        <option value="admin">Administrador</option>
        {previewable.map((a) => (
          <option key={a.id} value={a.id}>
            {a.label}
          </option>
        ))}
      </select>
    </label>
  );
}

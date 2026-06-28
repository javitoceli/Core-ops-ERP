'use client';

// ── components/layout/AccountMenu.tsx ────────────────────────────────────────
// Control de cuenta al PIE del sidebar. Reemplaza los controles sueltos (cambiar
// tema + cerrar sesión) que vivían en la barra superior: ahí no van en un
// dashboard de carga. Al abrirlo, despliega Configuración (placeholder, aún sin
// pantalla), selector de Tema (oscuro → grey → claro) y Cerrar sesión.
// Funciona en los dos estados del sidebar (Design System §7): fila completa con
// email en la landing (expandido) y botón-avatar en el rail (colapsado). El
// popover abre hacia ARRIBA (el control está abajo) y cierra por click-afuera/Esc.

import { useEffect, useRef, useState } from 'react';
import { useRouter } from 'next/navigation';
import { Settings, LogOut, Moon, Contrast, Sun, ChevronUp } from 'lucide-react';
import { supabase } from '@/lib/supabase/client';
import { useTheme, type Theme } from '@/components/theme/ThemeProvider';

const THEME_ICON: Record<Theme, typeof Moon> = { dark: Moon, grey: Contrast, light: Sun };
const THEME_LABEL: Record<Theme, string> = { dark: 'Oscuro', grey: 'Grey', light: 'Claro' };
const THEMES: Theme[] = ['dark', 'grey', 'light'];

export default function AccountMenu({
  email,
  collapsed,
}: {
  email: string | null;
  collapsed: boolean;
}) {
  const router = useRouter();
  const { theme, setTheme } = useTheme();
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    function onDown(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    function onKey(e: KeyboardEvent) {
      if (e.key === 'Escape') setOpen(false);
    }
    window.addEventListener('mousedown', onDown);
    window.addEventListener('keydown', onKey);
    return () => {
      window.removeEventListener('mousedown', onDown);
      window.removeEventListener('keydown', onKey);
    };
  }, [open]);

  async function logout() {
    await supabase.auth.signOut();
    router.push('/login');
    router.refresh();
  }

  const initial = (email?.trim()?.[0] ?? 'U').toUpperCase();

  return (
    <div ref={ref} className="relative">
      {/* Disparador */}
      {collapsed ? (
        <button
          type="button"
          onClick={() => setOpen((p) => !p)}
          aria-haspopup="menu"
          aria-expanded={open}
          aria-label="Cuenta"
          className="grid h-9 w-9 place-items-center rounded-btn text-faint transition-theme duration-200 hover:bg-raise hover:text-fg"
        >
          <span className="grid h-7 w-7 place-items-center rounded-full bg-raise text-ui-sm font-semibold text-fg">
            {initial}
          </span>
        </button>
      ) : (
        <button
          type="button"
          onClick={() => setOpen((p) => !p)}
          aria-haspopup="menu"
          aria-expanded={open}
          className="flex w-full items-center gap-2.5 rounded-input px-2 py-1.5 text-left transition-theme duration-200 hover:bg-raise"
        >
          <span className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-raise text-ui-sm font-semibold text-fg">
            {initial}
          </span>
          <span className="min-w-0 flex-1">
            <span className="block truncate text-ui-base font-medium text-fg">{email ?? 'Cuenta'}</span>
            <span className="block text-ui-label uppercase tracking-label text-faint">ERP MVP 01</span>
          </span>
          <ChevronUp
            size={16}
            strokeWidth={2}
            className={`shrink-0 text-faint transition-transform duration-200 ${open ? '' : 'rotate-180'}`}
            aria-hidden
          />
        </button>
      )}

      {/* Popover (abre hacia arriba) */}
      {open && (
        <div
          role="menu"
          className={`absolute bottom-full z-50 mb-2 overflow-hidden rounded-card border border-line-2 bg-card shadow-pop motion-safe:animate-panel-in ${
            collapsed ? 'left-0 w-60' : 'inset-x-0'
          }`}
        >
          <div className="border-b border-line px-3 py-2.5">
            <p className="truncate text-ui-base font-medium text-fg">{email ?? 'Cuenta'}</p>
            <p className="text-ui-label uppercase tracking-label text-faint">Sesión iniciada</p>
          </div>

          <div className="p-1.5">
            {/* Configuración — todavía sin pantalla (placeholder, mismo idiom que
                los ítems "Pronto" del nav). */}
            <span className="flex cursor-default items-center gap-2.5 rounded-input px-2.5 py-2 text-ui-base text-faint/70">
              <Settings size={16} strokeWidth={2} className="shrink-0 text-faint/60" aria-hidden />
              Configuración
              <span className="ml-auto text-ui-label font-medium uppercase tracking-label text-faint">Pronto</span>
            </span>

            {/* Tema — selector de los 3 temas (oscuro / grey / claro). */}
            <div className="px-2.5 pb-1 pt-2 text-ui-label uppercase tracking-label text-faint">Tema</div>
            <div className="flex gap-1 px-1.5 pb-1">
              {THEMES.map((t) => {
                const Icon = THEME_ICON[t];
                const on = theme === t;
                return (
                  <button
                    key={t}
                    type="button"
                    onClick={() => setTheme(t)}
                    aria-pressed={on}
                    className={`flex flex-1 flex-col items-center gap-1 rounded-input border px-1 py-1.5 text-ui-label transition-theme ${
                      on
                        ? 'border-cta-border bg-nav-on text-accent-ink'
                        : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
                    }`}
                  >
                    <Icon size={16} strokeWidth={2} aria-hidden />
                    {THEME_LABEL[t]}
                  </button>
                );
              })}
            </div>

            {/* Cerrar sesión */}
            <button
              type="button"
              onClick={logout}
              role="menuitem"
              className="mt-1 flex w-full items-center gap-2.5 rounded-input px-2.5 py-2 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
            >
              <LogOut size={16} strokeWidth={2} className="shrink-0" aria-hidden />
              Cerrar sesión
            </button>
          </div>
        </div>
      )}
    </div>
  );
}

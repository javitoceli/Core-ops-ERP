'use client';

// ── components/layout/NavViewContext.tsx ─────────────────────────────────────
// Estado de la "vista activa" del sidebar (Cambio 3): `admin` o un id de área.
//
// IMPORTANTE: esto NO es control de acceso. Es previsualización visual de
// desarrollo para diseñar cada área como la vería su usuario final. No toca auth
// ni RLS, no agrega redirecciones de seguridad. En producción el selector no
// existe y la vista efectiva es siempre `admin` (todas las áreas), pase lo que
// pase en localStorage — salvo que se habilite explícitamente por entorno
// (NEXT_PUBLIC_NAV_PREVIEW=1, pensado para el despliegue de demostración). La
// futura capa de permisos reemplazará este andamiaje.

import { createContext, useCallback, useContext, useEffect, useState } from 'react';
import { NAV_AREAS } from '@/lib/nav/config';
import type { AreaId } from '@/lib/nav/types';

export type NavView = 'admin' | AreaId;

/** El selector de previsualización existe fuera de producción y, en producción,
 *  sólo si `NEXT_PUBLIC_NAV_PREVIEW=1` está presente en el build (demo). Sin la
 *  variable, un build de producción no lo muestra (`npm run build && start` ⇒
 *  production). Apagar la variable lo devuelve al estado sólo-dev. */
export const NAV_PREVIEW_ENABLED =
  process.env.NODE_ENV !== 'production' ||
  process.env.NEXT_PUBLIC_NAV_PREVIEW === '1';

const STORAGE_KEY = 'coreops:nav-view';

function isValidView(value: string | null): value is NavView {
  if (value === 'admin') return true;
  return NAV_AREAS.some((a) => a.id === value && a.enabled);
}

type NavViewContextValue = {
  view: NavView;
  setView: (next: NavView) => void;
};

const NavViewContext = createContext<NavViewContextValue | null>(null);

export function NavViewProvider({ children }: { children: React.ReactNode }) {
  const [view, setViewState] = useState<NavView>('admin');

  // Rehidratar desde localStorage tras el mount (evita mismatch de SSR: server y
  // cliente arrancan en `admin`; el valor persistido se aplica después).
  useEffect(() => {
    if (!NAV_PREVIEW_ENABLED) return;
    try {
      const stored = window.localStorage.getItem(STORAGE_KEY);
      if (isValidView(stored)) setViewState(stored);
    } catch {
      /* localStorage no disponible: queda en admin */
    }
  }, []);

  const setView = useCallback((next: NavView) => {
    if (!NAV_PREVIEW_ENABLED) return;
    setViewState(next);
    try {
      window.localStorage.setItem(STORAGE_KEY, next);
    } catch {
      /* ignore */
    }
  }, []);

  // En producción la vista efectiva es siempre admin (sin previsualización).
  const value: NavViewContextValue = NAV_PREVIEW_ENABLED
    ? { view, setView }
    : { view: 'admin', setView };

  return <NavViewContext.Provider value={value}>{children}</NavViewContext.Provider>;
}

export function useNavView(): NavViewContextValue {
  const ctx = useContext(NavViewContext);
  if (!ctx) throw new Error('useNavView debe usarse dentro de <NavViewProvider>');
  return ctx;
}

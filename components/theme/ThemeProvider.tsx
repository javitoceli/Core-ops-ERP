'use client';

// ── components/theme/ThemeProvider.tsx ──────────────────────────────────────
// Fuente única del estado de tema (Design System: tres temas oficiales).
// El `data-theme` real lo fija un script inline en <head> ANTES de hidratar
// (anti-FOUC, ver app/layout.tsx); este provider sincroniza el estado de React
// con ese atributo y persiste los cambios en localStorage.
//
// Orden del ciclo del toggle: oscuro → grey → claro → oscuro.

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';

export type Theme = 'dark' | 'grey' | 'light';

const THEMES: Theme[] = ['dark', 'grey', 'light'];
export const THEME_STORAGE_KEY = 'iec-theme';

function isTheme(v: string | null): v is Theme {
  return v === 'dark' || v === 'grey' || v === 'light';
}

type ThemeContextValue = {
  theme: Theme;
  setTheme: (t: Theme) => void;
  /** Avanza al siguiente tema del ciclo (oscuro → grey → claro → oscuro). */
  cycleTheme: () => void;
};

const ThemeContext = createContext<ThemeContextValue | null>(null);

export function ThemeProvider({ children }: { children: ReactNode }) {
  // Estado inicial 'dark' para SSR; en el primer effect lo sincronizamos con el
  // atributo que ya dejó el script anti-FOUC (evita parpadeo y mismatch).
  const [theme, setThemeState] = useState<Theme>('dark');

  useEffect(() => {
    const current = document.documentElement.getAttribute('data-theme');
    if (isTheme(current)) setThemeState(current);
  }, []);

  const applyTheme = useCallback((t: Theme) => {
    document.documentElement.setAttribute('data-theme', t);
    try {
      localStorage.setItem(THEME_STORAGE_KEY, t);
    } catch {
      /* storage no disponible (modo privado, etc.): el tema vive en memoria */
    }
    setThemeState(t);
  }, []);

  const cycleTheme = useCallback(() => {
    const next = THEMES[(THEMES.indexOf(theme) + 1) % THEMES.length];
    applyTheme(next);
  }, [theme, applyTheme]);

  const value = useMemo<ThemeContextValue>(
    () => ({ theme, setTheme: applyTheme, cycleTheme }),
    [theme, applyTheme, cycleTheme],
  );

  return <ThemeContext.Provider value={value}>{children}</ThemeContext.Provider>;
}

export function useTheme(): ThemeContextValue {
  const ctx = useContext(ThemeContext);
  if (!ctx) throw new Error('useTheme debe usarse dentro de <ThemeProvider>');
  return ctx;
}

'use client';

// ── components/theme/ThemeToggle.tsx ────────────────────────────────────────
// Toggle de tema: cicla oscuro → grey → claro (persistente vía ThemeProvider).
// Muestra el ícono del tema ACTUAL (Design System: moon / contrast / sun).
// Ícono Lucide, trazo 2px, ~18px, color --muted en reposo y --accent-ink al hover
// (es una acción). Transición segura (sin background-color, ver anti-bug theming).

import { Moon, Contrast, Sun } from 'lucide-react';
import { useTheme, type Theme } from './ThemeProvider';

const ICON: Record<Theme, typeof Moon> = {
  dark: Moon,
  grey: Contrast,
  light: Sun,
};

const LABEL: Record<Theme, string> = {
  dark: 'oscuro',
  grey: 'grey',
  light: 'claro',
};

export function ThemeToggle({ className = '' }: { className?: string }) {
  const { theme, cycleTheme } = useTheme();
  const Icon = ICON[theme];

  return (
    <button
      type="button"
      onClick={cycleTheme}
      aria-label={`Tema: ${LABEL[theme]}. Cambiar tema`}
      title={`Tema: ${LABEL[theme]} · clic para cambiar`}
      className={`inline-flex h-8 w-8 items-center justify-center rounded-input text-muted transition-theme duration-200 hover:bg-raise hover:text-accent-ink ${className}`}
    >
      <Icon size={18} strokeWidth={2} aria-hidden />
    </button>
  );
}

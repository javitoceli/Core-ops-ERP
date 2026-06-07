// ── components/ui/Tabs.tsx ──────────────────────────────────────────────────
// Tab base reutilizable y FUENTE ÚNICA de tabs de la aplicación (Master Plan §5
// convención visual / §7 lógica compartida + CLAUDE.md §4 componentes base).
//
// Unifica el acento de tab activo en toda la app: históricamente cada módulo
// definía su propio color (indigo en Análisis de OT, blue en Recetas, gray-900 en
// Compras B / Catálogo). Re-skineado a tokens (Design System): activo = borde
// inferior de acento + texto --text, SIN fondo de color. Cambiar el estilo acá lo
// cambia en todos los tab bars migrados.
//
// Tamaños:
//   · 'sm' (default) → sub-tabs densos (Compras B, Análisis OT, Recetas).
//   · 'md'           → tabs de nivel superior (Catálogo).

import type { ReactNode } from 'react';

type Size = 'sm' | 'md';

const SIZE_CLASS: Record<Size, string> = {
  sm: 'px-3 py-2 text-[11px]',
  md: 'px-4 py-2 text-sm',
};

export function Tab({
  active,
  onClick,
  disabled,
  size = 'sm',
  title,
  children,
}: {
  active: boolean;
  onClick: () => void;
  disabled?: boolean;
  size?: Size;
  title?: string;
  children: ReactNode;
}) {
  return (
    <button
      type="button"
      role="tab"
      aria-selected={active}
      onClick={onClick}
      disabled={disabled}
      title={title}
      className={[
        SIZE_CLASS[size],
        'font-medium border-b-2 -mb-px transition-theme duration-200 disabled:cursor-not-allowed disabled:opacity-50',
        active
          ? 'border-accent text-fg'
          : 'border-transparent text-muted hover:text-fg',
      ].join(' ')}
    >
      {children}
    </button>
  );
}

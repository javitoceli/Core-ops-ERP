// ── components/ui/Button.tsx ────────────────────────────────────────────────
// Botón base reutilizable (Master Plan §7 / CLAUDE.md §4). Unifica el color de
// la acción primaria en UN solo lugar: históricamente convivían gray-900 (Compras
// A / Catálogo, ver lib/ui-classes.BTN) y blue-600 (Compras B) para la misma
// intención. La acción primaria canónica es gray-900.
//
// Migración incremental (FD2): los call-sites se migran de a poco; los que aún
// no se migraron siguen funcionando con sus clases inline. Cuando todo esté
// migrado, cambiar el color primario acá lo cambia en toda la app.

import { forwardRef, type ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

const VARIANT_CLASS: Record<Variant, string> = {
  primary:   'bg-gray-900 text-white hover:bg-gray-700 disabled:opacity-50',
  secondary: 'border border-gray-300 bg-white text-gray-700 hover:bg-gray-50 disabled:opacity-50',
  ghost:     'text-gray-600 hover:bg-gray-100 disabled:opacity-50',
  danger:    'bg-red-600 text-white hover:bg-red-700 disabled:opacity-50',
};

const SIZE_CLASS: Record<Size, string> = {
  sm: 'px-2.5 py-1 text-xs',
  md: 'px-3 py-1.5 text-xs',
};

export type ButtonProps = ButtonHTMLAttributes<HTMLButtonElement> & {
  variant?: Variant;
  size?: Size;
};

/**
 * Botón base. `className` se concatena al final para extras puntuales (ancho,
 * margen, etc.); evitá pasar clases que choquen con variant/size (no hay
 * tailwind-merge en el proyecto).
 */
export const Button = forwardRef<HTMLButtonElement, ButtonProps>(function Button(
  { variant = 'primary', size = 'md', className = '', type = 'button', ...rest },
  ref,
) {
  return (
    <button
      ref={ref}
      type={type}
      className={`rounded font-medium transition-colors ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${className}`}
      {...rest}
    />
  );
});

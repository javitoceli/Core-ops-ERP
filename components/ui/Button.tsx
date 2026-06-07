// ── components/ui/Button.tsx ────────────────────────────────────────────────
// Botón base reutilizable (Master Plan §7 / CLAUDE.md §4). Unifica la acción
// primaria en UN solo lugar. Re-skineado a tokens de identidad (Design System §7):
// primario = combo CTA (fondo --cta-bg, texto blanco; el acento va en el "+" del
// call-site). Secundario, ghost y danger por rol.
//
// Migración incremental (FD2): los call-sites se migran de a poco; los que aún
// no se migraron siguen funcionando con sus clases inline. Cambiar el estilo acá
// lo cambia en toda la app.

import { forwardRef, type ButtonHTMLAttributes } from 'react';

type Variant = 'primary' | 'secondary' | 'ghost' | 'danger';
type Size = 'sm' | 'md';

const VARIANT_CLASS: Record<Variant, string> = {
  primary:   'border border-cta-border bg-cta-bg text-white hover:brightness-110 disabled:opacity-50',
  secondary: 'border border-line-2 bg-surface-2 text-fg hover:bg-raise disabled:opacity-50',
  ghost:     'text-muted hover:bg-raise hover:text-fg disabled:opacity-50',
  danger:    'bg-neg text-white hover:brightness-110 disabled:opacity-50',
};

const SIZE_CLASS: Record<Size, string> = {
  sm: 'px-2.5 py-1 text-ui-base',
  md: 'px-3 py-1.5 text-ui-base',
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
      className={`inline-flex items-center justify-center gap-1.5 rounded-btn font-medium transition-theme duration-200 ${VARIANT_CLASS[variant]} ${SIZE_CLASS[size]} ${className}`}
      {...rest}
    />
  );
});

// ── lib/ui-classes.ts ───────────────────────────────────────────────────────
// Clases Tailwind compartidas para controles densos de formulario (Master Plan
// §7: fuente única). Antes estaban duplicadas en PurchasesClient y CatalogClient.
// Re-skineadas a tokens de identidad (Design System): inputs hundidos (--inset),
// borde --line-2, foco en acento; botón primario = combo CTA (fondo --cta-bg,
// texto blanco). Sin colores crudos de la paleta Tailwind.

/** Input de texto denso: superficie hundida, borde, foco en acento. */
export const IN = 'w-full rounded-input border border-line-2 bg-inset px-2 py-1.5 text-ui-base text-fg placeholder:text-faint transition-theme duration-200 focus:outline-none focus:border-accent';

/** Select denso (mismo tratamiento que IN). */
export const SEL = 'w-full rounded-input border border-line-2 bg-inset px-2 py-1.5 text-ui-base text-fg transition-theme duration-200 focus:outline-none focus:border-accent';

/** Botón de acción primaria (combo CTA: fondo verde oscuro + texto blanco). */
export const BTN = 'inline-flex items-center justify-center gap-2 rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-ui-base font-semibold text-white transition-theme duration-200 hover:brightness-110 disabled:opacity-50';

/** Features OpenType de Inter estilo SF Pro (estándar tipográfico del producto).
 *  Ya se aplican a nivel `body` GLOBAL en `app/globals.css` (todo el texto nace
 *  con ellas). Esta constante queda para call-sites que necesiten fijarlas en un
 *  contenedor puntual; aplicarla es redundante con el body (mismos valores). */
export const FONT_FEATURES: import('react').CSSProperties = {
  fontFeatureSettings: '"cv05", "cv08", "ss03"',
};

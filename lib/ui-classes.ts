// ── lib/ui-classes.ts ───────────────────────────────────────────────────────
// Clases Tailwind compartidas para controles densos de formulario (Master Plan
// §7: fuente única). Antes estaban duplicadas en PurchasesClient y CatalogClient.
// Prerequisito de los componentes base Button/Badge (T13), que envolverán estas
// clases en componentes reutilizables.

/** Input de texto denso: borde gris, foco con ring sutil. */
export const IN = 'w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400';

/** Select denso (= IN + fondo blanco). */
export const SEL = 'w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 bg-white';

/** Botón de acción primaria (gray-900). */
export const BTN = 'rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors';

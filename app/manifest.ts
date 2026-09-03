import type { MetadataRoute } from 'next';

// ── Web App Manifest — app instalable desde Edge/Chrome (ventana propia) ─────
// Next lo sirve en /manifest.webmanifest y lo enlaza solo desde el layout raíz.
// Sin service worker ni offline: sólo instalación + ventana standalone. Colores
// = tokens del tema por defecto (oscuro, app/globals.css :root: --bg). Íconos
// generados por scripts/brand/gen-pwa-icons.ps1 desde el isotipo del wordmark.

const THEME_BG = '#0d0f0e';

export default function manifest(): MetadataRoute.Manifest {
  return {
    name: 'IEC ERP',
    short_name: 'IEC ERP',
    description: 'ERP modular para cómputo, presupuestos, precios y compras',
    lang: 'es',
    start_url: '/dashboard',
    scope: '/',
    display: 'standalone',
    background_color: THEME_BG,
    theme_color: THEME_BG,
    icons: [
      { src: '/icons/icon-192.png', sizes: '192x192', type: 'image/png', purpose: 'any' },
      { src: '/icons/icon-512.png', sizes: '512x512', type: 'image/png', purpose: 'any' },
      { src: '/icons/maskable-512.png', sizes: '512x512', type: 'image/png', purpose: 'maskable' },
    ],
  };
}

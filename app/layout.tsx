import type { Metadata, Viewport } from "next";
import { Inter } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/ThemeProvider";

// Inter: familia ÚNICA de interfaz (Design System §4). Pesos 400/500/600/700.
// No hay fuente monoespaciada en el producto: números/montos van en Inter con
// tabular-nums. Las features SF (cv05/cv08/ss03) se aplican a nivel body global.
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

export const metadata: Metadata = {
  title: "IEC Obras & Servicios",
  description: "ERP modular para cómputo, presupuestos, precios y compras",
  applicationName: "IEC ERP",
  appleWebApp: { capable: true, title: "IEC ERP" },
};

// Color de la barra del navegador / ventana instalada = --bg del tema por
// defecto (oscuro). El manifest (app/manifest.ts) usa el mismo valor.
export const viewport: Viewport = {
  themeColor: "#0d0f0e",
};

// Anti-FOUC: fija data-theme desde localStorage ANTES de pintar/hidratar.
// Default = oscuro. Si React no maneja data-theme (no está en el JSX), el valor
// que deja este script sobrevive la hidratación (de ahí suppressHydrationWarning).
const themeInitScript = `(function(){try{var t=localStorage.getItem('iec-theme');if(t!=='grey'&&t!=='light'&&t!=='dark')t='dark';document.documentElement.setAttribute('data-theme',t);}catch(e){document.documentElement.setAttribute('data-theme','dark');}})();`;

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <html
      lang="es"
      suppressHydrationWarning
      className={inter.variable}
    >
      <head>
        <script dangerouslySetInnerHTML={{ __html: themeInitScript }} />
      </head>
      <body className="min-h-screen bg-bg font-sans text-fg antialiased">
        <ThemeProvider>{children}</ThemeProvider>
      </body>
    </html>
  );
}

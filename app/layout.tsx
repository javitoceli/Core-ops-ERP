import type { Metadata } from "next";
import { Inter, JetBrains_Mono } from "next/font/google";
import "./globals.css";
import { ThemeProvider } from "@/components/theme/ThemeProvider";

// Inter: familia única de interfaz (Design System §tipografía). Pesos 400/500/600/700.
const inter = Inter({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-inter",
  display: "swap",
});

// JetBrains Mono: opcional para datos/código tabular.
const jetbrainsMono = JetBrains_Mono({
  subsets: ["latin"],
  weight: ["400", "500", "600", "700"],
  variable: "--font-jetbrains",
  display: "swap",
});

export const metadata: Metadata = {
  title: "IEC Obras & Servicios",
  description: "ERP modular para cómputo, presupuestos, precios y compras",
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
      className={`${inter.variable} ${jetbrainsMono.variable}`}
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

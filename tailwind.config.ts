import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // Escala tipográfica UI canónica (FD3). 5 pasos semánticos que reemplazan
      // gradualmente los `text-[Npx]` arbitrarios dispersos por la app. `ui-label`
      // y `ui-sm` no tienen equivalente en la escala default de Tailwind; `ui-base`
      // /`ui-body`/`ui-heading` coinciden hoy con text-xs/sm/base pero se nombran
      // para poder ajustar el "texto de UI" desde un solo lugar. Migración gradual:
      // primero las anomalías off-scale (9px/13px), el resto incremental.
      fontSize: {
        'ui-label': '10px',
        'ui-sm': '11px',
        'ui-base': '12px',
        'ui-body': '14px',
        'ui-heading': '16px',
      },
    },
  },
  plugins: [],
};

export default config;

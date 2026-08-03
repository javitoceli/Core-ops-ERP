import type { Config } from "tailwindcss";

const config: Config = {
  darkMode: ["class"],
  content: [
    "./app/**/*.{js,ts,jsx,tsx,mdx}",
    "./components/**/*.{js,ts,jsx,tsx,mdx}",
  ],
  theme: {
    extend: {
      // ── Color por ROL (white-label) ──────────────────────────────────────
      // Cada utilidad apunta a un token CSS definido en app/globals.css (3 temas).
      // Los componentes usan estos nombres semánticos, NUNCA un color concreto
      // (nada de bg-gray-900 / text-emerald-700). Cambiar la identidad o el
      // acento a futuro es re-apuntar el valor del token, sin tocar componentes.
      // La paleta default de Tailwind (gray, emerald, …) sigue disponible para
      // los call-sites aún no migrados; se elimina a medida que se re-skinea.
      colors: {
        bg: "var(--bg)",
        surface: "var(--surface)",
        "surface-2": "var(--surface-2)",
        card: "var(--card)",
        raise: "var(--raise)",
        inset: "var(--inset)",
        line: "var(--line)",
        "line-2": "var(--line-2)",
        fg: "var(--text)", // texto principal (alias de --text)
        muted: "var(--muted)",
        faint: "var(--faint)",
        "row-hover": "var(--row-hover)",
        "nav-on": "var(--nav-on)",
        accent: "var(--accent)",
        "accent-ink": "var(--accent-ink)",
        "accent-deep": "var(--accent-deep)",
        "accent-deeper": "var(--accent-deeper)",
        "cta-bg": "var(--cta-bg)",
        "cta-border": "var(--cta-border)",
        pos: "var(--pos)",
        neg: "var(--neg)",
        warn: "var(--warn)",
        "accent-soft": "var(--accent-soft)",
        "win-soft": "var(--win-soft)",
        "win": "var(--win-border)",
        "warn-soft": "var(--warn-soft)",
        "neg-soft": "var(--neg-soft)",
        "info-violet": "var(--info-violet)",
        "info-violet-soft": "var(--info-violet-soft)",
        info: "var(--info)",
        "info-soft": "var(--info-soft)",
        mdo: "var(--mdo)",
        "bar-track": "var(--bar-track)",
        "bar-fill": "var(--bar-fill)",
      },

      // Radios graduados (poco redondeados). Nombres semánticos para no pisar
      // la escala default de Tailwind (rounded-sm/md/lg/xl).
      borderRadius: {
        chip: "var(--r-xs)",
        input: "var(--r-sm)",
        btn: "var(--r)",
        card: "var(--r-lg)",
        modal: "var(--r-xl)",
      },

      // Sombras muy suaves (en oscuro la elevación se da por la línea, no por sombra).
      boxShadow: {
        card: "var(--sh-sm)",
        pop: "var(--sh-md)",
        modal: "var(--sh-lg)",
      },

      fontFamily: {
        // Familia ÚNICA del producto: Inter (Design System §4). Sin mono: los
        // números/montos van en Inter con tabular-nums, no en monoespaciada.
        sans: ["var(--font-ui)"],
      },

      // Tracking semántico del sistema (Design System §tipografía).
      letterSpacing: {
        ui: "-0.011em",      // cuerpo / UI general
        "ui-tight": "-0.02em", // títulos y números grandes
        label: "0.12em",     // labels / overline (uppercase)
      },

      // Transición segura para elementos pintados por token: excluye
      // background-color a propósito (ver anti-bug de theming en globals.css).
      transitionProperty: {
        theme: "border-color, box-shadow, transform, color, filter",
      },

      transitionTimingFunction: {
        ease: "cubic-bezier(.4, 0, .2, 1)",
      },

      keyframes: {
        // Respiración del acento en la regla del ítem de nav activo.
        navglow: {
          "0%, 100%": { boxShadow: "0 0 7px rgba(168, 232, 58, .45)", opacity: "0.78" },
          "50%": { boxShadow: "0 0 13px rgba(168, 232, 58, .85)", opacity: "1" },
        },
        // Halo difuso de alertas/pendientes (ámbar/warn).
        breathe: {
          "0%, 100%": { boxShadow: "0 0 0 0 rgba(227, 177, 58, 0)" },
          "50%": { boxShadow: "0 0 0 4px rgba(227, 177, 58, .05), 0 0 18px rgba(227, 177, 58, .1)" },
        },
        // Halo de URGENCIA: naranja-rojizo SUAVE (avisar sin alarmar). Distinto del
        // breathe ámbar de "pendiente/atención". Sólo box-shadow (anti-bug theming).
        "breathe-urgent": {
          "0%, 100%": { boxShadow: "0 0 0 0 rgba(231, 111, 81, 0)" },
          "50%": { boxShadow: "0 0 0 4px rgba(231, 111, 81, .08), 0 0 20px rgba(231, 111, 81, .16)" },
        },
        // Halo de NOVEDAD: anillo + glow AZUL/celeste por token (--info, resuelve por
        // tema) que respira. Variante elegida para señalar el pedido recién llegado
        // en el tablero (recuadro de la etapa "Solicitud"). Mantiene la sombra base
        // de la card (--sh-sm) + el anillo/glow de novedad. Distinto del breathe-urgent
        // (urgencia, naranja-rojizo) y del breathe ámbar. Sólo box-shadow (anti-bug).
        "breathe-novelty": {
          "0%, 100%": { boxShadow: "var(--sh-sm), 0 0 0 1px color-mix(in srgb, var(--info) 20%, transparent), 0 0 14px -2px color-mix(in srgb, var(--info) 22%, transparent)" },
          "50%": { boxShadow: "var(--sh-sm), 0 0 0 1px color-mix(in srgb, var(--info) 44%, transparent), 0 0 26px 0 color-mix(in srgb, var(--info) 38%, transparent)" },
        },
        // Entrada de paneles/overlays: slide-up 12px→0 + fade (Design System §5).
        "panel-in": {
          from: { opacity: "0", transform: "translateY(12px)" },
          to: { opacity: "1", transform: "translateY(0)" },
        },
        // Entrada de modales centrados: scale 97%→100% + fade (Design System §5).
        // Sólo opacity/transform: seguro frente al anti-bug de theming.
        "modal-in": {
          from: { opacity: "0", transform: "scale(.97) translateY(8px)" },
          to: { opacity: "1", transform: "scale(1) translateY(0)" },
        },
        // Fade del backdrop de overlays (sólo opacity).
        "fade-in": {
          from: { opacity: "0" },
          to: { opacity: "1" },
        },
        // Á3.8 — sheen periódico del KPI de sobrecosto: franja que recorre el
        // card y pausa entre pasadas. Sólo transform (anti-bug de theming).
        "kpi-sheen": {
          "0%": { transform: "translateX(-110%)" },
          "38%": { transform: "translateX(320%)" },
          "100%": { transform: "translateX(320%)" },
        },
      },

      animation: {
        navglow: "navglow 3.4s ease-in-out infinite",
        breathe: "breathe 4s ease infinite",
        "breathe-urgent": "breathe-urgent 4.2s ease infinite",
        "breathe-novelty": "breathe-novelty 3.8s ease-in-out infinite",
        "panel-in": "panel-in 250ms cubic-bezier(.4, 0, .2, 1)",
        "modal-in": "modal-in 200ms cubic-bezier(.4, 0, .2, 1)",
        "fade-in": "fade-in 150ms ease-out",
        "kpi-sheen": "kpi-sheen 3.8s cubic-bezier(.4, 0, .2, 1) infinite",
      },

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

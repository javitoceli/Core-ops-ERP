# DESIGN SYSTEM — Core Ops ERP

> **Documento vivo y normativo. Lectura obligatoria antes de cualquier cambio de
> UI**, al mismo nivel que `docs/MASTER_PLAN.md`. Define el lenguaje visual de la
> aplicación ("el aire"): tokens, tipografía, iconografía, componentes, gráficos y
> criterios. El objetivo es que cada pieza nueva (un ícono, un chip, un botón, un
> gráfico) se agregue con el criterio del sistema, no a ojo, y que toda la app se
> sienta un único producto.
>
> **Identidad por defecto:** IEC (Obras & Servicios Eléctricos). La capa es
> **white-label**: cambiar de identidad/acento a futuro (otra empresa, otro color,
> más temas) es re-apuntar valores de tokens en `app/globals.css`, **sin tocar
> componentes**.
>
> **Versión:** v1 · **Última edición:** 2026-06-16

---

## 0. Régimen de uso

Antes de construir o modificar UI, leer este documento e identificar qué patrón
aplica. Si la app ya resuelve el patrón, reutilizarlo. Si no encaja en ninguna
sección, **no improvisar criterio**: plantear la duda y acordarla antes de
implementar (igual que el Master Plan).

**Regla dura — consumir tokens por ROL, nunca un color concreto.** Está prohibido
introducir clases de color crudas de la paleta Tailwind (`bg-gray-900`,
`text-emerald-700`, `border-red-200`, etc.) en componentes nuevos o re-skineados.
Se usan las utilidades semánticas (`bg-surface`, `text-fg`, `text-accent`,
`border-line`, …) que apuntan a tokens. La paleta default de Tailwind sigue
disponible **solo** como compatibilidad transitoria en los call-sites todavía no
migrados; se elimina a medida que se re-skinea.

---

## 1. Principios (mandan sobre cualquier decisión visual)

1. **Jerarquía por espacio.** La jerarquía la dan el tamaño y el espacio, no el
   color ni el adorno. Aire y proporción cuidados.
2. **El acento es firma, no relleno.** El verde lima (acento de marca) aparece sólo
   en bordes vivos, datos, %, íconos activos, deltas y la regla del ítem de menú
   activo. Nunca como fondo general. **Proporción objetivo: ~70% neutros · ~22%
   texto/tinta · ~8% acento.** Si una pantalla "se ve verde", hay demasiado.
3. **Densidad donde hay datos.** En tablas de cómputo y comparaciones se prioriza
   densidad de filas y legibilidad. El aire va en encabezados y paneles, no en las
   tablas.
4. **Un idioma, tres pieles.** Tres temas oficiales con el mismo criterio:
   **oscuro** (charcoal neutro, contraste fuerte, default), **grey** (grafito
   intermedio, contraste suave para jornadas largas) y **claro** (neutro cálido
   universal). **El significado de cada token no cambia entre temas**; sólo su valor.
5. **Animación sutil.** Casi imperceptible y sólo donde aporta (alertas que
   respiran, focus, micro-hover). En modo trabajo, sin distracción. Nunca `linear`.
6. **Alineación de grilla (rejilla coherente, app-wide).** Toda lista, tabla,
   comparación o conjunto de acciones alinea sus columnas y controles como una
   rejilla coherente: **anchos compartidos entre cards/filas/secciones**, no
   recalculados por cada bloque. Un control que se repite por fila (botón de nota,
   acciones, chip de estado) cae **siempre en la misma columna/línea vertical**, sin
   desplazarse según su contenido. Cada dato/botón recibe el espacio propio de su
   tipo de información, manteniendo coherencia en toda la interfaz. **La prolijidad
   nunca sacrifica legibilidad ni función:** si alinear dejaría algo ilegible o
   cortado, se **ensancha, se reorganiza o se usa ícono+tooltip** — jamás se esconde
   ni se trunca información necesaria. Implementación típica: una sola definición de
   columnas a nivel del contenedor (CSS grid con `grid-template-columns` compartido,
   o `table-fixed` + un `<colgroup>` único reutilizado por todas las cards) para que
   al recorrer cards/filas ninguna columna se mueva — incluidas barras de %, precios
   y unidades. Donde hoy no se cumpla, corregirlo al tocar esa pantalla.

---

## 2. La capa de tokens (white-label)

La identidad vive en dos archivos y nada más:

- **`app/globals.css`** — define los tokens CSS como variables, en tres bloques de
  tema: `:root` (oscuro, default), `[data-theme="grey"]`, `[data-theme="light"]`.
  Los tokens estructurales (radios, espaciado, sombras, motion, familias) viven en
  `:root` y no cambian por tema.
- **`tailwind.config.ts`** — mapea cada token a una **utilidad Tailwind semántica**
  (`colors`, `borderRadius`, `boxShadow`, `fontFamily`, `letterSpacing`,
  `transitionProperty`, `animation`). Los componentes consumen estas utilidades.

**Renombre por rol respecto del handoff original** (mismos valores, en los tres
temas): `--lima → --accent` · `--green-ink → --accent-ink` · `--pino → --accent-deep`
· `--pino-deep → --accent-deeper`. El resto del handoff ya era por rol y se mantuvo.

### Mapa token → utilidad Tailwind

| Token CSS | Utilidad Tailwind | Rol |
|---|---|---|
| `--bg` | `bg-bg` | Fondo de la app |
| `--surface` | `bg-surface` | Rail, topbar, superficies base |
| `--surface-2` | `bg-surface-2` | Cards / paneles |
| `--card` | `bg-card` | Card elevada |
| `--raise` | `bg-raise` | Hover / elevado |
| `--inset` | `bg-inset` | Inputs, áreas hundidas |
| `--line` | `border-line` | Líneas / divisores |
| `--line-2` | `border-line-2` | Líneas fuertes / bordes |
| `--text` | `text-fg` | Texto principal / números |
| `--muted` | `text-muted` | Texto secundario / labels |
| `--faint` | `text-faint` | Terciario / placeholders |
| `--row-hover` | `bg-row-hover` | Hover de fila de tabla |
| `--nav-on` | `bg-nav-on` | Fondo del ítem de nav activo |
| `--accent` | `*-accent` | Acento de marca (bordes, %, "+", indicadores) |
| `--accent-ink` | `*-accent-ink` | Acento legible sobre superficie (texto/íconos activos) |
| `--accent-deep` | `*-accent-deep` | Verde profundo |
| `--accent-deeper` | `*-accent-deeper` | Verde profundo (variante más oscura) |
| `--cta-bg` | `bg-cta-bg` | Fondo de botón primario / CTA |
| `--cta-border` | `border-cta-border` | Borde de botón primario / CTA |
| `--pos` | `*-pos` | Positivo (delta +) |
| `--neg` | `*-neg` | Negativo / sin precio / error |
| `--warn` | `*-warn` | Alerta / pendiente |
| `--warn-soft` | `bg-warn-soft` | Fondo suave de alerta |
| `--neg-soft` | `bg-neg-soft` | Fondo suave de negativo |
| `--bar-track` | `bg-bar-track` | Track de barras/gráficos |
| `--bar-fill` | `bg-bar-fill` | Relleno neutro de barras/gráficos |

Radios: `rounded-chip` (5px) · `rounded-input` (6px) · `rounded-btn` (8px) ·
`rounded-card` (10px) · `rounded-modal` (13px).
Sombras: `shadow-card` · `shadow-pop` · `shadow-modal`.
Tipografía: `font-sans` (Inter) — **familia única, sin mono** (ver §4).
Tracking: `tracking-ui` (-0.011em) · `tracking-ui-tight` (-0.02em) · `tracking-label`
(0.12em). Animación: `animate-navglow` · `animate-breathe`.

### Valores de color por tema

| Rol | Oscuro (default) | Grey | Claro |
|---|---|---|---|
| `--bg` | `#0D0F0E` | `#272D2C` | `#EDEEEA` |
| `--surface` | `#15181A` | `#2D3433` | `#FBFBF9` |
| `--surface-2` | `#181C1E` | `#313938` | `#FDFDFB` |
| `--card` | `#1B1F21` | `#353E3C` | `#FDFDFB` |
| `--raise` | `#23282B` | `#3D4644` | `#F1F1EC` |
| `--inset` | `#101314` | `#252C2B` | `#F3F3EE` |
| `--line` | `rgba(255,255,255,.07)` | `rgba(255,255,255,.065)` | `rgba(30,38,28,.10)` |
| `--line-2` | `rgba(255,255,255,.12)` | `rgba(255,255,255,.11)` | `rgba(30,38,28,.16)` |
| `--text` | `#F1F3F0` | `#E3E7E0` | `#1C221B` |
| `--muted` | `#969D97` | `#9AA39A` | `#5F665C` |
| `--faint` | `#5E655F` | `#6B736B` | `#9AA098` |
| `--accent` | `#A8E83A` | `#A3DF3C` | `#84BB24` |
| `--accent-ink` | `#A8E83A` | `#AEE64A` | `#3F7A16` |
| `--accent-deep` | `#1F7A3A` | `#2A8A44` | `#1F7A3A` |
| `--cta-bg` | `#243018` | `#2C3D22` | `#234B27` |
| `--pos` | `#8FE23F` | `#86D847` | `#4F9A2C` |
| `--neg` | `#E8685A` | `#E07365` | `#C1483C` |
| `--warn` | `#E3B13A` | `#DFB049` | `#B07D1E` |

---

## 3. Temas y toggle

Tres temas oficiales. El `data-theme` se aplica en `<html>`:

- Un **script inline** en `app/layout.tsx` lo fija **antes de pintar** desde
  `localStorage` (clave `iec-theme`), con default `dark` (anti-FOUC; por eso
  `<html suppressHydrationWarning>` y `data-theme` no va en el JSX).
- **`components/theme/ThemeProvider.tsx`** sincroniza el estado de React con ese
  atributo y persiste los cambios.
- **`components/theme/ThemeToggle.tsx`** cicla **oscuro → grey → claro → oscuro**;
  muestra el ícono del tema actual (moon / contrast / sun).

---

## 4. Tipografía

- **Familia ÚNICA de interfaz: Inter** (`font-sans`, vía `next/font`), pesos
  400/500/600/700. **No hay fuente monoespaciada en el producto** (regla
  normativa, aplica a TODA la app): números, montos, unidades (m, u, rollo…),
  multiplicadores `×N`, fechas y revisiones van en **Inter con `tabular-nums`**,
  **nunca** en mono (`font-mono`/JetBrains se eliminaron del proyecto:
  `tailwind.config.ts` ya no mapea `mono`, `app/layout.tsx` no carga la fuente).
  Si un dato necesita columnar parejo, es `tabular-nums` (ancho fijo de dígitos),
  no un cambio de familia. Esto **supersede** cualquier "convención de números"
  previa que permitiera mono para unidades o `×N`.
- **Features OpenType estilo Apple SF Pro** (`cv05`/`cv08`/`ss03`): aplicadas a
  nivel **`body` global** en `app/globals.css` (`font-feature-settings`), de modo
  que **todo el texto nace con ellas**. Se heredan a los elementos numéricos sin
  pisar `tabular-nums` (este se aplica vía `font-variant-numeric`, que se une a las
  features del body en vez de reemplazarlas; por eso la regla `.tabular-nums` ya no
  fija `font-feature-settings:"tnum"`). La constante `FONT_FEATURES` de
  `lib/ui-classes.ts` queda para fijarlas en un contenedor puntual (redundante con
  el body).
- **Las maquetas/HTML/imágenes de guía (Claude Design) NO son fuente de
  tipografía**: son guía de layout e interacción. Ante conflicto, **gana Inter-SF**
  del sistema. Única excepción: que el pedido indique explícitamente respetar una
  fuente puntual.
- **Tracking:** cuerpo/UI `tracking-ui` (-0.011em, aplicado por defecto en `body`);
  títulos y números grandes `tracking-ui-tight` (-0.018 a -0.02em); labels/overline
  `tracking-label` (+0.10 a 0.14em) con `uppercase`.
- **Pesos por jerarquía:** título de sección 700 · título de card / nav activo 600 ·
  subtítulo / botón 500 · cuerpo 400 · número destacado 700.
- **Números:** siempre `tabular-nums` (columnan perfecto). **Regla obligatoria: los
  dígitos no deben tocarse nunca.** Si el tracking ajustado los junta, aflojar el
  `letter-spacing` en ese call-site. La legibilidad le gana a la estética.

**Escala (UI de la app)**

| Rol | Tamaño | Peso |
|---|---|---|
| KPI / Total | 38px | 700, tabular |
| Título de sección | 26px | 700 |
| Título de card / UI | 17px | 600 |
| Cuerpo | 14px | 400 |
| Tabla densa | 12.5–13px | 400/500 |
| Label | 10.5–11px | 600, uppercase |
| Caption | 12px | 400 |

Escala UI semántica ya en Tailwind (migración gradual de `text-[Npx]` arbitrarios):
`text-ui-label` (10px) · `text-ui-sm` (11px) · `text-ui-base` (12px) · `text-ui-body`
(14px) · `text-ui-heading` (16px).

---

## 5. Espaciado, radios, sombras, motion

- **Espaciado:** grilla de 8px. Escala `4 / 8 / 16 / 24 / 32 / 48 / 64`. Todo en
  múltiplos (usar la escala default de Tailwind, que coincide).
- **Radios:** poco redondeados, graduados (ver mapa §2).
- **Sombras:** muy suaves. En oscuro/grey la elevación se da por la línea (1px) y el
  tono de superficie, no por sombras negras.
- **Motion:** duraciones `fast 120ms · normal 200ms · medium 250ms · slow 350ms`;
  curvas `ease-out` y `cubic-bezier(.4,0,.2,1)` — **nunca `linear`**. Patrones:
  fade-in 200ms (tablas/cards/forms) · slide-up 12px→0 250ms (paneles) · scale
  95%→100% (modales/menús) · micro-hover 100%→102% (botones/cards) · skeleton
  shimmer en vez de spinner · barra de progreso superior (estilo Linear) en vez de
  bloquear pantalla · respiración (halo difuso ~4s, `animate-breathe`, ámbar/warn) sólo
  en alertas/pendientes · **`animate-breathe-urgent`** (halo ~4,2s, naranja-rojizo SUAVE
  — `rgba(231,111,81)`) para **urgencia** (avisar sin alarmar; señal distinta del breathe
  ámbar de "pendiente/atención").

### ⚠️ Anti-bug de theming (obligatorio)

Al cambiar de tema, **no transicionar `background` / `background-color`** pintado
desde una `var()`: Chromium congela el color resuelto y el elemento queda con el
color del tema anterior. **Verificado durante el diseño.**

Regla práctica: en elementos pintados por token, usar **`transition-theme`**
(definida en `tailwind.config.ts` = `border-color, box-shadow, transform, color,
filter`) en lugar de `transition-colors` (que incluye `background-color` y
reintroduce el bug). Nunca `transition-all` sobre superficies tokenizadas.

---

## 6. Iconografía

- **Librería: Lucide** (`lucide-react`, ya instalada). Estilo de línea, **trazo
  2px**, esquinas vivas, geométrico y serio. Tamaño base **18–20px** (hover 24px).
- **Color:** `text-muted` / `text-faint` en reposo; **`text-accent-ink` sólo en
  estado activo o en lo que pide acción**.
- **No usar SVG inline** para íconos de catálogo: usar el componente Lucide
  correspondiente. (SVG inline queda reservado a marcas/ilustraciones puntuales.)
- **Colapsar / expandir columnas (unificado, normativo):** **chevron direccional**.
  Columna izquierda → `ChevronLeft` colapsa (hacia el borde) / `ChevronRight` reabre.
  Columna derecha → `ChevronRight` colapsa / `ChevronLeft` reabre. Tamaño 18, trazo 2.
  **No usar** `PanelLeftClose/Open` ni `PanelRightClose/Open` (la "pestañita"): el
  mismo gesto debe verse igual en OT y Compras (y futuras áreas). Unificado en el
  rediseño de Compras A 2026-06; se aplicó también a OT (`StructureColumn`,
  `InsightGadget`).

**Mapeo de nombres (Lucide):** `LayoutGrid` (dashboard) · `Calculator`/`Table`
(cómputo) · `Layers` · `ShoppingCart` · `Handshake` · `LineChart` · `FileText` ·
`Package` · `Filter` · `Clock` · `Settings` · `Plus` · `Check` · `ArrowUpRight` ·
`TriangleAlert` · `ChevronLeft`/`ChevronRight`/`ChevronDown` · `Search` · `Sun` ·
`Moon` · `Contrast` (tema grey) · `Focus`/`Scan` · `Menu` (hamburguesa) · `LogOut`.

---

## 7. Componentes base

Fuente única en `components/ui/` y `lib/ui-classes.ts` (Master Plan §7). Re-skinear
acá impacta toda la app; no duplicar estilos por pantalla.

- **Botón primario (combo):** fondo `bg-cta-bg`, **texto blanco**, ícono "+" en
  `text-accent`, borde `border-cta-border`, `rounded-btn`, peso 600. La acción
  principal sin gritar (el acento está en el "+", no en el relleno). Hover:
  `brightness(1.14)`.
  - **Secundario:** `bg-surface-2`, `border-line-2`, `text-fg`.
  - **Ghost:** transparente, `text-muted`, hover `bg-raise`.
  - **Danger:** `bg-neg` / texto blanco (acciones destructivas).
  Componente: `components/ui/Button.tsx`.
- **Chips / pills / estados:** chip base alto 24–26px, `rounded-btn`, `border-line-2`,
  `bg-surface-2`, `text-muted`. "Borrador": `text-warn` sobre `bg-warn-soft` con
  punto. Estado aprobado: `text-accent-ink` sobre fondo acento al ~14%. Los badges
  de madurez de precio derivan su tono de `lib/priceMaturity` (`TONE_*_CLASS`);
  componente `components/ui/Badge.tsx`. **Un mismo estado = misma señal visual en
  toda la app** (Master Plan §5). Mapa canónico de tonos de madurez (5 estados
  visibles): **Actualizado** = verde `good` (acento, compite) · **Proyectado** =
  ámbar `warn` (compite) · **Manual OT** = violeta `manual` · **Desactualizado** =
  rojo `bad` (precio viejo + señal de riesgo, NO compite) · **Sin precio** =
  gris/neutro `info` (ausencia). **Desactualizado (rojo) y Sin precio (gris) deben
  distinguirse de un vistazo** aunque ambos sean "no aprovechables": el rojo lleva
  un número viejo (riesgo), el gris es ausencia. (`Incompleto` de compuestos = azul
  `info`/`incomplete`, eje aparte.)
- **Inputs / selects densos:** `bg-inset`, `border-line-2`, `text-fg`, `rounded-input`;
  foco `border-accent`. Placeholder `text-faint`. Números a la derecha, tabulares.
  Fuente única: `lib/ui-classes.ts` (`IN` / `SEL`).
- **Tablas densas:** `th` 10px uppercase `text-faint`; `td` `8px 14px`, 13px,
  `border-line`. Números (`P. unit.`, `Total`, `Cant.`) a la derecha, tabulares,
  `text-fg`. Hover de fila `bg-row-hover`. El aire va en encabezados, no en filas.
  **Alineación entre cards (Principio §1.6):** cuando una vista repite la misma
  tabla en varias cards/globos (ej. OT · Análisis por estado), todas comparten un
  **`<colgroup>` único + `table-fixed`** para que las columnas alineen ENTRE cards,
  no sólo dentro de cada una; la columna flexible (designación) trunca con tooltip,
  las demás van a ancho fijo.
- **Modal:** sobre `<dialog>` nativo (`components/ui/Modal.tsx`), `rounded-modal`,
  `bg-card`, `border-line-2`, backdrop oscuro translúcido.
- **Tabs:** `components/ui/Tabs.tsx` — activo con borde inferior `border-accent` y
  `text-fg`; inactivo `text-muted`. Fuente única de tabs de la app.
- **Patrón de dato (KPI):** label uppercase `text-muted` (con `tracking-label`) →
  número grande 38px/700 tabular → delta/contexto en `text-pos`/`text-neg`. El número
  manda; la etiqueta no le gana.
- **Alerta (respira):** banda con `bg-warn-soft`/`border`, ícono `TriangleAlert` en
  `text-warn`, `animate-breathe`. Sólo para pendientes/avisos.
- **CTA (panel de acción):** barra plana `bg-cta-bg` con ícono lima chico (`bg-accent`,
  glyph oscuro), título blanco, subtítulo `text-muted`, flecha sutil. Ej.: "Enviar a
  Compras A · Revisión de precios".

### App shell

Grid base común: **Rail de área** (izq.) · **Contenido** (centro) · **Panel de
insight** (der., colapsable). (El panel de insight pertenece a pantallas concretas,
p. ej. Cómputo; no todas las vistas lo tienen.)

- **Rail de área** — `bg-surface`, borde `border-line`. Logo arriba (en oscuro,
  glow lima sutil; en claro, logo en negro). Ítems de nav alto 42px; el **activo**
  lleva una **regla vertical de acento de 3px a la izquierda con respiración**
  (`animate-navglow`) y fondo `bg-nav-on`; su ícono pasa a `text-accent-ink`.
  Colapsable a íconos (no desaparece).
- **Topbar** — alto 64px: breadcrumb + estado (chip "Borrador"/"Rev.") + acciones a
  la derecha (toggle de tema, foco, etc.).
- **Modo foco** — colapsa las columnas laterales (árbol/insight) y deja sólo la
  herramienta de trabajo; las **pestañitas de reabrir siguen disponibles** en foco
  (se puede expandir una columna sin salir), y "Salir" restaura ambas.

### Navegación del dashboard — DOS ESTADOS de la nav del área (normativo, heredable)

Patrón único de navegación del dashboard (`components/layout/Sidebar.tsx`, derivado
de la fuente única `lib/nav`). Una sola **columna de navegación —la del área
activa—** que cambia de forma según dónde estás (no hay rail global de áreas
permanente; el cruce ENTRE áreas vive en el Panel General — ver abajo). Todas las
áreas (Compras A, Compras B, Gerencia, Catálogo, y módulos futuros) lo heredan sin
reinventar:

- **Estado EXPANDIDO — landing del área (Inicio):** columna **ancha** (~232px),
  **logo "IEC" grande** arriba (`text-fg`, clase `.app-logo` para el glow lima en
  oscuro/grey, negro en claro) + las **pestañas del área con ÍCONO + nombre
  completo** (su "Inicio" = landing primero, luego sus secciones), con overline del
  nombre del área. El item activo usa la **regla de acento de 3px a la izquierda con
  respiración** (`animate-navglow`) + `bg-nav-on`; ícono `text-faint`→`text-accent-ink`.
  Es el **menú del área**.
- **Estado COLAPSADO — dentro de una pantalla** (Precios/Catálogo/Solicitudes…): la
  columna colapsa a un **rail de íconos** (~56px): **"IEC" chico arriba** (chip
  `bg-cta-bg`/`text-accent`) + **un ícono por pestaña** (Lucide 19px) con **tooltip al
  hover** (a la derecha, `z-50`, por encima de todo, sin overflow que lo recorte). El
  ítem activo: misma regla de acento + `bg-nav-on` + `text-accent-ink`. El **contenido
  pasa a ser primario**: **dos columnas, no tres**.
- **Cómo se decide el estado:** EXPANDIDO sii `pathname === areaLanding(área)` (estás
  parado en la landing); en cualquier pantalla más profunda → COLAPSADO.
- **Logo "IEC" (grande o chico) siempre vuelve al Panel General** (`/dashboard`): es el
  **hub entre áreas** (tarjetas de área). En producción —donde no hay selector dev— el
  cruce de un área a otra se hace volviendo al Panel General.
- **Primer item siempre "Inicio"** (landing del área). **Pestañas deshabilitadas**
  (`disabled:true` en `lib/nav`) se ven **atenuadas con "Pronto" y no navegan** (no se
  inventa pantalla).
- El selector dev **"Ver como…"** (chip **FLOTANTE** abajo-izquierda, fuera de la barra
  superior; sólo-dev) fija qué área se previsualiza; en producción la vista es siempre
  admin y el selector no se renderiza.

### Patrones de área heredables (rediseño Compras A 2026-06)

Patrones unificados que **Catálogo / Compras B / Gerencia** heredan sin reinventar
(criterio de unificación; nacen en OT y/o Compras A):

- **Selección en árbol cascada** — familia seleccionada: **guioncito** vertical
  `2.5px bg-accent` con `animate-navglow` + recuadro `bg-raise` + texto
  `text-accent-ink`; categoría/padre activo en `text-accent-ink`; guía hairline
  `border-line` a la izquierda de los hijos. (Espejo de `StructureColumn` de OT.)
- **Contraste de buscador (oscuro/grey)** — `bg-inset` + `border-line-2` +
  `focus-within:border-accent`; ícono `Search` en `text-faint`.
- **Globos / burbujas** — contenedor `bg-surface` sobre fondo `bg-inset` + hairline
  `border-line`; conteos en `text-fg`. Sin barras proporcionales.
- **Resalte del "mejor" = verde sage** — fila ganadora `bg-win-soft`, contenedor
  `border-win` + ★. Tokens `--win-soft`/`--win-border` (3 temas; en claro = el
  `accent-soft`/`cta-border` previos). **Misma señal = mismo "mejor" en toda la app**
  (Master Plan §5); aplicado en Compras A (globos) y heredable a OT.
- **Botón "add" liviano** — tinte sutil de acento: `border-cta-border` +
  `bg-accent-soft` + `text-accent-ink` + ícono `Plus` (ej. "+ Formato",
  "Agregar proveedor").
- **Tabla de ítems 100% click-to-open** — la tabla de ítems **no tiene columna de
  acciones**: **la fila ES el único modo de abrir**. Click en la fila togglea el
  detalle (ítem simple) o la cascada de composiciones (compuesto), con un **caret**
  que rota + `text-accent-ink` al abrir (`RowCaret`). Filas operables por teclado:
  `role="button"` + `tabIndex` + Enter/Espacio (helper único `rowToggleProps`); si
  hubiera un control interactivo dentro de la fila cerrada, ese control hace
  `e.stopPropagation()`. El alta del primer precio se hace desde el footer
  "Agregar proveedor" del detalle, no desde la fila. (Heredable a toda lista de
  ítems del producto.)
- **Tablero de carriles (swimlanes) + drawer de pedido** — patrón de **cola / triage**
  (nace en Compras A · Solicitudes; heredable a Compras B / Gerencia). Una entidad-padre
  = un globo; cada sub-proceso = un **carril horizontal** que avanza por etapas con
  **nodo ✓ sobre riel sólido** (recorrido) / **nodo hueco sobre riel punteado**
  (pendiente); el detalle del carril se abre en un **drawer overlay**. La etapa es una
  **capa derivada** de los datos, nunca se hardcodea (un carril cancelado se dibuja
  **detenido en su etapa real**). **Excepción declarada al click-to-open inline**: un
  board NO expande inline su fila; su detalle vive en un drawer overlay (un board no es
  una tabla de ítems). **Paleta de etapas (los 4):** solicitud = **gris/neutro**
  (`faint`/`muted`) · en proceso = **CELESTE** (token `--info`, reusado; no se agregó token
  nuevo) · esperando proveedor = **NARANJA** (`warn`) · precio listo = **VERDE** (`pos`).
  **El verde queda EXCLUSIVO de "listo"**: el riel recorrido usa `accent` (lima), no verde.
  Riel: recorrido = `bg-accent` sólido; pendiente = **guiones** (`repeating-linear-gradient(90deg,
  var(--line-2) 0 5px, transparent 5px 11px)`) que **llegan al círculo**; etapa actual = mitad
  recorrida. Globitos del carril = un punto por ítem (gris `bar-track` → naranja `warn` →
  verde `pos`). **Novedad ≠
  urgencia**: la novedad (recién llegado) usa señal propia (punto `bg-info` + barrita
  celeste con `animate-pulse` en el resumen), distinta del resplandor de urgencia
  **`animate-breathe-urgent`** (naranja-rojizo suave; ver §5).
- **Barritas de resumen de la card de obra = 3 estados** (panel de cola, una barrita por
  pedido; el detalle fino de etapa vive en el tablero, no en la card): **no visto**
  (`bg-info` + `animate-pulse` → "abrime") · **en curso** (proceso o esperando proveedor →
  `bg-info` sólido) · **listo** (`bg-pos`; variante **listo con borradores** → `bg-warn`,
  mismo tono que la pastilla «Listo · N borradores» del tablero, para que un listo no
  oficial nunca se lea como verde). Estado derivado puro (`carrilCardState` en
  `carrilSummary.ts`, fuente única con el tablero). Cancelado no se dibuja en el resumen.
- **Drawer de pedido — nota de OT (ámbar) + dato cambiado por OT (Opción C):** cada ítem del
  drawer lleva un **ícono de nota** (`StickyNote`): **ámbar** (`text-warn`) + **tooltip por
  portal** (`HoverTooltip`, por encima de todo) si OT dejó un comentario (`ot_note`); gris
  atenuado (`text-faint/30`) si no. Cuando OT modificó un dato de un ítem que **ya era oficial**
  (marca/unidad/designación/cualquier slot), ese slot se muestra **`anterior → nuevo`**
  (anterior tachado `faint`, nuevo `fg` bold) dentro de un contenedor con **borde-izquierdo de
  acento FRÍO** (`border-l-info`, **NO violeta**) + **leyenda**. El "anterior" se deriva del
  oficial del que deriva el ítem (`derived_from_*`), **sin columna nueva**. A Compras **NO** se
  le muestra el estado técnico interno (madurez) del ítem: sólo qué conseguir + qué cambió
  (`computeSlotChanges` en `buildVM.ts`).

---

## 8. Catálogo de gráficos

Cada métrica tiene una forma **preferida** (la que mejor se lee) y **alternativas** a
mano. Los títulos son de ejemplo; cada dashboard se define aparte.

| Métrica (ejemplo) | Preferida | Alternativas |
|---|---|---|
| Repartición por estados (p. ej. cobertura de precios) | **Donut** | barra segmentada 100% · lista con barras · matriz de chips |
| Comparación de 2 valores (p. ej. MdO vs. material) | **Gauge semicircular** | barra split 100% · par de columnas · número + delta |
| Ranking por categoría (peso por rubro) | **Barras horizontales en cascada** (mayor→menor, líder en acento) | columnas verticales · treemap · barra apilada |
| Tendencia en el tiempo | **Área/línea** suave (acento, relleno tenue) | columnas · sparkline en card |
| Avance / progreso | barra fina con acento | anillo de progreso · stepper |

Reglas: trazos finos, sin gradientes "Winamp"; track en `bg-bar-track`, el valor/% en
acento sólo donde destaca. Mismos colores de estado (`accent`/`neg`/`warn`) entre
gráficos.

**Gráficos reutilizables** en `components/ui/charts/` (`PriceDispersion`,
`PriceHistoryChart`, `MiniSparkline`, `SegmentedBar`, …): props genéricas, sin
acoplarse a tipos de un módulo; `role="img"` + `aria-label`. Reglas duras:
- **Tooltips de hover: SIEMPRE por encima de todo.** Renderizar la burbuja vía
  **portal a `document.body`** (`position:fixed`, z-index alto, coords del punto por
  `getBoundingClientRect`), nunca como hijo del riel: así no la recorta ningún
  `overflow`/scrollbar/panel. (Regla app-wide, no sólo gráficos.) Componente reusable
  para texto corto: **`components/ui/HoverTooltip`** (portal a body, fixed, z-100).
- **Fechas en formato argentino** (DD/MM/AA; `mmm aa` mensual; `AAAA` anual), locale
  `es-AR`, ancladas a `T12:00:00` para evitar el off-by-one de timezone.
- **Tendencia que crece en el tiempo**: ventana acotada por defecto (ej. 12 meses) +
  selector de granularidad (semana/mes/año, agregando por mín del período) para que un
  ítem con años de datos no sature la escala.

---

## 9. Cómo agregar una pieza nueva

1. ¿Existe ya el componente/patrón? Reutilizarlo (Master Plan §3, §7).
2. Consumir tokens por rol (utilidades semánticas), nunca colores crudos.
3. Respetar la proporción 70/22/8 y "el acento es firma, no relleno".
4. Tipografía: Inter, escala y tracking del §4; números tabulares.
5. Íconos: Lucide, criterios del §6.
6. Transiciones: `transition-theme` en superficies tokenizadas (anti-bug §5).
7. Verificar en los **tres temas** antes de cerrar.

---

*Documento vivo. Se actualiza ante la aparición de patrones visuales nuevos de
carácter recurrente. Ante conflicto con `docs/MASTER_PLAN.md` o `CLAUDE.md`, esos
documentos tienen prioridad.*

# Spec — Rediseño Oficina Técnica · Cómputo (Fase B)

> **Estado:** aprobado para planificación · **Fecha:** 2026-06-07 · **Rama:** `feat/ot-computo-rediseno`
>
> Primera tarea de rediseño creativo de la Fase B. Rediseña la pantalla
> Oficina Técnica → Cómputo (la revisión: `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/`).
> La identidad visual (tokens 3 temas + tokenización de la app) ya está en `main`.

## 0. Documentos rectores

- `docs/MASTER_PLAN.md` — Optimistic UI (§6), catálogo de estados de madurez (§5),
  lógica compartida (§7), identidad viva / snapshots (§2, §8), capa de tokens (§9).
- `docs/DESIGN_SYSTEM.md` — capa de tokens por rol (§2), proporción 70/22/8 (§1),
  app shell rail/topbar/foco (§7), catálogo de gráficos donut/gauge/barras (§8),
  iconografía Lucide (§6), anti-bug de theming (§5).
- `CLAUDE.md` — Optimistic UI obligatorio, no colores crudos, alcance acotado.

Regla dura transversal: **consumir tokens por rol mediante utilidades semánticas,
nunca colores crudos de la paleta Tailwind**.

## 1. Objetivo

Llevar la pantalla de Cómputo al layout objetivo aprobado (mockup tema oscuro IEC),
dejándola **funcionalmente completa** (sin loose ends), **sin romper el motor
nivel×tipología** ni la matemática de multiplicación.

Elementos de la pantalla:
1. Rail IEC colapsado a íconos.
2. Columna única "Estructura" (reemplaza Niveles + Tipologías).
3. Tabla de Cómputo con omnibar + chips de categoría + secciones.
4. Gadget de insight (panel derecho).
5. Modo Foco.
6. Topbar (breadcrumb + estado + acciones).

## 2. Enfoque

**Refactor incremental, motor intacto.** Se conserva sin tocar:

- El motor de totales (`useMemo` `totals` en `RevisionWorkspace`) y toda la
  matemática nivel×tipología.
- Los handlers Optimistic UI (`onItemCreate/Edit/Delete/RetryCreate/DiscardDraft/
  DismissError/RecipeChange/VariosChanged`) y el patrón `__draftStatus`.
- Las server actions existentes y la lógica interna de la tabla
  (`SubcategoryComputeSection`): add-row, edición inline, selectores de
  marca/unidad/receta, Varios, detección de compuestos.

Se reorganiza el *shell* del layout y se agregan/reskinean piezas. Todo lo que se
reskinea se tokeniza (sin colores crudos).

## 3. Decisiones de diseño validadas con el usuario (companion visual)

1. **Gadget — alcance con toggle Rev/Tip.** Default Revisión (todas las
   tipologías); switch chico para ver la tipología activa.
2. **Rail IEC — destinos:** Home → `/dashboard` (Panel General) · Cómputo → esta
   pantalla (activo) · Ítems compuestos → `/dashboard/oficina-tecnica/recetas` ·
   **Coordinación de Obra** → ícono **deshabilitado** ("Pronto"), opción futura
   (no apunta a Compras B). Perfil/config abajo.
3. **Omnibar — sólo botón "+ Cargar"** (se quita "Catálogo" respecto del brief
   original; desviación declarada).
4. **Color Manual OT → violeta** (esquema C). Decisión de contraste + unificación
   badge↔gráfico. Se aplica app-wide desde `lib/priceMaturity`.
   - Actualizado = acento (verde) · Manual OT = **violeta** · Sin precio = negativo
     (rojo) · Proyectado/Incompleto = ámbar/gris según corresponda.
5. **M.O. vs Material:** Material = acento; **Mano de Obra abreviada "M.O."** =
   gris neutro (`text-muted` / `--muted`). Reemplaza el azul/esmeralda actual
   (colores crudos que violaban el Design System).
6. **Columna Estructura (visual combinado aprobado):**
   - Nivel activo: **texto verde** (`text-accent-ink`) + chevron abierto. Sin
     recuadro.
   - Tipologías: **indentadas** con **línea guía gris sutil** vertical a la
     izquierda (siempre visible; muestra pertenencia al nivel).
   - Tipología activa: el tramo de la guía se **enciende en verde neón**
     (`animate-navglow`) + **texto verde** + **recuadro tenue** (`bg-raise`).
   - Nombres largos: truncado con tooltip; ×N siempre a la derecha; columna
     contraíble.
7. **Subtotales de sección:** siempre visibles (también colapsadas) y **alineados
   en columna fija a la derecha** (no escalonados).

## 4. Tandas

Cada tanda cierra con `npm run lint` → `tsc --noEmit` → `npm run build` limpios
(dev apagado) + evidencia funcional de la pantalla afectada.

### Tanda 1 — Token de madurez (Manual OT = violeta)

- `app/globals.css`: token nuevo (p. ej. `--info-violet`) en los tres temas
  (oscuro/grey/claro) + su variante "soft" si hace falta para badges.
- `tailwind.config.ts`: utilidad semántica para el token.
- `lib/priceMaturity.ts`: `MATURITY_TONE.manual_ot` pasa de `warn` a un tono nuevo
  (p. ej. `manual`/`info2`) con entradas en `TONE_DOT_CLASS`, `TONE_TEXT_CLASS`,
  `TONE_BADGE_CLASS`. `sugerido` se mantiene en `warn`; `proyectado` en `info`
  (muted). Cambio centralizado → se propaga a badges, globos, Compras y gráficos.
- **Validación:** build limpio + chequeo visual del badge "Manual OT" en el panel
  Análisis (violeta) y de que los demás estados no cambiaron.
- **Master Plan §5 / §11:** cambio declarado e intencional al catálogo de estados.

### Tanda 2 — App shell de Cómputo (rail + topbar + grid + Foco)

- `components/layout/IconRail.tsx` (reusable): logo IEC arriba (placeholder "IEC"
  hasta tener el SVG vectorizado), ítems Home / Cómputo (activo) / Ítems
  compuestos / Coordinación de Obra (deshabilitado "Pronto"); perfil/config abajo.
  Ítem activo con regla vertical de acento (`animate-navglow`) + ícono
  `text-accent-ink`; resto `text-faint`. Tooltip al hover (Lucide, §6).
- `RevisionWorkspace.tsx`: nuevo grid `rail · estructura · main · gadget`. Topbar
  nueva: breadcrumb (proyecto · `Rev. NN` · chip Nivel · chip Tipología) + chip de
  estado **Borrador** tokenizado (patrón `text-warn`/`bg-warn-soft` con punto, sin
  tocar `REV_STATUS_STYLE` global) + acciones (Análisis, Resumen con ícono,
  `ThemeToggle` existente, Foco).
- **Modo Foco:** oculta rail + Estructura; deja tabla + gadget. (El gadget queda
  colapsable dentro de Foco — se cablea fino en Tanda 5.)
- Motor de totales y handlers intactos.
- **Validación:** render en los 3 temas; navegación del rail; toggle de tema;
  Foco oculta rail+Estructura y mantiene tabla+gadget.

### Tanda 3 — Columna Estructura + duplicar tipología

- `StructureColumn.tsx`: merge de las dos columnas en una. Niveles en lista; el
  nivel activo se expande mostrando sus tipologías anidadas (visual §3.6). Cada
  nivel y tipología con su ×N. Reusa la edición inline existente
  (`EditLevelInline` / `EditTypologyInline`) y `NewLevelForm`. "+ Nuevo nivel"
  abajo; "+ Nueva tipología" dentro del nivel activo.
- `NewTypologyModal.tsx`: al crear tipología, dos caminos —
  (a) **en blanco**, o (b) **duplicar** desde una tipología existente. El origen
  puede ser **cualquier tipología de la misma revisión** (de cualquier nivel);
  la opción "duplicar" sólo aparece si hay ≥1 tipología para copiar. La nueva
  tipología recibe su propio nombre y multiplicador. Modal in-app (no
  `window.prompt`/`confirm`).
- `actions.ts` → `duplicateTypology(projectId, revisionId, levelId, sourceTypologyId, formData)`:
  crea la tipología y **copia los `budget_items` de la origen con
  `quantity_base = 0`**, conservando `subcategory_key`, `catalog_item_id`,
  `recipe_id`, `supplier_price_id`, `derived_from_*`, `family_code`,
  `free_description`, `brand`, `unit_symbol`, `unit_price`, `notes`,
  `display_order`. Sigue el patrón de `createTypology` + `createBudgetItem`; no
  toca schema/RLS/precios/transiciones de estado.
- **Validación:** crear nivel; crear tipología en blanco; duplicar desde una
  tipología de otro nivel (cantidades en 0, resto conservado); editar nombre/mult;
  **matemática de multiplicadores intacta** (asserts del set vivo).

### Tanda 4 — Tabla: omnibar + chips + secciones

- `ComputeOmnibar.tsx`: input "Agregá un ítem — escribí código o descripción".
  Buscador con `lib/textSearch` (motor canónico). Al elegir un ítem aparece la
  **cantidad inline** (más unidad/marca/precio precargados como en la add-row,
  precio readonly para compuestos); confirmar con "+ Cargar" o Enter. El ítem cae
  en su categoría: si la sección existe, se suma; si no, **se crea**.
  - Optimistic UI: categoría existente → 100% optimista (reusa `onItemCreate`).
    Categoría nueva → breve espera para crear la sección
    (`addRevisionComputeSection`, operación estructural — Master Plan §6) y luego
    alta optimista del ítem. Sección nueva por omnibar default `material`; las de
    M.O. se crean por "+ Categoría"/"+ Agregar sección".
  - Complementario al modo ordenado categoría-por-categoría (la add-row de cada
    sección sigue existiendo).
- `CategoryChips.tsx`: categorías en uso como chips seleccionables (activa con
  acento, inactivas neutras) + "+ Categoría" (reusa la lógica de `AddSectionForm`).
  Click en chip → abre/scrollea a esa sección y la marca activa. Resumen
  "N ÍTEMS · M CATEGORÍAS" a la derecha.
- `SubcategoryComputeSection.tsx` (reskin, lógica intacta):
  - Encabezado con regla de acento (verde si activa/abierta, neutra si no), nombre,
    conteo, y **subtotal siempre visible y alineado** (también colapsada).
  - Colapsable. Subtotal muestra base + 15% Varios + subtotal.
  - Tokenización de los colores crudos del archivo (azul/esmeralda de
    material/labor, `bg-blue-50`, `text-violet-700`, `text-blue-600` del
    `Stack2Icon`, etc.) → utilidades semánticas.
- **Validación:** alta por omnibar (categoría existente y nueva); alta por add-row;
  chips abren/scrollean; subtotales alineados; Varios; editar/eliminar optimista;
  compuestos (selector de receta) sin regresión.

### Tanda 5 — Gadget de insight

- `components/ui/charts/`: `Donut.tsx`, `GaugeSemi.tsx`, `BarsRanking.tsx`
  (reusables, tokenizados; DESIGN_SYSTEM §8). Trazos finos, track `bg-bar-track`,
  acento sólo donde destaca.
- `InsightGadget.tsx`:
  - **Total cómputo** con **toggle Rev/Tip** (default Rev). Mat % / M.O. %.
  - **Cobertura de precios** (Donut): reusa `buildAnalysisRows` +
    `summarizeAnalysis` de `lib/priceMaturity` (fuente canónica — Master Plan §7).
    Si la ensambladura de lookups está hoy inline en `RevisionAnalysisPanel`, se
    extrae a un helper compartido **sin cambiar el comportamiento del panel**.
    Leyenda Actualizado/Manual OT/Sin precio (colores = badges).
  - **M.O. vs Material** (Gauge semicircular): Material acento, M.O. gris.
  - **Peso por rubro** (Bars horizontales mayor→menor, líder en acento).
  - **Alerta** "X ítems sin precio — pedí revisión a Compras A" (respira,
    `animate-breathe`).
  - **Sin** botón "Enviar a Compras A" (la acción vive en Análisis, fuera de
    alcance).
  - Colapsable; se mantiene dentro de Foco.
- **Validación:** números = motor; toggle Rev/Tip; donut refleja la madurez real;
  Peso por rubro ordenado; Foco mantiene el gadget colapsable; 3 temas.

## 5. Mapa de archivos

**Nuevos**
- `components/layout/IconRail.tsx`
- `components/ui/charts/Donut.tsx`, `GaugeSemi.tsx`, `BarsRanking.tsx`
- `.../revisiones/[revisionId]/StructureColumn.tsx`
- `.../revisiones/[revisionId]/NewTypologyModal.tsx`
- `.../revisiones/[revisionId]/ComputeOmnibar.tsx`
- `.../revisiones/[revisionId]/CategoryChips.tsx`
- `.../revisiones/[revisionId]/InsightGadget.tsx`

**Modificados**
- `.../revisiones/[revisionId]/RevisionWorkspace.tsx`
- `.../revisiones/[revisionId]/SubcategoryComputeSection.tsx`
- `.../revisiones/[revisionId]/actions.ts` (+ `duplicateTypology`)
- `lib/priceMaturity.ts`
- `app/globals.css`, `tailwind.config.ts`
- Posible extracción de helper de lookups desde `RevisionAnalysisPanel.tsx`
  (sin cambio de comportamiento).

**Sin tocar:** la matemática de totales, las server actions de alta/edición/
eliminación, el schema/RLS/migraciones/precios/snapshots.

## 6. Riesgos y mitigaciones

- **Tabla densa (`SubcategoryComputeSection`, ~2028 líneas):** sólo reskin de
  encabezado/subtotal/colapso + tokens. Lógica de alta/edición/Varios/optimista
  sin tocar. Mitigación: probar alta/edición/eliminación/Varios/compuestos tras la
  tanda.
- **`duplicateTypology`:** copia de líneas con cantidades en 0 conservando todos
  los vínculos (catálogo/receta/derivadas). Patrón de actions existentes; no toca
  trabajo sensible (§11).
- **Omnibar auto-crear sección con Optimistic UI:** parte más delicada. Se acota la
  espera al caso "categoría nueva"; el caso común queda 100% optimista.
- **Cambio de color app-wide (Manual OT):** centralizado en `lib/priceMaturity`;
  consistente en toda la app. Las otras pantallas se reskinean en sus propias
  tandas.

## 7. Fuera de alcance

- Rediseño de las pantallas Análisis y Resumen.
- La acción de enviar a Compras (vive en Análisis) y el diálogo con Gerencia
  (Resumen). El gadget sólo muestra la señal/alerta.
- "Compras A" es nombre provisional; se mantiene el texto sin tratarlo como
  definitivo.

## 8. Criterio de testing

Por tanda, según corresponda (CLAUDE.md §0): validación funcional manual de la
pantalla + lint/tsc/build. No rige gate de "sin test no se mergea". E2E de la
suite OT se corre al cierre del bloque, contra build precompilado (CLAUDE.md §16),
con auto-limpieza de datos (§17). No se introduce fragilidad por timing.

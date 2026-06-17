# Compras A · Carga de precios — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) o superpowers:executing-plans para ejecutar este plan tanda por tanda. Los pasos usan checkbox (`- [ ]`).
>
> **Adaptación al proyecto (CLAUDE.md):** NO rige TDD estricto (§0). Trunk-based directo sobre `main`, **sin ramas ni worktrees** (§18). El ciclo de cada tanda es: implementar → `npm run lint` + `npx tsc --noEmit` + `npm run build` (con dev apagado, §16) → chequeo visual en **3 temas** (oscuro/grey/claro) → commit (sin atribución IA, §14) → **push a origin** → al cerrar el bloque, actualizar `docs/CURRENT_STATE.md`.

**Goal:** Rediseñar la pantalla Compras A → Carga de precios (`app/dashboard/compras-a/`) para unificar su idioma visual con OT, conservando lógica de precios/estados/Optimistic, y construir las piezas nuevas (dispersión, gadget derecho, modo foco + columnas colapsables).

**Architecture:** Re-skin + reorg de `PurchasesClient` (2 columnas → cascada única + main + gadget colapsable + foco), reshape de `PriceListView` a globos OT + dispersión, gadget de ayuda rápida (Dólar / Historial del ítem / Alta proveedor). Tokens por rol en 3 temas; sin colores crudos; Optimistic y server actions intactos. Las **funciones nuevas de datos** (serie de historial de precio, histórico de dólar, campos extra de proveedor) se separan y se entregan contra un contrato de datos o se difieren.

**Tech Stack:** Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind con capa de tokens (`bg-surface`, `text-fg`, `text-accent`, `border-line`…) · Lucide · Supabase (sólo lectura/actions existentes; **sin** cambios de schema en este plan).

**Fuente visual exacta:** `docs/superpowers/mockups/compras-a-carga-precios-v2.html` (tokens reales, 3 temas). El spec rector es `docs/superpowers/specs/2026-06-15-compras-a-carga-precios-rediseno-design.md`.

---

## Estado de ejecución (en vivo — actualizar al cerrar cada tanda)

**Modo:** subagent-driven (un subagente fresco por tanda + revisión spec → calidad). **Sobre `main`, sin ramas/worktrees** (§18). **NO TDD** (§0): validar con `lint` + `tsc` + `build` + **verificación visual del usuario en 3 temas**. **`build` SÓLO con el dev server abajo** (§16; el pre-hook `check-no-dev-server` aborta si :3000 está ocupado). Dev/E2E corren contra **Supabase local (Docker)**: si el server tira `fetch failed` de auth (`GoTrueClient`), es que Docker/Supabase local está caído → `npm run db:start` (y `db:reset` si faltan datos/login).

**Progreso:**
- ✅ **Tanda 0** — token sage (`80d7e97`, pusheado). Decisión: **OT NO se tocó** (OT no tiene resalte de "mejor precio" equivalente a los globos); el token queda listo y se aplica sólo en Compras A (Tanda 3).
- ✅ **Tanda 1** — cascada + topbar tokenizado + foco (`590f831`) + fix tipografía conteos (`8f1f8e1`). **Verificada visualmente por el usuario.**
- 🟡 **Tanda 2** — tabla compacta + alta de ítem alineada (`2f677c6`) + extracción `countSuppliers`/`RowCaret` a helpers (`23a5f4c`). Pusheada. Reviews spec ✅ + calidad ✅ (APPROVED). **Pendiente: verificación visual del usuario en 3 temas.** Decisiones en vivo de esta tanda:
  - **Columna de acciones PUENTE** conservada (8 columnas del mockup + 1 de acciones con "Precios"/"+ Proveedor") para no orfanar el alta del primer precio; se elimina en Tanda 3 cuando el detalle absorba "Agregar proveedor".
  - **Columna "Prov." = conteo de proveedores distintos** (no el nombre del mejor); el nombre vuelve en el detalle/dispersión (Tanda 3).
  - Follow-ups anotados (no de esta tanda): filas de **compuesto** (`CompositeRows`) no comparten el caret/fila-clickeable de las simples (modelo de interacción mixto en la misma tabla); `<tr>` clickeable sin keyboard affordance (acción accesible sigue viva en el `<button>` "Precios").
- 🟡 **Tanda 3 (reshape del detalle)** — `PriceDispersion` (nuevo) + `helpers.providerBests` + reshape de `PriceListView` a resumen + dispersión + globos por proveedor (lógica de precios INTACTA), footer "Agregar proveedor" (alta del primer precio desde el detalle, incl. ítems sin precios vía `itemId` por prop), resalte del mejor en **sage** (`bg-win-soft`/`border-win`) + ★, pack en `text-info-violet` (se eliminó `text-violet-700` crudo). Commits `2cb1053` (reshape) + `8eb32b3` (fix footer 0-precios) + `b5b3008` (guarda anti-NaN + a11y/role/fade tooltip). Pusheada. Reviews spec ✅ + calidad ✅ (APPROVED). **Pendiente: verificación visual del usuario en 3 temas.**
  - **3b DIFERIDO (decisión del usuario):** quitar la columna de acciones puente resultó entrelazado con la interacción de los **compuestos**: `CompositeItemRow`/`CompositeListRow` comparten esa última columna (botón "Ver/Editar composiciones") y `CompositeListRow` se reusa en la tabla standalone de "Compuestos". Quitarla limpio para las filas simples exige unificar la interacción de compuestos (click-to-open sin botón) — cambio de UX que NO se hace sin pedido. **Usuario decidió: dejar la columna puente** (redundante pero funcional; el detalle ya absorbe "Agregar proveedor") y tratar la unificación de compuestos en la tanda de nav/interacción.
- 🟡 **Tanda 4 (gadget + foco completo)** — `MiniSparkline` + `PriceHistoryChart` (nuevos, contra contrato; series vacías hasta Tanda 5) + `HelpGadget` (Dólar número grande / Historial placeholder / Alta proveedor patrón `SuppliersSection`) + montaje de la columna gadget colapsable (~312px) en `PurchasesClient` con grid de 5 estados y **foco que ahora oculta árbol Y gadget**. Commits `ae07dcf` (gadget+foco) + `33293bd` (a11y role/aria en charts). Pusheada. Reviews spec ✅ + calidad ✅ (APPROVED). **Pendiente: verificación visual del usuario en 3 temas (idealmente 24").** Nota: sparkline del dólar y serie de historial quedan VACÍOS hasta Tanda 5 (a/b).
- 🟡 **Tanda 5 (funciones nuevas de datos)** — código completo y pusheado. Reviews ✅ por sub-bloque.
  - **5a · Dólar BCRA** (`1490df2`): `fetchOfficialUsdRate` ahora **BCRA primario** (TLS OK en Node, verificado) con fallback a `dolarapi`; `source` refleja la fuente real. Nueva `fetchUsdRateHistory(30)` → serie real → sparkline + **% de tendencia** en el gadget. Nota: BCRA da la cotización de referencia (~1428) que difiere del "venta" de dolarapi (~1450).
  - **5c · Advertencia anti-error** (`b551b22`): `lib/priceGuards.ts` (umbrales ≥70% menor / ≥4× mayor); `PriceListView` pasa `currentBestArs` (= `providerBests[0].ars`) a `PriceAddForm`/`PriceEditForm`; el submit intercepta con un `Modal` ("Revisá el precio") antes de guardar; resetea confirmación al cambiar el valor; `PriceEditForm` chequea antes del cierre optimista.
  - **5b · Historial semanal** (`e0eec03` + `5bb12ff` + `31ccbe3`): migración **050 `item_price_min_weekly`** (aditiva/reversible, RLS `is_org_member`) — **AÚN NO APLICADA** (se coordina con el usuario; apply a local vía `scripts/db/apply_migration.py`). `lib/priceCompare.ts` (puros movidos + `bestComparableArs` + `weekStartOf` client-safe + `ComparablePrice`; `helpers` re-exporta). `lib/priceHistory.ts` (server-only, **DEFENSIVO**: si la tabla falta, no rompe / `[]`). `actions.ts`: `recordWeeklyMin` best-effort tras add/update/delete/deactivate + `getItemPriceHistory`. `PurchasesClient`: serie = semanas pasadas (de la tabla) + **semana en curso viva** (computada del estado local → se mueve al instante).
  - **CAVEATS de 5b:** (1) la migración 050 hay que **aplicarla** (local + remoto) para que el historial persista/lea; el código ya es defensivo sin ella. (2) El chart necesita **≥2 puntos semanales** para dibujar curva: recién aplicada la tabla hay 0 semanas pasadas + 1 semana viva = 1 punto → placeholder hasta acumular ≥2 semanas (o sembrar datos demo).
  - Migración 050 **aplicada a local**; seed demo sembrado en "BPC Perforada 100mm — Tramo recto" (8 semanas, borrable). Verificado visualmente por el usuario. **Pendiente del usuario:** aplicar 050 al **remoto** al deployar.
  - **Fixes post-verificación (pedidos por el usuario, pusheados):** dólar BCRA→**oficial venta** (valor dolarapi + curva argentinadatos coinciden) + etiqueta `%·30d` (`6aa03a1`); **tooltip de gráficos por portal** (siempre arriba, ya no detrás de la scrollbar) + **fechas AR** DD/MM/AA + **selector Semana/Mes/Año** + ventana 12m + fetch-more (`308a1ac`); **modo foco** deja columnas reabribles (`e519773`); umbral **anti-error 35%/2,5×** (`4d2bedc`).
- ✅ **Tanda 6 (cierre)** — iconografía de colapso de OT **unificada al chevron** de Compras (`StructureColumn`/`InsightGadget`); registro normativo en `DESIGN_SYSTEM.md` (§6 chevron, §7 patrones de área heredables, §8 tooltips por portal) + `MASTER_PLAN.md §5`; `CURRENT_STATE.md` al día (Compras A rediseñada + mig 050 + fuente del dólar); barrido de comentarios "BCRA" stale. Commits `4d2bedc` (código) + `a79002b` (docs). **Validación final: lint ✓ · tsc ✓ · build ✓.** Pusheado.
- ✅ **Tanda de navegación + interacción + tipografía + paridad (2026-06-16)** — cierra los diferidos de la tanda de nav:
  - **Nav del área (rail minimal):** rail global icon-only con "IEC" + columna de nav del área expandida; Compras A pasa a pestañas **Inicio / Precios / Catálogo / Solicitudes (deshabilitada)**. Pantalla de precios movida a `/dashboard/compras-a/precios`; `/dashboard/compras-a` = **Inicio placeholder**. **Catálogo** deja de ser área del rail y pasa a pestaña de Compras A (la ruta `/dashboard/catalogo` se conserva). Patrón normado en `DESIGN_SYSTEM.md §7`.
  - **Tabla 100% click-to-open:** se elimina la **columna de acciones puente**; filas simples **y compuestas** abren su detalle/cascada al clickear la fila (caret `RowCaret` + a11y por teclado vía `rowToggleProps`). **Cierra los dos diferidos** ("columna puente" + "click-to-open de compuestos").
  - **Detalle del ítem:** columnas **alineadas entre globos** de proveedor (`table-fixed` + `colgroup` compartido) — sólo fix visual.
  - **Tipografía Inter-SF sin mono (app-wide):** features SF (cv05/cv08/ss03) a `body` global; `font-mono`→Inter+`tabular-nums` en toda la app; JetBrains Mono eliminada. Normado en `DESIGN_SYSTEM §4` + `MASTER_PLAN §9`.
  - **Mig 050 aplicada al REMOTO** (`item_price_min_weekly`, sólo estructura, sin seed) con **gate de confirmación de conexión**; entorno devuelto a `env:local`. Paridad local↔remoto normada (`CLAUDE.md §11.1` / `MASTER_PLAN §9`).
  - **Validación:** lint ✓ · tsc ✓ · build ✓. **E2E NO corrida** (estos cambios tocan selectores de nav/tabla — se reconcilian en la próxima pasada completa).

**REDISEÑO COMPRAS A · CARGA DE PRECIOS — COMPLETO.** Los diferidos de la tanda de nav quedaron **RESUELTOS** (ver "Tanda de navegación…" arriba): rail minimal "IEC" + pestañas, columna de acciones puente eliminada, click-to-open de filas de compuesto.

**Backlog diferido (NO ejecutar — registrado):**
- **Reset de datos de demo/prueba.** Limpiar la base para quitar los **ítems de prueba que NO pertenecen al Excel original** (eran de testeo) y el **seed demo del historial** (`item_price_min_weekly` en local: "BPC Perforada 100mm — Tramo recto", 8 semanas), dejando **sólo categorías/familias/ítems reales**. **NO ejecutar ahora:** los datos demo se conservan para una **presentación**. Cuando se ejecute, va con gate: borrar sólo lo identificable como prueba; ante cualquier duda, no borrar y reportar.

**Decisiones en vivo (rigen en todas las tandas):**
- **"Solicitudes" NO se elimina** del topbar todavía (su nav propia es tanda futura / fuera de alcance): quitarlo orfanaría la función. Queda **tokenizado** con su estado de "hay pendientes" (`border-accent bg-accent-soft text-accent-ink`).
- **Verificación visual por tanda:** al cerrar cada tanda visible, el usuario la mira en su dev server (3 temas) antes de seguir. Para que el subagente corra `build`, el dev queda abajo durante la tanda.
- **Números:** ver "Convención de números" en Pre-flight (precios/conteos = `tabular-nums` Inter; `font-mono` sólo unidades/×N).

---

## Pre-flight (leer antes de empezar)

- [ ] **Confirmar entorno:** dev server apagado antes de cualquier `build` (pre-hook `scripts/check-no-dev-server.cjs`). Trabajar sobre `main` (local = `origin/main`).
- [ ] **Leer** el spec (`…/specs/2026-06-15-…`) y abrir el mockup v2 en el navegador como referencia continua.
- [ ] **No tocar trabajo sensible** (CLAUDE.md §11): schema, RLS, precios, snapshots, estados, resolución de `source`/madurez. Si una tarea parece requerirlo, frenar y reportar.

### Tabla de mapeo (CSS del mockup → utilidad Tailwind semántica)

Traducir el mockup a clases del proyecto con esta tabla (Design System §2). **Prohibido** color crudo de Tailwind.

| Mockup (`var()`) | Utilidad Tailwind | Uso |
|---|---|---|
| `--bg` | `bg-bg` | fondo app |
| `--surface` | `bg-surface` | rail/topbar/globo |
| `--surface-2` | `bg-surface-2` | cards/paneles/tabla |
| `--card` | `bg-card` | tooltip/popover |
| `--raise` | `bg-raise` | hover/seleccionado |
| `--inset` | `bg-inset` | inputs/fondo de detalle |
| `--line` / `--line-2` | `border-line` / `border-line-2` | hairlines |
| `--text` / `--muted` / `--faint` | `text-fg` / `text-muted` / `text-faint` | jerarquía de texto |
| `--accent` / `--accent-ink` | `*-accent` / `text-accent-ink` | acento / texto verde legible |
| `--accent-soft` | `bg-accent-soft` | tinte de acento (botón add) |
| `--cta-bg` / `--cta-border` | `bg-cta-bg` / `border-cta-border` | CTA primario |
| `--warn` / `--warn-soft` | `text-warn` / `bg-warn-soft` | Proyectado |
| `--neg` / `--neg-soft` | `text-neg` / `bg-neg-soft` | Sin precio |
| `--info-violet` | util Manual OT (la que usa `lib/priceMaturity` para `manual_ot`) | pack / Manual OT |
| `--bar-track` / `--bar-fill` | `bg-bar-track` / `bg-bar-fill` | rieles/barras |
| `--row-hover` / `--nav-on` | `bg-row-hover` / `bg-nav-on` | hover fila / nav activo |
| `animate-navglow` | `animate-navglow` | guioncito de familia activa |

Transiciones en superficies tokenizadas: **`transition-theme`** (nunca `transition-colors`/`transition-all`) — anti-bug §5.

**Convención de números (igual que OT — OBLIGATORIA en todas las tandas):** montos / precios / conteos → **`tabular-nums`** (Inter, la familia del `body`; NO monoespaciada). **`font-mono`** (JetBrains) SÓLO para **símbolos de unidad** (m, u, rollo…) y **multiplicadores** (×N). **NO usar `font-mono` en precios/montos** — se ven "rectos". El mockup v2 usó `.mono` en precios por practicidad: al portar, los **precios van con `tabular-nums`, no mono**.

---

## Tanda 0 — Token "resalte del mejor" (verde sage) + propagación a OT

Funda el token del resalte sage para que Compras A (globos) y OT lo compartan. **Sage en oscuro/grey; en claro se mantiene el actual** (al usuario no le molesta).

**Files:**
- Modify: `app/globals.css` (3 bloques de tema)
- Modify: `tailwind.config.ts` (utilidad)
- Modify (propagación OT): el call-site del resalte del "mejor/seleccionado" precio en OT (localizar con grep)

- [ ] **Paso 1 — Definir el token en los 3 temas.** En `app/globals.css`, agregar dentro de cada bloque (`:root`, `[data-theme="grey"]`, `[data-theme="light"]`):

```css
/* :root (oscuro) — verde sage (más fresco que accent-soft) */
--win-soft: color-mix(in srgb, var(--pos) 13%, transparent);
--win-border: color-mix(in srgb, var(--pos) 32%, var(--line));
```
```css
/* [data-theme="grey"] — mismo criterio sage */
--win-soft: color-mix(in srgb, var(--pos) 14%, transparent);
--win-border: color-mix(in srgb, var(--pos) 34%, var(--line));
```
```css
/* [data-theme="light"] — mantener el actual (accent-soft) */
--win-soft: var(--accent-soft);
--win-border: var(--cta-border);
```

- [ ] **Paso 2 — Exponer la utilidad.** En `tailwind.config.ts`, agregar al map de `colors` la entrada que produzca `bg-win-soft` (apuntando a `var(--win-soft)`) y `border-win` (a `var(--win-border)`), siguiendo el patrón de las demás entradas tokenizadas del archivo.

- [ ] **Paso 3 — Localizar el resalte del "mejor" en OT.** Run:

```bash
git grep -n "accent-soft" app/dashboard/oficina-tecnica
```
Identificar el/los call-site(s) que resaltan el precio **ganador/seleccionado** (no los botones "add" ni otros usos de `accent-soft`). Reemplazar SOLO ese fondo por `bg-win-soft` (y su borde, si lo tiene, por `border-win`). Dejar intactos los `accent-soft` que sean botones/tintes de acción.

- [ ] **Paso 4 — Validar.** `npm run lint` && `npx tsc --noEmit` && `npm run build`. Render de OT en los **3 temas**: el resalte del mejor precio se ve sage en oscuro/grey, igual que antes en claro; ningún otro acento cambió.

- [ ] **Paso 5 — Commit + push.**
```bash
git add app/globals.css tailwind.config.ts app/dashboard/oficina-tecnica
git commit -m "feat(design-system): token de resalte del mejor (verde sage) + propagacion a OT"
git push origin main
```

---

## Tanda 1 — Shell: cascada única + topbar tokenizado + foco/colapsables (sin gadget aún)

Reorganiza `PurchasesClient` de 2 columnas (Categorías | Familias) a **cascada única** categoría→familia (criterio OT) + topbar tokenizado. Agrega el andamiaje de **colapsar árbol** y **modo foco** (el gadget llega en Tanda 4). **No tocar** el estado local, el Optimistic ni las server actions; sólo layout + clases.

**Files:**
- Modify: `app/dashboard/compras-a/PurchasesClient.tsx`
- Reference: `…/oficina-tecnica/[projectId]/revisiones/[revisionId]/StructureColumn.tsx` (selección de árbol), `ComputeOmnibar.tsx` (contraste de buscador), `RevisionWorkspace.tsx` (foco/colapso), `components/ui/Button.tsx`

- [ ] **Paso 1 — Árbol cascada.** Reemplazar las dos columnas `Categorías`(w-40) y `Familias`(w-48) por **una** columna de árbol (≈`w-[270px]`) con `bg-surface` + `border-r border-line`. Estructura por categoría (plegable) → familias. Portar del mockup (sección `.tree`):
  - Header del árbol: label "Catálogo" + botón de colapsar (Lucide `ChevronLeft`).
  - Fila categoría (`.tcat-h`): chevron `ChevronRight` (size 13, rota 90° abierta y pasa a `text-accent-ink`), nombre (abierta → `text-accent-ink`), punto `bg-warn` si tiene vencidos/incompletos, conteo `text-faint`. Cuerpo con guía hairline `border-l border-line` (ml).
  - Fila familia (`.tfam`): seleccionada → `bg-raise` + nombre `text-accent-ink font-semibold` + **guioncito** `absolute left-[-9px] w-[2.5px] bg-accent animate-navglow`. Hover `bg-row-hover`.
  - **Cobertura barra fina**: bajo el nombre, `h-[2px] rounded-full bg-bar-track` con `<span>` de ancho = `cov%`; color del span: alta(`bg-accent`) / parcial(`bg-warn`) / sin precios (queda en track). Derivar el nivel de cobertura por familia desde los datos ya disponibles (ítems de la familia con/ sin precio) — sin queries nuevas.
  - El click de categoría togglea apertura; el de familia selecciona (reusar `selCat`/`selFam` existentes, que ya limpian `priceViewId`/`priceFormId`).
  - **Defensivo:** todo SVG del árbol con `w-…`/`h-…` explícito (evitar el bug de la flechita sin tamaño).

- [ ] **Paso 2 — Topbar tokenizado.** En el workspace, reemplazar el toolbar actual:
  - **Buscador** con contraste OT: contenedor `flex items-center gap-2 h-[34px] px-3 rounded-btn border border-line-2 bg-inset` con `focus-within:border-accent`; ícono `Search` (`text-faint`), `input` `bg-transparent text-fg placeholder:text-faint`, hint "/".
  - **Compuestos**: botón toggle. Inactivo: `border-line-2 bg-surface-2 text-muted hover:bg-raise`. Activo: `bg-nav-on border-cta-border text-accent-ink` (ícono `Layers`). **Eliminar** `bg-blue-600`.
  - **Proveedores**: botón secundario igual criterio (ícono `Handshake`/`Truck`). Mantiene su sección (acceso rápido). **Eliminar** `indigo-*`.
  - **Quitar el botón "Solicitudes"** del topbar (su sección/acceso se reubica en la tanda de nav, fuera de este plan). Quitar también el render de `RequestsSection` del workspace si quedaba colgado SOLO de ese botón; conservar `showRequests`/`RequestsSection` import sólo si se sigue usando — si no, removerlo (código muerto, MASTER_PLAN §2).
  - **Botón "Foco"** (ghost, ícono `Focus`) → togglea `focusMode`.

- [ ] **Paso 3 — Estado de layout (foco + colapso).** Agregar estado local `const [treeOpen, setTreeOpen] = useState(true)` y `const [focusMode, setFocusMode] = useState(false)` (el `gadgetOpen` se agrega en Tanda 4). Aplicar al contenedor las columnas según estado (patrón OT `RevisionWorkspace`): en foco se oculta el árbol (y el gadget en Tanda 4) dejando topbar + tabla; con una pestaña/botón para reabrir y "Salir de foco". Transición de columnas con `transition-[grid-template-columns]` o equivalente flex; **no** transicionar backgrounds.

- [ ] **Paso 4 — Validar.** `npm run lint` && `npx tsc --noEmit` && `npm run build`. Render en 3 temas: cascada con selección verde + guioncito; buscador legible en oscuro; Compuestos/Proveedores sin colores crudos; Foco oculta árbol y deja la tabla, reabre bien. Smoke: seleccionar categoría/familia sigue listando ítems; buscar sigue filtrando; abrir "Compuestos"/"Proveedores" funciona.

- [ ] **Paso 5 — Commit + push.**
```bash
git add app/dashboard/compras-a/PurchasesClient.tsx
git commit -m "feat(compras-a): arbol cascada categoria-familia + topbar tokenizado + modo foco"
git push origin main
```

---

## Tanda 2 — Tabla de ítems compacta + "Nuevo ítem" alineado

Compacta la tabla cerrada (anchos controlados, dimensionada 24") y corrige el layout del alta de ítem. Estados ya son canónicos (`lib/priceMaturity`): no se tocan.

**Files:**
- Modify: `app/dashboard/compras-a/ItemsSection.tsx`
- Modify: `app/dashboard/compras-a/SearchSection.tsx`
- Modify: `app/dashboard/compras-a/QuickAddForm.tsx`

- [x] **Paso 1 — Tabla compacta.** En `ItemsSection` (y replicar en `SearchSection`), aplicar `table-layout: fixed` con `<colgroup>` de anchos controlados (mockup: `.c-de auto`, `.c-un 46`, `.c-ti 84`, `.c-es 118`, `.c-ma 120`, `.c-pr 118`, `.c-np 54`, `.c-fe 108`). Celdas con `truncate` (overflow/ellipsis) y `title` en Designación/Marca. Columnas: Designación · Un. · Tipo · Estado · Marca · Mejor precio (right) · Prov. (right) · Actualizado. **Sin** columna Rango de mercado. Mantener el badge de estado actual (`Badge` / `TONE_BADGE_CLASS`) y `pickBestForRow`/`MoneyDual` sin cambios. CTA "Nuevo ítem" = `<Button variant="primary">` (canónico).

- [x] **Paso 2 — Caret de fila.** La fila abre el detalle (Tanda 3). Mantener el toggle existente (`toggleView`); agregar el caret `ChevronRight` al inicio de Designación que rota 90° + `text-accent-ink` cuando la fila está abierta (clase del mockup `.desig .cv`).

- [x] **Paso 3 — Fix "Nuevo ítem".** En `QuickAddForm`, alinear las columnas Designación (flex-1) · Unidad (ancho fijo) · Tipo de costo (ancho fijo, **no debe colapsar**) · acciones, con cabecera de columnas alineada a los inputs (mismos anchos). Inputs tokenizados (`IN`/`SEL` de `lib/ui-classes`). Verificar que "Tipo de costo" siempre se ve y no se desproporciona.

- [x] **Paso 4 — Validar.** `lint` + `tsc` + `build`. Render 3 temas: tabla compacta sin "desierto" a la derecha (recordar: el gadget de Tanda 4 ocupa la derecha); "Nuevo ítem" con las 3 columnas parejas. Smoke: alta de ítem optimista sigue andando (aparece al instante vía `onItemCreated`).

- [x] **Paso 5 — Commit + push.** Hecho en 2 commits (`2f677c6` tabla + `23a5f4c` extracción de helpers), pusheados a `origin/main`.
```bash
git add app/dashboard/compras-a/ItemsSection.tsx app/dashboard/compras-a/SearchSection.tsx app/dashboard/compras-a/QuickAddForm.tsx
git commit -m "feat(compras-a): tabla de items compacta + alta de item alineada"
git push origin main
```

---

## Tanda 3 — Detalle del ítem: resumen + dispersión + globos por proveedor

Reemplaza la vista expandida (`PriceListView` tabla-por-proveedor) por: **resumen** + **dispersión** + **globos** con contraste OT (sin barras proporcionales) y resalte sage del mejor. **Conservar intacta** toda la lógica de `PriceListView` (grupos por proveedor, orden, `is_min_price`, "+ Formato" inline, editar/eliminar, modal "precio en uso", `PriceMutationContext`).

**Files:**
- Create: `components/ui/charts/PriceDispersion.tsx`
- Create/Modify: `app/dashboard/compras-a/helpers.tsx` (helper de bests por proveedor)
- Modify: `app/dashboard/compras-a/PriceListView.tsx`

- [x] **Paso 1 — Helper de comparables por proveedor.** En `helpers.tsx`, agregar (reusando `comparableArs`/`isBaseUnitVariant` existentes):

```tsx
/** Mejor precio comparable (unidad base, ARS) por proveedor. Para dispersión + resumen.
 *  Sólo entra el que tiene oferta en la unidad base (comparación simple). */
export type ProviderBest = { supplierId: string | null; name: string; brand: string | null; ars: number };
export function providerBests(
  prices: Price[], itemUnitId: string | null, supMap: Record<string, string>,
): ProviderBest[] {
  const byProv = new Map<string, ProviderBest>();
  for (const p of prices) {
    if (!isBaseUnitVariant(p, itemUnitId)) continue;
    const ars = comparableArs(p);
    if (ars == null) continue;
    const key = p.supplier_id ?? '__none__';
    const cur = byProv.get(key);
    if (!cur || ars < cur.ars) {
      byProv.set(key, { supplierId: p.supplier_id, name: p.supplier_id ? (supMap[p.supplier_id] ?? '—') : 'Sin prov.', brand: p.brand ?? null, ars });
    }
  }
  return Array.from(byProv.values()).sort((a, b) => a.ars - b.ars);
}
```

- [x] **Paso 2 — Componente de dispersión.** Crear `components/ui/charts/PriceDispersion.tsx` (tokenizado, 3 temas), portando `.disp` del mockup: eje con gradiente accent→neg, un punto por proveedor (`left` proporcional a su precio comparable), punto mínimo agrandado (`bg-accent`), máximo `bg-neg`-tint, **tooltip en hover = proveedor · marca · precio**, ticks min/max, meta "N ofertas comparables · amplitud $X · Y% dispersión". Props:

```tsx
export function PriceDispersion({ points }: { points: { name: string; brand: string | null; ars: number }[] }) { /* … */ }
```
Si `points.length < 2`, no renderiza (igual que el mockup).

- [x] **Paso 3 — Reshape de `PriceListView` a globos + dispersión.** Sin tocar la lógica (grupos `groups`, sort, `is_min_price`, `addFormatFor`, `editingId`, `confirmDelete`/`inUseModal`, `mutatePrices`):
  - Arriba: **resumen** (N proveedores · mejor `money` · ahorro % vs más caro) usando `providerBests`. Conteos en `text-fg`.
  - Debajo: `<PriceDispersion points={providerBests(prices, itemUnitId, supMap)} />`.
  - Cada grupo de proveedor pasa de tabla a **globo**: contenedor `rounded-card border border-line bg-surface` (sobre el detalle `bg-inset`); header `bg-surface-2 border-b border-line` con nombre, "N formatos", ★ + "mejor precio" si el grupo tiene el `is_min_price`, precio del grupo a la derecha y **"+ Formato"** (`bg-accent-soft border-cta-border text-accent-ink`, ícono `Plus`). Filas de formato en una tabla interna densa (`.ftab`): Formato · Marca · Mon. · P. informado · Desc. · P. neto · ≈/u base · Fecha · acciones (editar/eliminar). **Sin barras proporcionales.**
  - **Resalte del mejor**: la fila/grupo ganador usa `bg-win-soft` (Tanda 0) y el globo `border-win`. El ★ marca el ganador.
  - **Pack** en util violeta Manual-OT-token (mapa), no `text-violet-700` crudo.
  - Mantener inline: "+ Formato" (`PriceAddForm` con `lockedSupplierId`), edición (`PriceEditForm`), eliminación (modal), y el footer "Agregar proveedor" (`PriceAddForm`) en tinte sutil de acento.
  - Los `PriceAddForm`/`PriceEditForm` se reusan; sólo ajustar el contenedor que los envuelve a `bg-inset`/tokens (no la lógica del form).

- [x] **Paso 4 — Validar.** `lint` + `tsc` + `build`. Render 3 temas: globos más claros que el fondo + hairline; dispersión con hover proveedor·marca·precio; mejor en sage + ★. Smoke completo de la lógica conservada: abrir detalle, "+ Formato", editar precio, eliminar (incl. modal "precio en uso"), y que el reflejo optimista (`PriceMutationContext`) siga al instante sin `router.refresh`.

- [x] **Paso 5 — Commit + push.** Hecho en 3 commits (`2cb1053` reshape + `8eb32b3` fix footer + `b5b3008` pulido), pusheados. Nota: el reshape también tocó `ItemsSection.tsx`/`SearchSection.tsx` (1-2 líneas: props `itemId`/`itemUnitId`).
```bash
git add components/ui/charts/PriceDispersion.tsx app/dashboard/compras-a/helpers.tsx app/dashboard/compras-a/PriceListView.tsx
git commit -m "feat(compras-a): detalle con resumen + dispersion + globos por proveedor"
git push origin main
```

---

## Tanda 4 — Gadget derecho "Ayuda rápida" + foco completo

Agrega la columna gadget (colapsable) con **Dólar** (número grande, entregable ya) + **Historial de precio del ítem** (componente contra contrato de datos; serie real en Tanda 5) + **Alta rápida de proveedor** (campos existentes). Cablea el foco para ocultar también el gadget.

**Files:**
- Create: `app/dashboard/compras-a/HelpGadget.tsx`
- Create: `components/ui/charts/MiniSparkline.tsx`
- Create: `components/ui/charts/PriceHistoryChart.tsx`
- Modify: `app/dashboard/compras-a/PurchasesClient.tsx` (montar gadget + estado de colapso/foco; pasar `usdRateInfo`, ítem abierto, `createSupplier`)

- [x] **Paso 1 — Sparkline reutilizable.** Crear `components/ui/charts/MiniSparkline.tsx`: SVG `viewBox="0 0 100 32" preserveAspectRatio="none"`, polilínea `stroke="var(--accent)"` `vector-effect="non-scaling-stroke"` + área `fill` accent al ~12% (mapa del mockup `spark()`). Prop: `points: number[]`. Si `points.length < 2`, no renderiza la curva (deja sólo el número del caller).

- [x] **Paso 2 — Gráfico de historial.** Crear `components/ui/charts/PriceHistoryChart.tsx` portando `.hist` del mockup. Contrato de datos:

```tsx
export type PricePoint = { ars: number; provider: string; date: string };
export function PriceHistoryChart({ series }: { series: PricePoint[] }) { /* curva + puntos hover (precio·proveedor·fecha) + mín/máx + %var */ }
```
Si `series.length < 2`, render del placeholder "Abrí un ítem con precios cargados para ver su historial". (La obtención real de `series` es Tanda 5; acá el componente queda listo.)

- [x] **Paso 3 — Gadget.** Crear `app/dashboard/compras-a/HelpGadget.tsx` con 3 cards (`rounded-card border border-line bg-surface-2 p-3`, título `text-[10.5px] uppercase tracking-label text-muted`):
  - **Dólar oficial**: número grande (`usdRateInfo.rate`, `text-fg`, tabular) + `<MiniSparkline points={…} />` (si hay histórico; si no, sólo el número) + fuente/fecha (`usdRateInfo.source`). Props: `usdRateInfo`.
  - **Historial de precio (menor)**: `<PriceHistoryChart series={openItemHistory} />` del ítem abierto; placeholder si no hay ítem abierto o sin serie.
  - **Alta rápida de proveedor**: form con campos **existentes** (`name` requerido + `contact`), `onSubmit` → `createSupplier(formData)` (acción existente), Optimistic/`reset` como en `SuppliersSection`. Mostrar "N activos · Ver todos". **No** agregar CUIT/email/teléfono separados (requiere migración — fuera de alcance; dejar comentario `// TODO futuro: campos extra de proveedor requieren migración (spec §4.C)`).

- [x] **Paso 4 — Montar gadget + foco.** En `PurchasesClient`, agregar `const [gadgetOpen, setGadgetOpen] = useState(true)`. Layout final (24"): `rail(global) · árbol · main · gadget(~312px)`. El gadget es colapsable (botón en su header + pestaña para reabrir). **Foco** (de Tanda 1) ahora oculta árbol **y** gadget, dejando topbar + tabla; al salir, reabre ambos (patrón OT `RevisionWorkspace`). Pasar al gadget: `usdRateInfo` (ya viene a la página), el ítem actualmente abierto (de `priceViewId` + lookup), y la lista de proveedores para el contador.

- [x] **Paso 5 — Validar.** `lint` + `tsc` + `build`. Render 3 temas: gadget con Dólar (número grande + sparkline si hay datos), historial del ítem abierto (o placeholder), alta de proveedor; colapsar gadget/árbol y Foco andan; alta de proveedor crea y refleja. Verificar 24" (≈1920): sin "desierto" a la derecha.

- [x] **Paso 6 — Commit + push.** Hecho (`ae07dcf` + pulido a11y `33293bd`), pusheado.
```bash
git add app/dashboard/compras-a/HelpGadget.tsx components/ui/charts/MiniSparkline.tsx components/ui/charts/PriceHistoryChart.tsx app/dashboard/compras-a/PurchasesClient.tsx
git commit -m "feat(compras-a): gadget de ayuda rapida (dolar/historial/alta proveedor) + foco completo"
git push origin main
```

---

## Tanda 5 — Funciones nuevas de datos (decididas)

> **Bloque funcional (no puro re-skin).** Incluye una **migración aditiva** (5b) → seguir el flujo de migraciones (CLAUDE.md §11.1, `scripts/db/apply_migration.py`); dev/E2E corren contra **Supabase local** (aplicar ahí primero). No tocar la lógica de resolución de `source`/madurez. Reusar lógica compartida (§7). Respetar invariantes §11 (sin loops RPC, sin re-fetch por reloj).

### 5a — Dólar oficial vía BCRA (+ fallback)

**Files:**
- Modify: `lib/usd-rate.ts`
- Reference: el call-site actual que usa `dolarapi.com/v1/dolares/oficial` (mantener como fallback)

- [ ] **Paso 1 — Verificar la API del BCRA.** "Estadísticas Cambiarias" del BCRA es oficial y gratuita (sin API key). Probar el endpoint real antes de codear (puede tener particularidad de TLS/cadena de certificados):
```bash
curl -s "https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones/USD" | head -c 800
```
Si responde JSON con la cotización oficial → usar BCRA. Si la cadena TLS falla en Node y no se resuelve limpio, **documentarlo** y quedarse con una alternativa gratuita bien reputada (la actual `dolarapi` funciona) — no romper el feature.

- [ ] **Paso 2 — Implementar con fallback.** En `lib/usd-rate.ts`, `fetchOfficialUsdRate()` intenta **BCRA primero** y cae a `dolarapi` si BCRA falla/timeout. Conservar el contrato `UsdRateInfo` (campos `available`, `rate`, `source`, etc.) y el `revalidate` (~3600s). `source` refleja la fuente real ("BCRA" / "dolarapi"). No cambiar los consumidores.

- [ ] **Paso 3 — Serie histórica para el sparkline.** Agregar `fetchUsdRateHistory(days = 30): Promise<number[]>` desde el endpoint con rango de fechas del BCRA (`?fechadesde=&fechahasta=`); fallback: si no hay histórico disponible, devolver `[]` (el `MiniSparkline` no dibuja la curva y la card del Dólar muestra sólo el número — sin inventar datos). Alimentar el gadget (Tanda 4) con estos puntos.

- [ ] **Paso 4 — Validar + commit + push.** Verificar que el número del Dólar sale del BCRA (o fallback documentado) y, si hay histórico, el sparkline dibuja la tendencia. `lint`/`tsc`/`build`.
```bash
git add lib/usd-rate.ts app/dashboard/compras-a
git commit -m "feat(compras-a): cotizacion del dolar via BCRA con fallback + serie para sparkline"
git push origin main
```

### 5b — Historial de precio (menor) semanal del ítem

Modelo acordado: **un punto por semana**. La semana en curso es **viva** (su punto = el mejor precio comparable actual, calculado del estado local → se ve al instante al cargar). Al pasar la semana, el punto queda **congelado** (persistido). Las semanas pasadas se leen de una tabla; la semana en curso se computa en el cliente.

**Files:**
- Create: `supabase/migrations/0NN_item_price_min_weekly.sql` (migración aditiva)
- Create: `lib/priceCompare.ts` (helpers puros compartidos)
- Create: `lib/priceHistory.ts` (upsert semanal + lectura de serie)
- Modify: `app/dashboard/compras-a/helpers.tsx` (re-exportar desde `lib/priceCompare`)
- Modify: `app/dashboard/compras-a/actions.ts` (`addSupplierPrice`/`updatePrice`/`deletePrice` → upsert semanal; nueva action `getItemPriceHistory`)
- Modify: `app/dashboard/compras-a/HelpGadget.tsx` / `PurchasesClient.tsx` (cablear serie del ítem abierto)

- [ ] **Paso 1 — Migración (tabla de muestreo semanal).** Verificar los nombres reales de tablas/política RLS del proyecto (`organizations`, `catalog_items`, `suppliers`, helper `is_org_member`) y crear la migración aditiva/reversible:
```sql
-- item_price_min_weekly: muestreo semanal del menor precio comparable (unidad base, ARS) por ítem.
create table if not exists public.item_price_min_weekly (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references public.organizations(id) on delete cascade,
  catalog_item_id uuid not null references public.catalog_items(id) on delete cascade,
  week_start date not null,                       -- lunes de la semana
  best_net_ars numeric not null,
  supplier_id uuid references public.suppliers(id) on delete set null,
  supplier_name text,
  updated_at timestamptz not null default now(),
  unique (organization_id, catalog_item_id, week_start)
);
alter table public.item_price_min_weekly enable row level security;
create policy item_price_min_weekly_rw on public.item_price_min_weekly
  for all using (is_org_member(organization_id)) with check (is_org_member(organization_id));
create index item_price_min_weekly_lookup on public.item_price_min_weekly (organization_id, catalog_item_id, week_start desc);
-- Reversión: drop table public.item_price_min_weekly;
```
Aplicar con `scripts/db/apply_migration.py` contra **local** primero (§11.1).

- [ ] **Paso 2 — Helpers puros compartidos.** Crear `lib/priceCompare.ts` con las funciones puras (sin React) — mover desde `compras-a/helpers.tsx` `comparableArs` e `isBaseUnitVariant`, y agregar:
```ts
export type ComparablePrice = { net_price: number | null; currency: string; usd_rate: number | null; pack_quantity: number | null; pack_unit_id: string | null; pack_size_label: string | null };
export function comparableArs(p: ComparablePrice): number | null { /* mover tal cual desde helpers.tsx */ }
export function isBaseUnitVariant(p: ComparablePrice, itemUnitId: string | null): boolean { /* mover tal cual */ }
/** Mejor precio comparable por unidad base (ARS) del ítem; null si no hay comparable. */
export function bestComparableArs(prices: ComparablePrice[], itemUnitId: string | null): number | null {
  let best: number | null = null;
  for (const p of prices) {
    if (!isBaseUnitVariant(p, itemUnitId)) continue;
    const ars = comparableArs(p); if (ars == null) continue;
    const perBase = p.pack_quantity && p.pack_quantity > 1 ? ars / p.pack_quantity : ars;
    if (best == null || perBase < best) best = perBase;
  }
  return best;
}
```
`compras-a/helpers.tsx` re-exporta `comparableArs`/`isBaseUnitVariant` desde `lib/priceCompare` (no romper imports existentes, §7).

- [ ] **Paso 3 — Upsert semanal + lectura de serie.** Crear `lib/priceHistory.ts`:
```ts
import 'server-only';
// lunes (ISO) de una fecha, en YYYY-MM-DD
export function weekStartOf(d: Date): string { const x = new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth(), d.getUTCDate())); const dow = (x.getUTCDay() + 6) % 7; x.setUTCDate(x.getUTCDate() - dow); return x.toISOString().slice(0, 10); }
// Upsert del punto de la SEMANA EN CURSO con el mejor comparable actual del ítem + su proveedor.
export async function recordWeeklyMin(supabase, orgId, catalogItemId): Promise<void> { /* leer prices activos del ítem + catalog_items.unit_id, calcular bestComparableArs + proveedor del ganador, upsert (org, item, weekStartOf(hoy)) con best_net_ars/supplier_id/supplier_name/updated_at=now() */ }
// Serie de semanas PASADAS (congeladas): week_start < lunes de hoy, últimas N.
export async function getWeeklyHistory(supabase, orgId, catalogItemId, weeks = 10): Promise<{ ars: number; provider: string; date: string }[]> { /* select ... order week_start asc; map a PricePoint */ }
```
En `compras-a/actions.ts`, tras una mutación que cambia el mejor del ítem (`addSupplierPrice`, edición y borrado de precio), llamar `recordWeeklyMin(supabase, orgId, catalog_item_id)` (no bloquear el reflejo optimista; es persistencia). Agregar la server action `getItemPriceHistory(catalogItemId)` → `getWeeklyHistory(...)`.

- [ ] **Paso 4 — Cablear el gadget.** Cuando se abre un ítem (`priceViewId`), invocar `getItemPriceHistory(itemId)` → semanas pasadas. La **semana en curso** se computa en el cliente con `bestComparableArs(localPricesDelItem, unitId)` (estado local que ya actualiza `PriceMutationContext` → **se ve al instante**). `series = [pasadas, puntoSemanaEnCurso]` → `PriceHistoryChart`. Si no hay datos suficientes, placeholder (ya soportado en Tanda 4).

- [ ] **Paso 5 — Validar + commit + push.** Cargar un precio menor y verificar que el punto de la semana en curso se mueve al instante; las semanas pasadas se ven congeladas. `lint`/`tsc`/`build`.
```bash
git add supabase/migrations lib/priceCompare.ts lib/priceHistory.ts app/dashboard/compras-a
git commit -m "feat(compras-a): historial de precio semanal del item (semana viva + congelado al cierre)"
git push origin main
```

### 5c — Advertencia anti-error en la carga de precio

Guarda de UX (modal in-app, NO `window.confirm` — CLAUDE.md). No cambia la resolución de precios: sólo intercepta el submit cuando el valor es groseramente atípico y pide confirmación.

**Files:**
- Create: `lib/priceGuards.ts`
- Modify: `app/dashboard/compras-a/PriceAddForm.tsx` (y `PriceEditForm.tsx`)

- [ ] **Paso 1 — Umbrales.** Crear `lib/priceGuards.ts`:
```ts
export const PRICE_DROP_WARN_RATIO = 0.7;  // avisar si el nuevo es ≥70% MENOR que el mejor actual (típico: faltó un cero)
export const PRICE_RISE_WARN_FACTOR = 4;   // avisar si el nuevo es ≥4× el mejor actual
export function priceLoadWarning(newPerBaseArs: number, currentBestArs: number | null): { kind: 'drop' | 'rise'; pct: number } | null {
  if (currentBestArs == null || currentBestArs <= 0 || newPerBaseArs <= 0) return null;
  if (newPerBaseArs <= currentBestArs * (1 - PRICE_DROP_WARN_RATIO)) return { kind: 'drop', pct: Math.round((1 - newPerBaseArs / currentBestArs) * 100) };
  if (newPerBaseArs >= currentBestArs * PRICE_RISE_WARN_FACTOR) return { kind: 'rise', pct: Math.round((newPerBaseArs / currentBestArs - 1) * 100) };
  return null;
}
```

- [ ] **Paso 2 — Pasar el mejor actual al form.** El caller (globos / Tanda 3) ya tiene los precios del ítem: pasar `currentBestArs={bestComparableArs(itemPrices, itemUnitId)}` como prop a `PriceAddForm`/`PriceEditForm`.

- [ ] **Paso 3 — Interceptar el submit.** En `onSubmit`, antes de `addSupplierPrice`, calcular el **neto por unidad base en ARS** del valor tipeado (mismas reglas: neto = informado − desc; ÷ pack si aplica; × usd_rate si USD) y llamar `priceLoadWarning(newPerBaseArs, currentBestArs)`. Si devuelve algo y el usuario aún no confirmó, abrir un **`Modal`** (`components/ui/Modal`): *"El menor precio actual es {$X}. Estás cargando {$Y} ({Z}% {menor/mayor}). ¿Es correcto?"* con botones **"Revisar"** (cierra, no guarda) y **"Sí, es correcto"** (set flag `confirmed=true` y reenvía). Si no hay warning, guarda normal. Resetear `confirmed` al cambiar el valor.

- [ ] **Paso 4 — Validar + commit + push.** Caso de prueba: mejor actual $15.000, tipear $1.400 → sale la advertencia; "Revisar" no guarda; "Sí, es correcto" guarda; $13.000 (normal) no molesta. `lint`/`tsc`/`build`.
```bash
git add lib/priceGuards.ts app/dashboard/compras-a/PriceAddForm.tsx app/dashboard/compras-a/PriceEditForm.tsx
git commit -m "feat(compras-a): advertencia anti-error al cargar un precio groseramente atipico"
git push origin main
```

---

## Tanda 6 — Cierre: registro normativo + CURRENT_STATE + validación final

**Files:**
- Modify: `docs/DESIGN_SYSTEM.md`, `docs/MASTER_PLAN.md`
- Modify: `docs/CURRENT_STATE.md`

- [ ] **Paso 1 — Registrar patrones unificados** en `DESIGN_SYSTEM.md` (para que Catálogo/Compras B/Gerencia los hereden): selección de árbol cascada (guioncito navglow), contraste de buscador (`bg-inset`+`border-line-2`+`focus:border-accent`), contraste de globos (`bg-surface` sobre `bg-inset` + hairline), y el **resalte del mejor = verde sage** (`bg-win-soft`/`border-win`). Nota en `MASTER_PLAN §5` de que un mismo estado/realce usa la misma señal visual en toda la app.

- [ ] **Paso 2 — Actualizar `CURRENT_STATE.md`**: Compras A · Carga de precios rediseñada (cascada + topbar tokenizado + detalle con dispersión/globos + gadget + foco), resalte sage propagado a OT, y el estado de las funciones nuevas (entregado / diferido) de la Tanda 5.

- [ ] **Paso 3 — Validación final** del bloque: `npm run lint` + `npx tsc --noEmit` + `npm run build` limpios (dev apagado). Render de los flujos de Compras A en los 3 temas. **E2E sólo si el usuario lo pide** (§18).

- [ ] **Paso 4 — Commit + push.**
```bash
git add docs/DESIGN_SYSTEM.md docs/MASTER_PLAN.md docs/CURRENT_STATE.md
git commit -m "docs(compras-a): registro normativo del rediseno + CURRENT_STATE al dia"
git push origin main
```

---

## Self-review (cobertura del spec)

- **Cascada categoría→familia + selección OT + cobertura barra fina** → Tanda 1. ✓
- **Topbar tokenizado (sin blue/indigo crudos) + buscador contraste OT + Compuestos/Proveedores + Solicitudes fuera** → Tanda 1. ✓
- **Tabla compacta sin Rango de mercado + estados canónicos + "Nuevo ítem" alineado + CTA canónico** → Tanda 2. ✓
- **Detalle: resumen + dispersión (hover prov·marca·precio, comparación simple) + globos OT sin barras proporcionales + pack en token** → Tanda 3. ✓
- **Resalte del mejor = verde sage + propagación a OT** → Tanda 0 (token) + Tanda 3 (aplicación) + Tanda 6 (registro). ✓
- **Gadget derecho (Dólar / Historial / Alta proveedor) + foco + columnas colapsables** → Tanda 4 (+ Tanda 1 foco/árbol). ✓
- **Funciones nuevas de datos (decididas):** Dólar BCRA + fallback → Tanda 5a · Historial semanal (semana viva + congelado al cierre, tabla `item_price_min_weekly`) → Tanda 5b · Advertencia anti-error de carga (≥70% menor / ≥4× mayor, modal in-app) → Tanda 5c. ✓
- **Alta proveedor campos extra (CUIT/email/tel)** → declarado fuera de alcance (migración §11), comentado en Tanda 4. ✓
- **Invariantes (Optimistic sin router.refresh, estados desde lib/priceMaturity, comparación simple, tokens 3 temas, anti-bug theming)** → reglas en pre-flight + validación por tanda. ✓
- **Cierre §18 (commit + push + CURRENT_STATE)** → cada tanda pushea; Tanda 6 actualiza CURRENT_STATE. ✓

Gaps: ninguno. La Tanda 5 quedó decidida (BCRA + fallback, historial semanal con tabla aditiva, advertencia anti-error). Única dependencia externa real: que el endpoint del BCRA responda limpio en Node (Paso 5a.1 lo verifica; hay fallback documentado si no).

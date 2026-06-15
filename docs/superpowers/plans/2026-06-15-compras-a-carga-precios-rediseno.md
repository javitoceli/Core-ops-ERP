# Compras A · Carga de precios — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) o superpowers:executing-plans para ejecutar este plan tanda por tanda. Los pasos usan checkbox (`- [ ]`).
>
> **Adaptación al proyecto (CLAUDE.md):** NO rige TDD estricto (§0). Trunk-based directo sobre `main`, **sin ramas ni worktrees** (§18). El ciclo de cada tanda es: implementar → `npm run lint` + `npx tsc --noEmit` + `npm run build` (con dev apagado, §16) → chequeo visual en **3 temas** (oscuro/grey/claro) → commit (sin atribución IA, §14) → **push a origin** → al cerrar el bloque, actualizar `docs/CURRENT_STATE.md`.

**Goal:** Rediseñar la pantalla Compras A → Carga de precios (`app/dashboard/compras-a/`) para unificar su idioma visual con OT, conservando lógica de precios/estados/Optimistic, y construir las piezas nuevas (dispersión, gadget derecho, modo foco + columnas colapsables).

**Architecture:** Re-skin + reorg de `PurchasesClient` (2 columnas → cascada única + main + gadget colapsable + foco), reshape de `PriceListView` a globos OT + dispersión, gadget de ayuda rápida (Dólar / Historial del ítem / Alta proveedor). Tokens por rol en 3 temas; sin colores crudos; Optimistic y server actions intactos. Las **funciones nuevas de datos** (serie de historial de precio, histórico de dólar, campos extra de proveedor) se separan y se entregan contra un contrato de datos o se difieren.

**Tech Stack:** Next.js 15 (App Router) · React 19 · TypeScript strict · Tailwind con capa de tokens (`bg-surface`, `text-fg`, `text-accent`, `border-line`…) · Lucide · Supabase (sólo lectura/actions existentes; **sin** cambios de schema en este plan).

**Fuente visual exacta:** `docs/superpowers/mockups/compras-a-carga-precios-v2.html` (tokens reales, 3 temas). El spec rector es `docs/superpowers/specs/2026-06-15-compras-a-carga-precios-rediseno-design.md`.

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

- [ ] **Paso 1 — Tabla compacta.** En `ItemsSection` (y replicar en `SearchSection`), aplicar `table-layout: fixed` con `<colgroup>` de anchos controlados (mockup: `.c-de auto`, `.c-un 46`, `.c-ti 84`, `.c-es 118`, `.c-ma 120`, `.c-pr 118`, `.c-np 54`, `.c-fe 108`). Celdas con `truncate` (overflow/ellipsis) y `title` en Designación/Marca. Columnas: Designación · Un. · Tipo · Estado · Marca · Mejor precio (right) · Prov. (right) · Actualizado. **Sin** columna Rango de mercado. Mantener el badge de estado actual (`Badge` / `TONE_BADGE_CLASS`) y `pickBestForRow`/`MoneyDual` sin cambios. CTA "Nuevo ítem" = `<Button variant="primary">` (canónico).

- [ ] **Paso 2 — Caret de fila.** La fila abre el detalle (Tanda 3). Mantener el toggle existente (`toggleView`); agregar el caret `ChevronRight` al inicio de Designación que rota 90° + `text-accent-ink` cuando la fila está abierta (clase del mockup `.desig .cv`).

- [ ] **Paso 3 — Fix "Nuevo ítem".** En `QuickAddForm`, alinear las columnas Designación (flex-1) · Unidad (ancho fijo) · Tipo de costo (ancho fijo, **no debe colapsar**) · acciones, con cabecera de columnas alineada a los inputs (mismos anchos). Inputs tokenizados (`IN`/`SEL` de `lib/ui-classes`). Verificar que "Tipo de costo" siempre se ve y no se desproporciona.

- [ ] **Paso 4 — Validar.** `lint` + `tsc` + `build`. Render 3 temas: tabla compacta sin "desierto" a la derecha (recordar: el gadget de Tanda 4 ocupa la derecha); "Nuevo ítem" con las 3 columnas parejas. Smoke: alta de ítem optimista sigue andando (aparece al instante vía `onItemCreated`).

- [ ] **Paso 5 — Commit + push.**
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

- [ ] **Paso 1 — Helper de comparables por proveedor.** En `helpers.tsx`, agregar (reusando `comparableArs`/`isBaseUnitVariant` existentes):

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

- [ ] **Paso 2 — Componente de dispersión.** Crear `components/ui/charts/PriceDispersion.tsx` (tokenizado, 3 temas), portando `.disp` del mockup: eje con gradiente accent→neg, un punto por proveedor (`left` proporcional a su precio comparable), punto mínimo agrandado (`bg-accent`), máximo `bg-neg`-tint, **tooltip en hover = proveedor · marca · precio**, ticks min/max, meta "N ofertas comparables · amplitud $X · Y% dispersión". Props:

```tsx
export function PriceDispersion({ points }: { points: { name: string; brand: string | null; ars: number }[] }) { /* … */ }
```
Si `points.length < 2`, no renderiza (igual que el mockup).

- [ ] **Paso 3 — Reshape de `PriceListView` a globos + dispersión.** Sin tocar la lógica (grupos `groups`, sort, `is_min_price`, `addFormatFor`, `editingId`, `confirmDelete`/`inUseModal`, `mutatePrices`):
  - Arriba: **resumen** (N proveedores · mejor `money` · ahorro % vs más caro) usando `providerBests`. Conteos en `text-fg`.
  - Debajo: `<PriceDispersion points={providerBests(prices, itemUnitId, supMap)} />`.
  - Cada grupo de proveedor pasa de tabla a **globo**: contenedor `rounded-card border border-line bg-surface` (sobre el detalle `bg-inset`); header `bg-surface-2 border-b border-line` con nombre, "N formatos", ★ + "mejor precio" si el grupo tiene el `is_min_price`, precio del grupo a la derecha y **"+ Formato"** (`bg-accent-soft border-cta-border text-accent-ink`, ícono `Plus`). Filas de formato en una tabla interna densa (`.ftab`): Formato · Marca · Mon. · P. informado · Desc. · P. neto · ≈/u base · Fecha · acciones (editar/eliminar). **Sin barras proporcionales.**
  - **Resalte del mejor**: la fila/grupo ganador usa `bg-win-soft` (Tanda 0) y el globo `border-win`. El ★ marca el ganador.
  - **Pack** en util violeta Manual-OT-token (mapa), no `text-violet-700` crudo.
  - Mantener inline: "+ Formato" (`PriceAddForm` con `lockedSupplierId`), edición (`PriceEditForm`), eliminación (modal), y el footer "Agregar proveedor" (`PriceAddForm`) en tinte sutil de acento.
  - Los `PriceAddForm`/`PriceEditForm` se reusan; sólo ajustar el contenedor que los envuelve a `bg-inset`/tokens (no la lógica del form).

- [ ] **Paso 4 — Validar.** `lint` + `tsc` + `build`. Render 3 temas: globos más claros que el fondo + hairline; dispersión con hover proveedor·marca·precio; mejor en sage + ★. Smoke completo de la lógica conservada: abrir detalle, "+ Formato", editar precio, eliminar (incl. modal "precio en uso"), y que el reflejo optimista (`PriceMutationContext`) siga al instante sin `router.refresh`.

- [ ] **Paso 5 — Commit + push.**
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

- [ ] **Paso 1 — Sparkline reutilizable.** Crear `components/ui/charts/MiniSparkline.tsx`: SVG `viewBox="0 0 100 32" preserveAspectRatio="none"`, polilínea `stroke="var(--accent)"` `vector-effect="non-scaling-stroke"` + área `fill` accent al ~12% (mapa del mockup `spark()`). Prop: `points: number[]`. Si `points.length < 2`, no renderiza la curva (deja sólo el número del caller).

- [ ] **Paso 2 — Gráfico de historial.** Crear `components/ui/charts/PriceHistoryChart.tsx` portando `.hist` del mockup. Contrato de datos:

```tsx
export type PricePoint = { ars: number; provider: string; date: string };
export function PriceHistoryChart({ series }: { series: PricePoint[] }) { /* curva + puntos hover (precio·proveedor·fecha) + mín/máx + %var */ }
```
Si `series.length < 2`, render del placeholder "Abrí un ítem con precios cargados para ver su historial". (La obtención real de `series` es Tanda 5; acá el componente queda listo.)

- [ ] **Paso 3 — Gadget.** Crear `app/dashboard/compras-a/HelpGadget.tsx` con 3 cards (`rounded-card border border-line bg-surface-2 p-3`, título `text-[10.5px] uppercase tracking-label text-muted`):
  - **Dólar oficial**: número grande (`usdRateInfo.rate`, `text-fg`, tabular) + `<MiniSparkline points={…} />` (si hay histórico; si no, sólo el número) + fuente/fecha (`usdRateInfo.source`). Props: `usdRateInfo`.
  - **Historial de precio (menor)**: `<PriceHistoryChart series={openItemHistory} />` del ítem abierto; placeholder si no hay ítem abierto o sin serie.
  - **Alta rápida de proveedor**: form con campos **existentes** (`name` requerido + `contact`), `onSubmit` → `createSupplier(formData)` (acción existente), Optimistic/`reset` como en `SuppliersSection`. Mostrar "N activos · Ver todos". **No** agregar CUIT/email/teléfono separados (requiere migración — fuera de alcance; dejar comentario `// TODO futuro: campos extra de proveedor requieren migración (spec §4.C)`).

- [ ] **Paso 4 — Montar gadget + foco.** En `PurchasesClient`, agregar `const [gadgetOpen, setGadgetOpen] = useState(true)`. Layout final (24"): `rail(global) · árbol · main · gadget(~312px)`. El gadget es colapsable (botón en su header + pestaña para reabrir). **Foco** (de Tanda 1) ahora oculta árbol **y** gadget, dejando topbar + tabla; al salir, reabre ambos (patrón OT `RevisionWorkspace`). Pasar al gadget: `usdRateInfo` (ya viene a la página), el ítem actualmente abierto (de `priceViewId` + lookup), y la lista de proveedores para el contador.

- [ ] **Paso 5 — Validar.** `lint` + `tsc` + `build`. Render 3 temas: gadget con Dólar (número grande + sparkline si hay datos), historial del ítem abierto (o placeholder), alta de proveedor; colapsar gadget/árbol y Foco andan; alta de proveedor crea y refleja. Verificar 24" (≈1920): sin "desierto" a la derecha.

- [ ] **Paso 6 — Commit + push.**
```bash
git add app/dashboard/compras-a/HelpGadget.tsx components/ui/charts/MiniSparkline.tsx components/ui/charts/PriceHistoryChart.tsx app/dashboard/compras-a/PurchasesClient.tsx
git commit -m "feat(compras-a): gadget de ayuda rapida (dolar/historial/alta proveedor) + foco completo"
git push origin main
```

---

## Tanda 5 — Funciones nuevas de datos (historial de precio + histórico de dólar) · requiere decisión

> **Bloque de diseño funcional, NO puro re-skin.** Requiere acordar fuente de datos. **No tocar la lógica de precios/estados (§11).** Si la fuente no se puede resolver sin schema/cambios sensibles, **frenar y reportar opciones** en vez de improvisar. Esta tanda puede ejecutarse después (las Tandas 1–4 dejan la pantalla funcionando con el número de dólar y el placeholder de historial).

**Files (tentativo, según decisión):**
- Modify: `app/dashboard/compras-a/page.tsx` (consulta de serie histórica)
- Posible: `lib/usd-rate.ts` (histórico de cotización), `lib/priceHistory.ts` (nuevo helper de serie)

- [ ] **Paso 1 — Historial de precio (serie del menor precio por ítem).** Decidir la fuente: derivar de `supplier_prices` por `price_date` (incluyendo filas históricas/desactivadas si se conservan) agregando el **menor precio comparable por semana**, con el proveedor que lo tenía. Definir:
  - Bucketing semanal y rango (p. ej. últimas 8–12 semanas).
  - **Anti-error de carga** (pedido del usuario): regla para que un valor atípico (p. ej. un "$1" tipeado por error) no entre como punto de referencia (descartar outliers / requerir confirmación / marcar sospechosos). **Esta regla se acuerda antes de implementar.**
  - Construir la serie como `PricePoint[]` (contrato de Tanda 4) y pasarla al gadget para el ítem abierto.
  - Respetar invariantes §11 (1 round-trip, sin loops RPC, sin re-fetch por reloj).

- [ ] **Paso 2 — Histórico de dólar (sparkline).** Decidir fuente del histórico de cotización (endpoint con histórico de `dolarapi` u otra). Si existe, alimentar `MiniSparkline` del gadget; si no, dejar el número grande solo y **documentar** el faltante (no inventar datos).

- [ ] **Paso 3 — Validar + commit + push** (según lo implementado), con evidencia funcional (la curva refleja datos reales; el anti-error descarta el caso de prueba acordado).

> Si esta tanda se difiere, dejar registrado en `CURRENT_STATE.md` que el gadget muestra Dólar (número) + Historial (placeholder/serie parcial) hasta resolver la fuente.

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
- **Funciones nuevas de datos (serie historial + anti-error, histórico dólar)** → Tanda 5 (flagged, requiere decisión). ✓
- **Alta proveedor campos extra (CUIT/email/tel)** → declarado fuera de alcance (migración §11), comentado en Tanda 4. ✓
- **Invariantes (Optimistic sin router.refresh, estados desde lib/priceMaturity, comparación simple, tokens 3 temas, anti-bug theming)** → reglas en pre-flight + validación por tanda. ✓
- **Cierre §18 (commit + push + CURRENT_STATE)** → cada tanda pushea; Tanda 6 actualiza CURRENT_STATE. ✓

Gaps: ninguno bloqueante. La única dependencia externa es la **fuente de datos** de la Tanda 5 (historial/dólar), explícitamente marcada como decisión previa a implementar.

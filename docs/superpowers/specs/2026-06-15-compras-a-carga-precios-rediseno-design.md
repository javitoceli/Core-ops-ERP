# Spec — Rediseño Compras A · Carga de precios (unificación con OT)

> **Estado:** aprobado para planificación · **Fecha:** 2026-06-15 · **Flujo:** trunk-based directo sobre `main` (CLAUDE.md §18)
>
> Tercera tarea de rediseño visual área por área (después de Oficina Técnica). Rediseña
> la pantalla **Compras A → Carga de precios** (`app/dashboard/compras-a/`) para unificar
> su idioma visual con OT. La capa de tokens (3 temas) ya está en `main`.
>
> **Artefacto visual acordado:** `docs/superpowers/mockups/compras-a-carga-precios-v2.html`
> (tokens reales, 3 temas, decisiones cerradas). Es la referencia de "cómo se ve".

## 0. Documentos rectores

- `docs/MASTER_PLAN.md` — Optimistic UI (§6), catálogo canónico de estados / regla de 3
  estados del compuesto (§5), lógica compartida (§7), identidad viva / snapshots (§2, §8),
  invariantes de performance (§11), capa de tokens (§9).
- `docs/DESIGN_SYSTEM.md` — tokens por rol (§2), proporción 70/22/8 (§1), app shell
  rail/topbar/foco (§7), catálogo de gráficos (§8), iconografía Lucide (§6), anti-bug de
  theming (§5).
- `CLAUDE.md` — Optimistic UI obligatorio (§3.1), no colores crudos, alcance acotado (§7),
  trabajo sensible (§11), causa raíz vs parche (§12), flujo trunk-based (§18).
- Specs OT (referencia de criterio de unificación):
  `docs/superpowers/specs/2026-06-07-ot-computo-rediseno-design.md` y `…2026-06-08-…`.

Regla dura transversal: **consumir tokens por rol mediante utilidades semánticas, nunca
colores crudos de la paleta Tailwind**.

## 1. Objetivo

Llevar la pantalla de **Carga de precios** al idioma visual de OT, dejándola funcionalmente
completa, **sin tocar la lógica de precios/estados/optimistic existente**, y construyendo
las piezas nuevas acordadas (dispersión, gadget de ayuda rápida, modo foco + columnas
colapsables). El acento es firma, no relleno (70/22/8).

## 2. Punto de partida (qué existe hoy)

Pantalla actual: `app/dashboard/compras-a/page.tsx` → `PurchasesClient.tsx`, layout de **3
columnas** (`Categorías w-40` | `Familias w-48` | workspace con topbar + contenido).

- **Estados** ya son los canónicos vía `lib/priceMaturity` (`STATUS_TO_MATURITY`, `Badge`).
- **Comparación simple** ya implementada: `pickBestForRow`/`isBaseUnitVariant` (sólo compite
  la unidad base; los packs no se mezclan). El "modo avanzado" (conversión pack→base) queda
  **fuera**.
- **Globos por proveedor ya existen** en `PriceListView.tsx` (precios agrupados por proveedor,
  ★ `is_min_price`, "+ Formato" por grupo), pero como **tablas con colores crudos**
  (`text-violet-700` para pack, etc.) y sin dispersión.
- **Optimistic UI** vía `PriceMutationContext` (add/update/remove local, sin `router.refresh`
  global) + `items` local. Patrón a conservar tal cual.
- **Sin** gráfico de dispersión, **sin** gadget derecho, **sin** modo foco.
- **Colores crudos a corregir** en el topbar: `bg-blue-600` (Compuestos), `bg-indigo-600` /
  `indigo-50/300/700` (Solicitudes). Violan el Design System.
- **Alta de proveedor**: `createSupplier(formData)` inserta sólo `name` + `contact` en
  `suppliers` (no hay columnas CUIT/email/teléfono separadas).
- **NO existe** historial de precios como tabla; `supplier_prices` tiene `price_date` +
  `active`. Una serie temporal del menor precio es **función nueva** (ver §4.C).

Nav actual (`lib/nav/config.ts`): Compras A tiene un solo ítem ("Inicio" → `/dashboard/compras-a`)
y Catálogo es un área aparte. La reestructuración de nav (Compras A = Catálogo + Carga de
precios + Solicitudes) es **estrategia decidida pero su construcción NO es parte de esta tanda**
(ver §6).

## 3. Diseño aprobado (decisiones cerradas)

Todas verificadas contra el mockup v2 en los 3 temas.

### 3.1 Árbol cascada único (criterio OT)
- Una sola columna en cascada **categoría → familia** (reemplaza las dos columnas actuales).
- **Categoría activa/abierta**: nombre en verde (`text-accent-ink`) + chevron abierto.
- **Familia seleccionada**: **guioncito navglow** (barra 2.5px `bg-accent` `animate-navglow`) +
  recuadro tenue (`bg-raise`) + texto `text-accent-ink`. Guía hairline `border-line` a la
  izquierda de las familias. (Espejo de `StructureColumn.tsx` de OT.)
- **Cobertura por familia = barra fina** de 2px bajo el nombre, lo más minimalista posible.
  3 niveles de color: alta (`--accent`) · parcial (`--warn`) · sin precios (track). Señal de
  un vistazo del estado de carga de la familia.
- Buscador de familia en el header del árbol.

### 3.2 Topbar
- Breadcrumb (familia · categoría) + **buscador** con contraste OT (`bg-inset` +
  `border-line-2` + `focus:border-accent`) + **Compuestos** (toggle) + **Proveedores**
  (acceso rápido, ver §3.5) + **Foco**. Todo tokenizado (se eliminan `bg-blue-600`/`bg-indigo-600`).
- **Solicitudes ya NO está en el topbar** (se va a su nav — §6).

### 3.3 Tabla de ítems (cerrada)
- **Compacta**, `table-layout: fixed`, anchos controlados: la Designación se queda con el
  sobrante; el resto no se estira. Dimensionada para **24" (≈1920)** con el gadget abierto.
- Columnas: Designación · Un. · Tipo · Estado · Marca · Mejor precio · Prov. · Actualizado.
  **Sin** columna "Rango de mercado" (se ve en la dispersión del detalle).
- Estado = badge canónico (`lib/priceMaturity`). Conteos en blanco fuerte.
- CTA **"Nuevo ítem"** = primario canónico (`bg-cta-bg`, el de OT/Design System §7).

### 3.4 Detalle del ítem (fila expandida)
- **Resumen**: N proveedores · mejor precio · ahorro % vs más caro. Conteos en `text-fg`.
- **Dispersión de ofertas** (gráfico nuevo): puntos sobre eje de precio; hover = **proveedor ·
  marca · precio**; amplitud + % de dispersión. Sólo grafica **ofertas comparables en la
  unidad base** (coherente con comparación simple).
- **Globos por proveedor** (reshape de `PriceListView`): contraste OT (globo `bg-surface` sobre
  fondo `bg-inset` + hairline `border-line`), **sin barras proporcionales**. Columnas del
  formato: formato · marca · moneda · P. informado · desc · P. neto · ≈/u base · fecha ·
  editar/eliminar. **Mejor = ★ + resalte verde sage** (ver §3.6). Pack en violeta token
  (`--info-violet`), no crudo.
- Botones del detalle (**"+ Formato"**, **"Agregar proveedor"**) en **tinte sutil de acento**
  (`border-cta-border` + `bg-accent-soft` + `text-accent-ink`).

### 3.5 Gadget derecho "Ayuda rápida" (nuevo) + foco + colapsables
- Columna derecha (~312px) **colapsable**; **árbol colapsable**; **modo Foco** que deja sólo
  la tabla (oculta rail + árbol + gadget, con reabrir / salir de foco). Mismo criterio que OT
  (`RevisionWorkspace` + `StructureColumn`/`InsightGadget` colapsables, `IconRail`).
- Tarjetas del gadget (decididas): **Dólar oficial** (número grande + sparkline de tendencia)
  · **Historial de precio (menor) del ítem abierto** (curva semanal; hover punto = precio ·
  proveedor · fecha; mín/máx + % variación) · **Alta rápida de proveedor**.
- Se **descartaron**: donut de cobertura de familia y ranking de proveedores (no van en el gadget).

### 3.6 Réplica a OT (unificación normativa)
- El **resalte del "mejor precio" en verde sage** (reemplaza el oliva `accent-soft` actual en
  oscuro/grey) se aplica acá **y se replica a OT** (mismo problema = misma solución, criterio
  de unificación). Se resuelve a nivel token/utilidad para que propague (ver §5).

### 3.7 "Nuevo ítem en esta familia"
- Corregir el layout (`QuickAddForm.tsx`): Designación · Unidad base · Tipo de costo **parejos
  y alineados**; el Tipo de costo no debe desaparecer/desalinearse.

## 4. Naturaleza del trabajo (presentación vs función nueva)

Separación clave para secuenciar la implementación.

### A. Re-skin de presentación (sin tocar datos ni lógica)
Cascada del árbol, selección OT, cobertura barra fina, topbar tokenizado, buscador contraste
OT, tabla compacta (sin Rango de mercado), reshape de globos (contraste OT, sin barras
proporcionales, pack en token), botones, `QuickAddForm` layout, modo foco + columnas
colapsables, resalte sage. **Bajo riesgo**: estado local, optimistic y server actions
intactos.

### B. Visualización nueva desde datos existentes
- **Dispersión de ofertas**: se arma con las ofertas ya cargadas del ítem (mismas que el
  globo). Sólo presentación/derivación; sin datos nuevos. Componente reutilizable
  (`components/ui/charts/`).

### C. Funciones nuevas que requieren diseño de datos/lógica (flag explícito)
Estas necesitan decisión de fuente de datos y, en algún caso, schema → **no son puro re-skin**.
Se pueden separar en su propia tanda; partes son entregables ya y partes quedan diferidas.

- **Dólar — sparkline de tendencia**: hoy `lib/usd-rate` da sólo la cotización **actual**. El
  número grande + fuente/fecha es entregable ya. **La curva de tendencia requiere una fuente
  de histórico de cotización** (endpoint con histórico o almacenamiento propio) → diseñar/
  confirmar; si no hay fuente lista, se entrega la card con el número grande y se agrega la
  sparkline cuando la fuente esté decidida. (Sin schema sensible si se consume un endpoint.)
- **Historial de precio (menor) del ítem**: **función nueva**. Requiere una fuente de serie
  temporal del menor precio por ítem (derivada del histórico de `supplier_prices` por
  `price_date`, o mecanismo a definir) y la **regla de qué precios registra / anti-error de
  carga** (que un valor tipeado por error no quede como punto de referencia) que el usuario
  pidió diseñar aparte. En esta tanda se construye **el componente de gráfico** (presentación)
  contra un **contrato de datos** claro; la **obtención/curación de la serie y el anti-error
  es un sub-trabajo de diseño funcional** (puede ir en tanda propia o diferirse). No tocar la
  lógica de precios (§11) para alimentarlo.
- **Alta rápida de proveedor (campos extra)**: el gadget reusa `createSupplier` con los campos
  existentes (**Nombre + Contacto**). Los campos separados del mockup (CUIT/email/teléfono) y
  la conexión futura con "la otra área de compras" requieren **columnas nuevas en `suppliers`
  (migración aditiva, §11)** → **fuera de esta tanda**; se documenta como mejora futura.

**Decisiones resueltas (2026-06-15) — antes diferidas en §4.C, ahora definidas (ver plan Tanda 5):**
- **Dólar:** conectar a la API del **BCRA** (Estadísticas Cambiarias, oficial/gratuita) como
  primaria, con **fallback** a la fuente actual (`dolarapi`) si BCRA no responde limpio en Node.
  La serie histórica del BCRA alimenta el sparkline; si no hay histórico, se muestra sólo el
  número (sin inventar datos).
- **Historial de precio = muestreo semanal con corte al cierre de semana.** Un punto por semana:
  la semana en curso es **viva** (= mejor precio comparable actual, calculado del estado local →
  se ve al instante); al pasar la semana, el punto se **congela** (persistido en tabla aditiva
  `item_price_min_weekly`). Las semanas pasadas se leen de la tabla; la semana en curso se
  computa en el cliente. El precio se mide siempre **por unidad base** (comparación simple).
- **Anti-error de carga = advertencia in-app al guardar** (no se toca el gráfico ni la
  resolución de precios). Si el valor tipeado es groseramente atípico vs el mejor actual
  (default **≥70% menor** — caso "faltó un cero" — o **≥4× mayor**), un modal pide confirmación
  ("el menor es $X, estás cargando $Y, ¿es correcto?"); recién con OK se guarda. Doble función:
  evita el pico espurio en la curva y actúa como llamada de atención en la carga repetitiva.
  Umbrales en `lib/priceGuards.ts` (tuneables).

## 5. Criterio de unificación con OT (normativo)

Cada problema se resuelve **igual que en OT**; los patrones quedan registrados para que las
próximas áreas los hereden (CLAUDE.md "criterio de unificación"):

- **Selección de árbol**: guioncito `animate-navglow` 2.5px `bg-accent` + `bg-raise` +
  `text-accent-ink` (familia); `text-accent-ink` en el padre activo. Guía hairline `border-line`.
- **Buscador (contraste oscuro)**: `bg-inset` + `border-line-2` + `focus:border-accent`.
- **Globos / burbujas**: contenedor `bg-surface` sobre fondo `bg-inset` + hairline `border-line`;
  conteos en `text-fg`.
- **Botones**: `components/ui/Button.tsx` (primario `bg-cta-bg`/blanco/"+" acento; secundario;
  ghost). Add liviano en tinte sutil de acento.
- **Foco + colapsables**: mismo patrón de `RevisionWorkspace`.
- **Resalte "mejor" = verde sage**: se define como utilidad/token y se aplica en Compras A **y
  en OT** (propagación). Registrar el cambio en `DESIGN_SYSTEM.md` (§7 estados/realces) y, si
  corresponde, una nota en `MASTER_PLAN.md §5` (señal visual consistente de un mismo estado).

**Registro normativo (al cerrar la implementación):** documentar en `DESIGN_SYSTEM.md` los
patrones unificados (selección de árbol cascada, contraste de buscador, contraste de globos,
resalte sage del "mejor") para que Catálogo / Compras B / Gerencia los hereden sin repetir.

## 6. Alcance / fuera de alcance

**Dentro:** todo lo de §3 sobre la pantalla `app/dashboard/compras-a/` + la propagación del
resalte sage a OT + el registro normativo en docs.

**Fuera (declarado):**
- Reestructuración de la nav (Compras A = Catálogo + Carga de precios + **Solicitudes como
  ítem propio**): es estrategia decidida, pero su construcción no es de esta tanda. Solicitudes
  sale del topbar; su pantalla/acceso se reubica en una tanda de nav aparte.
- Expansión funcional de Proveedores (conexión con la otra área de compras, campos extra +
  migración). Queda accesible para carga rápida; se amplía después.
- Lógica de obtención/curación del **historial de precios** y su anti-error de carga (función
  a diseñar aparte), y la **fuente de histórico del dólar** para la sparkline.
- "Modo avanzado" de comparación (conversión pack→unidad base).
- Cambios de schema / RLS / migraciones / precios / snapshots / transiciones de estado.

## 7. Invariantes y reglas duras (no romper)

- **Optimistic UI** en toda mutación (selección, alta/edición/baja de precio, alta de ítem):
  espejo local + `PriceMutationContext`, **sin `router.refresh` global** (MASTER_PLAN §6, §11).
- **Estados** sólo desde `lib/priceMaturity` (canónico); compuestos = regla de 3 estados.
- **Compuestos en 1 round-trip** (RPC 046/048/049) — no reintroducir RPC-por-receta.
- **Comparación simple**: sólo compite la unidad base (`pickBestForRow`).
- **Lógica compartida** (`lib/money`, `lib/textSearch`, `lib/usd-rate`, `lib/priceMaturity`):
  reusar, no duplicar.
- **Tokens por rol** en 3 temas; `transition-theme` en superficies tokenizadas (anti-bug §5);
  verificar en oscuro/grey/claro antes de cerrar.
- No tocar trabajo sensible (§11) sin pedido: schema, RLS, precios, snapshots, estados.

## 8. Mapa de archivos (tentativo — lo precisa el plan de implementación)

**Modificados (re-skin / reorg):**
- `app/dashboard/compras-a/PurchasesClient.tsx` — shell (cascada + main + gadget + foco),
  topbar tokenizado, colapsables.
- `…/ItemsSection.tsx`, `…/SearchSection.tsx` — tabla compacta + estados (ya canónicos).
- `…/PriceListView.tsx` — reshape de globos (contraste OT, sin barras proporcionales) +
  dispersión arriba.
- `…/PriceAddForm.tsx` / `…/PriceEditForm.tsx` — estilo dentro de globos (lógica intacta).
- `…/QuickAddForm.tsx` — fix de layout "Nuevo ítem".
- `…/CompositeRows.tsx` / `…/CompositeCascade.tsx` — re-skin si aplica (compuestos, sin tocar
  cálculo).
- `lib/priceMaturity.ts` / `DESIGN_SYSTEM.md` / `MASTER_PLAN.md` — utilidad/registro del
  resalte sage (+ propagación a OT).

**Nuevos:**
- Componentes de gráfico reutilizables en `components/ui/charts/` — **Dispersión**,
  **sparkline de Dólar**, **Historial de precio** (contra contrato de datos).
- Gadget de Compras A (cards Dólar / Historial / Alta proveedor) + estado de colapso/foco.

**A reusar (referencia OT):** `StructureColumn.tsx`, `ComputeOmnibar.tsx` (input contraste),
`RevisionRequestsTab.tsx` (globos), `components/ui/Button.tsx`, `RevisionWorkspace.tsx`
(foco/colapso), `components/ui/charts/` existentes.

**Sin tocar:** server actions de precios/ítems salvo estilo; resolución de `source`/madurez;
schema/RLS/migraciones/precios/snapshots.

## 9. Riesgos y mitigaciones

- **Reorg del shell de `PurchasesClient`** (2 columnas → cascada + gadget + foco): mantener el
  estado local y el optimistic intactos; reorg de layout, no de lógica. Smoke de alta/edición/
  baja de precio + alta de ítem tras la reorg.
- **Reshape de `PriceListView`**: es la pieza con más lógica (grupos, min-price, +Formato,
  editar/eliminar, modal en uso). Reskin del contenedor a globos/dispersión **sin** tocar esa
  lógica. Probar editar/eliminar/+Formato y el modal "precio en uso".
- **Funciones nuevas (§4.C)**: separar lo entregable (número de dólar, alta con campos
  existentes, componentes de gráfico) de lo que necesita diseño de datos (sparkline histórico,
  serie de historial + anti-error, campos extra de proveedor). Declarar lo diferido; no
  improvisar fuente de datos ni tocar §11.
- **Propagación del sage a OT**: cambio a nivel token/utilidad → verificar que OT no regrese
  visualmente (mismo realce, 3 temas).

## 10. Criterio de testing

Por tanda, según corresponda (CLAUDE.md §0). Validación liviana al cerrar: `npm run lint` →
`tsc --noEmit` → `npm run build` (dev apagado, §16). Evidencia funcional: render de la pantalla
en los **3 temas** + smoke de los flujos tocados (alta/edición/baja de precio, alta de ítem,
abrir detalle, colapsar/foco). **E2E sólo si el usuario lo pide** (§18); no se introduce
fragilidad por timing.

---

*Spec de diseño. La planificación de ejecución (tandas) se produce con la skill writing-plans
a partir de este documento.*

# ESTADO DE LA APP — Relevamiento y diagnóstico (2026-06-27)

> **Qué es este documento.** Foto honesta del estado de Core Ops ERP para decidir
> desde dónde se continúa y preparar el siguiente paso (contrato de diseño +
> auditoría). Es **sólo relevamiento**: no se modificó código, no se corrigió ni se
> migró nada. Donde un dato no se pudo determinar del repo, se dice explícitamente.
>
> Cubre 6 ejes: (1) inventario funcional por área, (2) estado del sistema de diseño,
> (3) consistencia de cálculos, (4) forma de trabajo y guardrails, (5) bugs abiertos,
> (6) pendientes consolidados.
>
> Método: lectura de `docs/MASTER_PLAN.md`, `docs/DESIGN_SYSTEM.md`,
> `docs/CURRENT_STATE.md`, `docs/lessons_claude_code.md` + barrido de código por
> agentes (referencias `archivo:línea` a lo largo del documento).

---

## Resumen ejecutivo (lo que importa de un vistazo)

- **La app está funcionalmente avanzada.** Cuatro áreas operativas y conectadas a DB
  (Oficina Técnica, Compras A, Compras B, Gerencia) + Catálogo (ABM). Lo más reciente
  trabajado fue **Compras A · Solicitudes** (lista de pedidos fusionada, carriles,
  consulta con adjuntos), cerrado a nivel código y pendiente sólo de smoke visual.
- **El esqueleto de cálculo es sólido pero NO está consolidado.** Hay fuentes únicas
  buenas (`lib/money`, `lib/priceAging`, `lib/priceMaturity`, RPC `_compute_recipe_impl`),
  pero la **conversión USD→ARS está duplicada en 8–9 call-sites**, varios **sin el
  redondeo a centavos** que sí hace `lib/money` → riesgo real de diferencias de céntimos
  entre lo que se muestra y lo que se persiste. Es el hallazgo de mayor impacto económico.
- **El sistema de diseño es fuerte en papel pero su cumplimiento es honor-system.**
  No hay ningún mecanismo que OBLIGUE a leer el Design System ni que impida colores
  crudos. **Compras B y Gerencia nunca se re-skinearon** (~88% de los colores crudos del
  repo viven ahí). Dos `alert()/confirm()` nativos (prohibidos) sobreviven en Compras B.
- **El bug de consola `fetchObraHistorialDetail` está diagnosticado:** es ruido de React
  (setState dentro del updater de otro setState + promesa sin `.catch`), no un crash.
- **Local = main = mig 055 aplicada y trackeada.** La app local refleja la última
  versión. Lo único desfasado es `CURRENT_STATE.md`, que quedó viejo (no lista 054/055).

---

## 1. Inventario funcional por área

Clasificación usada: **✅ operativo** (lógica real, conectado a server actions/DB) ·
**🟡 medio hecho / maqueta** (placeholder sin lógica real) · **🔴 huérfano / sin montaje**
(nombrado en código o docs pero sin punto de uso).

### 1.1 Oficina Técnica — `app/dashboard/oficina-tecnica/`

**Estado general: cerrada y operativa** (rediseño hi-fi integrado, cubre los specs
`2026-06-07` + `2026-06-08`).

| Pieza | Estado | Detalle |
|---|---|---|
| Proyectos (lista + alta) | ✅ | `page.tsx`, `NewProjectForm` |
| Revisiones / Workspace de Cómputo | ✅ | `RevisionWorkspace.tsx` — niveles, tipologías, ítems, omnibar, gadget de insight |
| Secciones de cómputo (ABM ítems) | ✅ | `SubcategoryComputeSection.tsx` — edición inline, recetas |
| Niveles / Tipologías (edición inline) | ✅ | `EditLevelInline`, `EditTypologyInline`, `NewTypologyModal` |
| Estructura (rail lateral) | ✅ | `StructureColumn.tsx` |
| Recetas / Compuestos (dashboard + editor) | ✅ | `RecipesDashboardClient`, `CompositeEditorClient` |
| Solicitud de precio (emitir) | ✅ | `PriceRequestPanel.tsx` — `createPriceReviewRequest`, análisis de madurez |
| Solicitudes (ver/cancelar + hilo consulta) | 🟡 | `RevisionRequestsTab.tsx` — sólo lectura + cancelar/señal; el hilo Compras↔OT con adjuntos sí funciona |
| **`RevisionFlowControls.tsx`** | 🔴 | **Desmontado.** Sólo se usa su constante `SENDABLE_REVISION_STATUSES`. Las transiciones post-"Enviar a Gerencia" (aprobar / enviar al cliente / aceptar / recotizar / reemplazo) **no tienen UI** — diferidas al futuro módulo Gerencia. En E2E se conducen a nivel de datos. |

### 1.2 Compras A — `app/dashboard/compras-a/`

**Estado general: operativo; la línea de trabajo más reciente.**

| Pieza | Estado | Detalle |
|---|---|---|
| Inicio del área (`page.tsx`) | 🟡 | **Placeholder** "en construcción" + botón "Próximamente"; redirige a `/precios` |
| Precios (carga/visualización) | ✅ | `PurchasesClient` + `PriceListView` — ABM precios por proveedor; topbar Compuestos/Catálogo/Proveedores/Foco |
| Árbol cascada / búsqueda / ítems | ✅ | `CatalogTree`, `SearchSection`, `ItemsSection`, `CompositeRows`, `CompositeCascade` |
| Alta rápida ítem / proveedor | ✅ | `QuickAddForm`, `SuppliersSection`, `HelpGadget` (gadget dólar + historial) |
| **Solicitudes** (carriles + drawer) | ✅ | `SolicitudesClient`, `CarrilesBoard` (swimlanes), `ObrasPanel`, `PedidoDrawer` (lista fusionada) — pedir/cargar oficial/actualizar/borrador/cancelar, consulta con adjuntos |
| `RequestsSection` / `RequestDetail` | 🔴→✅ | Eran huérfanos (sistema viejo de globos); **ya se eliminaron** en la última tanda |

### 1.3 Gerencia — `app/dashboard/gerencia/`

**Estado general: operativo, completamente integrado** (sin huérfanos).

| Pieza | Estado | Detalle |
|---|---|---|
| Router de áreas | ✅ | `GerenciaClient.tsx` — Inicio / OT Privada / OT Pública / Compras B / Obras / Archivo; filtra por `operating_area` y estado de revisión/caso |
| Dashboard de proyecto | ✅ | `ProjectDashboard.tsx` — tarjetas Material/MdO/Beneficio, ajustes (localStorage), radar/barras |
| Aprobación de estrategia Compras B | ✅ | `ComprasBApprovalDashboard.tsx` — `approveStrategy`, `requestStrategyReview`, consultas |
| Burbuja IA | 🟡 | Placeholder visual (`ProjectDashboard.tsx:654`), sin lógica |

> **Matiz importante.** Gerencia maneja las transiciones de **Compras B** (aprobar
> estrategia) pero **NO** el "tren de estados de revisión" de OT que quedó diferido al
> desmontar `RevisionFlowControls` (ver 1.1). Ese tren todavía no tiene pantalla.

### 1.4 Compras B — `app/dashboard/compras-b/`

**Estado general: operativo y completo en flujo** (pricing → strategy → tracking →
execution), sin huérfanos.

| Pieza | Estado | Detalle |
|---|---|---|
| Router de casos | ✅ | `ComprasBClient.tsx` |
| Panel de caso (3 stages) | ✅ | `CasePanel.tsx` + `PricingStage`, `StrategyStage`, `ExecutionStage` |
| Flujo de estados | ✅ | `FlowPanel.tsx` — `pending_pricing → strategy_review → strategy_approved → tracking → closed` |
| Edición de slots / grid de ítems | ✅ | `SlotEditor`, `ItemGridRow` — auto-rules, fijación manual, override USD |
| Área "Pañol" | 🔴 | Declarada como `AreaId` pero **no implementada** (stock futuro); TODO en `StrategyStage.tsx:483` para consultas a Compras A/Pañol |

> **Salvedad de calidad:** Compras B es funcional pero es el módulo **menos cuidado en
> identidad visual** (ver §2 y §4) — nunca pasó por el re-skin.

### 1.5 Catálogo — `app/dashboard/catalogo/`

**Estado general: ABM completo**, se accede como **pestaña de Compras A** (ya no es área
del rail).

| Pieza | Estado | Detalle |
|---|---|---|
| Categorías / Familias / Unidades / Presets (CRUD) | ✅ | `CatalogClient.tsx` (4 tabs) |
| Tab "Ítems" | 🔴 | **Eliminado deliberadamente** (ADR-014: los ítems se gestionan en Compras A). No se renderiza. |

### 1.6 Panel General / layout

- **Dashboard home** (`app/dashboard/page.tsx`): ✅ tiles de las 5 áreas disponibles.
- **Áreas "Pronto"** (declaradas, deshabilitadas): **Pañol** y **Técnicos de Obra**
  (`lib/constants.ts:258-269`, `lib/nav/config.ts`) — sin pantalla, atenuadas, no navegan.
- **AppShell / Sidebar / nav de dos estados**: ✅ operativo; previsualizador dev
  "Ver como…" como chip flotante (sólo-dev, gateado por `NODE_ENV`).

### 1.7 Lo último que se trabajó (por commits)

```
4611aa1 fix(compras-a/ot): adjuntos visibles ambos lados, doble $, alineacion OT Analisis + docs
cbdfab4 feat(compras-a): lista de pedidos fusionada en la app (Solicitudes)   ← mig 055
27f6bf4 docs(compras-a): pulido maqueta lista de pedidos fusionada
4265d2f docs(compras-a): maqueta lista de pedidos fusionada (base Claude Design)
e5ed342 feat(precios): caducidad por antiguedad + competencia por madurez (reemplaza oficial-first)  ← mig 054
```

El frente activo es **Compras A · Solicitudes**: la "lista de pedidos fusionada" se llevó
de maqueta a la app real (reemplazó `PedidoDrawer`), con acciones cableadas (pedir,
cargar oficial, actualizar precio, borrador, cancelar), consulta-chat con adjuntos
(mig 055) y madurez por antigüedad (mig 054). **Dónde quedó:** código cerrado
(lint/tsc/build ✓), **pendiente smoke visual en los 3 temas** (lo corre el usuario) y
**mig 055 al remoto** al ir a vivo.

---

## 2. Estado del sistema de diseño actual

### 2.1 Qué hay hoy en `DESIGN_SYSTEM.md` (v1, ed. 2026-06-16)

Documento extenso y maduro. Cubre:

- **Capa de tokens white-label** (§2): mapa completo token CSS → utilidad Tailwind
  semántica, con **valores de color por los 3 temas** (oscuro/grey/claro). Esto **sí es
  verificable** (hex exactos en tabla).
- **Tipografía** (§4): familia única Inter-SF, **sin mono**, escala con tamaños/pesos
  concretos (KPI 38px/700, sección 26px/700, etc.) + escala semántica
  `text-ui-label/sm/base/body/heading`. **Verificable.**
- **Iconografía** (§6): Lucide, trazo 2px, 18–20px, mapeo de nombres de íconos,
  chevron direccional para colapsar (prohíbe `Panel*Close/Open`). **Verificable.**
- **Componentes base** (§7): Button, Badge, Tabs, Modal, chips de madurez (5 estados con
  tono canónico), tablas densas, swimlanes/drawer, nota de OT. **Verificable.**
- **Temas y anti-bug de theming** (§3, §5): `transition-theme` vs `transition-colors`.
  **Verificable y normativo.**
- **Gráficos** (§8): catálogo de formas preferidas + tooltips por portal + fechas AR.

### 2.2 Reglas vagas (descripción) vs. reglas verificables (valor)

| Tipo | Ejemplos |
|---|---|
| **Verificable (valor exacto)** | Hex por tema (§2), tamaños tipográficos (§4), tamaños/trazo de íconos (§6), radios (`rounded-chip 5px`…), tonos de los 5 estados de madurez (§7), `transition-theme` = lista exacta de props (§5) |
| **Descripción interpretable (sin valor duro)** | Proporción **"~70% neutros · ~22% tinta · ~8% acento"** (§1.2) — objetivo, no medible automáticamente; "**el acento es firma, no relleno**"; "**densidad donde hay datos**"; "animación **sutil**, casi imperceptible"; "aire y proporción **cuidados**"; "**jerarquía por espacio**". La **alineación de grilla** (§1.6) está bien especificada en patrón de implementación pero su cumplimiento se juzga a ojo pantalla por pantalla. |

Conclusión: la **base técnica está bien aterrizada en valores**; lo que queda como prosa
es el "gusto" (proporción de acento, densidad, sutileza) — inherentemente no auto-verificable.

### 2.3 ¿Hay un mecanismo que OBLIGUE a leer el Design System antes de tocar UI?

**No. Es honor-system.** Tres documentos lo declaran "lectura obligatoria"
(`CLAUDE.md` §1, `MASTER_PLAN` §9, encabezado de `DESIGN_SYSTEM`), pero:

- **No hay regla de lint** que prohíba colores crudos de Tailwind (`bg-blue-600`, etc.).
- **No hay gate de CI** ni hook que verifique que se leyó el sistema antes de un cambio de UI.
- El agente `guardian-master-plan` existe pero es **invoke-only a pedido explícito** (no
  corre automático), y su foco es el Master Plan, no el detalle visual.

Resultado: el cumplimiento depende 100% de la disciplina de cada sesión (ver §4).

### 2.4 Desvíos visuales detectados (listados, NO corregidos)

**a) Colores crudos de Tailwind (violan la capa de tokens).** **77 ocurrencias en 19
archivos de `app/`; `components/` está 100% limpio.**

| Área | Aprox. | Foco |
|---|---|---|
| **Compras B** | ~45 | Azul/violeta/teal como lenguaje de estado: `StrategyStage.tsx:252,265` (CTA `bg-blue-700`/`bg-purple-700`), `CasePanel.tsx:521` (barra `bg-blue-500`), `ItemGridRow.tsx:40,52,58,74` (badges), `ExecutionStage`, `PricingStage.tsx:141`. "Fijado" = `text-purple-*` crudo en varios. |
| **Gerencia** | ~23 | `ProjectDashboard.tsx:15-27` **mapa de colores de categoría hardcodeado** (`bg-slate-50`…`bg-teal-50` + hex literales) — la mayor concentración del repo; badges de estado azul/teal en `ComprasBApprovalDashboard`/`GerenciaClient` |
| **OT (recetas/revisiones)** | ~17 | Puntuales: ícono "compuesto" azul, tab activo `border-blue-600`, chip violeta "manual" (`CompositeEditorClient`, `RecipesDashboardClient`, `CompositeTooltip`) |
| **Compras A** | 4 | `PriceAddForm.tsx:210-228` violeta "Manual OT" crudo (debería ser token de madurez) |
| **Catálogo** | 1 | `CatalogClient.tsx:516` (ver punto b) |

> Lectura: **Compras A, OT, layout y `components/` ya migraron** (restos puntuales).
> **Compras B y Gerencia/ProjectDashboard NUNCA se re-skinearon** y concentran ~88% del
> color crudo. Técnicamente entran como "compatibilidad transitoria" del §0, pero no hay
> registro de cuándo se limpian.

**b) Recuadros azules crudos en notas explicativas** (exactamente lo que el spec señalaba):
- `catalogo/CatalogClient.tsx:516` — nota "Un preset es…" en `bg-blue-50/40 border-blue-100 text-blue-800`.
- `gerencia/ComprasBApprovalDashboard.tsx:477-487` — caja "Solicitar detalle técnico" azul.
- `compras-b/ExecutionStage.tsx:102-106` — caja "Generar bloques iniciales" azul.
- Relacionados: `compras-b/SlotEditor.tsx:250`, `OT/CompositeEditorClient.tsx:944`.
- El patrón correcto del sistema es `bg-warn-soft` / `bg-accent-soft` (DS §7), no azul crudo.

**c) Fila superior con cerrar-sesión + toggle de tema (sin bloque de perfil) — DESVÍO
CONFIRMADO.** `components/layout/Header.tsx:27-30` arma un `<div flex>` con `<ThemeToggle/>` +
`<LogoutButton/>` sueltos a la derecha. **No existe ningún componente de perfil/cuenta** en
`components/` (sin avatar, sin nombre, sin dropdown). Coincide con lo que se quería corregir.

**d) Indicadores que "flotan" según la cifra — SIN desvío real.** Las barritas de 3 estados
de Solicitudes (`ObrasPanel.tsx:220`, `flex-1`) y los nodos del tablero
(`CarrilesBoard.tsx:46`, grid fijo) **están anclados**. La dispersión de precios
(`PriceDispersion.tsx`) sí posiciona dots por valor, **pero es by-design** (el §8 lista
"dispersión" como gráfico posicional válido). No hay flotación indebida.

**e) Logo/ícono de inicio entre áreas — SIN desvío (es by-design).** "IEC" sale de una
única fuente (`Sidebar.tsx:94` grande / `:190` chip chico); la variación grande↔chico es
por **estado de nav** (DS §7 "DOS ESTADOS"), no por área, e idéntica en todas las áreas.

**f) Otros:**
- **`window.alert` / `confirm` nativos (prohibidos):** los **2 únicos del repo** están en
  `compras-b/ExecutionStage.tsx:321` (`alert`) y `:400` (`confirm`). Todo el resto ya usa
  `useConfirmModal` in-app.
- **`text-[Npx]` arbitrarios fuera de la escala:** ~677 ocurrencias (gradual por diseño;
  concentración en Compras B y Gerencia).
- **Modales sin `<Modal>` base:** no hay reimplementaciones genuinas; los overlays custom
  son drawer (Solicitudes) y omnibar (OT), patrones aparte aprobados.

---

## 3. Diagnóstico de consistencia de CÁLCULOS (lo que no se ve)

> El eje más sensible del relevamiento. Conclusión: **hay buenas fuentes únicas, pero la
> conversión monetaria y la resolución del precio ganador divergen en varios call-sites.**

### 3.1 Conversión USD→ARS / neto monetario — **DUPLICACIÓN EXTENDIDA (riesgo alto)**

**Fuente única correcta:** `lib/money.ts` — `netPriceArs({unitPrice, discountPct, currency,
usdRate})` (`:28-32`) y `perBasePriceArs(...)` (`:41-48`). Combina descuento + divisa y
**redondea a centavos** (`Math.round(net*100)/100`).

**Quién la consume bien:** `compras-a/actions.ts` (add/update precio), `compras-b/actions.ts`
(`saveQuoteOption`, `applyAutoRule`, `applyEquilibrioRule`).

**Quién la DUPLICA con criterio propio (conversión inline, sin pasar por `lib/money`):**

| Call-site | Qué hace mal |
|---|---|
| `lib/priceCompare.ts:43` (`comparableArs`) | `net_price * usd_rate` **sin redondeo a centavos**; es la base de todo Compras A e historial |
| `compras-a/helpers.tsx:97-100,138` | conversión inline propia para ordenar/mostrar |
| `compras-a/PriceListView.tsx:106,139,287` | **3 copias** inline de `net_price*usd_rate` |
| `compras-a/ComputeOmnibar.tsx:97` | inline para precargar |
| `OT revisiones/[revisionId]/page.tsx:377-383` | `net*usd_rate /packQty` (duplica `perBasePriceArs` a mano, sin redondeo) |
| `OT SubcategoryComputeSection.tsx:133-138` | `comparableArs` **re-declarada local** |
| `compras-b/caseShared.ts:30-58` + `compras-b-strategy.ts:16-37` | `effectiveNetArs` × 2 copias, **sin redondeo a centavos** |
| `compras-b/actions.ts:493-494` (`approveStrategy`) | recompute USD inline |

**Riesgo concreto:** `netPriceArs` redondea a centavos y aplica descuento; las copias
inline NO → **diferencias de céntimos entre lo que ve el usuario y lo que se persiste**.
**Consolidar primero esto** (es el de mayor impacto económico).

**Propuesta (no ejecutada):** un único conversor USD↔ARS en `lib/money`, re-exportado por
`priceCompare.ts`, consumido por todos los call-sites de arriba.

### 3.2 Madurez/caducidad y precio ganador — **alineado en lo de fondo, divergente en el "ganador de display"**

**Fuente única correcta:** `lib/priceAging.ts` (3 buckets Actualizado/Proyectado/
Desactualizado, `competesForBestPrice`, coeficiente proyectado placeholder ×1.0) +
`lib/priceMaturity.ts` (`compositeState`, 3 estados del compuesto). El **server** lo espeja
en `_compute_recipe_impl` (mig 054) leyendo `org_price_aging_settings` y `current_date`.
**Buckets y regla de competencia: alineados cliente↔server.**

**Dónde divergen:**
1. **El "ganador de fila" del cliente NO replica el tiering del server.**
   `compras-a/helpers.tsx:pickBestForRow` y `PriceListView.groupArs` toman **el menor ARS
   crudo**, sin distinguir competidor/no-competidor ni aplicar coeficiente; el server elige
   por tiering (Actualizado+Proyectado > Desactualizado > Manual OT > Sugerido). Es una
   divergencia **conocida y declarada** (comentario en `compras-a/actions.ts:1234-1240`)
   pero real: el "mejor precio" mostrado puede no ser el que el cálculo del compuesto usa.
2. **Jerarquía de madurez duplicada en SQL:** mig 046 tiene una versión vieja de
   `compute_composite_cascade` (ranking sin `desactualizado`); mig 054 es la vigente. La 046
   queda como historia (correcto), pero conviene confirmar que el **remoto** tenga 054.

**Propuesta:** extraer `pickWinner(prices, cfg)` en `lib/priceAging` con el mismo tiering
que `_compute_recipe_impl`, y que `pickBestForRow`/`providerBests`/`groupArs` lo consuman.

### 3.3 Cómputo OT (ítem × cantidad × multiplicadores) — **fórmula duplicada (riesgo de mantenimiento, no de número)**

**Fuente única que existe:** `lib/priceMaturity.buildAnalysisRows` (`:314-406`) —
`baseArs = qty * unit_price`, `impactArs = baseArs * typMult * lvlMult`.

**Pero convive con una versión inline** en `RevisionWorkspace.tsx:691-919`: un `useMemo`
gigante recomputa `qty*typ*lvl*price` **en 5 sitios** + la regla de "Varios" (15%) que
**sólo existe ahí**. Y `SubcategoryComputeSection.tsx:1190,1357,1358` multiplica por su
cuenta otras 3 veces. Los números coinciden hoy; el riesgo es que **cambiar el criterio de
impacto obliga a tocar 7+ lugares** y que `buildAnalysisRows`/el gadget no aplican el mismo
"Varios" que `RevisionWorkspace`.

**Propuesta:** helper único `lineImpact({qty, unitPrice, typMult, lvlMult})` +
`aggregateRevision(...)` consumido por todos.

### 3.4 Compras B — **A12 fue PARCIAL** (importante para "qué dejó Superpowers")

`CURRENT_STATE` dice que A12 consolidó el neto USD de Compras B vía `netPriceArs`. **Verdad
sólo a medias:** las **actions** sí lo usan; **el cliente NO** (`caseShared.effectiveNetArs`
y `compras-b-strategy.effectiveNetArs` son 2 copias inline sin redondeo). Peor:
`ComprasBClient.tsx:246` calcula el subtotal seleccionado con el `net_price_ars` **stored**,
mientras `CasePanel`/`StrategyStage` usan el `effectiveNetArs` **vivo** → dos nociones de
"neto" coexisten dentro de Compras B.

### 3.5 Historial de precio — cómo está y su costo

**Implementación:** tabla `item_price_min_weekly` (mig 050) — 1 fila por ítem por semana
con el menor comparable (ARS, unidad base). La **semana en curso** se computa viva; las
pasadas se congelan. Escritura `recordWeeklyMin` (`lib/priceHistory.ts`) **best-effort**
(try/catch que traga) en cada add/update/deactivate/delete de precio. Lectura
`getWeeklyHistory` trae **hasta 520 semanas (~10 años)** y agrega a mes/año **en cliente**.

**Costo estimado con 10–20k ítems:**
- **Storage:** cota superior ~1 fila/ítem/semana → con 20k ítems con precio, ~**1,04M filas/año**
  (peor caso); con 10k, ~520k/año. A ~80 bytes/fila → del orden de **decenas a ~100 MB/año**
  (+ índice). Manejable, pero **crece lineal y sin política de retención**.
- **Cómputo de escritura:** O(1) por mutación (3–4 queries). **Watch-point:** como hace
  `upsert` por semana, el "min semanal" termina siendo "**min al momento del último cambio**",
  no el mínimo observado durante toda la semana.
- **Cómputo de lectura:** trivial para 1 ítem; un dashboard multi-ítem sería N×520 y habría
  que mover la agregación al server.

**Antes de cablear en producción:** definir retención/ventana (p. ej. agregar a mensual tras
X semanas) y decidir si el "min semanal" debe ser real (recalcular) o "al último cambio".

### 3.6 Qué dejó el trabajo de limpieza con Superpowers y qué quedó pendiente

**Hecho (remediación T1–T16 + A12, ver `CURRENT_STATE` tabla de tandas):**
- Fuentes únicas creadas/consolidadas: `lib/money`, `lib/textSearch` (`normalizeIdentity`),
  `lib/priceMaturity`, `lib/ui-classes`, `getActionCtx`+`ActionResult<T>`, `lib/priceRequests`
  (rollup), `lib/realtimeFallback`.
- RPCs batch (046/048/049) para 1 round-trip de compuestos; sin `router.refresh` global en
  Compras A; Optimistic UI en Compras B y Gerencia.

**Pendiente de esa limpieza (lo que este relevamiento confirma sin cerrar):**
- La **conversión USD↔ARS sigue duplicada** en 8–9 sitios (§3.1) — el dominio que el
  Master Plan §7 marca como "crítico por impacto económico" **no está unificado en el
  display**.
- **A12 quedó parcial** (§3.4): cliente de Compras B no consume `lib/money`.
- El **cómputo OT** no se centralizó (§3.3).
- Las **invariantes del sistema** (sección 7 de `CURRENT_STATE`) **nunca se arrancaron** como
  trabajo dedicado — siguen como deuda/criterio permanente.

---

## 4. Forma de trabajo y guardrails actuales

### 4.1 Qué guardrails existen hoy

| Guardrail | Qué es | ¿Se aplica? |
|---|---|---|
| `docs/MASTER_PLAN.md` | Criterio transversal (identidad viva, fuente única, Optimistic UI, snapshots, invariantes §11) | Lectura "obligatoria" por prosa; **no enforced** |
| `docs/DESIGN_SYSTEM.md` | Tokens, tipografía, íconos, componentes | Igual: "obligatoria" pero honor-system |
| `CLAUDE.md` | Reglas operativas (gate §11, migraciones, scope, validación por tanda) | Igual |
| `docs/lessons_claude_code.md` | Bucle de aprendizaje de correcciones | **Sólo 3 entradas** — sub-utilizado |
| Skills instaladas | `frontend-design`, `react-best-practices`, `supabase-postgres-best-practices`, etc. | **Asesoras** (no autoridad; ceden ante Master Plan) |
| `guardian-master-plan` (agente) | Audita un diff contra el Master Plan | **Invoke-only a pedido** — no automático |
| `seguridad-liviano` (agente) | Revisión de seguridad acotada al diff | **Invoke-only a pedido** |
| Validación por tanda | `lint` + `tsc` + `build` | **Sí, consistente** al cierre (los reportes lo muestran ✓) |
| E2E (Playwright) | 55 pass / 6 skips al cierre de OT | **Sólo a pedido** desde §18; no por tanda |

### 4.2 Diagnóstico honesto: ¿por qué se repiten los desvíos pese a los guardrails?

1. **Los guardrails de criterio son prosa, no código.** Nada impide mecánicamente un
   `bg-blue-600`, un `alert()` nativo o una conversión USD inline. La única barrera
   automática (`lint`+`tsc`+`build`) **no chequea criterio** (pasa con colores crudos y con
   fórmulas duplicadas). Por eso reaparecen íconos/colores/alineaciones "a ojo".
2. **Los agentes que SÍ chequean criterio son invoke-only.** `guardian-master-plan` y
   `seguridad-liviano` no corren al cerrar una tanda salvo que se los invoque a mano → una
   tanda puede cerrarse "verde" (lint/tsc/build) sin que nadie haya auditado el criterio.
3. **El conocimiento canónico está disperso y es largo.** `CURRENT_STATE.md` tiene **747
   líneas**; sumado a MASTER_PLAN + DESIGN_SYSTEM, una sesión nueva debe releer mucho y es
   fácil perderse una sub-regla (p. ej. "el verde es exclusivo de listo", "chevron no
   Panel*", "neto redondea a centavos"). Una regla decidida vive enterrada en un párrafo.
4. **El re-skin "área por área" deja módulos enteros sin migrar indefinidamente.** Compras B
   y Gerencia quedaron como "compatibilidad transitoria" sin fecha ni tracking → el desvío
   no es un error puntual, es un módulo entero pendiente que nadie marca como deuda dura.
5. **El bucle de aprendizaje (`lessons`) está infra-usado** (3 entradas) → las correcciones
   no se sedimentan; el mismo tipo de desvío puede repetirse.

### 4.3 Qué faltaría para que una regla decidida no se reinvente

(Propuestas para el "siguiente paso" — NO ejecutadas aquí.)

- **Enforcement automático de lo verificable:** regla de ESLint que prohíba clases de color
  crudas de Tailwind (`bg-/text-/border- + color + número`) y `alert/confirm/prompt`
  nativos. Convierte el §0 del Design System de prosa en gate.
- **Gate de criterio al cierre de tanda:** correr `guardian-master-plan` (y/o un review)
  sobre el diff antes de commitear, no a discreción.
- **Un "contrato" corto y verificable** (el siguiente paso que el spec anticipa): una hoja
  de reglas duras con VALORES (no prosa) que una sesión nueva pueda cumplir sin releer 747
  líneas — y que el guardian use como checklist.
- **Marcar Compras B y Gerencia como deuda dura de re-skin** (con su lista de colores crudos
  de §2.4), no como "transitorio" difuso.

---

## 5. Bugs / errores abiertos detectados

### 5.1 Error de consola `fetchObraHistorialDetail` — DIAGNOSTICADO (no arreglado)

**Qué es:** `fetchObraHistorialDetail` es una Server Action correcta
(`app/dashboard/compras-a/solicitudes/actions.ts:203-284`, con `'use server'`); arma el
detalle perezoso del Historial. **El problema está en el cliente**, en
`SolicitudesClient.tsx:107-118` (`lazyLoadHistorial`):

```ts
setDetail((cur) => {
  if (cur[projectId]) return cur;
  setLoadingId(projectId);                                  // ← setState dentro del updater de OTRO setState
  void fetchObraHistorialDetail(projectId).then((res) => {  // ← .then() SIN .catch()
    ...
  });
  return cur;
});
```

**Causa probable (dos patrones, el primero es el del error):**
1. **`setState` dentro del updater de otro `setState` (anti-patrón).** El updater de
   `setDetail` debe ser puro; llamar a `setLoadingId` y disparar el fetch desde adentro
   produce el warning de React **"Cannot update a component while rendering a different
   component"** y, en StrictMode (dev), **doble fetch**.
2. **Promesa sin `.catch`** (`:111`): si la action rechaza (red/transporte/serialización),
   queda como *unhandled rejection* en consola.

**Veredicto:** **no es un crash funcional** — es ruido de consola legítimo. El fix natural
(no aplicado) sería sacar el efecto del updater (disparar el fetch en un `useEffect`/guard
previo) y agregar `.catch`.

### 5.2 Otros bugs por inspección estática

- **Promesas flotantes sin `.catch` / try-catch** (categoría dominante; mismo patrón que 5.1):
  `PurchasesClient.tsx:69`, `compras-b/CasePanel.tsx:250-258`, `PriceAddForm`/`PriceEditForm`
  (IIFE async sin try/catch), `ComprasBClient.tsx:~346`, `GerenciaClient.tsx:~93`. En el
  camino feliz no se nota; ante fallo de la action → unhandled rejection + el optimismo
  puede no revertirse. (Nota: `SolicitudesClient` tiene un wrapper `optimistic` con
  try/catch+revert, pero `lazyLoadHistorial` y `onPriceSaved/onPriceUpdated` **no pasan por
  él**.)
- **`alert()` / `confirm()` nativos (prohibidos):** `compras-b/ExecutionStage.tsx:321` y `:400`.
- **Estado-espejo sin resync:** `PedidoDrawer.tsx:271` (`useState(item.messages)` sin
  `useEffect([item.messages])`) — hoy no es visible porque el drawer se desmonta al cerrar,
  pero contradice el patrón de resync del resto del cliente.
- **`useEffect` con loops / deps faltantes:** **ninguno real** (el candidato de
  `CompositeEditorClient.tsx:409` es falso positivo). **Accesos a undefined:** sin evidencia
  clara (uso consistente de `?.`/`??`).

### 5.3 ¿La app local está en la última versión de main?

**Sí.** `git status` limpio, `main = origin/main`, HEAD `4611aa1`. La migración más alta en
archivo es **055** (`055_price_request_item_message_attachments.sql`), commiteada en main
(`cbdfab4`). En la **DB local** el tracking `schema_migrations` llega a **055** y existen
las tablas `price_request_item_message_attachments` y `org_price_aging_settings`. **Local =
main = mig 055 aplicada y trackeada.** No hay correcciones commiteadas invisibles por estado
del entorno.

**Lo que SÍ está desfasado es la documentación:** `CURRENT_STATE.md` quedó viejo — su
encabezado y el título de la §2 dicen "001 → 053", la tabla de migraciones **no lista 054 ni
055**, y la nota de mig 055 dice "aplicada sólo en local, remoto para el deploy" cuando local
ya la tiene trackeada. **No verificado en este relevamiento (sólo lectura local):** si la
mig 055 llegó al **remoto** — según los docs **054 sí** (gate §11.1) y **055 quedó pendiente
de remoto**. Eso no afecta a la app local.

---

## 6. Pendientes consolidados (ya hecho vs. pendiente real)

> Recolectados de `CURRENT_STATE` §7/§8, los reportes de agentes y los puntos que el spec
> pidió rastrear. Marca: ✅ hecho · 🟡 parcial · 🔴 pendiente real.

### 6.1 Los que el spec pidió rastrear explícitamente

| Pendiente | Estado | Detalle |
|---|---|---|
| **Rediseño OT/Cómputo "Fase B"** (rail niveles + tipologías + insight plegables) | ✅ | **Ya integrado.** OT/Cómputo está cerrada (specs `2026-06-07`+`2026-06-08`): rail Estructura niveles+tipologías, tabla "sándwich", omnibar, gadget de insight plegable. Si hay un alcance "Fase B" adicional, **no figura como trabajo separado** en el repo. (Deuda de salud, no de rediseño: el `useMemo` de cálculo de `RevisionWorkspace` está duplicado — §3.3.) |
| **Historial de precio (cómo + costo)** | ✅ relevado | Ver §3.5: `item_price_min_weekly` semanal, best-effort; ~decenas–100 MB/año a 10–20k ítems, sin retención; "min semanal" = "min al último cambio". Decidir alcance antes de producción. |
| **Coeficiente de Proyectado en ×1.0** | 🟡 placeholder | Identidad ×1.0 parametrizado en `lib/priceAging` + `org_price_aging_settings` (mig 054). Con coef=1.0 **los totales no cambian**, sólo las etiquetas de madurez. |
| **Ventana futura de config de coeficientes (con permiso)** | 🔴 | `org_price_aging_settings` (T1/T2/coef por org) **ya existe en DB**; el **panel de administración de OT NO está construido**. Espera la capa de permisos (inexistente hoy). |
| **Pulidos de Compras A pendientes** | 🟡 | Smoke visual en los 3 temas (lo corre el usuario); mig 055 al remoto al ir a vivo; + lista §6.3. |

### 6.2 Módulos / trabajo mayor pendiente

| Pendiente | Estado | Detalle |
|---|---|---|
| **Invariantes del sistema** (forzar "ítem vivo" por código) | 🔴 | Nunca arrancado como trabajo dedicado; deuda/criterio permanente (`CURRENT_STATE` §7). |
| **Gerencia — tren de estados de revisión** | 🔴 | Recibir las transiciones post-"Enviar a Gerencia" hoy diferidas (`RevisionFlowControls` desmontado). |
| **Re-skin de Compras B y Gerencia** | 🔴 | Los 2 módulos fuera de identidad (~88% del color crudo, los 2 `alert/confirm` nativos) — §2.4. |
| **Pañol / Técnicos de Obra** | 🔴 | Declaradas "Pronto", sin pantalla. |
| **Precios "Sugerido" (scraping)** | 🔴 | Etiqueta canónica definida (MASTER_PLAN §5) pero **pendiente de implementar**. |
| **Variante para compuestos** | 🔴 | Hoy `allowVariant=false` en árboles de pedidos; extensión post-invariantes. |

### 6.3 Pendientes de producto menores (de `CURRENT_STATE` §8)

- 🔴 Editar precio oficial desde Solicitudes (sin volver al catálogo).
- 🔴 "Punto ámbar que no pasa a oficial" — sin diagnóstico de raíz (probablemente cubierto por invariantes).
- 🔴 Ítem manual sin familia prolija ("Varios <cat>") — falta reclasificación posterior.
- 🟡 "Doble pedido" al avisar un cambio de compuesto sin solicitud activa (observación, no bug).
- 🟡 Deudas visuales incrementales: últimos `BTN`→`<Button>`, `text-[Npx]`→escala, modales inline sueltos.

### 6.4 Deuda de cálculo (de §3, para el contrato/auditoría siguiente)

- 🔴 **Unificar conversión USD↔ARS** (8–9 sitios, riesgo de céntimos) — **prioridad 1**.
- 🔴 Unificar "ganador de display" con el tiering del server (`pickWinner`).
- 🔴 Centralizar el cómputo OT (`lineImpact`/`aggregateRevision`).
- 🔴 Cerrar A12: cliente de Compras B sobre `lib/money` + una sola `effectiveNetArs`.

---

## Apéndice — Qué NO se pudo determinar en este relevamiento

- **Estado real del remoto (Supabase hosted):** este relevamiento fue sólo-lectura local. Si
  la **mig 055 llegó al remoto** no se verificó (requiere el gate de conexión §11.1). Según
  docs, 054 sí y 055 quedó pendiente de remoto.
- **Render visual en los 3 temas:** los desvíos de §2.4 son por inspección de código; el
  smoke visual real de Solicitudes en dark/grey/light lo corre el usuario.
- **Comportamiento en runtime del warning `fetchObraHistorialDetail`:** diagnosticado por
  patrón de código (§5.1); no se reprodujo en navegador en esta tarea.

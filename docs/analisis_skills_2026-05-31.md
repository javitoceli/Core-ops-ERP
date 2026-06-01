# Análisis de la aplicación por las 5 skills curadas — 2026-05-31

> **Naturaleza de este documento: DIAGNÓSTICO de SOLO LECTURA.**
> **NO se aplicó ningún cambio de código, schema, migración ni commit.** El único
> output es este informe. Toda mejora listada es una propuesta a evaluar por el
> usuario, no una acción ejecutada. Las recomendaciones que tocan trabajo sensible
> (§11 `CLAUDE.md`: schema, RLS, snapshots comerciales, lógica de precios) están
> marcadas y requieren aprobación explícita y, donde aplica, el flujo de migraciones.

## Encuadre y método

- **Fuentes canónicas leídas para encuadrar:** `docs/MASTER_PLAN.md` (v1), `CLAUDE.md`,
  `docs/CURRENT_STATE.md` (foto 2026-05-31).
- **Método:** 5 sub-análisis paralelos, uno por skill curada, cada uno desde su
  enfoque, acotados por los constraints canónicos (no reintroducir `router.refresh`
  global en Compras A, no proponer cambios de schema fuera del flujo de migraciones,
  respetar las fuentes únicas `lib/money` · `lib/textSearch` · `lib/priceMaturity` ·
  `lib/priceRequests` · RPC `compute_composite_cascade`, Optimistic UI obligatorio).
- **Verificación:** los 4 hallazgos de mayor impacto de correctness se verificaron
  leyendo el código directamente (ver nota al pie de cada uno con la marca
  **✓ verificado**). El resto proviene del análisis por skill con `archivo:línea`.
- **Alcance cubierto:** Catálogo, Compras A, Compras B, Gerencia, Oficina Técnica,
  Solicitudes, `lib/` helpers, server actions y acceso a datos.

## Resumen ejecutivo

| Eje (skill) | Rating | Estado en una línea |
|---|---|---|
| React best practices | **6.5/10** | Optimistic UI bien arquitecturado y split server/client correcto; frenan los archivos monolíticos (4188 / 2830 líneas), memoización faltante y accesibilidad casi nula. |
| API design (server actions) | **6.5/10** | Buena organización por módulo y fuentes únicas respetadas; erosionan la consistencia 4 helpers de auth duplicados, lógica de rollup triplicada y un bug de truncado en el snapshot comercial. |
| Error handling / resiliencia optimista | **6.5/10** | Reversión canónica sólida en OT y Recetas; agujeros concretos en Gerencia (error tragado) y Compras A (edición de precio sin rollback). Shape de error uniforme `{ error }`. |
| Supabase / Postgres (ASESOR) | **7/10** | RLS uniforme, `fetchAllRows` y `Promise.all` sistemáticos, RPC que mató el N+1 de cascada; quedan over-fetch org-wide y varios N+1 en paths de carga. |
| Frontend design (consistencia UX/UI) | **5.5/10** | Fuentes visuales de estado bien centralizadas; pero no hay biblioteca de componentes base, conviven dos colores de acción primaria y la tipografía no tiene escala fija. |

**Promedio ≈ 6.4/10.** La arquitectura de fondo es madura y disciplinada (fuentes
únicas, optimistic, RLS, paralelización). Lo que baja la nota es **deuda de
mantenibilidad** (monolitos, ausencia de componentes base) y un puñado de **gaps de
correctness puntuales** —todos corregibles del lado app, sin tocar el criterio
canónico.

**Los 5 temas de mayor riesgo/impacto** (detallados en la sección transversal):

1. 🔴 **Truncado silencioso del snapshot comercial** (`approveRevisionForClient` trae `budget_items` org-wide sin filtro de revisión ni `fetchAllRows` → cap 1000 filas). Correctness + área sensible §11.
2. 🟠 **Reversión optimista incompleta** en Gerencia y Compras A (viola MASTER_PLAN §6 "revertir ante error").
3. 🟠 **Archivos monolíticos** (`PurchasesClient` 4188, `CasePanel` 2830) — mantenibilidad.
4. 🟠 **Lógica duplicada vs MASTER_PLAN §7** (auth, rollup de solicitud, normalización de identidad).
5. 🟡 **Sin biblioteca de componentes base** — bloquea el objetivo declarado "cambiar el componente una vez y que afecte a toda la app".

---

## 1. React best practices — estructura, hooks, render, App Router

**Rating: 6.5/10** — Base sólida con Optimistic UI bien pensado y frontera server/client
correcta; el freno principal es el tamaño extremo de los archivos cliente, la
accesibilidad casi ausente y varios lookups sin memoizar que se recalculan por render.

### Hallazgos

| # | Hallazgo | Ubicación | Sev | Signo |
|---|---|---|---|---|
| R1 | `PurchasesClient.tsx` = 4188 líneas, 15+ subcomponentes en un módulo (PriceListView, PriceAddForm, RequestsSection, CompositeCascade, FilterBar…) con estado propio. Bloquea tree-shaking y navegación. | `compras-a/PurchasesClient.tsx:1` | Alta | ➖ |
| R2 | Mismo patrón: `CasePanel.tsx` (2830, contiene PricingTab/StrategyTab/TrackingTab/ItemPriceRow…) y `SubcategoryComputeSection.tsx` (1993, con BrandSelectorInline/UnitFormatSelectorInline que duplican lógica de dropdown con portal). | `compras-b/CasePanel.tsx:1`, `.../SubcategoryComputeSection.tsx:1` | Alta | ➖ |
| R3 | Lookups `catMap/famMap/unitMap/supMap/famCatId` se recalculan con `Object.fromEntries`+`map` en cada render del root (cambia con cualquier estado local). Props estáticas → trabajo gratis O(n). | `compras-a/PurchasesClient.tsx:374-384` | Alta | ➖ |
| R4 | `onItemRecipeChange` captura `itemsState` en el closure y lo lleva en el dep array de `useCallback` → se re-crea en cada mutación y re-renderiza todas las `SubcategoryComputeSection`. Usar setState funcional para leer el snapshot. | `.../RevisionWorkspace.tsx:514-542` | Alta | ➖ |
| R5 | `window.confirm` nativo (viola CLAUDE.md): 4 sitios. El modal in-app correcto ya existe en `CompositeEditorClient.tsx:289`. | `SubcategoryComputeSection.tsx:1213`, `PurchasesClient.tsx:3659,3675`, `CatalogClient.tsx:508` | Alta | ➖ |
| R6 | `FilterBar` definida como componente **dentro** del render de `RequestsSection` → React desmonta/remonta el DOM del filtro en cada render (pierde foco). | `compras-a/PurchasesClient.tsx:2956-2970` | Media | ➖ |
| R7 | `adjAmts` es un array nuevo por render usado como dep de `useMemo(priceSegments)` → el memo nunca es efectivo. Calcularlo dentro del memo. | `gerencia/ProjectDashboard.tsx:352-368` | Media | ➖ |
| R8 | Realtime de Supabase dispara `router.refresh()` global en cada cambio de `supplier_prices`/componentes → re-fetch de las 13+ queries del page. Es el mismo costo que se eliminó en Compras A; acá conviene **debounce** + reload acotado (NO quitarlo de golpe). | `.../RevisionWorkspace.tsx:136-194` | Media | ➖ |
| R9 | `localStorage` hidratado por `useEffect` → flicker de totales/gráfico en Gerencia (arranca con defaults y salta). Usar lazy initializer de `useState`. | `gerencia/ProjectDashboard.tsx:100-132` | Media | ➖ |
| R10 | `projectMap`/`revisionMap` sin `useMemo` en `RequestsSection`. | `compras-a/PurchasesClient.tsx:2922-2923` | Media | ➖ |
| R11 | Accesibilidad casi nula: 0 `aria-*` en `RevisionWorkspace`/`SubcategoryComputeSection`; botones icónicos (▼/✕/⊙) e inputs de tabla sin label. | múltiples | Media | ➖ |
| F1 | Optimistic UI consistente y bien arquitecturado: estado local espejo + `useEffect([prop])` + `__draftStatus:'saving'\|'failed'` (discriminated union) + rollback. `PriceMutationContext` mata el prop-drilling sin sobreingeniería. | `PurchasesClient.tsx:295-396`, `RevisionWorkspace.tsx:226-540` | — | ➕ |
| F2 | Fuentes únicas respetadas: 0 duplicación de lógica de precio/madurez/texto en clientes (todo desde `lib/`). | transversal | — | ➕ |
| F3 | Frontera `'use client'` precisa; `page.tsx` 100% server con `Promise.all` y `fetchAllRows`. | `page.tsx` varios | — | ➕ |

### Top mejoras del eje

1. **Fragmentar `PurchasesClient.tsx`** en ~8 archivos (corte por funciones sin estado compartido). Impacto **alto** / riesgo **bajo**.
2. **Memoizar lookups estáticos** (R3, R10): ~10 líneas, elimina recompute del catálogo por render. Impacto **medio** / riesgo **muy bajo**.
3. **Consolidar `window.confirm` → `useConfirmModal`** (R5): el patrón ya existe. Impacto **medio** / riesgo **muy bajo**.
4. **Accesibilidad mínima** (aria-label en botones icónicos, aria-expanded en toggles). Impacto **medio** / riesgo **muy bajo**.

---

## 2. API design — server actions y acceso a datos

**Rating: 6.5/10** — Acciones bien organizadas por módulo, fuentes canónicas respetadas y
optimistic enraizado; pero proliferan helpers de auth casi idénticos, dos/tres estilos
de rollup, y varios loops await-seriales donde la DB sería más eficiente.

### Hallazgos

| # | Hallazgo | Ubicación | Sev | Signo |
|---|---|---|---|---|
| A1 | 4-5 variantes del helper de auth (`getOrgId`/`getCtx`/`getAuth`) reinventadas por módulo, con tipos de retorno divergentes. `lib/supabase/server.ts:44` ya tiene `getCurrentUserOrg`. | `recetas/actions.ts:9`, `compras-a/actions.ts:29`, `compras-b/actions.ts:17`, `[projectId]/actions.ts:12`, `.../[revisionId]/actions.ts:123` | Alta | ➖ |
| A2 | Lógica de rollup de cabecera de solicitud **triplicada** con reglas distintas: `rollupPriceRequest` (aware de superseded/cancelled) vs `refreshPriceRequestStatus` (ignora flags) vs la versión liviana en recetas. Viola MASTER_PLAN §7; bug latente de estado. | `compras-a/actions.ts:690-721` y `:853-878`, `recetas/actions.ts:901-916` | Alta | ➖ |
| A3 | `normalizeDesignation` local coexiste con `normalizeIdentity` importado en el **mismo archivo** → dos normalizadores no equivalentes para identidad de ítem. Viola MASTER_PLAN §7. **✓ verificado** (líneas 24, 567, 594 usan el local; 8, 38 el canónico). | `.../[revisionId]/actions.ts:24` | Alta | ➖ |
| A5 | 🔴 `approveRevisionForClient` trae `budget_items` filtrando solo por `organization_id` (sin `revision_id`, sin `fetchAllRows`) y filtra en JS post-fetch → **cap silencioso de 1000 filas en el snapshot comercial**. **✓ verificado** (`flowActions.ts:241-243`). Fix app-side: `.in('typology_id', typIds)` (ya computado en el mismo `Promise.all`). **Área sensible §11 — el fix de scope no cambia valores ni schema, pero debe revisarse con el usuario por tocar el snapshot comercial.** | `.../flowActions.ts:241-244` | Alta | ➖ |
| A4 | Pin a `budget_items` en `for...of` con 4 queries seriales por ítem (`addSupplierPrice`/`updateSupplierPrice`); idem replicar a siblings en Compras B. | `compras-a/actions.ts:413-422,672-679`; `compras-b/actions.ts:158-162,243-248` | Alta | ➖ |
| A6 | `findOrCreateSubcategory`/`findOrCreateSubcat` duplicadas catálogo↔compras-a. | `catalogo/actions.ts:27-59` vs `compras-a/actions.ts:126-156` | Media | ➖ |
| A7 | Sin `ActionResult<T>` compartido: cada action define su shape de éxito ad-hoc (`{success}`, `{success,recipeId}`, `{success,count}`…), algunos con `as const`, otros no. | varios | Media | ➖ |
| A8 | `createRevisionDuplicate` copia niveles/tipologías en inserts seriales; al menos niveles podrían ir en `Promise.all`. | `[projectId]/actions.ts:258-302` | Media | ➖ |
| A9 | `getRecipeUsage`: join PostgREST de 5 niveles tipado `unknown` + casts con `Array.isArray` en loop; frágil ante cambios de schema. | `recetas/actions.ts:313-404` | Media | ➖ |
| A10 | `cancelPriceRequestItem` setea `status:'cancelled'` pero **no** `cancelled_at`, mientras el rollup filtra "vivos" por `!cancelled_at` → la solicitud puede no pasar a `cancelled`. `supersedeRevisionRequestsForRecipe` sí lo setea. **✓ verificado** (`actions.ts:812` no setea `cancelled_at`). | `compras-a/actions.ts:806-819` | Media | ➖ |
| A12 | `applyAutoRule`/`applyEquilibrioRule` recalculan neto USD inline (`effNet`) en vez de `lib/money` → riesgo de desincronización con la fórmula canónica. | `compras-b/actions.ts:297-299,361-363` | Baja | ➖ |
| F1 | `addSupplierPrice`/`updateSupplierPrice` devuelven la fila con el shape exacto del SELECT del page → el cliente refleja sin `router.refresh`. | `compras-a/actions.ts:550` | — | ➕ |
| F2 | Idempotencia defensiva (ventana ~10s, comparación multi-campo) bien resuelta. | `compras-a/actions.ts:303-338` | — | ➕ |
| F3 | `fetchAllRows` aplicado correctamente en los listados de alto volumen. | `*/page.tsx` | — | ➕ |

### Top mejoras del eje

1. **Unificar helper de auth** → `lib/auth/getActionCtx.ts` (resuelve A1 y A11). Impacto **alto** / riesgo **bajo**.
2. **Consolidar rollup + corregir `cancelled_at`** (A2+A10) en `lib/priceRequests.ts`: corrige bug latente y elimina duplicación. Impacto **alto** / riesgo **medio**.
3. **Eliminar `normalizeDesignation` local** → `normalizeIdentity` (A3): 1 línea, cierra vector de inconsistencia de identidad. Impacto **alto** / riesgo **bajo**.
4. **Corregir `approveRevisionForClient`** (A5): `.in('typology_id', typIds)`. Impacto **alto** / riesgo **bajo** (pero revisar por §11).
5. **`ActionResult<T>` compartido** (A7): anotar tipos sin tocar lógica. Impacto **medio** / riesgo **bajo**.

---

## 3. Error handling — modos de falla y resiliencia del Optimistic UI

**Rating: 6.5/10** — Reversión canónica robusta en OT/Recetas; agujeros concretos en
Gerencia (error tragado), Compras A (edición de precio sin rollback, cancelación en loop
no atómica) y `window.confirm`. Shape de error uniforme `{ error }` en toda la app.

### Reversión del optimista por módulo

| Módulo · operación | ¿Revierte ante fallo del server? |
|---|---|
| OT / RevisionWorkspace — create/edit/delete | ✅ snapshot + `__draftStatus:'failed'` |
| OT / `onItemRecipeChange` | ⚠️ revierte el valor pero **no** marca `failed` (reversión silenciosa) |
| OT / RevisionAnalysisPanel — crear/cancelar solicitud | ✅ restaura snapshot |
| Recetas / CompositeEditorClient | ✅ rollback + `reloadView()` |
| Compras A / PriceAddForm (add) | ✅ (agrega al estado local tras el éxito; correcto) |
| Compras A / PriceEditForm (update) | ❌ cierra el form **antes** de confirmar; sin snapshot → precio fantasma |
| Compras A / cancelar ítem en loop | ⚠️ si falla el ítem N, los N-1 ya cancelados no revierten |
| Compras B / CasePanel.runAction | ✅ `reloadCase` reconcilia |
| Gerencia / reloadCase | ❌ error tragado (`if ('error' in r) return`) |

### Hallazgos

| # | Hallazgo | Ubicación | Sev | Signo |
|---|---|---|---|---|
| E1 | 🟠 Gerencia: `reloadCase` traga el error (`return` sin feedback). Si el reload post-mutación falla, la UI queda con el optimista no confirmado (estado fantasma) sin aviso. Igual en `ComprasBApprovalDashboard:252`. **✓ verificado** (`GerenciaClient.tsx:87`). Fix: banner inline (NO `router.refresh` global). | `GerenciaClient.tsx:87` | Alta | ➖ |
| E2 | 🟠 Compras A / `PriceEditForm`: `onDone()` cierra el form **antes** de la action; si falla, no hay snapshot para revertir → el precio editado queda en pantalla aunque la DB lo rechazó. Fix: snapshot previo + `mutatePrices({kind:'update', price:snapshot})` en error. | `PurchasesClient.tsx:3993` | Alta | ➖ |
| E3 | `onItemRecipeChange`: IIFE sin `void` (promesa flotante, posible `no-floating-promises`) y reversión sin `__draftStatus:'failed'` (sin señal visual). | `RevisionWorkspace.tsx:528` | Media | ➖ |
| E4 | Cancelación de grupo en `for...of`: si el ítem N falla, los anteriores quedan cancelados sin revert atómico. | `PurchasesClient.tsx:3677-3682` | Media | ➖ |
| E5 | `window.confirm` nativo en cancelar solicitud/grupo (viola CLAUDE.md). El patrón modal `confirmDeleteId` ya existe en el mismo archivo (`:2185`). | `PurchasesClient.tsx:3659,3675` | Media | ➖ |
| E6 | `pinPriceToBudgetItem` con `catch {}` → traga el error y devuelve `false` sin log; el pin al budget_item puede fallar en silencio (impacto económico potencial: OT sigue con precio viejo). | `compras-a/actions.ts:120` | Media | ➖ |
| E7 | OT / RevisionAnalysisPanel cierra crear/cancelar con `router.refresh()` page-level (9+ queries). Está **documentado como intencional** (reconciliación de IDs temp→reales) y **no es violación** (la prohibición de refresh global es de Compras A), pero es el holdout perf; camino futuro = endpoint acotado tipo `getCaseData`. | `RevisionAnalysisPanel.tsx:718,747,766` | Media | ➖ |
| E8 | `ComprasBApprovalDashboard.handleApprove`: `finally` llama `onReloadCase` aun tras `return` por error; combinado con E1 → desincronización silenciosa. | `ComprasBApprovalDashboard.tsx:273` | Media | ➖ |
| E10 | `lib/usd-rate.ts`: degradación elegante a modo manual (correcto) pero sin "último valor conocido" → muestra `—` en caída de `dolarapi.com` en vez de stale + aviso. Documentado como DEUDA. | `lib/usd-rate.ts:38-46` | Baja | ➖ |
| F1 | OT/RevisionWorkspace: implementación **canónica** de `__draftStatus` (saving→failed→rollback) con retry/dismiss. Modelo a seguir. | `RevisionWorkspace.tsx:280-435` | — | ➕ |
| F2 | Compras B: ciclo `optimistic()→action→reloadCase` centralizado en `runAction` (un solo punto de reconciliación). | `CasePanel.tsx:347-358` | — | ➕ |
| F3 | Shape de error uniforme `{ error: string }` en todas las actions; sin throw/return mezclados; sin leak de info del server. | transversal | — | ➕ |

### Top mejoras del eje

1. **Exponer error de `reloadCase` en Gerencia** (E1): banner inline. Impacto **alto** / riesgo **bajo**.
2. **Snapshot + rollback en `PriceEditForm`** (E2): operación frecuente de Compras A. Impacto **medio-alto** / riesgo **bajo**.
3. **`window.confirm` → modal in-app** (E5, comparte sitios con R5). Impacto **medio** / riesgo **bajo**.
4. **`void` + `__draftStatus:'failed'` en `onItemRecipeChange`** (E3). Impacto **medio** / riesgo **mínimo**.

---

## 4. Supabase / Postgres (ASESOR) — patrones de acceso a datos

**Rating: 7/10** — Riesgos principales bien manejados (RLS uniforme, `fetchAllRows`,
`Promise.all`, RPC que mató el N+1 de cascada); quedan over-fetch org-wide en Compras B/
Gerencia y varios N+1 en paths de carga.

> **Recordatorio §11.1:** esta skill es ASESORA. Las recomendaciones que tocan
> schema/índice/RLS/función PL-pgSQL van marcadas **[REQUIERE MIGRACIÓN — diagnóstico,
> no aplicar]** y **no** deben implementarse fuera del flujo de migraciones
> (`scripts/db/apply_migration.py`). Las mejoras del lado app (cómo se arma la query en
> TS) son recomendables directamente.

### Hallazgos

| # | Hallazgo | Ubicación | Sev | Ámbito |
|---|---|---|---|---|
| P3 | Over-fetch org-wide: Compras B y Gerencia traen **todos** los `budget_items`/`purchase_quote_options` de la org sin filtrar por revisión visible (documentado como deuda en `PERFORMANCE_AUDIT.md`). Crece O(N_revisiones). Fix app: derivar `typology_ids`/`case_ids` visibles y `.in(...)`. | `compras-b/page.tsx:80-93`, `gerencia/page.tsx:61-82` | Alta | APP |
| P1 | La página de revisión pre-computa precio de **todas** las recetas de la org (28 RPCs `compute_recipe_unit_price` en `Promise.all`), no solo las usadas en la revisión. Fix app: separar pinneadas (siempre) de catálogo no-usado (lazy on-demand). | `.../[revisionId]/page.tsx:523-542` | Alta | APP |
| P2 | `compras-a/page.tsx` arma árboles de cascada para cada seed incl. solicitudes `resolved` que ya no necesitan árbol interactivo. Fix app: filtrar seeds por status de cabecera. | `compras-a/page.tsx:194-199` | Alta | APP |
| P4 | `collectLeafPendingComponents`: N+1 recursivo (1+ queries por componente por nivel) dentro de `createPriceReviewRequest`. Fix app: pre-cargar componentes + `supplier_prices` en batch y resolver en memoria. | `.../[revisionId]/actions.ts:1071-1157` | Alta | APP + **[REQUIERE MIGRACIÓN]** (RPC análoga a `compute_composite_cascade` orientada a "qué falta") |
| P5 | `pinPriceToBudgetItem`: 4 queries seriales (budget_item→typology→level→revision) por ítem, dentro de loop. Fix app: 1 join anidado PostgREST o batch `.in('id', ...)`. | `compras-a/actions.ts:51-123` | Media | APP |
| P6 | `takeRecipeSnapshots`: loop **serial** (no `Promise.all`) de `compute_recipe_unit_price` al enviar revisión + cadena secuencial de 3 queries previas. | `.../flowActions.ts:106-130` | Media | APP |
| P7 | `setDefaultRecipe`: dos UPDATEs sin transacción ACID (PostgREST no envuelve) → falla entre ambos deja el compuesto sin `is_default`. | `recetas/actions.ts:193-224` | Media | APP / **[REQUIERE MIGRACIÓN]** si se mueve a RPC |
| P8 | `reorderComponents`: 1 UPDATE por componente en loop (10 round-trips para 10 componentes). | `recetas/actions.ts:1332-1352` | Media | APP / **[REQUIERE MIGRACIÓN]** si RPC con `UNNEST` |
| P9 | `applyAutoRule`/`applyEquilibrioRule`: upsert por ítem en loop (50-100 round-trips en caso grande). Fix app: un solo `.upsert(rows, {onConflict})`. | `compras-b/actions.ts:269-335,337-404` | Media | APP |
| P10 | `saveQuoteOption` con siblings: upsert por hermano en loop. Fix app: batch. | `compras-b/actions.ts:157-163` | Baja | APP |
| P11 | `getRecipeUsage`: join 5 niveles sin `fetchAllRows` → truncado a 1000 si una receta es muy usada (improbable hoy). | `recetas/actions.ts:332-348` | Baja | APP |
| F1 | RPC `compute_composite_cascade` (mig 046): árbol anotado en 1 round-trip (~6.8s→~223ms). La intervención de perf más impactante del proyecto. | `compras-a/actions.ts:1278-1296` | — | ➕ |
| F2 | `fetchAllRows` sistemático en todos los listados que pueden superar 1000 filas. | `*/page.tsx` | — | ➕ |
| F3 | `Promise.all` en todos los page loaders — cero waterfalls de lectura. | `*/page.tsx` | — | ➕ |
| F4 | RLS uniforme `is_org_member(organization_id)` + validación explícita de `orgId` en actions; `maybeSingle()` para lookups opcionales. | `lib/supabase/server.ts:44-60` | — | ➕ |

### Top mejoras del eje

1. **[APP] Scoping de `budget_items`/`quote_options` por revisión visible** (P3): elimina el crecimiento O(N_revisiones). Impacto **alto** / riesgo **bajo**.
2. **[APP] Acotar `pinnedRecipeIds` a recetas usadas + lazy del resto** (P1): evita 20-28 RPCs de relleno en la carga. Impacto **alto** / riesgo **bajo**.
3. **[APP] Batch del waterfall de `pinPriceToBudgetItem`** (P5): toca la latencia de `addSupplierPrice`. Impacto **medio** / riesgo **bajo**.
4. **[APP] Batch de upserts** en `applyAutoRule`/`applyEquilibrioRule`/`saveQuoteOption` (P9, P10). Impacto **medio** / riesgo **bajo**.
5. **[REQUIERE MIGRACIÓN — diagnóstico]** RPC para `collectLeafPendingComponents` (P4): elimina 20-30 queries seriales. Impacto **alto** / riesgo **medio** (vía flujo de migraciones, NO aplicar aquí).

---

## 5. Frontend design — consistencia de UX/UI entre paneles

**Rating: 5.5/10** — Las fuentes visuales de estado están bien centralizadas, pero la
capa visual acumula divergencias accionables: dos paletas de acción primaria conviven,
no hay biblioteca de componentes real más allá del shell, y la tipografía no tiene
escala fija (proliferan tamaños en píxeles arbitrarios).

### Mapa de inconsistencias (elemento × panel)

| Elemento | Compras A | Compras B | Gerencia | Catálogo | OT / Workspace | Solicitudes |
|---|---|---|---|---|---|---|
| **Apertura/cierre paneles** | Drawer `fixed inset-0 z-50` sin animación | Panel central embebido | "Modo foco" full-screen (≠ drawer) | Tab inline | 3 drawers + modo foco | Tab interna del drawer |
| **Focus** | `autoFocus` solo en nuevo precio | sin `autoFocus` | sin `autoFocus` | sin `autoFocus` | `autoFocus` consistente en forms inline | sin focus trap |
| **Acción primaria "nuevo"** | `+ Nuevo ítem` con `BTN` (gray-900) | `+ Nuevo bloque` (blue-600) | `+ Agregar ajuste` (div clickable) | `+ Agregar` con `BTN` (gray-900) | `+ Nuevo nivel/...` (gray-900) | — |
| **Colapso columnas** | no | no | "modo foco" (≠ colapso) | no | único con `navCollapsed` (ad-hoc) | — |
| **Tipografía** | `text-xs/[10px]/[11px]/sm` | `[9px]/[11px]/[13px]` | `[10px]/sm/xl/base` | `sm/[10px]` (más limpio) | `[10px] tracking-widest` (diverge) | `xs/[10px]/[11px]` |
| **Densidad** | alta | alta | media | baja (admin) | la más alta | media |
| **Señal estado precio** | ✅ `TONE_BADGE_CLASS` | sin badge de madurez | dot de proyecto (≠ semántica) | n/a | ✅ `TONE_*` | ✅ `TONE_BADGE_CLASS` |
| **Botón/Modal/Tabs base** | `BTN/IN/SEL` locales + 2 modales inline | `<Tab>` local + blue-600 | sin base | `BTN/IN/SEL` **duplicados** de Compras A | Modales locales + `CompositeTooltip` | consume los de Análisis |

### Hallazgos

| # | Hallazgo | Ubicación | Sev | Signo |
|---|---|---|---|---|
| FD1 | Cero biblioteca de componentes base: `components/` solo tiene shell (AppShell/Sidebar/Header/Logout). No hay Button/Modal/Badge/Input/Tooltip/Tabs. El objetivo "cambiar el componente una vez" es hoy imposible (un botón = 8 archivos). | `components/` | Alta | ➖ |
| FD2 | Acción primaria bifurcada: gray-900 (Compras A/OT/Catálogo) vs blue-600 (Compras B); `CompositeEditorClient` mezcla ambos. Dos "marcas" sin razón semántica. | transversal | Alta | ➖ |
| FD3 | Tipografía sin escala: 10 tamaños distintos en uso (`[9px]`…`xl`), `tracking-wider` vs `tracking-widest` sin criterio. Los `text-[Npx]` rompen la futura capa de tokens. | transversal | Alta | ➖ |
| FD4 | Modales: 3 implementaciones (`ModalOverlay` en CompositeEditor, inline en Purchases, drawer en Análisis), ninguna con focus trap ni `role="dialog"`/`aria-modal`. | `CompositeEditorClient:1015`, `PurchasesClient:2455`, `RevisionAnalysisPanel:868` | Alta | ➖ |
| FD5 | Tabs: 4 implementaciones; `RevisionAnalysisPanel` usa **indigo** como activo (≠ gray-900 del resto). | transversal | Media | ➖ |
| FD6 | Señal de estado de precio ausente en Compras B/Gerencia (MASTER_PLAN §5). Si no aplica en esos flujos, declararlo como excepción §1. | `CasePanel`, `ProjectDashboard` | Media | ➖ |
| FD7 | Constantes `IN/SEL/BTN` idénticas duplicadas Compras A↔Catálogo (anti-patrón §7 en versión visual). | `PurchasesClient:249-252` vs `CatalogClient:35-37` | Media | ➖ |
| FD8 | Sin focus trap en modales; `aria-label` solo en 2 elementos de toda la app. `<dialog>` nativo lo resolvería sin deps. | transversal | Media | ➖ |
| FD9 | Colapso de paneles solo en OT (`navCollapsed`), ad-hoc; sin patrón transversal. | `RevisionWorkspace:107,951` | Media | ➖ |
| FD11 | Acento `text-indigo-600` en botón "Análisis" del header OT, único acento de color (≠ gray-900). | `RevisionWorkspace:828` | Baja | ➖ |
| FD12 | Pluralización manual `{n} ítem{n!==1?'s':''}` repetida; candidato a `lib/format.plural`. | transversal | Baja | ➖ |
| FORT1 | `lib/priceMaturity.ts` como fuente única de señal de estado (`TONE_BADGE/DOT/TEXT_CLASS`) — la mejor decisión de diseño visual; cumple MASTER_PLAN §5. | `lib/priceMaturity.ts` | — | ➕ |
| FORT2 | `lib/priceRequests.ts` como vocabulario canónico de workflow (labels/styles) replicado OT↔Compras. | `lib/priceRequests.ts` | — | ➕ |
| FORT3 | Shell cromático coherente (grises sin acentos, nav activa consistente). | `Sidebar/AppShell/Header` | — | ➕ |

### Propuesta de lenguaje de diseño común (orden de ataque)

1. **`components/ui/Button.tsx`** (variants primary/secondary/ghost/danger) + **`Badge.tsx`** (wrap de `TONE_BADGE_CLASS`). Unifica FD2/FD7. Impacto **alto** / riesgo **bajo** (aditivo).
2. **`lib/ui-classes.ts`** — mover `IN/SEL/BTN` a fuente única (prerequisito de Button). Impacto **medio** / riesgo **muy bajo**.
3. **`components/ui/Tabs.tsx`** — extraer el `<Tab>` de CasePanel; normalizar indigo→gray-900 (FD5). Impacto **medio** / riesgo **bajo**.
4. **`components/ui/Modal.tsx`** basado en `<dialog>` nativo (focus trap + `aria-modal` sin deps); promover `ModalOverlay` como semilla (FD4/FD8). Impacto **alto** / riesgo **medio**.
5. **Escala tipográfica** en `tailwind.config` (5 pasos) + unificar tracking (FD3). Aditivo; preparación de tokens. Impacto **alto a largo plazo** / riesgo **bajo**.

> Ninguna de estas propuestas toca schema, precios, RLS ni flujos de mutación. El único
> riesgo es E2E que seleccione por `className`; los specs actuales usan `data-testid`,
> lo que hace segura la migración visual.

---

## 6. Sección transversal — solapamientos y temas de mayor impacto

### 6.1 Archivos señalados por varias skills (hotspots)

| Archivo | React | API | Error | Postgres | Frontend | Lectura |
|---|---|---|---|---|---|---|
| `compras-a/PurchasesClient.tsx` | R1,R3,R6,R10 | — | E2,E4,E5 | — | FD2,FD4,FD7 | **Hotspot #1.** Monolito 4188 líneas: tamaño (React), reversión optimista (Error), componentes/estilos duplicados (Frontend). Fragmentarlo habilita los otros fixes. |
| `compras-b/CasePanel.tsx` | R2 | — | E9 | (P9 vía actions) | FD2,FD5 | **Hotspot #2.** 2830 líneas; ya pendiente de partir (CURRENT_STATE §8.6). |
| `*/actions.ts` (auth + rollup) | — | A1,A2,A10 | E6 | P5 | — | Duplicación de auth/rollup + `cancelled_at` + waterfall de pin: 3 skills convergen en "fuente única + batch". |
| `RevisionWorkspace.tsx` / `RevisionAnalysisPanel.tsx` | R4,R8 | — | E3,E7 | P1,P6 | FD9,FD11 | `router.refresh` de OT: React y Error coinciden en "debounce + endpoint acotado", **sin** quitarlo de golpe ni violar la regla de Compras A. |
| `gerencia/*` | R7,R9 | — | E1,E8 | P3 | FD6 | Reversión optimista tragada (Error) + over-fetch (Postgres) + flicker (React). |

### 6.2 `window.confirm` — triple coincidencia

R5 (React) + E5 (Error) marcan los mismos 4 sitios (`PurchasesClient:3659,3675`,
`CatalogClient:508`, `SubcategoryComputeSection:1213`). Es violación directa del
`CLAUDE.md` y el patrón modal correcto **ya existe** en el repo (`CompositeEditorClient:289`,
`PurchasesClient:2185`). Corrección de bajo riesgo y alto cumplimiento.

### 6.3 Duplicación vs MASTER_PLAN §7 (fuente única)

Tres instancias convergentes que el §7 prohíbe explícitamente:
- **Auth** (A1): 4-5 helpers `getCtx/getOrgId/getAuth`.
- **Rollup de solicitud** (A2): 3 implementaciones con reglas distintas (+ bug `cancelled_at` A10).
- **Normalización de identidad** (A3): `normalizeDesignation` local vs `normalizeIdentity`.
- **Versión visual** (FD7): `IN/SEL/BTN` duplicados.

El proyecto resolvió ejemplarmente las fuentes únicas de **precio/madurez/texto** (`lib/`),
pero quedan estos cuatro nichos sin centralizar. Encajan en el "plan de invariantes"
declarado en CURRENT_STATE §7.

### 6.4 `router.refresh` global — estado real

Aclaración importante para no malinterpretar: la prohibición de `router.refresh` global es
**específica de Compras A** (eliminada en mig 046). OT lo conserva **declarado como
intencional** para reconciliar IDs temp→reales (RevisionAnalysisPanel) y en el Realtime
(RevisionWorkspace). **No es una violación del Master Plan.** Es el último holdout del
patrón y comparte el costo perf (re-fetch de 9-13 queries). El camino correcto —que
ninguna mejora de este informe contradice— es **debounce + endpoint acotado tipo
`getCaseData`**, NO reintroducir el patrón en otros módulos ni quitarlo abruptamente.

### 6.5 Temas de mayor impacto/riesgo (consolidado)

1. 🔴 **Snapshot comercial truncable** (A5): único hallazgo con riesgo de **datos
   incorrectos en un artefacto comprometido con el cliente**. Toca §11 → revisar con el
   usuario; el fix (scope de la query) no cambia valores ni schema.
2. 🟠 **Reversión optimista incompleta** (E1, E2): viola MASTER_PLAN §6; deja estados
   fantasma sin aviso. Fixes app-side, bajo riesgo.
3. 🟠 **Monolitos** (R1, R2): deuda de mantenibilidad que además bloquea otros fixes.
4. 🟠 **Duplicación §7** (A1, A2, A3): vector de divergencia silenciosa; encaja en invariantes.
5. 🟡 **Sin componentes base** (FD1): bloquea el objetivo declarado de la capa visual.
6. 🟡 **Over-fetch / N+1** (P1, P3, P4, P5): perf que crece con los datos; fixes app-side.

---

## 7. Lista final de mejoras priorizadas

> Diagnóstico. Ninguna fue aplicada. Orden sugerido por relación impacto/riesgo.

### Prioridad 1 — Correctness (hacer primero)

| # | Mejora | Origen | Impacto | Riesgo | Nota |
|---|---|---|---|---|---|
| 1 | Filtrar `budget_items` por revisión en `approveRevisionForClient` (`.in('typology_id', typIds)`) | A5 | **Alto** | Bajo | **§11: revisar con el usuario** (toca snapshot comercial). El fix evita truncado, no cambia valores. |
| 2 | Exponer error de `reloadCase` en Gerencia (banner inline, no refresh global) | E1 | **Alto** | Bajo | |
| 3 | Snapshot + rollback en `PriceEditForm` (Compras A) | E2 | Medio-alto | Bajo | |
| 4 | Setear `cancelled_at` en `cancelPriceRequestItem` + consolidar rollup | A2,A10 | **Alto** | Medio | Bug latente de estado de solicitud. |
| 5 | Reemplazar los 4 `window.confirm` por el modal in-app existente | R5,E5 | Medio | Bajo | Cumplimiento CLAUDE.md. |

### Prioridad 2 — Fuente única / consistencia (§7)

| # | Mejora | Origen | Impacto | Riesgo |
|---|---|---|---|---|
| 6 | Unificar helper de auth → `lib/auth/getActionCtx.ts` | A1 | **Alto** | Bajo |
| 7 | Eliminar `normalizeDesignation` local → `normalizeIdentity` | A3 | **Alto** | Bajo |
| 8 | `ActionResult<T>` compartido (anotar tipos, sin tocar lógica) | A7 | Medio | Bajo |
| 9 | Mover `IN/SEL/BTN` a fuente única (`lib/ui-classes.ts`) | FD7 | Medio | Muy bajo |

### Prioridad 3 — Mantenibilidad / React

| # | Mejora | Origen | Impacto | Riesgo |
|---|---|---|---|---|
| 10 | Fragmentar `PurchasesClient.tsx` (~8 archivos) | R1 | **Alto** | Bajo |
| 11 | Partir `CasePanel.tsx` (ya pendiente, CURRENT_STATE §8.6) | R2 | **Alto** | Bajo |
| 12 | Memoizar lookups estáticos (Compras A, RequestsSection) | R3,R10 | Medio | Muy bajo |
| 13 | `void` + `__draftStatus:'failed'` en `onItemRecipeChange`; sacar `FilterBar` del render | R4,R6,E3 | Medio | Bajo |
| 14 | Lazy initializer de localStorage en Gerencia (anti-flicker) | R9 | Bajo | Muy bajo |
| 15 | Accesibilidad mínima (aria-label/expanded en botones icónicos) | R11 | Medio | Muy bajo |

### Prioridad 4 — Performance (app-side; sin migración)

| # | Mejora | Origen | Impacto | Riesgo |
|---|---|---|---|---|
| 16 | Scoping de `budget_items`/`quote_options` por revisión (Compras B/Gerencia) | P3 | **Alto** | Bajo |
| 17 | Acotar `pinnedRecipeIds` + lazy del catálogo no-usado | P1 | **Alto** | Bajo |
| 18 | Batch del waterfall de `pinPriceToBudgetItem` (join anidado) | P5 | Medio | Bajo |
| 19 | Batch de upserts en `applyAutoRule`/`applyEquilibrioRule`/`saveQuoteOption` | P9,P10 | Medio | Bajo |
| 20 | Filtrar seeds de cascada por status de cabecera (Compras A page) | P2 | Medio | Bajo |
| 21 | Debounce del Realtime `router.refresh` en OT (sin quitarlo) | R8 | Medio | Bajo |

### Prioridad 5 — Diseño visual (preparación de la capa final)

| # | Mejora | Origen | Impacto | Riesgo |
|---|---|---|---|---|
| 22 | `components/ui/Button` + `Badge` | FD1,FD2 | **Alto** | Bajo |
| 23 | `components/ui/Tabs` (normalizar indigo→gray-900) | FD5 | Medio | Bajo |
| 24 | `components/ui/Modal` basado en `<dialog>` (focus trap + aria) | FD4,FD8 | **Alto** | Medio |
| 25 | Escala tipográfica en `tailwind.config` + unificar tracking | FD3 | Alto (largo plazo) | Bajo |

### Prioridad 6 — Solo diagnóstico (NO aplicar — requiere migración / decisión de producto)

| # | Mejora | Origen | Nota |
|---|---|---|---|
| D1 | RPC para `collectLeafPendingComponents` (hojas sin oficial) | P4 | **[REQUIERE MIGRACIÓN]** — flujo `apply_migration.py`, con aprobación. |
| D2 | `setDefaultRecipe`/`reorderComponents` atómicos vía RPC | P7,P8 | **[REQUIERE MIGRACIÓN]** — solo si se decide. |
| D3 | Caché de último USD rate conocido (stale + aviso) | E10 | Decisión de producto (deuda documentada). |
| D4 | Señal de madurez en Compras B/Gerencia o declararla excepción §1 | FD6 | Decisión de producto. |

---

## Apéndice — Notas de verificación

Hallazgos verificados leyendo el código directamente (no solo reportados por el análisis):

- **A5 ✓** `flowActions.ts:241-243`: `budget_items` filtra solo por `organization_id`, sin `revision_id` ni `fetchAllRows`; el filtro de revisión es JS post-fetch (`:269`). Confirmado el riesgo de cap 1000.
- **A10 ✓** `compras-a/actions.ts:812`: `update({ status:'cancelled' })` sin `cancelled_at`. (El impacto exacto depende de `rollupPriceRequest`, que el análisis reporta filtrando por `!cancelled_at` — recomendado confirmar al implementar.)
- **E1 ✓** `GerenciaClient.tsx:87`: `if ('error' in r) return;` sin feedback.
- **A3 ✓** `.../[revisionId]/actions.ts`: `normalizeIdentity` importado (`:8`, usado `:38`) coexiste con `normalizeDesignation` local (`:24`, usado `:567`,`:594`).

Los demás hallazgos provienen del análisis por skill con referencias `archivo:línea`; no
todos fueron verificados línea por línea. Antes de implementar cualquier mejora conviene
confirmar el sitio exacto.

*Fin del informe. Documento diagnóstico — no se modificó código, schema ni datos.*

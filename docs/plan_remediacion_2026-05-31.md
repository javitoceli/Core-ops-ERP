# Plan de Remediación — Core Ops ERP

> **Esto es un PLAN. NO se aplicó ningún cambio de código, schema, migración ni
> commit.** Convierte el diagnóstico de `docs/analisis_skills_2026-05-31.md` en una
> secuencia de **tandas chicas y manejables** (no big-bang), en orden de ejecución
> sugerido. Cada tanda se ejecuta, valida y commitea por separado.

**Goal:** remediar de forma incremental los hallazgos del informe diagnóstico, sin
violar el criterio canónico (Master Plan / CLAUDE.md / fuentes únicas).

**Arquitectura del plan:** 5 fases (A correctness → B invariantes/fuente única →
C mantenibilidad/React → D performance app-side → E accesibilidad/diseño visual),
más un bloque de **pendientes de decisión del usuario** (migración / producto) que
NO se planifica para ejecución automática.

**Tech stack:** Next.js 15 (App Router) · React 19 · TypeScript strict (sin `any`) ·
Tailwind nativo · Supabase (Postgres + RLS) · Server Actions · Playwright E2E.

---

## Nota de método (desvío declarado respecto del default de Superpowers)

La skill `writing-plans` propone por defecto **TDD estricto** y pasos de **2-5 min con
código completo en cada paso**. El `CLAUDE.md §0` del proyecto **tiene prioridad** y
establece: TDD estricto NO obligatorio; los tests se deciden **por tanda**; no hay gate
"sin test no se mergea". Por eso este plan usa **granularidad de tanda**, no de micro-paso,
y cada tanda declara explícitamente **qué se testea** (caso por caso). Se conserva del
método: rutas exactas, comandos de validación, ausencia de placeholders y self-review.

## Reglas transversales para TODAS las tandas

- **Lectura previa obligatoria** (CLAUDE.md §1): releer la sección del `MASTER_PLAN.md`
  que aplica antes de tocar código.
- **No reintroducir `router.refresh` global** (prohibición específica de Compras A,
  mig 046). En OT es intencional y se conserva; solo se le agrega **debounce** (T7).
- **Nada de schema/estados/precios fuera del flujo de migraciones** (§11 / §11.1). Los
  ítems que lo requieren están en "Pendientes de decisión", NO en las tandas.
- **Optimistic UI obligatorio** en toda mutación; reversión al snapshot + error inline
  ante fallo del server (Master Plan §6).
- **Validación de cierre** (CLAUDE.md §5), con el **dev server bajado** (Regla 16; el
  usuario levanta el dev server él mismo):
  ```bash
  npm run lint
  npx tsc --noEmit
  npm run build
  npm run test:e2e -- <spec(s) relevantes de la tanda>
  ```
- **Commit batched al cierre de la tanda** (uno por tanda), formato `CLAUDE.md §14`
  (`tipo(area): título`, sin atribución a IA).
- **Revisión al cierre**: correr `guardian-master-plan` y `seguridad-liviano` sobre el
  **diff de la tanda** (a pedido explícito, como indica su contrato de uso). Si
  cualquiera marca una desviación del Master Plan o un problema de aislamiento por
  organización, frenar y corregir antes de commitear.
- **Alcance acotado** (CLAUDE.md §7): si una tanda obliga a tocar algo fuera de su área,
  declararlo; no arreglar de más.

---

## Saneo del plan (2026-05-31, post-verificación)

> Este plan se **saneó** según `docs/verificacion_informe_2026-05-31.md` (verificación del
> informe contra el código real). Cambios respecto de la versión original:
> - **E2 y E9 eliminados** (falsos positivos).
> - **T2** = E1 + E8 + **E4** (E4 decidido por el usuario: *parcial + aviso*; ver T2).
> - **T7**: E3 reducido a "agregar `void`" (el `__draftStatus:'failed'` ya existe); R8 baja
>   de prioridad (el `router.refresh` ya está guardado por filtro de IDs).
> - **T9**: nombres de componentes **reales** (el plan original citaba nombres inexistentes).
> - **T10**: **P1 resuelto sin cambio** (la precarga B6 es diseño deliberado; NO lazy-load).
> - **T13/T14/T16**: FD2/FD5/FD11 son **transversales** (no el mapeo modular del informe).

---

## Tabla resumen (orden de ejecución)

| # | Fase | Tanda | Resuelve (informe) | Tipo | Riesgo | Gate |
|---|---|---|---|---|---|---|
| **T1** | A | Snapshot comercial: scope de `approveRevisionForClient` | A5 | Cambio de scope de query | **Medio (sensible §11)** | 🚦 **OK explícito del usuario** |
| **T2** | A | Reversión optimista faltante + cancelación parcial con aviso | E1, E8, E4 | Cambio de comportamiento | Bajo | — |
| **T3** | A | `window.confirm` → modal in-app | R5/E5 | Cambio de comportamiento (UI) | Bajo | — |
| **T4** | B | Contrato de server actions: auth único + `ActionResult<T>` | A1, A7 | Refactor preserva comportamiento | Medio (amplitud) | — |
| **T5** | B | Rollup de solicitud + `cancelled_at` consolidados | A2, A10 | Refactor + fix de bug | Medio | — |
| **T6** | B | Normalización de identidad + helper subcategoría + constantes visuales | A3, A6, FD7 | Refactor preserva (A3 endurece dedup) | Bajo | — |
| **T7** | C | Higiene de hooks/render (sin reestructurar) | R3, R6, R10, R7, R9, R4, E3, R8, FD12 | Refactor preserva (E3/R9 mejoran señal) | Bajo | — |
| **T8** | C | Fragmentar `PurchasesClient.tsx` | R1 | Refactor preserva comportamiento | Medio (archivo grande) | — |
| **T9** | C | Partir `CasePanel.tsx` | R2 | Refactor preserva comportamiento | Medio (archivo grande) | — |
| **T10** | D | Scoping de queries en `page.tsx` | P3, P2 (P1 = sin cambio) | Cambio de comportamiento (acota datos) | Medio (verificar no falte data) | — |
| **T11** | D | Batching / hardening de server actions | A4, P5, P6, A8, P9, P10, P11, A9, A12, E6 | Refactor preserva comportamiento | Bajo-Medio | — |
| **T12** | E | Accesibilidad mínima | R11, FD8 (aria) | Cambio aditivo | Muy bajo | — |
| **T13** | E | `Button` + `Badge` base | FD1, FD2, FD11 | Refactor visual incremental | Bajo | — |
| **T14** | E | `Tabs` unificado (indigo→gray-900) | FD5 | Refactor visual | Bajo | — |
| **T15** | E | `Modal` base `<dialog>` + focus trap | FD4, FD8 | Refactor visual | Medio | — |
| **T16** | E | Escala tipográfica + tracking | FD3 | Aditivo (config) | Bajo | — |
| **—** | P | Pendientes de decisión del usuario | P4, P7, P8, E10, FD6, FD9, E7 | **No ejecutar** | — | 🚦 Decisión/migración |

**Dependencias clave de orden:**
- T1 está **gateada** por OK del usuario; **no bloquea** a las demás (toca solo
  `flowActions.ts`). Si el OK demora, T2+ avanzan y T1 se inserta cuando se apruebe.
- T8 (fragmentar Compras A) va **después** de las tandas de correctness/higiene de
  Compras A (T2, T3, T7) para no rehacer esos fixes durante el corte. La fragmentación
  es mecánica y relocaliza código ya corregido.
- T13 (Button/Badge) depende de T6 (constantes visuales movidas a `lib/ui-classes`).
- T15 (Modal) se apoya en el patrón modal que T3 ya consolidó.

---

# FASE A — Correctness app-side (hacer primero)

## T1 — Snapshot comercial: scope de `approveRevisionForClient` 🚦

> **GATE — área sensible §11.** Esta tanda toca la **generación del snapshot comercial**
> (artefacto comprometido con el cliente). Aunque el fix es **solo de scope de la query**
> (no cambia valores, fórmulas ni schema), **requiere OK explícito del usuario antes de
> ejecutar**. Presentar el diff y el razonamiento; no commitear sin aprobación.

**Resuelve:** A5 (verificado ✓).

**Alcance:**
- Modify: `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/flowActions.ts:241-244`

**Problema:** la query de `budget_items` filtra solo por `organization_id` (sin
`revision_id`, sin `fetchAllRows`) y descarta lo ajeno a la revisión en JS post-fetch
(`:269`) → **cap silencioso de 1000 filas**: con una org de >1000 `budget_items`, el
snapshot comercial se genera **truncado** sin error visible.

**Tipo:** cambio de scope de query (acota datos que ya se descartaban en JS). No cambia
la lógica de cálculo ni los importes para revisiones bajo el cap.

**Pasos:**
1. `typIds` ya se computa en el mismo `Promise.all` (de `budget_typologies` filtradas por
   los niveles de la revisión). Agregar `.in('typology_id', typIds)` a la query de
   `budget_items` para traer solo los ítems de la revisión.
2. Verificar que el filtro JS post-fetch (`if (!lvlMult.has(lvlId)) continue`) quede
   redundante pero inofensivo (dejarlo como defensa o removerlo si queda claramente
   cubierto; declarar la decisión en el commit).
3. Confirmar que ninguna otra rama dependa del fetch org-wide.

**Testing de la tanda (recomendado — esta tanda lo amerita por ser dato comercial):**
- Test focal que apruebe una revisión conocida y compare **totales del snapshot
  (materialsCost / laborCost / directCost)** antes vs. después del cambio → deben ser
  **idénticos** para una revisión con <1000 ítems (prueba de no-regresión).
- Caso de borde (si hay datos): org con >1000 `budget_items` repartidos en varias
  revisiones → el snapshot de una revisión chica NO debe incluir ítems de otras y NO
  debe truncar.

**Qué validar:** `lint` + `tsc` + `build`; `npm run test:e2e -- gerencia` (Gerencia
consume el snapshot) y el flujo de aprobar-para-cliente si está cubierto; smoke manual
de "aprobar revisión" comparando el total mostrado.

**Riesgo:** Medio — el fix es chico, pero el área es sensible; la prueba de no-regresión
de totales es la red de seguridad.

**Cierre:** commit `fix(oficina-tecnica): acotar budget_items por revisión en el snapshot comercial`
+ `guardian-master-plan` y `seguridad-liviano` sobre el diff. **No commitear sin OK.**

---

## T2 — Reversión optimista faltante

**Resuelve:** E1 (✓), E8, **E4** (decidido por el usuario). (Master Plan §6: ante fallo
del server, revertir/avisar inline.)

> **Saneado:** **E2 eliminado** — falso positivo verificado (`PriceEditForm` actualiza la
> lista **sólo tras la confirmación del server**: no hay valor optimista pre-confirmación
> que revertir; §6 ya satisfecho). **E4 NO es pendiente:** el usuario decidió **parcial + aviso**.

**Alcance:**
- Modify: `app/dashboard/gerencia/GerenciaClient.tsx:85-93` (`reloadCase`)
- Modify: `app/dashboard/gerencia/ComprasBApprovalDashboard.tsx:252,273` (`handleApprove` / reload)
- Modify: `app/dashboard/compras-a/PurchasesClient.tsx:3669-3683` (`handleCancelGroup` — E4)

**Pasos:**
1. **E1/E8 — Gerencia:** en `reloadCase`, reemplazar `if ('error' in r) return;` por
   exponer el error en estado local y renderizar un **banner inline** ("Error al
   sincronizar — recargá la página"). Reutilizar el patrón de banner de error ya presente
   en `ComprasBApprovalDashboard` (`error && <div…>`). En `ComprasBApprovalDashboard`,
   envolver `await onReloadCase(...)` del `finally` en try/catch y mostrar el banner si
   falla. **No usar `router.refresh` global.**
2. **E4 — cancelar grupo (PARCIAL + AVISO, decisión del usuario):** en `handleCancelGroup`,
   recolectar el resultado de cada `cancelPriceRequestItem`. Los ítems que se cancelan bien
   **quedan cancelados** (NO revertir los exitosos). **No abortar al primer error:** intentar
   TODOS y juntar cuál(es) falló. Si hubo fallas, mostrar un aviso inline claro indicando
   **qué ítem(s) NO se cancelaron** (para reintentar). E4 ya NO es pendiente de decisión.

**Tipo:** cambio de comportamiento (surfacing de error de sync + cancelación parcial con aviso).

**Testing de la tanda:** sin test automatizado nuevo obligatorio; validación por E2E
existentes + smoke manual de un path de error forzado en Gerencia (reload que falla) y en
la cancelación de grupo de Compras A (forzar fallo de un ítem y ver el aviso de cuál no se canceló).

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- gerencia compras-a compras-b`.

**Riesgo:** Bajo — cambios localizados, sin tocar lógica de datos.

**Cierre:** commit `fix(optimistic): revertir y avisar inline ante fallo del server en Gerencia y Compras A`
+ guardian + seguridad-liviano.

---

## T3 — `window.confirm` → modal in-app

**Resuelve:** R5 / E5 (4 sitios). Cumplimiento `CLAUDE.md` (prohibido `window.confirm`).

**Alcance:**
- Create: `components/ui/useConfirmModal.tsx` (hook + modal reutilizable, semilla = patrón
  de `CompositeEditorClient.tsx:289` / `PurchasesClient.tsx:2185`)
- Modify: `app/dashboard/compras-a/PurchasesClient.tsx:3659,3675`
- Modify: `app/dashboard/catalogo/CatalogClient.tsx:508`
- Modify: `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection.tsx:1213`

**Pasos:**
1. Extraer el patrón de confirmación existente a `useConfirmModal` (estado `confirmState`
   + componente de modal con 2 botones; SVG inline, sin deps nuevas).
2. Reemplazar cada `window.confirm(...)` por `await confirm({ title, message })`.
3. Mantener los textos de confirmación actuales.

**Tipo:** cambio de comportamiento (UI), sin tocar datos.

**Testing de la tanda:** E2E existentes deben seguir pasando; si algún spec dependía del
diálogo nativo (improbable, usan `data-testid`), ajustar el locator al modal nuevo.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- catalogo compras-a compuestos-en-revision`.

**Riesgo:** Bajo.

**Cierre:** commit `fix(ui): reemplazar window.confirm por modal in-app (useConfirmModal)`
+ guardian + seguridad-liviano.

---

# FASE B — Invariantes / fuente única (§7)

> Bloque de **invariantes**: centralizar las cuatro duplicaciones que el Master Plan §7
> prohíbe (auth, rollup, normalización de identidad, constantes visuales) + el helper de
> subcategoría duplicado. Encaja con el "plan de invariantes" de CURRENT_STATE §7.

## T4 — Contrato de server actions: auth único + `ActionResult<T>`

**Resuelve:** A1, A7.

**Alcance:**
- Create: `lib/auth/getActionCtx.ts`
- Create: `lib/types/actions.ts` (`ActionResult<T>`)
- Modify (reemplazar helper local de auth): `app/dashboard/oficina-tecnica/recetas/actions.ts:9`,
  `app/dashboard/compras-a/actions.ts:29`, `app/dashboard/compras-b/actions.ts:17`,
  `app/dashboard/oficina-tecnica/[projectId]/actions.ts:12`,
  `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts:123`

**Pasos:**
1. `getActionCtx()` con firma uniforme `Promise<{ supabase, user, orgId } | { error: string }>`
   (sin `React.cache` — los Server Actions son requests separados; ver P12). Una sola query
   a `organization_members`.
2. `type ActionResult<T = void> = { error: string } | ({ success: true } & ...)` en
   `lib/types/actions.ts`.
3. Reemplazar las 5 variantes locales (`getCtx`/`getOrgId`/`getAuth`) por `getActionCtx`.
   Conservar exactamente el mismo shape de retorno de cada action (no cambiar contratos
   con el cliente todavía); anotar el tipo de retorno con `ActionResult<...>` donde sea
   directo, sin reescribir lógica.

**Tipo:** refactor que **preserva comportamiento** (auth resuelve igual; tipos anotados).

**Testing de la tanda:** sin test nuevo; auth toca todos los módulos → validar con suite
amplia.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- smoke compras-a compras-b recetas gerencia`
(o suite completa si hay ventana).

**Riesgo:** Medio por amplitud (toca 5 módulos de actions), pero mecánico.

**Cierre:** commit `refactor(actions): helper de auth único (getActionCtx) y tipo ActionResult`
+ guardian + seguridad-liviano (esta tanda toca aislamiento por organización → la review
de seguridad-liviano es especialmente pertinente).

---

## T5 — Rollup de solicitud + `cancelled_at` consolidados

**Resuelve:** A2, A10 (✓). Corrige bug latente de estado de solicitud.

**Alcance:**
- Modify/centralizar en: `lib/priceRequests.ts` (fuente única OT⇄Compras ya existente)
- Modify: `app/dashboard/compras-a/actions.ts:690-721` (`rollupPriceRequest`),
  `:853-878` (`refreshPriceRequestStatus`), `:806-819` (`cancelPriceRequestItem`)
- Modify: `app/dashboard/oficina-tecnica/recetas/actions.ts:901-916` (versión liviana)

**Pasos:**
1. Definir en `lib/priceRequests.ts` una **única** función de rollup que reciba
   `{ supabase, orgId, requestId }` y compute el status correcto **filtrando**
   `superseded_at` **y** `cancelled_at` (semántica de la versión completa, no la liviana).
2. `cancelPriceRequestItem`: agregar `cancelled_at: new Date().toISOString()` al update
   (hoy solo setea `status:'cancelled'`), para que el rollup lo cuente como no-vivo.
3. Reemplazar las 3 implementaciones por llamadas a la función única.

**Tipo:** refactor + **fix de correctness** (transición de estado de la solicitud).

**Testing de la tanda (recomendado):** test de las transiciones de estado del request
(open→resolved→cancelled con ítems superseded/cancelled) — es lógica de estado con un bug
confirmado; merece cobertura focal.

**Qué validar:** `lint`+`tsc`+`build`;
`npm run test:e2e -- solicitudes-ot compras-a avisos-compuestos-solicitudes`.

**Riesgo:** Medio — toca transiciones de estado de solicitudes (no de precios).

**Cierre:** commit `fix(solicitudes): rollup único en lib/priceRequests y cancelled_at en cancelPriceRequestItem`
+ guardian + seguridad-liviano.

---

## T6 — Normalización de identidad + helper subcategoría + constantes visuales

**Resuelve:** A3 (✓), A6, FD7.

**Alcance:**
- Modify: `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts:24`
  (eliminar `normalizeDesignation` local; usar `normalizeIdentity` ya importado en `:8`;
  actualizar usos en `:567`,`:594`)
- Create: `lib/catalogHelpers.ts` (helper único `findOrCreateSubcategory`)
- Modify: `app/dashboard/catalogo/actions.ts:27-59` y `app/dashboard/compras-a/actions.ts:126-156`
  (consumir el helper único)
- Create: `lib/ui-classes.ts` (`IN`, `SEL`, `BTN` como fuente única)
- Modify: `app/dashboard/compras-a/PurchasesClient.tsx:249-252` y
  `app/dashboard/catalogo/CatalogClient.tsx:35-37` (importar de `lib/ui-classes`)

**Pasos:**
1. **A3:** borrar `normalizeDesignation`; reemplazar sus 2 usos por `normalizeIdentity`.
   Atención: `normalizeIdentity` es **más estricto** → puede cambiar resultados de dedup
   de variantes (mejor unicidad). Verificar el flujo de "ítem manual / variante".
2. **A6:** mover la lógica de `findOrCreateSubcategory`/`findOrCreateSubcat` a
   `lib/catalogHelpers.ts`; ambos módulos la importan.
3. **FD7:** mover `IN/SEL/BTN` a `lib/ui-classes.ts` (prerequisito de T13 `Button`).

**Tipo:** refactor que preserva comportamiento (con la salvedad de A3: endurece dedup —
intencional, alineado a Master Plan §7).

**Testing de la tanda:** validar el dedup de variantes por E2E (composiciones / Compras A)
+ smoke visual de inputs/botones (FD7 es solo mover constantes).

**Qué validar:** `lint`+`tsc`+`build`;
`npm run test:e2e -- composiciones-flujo-completo compras-a catalogo smoke`.

**Riesgo:** Bajo (A3 es el único con cambio semántico; cubierto por la verificación de dedup).

**Cierre:** commit `refactor(invariantes): normalización de identidad, helper de subcategoría y constantes UI a fuente única`
+ guardian + seguridad-liviano.

---

# FASE C — Mantenibilidad / React

## T7 — Higiene de hooks/render (sin reestructurar)

**Resuelve:** R3, R6, R10, R7, R9, R4, E3, R8, FD12. Fixes localizados, sin partir archivos.

**Alcance:**
- Modify: `app/dashboard/compras-a/PurchasesClient.tsx:374-384` (R3 `useMemo` lookups),
  `:2922-2923` (R10 `projectMap`/`revisionMap`), `:2956-2970` (R6 sacar `FilterBar` del render)
- Modify: `app/dashboard/gerencia/ProjectDashboard.tsx:352-368` (R7 `adjAmts` dentro del memo),
  `:100-132` (R9 lazy initializer de localStorage anti-flicker)
- Modify: `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx:514-542`
  (R4 setState funcional para no capturar `itemsState` — estabiliza el callback, no es "stale closure"),
  `:528` (E3 — **sólo agregar `void`** a la IIFE; el `__draftStatus:'failed'` YA está implementado),
  `:136-194` (R8 — debounce del `router.refresh` del Realtime; **prioridad baja**: ya está guardado
  por filtro de IDs relevantes, impacto menor — NO quitarlo)
- Create (opcional): `lib/format.ts` (`plural(n, sing, plur)` — FD12)

**Pasos (cada uno independiente y verificable):**
1. R3/R10: envolver los lookups estáticos en `useMemo([fuente])`.
2. R6: mover `FilterBar` fuera del cuerpo de `RequestsSection` (componente con props
   `filter`/`setFilter`).
3. R7: calcular `adjAmts` dentro del `useMemo(priceSegments)`.
4. R9: inicializar el estado de `localStorage` con lazy initializer de `useState`
   (guard `typeof window`); eliminar el `useEffect` de lectura + `hydratedRef`.
5. R4: leer el snapshot dentro de `setItemsState(prev => ...)`; sacar `itemsState` del
   dep array del `useCallback` (estabiliza el callback; el encuadre "stale closure" del
   informe era impreciso — el fix igual es válido).
6. E3: **sólo** prefijar la IIFE con `void` (la reversión con `__draftStatus:'failed'` YA
   existe en la rama de error — verificado; no agregar nada más).
7. R8 (**prioridad baja**): debounce del `router.refresh()` del canal Realtime. Ya está
   guardado por filtro de IDs relevantes, así que el impacto real es menor. El `router.refresh`
   de OT se conserva (intencional, no es violación; ver informe §6.4).
8. FD12 (opcional): `plural()` en `lib/format.ts`, reemplazar usos cercanos a las áreas tocadas.

**Tipo:** refactor que preserva comportamiento (E3 agrega señal visual de error; R9 elimina flicker).

**Testing de la tanda:** sin test nuevo; E2E + smoke (verificar que el filtro de
solicitudes no pierda foco, que el gráfico de Gerencia no parpadee, que una receta-change
fallida muestre `failed`).

**Qué validar:** `lint`+`tsc`+`build`;
`npm run test:e2e -- compras-a gerencia compuestos-en-revision`.

**Riesgo:** Bajo (cambios localizados).

**Cierre:** commit `perf(react): memoización de lookups, anti-flicker, debounce de Realtime y reversión visible`
+ guardian + seguridad-liviano.

---

## T8 — Fragmentar `PurchasesClient.tsx` (4188 líneas)

**Resuelve:** R1. (Va **después** de T2/T3/T7 para no rehacer esos fixes durante el corte.)

**Alcance (extraer desde `app/dashboard/compras-a/PurchasesClient.tsx`):**
- Create: `compras-a/PriceMutationContext.tsx`, `compras-a/types.ts`,
  `compras-a/SuppliersSection.tsx`, `compras-a/SearchSection.tsx`,
  `compras-a/PriceListView.tsx`, `compras-a/PriceAddForm.tsx`, `compras-a/PriceEditForm.tsx`,
  `compras-a/RequestsSection.tsx`, `compras-a/CompositeCascade.tsx`
- `PurchasesClient.tsx` queda como orquestador (~300 líneas).

**Pasos:**
1. Mover los tipos exportados a `types.ts`.
2. Mover `PriceMutationContext` a su archivo.
3. Extraer una sección por archivo, manteniendo props/estado tal cual (corte por
   funciones que **no comparten estado** directo con el root).
4. Ajustar imports; no cambiar lógica ni estilos.

**Tipo:** refactor que **preserva comportamiento** (mecánico).

**Testing de la tanda:** la suite de Compras A es la red de seguridad — debe pasar **sin
cambios** de assertions (los specs usan `data-testid`).

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- compras-a` (completo) + smoke
manual de add/edit/cancel de precio y de la cascada de compuestos.

**Riesgo:** Medio (archivo grande), mitigado por ser corte mecánico + E2E de Compras A.

**Cierre:** commit `refactor(compras-a): fragmentar PurchasesClient en módulos por sección`
+ guardian + seguridad-liviano.

---

## T9 — Partir `CasePanel.tsx` (2830 líneas)

**Resuelve:** R2. (Ya estaba pendiente en CURRENT_STATE §8.6.)

**Alcance (extraer desde `app/dashboard/compras-b/CasePanel.tsx`). Nombres REALES de los
componentes internos (verificados contra el código — el plan original citaba nombres
inexistentes):**
- Create: `compras-b/PricingStage.tsx`, `compras-b/StrategyStage.tsx`,
  `compras-b/ExecutionStage.tsx`, y sus sub-componentes según convenga
  (`CategoryGrid`, `ItemGridRow`, `SlotEditor`, `BatchCard`, `BatchItemRow`).
- Create: `components/ui/InlineDropdown.tsx` (generalizar `UnitSelectorInline`,
  `BrandSelectorInline` y `RecipeSelectorInline` de `SubcategoryComputeSection`, que
  duplican el mismo dropdown con portal).

**Pasos:**
1. Extraer las stages (`PricingStage`/`StrategyStage`/`ExecutionStage`) y sus sub-componentes
   (`CategoryGrid`/`ItemGridRow`/`SlotEditor`/`BatchCard`/`BatchItemRow`) a archivos propios
   (el `CaseMutateContext` ya es context-based → no hay prop-drilling que romper).
2. Generalizar el dropdown inline con portal a `components/ui/InlineDropdown.tsx` y reusarlo
   en `SubcategoryComputeSection` para `UnitSelectorInline`/`BrandSelectorInline`/`RecipeSelectorInline`
   (reduce la duplicación señalada en R2).

**Tipo:** refactor que preserva comportamiento.

**Testing de la tanda:** suite de Compras B como red de seguridad.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- compras-b` + smoke de pricing/
strategy/tracking.

**Riesgo:** Medio (archivo grande), mitigado por E2E de Compras B.

**Cierre:** commit `refactor(compras-b): partir CasePanel en tabs y extraer InlineDropdown`
+ guardian + seguridad-liviano.

---

# FASE D — Performance app-side (sin migración)

## T10 — Scoping de queries en `page.tsx`

**Resuelve:** P3, P2. (**P1 resuelto sin cambio** — ver nota.)

> **P1 (decisión del usuario): NO ejecutar.** La precarga de **todas** las recetas de la org
> en la página de revisión es el diseño **B6 deliberado** (precalentar el combobox de
> compuestos sin round-trip extra). Se deja el comportamiento actual **intacto**: NO se
> implementa el lazy-load. P1 ya NO es pendiente (resuelto sin cambio).

**Alcance:**
- Modify: `app/dashboard/compras-b/page.tsx:80-93` y `app/dashboard/gerencia/page.tsx:61-82`
  (P3 — filtrar `budget_items`/`purchase_quote_options` por revisiones/casos visibles)
- Modify: `app/dashboard/compras-a/page.tsx:194-199` (P2 — filtrar seeds de cascada por
  status de cabecera; excluir `resolved` que no necesitan árbol interactivo)

**Pasos:**
1. **P3:** derivar `typology_ids` (Compras B/Gerencia) y `case_ids` de las revisiones/casos
   visibles —ya conocidos antes de cargar los ítems— y filtrar con `.in(...)`. Mantener
   `fetchAllRows` por seguridad. **Documentar la deuda/decisión en `gerencia/page.tsx`** (hoy
   sólo `compras-b/page.tsx` la documenta).
2. **P2:** agregar filtro de status de cabecera al armado de seeds (excluir `resolved`).
3. ~~P1~~ — **sin cambio** (diseño B6 deliberado; ver nota arriba).

**Tipo:** cambio de comportamiento (acota qué datos se traen/computan). **Verificar que no
falte data** que la UI hoy use del fetch org-wide.

**Testing de la tanda (recomendado):** smoke comparativo de que las vistas muestran el
**mismo conjunto** de ítems/recetas que antes (no falta nada por el scoping), en Compras B,
Gerencia y la página de revisión.

**Qué validar:** `lint`+`tsc`+`build`;
`npm run test:e2e -- compras-b gerencia compras-a compuestos-en-revision`.

**Riesgo:** Medio — el riesgo no es romper, es **dejar afuera** datos; cubierto por el
smoke comparativo.

**Cierre:** commit `perf(data): acotar queries de page por revisión/caso visible`
+ guardian + seguridad-liviano.

---

## T11 — Batching / hardening de server actions

**Resuelve:** A4, P5, P6, A8, P9, P10, P11, A9, A12, E6.

**Alcance:**
- Modify: `app/dashboard/compras-a/actions.ts:51-123` (P5/A4 — `pinPriceToBudgetItem`:
  join anidado o batch `.in('id', ...)` en vez de 4 queries seriales por ítem en loop),
  `:120` (E6 — loguear el `catch {}` del pin en server, no tragarlo)
- Modify: `app/dashboard/compras-b/actions.ts:269-335,337-404` (P9 — un solo `.upsert(rows)`),
  `:157-163` (P10 — batch de siblings), `:297-299,361-363` (A12 — usar `netPriceArs` de
  `lib/money` en `effNet`)
- Modify: `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/flowActions.ts:106-130`
  (P6 — paralelizar `takeRecipeSnapshots` con `Promise.all` + join previo)
- Modify: `app/dashboard/oficina-tecnica/[projectId]/actions.ts:258-302` (A8 — niveles en `Promise.all`)
- Modify: `app/dashboard/oficina-tecnica/recetas/actions.ts:313-404` (A9 — tipar `getRecipeUsage`),
  `:332-348` (P11 — `fetchAllRows` o `.limit(1000)` explícito)

**Pasos:** aplicar cada optimización en su sitio; todas **preservan comportamiento**
(mismos resultados, menos round-trips). A12 alinea el cálculo de neto a la fuente única
`lib/money` (cuidado: verificar que el redondeo coincida con lo esperado; **no cambiar
fórmula de precio**, solo consumir el helper canónico).

**Tipo:** refactor que preserva comportamiento (perf + type-safety).

**Testing de la tanda:** sin test nuevo obligatorio salvo A12 (cálculo monetario): si el
helper canónico redondea distinto al inline actual, **frenar y consultar** antes de tocar
(es lógica de dinero, §11). Validar el resto por E2E.

**Qué validar:** `lint`+`tsc`+`build`;
`npm run test:e2e -- compras-a compras-b recetas composiciones-flujo-completo`.

**Riesgo:** Bajo-Medio (A12 es el punto a vigilar por ser dinero).

**Cierre:** commit `perf(actions): batching de pins/upserts, paralelización y type-safety`
+ guardian + seguridad-liviano. **Para A12, si hay duda de redondeo: separar a su propio
commit y consultar (§11).**

---

# FASE E — Accesibilidad + Diseño visual

## T12 — Accesibilidad mínima

**Resuelve:** R11, FD8 (parte aria).

**Alcance:** botones de solo-ícono (`▼/▲/✕/⊙`) e inputs de tabla en
`RevisionWorkspace.tsx`, `SubcategoryComputeSection.tsx`, modales de Compras A/OT.

**Pasos:** agregar `aria-label` a botones icónicos, `aria-expanded`/`aria-controls` a
toggles de colapso, `aria-label`/`htmlFor` a inputs de tabla. Sin rediseño visual.

**Tipo:** cambio aditivo (atributos HTML).

**Testing de la tanda:** smoke de navegación por teclado; sin test nuevo obligatorio.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- smoke compras-a`.

**Riesgo:** Muy bajo.

**Cierre:** commit `fix(a11y): aria-labels en botones icónicos y toggles` + reviews.

---

## T13 — `Button` + `Badge` base

**Resuelve:** FD1, FD2, FD11. (Depende de T6: `lib/ui-classes` ya creado.)

**Alcance:**
- Create: `components/ui/Button.tsx` (`variant: primary|secondary|ghost|danger`,
  `size: sm|md`; primary = `bg-gray-900`, unifica el bifurcado gray-900 vs blue-600),
  `components/ui/Badge.tsx` (wrap de `TONE_BADGE_CLASS` de `lib/priceMaturity`)
- Modify (migración incremental): empezar por Compras B (blue-600 → `<Button variant>`) y
  el acento indigo del header OT (`RevisionWorkspace.tsx:828`, FD11).

> **Nota (verificación): FD2/FD11 son transversales** — `blue-600` también aparece en OT
> (`CompositeEditorClient`, `HierarchicalComponentSelector`) y `gray-900` en `ComprasBClient`;
> el indigo se usa en varios archivos. No es el mapeo modular del informe ("Compras B = azul").
> El fix (unificar en `Button`) sigue válido, con **alcance mayor** (barrer todos los sitios).

**Pasos:** crear los componentes (aditivos); migrar módulo por módulo en commits chicos
dentro de la tanda si hace falta (los archivos sin migrar siguen funcionando). Unificar
el color de acción primaria en `Button`.

**Tipo:** refactor visual incremental (sin tocar datos/flujos).

**Testing de la tanda:** specs usan `data-testid` → la migración de estilos es segura;
smoke visual.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- smoke compras-b`.

**Riesgo:** Bajo (aditivo).

**Cierre:** commit `feat(ui): componentes base Button y Badge; unificar acción primaria` + reviews.

---

## T14 — `Tabs` unificado

**Resuelve:** FD5.

**Alcance:**
- Create: `components/ui/Tabs.tsx` (extraer el `<Tab>` de `CasePanel` — la implementación
  más limpia; activo = `border-gray-900 text-gray-900`)
- Modify: `CatalogClient.tsx`, `RecipesDashboardClient.tsx`, `RevisionAnalysisPanel.tsx`
  (normalizar el **indigo** → gray-900)

**Pasos:** extraer el componente; migrar los 3-4 sitios de tabs; eliminar el acento indigo
sin razón semántica. **Nota (verificación): FD5 es transversal** — el indigo de tab activo
aparece en ≥2 lugares (no sólo `RevisionAnalysisPanel`); barrer todos al unificar a gray-900.

**Tipo:** refactor visual.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- catalogo compras-a smoke`.

**Riesgo:** Bajo.

**Cierre:** commit `feat(ui): componente Tabs unificado (normalizar acento)` + reviews.

---

## T15 — `Modal` base `<dialog>` + focus trap

**Resuelve:** FD4, FD8. (Se apoya en el patrón modal que T3 consolidó.)

**Alcance:**
- Create: `components/ui/Modal.tsx` basado en `<dialog>` nativo (`showModal()`/`close()` →
  focus trap + `aria-modal` sin dependencias; semilla = `ModalOverlay` de
  `CompositeEditorClient`)
- Modify: migrar los modales inline de `PurchasesClient` y el `ModalOverlay` de
  `CompositeEditorClient` al componente base; el drawer de `RevisionAnalysisPanel` se
  evalúa aparte (es un panel deslizante, no un dialog).

**Pasos:** crear `Modal`; verificar `dialog.showModal()` bajo SSR de Next 15 (render solo
en cliente); migrar sitios; mantener `useConfirmModal` (T3) apoyándose en este `Modal`.

**Tipo:** refactor visual (mejora a11y).

**Testing de la tanda:** smoke de apertura/cierre + Tab atrapado dentro del modal; specs
con `data-testid`.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- compras-a compuestos smoke`.

**Riesgo:** Medio (comportamiento de `<dialog>` + foco).

**Cierre:** commit `feat(ui): Modal base con <dialog>, focus trap y aria-modal` + reviews.

---

## T16 — Escala tipográfica + tracking

**Resuelve:** FD3.

**Alcance:**
- Modify: `tailwind.config.ts` (5 pasos: `ui-label` 10px, `ui-sm` 11px, `ui-base` 12px,
  `ui-body` 14px, `ui-heading` 16px)
- Migración gradual de `text-[Npx]` arbitrarios a la escala; unificar `tracking-wider`
  (descartar `tracking-widest` divergente de OT).

**Pasos:** agregar la escala (aditivo); reemplazar primero las anomalías (`[9px]`,`[13px]`
de `CasePanel`); migrar el resto incrementalmente. **Nota (verificación): FD3 confirmado y
transversal** (~10 tamaños distintos en 18+ archivos); migración amplia, hacerla gradual.

**Tipo:** aditivo (config) + reemplazos visuales.

**Qué validar:** `lint`+`tsc`+`build`; `npm run test:e2e -- smoke`.

**Riesgo:** Bajo.

**Cierre:** commit `style(ui): escala tipográfica y tracking unificados` + reviews.

---

# Pendientes de decisión del usuario (NO ejecutar)

> Estos ítems **no se planifican para ejecución automática**: requieren **migración**
> (flujo `scripts/db/apply_migration.py`, §11/§11.1) o una **decisión de producto**.
> Listados para que el usuario decida si/cuándo abordarlos.
>
> **Resueltos por el usuario (ya NO son pendientes):** **E4** → T2 (parcial + aviso) ·
> **P1** → T10 (sin cambio; diseño B6 deliberado). D1-D6 se mantienen, sin agregados nuevos.

| ID | Origen | Qué es | Por qué está aquí |
|---|---|---|---|
| **D1** | P4 | RPC PL/pgSQL que devuelva las hojas simples sin oficial (análoga a `compute_composite_cascade`, orientada a "qué falta") para eliminar el N+1 de `collectLeafPendingComponents`. | **Requiere migración.** Alto impacto, riesgo medio. Solo con aprobación y por el flujo de migraciones. |
| **D2** | P7, P8 | `setDefaultRecipe` / `reorderComponents` atómicos vía RPC (`UNNEST`). | **Requiere migración.** Mejora atomicidad/perf; opcional. |
| **D3** | E10 | Caché del último USD rate conocido (stale + aviso) en caída de `dolarapi.com`. | **Decisión de producto** (deuda documentada; el fallback manual ya existe). |
| **D4** | FD6 | ¿Mostrar señal de madurez en Compras B/Gerencia, o **declararla excepción** explícita (Master Plan §1)? | **Decisión de producto** (no es claramente un defecto de flujo). |
| **D5** | FD9 | Patrón transversal de colapso de paneles (hoy solo OT, ad-hoc). | **Decisión de producto/diseño**; registrar como patrón canónico antes de reusar. |
| **D6** | E7 | Endpoint acotado tipo `getCaseData` para reemplazar el `router.refresh` **intencional** de OT (RevisionAnalysisPanel). | Mejora mayor opcional. **No es violación** del Master Plan; T7 ya mitiga con debounce. Abordar solo si se prioriza la perf de OT. |

---

## Self-review (cobertura del informe)

- **Cobertura de hallazgos:** todos los hallazgos negativos del informe están asignados a
  una tanda o a "Pendientes": R1-R11 (T3,T7,T8,T9,T12), A1-A12 (T1,T4,T5,T6,T11),
  E1-E10 (T2,T3,T7,T11,D3), P1-P11 (T10,T11,D1,D2), FD1-FD12 (T6,T12,T13,T14,T15,T16,D4,D5).
  E7→D6. Sin hallazgo huérfano.
- **Consistencia canónica:** ninguna tanda reintroduce `router.refresh` global (T7 solo
  agrega debounce al de OT); ninguna toca schema/estados/precios fuera de migraciones
  (esos están en Pendientes); las fuentes únicas se **refuerzan** (T4, T5, T6).
- **Sensible §11:** T1 (snapshot comercial) está gateada con OK explícito; A12 (dinero,
  T11) tiene freno de consulta ante duda de redondeo.
- **Sin placeholders:** cada tanda nombra archivos/líneas exactos, el cambio concreto, qué
  validar (comandos) y el riesgo.

*Fin del plan. Documento de planificación — no se aplicó ningún cambio de código, schema,
datos ni commits.*

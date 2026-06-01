# Verificación del informe diagnóstico — 2026-05-31

> **Pasada de verificación de SOLO LECTURA** del informe `docs/analisis_skills_2026-05-31.md`,
> hecha leyendo el código real en cada hallazgo (no análisis nuevo). Objetivo:
> separar hallazgos **reales** de **falsos positivos** y **mal encuadrados** antes de
> retomar la ejecución del plan. **No se aplicó ningún cambio de código.**

## Método

Cada hallazgo negativo del informe se verificó abriendo el archivo en la línea citada,
leyendo el código y clasificando con sesgo escéptico:

- **CONFIRMADO** — el código exhibe el problema tal como se describe.
- **FALSO POSITIVO** — la premisa no se sostiene; el código ya lo maneja o el patrón no existe.
- **MAL ENCUADRADO** — hay un problema real cerca, pero la descripción/el fix del informe no calza (se anota el problema real).

Verificación mía directa: A3, A5, A10, E1, E8 (turnos previos) + E2, E4 (este flujo).
Resto: verificadores adversariales en paralelo, cada uno citando el código textual.

## Resumen

| Veredicto | Cantidad | IDs |
|---|---|---|
| **CONFIRMADO** | ~37 | A1, A2, A3, A4, A5, A6, A7, A8, A9, A10, A12, E1, E5, E6, E7, E8, E10, P2, P5, P6, P8, P9, P10, P11, R1, R3, R6, R7, R9, R10, R11, FD3, FD4, FD6, FD8, FD9, FD12 |
| **MAL ENCUADRADO** (real, pero el encuadre/fix necesita ajuste) | 12 | E4, R2, R4, R8, P1, P3, P7, FD1, FD2, FD5, FD7, FD11 |
| **FALSO POSITIVO / parcial** | 3 | **E2** (FP), **E9** (FP), **E3** (parcial: sólo el `void` es real) |

**Conclusión:** el informe es mayormente sólido (≈71% confirmado). Los falsos positivos
y mal encuadrados se concentran en **resiliencia optimista** (E2/E4/E9/E3 — el optimismo
ya estaba mejor resuelto de lo que el análisis asumió) y en **detalles de diseño visual**
(FD1/FD2/FD5/FD11 — los patrones existen pero no con el mapeo modular que el informe
describe). Hay además un caso crítico de re-planificación: **R2 cita nombres de
componentes que no existen** (afecta el split de T9).

---

## Detalle por eje

### React (R)
| ID | Veredicto | Nota de verificación |
|---|---|---|
| R1 | CONFIRMADO | 4188 líneas; **22** funciones-componente en un archivo. |
| R3 | CONFIRMADO | `catMap/famMap/unitMap/supMap` (`:374-377`) y `famCatId` (`:380-383`) sin `useMemo`. |
| R4 | **MAL ENCUADRADO** | `itemsState` SÍ está en el dep array del `useCallback` (`:541`) y se lee del closure (`:516`). Pero no es "stale closure": es **inestabilidad del callback** (se recrea y re-renderiza hijos). El fix del plan (setState funcional para sacar `itemsState` del dep array) **sigue siendo correcto**; sólo cambia la justificación. |
| R6 | CONFIRMADO | `FilterBar` declarada dentro del cuerpo de `RequestsSection` (`:2956-2970`). |
| R7 | CONFIRMADO | `adjAmts` (`:347`) sin `useMemo`, usado como dep de `useMemo(priceSegments)` (`:368`) → memo nunca reutilizado. |
| R8 | **MAL ENCUADRADO** | El `router.refresh()` del Realtime existe (`:162,172,179`) **pero está guardado por filtro de IDs relevantes** (`itemIdsSet.has`/`recipeIdsSet.has`) — NO dispara "en cada cambio". El debounce sigue siendo válido pero el **impacto es menor** al descrito → prioridad más baja. |
| R9 | CONFIRMADO | Estados de `localStorage` con defaults + `useEffect` (`:97-131`), sin lazy initializer. El `hydratedRef` mitiga la reescritura, no el flicker inicial. |
| R10 | CONFIRMADO | `projectMap/revisionMap` sin `useMemo` (`:2922-2923`). |
| R11 | CONFIRMADO | 0 `aria-*` en `RevisionWorkspace.tsx` y `SubcategoryComputeSection.tsx`. |

### API / Server actions (A)
| ID | Veredicto | Nota |
|---|---|---|
| A1 | CONFIRMADO | 5 helpers de auth locales (`getOrgId`/`getCtx`/`getAuth`) en 5 archivos; `getCurrentUserOrg` existe en `lib/supabase/server.ts:44` y no se usa. |
| A2 | CONFIRMADO | Las 3 instancias existen. **Confirmado el bug latente:** `refreshPriceRequestStatus` (`:853-878`) hace `select` sólo de `status`, **NO filtra `superseded_at`/`cancelled_at`** → puede marcar 'resolved' con ítems vivos. `rollupPriceRequest` y la versión de recetas sí filtran. |
| A3 | CONFIRMADO | `normalizeDesignation` local coexiste con `normalizeIdentity`. |
| A4 | CONFIRMADO | `for...of` con `await pinPriceToBudgetItem` en `addSupplierPrice` (`:413-422`) y `updateSupplierPrice` (`:672-679`). |
| A5 | CONFIRMADO (ya remediado en T1) | — |
| A6 | CONFIRMADO | `findOrCreateSubcategory` (catálogo) y `findOrCreateSubcat` (compras-a) copia casi exacta. |
| A7 | CONFIRMADO (observacional) | No existe `ActionResult<T>` compartido; shapes de retorno ad-hoc. |
| A8 | CONFIRMADO | `createRevisionDuplicate`: niveles y tipologías en inserts seriales (`:258-301`). |
| A9 | CONFIRMADO | `getRecipeUsage`: `budget_revisions: unknown` + casts `Array.isArray` en cascada. (Matiz: son 4 joins / 5 tablas, no "5 niveles".) |
| A10 | CONFIRMADO | `cancelPriceRequestItem` no setea `cancelled_at`. |
| A12 | CONFIRMADO | `effNet` inline en `applyAutoRule`/`applyEquilibrioRule`, no usa `lib/money.netPriceArs`. |

### Error handling (E)
| ID | Veredicto | Nota |
|---|---|---|
| E1 | CONFIRMADO | `GerenciaClient.tsx:87` traga el error. |
| E2 | **FALSO POSITIVO** | `PriceEditForm` (`:3993-3998`): la lista se actualiza vía `mutatePrices({kind:'update'})` **sólo tras el éxito** del server. No hay valor optimista pre-confirmación → no hay "precio fantasma" que revertir. §6 ya satisfecho. **Quitar del plan (T2).** |
| E3 | **PARCIAL / FP** | Sólo el `void` faltante en la IIFE (`:528`) es real. La "reversión silenciosa" es **falsa**: la rama de error SÍ revierte y SÍ marca `__draftStatus:'failed'`. **Reducir el fix a agregar `void`.** |
| E4 | **MAL ENCUADRADO** | `handleCancelGroup` (`:3669-3683`) NO tiene estado optimista local que revertir. El problema real es **cancelación parcial en DB** si falla el ítem N. El fix "snapshot+revert" del plan no aplica → **decisión de diseño** (atómico vs. parcial+aviso). |
| E5 | CONFIRMADO | `window.confirm` en `:3659` y `:3675`. |
| E6 | CONFIRMADO | `pinPriceToBudgetItem` (`:120`): `catch { return false; }` sin log. |
| E7 | CONFIRMADO | `router.refresh()` en `RevisionAnalysisPanel.tsx:718,747,766`, **documentado e intencional** (no es violación). |
| E8 | CONFIRMADO | `handleApprove` `finally` llama `onReloadCase` tras `return` por error; arrastra el trago de E1. |
| E9 | **FALSO POSITIVO** | `runAction` (`CasePanel.tsx:347-358`) llama `reloadCase` en error y en éxito; el "estado inconsistente" descrito es **simétrico** entre ambas ramas, no un bug diferencial del error. **Quitar del plan.** |
| E10 | CONFIRMADO (observacional) | `lib/usd-rate.ts` sin "último valor conocido" (deuda documentada). → ya estaba en pendientes D3. |

### Postgres / acceso a datos (P)
| ID | Veredicto | Nota |
|---|---|---|
| P1 | **MAL ENCUADRADO** | `pinnedRecipeIds` SÍ se amplía a todas las recetas de la org (`:474-480`), pero es una **decisión de diseño documentada** (B6: precalentar el combobox), no un bug. El fix (lazy-load) **cambiaría diseño deliberado** → requiere confirmación del usuario, no auto-ejecución. |
| P2 | CONFIRMADO | Seeds de cascada incluyen `price_request_items` con `status='resolved'` (`:90-99,129-136`). |
| P3 | **MAL ENCUADRADO** | Over-fetch real; en `compras-b/page.tsx:27` está **documentado como deuda** (PERFORMANCE_AUDIT). En `gerencia/page.tsx` NO está documentado (inconsistencia). El fix (scoping) sigue válido. |
| P5 | CONFIRMADO | `pinPriceToBudgetItem`: 4 queries seriales (`:64-119`). |
| P6 | CONFIRMADO | `takeRecipeSnapshots`: loop serial sin `Promise.all` (`flowActions.ts:107-131`). |
| P7 | **MAL ENCUADRADO** | Dos UPDATEs en `setDefaultRecipe` **intencionales** (comentario sobre el partial unique). Riesgo real si falla el 2º (queda sin default). El fix atómico requiere migración → ya está en pendientes **D2**. |
| P8 | CONFIRMADO | `reorderComponents`: 1 UPDATE por componente en loop (`:1337-1343`). |
| P9 | CONFIRMADO | `applyAutoRule`/`applyEquilibrioRule`: upsert por ítem en loop. |
| P10 | CONFIRMADO | `saveQuoteOption`: upsert por hermano en loop (`:157-163`). El batch correcto ya existe en `deleteQuoteOption` del mismo archivo. |
| P11 | CONFIRMADO | `getRecipeUsage` sin `fetchAllRows` (`:331-348`). |
| P4 | CONFIRMADO | `collectLeafPendingComponents` N+1 recursivo (`[revisionId]/actions.ts:1071-1147`). → pendiente **D1** (requiere migración). |

### Frontend design (FD)
| ID | Veredicto | Nota |
|---|---|---|
| FD1 | **MAL ENCUADRADO** | `components/` sólo tiene shell — cierto. Pero hay componentes reutilizables **embebidos** en archivos de feature (`ModalOverlay`, `BTN`…). Problema real = no centralizados. Fix (crear base) sigue válido. |
| FD2 | **MAL ENCUADRADO** | `bg-blue-600` también en OT (`CompositeEditorClient`, `HierarchicalComponentSelector`); `bg-gray-900` también en `ComprasBClient`. La bifurcación NO es "Compras B vs resto". Unificar sigue válido, pero el alcance es mayor/transversal. |
| FD3 | CONFIRMADO | ~10 tamaños `text-[Npx]` distintos + tracking-wider/widest. |
| FD4 | CONFIRMADO | 0 `role="dialog"`/`aria-modal` en toda la app. (Matiz: `RevisionAnalysisPanel` es panel condicional, no drawer.) |
| FD5 | **MAL ENCUADRADO** | Tab activo indigo en `RevisionAnalysisPanel:904` vs gray-900 en `CasePanel:2824`/`CatalogClient:87` — real, pero no binario: indigo aparece en ≥2 lugares. Unificar sigue válido (alcance mayor). |
| FD6 | CONFIRMADO | `CasePanel` y `ProjectDashboard` no usan `TONE_BADGE_CLASS`/`priceMaturity`. |
| FD7 | **MAL ENCUADRADO** | `IN/SEL/BTN` duplicados idénticos (`PurchasesClient:249-251` vs `CatalogClient:35-37`) — real. El "scope local" del informe es impreciso (son module-level); el fix (extraer a `lib/ui-classes`) sigue válido. |
| FD8 | CONFIRMADO | 3 `aria-label` en toda la app. |
| FD9 | CONFIRMADO | `navCollapsed` sólo en `RevisionWorkspace.tsx`. |
| FD11 | **MAL ENCUADRADO** | `text-indigo-600` en el botón "Análisis" (`:828`) — pero indigo NO es único: aparece en varios archivos (`PurchasesClient`, `CasePanel`, `ProjectDashboard`…). Es un tercer color de acción sin sistema, no un acento aislado. |
| FD12 | CONFIRMADO | Pluralización manual 40+ veces, sin helper. |

### Caso crítico para re-planificación — R2
| ID | Veredicto | Nota |
|---|---|---|
| R2 | **MAL ENCUADRADO (nombres inventados)** | Tamaño (~2830) y multiplicidad de componentes internos: reales. **Pero los nombres citados NO existen.** Reales en `CasePanel.tsx`: `PricingStage`, `CategoryGrid`, `ItemGridRow`, `SlotEditor`, `StrategyStage`, `ExecutionStage`, `BatchCard`, `BatchItemRow` (no `PricingTab/StrategyTab/TrackingTab/ItemPriceRow/ExecutionBatchPanel`). En `SubcategoryComputeSection`: `UnitSelectorInline` (no `UnitFormatSelectorInline`), `BrandSelectorInline`, `RecipeSelectorInline`. **T9 debe usar los nombres reales.** |

---

## Impacto en el plan de remediación (qué cambia)

**Quitar del plan (falsos positivos):**
- **E2** → fuera de T2. El optimismo de precio ya es post-confirmación.
- **E9** → fuera (era un hallazgo menor de Compras B).

**Reencuadrar (real, pero el fix/alcance cambia):**
- **T2** queda como **E1 + E8** (ambos CONFIRMADOS). **E4** → mover a *pendiente de decisión* (atómico vs. parcial+aviso); **E2** eliminado.
- **T7**: **E3** se reduce a "agregar `void`" (el `__draftStatus:'failed'` ya existe). **R4** y **R8** siguen con su fix, pero R8 baja de prioridad (guardado por filtro de IDs). R3/R6/R7/R9/R10 confirmados.
- **T9** (partir CasePanel): **usar los nombres reales** (PricingStage/CategoryGrid/ItemGridRow/SlotEditor/StrategyStage/ExecutionStage/BatchCard/BatchItemRow; UnitSelectorInline). El InlineDropdown a extraer cubre `UnitSelectorInline`+`BrandSelectorInline`+`RecipeSelectorInline`.
- **T10**: **P1** pasa a *decisión del usuario* (es diseño deliberado B6, no bug) — no auto-ejecutar el lazy-load sin OK. **P2/P3** confirmados (P3: agregar el scoping + documentar la deuda en gerencia).
- **T13/T14/T16** (visual): **FD2/FD5/FD11** confirmados como problema pero **transversales** (no el mapeo modular del informe). La unificación en componentes base sigue siendo el fix correcto; sólo el alcance es mayor.

**Sin cambios (confirmados, ejecutar como está):** T3 (E5/R5), T4 (A1/A7), T5 (A2/A10 — A2 con el bug latente confirmado), T6 (A3/A6/FD7), T8 (R1), T11 (A4/P5/P6/A8/P9/P10/P11/A9/A12/E6), T12 (R11/FD8/FD4), T15 (FD4/FD8).

**Pendientes intactos:** D1 (P4), D2 (P7/P8 vía migración), D3 (E10), D4 (FD6). Se agrega **E4** como nueva decisión y **P1** como decisión de diseño.

---

*Verificación diagnóstica. No se modificó código, schema ni datos. Próximo paso sugerido:
revisar este documento, aplicar las correcciones al `plan_remediacion_2026-05-31.md`
(quitar E2/E9, reencuadrar E3/E4/R2/P1, anotar alcances de FD2/FD5/FD11) y recién ahí
retomar la ejecución desde T2.*

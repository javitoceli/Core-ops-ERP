# Auditoría de Criterio — Core Ops ERP

> **Fecha:** 2026-05-27 (post-Tanda 2, commit `a6df968`)
> **Alcance:** lectura exhaustiva. Sin modificación de código.
> **Objetivo:** foto honesta del estado actual para alimentar `docs/MASTER_PLAN.md`.
> Cada sección sigue el mismo formato: **patrón canónico esperado**, **dónde se aplica**, **dónde NO se aplica / disonancias**, **gravedad** (alto / medio / bajo).

---

## Resumen ejecutivo

| Sección | Tema | Hallazgo dominante | Gravedad |
|---|---|---|---|
| 1 | Búsqueda y filtrado | Compras A reimplementa localmente `matchesQuery` sin NFD-stripping | **medio** |
| 2 | Identidad y fuentes de verdad | `budget_items.brand/family_code/unit_symbol` actúan como cache stale en algunos paths | **bajo** (mitigado) |
| 3 | Estados visuales | `MAT_LABEL`/`MAT_STYLE` bifurcados (Compras A vs OT) | **medio** |
| 4 | Mutaciones y optimistic UI | Compras B sin optimistic; `calcStatus` vs `resolveMaturity` por diseño | **bajo** |
| 5 | Variantes + brand_locked + derived_from | Coherencia OK; excepción `allowVariant=false` en compuestos respetada | **bajo** |
| 6 | Snapshots | Naming coherente; caches sin sufijo `_snapshot` documentados; `recipe_id_snapshot` con fallback legacy | **bajo** |
| 7 | Nomenclatura del catálogo | Sin normalización automática al insertar (UI acepta crudo) | **bajo** |
| 8 | Convenciones de código | Adherencia alta en columnas DB, componentes React, server actions y migraciones | **bajo** |
| 9 | Estructura de rutas y módulos | Patrón uniforme `app/dashboard/<area>/page.tsx + Client.tsx + actions.ts` | **bajo** |
| 10 | Helpers compartidos vs duplicación | `computeNetArs`/`calcNetArs` duplicado entre Compras A/B; helpers locales sin extraer a `lib/` | **medio** |
| 11 | Cobertura E2E | Suite acotada a compuestos; cero E2E en Compras B / Gerencia | **alto** |

**Patrón transversal**: el `MASTER_PLAN` debería atacar (a) centralización de helpers (búsqueda, normalización de identidad, fórmulas monetarias), (b) cobertura E2E en módulos sin tests, (c) reglas explícitas para distinguir "snapshot histórico" de "cache redundante".

---

## 1 — Búsqueda y filtrado de texto

### Patrón canónico
`matchesQuery(target, query)` + `normalizeForSearch` de `lib/textSearch.ts`: NFD strip diacríticos, lowercase, tokens por whitespace, prefijos tolerantes (4+ chars → primeros 4 como prefix match; <4 chars → substring).

### Dónde se aplica
- `lib/textSearch.ts:23-54` — definición canónica.
- `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection.tsx:1093` — combobox de ítems en cómputo OT.
- `app/dashboard/oficina-tecnica/recetas/RecipesDashboardClient.tsx:185` (post-Tanda 2) — buscador de compuestos en dashboard de recetas.

### Dónde NO se aplica / disonancias
- `app/dashboard/compras-a/PurchasesClient.tsx:137-151` — **reimplementación local** `normSearch` / `searchTokens` / `matchesAllTokens`. Funcionalmente equivalente pero **NO usa NFD** (regex `[^0-9a-záéíóúñü]+` en vez de `̀-ͯ` combining marks). Caracteres como `—`, `×`, símbolos mixtos pueden colapsarse distinto.
- 2 usos del helper local: toolbar de catálogo (`PurchasesClient.tsx:435+`) y filtro Compuestos (`PurchasesClient.tsx:1889+`).
- Catálogo (`CatalogClient.tsx`): no tiene buscador textual de items — sólo formularios de creación.
- Compras B, Gerencia: sin búsqueda textual.

### Gravedad
**Medio.** Funcional pero divergente — el día que se agregue un caracter compuesto (acento + tilde) o un dash particular, los dos buscadores van a divergir. Centralización trivial.

---

## 2 — Identidad del ítem y fuentes de verdad

### Patrón canónico
Cada display de un ítem debe leer cada campo desde una fuente declarada explícitamente:
1. **Snapshot congelado** si existe (`*_snapshot` en `price_request_items`, `catalog_recipe_snapshots`, snapshots de Compras B).
2. **Pin actual** (`supplier_price_id`) si existe — resuelve fuente del precio (V1.2.3).
3. **Fuente viva** (`catalog_items`, `catalog_item_recipes`, `catalog_item_components`, `supplier_prices` activos).
4. **Cache en `budget_items.*`** sólo como fallback informativo cuando no hay catálogo (items "libres" cargados antes del catálogo).

### Dónde se aplica
- `lib/priceMaturity.ts:206-286` — `buildAnalysisRows` resuelve la cascada canónica:
  - Compuesto (`recipe_id`) → `recipeMaturityById[recipe_id]` (peor estado de componentes via _compute_recipe_impl).
  - Simple sin pin con `catalog_item_id` → `bestPriceSourceById[cid]`.
  - Simple con `supplier_price_id` pin → `supplierPriceSourceById[pin]` (V1.2.3, resuelve derivadas pinneadas).
  - Sin pin y sin catálogo → `manual_ot` (si `unit_price > 0`) o `sin_precio`.
- `compras-a/page.tsx` — `bestPrices`, `officialOptionsByCatalogId`, `pinnedSourceById`, `recipePricesById` correctamente derivados de fuentes vivas + snapshot para revisiones cerradas.
- `compras-a/PurchasesClient.tsx:3454` — `consolidateKey` usa `catalog_item_id ?? derived_from_catalog_item_id`: identidad efectiva correcta.
- **Tanda 2 (53a9476)**: `RevisionAnalysisPanel.tsx` brand de compuestos → `recipeNameById[recipe_id]` vivo (no `budget_items.brand` stale). Marca + precio coherentes.

### Dónde NO se aplica / disonancias
- **`budget_items.family_code`, `unit_symbol`, `brand`, `unit_price`**: no llevan sufijo `_snapshot` pero actúan como cache semi-stale. Mig 005:22-26 los introdujo como campos manuales (legacy, OT carga antes del catálogo). Hoy:
  - `family_code`: `priceMaturity.ts:225` lo trata como fallback — si hay `catalog_item.family_id`, usa el name vivo; sino el texto libre. **OK como diseño**, pero el campo está mal nombrado (no es snapshot ni es vivo).
  - `unit_symbol`: `priceMaturity.ts:232` prioriza el del `budget_item` (V2.6 — para respetar formato pack elegido por OT). **OK como diseño**.
  - `brand`: para items simples es marca de proveedor; para compuestos era el nombre de la receta hasta Tanda 2 (cache stale). **Resuelto** vía display derivado, pero el campo en DB sigue desactualizado.
- `compras_b_executions`: `designation_snapshot`, `family_code_snapshot`, `quantity_approved`, `net_price_ars_approved` confirmados en mig 014/016/038. **A confirmar** si quedan otros campos congelados sin sufijo explícito.
- `recipe_id_snapshot` null en pedidos pre-047 → fallback al `recipe_id` vivo del budget_item; en `compras-a/page.tsx` la agrupación por `(bid, snapshot ?? '')` deja pedidos legacy con key `""` — si conviven varias recetas vivas para un mismo bi, podrían colisionar visualmente.

### Gravedad
**Bajo (mitigado).** Las disonancias críticas fueron corregidas en Tanda 2. Queda deuda de nomenclatura (`budget_items.brand` etc. funcionan como cache pero no se nombran como tal) — candidato para MASTER_PLAN (regla "todo campo redundante respecto del catálogo debe declararse cache o snapshot, no quedar ambiguo").

---

## 3 — Estados visuales de precio e ítem

### Patrón canónico
- `lib/priceMaturity.ts`:
  - `MATURITY_LABEL` (`oficial`→"Actualizado", `manual_ot`→"Manual OT", `proyectado`→"Proyectado", `desactualizado`→"Desactualizado", `sugerido`→"Sugerido", `sin_precio`→"Sin precio").
  - `MATURITY_TONE` (Actualizado=`good` · Proyectado=`warn`/ámbar · Manual OT=`manual`/violeta · Desactualizado=`bad`/rojo · Sin precio=`info`/gris).
  - `resolveMaturity(item)` → `PriceMaturity`.
- `lib/priceAging.ts` (mig 054): caducidad por antigüedad + competencia. `agedMaturity(source, priceDate, cfg)` deriva Actualizado→Proyectado→Desactualizado por edad; `competesForBestPrice(m)` = sólo Actualizado/Proyectado. T1/T2/coeficiente configurables (`org_price_aging_settings`). Reemplaza el oficial-first; resolución read-time (no caché).

### Dónde se aplica
- `RevisionAnalysisPanel.tsx:121-132` — `TONE_BADGE` usa `MATURITY_TONE` correctamente.
- `RevisionAnalysisPanel.tsx:32-52` — `COMPONENT_STATE_TO_MATURITY` + `deriveCompositeMaturity` (peor estado).
- `SubcategoryComputeSection.tsx` — etiquetas de fila consumen helper canónico.
- `RevisionAnalysisPanel.tsx:128-138` — `DUP_BADGE` con etiquetas "Abierta" / "Resuelta" / "S/precio" (post-Tanda 2 cancelled no se muestra).
- Íconos: `StackIcon` (compuesto) en `CompositeTooltip.tsx` + `RecipesDashboardClient.tsx`.

### Dónde NO se aplica / disonancias
- **`PurchasesClient.tsx:117-127`**: define **`MAT_LABEL` y `MAT_STYLE` locales** con mapeo distinto:
  - `sin_precio` → "Incompleto" (Compras A) vs "Sin precio" (OT). Intencional para compuestos (Fase 2.H B9), pero la duplicación esconde la diferencia.
  - Colores idénticos pero objeto separado de `MATURITY_TONE`. Duplicación pura.
- **`PurchasesClient.tsx:107-111`**: `STATUS_LABEL` + `STATUS_STYLE` (`PriceStatus`) — eje frescura para precios simples (`sin_precio`/`actualizado`/`a_revisar`/`vencido`). Convive con `MAT_LABEL` (eje origen). El usuario puede confundir: "Actualizado" (frescura, Compras) vs "Actualizado" (origen oficial, OT).
- Badge "Oficial modificado" (Compras A): solo en `RequestDetail` (`PurchasesClient.tsx:3694-3700`); no aparece en otros lados ni hay helper común.
- "Ya oficial" / "Pendiente" / "Resuelto" en `CompositeTreeNodeRow.tsx:3346-3360` — strings inline, no constantes nombradas.

### Gravedad
**Medio.** No es bug, son contextos distintos. Pero la convivencia "Actualizado" frescura vs "Actualizado" origen es confusa, y `MAT_LABEL`/`MAT_STYLE` duplicados son trampa de mantenimiento.

---

## 4 — Mutaciones y optimistic UI

### Patrón canónico (regla §2.1 de CLAUDE.md)
- Optimistic obligatorio en TODA mutación de usuario.
- Estado local espejo de props + `useEffect([prop])` resync.
- Optimistic refleja **exacto** lo que hace el server (NO inventa).
- Sin `useTransition` bloqueante en mutaciones críticas.
- Sin `router.refresh()` global (eliminado en Tanda correctivos para Compras A).

### Dónde se aplica
- **`PriceMutationContext`** (`PurchasesClient.tsx:316`): contexto para mutar precios locales (add/update/remove). Lo consumen `PriceAddForm`, `PriceEditForm`, `PriceListView`. Action devuelve `SupplierPriceRow` con columnas predefinidas → reflejo exacto.
- `addSupplierPrice`/`updateSupplierPrice`/`deactivatePrice`/`deletePrice` (Compras A): cumplen.
- `updateBudgetItem` (OT actions): sincroniza `syncManualOtPrice` + reflejo local en RevisionAnalysisPanel via `buildAnalysisRows`.
- `createPriceReviewRequest`: POST devuelve `request_id` + `resolvedItemIds`; UI marca SOLO esos IDs (no por catalog_item_id, evita falso "resuelto" + rollback).
- `selectComponentPrice`/`selectComponentRecipe` (cascada): reflejo inline, sin refresh global.
- `addSupplierPrice` rama variant (Tanda 2): resuelve manualmente el request_item y propaga a hermanos; devuelve `resolvedItemIds` incluyendo el solicitante.

### Dónde NO se aplica / disonancias
- **`compras-b/actions.ts saveQuoteOption`**: sin optimistic visual; UI espera respuesta (`isPending` durante POST). En el contexto (datos complejos por caso), parece aceptable, pero NO está documentado como excepción declarada.
- **`addRevisionComputeSection`** (OT actions): agrega sección a `revision_compute_sections`. Sin optimistic explícito; la sección aparece tras la siguiente navegación. **A confirmar** si esto cumple regla.
- `RevisionAnalysisPanel` y `SubcategoryComputeSection` no exponen optimistic propio para edición inline de precios — delega a action + `useEffect` resync. **OK por diseño** (no es CRUD intenso).
- **Excepción autorizada documentada**: `__draftStatus` en OT cómputo (CLAUDE.md menciona).

### Gravedad
**Bajo.** El patrón se respeta en mutaciones críticas (precios, solicitudes). La ausencia de optimistic en Compras B es decisión consciente para datos complejos, pero falta dejarlo registrado en CLAUDE.md como excepción explícita.

---

## 5 — Variantes, marca bloqueada, derived_from

### Patrón canónico
Modelo "1 ítem - N variantes": un `catalog_item` puede tener múltiples `supplier_prices` (variantes por proveedor/marca/formato). Las derivadas (`derived_from_*`) son trazabilidad de cambio sobre un precio oficial, **no** ítems nuevos.

### Dónde se aplica
- **Mig 027 (`supplier_price_variants`)**: `pack_size_label`, `pack_quantity`, `pack_unit_id` para formato de venta. Múltiples supplier_prices del mismo catalog_item + proveedor con formatos distintos = canónico.
- **Derivadas (mig 024 V1.2)**: `budget_items.derived_from_catalog_item_id` + `derived_from_supplier_price_id`. Cuando OT modifica designación/unidad/marca/precio sobre un oficial, el budget_item se desvincula del catalog_item y guarda traza. Compras A muestra "Oficial modificado" cuando `resolvedCount > 0` (Tema 4 / Tanda correctivos).
- **`catalog_item_components.brand_locked` + `brand_text`** (mig 032): marca fija de componente. Respetado en:
  - `_compute_recipe_impl` (server).
  - `_cascade_nodes` (mig 046, RPC).
  - `collectLeafPendingComponents` (OT actions: filtra `supplier_prices` por marca cuando brand_locked).
  - Trigger 029 (resolución por `brand_snapshot`).
- **Feature variante (Tanda 2)**: `PriceAddForm` con prop `allowVariant`:
  - `RequestDetail` (simples): `allowVariant=true`.
  - `CompositeTreeNodeRow` (componentes de receta): **`allowVariant=false`** — excepción declarada respetada.
  - `addSupplierPrice` con `variant=true`: inserta precio sin huella ("indistinguible de oficial normal"), resuelve manualmente el request_item, pinea solicitante + propaga a hermanos por `(revision_id, designation_norm, brand = brand_snapshot)`.

### Dónde NO se aplica / disonancias
- No se detectaron lugares donde se cree un `catalog_items` nuevo al modificar marca: el flujo correcto (supplier_price + derivada en budget_item) se respeta.
- `derived_from_supplier_price_id` se usaba antes para inferir source de un budget_item derivado — **regresión "888" en Tanda correctivos** mostró que era proxy viejo. Ahora `priceMaturity.ts:251-261` solo usa `supplier_price_id` actual (canónico).
- A confirmar: si OT modifica designación de un derivado y guarda, ¿se vuelve a derivar o se mantiene el derived_from original? (`updateBudgetItem` en OT actions ya tiene esa lógica con `criticalChanged && !validOfficialPick`).

### Gravedad
**Bajo.** Coherencia alta. La excepción `allowVariant=false` en compuestos está respetada en el único callsite que la podría violar.

---

## 6 — Snapshots (precio, receta, marca, family_code, etc.)

### Patrón canónico
- Campos que congelan datos en el momento de un evento (solicitud, ejecución, cierre de revisión) deben llamarse `*_snapshot` o vivir en una tabla `*_snapshots`.
- Cada snapshot debe declarar: qué congela, cuándo se dispara, dónde se consume, comportamiento del fallback null (legacy).

### Inventario exhaustivo

| Tabla | Campo | Congela | Disparado por | Consumido por | Fallback null |
|---|---|---|---|---|---|
| `price_request_items` | `designation_snapshot` | Designación pedida | RPC `create_price_review_request_atomic` (mig 026) | Compras A card, Compras B | "—" |
| `price_request_items` | `category_name_snapshot` | Categoría | RPC mig 026 | Compras A | null |
| `price_request_items` | `family_code_snapshot` | Familia (name post-mig031) | RPC mig 026 | Compras A, Compras B | null |
| `price_request_items` | `unit_symbol_snapshot` | Unidad/formato | RPC mig 026 | Compras A, trigger 029 (match estricto) | null → solo matchea si oficial es base |
| `price_request_items` | `brand_snapshot` | Marca pedida | RPC mig 026+028 | Compras A badge, trigger 029, feature variante | null → cualquier marca cierra (genérico) |
| `price_request_items` | `brand_locked_snapshot` | Lock marca componente | RPC mig 037 (composición) | Compras A badge | null/false |
| `price_request_items` | `supplier_locked_snapshot` | Lock proveedor componente | RPC mig 037 | Compras A badge | null/false |
| `price_request_items` | `recipe_id_snapshot` (**mig 047**) | Receta pedida (compuestos) | Action `createPriceReviewRequest` (rama compuestos) | Compras A árbol (`page.tsx`), `RevisionAnalysisPanel.dupStateForMember` | `recipe_id` vivo del budget_item |
| `catalog_recipe_snapshots` | `components_json` + `total_unit_price` | Árbol y total de receta al publicar/cotizar | Action `publishCompositionForPricing` (mig 038) | Compras A "ver composición enviada" | — |
| `compras_b_executions` | `designation_snapshot`, `family_code_snapshot`, `quantity_approved`, `net_price_ars_approved`, etc. | Estado del caso al ejecutar | Action ejecutar caso (mig 014/016/038) | Compras B dashboard, Gerencia | — |
| `price_snapshots` (a confirmar nombre) | designación + unidad | Estado al cerrar revisión | Action de cierre | Gerencia auditoría | — |

### Dónde se aplica bien
- Naming coherente: todos los campos congelados llevan `_snapshot` o viven en tabla `*_snapshots`.
- Fallback legacy declarado explícitamente en mig 029 (brand/unit) y mig 047 (recipe_id) + en código (`compras-a/page.tsx` `recipe_id_snapshot ?? recipe_id vivo`).
- Trigger 029 documenta su lógica de match estricto + fallback genérico en el header de la migración.

### Dónde NO se aplica / disonancias
- **`budget_items.brand`, `family_code`, `unit_symbol`**: NO llevan `_snapshot` pero actúan como cache redundante respecto del catálogo. Funcionan más como "lo que OT cargó manualmente" + "lo que se sincronizó del catálogo en algún momento". No están declarados ni como vivos ni como snapshot. **Sospechosos de caches stale sin fix automático** — el bug de marca del compuesto (Tanda 2) fue exactamente esto.
- **`budget_items.unit_price`**: cache del cálculo (cascade triggers mig 039-041 lo mantienen al día). Convive con `supplier_price_id` (pin) y `recipe_id` (pin). Funciona bien pero el contrato "qué tabla recompone esto y cuándo" está repartido en triggers múltiples — difícil de auditar.
- `compras_b_executions.*_snapshot`: confirmados los principales; **a confirmar** si hay otros campos congelados sin sufijo en mig 014/016.

### Gravedad
**Bajo.** Naming + fallback están bien. Lo que falta es una regla escrita: "todo campo en `budget_items` que duplique información del catálogo debe declararse cache (con trigger que lo mantenga) o snapshot (con sufijo). No puede quedar ambiguo".

---

## 7 — Nomenclatura de datos del catálogo

### Patrón canónico (detectado en datos reales)
- Em-dash `—` como separador entre atributos (categoría · familia · unidad).
- `×` (no `x`) entre dimensiones: `2×50`, `16 mm²`.
- Espacios respetados en marca (no normalizar): `Schneider Electric`, `Cambre`.
- Mayúsculas preservadas del input original.
- Expansiones manuales: `Schn` → `Schneider` ya aplicado en datos existentes (comentarios en migraciones).

### Dónde se aplica
- `scripts/import/**`: los imports históricos (canalización, cables, módulos) respetan el formato — los datos cargados son consistentes.
- Placeholders de formularios (`CatalogClient.tsx:199, 347`): ejemplos que sugieren la convención ("Canalización", "BPC perforada").

### Dónde NO se aplica / disonancias
- **Sin normalización automática al insertar nuevos ítems**. Los formularios aceptan input crudo:
  - `app/dashboard/oficina-tecnica/recetas/[compositeId]/InlineManualItemEditor.tsx:154-161`: input `maxLength={300}` sin validación de formato.
  - `app/dashboard/oficina-tecnica/recetas/[compositeId]/HierarchicalComponentSelector.tsx:118`: `fd.set('designation', itemText.trim())` solo trim.
  - `compras-a/PurchasesClient.tsx` `QuickAddForm`: idem.
- **Implicación**: dos usuarios que crean "Cable CU" vs "CABLE CU" generan dos filas distintas en `catalog_items`. Sin idempotencia de nomenclatura.
- No hay un helper `normalizeDesignationForStorage(s)` que aplique reglas (em-dash, `×`, casing).

### Gravedad
**Bajo.** La nomenclatura es indicativa, no enforced. El catálogo crece con duplicados sutiles si no hay disciplina de carga. Candidato para MASTER_PLAN si se quiere escalar.

---

## 8 — Convenciones de código y nombres

### 8.1 Columnas DB
- **Patrón canónico**: `is_*` (booleanos), `*_id` (FKs), `*_at` (timestamps), `*_snapshot` (congelados), `derived_from_*` (trazabilidad).
- **Aplicación**: 100% de adherencia en migraciones 035-047. Cero desvíos detectados.
- **Gravedad**: **Bajo** (alta adherencia).

### 8.2 Componentes React
- **Patrón canónico**: `PascalCase` + sufijo `Client` para client-side (`PurchasesClient`, `RecipesDashboardClient`, `CompositeEditorClient`); helpers internos `PascalCase` sin sufijo (`SearchSection`, `ItemsSection`); utilidades `camelCase` (`fmtArsInt`, `calcStatus`).
- **Aplicación**: consistente en todos los módulos.
- **Gravedad**: **Bajo** (cero desvíos).

### 8.3 Server Actions
- **Patrón canónico**: verbo + sustantivo (`createSupplier`, `addSupplierPrice`, `updateBudgetItem`, `deletePrice`, `selectComponentPrice`, `cancelPriceRequest`).
- **Aplicación**: consistente.
- **Gravedad**: **Bajo**.

### 8.4 Migraciones SQL
- **Patrón canónico**: `NNN_descripcion_objetivo.sql`. Aditiva + reversible (comentario de rollback en header). Documentación interna: problema + solución + naturaleza + reverso.
- **Aplicación**: 100% de adherencia 023-047. Cada migración documenta su rollback. Sin TXN bloqueantes.
- **Gravedad**: **Bajo**.

### Gravedad global
**Bajo.** Las convenciones están consolidadas. No requieren refactor; solo registrar en MASTER_PLAN como "reglas vigentes".

---

## 9 — Estructura de rutas y módulos

### Mapa de rutas del App Router

```
app/
├── (auth)/login + setup
├── dashboard/                                 ← raíz autenticada
│   ├── page.tsx                               ← home
│   ├── catalogo/                              ← Catálogo (categorías, familias, unidades)
│   │   ├── page.tsx
│   │   ├── actions.ts
│   │   └── CatalogClient.tsx
│   ├── oficina-tecnica/                       ← OT (proyectos, revisiones, recetas)
│   │   ├── page.tsx + NewProjectForm
│   │   ├── actions.ts
│   │   ├── [projectId]/
│   │   │   ├── page.tsx + NewRevisionForm
│   │   │   ├── actions.ts
│   │   │   └── revisiones/[revisionId]/
│   │   │       ├── page.tsx
│   │   │       ├── actions.ts + flowActions.ts
│   │   │       ├── RevisionWorkspace.tsx     (1399 líneas)
│   │   │       ├── RevisionAnalysisPanel.tsx (1040 líneas)
│   │   │       ├── SubcategoryComputeSection.tsx (1982 líneas)
│   │   │       ├── TypologyComputeBlock.tsx
│   │   │       ├── CompositeTooltip.tsx
│   │   │       └── ...forms inline
│   │   ├── recetas/
│   │   │   ├── page.tsx + actions.ts + RecipesDashboardClient
│   │   │   ├── nuevo/ (NewCompositeForm)
│   │   │   └── [compositeId]/
│   │   │       ├── page.tsx + CompositeEditorClient
│   │   │       ├── HierarchicalComponentSelector.tsx
│   │   │       └── InlineManualItemEditor.tsx
│   │   └── _components/OtSubNav.tsx          (subnav privada del área)
│   ├── compras-a/                             ← Compras A (catálogo de precios + solicitudes)
│   │   ├── page.tsx
│   │   ├── actions.ts                         (1367 líneas)
│   │   └── PurchasesClient.tsx                (4176 líneas — el archivo más grande)
│   ├── compras-b/                             ← Compras B (ejecución de compra por caso)
│   │   ├── page.tsx
│   │   ├── actions.ts + ComprasBClient.tsx + CasePanel.tsx
│   │   ├── types.ts + execution-constants.ts
│   └── gerencia/                              ← Gerencia (vistas agregadas + aprobación)
│       ├── page.tsx
│       ├── GerenciaClient.tsx + ProjectDashboard.tsx
│       └── ComprasBApprovalDashboard.tsx
```

### Patrones detectados
- **`app/dashboard/<area>/page.tsx` + `actions.ts` + `<Area>Client.tsx`**: estructura uniforme. Cada área tiene su server component (`page.tsx`) que hace queries y pasa props al client. Server actions co-localizadas en `actions.ts`.
- **`components/`** (raíz): solo shared real (layout, LogoutButton). 4 archivos.
- **`lib/`**: helpers transversales puros (sin estado). 10 archivos.
- **`types/`**: 1 archivo (`index.ts`) — tipos compartidos.
- **`scripts/`**: utilidades fuera de runtime — `db/apply_migration.py`, `import/*`, `smoke/*`, `cleanup/*`, `check-no-dev-server.cjs`.
- **`supabase/migrations/`**: 47 archivos, naming `NNN_descripcion.sql`.
- **`tests/e2e/`**: Playwright + helpers en `helpers/`.

### Dónde NO se aplica / disonancias
- `PurchasesClient.tsx` con **4176 líneas** es claramente un "god component". Mezcla catálogo + solicitudes + cascada + composición. Candidato a partir.
- `SubcategoryComputeSection.tsx` (1982 líneas) y `RevisionWorkspace.tsx` (1399) también son grandes pero más contenidos.
- `app/dashboard/oficina-tecnica/_components/OtSubNav.tsx` usa underscore prefix (convención de directorio privado de Next). Es el único caso. **OK pero único**.
- Acciones de cierre/ejecución de revisión viven en `flowActions.ts` separado de `actions.ts` en OT — convención semi-implícita.

### Gravedad
**Bajo** estructural; **alto** para `PurchasesClient.tsx` específicamente (mantenimiento). El MASTER_PLAN debería incluir una propuesta de partición.

---

## 10 — Helpers compartidos vs lógica duplicada

### Patrón canónico
Lógica que se usa en más de un módulo debe vivir en `lib/`. Helpers locales (dentro de un archivo) solo si son específicos a ese archivo.

### Helpers canónicos en `lib/`

| Helper | Archivo | Consumidores correctos |
|---|---|---|
| `matchesQuery` / `normalizeForSearch` | `lib/textSearch.ts` | `SubcategoryComputeSection`, `RecipesDashboardClient` |
| `resolveMaturity`, `buildAnalysisRows`, `MATURITY_LABEL`, `MATURITY_TONE` | `lib/priceMaturity.ts` | `RevisionAnalysisPanel`, `SubcategoryComputeSection` |
| `fetchAllRows` | `lib/supabaseHelpers.ts` | `compras-a/page.tsx`, others |
| `fetchOfficialUsdRate` | `lib/usd-rate.ts` | `compras-a/page.tsx`, `compras-b/page.tsx`, etc. |
| `REVISION_LOCKED_STATUSES` | `lib/constants.ts` | `compras-a/actions.ts`, `OT/actions.ts` |
| `cascadeNodeKey` | `compras-a/PurchasesClient.tsx` (helper local exportable) | 4 sitios en cascada (post-Tanda correctivos) — unificado en módulo, no en lib |

### Duplicaciones / re-implementaciones detectadas

#### 10.1 Normalización de búsqueda
- **Canónico**: `lib/textSearch.ts` `normalizeForSearch`.
- **Reimplementado**: `PurchasesClient.tsx:137-143` `normSearch` local. Misma intención, regex distinto (no usa NFD).
- **Gravedad**: **medio**.

#### 10.2 Cálculo monetario
- **Canónico**: `compras-a/actions.ts:125-152` `computeNetArs` + `computePerBaseArs`. Pero **no están en `lib/`**.
- **Reimplementado**: `compras-b/actions.ts:117-119` `calcNetArs` con **orden de parámetros distinto** (`(currency, unitPrice, discountPct, usdRate)` vs `(unitPrice, discountPct, currency, usdRate)`). Fórmula idéntica.
- **Riesgo real**: si un día cambia una regla (ej. redondeo), hay que tocar 2 lugares. Ya pasó con Compras B durante 2.J cuando se unificó display de USD.
- **Gravedad**: **medio**.

#### 10.3 Normalización de identidad
- `RevisionAnalysisPanel.tsx:212-214` `normalizeIdentity(s)` — trim + lowercase + collapse spaces.
- `oficina-tecnica/.../actions.ts:28-31` `normEq(a, b)` — idem, compara.
- `compras-a/PurchasesClient.tsx:3433` `norm = (s) => ...` — idem, inline.
- `compras-a/actions.ts` rama variant (Tanda 2): otra `norm` inline.
- **3-4 copias** de la misma normalización por todo el código.
- **Gravedad**: **bajo** (lógica trivial, pero molesta de mantener).

#### 10.4 `consolidateKey` / identidad consolidada
- `RevisionAnalysisPanel.tsx:198-204` arma key `effectiveCatalogId | designation | unit | brand | source`.
- `PurchasesClient.tsx:3453` (`RequestDetail.consolidateKey`) hace algo análogo: `eff | designation | unit | brand | source`.
- **Casi idénticos**. Vidas paralelas en módulos distintos.
- **Gravedad**: **bajo-medio**.

#### 10.5 Helpers solo locales (no duplicados, OK)
- `pickBestForRow`, `isBaseUnitVariant`, `calcStatus`, `MoneyDual`, `fmtPrice` — lógica específica de Compras A. Sin gemelos en otros módulos. **Correcto**.
- `worstState` (RecipesDashboardClient) — específico al dashboard. **Correcto**.

### Gravedad global
**Medio.** Lo que duele es la duplicación monetaria (10.2) y la duplicación de búsqueda (10.1). Las normalizaciones triviales (10.3) molestan pero no rompen.

---

## 11 — Tests E2E y cobertura de invariantes

### Suite actual

| Archivo | `test()` blocks | Tema |
|---|---|---|
| `smoke.spec.ts` | 3 | Smoke general (login, navegación básica) |
| `compuestos.spec.ts` | 1 (con sub-describe) | Editor de recetas + cómputo con compuesto (6 tests) |
| `compuestos-en-revision.spec.ts` | 1 | Compuestos en revisión + expansión en Compras (9 tests) |
| `composiciones-flujo-completo.spec.ts` | 1 | Flujo OT publica composición → Compras carga oficiales (4 tests) |
| `composiciones-escenarios-complejos.spec.ts` | 1 | Anidados, supersede, manual_ot cruzado, snapshots (26 tests) |
| `avisos-compuestos-solicitudes.spec.ts` | 1 | Avisos de compuestos en Solicitudes |

**Helpers**: `selectors.ts`, `auth.ts`, `db.ts`, `ui.ts`, `composites.ts`.

**Estado conocido**: ~52 passed / 2 skipped (según CURRENT_STATE.md). No se re-corrieron en Tanda correctivos ni Tanda 2 — validación liviana tsc+lint+build.

### Cobertura

✅ **Cubierto** (compuestos / OT⇄Compras A):
- Crear/editar recetas, cómputo con compuesto.
- Pedido de revisión con compuesto, expansión a componentes hoja.
- Anidados.
- Supersede + ediciones simultáneas.
- Cambios de estado de componentes.
- Manual_ot cruzado con compuestos.
- Panel de Análisis con anidados.
- Snapshot + recotización.
- Avisos en Solicitudes.

❌ **Sin cobertura E2E**:
- **Compras B** (`compras-b/*`): **cero tests E2E**. Es un módulo completo de ejecución de compra (selección de proveedores, opciones, aprobación) sin un solo test happy-path.
- **Gerencia** (`gerencia/*`): **cero tests E2E**. Aprobación, dashboard agregado, snapshots aprobados.
- **Catálogo** (`catalogo/*`): **cero tests E2E**. Crear categorías/familias/unidades.
- **Feature variante (Tanda 2)**: el flujo "OT pide marca X → Compras tilda variante → carga marca Y → pedido cierra → hermanos de revisión actualizados" no tiene test E2E. Solo validación manual.
- **Mig 047 (snapshot de receta pedida)**: el escenario "OT cambia receta, pedido sigue mostrando la original" no tiene test.
- **Badge "Abierta" filtrado por receta viva**: sin test.
- **Marca de compuesto coherente con receta viva**: sin test.

### Tests de invariantes vs flujos felices
- La mayoría de los tests son **happy path** (X hace Y → Z aparece).
- **Pocos invariantes explícitos**: ej. "el árbol mostrado nunca mezcla recetas distintas", "el badge Oficial modificado solo aparece cuando hay resolución de Compras", "marca y precio leen de la misma fuente para compuestos".
- Sin tests negativos generalizados (qué NO debe pasar cuando OT modifica algo post-solicitud).

### Gravedad
**Alto.** Compras B y Gerencia sin cobertura E2E es deuda grave dado que son módulos críticos para el negocio (ejecución de compra y aprobación). Las features de la Tanda 2 (variante, snapshot, badges filtrados, marca coherente) tampoco tienen tests — todo descansa en validación manual.

---

## Apéndice — Severidades, ordenadas

### Alto
- **11.** Cero cobertura E2E en Compras B y Gerencia. Features de la Tanda 2 sin tests.

### Medio
- **1.** Compras A reimplementa `matchesQuery` localmente.
- **3.** `MAT_LABEL`/`MAT_STYLE` bifurcados.
- **10.2.** `computeNetArs` vs `calcNetArs` duplicados (Compras A vs Compras B).
- **9.** `PurchasesClient.tsx` de 4176 líneas (mantenibilidad).

### Bajo (en orden)
- **8.** Convenciones de código (cero desvíos, mantener).
- **5.** Variantes / brand_locked / derived_from (coherente).
- **6.** Snapshots (naming OK, falta regla escrita para caches sin sufijo).
- **2.** Identidad / fuentes de verdad (mitigado por fixes recientes; deuda de nomenclatura `budget_items.*` cache vs snapshot).
- **4.** Optimistic UI (cumple en críticos; faltan excepciones declaradas para Compras B).
- **7.** Nomenclatura del catálogo (sin normalización auto al insertar).
- **10.1, 10.3, 10.4.** Duplicaciones menores (normalización, identidad).

---

## Recomendaciones para MASTER_PLAN

(Lista pasiva — no implementar; solo proponer al planificador.)

1. **Centralizar helpers transversales** en `lib/`: extraer `computeNetArs`, `normalizeIdentity`, `consolidateKey`, unificar `normSearch` con `matchesQuery`.
2. **Regla escrita sobre snapshots vs caches**: todo campo en `budget_items` que duplique info del catálogo debe declararse cache (con trigger documentado) o snapshot (con sufijo `_snapshot`). Sin ambigüedad.
3. **Cobertura E2E mínima**: Compras B happy path, Gerencia aprobación, feature variante OT→Compras, congelamiento mig 047.
4. **Partir `PurchasesClient.tsx`** en subcomponentes por concern (catálogo / solicitudes / cascada / composición).
5. **Inventario de estados visuales canónico**: unificar `MAT_LABEL`/`MAT_STYLE` con `MATURITY_LABEL`/`MATURITY_TONE`. Documentar la diferencia entre "Actualizado (frescura)" vs "Actualizado (origen oficial)".
6. **Normalización opcional al insertar items**: helper `normalizeDesignationForStorage(s)` que aplique reglas de nomenclatura.
7. **Tests de invariantes** (no solo happy path): "ningún display lee proxy stale cuando el dato vivo está disponible", "el árbol de un pedido nunca mezcla recetas".

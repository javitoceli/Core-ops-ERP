# IEC-ERP — Estado Actual (foto técnica, 2026-05-24)

> **Propósito de este documento.** No es un changelog. Es la foto de referencia
> técnica de la aplicación HOY, pensada para que un chat nuevo (sin el historial
> de esta sesión) pueda **diagnosticar desde cero el problema abierto del árbol
> de cascada lento** (sección 5) y entender el subsistema de compuestos. El
> changelog histórico vive en el git log y en versiones previas de este archivo.

---

## 0. Stack y convenciones

- **Next.js 15 App Router · React 19 · TypeScript strict (sin `any`) · Tailwind nativo** (sin tokens custom).
- **Supabase**: Postgres + RLS uniforme con `is_org_member(organization_id)`. Acceso desde la app vía `@supabase/ssr` (cliente PostgREST sobre HTTP, pool de requests chico → la saturación que vimos es de pool HTTP, no de conexiones PG crudas).
- **Mutaciones**: Server Actions + `revalidatePath` (nivel ruta) / `router.refresh()` (cliente). RPC PL/pgSQL para operaciones atómicas y cálculo de precios.
- **Optimistic UI obligatorio** en TODA mutación de usuario (regla dura §2.1 de `CLAUDE.md`). Patrón: estado local espejo de props, resync vía `useEffect([prop])`. **Única fuente de verdad = la DB; el optimistic refleja exactamente lo que hizo el server, no inventa.**
- **Migraciones**: `scripts/db/apply_migration.py` (psycopg2 + `DATABASE_URL` de `.env.local`).
- **E2E**: Playwright en build-mode (`npm run test:e2e` levanta `build && start`). Pre-hook `scripts/check-no-dev-server.cjs` aborta si :3000 está ocupado. NUNCA correr `npm run build` con `npm run dev` activo (corrompe `.next`).

---

## 1. Estado de la branch

### Mergeado en `main` (HEAD = `b1b2fb5`)
Todo hasta **Paquete 2.G** inclusive + unificación de moneda de Compras B:
- Paso 5 completo (Ítems Compuestos 2.A→2.D.4, mig 032–042).
- Paquete 2.E (catálogo de compuestos operable desde Compras A).
- Paquete 2.F (selección de precio por componente, **mig 043**).
- Paquete 2.G (avisos de compuestos en Solicitudes + optimistic en cascada, **mig 044** + regla dura Optimistic UI en `CLAUDE.md`).
- `926ef17` unificación display de moneda USD en Compras B (`MoneyDual`).

`main` llega hasta **mig 044**.

### Solo en `feat/compuestos-roles-y-pulido-catalogo` (sin pushear, sin merge)
20 commits por delante de `main`. Introduce **mig 045** (única migración nueva) + Paquetes 2.H, 2.I, 2.J y dos hotfixes. Commits clave (de más viejo a más nuevo):

| Commit | Qué trae |
|--------|----------|
| `3d3f9d0` | **2.H** modelo de roles OT/Compras — duplicar solo-marcas (**mig 045** `created_by_role`) |
| `9067179` | 2.H estado "Incompleto" + "Más barato·marca" en simples + buscador por tokens (5000) |
| `4dcbc19` | 2.H Eliminar precio con alerta de uso + badge Solicitudes sin F5 |
| `97da425` | 2.H botón "Solicitar actualización de precio" persistente |
| `5156a16` | 2.H autoría OT/Compras visible en tooltip del cómputo |
| `01acd73` | 2.H árbol de cascada con despliegue de un nivel + líneas guía |
| `c2ae6ae` | 2.H alerta de componente compartido + fila de Solicitudes no se corta |
| `a1021dd` | 2.H duplicar receta de Compras optimista |
| `bf5e22a` | **2.I/B1** marca fija respetada en `isOfficial` (display) + **B4** duplicar libera marcas |
| `9156902` | 2.I resto (anidados con estado/precio, árbol ordenado, refresh acotado) |
| `ecf90f5` | **2.J** page.tsx lazy (árbol al expandir) + duplicar trae precios de la receta elegida |
| `bb424a7` | **2.J** hotfix performance + escrituras confiables (sin poll de 45s, refresh liviano, optimista) |
| `c855d30` | **hotfix** regresión cargar-precio (reflejo optimista solo del ítem) |
| `8482c4f` | **hotfix** espejo optimistic↔resolución (marcar SOLO lo que el trigger 029 resolvió) |

(Los `docs:` intercalados actualizan este archivo.)

**Estado de validación de la branch:** tsc + lint + build limpios. Árbol de trabajo limpio. La branch espera el smoke manual del usuario antes de mergear.

---

## 2. Migraciones aplicadas (032 → 045)

Todas aditivas salvo 031 (drop de columna sin uso). Schema sin cambios destructivos. Las **relevantes para compuestos** en negrita.

| # | Qué hace |
|---|----------|
| 032 | Ítems compuestos: `catalog_items.kind` (`simple`/`composite`), tablas `catalog_item_recipes` + `catalog_item_components` + `catalog_recipe_snapshots`, función `compute_recipe_unit_price` recursiva, triggers anti-ciclos + recompute reactivo. |
| 033 | RLS de tablas de recetas → member-rw (`is_org_member`). |
| 034 | `budget_items.recipe_id` (override de receta por budget_item). |
| **035** | **`recipe_id` reinterpretado como pin explícito** (como `supplier_price_id`). `_compute_recipe_impl` amplía matching a TODOS los `source` con prioridad `oficial > manual_ot > proyectado > sugerido` y reporta **`price_state` granular** en el jsonb de salida. **Base del cálculo actual.** |
| 036 | Realtime publish para `supplier_prices`, `catalog_item_components`, `catalog_item_recipes`. |
| 037 | Solicitudes tipo `composition`: `price_review_requests.request_type` + `recipe_id` + `project_id` nullable. `price_request_items.brand_locked_snapshot`/`supplier_locked_snapshot`. |
| 038 | Snapshots + supersede: `catalog_recipe_snapshots` (taken_by, unique `(revision_id, recipe_id)`). `price_request_items.superseded_at/by` + `cancelled_at` + `change_reason`. `catalog_item_components.has_unsent_changes`/`pending_delete` + trigger de tracking. |
| 039 | Cascade de precio vivo de compuesto → `budget_items` (helper `refresh_budget_items_for_recipe()` + trigger en `catalog_item_components`). No aborta por `enforce_revision_lock`. |
| 040 | Complemento de 039 desde el trigger de `supplier_prices` (cambio de precio de componente también propaga). |
| **041** | **Cascada de precio recursiva hacia arriba**: `cascade_recipe_recompute(recipe_id, depth)` recompone estado + `budget_items` y sube por la cadena de anidación (cap 5). Re-cablea triggers de componentes y `supplier_prices` para compuestos anidados ≥2 niveles. |
| **042** | **Supersede transitivo**: `recipes_dependent_on(recipe_id)` (CTE recursiva hacia arriba, cap 5) devuelve la receta + todas las que la contienen. Usada por `supersedeRevisionRequestsForRecipe` para propagar supersede a solicitudes de revisión cuyo budget_item pinnea un ancestro. |
| **043** | **Selección de precio por componente**: `catalog_item_components.selected_supplier_price_id` (FK ON DELETE SET NULL). `_compute_recipe_impl` (CREATE OR REPLACE) usa el precio elegido si sigue vigente (activo + source válido + matchea brand/supplier lock); si no, cae al más barato. NULL = idéntico a mig 035. |
| **044** | **Elección de receta de compuesto anidado**: `catalog_item_components.selected_recipe_id` (FK a `catalog_item_recipes` ON DELETE SET NULL). `_compute_recipe_impl` baja por la receta elegida del anidado si es válida; si no, por `is_default`. Un solo nivel. NULL = idéntico a mig 043. |
| **045** | **Autoría de receta** (solo en branch): `catalog_item_recipes.created_by_role text NOT NULL DEFAULT 'ot'` + CHECK (`'ot'`/`'compras'`). **Metadata pura**: NO toca `_compute_recipe_impl`, triggers, RLS ni cálculo. Las variantes que Compras duplica se estampan `'compras'` → estructura congelada + autoría visible. |

> **Excepciones autorizadas a "no tocar `_compute_recipe_impl`":** mig 043 y 044 (ambas reemplazan la función vía CREATE OR REPLACE con comportamiento NULL-compatible). mig 045 NO la toca.

**Mig 029** (anterior, sigue activa y es central, ver sección 4): `resolve_price_requests_for_official` — resolución de solicitudes por **identidad estricta** (catalog_item + unidad efectiva + marca, normalizadas).

---

## 3. Arquitectura de compuestos

### 3.1 Modelo de datos
- `catalog_items.kind`: `simple` | `composite`. Un compuesto vive en su familia natural; se diferencia por `kind`.
- `catalog_item_recipes`: las **recetas** (variantes) de un compuesto. Columnas: `composite_item_id`, `name`, `is_default`, `state` (`borrador`→`pendiente`→`listo`), **`created_by_role`** (`ot`/`compras`, mig 045).
- `catalog_item_components`: los **componentes** de una receta. Columnas relevantes: `recipe_id`, `component_item_id`, `quantity` (decimal), `brand_text`, `brand_locked`, `supplier_id`, `supplier_locked`, `display_order`, **`selected_supplier_price_id`** (mig 043), **`selected_recipe_id`** (mig 044, para anidados).
- `budget_items.recipe_id`: pin explícito de la receta efectiva en una revisión.

### 3.2 Cálculo de precio — `_compute_recipe_impl` (RPC `compute_recipe_unit_price`)
Función PL/pgSQL **recursiva** (cap depth 5). Para una receta, por cada componente:
- **Simple** → resuelve precio:
  - Si `selected_supplier_price_id` set y sigue vigente (activo + source válido + matchea brand/supplier lock) → usa ese.
  - Si no → **el más barato per-base** entre los `supplier_prices` activos, con prioridad de source `oficial > manual_ot > proyectado > sugerido`. **Filtra por marca fija** si `brand_locked` (queries selected + fallback ambas filtran por marca — si no hay precio de esa marca, el componente queda sin precio).
- **Composite anidado** → recursa a `selected_recipe_id` si es válido, si no a la `is_default`.
- Devuelve `(total, components_resolved jsonb, missing_count, is_ready)`. Cada entrada de `components_resolved` trae **`price_state`** normalizado (`oficial`/`manual`/`proyectado`/`sugerido`/`sin_precio`) y `missing`.

**El RPC ya recorre todo el árbol server-side en un solo round-trip** y devuelve el total + el estado por componente. (Dato clave para la sección 5.)

### 3.3 Madurez / estados visibles del compuesto
La **madurez del compuesto = el peor estado entre sus componentes** (`deriveMaturity` en page.tsx / `getRecipeCascade`). Ranking: `oficial(0) > manual_ot(1) > proyectado(2) > sugerido(3) > sin_precio(4)`. Etiquetas en UI (capa visual, `lib/priceMaturity.ts`):
- `oficial` → **"Actualizado"**
- `manual` → **"Manual OT"**
- `proyectado` → **"Proyectado"** (antes "Vencido")
- `sin_precio` (compuesto con ≥1 componente sin precio) → **"Incompleto"** (etiqueta superficie compuesto-only; la de simples no se toca).

### 3.4 Modelo de roles OT / Compras (mig 045)
- **ESTRUCTURA** (componentes, cantidades, anidados, ítems nuevos) → **solo OT**.
- **PRECIO + MARCA** de componentes existentes → **Compras** (desde el catálogo).
- Compras puede **DUPLICAR** una receta SOLO para cambiar marcas (`duplicateRecipeForPricing` estampa `created_by_role='compras'`). La copia nace con marcas **desbloqueadas** (`brand_locked=false`) y trae `selected_supplier_price_id`/`selected_recipe_id` de la receta origen. **La estructura de la copia queda CONGELADA (readonly)**: en el editor de OT, las variantes `compras` ocultan tachito + "agregar componente" y la cantidad es readonly.
- Autoría visible: "Elaborado por Oficina Técnica/Compras" en el header del editor y en el tooltip del cómputo.

### 3.5 Marca fija (brand lock)
- OT puede **fijar** la marca de un componente (`brand_locked=true` + `brand_text`).
- Con marca fija, el cálculo solo considera precios de ESA marca. Sin precio de la marca → el componente queda **"Sin precio"** (no cae a otra marca más barata). Un pedido con marca fija **solo se resuelve cargando esa marca**.
- Esto se respeta en TRES capas que deben mantenerse coherentes: (a) `_compute_recipe_impl` (server, siempre lo respetó); (b) `buildCascade.isOfficial` en actions.ts (filtra `.ilike('brand', brand_text)` si brand_locked); (c) `buildRecipeTree` en page.tsx (mismo filtro). El bug de 2.I/B1 fue que (b)/(c) NO filtraban → mostraban marca equivocada / "Actualizado" falso.

### 3.6 La cascada — `getRecipeCascade` / `buildCascade`
`getRecipeCascade(recipeId)` (`compras-a/actions.ts:1082`) es lo que alimenta el árbol que ve Compras al expandir un compuesto o cambiar de receta. Hace:
1. 1 query: cargar la receta (`name`).
2. 1 RPC: `compute_recipe_unit_price` → `total` + `maturity` (derivada de `components_resolved`).
3. `buildCascade(...)` (`actions.ts:1028`): **camina el árbol en JS** para armar la estructura visual (designación, kind, cantidad, brand lock, `isOfficial`, `selectedSupplierPriceId`, hijos). **Este walk es la causa de la lentitud (ver sección 5).**

Devuelve `{ recipeId, recipeName, total, maturity, nodes }`. La estructura es **readonly**; lo editable son precios/marcas/selección (vía `selectComponentPrice`, `selectComponentRecipe`, `duplicateRecipeForPricing`).

---

## 4. Flujo de carga de precio y resolución de solicitudes

### 4.1 Trigger 029 — resolución por identidad estricta (DB, fuente de verdad)
`resolve_price_requests_for_official` (mig 029, AFTER INSERT/UPDATE en `supplier_prices`): cuando llega un `supplier_price` `source='oficial'` + `active`, cierra (`status='resolved'` + `resolved_supplier_price_id` + `resolved_at`) **solo** los `price_request_items` abiertos que coinciden en:
- `catalog_item_id`, y
- **unidad/formato efectivo** (símbolo del `pack_unit_id` si lo hay, sino unidad base) vs `unit_symbol_snapshot` (normalizado), y
- **marca**: `brand_snapshot` vacío = pedido genérico (cualquier marca cierra); si tiene marca, debe coincidir (case/whitespace insensitive) con `new.brand`.

Consecuencia de producto: **un pedido con marca fija solo se resuelve cargando ESA marca.** Cargar otra marca deja el item abierto (correcto).

### 4.2 Carga de precio oficial — `addSupplierPrice`
`addSupplierPrice(formData)` (`actions.ts:241`):
1. Inserta el `supplier_price`. El trigger 029 corre en DB y resuelve los items que matcheen estrictamente.
2. Lee `price_request_items` con `resolved_supplier_price_id = inserted.id` (lo que el trigger **efectivamente** resolvió) y **devuelve `resolvedItemIds: string[]`**.
3. Cascade pin: itera esos items y pinea `budget_items` respetando `REVISION_LOCKED_STATUSES`.

### 4.3 Reflejo optimista (cliente) — qué se reescribió en los hotfixes
Estado HOY tras los hotfixes de 2.J + el fix de espejo:
- **`PriceAddForm`** (en PurchasesClient): **sin `useTransition`**. Usa un estado `saving` simple; la escritura se awaitea (confiable; error inline si falla); el form **cierra al instante** (`onDone`); botón `disabled={saving}` = idempotencia. Props `onSaved?(resolvedItemIds)` + `skipRefresh?`. (≈ `PurchasesClient.tsx:2449`.)
- **`RequestsSection`**: mantiene `itemsState` local (resync `useEffect([requestItems])`). `markResolved(resolvedItemIds: string[])` marca como resueltos **SOLO esos ids exactos** (antes marcaba suelto por `catalog_item_id` → falso "resuelto" cuando la marca no matcheaba el trigger → rollback al resync). `hideReq`/`unhideReq` para cancelación optimista.
- **`RequestDetail`**: su `PriceAddForm` recibe `onSaved={(ids) => onItemResolved?.(ids)}` + `skipRefresh`. Cancelar solicitud es optimista (`onHide`, revierte con `unhide` si falla).

**Por qué este diseño** (la lección de los hotfixes): el reflejo de UNA solicitud NO debe depender de un `router.refresh` de toda la página (eso, con el page eager + poll, saturaba PostgREST y dejaba el form "pending" → parecía no guardar + reintentos → precios duplicados). Ahora: escritura awaiteada + reflejo de "solo lo que cambió" usando `resolvedItemIds` del trigger. **Una sola fuente de verdad: la DB; el optimistic marca exactamente lo que el trigger resolvió.**

---

## 5. ~~PROBLEMA ABIERTO~~ — RESUELTO (mig 046) — el árbol de cascada tardaba ~15s

> **✅ RESUELTO.** El árbol ahora abre en **1 round-trip (~223ms vs 6.8s)** vía la
> RPC `compute_composite_cascade` (mig 046), que arma el árbol anotado completo
> (estructura + `isOfficial` + total + madurez) server-side reusando
> `_compute_recipe_impl`. Se eliminó el walk N+1 serial (`buildCascade` y su gemelo
> `buildRecipeTree`). Además se sacó **todo** `router.refresh()` global de Compras A
> (reflejo local vía estado + `PriceMutationContext`), se unificó el optimistic a un
> patrón único, se agregó idempotencia (~10s) a `addSupplierPrice`, y se corrigió el
> atajo de la receta default (`loadRecipe` ya no cortocircuitaba a `info.nodes=[]`).
> El detalle de diagnóstico abajo queda como referencia histórica.

### 5.1 Síntoma (histórico)
Al **abrir** la cascada de un compuesto (expandir "Ver/Editar composiciones") y al **cambiar de receta**, el árbol tarda ~15s en aparecer. No muestra nada (o el estado pending) durante ese tiempo. No es un cuelgue: termina mostrando bien.

### 5.2 Qué cambió alrededor de esto (contexto de los últimos paquetes)
- **2.J/T2 — eager → lazy.** Antes, `compras-a/page.tsx` construía el árbol de los **31 compuestos** en cada render (`Promise.all` de `buildRecipeTree` ≈ **230 requests PostgREST**), y eso corría en **cada `router.refresh`**. Ahora `compositeInfoByItemId` trae **solo `total` + `maturity`** por compuesto (1 RPC `compute_recipe_unit_price` c/u) con **`nodes: []`** (`page.tsx:270-291`). El árbol se carga **al expandir**, vía `getRecipeCascade` (1 por compuesto abierto).
- **2.J/T1 — se eliminó el poll de 45s** que re-corría el page pesado en background.
- **`useTransition` reformado.** En `CompositeCascade` (PurchasesClient) hay 3 transitions separadas (`start` estructura / `startPrice` precio / `startDup` duplicar) para que no se bloqueen entre sí. El árbol se carga en `start(() => reloadView())` desde un `useEffect([])` al montar (`PurchasesClient.tsx:1538`). En `PriceAddForm` se **sacó** el `useTransition` (ver 4.3).

**Resultado de esos cambios:** se eliminó la saturación GLOBAL (230 req × cada refresh + poll). Pero la latencia de **abrir UN árbol** no se atacó — y ese es el síntoma actual.

### 5.3 Hipótesis técnica (por qué tarda ~15s pese a cargar "solo lo necesario")
El cuello de botella es **`buildCascade`** (`compras-a/actions.ts:1028`), invocado por `getRecipeCascade`. Es un **waterfall serial de round-trips PostgREST** (N+1 sin batch ni paralelizar):

```
buildCascade(recipe):
  1 query: catalog_item_components de la receta          (await)
  for cada componente (for...of con await DENTRO):        ← SERIAL
    - si simple:   1 query supplier_prices (isOfficial)   (await, maybeSingle)
    - si composite: 1 query receta default (si no hay selected_recipe_id) (await)
                    + recursión buildCascade(anidado)     (await) → multiplica
```

Para un compuesto con ~26 componentes eso son **~26+ round-trips secuenciales** solo en el primer nivel; con anidados, se multiplica por nivel. A ~150–400 ms por round-trip sobre el pool HTTP de `@supabase/ssr`, **26–40 round-trips secuenciales ≈ 5–15 s**. El árbol no se muestra hasta que la promesa entera de `getRecipeCascade` resuelve (no hay render progresivo). En la UI, ese tiempo se ve como pending porque el load está dentro de `useTransition` (`start(() => reloadView())`).

**Diagnóstico de raíz en una frase:** 2.J movió el problema de *cantidad* (31 árboles × cada refresh) a *latencia por árbol* (1 árbol, pero su construcción sigue siendo un waterfall serial de decenas de queries). Se redujo el volumen, no la latencia unitaria.

**Redundancia clave a explotar en el fix:** `compute_recipe_unit_price` (que `getRecipeCascade` YA llama, paso 2) **ya recorre todo el árbol server-side en UN round-trip** y devuelve `components_resolved` con `price_state` por componente. `buildCascade` vuelve a caminar el mismo árbol en JS solo para juntar designación/kind/brand-lock/isOfficial/selección. Gran parte de esa info se solapa con lo que el RPC ya computa.

### 5.4 Direcciones de fix candidatas (para el chat nuevo, sin compromiso)
- **(A) Paralelizar `buildCascade`**: `Promise.all` sobre los componentes en vez de `for...of await`; y **batchear** la verificación de `isOfficial` en UNA query `.in('catalog_item_id', [...])` por nivel (en vez de un `maybeSingle` por componente). Bajaría de ~30 round-trips a ~2-3 por nivel sin tocar DB.
- **(B) mig 046 — RPC `compute_composite_cascade(recipe_id)`** que devuelva el árbol anotado completo (estructura + price_state + designaciones + brand lock) en **1 round-trip**. El RPC ya hace el walk recursivo; extenderlo para emitir lo que la UI necesita colapsa ~30 round-trips en 1. Es la opción más limpia pero toca DB (requiere confirmación, regla 10). Ya estaba anotada como "mig 046 opcional".

> El chat nuevo debe **medir antes de tocar** (regla 10/11): instrumentar `getRecipeCascade`/`buildCascade` con timestamps para confirmar que el tiempo está en el waterfall y no en el RPC ni en el cliente, y reportar el reparto real (RPC vs walk vs render) antes de elegir A o B.

### 5.5 Archivos / funciones involucrados
| Archivo | Símbolo (línea aprox.) | Rol |
|---------|------------------------|-----|
| `app/dashboard/compras-a/actions.ts` | **`buildCascade` (1028)** | El waterfall serial. Sospechoso #1. |
| `app/dashboard/compras-a/actions.ts` | `getRecipeCascade` (1082) | Orquesta: 1 query receta + 1 RPC + `buildCascade`. |
| `app/dashboard/compras-a/page.tsx` | `compositeInfoByItemId` (270) | Lista lazy: `nodes:[]`, solo total+madurez. |
| `app/dashboard/compras-a/page.tsx` | `buildRecipeTree` (11) | Aún eager, PERO solo para `compositeTrees` (Solicitudes con budget_item), set acotado — no es el problema de la lista. |
| `app/dashboard/compras-a/PurchasesClient.tsx` | `CompositeCascade` (1419) | Estado `view`; `loadRecipe`/`reloadView` (1453/1503) llaman `getRecipeCascade`; `useEffect([])` (1538) carga lazy al montar; 3 `useTransition` (1439-1441). |
| `app/dashboard/compras-a/PurchasesClient.tsx` | `CascadeNode` (1285) | Render del nodo (flecha, columnas estado/precio, `forceExpand`, líneas guía). |
| DB | `_compute_recipe_impl` / `compute_recipe_unit_price` (mig 035→044) | Walk recursivo server-side YA existente (1 round-trip). Candidato a extender (fix B). |

---

## 6. Pendientes de producto conocidos (NO resueltos)

1. **Editar precio oficial desde Solicitudes**: hoy desde la solicitud se puede *cargar* un oficial (resuelve vía trigger 029), pero no editar el monto de un oficial ya existente sin ir al catálogo. Falta superficie de edición inline desde el detalle de la solicitud.
2. **Bloqueo de marca fija + proponer variante**: cuando OT fija una marca y Compras no tiene precio de esa marca, el componente queda "Sin precio" y no hay canal para que Compras **proponga** otra marca/variante a OT (Compras→OT no existe como canal). Hoy es un callejón sin salida operativo salvo que OT desfije la marca.
3. **Punto ámbar que no pasa a oficial**: hay casos reportados donde un componente/compuesto se queda en estado no-oficial (punto ámbar, ej. proyectado/manual) y no transiciona a "Actualizado" pese a tener oficial — revisar consistencia entre `price_state` del RPC y la derivación visual. **Sin diagnóstico de raíz cerrado.**
4. **Ítem manual sin familia**: ítems creados manualmente por OT que quedan sin familia natural (caen a "Varios <cat>"); falta una forma prolija de reclasificarlos. Relacionado: distinguir "manual_ot puro" de "ítem catalogado que vive en Varios" (hoy se infiere por `family.kind='varios'`).

### Archivado (feature futura, NO ahora — explícitamente diferido)
- **Editor de cómputo OT — swap por ítem de la misma familia**: al editar un ítem (ej. BPC Perforada 100mm) poder cambiarlo por otro de la misma familia (150mm, 200mm) desde el desplegable. Anotado como pendiente futuro, no implementar sin pedido.
- **mig 046 — RPC batcheada** para el árbol (ver sección 5.4 B). Optimización de performance opcional.

---

## Apéndice A — Modelo de datos clave (tablas del flujo de compuestos)

| Tabla | Campos relevantes |
|-------|-------------------|
| `catalog_items` | id, designation, category_id, family_id, unit_id (FK), **kind** (`simple`/`composite`) |
| `catalog_item_recipes` | id, composite_item_id, name, is_default, state (`borrador`/`pendiente`/`listo`), **created_by_role** (`ot`/`compras`, mig 045) |
| `catalog_item_components` | id, recipe_id, component_item_id, quantity, brand_text, brand_locked, supplier_id, supplier_locked, display_order, **selected_supplier_price_id** (043), **selected_recipe_id** (044), has_unsent_changes, pending_delete |
| `supplier_prices` | id, catalog_item_id, supplier_id, brand, net_price (computed), currency, usd_rate, **source** (`oficial`/`manual_ot`/`proyectado`/`sugerido`), active, pack_quantity, **pack_unit_id** (FK catalog_units). Todas las FK entrantes son **ON DELETE SET NULL** → hard-delete seguro. |
| `budget_items` | id, typology_id, catalog_item_id (nullable), supplier_price_id (pin), **recipe_id** (pin de receta), derived_from_* |
| `price_review_requests` | id, project_id, revision_id, **request_type** (`revision`/`composition`), recipe_id, status, target_date |
| `price_request_items` | id, request_id, catalog_item_id, budget_item_id, **unit_symbol_snapshot**, **brand_snapshot**, status, resolved_supplier_price_id, superseded_at/by, cancelled_at, change_reason |

### Triggers DB activos relevantes
- `resolve_price_requests_for_official` (029): resolución estricta (sección 4.1).
- `refresh_min_price_for_item` (020): solo `source='oficial'` gana `is_min_price`.
- Triggers de recompute en `catalog_item_components` y `supplier_prices` (032/039/040/041/043/044): recomputan receta + propagan a `budget_items` + suben por la cadena de anidación.
- `check_recipe_not_cyclic`, `validate_recipe_composite_kind`, `auto_default_first_recipe`.

---

## Apéndice B — Estado del piloto IEC (datos)
- 7 categorías base (Canalización, Cables, Cajas, Artefactos, Gabinetes, Protecciones, PAT) + **Módulos** poblada (54 ítems / 5 familias / **28 recetas** + "Varios Módulos").
- ~1.275 catalog_items base + ~439 supplier_prices base, 11 proveedores (incl. Starligh).
- **31 compuestos** activos (el número que aparece en las mediciones de perf de la sección 5).

## Apéndice C — Tests E2E
Suite Playwright build-mode: `compuestos.spec.ts` (6), `composiciones-flujo-completo.spec.ts` (4), `compuestos-en-revision.spec.ts` (9), `composiciones-escenarios-complejos.spec.ts` (26), `avisos-compuestos-solicitudes.spec.ts`, `smoke.spec.ts`. Total estable ~52 passed / 2 skipped. **No re-corrida en 2.H/2.I/2.J/hotfixes** (validación liviana tsc+lint+build). Helpers en `tests/e2e/helpers/`.

## Apéndice D — Variables de entorno
```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY   # solo server actions / scripts
DATABASE_URL                # psycopg2, scripts/db + scripts/import (URL-encode @ → %40)
```
USD rate: `https://dolarapi.com/v1/dolares/oficial` (pública, revalida 3600s).

---

> **Para el chat nuevo que va a atacar la sección 5:** empezá midiendo `getRecipeCascade`/`buildCascade` con timestamps en un compuesto pesado (ej. uno con muchos componentes), confirmá el reparto RPC-vs-walk-vs-render, y recién ahí elegí entre paralelizar/batch (fix A, sin DB) o la RPC batcheada (fix B, mig 046, requiere confirmación). No reintroducir `router.refresh` global ni el poll de 45s. Una sola fuente de verdad: la DB.

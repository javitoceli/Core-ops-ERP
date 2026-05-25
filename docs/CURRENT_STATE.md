# IEC-ERP — Estado Actual (checkpoint 2026-05-20)

> Reemplaza checkpoint 2026-05-19. **PASO 5 — Ítems Compuestos: CERRADO COMPLETO.** Todas las fases done: **2.A** (dashboard + editor + BOM, mig 034), **2.B** (compuestos en el cómputo de OT, mig 035/036), **2.B.1** (subtotal optimista, perf del editor, bloqueo de edición en cómputo, copy), **2.C** (tab Composiciones en Compras A + solicitudes de composición, mig 037), **2.C.1** (componentes resueltos visibles con edición, regla 2.1 optimistic UI), **2.D** (snapshots de composición al enviar a cliente, Recotizar, revisiones sobre pedido enviado con cascada de supersede, mig 038), **2.D.1/2.D.2** (precio + `price_state` vivo del compuesto propagado a `budget_items`, mig 039/040), **2.D.3** (compuestos en el Panel de Análisis + supersede a solicitudes de revisión + cascada de precio recursiva hacia arriba, mig 041), **2.D.4** (compuesto visible como manual_ot cuando el cálculo cae a ese fallback + supersede transitivo en anidados, mig 042). Backend completo migraciones 032-042. Playtest E2E de escenarios complejos integrado (`composiciones-escenarios-complejos.spec.ts`, 22 tests en 6 grupos). Suite E2E: **52 passed, 2 skipped, 0 failed** (build mode). **Post-Paso 5 (2026-05-22):** import **D-Módulos** (categoría Módulos poblada: 54 ítems, 5 familias, 28 recetas) + **Paquete 2.E** (catálogo de compuestos operable desde Compras A: readonly + bloqueo de carga simple + cascada "Ver/Editar composiciones" + duplicar composición modo Compras + filtro "Compuestos"; precarga marca/precio/unidad en el cómputo; "Vencido"→"Proyectado"; Stack2 en catálogo; limpieza de spam E2E) + **Paquete 2.F** (2026-05-23): **selección de precio por componente** (mig 043 `selected_supplier_price_id`; `_compute_recipe_impl` respeta la elección, fallback al más barato) en la cascada de Compras y en el editor de OT; familia "Varios Módulos" creada + fallback Varios en `createCompositeItem`; perf de navegación (Promise.all en revisión OT); "Oficial"→"Actualizado" (capa visual); dashboard "Composiciones" eliminado; duplicado de composición editable desde Compras; código muerto borrado. **Paquete 2.G** (2026-05-23): **avisos de compuestos reconectados a "Solicitudes"** de Compras A (al borrar el dashboard "Composiciones" en 2.F quedaron huérfanos — ahora las solicitudes `request_type='composition'` se muestran diferenciadas, con test E2E `avisos-compuestos-solicitudes.spec.ts`); **optimistic UI** en la cascada (selección de precio instantánea + recálculo autoritativo vía `getRecipeCascade`), edición de precio simple (cierre optimista) y alta de ítems (sin F5) + regla dura de Optimistic UI en CLAUDE.md; **fecha del precio** se actualiza a hoy al cambiar el monto; **display de moneda** unificado (`MoneyDual`: ARS grande + USD indicador, nunca USD como ARS); filtro "Compuestos" agrupado por familia + búsqueda por texto; límite de buscador 60→250; "Más barato (default)" muestra la marca elegida; **elección de receta de compuesto anidado** (un nivel, mig 044 `selected_recipe_id`; `_compute_recipe_impl` la respeta, NULL = default); key única por ruta en la cascada (fix warning de React). **Paquete 2.H** (2026-05-23): modelo de roles OT/Compras sobre compuestos (mig 045 `created_by_role`) — estructura sólo OT, precio+marca Compras, duplicar solo-marcas con estructura congelada; autoría visible (editor + tooltip cómputo); cascada con despliegue de un nivel + líneas guía; "Eliminar" precio con alerta de uso; botón "Solicitar precio" persistente; badge Solicitudes sin F5; estado "Incompleto"; "Más barato·marca" en simples; buscador 250→5000 + tokens + jerarquía categoría>familia; alerta de componente compartido; fila de Solicitudes con overflow-x-auto (detalle en Resueltos). **Paquete 2.I** (2026-05-23, sin migración): bug crítico de precios — "más barato vigente" ahora respeta la marca fija (el server ya la respetaba; era display: `CascadeNode` + `isOfficial` de los builders filtraban sin marca → mostraban otra marca; sin precio de la marca → "Sin precio"); anidados muestran estado+precio en la vista compacta; (USD x) también en "más barato"; duplicar de Compras libera marcas (estructura congelada); perf — seleccionar precio recalcula sólo el compuesto activo (sin router.refresh global) + transitions separadas; árbol con columnas alineadas, jerarquía y flecha en columna fija. **Paquete 2.J** (2026-05-23, hotfix, sin migración): tras 2.I la app de Compras quedó lenta y con escrituras que parecían no guardar — causa raíz = `compras-a/page.tsx` construía el árbol de los 31 compuestos eager (~230 requests PostgREST) en cada `router.refresh`, + un poll de 45s que lo re-corría en background → saturación (las escrituras persistían pero el form quedaba "pending" durante el refresh pesado y parecía no guardar). Fix: se sacó el poll; page.tsx trae sólo total+madurez (árbol lazy al expandir, 230→31 requests); guardar oficial cierra el form al instante (escritura confiable, el trigger 029 resuelve la solicitud — verificado); cancelar es optimista; (USD) debajo del ARS; duplicar permite elegir de cuál receta (trae sus precios desbloqueados). Backend migraciones 032-045. **Próximo paso: Paso 6 — Infraestructura IA** (MCPs, Claude in Chrome, Skills, subagentes y conectores).

## Stack
- Next.js 15 App Router · React 19 · TypeScript strict · Tailwind CSS
- Supabase + PostgreSQL · Server Actions + `revalidatePath` · RPC PL/pgSQL para operaciones atómicas
- RLS uniforme con `is_org_member(organization_id)`
- Local-first / optimistic UI en Oficina Técnica (estado lifted en `RevisionWorkspace`)

---

## Módulos implementados

### 1. Oficina Técnica
- CRUD proyectos, revisiones (vacía / desde plantilla / duplicada), niveles, tipologías, ítems
- Workspace de cómputo 3 paneles: Niveles → Tipologías → Ítems
- Carga asistida desde catálogo: combobox de designación con flip auto arriba/abajo, `UnitSelectorInline` (formato de venta) y `BrandSelectorInline` (marca/proveedor)
- `budget_revision_compute_sections`: secciones propias por revisión (ADR-016)
- Resumen de costos: Tip. base / Tip. ×N / Nivel aplicado / Total cómputo, con desglose Mat/MdO
- `RevisionAnalysisPanel` V2: dos lecturas (cobertura por cantidad + confiabilidad por monto), alertas de riesgo, dos modos de listado (Mayor impacto / Por categoría), target_date, detección de duplicados, botón "Enviar todo"
- Optimistic mutation lifecycle completo: `__draftStatus` con retry/discard, snapshot+rollback en edit, restore en delete

### 2. Catálogo
- Categorías → Subcategorías → Familias → Ítems (mig 031 dropeó `catalog_families.code` por falta de uso operativo).
- Familia `Varios` por categoría (mig 019).
- Unidades en `catalog_units` (FK obligatoria, no texto libre desde V2.1).
- Module admin en `/dashboard/catalogo`.

**Estado del piloto IEC (cargado completo desde el Excel F6):**
- 7 categorías, 81 familias, **1.275 `catalog_items`**, **439 `supplier_prices`**, 10 proveedores.
- Categorías y conteos:

  | Categoría     | Ítems | Precios oficiales |
  |---------------|-------|-------------------|
  | Canalización  | 485   | 70 |
  | Cables        | 485   | 70 |
  | Cajas         | 52    | 52 |
  | Artefactos    | 26    | 17 |
  | Gabinetes     | 117   | 119 |
  | Protecciones  | 184   | 72 |
  | PAT           | 69    | 41 |

- Proveedores cargados: Darsie, Feyro, Genrod, LPD S.A, Metal Ce, Ormazabal, Radioelectron, Schneider, Teclastar, TuyCo.
- Unidades cargadas: `m`, `uni`.
- Pendientes del F6: **D-Módulos** (espera diseño de Ítems Compuestos / BOM), **A-M.O.** (modelo de mano de obra a definir).
- Scripts de importación en `scripts/import/<categoria>/run_import.py` (idempotentes, BEGIN/COMMIT atómico, soportan `--dry-run` y `--execute`). Para las 4 últimas categorías hay un orquestador único: `scripts/import/run_all_remaining.py` que las corre en **una sola transacción atómica global**. Excel fuente queda fuera del repo (`.gitignore` excluye `scripts/import/*/source/`).

### 3. Compras A (V2 — proveedor → formatos)
Archivos principales: `app/dashboard/compras-a/`

#### Modelo Item → Proveedor → Formatos
```
Cable unipolar 10 mm² (unit_id=metro)
├─ Proveedor Electron
│   ├─ formato metro      / Samet / ARS 5.000   / fecha
│   ├─ formato rollo100   / Samet / ARS 480.000 / pack_quantity=100
│   └─ formato bobina5000 / Samet / USD 999     / pack_quantity=5000
└─ Proveedor Feiro
    ├─ formato metro      / Prysmian / USD 5    / pack_quantity=1
    └─ formato rollo100   / Prysmian / USD 500  / pack_quantity=100
```

- `PriceListView` agrupado por proveedor con tabla interna de formatos
- Acción primaria por ítem: **"+ Proveedor"** (no "+ Precio"). Form pide supplier explícito + primer formato.
- Dentro de cada grupo de proveedor: **"+ Formato"** abre form con supplier bloqueado
- Selector de formato es `<select>` de `catalog_units` (no texto libre desde V2.1)
- Mejor precio principal (`pickBestForRow`) compara SOLO variantes en unidad base — packs no falsean
- Edición inline de precios activos con regla conservadora de fecha (no infla vigencia si solo cambió metadata)

#### Tab Solicitudes (OT → Compras A)
- Agrupada por proyecto + revisión
- Tarjetas con conteo abiertos/resueltos/sin precio, impacto, fecha objetivo, marcador "✓ Lote completado"
- `RequestDetail` con consolidación V2.4 por identidad efectiva (×N badge)
- Diff visual de "oficial modificado" (V2.4 corrigido): compara contra `derived_from_supplier_price`, no contra `catalog_item.unit_id` base. Solo resalta lo que OT tipeó a mano.
- Botón dinámico "Cancelar / Cerrar solicitud" según haya trabajo previo
- Form "Cargar oficial" preselecciona formato pedido + muestra unidad base real del catálogo (V2.4)
- Columna renombrada "Precio al pedir" (snapshot) + hint "▸ oficial: $X" cuando está resuelto (V2.6)

### 4. Compras B (sin tocar — heredado de checkpoint anterior)
Flujo completo V1.1–V1.8 de cotización, estrategia, aprobación. Estados `pending_pricing → strategy_review → strategy_approved → tracking → closed`. Snapshot congelado post-aprobación. **Fuera de alcance del trabajo reciente.**

### 5. Gerencia (sin tocar — heredado)
4 áreas (`ot_privada`, `ot_publica`, `compras_b`, `obras`). `ComprasBApprovalDashboard` con 4 tarjetas de estrategia, executive summary, aprobar/devolver/solicitar detalle. **Fuera de alcance del trabajo reciente.**

### 6. Ítems Compuestos / Recetas / BOM (V2.7)

Concepto: un ítem del catálogo puede ser **simple** (comercial directo) o **composite** (ensamble de otros ítems del catálogo). Vive en la misma familia natural que ítems equivalentes simples; se diferencia por la columna `catalog_items.kind`. Un compuesto puede tener N recetas alternativas (variantes por marca o fabricante). Cada receta tiene componentes con cantidades decimales y locks opcionales de marca / proveedor. Estados de receta: `borrador` → `pendiente` → `listo`.

#### Backend (migraciones 032 + 033)

- **Tablas nuevas:**
  - `catalog_item_recipes` (id, organization_id, composite_item_id, name, is_default, state).
  - `catalog_item_components` (id, organization_id, recipe_id, component_item_id, quantity, brand_text, brand_locked, supplier_id, supplier_locked, notes, display_order).
  - `catalog_recipe_snapshots` (id, organization_id, recipe_id, revision_id, components_json, total_unit_price, snapshotted_at) — tabla creada vacía, lógica de inserción pendiente para Fase 2.D.
- **Alter:** `catalog_items.kind text NOT NULL DEFAULT 'simple' CHECK (simple|composite)`.
- **Funciones PL/pgSQL:**
  - `compute_recipe_unit_price(p_recipe_id)`: cálculo en vivo. Per-componente: si simple → MIN per-base entre oficiales activos (con filtros brand/supplier según locks); si composite → recursa a la receta `is_default` (max_depth=5 como defensa adicional al trigger anti-ciclos). Devuelve `(total, components_resolved jsonb, missing_count, is_ready)`.
  - `recompute_recipe_state(p_recipe_id)`: ajusta automáticamente `pendiente ↔ listo` según `is_ready`. `borrador` no se toca automáticamente (transición manual desde UI).
- **Triggers:**
  - `check_recipe_not_cyclic` (BEFORE INSERT/UPDATE en `catalog_item_components`): CTE recursivo, rechaza si el `component_item_id` contiene (directa o indirectamente) al `composite_item_id` de la receta.
  - `validate_recipe_composite_kind` (BEFORE INSERT/UPDATE en `catalog_item_recipes`): rechaza si el `composite_item_id` no es `kind='composite'`.
  - `auto_default_first_recipe` (BEFORE INSERT en `catalog_item_recipes`): la primera receta de cada compuesto se marca `is_default=true` automáticamente.
  - `trg_recompute_recipe_on_components` (AFTER INSERT/UPDATE/DELETE en `catalog_item_components`): re-evalúa `state` de la receta afectada.
  - `trg_recompute_recipes_on_supplier_prices` (AFTER INSERT/UPDATE/DELETE en `supplier_prices`): identifica recetas con componentes que usan ese `catalog_item_id` y las recompute. UPDATE filtra cambios económicos (source/active/net_price/usd_rate/pack_quantity/brand/supplier_id/catalog_item_id) para evitar trabajo innecesario.
- **RLS uniforme** `_all` con `is_org_member(organization_id)` (member-rw, igual que `catalog_items`). Mig 033 relajó el patrón inicial admin-write a member-rw, coherente con que las recetas son contenido editable del catálogo y OT necesita armarlas como parte de su flujo.
- **Tipos TS** en `types/index.ts`: `CompositeKind`, `RecipeState`, `CatalogItemRecipe`, `CatalogItemComponent`, `CatalogRecipeSnapshot`, `RecipeComponentResolved`, `ComputeRecipePriceResult`. `CatalogItem` extendido con `kind: CompositeKind`.
- **Smoke test** `scripts/smoke/items_compuestos.sql` (6/6 OK): estructura del compute, recompute respeta borrador, anti-ciclos rechaza auto-referencia, CHECK rechaza brand_locked sin brand_text, partial unique de `is_default` rechaza segunda default.

#### Frontend Fase 2.A + correcciones (mig 034 + 10 commits sobre `main`)

- **Migración 034:** `budget_items.recipe_id uuid REFERENCES catalog_item_recipes(id) ON DELETE SET NULL`. Trigger valida: si no-null → `catalog_item_id` debe ser composite, la receta debe pertenecer al mismo compuesto, y la receta no puede estar en `borrador`. Override por budget_item de la receta efectiva (default → custom).
- **Ruta nueva** `/dashboard/oficina-tecnica/recetas`: lista de compuestos agrupada por Categoría → Familia, tabs de filtro de estado (Todos/Borrador/Pendiente/Listo) con contadores reales, buscador full-text por designación/categoría/familia. Card con pill del peor estado entre sus recetas. Sub-nav OT (Proyectos / Recetas).
- **Ruta nueva** `/dashboard/oficina-tecnica/recetas/[compositeId]`: editor completo del compuesto.
  - Form de ítem (designación + unidad) con save explícito.
  - Tabs horizontales por receta + dot de estado + flag `default`.
  - Acciones por receta: renombrar (modal in-app), marcar como default, borrar (con confirmación + promoción automática si era default).
  - Tabla de componentes editable inline: **Componente** (con ícono Stack2 si es composite, etiqueta `· manual` si es de familia `varios`) · **Cant.** (input decimal) · **Marca** (input editable con `<datalist>` de marcas conocidas + checkbox "Fijar" — solo habilitado si hay texto) · **Observación** (input texto, persiste en `catalog_item_components.notes`) · **Precio u.** (resuelto vía `compute_recipe_unit_price`, "Sin precio" en ámbar si falta) · acción eliminar.
  - **Selector jerárquico** de 4 columnas para agregar componente: `Categoría → Familia → Ítem (input + datalist editable) → Unidad → Agregar`. Si el texto del Ítem no matchea un catalogado, se interpreta como creación manual y la columna Unidad se habilita. Excluye el propio compuesto del listado (anti-ciclos en UI).
  - **Crear ítem manual** desde el selector: crea en familia `Varios` de la categoría y auto-agrega como componente.
  - **Edición inline de ítem manual** desde el editor: ícono lápiz al lado del nombre del ítem (solo si `family.kind='varios'`) abre popover con `createPortal` para corregir designación / categoría / familia / unidad sin salir del editor.
- **Ruta nueva** `/dashboard/oficina-tecnica/recetas/nuevo`: wizard mínimo (designación + categoría + familia + unidad) que crea compuesto + receta `Default` vacía y redirige al editor.
- **Flujo de estados:**
  - Único botón principal: "Enviar a Compras A" (solo en `borrador`, requiere ≥1 componente).
  - Al enviar: receta pasa a `pendiente`, redirect a la lista con `?notice=enviada` → banner verde 4s en el dashboard.
  - **Sin botón "Volver a Borrador"**: editar en `pendiente`/`listo` no cambia el state. El trigger backend re-evalúa `pendiente ↔ listo` automáticamente.
- **Replicar receta existente**: el modal "Nueva receta" tiene radio "Crear vacía" vs "Replicar receta existente" (dropdown con recetas del compuesto). `replicateRecipe(sourceRecipeId, newName)` copia todos los componentes (quantity, brand_text, brand_locked, notes, display_order) a la nueva receta en `borrador`. Rollback manual si falla la copia.
- **Optimistic UI** en cantidad, marca (texto + fijar), observación, eliminar, reordenar, renombrar receta. Patrón replicado del cómputo OT (`__draftStatus: 'saving' | 'failed'`, opacity 60% sutil, banner rojo inline + botón ✕ al fallar). Inputs siguen editables mientras guarda.
- **Auto-refresh** del editor cada 30s (`router.refresh()`) para reflejar precios cargados desde Compras A sin pedir F5.
- **Modales in-app** (sin `window.prompt`/`confirm`): `ConfirmModal` (genérico, variante `danger`) + `NewRecipeModal` (input + radio + dropdown) + popover de edición de ítem manual.
- **Columna Proveedor eliminada del editor**: OT no maneja proveedores. `supplier_id` y `supplier_locked` siguen en DB sin uso desde este editor (los snapshots de lock de Fase 2.C/2.D los exponen a Compras vía `price_request_items`).
- **Server actions** (`recetas/actions.ts`): `createCompositeItem`, `updateCompositeItem`, `createRecipe`, `replicateRecipe`, `renameRecipe`, `setDefaultRecipe`, `deleteRecipe`, `transitionRecipeState`, `addComponent`, `updateComponent`, `removeComponent`, `reorderComponents`, `createManualSimpleItem`, `updateManualSimpleItem`, `computeRecipePrice`.

#### Cerrado — Paso 5 completo (✅ 2026-05-20)

- **Fase 2.A**: dashboard de composiciones + editor + selector jerárquico + replicar receta + ítems manuales inline + optimistic UI + modales in-app. Mig 034 (`budget_items.recipe_id`).
- **Fase 2.B**: ítems compuestos en el cómputo de OT — ícono Stack2 en filas de compuesto, tooltip oscuro con resolución por componente, `RecipeSelectorInline` para cambiar la composición pinneada desde la fila, Realtime acotado con auto-refresh, bloqueo al borrar composición en uso, copy "Crear y solicitar precios". Migraciones 035 (pin explícito + `price_state` granular) y 036 (Realtime publish).
- **Fase 2.B.1**: subtotal escala con cantidad en el editor, performance del editor (queries paralelas), bloqueo de edición de campos no permitidos en composites desde el cómputo, copy "Ítems compuestos", confirmar cantidad con Enter, suite E2E de compuestos 6/6 verde.
- **Fase 2.C**: tab "Composiciones" en Compras A con tarjetas colapsables, carga inline reusando `PriceAddForm`, Realtime + polling. Al publicar una composición se crea un `price_review_request` de tipo `composition` con los componentes sin oficial. Mig 037 (`request_type`, `recipe_id`, `project_id` nullable en `price_review_requests`; `brand_locked_snapshot`/`supplier_locked_snapshot` en `price_request_items`).
- **Fase 2.C.1**: componentes resueltos quedan visibles abajo con precio + "Editar" inline; subtotal de composición con optimistic UI; regla **2.1 de CLAUDE.md** (optimistic UI obligatorio).
- **Fase 2.D**: **snapshots** de composición al pasar la revisión a `enviada_cliente` (hook en `markRevisionSentToClient` → `catalog_recipe_snapshots`, reusando la tabla de mig 032 + `taken_by`/unique de mig 038); el cómputo de revisiones enviadas/aceptadas lee del snapshot congelado (badge "Snapshot"). **Recotizar** (enviada→borrador con motivo ≥20 chars en `revision_status_events`; snapshots se conservan). **Revisiones sobre pedido enviado**: `notifyCompositionUpdate` supersedea/cancela `price_request_items`; `removeComponent` soft-delete (`pending_delete`); trigger de tracking `has_unsent_changes`; banner "Avisar actualización" en el editor; cascada inline en Compras A ("Versión anterior" → item nuevo, "Cancelado por OT", badge "Revisión recibida"). `getRecipeUsage` excluye revisiones enviada/aceptada. Mig 038.
- **Fase 2.D.1** (correctivo post-validación): **precio vivo de compuesto propagado a `budget_items`** vía triggers DB — mig 039 (cambios de composición en `catalog_item_components`) y mig 040 (cambios de precio de componente en `supplier_prices`) recalculan `compute_recipe_unit_price` y propagan el total a `budget_items.unit_price` de revisiones no snapshoteadas/bloqueadas (excluyen estados legacy-locked + snapshot, así nunca abortan por `enforce_revision_lock`). **Ícono Stack2 preservado** tras updates optimistas (la fila temp arranca con `catalog_item_id`/`recipe_id`; `updateBudgetItem` devuelve `recipe_id`).
- **Fase 2.D.2** (correctivo final): **`price_state` oficial cuando todos los componentes del compuesto están oficiales**. La fila de compuesto en el cómputo derivaba "es oficial" de `bestPrices[catalog_item_id]` (inexistente para compuestos) y caía siempre en estilo no-oficial (cursiva + punto ámbar). Ahora se deriva de los componentes resueltos (`recipePricesById`, en vivo para borrador/aprobada y del snapshot para enviada/aceptada): oficial sólo si todos los componentes están en oficial. Sin migración (fix de cliente en `SubcategoryComputeSection`).

#### Decisiones de diseño (Paso 5 cierre)

- Snapshot vía **server action** (no trigger PL/pgSQL) — consistente con `approveRevisionForClient`.
- **Soft-delete** de componentes (`pending_delete`) para no perder el vínculo con su `price_request_item` antes de avisar a Compras.
- `compute_recipe_unit_price` sin cambios (lee componentes vivos del catálogo).
- Resolución de solicitudes de composición reusa el trigger 029 + `rollupPriceRequest` (este último ahora ignora items superseded/cancelled).

---

## Flujo OT ⇄ Compras A — estado al cierre

### 1. Carga de ítem en OT
- Combobox de designación (portal con flip + maxHeight adaptativo + onClick reabre)
- Al elegir ítem catalogado: autopopula unidad base, marca y precio con la opción oficial más barata **en unidad base** (no auto-pickea rollo/bobina aunque sea cheapest per-unit)
- `UnitSelectorInline` aparece con chevron solo si hay >1 formato oficial. Al cambiar formato → auto-pickea cheapest de ese formato.
- `BrandSelectorInline` filtra opciones por unidad actual. Al pickear → pin oficial + pin "last official" para detectar derivación posterior.
- Estado `rowSupplierPriceId` (pin actual) + `rowLastOfficialPickId` (referencia de derivación, no se limpia con tipeo manual).

### 2. Derivación (oficial modificado)
- **Al editar** (`updateBudgetItem`): si el ítem estaba linkeado a un oficial kind='normal' y `criticalChanged` AND no es `validOfficialPick` → deriva.
- **Al crear** (`createBudgetItem`, V2.6): si el usuario auto-completó desde una opción oficial y luego tipeó manual antes de "+ Agregar" → frontend envía `catalog_item_id=null + derived_from_*` → server persiste, salta promoción Varios, salta `syncManualOtPrice`.
- `criticalChanged` usa `normEq` (trim + lower + collapse spaces; epsilon 0.01 en precio) → cambios cosméticos no derivan.
- Variante derivada NO se desvía a familia Varios. NO genera manual_ot fantasma.

### 3. Precio guardado en budget_item (V2.5)
- Si `budget_item.unit_symbol` coincide con `pack_unit_symbol` del oficial → `unit_price = net_price_ars` (precio del pack completo).
- Si está en unidad base → `unit_price = per_base_ars` (net dividido por pack_quantity).
- Aplica tanto en `addSupplierPrice` cascade como en `updateSupplierPrice` cascade y en el selector OT.
- Resultado: 2 rollos × $999.999 = $1.999.998 correctamente. No se multiplica por per-metro.

### 4. Solicitudes (OT → Compras A)
- `RevisionAnalysisPanel` consolida ítems por identidad efectiva (catalog efectivo + designación + unidad + marca + source) — un ítem repetido en N tipologías = una fila con ×N.
- Bug 2.4 + V2.6: derivados resuelven categoría/familia desde `derived_from_catalog_item_id` (no caen en "Sin categoría"). Unidad/formato real se respeta (no se reemplaza por base del catálogo).
- Botón "Solicitar" expande grupos a sus N miembros, los manda al RPC.
- RPC `create_price_review_request_atomic` (mig 026): valida revisión locked, deduplica por `(budget_item_id, request abierta en misma revisión)`, rollback si todo dup. Retorna `{request_id, inserted, skipped}`.
- Snapshots persistidos: designation, category_name, family_code, unit_symbol, brand, current_source, current_price_ars, estimated_impact_ars, ot_note, derived_from_*.

### 5. Compras A resuelve solicitud
- Trigger DB `resolve_price_requests_for_official` (mig 029 estricto): cierra request_items solo si coinciden `catalog_item_id + unidad efectiva del nuevo precio + brand` (todos normalizados case/whitespace). Snapshots vacíos = "pedido genérico, cualquier marca cierra".
- Antes (pre-029): cerraba todo con mismo `catalog_item_id` → cerraba pedidos en `m` al cargar oficial en `rollo100`. Corregido.
- `addSupplierPrice` cascade pin: itera `touched` (request_items resueltos), pinea `budget_items` respetando `REVISION_LOCKED_STATUSES` y eligiendo precio según `budget_item.unit_symbol`.
- `updateSupplierPrice` cascade: re-pinea cuando hay `economicChanged` (incluye cambio en `pack_quantity`).

### 6. Selector V1.2.4 + V2.3
- OT puede elegir entre opciones oficiales sin disparar derivación falsa.
- Server valida con `validOfficialPick` (query a `supplier_prices` con filtro `id + organization_id + source='oficial' + active=true + mismo catalog_item_id`).
- Solo derivación si `criticalChanged && !validOfficialPick`.

### 7. Variantes derivadas operables (V1.2.1)
- Variante con `catalog_item_id=null` pero `derived_from_catalog_item_id` set: el Panel la deja seleccionable; el RPC envía el oficial original como `catalog_item_id` del request_item para que el trigger DB la resuelva al llegar oficial.
- Compras A acepta `effectiveCatalogId = catalog_item_id ?? derived_from_catalog_item_id` para el botón "Cargar oficial".
- Badge violeta "Oficial modificado" en Compras A con tooltip explicativo.

### 8. Source resolution V1.2.3
- `buildAnalysisRows` resuelve source de derivadas pinneadas vía `supplierPriceSourceById` lookup (construido en page.tsx desde supplier_prices reales).
- Derivada con `supplier_price_id` apuntando a oficial → source='oficial' (no manual_ot falso).

---

## Modelo de datos clave

### Tablas principales del flujo
| Tabla | Campos relevantes |
|-------|-------------------|
| `catalog_items` | id, designation, category_id, family_id, **unit_id** (FK obligatoria), cost_type |
| `catalog_units` | id, symbol (org-scoped) |
| `supplier_prices` | id, catalog_item_id, supplier_id, brand, unit_price, discount_pct, net_price (computed), currency, usd_rate, price_date, is_min_price, **source** (`oficial`/`manual_ot`/`proyectado`/`sugerido`), validated_at, **pack_size_label**, **pack_quantity**, **pack_unit_id** (FK a catalog_units) |
| `budget_items` | id, typology_id, subcategory_key, free_description, unit_symbol (texto), unit_price, quantity_base, catalog_item_id (nullable), **supplier_price_id** (pin), **derived_from_catalog_item_id**, **derived_from_supplier_price_id** |
| `price_review_requests` | id, project_id, revision_id, requested_by, status, note, **target_date**, resolved_at |
| `price_request_items` | id, request_id, catalog_item_id, budget_item_id, designation_snapshot, category_name_snapshot, family_code_snapshot, **unit_symbol_snapshot**, **brand_snapshot**, current_source, current_price_ars, estimated_impact_ars, ot_note, status, resolved_supplier_price_id, **derived_from_***  |

### Triggers DB activos
- `refresh_min_price_for_item` (mig 020): solo `source='oficial'` puede ganar `is_min_price`.
- `resolve_price_requests_for_official` (mig 029): resolución estricta por identidad.
- `set_updated_at` en `price_review_requests` y `price_request_items`.

### RPC
- `create_price_review_request_atomic(uuid, uuid, text, date, jsonb) → jsonb` (mig 026 + 028): atómica con validación de locked, dedup, snapshot de brand.

---

## Migraciones aplicadas

| # | Propósito |
|---|-----------|
| 001 | Schema base (catalog, projects, revisions, levels, typologies, budget_items, supplier_prices, suppliers) |
| 002 | Bootstrap setup org |
| 003 | `projects.cotizante` |
| 004 | `budget_typologies.description` |
| 005 | `manual_budget_items` legacy |
| 006 | `supplier_prices.notes` |
| 007 | Fix `is_min_price` trigger |
| 008 | `usd_rate` y comparación ARS |
| 009 | `budget_items.supplier_price_id` (V1.2 pin) |
| 010 | Compute template categories |
| 011 | Revision template link |
| 012 | Revision compute sections (ADR-016) |
| 013 | `projects.operating_area` |
| 014 | Compras B base |
| 015 | Revision flow estados |
| 016 | Compras B ejecución (snapshots) |
| 017 | `section.varios_pct` |
| 018 | Índices org perf |
| 019 | Familia Varios por categoría |
| 020 | `supplier_prices.source` + `is_min_price` filtra oficial |
| 021 | `catalog_item_acceptance` (creado) |
| 022 | Reversa 021 (decisión de producto post-prueba) |
| 023 | `price_review_requests` + `price_request_items` + trigger resolución |
| 024 | `derived_from_catalog_item_id` + `derived_from_supplier_price_id` (V1.2) |
| 025 | `price_review_requests.target_date` |
| 026 | RPC `create_price_review_request_atomic` (V1.2.1) |
| 027 | `supplier_prices.pack_size_label` + `pack_quantity` (V2 base) |
| 028 | `supplier_prices.pack_unit_id` FK + `price_request_items.brand_snapshot` + RPC actualizada |
| 029 | Trigger refinado por identidad estricta (V2.5) |
| 030 | Unique constraints duros: `catalog_families (org, category_id, lower(trim(name)))`, `catalog_items (family_id, unit_id, lower(trim(designation)))`, `catalog_units (org, lower(trim(symbol)))` |
| 031 | Drop `catalog_families.code` (sin uso operativo; sólo servía como slug en el Excel original). 12 archivos de UI/queries/types actualizados |
| 032 | Ítems compuestos: `catalog_items.kind`, tablas `catalog_item_recipes` + `catalog_item_components` + `catalog_recipe_snapshots`, función `compute_recipe_unit_price`, trigger anti-ciclos, `recompute_recipe_state` con triggers reactivos en componentes y `supplier_prices` |
| 033 | Relaja RLS de tablas de recetas: de `_member_read` + `_admin_write` (patrón estructural) a `_all` (member-rw, patrón de `catalog_items`) — coherente con que las recetas son contenido editable de OT, no estructura organizacional |
| 034 | `budget_items.recipe_id` (override por budget_item de la receta efectiva del compuesto). Trigger valida que la receta pertenezca al mismo compuesto y no esté en `borrador` |
| 035 | `recipe_id` reinterpretado como **pin explícito** (mismo patrón que `supplier_price_id`): backfill de budget_items composite con la receta default usable. `_compute_recipe_impl` amplía matching a todos los `source` de `supplier_prices` con prioridad oficial > manual_ot > proyectado > sugerido, y reporta `price_state` granular (`oficial`/`manual`/`proyectado`/`sugerido`/`sin_precio`) en el jsonb de salida |
| 036 | Habilita Realtime (ALTER PUBLICATION) para `supplier_prices`, `catalog_item_components`, `catalog_item_recipes`. Idempotente |
| 037 | Solicitudes de precio tipo `composition`: `price_review_requests.request_type` + `recipe_id` + `project_id` nullable + constraint de forma por tipo + index parcial. `price_request_items.brand_locked_snapshot` + `supplier_locked_snapshot` (Fase 2.C) |
| 038 | Snapshots + supersede (Fase 2.D): `catalog_recipe_snapshots` (+ `taken_by`, unique `(revision_id, recipe_id)`, RLS member-all). `price_request_items.superseded_at/by` + `cancelled_at` + `change_reason`. `catalog_item_components.has_unsent_changes` + `pending_delete` + trigger de tracking |
| 039 | Cascade de precio vivo de compuesto a `budget_items` (Fase 2.D.1): helper `refresh_budget_items_for_recipe()` + trigger AFTER en `catalog_item_components` + index parcial `idx_bitems_recipe`. Propaga `compute_recipe_unit_price` a `budget_items.unit_price` excluyendo revisiones snapshot/cerradas/legacy-bloqueadas (no aborta por `enforce_revision_lock`; sólo setea `unit_price`, sin recursión) |
| 040 | Complemento de 039: reusa `refresh_budget_items_for_recipe()` desde el trigger existente de `supplier_prices` para que un cambio de precio de componente también propague a `budget_items` |
| 041 | Cascada de precio recursiva hacia arriba (Fase 2.D.3): `cascade_recipe_recompute(recipe_id, depth)` recompone estado + `budget_items` y sube por la cadena de anidación (cap 5). Re-cablea los triggers de `catalog_item_components` (039) y `supplier_prices` (032/040) para preservar el invariante 2.D.1 en compuestos anidados ≥2 niveles |
| 042 | Supersede transitivo (Fase 2.D.4): función `recipes_dependent_on(recipe_id)` (CTE recursiva hacia arriba, cap 5, STABLE, invoker rights) que devuelve la receta dada + todas las que la contienen directa o transitivamente. Usada por `supersedeRevisionRequestsForRecipe` para propagar el supersede a solicitudes de revisión cuyo `budget_item` pinnea un compuesto raíz que contiene al anidado editado |

| 043 | Selección de precio por componente (Fase 2.F): `catalog_item_components.selected_supplier_price_id` (nullable, FK ON DELETE SET NULL). `_compute_recipe_impl` (CREATE OR REPLACE) usa el precio elegido si sigue vigente (activo, source válido, matchea brand/supplier lock); si no, cae al más barato (con NULL el resultado es idéntico a mig 035). Gate del trigger `trg_refresh_bitems_on_components` incluye la nueva columna para disparar recompute. Excepción documentada a "no tocar _compute_recipe_impl" |
| 044 | Elección de receta de compuesto anidado (Fase 2.G/B9): `catalog_item_components.selected_recipe_id` (nullable, FK a `catalog_item_recipes` ON DELETE SET NULL). `_compute_recipe_impl` (CREATE OR REPLACE) baja por la receta elegida del anidado si es válida (existe y pertenece a ese compuesto); si no, por la `is_default` (con NULL el resultado es idéntico a mig 043). Gate del trigger `trg_refresh_bitems_on_components` incluye la nueva columna. Un solo nivel de elección. Excepción documentada a "no tocar _compute_recipe_impl", autorizada |
| 045 | Autoría de receta (Fase 2.H/B2+B8): `catalog_item_recipes.created_by_role text NOT NULL DEFAULT 'ot'` + CHECK ('ot'\|'compras'). Metadata pura: NO toca `_compute_recipe_impl`, triggers, RLS ni cálculo de precios. Las variantes que Compras duplica se estampan 'compras' → estructura congelada (readonly) y autoría visible. Recetas existentes quedan 'ot' |

Total: **45 migraciones** (001-045). Todas aditivas desde 023, salvo 031 que dropea columna sin uso. RLS sin tocar antes de 033 (que relaja policies recién creadas en 032; 038 relaja la de snapshots a member-all). 041/042 son funciones/triggers; 043/044 agregan columna nullable + reemplazan función/trigger; 045 agrega columna de metadata pura (sin tocar función/trigger/RLS). Schema sin cambios destructivos.

---

## Tests E2E (Playwright)

- **`tests/e2e/compuestos.spec.ts` — 6/6 verde** (Fase 2.B + 2.B.1). Estable en corridas consecutivas (~55s). Cada test crea su propio fixture vía service role y lo limpia en `finally` (data-independiente):
  1. Compuesto cargado renderiza con composición pinneada (no "— sin composición —").
  2. Tooltip al hover muestra componentes resueltos con pills de `price_state`.
  3. Cambiar composición persiste tras refresh (espera la response del POST de la server action antes de recargar).
  4. Compuesto sin composiciones publicadas no aparece en el combobox de carga.
  5. Subtotal del componente escala con cantidad en el editor.
  6. Composite en cómputo no permite editar precio/marca/unidad (sí cantidad/observación).
- **`tests/e2e/composiciones-flujo-completo.spec.ts` — 4/4 verde** (Fase 2.D). Setup/teardown vía service role; acciones de usuario por UI:
  1. Happy path: publicar composición → cargar oficiales → items resueltos por trigger 029 → receta a `listo`.
  2. Revisión sobre pedido enviado: OT cambia marca + avisa → item viejo `superseded` apuntando al nuevo (DB) + badge "Revisión recibida" y cascada en Compras A (UI).
  3. Snapshot al enviar a cliente: snapshot creado (DB) + el cómputo de la revisión enviada muestra el precio congelado (badge "Snapshot") aunque cambie el catálogo.
  4. Recotizar: revisión vuelve a `borrador` (DB) y el snapshot se conserva.
- **`tests/e2e/compuestos-en-revision.spec.ts` — 9/9 verde** (Fase 2.D.3 + B4). Compuestos en el Panel de Análisis (madurez derivada = peor estado entre componentes; puede ser "Manual OT" desde 2.D.4; Stack2 + tooltip), expansión recursiva de la solicitud a request_items de componentes hoja, atención inline en el árbol de Compras A (carga que cierra la solicitud, cascada anidada vía mig 041, ya-oficial readonly + Re-cotizar), supersede al editar la composición, y precio unitario del editor.
- **`tests/e2e/composiciones-escenarios-complejos.spec.ts` — 26/26 verde** (Playtest escenarios complejos + Fase 2.D.4). 6 grupos del playtest (anidados nivel 2-3 con flujo completo, ediciones simultáneas/supersede, cambios de estado de componentes, manual_ot cruzado, panel de Análisis con anidados, snapshot + recotización) + Grupo 4 ampliado (compuesto manual_ot visible como tal en el panel y resuelto al cargar oficial) + Grupo 7 (supersede transitivo: editar la receta de un anidado nivel 2 o 3 propaga a la solicitud que pinnea el raíz). Helpers en `tests/e2e/helpers/composites.ts` (recetas anidadas, poll de cascada, aserción del árbol de Compras).
- **`tests/e2e/smoke.spec.ts`** — navegación + perf + login (vía `loginAs`) + carga de ítem manual (skip graceful si la revisión no tiene fila de carga).
- **Total suite: 52 passed, 2 skipped, 0 failed** (build mode). Determinista en build y en dev.
- **Convención (regla 15 de CLAUDE.md): la suite corre contra build precompilado.** `npm run test:e2e` levanta `npm run build && npm run start` vía `webServer` de Playwright (sin la flakiness de `next dev`). Para dev explícito: `npm run test:e2e:dev` (config `playwright.dev.config.ts`). Pre-hook `scripts/check-no-dev-server.cjs` (en `prebuild` + `pretest:e2e`) aborta si :3000 está ocupado.
- **Helpers** reutilizables: `auth.ts` (`loginAs`, robusto para inputs controlados por React: native setter + dispatch de `input`/`change`), `db.ts` (fixtures con service role + `REVISION_LOCKED_STATUSES` como fuente de verdad), `selectors.ts` (`data-testid` constants), `ui.ts` (`clickUntilVisible`/`clickUntilTrue`: click idempotente con reintento tolerante a hidratación, sólo para acciones server-side idempotentes).
- **Setup**: `.env.test.local` (no committeado) con `TEST_USER_EMAIL`, `TEST_USER_PASSWORD` y `SUPABASE_SERVICE_ROLE_KEY`. Usuario temporal: `iec.cao2026@gmail.com`. Tests que requieren service role se skipean con mensaje claro si falta.
- **Pendiente**: cobertura E2E del flujo OT⇄Compras A para ítems simples (revisión).

> ⚠️ No correr `npm run build` mientras `npm run dev` está activo: corrompe `.next` (chunks de cliente 404) y los tests E2E fallan en login porque React no hidrata. Ver `docs/lessons_claude_code.md`.

---

## Versiones cerradas (cronología)

| Versión | Foco |
|---------|------|
| V1.2 | Solicitudes OT→Compras A, derivación de oficial modificado, USD pasivo, edición de precios activos |
| V1.2.1 | RPC atómica, cascade pin en cascada (todos los request_items resueltos), dedup en 3 capas, normEq conservador, guard locked |
| V1.2.2 | Combobox flip arriba/abajo, "Cancelar" vs "Cerrar solicitud", marcador "Lote completado", microcopy ítems |
| V1.2.3 | `supplierPriceSourceById` lookup (derivadas con oficial resuelven correcto), consolidación V2 en Panel (dos lecturas, modos de listado, target_date, dup detection, "Enviar todo") |
| V1.2.4 | Selector oficial unidad/marca en OT sin derivar, validación server `validOfficialPick`, pack info en BrandSelectorInline |
| V2.0 base | Pack_size_label + pack_quantity, `PriceListView` agrupada por proveedor, `pickBestForRow` solo unidad base |
| V2.1 | `pack_unit_id` FK a catalog_units, `brand_snapshot` en request_items, diff visual modificado en RequestDetail |
| V2.2 | "+ Proveedor" como acción primaria, "+ Formato" inline por grupo, `lockedSupplierId` en PriceAddForm |
| V2.3 | `UnitSelectorInline` separa unidad/formato de marca/precio, BrandSelectorInline filtra por unidad |
| V2.4 | Derivados resuelven categoría/familia desde origen, consolidación en RequestDetail, form "Cargar oficial" usa unidad base correcta + preselecciona pack pedido |
| V2.5 | Precio según unidad/formato real (no siempre per-base), trigger DB estricto (mig 029) |
| V2.6 | Derivación al CREAR (no solo al editar), Análisis respeta unit_symbol real, "Precio al pedir" + "▸ oficial" en RequestDetail |
| V2.7 | Ítems Compuestos / Recetas / BOM. Backend (mig 032/033): kind composite, recetas con state automático, anti-ciclos, recompute reactivo. Frontend Fase 2.A (mig 034): dashboard + editor + selector jerárquico + replicar receta + ítems manuales editables inline + optimistic UI. **Fase 2.B** (mig 035/036): `recipe_id` como pin explícito en `budget_items` (cambiar default no afecta revisiones existentes), `price_state` granular en `compute_recipe_unit_price`, fila composite en cómputo OT con ícono Stack2 + label "· compuesto" + `RecipeSelectorInline` + tooltip oscuro con resolución por componente, Realtime acotado (3 tablas, filtro por id relevante, fallback polling 30s), bloqueo al borrar receta en uso con lista "¿dónde se usa?", copy "Crear y solicitar precios" |

---

## Decisiones técnicas clave

1. **`supplier_price_id` como pin** en `budget_items`: identifica la opción oficial específica elegida por OT. No se reemplaza por trigger automático salvo cascade explícita.
2. **`is_min_price` sigue siendo absoluto** (no per-base). Conservador. La estrella solo informa; el "mejor precio principal" de la fila del ítem usa `pickBestForRow` filtrado por unidad base.
3. **Schema extendido vs entidad nueva**: para variantes comerciales se extendió `supplier_prices` (cada fila es una (proveedor, formato) tupla) en lugar de crear `supplier_price_variants`. Preserva `supplier_price_id` semantics, triggers, V1.2.x compat. Justificado en V2 base.
4. **Derivación**: única fuente de verdad para "oficial modificado" es la presencia de `derived_from_catalog_item_id` en `budget_items`. El budget_item pierde `catalog_item_id` para no contaminar el catálogo. `derived_from_supplier_price_id` guarda el oficial base elegido.
5. **Consolidación en Panel y RequestDetail**: agrupa por identidad efectiva `(effectiveCatalogId, normDesignation, normUnit, normBrand, source)`. Diferentes unidades/marcas no consolidan.
6. **Trigger DB estricto (029)**: resuelve por catalog_item + unidad efectiva + marca normalizada. Snapshots vacíos se interpretan permisivamente (pedido genérico). Mantiene cascade pin desde la action sin sobre-resolver.
7. **Revalidación**: `revalidatePath('/dashboard/oficina-tecnica', 'layout')` invalida toda la rama OT cuando Compras A toca precios → próxima visita ve los pin actualizados.
8. **Local-first OT**: optimistic UI con `__draftStatus`, snapshot+rollback en edit, restore en delete. Server actions retornan `{ error, row }` para reconciliación.
9. **Paginación de queries grandes (`fetchAllRows`)**: PostgREST en Supabase tiene un cap server-side de 1.000 filas que ignora `.range()` con límites mayores. Para queries que pueden exceder 1.000 (catalog_items, supplier_prices, budget_items, purchase_quote_options) se usa el helper `fetchAllRows` de `lib/supabaseHelpers.ts` que pagina con loop de `.range(offset, offset+999)` hasta agotar resultados. No se introdujo paginación real en UI (decisión consciente — el costo está en la query inicial, no en el render).
10. **Ítems compuestos sin tabla aparte de "manual_ot items"**: la convención del proyecto para distinguir "ítem manual creado por OT" es `family.kind='varios'` (no un flag `is_manual_ot` en `catalog_items`). El editor de recetas la usa para mostrar el botón de edición inline solo en items manuales. Si en el futuro hace falta distinguir "manual creado por OT" de "ítem catalogado que vive en varios", se agrega flag entonces (decisión deferida a evidencia operativa).
11. **State de receta self-governed**: el state (`borrador`/`pendiente`/`listo`) se autogestiona. `borrador → pendiente` es la única transición manual (botón "Enviar a Compras A"). `pendiente ↔ listo` lo decide el trigger backend `recompute_recipe_state` evaluando `is_ready`. Editar cantidades, marcas o componentes en `pendiente`/`listo` NO vuelve a `borrador`. Si se agrega un componente sin precio a una receta `listo`, el trigger la baja a `pendiente`; cuando Compras carga el precio, vuelve a `listo`.
12. **Override de receta por budget_item (mig 034 + 035)**: `budget_items.recipe_id` opera como **pin explícito** (semántica de `supplier_price_id`): el server lo setea en INSERT con la receta default usable, y queda fijo aunque después cambie la default del compuesto. `RecipeSelectorInline` permite cambiar el pin desde la fila de cómputo. La FK ON DELETE SET NULL queda como defensa en profundidad — la UI bloquea el borrado de recetas en uso con modal explicativo.
13. **Realtime acotado (Fase 2.B)**: el cómputo de OT suscribe a 3 tablas (`supplier_prices`, `catalog_item_components`, `catalog_item_recipes`) y filtra eventos por id relevante para esa revisión (precomputado server-side en `page.tsx`). Solo dispara `router.refresh()` si el evento toca un ítem o receta pinneada en la revisión actual. Fallback automático a `setInterval(30s)` si la suscripción cae (CHANNEL_ERROR / TIMED_OUT / CLOSED), cancelado al restablecerse. Sin polling agresivo global.
14. **price_state granular en `compute_recipe_unit_price` (mig 035)**: el matching de precios para componentes simples amplía a todos los `source` con prioridad oficial > manual_ot > proyectado > sugerido. Devuelve `price_state` normalizado para tooltip: `'oficial'/'manual'/'proyectado'/'sugerido'/'sin_precio'`. Esto desbloquea que la receta avance a `listo` con precios manuales si todavía no llegó el oficial.

---

## Deudas técnicas conocidas

### Alta prioridad
- [ ] **Tracking post-aprobación Compras B**: UI para actualizar `tracking_status`, `purchase_date`, `invoice_number`, `invoiced_price_ars`, `eta_date` en `purchase_approved_items` (heredado).
- [ ] **RBAC básico**: diferenciar rol `compras` / `gerencia` / `admin`. Hoy cualquier autenticado accede a todo (heredado).
- [ ] **Backfill conceptual `unit_price`** de `budget_items` en formato pack pinneados antes de V2.5 (quedaron en per_base). Se autocorrige al editar el supplier_price; script one-shot pendiente si urge.

### Media prioridad
- [ ] **Backfill `pack_unit_id`** en `supplier_prices` con solo `pack_size_label` (V2.0 → V2.1). Aviso ámbar invita a migrar manualmente.
- [ ] **Race en RPC dedup**: sin partial unique index `(budget_item_id, revision_id) where status='open'`, dos llamadas concurrentes pueden pasar el `exists` antes del insert. Mitigado por RPC pero no eliminado.
- ~~Sin unique constraint en Varios~~ → **resuelto mig 030** (unique sobre `(family_id, unit_id, lower(trim(designation)))`).
- [ ] **Audit log inexistente** en `updateSupplierPrice` (cambios destructivos sin rastro).
- [ ] **`refreshPriceRequestStatus` y `promoteManualItemToVarios`** acciones huérfanas exportadas sin invocaciones en cliente actual. Código muerto público.
- [ ] **Notificaciones in-app**: cuando un caso cambia de estado (heredado).
- [ ] **Historial de revisiones de precio**: guardar `price_history` por opción de cotización (heredado).
- [ ] **Exportar planilla Excel/PDF** desde Compras B (heredado).

### Baja prioridad
- [ ] **`is_min_price` per-base**: trigger sigue comparando absoluto. Una bobina puede ganar la estrella aunque per-metro sea más caro. Cambiar requiere análisis de impacto histórico.
- [ ] **OT no ve oficiales no-min en autocomplete combobox de designación** (solo en BrandSelectorInline desde V1.2.4).
- [ ] **Símbolos de `catalog_units` duplicados** dentro de la org: trigger 029 hace matching por símbolo normalizado. Si dos units distintos comparten símbolo, pueden cerrar pedidos cruzados. Mitigación: convención de unicidad.
- [ ] **Distinguir "manual_ot puro" vs "derivado sin pin"** en Panel: ambos resuelven como `manual_ot` en el bucket de fuente. Cosmético.
- [ ] **Paginación/virtualización** de listas largas (heredado).
- [ ] **Módulo Obras**: tab existe pero placeholder (heredado).
- [ ] **Tests E2E del flujo OT⇄Compras A end-to-end (ítems simples)**: falta cubrir "Compras A resuelve pedido de revisión → OT ve el precio". *(El flujo de composiciones — publicar, resolver, revisar, snapshot, recotizar — ya está cubierto por `composiciones-flujo-completo.spec.ts` 4/4 + `compuestos.spec.ts` 6/6 verde.)*
- [ ] **2 flakeros observados en la corrida completa (no atribuibles a la Fase 2.D.4)**: en la suite larga (~15 min) fallaron esporádicamente `composiciones-escenarios-complejos.spec.ts` "Grupo 5 — Anidado nivel 2 todo oficial" (`AuthRetryableFetchError: fetch failed` en `getTestUserOrgId`/`auth.admin.listUsers` durante el setup) y "Grupo 6 — Anidado enviado a cliente: snapshot" (timeout de 60s esperando el botón "resumen" por carga lenta de página al final del run). Ambos **pasan en aislamiento** (re-corridos: 2/2 verde) y no tocan código de la fase. Son blips de red/hidratación, no regresiones. Posible mitigación futura: retry en helpers de setup que llaman al Auth Admin API y/o `retries: 1` en CI.
- [ ] **USD rate cache más granular** por organización (heredado).

---

### Resueltos en checkpoint 2026-05-16
- ✅ **PostgREST default limit 1000 filas**: queries críticas migradas al helper `fetchAllRows` (`lib/supabaseHelpers.ts`) que pagina con loop de `.range()`. Sin esto, catálogos grandes (1.275 ítems) se truncaban silenciosamente y la UI mostraba sólo los primeros 1.000 por orden alfabético — diagnóstico inicial confundió "no aparece en UI" con "no está en DB". Ver decisión técnica #9.
- ✅ **Constraints duros faltantes en catálogo**: mig 030 cubre `catalog_families`, `catalog_items` y `catalog_units` con unique sobre triple normalizada (org/category/family + unidad + designación / symbol en minúscula trimeada).
- ✅ **`catalog_families.code` sin uso operativo**: mig 031 dropea la columna y limpia 12 archivos de UI/queries que la referenciaban. El "código de familia" en `budget_item.family_code` (texto libre snapshot) se autocompleta ahora desde `family.name`.

### Resueltos (2026-05-23) — Paquete 2.J (hotfix: performance + escrituras confiables)
- ✅ **Causa raíz**: NO era una escritura rota de 2.I/B5. Era saturación de PostgREST: `compras-a/page.tsx` computaba el árbol de los **31 compuestos** eager (`Promise.all` → 31 RPC + ~200 queries recursivas ≈ **230 requests** por render), y eso corría en **cada `router.refresh`** (toda mutación de Compras) **+ un poll de 45s** (2.G/B7) que lo re-corría en background. Las escrituras **sí persistían** (awaiteadas), pero el form quedaba `pending` durante el refresh pesado → parecía "no guardó"; cancelar/eliminar tardaban ~25s; todo lento.
- ✅ **T1**: eliminado el poll de 45s (mataba la saturación de fondo).
- ✅ **T2**: page.tsx lazy — la lista trae sólo total+madurez por compuesto (1 RPC c/u, sin árbol); el árbol de la cascada se carga al expandir (`getRecipeCascade`). ~230 → ~31 requests por load. [FUTURO opcional mig 046: RPC batcheada `compute_composite_totals` → ~1 request.]
- ✅ **T3 (crítico)**: guardar precio oficial (incl. Manual OT) — la escritura se awaitea (confiable; error inline si falla) y el form cierra al instante; el refresh ahora es liviano (T2). **Verificado en DB**: cargar oficial resuelve el `price_request_item` abierto (status→resolved, precio vinculado) vía trigger 029.
- ✅ **T4**: cancelar solicitud es optimista (se oculta al instante; si la escritura falla, vuelve a aparecer + aviso).
- ✅ **A**: en la cascada, el `(USD x,xx)` va DEBAJO del ARS (apilado), el ARS alineado en la columna.
- ✅ **B**: el form de duplicar permite elegir de cuál receta existente duplicar; la copia trae sus marcas/precios (`selected_supplier_price_id`/`selected_recipe_id`) como valores iniciales, con las marcas desbloqueadas.
- ℹ️ B5 (2.I) NO se revirtió: reducía carga; el problema era el page eager + el poll, no B5.
- ✅ **Hotfix post-2.J (regresión cargar-precio)**: reflejar la resolución de UNA solicitud dependía de un `router.refresh` de TODA la página, con el form abierto durante el refresh (useTransition) → reintentos → precios duplicados + saturación (~2 min). Fix "solo-lo-que-cambió": `PriceAddForm` sin transition (escritura awaiteada/confiable, form cierra al instante, botón deshabilitado mientras guarda = idempotencia); en Solicitudes los items pasan a estado local y al cargar oficial se marca **resuelto al instante** el/los `price_request_items` de ese `catalog_item` (optimistic, incl. cross-solicitud), **sin refresh global**. El trigger 029 sigue resolviendo en DB. Limpiados 2 precios duplicados de las pruebas (quedó 1).
- ✅ **Fix espejo optimistic↔resolución (cabo del hotfix)**: el optimistic marcaba la solicitud resuelta por `catalog_item_id` (suelto), pero el trigger 029 resuelve por identidad ESTRICTA (ítem + unidad + marca). Si la marca/unidad no matcheaba (ej. el pedido fijaba marca 'test 2' y se cargó otra), el trigger no resolvía → el resync de props revertía → falso "resuelto" + rollback (el precio igual quedaba en catálogo). Fix (single source of truth): `addSupplierPrice` devuelve `resolvedItemIds` (los `price_request_items` que el trigger efectivamente resolvió); el optimistic marca SOLO esos → sin rollback; si no resuelve ninguno (marca/unidad no coincide) queda pendiente consistente, sin parpadeo. Smoke DB: marca distinta → open/0; marca correcta → resolved/1. (Recordatorio de producto: un pedido con marca fija sólo se resuelve cargando ESA marca — "marca fija respetada".)

### Resueltos (2026-05-23) — Paquete 2.I (bug marca fija + perf refresh + UI árbol)
- ✅ **B1 (crítico) — "más barato vigente" respeta la marca fija**: el server (`_compute_recipe_impl`) ya filtraba por marca fija en sus dos queries (verificado: marca fija usa esa marca aunque exista una más barata de otra; sin precio de la marca → faltante). El bug era **display**: `CascadeNode` calculaba `best` sobre TODOS los precios y `isOfficial` (en `buildCascade`/`buildRecipeTree`) no filtraba marca → mostraba la marca equivocada / "Actualizado" falso. Ahora la hoja resuelve el precio respetando la marca fija y, sin precio de esa marca, muestra "Sin precio". **NO se tocó `_compute`.**
- ✅ **B2 — anidados con estado+precio en compacto**: el nodo compuesto muestra su estado (peor de sus componentes) y precio agregado en la vista compacta, sin desplegar (`nodeDisplay`).
- ✅ **B3 — (USD x) en "más barato"**: el indicador de origen USD aparece siempre que el precio resuelto sea USD, también vía "más barato vigente" (MoneyDual sobre el precio resuelto; el fix de B1 hace que `best` sea el precio correcto de la marca).
- ✅ **B4 — duplicar de Compras libera marcas**: la copia nace con `brand_locked=false` (brand_text como valor inicial editable) — el propósito del duplicar es cambiar marcas. Estructura congelada; receta original de OT intacta.
- ✅ **B5 — perf (C + B parcial)**: seleccionar precio recalcula SOLO el compuesto activo vía `getRecipeCascade` (sin `router.refresh` global); el total de la fila del compuesto activo se actualiza al instante por callback (`onTotalChange`); los OTROS compuestos de la lista se reconcilian al navegar (decisión confirmada). Transitions separadas en la cascada: duplicar/cargar-precio no bloquean renombrar/default/selector. Cargar-precio-nuevo y duplicar conservan refresh (necesitan el dato nuevo en las listas) pero en su transition.
- ✅ **B6 — UI del árbol**: estado y precio en columnas fijas a la derecha; jerarquía visual principal (nivel 0) vs interno; la flecha de desplegar en columna fija que no empuja el nombre (queda al nivel de sus hermanos).

### Resueltos (2026-05-23) — Paquete 2.H (roles OT/Compras sobre compuestos + pulido)
- ✅ **Modelo de roles (mig 045 `created_by_role`)**: ESTRUCTURA (componentes/cantidades/anidados/ítems nuevos) sólo OT; PRECIO+MARCA de componentes existentes Compras desde el catálogo. Una columna `created_by_role` ('ot'|'compras') sirve para B2 (frozen) y B8 (autoría). No toca `_compute_recipe_impl`.
- ✅ **B1/B2 — duplicar solo-marcas con estructura congelada**: `duplicateRecipeForPricing` estampa 'compras'. En el editor de OT, las variantes de Compras ocultan tachito + "agregar componente" y la cantidad queda readonly (banner explicativo). Compras edita marcas/precios de simples a cualquier nivel; los anidados internos quedan readonly (estructura de OT). El "duplicar" de OT (estructura completa) intacto.
- ✅ **B3 — árbol de cascada**: abre compacto (componentes directos); cada anidado con flecha ▸ que despliega TODO su interior de una (los anidados internos nacen expandidos); líneas guía verticales tipo carpeta.
- ✅ **B4 — optimistic**: la selección de precio en cascada (2.G), la selección de receta en el cómputo (`onItemRecipeChange`, ya optimista con `__draftStatus`) y el cambio de variante (estado local) son instantáneos; el duplicar de Compras ahora cierra el form y muestra el árbol al instante (reconciliación en background). Excepción mantenida: recálculo por edición de anidado interno desde otro lugar puede esperar al server.
- ✅ **B5 — "Eliminar" precio (no "Desactivar")**: elimina de verdad (todas las FK a `supplier_prices` son ON DELETE SET NULL → borrar es seguro). Si está pinneado en revisiones, alerta in-app con la lista y ofrece "Marcar sin precio" (desactivar) en vez de borrar silenciosamente. Reemplaza el `window.confirm`. (Nota: el sub-ítem "avisar a técnicos con texto libre" necesita un canal Compras→OT inexistente; pendiente de decisión de infra.)
- ✅ **B6 — botón "Solicitar actualización de precio" persistente**: aparece siempre que el compuesto publicado tenga ≥1 componente sin precio, sin el workaround de destildar marca. Idempotente (`publishCompositionForPricing`): avisa si ya hay solicitud abierta; re-solicita si Compras canceló.
- ✅ **B7 — badge de Solicitudes sin F5**: revalidación cada 45s con la pestaña visible. (Pop-up flotante = futuro.)
- ✅ **B8 — autoría visible**: "Elaborado por Oficina Técnica/Compras" en el header del editor y en el tooltip del compuesto en el cómputo (desde `created_by_role`).
- ✅ **B9 — estado "Incompleto"**: un compuesto con ≥1 componente sin precio se rotula "Incompleto" en el catálogo (MAT_LABEL, superficie compuesto-only); la etiqueta compartida de simples no se toca. **Término final confirmado: "Incompleto".**
- ✅ **B10 — "Más barato (default)·marca"** también en el dropdown de componentes simples del editor.
- ✅ **B11 — buscador**: 250→5000; búsqueda por tokens (cada palabra substring en designación/familia/categoría, insensible a mayúsculas y puntuación: "cable cu" encuentra "Cable SUBT. CU…"); filtro Compuestos jerarquía CATEGORÍA > familia.
- ✅ **B12 — alerta de componente compartido**: al editar el precio de un ítem usado en otros compuestos/revisiones, aviso NO bloqueante de impacto (`getCatalogItemUsage`).
- ✅ **B13 — verificación + fila**: cross-solicitud **funciona por diseño** — el precio vive en el catálogo y el trigger 029 resuelve los `price_request_items` por `catalog_item_id` org-wide, así que cargar el oficial una vez resuelve el componente en TODAS las solicitudes abiertas. La tabla de ítems del panel pasa a `overflow-x-auto` (la columna estado/cargar oficial ya no se corta).

### Resueltos (2026-05-23) — Paquete 2.G (avisos de compuestos + optimistic UI + correctivos)
- ✅ **B1 — avisos de compuestos reconectados a "Solicitudes"**: al eliminar el dashboard "Composiciones" en 2.F (su única superficie), los `price_review_requests` de `request_type='composition'` quedaron huérfanos (el cliente los filtraba). Ahora la tab "Solicitudes" muestra DOS grupos: revisión (por proyecto) y **Compuestos** (diferenciados: borde/icono azul Stack2, designación del compuesto, recálculo de precios inline reusando `RequestDetail`). El supersede transitivo (mig 042) era independiente y siguió funcionando — no se tocó. Test E2E `avisos-compuestos-solicitudes.spec.ts` (verde) + Test 2 de `composiciones-flujo-completo` actualizado a la nueva superficie.
- ✅ **B2 — Optimistic UI** (regla dura agregada a CLAUDE.md §2.1): selección de precio en la cascada instantánea (sin congelar) con recálculo autoritativo vía `getRecipeCascade` (reemplaza el `router.refresh()` que dejaba `view` stale → "no aplicaba"); edición de precio simple con cierre optimista (error al banner del padre); alta de ítems sin requerir F5; el cómputo de OT ya usaba `__draftStatus`.
- ✅ **B3 — seleccionar precio en cascada persiste y recalcula**: causa de fondo = `CompositeCascade.view` era estado local sembrado una vez de props, sin re-sync tras `router.refresh()`. Ahora la selección es optimista (árbol local) + reload autoritativo. La hoja muestra el precio elegido (no el más barato) consistente con el total.
- ✅ **B4 — fecha del precio**: al editar el monto de un `supplier_price`, la fecha se refresca a hoy (el form mandaba siempre la fecha vieja; el backend ya tenía la regla `economicChanged ? today`). Visible en vivo en el form; persiste.
- ✅ **B5 — display de moneda** (`MoneyDual`): el número grande siempre en ARS (convertido al dólar oficial); origen USD en chico — inline "(USD 25,66)" en cascada, apilado en gris en tablas. Nunca un número USD presentado como ARS.
- ✅ **B6 — filtro "Compuestos"**: agrupado por familia (subtítulo gris con su categoría) + combinable con la búsqueda por texto (designación/familia/categoría) manteniendo el filtro activo.
- ✅ **B7 — buscador del catálogo**: límite de display 60 → 250. (Pendiente futuro, NO ahora: rate limits de seguridad reales req/min por usuario, separado de esta paginación.)
- ✅ **B8 — "Más barato (default)"** muestra en gris la marca del precio más barato elegido (· Searca / · sin marca) en el dropdown del componente.
- ✅ **B9 — elegir receta de compuesto anidado (mig 044)**: `catalog_item_components.selected_recipe_id` (nullable, FK ON DELETE SET NULL). `_compute_recipe_impl` baja por la receta elegida del anidado si es válida; si no, por la default (NULL = idéntico a mig 043). Un solo nivel. Selector en el editor de OT (acción `selectComponentRecipe`); los árboles de cascada (Compras + OT) descienden por la receta elegida. Smoke OK (100 → 500 → 100). Excepción documentada a "no tocar _compute_recipe_impl", autorizada.
- ✅ **B10 — keys duplicadas en la cascada**: `CascadeNode` usaba `key={catalogItemId}`, que se repite cuando el mismo ítem aparece en varias ramas. Ahora key compuesta por ruta (`depth/idx-id`).

### Resueltos (2026-05-23) — Paquete 2.F (selección de precio por componente + correctivos)
- ✅ **Selección de precio por componente (mig 043)**: `catalog_item_components.selected_supplier_price_id` (nullable, FK ON DELETE SET NULL). `_compute_recipe_impl` respeta la elección si sigue vigente; si no, usa el más barato (NULL = comportamiento idéntico a mig 035). Gate del trigger actualizado. Smoke OK (default = más barato; elegir otro precio recalcula; NULL revierte). Excepción documentada a "no tocar _compute_recipe_impl", autorizada.
- ✅ **UI de selección**: en la cascada de Compras A y en el editor de recetas de OT, cada componente simple ofrece sus precios existentes (proveedor/marca/neto), default = más barato, "+ Cargar precio nuevo" que no autoselecciona, filtrado a la marca si OT la fijó. Acción `selectComponentPrice` (Compras + OT) → recompute por trigger, optimista.
- ✅ **B2 — familia "Varios Módulos"**: creada (el import la había salteado al crear la categoría por script); ítem compuesto anidado "sin familia" reubicado (ya aparece en cómputo). `createCompositeItem` ahora cae a la familia "Varios <cat>" si no se elige familia (coherente con `createManualSimpleItem`); `createCategory` por UI ya la autocreaba.
- ✅ **B3 — perf de navegación**: la página de revisión de OT precomputaba todas las recetas publicadas en un for-await secuencial (regresión de 2.E/B6) → `Promise.all`. Diagnóstico documentado; causa = el precompute agregado en 2.E.
- ✅ **B4 — etiqueta "Oficial" → "Actualizado"** en toda la capa visual (MATURITY_LABEL, MAT_LABEL de compuestos, STATE_LABEL del tooltip; 'manual' → "Manual OT"). Jerga interna intacta en DB y lógica.
- ✅ **B5 — dashboard "Composiciones" eliminado** de Compras A (diseño previo descartado); queda el filtro "Compuestos" (muestra categoría · familia, agrupado). El flujo de Solicitudes de revisión (separado) no dependía de él.
- ✅ **B6 — duplicado de composición editable desde Compras**: la cascada tiene selector de composición (default + duplicadas) con carga lazy del árbol (`getRecipeCascade`), renombrar y marcar default; el duplicado queda editable en el acto.
- ✅ **B7 — marcas/precios existentes seleccionables al cargar un componente** en el editor de OT (default = más barato; libre si no hay precios). El cómputo ya lo hacía para simples.
- ✅ **Cleanup de código muerto**: borrados por completo `CompositionsSection` (~359 líneas) e `ItemsTab`/`ItemForm` (~234 líneas) + tipos/maps/imports huérfanos. tsc + lint + build limpios. Mergeado a `main` con `--no-ff`; branch `feat/seleccion-precio-componentes-y-correctivos` borrada (local + remoto).

### Resueltos (2026-05-22) — Import D-Módulos + Paquete 2.E (catálogo de compuestos)
- ✅ **Import D-Módulos** (hoja D-MODULOS del Excel F6): categoría Módulos poblada con **54 catalog_items** (28 compuestos + 26 simples) en 5 familias — Componentes de Módulos (16, TeclaStar), Llaves (12), Tomacorrientes (3 compuestos + 6 simples), Señales Débiles (13), Sistema Contra Incendio (4) — **28 recetas** + 22 supplier_prices (Teclastar 13 / Feyro 5 / Starligh 4, proveedor Starligh creado). Decisiones de producto: capsulado/trifásico modelados como simples con precio Feyro (no tienen receta en la matriz); cajas referenciadas desde la categoría Cajas (`Caja Embutir 5×10` reusada, `Caja Embutir 5×5` creada sin precio). Limpieza previa de data de testing de Módulos (63 filas, con backup, categoría preservada). Scripts en `scripts/import/modulos` + `scripts/cleanup`. NO crea el conjunto "Tomacorriente Simple 10A + USB" (decisión del usuario).
- ✅ **B1** — composición default de los compuestos de Módulos renombrada 'Default' → 'TeclaStar' (28 recetas); el cómputo la muestra como marca.
- ✅ **B2** — apagado el flag `has_unsent_changes` fantasma que el import dejó en 141 componentes (disparaba el banner "cambios sin avisar" al solo abrir un compuesto).
- ✅ **B3** — borrado del spam E2E del playtest: **555 filas** (340 catalog_items `[E2E…]` + 215 dependencias) en transacción, con backup y guard (sin budget_items en revisiones productivas).
- ✅ **B4** — ícono Stack2 en los compuestos del listado y buscador de Compras A.
- ✅ **B5** — etiqueta de estado "Vencido" → "Proyectado" en toda la UI (solo string; la lógica de cálculo no cambia).
- ✅ **B6** — precarga marca/precio/unidad en la fila de carga del cómputo de OT (simples ya lo hacían; ahora también compuestos: marca = composición default, precio = total readonly, con selector de composición cuando hay alternativas; `page.tsx` precomputa el total de todas las recetas publicadas).
- ✅ **B7** — compuesto en el catálogo de Compras A: readonly (estado/marca/precio derivados de la receta default), SIN "+ Proveedor" (bloqueo en UI + guard en `addSupplierPrice`), con "Ver/Editar composiciones" que despliega la cascada inline (componentes + anidados) donde Compras carga/actualiza precio y marca por componente respetando la marca fijada por OT (brand_lock).
- ✅ **B8** — "Duplicar composición" en modo Compras (`duplicateRecipeForPricing`: copia estructura readonly, nace `pendiente` visible para OT) + toggle "Compuestos" en el buscador que lista todos los compuestos vivos agrupados por categoría. Sin migraciones, triggers ni `_compute_recipe_impl` tocados. Validación: tsc + lint + build limpios. Mergeado a `main` con `--no-ff`; branches `feat/import-modulos-d` y `feat/catalogo-compuestos-y-correctivos` borradas (local + remoto).

### Resueltos (2026-05-21) — Playtest de escenarios complejos + Fase 2.D.4
- ✅ **Playtest E2E de escenarios complejos de compuestos**: archivo nuevo `composiciones-escenarios-complejos.spec.ts` con 22 tests en 6 grupos (anidados nivel 2-3 con flujo completo, ediciones simultáneas/supersede, cambios de estado de componentes, manual_ot cruzado a nivel `budget_item`, panel de Análisis con anidados, snapshot + recotización con anidados) + helpers reutilizables `tests/e2e/helpers/composites.ts`. Se sumó `NODE_OPTIONS=--max-old-space-size=4096` al `webServer` de Playwright (la suite completa agotaba el heap del único `next start`). Mergeado a `main` con `--no-ff`.
- ✅ **Fase 2.D.4 — manual_ot visible en compuestos (Opción B)**: el cálculo de receta (mig 035) ya usaba manual_ot del componente como fallback cuando no hay oficial vigente; el panel de Análisis lo ocultaba forzando que un compuesto nunca fuera manual_ot. `deriveCompositeMaturity` ahora devuelve el **peor estado** entre los componentes (oficial > manual_ot > proyectado > sugerido > sin_precio), de modo que la madurez visual coincide con el precio efectivo. Sin cambios en `_compute_recipe_impl` ni en triggers de cascada. Archivos: `lib/priceMaturity.ts`, `RevisionAnalysisPanel.tsx`.
- ✅ **Fase 2.D.4 — supersede transitivo en anidados (mig 042)**: un compuesto es uno solo viva donde viva. Editar la receta de un anidado ahora propaga el supersede a TODAS las solicitudes de revisión abiertas cuyos `budget_items` pinnean cualquier ancestro (raíz o intermedio), no sólo la receta editada. Función `recipes_dependent_on(recipe_id)` (CTE recursiva hacia arriba, cap 5) + `supersedeRevisionRequestsForRecipe` ampliado a `.in('recipe_id', dependentIds)`. El `change_reason` indica qué compuesto se editó y dentro de cuál vive; el banner de Compras lista esos motivos. Archivos: `recetas/actions.ts`, `compras-a/PurchasesClient.tsx`.
- ✅ **4 tests E2E nuevos** (en `composiciones-escenarios-complejos.spec.ts`): Grupo 4 — compuesto con componente sólo en manual_ot se muestra "Manual OT" en el panel; compuesto manual_ot enviado a Compras resuelve al cargar oficial. Grupo 7 — supersede transitivo en anidados nivel 2 y nivel 3, con motivo de anidación. Suite final **52 passed / 2 skipped / 0 failed** (build mode). Mergeado a `main` con `--no-ff`; branches `test/playtest-…` y `fix/compuestos-manual-ot-…` borradas (local + remoto).

### Resueltos en este checkpoint (2026-05-20) — Paso 5 cerrado completo
- ✅ **Fase 2.C — tab Composiciones en Compras A**: bucket de composiciones pendientes (request_type `composition`, mig 037). Al publicar una composición se crea el request con los componentes sin oficial. Carga inline reusando `PriceAddForm`; resolución reusa trigger 029 + `rollupPriceRequest`.
- ✅ **Fase 2.C.1**: componentes resueltos visibles con edición inline, subtotal de composición optimista, confirmar cantidad con Enter, regla 2.1 de CLAUDE.md (optimistic UI obligatorio).
- ✅ **Fase 2.D — snapshots + revisiones sobre pedido enviado** (mig 038): snapshot de composición al enviar a cliente (hook en `markRevisionSentToClient`); cómputo de revisiones enviadas lee del congelado (badge "Snapshot"); **Recotizar** (enviada→borrador, motivo registrado, snapshots conservados); **avisar actualización** (`notifyCompositionUpdate` supersedea/cancela items; soft-delete de componentes con `pending_delete`; banner en editor); cascada inline en Compras A. `getRecipeUsage` excluye enviada/aceptada.
- ✅ **Fase 2.D.1 — precio vivo de compuesto + ícono Stack2** (mig 039 + 040): triggers DB que propagan `compute_recipe_unit_price` a `budget_items.unit_price` ante cambios de composición y de precio de componente (excluyen revisiones snapshot/cerradas/legacy-bloqueadas, no abortan por `enforce_revision_lock`). Ícono Stack2 preservado tras updates optimistas. Verificado con smoke aislado contra remoto (cascade 200→500→1000, sin abort de lock).
- ✅ **Fase 2.D.2 — `price_state` visual del compuesto**: la fila se renderiza con estilo oficial sólo si todos los componentes están en oficial (derivado de los componentes resueltos, en vivo o del snapshot). Sin migración.
- ✅ **Suite E2E del flujo de composiciones**: `composiciones-flujo-completo.spec.ts` 4/4 + `compuestos.spec.ts` 6/6. Total suite 18 passed / 1 skipped.
- ✅ **Merge a `main` con merge-commit** preservando los 13 commits encadenados de 2.C + 2.C.1 + 2.D. Branches `feat/composiciones-pendientes-2c` y `feat/snapshots-y-revisiones-2d` borradas (local + remota). Correctivos 2.D.1 + 2.D.2 mergeados después en `feat/fixes-2d1` (`--no-ff`, 4 commits) y branch borrada.

### Resueltos en checkpoint 2026-05-19
- ✅ **Subtotal de componente escala con cantidad en el editor de composiciones**: la columna `Precio u.` mostraba el `unit_price` fijo del componente, dando la impresión de no responder al cambio de cantidad. Renombrada a `Subtotal`; el render calcula `cantidad_local × resolvedUnitPrice` en vivo (la cantidad refleja lo que el usuario tipea antes del blur).
- ✅ **Performance del editor de composiciones (~8-10s → ~1-2s)**: causa raíz era el loop en serie de `compute_recipe_unit_price` (N round-trips secuenciales, uno por receta del compuesto). Reorganizado en 2 round-trips paralelos: round 1 = metadata + recipes + catálogo (7-way `Promise.all`); round 2 = `components` + N RPCs en `Promise.all`. SELECT de `supplier_prices` reducido a las 2 columnas que se usan en el cliente. Instrumentado con `perfStart`.
- ✅ **Edición bloqueada de campos no permitidos en composites desde cómputo**: al editar un budget_item composite, los inputs de designación, marca, unidad y precio se renderizan como texto read-only + inputs hidden que preservan el valor para que el server action no nullee nada. Editables: cantidad y observación. Nota informativa visible: "Composición · cambiá componentes en Ítems compuestos". Sin esto, cambiar el precio o marca desde el cómputo desincronizaba el budget_item de la composición pinneada.
- ✅ **Copy "Ítems compuestos" en dashboard**: `/oficina-tecnica/recetas` ahora dice `Ítems compuestos` (antes `Composiciones y Compuestos`). Back-links del editor y form de nuevo actualizados por consistencia. La tab del nav superior sigue diciendo "Composiciones".
- ✅ **Tests E2E 5 y 6**: nuevos tests cubren "subtotal escala con cantidad" y "composite en cómputo no permite editar precio/marca/unidad". Helper `findCompositeWithPricedComponent` para localizar fixtures válidos. `data-testid` agregados a quantity input y subtotal cell del editor. Helper `loginAs` endurecido para inputs controlados por React (native setter + dispatch de `input`/`change` events).

### Resueltos en checkpoint anterior (2026-05-18)
- ✅ **Fix Fase 2.B render inicial de `recipe_id`**: el SELECT de `budget_items` en `page.tsx` no incluía `recipe_id`, por lo que las filas composite llegaban siempre al cliente con `recipe_id=undefined`. Efectos: `RecipeSelectorInline` mostraba "— sin composición —" en carga inicial, tooltip mostraba "Sin componentes", y tras cambiar receta el `useEffect [items]` revertía la optimistic. Fix: agregar `recipe_id` al SELECT + comentario explícito del contrato single-source-of-truth en `onItemRecipeChange` + guard no-op si el usuario re-elige la misma receta ya pinneada.
- ✅ **Remover etiqueta "· compuesto"** del `CompositeDesignationCell`: el ícono Stack2 ya comunica el tipo, el texto era redundante.
- ✅ **Rename UI "receta" → "composición"**: solo strings visibles al usuario (tabs, botones, modales, tooltips, mensajes de error). Sin cambios en nombres de tabla, columnas, tipos TS, componentes ni server actions (`catalog_item_recipes`, `recipe_id`, `RecipeSelectorInline`, `createRecipe`, etc. permanecen como identificadores técnicos).
- ✅ **Suite E2E de compuestos** (`tests/e2e/compuestos.spec.ts`): 4 tests cubriendo Fase 2.B — render con composición pinneada, tooltip con componentes resueltos, persistencia tras refresh de cambio de composición, exclusión del combobox cuando no hay composiciones publicadas. Helpers reutilizables (`auth.ts`, `db.ts`, `selectors.ts`), `data-testid` agregados en SubcategoryComputeSection (composite-icon, recipe-selector-trigger, composite-tooltip, composite-component-row). `playwright.config.ts` carga `.env.test.local`. Scripts npm: `test:e2e` (headless) y `test:e2e:ui` (modo interactivo). README.md con sección Testing. Usuario de test temporal: `iec.cao2026@gmail.com` (credenciales en `.env.test.local`, no committeadas). Tests que dependen de `SUPABASE_SERVICE_ROLE_KEY` se skipean automáticamente con mensaje claro si la variable falta.

### Resueltos en checkpoint anterior (2026-05-17)
- ✅ **Backend Ítems Compuestos / Recetas / BOM**: mig 032 introduce el modelo completo (kind, recetas, componentes con locks, snapshots vacíos, función `compute_recipe_unit_price` recursiva con max_depth, recompute reactivo). Mig 033 relaja RLS a member-rw. Smoke 6/6 OK.
- ✅ **Frontend Ítems Compuestos Fase 2.A**: dashboard + editor + selector jerárquico + replicar receta + edición inline de ítems manuales + optimistic UI + modales in-app + redirect con banner. Mig 034 agrega override de receta por `budget_item`.
- ✅ **Frontend Ítems Compuestos Fase 2.B**: `recipe_id` como pin explícito (mig 035 backfill + ajustes a `createBudgetItem` y `updateBudgetItemRecipe`); `price_state` granular en `compute_recipe_unit_price`; combobox de carga filtra compuestos sin recetas publicadas y muestra ícono + nombre default; fila composite con `CompositeDesignationCell` + `RecipeSelectorInline` reemplazando BrandSelectorInline; Realtime acotado a 3 tablas (mig 036) con filtro por id relevante y fallback de polling 30s; bloqueo al borrar receta en uso (`getRecipeUsage` + modal "¿dónde se usa?" con links a las revisiones); botón renombrado a "Crear y solicitar precios".
- ✅ **Historial de git limpio de atribuciones de IA**: 41 commits reescritos con `git filter-branch` eliminando líneas `Co-Authored-By: Claude`. Force-push a `origin/main` hecho. Branches locales históricas borradas. Branches remotas históricas conservadas como referencia (`feat/items-compuestos`, `feat/items-compuestos-ui-a`, `fix/items-compuestos-ui-a-correcciones`).
- ✅ **`CLAUDE.md` refinado a 13 reglas operativas**: plan-antes-de-ejecutar, respetar patrones, componentes base reutilizables, validar antes de declarar listo, soluciones elegantes sin sobreingeniería, alcance del pedido, bucle de aprendizaje (`docs/lessons_claude_code.md`), comunicación directa, eficiencia operativa, trabajo sensible, causa raíz vs parche pragmático, limitación PostgREST, y **regla 13** que prohíbe cualquier atribución a IA en mensajes de commit.

---

## Orden de desarrollo recomendado

1. **Paso 6 — Infraestructura IA (próximo paso)**: MCPs, Claude in Chrome, Skills, subagentes y conectores. Tooling para acelerar el desarrollo y la operación del ERP.
2. **Import D-Módulos** (Excel F6): primer dataset real para ejercitar Ítems Compuestos (ya cerrado en Paso 5).
3. **Import A-Mano de Obra** (Excel F6): requiere definir modelo de mano de obra previamente.
4. **Tracking post-aprobación Compras B** — completar ciclo de vida de cada compra.
5. **RBAC básico** — roles mínimos para operación segura (Recotizar y acciones Gerencia hoy abiertas a cualquier member).
6. **Backfill scripts** para datos legacy de V2 (pack_unit_id, unit_price).
7. **Notificaciones in-app** — al menos una señal cuando cambia estado.
8. **Módulo Obras** — actualmente placeholder.
9. **Exportaciones** — PDF de presupuesto aprobado, Excel de comparativa de cotizaciones.
10. **Tests E2E** del flujo OT⇄Compras A para ítems simples (composiciones ya cubierto).

> **Paso 5 — Ítems Compuestos: CERRADO COMPLETO (2.A → 2.D.2).** Backend mig 032-040, frontend OT + Compras A, snapshots y revisiones, precio/price_state vivo del compuesto, suite E2E verde.

---

## Reglas del proyecto (`CLAUDE.md`)

`CLAUDE.md` es la fuente de verdad. Refinado a **13 reglas** en este checkpoint (2026-05-17). Resumen operativo:

1. **Planificar antes de ejecutar** para tareas no triviales (>3 pasos o decisiones arquitectónicas). Aprobación del usuario antes de tocar archivos.
2. **Respetar patrones existentes**: mirar cómo se hizo algo equivalente antes de inventar.
3. **Componentes base reutilizables** (`<Button>`, `<Modal>`, `<Tooltip>`, `<Combobox>`) en vez de inline styles repetidos.
4. **Validar antes de declarar listo**: `npm run build` + `npm run lint` + `tsc --noEmit` + evidencia funcional. Si algo no se puede verificar automáticamente, decirlo explícito.
5. **Soluciones elegantes, sin sobreingeniería**: usar componentes y patrones existentes; menos partes móviles cuando hay dos caminos.
6. **Mantener el alcance del pedido**: si es OT, no tocar Compras A/B/Gerencia salvo necesidad clara.
7. **Bucle de aprendizaje** en `docs/lessons_claude_code.md`: cada corrección del usuario se registra para no repetir errores.
8. **Comunicación directa**: sin halagos, sin preámbulos, sin relleno.
9. **Eficiencia operativa**: no releer archivos ya leídos, paralelizar tool calls, Edit > Write salvo cambios mayoritarios.
10. **Trabajo sensible**: no tocar schema/migraciones aplicadas/RLS/snapshots/lógica de dinero sin pedido explícito.
11. **Causa raíz vs parche pragmático**: en esta fase de construcción inicial, parches válidos cuando la causa raíz toca módulos no construidos. En beta, cambia el criterio.
12. **Limitación PostgREST 1000 filas**: usar `fetchAllRows` de `lib/supabaseHelpers.ts` para listados que puedan excederlo.
13. **Atribución en commits**: sin `Co-Authored-By: Claude`, sin "Generated with…", sin firmas ni footers de atribución a IA. Solo descripción técnica del cambio.

Skills auxiliares disponibles: `erp-safe-change` (checklist pre-cambio para áreas sensibles).

**Patrón operativo adicional**: después de cambios server-side (Server Components / Server Actions), reiniciar `npm run dev`. Hard refresh del navegador no alcanza, Next.js cachea agresivamente los Server Components.

---

## Variables de entorno requeridas

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY   # solo server actions
DATABASE_URL                # connection string directa (psycopg2), usada por scripts/import/*
```

`DATABASE_URL` se obtiene de Supabase Dashboard → Settings → Database → Connection string → URI. Si la contraseña contiene `@`, hay que URL-encodearla (`@` → `%40`). Sólo se usa desde scripts Python locales de importación (no la app web).

La tasa USD se obtiene de `https://dolarapi.com/v1/dolares/oficial` (pública, sin API key). Revalidación: cada 3600 segundos.

---

## Estado al cierre

Build, tsc, lint limpios. Todas las versiones V1.2.x, V2.x y V2.7 integradas y compatibles. Catálogo del piloto IEC cargado completo (1.275 ítems base + categoría **Módulos** poblada: 54 ítems / 5 familias / 28 recetas, + familia "Varios Módulos"). Migraciones 030-043 aplicadas en remoto. **Paso 5 (Ítems Compuestos) cerrado completo: Fases 2.A → 2.D.4 mergeadas a `main`** (merge-commits `--no-ff`). **Post-Paso 5 mergeado a `main`:** import D-Módulos + **Paquete 2.E** (2026-05-22: catálogo de compuestos operable desde Compras A) + **Paquete 2.F** (2026-05-23: selección de precio por componente — mig 043; "Varios Módulos"; perf de revisión OT; "Oficial"→"Actualizado"; dashboard "Composiciones" eliminado; duplicado editable desde Compras; marcas/precios existentes en el editor; código muerto borrado). Suite E2E **52 passed / 2 skipped / 0 failed** (no recorrida en 2.E/2.F; validación liviana tsc+lint+build). 2.F agrega mig 043 (única migración del paquete); el resto es data + UI + scripts.

**Bloques cerrados (2026-05-20) — Paso 5 completo:**
- Fase 2.C (tab Composiciones en Compras A + solicitudes de composición, mig 037) + 2.C.1 (resueltos visibles con edición, optimistic UI, regla 2.1).
- Fase 2.D (snapshots al enviar a cliente, Recotizar, revisiones sobre pedido enviado con cascada de supersede, mig 038) + suite E2E `composiciones-flujo-completo.spec.ts` 4/4.
- Fase 2.D.1 (precio vivo de compuesto a `budget_items` vía triggers, mig 039 + 040; ícono Stack2 preservado) + 2.D.2 (price_state oficial cuando todos los componentes están oficiales, sin migración). Verificado con smoke aislado contra remoto.
- Merge `feat/snapshots-y-revisiones-2d` → `main` con `--no-ff` (13 commits encadenados). Branches 2.C y 2.D borradas. Correctivos en `feat/fixes-2d1` mergeados después (`--no-ff`, 4 commits) y branch borrada.

**Próximo: Paso 6 — Infraestructura IA** (MCPs, Claude in Chrome, Skills, subagentes, conectores).

**Bloques cerrados (2026-05-18 / 2026-05-19):**
- Fase 2.B (frontend ítems compuestos en cómputo): migraciones 035/036, fila composite con ícono + tooltip + `RecipeSelectorInline`, Realtime acotado, bloqueo al borrar composición en uso, copy "Crear y solicitar precios". + fixes post-validación (render inicial `recipe_id`, rename UI "receta"→"composición", remover label "· compuesto") + suite E2E inicial (4 tests).
- Fase 2.B.1 (post-merge): subtotal escala con cantidad, performance del editor (queries paralelas), bloqueo de edición de campos no permitidos en composites desde el cómputo, copy "Ítems compuestos", tests E2E 5 y 6. Suite E2E robustecida a 6/6 con fixtures auto-setup.

**Bloques cerrados en este chat (2026-05-17):**
- Prompt 1 (backend Ítems Compuestos): mig 032 (schema + funciones + triggers + RLS) + mig 033 (relajación a member-rw) + tipos TS + smoke SQL.
- Prompt 2.A (frontend Fase 2.A): mig 034 + dashboard de recetas + editor + selector jerárquico + creación manual + auto-refresh.
- Prompt 2.A.1 (8 correcciones post-validación): selector jerárquico de 4 columnas, optimistic UI, eliminación de columna proveedor, rediseño de marca con "Fijar marca", columna observación, flujo de estados sin "Volver a Borrador", redirect post-envío con banner, edición de ítems manuales inline.
- 2 correcciones post-merge: modales in-app (sin `window.prompt`/`confirm`) + replicar receta existente al crear nueva.
- Refinamiento `CLAUDE.md` a 13 reglas con regla 13 de atribución en commits.
- Limpieza de historial git eliminando 41 firmas `Co-Authored-By: Claude`, force-push a `origin/main`, branches locales históricas borradas.

**Próximo bloque grande**: Paso 6 — Infraestructura IA (MCPs, Claude in Chrome, Skills, subagentes, conectores). Luego import D-Módulos y A-Mano de Obra del F6. *(El bloque histórico de arriba corresponde al cierre 2026-05-17; el Paso 5 quedó completo el 2026-05-20.)*

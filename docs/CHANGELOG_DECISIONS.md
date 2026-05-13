# CHANGELOG_DECISIONS — IEC Obras & Servicios

Archivo vivo para registrar modificaciones de criterio, alcance o reglas de negocio.

**Regla:** Cuando una decisión futura contradiga una decisión anterior, no se borra la anterior sin dejar rastro. Se registra el cambio aquí con fecha, motivo y referencia al ADR o regla afectada.

---

## Formato de entrada

```
## [FECHA] — [TÍTULO DEL CAMBIO]

**Decisión anterior:** descripción breve de lo que existía.
**Decisión nueva:** descripción breve del cambio.
**Motivo:** por qué se cambió.
**Afecta a:** ADR-XXX / DOMAIN_MODEL / MVP_01_SCOPE / etc.
**Autor:** nombre o rol de quien tomó la decisión.
```

---

## Historial

## 2026-05-12 — V2.6: derivación al crear + Análisis respeta unit_symbol real

**Decisión anterior:** La detección de "oficial modificado" solo existía en `updateBudgetItem` (V1.2.1). Al CREAR una fila en OT, si el usuario auto-completaba desde una opción oficial y luego tipeaba manual antes de "+ Agregar", se guardaba con `catalog_item_id` linkeado al oficial — aparecía como oficial puro aunque la marca era manual. Adicionalmente, `buildAnalysisRows` priorizaba `catalog_item.unit_id` (unidad base) sobre `budget_items.unit_symbol`, lo que mostraba "metro" en el Panel aunque la fila estaba en `bobina5000`.

**Decisión nueva:**
- Frontend en `SubcategoryComputeSection` rastrea `rowLastOfficialPickId` (no se limpia con tipeo manual). Si al "+ Agregar" hay un last-official-pick pero no hay `rowSupplierPriceId`, el `NewItemFields` viaja con `catalog_item_id=null + derived_from_*` set.
- `createBudgetItem` (server) lee `derived_from_catalog_item_id` / `derived_from_supplier_price_id` del FormData, persiste en el insert, salta promoción a Varios y salta `syncManualOtPrice`.
- `buildAnalysisRows` siempre prefiere `it.unit_symbol` con fallback a unidad base solo si está vacío.
- RequestDetail rename: "Precio actual" → "Precio al pedir" con tooltip; hint inline "▸ oficial: $X" cuando el grupo está resuelto.

**Motivo:** El flujo de derivación al crear era inconsistente con el de editar; el Panel mentía sobre la unidad real de la fila; Compras A confundía snapshot del pedido con precio resuelto.

**Afecta a:** ADR-019 (extiende), ADR-024 (consolidación correcta), `SubcategoryComputeSection`, `RevisionWorkspace.buildCreateFormData`, `actions.ts createBudgetItem`, `priceMaturity.buildAnalysisRows`, `PurchasesClient RequestDetail`.

**Autor:** Iteración de fixes puntuales post V2.5.

---

## 2026-05-12 — V2.5: precio por unidad/formato + trigger de resolución estricta

**Decisión anterior:** El cascade pin (V2 base) escribía siempre `per_base_ars` en `budget_items.unit_price`. Y el trigger `resolve_price_requests_for_official` cerraba TODOS los `price_request_items` abiertos del mismo `catalog_item_id`, sin importar si la unidad/formato y marca matcheaban.

**Decisión nueva:**
- `pinPriceToBudgetItem` recibe ambos precios (`netArsAbsolute` y `perBaseArs`) + `packUnitSymbol`. Decide según `budget_item.unit_symbol`: si coincide con `pack_unit_symbol` → `unit_price = net_price_ars` (precio del pack); si está en base → `per_base_ars`.
- `addSupplierPrice` y `updateSupplierPrice` resuelven `pack_unit_symbol` desde `pack_unit_id` (query a `catalog_units`) y pasan ambos precios al helper.
- En OT, nuevo helper `priceForRowUnit(opt, rowUnit, baseUnitSymbol)` aplica la misma lógica al pre-rellenar `rowPrice`/`editPrice` cuando el usuario pickea formato o marca.
- Trigger DB refinado (mig 029): exige match en `catalog_item_id + unidad efectiva + marca normalizada`. Snapshots vacíos en marca = "cualquier marca cierra" (back-compat).

**Motivo:** Bug crítico de matemática: con cantidad=2 rollos × precio per-metro = 100× off. Y solicitudes distintas (m vs rollo100) se resolvían entre sí con el oficial equivocado.

**Afecta a:** ADR-022 (nuevo), ADR-023 (nuevo), `compras-a/actions.ts`, `SubcategoryComputeSection`, mig 029.

**Autor:** Bug crítico detectado post V2.4. Fix con `CREATE OR REPLACE FUNCTION` del trigger existente (sin DROP).

---

## 2026-05-12 — V2.4: consolidación en RequestDetail + form "Cargar oficial" con unidad base correcta

**Decisión anterior:** `RequestDetail` mostraba cada `price_request_item` como fila separada, aunque vinieran consolidados desde el Panel V1.2.3. El diff visual de "oficial modificado" comparaba siempre contra `catalog_item.unit_id` (base), marcando como "modificada" la unidad de un pedido rollo100 cuando OT había elegido legítimamente esa opción oficial. El form "Cargar oficial" preguntaba "¿cuántos rollo100 trae cada pack?" cuando rollo100 era el formato pedido, no la unidad base.

**Decisión nueva:**
- Consolidación local en `RequestDetail` por clave `(effectiveCatalogId | designation | unit | brand | source)`. Una fila por grupo con badge `×N`. Cancel-without-price itera todos los `openMembers`; "Cargar oficial" usa `openMembers[0].id` como representante (el trigger 029 cierra los demás miembros).
- `diffsForGroup` compara unidad/precio contra `derived_from_supplier_price` (la opción oficial elegida como base de la derivación), no contra `catalog_item.unit_id`.
- Form "Cargar oficial": `itemUnitSymbol` ahora es la unidad base real del catalog_item; el formato pedido se preselecciona en `<select name="pack_unit_id">` vía nuevo prop `defaultPackUnitId`.
- `priceMaturity.buildAnalysisRows` usa `derived_from_catalog_item_id` como fallback para categoría/familia cuando `catalog_item_id` es null → derivados no caen en "Sin categoría".

**Motivo:** El diff visual mentía marcando como modificadas opciones oficiales válidas. El form de carga confundía Compras. La consolidación en Panel quedaba desperdiciada al perderse en Compras A.

**Afecta a:** ADR-024 (nuevo), `PurchasesClient RequestDetail + PriceAddForm`, `priceMaturity.ts`.

**Autor:** Iteración correctiva post V2.3.

---

## 2026-05-12 — V2.3: separación de selector unidad/formato vs marca en OT

**Decisión anterior:** `BrandSelectorInline` en OT mostraba en un solo dropdown todas las opciones oficiales del `catalog_item`, mezcladas: metro / rollo100 / bobina. El usuario tenía que escanear visualmente para encontrar la opción del formato deseado.

**Decisión nueva:**
Dos selectores inline coordinados:
- **`UnitSelectorInline`** (nuevo): chevron solo si hay >1 formato oficial. Lista los formatos efectivamente ofrecidos por algún `supplier_price` oficial activo del catalog_item. Al elegir formato → auto-pickea cheapest de ESE formato.
- **`BrandSelectorInline`** (refactor): recibe opciones filtradas por el formato actual. Chevron solo si hay >1 marca en ese formato.

Helpers `extractFormats`, `optionMatchesFormat`, `optionMatchesUnitSymbol` deduplican y filtran.

**Motivo:** Confundía mezclar formatos en el mismo dropdown. La regla del negocio es "elijo el formato (la unidad de venta), luego dentro veo qué marcas/proveedores hay".

**Afecta a:** ADR-021 (extiende), `SubcategoryComputeSection`.

**Autor:** Pedido explícito de usuario post V2.2.

---

## 2026-05-12 — V2.2: "+ Proveedor" como acción primaria, "+ Formato" inline por grupo

**Decisión anterior:** El botón principal por ítem en Compras A era "+ Precio". Al agregar otro formato del mismo proveedor, había que volver a abrir el form y reselectar el proveedor.

**Decisión nueva:**
- Acción primaria renombrada: "+ Proveedor" (con header "Agregar proveedor con su primer formato/precio"). El supplier select pasa a ser explícitamente requerido.
- Dentro de cada grupo de proveedor en `PriceListView`: botón "+ Formato" emerald inline que abre `PriceAddForm` con prop `lockedSupplierId` (supplier preseleccionado, oculto del form).
- `pickBestForRow` revisado: compara solo variantes en unidad base. Si no hay base-unit cargada, la fila muestra "Solo packs cargados" en ámbar.

**Motivo:** El modelo Ítem → Proveedor → Formatos quedaba diluido visualmente cuando la UI hablaba de "precios sueltos". Forzar el flujo `proveedor → formatos` desde la UI clarifica el modelo.

**Afecta a:** ADR-020 (extiende), `PurchasesClient PriceListView + PriceAddForm`.

**Autor:** Pedido explícito de usuario post V2.1.

---

## 2026-05-12 — V2.1: unidad/formato desde `catalog_units` + brand_snapshot en solicitudes

**Decisión anterior:** V2 base modelaba el formato comercial con `pack_size_label` texto libre. Las solicitudes no capturaban marca pedida por OT, lo que dificultaba el diff visual y la resolución estricta.

**Decisión nueva:** Migración 028 agrega:
- `supplier_prices.pack_unit_id` FK opcional a `catalog_units`. Fuente de verdad para el formato. `pack_size_label` queda como display legacy/fallback.
- `price_request_items.brand_snapshot`: marca pedida al crear solicitud.
- RPC `create_price_review_request_atomic` actualizada (CREATE OR REPLACE, misma signatura) para grabar `brand_snapshot`.

UI: el campo "Formato" en `PriceAddForm`/`PriceEditForm` pasa de `<input>` a `<select>` de `catalog_units`. Aviso ámbar invita a migrar filas legacy con solo `pack_size_label`.

**Motivo:** Texto libre permitía typos y descoordinaba el matching entre supplier_prices y request_items. La marca pedida es info crítica para el trigger refinado de V2.5.

**Afecta a:** ADR-021 (nuevo), mig 028, `PurchasesClient PriceListView + PriceAddForm + PriceEditForm + RequestDetail`, `actions.ts addSupplierPrice + updateSupplierPrice`, `priceMaturity OfficialOption`.

**Autor:** Pedido explícito de usuario para endurecer el modelo de unidades.

---

## 2026-05-12 — V2.0 base: variantes comerciales en `supplier_prices`

**Decisión anterior:** Cada `supplier_price` era un (proveedor, marca, precio, fecha) tuple. No había forma de modelar que el mismo `catalog_item` se vendía por múltiples formatos (metro, rollo, bobina).

**Decisión nueva:** Migración 027 agrega `pack_size_label TEXT` + `pack_quantity NUMERIC` a `supplier_prices`. Cada fila pasa a representar `(proveedor, formato, marca, precio, fecha)`. Constraint defensivo: `pack_quantity > 0` si está seteado.

UI Compras A: `PriceListView` se refactoriza de tabla plana a grupos por proveedor con tabla interna de formatos. Equivalente por unidad base calculado como `net_price_ars / pack_quantity`.

**Motivo:** El catálogo real maneja productos vendidos en múltiples presentaciones. Sin esto, había que crear `catalog_items` separados (cable-por-metro, cable-por-rollo, cable-por-bobina) o ignorar la presentación. Ambos rompen el modelo "un ítem inteligente".

**Afecta a:** ADR-020 (nuevo, decisión clave: extender vs entidad nueva), mig 027, `types/index.ts SupplierPrice`, `PurchasesClient PriceListView + forms`, `compras-a/page.tsx`, `OT page.tsx`, `SubcategoryComputeSection OfficialOption`.

**Autor:** Decisión arquitectónica al iniciar Compras A V2. Justificada en ADR-020.

---

## 2026-05-04 — V1.2.4: selector oficial unidad/marca en OT sin derivar

**Decisión anterior:** Cuando un `catalog_item` tenía múltiples opciones oficiales (varios proveedores, varias marcas), OT solo veía el "ganador" (`is_min_price`). Si quería elegir otra opción oficial existente, tipeaba sobre marca/precio → disparaba derivación falsa.

**Decisión nueva:**
- Page.tsx OT expande la query de `supplier_prices` para traer TODOS los oficiales activos del org (no solo `is_min_price`). Construye `officialOptionsByCatalogId: Record<catalog_item_id, OfficialOption[]>` indexado y sorted base-first ASC.
- `BrandSelectorInline` (nuevo): portal-based combobox con chevron solo si hay >1 opción. Muestra brand · supplier · format · price + equivalente per-base.
- `EditItemPatch` y `NewItemFields` extendidos con `supplier_price_id?`. Si el usuario pickea opción oficial, el id viaja en el FormData.
- Server `updateBudgetItem` valida `validOfficialPick` (query a `supplier_prices` para verificar que el id sea oficial activo del mismo catalog_item). Si es válido, suprime derivación aunque haya `criticalChanged`.

**Motivo:** OT necesita decidir qué marca/proveedor usar dentro de las opciones validadas por Compras, sin que esa decisión se interprete como "modificación manual del oficial".

**Afecta a:** ADR-019 (extiende), `compras-a/page.tsx OT`, `SubcategoryComputeSection`, `RevisionWorkspace`, `actions.ts updateBudgetItem`.

**Autor:** Iteración explícita post V1.2.3.

---

## 2026-05-03 — V1.2.3: source resolution para derivadas + consolidación V2 del Panel

**Decisión anterior:** Items derivados con `supplier_price_id` pinneado a un oficial (post-cascade pin) caían en bucket `manual_ot` del Panel — la lógica de source resolution miraba solo `catalog_item_id` (null para derivados) y no consideraba el `supplier_price_id`. Adicionalmente, el Panel listaba budget_items 1:1 con todas las repeticiones cross-typology.

**Decisión nueva:**
- Nuevo lookup `supplierPriceSourceById: Record<supplier_price_id, source>` construido en page.tsx OT (semilla desde `bestPricesRaw` + query targeted a pin ids faltantes para cubrir oficiales no-min).
- `buildAnalysisRows` resuelve source con prioridad: catalog_item → supplier_price → fallback manual_ot.
- Consolidación V2 en `RevisionAnalysisPanel`: una fila por identidad efectiva con miembros expandidos al submit. KPIs cobertura/confiabilidad, alertas de riesgo, modos de listado (Mayor impacto / Por categoría), target_date, dup detection, "Enviar todo".

**Motivo:** Derivados con oficial pinneado en realidad ya están resueltos económicamente — no deberían figurar en la operativa de "pedir revisión". La consolidación evita que OT seleccione 5 veces el mismo ítem por aparecer en 5 tipologías.

**Afecta a:** ADR-024 (nuevo), `priceMaturity.ts`, `RevisionAnalysisPanel`, `OT page.tsx`, `RevisionWorkspace`.

**Autor:** Iteración explícita post V1.2.2.

---

## 2026-05-02 — V1.2.1: corrective con RPC atómica + cascade pin + dedup en capas

**Decisión anterior:** `createPriceReviewRequest` insertaba header y items en dos round-trips separados; si fallaba el segundo, intento de cleanup best-effort dejaba headers huérfanos. El cascade pin solo actualizaba el budget_item de la solicitud origen (no los demás budget_items con el mismo catalog_item). `criticalChanged` era demasiado sensible (typos cosméticos derivaban).

**Decisión nueva:**
- RPC PL/pgSQL `create_price_review_request_atomic` (mig 026): transaccional, con guard de revisión locked y dedup defensivo server-side.
- `pinPriceToBudgetItem` extraído como helper. `addSupplierPrice` itera TODOS los `price_request_items` resueltos por el trigger (no solo el originante) y pinea cada `budget_item` linkeado (respetando `REVISION_LOCKED_STATUSES`).
- `updateSupplierPrice` propaga cambios económicos a `budget_items` pinneados via cascade pin.
- Helper `normEq` (trim + lowercase + collapse spaces) y epsilon 0.01 en precio para evitar derivar por cambios cosméticos.

**Motivo:** Bugs críticos detectados en auditoría de V1.2: huérfanos, sub-resolución, cascade desigual, derivaciones por typos.

**Afecta a:** ADR-018 (extiende), mig 026, `compras-a/actions.ts`, `OT actions.ts createPriceReviewRequest + updateBudgetItem`.

**Autor:** Corrective explícito post auditoría V1.2.

---

## 2026-05-01 — V1.2: solicitudes OT → Compras A + derivación de oficial modificado

**Decisión anterior:** Compras A tenía una lista global plana de "pendientes" sin contexto de qué revisión los necesitaba. Cuando OT modificaba un ítem oficial (marca, descripción), o bien se mutaba el catálogo (pérdida histórica), o bien se duplicaba el ítem en Varios.

**Decisión nueva:**
- Migraciones 023 (`price_review_requests` + `price_request_items` + trigger DB auto-resolución) + 024 (`derived_from_*` para trazabilidad de variantes) + 025 (`target_date`).
- Lógica de derivación en `updateBudgetItem` (server): si el ítem estaba linkeado a oficial kind='normal' y `criticalChanged` → mueve a variante (catalog_item_id=null, derived_from_*=origen, supplier_price_id=null).
- `RevisionAnalysisPanel` V1 con sus primeras versiones: tabla operativa, footer con form de solicitud, ítems con badge oficial/manual_ot.
- Compras A: tab Solicitudes con tarjetas por proyecto/revisión; "Cargar oficial" inline desde el detalle de un item de solicitud; trigger DB auto-resuelve al insertar oficial.

**Motivo:** El flujo flat global no escalaba; OT no podía priorizar; modificar oficiales contaminaba el catálogo.

**Afecta a:** ADR-018 (nuevo), ADR-019 (nuevo), migs 023/024/025, módulos OT + Compras A.

**Autor:** Inicio del bloque OT⇄Compras A.

---

## 2026-04-26 — Hardening del schema inicial: RLS por rol y bloqueo de revisiones

**Contexto:** Antes de avanzar a UI se endureció `001_initial_schema.sql`.

**Cambios:**

1. **RLS por rol en tablas de configuración.** Las tablas `catalog_categories`, `catalog_subcategories`, `catalog_families`, `catalog_subcategory_families`, `catalog_units`, `load_templates` y `load_template_subcategories` ahora tienen lectura para cualquier miembro de la organización pero escritura solo para rol `admin`. El resto de tablas mantiene la política MVP por membresía hasta que se defina la matriz fina por área.

2. **Bloqueo en DB de revisiones cerradas.** Se agregó la función `is_revision_locked(uuid)` y el trigger `enforce_revision_lock()` aplicado como BEFORE UPDATE OR DELETE en `budget_levels`, `budget_typologies`, `budget_items` y `price_snapshots`. Estados cerrados: `aprobado`, `emitido`, `aceptado`, `rechazado`, `recotizado`, `anulado`. INSERT queda permitido (necesario para poblar `price_snapshots` durante el cierre). Existe un escape hatch vía GUC `app.bypass_revision_lock = 'on'` para operaciones administrativas en una transacción autorizada.

3. **Excepciones documentadas:** `financial_rules` y `minor_material_rules` no reciben el bloqueo porque son org-scope (no tienen `revision_id`). Sus valores se congelan por revisión en `budget_revisions.global_minor_pct/benefit_*_pct` y en `price_snapshots.minor_material_pct/financial_rule_snapshot`. Las reglas org-level pueden seguir evolucionando sin afectar revisiones cerradas.

**Aclaración modelo Project / Revisions:** Aceptamos formalmente el modelo `projects` (contenedor de obra/cotización) → `budget_revisions` (cada versión). No es un error de la decisión anterior; la entrada del 2026-04-26 sobre Presupuesto/Revisión sigue vigente y es la decisión definitiva por ahora.

**Afecta a:** supabase/migrations/001_initial_schema.sql, supabase/README.md.

---

## 2026-04-26 — Simplificación schema: Presupuesto colapsado dentro de Revisión

**Decisión anterior:** `DOMAIN_MODEL.md` describía la jerarquía como Proyecto → Presupuesto → Revisión, donde `Presupuesto` era un contenedor de revisiones de un proyecto.

**Decisión nueva:** La migración `001_initial_schema.sql` colapsa esa dupla en una sola tabla `budget_revisions` que apunta directamente a `projects`, con `revision_number` único por proyecto. La entidad `Presupuesto` no se materializa como tabla.

**Motivo:** En el flujo real, cada proyecto tiene un único presupuesto que evoluciona por revisiones. No se identificó un caso donde dos presupuestos paralelos del mismo proyecto justifiquen una tabla intermedia. Si en el futuro aparece esa necesidad (ej. cotizaciones alternativas A/B sobre el mismo proyecto), se introduce un `budgets` y se migran las revisiones existentes.

**Afecta a:** DOMAIN_MODEL.md (sección Presupuesto / Revisión queda como descripción conceptual; el schema no la replica 1:1), supabase/migrations/001_initial_schema.sql, supabase/README.md.

**Autor:** Decisión de implementación al iniciar el schema, alineada con la lista de tablas pedida para el MVP 01.

---

## 2026-04-26 — Categorías, subcategorías y plantillas de carga configurables por administrador

**Decisión anterior:** Las subcategorías se describían como "categorías funcionales fijas dentro de una tipología". Si bien se indicaba que eran "configurables en base de datos", no había un modelo de datos explícito, ni se definía quién podía modificarlas, ni cómo se vinculaban con las familias/códigos del catálogo.

**Decisión nueva:** Se incorporan cuatro nuevas entidades al dominio: `Categoria`, `Subcategoria`, `SubcategoriaFamilia` y `PlantillaCarga` (con su detalle `PlantillaSubcategoria`). El rol `admin` es el único que puede crear, editar, activar/desactivar y vincular estas entidades. El usuario de Oficina Técnica ve una estructura estable definida por la plantilla aplicada a la tipología. El selector en cascada depende de la tabla `subcategoria_familias`, no de constantes en el frontend.

**Motivo:** Clarificar la separación de responsabilidades entre el usuario operativo y el administrador. Garantizar que el sistema pueda adaptarse a otros rubros (gas, sanitario, civil) sin cambios de código. Hacer explícito el modelo de datos que soporta el selector en cascada.

**Afecta a:** ADR-003 (complementa), ADR-011 (nuevo), DOMAIN_MODEL.md (sección Subcategoría reemplazada y ampliada), MVP_01_SCOPE.md (panel admin agregado, criterio 7 agregado).

**Autor:** Decisión de negocio y arquitectura — sesión de diseño inicial.

---

## 2026-04-26 — Documento creado

**Contexto:** Inicio del proyecto. Las decisiones fundacionales están documentadas en ARCHITECTURE_DECISIONS.md (ADR-001 a ADR-010) y DOMAIN_MODEL.md.

Cualquier modificación a partir de este punto debe registrarse en este archivo antes de modificar los documentos de referencia.

# IEC-ERP — Estado Actual (checkpoint 2026-05-16)

> Reemplaza checkpoint 2026-05-12. Suma carga completa del catálogo del piloto IEC (7 categorías del F6 importadas), migraciones 030/031 (constraints duros + drop de `catalog_families.code`), y fix de paginación PostgREST (helper `fetchAllRows` para queries que exceden 1000 filas).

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

Total: **31 migraciones** (001-031). Todas aditivas desde 023, salvo 031 que dropea columna sin uso. RLS sin tocar. Schema sin cambios destructivos.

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
- [ ] **Tests E2E** del flujo OT⇄Compras A end-to-end (solo hay smoke test).
- [ ] **USD rate cache más granular** por organización (heredado).

---

### Resueltos en este checkpoint (2026-05-16)
- ✅ **PostgREST default limit 1000 filas**: queries críticas migradas al helper `fetchAllRows` (`lib/supabaseHelpers.ts`) que pagina con loop de `.range()`. Sin esto, catálogos grandes (1.275 ítems) se truncaban silenciosamente y la UI mostraba sólo los primeros 1.000 por orden alfabético — diagnóstico inicial confundió "no aparece en UI" con "no está en DB". Ver decisión técnica #9.
- ✅ **Constraints duros faltantes en catálogo**: mig 030 cubre `catalog_families`, `catalog_items` y `catalog_units` con unique sobre triple normalizada (org/category/family + unidad + designación / symbol en minúscula trimeada).
- ✅ **`catalog_families.code` sin uso operativo**: mig 031 dropea la columna y limpia 12 archivos de UI/queries que la referenciaban. El "código de familia" en `budget_item.family_code` (texto libre snapshot) se autocompleta ahora desde `family.name`.

---

## Orden de desarrollo recomendado

1. **Tracking post-aprobación Compras B** — completar ciclo de vida de cada compra.
2. **RBAC básico** — roles mínimos para operación segura.
3. **Backfill scripts** para datos legacy de V2 (pack_unit_id, unit_price).
4. **Notificaciones in-app** — al menos una señal cuando cambia estado.
5. **Módulo Obras** — actualmente placeholder.
6. **Exportaciones** — PDF de presupuesto aprobado, Excel de comparativa de cotizaciones.
7. **Tests E2E** del flujo crítico OT⇄Compras A.

---

## Reglas del proyecto (`CLAUDE.md`)

- Respuestas cortas. Sin preámbulos ni resúmenes finales innecesarios. Sin aduladura.
- Edit sobre Write (excepto reescrituras >80%).
- No releer archivos ya leídos en la conversación.
- Validar antes de declarar listo (`npx tsc --noEmit` + `npm run lint` + `npm run build`).
- Soluciones mínimas; no abstracciones prematuras.
- No tocar schema/RLS/snapshots/dinero sin indicación explícita.
- No tocar Compras B / Gerencia si el pedido es OT.
- OT es local-first; aprobaciones y estados críticos van confirmados en server.
- Skill `erp-safe-change` disponible para checklist pre-cambio.
- **Queries Supabase de listado que puedan exceder 1.000 filas**: usar `fetchAllRows` de `lib/supabaseHelpers.ts`. PostgREST tiene cap server-side de 1.000 que ignora `.range()` con límites mayores. Excepciones: `.single()` / `.maybeSingle()` / filtros que acoten naturalmente.
- **Después de cambios server-side** en queries (Server Components / Server Actions): reiniciar `npm run dev`. Hard refresh del navegador no alcanza, Next.js cachea agresivamente los Server Components.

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

Build, tsc, lint limpios. Todas las versiones V1.2.x y V2.x integradas y compatibles. Catálogo del piloto IEC cargado completo (1.275 ítems, 439 precios, 10 proveedores). Migraciones 030/031 aplicadas en remoto. Fix de paginación PostgREST integrado en las 4 páginas que cargan datasets grandes (compras-a, compras-b, gerencia, oficina-tecnica/revisiones).

**4 commits adicionales pusheados a `main` en este chat (2026-05-16):**
- `f812a77` chore(gitignore): excluir Excel del piloto, backups locales y pycache
- `5c1121d` feat(db): mig 030 — unique constraints en catálogo
- `84d14a8` refactor(catalog): drop `catalog_families.code` + mejorar combobox OT
- `c237229` feat(import): scripts piloto F6 — 7 categorías cargadas

Previo en este chat: `b97ffbf` fix(queries): paginación real para queries que exceden 1000 filas.

**Próximo bloque grande pendiente**: Ítems Compuestos / BOM (necesario para D-Módulos del F6), después tracking post-aprobación Compras B + RBAC.

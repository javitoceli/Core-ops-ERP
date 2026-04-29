# Supabase — IEC Obras & Servicios

Carpeta con migraciones SQL y configuración futura de Supabase.

## Estructura

```
supabase/
├── README.md
├── config.toml                 # generado por `supabase init`
└── migrations/
    ├── 001_initial_schema.sql
    ├── 002_bootstrap_setup.sql
    ├── 003_add_project_cotizante.sql
    ├── 004_add_typology_description.sql
    ├── 005_manual_budget_items.sql
    ├── 006_supplier_prices_notes.sql
    ├── 007_fix_minprice_trigger.sql
    ├── 008_usd_rate.sql
    ├── 009_budget_items_price_link.sql
    ├── 010_compute_template_categories.sql
    ├── 011_revision_template_link.sql
    └── 012_revision_compute_sections.sql
```

## Migración 001 — Esquema inicial

Implementa el dominio base del MVP 01 (ver `/docs/MVP_01_SCOPE.md` y `/docs/DOMAIN_MODEL.md`).

### Tablas creadas

| # | Tabla | Propósito |
|---|---|---|
| 1 | `organizations` | Tenant raíz |
| 2 | `profiles` | Extiende `auth.users` con datos de perfil |
| 3 | `organization_members` | Membresía y rol de usuario por organización |
| 4 | `catalog_categories` | Categoría de catálogo (configurable por admin) |
| 5 | `catalog_subcategories` | Subcategoría (configurable por admin) |
| 6 | `catalog_families` | Familias / códigos del catálogo |
| 7 | `catalog_subcategory_families` | Vinculación subcategoría ↔ familia (selector en cascada) |
| 8 | `catalog_units` | Unidades de medida configurables |
| 9 | `catalog_items` | Ítems del catálogo (incluye mano de obra como `cost_type='labor'`) |
| 10 | `suppliers` | Directorio de proveedores |
| 11 | `supplier_prices` | Precios por proveedor; `net_price` calculado; `is_min_price` mantenido por trigger |
| 12 | `load_templates` | Plantillas de carga por rubro |
| 13 | `load_template_subcategories` | Subcategorías incluidas en cada plantilla |
| 14 | `projects` | Proyectos / obras |
| 15 | `budget_revisions` | Revisiones de presupuesto (ver nota abajo) |
| 16 | `budget_levels` | Niveles dentro de una revisión |
| 17 | `budget_typologies` | Tipologías dentro de un nivel |
| 18 | `budget_items` | Ítems estructurales dentro de una tipología |
| 19 | `financial_rules` | Reglas de beneficios (configurables) |
| 20 | `minor_material_rules` | Materiales menores (global o sobrescritura por subcategoría) |
| 21 | `price_snapshots` | Snapshot inmutable de precio al cerrar revisión |
| 22 | `pending_catalog_items` | Bandeja de ítems pendientes (Compras A — preparación MVP 02) |

### Enums

- `user_role`: admin, oficina_tecnica, compras, gerencia
- `project_status`: activo, pausado, finalizado, cancelado
- `cost_type`: material, labor, service, equipment, subcontract
- `catalog_item_status`: activo, inactivo, sin_precio, varios
- `revision_status`: borrador → en_revision_tecnica → en_revision_gerencial → aprobado → emitido → aceptado / rechazado / recotizado / anulado
- `price_mode`: auto, forzado
- `minor_rule_scope`: global, subcategoria
- `pending_reason`: sin_precio, precio_cero, varios, precio_vencido

### Triggers automáticos

- `set_updated_at()`: timestamp de actualización en todas las tablas con `updated_at`.
- `refresh_min_price_for_item()`: recalcula `is_min_price` en `supplier_prices` ante INSERT/UPDATE/DELETE. Mantiene la flag consistente sin requerir lógica en la app.
- `enforce_revision_lock()`: bloquea UPDATE y DELETE en `budget_levels`, `budget_typologies`, `budget_items` y `price_snapshots` cuando la revisión asociada está en un estado cerrado (`aprobado`, `emitido`, `aceptado`, `rechazado`, `recotizado`, `anulado`). Usa el helper `is_revision_locked(uuid)`. INSERT permitido para que el cierre pueda poblar `price_snapshots`. Escape hatch: `set local app.bypass_revision_lock = 'on'` en operaciones administrativas autorizadas.

### Decisiones reflejadas en el schema

- **Catálogo agnóstico:** ninguna constante de electricidad está hardcodeada. Categorías, subcategorías, familias, unidades y plantillas son configurables (ADR-003, ADR-011).
- **Sin capa "sector":** la jerarquía termina en tipología → ítem (ADR-002).
- **Snapshot inmutable:** `price_snapshots` no tiene `updated_at`; la inmutabilidad post-cierre se hace cumplir en capa de aplicación (ADR-004).
- **Multi-proveedor con menor precio automático:** trigger sobre `supplier_prices` mantiene `is_min_price` (ADR-005).
- **Mano de obra como ítem de catálogo:** mismo modelo que materiales, distinguido por `cost_type='labor'` (ADR-008).
- **Materiales menores con herencia:** índices únicos parciales aseguran una sola regla activa global y una por subcategoría (ADR-007).
- **Selector en cascada por vinculación de familias:** la tabla `catalog_subcategory_families` controla qué familias aparecen al elegir una subcategoría (ADR-011).

### Nota sobre Project / Revisions

`projects` actúa como contenedor de obra/cotización; `budget_revisions` representa cada versión/revisión del presupuesto, con `revision_number` único por proyecto. Decisión aceptada (no es una desviación a corregir). Ver `/docs/CHANGELOG_DECISIONS.md`.

### RLS

- Todas las tablas tienen RLS habilitado.
- Helpers `is_org_member(uuid)` y `org_role(uuid)` están disponibles para políticas; ambos `SECURITY DEFINER` para evitar recursión sobre `organization_members`.
- **Tablas de configuración (lectura miembro / escritura admin):** `catalog_categories`, `catalog_subcategories`, `catalog_families`, `catalog_subcategory_families`, `catalog_units`, `load_templates`, `load_template_subcategories`. Política dual `*_member_read` (SELECT) + `*_admin_write` (`for all` con check de `org_role = 'admin'`).
- **Resto de tablas (política MVP por membresía):** cualquier miembro lee y escribe. Refinamiento por área (oficina_tecnica vs compras vs gerencia) queda para iteración siguiente cuando esté definida la matriz fina.

### Bloqueo de revisiones cerradas

Una vez que una `budget_revision` pasa a un estado terminal/cerrado (`aprobado`, `emitido`, `aceptado`, `rechazado`, `recotizado`, `anulado`), los datos de cómputo asociados quedan bloqueados a UPDATE/DELETE en DB. Ver detalle en triggers automáticos arriba.

`financial_rules` y `minor_material_rules` no reciben este bloqueo: son tablas org-scope y sus efectos sobre revisiones cerradas ya están preservados en columnas snapshot (`budget_revisions.global_minor_pct/benefit_*_pct`, `price_snapshots.minor_material_pct/financial_rule_snapshot`).

## Ejecutar la migración

### Con Supabase CLI (recomendado)

```bash
# Instalar Supabase CLI: https://supabase.com/docs/guides/cli
supabase init                       # primera vez
supabase start                      # local stack
supabase db reset                   # aplica migrations/*.sql en orden
```

### Manualmente contra una instancia existente

```bash
psql "$DATABASE_URL" -f supabase/migrations/001_initial_schema.sql
```

> ⚠️ La migración referencia `auth.users`. En una base PostgreSQL plana sin Supabase, primero hay que crear ese schema/tabla o adaptar las FKs.

## Migración 002 — Bootstrap de setup inicial

`002_bootstrap_setup.sql` resuelve el problema de "huevo y gallina" de RLS para el primer setup: las tablas `organizations` y `organization_members` no tienen política de INSERT (por diseño), así que un usuario autenticado no puede crear su propia organización directamente.

### Función expuesta

```sql
bootstrap_user_setup(p_org_name text) returns uuid
```

- `SECURITY DEFINER` con `search_path = public` fijo.
- Validaciones: `auth.uid()` no nulo, `p_org_name` no vacío.
- Crea: `organizations` → `profiles` (upsert) → `organization_members` (rol `admin`).
- **Idempotente:** si el usuario ya pertenece a alguna organización, devuelve esa organización sin crear nada nuevo.
- `EXECUTE` revocado de `public`, otorgado a `authenticated`.

Invocada desde el cliente vía `supabase.rpc('bootstrap_user_setup', { p_org_name })` desde `app/setup/page.tsx`.

## Migración 004 — Descripción de tipologías

`004_add_typology_description.sql` agrega `description text` nullable a `budget_typologies` (paridad con `budget_levels`, ya disponible desde 001). Se muestra en el panel central del workspace de cómputo.

## Migración 005 — Ítems manuales en el cómputo

`005_manual_budget_items.sql` habilita la carga de ítems en `budget_items` sin depender todavía del catálogo. Cambios:

- `subcategory_id` deja de ser `NOT NULL` (modo manual).
- Nuevas columnas: `subcategory_key text` (clave de la plantilla visual, ej. `'canalizacion'`, `'cables'`), `family_code text`, `brand text`, `unit_symbol text`, `unit_price numeric(14,4)`.
- CHECK `unit_price >= 0` y CHECK que exige `subcategory_id IS NOT NULL OR subcategory_key IS NOT NULL`.
- Índice `(typology_id, subcategory_key)` para listar items por subcategoría dentro de una tipología.

Compatibilidad futura: cuando exista catálogo configurado, los ítems podrán vincularse vía `subcategory_id`, `unit_id` y `catalog_item_id`. La CHECK original `(catalog_item_id IS NOT NULL OR free_description IS NOT NULL)` permanece y obliga a los ítems manuales a tener designación libre.

## Migración 006 — Observación en precios de proveedor

`006_supplier_prices_notes.sql` agrega `notes text` nullable a `supplier_prices`.

Requerido por el workspace de Compras A para registrar observaciones por precio (condiciones de entrega, vigencia, etc.).

El campo `net_price` (columna generada) ya existía desde 001. No hay cambios en triggers ni RLS.

## Migración 007 — Fix recursión en trigger de precio mínimo

`007_fix_minprice_trigger.sql` corrige el error "stack depth limit exceeded" al insertar, actualizar o eliminar filas en `supplier_prices`.

**Causa raíz:** `trg_sup_prices_minprice` (AFTER INSERT/UPDATE/DELETE) llama a `trg_refresh_min_price()` → `refresh_min_price_for_item()`, que ejecuta `UPDATE supplier_prices SET is_min_price = ...`. Ese UPDATE vuelve a disparar el mismo trigger → recursión infinita hasta agotar el stack de PostgreSQL (~100 niveles).

**Fix:** reescribe `trg_refresh_min_price()` con un guard al inicio:
```sql
if pg_trigger_depth() > 1 then
  if tg_op = 'DELETE' then return old; else return new; end if;
end if;
```
`pg_trigger_depth() = 1` es la llamada del usuario (INSERT/UPDATE/DELETE real). `pg_trigger_depth() ≥ 2` son llamadas recursivas de los UPDATEs internos de `refresh_min_price_for_item`; se retornan inmediatamente sin re-invocar la función. Los valores de `is_min_price` ya fueron establecidos correctamente en profundidad 1.

## Migración 008 — Cotización USD y comparación correcta ARS/USD

`008_usd_rate.sql` corrige el bug de comparación de monedas en `is_min_price` y habilita precios USD en `supplier_prices`.

**Bug corregido:** `refresh_min_price_for_item()` ordenaba por `net_price` crudo. Un precio USD 51 competía numéricamente contra ARS 47.000 y ganaba falsamente (51 < 47.000).

**Cambios:**
- Agrega `usd_rate numeric(14,4)` a `supplier_prices` (cotización ARS/USD al momento de cargar el precio).
- Reescribe `refresh_min_price_for_item()` para comparar por valor comparable en ARS:
  - ARS: `comparable_ars = net_price`
  - USD: `comparable_ars = net_price * usd_rate`
  - USD sin `usd_rate`: excluido del cálculo (no comparable).

**Resultado:** ARS 47.000 vs USD 51 con cotización 1.450 → comparable_ars = 73.950 → gana ARS 47.000 ✓

## Migración 009 — Vínculo precio elegido en ítems de cómputo

`009_budget_items_price_link.sql` agrega `supplier_price_id uuid references supplier_prices(id) on delete set null` a `budget_items`.

Permite rastrear cuál precio de Compras A se usó al cargar un ítem desde catálogo al workspace de cómputo. Campo nullable: ítems cargados manualmente no tienen precio de referencia.

## Migración 010 — Plantillas de cómputo basadas en categorías

`010_compute_template_categories.sql` alinea `load_template_subcategories` con las categorías del Catálogo (ADR-014: Categoría = tarjeta/sección de cómputo).

**Cambios en schema:**
- `load_template_subcategories.category_id uuid` (nullable FK → `catalog_categories`) — vínculo directo sin pasar por subcategorías internas
- `load_template_subcategories.cost_type cost_type default 'material'` — clasifica secciones para split Materiales/MdO
- `load_template_subcategories.subcategory_id` pasa a ser nullable (backward compat)
- Partial unique indexes reemplazan el unique constraint original

**Función semilla:**
```sql
-- Crea 8 categorías IEC + plantilla "IEC Eléctrico Estándar" para una org
SELECT create_default_iec_template('<uuid-de-org>');
```

Idempotente (ON CONFLICT DO NOTHING). Categorías creadas: Canalización, Cables, Módulos, Cajas de Paso, Artefactos, Tableros y Protecciones, Protección Atmosférica / PAT, Mano de Obra.

Invocar una vez por org después de `bootstrap_user_setup`. Antes de tener esta función, el workspace de OT usa `COMPUTE_TEMPLATE_DEFAULT` como fallback solo para revisiones legacy.

## Migración 011 — Vínculo revisión ↔ plantilla

`011_revision_template_link.sql` agrega `load_template_id uuid → load_templates` (nullable) a `budget_revisions`.

Cada revisión declara su origen de forma explícita:
- **Vacía**: `load_template_id = NULL`, sin items legacy.
- **Desde plantilla**: `load_template_id` apunta a una plantilla; las tarjetas se renderizan desde `load_template_subcategories`.
- **Duplicada**: copia `load_template_id` de la revisión fuente (junto con niveles, tipologías e items).

Reemplaza el comportamiento incorrecto previo de "primera plantilla activa de la org como fallback global". Ver ADR-015.

Las revisiones existentes pre-migración 011 quedan con `load_template_id = NULL` y son tratadas como legacy en runtime (badge visible).

## Migración 012 — Secciones de cómputo propiedad de la revisión

`012_revision_compute_sections.sql` crea `budget_revision_compute_sections` (ADR-016): cada revisión guarda sus propias secciones de cómputo y NO depende de `load_template_subcategories` para renderizar.

**Tabla creada:**

| Columna | Detalle |
|---|---|
| `id` | UUID primary key |
| `organization_id` | FK org |
| `revision_id` | FK `budget_revisions` (ON DELETE CASCADE) |
| `catalog_category_id` | FK `catalog_categories` (ON DELETE RESTRICT) — categoría real |
| `cost_type` | Enum (material / labor / …) — split visual |
| `display_order` | Int — preparado para drag-and-drop futuro |
| `source_template_id` | FK opcional — origen histórico |
| `source_template_subcategory_id` | FK opcional — origen histórico |
| `created_at`, `updated_at` | Timestamps |

Unique constraint: `(revision_id, catalog_category_id)` — una sección por categoría.

**RLS:** política dual `is_org_member` lectura/escritura.

**Bloqueo de revisión:** `enforce_revision_lock()` extendida para incluir esta tabla.

**Backfill:** la migración inserta una fila en `budget_revision_compute_sections` por cada `(revision, template_subcategory)` para revisiones que tienen `load_template_id`. Idempotente.

**Implicación:** desde acá, la plantilla queda como molde inicial. Editar el preset, renombrar la categoría o desactivarla no rompe revisiones ya creadas. Trazabilidad por `source_template_*`.

---

## Pendiente

- Seed de configuración: invocar `create_default_iec_template(org_id)` para cada organización existente.
- Refinamiento de RLS por área (oficina_tecnica vs compras vs gerencia) sobre tablas operativas (`catalog_items`, `supplier_prices`, `projects`, `budget_*`, `pending_catalog_items`).
- Vista materializada o función SQL para `quantity_total = quantity_base * mult_typology * mult_level` y para totales por revisión.
- Función SQL `close_revision(revision_id)` que pueble `price_snapshots` atómicamente y mueva la revisión a `emitido`.

## Validación realizada

- Revisión sintáctica manual del SQL: orden de creación correcto (extensions → enums → utilidades → tablas en orden de dependencia → triggers de tabla → RLS helpers → habilitación RLS → políticas → bloqueo de revisiones).
- Funciones de bloqueo (`is_revision_locked`, `enforce_revision_lock`) declaradas antes de los triggers que las referencian.
- Casts explícitos a `revision_status` en la lista de estados cerrados para evitar ambigüedad.
- **`001_initial_schema.sql` aplicada en Supabase cloud** (`IEC ERP DEV` — ref: `abyujctnolewixwcpvik`) el 2026-04-26. Aviso `pgcrypto already exists` esperado (extensión preinstalada en Supabase). `migration list` confirma local ✅ remoto ✅.

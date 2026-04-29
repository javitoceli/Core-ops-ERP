# CURRENT_STATE — IEC Obras & Servicios

Checkpoint al 2026-04-28. Actualizado tras bloque de estabilización Compras A + integración OT ↔ Catálogo/Precios + alineación de lenguaje Catálogo/Compras/OT.

---

## Lo que está creado

### Documentación (`/docs`)
| Archivo | Contenido |
|---|---|
| `PROJECT_CONTEXT.md` | Contexto ejecutivo, stack, áreas del sistema |
| `MVP_01_SCOPE.md` | Alcance, criterios de aceptación, definición de hecho |
| `DOMAIN_MODEL.md` | Entidades del dominio, reglas de negocio, jerarquía |
| `ARCHITECTURE_DECISIONS.md` | ADR-001 a ADR-011 |
| `IMPLEMENTATION_ROADMAP.md` | 6 MVPs con fases y entregables |
| `CHANGELOG_DECISIONS.md` | Historial de cambios de criterio |
| `CURRENT_STATE.md` | Este archivo |

### Schema de base de datos (`/supabase/migrations`)
- `001_initial_schema.sql` (940 líneas): esquema completo del MVP 01.
  - 8 enums SQL
  - 22 tablas con RLS habilitado en todas
  - Triggers: `set_updated_at`, `refresh_min_price_for_item`, `enforce_revision_lock`
  - Helpers RLS: `is_org_member()`, `org_role()` (ambos `SECURITY DEFINER`)
  - Políticas RLS: lectura-miembro / escritura-admin para tablas de configuración; membresía completa para el resto (refinamiento por rol pendiente)
  - Función `is_revision_locked()` + trigger de bloqueo en `budget_levels`, `budget_typologies`, `budget_items`, `price_snapshots`
  - Escape hatch GUC: `set local app.bypass_revision_lock = 'on'`
- `002_bootstrap_setup.sql`: función `bootstrap_user_setup(org_name)` (`SECURITY DEFINER`, idempotente).
  - Crea organization + profile + organization_members con rol `admin` para `auth.uid()`
  - Si el usuario ya tiene organización, devuelve la existente
  - `EXECUTE` solo para rol `authenticated`
- `003_add_project_cotizante.sql`: agrega `projects.cotizante text` nullable.
  - Campo operativo visible (nombre del autor de la cotización)
  - `created_by` (uuid) se mantiene como auditoría técnica
- **Estado:** 001 aplicada en cloud. 002 y 003 pendientes de `npx supabase db push`.

### Tipos TypeScript (`/types`)
- `types/index.ts`: 8 union types + 22 interfaces 1:1 con tablas SQL

### Constantes (`/lib`)
- `lib/constants.ts`: arrays de todos los enums, `REVISION_EDITABLE_STATUSES`, `REVISION_LOCKED_STATUSES`, `DASHBOARD_AREAS`
- `lib/utils.ts`: helper `cn()` para clases CSS

### Cliente Supabase (`/lib/supabase`)
- `lib/supabase/client.ts`: `supabase` singleton para componentes cliente
- `lib/supabase/server.ts`: `createServerSupabaseClient()` factory para server components

### Aplicación Next.js (`/app`)
- `app/layout.tsx`: RootLayout con metadata
- `app/page.tsx`: home con título + link a `/dashboard`
- `app/dashboard/page.tsx`: grilla de 6 áreas, todas `available: false`, con badge "Próximamente"
- `app/globals.css`: estilos Tailwind base

### Configuración raíz
| Archivo | Estado |
|---|---|
| `package.json` | Next.js 15.5.15, React 19, TypeScript 5, Tailwind 3 |
| `tsconfig.json` | strict, noEmit, paths `@/*` → `./` |
| `tailwind.config.ts` | darkMode class, content app/** y components/** |
| `.env.example` | `NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` vacías |
| `CLAUDE.md` | Reglas de trabajo para el agente |
| `next.config.ts` | Default de Next.js |

---

## Decisiones técnicas principales

| Decisión | Detalle |
|---|---|
| Sin capa "sector" | Jerarquía: Proyecto → Revisión → Nivel → Tipología → Ítem (ADR-002) |
| Catálogo agnóstico | Sin constantes de rubro hardcodeadas; categorías/subcategorías/familias configurables por admin (ADR-003, ADR-011) |
| Taxonomía catálogo → cómputo | Categoría = tarjeta/sección de cómputo; Familia = agrupador dentro de categoría; Ítem = elemento concreto. `cost_type` es propiedad del ítem, no categoría de navegación. IDs UUID inmutables; códigos y orden modificables sin romper históricos. Plantillas configurables por rubro: evolución futura planificada (ADR-012) |
| Precio maestro vs. override por obra | `supplier_prices` es el catálogo global de precios. Override por marca/pliego se resuelve a nivel ítem de cómputo/revisión, no modificando el precio maestro. Precio elegido se congela en `price_snapshots` al cerrar revisión. Comparación ARS/USD requiere cotización explícita (`usd_rate`) (ADR-013) |
| Separación Catálogo / Compras A / OT | Catálogo = estructura (Categorías, Familias, Unidades). Compras A = ítems y precios operativos. OT = consume ese idioma. Categorías nombran las tarjetas de cómputo — vínculo por nombre exacto (ADR-014) |
| Presupuesto colapsado | No existe tabla `budgets`; `budget_revisions` apunta directo a `projects` con `revision_number` único por proyecto |
| Snapshot inmutable | `price_snapshots` sin `updated_at`; bloqueo en DB via trigger para revisiones cerradas |
| Menor precio automático | Trigger `refresh_min_price_for_item` mantiene `is_min_price` en `supplier_prices` |
| Mano de obra como ítem | Mismo modelo que materiales, distinguido por `cost_type = 'labor'` (ADR-008) |
| RLS dual para config | Tablas de configuración: SELECT para cualquier miembro, INSERT/UPDATE/DELETE solo para `admin` |
| Multi-tenant preparado | Todas las tablas tienen `organization_id`; helpers `is_org_member` y `org_role` disponibles |

---

## Árbol de archivos relevante

```
IEC-erp/
├── app/
│   ├── globals.css
│   ├── layout.tsx
│   ├── page.tsx
│   └── dashboard/
│       └── page.tsx
├── docs/
│   ├── ARCHITECTURE_DECISIONS.md
│   ├── CHANGELOG_DECISIONS.md
│   ├── CURRENT_STATE.md
│   ├── DOMAIN_MODEL.md
│   ├── IMPLEMENTATION_ROADMAP.md
│   ├── MVP_01_SCOPE.md
│   └── PROJECT_CONTEXT.md
├── lib/
│   ├── constants.ts
│   ├── utils.ts
│   └── supabase/
│       ├── client.ts
│       └── server.ts
├── supabase/
│   ├── README.md
│   └── migrations/
│       └── 001_initial_schema.sql
├── types/
│   └── index.ts
├── .env.example
├── CLAUDE.md
├── package.json
├── tailwind.config.ts
└── tsconfig.json
```

---

## Lo que NO está implementado

### Base de datos
- [x] Supabase CLI instalado como devDependency (`supabase@2.95.3`)
- [x] `supabase/config.toml` creado (`supabase init`)
- [x] `.env.local` creado con placeholders (requiere valores reales)
- [x] Proyecto Supabase cloud creado y vinculado (`IEC ERP DEV` — ref: `abyujctnolewixwcpvik`)
- [x] Migración `001_initial_schema.sql` aplicada en Supabase cloud (local ✅ remoto ✅)
- [ ] Migraciones `002` a `012` creadas, **pendientes de `npx supabase db push`**: `bootstrap_setup`, `add_project_cotizante`, `add_typology_description`, `manual_budget_items`, `supplier_prices_notes`, `fix_minprice_trigger`, `usd_rate`, `budget_items_price_link`, `compute_template_categories`, `revision_template_link`, `revision_compute_sections`
- [ ] Seed inicial de plantilla: después de `db push`, ejecutar `SELECT create_default_iec_template('<org_id>')` para crear categorías + plantilla "IEC Eléctrico Estándar"
- [ ] Seeds de configuración (categorías eléctricas, plantilla "Eléctrico estándar", unidades) no creados

### Autenticación
- [x] Login con email/password (`app/login/page.tsx`)
- [x] Middleware de protección de rutas (`middleware.ts`) — protege `/dashboard` y `/setup`
- [x] Logout funcional (`components/LogoutButton.tsx`)
- [x] Setup inicial de organización (`/setup`) — formulario que llama a `bootstrap_user_setup` RPC
- [x] Redirección automática `/dashboard → /setup` si el usuario no tiene organización (`app/dashboard/layout.tsx`)
- [x] `lib/supabase/server.ts` usa `createServerClient` de `@supabase/ssr` con cookies
- [x] `lib/supabase/client.ts` usa `createBrowserClient` de `@supabase/ssr`
- [ ] Sin registro público (usuarios se crean desde Supabase Dashboard)
- [ ] Sin control fino de acceso por rol (pendiente cuando se use `profiles`/`organization_members`)

### UI funcional
- [x] Layout base con sidebar y header (`AppShell`, `Sidebar`, `Header`)
- [x] Dashboard general con cards de área: Disponible / Próximamente
- [x] Páginas placeholder: Compras A, Compras B, Gerencia
- [x] **Oficina Técnica — CRUD proyectos**: lista, formulario inline, Server Action
- [x] **Oficina Técnica — Detalle proyecto + revisiones**: página `[projectId]`, lista de revisiones, formulario para crear nueva revisión (numeración automática Rev. 00, 01…)
- [x] **Oficina Técnica — Workspace de cómputo**: layout lateralizado de 3 paneles (`RevisionWorkspace.tsx`): panel izquierdo (Niveles), panel central (Tipologías del nivel activo), panel principal (Cómputo de la tipología activa). Selección por click, auto-selección del primer elemento, botón para contraer/expandir paneles. Sidebar del ERP oculto automáticamente en rutas `/revisiones/` (via `usePathname` en `AppShell`).
- [x] **Oficina Técnica — Plantilla visual de cómputo**: bloque "Cómputo" colapsable por subcategoría con grupos Materiales (7 subcategorías) y Mano de Obra. Constantes en `lib/constants.ts` (`COMPUTE_TEMPLATE_DEFAULT`) preparadas para conectar a `load_templates` configurables.
- [x] **Oficina Técnica — Ítems manuales en el cómputo**: cada subcategoría muestra una tabla con sus ítems guardados (Código/Familia, Designación, Marca, Unidad, Cantidad + cantidad total, Precio unit., Subtotal, Observación) más una fila de carga inline (Server Action `createBudgetItem`). Subtotal calculado en pantalla como `quantity_base × mult_nivel × mult_tipología × unit_price`. Migración 005 agrega `subcategory_key`, `family_code`, `brand`, `unit_symbol`, `unit_price` a `budget_items` y vuelve `subcategory_id` opcional.
- [x] **Oficina Técnica — Edición de niveles y tipologías**: botón "editar" inline en cada panel; formulario compacto con nombre/descripción/multiplicador; Server Actions `updateLevel` + `updateTypology`; edición bloqueada en UI cuando la revisión está cerrada (`REVISION_LOCKED_STATUSES`)
- [x] **Oficina Técnica — Formato de importes**: todos los importes (precio unitario, total aplicado por fila, total por subcategoría, totales de tipología/nivel/revisión) se muestran en pesos argentinos sin decimales (`$ 18.000.000`). La vista principal prioriza el total aplicado (base × mult. tipología × mult. nivel); los valores base intermedios se calculan internamente pero no se muestran.
- [x] **Oficina Técnica — Edición y eliminación de ítems manuales**: botones "Editar" / "Eliminar" por fila; edición inline en la misma fila de la tabla (fondo ámbar); eliminación con `window.confirm`; Server Actions `updateBudgetItem` + `deleteBudgetItem` con verificación RLS por `organization_id`; ambas acciones bloqueadas en UI cuando la revisión está cerrada.
- [x] **Oficina Técnica — Resumen de costos rediseñado**: la barra de totales muestra: "Tip. base" (qty × precio, sin multiplicadores), "Tip. ×N" (base × mult.tipología), "Nivel aplicado" (sum tip.base × mult.tip × mult.nivel), "Total cómputo" (todos los niveles). La columna de la tabla de ítems muestra "Total base" (qty_base × precio_unit, sin multiplicadores). Cada subcategoría muestra "Total base subcategoría" al pie.
- [x] **Oficina Técnica — Formato de cantidades**: las cantidades (base y total multiplicado) se muestran sin decimales si son enteras (`10`, `300`) y con solo los decimales necesarios si los tienen (`12,5`, `3,75`). Máximo 4 decimales significativos.
- [x] **Oficina Técnica — Separación Materiales / Mano de Obra**: segunda barra compacta debajo del resumen principal con desglose mat/MdO para Tip. base, Nivel aplicado y Total cómputo, con importe y porcentaje de cada concepto. Clasificación derivada de `COMPUTE_TEMPLATE_DEFAULT` (costType 'material' / 'labor').
- [x] Edición y eliminación de ítems manuales (inline, con confirmación, bloqueado si revisión cerrada)
- [x] **Catálogo — módulo base** (alineado ADR-014): ruta `/dashboard/catalogo` con 3 tabs: Categorías, Familias/Códigos (agrupadas por categoría), Unidades de medida.
  - Tab "Ítems del catálogo" **desactivado** — ítems se gestionan en Compras A. Código `ItemsTab`/`ItemForm` mantenido como referencia.
  - Taxonomía funcional: **Categoría → Familia/Código → Ítem/Designación** (ej: Canalización → BPC perforada → BPC perforada 300 mm tramo recto).
  - Material/MdO/Servicio/Equipo/Subcontrato son `cost_type` del ítem, **no** categorías del catálogo.
  - Subcategorías (`catalog_subcategories`): capa interna del schema, no visible en UI.
  - FamiliasTab: familias agrupadas bajo encabezado de categoría (visual más claro).
- [x] **Compras A — Workspace de precios** (estabilizado): ruta `/dashboard/compras-a`.
  - Panel izquierdo: categorías → Panel central: familias → Panel derecho: ítems + precios.
  - Todos los importes formateados como enteros en ARS (`$ 72.500`). Precios USD muestran línea secundaria `USD XX`.
  - **Mejor precio**: columna Marca añadida; fila de mejor precio en ARS equivalente para USD; precios USD sin cotización no compiten.
  - **Carga rápida multi-fila**: `QRow[]` state array, botones ⊕ (duplicar), ✕ (quitar), inherit de unidad/tipo. Guarda N ítems en secuencia.
  - **Precio USD**: campo cotización (usd_rate) obligatorio para moneda USD; preview ARS equivalente en tiempo real. Migración 008 en DB.
  - **Lista de precios**: columna `≈ ARS` para precios USD mostrando neto × cotización.
  - Migración 009 agrega `supplier_price_id` a `budget_items` (vínculo precio elegido en cómputo).
- [x] **OT — Secciones de cómputo propiedad de la revisión (ADR-016)**: cada revisión guarda sus secciones en `budget_revision_compute_sections` (migración 012). El render NO consulta `load_template_subcategories`: la plantilla queda como molde inicial / metadata histórica.
  - **Crear desde plantilla** → la acción copia `load_template_subcategories` a la nueva tabla.
  - **Duplicar revisión** → copia las secciones de la fuente.
  - **Agregar sección manualmente** → componente `AddSectionForm` permite elegir categoría real + cost_type. Inline en el header del workspace.
  - Editar el preset NO modifica revisiones ya creadas.
  - Backfill incluido en migración 012 para revisiones con `load_template_id` previas.
- [x] **OT — Origen explícito de revisiones (ADR-015)**: cada revisión nueva nace con uno de tres estados: vacía / desde plantilla / duplicada. `budget_revisions.load_template_id` (migración 011) guarda el origen como metadata. El formulario "Nueva revisión" tiene un selector de modo de 3 opciones.
- [x] **OT — Plantillas de cómputo dinámicas (ADR-014)**: schema completo `load_templates` + `load_template_subcategories` con `category_id` directo (migración 010). Función `create_default_iec_template(org_id)` para seed inicial.
- [x] **OT ↔ Catálogo/Precios — Carga asistida**: panel "⊕ Desde catálogo" en cada subcategoría del workspace de cómputo.
  - Selector Familia (filtrado por categoría de la sección activa → vínculo por nombre).
  - Selector Ítem (filtrado por familia seleccionada, o por categoría si no hay familia).
  - Autocompleta: designación, familia/código, unidad, marca del mejor precio, precio ARS.
  - Badge de estado de precio: Actualizado / A revisar / Vencido / Sin precio.
  - Warnings: mensaje de alerta si precio desactualizado; nota si sin precio.
  - Guarda `catalog_item_id` + `supplier_price_id` en `budget_items`.
  - Modo manual continúa funcionando como fallback (sin selección de catálogo).
  - Si la categoría del catálogo no coincide con el label de la sección, muestra todas las familias/ítems.
- [ ] Sin conexión catálogo → cómputo completa (carga manual no vinculada a catálogo; no hay cascade completo)
- [ ] **Pendiente funcional — Códigos internos**: los `internal_code` de ítems deben ser estables, únicos y generados automáticamente (ej: prefijo por categoría + secuencial). Hoy son manuales y opcionales. Cambiar el código no debe romper históricos de cómputo (`budget_items.family_code` es texto libre y sobrevive a renombrados).
- [ ] **Pendiente funcional — Plantillas de cómputo configurables**: las tarjetas de cómputo del workspace (hoy hardcodeadas en `COMPUTE_TEMPLATE_DEFAULT`) deben ser configurables por tipo de obra/rubro (edificio/industrial, alumbrado público, otros), con posibilidad de agregar/quitar/reordenar grupos y subcategorías sin modificar código.
- [ ] **UX pendiente — tabla de ítems**: densificar filas (padding más compacto); reemplazar botón "Agregar ítem" por acción compacta tipo "+" inline (Enter o icono); optimizar campo de precio unitario cuando se conecte catálogo (autocompletado desde proveedor/snapshot)
- [ ] Sin componentes de UI reutilizables (Shadcn no instalado)

### UX / Funcional — Workspace de cómputo

- [ ] **Edición de niveles existentes**: nombre, descripción, multiplicador (inline o modal)
- [ ] **Edición de tipologías existentes**: nombre, descripción, multiplicador (inline o modal)
- [ ] **Duplicación**: duplicar nivel completo (con tipologías), duplicar tipología sola, clonar con cómputo de ítems incluido
- [ ] **Performance percibida**: navegación lenta en modo dev — diferenciar de producción antes de optimizar; evaluar skeletons/loading states; revisar si las queries Supabase (join niveles → tipologías) escalan bien con datos reales; evaluar prefetch o carga incremental por nivel seleccionado

### Lógica de negocio
- [ ] Sin función `close_revision()` en SQL
- [ ] Sin vistas/funciones SQL para totales (`quantity_total = base × mult_tipología × mult_nivel`)
- [ ] Sin selector en cascada (subcategoría → familia → ítem)
- [ ] Sin cálculo de precio final con materiales menores + beneficio

### Refinamientos pendientes del schema
- [ ] RLS por área (oficina_tecnica vs compras vs gerencia) sobre tablas operativas
- [ ] Vista materializada o función SQL para totales por revisión

---

## Próximo paso recomendado

**Crear el primer usuario en Supabase y validar el flujo login → dashboard → logout. Luego: UI funcional del primer módulo (Oficina Técnica — proyectos).**

Para crear el primer usuario: Supabase Dashboard → Authentication → Users → Add user.

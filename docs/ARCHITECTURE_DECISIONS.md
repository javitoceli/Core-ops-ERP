# ARCHITECTURE_DECISIONS — IEC Obras & Servicios

Formato: ADR (Architecture Decision Record) simplificado.
Estado posible: Aceptada | En revisión | Reemplazada (ver CHANGELOG_DECISIONS.md)

---

## ADR-001 — Stack tecnológico

**Estado:** Aceptada

**Contexto:**
Sistema interno con usuarios simultáneos limitados (~10-20), necesidad de desarrollo ágil, sin equipo de DevOps dedicado, y requisito de crecer hacia PWA para técnicos de campo.

**Decisión:**
- Frontend: Next.js (App Router) — SSR/RSC donde sea útil, client components donde se requiera interactividad.
- UI: Tailwind CSS + Shadcn UI — componentes accesibles, sin overhead de diseño custom.
- Backend/DB: Supabase + PostgreSQL — BaaS que provee auth, realtime, RLS y API sin servidor propio.
- Auth: Supabase Auth con JWT.
- Seguridad de datos: Row Level Security en PostgreSQL.

**Consecuencias:**
- No se necesita un backend Express/FastAPI propio para el MVP.
- La lógica de negocio compleja (cálculos de snapshot, recálculo de menor precio) se implementa en Server Actions de Next.js o en funciones de Supabase (Edge Functions / DB functions), según complejidad.
- La migración futura a un backend propio es posible sin cambiar el frontend, ya que Supabase expone una API REST/GraphQL estándar.

---

## ADR-002 — Modelo jerárquico: Proyecto → Nivel → Tipología

**Estado:** Aceptada

**Contexto:**
El Excel original usa dos niveles de agrupación ("árbol" y "rama"). Se evaluó agregar una tercera capa "sector" debajo de tipología.

**Decisión:**
La jerarquía es: **Proyecto → Nivel → Tipología → Ítems**. No existe una capa "sector" debajo de tipología.

La profundidad de detalle se consigue creando más niveles o más tipologías. Un proyecto ultra-detallado tiene muchas tipologías (Baño, Cocina, Living, Dormitorio), no una capa adicional.

**Consecuencias:**
- Modelo de datos más simple y predecible.
- La fórmula de cantidad total siempre es: `cantidad_base × mult_tipología × mult_nivel`.
- Si en el futuro se necesita más profundidad, se registra el cambio en CHANGELOG_DECISIONS.md antes de modificar el modelo.

---

## ADR-003 — Catálogo agnóstico al rubro

**Estado:** Aceptada

**Contexto:**
La empresa opera en electricidad hoy, pero puede expandirse a sanitaria, climatización u obra civil.

**Decisión:**
Las categorías, subcategorías y familias son **datos configurables en base de datos**, no constantes de código. Ningún componente de UI tiene hardcodeado "Canalización", "Cables", etc. Los valores se leen desde las tablas de configuración.

**Consecuencias:**
- Un administrador puede crear un nuevo rubro con sus propias categorías sin tocar código.
- Los tests y seeds deben usar datos de configuración, no strings literales.
- La carga inicial de datos del rubro eléctrico se hace vía seed/migración, no vía código de la aplicación.

---

## ADR-004 — Snapshot de precios en revisiones cerradas

**Estado:** Aceptada

**Contexto:**
El catálogo de precios se actualiza continuamente. Un presupuesto emitido en abril no puede cambiar si en julio Compras actualiza un precio.

**Decisión:**
Al cerrar una revisión, se copia a la tabla `items_revision` todos los datos de precio relevantes: precio unitario, proveedor, marca, fecha del precio, modo (auto/forzado) y regla financiera aplicada. El snapshot es **inmutable**.

La revisión cerrada nunca lee precios del catálogo; siempre lee su propio snapshot.

**Consecuencias:**
- Mayor uso de almacenamiento (duplicación de datos de precio).
- Trazabilidad perfecta: siempre se puede reconstruir exactamente cómo se calculó cualquier presupuesto histórico.
- La acción "crear nueva revisión" toma precios frescos del catálogo para la nueva copia; la revisión origen no se modifica.

---

## ADR-005 — Precio forzado con trazabilidad obligatoria

**Estado:** Aceptada

**Contexto:**
En licitaciones con pliego técnico, se exige una marca específica (ej: ABB, Schneider) aunque no sea la más barata. Este forzado debe ser auditable.

**Decisión:**
El precio forzado requiere: usuario autorizado (rol con permiso `force_price`), motivo textual obligatorio, y queda registrado en la tabla `precios_forzados` con referencia a la revisión donde se usó.

El campo `modo_precio` en el snapshot es `forzado` para esos ítems.

**Consecuencias:**
- Gerencia puede filtrar presupuestos con precios forzados y evaluar el impacto económico.
- No hay forzado "silencioso": toda desviación del menor precio queda registrada.

---

## ADR-006 — Revisiones con numeración secuencial, nunca destructivas

**Estado:** Aceptada

**Contexto:**
En el Excel, las versiones del presupuesto se perdían al sobreescribir el archivo. Esto generó situaciones donde no había registro de cuánto se cotizó originalmente.

**Decisión:**
Un presupuesto tiene revisiones numeradas desde Rev. 00. Una revisión cerrada es de **solo lectura absoluta**. Para modificar, se crea Rev. N+1. No se borra ni se sobreescribe la revisión anterior.

**Consecuencias:**
- El historial de cotizaciones es siempre accesible y comparable.
- La acción "actualizar precios" solo existe en estado Borrador.
- Las revisiones anuladas se marcan como Anulado pero no se eliminan físicamente.

---

## ADR-007 — Reglas de materiales menores con herencia global/local

**Estado:** Aceptada

**Contexto:**
El Excel aplica un porcentaje de materiales menores globalmente, pero algunas subcategorías tienen porcentajes distintos (ej: módulos al 15% en lugar del 20% global).

**Decisión:**
Existe una tabla `reglas_materiales_menores` con entradas de scope `global` (una sola) y scope `subcategoria` (una por subcategoría que se quiera sobrescribir).

Resolución: si existe entrada activa para la subcategoría → usar esa. Si no → usar global.

Cambiar el global no afecta subcategorías con sobrescritura local.

**Consecuencias:**
- Comportamiento predecible y auditable.
- La UI de configuración debe mostrar claramente cuáles subcategorías usan global y cuáles tienen sobrescritura.

---

## ADR-008 — Mano de obra como ítem de catálogo tipo `labor`

**Estado:** Aceptada

**Contexto:**
La mano de obra tiene cantidad, unidad y precio unitario, igual que un material. Separarla en una tabla distinta duplicaría lógica.

**Decisión:**
La mano de obra es un ítem del catálogo con `tipo_costo = labor`. Las subcategorías de mano de obra son configurables igual que las de materiales. Los reportes filtran por `tipo_costo` para separar materiales de mano de obra.

**Consecuencias:**
- Un solo CRUD para todo tipo de recurso.
- Los dashboards y exportaciones filtran por `tipo_costo` para calcular totales separados.
- La lógica de materiales menores aplica solo a ítems con `tipo_costo = material` (o los tipos que se configuren).

---

## ADR-009 — RLS como primera línea de seguridad de datos

**Estado:** Aceptada

**Contexto:**
Distintas áreas no deben ver ni modificar datos de otras áreas. La seguridad no puede depender solo del frontend.

**Decisión:**
Row Level Security activo en todas las tablas sensibles. Los roles de Supabase (`oficina_tecnica`, `compras`, `gerencia`, `admin`) tienen políticas RLS que limitan SELECT, INSERT, UPDATE, DELETE según corresponda.

El catálogo es de lectura para Oficina Técnica; escritura solo para Compras y Admin.

**Consecuencias:**
- Incluso si hay un bug en el frontend, la base de datos rechaza accesos no autorizados.
- Todas las migraciones deben incluir las políticas RLS correspondientes.
- Los tests de integración deben incluir casos de acceso denegado.

---

## ADR-010 — Lógica de negocio: Server Actions de Next.js para MVP

**Estado:** Aceptada (revisable en MVP 03)

**Contexto:**
La lógica de snapshot, recálculo de menor precio y validaciones de reglas financieras podría ir en el cliente, en el servidor Next.js o en funciones de Supabase.

**Decisión:**
Para MVP 01 y MVP 02, usar **Server Actions de Next.js** para la lógica de negocio compleja (cierre de revisión, generación de snapshot, recálculo de precios). Operaciones simples de CRUD van directo al cliente via Supabase JS SDK con RLS.

**Consecuencias:**
- Lógica centralizada y testeable sin exponer reglas de negocio al cliente.
- Si el volumen crece, las Server Actions pueden migrar a Edge Functions de Supabase o a un backend dedicado sin cambiar la API del frontend.
- Los cálculos de snapshot no dependen del navegador del usuario.

---

## ADR-011 — Categorías, subcategorías y plantillas de carga configurables por administrador

**Estado:** Aceptada

**Contexto:**
La documentación inicial describía subcategorías como "fijas dentro de cada tipología". Si bien la intención era no hardcodearlas en código, no quedaba claro quién puede modificarlas ni cómo se adaptan a rubros distintos al eléctrico.

**Decisión:**
El sistema tiene dos niveles de acceso sobre la estructura de carga:

- **Usuario operativo (Oficina Técnica):** ve las categorías y subcategorías activas como una estructura estable. No puede crear, borrar, reordenar ni vincular. Solo carga ítems dentro de la estructura que el administrador definió.

- **Administrador del sistema:** puede crear y editar categorías, crear y editar subcategorías, activar/desactivar, reordenar, vincular familias/códigos a cada subcategoría, y definir plantillas de carga por rubro.

Las plantillas de carga (`plantillas_carga` + `plantilla_subcategorias`) permiten que al crear una tipología se precargue automáticamente la estructura de subcategorías estándar para el rubro del proyecto, sin intervención del usuario operativo.

La vinculación entre subcategorías y familias/códigos del catálogo (`subcategoria_familias`) es la que controla el filtro del selector en cascada. Cambiar esa vinculación modifica instantáneamente qué familias aparecen disponibles en el formulario de cómputo, sin cambiar código.

**Rubros de ejemplo y sus plantillas (datos de seed, no código):**
- Eléctrico: Canalización, Cables, Módulos, Cajas de Paso, Artefactos, Tableros y Protecciones, PAT, Mano de Obra
- Gas (futuro): a definir por admin
- Sanitario (futuro): a definir por admin
- Civil (futuro): Albañilería, Hormigón, Revoques, etc.

**Consecuencias:**
- La estructura de carga es completamente agnóstica al rubro: ningún componente de UI tiene hardcodeadas las subcategorías eléctricas.
- Un administrador puede crear un nuevo rubro sin tocar código, solo configurando categorías, subcategorías, familias y plantillas desde el panel de admin.
- El selector en cascada depende exclusivamente de los datos en `subcategoria_familias`, no de constantes en el frontend.
- La UI de cómputo es más simple para Oficina Técnica: la estructura ya viene definida al crear la tipología.
- Requiere un panel de administración para gestionar esta configuración (incluido en MVP 01).

---

## ADR-012 — Taxonomía del catálogo y su proyección al workspace de cómputo

**Estado:** Aceptada

**Contexto:**
Al implementar el módulo de Catálogo surgió la necesidad de definir con precisión qué representa cada nivel de la jerarquía, tanto para la UI del catálogo como para su uso futuro en plantillas de cómputo configurables por rubro.

**Decisiones:**

### 1. Categoría = tarjeta/sección de cómputo
En la UI del ERP, una "Categoría" del catálogo (tabla `catalog_categories`) representa una tarjeta o sección dentro del workspace de cómputo de una tipología.

Ejemplos en el rubro eléctrico: Canalización, Cables, Tableros, Puesta a tierra, Mano de Obra, Alquiler de equipos.

Cuando las plantillas de cómputo sean configurables (ver evolución futura), cada categoría activa del catálogo podrá aparecer como una tarjeta disponible para agregar a la plantilla de un rubro determinado.

### 2. Familia/Código = agrupador dentro de una categoría
Una "Familia/Código" (tabla `catalog_families`) es el agrupador de segundo nivel dentro de una categoría.

Ejemplos: BPC perforada, BPC escalera, caño PVC (dentro de Canalización); cable unipolar cobre (dentro de Cables).

El `code` de la familia es el identificador visible que aparece en el cómputo y en los históricos de presupuesto.

### 3. Ítem/Designación = elemento concreto del catálogo
Un "Ítem" (tabla `catalog_items`) es el elemento concreto con designación completa, unidad de medida y tipo de costo.

Ejemplo: "BPC perforada 300 mm tramo recto" (código interno: EL-045, familia: BPC perforada, unidad: m).

### 4. Tipo de costo: propiedad del ítem, no categoría de navegación
Los valores `material`, `labor`, `service`, `equipment`, `subcontract` son el campo `cost_type` del ítem. **No son categorías de primer nivel en la UI del catálogo ni en el workspace de cómputo.**

La separación Materiales / Mano de Obra en los resúmenes de costo del workspace se deriva del `cost_type` de cada ítem cargado, no de la categoría a la que pertenece.

Esto permite, por ejemplo, que la categoría "Mano de Obra" contenga ítems con `cost_type = 'labor'`, pero también que ítems de `cost_type = 'labor'` coexistan dentro de categorías mixtas si el rubro lo requiere.

### 5. IDs internos estables; códigos y orden modificables
Los campos `id` (UUID) de todas las entidades del catálogo son **inmutables** y son la referencia canónica en toda la base de datos. Los `internal_code`, `code`, `name` y `display_order` son visibles y pueden modificarse sin romper históricos.

Los `budget_items` del cómputo almacenan `family_code` como texto libre: si la familia cambia de código, los ítems históricos conservan el código con el que fueron cargados.

**Evolución futura planificada (no implementar hasta que se decida):**

- **Plantillas de cómputo configurables por rubro**: una plantilla define qué categorías (tarjetas) aparecen en el workspace de cómputo al crear una tipología, en qué orden, y cuáles son opcionales u obligatorias. Cada rubro (eléctrico/industrial, alumbrado público, sanitario, etc.) tiene su propia plantilla.

- **Tarjetas agregables, removibles y reordenables**: el administrador podrá agregar categorías a una plantilla, quitarlas y reordenarlas. El usuario operativo verá las tarjetas definidas por la plantilla, sin poder modificar la estructura.

- **Drag-and-drop para reordenar tarjetas**: el reordenamiento visual es la UX natural para plantillas. No implementar hasta que las plantillas configurables estén activas.

**Consecuencias inmediatas:**
- La lógica de categorías-como-tarjetas hoy está hardcodeada en `COMPUTE_TEMPLATE_DEFAULT` (`lib/constants.ts`). Esto es técnicamente deuda, pero aceptable para MVP.
- La migración de `COMPUTE_TEMPLATE_DEFAULT` a datos en base de datos requiere conectar el catálogo al workspace (ADR pendiente). No impacta el schema actual.
- El `display_order` de `catalog_categories` debe preservarse al modificar categorías para no alterar el orden visual de las tarjetas de cómputo.

---

## ADR-013 — Precio maestro vs. override por obra en supplier_prices

**Estado:** Aceptada

**Contexto:**
El módulo Compras A mantiene un catálogo global de precios por ítem (`supplier_prices`) con una flag `is_min_price` que identifica el mejor precio actual. Sin embargo, una obra puede necesitar una marca específica (por pliego, garantía o preferencia del comitente) que no sea el precio más barato global.

**Decisiones:**

### 1. supplier_prices es el maestro global de precios
`supplier_prices` contiene todos los precios activos de todos los proveedores para cada ítem del catálogo. El trigger `refresh_min_price_for_item` mantiene `is_min_price = true` en el precio más barato en ARS comparable (corregido en migración 008 para comparar correctamente entre ARS y USD).

Este precio maestro **no debe modificarse para satisfacer requerimientos de una obra específica**.

### 2. El override por marca/pliego se resuelve a nivel ítem de cómputo
Si Oficina Técnica necesita usar una marca específica en una obra (ej: "solo ABB" por pliego licitatorio), ese requerimiento **no altera el precio maestro**. Se resuelve en el ítem de cómputo (`budget_items`) o en la revisión al momento de cerrar.

Mecanismo futuro: al conectar el catálogo al workspace, Oficina Técnica podrá elegir un `supplier_price` específico (en lugar del `is_min_price`) para un ítem de la revisión. También podrá solicitar cotización especial a Compras A.

### 3. El precio elegido se congela en price_snapshots al cerrar revisión
Al ejecutar `close_revision()`, el precio unitario efectivamente usado por cada ítem queda registrado en `price_snapshots`. Esto desacopla el precio de la revisión del precio maestro en `supplier_prices`: si el precio del catálogo cambia después del cierre, el histórico no se ve afectado.

### 4. Comparación ARS/USD requiere cotización explícita
Los precios en USD no son directamente comparables con precios ARS sin una cotización. La migración 008 agrega `usd_rate` a `supplier_prices` (cotización del dólar al momento de cargar el precio) y actualiza `refresh_min_price_for_item` para comparar por `comparable_ars = net_price * usd_rate` para USD.
- Precios USD sin `usd_rate` quedan excluidos del cálculo de `is_min_price`.
- La cotización se registra manualmente por el usuario de Compras A al cargar el precio.
- Integración automática con tipo de cambio oficial: **pendiente** (no implementar hasta decisión explícita).

**Consecuencias:**
- Compras A opera como base de datos de precios de mercado, no como "precios de obra".
- La vinculación catálogo → revisión (elección de proveedor/marca por ítem) es trabajo futuro.
- El campo `price_mode` en `supplier_prices` (`auto` / `forzado`) ya existe en el schema para trazabilidad de precios sobreescritos manualmente.

---

## ADR-014 — Separación de responsabilidades: Catálogo / Compras A / Oficina Técnica

**Estado:** Aceptada

**Contexto:**
El sistema tiene tres módulos que interactúan con el catálogo de materiales. Sin una distinción clara de responsabilidades, tiende a surgir duplicación (ítems creados desde el catálogo Y desde Compras A) y confusión operativa.

**Decisiones:**

### 1. Catálogo define el idioma, no los datos operativos
El módulo Catálogo (`/dashboard/catalogo`) es el lugar de configuración estructural. Define:
- **Categorías**: concepto de alto nivel que equivale a una sección/tarjeta de cómputo (ej: Canalización, Cables, Tableros, Mano de Obra).
- **Familias / Códigos**: agrupador dentro de una categoría (ej: BPC perforada, Cable unipolar cobre).
- **Unidades de medida**: símbolo y nombre (m, kg, u, etc.).

El catálogo **no es el lugar para crear ítems operativos**. La pestaña "Ítems del catálogo" se desactiva visualmente; el código se mantiene como referencia pero no se renderiza.

### 2. Compras A crea y mantiene ítems y precios
Los ítems concretos (designación + unidad + familia + categoría + costo_tipo) se crean y mantienen exclusivamente desde **Compras A** (`/dashboard/compras-a`). Esto incluye:
- Creación rápida de ítems (carga rápida por lote).
- Carga y actualización de precios por proveedor (`supplier_prices`).
- Seguimiento del mejor precio activo (`is_min_price`).

### 3. Oficina Técnica consume el idioma del catálogo
El workspace de cómputo usa categorías, familias e ítems definidos en los otros módulos:
- Cada tarjeta de cómputo (template subcategoría) se resuelve automáticamente contra una categoría del catálogo con el mismo nombre.
- La "carga asistida" (⊕ Desde catálogo) filtra familias e ítems según la categoría de la sección activa.
- Si una sección del template no encuentra su categoría en el catálogo, muestra todas las familias/ítems como fallback.

### 4. Categorías = tarjetas de cómputo (por ID en DB)
El workspace de Oficina Técnica carga las tarjetas de cómputo desde `load_template_subcategories` (unida a `catalog_categories`). Cada sección tiene:
- `category_id` → UUID de `catalog_categories` (vínculo directo, no por nombre)
- `cost_type` → para el split visual Materiales/MdO/etc.
- `display_order` → orden de las tarjetas

La función `create_default_iec_template(p_org_id)` (migración 010) crea la plantilla inicial con las 8 categorías IEC estándar.

Si la org no tiene plantilla configurada, el workspace usa `COMPUTE_TEMPLATE_DEFAULT` (hardcodeado) como **fallback temporal** marcado como deuda técnica en `lib/constants.ts`.

### 5. `subcategory_key` en budget_items es la clave de sección
`budget_items.subcategory_key` contiene el identificador de la sección del template. Para plantillas DB-driven es el `category_id` UUID; para el fallback es el string heredado (`'canalizacion'`, `'cables'`…). Ambos formatos coexisten.

**Consecuencias:**
- El flujo operativo es: Admin crea plantilla con `create_default_iec_template()` → categorías/familias en Catálogo → Compras carga ítems/precios → Oficina Técnica computa.
- Sin plantilla activa, el workspace funciona igual que antes (fallback hardcodeado).
- `COMPUTE_TEMPLATE_DEFAULT` permanece como deuda técnica hasta que todas las orgs tengan plantilla configurada.
- Templates configurables (reordenar, agregar secciones desde UI) quedan como trabajo futuro.

---

## ADR-015 — Origen explícito de revisiones y reglas de inmutabilidad

**Estado:** Aceptada

**Contexto:**
Una versión anterior creaba todas las revisiones con tarjetas hardcodeadas (`COMPUTE_TEMPLATE_DEFAULT`) y, al cargar el workspace, leía la "primera plantilla activa de la organización" como fallback. Esto rompe la idea de que cada revisión es una entidad independiente con su propia configuración.

**Decisiones:**

### 1. Cada revisión declara su origen al crearse
La tabla `budget_revisions` tiene `load_template_id` (migración 011). Una revisión nueva debe nacer en uno de tres estados explícitos:
- **Vacía** — `load_template_id = NULL`, sin niveles/tipologías/items.
- **Desde plantilla** — `load_template_id` apunta a una `load_templates`. El workspace renderiza tarjetas desde `load_template_subcategories` de esa plantilla.
- **Duplicada** — copia niveles, tipologías y items de otra revisión, hereda `load_template_id` de la fuente.

NO se usa "primera plantilla activa" como comportamiento por defecto. Si una revisión no tiene plantilla, tiene un estado vacío explícito.

### 2. Fallback legacy solo para revisiones pre-migración 011
Las revisiones creadas antes de migración 011 no tienen `load_template_id` y sus items tienen `subcategory_key` con strings (`'canalizacion'`, `'cables'`…). El workspace detecta esto y aplica `defaultComputeSections()` solo en ese caso, mostrando un badge "Legacy — plantilla no asignada". Las revisiones nuevas vacías NO usan fallback.

### 3. Inmutabilidad y archivado (regla a implementar)
Las entidades del idioma (categorías, familias, ítems del catálogo) no deben hard-deletearse cuando están referenciadas por revisiones cerradas. Reglas a implementar:
- **Categorías/familias usadas** se archivan (`active = false`) en lugar de eliminarse.
- **Ítems usados** transicionan entre estados `activo` / `discontinuado` / `archivado` (no se borran).
- **Revisiones emitidas** deberán snapshotear precio, proveedor, cotización USD, designación, unidad, cantidades y estructura visible en `price_snapshots` (función `close_revision()` pendiente).
- **Rev. 01 se crea duplicando Rev. 00**, no editando una revisión emitida. La duplicación está implementada; el bloqueo de edición post-emisión ya existe vía `enforce_revision_lock()`.

**Consecuencias:**
- Revisiones nuevas tienen estado interno limpio y predecible.
- Revisiones legacy siguen funcionando con un indicador visible.
- El flujo "crear plantilla → asignar a revisión" reemplaza al fallback silencioso.
- Inmutabilidad post-emisión es una regla de dominio aún no implementada en su totalidad (snapshots completos pendientes).

---

## ADR-016 — Secciones de cómputo propiedad de la revisión

**Estado:** Aceptada

**Contexto:**
ADR-015 introdujo `budget_revisions.load_template_id` y rendering desde `load_template_subcategories`. Esto creaba un acoplamiento vivo: editar el preset alteraba revisiones ya creadas, lo cual rompe la inmutabilidad esperada de un presupuesto. Una revisión es un instrumento contractual; su estructura visible no debe cambiar bajo los pies del usuario.

**Decisiones:**

### 1. Nueva tabla `budget_revision_compute_sections`
Cada revisión guarda sus propias secciones de cómputo (migración 012). Columnas mínimas:
- `revision_id` → FK a `budget_revisions`
- `catalog_category_id` → FK a `catalog_categories` (categoría real)
- `cost_type` → para split visual
- `display_order` → orden de las tarjetas (preparado para drag-and-drop futuro)
- `source_template_id`, `source_template_subcategory_id` → metadata histórica del origen
- Unique `(revision_id, catalog_category_id)` — una sección por categoría por revisión

### 2. Plantilla = molde inicial, no fuente viva
- **Crear vacía** → 0 secciones
- **Crear desde plantilla** → la acción copia `load_template_subcategories` como filas en `budget_revision_compute_sections`. La revisión guarda `load_template_id` solo como metadata de origen
- **Duplicar revisión** → copia las secciones de la fuente

Editar el preset NO modifica revisiones ya creadas. Tampoco renombrar la categoría del catálogo: las tarjetas siguen mostrando el último nombre que el catálogo tenga (porque la sección referencia `catalog_category_id`, no se snapshotea el nombre). Si en el futuro se requiere snapshot de nombres, se agrega como columna.

### 3. Render usa SIEMPRE las secciones propias
`[revisionId]/page.tsx` carga `budget_revision_compute_sections` con join a `catalog_categories`. NO consulta `load_template_subcategories` para renderizar.

### 4. Agregar sección manualmente
La revisión expone una acción simple "+ Agregar sección" que toma una `catalog_category` activa y un `cost_type`. Inserta en `budget_revision_compute_sections`. Útil para revisiones vacías o para extender una creada desde plantilla.

### 5. Fallback legacy se mantiene
Revisiones pre-migración 012 con items keyed por strings (`'canalizacion'`, `'cables'`…) y sin filas en `budget_revision_compute_sections` siguen usando `defaultComputeSections()` con badge "Legacy — plantilla no asignada". Migración 012 hace backfill solo para revisiones que tienen `load_template_id`; las revisiones legacy permanecen como están.

**Consecuencias:**
- Inmutabilidad: editar el preset, renombrar la categoría o desactivarla no rompe revisiones ya creadas.
- Trazabilidad: `source_template_*` permite saber de dónde vino cada sección.
- Costo: una sección extra por categoría en cada revisión. Aceptable.
- Pendiente: editor completo de presets en Catálogo (pestaña futura "Plantillas / Presets" para armar presets con categorías reales + cost_type + display_order).
- Pendiente: drag-and-drop sobre `display_order` (la columna está lista, falta UI).

---

## ADR-017 — cost_type expuesto en UI = solo Materiales y Mano de Obra (MVP)

**Estado:** Aceptada

**Contexto:**
El enum SQL `cost_type` tiene 5 valores: `material`, `labor`, `service`, `equipment`, `subcontract`. En el modelo de dominio IEC, el cómputo operativo de una instalación eléctrica se desglosa visualmente en Materiales y Mano de Obra. Los otros tipos tienen valor analítico futuro (estadísticas por rubro, clasificación para Gerencia, reportes de IA) pero no son necesarios en la UI de cómputo del MVP 01.

**Decisión:**
- Los selectores de `cost_type` en la UI actual (Catálogo → Presets, OT → Agregar sección de revisión) ofrecen solo `material` y `labor`.
- El enum DB **no cambia**. El backend acepta y persiste los 5 valores.
- `service`, `equipment`, `subcontract` quedan reservados para uso futuro: analítica interna, módulo Gerencia, estadísticas, clasificación por IA.
- `COST_TYPE_GROUP_LABEL` en `lib/constants.ts` mantiene labels para los 5 tipos (necesario para render de datos legacy o importados).

**Consecuencias:**
- La pantalla de cómputo de revisiones agrupa tarjetas en dos buckets: Materiales / Mano de Obra.
- Si en el futuro se habilita `service` o `equipment` en la UI, solo hay que agregar la `<option>` en los selectores afectados — sin migración.
- **Deuda UX pendiente:** cuando se exponga `service/equipment/subcontract`, considerar si requieren lógica de agrupación separada en el render de la revisión (`ComputeWorkspace`).


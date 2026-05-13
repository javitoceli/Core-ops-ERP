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

---

## ADR-018 — Solicitudes OT → Compras A con RPC atómica y dedup en capas

**Estado:** Aceptada

**Contexto:**
La lista global plana de "pendientes" en Compras A no escalaba: OT no podía señalar qué ítems de una revisión específica eran prioritarios, y Compras no veía contexto del impacto económico. Se necesitaba un flujo explícito de solicitudes por revisión, con snapshot resistente a cambios posteriores del catálogo, sin riesgo de cabeceras huérfanas ni duplicados activos.

**Decisión:**
- Tablas `price_review_requests` (cabecera por proyecto + revisión + usuario + nota + target_date) + `price_request_items` (detalle con snapshots de identidad: designación, categoría, familia, unidad, marca, source, precio actual, impacto estimado). Migraciones 023, 024, 025, 028.
- Creación atómica vía RPC PL/pgSQL `create_price_review_request_atomic(uuid, uuid, text, date, jsonb) → jsonb` (mig 026 + 028). La función:
  1. Verifica pertenencia revisión↔proyecto↔organización.
  2. Bloquea si la revisión está en `REVISION_LOCKED_STATUSES` (constante compartida).
  3. Deduplica server-side por `(budget_item_id, request abierta en misma revisión)`.
  4. Si todos los ítems eran duplicados, rollback y error claro.
  5. Retorna `{ request_id, inserted, skipped }`.
- Dedup en tres capas, en orden de defensa:
  1. UI: checkbox deshabilitado para ítems con `dupStates === 'open'`.
  2. UI bulk: `selectAllVisible` y `sendAllCandidates` filtran ítems con dup `open`.
  3. RPC: como defensa final ante cliente stale o submit concurrente.
- Trigger DB `resolve_price_requests_for_official` (mig 023, refinado en 029): cuando llega un `supplier_price` oficial activo, cierra automáticamente los `price_request_items` abiertos con identidad coincidente (ver ADR-023).

**Consecuencias:**
- Sin condición de carrera lógica al nivel de RPC (transaccional PL/pgSQL).
- Race residual entre llamadas concurrentes que pasan el `exists()` antes del insert; mitigada en práctica, sin partial unique index `(budget_item_id, revision_id) where status='open'`. Deuda conocida.
- La acción cliente (`createPriceReviewRequest`) queda como wrapper de la RPC + revalidatePath, sin lógica de orquestación.
- Las acciones huérfanas pre-existentes (`refreshPriceRequestStatus`, `promoteManualItemToVarios`) quedan como código exportado sin llamadores en el cliente actual.

---

## ADR-019 — Variante derivada de oficial modificado

**Estado:** Aceptada

**Contexto:**
Cuando OT toma un ítem oficial del catálogo y modifica manualmente designación, unidad, marca o precio, el resultado no debe contaminar el catálogo oficial ni perderse el origen. Necesitamos trazabilidad para que Compras A vea "OT pidió una variante del oficial X" y pueda decidir si carga el precio contra el oficial original o crea una variante nueva.

**Decisión:**
- Columnas en `budget_items` (mig 024): `derived_from_catalog_item_id` + `derived_from_supplier_price_id` (ambas FK opcionales).
- Columnas espejo en `price_request_items` (mig 024): para que el snapshot viaje a Compras.
- Lógica de derivación en server actions:
  - **`updateBudgetItem`** (V1.2.1): si el ítem estaba linkeado a un catalog_item kind='normal' (oficial) y `criticalChanged` AND NO es `validOfficialPick` → deriva. `criticalChanged` usa helper `normEq` (trim + lowercase + collapse spaces; epsilon 0.01 en precio) para evitar derivar por cambios cosméticos.
  - **`createBudgetItem`** (V2.6): si el cliente envía `derived_from_*` en el FormData (señal del frontend cuando el usuario auto-completó desde una opción oficial y luego tipeó manual antes de "+ Agregar") → persiste como derivada, salta promoción a Varios, salta `syncManualOtPrice`.
- Validación server-side de pick oficial: `validOfficialPick = true` si el `supplier_price_id` declarado por el cliente es oficial activo del mismo `catalog_item_id`. Suprime derivación aunque haya `criticalChanged`.
- El budget_item derivado tiene `catalog_item_id = null` (no contamina el catálogo) + `derived_from_*` set (trazabilidad) + `supplier_price_id = null` (sin pin hasta que Compras cargue oficial).

**Consecuencias:**
- Identidad efectiva para consolidación y matching = `catalog_item_id ?? derived_from_catalog_item_id`. Aplicado en Panel V1.2.3, RequestDetail V2.4, trigger 029, `pickBestForRow` Compras A.
- Compras A muestra badge "Oficial modificado" cuando `derived_from_catalog_item_id` está set, con diff visual de los campos efectivamente modificados (vs `derived_from_supplier_price` como base, no vs `catalog_item.unit_id` base — ver ADR-024).
- Al llegar oficial vía Compras A, el cascade pin actualiza el `budget_item` derivado respetando su `unit_symbol`. El `catalog_item_id` sigue null (derivación se mantiene); solo se pinea `supplier_price_id`, `unit_price`, `brand`. La "des-derivación" automática queda como deuda cosmética.
- No hay manual_ot fantasma: `syncManualOtPrice` se salta cuando el ítem está derivado o cuando el cliente envió un `supplier_price_id` válido.

---

## ADR-020 — Extender `supplier_prices` para variantes comerciales (vs entidad nueva)

**Estado:** Aceptada

**Contexto:**
Compras A necesita modelar que un mismo `catalog_item` (ej. "Cable unipolar 10 mm²") se vende por múltiples proveedores en múltiples formatos: metro suelto, rollo de 100m, bobina de 5000m, paquete x25, caja, etc. Cada formato es una variante comercial distinta con su propia marca, precio, descuento, fecha y trazabilidad. Hubo dos alternativas reales:

**Opción A:** Extender `supplier_prices` agregando columnas opcionales para el formato (`pack_size_label`, `pack_quantity`, `pack_unit_id`). Cada fila representa una tupla `(proveedor, formato, marca, precio, fecha, source)`.

**Opción B:** Crear entidad nueva `supplier_price_variants` como hija de un `supplier_price_offers` reorganizado. Cada variante sería una fila hija; el "precio del proveedor" sería el padre.

**Decisión:**
Extender `supplier_prices`. Migraciones 027 (`pack_size_label`, `pack_quantity`) y 028 (`pack_unit_id` FK a `catalog_units` + `brand_snapshot` en `price_request_items`).

**Justificación:**
- Cada `supplier_price` ya representa una tupla discreta `(supplier, brand, currency, date, source)`. Agregar `pack_*` la convierte naturalmente en `(supplier, brand, variante, currency, ...)` — exactamente la unidad atómica del nuevo modelo.
- `supplier_price_id` en `budget_items` (V1.2 pin) conserva semántica: sigue siendo "el ID de la variante específica que OT pinneó". Cero migración de datos pinneados.
- Triggers (`is_min_price`, `resolve_price_requests_for_official`), RLS, validators y todo el flujo V1.2.x continúan funcionando sin cambios estructurales.
- La opción B hubiera obligado a: (1) redefinir qué apunta `budget_items.supplier_price_id` (¿precio padre o variante hija?); (2) reescribir el trigger `is_min_price` para comparar a través de la junction; (3) migrar manualmente cada precio existente a una "variante default"; (4) adaptar V1.2.3 (`supplierPriceSourceById`) y V1.2.4 (`officialOptionsByCatalogId`) al join.

**Consecuencias:**
- Filas legacy quedan con `pack_*` null y se tratan como "unidad simple" (idéntico al comportamiento previo).
- `is_min_price` trigger queda absoluto (no per-base). Conservador. La estrella informa, pero el "mejor precio principal" de la fila del ítem usa `pickBestForRow` que filtra solo variantes en unidad base (ver `isBaseUnitVariant` en `PurchasesClient`).
- Modelo jerárquico Ítem → Proveedor → Formatos emerge naturalmente de agrupar `supplier_prices` por `supplier_id` para un mismo `catalog_item_id`. Sin tabla nueva `item_suppliers` (no hace falta).
- La acción primaria en la UI cambia de "+ Precio" a "+ Proveedor" (V2.2). Dentro del bloque de cada proveedor: "+ Formato" inline.

---

## ADR-021 — Unidad/formato de venta como FK a `catalog_units` + selector separado en OT

**Estado:** Aceptada

**Contexto:**
V2 base modelaba el formato comercial con `pack_size_label` texto libre ("rollo 100 m", "bobina 5000"). Esto generaba dos problemas:
1. Compras podía tipear cualquier cosa, sin validación contra catálogo.
2. OT no podía distinguir filtrar opciones oficiales por formato porque la comparación de texto libre era ambigua.

Además, el `BrandSelectorInline` de OT mezclaba en un solo dropdown opciones de todos los formatos (metro, rollo, bobina) lo que era confuso visualmente.

**Decisión:**
- `supplier_prices.pack_unit_id` FK opcional a `catalog_units` (mig 028). Fuente de verdad para el formato. `pack_size_label` queda como display legacy/fallback para filas pre-V2.1.
- En forms de Compras A: el campo "Formato" pasa de `<input>` a `<select>` poblado con `catalog_units` de la organización. Mensaje explícito: *"Desde catálogo. Si falta, crearla en Catálogo."*.
- En OT (V2.3): selector de unidad/formato se separa del selector de marca/precio. Dos dropdowns inline:
  - **`UnitSelectorInline`**: chevron ▾ solo si hay >1 formato oficial disponible para el `catalog_item`. Lista los formatos efectivamente ofrecidos por algún `supplier_price` oficial activo. Al elegir formato → auto-pickea el menor precio de ESE formato.
  - **`BrandSelectorInline`**: dropdown de marcas filtrado a las opciones oficiales del formato actual. Chevron solo si hay >1.
- Helpers `extractFormats`, `optionMatchesFormat`, `optionMatchesUnitSymbol` deduplican y filtran formatos por identidad de `pack_unit_id` (con fallback a símbolo normalizado).

**Consecuencias:**
- Elegir una opción oficial alternativa (otra marca/proveedor/formato) NO deriva (`validOfficialPick`).
- Tipeo manual en cualquier campo (designación, unidad, marca, precio) sí deriva si era oficial.
- Filas legacy con solo `pack_size_label` siguen visualizándose; aviso ámbar en `PriceEditForm` invita a migrar manualmente a `pack_unit_id`.
- Sort de `officialOptionsByCatalogId` queda "base-unit primero, luego ASC por precio absoluto". Default operativo en OT nunca es un bobina/rollo si existe metro en stock.

---

## ADR-022 — Precio guardado en `budget_items.unit_price` respeta unidad/formato real

**Estado:** Aceptada

**Contexto:**
V2 base inicialmente almacenaba siempre `per_base_ars` (precio por unidad base) en `budget_items.unit_price`, asumiendo que la fila OT estaba en unidad base. Si Compras A cargaba oficial rollo100 a $999.999 (pack_quantity=100), el cascade pin escribía $9.999 (per metro). Pero cuando OT tenía la fila en formato rollo100, el cómputo de "cantidad × unit_price" se hacía con $9.999/rollo → off por 100×.

Regla correcta: el `unit_price` debe corresponder a la unidad/formato visible de esa fila. Si la fila está en `m`, per-base. Si está en `rollo100`, precio del pack.

**Decisión:**
- Helper `pinPriceToBudgetItem` (compras-a/actions.ts) recibe ambos valores + el `pack_unit_symbol` del supplier_price. Decide por `budget_item.unit_symbol`:
  - Si coincide con `pack_unit_symbol` → `unit_price = net_price_ars` (precio del pack).
  - Si no (fila en base u otra) → `unit_price = per_base_ars`.
- Aplica en `addSupplierPrice` cascade pin Y en `updateSupplierPrice` re-pin.
- En el cliente OT, helper `priceForRowUnit(opt, rowUnit, baseUnitSymbol)` usa la misma lógica al pre-rellenar `rowPrice` / `editPrice` cuando se pickea formato o marca.
- `handleRowPickFormat`, `BrandSelectorInline.onPickOption` (load + edit) y `UnitSelectorInline.onPickFormat` (edit) lo usan.

**Consecuencias:**
- Cantidad 2 rollos × $999.999 = $1.999.998 (correcto). Antes daba $19.999,98 (precio per-metro × 2).
- El "equivalente por unidad base" se sigue mostrando en Compras A (`PriceListView`) y en el dropdown de OT (`BrandSelectorInline`) como info comparativa, pero NO reemplaza el `unit_price` del budget_item.
- `is_min_price` sigue absoluto (no per-base). Conservador. La comparación per-unit es solo display.
- Mismatch raro (fila en una unidad que no es ni base ni el pack del pick) → fallback a `per_base_ars`. Backwards-compatible.
- Backfill conceptual de `budget_items` pinneados pre-V2.5 que estaban en formato pack queda como deuda: se autocorrigen al editar el supplier_price (con `economicChanged=true`). Script one-shot pendiente si urge.

---

## ADR-023 — Trigger de resolución estricta por identidad

**Estado:** Aceptada

**Contexto:**
El trigger `resolve_price_requests_for_official` (mig 023 original) cerraba TODOS los `price_request_items` abiertos del mismo `catalog_item`, sin importar si la unidad/formato o la marca pedidos coincidían con el nuevo oficial. Resultado: una solicitud pedida en `m` se cerraba al cargar oficial de `rollo100` (y viceversa). Mezclaba pedidos distintos.

**Decisión:**
Refinar la función PL/pgSQL en `CREATE OR REPLACE` (mig 029), manteniendo nombre y signatura del trigger. El UPDATE ahora exige match en:
1. `catalog_item_id` (igual que antes).
2. **Unidad/formato efectivo**: el símbolo del `pack_unit_id` del nuevo precio si lo tiene, sino la unidad base del catalog_item. Comparado contra `unit_symbol_snapshot` del request_item (normalizado: lowercase + trim).
3. **Marca**: `brand_snapshot` vs `new.brand` normalizado. Snapshot vacío = "pedido genérico, cualquier marca cierra" (compatible con datos pre-V2.1 sin `brand_snapshot`).

Snapshots vacíos en unit_symbol se interpretan permisivamente: solo matchea si el oficial es base (sin `pack_unit_id`). Conservador.

**Consecuencias:**
- Pedido en `m` ya no se cierra al cargar oficial de `rollo100`.
- Ítems consolidados ×N en una solicitud siguen resolviéndose juntos (comparten identidad por construcción).
- Backwards-compatible: filas pre-mig 029 sin `brand_snapshot` pasan por la rama "cualquier marca" → comportamiento equivalente al previo. Sin necesidad de backfill.
- La acción `addSupplierPrice` sigue iterando `touched` (request_items resueltos por el trigger) para el cascade pin. Con menos resoluciones, menos pin innecesario. ✓
- Riesgo residual: símbolos duplicados de `catalog_units` dentro de la misma org pueden cerrar pedidos cruzados. Mitigación pragmática: convención de unicidad de símbolos por org.

---

## ADR-024 — Consolidación por identidad efectiva en Panel y RequestDetail

**Estado:** Aceptada

**Contexto:**
El mismo ítem repetido en N tipologías de una revisión aparecía como N filas separadas en el Panel de Análisis y en RequestDetail de Compras A. Eso saturaba la vista operativa y forzaba a Compras a tratar pedidos idénticos por separado. Necesitábamos consolidación visual + accionable.

**Decisión:**
Helpers locales en `RevisionAnalysisPanel` (V1.2.3) y `RequestDetail` (V2.4) construyen `ConsolidatedRow` / `CGroup` por clave de identidad efectiva:

```
key = [
  effectiveCatalogId ?? `libre:${normDesignation}`,
  normDesignation,
  normUnit,
  normBrand,
  source,
].join('|')
```

Donde:
- `effectiveCatalogId = catalog_item_id ?? derived_from_catalog_item_id` (ADR-019).
- `normUnit = budget_item.unit_symbol` normalizado (no `catalog_item.unit_id`, V2.6 fix).
- `source` separa oficial / manual_ot / proyectado / sugerido / sin_precio.

Cada grupo mantiene `members[]` (los `budget_items` o `request_items` que representa) para operaciones batch:
- En Panel: submit a la RPC expande grupos → manda todos los miembros (la RPC dedupea si hay solicitudes abiertas previas).
- En RequestDetail: "Cargar oficial" usa `openMembers[0].id` como representante; el trigger 029 cierra los demás miembros del grupo (mismo `catalog_item + unit + brand`). "Cerrar sin precio" itera y cancela cada `openMember`.

**Consecuencias:**
- UI con badge `×N` cuando `members.length > 1`. Estado agregado: "Resuelto (X/N)" / "Abierto (X/N)" / "Cerrado s/precio".
- Diferentes unidades/formatos/marcas no consolidan. Si OT pide bandeja Techin / metro y bandeja Ruby / metro, son grupos separados.
- Cambios en derivados (V2.4 fix): categoría/familia resueltas desde `derived_from_catalog_item_id` → no caen en "Sin categoría".
- Bug V2.6 fix: `buildAnalysisRows` ahora respeta `budget_item.unit_symbol` siempre (antes priorizaba `catalog_item.unit_id` cuando había link, lo que hacía aparecer "metro" en lugar del formato real).
- Diff visual de "oficial modificado" en RequestDetail compara contra `derived_from_supplier_price` (la opción oficial que OT había elegido como base), NO contra `catalog_item.unit_id` base. Si OT eligió rollo100 oficial y solo tipeó marca, unidad y precio NO se resaltan como modificados (porque el rollo100 era oficial).


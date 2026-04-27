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

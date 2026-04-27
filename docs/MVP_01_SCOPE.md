# MVP_01_SCOPE — IEC Obras & Servicios

## Objetivo del MVP 01

Entregar una versión funcional mínima que permita a la Oficina Técnica reemplazar el Excel de cómputo y presupuesto en el flujo diario, con soporte básico de catálogo de precios gestionado por Compras y un dashboard de estado para Gerencia.

---

## Qué entra en MVP 01

### Infraestructura base
- [ ] Proyecto Next.js con App Router configurado
- [ ] Integración Supabase: auth, DB, RLS
- [ ] Sistema de roles: `admin`, `oficina_tecnica`, `compras`, `gerencia`
- [ ] Layout base con navegación por área
- [ ] Protección de rutas por rol

### Panel de administración (rol `admin`)
- [ ] CRUD de categorías (nombre, orden, activo)
- [ ] CRUD de subcategorías (nombre, categoría padre, orden, activo)
- [ ] Vinculación de familias/códigos a subcategorías (tabla `subcategoria_familias`)
- [ ] CRUD de plantillas de carga por rubro
- [ ] Asignación de subcategorías a cada plantilla (con orden y flag obligatoria)
- [ ] Seed inicial con plantilla eléctrica estándar

### Catálogo de ítems
- [ ] CRUD de ítems de catálogo con campos: código interno, categoría, subcategoría, familia/código, designación, unidad, tipo de costo (material / labor / service / equipment / subcontract)
- [ ] Hasta 3 opciones de proveedor/precio/marca por ítem
- [ ] Selección automática del menor precio válido
- [ ] Precio forzado manual con registro de: usuario, fecha, motivo, revisión donde se usó
- [ ] Campo estado del ítem: activo / inactivo / sin precio / varios

### Reglas financieras globales
- [ ] Porcentaje global de materiales menores
- [ ] Sobrescritura local de materiales menores por subcategoría
- [ ] Beneficio por categoría o global (a definir por configuración)

### Proyectos y estructura de cómputo
- [ ] CRUD de proyectos
- [ ] Niveles dentro de un proyecto (con multiplicador)
- [ ] Tipologías dentro de un nivel (con multiplicador)
- [ ] Al crear una tipología, aplicar plantilla de carga que precarga las subcategorías del rubro
- [ ] Ítems dentro de una tipología, organizados por subcategorías definidas en la plantilla (fijas para el usuario operativo)
- [ ] Selector en cascada: subcategoría → familias/códigos vinculados a esa subcategoría → designación
- [ ] Cálculo de cantidad total: `cantidad_base × mult_tipología × mult_nivel`
- [ ] Separación clara entre materiales y mano de obra en la vista

### Presupuestos y revisiones
- [ ] Creación de presupuesto asociado a un proyecto
- [ ] Revisiones numeradas (Rev. 00, Rev. 01, ...)
- [ ] Estados: Borrador / En revisión técnica / En revisión gerencial / Aprobado / Emitido / Aceptado / Rechazado / Recotizado / Anulado
- [ ] Acción: actualizar precios en borrador (toma precios actuales del catálogo)
- [ ] Acción: cerrar presupuesto (congela precios, estado → Emitido)
- [ ] Acción: crear nueva revisión (copia estructura y toma precios actuales)
- [ ] Snapshot por ítem de revisión: precio unitario, proveedor, marca, fecha del precio, modo (auto/forzado), regla financiera aplicada

### Dashboard Oficina Técnica
- [ ] Lista de proyectos con estado y última revisión
- [ ] Acceso rápido a presupuesto activo por proyecto

### Dashboard Gerencia (básico)
- [ ] Resumen por presupuesto/revisión: total materiales, total mano de obra, % de cada uno, costo directo, precio final
- [ ] Resumen por nivel: subtotales y descripción
- [ ] Barra o indicador visual de proporción material/mano de obra
- [ ] Lista de alertas básicas: ítems sin precio, precios forzados, materiales menores sobrescritos

---

## Qué NO entra en MVP 01

- Bandeja de precios pendientes (Compras A — MVP 02)
- Consolidado de compras para obra (Compras B — MVP 03)
- Órdenes de compra
- Stock / Pañol (MVP 04)
- App móvil / PWA para técnicos (MVP 05)
- BI avanzado / rentabilidad histórica (MVP 06)
- Fotos, documentos adjuntos
- Dictado por voz
- Integración con índices CAC
- Importación masiva desde Excel
- Facturación
- Exportación a Excel/CSV (diferida a MVP 02)

---

## Criterios de aceptación del MVP 01

1. Un usuario `oficina_tecnica` puede crear un proyecto completo con niveles, tipologías e ítems, y obtener el resumen económico sin tocar Excel.
2. Un usuario `compras` puede cargar o actualizar el precio de un ítem del catálogo, incluyendo precio forzado con justificación.
3. Al cerrar una revisión, los precios quedan congelados y no cambian aunque se actualice el catálogo.
4. Al crear una nueva revisión desde una cerrada, la nueva toma los precios actuales del catálogo.
5. Gerencia puede ver el resumen económico de cualquier presupuesto y sus alertas.
6. RLS activo: un usuario de compras no puede acceder a la UI ni a los datos de oficina técnica, y viceversa, salvo los datos compartidos (catálogo).
7. Un usuario `admin` puede crear una subcategoría nueva, vincularle familias/códigos, agregarla a una plantilla, y esa subcategoría aparece disponible en el selector de cómputo sin modificar código.

---

## Definición de "hecho" para MVP 01

- Flujo completo funcional en entorno de desarrollo local con Supabase local o proyecto de staging.
- Esquema de base de datos migrado y documentado.
- RLS validado por rol.
- Al menos un proyecto de ejemplo con datos reales cargados (proyecto de prueba provisto por el cliente).

# DOMAIN_MODEL — IEC Obras & Servicios

## Mapa conceptual

```
Organización
└── Proyecto
    ├── [metadata: nombre, cliente, fecha, estado]
    └── Presupuesto
        └── Revisión (Rev. 00, Rev. 01, ...)
            ├── [snapshot de reglas financieras]
            └── Nivel (multiplicador_nivel)
                └── Tipología (multiplicador_tipología)
                    └── ÍtemTipología
                        ├── ref → ÍtemCatálogo
                        └── snapshot de precio al cerrar revisión
```

---

## Entidades del dominio

### Proyecto

Unidad de trabajo principal. Puede ser un edificio, una planta industrial, una instalación puntual, etc.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| nombre | text | |
| cliente | text | |
| descripcion | text | |
| estado | enum | activo / pausado / finalizado / cancelado |
| rubro | text | electricidad / sanitaria / etc. (agnóstico) |
| created_by | uuid | FK → auth.users |
| created_at | timestamptz | |

---

### Nivel

Primer nivel de desagregación del cómputo dentro de un proyecto. Equivale al "árbol" del Excel original.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| proyecto_id | uuid | FK → proyecto |
| nombre | text | Ej: "Planta Baja", "Edificio completo" |
| descripcion | text | Texto libre para el dashboard de gerencia |
| multiplicador | numeric | Default 1 |
| orden | integer | Para ordenar visualmente |

---

### Tipología

Segundo nivel de desagregación dentro de un nivel. Equivale a la "rama" del Excel original. Tiene su propio multiplicador (repeticiones).

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| nivel_id | uuid | FK → nivel |
| nombre | text | Ej: "Depto 1 Dormitorio", "Baño" |
| multiplicador | numeric | Ej: 4 (se repite 4 veces en ese nivel) |
| orden | integer | |

**Regla de cálculo de cantidad total de un ítem:**
```
cantidad_total = cantidad_base × mult_tipología × mult_nivel
```

No existe ninguna capa adicional debajo de tipología. La profundidad se logra creando más niveles o más tipologías.

---

### Categoria

Agrupador de primer nivel del catálogo. Define el tipo general de recurso. Configurable por administrador.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| nombre | text | Ej: "Materiales", "Mano de Obra" |
| orden | integer | Orden de aparición en la UI |
| activo | boolean | |

---

### Subcategoria

Agrupador de segundo nivel dentro de una categoría. Para el usuario de Oficina Técnica, las subcategorías activas aparecen como estructura estable de carga. Para el administrador, son totalmente configurables.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| categoria_id | uuid | FK → categoria |
| nombre | text | Ej: "Canalización", "Cables" |
| orden | integer | Orden de aparición en la UI |
| activo | boolean | |

**Permisos por rol:**

| Acción | Oficina Técnica | Admin |
|---|---|---|
| Ver subcategorías activas | ✓ | ✓ |
| Crear / editar / eliminar | ✗ | ✓ |
| Activar / desactivar | ✗ | ✓ |
| Reordenar | ✗ | ✓ |
| Vincular familias/códigos | ✗ | ✓ |

---

### SubcategoriaFamilia

Tabla de vinculación entre subcategorías y familias/códigos del catálogo. Controla qué familias aparecen disponibles en el selector cuando el usuario elige una subcategoría.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| subcategoria_id | uuid | FK → subcategoria |
| familia_codigo | text | Valor de `familia_codigo` en catálogo_items |
| activo | boolean | |

Un administrador puede agregar o quitar familias/códigos de una subcategoría sin tocar código. Al cambiar esta vinculación, el selector en cascada refleja el cambio inmediatamente.

---

### PlantillaCarga

Conjunto predefinido de subcategorías que se aplica a una tipología al crearla. Permite que un administrador defina la estructura de carga estándar para cada rubro, sin que el usuario operativo deba armar esa estructura desde cero.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| nombre | text | Ej: "Eléctrico estándar", "Gas residencial" |
| rubro | text | Referencia informativa al rubro |
| activo | boolean | |

**PlantillaSubcategoria** (detalle de la plantilla):

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| plantilla_id | uuid | FK → plantilla_carga |
| subcategoria_id | uuid | FK → subcategoria |
| orden | integer | Orden de aparición en la tipología |
| obligatoria | boolean | Si debe siempre aparecer aunque esté vacía |

Al crear una tipología, el usuario (o el sistema) puede aplicar una plantilla. Esto precarga las subcategorías activas definidas en esa plantilla. El usuario operativo no puede modificar qué subcategorías aparecen: solo carga ítems dentro de ellas.

**Plantilla inicial para rubro eléctrico** (dato de seed, no código hardcodeado):

Grupo: Materiales
- Canalización
- Cables
- Módulos
- Cajas de Paso
- Artefactos
- Tableros y Protecciones
- Protección Atmosférica / PAT

Grupo: Mano de Obra
- Mano de Obra

---

El selector funciona en cascada:
```
Subcategoría → Familias/Códigos vinculados a esa subcategoría → Designaciones de esa familia
```
Cada nivel filtra estrictamente el siguiente. Si el administrador cambia la vinculación de familias a una subcategoría, el selector refleja el cambio sin necesidad de modificar código.

---

### Catálogo de Ítems

Tabla maestra de todos los recursos disponibles: materiales, mano de obra, servicios, equipos, subcontratos.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| codigo_interno | text | Código único de referencia |
| categoria | text | FK → categorías configurables |
| subcategoria | text | FK → subcategorías configurables |
| familia_codigo | text | Agrupador para selector en cascada |
| designacion | text | Descripción completa del ítem |
| unidad | text | m, m², u, kg, gl, h, etc. |
| tipo_costo | enum | material / labor / service / equipment / subcontract |
| estado | enum | activo / inactivo / sin_precio / varios |
| notas | text | |

**Agnóstico al rubro:** ningún campo asume que el ítem es eléctrico. Las categorías y subcategorías son datos configurables.

---

### PrecioProveedor

Cada ítem del catálogo puede tener hasta 3 opciones de proveedor. El sistema selecciona automáticamente el de menor precio válido.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| item_id | uuid | FK → catalogo_items |
| proveedor | text | |
| marca | text | |
| precio_unitario | numeric | |
| descuento | numeric | % de descuento aplicado |
| precio_neto | numeric | Calculado: precio × (1 - descuento/100) |
| moneda | text | ARS / USD |
| fecha_precio | date | Para detectar precios vencidos |
| es_menor_precio | boolean | Calculado, actualizado automáticamente |
| activo | boolean | |

---

### PrecioForzado

Cuando un presupuesto exige una marca/proveedor específico (ej: pliego que exige ABB), se registra el forzado.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| item_id | uuid | FK → catalogo_items |
| precio_proveedor_id | uuid | FK → precio_proveedor forzado |
| forzado_por | uuid | FK → auth.users |
| fecha_forzado | timestamptz | |
| motivo | text | Obligatorio |
| revision_id | uuid | FK → revisión donde aplica |
| activo | boolean | |

---

### Presupuesto

Contenedor de las revisiones de un proyecto.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| proyecto_id | uuid | FK → proyecto |
| nombre | text | Ej: "Edificio Nueva Córdoba" |
| created_by | uuid | |
| created_at | timestamptz | |

---

### Revisión

Versión inmutable de un presupuesto una vez cerrada. Una revisión abierta (borrador) puede actualizarse; una cerrada es de solo lectura.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| presupuesto_id | uuid | FK → presupuesto |
| numero | integer | 0, 1, 2, ... (Rev. 00, Rev. 01, ...) |
| nombre | text | Ej: "Abril 2026 - Licitación inicial" |
| estado | enum | ver estados abajo |
| fecha_emision | date | Al pasar a Emitido |
| regla_mat_menores_global | numeric | Snapshot del % global al crear la revisión |
| beneficio_materiales | numeric | |
| beneficio_general | numeric | |
| cerrada_en | timestamptz | Cuando se congela |
| cerrada_por | uuid | |
| created_at | timestamptz | |

**Estados de revisión:**
```
Borrador → En revisión técnica → En revisión gerencial → Aprobado
→ Emitido/Enviado al cliente → Aceptado
                             → Rechazado → Recotizado (nueva revisión)
→ Anulado (desde cualquier estado)
```

**Acciones sobre una revisión:**
- `actualizar_precios(revision_id)`: solo en Borrador. Toma precios actuales del catálogo.
- `cerrar(revision_id)`: congela precios. Pasa a Emitido.
- `nueva_revision(revision_id)`: crea Rev. N+1 con precios actuales, basada en la estructura de la revisión origen.

---

### ÍtemRevisión (snapshot)

Registro de cada ítem usado en una revisión. Una vez que la revisión se cierra, este snapshot es inmutable.

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| revision_id | uuid | FK → revision |
| nivel_id | uuid | FK → nivel |
| tipologia_id | uuid | FK → tipologia |
| subcategoria | text | |
| item_catalogo_id | uuid | FK → catalogo_items |
| designacion_snapshot | text | Copia al cerrar |
| unidad | text | |
| cantidad_base | numeric | Cantidad ingresada en la tipología |
| cantidad_total | numeric | cantidad_base × mult_tip × mult_nivel |
| precio_unitario_snapshot | numeric | Precio al momento del cierre |
| proveedor_snapshot | text | |
| marca_snapshot | text | |
| fecha_precio_snapshot | date | |
| modo_precio | enum | auto / forzado |
| mat_menores_pct | numeric | % aplicado a este ítem |
| regla_financiera_snapshot | jsonb | Snapshot de beneficios aplicados |
| subtotal | numeric | cantidad_total × precio_unitario_snapshot |

---

### Reglas Financieras de Materiales Menores

| Campo | Tipo | Notas |
|---|---|---|
| id | uuid | PK |
| scope | enum | global / subcategoria |
| subcategoria | text | null si scope = global |
| porcentaje | numeric | |
| activo | boolean | |

**Regla de resolución:**
1. Si la subcategoría tiene una entrada activa con `scope = subcategoria` → usar ese porcentaje.
2. Si no → usar el porcentaje con `scope = global`.

Cambiar el global solo afecta a las subcategorías que no tienen sobrescritura local.

---

## Dashboards

### Dashboard Oficina Técnica
- Lista de proyectos con estado, fecha y última revisión
- Acceso rápido al borrador activo

### Dashboard Compras A (MVP 02)
- Bandeja de precios pendientes
- Ítems sin precio / precio cero / varios / vencidos
- Formulario de carga de precio por ítem

### Dashboard Compras B (MVP 03)
- Consolidado de materiales por obra aceptada
- Comparativo: precio cotizado vs. precio conseguido
- Ahorro total y % de mejora por ítem

### Dashboard Gerencia
Por presupuesto/revisión:
- Total materiales / Total mano de obra / % de cada uno
- Materiales menores
- Costo directo
- Beneficios aplicados
- Precio final
- Resumen por nivel (subtotal + descripción)
- Barra de proporción material/mano de obra
- Panel de alertas: ítems sin precio, forzados, sobrescritos, precios vencidos

---

## Reglas de negocio clave

1. **Inmutabilidad de revisiones cerradas.** Una revisión en estado Emitido o posterior no puede modificarse. Cualquier cambio genera una nueva revisión.

2. **Snapshot obligatorio.** Al cerrar una revisión, todos los campos de precio, proveedor, marca y reglas financieras se copian al ítem de revisión. El snapshot no depende del catálogo.

3. **Menor precio automático.** El sistema selecciona por defecto el `precio_proveedor` con menor `precio_neto` activo para cada ítem. El campo `es_menor_precio` se recalcula al modificar precios en el catálogo.

4. **Precio forzado con trazabilidad completa.** Requiere motivo obligatorio. Se registra quién, cuándo, por qué y en qué revisión.

5. **Materiales menores con herencia.** La sobrescritura local tiene prioridad. El global solo afecta a las subcategorías sin sobrescritura.

6. **Mano de obra como ítem de catálogo.** Se carga igual que un material pero con `tipo_costo = labor`. El sistema filtra por tipo para separar reportes.

7. **Selector en cascada con vinculación configurable.** El formulario de ingreso de ítems filtra: subcategoría → familias/códigos vinculados a esa subcategoría (tabla `subcategoria_familias`) → designaciones de esa familia. No se puede elegir un ítem cuya familia no esté vinculada a la subcategoría activa. La vinculación la gestiona el administrador; el usuario operativo solo selecciona dentro de lo disponible.

8. **Subcategorías fijas para el usuario operativo, configurables por administrador.** Oficina Técnica ve una estructura de carga estable definida por la plantilla aplicada a la tipología. No puede crear, borrar ni reordenar subcategorías desde la pantalla de cómputo. Solo el rol `admin` puede modificar categorías, subcategorías, plantillas y vinculaciones de familias.

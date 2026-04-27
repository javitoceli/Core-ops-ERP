# IMPLEMENTATION_ROADMAP — IEC Obras & Servicios

## Visión general

```
MVP 01 → MVP 02 → MVP 03 → MVP 04 → MVP 05 → MVP 06
  OT        Compras A   Compras B   Pañol     PWA       BI
```

Cada MVP es incremental y desplegable de forma independiente. Un MVP anterior no bloquea el inicio del siguiente, pero se priorizan en orden.

---

## MVP 01 — Oficina Técnica + Catálogo Base

**Objetivo:** Reemplazar el Excel de cómputo y presupuesto en el flujo diario.

**Entregables:**

### Fase 1.1 — Infraestructura (Semana 1-2)
- [ ] Repositorio Next.js + App Router configurado
- [ ] Supabase project creado (local + staging)
- [ ] Esquema base de datos v1 con migraciones
- [ ] RLS y roles configurados
- [ ] Layout base con autenticación funcional
- [ ] Navegación por área protegida por rol

### Fase 1.2 — Catálogo (Semana 2-3)
- [ ] Tablas: `catalogo_items`, `precios_proveedores`, `categorias`, `subcategorias`
- [ ] CRUD de ítems con hasta 3 precios/proveedores
- [ ] Lógica de menor precio automático
- [ ] UI de catálogo para Compras (tabla filtrable + formulario)
- [ ] Precio forzado con registro de auditoría

### Fase 1.3 — Estructura de cómputo (Semana 3-4)
- [ ] Tablas: `proyectos`, `niveles`, `tipologias`, `items_tipologia`
- [ ] CRUD de proyectos, niveles, tipologías
- [ ] Formulario de ingreso de ítems con selector en cascada
- [ ] Cálculo en tiempo real: `cantidad_base × mult_tip × mult_nivel`
- [ ] Vista de cómputo por tipología con subtotales

### Fase 1.4 — Presupuestos y revisiones (Semana 4-5)
- [ ] Tablas: `presupuestos`, `revisiones`, `items_revision`
- [ ] Flujo de estados de revisión
- [ ] Acción: actualizar precios (solo Borrador)
- [ ] Acción: cerrar revisión + generación de snapshot
- [ ] Acción: crear nueva revisión
- [ ] Reglas de materiales menores (global + sobrescritura local)

### Fase 1.5 — Dashboards MVP 01 (Semana 5-6)
- [ ] Dashboard Oficina Técnica
- [ ] Dashboard Gerencia básico (totales, alertas, resumen por nivel)
- [ ] Barra de proporción material/mano de obra

**Criterio de salida:** Ver MVP_01_SCOPE.md, sección "Criterios de aceptación".

---

## MVP 02 — Compras A: Precios para cotizar

**Objetivo:** Dar a Compras una bandeja de trabajo interna que reemplaze el flujo Excel de extracción/colocación de precios.

**Entregables:**
- [ ] Bandeja de precios pendientes
- [ ] Detección automática: ítems sin precio, precio cero, ítems "varios", precio vencido (configurable: días de validez)
- [ ] Formulario de carga de precio: proveedor, marca, descuento, fecha, observación
- [ ] Exportación a Excel/CSV como respaldo
- [ ] Notificación a Oficina Técnica cuando Compras actualiza precios de un presupuesto en borrador
- [ ] Dashboard Compras A: carga de trabajo, ítems pendientes por presupuesto

---

## MVP 03 — Compras B: Compras para obra

**Objetivo:** Gestionar las compras reales de materiales cuando una obra fue aceptada, con comparativo de precios cotizados vs. conseguidos.

**Entregables:**
- [ ] Consolidado de materiales por revisión aceptada (excluye mano de obra)
- [ ] Agrupación: subcategoría → código → designación → cantidad total → proveedor sugerido → precio cotizado
- [ ] Formulario de compra real: proveedor final, marca final, precio conseguido, observación
- [ ] Tabla comparativa: precio cotizado / precio conseguido / diferencia / % mejora / ahorro total
- [ ] Alerta de desvío negativo (precio conseguido > precio cotizado)
- [ ] Resumen de ahorro total por obra
- [ ] Dashboard Compras B por obra activa

**Fórmulas:**
```
ahorro = (precio_cotizado - precio_comprado) × cantidad_comprada
pct_mejora = (precio_cotizado - precio_comprado) / precio_cotizado × 100
```

---

## MVP 04 — Pañol / Stock

**Objetivo:** Controlar ingreso y egreso de materiales en obra.

**Entregables (a detallar en su momento):**
- Registro de ingresos al pañol (contra órdenes de compra de MVP 03)
- Registro de egresos por tipología/nivel de obra
- Stock actual por ítem
- Alertas de stock bajo
- Dashboard Pañol

**Dependencias:** Requiere MVP 03 (consolidado de compras como referencia de materiales esperados).

---

## MVP 05 — Técnicos de Obra / PWA

**Objetivo:** Proveer a los técnicos en campo una app mobile-first para relevamientos y reporte de avance.

**Entregables (a detallar en su momento):**
- Next.js PWA con instalación en dispositivo móvil
- Consulta de cómputo por tipología (solo lectura)
- Reporte de avance por ítem o tipología
- Solicitud de materiales al pañol
- Fotos adjuntas a ítems o tipologías
- Funcionamiento offline con sincronización posterior

**Dependencias:** Requiere MVP 04 (pañol) para solicitudes de materiales.

---

## MVP 06 — BI Gerencial

**Objetivo:** Dashboards avanzados de rentabilidad, desvíos y comparativos entre proyectos.

**Entregables (a detallar en su momento):**
- Rentabilidad estimada por proyecto (presupuestado vs. ejecutado)
- Comparativo de ahorro en compras entre proyectos
- Evolución de precios por ítem/familia a lo largo del tiempo
- Carga de trabajo por área y por período
- Integración con índices CAC para ajuste de presupuestos
- Importación masiva desde Excel (migración de datos históricos)

---

## Módulos fuera del roadmap actual

Los siguientes módulos han sido identificados pero **no tienen fecha ni MVP asignado** todavía:

- Facturación
- Gestión de clientes / CRM
- Dictado por voz en campo
- Integración con sistemas contables externos

Cuando se decida incorporar alguno, se agrega al roadmap y se registra en CHANGELOG_DECISIONS.md.

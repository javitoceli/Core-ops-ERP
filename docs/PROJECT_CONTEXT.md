# PROJECT_CONTEXT — IEC Obras & Servicios ERP

## Resumen ejecutivo

**IEC Obras & Servicios** es un ERP modular interno para una empresa de instalaciones eléctricas con sede en Córdoba, Argentina. El sistema reemplaza y mejora un flujo de trabajo avanzado basado en Excel que cubre cómputo métrico, presupuestos, gestión de precios y compras.

El objetivo no es construir una app genérica de presupuestos. El objetivo es digitalizar y potenciar una lógica de negocio ya probada en la oficina técnica, preservando sus conceptos, terminología y flujos, y eliminando sus limitaciones actuales (consistencia de datos, trazabilidad, multiusuario, auditoría).

---

## Problema

| Limitación actual (Excel) | Impacto |
|---|---|
| Archivo único, no multiusuario | Compras y Oficina Técnica no pueden trabajar simultáneamente |
| Sin historial de precios ni auditoría | No hay trazabilidad de quién cambió qué precio |
| Presupuestos se pisan entre sí | Riesgo de pérdida de revisiones anteriores |
| Sin alertas automáticas | Ítems sin precio o con precio vencido pasan desapercibidos |
| Exportaciones manuales | Compras recibe un Excel desconectado del presupuesto real |
| Sin control de acceso por rol | Cualquier usuario puede modificar cualquier dato |

---

## Objetivo

Construir un sistema modular que:

1. Replique la lógica jerárquica de cómputo del Excel (proyecto → nivel → tipología → ítems).
2. Gestione un catálogo de materiales/mano de obra con precios multi-proveedor y selección automática del menor precio.
3. Soporte revisiones de presupuesto con snapshot de precios inmutables.
4. Provea dashboards diferenciados por área (Oficina Técnica, Compras A, Compras B, Gerencia).
5. Sea la base sobre la cual crecer hacia Pañol, Técnicos de obra y BI gerencial.

---

## Stack

| Capa | Tecnología |
|---|---|
| Frontend | Next.js (App Router) |
| UI | Tailwind CSS + Shadcn UI |
| Backend / DB | Supabase + PostgreSQL |
| Auth | Supabase Auth |
| Seguridad | Row Level Security (RLS) + roles |
| PWA (futuro) | Next.js PWA para técnicos en obra |

---

## Principio de diseño

> **"Interfaz simple que resuelve problemas complejos."**

Cada área ve solo lo que necesita. La complejidad del modelo de dominio no debe filtrarse a la UI.

---

## Áreas del sistema

| Área | Estado | Descripción |
|---|---|---|
| Oficina Técnica | MVP 01 | Cómputo, presupuestos, revisiones |
| Compras A | MVP 02 | Búsqueda y carga de precios para cotizar |
| Compras B | MVP 03 | Compras reales cuando la obra fue aceptada |
| Gerencia | MVP 01 (básico) | Dashboard de resúmenes y estados |
| Pañol | MVP 04 | Stock y movimientos de materiales |
| Técnicos de obra | MVP 05 | PWA mobile para relevamientos y avance |
| BI Gerencial | MVP 06 | Dashboards avanzados, rentabilidad, desvíos |

---

## Rubro actual vs. arquitectura futura

El sistema opera hoy en instalaciones eléctricas. Sin embargo, el catálogo, las subcategorías y la estructura jerárquica deben ser **agnósticos al rubro**. Las categorías eléctricas son datos configurables, no lógica hardcodeada. Esto permite que el sistema sea reusable para otros rubros (sanitaria, climatización, obra civil) sin cambios en el código.

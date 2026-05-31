# Spec — Feature "Solicitudes" (workflow OT⇄Compras)

> **Estado:** aprobado para implementar (2026-05-30). Documento de diseño de la
> feature; el detalle de implementación vive en el git log y en `CURRENT_STATE.md`.

## 1. Objetivo

Sacar del dashboard de Análisis de Revisión los ítems ya enviados a pedir precio
(hoy quedan grises y ensucian la vista con 40-70 ítems) y agruparlos en "globos"
dentro de una pestaña **Solicitudes**, con fecha/hora de envío y estado de
workflow sincronizado con Compras. El globo realizado no se disuelve: queda como
registro histórico atenuado (línea de tiempo, para reclamar demoras). El
dashboard de Análisis queda solo con lo **no enviado**.

## 2. Hallazgo clave: el modelo de datos ya existe (cero-migración)

- `price_review_requests` = el "globo": `created_at` (fecha/hora de envío),
  `status` (`open`/`in_progress`/`resolved`/`cancelled`), `note`, `target_date`,
  `resolved_at`. Una solicitud = un click de "Solicitar" = un globo.
- `price_request_items` = los ítems del globo: `designation_snapshot`,
  `estimated_impact_ars`, `current_source`, `status`, `resolved_at`,
  `budget_item_id` (FK `on delete set null`), `recipe_id_snapshot` (mig 047),
  `superseded_at`/`cancelled_at`.
- El estado vive por globo (request.status) y por ítem (item.status).
- El rollup de cabecera (`rollupPriceRequest`, Compras A) ya deriva el estado
  desde los ítems → mapea 1:1 con "pendiente / en proceso / realizado".
- "Ya no está en la cotización": al borrar un `budget_item`, su
  `price_request_item.budget_item_id` pasa a `null` (on delete set null) y la
  fila sobrevive con su `designation_snapshot`. Detección = `budget_item_id IS NULL`.

**Sin migración nueva.** No se toca schema, triggers, RLS, máquina de estados,
snapshots ni lógica de precios (Master Plan §8/§11).

## 3. Decisiones confirmadas

1. **Ubicación:** tabs dentro del panel de Análisis — `[ Análisis ] [ Solicitudes (n) ]`.
2. **Alcance OT:** monitoreo **+ cancelar** (globo entero e ítem individual).
3. **Vocabulario unificado:** **Pendiente / En proceso / Realizado / Cancelada**
   en toda la app; Compras adopta las etiquetas canónicas desde la lib compartida.
4. **"En proceso"** = derivado de resolución parcial (lógica de rollup actual,
   sin tocar la máquina de estados).
5. **(A)** KPIs A (cobertura) y B (confiabilidad) siguen contando toda la
   revisión; solo se achica la lista accionable.
6. **(B)** Filas parcialmente enviadas: quedan en el operativo con los miembros
   enviables + indicador "N en solicitud".

## 4. Modelo de datos

Sin migración. Único cambio server (read-only, aditivo): el loader OT
(`revisiones/[revisionId]/page.tsx`) expande el SELECT de `price_review_requests`
(+`created_at, note, target_date, resolved_at, requested_by`) y de
`price_request_items` (+`designation_snapshot, category_name_snapshot,
estimated_impact_ars, current_source, current_price_ars, resolved_at,
superseded_at, cancelled_at`). Query acotada a una revisión → sin `fetchAllRows`.

## 5. Cambios de UI

### 5.1 Dashboard de Análisis
- La lista operativa excluye las filas enviadas (`all_open`). KPIs A/B intactos.
  El filtro "sin precio" no cambia de significado.
- Filas parcialmente enviadas: quedan con los enviables + indicador "N en solicitud".

### 5.2 Pestaña "Solicitudes" (nueva, dentro del panel)
- Un globo por solicitud: fecha/hora, `target_date`, días transcurridos, estado,
  nota, ítems con su estado.
- Activas (Pendiente/En proceso) arriba; Realizadas atenuadas abajo (histórico);
  Canceladas bajo filtro.
- Compuestos: ítems-componente agrupados bajo su compuesto (vía `recipe_id_snapshot`
  + `free_description` del budget_item vivo).
- Ítem con `budget_item_id IS NULL` → atenuado + cartel "ya no está en la cotización".
- Cancelar globo / ítem (decisión 2).

### 5.3 Compras A
- Adopta las etiquetas canónicas desde `lib/priceRequests.ts`. Sin cambios funcionales.

## 6. Estados de workflow (sin máquina nueva)

| `request.status` | Etiqueta | Significado |
|---|---|---|
| `open` | Pendiente | Enviado, Compras aún no cargó precio |
| `in_progress` | En proceso | Algunos ítems resueltos, quedan abiertos |
| `resolved` | Realizado | Todos los vivos resueltos → histórico atenuado |
| `cancelled` | Cancelada | Bajo filtro |

## 7. Optimistic UI (Master Plan §6)

Al "Solicitar", sin bloquear el panel: los miembros enviados salen del operativo
al instante y aparece un globo optimista (Pendiente, fecha = ahora). Al cancelar,
el ítem vuelve al dashboard. El server reconcilia vía `router.refresh()` puntual
(no polling) + resync de props (patrón espejo `useEffect([prop])`). Si falla, se
revierte y se avisa inline.

## 8. Lógica compartida (Master Plan §5/§7)

`lib/priceRequests.ts` (fuente única): etiquetas/tonos de estado de solicitud +
`requestStatusLabel`. Consumido por Compras A y OT. Las etiquetas de madurez de
precio siguen saliendo de `lib/priceMaturity.ts` (regla de 3 estados intacta).

## 9. Plan por tandas

1. **Lógica compartida + loader** — `lib/priceRequests.ts`, Compras migra labels,
   loader OT expandido.
2. **Dashboard limpio** — excluir `all_open`, indicador parciales, salida optimista.
3. **Tab Solicitudes** — globos, línea de tiempo, "ya no está en la cotización".
4. **Cancelar desde OT** — wrappers que reusan las actions de Compras.

## 10. Tests por tanda
Criterio por tanda (Master Plan §10), robustos, E2E contra build precompilado
(§16), auto-limpieza por marcador (§17). Sin gate "sin test no se mergea".

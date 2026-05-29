# Recorte de `composiciones-escenarios-complejos.spec.ts`

> Rama `refactor/e2e-modernizada`. Objetivo: pocas pruebas efectivas, sin
> redundancia, **sin perder cobertura real**. Criterio: se elimina un test SOLO
> si su escenario ya está cubierto por un spec enfocado; ante la duda se conserva
> (marcado "dudoso"). De **26 tests → 18** (8 eliminados).

## Cómo se clasificó
Cada test se cruzó contra los specs enfocados:
`compuestos.spec.ts`, `compuestos-en-revision.spec.ts`,
`composiciones-flujo-completo.spec.ts`, `avisos-compuestos-solicitudes.spec.ts`.

Clave: el valor propio de este archivo es **anidamiento real (2-3 niveles),
manual_ot cruzado, supersede transitivo y edge-cases**. Los escenarios de
1 nivel que ya prueba un spec enfocado son los redundantes.

## ELIMINADOS (8) — redundantes

| Test | Por qué se eliminó (ya cubierto por) |
|---|---|
| G1 — envío anidado nivel 2 expande simples como request_items | `compuestos-en-revision.spec.ts:289` (envío anidado crea request_items de hojas, recursivo). Mismo escenario. |
| G1 — cargar hoja profunda cascadea al raíz (mig 041), nivel 2 | `compuestos-en-revision.spec.ts:378` (anidado: cargar hoja profunda actualiza el budget_item raíz). Mismo escenario y misma migración. |
| G2 — cambiar MARCA fijada → viejo superseded + nuevo | `compuestos-en-revision.spec.ts:443` + `composiciones-flujo-completo.spec.ts:260` (edición de componente con marca fijada → supersede). Cubierto x2. |
| G3 — componente ya oficial: "Ya oficial" + Re-cotizar (UI) | `compuestos-en-revision.spec.ts:411` (componente ya oficial readonly + botón Re-cotizar). Misma aserción de UI. |
| G3 — componente sin precio → resuelve al cargar oficial | `compuestos-en-revision.spec.ts:326` + `composiciones-flujo-completo.spec.ts:223` (cargar oficial resuelve el request_item). |
| G5 — panel anidado todo oficial: fuera por defecto / filtro | `compuestos-en-revision.spec.ts:220` (panel: oficial excluido por defecto, visible en filtro). El anidamiento no cambia la lógica del filtro. |
| G5 — panel anidado sin precio + tooltip | `compuestos-en-revision.spec.ts:244` (tag "Sin precio", no "Manual OT") + `:267` (tooltip de componentes). |
| G5 — selección + envío anidado: Compras ve el árbol | `compuestos-en-revision.spec.ts:289` (envío anidado) + el árbol en Compras ya lo cubre el test de nivel 3 que se conserva (G1 nivel 3). |

## CONSERVADOS (18)

### Únicos (16) — ningún otro spec los cubre
| Test | Por qué es único |
|---|---|
| G1 — carga en orden INVERSO (nivel 2→1) cierra al final | Prueba estado intermedio consistente (hoja profunda resuelta + otra abierta). Nadie más prueba orden de carga. |
| G1 — anidado nivel 3: cascada por 3 niveles + árbol en Compras | Profundidad 3 (los enfocados llegan a 2). Único que valida cascada de 3 niveles y render del árbol. |
| G2 — AGREGAR componente con solicitud abierta | Add → nuevo request_item, viejos vigentes. Nadie prueba "agregar". |
| G2 — QUITAR componente con solicitud abierta | Remove → request_item cancelado. Nadie prueba "quitar". |
| G2 — Compras carga uno y OT edita otro: precio conservado | Interacción: el resuelto se conserva al editar otro componente. |
| G3 — Re-cotizar (acción real) carga un precio nuevo | Envía el form de re-cotización (agrega 2º oficial). `:411` solo verifica que el botón existe, no la acción. |
| G3 — componente PROYECTADO al envío llega pendiente | Estado "proyectado" del componente (los enfocados usan sin_precio/oficial). |
| G4 — manual_ot del técnico y compuesto coexisten sin contaminarse | Aislamiento manual_ot. Ningún spec enfocado toca manual_ot. |
| G4 — Compras carga oficial sobre componente manual_ot | Prioridad de source: oficial gana sobre manual_ot. |
| G4 — budget_item manual NO altera el precio del compuesto | El compuesto lee supplier_prices, no budget_items. |
| G4 — compuesto con componente solo manual_ot: panel muestra "Manual OT" | Invariante inverso a `:244` (acá SÍ Manual OT como fallback). |
| G4 — compuesto manual_ot enviado: cargar oficial resuelve y pasa a oficial | Transición manual_ot → oficial vía Compras. |
| G5 — anidado: hoja proyectada + hoja oficial → raíz PROYECTADO (peor estado) | Derivación de "peor estado" con estados mixtos anidados. |
| G6 — cambio de precio post-snapshot: snapshot fijo + budget_item congelado | Aislamiento del enviado tras snapshot (cambio de precio no lo mueve). |
| G7 — editar receta INTERNA propaga supersede al raíz (nivel 2) | Supersede transitivo (un compuesto es uno solo viva donde viva). |
| G7 — editar receta del MEDIO propaga supersede al raíz (nivel 3) | Supersede transitivo a 2 niveles de profundidad. |

### Dudosos (2) — conservados por las dudas
| Test | Duda |
|---|---|
| G6 — anidado enviado a cliente: snapshot congela JSON + total | El snapshot-al-enviar lo cubre `composiciones-flujo-completo.spec.ts:337`, pero acá se aserta el contenido del snapshot (components_json + total) para una composición ANIDADA. Conservado: verifica la estructura congelada anidada. |
| G6 — recotizar anidado: vuelve a borrador, conserva snapshot, reactiva cascada | Recotizar+conservar lo cubre `:430`, pero acá se agrega "reactiva la cascada" (cargar oficial en borrador vuelve a actualizar el budget_item). Conservado por esa aserción extra. |

## Recuperar alguno
Todo está en git (rama `refactor/e2e-modernizada`); los 8 eliminados se pueden
recuperar del historial si mañana se considera que alguno cubría algo real.

## Resultado de la corrida del archivo recortado
Corrida de SOLO `composiciones-escenarios-complejos.spec.ts` (18 tests) en server
fresco: **16 passed, 2 failed (7.3 min), sin `ERR_CONNECTION_REFUSED` ni worker
crashes** (vs los crashes de la suite completa por OOM). El recorte logró que el
archivo corra entero sin tumbar el server.

### Los 2 fallos NO son del recorte ni de la app — son fragilidad de helper
- `:153` Grupo 1 — anidado nivel 3 (cascada + árbol en Compras)
- `:284` Grupo 3 — re-cotizar componente ya oficial (desde el árbol en Compras)

Ambos fallan en `helpers/composites.ts:358` (`openComprasRevisionRequests`)
esperando `composite-tree-card`: la tarjeta de solicitud **expande** pero no
aparece el árbol del compuesto. **Misma causa raíz que `compuestos-en-revision`
:326 y :411** (ver `DIAGNOSTICO-e2e.md`, sección D).

**Diagnóstico (confiado): test frágil, NO bug de app.**
- El helper usa `getByTestId('request-card-toggle').first()` y
  `composite-tree-card.first()`: asume que la solicitud del test es la **primera**
  de la lista.
- Estado real de la DB al momento de la corrida: **7 solicitudes abiertas**
  (4 de composición + 3 de revisión) **+ 133 `catalog_items` `[E2E*]` huérfanos**.
  Esos huérfanos son artefactos de las corridas que se cayeron por OOM (su
  `finally { cleanup }` no llegó a ejecutarse). Con otras solicitudes en la lista,
  `.first()` expande la tarjeta equivocada (una sin árbol) → el árbol nunca aparece.
- **Prueba del mecanismo:** en la corrida COMPLETA (server fresco, pocos
  huérfanos), estos 2 tests **pasaron**. Recién fallan ahora, con datos
  acumulados. No cambió la app: cambió la cantidad de solicitudes en la lista.

### Recomendaciones (para vos, mañana)
1. **Smoke manual de 30s** para cerrar el caso: Compras A → Solicitudes →
   expandir una solicitud de revisión con un compuesto → ¿se ve el árbol? Si sí,
   queda confirmado que es fragilidad de test (no bug).
2. **Arreglar el helper** `openComprasRevisionRequests` (en `helpers/composites.ts`
   y su gemelo inline en `compuestos-en-revision.spec.ts`) para que apunte a la
   solicitud ESPECÍFICA del test (por proyecto/designación), no a `.first()`.
   No lo toqué: esta tarea era "solo recortar este archivo".
3. **Limpiar los huérfanos `[E2E*]`** (133 catalog_items + solicitudes asociadas)
   que dejaron las corridas caídas. Son artefactos de test; ensucian Catálogo y
   el buscador de Compras A. No los borré (mutación de datos fuera del alcance de
   esta tarea); puedo hacerlo si me lo confirmás.

**Neto del recorte:** los 18 que quedaron son sólidos; 16 verdes y 2 con una
fragilidad de helper PREEXISTENTE (no introducida por el recorte) y bien
acotada.

# Diagnóstico E2E — rama `refactor/e2e-modernizada`

> Generado al cerrar la tarea de modernización de la suite E2E.
> **Esta corrida confirma que los TESTS encuentran sus elementos; NO es el
> veredicto de la app** (eso es el smoke manual). Para cada fallo va mi lectura:
> ambiental / test frágil / posible bug. No se parcheó la app.

## Estado de la rama
Integración de las tres tandas sin tocar `main` (Opción 2):
`main` → merge A → merge B → merge C. Dos conflictos triviales de imports
(`PurchasesClient.tsx`, `compras-b/actions.ts`) resueltos conservando ambos
lados, sin cambios de comportamiento. `tsc` + `lint` limpios sobre el estado
integrado. La app que corren los tests = post A+B+C.

## Cómo se corrió
La suite corre contra build precompilado (`npm run build && npm run start`,
`workers:1`). Se hicieron 3 corridas:

1. **Suite completa** (`npm run test:e2e`) — 16.4 min.
2. **Re-corrida aislada** de los specs "víctima" (`smoke + compuestos +
   compuestos-en-revision`) en server fresco — para separar fallos reales de
   fallos por server caído.
3. **Re-corrida** de `compuestos-en-revision` tras arreglar un test stale —
   para confirmar el fix y aislar los fallos genuinos.

## Resultado consolidado por archivo

| Archivo | Veredicto | Detalle |
|---|---|---|
| `smoke.spec.ts` (3+navegación) | ✅ Sano | Falló en la corrida completa por server caído; **pasa entero en aislado**. |
| `catalogo.spec.ts` (nuevo) | ✅ Pasa | Corrió antes del crash en la completa. |
| `compras-a.spec.ts` (nuevo) | ✅ Pasa | Idem. |
| `compras-b.spec.ts` (nuevo) | ✅ Pasa | Idem (abrir caso + alta de opción optimista). |
| `gerencia.spec.ts` (nuevo) | ✅ Pasa | Idem (dashboard + devolver optimista). |
| `avisos-compuestos-solicitudes.spec.ts` | ✅ Pasa | — |
| `composiciones-flujo-completo.spec.ts` (4) | ✅ Pasa | — |
| `compuestos.spec.ts` (6) | ✅ Sano | Víctima del crash en la completa; **pasa entero en aislado**. |
| `composiciones-escenarios-complejos.spec.ts` (26) | ⚠️ 1 fix | Solo Grupo 5 (@620) fallaba por test stale (ver abajo); **arreglado**. El resto pasó. |
| `compuestos-en-revision.spec.ts` (9) | ⚠️ 2 reales | @220 arreglado; @326 y @411 fallan genuinamente (ver abajo). |

**Totales** — Corrida completa: 36 ✅ / 4 ⏭️ / 22 ❌ (la gran mayoría por server
caído). Tras aislar y arreglar: la única falla real persistente son **2 tests**
(@326, @411 de `compuestos-en-revision`).

## Diagnóstico por fallo

### A) Server caído por OOM (AMBIENTAL — ni test ni app)
En la corrida completa, ~19 tests fallaron con `net::ERR_CONNECTION_REFUSED` y
2-3 con `TimeoutError`/`worker process exited (0xC0000409)`. Patrón clásico de
**agotamiento de heap del `next start`**: la suite (más grande ahora) supera al
único server con 4 GB. El propio `playwright.config.ts` ya documenta este riesgo.
Prueba: **todos esos tests pasan al re-correrse en un server fresco con menos
carga.** No es fragilidad ni bug de la app.
→ **Acción recomendada abajo (capar tamaño / shardear).**

### B) Test stale por Tanda B (ARREGLADO — solo test)
- `compuestos-en-revision.spec.ts:236` y `composiciones-escenarios-complejos.spec.ts:633`
  clickeaban el filtro de madurez `/^Oficial \(/`. Tanda B unificó el catálogo
  de etiquetas: el chip "oficial" se rotula **"Actualizado (N)"** (`MATURITY_LABEL.oficial`),
  no "Oficial". Eran tests desactualizados.
  → **Arreglado** a `/^Actualizado \(/`. @220 reconfirmado en verde; @633 es el
  mismo cambio de una línea.

### C) Crash de worker en test pesado (AMBIENTAL)
- `compuestos-en-revision.spec.ts:378` (anidado, cascada recursiva profunda):
  `worker process exited (0xC0000409)`. Es OOM del worker en un test pesado.
  **Pasa aislado.** No es bug.

### D) FALLO GENUINO Y REPRODUCIBLE — a verificar en el smoke manual
- `compuestos-en-revision.spec.ts:326` ("Compras carga precio inline y cierra")
- `compuestos-en-revision.spec.ts:411` ("componente ya oficial readonly + Re-cotizar")

  Ambos fallan reproduciblemente (server sano, sin conn-refused) en el helper
  `openComprasRevisionRequests`: la tarjeta de solicitud **expande** pero nunca
  aparece `composite-tree-card` (el árbol del compuesto en la tab Solicitudes de
  Compras A).

  **Mi lectura (probable: test frágil; menos probable: bug):** el helper usa
  `getByTestId('request-card-toggle').first()` y `getByTestId('composite-tree-card').first()`
  — asume que la solicitud del test es la **primera** de la lista. Con otras
  solicitudes preexistentes en la org, `.first()` puede expandir la tarjeta
  equivocada (una sin árbol de compuesto) → el árbol nunca aparece. El testid
  `composite-tree-card` **existe** en el código (no es rename) y son los únicos 2
  tests que ejercen ese path, así que no hay otro test que lo contradiga.

  **Para disambiguar en el smoke manual:** en Compras A → Solicitudes, expandir
  una solicitud de revisión que incluya un compuesto y confirmar que se ve el
  árbol del compuesto.
  - Si se ve → es fragilidad del helper (arreglo: que apunte a la solicitud
    específica del test, no `.first()`). NO es bug.
  - Si NO se ve → es regresión real del render del árbol en Solicitudes. Ahí sí
    anotarlo como bug.

  No se tocó la app ni se "forzó" el test a pasar.

## Hallazgo transversal — la suite completa no entra en un solo `next start`
La causa raíz de la mayoría de los rojos de la corrida completa es operativa: la
suite quedó demasiado pesada para un único server con 4 GB. La de
`composiciones-escenarios-complejos` (26 tests, 894 líneas, cascadas recursivas)
es la que más memoria consume y, además, es la más **redundante** (re-cubre a
escala lo que los specs enfocados ya cubren).

**Recomendaciones (a decidir por vos):**
1. **Recortar/retirar `composiciones-escenarios-complejos.spec.ts`** a unos pocos
   escenarios representativos (o eliminarlo). Es el camino que mejor cumple
   "pocas pruebas efectivas, que no tarden al pedo". No lo borré por ser trabajo
   tuyo y no destructivo sin tu OK.
2. **Alternativa sin recortar:** correr por shards o por archivo
   (`playwright test --shard=1/3`, etc.) o subir el heap del server en
   `playwright.config.ts` (`--max-old-space-size=8192`). Mantiene cobertura a
   costa de tiempo.

## Qué quedó agregado/arreglado en esta rama
- **Cobertura nueva** (el hueco): `compras-b.spec.ts` y `gerencia.spec.ts`
  (antes sin tests) + `catalogo.spec.ts` y `compras-a.spec.ts`. Selectores
  estables, skips elegantes sin credenciales/datos. Fixtures nuevos en
  `helpers/db.ts` con cleanup no destructivo.
- **Modernización**: filtro `/^Oficial \(/ → /^Actualizado \(/` en 2 specs
  (Tanda B).
- **Verificado**: el resto de las aserciones de etiqueta de los specs de
  compuestos apuntan al panel de Análisis de OT, que Tanda B preservó
  ("Sin precio" / "Manual OT" / "Proyectado") → no requieren cambios.

## Pendiente para vos (mañana, tras el smoke manual)
1. Disambiguar @326/@411 (sección D) con el chequeo manual de arriba.
2. Decidir el recorte del scale-suite (sección transversal).
3. Mergear o no las tandas a `main` según el smoke (esta rama es solo para
   validar; `main` quedó intacta).

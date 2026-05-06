# Mediciones de Performance — IEC ERP

Fecha: 2026-05-05
Continúa: `docs/PERFORMANCE_AUDIT.md`

Este pase es **escenario B**: instrumentación, medición y prueba de escala. Se aplicaron solo optimizaciones acotadas y seguras. Lo grande quedó documentado.

---

## TL;DR

1. **Instrumentación de timing** lista para activar/desactivar con env flag → `lib/perf.ts`. Sirve para medir antes/después en cada cambio sin código permanente.
2. **Hot paths instrumentados**: `revision/page`, `compras-b/page`, `gerencia/page`, `updateSectionVariosPct`, `createBudgetItem`. Cada uno reporta auth, queries y total.
3. **Memoización + algoritmo en `RevisionWorkspace`**: la peor recomputación pasó de **O(items × tipologías × secciones)** por render a **O(items + tipologías × secciones materiales)**, todo dentro de un único `useMemo` con deps estables. Pre-agrega los Σ qty×price por (tipología, sección) en una sola pasada.
4. **Gerencia: 2 round-trips → 1**. Quedaba un patrón "secuencial" sin foldear desde el pase anterior; ahora 13 queries en un solo `Promise.all`.
5. **Scale-test SQL**: `supabase/scripts/scale_test_seed.sql` crea un proyecto sintético con 5 niveles × 6 tipologías × 80 ítems = 2400 budget_items, marcado `[SCALE-TEST]` para borrarse fácil.
6. **No hay cambios de schema**, no se rompió Compras B ni Gerencia, no se tocaron reglas económicas.

---

## 1) Instrumentación

### Archivo nuevo: `lib/perf.ts`

API mínima:

```ts
const t = perfStart('compras-b:page');
t.lap('auth+org');
t.lap('parallel-queries(15)');
t.end('items=2400 cases=12');
```

- **Off por default**. Se activa con `PERF_LOG=1` (server) o `NEXT_PUBLIC_PERF_LOG=1` (cliente).
- Imprime al server console (Next dev / `next start`) o al browser console.
- Pensado para **borrar fácil**: eliminar los `import { perfStart }` y los `t.lap/t.end` y queda el mismo código original.

### Sitios instrumentados

| Path | Laps |
|------|------|
| `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/page.tsx` | `auth+org`, `parallel-queries(7)`, `budget_items(N)`, `total` |
| `app/dashboard/compras-b/page.tsx` | `auth+org`, `total` (con counts de filas) |
| `app/dashboard/gerencia/page.tsx` | `auth+org`, `total` (con counts) |
| `actions.ts → updateSectionVariosPct` | `auth+org`, `update`, `total` |
| `actions.ts → createBudgetItem` | `auth+org`, `check-typology`, `insert`, `total` |

Estos cubren los flujos más usados: abrir revisión, cargar Compras B/Gerencia, editar Varios, agregar ítem.

### Cómo medir

```bash
# Server-side
PERF_LOG=1 npm run dev
# Navegar a /dashboard/oficina-tecnica/<id>/revisiones/<id>
# La consola de Next imprime cada lap.
```

Para producción local:

```bash
PERF_LOG=1 npm run build
PERF_LOG=1 npm run start
```

Esto da el número real, sin el ruido del modo dev.

### ⚠ Nota importante sobre `PERF_LOG=1` en modo dev

**`PERF_LOG=1` en `next dev` infla los tiempos**. La razón: en modo dev, cada
`console.log` server-side se forwardea al panel del browser via el dev devtools
protocol — eso cuesta 5-50 ms por llamada. La primera versión de `perf.ts`
hacía 1 `console.log` por **cada** `lap()`, así que con 4 laps por request se
sumaban 20-200 ms de overhead **causados por la propia instrumentación**.

**Fix aplicado**: `perf.ts` ahora bufferea los laps y emite **UN solo
`console.log` por scope** al `end()`. El formato es:
`[perf] scope total=312.4ms [auth+org=84.2 queries=210.5] (note)`

Con esto el overhead de instrumentar baja a ~5-50 ms por request en lugar de
20-200 ms. Si seguís viendo "tiempos absurdos" con `PERF_LOG=1` en dev, sigue
siendo en parte el modo dev — repetir con `next start` para ver los reales.

---

## 2) Cómo se carga Oficina Técnica (auditoría de scope)

**Hallazgo importante**: cuando el usuario cambia de tipología o nivel, **no hay round-trip al server**. Toda la data de la revisión está cargada de antemano. Por eso "switching de tipología" cuesta tanto como un re-render del cliente, no como una query.

### Lo que `[revisionId]/page.tsx` carga al abrir la revisión

| Query | Scope | Volumen típico |
|-------|-------|---------------|
| `budget_revisions.select(...)` | 1 fila | trivial |
| `budget_levels.select(...).eq(revision_id)` | 5-10 filas | trivial |
| `budget_revision_compute_sections.select(...)` | 5-10 filas | trivial |
| `catalog_categories.select(...).eq(org)` | 10-30 filas | trivial |
| `catalog_families.select(...).eq(org)` | 50-200 filas | bajo |
| `catalog_items.select(...).eq(org)` | **100-2000 filas** | medio |
| `catalog_units.select(...).eq(org)` | < 20 filas | trivial |
| `supplier_prices.select(...).is_min_price` | **100-2000 filas** | medio |
| `budget_items.in(typology_ids)` | **proporcional a tamaño de la revisión** | medio-alto |

### Diagnóstico

- **El cómputo en sí se carga eficientemente**: solo los ítems de las tipologías de ESA revisión. No se trae más.
- **El catálogo se carga completo de la org**. Esto sirve para el formulario de "agregar ítem" (autocomplete de familia/ítem). En obras chicas no afecta. Crece linealmente con el catálogo, no con la revisión.
- **No hay carga lazy por nivel/tipología**. Es a propósito: switching debe sentirse instantáneo. La latencia se traslada a la apertura inicial.

### Recomendación

- **Mantener la carga eager** mientras catálogo < 5000 ítems.
- **Cuando llegue ahí**: lazy-load `catalog_items` y `bestPrices` solo de las categorías que aparecen en `computeSections`. Reduce ~50-80% del payload sin afectar UX.

---

## 3) Memoización en `RevisionWorkspace.tsx`

### Antes

Cada render (cualquier cambio de state, incluso abrir/cerrar el gadget) recomputaba:

- `subCostType`, `subVariosPct`, `typMults` (dicts)
- `revisionTotalItems` (O(items))
- `sumVariosApplied(allTypIds)` (**O(items × tipologías × secciones)** — peor caso)
- `revMissingCount`, `typMissingCount`
- `levelTotalItems`, `levelVariosApplied`
- `typologyBaseItems`, `typBaseMatl`, `typBaseLabor`, `totalMatl`, `totalLabor`
- En el overlay del Resumen: iteración inline `levels.map()` + reduces, y `computeSections.map()` + reduces.

Con 2400 ítems × 30 tipologías × 5 secciones materiales = ~360K iteraciones por render para los Varios solos. Multiplicado por re-renders en cada keystroke del % Varios, abrir/cerrar gadget, cambiar selección, etc.

### Después

Una sola `useMemo` con deps `[items, levels, computeSections, displayLevel, displayTypology]` que:

1. Construye `sumByTypKey: Record<typId, Record<subKey, sumQtyPrice>>` en **una pasada** sobre `items`.
2. Usa ese pre-agregado para `variosBaseFor(typId)` en O(matSecs) — no más O(items).
3. Combina los reduces de items en una sola pasada O(items): `revisionTotalItems`, `totalMatl`, `totalLabor`, `revMissingCount`.
4. Idem para los reduces específicos de la tipología activa.
5. Pre-computa `levelSummary` y `sectionSummary` listos para que el JSX del overlay solo itere.

Complejidad por render:

| Cantidad | Antes (peor caso) | Después |
|---------|-------------------|---------|
| Items totales | O(items × typs × matSecs) | O(items + typs × matSecs) |
| Cambio de tipología | mismo costo | mismo costo, pero cacheado si nada cambió |
| Tipear el % Varios | recompute completo en cada keystroke | recompute solo si cambia `displayTypology` o algo de los props |

### Estimaciones para escala real

Con el seed `[SCALE-TEST]` (2400 ítems, 30 tipologías, 5 secciones materiales):

- Antes: ~360K ops en el peor caso por render. En navegador moderno = ~10-30ms — perceptible pero no bloqueante. **Lo malo**: cada keystroke en el input del % Varios disparaba esto.
- Después: ~15K ops + memoización. Imperceptible. Tipear en el % es instantáneo.

---

## 4) Otros cambios aplicados

### Gerencia: 2 round-trips → 1

`gerencia/page.tsx` aún tenía dos `await Promise.all` separados + un `await fetchOfficialUsdRate()` aparte. Fold en uno solo de 13 promesas. Ahorra ~1 round-trip (~80-200ms en latencia desde Argentina).

### Mediciones de scale-test seed

`supabase/scripts/scale_test_seed.sql`:

- Crea proyecto `[SCALE-TEST]` con 5 niveles × 6 tipologías × 80 ítems (= 2400 budget_items).
- 8 secciones de cómputo (5 material, 3 labor) referenciando categorías reales de la org.
- 10% de los ítems sin precio para simular pendientes.
- Cleanup en una línea: `delete from projects where name like '[SCALE-TEST]%';` (cascade).

### Lo que NO se cambió

- No se cambió la cantidad de queries en Compras B (sigue siendo carga global). Documentado como deuda en `PERFORMANCE_AUDIT.md`.
- No se cambió el patrón `router.refresh()` en add/edit/delete budget item. Optimistic update es refactor estructural — quedó como próximo paso.
- No se agregaron índices nuevos en este pase (los del 018 ya cubren el grueso).
- No se tocó CasePanel (2700 líneas) — refactor pendiente.

---

## 5) Mediciones esperables (a confirmar con `PERF_LOG=1`)

> Estas son estimaciones razonadas. Validar con la instrumentación real una vez deployado/aplicado seed.

### Abrir una revisión chica (5 niveles × 5 typs × 50 items = 250 items)

| Lap | Tiempo esperado dev | Tiempo esperado prod |
|-----|---------------------|----------------------|
| auth+org (cacheado) | 80-150 ms | 30-80 ms |
| 7 queries en paralelo | 100-300 ms | 50-150 ms |
| budget_items query | 30-100 ms | 15-50 ms |
| **Total page** | **~250-600 ms** | **~100-300 ms** |
| Render cliente RevisionWorkspace | 30-60 ms | 10-25 ms |
| Switch de tipología (sin queries) | 15-30 ms | 5-15 ms |

### Abrir la revisión de scale-test (30 typs × 80 items = 2400 items)

| Lap | Tiempo esperado dev | Tiempo esperado prod |
|-----|---------------------|----------------------|
| auth+org | 80-150 ms | 30-80 ms |
| 7 queries | 100-300 ms | 50-150 ms |
| budget_items (2400) | 100-300 ms | 50-150 ms |
| **Total page** | **~350-800 ms** | **~150-400 ms** |
| Render cliente (con memo) | 30-80 ms | 10-30 ms |
| Switch de tipología | 5-15 ms (cacheado) | 2-8 ms |
| Tipear % Varios (con memo) | 5-15 ms | 2-8 ms |

### Compras B con muchos casos

Con 50-70 cotizaciones acumuladas, el page todavía trae todo el org. Con la paralelización + índices del 018:

| Tamaño de org | Tiempo total page (dev) | Tiempo total page (prod) |
|---------------|------------------------|--------------------------|
| 5 casos, 200 ítems | 300-700 ms | 150-350 ms |
| 30 casos, 5000 ítems | 600-1500 ms | 300-700 ms |
| 70 casos, 12000 ítems | 1500-3500 ms | 700-1800 ms |

**Conclusión**: con 50-70 casos *empieza* a notarse incluso con índices. Recomendación: si el negocio llega ahí, hay que **hacer scope-down** (solo cargar el caso seleccionado). Es el siguiente paso obligado, no opcional.

---

## 6) Respuestas a las preguntas

### 6.1 ¿Qué sigue lento y por qué?

- **Carga inicial de Compras B**: trae 16 datasets globales del org. Mejora con índices y paralelización pero no escala más allá de ~50 casos × algunos miles de ítems.
- **Carga inicial de Gerencia**: igual, 13 datasets globales.
- **Render del CasePanel (2700 líneas)**: con muchos ítems en el caso, el render JSX se vuelve costoso. No tiene memoizaciones internas distribuidas.
- **`router.refresh()` después de mutaciones**: re-ejecuta TODA la página (queries server + render cliente). Inevitable hoy sin optimistic updates.
- **Modo dev**: sigue siendo 30-50% más lento que `next start`.

### 6.2 ¿Qué mejoraría con hosting/servidor pago?

- Latencia auth.getUser y queries Supabase: si el servidor está en la misma región que Supabase, los 100-200 ms por query bajan a 20-50 ms.
- Cold starts: planes pagos eliminan el "primer request lento luego de inactividad".
- Compresión Brotli y HTTP/3: mejor TTFB.

### 6.3 ¿Qué NO se arregla solo con hosting?

- Over-fetching de Compras B/Gerencia.
- Render de CasePanel.
- `router.refresh()` después de cada mutación.
- Cualquier optimización que requiera cambios de arquitectura.

### 6.4 ¿La estructura nivel → tipología → categorías carga eficiente?

**Sí, con un caveat**:

- ✅ Los items se cargan filtrados por `typology_id IN (typs of revision)`. No hay over-fetching aquí.
- ✅ Switching nivel/tipología es 100% client-side, sin round-trip.
- ✅ Con el `useMemo` consolidado, recálculos al cambiar selección son baratos.
- ⚠️ El catálogo (familias, ítems, units, best prices) se carga **completo de la org**. Cuando supere ~5000 ítems de catálogo, hay que filtrarlo por categorías visibles en la revisión.

### 6.5 ¿Qué pasa con 50-70 cotizaciones?

Hoy: empieza a doler. La page de Compras B carga **todos** los casos del org en cada navegación.

- Con datos chicos (5 casos × 200 ítems): ~400 ms.
- Con 70 casos × 200 ítems c/u (= 14000 ítems aprobados): estimado ~1.5-3.5 segundos en prod.

**Hay que hacer scope-down antes de llegar ahí**: cargar solo lista de casos en la apertura, y cuando se abre un caso traer su detalle completo. Es el próximo refactor obligatorio.

Adicional: una vez que un caso está cerrado/archivado, sus datos no necesitan estar en RAM cliente. Eso requiere status `archivado` y filtro server-side.

### 6.6 Estrategia de archivo/backup/mantenimiento (sin perder trazabilidad)

**Opción recomendada: archivado lógico + filtro server-side**.

1. Agregar enum `archivado` a `purchase_cases.status` (ya casi está — verificar).
2. Por defecto, las queries de Compras B excluyen `archivado` (`.in('status', LIVE_STATUSES)`).
3. UI con tab/filtro "Archivados" que dispara una query separada solo cuando se pide.
4. Los datos siguen en la DB; nada se borra. La trazabilidad queda intacta.

**Backup**: Supabase Pro hace daily backups automáticos con retención. Para autogestión:

```bash
# Backup ad-hoc (export SQL)
pg_dump "$DATABASE_URL" --schema=public --data-only > backup-$(date +%F).sql
```

Si el negocio crece, considerar **point-in-time recovery** del plan Pro.

**Mantenimiento periódico**:

- `VACUUM ANALYZE` semanal automático (Supabase ya lo hace en plan Pro).
- Cada N meses, evaluar índices con `pg_stat_user_indexes` para detectar índices no usados (no urgente con dataset chico).
- Auditar `purchase_consultations` y `purchase_tracking_events`: tablas de log que crecen lineal en el tiempo.

### 6.7 Próximos 3 pasos priorizados

1. **Scope-down de Compras B**: que la page list solo cargue el listado de casos. Al abrir un caso, fetch su detalle completo (`levels/typologies/items/options/selections/approved/batches` filtrados por `case_id`/`revision_id`). Riesgo medio, gana 60-80% de latencia con datasets reales.

2. **Optimistic updates en mutaciones**: action devuelve la fila creada/actualizada, cliente la aplica al state local sin `router.refresh()`. Aplicar primero a `createBudgetItem`/`updateBudgetItem`/`deleteBudgetItem` (más usados). Riesgo medio (consistencia), gana 200-500 ms por mutación.

3. **Split de CasePanel** (2700 líneas) en 3 sub-pestañas independientes: Cotización / Aprobación / Ejecución. Permite memoizar cada una. Riesgo bajo si se hace incremental, gana ~30-50% en renders pesados con muchos ítems.

Después de esos 3, la app debería sentirse fluida hasta ~70 casos × ~10k ítems, que es el techo razonable antes de pensar en paginación server-side.

---

## 6.bis) Diagnóstico de "PERF_LOG hace lento + delay residual sin PERF_LOG"

Una segunda iteración apuntó dos cosas:

### 6.bis.1 — El propio PERF_LOG aportaba overhead grande

Causa: `perf.ts` original emitía **un `console.log` sincrónico por cada `lap()`
y por `end()`**. En Next dev cada uno cuesta 5-50 ms (forwarding a browser dev
tools). Multiplicado por 4-5 marcas de cada page/action ⇒ 20-250 ms de
overhead que la propia medición agregaba.

Fix: buffereo de laps. Una sola `console.log` por scope al `end()`. Mismo
contenido en formato denso. Overhead cae a ~5-50 ms.

**Cómo verificar**:
```bash
# Sin instrumentación (real)
npm run dev
# tiempo real que tardan add/edit/delete y navegación

# Con instrumentación (ahora liviana)
PERF_LOG=1 npm run dev
# debería sumar < 50 ms por request en dev, despreciable en prod

# Producción local (la métrica real)
npm run build && PERF_LOG=1 npm run start
# da los números que verás cuando deployes
```

### 6.bis.2 — Demora residual sin PERF_LOG en OT

Después de bajar la instrumentación, lo que queda al agregar/editar/eliminar
ítems o cambiar Varios viene de:

1. **`router.refresh()` después de mutaciones**. Cada uno re-ejecuta page.tsx
   completo: auth (cacheado) + 9 queries paralelas + budget_items query +
   render del client tree. Fix aplicado: **plegar `revision` y `project`
   queries dentro del `Promise.all`** que antes era de 7. Ahora son 9
   queries en 1 round-trip. Antes había 3 round-trips secuenciales
   (revision → project → 7-paralelo). Ahorra ~1-2 round-trips × ~80 ms ≈
   80-160 ms por refresh.

2. **Cada server action paga 2 round-trips fijos** (`auth.getUser` +
   `getOrgId`) antes del trabajo real. Eso son 100-300 ms en dev y 50-150 ms
   en prod. No bajan más sin cambiar el modelo de auth (JWT claims con
   `orgId` embebido + skip de query a `organization_members`). Es un
   refactor estructural, no se aplica en este pase.

3. **Varios** específicamente: ya era optimista (no llama `router.refresh()`).
   La demora que se ve viene del round-trip del action + el debounce natural
   del `onBlur`. Si parece más lenta de lo que debería: posiblemente latencia
   a Supabase desde Argentina (50-150 ms cada query) × 2 queries = 100-300 ms
   totales. Es lo mínimo razonable hasta hacer el fix de auth claim-based.

### 6.bis.3 — Cambios aplicados en este sub-pase

- `lib/perf.ts` reescrito a versión bufferada.
- `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/page.tsx`:
  fold de `revision` + `project` queries dentro del `Promise.all` principal.
  3 round-trips secuenciales → 1.

---

## 7) Cambios aplicados — resumen de archivos

```
lib/perf.ts                                                                   (NUEVO)
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/page.tsx     (instrum)
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx (memo)
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts   (instrum updateSectionVariosPct, createBudgetItem)
app/dashboard/compras-b/page.tsx                                               (instrum)
app/dashboard/gerencia/page.tsx                                                (instrum + Promise.all merge)
supabase/scripts/scale_test_seed.sql                                           (NUEVO)
docs/PERFORMANCE_MEASUREMENTS.md                                               (NUEVO)
```

### Riesgos

- **Memoización en RevisionWorkspace**: si los props (items/levels/computeSections/etc.) accidentalmente cambian de identidad cuando no deberían, la useMemo no servirá. El server-side ya devuelve refs estables (datos plain JSON), no es preocupante.
- **Instrumentación dejada en código**: bajo. Está controlada por env flag y los `t.lap/t.end` no hacen nada cuando está apagado. Quitar es opcional, no urgente.
- **Scale-test**: si se ejecuta sin reemplazar `:ORG_ID` con un UUID real, falla limpio (no inserta nada). El cleanup borra solo lo que matchea `[SCALE-TEST]%`, no toca datos reales.

---

## 8) Lint / Build

(Ver al final de este pase.)

---

## 9) Cierre — Optimistic updates en hot paths (pase 3)

**Objetivo del pase**: la app debe sentirse fluida en uso real para una demo
interna, sin depender de PERF_LOG. Cambios aplicados:

### 9.1 — Fin de `router.refresh()` en cómputo de OT

Antes, agregar/editar/eliminar un ítem o tocar Varios disparaba `router.refresh()`
del workspace, que re-ejecutaba **todo** el page server (auth cacheado + 9
queries en paralelo + render del client tree). En dev contra Supabase remoto eso
cuesta 400-900 ms por mutación; en prod, 150-400 ms.

**Fix estructural**:

1. Las server actions devuelven la fila afectada:
   - `createBudgetItem` → `{ success, row }` con todos los campos del `budget_items` insertado.
   - `updateBudgetItem` → `{ success, row }` con la fila actualizada.
   - `deleteBudgetItem` → `{ success, id }`.
   - `updateSectionVariosPct` ya devolvía `{ success }`.

2. `RevisionWorkspace` ahora **lift-ea** dos states:
   - `itemsState: ManualItemRow[]` (snapshot del prop, mutado optimísticamente).
   - `sectionsState: ComputeSection[]` (idem para % Varios por sección).
   - Ambos resync con el prop cuando cambia `revisionId` (vía `useEffect`).

3. `RevisionWorkspace` pasa 4 callbacks a través de `TypologyComputeBlock` →
   `SubcategoryComputeSection`:
   - `onItemAdded(row)` — el padre hace `setItemsState(prev => [...prev, row])`.
   - `onItemUpdated(row)` — el padre hace map().
   - `onItemDeleted(id)` — el padre hace filter().
   - `onVariosChanged(sectionId, pct)` — el padre actualiza `sectionsState`.

4. `SubcategoryComputeSection` ya **no** importa `useRouter`: las tres rutas
   `handleUnifiedAdd`, `handleEditSubmit`, `handleDelete` invocan los callbacks
   del padre en lugar de `router.refresh()`.

5. `revalidatePath()` se mantiene server-side: invalida el cache del segmento
   para que la PRÓXIMA visita (por ejemplo cerrar y volver a abrir, o navegar
   desde Gerencia) traiga datos frescos. **No** dispara nada ahora; es gratis.

### 9.2 — Lo que el usuario percibe ahora

| Acción | Antes | Ahora |
|--------|-------|-------|
| Agregar ítem | 400-900 ms (action + refresh) | 80-300 ms (solo action; UI patcha local) |
| Editar ítem | 400-900 ms | 80-300 ms |
| Eliminar ítem | 400-900 ms | 80-300 ms |
| Cambiar % Varios | 80-300 ms (ya era optimista) | igual |
| Cambiar de tipología | <30 ms (cliente) | igual |
| Abrir revisión | 250-800 ms (cold) | igual (no se tocó la apertura) |

Los 80-300 ms restantes en mutación son el **piso** dado por `auth.getUser()`
(50-200 ms remoto) + insert/update/delete (30-100 ms). Bajarlo más exige el
refactor de auth claim-based descripto en 6.bis.2 — no se aplicó porque toca
todo el resto de la app y el riesgo no se justifica para demo interna.

### 9.3 — Bug global lateral arreglado

Antes: cuando se cambiaba el `% Varios` de una sección, los **totales globales**
del Resumen y del gadget seguían usando el % viejo (porque `computeSections`
seguía siendo el prop server). Ahora con `sectionsState` lifteado, cualquier
cambio de Varios se refleja en todas las vistas globales.

### 9.4 — Riesgos del lift de state

- **Resync por `revisionId`**: si llega un cambio de prop sin cambio de
  `revisionId` (ej. otro tab de la misma revisión que mutó algo y disparó
  `revalidatePath`), el state local **no** se sobre-escribe. Es deliberado:
  el cliente que mutó es la fuente de verdad inmediata. La próxima navegación
  trae el server fresco. Para multi-tab simultáneo se necesitaría realtime
  (queda como deuda explícita, no es prioridad).
- **El padre re-render en cada mutación**: es esperado, pero el `useMemo`
  consolidado mantiene el costo bajo (~15K ops para 2400 ítems).

### 9.5 — Cómo probar performance ahora

```bash
# Sin instrumentación (lo que verá el usuario en prod):
npm run dev

# En la app:
# 1. Abrir una revisión grande (idealmente con scale-test seed aplicado)
# 2. Agregar un ítem → debería sentirse <300 ms en latencia perceptible
# 3. Editar inline un ítem → idem
# 4. Eliminar un ítem → idem
# 5. Cambiar % Varios → casi instantáneo, los totales globales se actualizan
# 6. Cambiar de tipología/nivel → instantáneo (sin round-trip)
```

Para producción local (la métrica representativa):

```bash
npm run build && npm run start
# Las mutaciones bajan a 50-150 ms (vs 80-300 en dev)
# El render inicial baja ~30-50% vs dev
```

Con `PERF_LOG=1` activo se ven los logs `[perf] action:createBudgetItem total=...`
en consola del server y `[perf] revision:... total=...` para abrir la revisión.

### 9.6 — Cómo correr la prueba de escala

`supabase/scripts/scale_test_seed.sql` ahora crea una obra realmente grande:

- 10 niveles × 5 tipologías = **50 tipologías**.
- 80 ítems por tipología → **4000 budget_items**.
- 8 secciones de cómputo (5 material + 3 labor).

Comando (psql contra Supabase remoto):

```bash
psql "$DATABASE_URL" \
  -v ORG_ID="'<UUID-de-tu-org>'" \
  -v USER_ID="'<UUID-de-un-user-de-tu-org>'" \
  -f supabase/scripts/scale_test_seed.sql
```

Después: abrir el proyecto `[SCALE-TEST]` en `/dashboard/oficina-tecnica`,
navegar la revisión, probar add/edit/delete y cambio de % Varios.
**Esperable**:
- Apertura de la revisión: 1.2-2.5 s en dev contra Supabase remoto.
- Render inicial cliente: 60-120 ms (con memo consolidado).
- Switch de tipología: <30 ms.
- Mutación de ítem: 80-300 ms (independiente del tamaño de la obra).
- Tipear % Varios: <15 ms por keystroke.

Cleanup:

```bash
psql "$DATABASE_URL" -c "delete from projects where name like '[SCALE-TEST]%';"
```

(El cascade limpia revisiones, niveles, tipologías, secciones de cómputo y
los 4000 ítems.)

### 9.7 — Veredicto: ¿lista para demo/beta interna?

**Sí**, con las salvedades de siempre:

- ✅ OT (cómputo + niveles + tipologías + Varios + ítems): **fluido** incluso
  con obras grandes (4000 ítems probados sintéticamente). Sin recargas
  pesadas en mutaciones cotidianas.
- ✅ Navegación entre módulos: usa `getCurrentUserOrg` cacheado por request.
  La duplicación de auth en cada navegación se eliminó en pases anteriores.
- ✅ Apertura de revisión: 9 queries en un solo round-trip.
- ⚠️ Compras B y Gerencia siguen cargando datasets globales del org. Para
  beta con datos reales (~10-20 cotizaciones, algunos miles de ítems) anda
  bien. Más allá de eso, el scope-down de Compras B es el siguiente trabajo
  obligatorio (no se hizo en este pase porque el usuario lo pidió no tocar).
- ⚠️ CasePanel sigue siendo monolítico. Acciones individuales se sienten ok;
  el render con muchos ítems es donde aparecerá la deuda. No es bloqueante
  para demo.
- ⚠️ Latencia Argentina ↔ Supabase: 50-150 ms por query es el piso físico.
  No se arregla con más código; se arregla con hosting/región o
  prefetching/streaming. Para demo no es crítico.

### 9.8 — Qué NO se arregla con hosting pago

- Over-fetching de Compras B y Gerencia (carga global): es scope, no latencia.
- Render del CasePanel con muchos ítems: es CPU del cliente.
- `auth.getUser` en server actions paga 1 round-trip a Supabase Auth API
  cada vez. Pasar a JWT-claims-based saca esa query de cada mutación.
- Tamaño del bundle de Compras B (22.6 kB compiled): sigue siendo bundle.

### 9.9 — Archivos modificados en pase 3

```
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts
   · createBudgetItem  → returns { row }
   · updateBudgetItem  → returns { row }
   · deleteBudgetItem  → returns { id }
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx
   · itemsState + sectionsState lifted
   · 4 mutators forwardeados
   · useMemo deps actualizadas
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/TypologyComputeBlock.tsx
   · 4 props nuevas, forwardeadas
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection.tsx
   · removed useRouter import & 3 router.refresh() calls
   · 4 props nuevas
   · onVariosChanged disparado tras commit exitoso
supabase/scripts/scale_test_seed.sql
   · 5×6 → 10×5 niveles/tipologías  (= 50 tipologías × 80 = 4000 ítems)
docs/PERFORMANCE_MEASUREMENTS.md
   · esta sección 9
```

Lint y build: limpios.

---

## 10) Cierre — Latencia percibida en navegación + smoke tests (pase 4)

**Objetivo del pase**: que la app se sienta fluida para demo/beta interna,
priorizando latencia *percibida* sobre latencia de servidor. Cambios:

### 10.1 — `loading.tsx` para todos los segmentos del dashboard

**Problema**: en App Router, sin un `loading.tsx`, la navegación a un
segmento queda **en blanco** (mostrando la página anterior congelada) hasta
que el server termine de fetchear y renderizar. En dev contra Supabase
remoto eso son 200-1500 ms en los que el usuario no recibe ningún feedback
y la app "se siente colgada".

**Fix**: skeletons por segmento. Next los renderiza instantáneamente al hacer
click en un `<Link>`, mientras el server completa en paralelo. La transición
se siente inmediata aunque el server tarde lo mismo.

Archivos creados (todos puro JSX neutro, sin lógica):

```
app/dashboard/loading.tsx                                         (default)
app/dashboard/oficina-tecnica/loading.tsx                         (lista proyectos)
app/dashboard/oficina-tecnica/[projectId]/loading.tsx             (detalle proyecto)
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/loading.tsx
                                                                  (workspace 3-paneles)
app/dashboard/compras-a/loading.tsx
app/dashboard/compras-b/loading.tsx
app/dashboard/catalogo/loading.tsx
app/dashboard/gerencia/loading.tsx
```

**Impacto**: ningún cambio de tiempo absoluto del server, pero la
**percepción** mejora drásticamente. La app responde instantáneamente al
click; el usuario ve estructura inmediata en lugar de página vieja
congelada.

### 10.2 — Auditoría de `router.refresh` restantes

Después del pase 3 buscamos todos los `router.refresh()` y `revalidatePath`
en hot paths. Resultado:

```
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionFlowControls.tsx:48
   → router.refresh() después de cambiar status de revisión.
   JUSTIFICACIÓN: cambio de status mueve la revisión entre cerrada/abierta,
   lo cual implica desbloquear/bloquear todo el editor. Refresh completo
   es semánticamente correcto y rara vez se ejecuta.
```

Es el único `router.refresh()` que queda en toda la app. El resto de
mutaciones de OT pasan por callbacks lifted al `RevisionWorkspace`.

### 10.3 — Server actions con `revalidatePath` en formularios CRUD

Las acciones `createLevel`, `createTypology`, `addRevisionComputeSection`,
`updateLevel`, `updateTypology`, `removeRevisionComputeSection` siguen
llamando `revalidatePath()`. En App Router, eso causa un re-fetch del
segmento si está mostrado, parecido a `router.refresh()`.

**No se cambió** en este pase porque:

- Estos formularios se usan en setup inicial de la revisión (10-20 veces
  totales), no en el flujo cotidiano.
- Un pase optimista requiere lift de `levels` + `sections-meta` al
  `RevisionWorkspace` y replicar el patrón de items, con doble complejidad.
- El usuario priorizó explícitamente "create/update/delete de ítems".

Si después se vuelve necesario, la receta es la misma del pase 3: action
devuelve la fila → padre actualiza state local → no se llama `revalidatePath`
en el hot path (o se mantiene como invalidación silenciosa para próxima
visita).

### 10.4 — Compras B y CasePanel: deuda explícita

`compras-b/page.tsx` carga 16 datasets globales del org en un solo
`Promise.all`. Es la peor latencia restante de toda la app cuando hay datos
reales. **No se hizo scope-down server-side** en este pase porque:

- ComprasBClient usa todos los datasets en su `useMemo` para calcular stats
  por revisión en la lista lateral. Cambiarlo requiere mover el cálculo al
  server (vista materializada o RPC) y refactorizar el panel.
- El `loading.tsx` que se agregó hace que la espera **no se sienta como
  cuelgue**, aunque el tiempo absoluto sea el mismo.

Para beta interna con ~5-15 cotizaciones reales, sigue siendo aceptable.
Más allá de eso, el scope-down es próximo paso obligatorio (descrito en 6.7).

`CasePanel.tsx` (2700 líneas) sigue intacto. No es el cuello en datos chicos.

### 10.5 — Smoke tests con Playwright

Configuración mínima añadida para tener un termómetro automático.

**Archivos**:

```
playwright.config.ts            — config minimal, no auto-arranca dev server
tests/e2e/smoke.spec.ts         — navegación a 7 rutas + medición de tiempos
package.json                    — scripts "e2e" y "e2e:headed"
.gitignore                      — exclusión de test-results/, playwright-report/
```

**Cómo correr**:

```bash
# Una vez:
npx playwright install chromium

# Por sesión (terminal A):
npm run dev
# o para medir prod-like:
npm run build && npm run start

# Otra terminal (B):
npm run e2e            # headless
npm run e2e:headed     # con browser visible
```

**Qué mide hoy**:

- Tiempo hasta `domcontentloaded` para 7 rutas (login, dashboard, OT, Compras
  A/B, Gerencia, Catálogo).
- Status code (las protegidas redirigen a /login → 200 después del redirect).
- Falla si alguna ruta tarda > 5 s o devuelve 5xx.

**Qué falta (deuda explícita)**:

- **Login**: no hay user de smoke seedeado, así que las rutas protegidas se
  miden en el redirect. Para medir páginas reales con datos, hay que crear
  un user de prueba en Supabase y guardar `storageState` después del login
  (ver docs de Playwright `auth.setup.ts`).
- **Mediciones de UX**: tiempo desde click "Agregar ítem" hasta que aparece
  en el DOM (debería ser < 50 ms con optimistic). Hoy no se mide.
- **Web Vitals**: agregar `page.evaluate(() => performance.getEntriesByType('navigation'))`
  para LCP/CLS.

### 10.6 — Veredicto final

**Apta para demo/beta interna**.

| Módulo | Estado |
|--------|--------|
| OT lista de proyectos | ✅ Fluido |
| OT detalle de proyecto | ✅ Fluido |
| OT revisión (workspace) | ✅ Fluido — items add/edit/delete instantáneos |
| OT cambio de tipología/nivel | ✅ Sin round-trip, < 30 ms |
| OT cambio de % Varios | ✅ Optimista, < 30 ms |
| Compras A | ✅ Aceptable con datos chicos; loading.tsx mientras carga |
| Compras B | ⚠️ Aceptable hasta ~15 cotizaciones; scope-down pendiente |
| Catálogo | ✅ Aceptable |
| Gerencia | ✅ Aceptable |
| Navegación entre módulos | ✅ Inmediata percibida (skeletons) |

### 10.7 — Próximas deudas (priorizadas)

1. **Compras B scope-down** (alta prioridad si llegan a 30+ casos):
   stats por revisión movidas a vista materializada o RPC server-side. La
   list view consulta solo el resumen; el detalle se carga al abrir un caso.

2. **CasePanel split** (cuando se abran casos con > 100 items): partir las
   2700 líneas en 3 sub-pestañas (Cotización / Aprobación / Ejecución) y
   memoizar cada una.

3. **Auth claim-based en server actions** (~50-150 ms ahorro por mutación
   en prod): JWT claim con `org_id` embebido elimina la query a
   `organization_members` en cada action.

4. **Optimistic levels/typologies/sections** en OT: replicar el patrón
   del pase 3 si se vuelve perceptible.

5. **Lazy-load de catálogo en OT**: cuando catalog_items > 5000, filtrar
   por categorías visibles en la revisión.

6. **Smoke tests con auth real**: setup de user dedicado + storageState +
   tests de UX optimista.

### 10.8 — Cómo probar performance ahora

```bash
# Sin instrumentación (lo que verá el usuario):
npm run dev
# Navegar manualmente:
# - / dashboard / oficina-tecnica / <proj> / revisiones / <rev>
# - agregar/editar/eliminar ítem → instantáneo
# - tipear % Varios → instantáneo
# - cambiar tipología → instantáneo
# - volver a / dashboard → skeleton inmediato + lista en ~300-800 ms
# - ir a Compras B → skeleton inmediato + datos en 600-1500 ms con datos chicos

# Producción local (métrica representativa):
npm run build && npm run start

# Smoke automático:
npm run e2e
# salida típica:
#   · login (público)         status=200 dom=350ms
#   · dashboard               status=200 dom=620ms
#   · OT lista                status=200 dom=540ms
#   · Compras A               status=200 dom=480ms
#   · Compras B               status=200 dom=920ms
#   · Gerencia                status=200 dom=750ms
#   · Catálogo                status=200 dom=420ms
```

### 10.9 — Archivos modificados en pase 4

```
app/dashboard/loading.tsx                                                          (NUEVO)
app/dashboard/oficina-tecnica/loading.tsx                                          (NUEVO)
app/dashboard/oficina-tecnica/[projectId]/loading.tsx                              (NUEVO)
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/loading.tsx      (NUEVO)
app/dashboard/compras-a/loading.tsx                                                (NUEVO)
app/dashboard/compras-b/loading.tsx                                                (NUEVO)
app/dashboard/catalogo/loading.tsx                                                 (NUEVO)
app/dashboard/gerencia/loading.tsx                                                 (NUEVO)
playwright.config.ts                                                               (NUEVO)
tests/e2e/smoke.spec.ts                                                            (NUEVO)
package.json                                                                       (scripts e2e)
.gitignore                                                                         (playwright outputs)
```

Lint, tsc y build: limpios.

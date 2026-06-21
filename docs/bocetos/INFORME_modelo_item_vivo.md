# Informe — Verificación del modelo de "ítem vivo" (Parte 6)

> Investigación, **no implementa nada** (negativo del spec: no tocar backend de
> "Actualizar precio"/reemplazo hasta confirmar esta parte). Evidencia primaria =
> código + SQL; donde el doc difiere del código, manda el código.
> Las dos conclusiones de mayor peso (§3 mecanismo de reemplazo y §4 resolución
> del ganador) están verificadas leyendo el SQL/acción directamente.

---

## Resumen ejecutivo

| # | Pregunta | Veredicto |
|---|----------|-----------|
| 1 | Ítem vivo: un único ID, cambio se refleja en todas las cotizaciones vivas sin acción manual | **PARCIAL** — el ID es único y la propagación es automática (por triggers), pero el precio NO se "lee en vivo" en cada render: es **caché materializada** (`budget_items.unit_price`) que mantienen triggers. Es caché legítima del Master Plan §8, no lectura viva pura. |
| 2 | Snapshots: congelado por valores copiados, no FK; recotizar vuelve a vivo | **CONFIRMADO** |
| 3 | Reemplazo de proyectado bajo el MISMO ID, sin crear ítem nuevo ni dejar el anterior conviviendo | **El mecanismo existe** (`updateSupplierPrice` = UPDATE in-place) **pero la acción "Actualizar precio" NO está construida** y el estado `proyectado` **no se materializa hoy** |
| 4 | Precio ganador = el menor; proyectado y actualizado compiten en igualdad | **DESVIACIÓN** — hoy el ganador es **oficial-first** (preferencia dura por madurez), no "el menor sin importar estado" |

**Lo crítico para el spec:** la Parte 6.4 asume "gana el menor, sin preferencia por
estado". El código vigente **no** funciona así: el ganador que alimenta cotizaciones
es **oficial-only** (un manual_ot/proyectado/sugerido nunca gana, aunque sea más
barato). Esto afecta directamente la semántica de "Actualizar precio" sobre un
proyectado — ver §4 y Riesgos.

---

## 1. Ítem vivo — ¿un único ID y lectura en vivo?

**Veredicto: PARCIAL.** `catalog_items.id` es el ID único y estable del ítem; la
propagación a revisiones vivas es **automática** (no requiere abrir la revisión),
pero ocurre por triggers que mantienen una **caché** del precio en el budget_item,
no por lectura viva desde `supplier_prices` en cada render.

- `supabase/migrations/009_budget_items_price_link.sql:10-12` — `budget_items.supplier_price_id` es FK nullable a `supplier_prices` (`on delete set null`): el budget_item **apunta** al precio del catálogo, no copia su fila, pero guarda un `unit_price` propio.
- `app/dashboard/compras-a/actions.ts:105-113` (`pinPriceToBudgetItem`) — al cargar/editar un precio se hace `UPDATE budget_items SET unit_price=…, supplier_price_id=…`: `unit_price` es **valor materializado (caché)**, no resuelto desde `supplier_prices` al renderizar.
- `supabase/migrations/040_cascade_supplier_price_to_budget_items.sql:31-75` — trigger `trg_recompute_recipes_on_supplier_prices`: al cambiar un `supplier_price`, recomputa recetas afectadas y **propaga el precio a los `budget_items` de revisiones NO congeladas**. Propagación automática vía DB (alcanza revisiones "viejas" no abiertas).
- `supabase/migrations/039_…sql` (cabecera + gate de columnas económicas) — comentario explícito: `budget_items.unit_price` es la fuente de verdad de dinero que lee el render; el trigger la mantiene consistente y **excluye revisiones congeladas/cerradas**.
- `app/.../revisiones/[revisionId]/page.tsx:~198` — el render lee `budget_items.unit_price` (la caché), no recalcula por ítem simple desde `supplier_prices`.

**Implicancia:** "el cambio se refleja en todas las cotizaciones vivas sin acción
manual" se cumple **siempre que el camino de escritura dispare los triggers 039/040**
(y `pinPriceToBudgetItem`). No es lectura viva literal; es caché con sincronización
documentada (Master Plan §8). Cualquier reemplazo de proyectado debe pasar por ese
camino para no dejar la caché stale (ver Riesgo 3).

---

## 2. Snapshots — ¿valores copiados, no FK? ¿recotizar vuelve a vivo?

**Veredicto: CONFIRMADO.** Las cotizaciones enviadas/aceptadas leen de tablas
`*_snapshots` con **valores copiados** (no FK a precios vivos); al recotizar, la
revisión vuelve a tomar ítems vivos.

- `app/.../revisiones/[revisionId]/page.tsx:~504` — `SNAPSHOT_VIEW_STATUSES = ['enviada_cliente','aceptada_cliente']`; `isSnapshotView` decide leer del congelado.
- `page.tsx:~508-528` — en snapshot view, los precios de receta salen de `catalog_recipe_snapshots` (`components_json`, `total_unit_price`), **no** de `supplier_prices`/RPC vivo.
- `app/.../flowActions.ts:~386-399` — al pasar a `enviada_cliente` se congela: `upsert` en `catalog_recipe_snapshots` con `components_json` + `total_unit_price` (valores copiados). Idempotente (`onConflict: 'revision_id,recipe_id'`).
- `supabase/migrations/038_…` y `047_price_request_recipe_snapshot.sql` — tablas/columnas snapshot materializan composición/receta pedida. Master Plan §8 marca el snapshot (sufijo `_snapshot`) como **única excepción** a la identidad viva.
- `app/.../flowActions.ts:~453-469` — `RECOTIZAR_FROM=['enviada_cliente']` vuelve la revisión a `borrador`; los snapshots no se borran, pero `page.tsx` sólo lee del snapshot cuando el status es enviada/aceptada → al volver a `borrador`, `isSnapshotView=false` → **lee precios vivos otra vez**.

**Implicancia (clave para el reemplazo):** como las congeladas guardan **fotos**, no
FK, **sobrescribir un precio vivo NO corrompe** cotizaciones congeladas. La premisa
de seguridad del spec se cumple.

**Matiz — dos listas de "congelado" distintas:**
- VISTA snapshot = `['enviada_cliente','aceptada_cliente']` (`page.tsx`).
- LOCK de escritura = `REVISION_LOCKED_STATUSES` (`lib/constants.ts:~128`); `pinPriceToBudgetItem` corta si el status está locked.

Al implementar el reemplazo hay que respetar la **lista de escritura** (no la de
vista) para no pisar congelados.

---

## 3. Reemplazo en proyectados — ¿cómo se haría con el MISMO ID?

**Veredicto: el mecanismo limpio existe, pero la acción y el estado proyectado NO
están construidos hoy.**

**Mecanismo disponible (verificado):**
- `app/dashboard/compras-a/actions.ts:542-655` (`updateSupplierPrice`) — hace un **UPDATE in-place sobre la MISMA fila `supplier_prices`** (mismo `supplier_price.id`): reescribe `unit_price/discount_pct/currency/usd_rate/brand/supplier_id/…` (líneas 602-620) y, si cambió dato económico, **re-pinnea** a los `budget_items` vinculados (líneas 625-655). Esto preserva el ID y propaga el cambio. Es exactamente el camino "mismo ID, sin dejar el anterior conviviendo".
- En contraste, `addSupplierPrice` **siempre INSERTA** una fila nueva y **no** des-pinea/desactiva la anterior. Si el reemplazo se hiciera por esta vía, el precio anterior quedaría **conviviendo** salvo desactivación explícita → es lo que el spec quiere evitar.

**Qué ID se conserva:** el ítem estable es **`catalog_items.id`** (único). `supplier_price.id`
es por cotización-de-proveedor (puede haber varios por ítem); `budget_items.supplier_price_id`
es el pin (cambia al re-pinear). "Actualizar precio bajo el mismo ID de ítem" =
`updateSupplierPrice` sobre la fila del precio vigente, conservando `catalog_item_id`.

**Lo que falta (no implementar ahora, sólo se reporta):**
- **No existe** ninguna acción "Actualizar precio de proyectado" (grep de `Actualizar precio|updatePrice|reemplaz|sobrescrib` no devuelve acción de precio).
- **`proyectado` no se materializa**: el Master Plan lo marca *"pendiente de implementar"*; ningún código genera filas `source='proyectado'` (no hay recálculo automático por vencimiento de vigencia). Hoy un ítem nunca llega "Proyectado" en la práctica → la fila Proyectado de la maqueta es **prospectiva**.

---

## 4. Resolución del precio ganador — ¿gana el menor, sin preferencia por estado?

**Veredicto: DESVIACIÓN.** Hoy **NO** es "gana el menor sin importar el estado".
Hay **preferencia dura por madurez** en las dos rutas que alimentan cotizaciones.

- **Ítem simple (catálogo, `is_min_price`)** — `supabase/migrations/020_price_provenance.sql:59-86` (verificado): `refresh_min_price_for_item` filtra `source='oficial'` **antes** de ordenar por menor ARS. Comentario `020:55-58`: *"Un precio manual_ot/proyectado/sugerido nunca gana is_min_price, aunque sea numéricamente menor. is_min_price representa «mejor precio confiable», no «menor número»."* → el ganador del catálogo es **oficial-only**.
- **Cómputo OT (`bestPrices`)** — `page.tsx` sólo toma como ganador los `is_min_price` (que post-020 ⇒ siempre oficial): hereda la preferencia oficial-only.
- **Recetas/compuestos (`_compute_recipe_impl`)** — `supabase/migrations/035_recipe_id_as_pin_and_price_state.sql:181-194` (verificado): `order by case sp.source when 'oficial' then 1 …` **primero**, y sólo dentro del mismo tier desempata por menor ARS. → un oficial **más caro** le gana a un manual_ot/proyectado **más barato**.
- **RPC cascada `compute_composite_cascade` (mig 046)** — reutiliza `_compute_recipe_impl` (misma preferencia por source) y reporta la madurez como **peor estado** entre componentes.
- **Único lugar donde sí "gana el menor sin preferencia"**: el **display** de la lista de Compras A — `app/dashboard/compras-a/helpers.tsx:~89-119` (`pickBestForRow`/`providerBests`) ordena por menor ARS **sin filtrar por source**. Pero esto es sólo lo que se muestra en la fila de Compras A; **no** es el ganador que alimenta cotizaciones.

**Conclusión del desvío:** el modelo del spec ("proyectado y actualizado compiten en
igualdad, gana el menor") **no es el comportamiento actual**. Hoy: oficial > manual_ot
> proyectado > sugerido, y recién dentro del tier se mira el monto. El "menor neto sin
importar estado" sólo vive en el display de Compras A.

---

## Riesgos / desviaciones a resolver antes de construir el reemplazo

1. **El winner es oficial-first, no monto-first.** Para que "proyectado y actualizado compitan en igualdad por monto" habría que cambiar (a) `refresh_min_price_for_item` (mig 020) y (b) el `order by case sp.source` de `_compute_recipe_impl` (mig 035). **Ambas son lógica de precios = Trabajo sensible §11** → migración aditiva + decisión explícita del usuario. *Pero ojo:* si "Actualizar precio" deja el precio como **oficial actualizado** (no como un "proyectado" que compite), quizá NO haga falta tocar el winner — depende de qué estado queda tras actualizar. Es una decisión de diseño previa a implementar.

2. **`proyectado` no existe como dato real.** No hay generación de filas proyectadas ni acción de actualización. Implementar el reemplazo implica primero **materializar el estado proyectado** (recálculo automático tras vencer vigencia). La fila "Proyectado" de la maqueta es, por ahora, prospectiva.

3. **`budget_items.unit_price` es caché, no lectura viva.** El reemplazo debe ir por un camino que dispare los triggers 039/040 (y re-pin). El camino limpio es `updateSupplierPrice` (UPDATE in-place + re-pin ya implementado). Una vía que toque sólo metadata, o un INSERT sin re-pin, dejaría la caché de revisiones vivas **stale**.

4. **Si se reemplazara con INSERT (estilo `addSupplierPrice`)** en vez de UPDATE in-place, el proyectado anterior **quedaría conviviendo** salvo desactivación explícita. Para "mismo ID, sin dejar el anterior", usar `updateSupplierPrice`.

5. **Snapshots a salvo (confirmado en §2):** sobrescribir el precio vivo **no** corrompe cotizaciones enviadas/aceptadas (guardan fotos). Respetar la lista de **escritura** (`REVISION_LOCKED_STATUSES`), no la de vista, al pinear.

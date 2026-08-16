# Rediseño Compras B — la unidad de compra pasa a ser el TRAMO

> **Documento de análisis + plan, EN EJECUCIÓN.** Relevamiento contra el repo real
> al 2026-08-09 (migraciones 001→067 en ese momento), contraste contra el modelo
> objetivo, riesgos, plan por tandas y propuesta de interfaz.
>
> **Criterio de resolución declarado por el pedido:** el modelo objetivo manda. Lo
> construido hoy no es la vara; donde algo existente lo contradice, se adapta lo
> existente y el conflicto se reporta.
>
> El estado presente de lo ya construido vive en `CURRENT_STATE`, no acá.

---

## Decisiones cerradas (T0)

Las 20 preguntas de FASE 3 §3.3 y la decisión del excedente §3.2 quedaron
resueltas por el pedido de ejecución. Se listan acá para que §3.3 se lea como
histórico, no como pendiente.

**Base de datos.** No hay datos productivos: todo es demo. Está autorizado
eliminar y rehacer estructuras en lugar de diseñar backfills que preserven
semántica histórica. Condición: al terminar, el entorno local queda con datos
demo funcionales y navegables. **El guardián `enforce_approved_price_immutable`
y toda inmutabilidad de precios/cantidades congelados NO se apaga, no se sortea
y no se debilita en ninguna migración de este plan.**

**Índice y mes base (1–6).** Mes base = mes de congelamiento de la cotización al
ENVIARLA al cliente (`budget_revisions.emitted_at`; si hubo reenvío, el último).
Índice por organización, con **código** (varios): `ICC_MATERIALES` (INDEC,
automático) y `CAC_MATERIALES` (CAMARCO, manual). Carga manual desde la tarjeta
de índice de la solicitud (no hay panel de administración global). Índice vencido
= aviso por meses de atraso, sin congelar ni bloquear nada. Un tramo cotizado
antes NO recalcula su coeficiente. El coeficiente de índice y
`projectionCoefficient` son **dos cosas distintas** y no se unifican.

*Resultado de la verificación del ICC (2026-08-09):* no existe serie mensual
vigente del ICC capítulo Materiales en `apis.datos.gob.ar` — la publicada
(`109.3_I1M_1993_A_19`) está discontinuada desde 10/2015 y las series "ICC"
vigentes son del **Índice de Confianza del Consumidor**. El automático queda
desactivado (sin id de serie inventado) y el sistema opera con carga manual.

**Tramos y stock (7–10).** Un tramo **mezcla** stock y compra (cantidad de stock
+ cantidad a comprar conviven en el mismo tramo). El stock se declara al cotizar
el tramo, aporta 0 a caja y se valoriza con el proveedor elegido del tramo (o con
la referencia vigente indexada si el tramo es enteramente stock). Máximo de
proveedores por tramo: **3** (se mantiene).

**Órdenes y pedidos (11–14).** Se elimina la repartición de cantidad posterior a
la aprobación: lo aprobado se compra completo y la partición ocurre al armar el
tramo. La pestaña que hoy reparte se reconvierte en **revisión y armado del
paquete** previo al envío a Gerencia. Se conservan íntegras las entregas
parciales del proveedor y la anulación de orden (devuelve al saldo).

**Pago e IVA (15–18).** Todo el circuito opera **sin IVA**, sobre precios netos:
no se agrega campo ni cálculo de IVA, se compara el renglón de material neto
—nunca el total de factura— y un único lugar visible aclara "+ IVA". El motivo
del desvío está **disponible pero no es obligatorio** (lista corta + texto
libre), y lo mismo para el proveedor real distinto al aprobado. Un ítem devuelto
o cancelado pregunta una sola cosa: si hubo devolución del dinero — con
devolución deja de sumar al costo real; sin devolución sigue sumando.

**Indicadores (19–20).** El desempeño de compra se mide **por tramo** y se acumula
a la solicitud; el desvío de pago NO lo afecta. El avance de la solicitud es
"X de N ítems", y un ítem cuenta como completo sólo cuando su saldo llega a cero.
**Gerencia queda fuera de alcance** (se rediseña completa más adelante): sólo se
exige que los datos que Compras B produce queden disponibles y bien tipados.

**Excedente §3.2 — diferido.** Sin decisión tomada; no se implementa ninguna de
las alternativas. Queda como está (prohibido comprar por encima de lo aprobado).

**Pendiente anotado, sin resolver:** hoy Gerencia puede aplicar estrategias al
aprobar, lo que cruza el indicador de desempeño de Compras B. Se decide en el
rediseño de Gerencia.

---

## 0. Resumen ejecutivo

Compras B está construido sobre tres supuestos que el modelo nuevo rompe de raíz:

1. **La unidad de trabajo es la LÍNEA de la planilla congelada**, y todo lo que
   cuelga de ella tiene cardinalidad 1 (una selección por línea, tres slots por
   línea, una línea por orden). El tramo no cabe: lo impiden dos índices únicos.
2. **El precio de referencia es un número fijo** (`purchase_case_lines.ref_unit_price_ars`)
   escrito una sola vez al crear el caso. No existe ninguna noción de índice, mes
   base ni coeficiente de actualización de esa referencia.
3. **La partición de cantidad ocurre después de aprobar** (pestaña 3, "A pedir"),
   que es exactamente la mecánica que el modelo nuevo elimina.

Todo lo demás — pedidos, llegadas parciales, facturas, hilos, realtime, exports,
Optimistic UI, tokens — se conserva y es reutilizable casi sin tocar.

---

# FASE 1 — Relevamiento de lo existente

## 1.1 Modelo de datos actual

Vocabulario canónico (`CURRENT_STATE` §3.6): los nombres internos quedaron con el
sentido viejo y no se renombran.

| Concepto de UI | Tabla | Migración |
|---|---|---|
| **Obra** | `projects` + `budget_revisions` | 001 |
| **Solicitud de compra** | `purchase_cases` | 014 (+065 `request_number`) |
| Planilla congelada | `purchase_case_lines` + `_line_origins` | 059 (+060 `brand_locked`) |
| Cotizaciones | `purchase_quote_options` | 014 (re-key a `line_id` en 059) |
| Selección | `purchase_item_selections` | 014 (re-key en 059) |
| **Orden de compra** | `purchase_approvals` + `purchase_approval_lines` | 065 |
| Snapshot de la orden | `purchase_approved_items` | 014 (+`approval_id` en 065) |
| **Pedido** al proveedor | `purchase_orders` + `_items` / `_arrivals` / `_invoices` | 061 (+065, +067) |
| Hilo por línea B↔OT | `purchase_line_messages` + `_attachments` | 062 / 064 |
| Consultas a Gerencia | `purchase_consultations` | 014 |
| Log de reapertura | `purchase_tracking_events` | 014 |

### Cardinalidades y claves (lo que decide el rediseño)

```
purchase_cases                1 por (revision_id, request_number)   [uq purchase_cases_rev_request_uq]
 └─ purchase_case_lines       N por caso — una fila POR IDENTIDAD consolidada
     ├─ _line_origins         N por línea (qué budget_item / qué compuesto aportó cuánto)
     ├─ purchase_quote_options   ≤3 por línea   [uq (case_id, line_id, slot)]   ← BLOQUEA tramos
     ├─ purchase_item_selections  1 por línea   [uq (case_id, line_id)]         ← BLOQUEA tramos
     └─ purchase_line_messages   N por línea
 └─ purchase_approvals        N por caso   [uq parcial (case_id) where status='review']
                                           [uq (case_id, order_number) where order_number not null]
     ├─ purchase_approval_lines  N por orden  [uq (approval_id, line_id)]  ← SIN COLUMNA DE CANTIDAD
     └─ purchase_approved_items  N por orden  — quantity_approved = line.qty_total (LÍNEA ENTERA)
 └─ purchase_orders           N por caso   [uq (case_id, order_number)] · approval_id nullable
     └─ purchase_order_items   [uq (order_id, approved_item_id)] · qty_ordered
         └─ purchase_order_arrivals  N por ítem (reversibles)
     └─ purchase_order_invoices  por pedido, o por ítem (order_item_id nullable, mig 067)
```

Dos hechos estructurales:

- **`purchase_approval_lines` no tiene cantidad.** La orden se lleva la línea
  entera. `approveOrder` escribe `quantity_approved: ln.qty_total`
  ([actions.ts:692](app/dashboard/compras-b/actions.ts#L692)).
- **Los dos índices únicos por línea** (`pqo_case_line_slot_uq`, `pis_case_line_uq`,
  [059:141-150](supabase/migrations/059_purchase_case_lines.sql#L141-L150)) hacen
  imposible que una misma línea tenga dos juegos de cotizaciones/selección. Es el
  bloqueo físico al modelo de tramos.

### Estados

- `purchase_case_status` (enum, 014 + 015): `pending_pricing` · `strategy_review`
  (legacy) · `strategy_approved` (legacy) · `tracking` · `closed` · `superseded`.
- `purchase_approvals.status` (text + check, 065): `review` · `approved` ·
  `returned` · `annulled`.
- Estado del **pedido**: 100 % derivado, nunca persistido
  (`deriveOrderState`, `derivePedidoStage` en
  [ordersShared.ts:59-101](app/dashboard/compras-b/ordersShared.ts#L59-L101)).
- `purchase_approved_items.tracking_status` / `purchase_kind`: enums de la 014 que
  hoy se escriben con valor fijo (`'a_comprar'`, `'compra_inicial'`) y no se leen.

## 1.2 Dónde vive el precio de referencia congelado y cómo se compara

**Dónde vive.** `purchase_case_lines.ref_unit_price_ars` (+ `ref_maturity`,
`ref_supplier_name`, `ref_currency`, `ref_unit_price_usd`, `ref_usd_rate`,
`ref_price_date`). Lo escribe [`caseFreeze.ts`](app/dashboard/compras-b/caseFreeze.ts)
**una sola vez**, al crear el caso, y es idempotente: si el caso ya tiene líneas no
re-congela ([caseFreeze.ts:126-128](app/dashboard/compras-b/caseFreeze.ts#L126-L128)).
Es un **snapshot declarado** (MP §8): por diseño no se actualiza nunca.

**Cómo se arma.** `caseFreeze` explota compuestos, consolida por identidad y elige
la referencia con el mismo tiering que `_compute_recipe_impl`: pin de precio →
oficial vigente (Actualizado/Proyectado, ×coeficiente de `projectedArs`) →
Desactualizado → Manual OT → Sugerido
([caseFreeze.ts:338-385](app/dashboard/compras-b/caseFreeze.ts#L338-L385)). El USD
se convierte con la **tasa viva al momento del congelado** y queda pesificado.

**Cómo se compara.** Fuente única en
[caseShared.ts:47-53](app/dashboard/compras-b/caseShared.ts#L47-L53):

```ts
export const OVERCOST_TOL = 0.001;
isOverCotizado(value, cotizado)   // value > cotizado × 1.001
isUnderCotizado(value, cotizado)  // value < cotizado × 0.999
```

Consumidores del `ref_unit_price_ars` como vara de comparación:

| Consumidor | Uso |
|---|---|
| `ItemGridRow` | Fila roja punta a punta + badge `Sobrecosto` / `Ahorro` / `OK` |
| `computeStrategyAggregate` (`lib/compras-b-strategy`) | `totalCotizado` vs `totalElegido`, `diff`, `diffPct`, contadores |
| `StrategyStage` | Resumen (KPIs de la selección tildada) |
| `ComprasBApprovalDashboard` (Gerencia) | Comparación de las 4 estrategias, cards |
| `SummaryStage` | **No** lo usa: compara contra el congelado de la orden |

**Punto crítico:** el sobrecosto/mejora de toda la app se mide contra un número
que se escribió el día que se creó la solicitud y no envejece.

## 1.3 Aprobación parcial, repartición posterior y reprecio al pagar

### Aprobación parcial (existe y funciona)

`requestOrderApproval(caseId, scopeLineIds?)`
([actions.ts:158-243](app/dashboard/compras-b/actions.ts#L158-L243)):

- El subconjunto lo definen los switches de `StrategyStage` (o, sin scope, todas
  las líneas con selección fuera de órdenes).
- Valida server-side: ninguna tildada lockeada, ninguna sin proveedor elegido,
  todas pertenecientes al caso. **El cliente acota, nunca amplía.**
- Crea `purchase_approvals` en `review` + `purchase_approval_lines`; esas líneas
  quedan lockeadas (`lockedLineIds`, [actions.ts:31-51](app/dashboard/compras-b/actions.ts#L31-L51)).
- El lock es **por línea, nunca global**: el resto de la planilla sigue editable.

`approveOrder` congela el snapshot (cantidad = línea entera), asigna el Nº de orden
en ese momento, estampa `usd_rate_at_approval` y lleva el caso a `tracking`.
`returnOrder` libera con comentario obligatorio. `annulOrder` sólo si la orden no
tiene pedidos, con motivo obligatorio, y devuelve las líneas a vivas.

### Repartición de cantidad POSTERIOR a la aprobación (lo que se elimina)

Vive entera en [`OrdersListStage.tsx`](app/dashboard/compras-b/OrdersListStage.tsx)
(pestaña 3):

- Por ítem aprobado se muestra `pendingToOrder(a, ordered) = quantity_approved − Σ qty_ordered`
  ([ordersShared.ts:27-29](app/dashboard/compras-b/ordersShared.ts#L27-L29)).
- El usuario tilda ítems (o grupos por categoría/proveedor), edita la columna
  **"A pedir"** (default = pendiente) y genera el pedido.
- `createPurchaseOrder` revalida server-side contra el pendiente real y rechaza
  `qty > pending` ([actions.ts:978-985](app/dashboard/compras-b/actions.ts#L978-L985)).
- El bloque de la orden muestra "pedido X · restan Y" y "todo pedido" al agotarse.

### Reprecio al pagar

`PagoPanel` dentro de `TrackingStage`
([TrackingStage.tsx:662-840](app/dashboard/compras-b/TrackingStage.tsx#L662-L840)):

- Grilla por ítem: **Aprobado** (sólo lectura) · **Real** (input, default = aprobado)
  · **Proveedor real** (input con datalist de proveedores).
- Semántica: guardar un valor igual al aprobado ⇒ se persiste `null`
  (`null` = se mantuvo lo aprobado). Idem proveedor.
- `submit(true)` = guardar reprecios **y** marcar pagado en un solo gesto.
  **No hay confirmación explícita ni motivo.**
- Persiste en `purchase_order_items.real_unit_price_ars` / `real_supplier_name`
  vía `saveOrderReprices` (N updates seriales — deuda conocida §5.3 #14).
- Alimenta `orderRealTotal` (Σ qty × real ?? aprobado) y la pestaña 5.
- Reversible: "Deshacer pago" conserva los reprecios cargados.

## 1.4 Helpers de cálculo involucrados

| Módulo | Qué aporta a este rediseño |
|---|---|
| `lib/money.ts` | `netPriceArs` / `perBasePriceArs`. **Única** conversión de neto (descuento + divisa + redondeo a centavos). |
| `lib/priceCompare.ts` | `comparableArs` — clave de comparación por unidad base (no redondea a propósito). |
| `lib/priceMaturity.ts` | Catálogo canónico de madurez, `compositeState`, `MATURITY_RANK` vía `revisionMaturity`. |
| `lib/priceAging.ts` | `agedMaturity`, `competesForBestPrice`, `projectedArs`, `priceAgeDays`, `DEFAULT_PRICE_AGING` (30/90/**1.0**). **Único coeficiente que existe hoy en el sistema.** |
| `lib/compras-b-strategy.ts` | `netUsdUnit`, `isOverride`, `effectiveRate`, `effectiveNetArs`, `pickOptionForStrategy`, `computeStrategyAggregate`. |
| `caseShared.ts` | `fmt`, `OVERCOST_TOL`, `isOverCotizado/isUnderCotizado`, `CASE_STATUS_CHIP`, `LineLock`/`lineLockLabel`, `CaseMutateApi`, `CaseNavRequest`. |
| `ordersShared.ts` | `orderedQtyByApproved`, `arrivedQtyByOrderItem`, `pendingToOrder`, `orderItemResolved`, `deriveOrderState`, `derivePedidoStage`, `orderItemDueDate`, `daysUntil`, `orderRealTotal`, `orderApprovedTotal`, `approvedItemTotal`, `orderDisplayName`, `fmtApprovalNumber`, `fmtOrderNumber`, `ORDER_STATE_STYLE`, `PEDIDO_STAGE_*`. |
| `lib/usdRateLive.ts` | Tasa oficial viva con flag `available` + degradación. **Precedente directo del "índice vencido".** |
| `lib/comprasExport.ts` | `printMoney` / `printQty` / `printDate` / `openPrintWindow` / `downloadCsv` — fuente única de formato, reusada como `fmt`/`fmtQty`/`fmtDateAr`. |
| `lib/textSearch.ts` | `normalizeIdentity` — clave de consolidación del congelado. |
| `lib/supabaseHelpers.ts` | `fetchAllRows` (cap de 1000 de PostgREST). |
| `lib/orderInvoices.ts` · `lib/consultaAttachments.ts` | Buckets privados, MIME, firmado. |
| `lib/realtimeFallback.ts` | Poller barato con firma + backoff. |

## 1.5 Triggers, RPCs y vistas que dependen de la estructura actual

**Triggers:**

- **`enforce_approved_price_immutable`** (014, [líneas 214-240](supabase/migrations/014_compras_b.sql#L214-L240))
  — bloquea el UPDATE de `unit_price_approved`, `net_price_ars_approved`,
  `usd_rate_used`, `discount_pct_approved`, `currency`, **`quantity_approved`**,
  `supplier_*_snapshot`, `brand_snapshot`, `designation_snapshot`,
  `lead_time_days_approved`. **Cualquier backfill que quiera reescribir
  `quantity_approved` va a fallar con `check_violation`.**
- `trg_*_updated_at` (`set_updated_at`) en `purchase_cases`, `purchase_case_lines`,
  `purchase_orders`, `purchase_approvals`.
- RLS uniforme `is_org_member(organization_id)` en las 14 tablas del área.

**RPCs:** ninguna propia de Compras B. `caseFreeze` **replica en TypeScript** el
tiering de `_compute_recipe_impl` en vez de llamarlo (divergencia declarada en el
encabezado del archivo, [caseFreeze.ts:319-322](app/dashboard/compras-b/caseFreeze.ts#L319-L322)).

**Vistas SQL:** ninguna. Todo el rollup es derivado en TS.

**Realtime:** ocho tablas publicadas (`purchase_line_messages`,
`_message_attachments`, `purchase_approvals`, `purchase_approval_lines`,
`purchase_orders`, `purchase_order_items`, `purchase_order_arrivals`,
`purchase_order_invoices`), canal `compras-b-case-${caseId}`, debounce 400 ms,
reload acotado vía `getCaseData`. **Toda tabla nueva del rediseño nace publicada**
(ley permanente MP §11 / CRITERIO §8).

## 1.6 Specs E2E que cubren estos flujos

| Spec | Casos | Qué cubre |
|---|---|---|
| `compras-b.spec.ts` | 2 | Abre el caso y renderiza la grilla · alta de opción de proveedor optimista |
| `compras-b-flujo-completo.spec.ts` | 3 | OT lleva la revisión a `aceptada_cliente` (a nivel datos) · la obra aparece en Gerencia · Compras B abre el caso |
| `gerencia.spec.ts` | 2 | Abre el dashboard de aprobación · devolver a Compras refleja el cambio optimista |

**Cobertura real de lo que este rediseño toca: prácticamente nula.** Ningún spec
cubre órdenes, generación de pedidos, repartición de cantidad, pago, reprecio,
llegadas ni el Resumen. Además, los 12 specs **ya estaban desactualizados** desde
el 2026-06-13 (`CURRENT_STATE` §5.1): apuntan a UI que ya no existe. El rediseño no
rompe cobertura viva; hereda un pasivo.

---

# FASE 2 — Contraste punto por punto

## Punto 1 · Unidad de compra = TRAMO

**Se conserva tal cual**

- `purchase_case_lines` como **contenedor de identidad**: designación, marca,
  unidad, categoría, `qty_total`, `brand_locked`, notas, read-state del hilo. Es
  exactamente el "ítem con saldo" que pide el modelo.
- `purchase_case_line_origins` (trazabilidad compuesto → línea) y la vista "Por
  compuesto" de la pestaña 1: cuelgan de la **línea**, no del tramo. Sin cambios.
- `purchase_line_messages.line_id`: la consulta a OT es sobre el ítem, no sobre el
  tramo. Sin cambios.
- El congelado (`caseFreeze`), la consolidación por identidad y el `brand_locked`.

**Se transforma**

- Nueva entidad **tramo** (`purchase_case_line_segments`) con: `line_id`, `qty`,
  `origin` (`stock` | `compra`), `index_coefficient`, `index_base_month`,
  `index_applied_month`, `status`, `created_at`.
- `purchase_quote_options` y `purchase_item_selections` pasan a colgar de
  `segment_id`. Los dos índices únicos actuales se reemplazan por
  `(case_id, segment_id, slot)` y `(case_id, segment_id)`.
- `purchase_approval_lines` → gana `segment_id` + `qty` (o se reemplaza por
  `purchase_approval_segments`).
- `purchase_approved_items.quantity_approved` deja de ser `qty_total` y pasa a ser
  la cantidad **del tramo**.
- El **saldo** se **deriva** (`qty_total − Σ qty de tramos no anulados`), nunca se
  persiste — MP §8, mismo criterio que `pendingToOrder` y `derivePedidoStage`.
- Las reglas automáticas (`applyAutoRule`, `applyEquilibrioRule`,
  `pickOptionForStrategy`, `computeStrategyAggregate`) se re-scopean de línea a
  **tramo abierto**.

**Queda obsoleto**

- `lockedLineIds` como lock **por línea**: pasa a lock por tramo (una línea puede
  tener un tramo cerrado y otro en cotización simultáneamente — hoy imposible).
- El rechazo de `saveQuoteOption` / `setItemSelection` / `deleteQuoteOption` por
  línea lockeada.
- El filtro "ocultar ítems ya incluidos en órdenes" y el chip "En Orden N" a nivel
  fila: se redefinen como "sin saldo" y "tramo en Orden N".

**Funcionalidad valiosa que el diseño nuevo NO menciona y se perdería si se
ejecuta literalmente**

1. **La trazabilidad por compuesto** (`purchase_case_line_origins`, vista "Por
   compuesto"). Si el tramo pasa a ser la unidad sin más, esa vista queda sin
   anclaje. Debe seguir colgando de la línea.
2. **Las cuatro estrategias automáticas** (propuesta / menor precio / menor plazo /
   equilibrio) y su comparación en Gerencia. El modelo no las nombra; sin decisión
   explícita se pierden o quedan mal scopeadas.
3. **El hilo por línea con adjuntos y no-leídos** (mig 062/064) — comunicación
   B↔OT, sin relación con tramos.
4. **La marca exigida** (`brand_locked` + chip naranja de reemplazo consciente) —
   debe heredarse a todos los tramos de la línea.
5. **Los tres slots como límite duro** de cotización. El modelo habla de
   "proveedores cotizados" sin cardinalidad. Si sigue siendo 3, el unique se
   re-key; si es N, cambia también el layout de la grilla.

**Supuestos del código en conflicto directo**

- `uq (case_id, line_id, slot)` y `uq (case_id, line_id)` — **bloqueo físico**.
- `approveOrder`: `quantity_approved = ln.qty_total` (la orden se lleva todo).
- `purchase_approval_lines` sin columna de cantidad.

---

## Punto 2 · Indexación de la referencia

**Se conserva tal cual**

- El **snapshot** `ref_unit_price_ars` como precio congelado del origen. El modelo
  no lo toca: agrega una función encima.
- `ref_price_date`, `ref_currency`, `ref_usd_rate`, `ref_unit_price_usd` como
  trazabilidad.
- `lib/money` como única conversión de neto.
- El patrón de **parámetro por organización** de `org_price_aging_settings`
  (mig 054) como precedente de forma, no como tabla a extender: el índice tiene
  otra cardinalidad (una fila **por mes**).
- El patrón de **fuente viva con degradación** de `getLiveUsdRate` (flag
  `available` + fallback + chip): es el precedente exacto para "índice vencido".

**Se transforma**

- `isOverCotizado(value, cotizado)` pasa a recibir la **referencia vigente**
  (`ref × coeficiente`) en lugar de `ref`. Es **un solo punto de cambio** —
  fuente única en `caseShared` — y de ahí se propaga a `ItemGridRow`,
  `computeStrategyAggregate`, `StrategyStage` y el dashboard de Gerencia.
- `computeStrategyAggregate` recibe `unitPriceCotizado` ya indexado.

**Nuevo (no existe nada de esto hoy)**

- Tabla de serie mensual del índice: `(organization_id, index_code, period_month,
  value, published_at, loaded_by, note)`, RLS por organización, publicada a
  realtime, con auditoría de carga.
- `lib/priceIndex.ts` como fuente única: `coefficient(baseMonth, appliedMonth,
  series)`, `latestPublished(series)`, estado `vencido`. Escalón mensual, sin
  interpolación diaria, sin mes de gracia, **sin extrapolar**.
- **Mes base en la solicitud**: `purchase_cases.base_index_month`, poblado al crear
  el caso desde la transición de OT que corresponda, con override manual.
- **Coeficiente como atributo del tramo** — *regla CORREGIDA por el usuario
  (2026-08-13, tanda A; anula la versión original "se calcula al cotizar")*: el
  tramo **en cotización** usa el coeficiente **VIVO** de la solicitud (no se
  persiste; cambiar código/modo/mes base/valor recalcula toda la planilla viva al
  instante). Se **SELLA en la transición de ENVÍO a aprobación** (mig 070:
  `index_code/mode/coefficient/base_month/applied_month/base_value/applied_value/
  sealed_at`) para que Gerencia revise un número quieto. Devuelto o anulado ⇒ el
  sello se descarta y el tramo vuelve a vivo. Aprobado/pagado ⇒ nunca se
  recalcula. **Precedente idéntico ya en la app:**
  `purchase_approvals.usd_rate_at_approval` (dólar del momento congelado en la
  aprobación) y `purchase_item_selections.fixed_at/fixed_by`.

**Queda obsoleto**

- Nada se elimina. Pero el `projectionCoefficient` de `org_price_aging_settings`
  (hoy 1.0 placeholder, pendiente §5.2 #7 "definir la fórmula: inflación/USD/CAC")
  **se superpone conceptualmente** con el índice CAC. Son dos coeficientes
  distintos con el mismo nombre coloquial y hay que separarlos por escrito:
  - `projectionCoefficient` = envejecimiento de un **precio del catálogo** dentro
    de la ventana T1..T1+T2, aplicado **al elegir** el precio de referencia.
  - Coeficiente CAC = actualización de la **referencia ya congelada** de una
    solicitud, aplicado **después** del congelado.
  Si esto no se declara, la próxima sesión va a intentar resolver el pendiente #7
  con CAC y va a aplicar el índice dos veces.

**Funcionalidad valiosa que el diseño nuevo NO menciona**

- El **panel de configuración de OT** para T1/T2/coeficiente **no existe**
  (`CURRENT_STATE` §5.2 #6). El índice CAC necesita un punto de carga manual: o se
  construye ese panel, o el índice queda sin UI de alta.

**Supuestos del código en conflicto directo**

- **USD.** `agedMaturity` da a un precio USD **sólo 2 estados** (Actualizado →
  Desactualizado) y **nunca** le aplica coeficiente, con la razón escrita en
  `lib/priceAging` y en MP §3.4/§5: *"su peso ya se deriva del dólar oficial vivo —
  sería doble ajuste"*. El modelo nuevo dice explícitamente que el CAC **sí** corre
  sobre los ítems USD. **Manda el modelo objetivo**, pero hay que declararlo como
  excepción y ser preciso en la mecánica: la referencia USD de una línea ya quedó
  **pesificada** al congelar (`ref_unit_price_ars` con `ref_usd_rate`). El CAC corre
  sobre ese peso congelado. Lo que **no** se debe hacer es re-convertir con dólar
  vivo *y* además aplicar CAC — eso sí sería doble ajuste, y hoy el código tiene
  ambos ingredientes a mano.
- **Mes base.** No existe ninguna columna con ese sentido. Lo más cercano es
  `budget_revisions.usd_rate_at_send` (dólar congelado al enviar) y la bitácora
  `revision_status_events`. **Requiere decisión** (ver FASE 3).

---

## Punto 3 · Stock

**Se conserva tal cual**

- Nada: **el concepto no existe en el modelo de datos**. No hay tabla de stock, ni
  origen, ni distinción entre "valor" y "salida de caja". Pañol está declarado en
  la navegación pero sin pantalla ni datos (`CURRENT_STATE` §2.6).

**Se transforma**

- El tramo gana `origin` (`stock` | `compra`) y la valorización se resuelve en el
  tramo: precio del proveedor elegido en ese mismo tramo; si el tramo es
  enteramente stock y no hay proveedor cotizado, cae a la **referencia vigente
  indexada**.
- Los totales de la solicitud se parten en **dos números que hoy son uno solo**:
  "sale de caja" y "valor de stock aplicado". Gerencia aprueba únicamente el
  primero.

**Queda obsoleto**

- El supuesto implícito de que **todo ítem aprobado se pide a un proveedor**.
  Concretamente:
  - `createPurchaseOrder` exige `approval_id` de una orden aprobada y genera
    `purchase_order_items` — un tramo stock no genera pedido.
  - `derivePedidoStage` / `deriveOrderState` miden el avance por pedidos.
  - `SummaryStage` cuenta "ítems con compra pagada **de** N" — un ítem resuelto
    100 % por stock nunca llegaría a contarse.
  El avance del ítem pasa a derivarse de **tramos resueltos**, no de pedidos.

**Funcionalidad valiosa que el diseño nuevo NO menciona**

- No hay **descuento de inventario**: el tramo stock es una **declaración**, no un
  movimiento. Conviene dejarlo escrito para que una sesión futura no asuma que
  Compras B ya lleva stock. El día que exista Pañol, el tramo stock será el punto
  de enganche.

**Supuestos del código en conflicto directo**

- Todo el circuito Orden → Pedido → Pago → Llegada asume salida de caja.
- `orderRealTotal` y `SummaryStage` no distinguen valor de erogación.

---

## Punto 4 · Flujo de órdenes — se elimina la repartición posterior

**Se conserva tal cual (el modelo lo pide explícitamente y el código está sano)**

- `purchase_orders` / `_items` / `_arrivals` / `_invoices` completos.
- **Entregas parciales del proveedor**: `purchase_order_arrivals` con validación
  contra lo que falta llegar y **siempre reversibles** (delete restituye).
- El tablero de carriles Pago → Facturas → Envío → Listo, `orderItemDueDate`, la
  cuenta regresiva, la resolución `cancelado`/`devuelto` por ítem, las facturas
  asociables a ítem o a pedido.
- La **anulación de una orden aprobada** (`annulOrder`): sólo sin pedidos, motivo
  obligatorio, devuelve al saldo (hoy: la línea entera; mañana: el tramo).
- El PDF de la orden como documento de aprobación.
- El naming del pedido por su contenido (`orderDisplayName`).

**Se transforma**

- La pestaña 3 (`OrdersListStage`) se reconvierte en **revisión y armado del
  paquete previo al envío a Gerencia**. Hoy ese armado vive en la pestaña 2
  (switches de `StrategyStage` + `requestOrderApproval(scopeLineIds)`), así que
  esto **mueve una función de la 2 a la 3** y deja la 2 como comparación y
  selección pura.
- La generación de pedidos deja de preguntar cantidad: es 1:1 con los tramos
  aprobados de la orden, **agrupables por proveedor**.

**Queda obsoleto**

- `pendingToOrder` y la columna "A pedir" de `OrdersListStage`.
- La validación `qty > pending` de `createPurchaseOrder`
  ([actions.ts:978-985](app/dashboard/compras-b/actions.ts#L978-L985)).
- Los rótulos "restan / todo pedido" del encabezado del bloque de orden como
  medida de repartición (pasan a medir "pedido al proveedor / falta pedir por
  proveedor", que es otra cosa).

**Funcionalidad valiosa que el diseño nuevo NO menciona y se perdería si se
ejecuta literalmente**

1. **La partición POR PROVEEDOR** (no por cantidad): hoy una orden con 3
   proveedores genera 3 pedidos desde la misma pantalla, con selección por grupo y
   dos vistas (por categoría / por proveedor). "Lo aprobado se compra completo" no
   contradice esto — pero si se borra la pantalla entera, se pierde.
2. **Un pedido puede mezclar ítems de órdenes distintas**
   ([actions.ts:960-973](app/dashboard/compras-b/actions.ts#L960-L973): el pedido
   cuelga de la orden sólo si todos sus ítems vienen de una sola). Es útil (mismo
   proveedor, dos órdenes, un solo pedido) y el modelo no dice nada al respecto.
3. **La autorización urgente** (`setUrgentAuthorization`) — permite operar sin OK
   formal de Gerencia. No mencionada.
4. **`purchase_consultations`** (target `gerencia` | `oficina_tecnica`): la tabla
   para "recibir comentarios de Gerencia y de OT antes de la aprobación" **ya
   existe** desde la 014, con muy poco uso en UI. Es el candidato natural del nuevo
   paso de revisión y no hay que inventar nada.

**Supuestos del código en conflicto directo**

- La repartición post-aprobación es una **pantalla completa**, no una opción.
- `ORDER_OPERATIVE_STATUSES = ['strategy_approved', 'tracking']` — mezcla un estado
  legacy con el vigente.

---

## Punto 5 · Reprecio al pagar — cambio de rol

**Se conserva tal cual**

- `purchase_order_items.real_unit_price_ars` y su semántica `null = se mantuvo lo
  aprobado`.
- `real_supplier_name` por ítem y la señal "≠ aprobado".
- La reversibilidad ("Deshacer pago" conserva los reprecios).
- Las facturas como adjuntos asociables a ítem o pedido.
- `orderRealTotal` como fuente del costo real.

**Se transforma**

- El momento de pago pasa de "guardar y marcar pagado" a **confirmación explícita**:
  "¿se respetó el precio aprobado?". Sí → un click, sin fricción. No → precio real
  + ~~**motivo obligatorio**~~.
  > **ANULADO por el master prompt de T7 (2026-08-16):** el motivo está DISPONIBLE
  > pero **NO es obligatorio** — no se bloquea el pago, no se marca error, no se
  > insiste. Lista corta para agrupar + texto libre para el caso raro.
- Columnas nuevas: `reprice_reason` (+ `reprice_reason_text`). Precedente de forma:
  `selection_reason_code` y el par `reason` / `reason_text` de
  `purchase_item_selections`.
- El desvío deja de contar como desempeño de compra.

**Queda obsoleto**

- El default silencioso: hoy el input arranca con el precio aprobado y guardar sin
  tocar nada equivale a "se respetó". Deja de ser implícito.
- `purchase_orders.real_total_ars` (diferencia simplificada por pedido, ya marcada
  legacy en `CURRENT_STATE` §3.6, todavía escrita por `updateOrderMeta` y usada como
  fallback de impresión). Con el desvío por ítem formalizado, se retira.

**Funcionalidad valiosa que el diseño nuevo NO menciona**

- **El proveedor real por ítem** (`real_supplier_name`, mig 067). El modelo habla
  sólo de precio. Comprarle a otro proveedor es también un desvío y ya está
  registrado: conviene que entre en el mismo gesto de confirmación.
- **La deuda #13** (`CURRENT_STATE` §5.3): un ítem resuelto como **devuelto** sigue
  sumando a valor pleno en `orderRealTotal` y en el Resumen. Con el reprecio como
  registro formal de desvío, esto pasa de deuda tolerable a error de reporte.

**Supuestos del código en conflicto directo**

- **IVA: no existe en el modelo.** `purchase_quote_options` guarda
  `unit_price` + `discount_pct` → `net_price_ars`, sin ningún campo que declare si
  el número lleva IVA. Las facturas son adjuntos (archivos), no montos. El modelo
  nuevo exige que "todo el circuito de comparación opere SIN IVA" y que se compare
  "el renglón de material neto", no el total de factura. **Hoy no hay nada que
  comparar contra la factura** — y, más importante, **nada garantiza que los
  precios cargados sean netos sin IVA**. Es una regla de captura de datos, no de
  cálculo: requiere declararla y verificar cómo se vienen cargando.
- El desvío está hoy **mezclado** en el indicador de Compras B (ver punto 7).

---

## Punto 6 · Herencia de proveedores entre tramos

**Se conserva tal cual**

- `purchase_quote_options.price_date` — **ya es** el dato de antigüedad que el
  modelo pide mostrar ("cotizado hace N meses"). No hace falta columna nueva.
- `priceAgeDays` de `lib/priceAging` — la aritmética de edad ya está resuelta.
- El `SlotEditor` con borradores en memoria y maximizar/minimizar por click.

**Se transforma**

- Al abrir un tramo nuevo sobre una línea con tramos previos, se **copian**
  proveedores y precios del tramo anterior en estado `heredado`.
- `requestOrderApproval` gana un gate: rechaza mientras existan heredados sin
  validar en las líneas tildadas. Precedente exacto: hoy ya rechaza tildadas sin
  proveedor seleccionado con mensaje legible
  ([actions.ts:200-203](app/dashboard/compras-b/actions.ts#L200-L203)).

**Nuevo**

- `inherited_from_option_id` + `validated_at` (o `origin: 'inherited' | 'quoted'`)
  en `purchase_quote_options`.
- Dos vías equivalentes de validación: confirmación explícita de la línea, o
  escritura de un precio nuevo encima (que la convierte en cotización del tramo).

**Queda obsoleto**

- Nada.

**Conflicto de criterio a declarar**

- El modelo dice **"sin umbrales de tiempo"** para el heredado. La app tiene un
  criterio canónico de envejecimiento con umbrales (`agedMaturity`, T1/T2) y una
  regla dura de "un mismo estado = misma señal visual" (MP §5). Por lo tanto: el
  precio heredado **no debe usar los tonos de madurez del catálogo** (verde/ámbar/
  rojo), porque no es un precio del catálogo ni compite en esa competencia. Es un
  eje visual propio (ver FASE 5.d). Esto es una excepción intencional a §5 y hay que
  dejarla escrita, o el guardián la va a marcar como desvío.

**Funcionalidad valiosa que el diseño nuevo NO menciona**

- La **marca exigida** (`brand_locked`) y el chip naranja de reemplazo consciente:
  al heredar, ¿se hereda también el `alt_brand` (el reemplazo aprobado en el tramo
  anterior)? Si sí, el reemplazo consciente deja de ser consciente.

---

## Punto 7 · Separación de indicadores

**Hallazgo principal: hoy están cruzados, no sólo mezclados.**

| Vista | Qué muestra hoy | A qué eje pertenece |
|---|---|---|
| Compras B · pestaña 5 (`SummaryStage`) | Total aprobado · Costo real pagado · **Adicional vs congelado** · ítems con compra pagada | **Rentabilidad** (Gerencia) |
| Gerencia (`ComprasBApprovalDashboard`) | Comparación de las **4 estrategias**, "Total estrategia", ahorro/sobrecosto, `applyAutoRule` desde el dashboard | **Desempeño de compra** (Compras B) |

**Se conserva tal cual**

- `computeStrategyAggregate` como motor de cálculo (los números están bien; el
  problema es dónde se muestran).
- El PDF de la orden y los exports.

**Se transforma**

- **Compras B** pasa a ver: avance de ítems (saldo / tramos resueltos),
  comparación contra la **referencia vigente indexada**, mejora/sobrecosto **del
  tramo**.
- **Gerencia** pasa a ver: monto cotizado original · monto indexado vigente · monto
  realmente gastado · desvíos de pago · evolución por período.

**Queda obsoleto**

- El bloque "Adicional vs congelado" como KPI propio de Compras B.
- El selector de 4 estrategias **como herramienta de aprobación** de Gerencia.

**Supuesto del código en conflicto directo**

- Gerencia hoy puede **aplicar una estrategia y aprobar con ella** en el mismo
  gesto ([ComprasBApprovalDashboard.tsx:279-289](app/dashboard/gerencia/ComprasBApprovalDashboard.tsx#L279-L289)):
  si la estrategia elegida no es la propuesta, primero llama `applyAutoRule` y
  después `approveOrder`. Es Compras B decidiendo desde Gerencia. El punto 4 del
  modelo (Gerencia comenta antes de aprobar, Compras rearma) sugiere que esto
  desaparece — pero **no lo dice**, y quitarle a Gerencia esa potestad es una
  decisión de producto, no de refactor. **Requiere decisión.**

---

## Punto 8 · Visibilidad de control

**Se conserva tal cual**

- La banda de KPIs de `CasePanel` como lugar de la cabecera.
- El patrón visual del **dólar oficial** en el `HelpGadget` de Compras A (número
  grande + sparkline + variación de 30 días) y el chip "Dólar ref." de la revisión
  congelada: es exactamente el patrón para "índice del mes / % acumulado".

**Se transforma**

- Cabecera de la solicitud: **mes base · mes del índice vigente · % acumulado
  aplicado**, con estado del índice (al día / vencido).
- Por ítem: referencia original junto a la indexada (ver FASE 5.e — **sin duplicar
  columnas**).

**Nuevo**

- El estado "índice vencido" con aviso y coeficiente congelado. Reusa el patrón de
  degradación de `getLiveUsdRate` (`available: false` → se muestra el último dato
  con señal, no se extrapola).

**Queda obsoleto**

- Nada.

---

# FASE 3 — Riesgos y decisiones abiertas

## 3.1 Riesgos de la migración

### Datos que quedarían huérfanos o mal interpretados

1. **`purchase_approval_lines` sin cantidad.** Al introducir tramos, cada línea
   aprobada necesita un tramo retroactivo con `qty = quantity_approved`. El
   backfill idempotente de la mig 065 (Orden 01 retroactiva) es el precedente
   exacto de forma.
2. **`enforce_approved_price_immutable` bloquea el backfill.** El trigger prohíbe
   el UPDATE de `quantity_approved` (y de casi todo el snapshot). Cualquier
   migración que quiera reescribir cantidades aprobadas fallará con
   `check_violation`. Salidas: escribir sólo en tablas nuevas, o
   `alter table … disable trigger` dentro de la migración y re-habilitarlo (con la
   excepción declarada en el encabezado del archivo).
3. **Órdenes con repartición parcial ya hecha.** Si existe algún
   `purchase_order_items.qty_ordered < quantity_approved`, ese estado **es
   imposible de representar** en el modelo nuevo (lo aprobado se compra completo).
   Dos backfills posibles: un tramo por cada `purchase_order_item` (fiel a lo que
   pasó), o un tramo por el total con el remanente anulado. **Hay que contar los
   datos antes de elegir** — es la razón de la tanda T0.
4. **Líneas legacy con `line_id = null`** en options/selections/approved items
   (pre-059). El backfill de `caseFreeze` las re-keyea sólo si son directas. Al
   agregar `segment_id`, esas filas quedan con línea nula **y** tramo nulo.
5. **`purchase_orders.real_total_ars`, `real_supplier_id/name`, `budget_item_id`
   en options/selections/approved, `purchase_tracking_events`, `tracking_status`,
   `purchase_kind`, estados `strategy_*`**: pasivo legacy ya identificado en
   `CURRENT_STATE` §3.6 que este rediseño es la ocasión de podar.

### Cálculos que cambiarían de resultado sobre registros ya creados

6. **El sobrecosto/mejora de TODAS las líneas existentes cambia** al pasar de
   `ref` a `ref × coef`. Con la serie CAC cargada desde el mes base real, una orden
   aprobada hace seis meses pasaría retroactivamente de "sobrecosto" a "mejora".
   **Mitigación obligatoria:** el coeficiente es atributo del tramo; los tramos
   backfilleados de órdenes ya aprobadas nacen con **coeficiente 1.0**. El pasado
   no se reinterpreta. Sólo los tramos nuevos consultan el índice.
7. **`SummaryStage` y `orderRealTotal` sobre ítems devueltos** (deuda §5.3 #13):
   siguen sumando a valor pleno. Al formalizar el desvío, el número deja de ser
   "aproximado" y pasa a ser incorrecto.
8. **`caseFreeze` no re-congela** casos existentes (es idempotente). Los casos
   viejos no tendrán `base_index_month` hasta que se los backfillee o se los
   complete a mano.

### Escala y verificación

9. **Volumen.** La page de Compras B ya toca 17 tablas en un `Promise.all` sin
   scope-down (deuda §5.4 #16). Tramos multiplica las filas de options/selections
   por N tramos. `fetchAllRows` cubre el cap de 1000 de PostgREST, pero el payload
   por caso crece linealmente.
10. **E2E.** Los 12 specs ya estaban desactualizados; este rediseño los invalida
    definitivamente en Compras B y Gerencia. No se pierde cobertura viva — pero
    tampoco hay red de seguridad para la migración.
11. **Paridad local ↔ remoto** (CLAUDE.md §11.1): cada migración de este plan se
    aplica a local **y** remoto en el mismo cierre, esquema **y** tracking.

## 3.2 Decisión abierta que requiere propuesta — COMPRA POR ENCIMA DE LO APROBADO

**Caso:** se aprueban 1.000 m de cable, el proveedor vende sólo bobina de 5.000 m y
conviene comprarla entera. 1.000 m son de la obra; 4.000 m no lo son y deben
quedar como stock general. Si el excedente se imputa a la obra, la rentabilidad de
Gerencia queda invalidada.

### Qué permite hoy la estructura

**Nada. Está explícitamente prohibido en tres capas:**

- `createPurchaseOrder` rechaza `qty > pending + 1e-9`
  ([actions.ts:982](app/dashboard/compras-b/actions.ts#L982)).
- `addOrderArrival` rechaza recibir más de lo pedido
  ([actions.ts:1205](app/dashboard/compras-b/actions.ts#L1205)).
- `orderRealTotal` imputa **todo** `qty_ordered` al costo; no existe ninguna
  cantidad "comprada pero no imputable".

Y no existe entidad de stock general (Pañol declarado, sin construir).

### Qué haría falta

Separar **cantidad comprada** de **cantidad imputada a la obra** — dos números que
hoy son uno solo (`qty_ordered`). Todo lo demás se deriva de esa separación.

### Alternativas

**A · Excedente como cantidad no imputable dentro del mismo tramo.**
Columna `qty_surplus` en el ítem de pedido: se compra `qty + qty_surplus`, se
imputa `qty`. *Consecuencias:* mínimas partes móviles, cero entidades nuevas, el
saldo del ítem no se ensucia. Pero el excedente queda como número huérfano: se
registra el costo y no tiene destino, porque no hay a dónde mandarlo. Riesgo alto
de que se convierta en un dato que nadie mira.

**B · Tramo de excedente explícito, con destino `stock_general`.**
Un segundo tramo marcado como no-imputable, que viaja en el mismo pedido, no suma
al saldo del ítem ni al costo de la obra, pero **sí** al monto que sale de caja.
*Consecuencias:* es lo más honesto contablemente — la plata salió de esta compra —
y reutiliza toda la mecánica del tramo (cotización, coeficiente, pedido, llegada,
pago). Exige que el modelo distinga formalmente **"sale de caja" ≠ "costo de la
obra"**, distinción que el punto 3 (stock) ya necesita en la dirección inversa
(stock: valor sin salida de caja; excedente: salida de caja sin valor de obra).
Con esa distinción hecha una sola vez, los dos casos se resuelven con el mismo
mecanismo.

**C · Dos pedidos separados** (obra / stock general) contra la misma factura.
*Consecuencias:* máxima limpieza contable, peor operación: el proveedor entrega
una bobina y las llegadas hay que partirlas artificialmente en dos pedidos. Rompe
la correspondencia 1:1 entre pedido y entrega física.

**D · Diferir.** Mantener la prohibición actual hasta que exista Pañol.
*Consecuencias:* es el estado de hecho — el usuario compra la bobina y lo registra
fuera del sistema. Ningún costo de desarrollo, ningún riesgo, y el problema real
sigue sin resolverse.

### Observación para decidir (no es la decisión)

**A, B y C dependen de una pregunta previa: ¿el sistema va a llevar registro de
stock general, o no?**

- Si **sí** (aunque sea a futuro con Pañol): **B** es la única que deja el
  excedente enganchado a algo, y comparte mecanismo con el punto 3 del modelo. El
  trabajo extra sobre B es la distinción "caja vs obra", que el punto 3 exige de
  todos modos.
- Si **no**: **D** es lo coherente, y el excedente se registra a lo sumo como nota
  en el pedido. **A** sin destino es lo peor de los dos mundos: paga el costo de
  implementación y produce un número que no alimenta nada.

No la implemento ni la doy por decidida.

## 3.3 Puntos subespecificados — preguntas cerradas

**Índice y mes base**

1. ¿Qué transición de OT define el `mes base`: `aprobada_para_enviar`,
   `enviada_cliente` (donde ya se congela `usd_rate_at_send`), `aceptada_cliente`,
   o la fecha del snapshot comercial?
2. ¿El índice es por organización o global al sistema? ¿Un solo `index_code`
   ("CAC materiales") o la tabla nace preparada para varios?
3. ¿Dónde se carga el índice a mano? (Hoy no existe panel de administración; el de
   `org_price_aging_settings` tampoco — pendiente §5.2 #6.)
4. ¿"Índice vencido" es cuántos meses sin publicar? ¿Un mes de atraso ya avisa?
5. Un tramo cotizado en marzo que recién se aprueba en junio: el coeficiente NO se
   recalcula (decidido). ¿Se **avisa** que el coeficiente del tramo quedó atrás del
   vigente, o queda mudo?
6. ¿El coeficiente CAC y el `projectionCoefficient` de `org_price_aging_settings`
   son la misma cosa (y el pendiente §5.2 #7 se cierra con CAC), o son dos
   coeficientes distintos que conviven?

**Tramos y stock**

7. ¿Un tramo puede mezclar stock y compra, o son siempre tramos separados? (El
   modelo dice `origen (stock | compra)` en singular, pero después dice "si el
   tramo es **enteramente** stock", lo que sugiere que podría no serlo.)
8. ¿El tramo stock pasa por aprobación de Gerencia con monto 0, o se confirma en
   Compras B sin pasar por la orden?
9. ¿Sigue habiendo un máximo de 3 proveedores cotizados por tramo, o pasa a N?
10. ¿El `alt_brand` (reemplazo consciente de marca exigida) se hereda al tramo
    nuevo, o el reemplazo se vuelve a decidir?

**Órdenes y pedidos**

11. ¿Un pedido puede seguir agrupando tramos de **órdenes distintas** del mismo
    proveedor, o queda 1 orden → N pedidos por proveedor?
12. El nuevo paso de revisión de la pestaña 3: ¿reusa `purchase_consultations`
    (target gerencia/OT, ya existe) o es un mecanismo nuevo?
13. ¿Gerencia conserva la potestad de **aplicar estrategias** al aprobar, o pasa a
    sólo aprobar / devolver / comentar?
14. ¿La autorización urgente (`setUrgentAuthorization`) sobrevive al rediseño?

**Pago e IVA**

15. ¿"Sin IVA" implica un campo nuevo en las cotizaciones, o es una regla declarada
    sobre precios que ya se cargan netos? ¿Cómo se vienen cargando hoy?
16. ¿El motivo de desvío de pago es lista cerrada (como `selection_reason_code`) o
    texto libre?
17. ¿El **proveedor real distinto** al aprobado también exige motivo, o sólo el
    precio?
18. Un ítem **devuelto**: ¿deja de sumar al costo real (deuda §5.3 #13)? ¿Se
    reporta como desvío?

**Indicadores**

19. ¿"Evolución por período" en Gerencia es por mes calendario, por orden, o por
    tramo?
20. ¿El desempeño de compra de Compras B se mide por tramo, por ítem o por
    solicitud?

---

# FASE 4 — Plan de implementación por tandas

Ordenado por dependencia. Cada tanda deja el área **funcional y verificable**.
Validación base de todas (CLAUDE.md §5): `npm run build` · `npm run lint` ·
`tsc --noEmit` · `npm run lint:criterio` + evidencia funcional. Toda migración se
aplica a local **y** remoto en el mismo cierre, esquema + tracking (§11.1).

---

### T0 · Terreno firme *(sin código, sin migración)*

**Alcance.** Inventario real de datos de Compras B: cuántas solicitudes, líneas,
órdenes aprobadas, pedidos, y —crítico— **cuántos `purchase_order_items` tienen
`qty_ordered < quantity_approved`** (repartición parcial ya ejecutada) y cuántas
filas legacy quedan con `line_id = null`. Cerrar las 20 preguntas de FASE 3 §3.3 y
la decisión del excedente §3.2.

**Archivos.** Ninguno. Consultas de sólo lectura contra el local levantado.

**Validación.** Tabla de conteos + respuestas escritas. Sin esto, el backfill de T2
se diseña a ciegas.

---

### T1 · Índice CAC — serie, coeficiente y mes base *(aislada; no cambia ningún cálculo)*

**Alcance.** La infraestructura del índice, **sin conectarla a ninguna
comparación**. El área sigue funcionando exactamente igual.

**Migración.** Tabla de serie mensual `(organization_id, index_code, period_month,
value, published_at, note, loaded_by, loaded_at)` con unique
`(organization_id, index_code, period_month)`, RLS `is_org_member`, publicada a
`supabase_realtime`. Columna `purchase_cases.base_index_month` (nullable) +
`base_index_month_override` o marca de origen.

**Archivos.** `lib/priceIndex.ts` (fuente única: `coefficient`, `latestPublished`,
estado vencido) · punto de carga manual (a definir en T0 pregunta 3) ·
`caseFreeze`/`ensurePurchaseCase` para poblar el mes base al crear la solicitud.

**Validación.** Cargar 6–8 meses de serie; un panel de sólo lectura muestra el
coeficiente base→vigente y el estado del índice; probar el caso "vencido" (no
extrapola, avisa). Ningún número de la planilla cambia.

---

### T2 · El TRAMO *(migración estructural + backfill — la tanda pesada)*

**Alcance.** La unidad de trabajo pasa de línea a tramo. El ítem muestra saldo.

**Migración.** `purchase_case_line_segments` (`line_id`, `qty`, `origin`,
`index_coefficient`, `index_base_month`, `index_applied_month`, `status`,
timestamps, RLS, realtime) · `segment_id` aditivo en `purchase_quote_options` y
`purchase_item_selections`, con unique nuevos `(case_id, segment_id, slot)` /
`(case_id, segment_id)` y baja de los unique por línea · `segment_id` + `qty` en
`purchase_approval_lines` · `segment_id` en `purchase_approved_items` ·
**backfill idempotente**: un tramo por línea con opciones o aprobación, `qty` según
lo decidido en T0, **coeficiente 1.0** (el pasado no se reinterpreta). Atención al
trigger `enforce_approved_price_immutable`.

**Archivos.** `types.ts` · `caseShared.ts` (saldo derivado, lock por tramo) ·
`ordersShared.ts` · `actions.ts` (`saveQuoteOption`, `setItemSelection`,
`applyAutoRule`, `applyEquilibrioRule`, `clearCaseSelections`,
`requestOrderApproval`, `approveOrder`, `annulOrder`, `getCaseData`) ·
`lib/compras-b-strategy.ts` · `PricingStage` / `ItemGridRow` / `SlotEditor` /
`StrategyStage` · `ComprasBApprovalDashboard`.

**Validación.** Un ítem del caso demo cotizado y aprobado en **dos tramos
sucesivos**, con el saldo correcto en cada paso; los casos preexistentes se ven y
se comportan igual que antes; Optimistic UI intacto en cada mutación.

---

### T3 · Referencia indexada + visibilidad de control

> **Absorbida por T2.** El pedido de ejecución de T2 exigió que al mover el mes
> base o el valor del índice **todos los precios de referencia indexados de los
> ítems vivos se actualicen en pantalla sin recarga**; sin la referencia indexada
> en la grilla ese requisito no tiene sobre qué actuar. Entró completa dentro de
> T2 (fila con indexado arriba + original con su mes debajo, comparación contra
> el indexado en Compras B y en el dashboard de Gerencia, total de la línea
> sumado tramo por tramo con el coeficiente de cada uno). Lo único de T3 que NO
> entró es el rediseño de las tarjetas de Gerencia, que está fuera de alcance por
> decisión del usuario.

**Alcance.** El coeficiente entra en el cálculo. Puntos 2 y 8 del modelo.

**Migración.** Ninguna (T1 y T2 ya dejaron las columnas).

**Archivos.** `caseShared.ts` (`isOverCotizado` / `isUnderCotizado` reciben la
referencia vigente — un solo punto) · `lib/compras-b-strategy.ts`
(`computeStrategyAggregate`) · `CasePanel` (cabecera: mes base · mes vigente · %
acumulado · estado del índice) · `ItemGridRow` (original + indexada sin columna
nueva, FASE 5.e) · `ComprasBApprovalDashboard`.

**Validación.** Con coeficiente 1,15 la fila muestra ambos números y el sobrecosto
se mide contra el indexado; los tramos backfilleados (coef 1.0) no cambian de
color; el total de cabecera cuadra con la suma de filas.

---

### T4 · Herencia de proveedores entre tramos

> **EJECUTADA (2026-08-13)**, en la misma tanda que la corrección del ciclo de
> vida del coeficiente (Parte A, mig 070) y el blindaje del índice (Parte B).
> La migración real fue más chica que la prevista: una sola columna
> `purchase_quote_options.inherited_pending` (mig 071) — la antigüedad sale de
> `price_date`, que viaja intacto en la copia, así que no hicieron falta ni
> `inherited_from_option_id` ni `validated_at`. La herencia copia del ÚLTIMO
> tramo con cotizaciones; la selección NO se copia. Gate en
> `requestOrderApproval` + botón bloqueado con motivo en `FlowPanel` + las
> reglas automáticas excluyen heredados pendientes. Reflejo optimista de la
> copia al abrir el tramo (mismas filas que insertará el server).

**Alcance.** Punto 6 completo.

**Migración.** `inherited_pending` en `purchase_quote_options` (mig 071).

**Archivos.** `actions.ts` (copia al abrir tramo; validación por confirmación o por
escritura; gate en `requestOrderApproval`) · `ItemGridRow` (estado heredado
atenuado/itálica + edad desde `price_date` + Confirmar de un click) · `FlowPanel`
(bloqueo con motivo) · `CasePanel` (set de tramos con heredados pendientes).

**Validación.** Abrir tramo 2 sobre un ítem con tramo previo → aparecen los
proveedores heredados con "cotizado hace N meses"; intentar enviar a aprobación →
rechaza con conteo; validar uno y sobrescribir otro → envía.

---

### T5 · Stock como tramo

> **EJECUTADA (2026-08-16).** El modelo final difiere del plan original en dos
> puntos que el master prompt de la tanda fijó: (1) el stock NO es un tramo
> aparte — `qty_stock` convive con `qty_buy` en el MISMO tramo (ya venía de la
> mig 069); (2) su **valorización sigue el ciclo vivo/sellado del coeficiente**
> (mig 072: `stock_unit_value_ars` sellado en `sealSegmentIndex` al enviar,
> descartado al devolver/anular). Declaración en un gesto en la fila (input de
> total + "+ stock" al hover). CAJA vs VALOR separados y etiquetados en el
> Elegido y en el bloque de decisión de Gerencia; nunca sumados. Un tramo
> enteramente de stock recorre el mismo circuito con caja 0 (`approveOrder`
> aprueba sin snapshot de compra).
> **Corrección del usuario (T6.A, 2026-08-16):** la interpretación original de
> esta tanda ("enviar exige proveedor también para tramos de stock") quedó
> ANULADA — un tramo enteramente de stock se envía SIN proveedor y se valoriza
> a la referencia indexada; el proveedor sólo es obligatorio con cantidad a
> comprar > 0.

**Alcance.** Punto 3.

**Migración.** `stock_unit_value_ars` en `purchase_case_line_segments` (mig 072).

**Archivos.** `actions.ts` (sello de valorización + orden de caja cero) ·
`segments.ts` (`stockUnitValueArs`) · `ItemGridRow` (declaración en la fila +
caja/stock en el Elegido) · `ComprasBApprovalDashboard` (monto a caja a
autorizar + valor de stock aparte).

**Validación.** Un ítem con un tramo mixto: el saldo llega a 0, Gerencia ve el
monto a caja y el valor de stock aparte, el ítem figura como resuelto sin haber
tenido pedido por la parte de stock.

---

### T6 · Flujo de órdenes: sin repartición, pestaña 3 reconvertida

> **EJECUTADA (2026-08-16)**, junto con la corrección T6.A (stock sin
> proveedor). Sin migración. La pestaña 3 quedó en dos zonas: arriba el
> **PAQUETE a enviar** (`PackageReviewPanel`: tramos listos con stock/compra,
> proveedor o "a referencia indexada", caja por fila, valor ref. y Δ; totales
> con caja y stock aparte + criterio de valorización; leyenda con código,
> coeficiente y mes base; quitar/reincorporar tramos del envío — local, sin
> perder trabajo — y enviar) y debajo las órdenes aprobadas que generan
> pedidos. `createPurchaseOrder` ya no acepta cantidades: calcula el pendiente
> completo server-side (B.1); `pendingToOrder` se CONSERVA (lo usa el display
> de "Restan" y el derive del pendiente). Estrategia NO dejó de existir como
> armador (los switches siguen acotando el envío); lo que se eliminó ahí es el
> filtro opcional "ocultar ítems sin proveedores" (Parte D: siempre sólo ítems
> con precios). C.4: la mecánica existente de devolución con comentario de
> Gerencia quedó integrada al paquete (el comentario de la última devuelta se
> muestra ahí); los hilos de consulta ya existen en sus vistas propias — no se
> construyó nada nuevo. En Gerencia, "sin selección" sólo bloquea la aprobación
> para tramos que COMPRAN (mismo criterio que el server).

**Alcance.** Punto 4.

**Migración.** Ninguna. (Poda opcional de `real_total_ars` y de los estados
`strategy_*` queda para T9.)

**Validación.** Aprobar una orden y generar pedidos **sin poder cambiar
cantidades**; generar dos pedidos por proveedor desde una misma orden; anular una
orden sin pedidos y ver el saldo del ítem restituido; **entregas parciales del
proveedor siguen funcionando idénticas** (comprar 1000, recibir 600 + 400).

---

### T7 · Reprecio como registro de desvío

> **EJECUTADA (2026-08-16, mig 073).** PagoPanel con confirmación explícita:
> camino rápido "Se respetó — marcar pagado" (un click, no escribe nada por
> ítem) y camino de desvío (precio real + proveedor real + motivo por ítem, que
> aparece sólo cuando el ítem tiene desvío). El **motivo NUNCA es obligatorio**
> (el master prompt de T7 anuló el "motivo obligatorio" de este doc).
> `saveOrderReprices` batchea (sólo filas cambiadas, en paralelo — deuda #14
> saldada) y valida el enum. `cancel_refunded` (una pregunta al resolver
> cancelado/devuelto): con devolución deja de sumar al costo real; sin
> devolución o legacy null sigue sumando — deuda #13 saldada en
> `orderRealTotal`/Resumen. El desvío es línea propia ("Desvío de pago" en el
> Resumen; `orderDeviationTotal`/`deriveSegmentPaidDeviation` tipados para
> Gerencia) y visible en la fila del tramo pagado sin badge de alarma. Único
> cartel "+ IVA" en el total principal de la cabecera del caso. El registro no
> toca tramo/sello/snapshot (inmutables al pagar).

**Alcance.** Punto 5.

**Migración.** `reprice_reason` + `reprice_reason_text` en
`purchase_order_items`.

**Archivos.** `TrackingStage.tsx` (`PagoPanel`: confirmación explícita → camino
rápido sin desvío / camino con precio real + motivo OPCIONAL) · `actions.ts`
(`saveOrderReprices` con validación de motivo; batchear los N updates seriales —
deuda §5.3 #14, es el momento) · `SummaryStage` (el desvío sale del indicador de
Compras B).

**Validación.** Pagar respetando el precio = un click sin fricción; pagar con
desvío persiste precio/proveedor/motivo; deshacer el pago conserva reprecio y
motivo.

---

### T8 · Separación de indicadores

> **EJECUTADA (2026-08-16, sin migración).** Cabecera: card "Total cotizado
> vigente" (indexado tramo a tramo, con peso y el único "+ IVA") + original y
> mes base como secundario. Avance "X de N ítems" por SALDO CERO (sin
> fracciones). Desempeño de compra POR TRAMO (aprobado vs referencia indexada
> con el coeficiente SELLADO, sobre qty_buy; + = sobrecosto), acumulado.
> Resumen (pestaña 5) reescrito como RADIOGRAFÍA: un renglón por tramo
> resuelto agrupado bajo su ítem en orden cronológico, con referencia
> original × coef → indexada + serie/modo/base sellados, desvío de pago con
> motivo (línea propia), caja / valor de stock separados; totales al pie
> (original, vigente, caja gastada, desempeño, desvío, devueltos con/sin
> devolución) y botón "Imprimir resumen" A4 (signo porta el significado,
> sobrevive B/N). Derivación pura y tipada en `resumen.ts`
> (`deriveCaseResumen`) — el dato listo para Gerencia, que NO se tocó (su
> rediseño va en sesión dedicada; la "evolución por período" queda para esa
> sesión).

**Alcance.** Punto 7.

**Migración.** Ninguna.

**Archivos.** `SummaryStage` → desempeño de compra (avance por tramos, mejora/
sobrecosto contra referencia vigente) · `ComprasBApprovalDashboard` + Gerencia →
rentabilidad (cotizado original / indexado vigente / gastado real / desvíos de pago
/ evolución por período).

**Validación.** Ningún indicador de rentabilidad en Compras B y ninguno de
desempeño de compra en Gerencia; los números coinciden con los de T3/T7.

---

### T9 · E2E y poda de legacy

**Alcance.** Reconciliar la suite (que ya venía desactualizada) y limpiar el pasivo.

**Archivos.** `tests/e2e/compras-b*.spec.ts`, `gerencia.spec.ts`, helpers ·
`scripts/clean-e2e-data.mjs` (marcadores para tramos e índice) · poda de
`purchase_orders.real_total_ars`, `real_supplier_id/name`, estados `strategy_*`,
`tracking_status` / `purchase_kind` si siguen sin lector.

**Validación.** Suite verde contra build precompilado (CLAUDE.md §16) y base sin
residuos (§17).

---

**Fuera del plan:** la compra por encima de lo aprobado (§3.2) no tiene tanda
asignada porque depende de una decisión. Si la respuesta es **B**, se inserta entre
T5 y T6 (comparte el mecanismo "caja vs obra" con T5). Si es **D**, no se inserta.

---

# FASE 5 — Interfaz

El riesgo central del rediseño: el tramo multiplica la información en pantalla. La
propuesta se apoya en patrones que la app **ya resolvió**, no en invenciones.

**Restricciones no negociables aplicadas** (DS §1.6, MP §9, DS §7): un `<colgroup>`
único compartido por todas las filas, números `tabular-nums` a la derecha, sin
fuente mono, jerarquía por tamaño y espacio (no por color), tokens semánticos, sin
sobrecarga de badges ni iconografía decorativa.

## 5.a · Un ítem con saldo pendiente y N tramos, sin saturar

**Principio: la fila del ítem NO se convierte en N filas por default.**

- **Fila maestra = el ítem.** Identidad, marca, unidad, **saldo pendiente**
  (protagonista), referencia, y un contador discreto de tramos ("2 tramos") en
  `text-faint`. Sin controles de cotización.
- **Filas hijas = los tramos**, desplegables por chevron, indentadas, **con el
  mismo `<colgroup>`** — nada de tabla anidada: una tabla anidada rompe la
  alineación vertical entre maestra e hijas, que es exactamente lo que DS §1.6
  prohíbe.
- **La zona de cotización (los slots) vive en la fila del tramo abierto, no en la
  maestra.** Como sólo un tramo por ítem está en cotización a la vez, la superficie
  de trabajo **no crece**: es la misma de hoy, movida un nivel.
- **Default de apertura derivado, no recordado:** cerrado si el ítem no tiene saldo
  (todo consumido); abierto si tiene un tramo en cotización.

**Precedentes que se reusan:** `SummaryStage` ya hace ítem + subfilas indentadas
(`pl-8`, `bg-inset/40`); `ItemGridRow` ya despliega filas hijas con `colSpan` (el
editor de slot y el hilo).

```
▾ Cable unipolar 2,5 mm²  ⌐Marca⌐              1.000 m  ·  saldo 400 m      $ …  …
   ├ Tramo 1   600 m   compra    Orden 03 · pagado 14/03/26          $ …   (cerrado)
   ├ Tramo 2   400 m   compra    En cotización     [slot1][slot2][slot3]  [Selección]
```

**Regla de anidación (para no llegar a 4 niveles):** el editor de slot y el hilo
siguen siendo filas `colSpan` como hoy, pero **excluyentes entre sí** y con **un
solo tramo abierto por ítem**.

## 5.b · Tramo cerrado vs aprobado vs en cotización

Sin badges nuevos. Se reusa el vocabulario que ya existe (`LineLock`,
`lineLockLabel`, `sent-texture`, `opacity-55`).

| Estado | Señal | De dónde sale |
|---|---|---|
| **En cotización** | Fila normal, editable; celda de selección en `bg-accent-soft` | Igual que hoy |
| **Aprobado (en Orden N)** | `opacity-55` + `sent-texture` en la zona de slots + `cursor-not-allowed` + chip `Orden 03` | Patrón `LineLock` existente, sin cambios |
| **Cerrado (pagado, inmutable)** | Sin textura, tipografía en `text-muted`, **sin controles**, sello de fecha | Nuevo, mínimo |

**La diferencia entre aprobado y cerrado la da la ausencia de acciones y el sello
de fecha, no un badge más.** Regla dura: **un solo chip por fila de tramo** —
el que dice dónde está (`En cotización` / `Orden 03` / `Pagado 14/03/26`). Nunca
dos.

## 5.c · Stock, compra y saldo sin ambigüedad

Tres reglas, ninguna con badge:

1. **La columna de cantidad de la fila maestra muestra siempre el SALDO** (es la
   pregunta operativa), con el total como dato secundario debajo en `text-faint` —
   el mismo apilado `uni:` / `tot:` que `ItemGridRow` ya usa para el precio.
2. **Cada tramo lleva su cantidad en la MISMA columna**, con un prefijo de origen
   mínimo: ícono `Package` (Lucide, 14px, `text-muted`) para **stock**, **nada**
   para compra. DS §6: el ícono señala lo que pide atención; lo normal no lleva
   ícono.
3. **El monto de un tramo stock va entre paréntesis y en `text-muted`**, con la
   convención declarada una sola vez en el encabezado de la tabla: *"montos entre
   paréntesis = no salen de caja"*. Un solo aprendizaje, cero badges por fila.
   La cabecera de la solicitud separa explícitamente **dos números**:
   **Sale de caja** · **Valor de stock aplicado**.

## 5.d · Precio heredado sin validar vs cotizado en este tramo

**No usar los tonos de madurez del catálogo.** Un heredado no es un precio del
catálogo ni participa de esa competencia; pintarlo de ámbar/rojo violaría "un mismo
estado = misma señal visual" (MP §5). Eje visual propio:

- **Heredado sin validar:** el valor en `text-muted` (no `text-fg`) con borde
  inferior punteado del campo — la señal *"esto todavía no es tuyo"* —, y a su
  derecha, **en la misma fila fija de la grilla de slots**, la edad en `text-faint`:
  `hace 4 m` (desde `purchase_quote_options.price_date`, vía `priceAgeDays`).
- **Validar = un click en la fila.** No modal, no confirmación masiva. Pasa a
  `text-fg` y la edad desaparece. Escribir un precio nuevo encima produce
  exactamente el mismo resultado.
- **El gate se expresa en la barra de acción, no por fila:** el botón "Solicitar
  aprobación" queda deshabilitado con el texto *"3 precios heredados sin validar"*.
  El conteo es la señal; no hace falta un badge en cada fila. Precedente exacto: el
  mensaje que hoy devuelve `requestOrderApproval` para tildadas sin proveedor.

## 5.e · Referencia original vs indexada, sin duplicar columnas

La columna "Precio cot." **ya apila tres líneas** (uni: / USD / tot:). Se aprovecha
esa estructura:

```
uni:   $ 14.680        ← INDEXADA — la que gobierna el sobrecosto. text-fg font-medium
07/25: $ 12.400        ← original con su período. text-faint, 9px
tot:   $ 5.872.000     ← total de la línea a valor vigente. text-faint italic
```

- **Cero columnas nuevas.** El número que manda está arriba y en tinta fuerte; el
  original queda como contexto verificable — que es justo lo que el punto 8 pide
  ("distinguir sobrecosto por transcurso del tiempo de referencia mal cargada").
- **El coeficiente NO se repite por fila** (sería ruido en 200 filas). Vive **una
  sola vez en la cabecera**: `Índice CAC 08/26 · base 07/25 · +18,4 %`, con el
  patrón visual del dólar vivo del `HelpGadget` de Compras A.
- **Excepción con tooltip:** sólo cuando el coeficiente **del tramo** difiere del
  vigente (tramo cotizado hace meses) aparece una marca fina en esa fila — que es
  precisamente el caso que hay que poder ver.
- **Índice vencido:** la cabecera muestra el último mes publicado con señal de
  atraso y el coeficiente congelado. No se extrapola. Mismo patrón de degradación
  que `getLiveUsdRate` (`available: false`).

## 5.f · Qué NO hacer (riesgos de interfaz identificados)

- **No** poner los slots de cotización en la fila maestra: se multiplicarían por
  tramo.
- **No** usar tabla anidada para los tramos: rompe la alineación de columnas
  (DS §1.6).
- **No** dar al heredado los tonos de madurez de precio (MP §5).
- **No** repetir el coeficiente por fila.
- **No** apilar más de un chip por fila de tramo.
- **No** dejar abiertos simultáneamente editor de slot + hilo + varios tramos.

---

## Anexo · Los tres conflictos estructurales, en una línea cada uno

1. **`uq (case_id, line_id, slot)` + `uq (case_id, line_id)`** — la DB impide
   físicamente que una línea tenga dos juegos de cotización/selección: sin re-key a
   `segment_id`, el tramo no existe.
2. **`approveOrder` congela `quantity_approved = qty_total`** y
   `purchase_approval_lines` no tiene columna de cantidad — la orden se lleva la
   línea entera, y la partición se hace después (lo que el modelo elimina).
3. **La referencia congelada no envejece y el USD tiene prohibido el coeficiente
   por diseño** (MP §3.4/§5, `agedMaturity`) — el modelo nuevo exige lo contrario y
   requiere excepción declarada.

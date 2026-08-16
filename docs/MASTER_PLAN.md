# MASTER PLAN — Core Ops ERP

> **Documento vivo y normativo.** Define el criterio transversal que toda la
> aplicación debe respetar, con independencia de que cada módulo (Catálogo,
> Compras A, Oficina Técnica, Gerencia, Compras B y módulos futuros) tenga
> funciones y herramientas propias. Su objetivo es garantizar coherencia de
> criterio entre módulos: un mismo problema se resuelve con un mismo patrón en
> toda la app, salvo excepción declarada.
>
> **Versión:** v1 · **Última edición:** 2026-06-11

---

## 1. Propósito y régimen de uso

La aplicación creció por módulos. Sin un criterio común, cada módulo tiende a
resolver internamente bien pero a divergir del resto (motores de búsqueda
distintos para la misma necesidad, fórmulas duplicadas, etiquetas de estado
paralelas, etc.). Este documento es la fuente de criterio que unifica el
comportamiento transversal de la aplicación.

**Régimen de lectura obligatoria.** Antes de modificar código, se debe leer este
documento e identificar qué sección aplica al cambio. Si existe un patrón ya
resuelto en la aplicación que cubre la necesidad, se reutiliza. Si el cambio
solicitado no encaja en ninguna sección vigente, **no se improvisa criterio
nuevo**: se plantea la duda y se acuerda el criterio antes de implementar.

**Alcance.** Este documento fija criterio general, no detalles cosméticos
puntuales. Las excepciones a una regla son legítimas y esperables; el único
requisito es que se **declaren explícitamente** en el código y/o en este
documento, en lugar de introducirse de forma implícita.

**Evolución.** Es un documento vivo. Se incorpora una regla nueva cuando aparece
un patrón destinado a repetirse en más de un punto de la aplicación (una nueva
etiqueta de estado, un criterio nuevo de algún módulo). No se incorporan
decisiones puntuales de un único uso.

---

## 2. Principios rectores

**Identidad viva del ítem.** Un ítem posee una única identidad y un único estado
vigente. Cualquier modificación de sus atributos (unidad, marca, denominación,
etc.) es una modificación del ítem mismo y debe reflejarse en todos los puntos de
la aplicación donde el ítem aparezca. No se duplica ni se generan copias
desactualizadas que apunten a un estado previo. Este es el comportamiento que
distingue a la aplicación de una planilla de cálculo: el dato tiene una sola
fuente de verdad y se propaga, no se replica manualmente.

**El snapshot es un estado congelado, no un ítem.** Un snapshot es una captura
inmutable del ítem en un instante de su línea de tiempo. La línea de tiempo del
ítem es viva; el snapshot es un punto fijo de esa línea. Es inmodificable por
diseño y constituye la **única excepción legítima** a la identidad viva. Su uso
canónico es la congelación de cotizaciones comprometidas con el cliente y de
solicitudes en el estado en que fueron pedidas. Todo snapshot debe estar declarado
como tal (ver sección 8).

**Simplicidad sobre completitud.** Ante la disyuntiva, se prioriza la solución
simple y efectivamente usable por sobre la solución completa que añade fricción.
No se sobrediseña.

**Eliminación de código muerto.** Lo que se descarta se elimina; no se conserva
"por las dudas". Funcionalidad, campos o etiquetas que no cumplen ninguna función
prevista y cuya ausencia no afecta procesos existentes deben removerse. Si en el
futuro vuelve a requerirse, se reimplementa. El código residual sin uso es una
fuente recurrente de defectos por referencias a estados obsoletos.

**Calidad de implementación por defecto.** No basta con que una funcionalidad
opere: debe estar correctamente resuelta en su capa de procesamiento. Las
decisiones de implementación deben minimizar el trabajo innecesario del servidor
(p. ej., una mutación puntual debe recalcular y recargar únicamente lo afectado,
no la totalidad de un conjunto). Esta optimización es responsabilidad del
implementador por defecto, sin necesidad de que sea solicitada explícitamente.

---

## 3. Identidad del ítem y trazabilidad

**Unicidad.** El ítem se da de alta en una familia del catálogo y conserva su
identidad a lo largo de todo el flujo operativo: cómputo en Oficina Técnica →
análisis de revisión → solicitud de precio a Compras → retorno con precio →
catálogo → cotización en Gerencia → Compras B → módulos futuros (stock, obra,
entrega). En todo el recorrido es el mismo ítem y se presenta siempre completo y
coherente: denominación, marca, unidad, precio y estado provienen de una fuente
consistente.

**Variantes.** Un ítem admite múltiples variantes internas (por proveedor, marca,
formato de venta, precio, descuento) para evitar la proliferación de ítems
equivalentes. Cada variante tiene identificador propio, pero el ítem es único.
Seleccionar una variante distinta no equivale a cambiar de ítem: es elegir otra
variante del mismo ítem. Las variantes no comparten estado entre sí ni se
sobrescriben mutuamente.

**Lectura desde la fuente viva.** Toda representación de un ítem, en cualquier
módulo, debe derivar la totalidad de sus campos de una misma fuente viva
(catálogo, receta seleccionada, variante seleccionada). Está prohibido renderizar
una fila que combine campos provenientes de fuentes distintas (p. ej., marca de
una fuente, precio de otra, estado de una tercera). La única fuente que congela
información es un snapshot declarado (sección 8).

**Prohibición de estados ambiguos.** Ningún campo puede quedar en condición
intermedia entre "vivo" y "congelado". La regla técnica que lo gobierna está en la
sección 8.

---

## 4. Búsqueda de texto

**Motor único.** Todo buscador de texto de la aplicación utiliza el mismo motor de
búsqueda canónico, con el siguiente comportamiento: insensible a mayúsculas,
diacríticos y símbolos; tokeniza la consulta y admite coincidencia por términos
parciales en cualquier orden. Aplica a cualquier buscador, con independencia de su
tamaño o ubicación (catálogo, familias, compras, recetas, módulos futuros).

**Excepción declarada.** Buscadores cuyo dominio exige coincidencia exacta —por
ejemplo, búsqueda por código o identificador numérico— utilizan match estricto. En
esos casos la desviación del motor canónico se declara explícitamente como
intencional.

---

## 5. Catálogo canónico de etiquetas de estado

Todas las etiquetas de estado de la aplicación se definen en este catálogo único.
Cada etiqueta tiene un único significado. Cuando una funcionalidad requiere una
etiqueta, la consume de esta lista. Si requiere una etiqueta inexistente, esta se
incorpora primero al catálogo (con justificación de su recurrencia) y luego se
utiliza. Está prohibido definir etiquetas de estado de forma local en un
componente.

| Etiqueta | Significado | Estado de implementación |
|---|---|---|
| **Actualizado** | Precio cargado o confirmado por Compras mediante consulta a un proveedor real y **reciente** (antigüedad ≤ T1). **Compite** por menor precio. | Vigente |
| **Proyectado** | Precio oficial **añejado** (T1 < antigüedad ≤ T1+T2): se ajusta por un **coeficiente monótono creciente** (sólo sube, nunca baja). Sigue siendo referencia confiable y **compite** por menor precio en igualdad con Actualizado. | Vigente (coeficiente = placeholder identidad hasta definir la fórmula) |
| **Desactualizado** | Precio oficial **viejo** (antigüedad > T1+T2): precio de riesgo. Se **muestra como referencia** con señal de riesgo pero **NO compite** por menor precio. | Vigente |
| **Sugerido** | Precio estimado obtenido por scraping de fuentes públicas (marketplaces, sitios de proveedores). Uso exclusivo para estimaciones rápidas; no apto como base de compra. **No compite.** | Pendiente de implementar |
| **Sin precio** | El ítem carece de dato de precio. | Vigente |
| **Manual OT** | Precio ingresado manualmente por Oficina Técnica. Constituye una señal de revisión para Compras. **No compite.** | Vigente |
| **Incompleto** | Ítem compuesto cuya madurez NO es homogénea: cualquier caso que no sea "todos los componentes compiten (Actualizado/Proyectado)" ni "todos Sin precio" (ver regla de 3 estados abajo). | Vigente |

**Naturaleza de "Actualizado".** Es un estado único, no dos. La carga del precio
produce el estado "Actualizado", que se mantiene durante el período de vigencia
T1 (default ≈ 1 mes); transcurrido T1 transiciona a "Proyectado", y transcurrido
T1+T2 (default total ≈ 4 meses) a "Desactualizado". No debe existir ni crearse una
segunda etiqueta que represente "vigente" o "fresco" como estado separado. Si la
capa de implementación necesita distinguir el instante de carga del transcurso de
la vigencia, es una distinción interna no expuesta al usuario.

**Caducidad por antigüedad y competencia por precio (regla canónica, reemplaza el
"oficial-first").** El precio OFICIAL envejece por el reloj a través de tres
buckets — Actualizado (0–T1) → Proyectado (T1–T1+T2) → Desactualizado (> T1+T2):

- **Compiten por menor precio:** Actualizado + Proyectado (en igualdad; gana el
  menor; el Proyectado compara con su precio × coeficiente).
- **NO compiten:** Desactualizado, Manual OT, Sugerido, Borrador y Sin precio. Un
  Desactualizado se muestra como referencia de riesgo (su número viejo), nunca gana.
- Si un ítem tiene un Desactualizado y además un Actualizado/Proyectado, gana el
  menor de los que compiten; el Desactualizado queda visible como referencia. Si el
  único precio es Desactualizado, se muestra ese (con su señal de riesgo) y el
  técnico decide pedir actualización.
- **T1, T2 y el coeficiente son PARÁMETROS configurables** (default IEC 30 días /
  90 días / 1.0), almacenados en `org_price_aging_settings` (mig 054) y preparados
  para un futuro panel de administración de OT (no construido aún). No son números
  mágicos. El **coeficiente es monótono ≥ 1** (sólo sube, nunca reduce un precio);
  hoy es un placeholder identidad (1.0) hasta definir la fórmula real
  (inflación/USD/CAC).
- **Resolución read-time, no caché (§8).** El ganador y la madurez se DERIVAN en
  cada lectura desde datos vivos + config (`lib/priceAging`), y dentro del cálculo
  de compuestos vía `current_date`. `is_min_price` (mig 020) queda como pista "★
  oficial más barato", **no** como autoridad de competencia. Esto es necesario
  porque la antigüedad y el coeficiente avanzan con el reloj sin ninguna escritura
  en DB: un flag/caché stored se desincronizaría.
- **Snapshots intactos.** La materialización del Desactualizado es read-time sobre
  datos vivos; las cotizaciones congeladas leen su snapshot y no se ven afectadas.

**Capa derivada del TRAMO de compra (Compras B, mig 069).** La unidad de compra
es el **tramo** de una línea, y su estado —igual que el del pedido— es una capa
**derivada**, nunca persistida: se lee de dónde está el tramo (orden en revisión
/ orden aprobada / pedido pagado). Cuatro etiquetas, una señal visual cada una,
definidas una sola vez en `app/dashboard/compras-b/segments.ts`
(`SEGMENT_STATE_CHIP` / `segmentChip`) y prohibido redefinirlas en un componente:

| Etiqueta | Significado |
|---|---|
| **En cotización** | El tramo no está en ninguna orden: es donde se cargan precios y se elige proveedor. A lo sumo uno por línea. |
| **En revisión** | El tramo está en una orden esperando a Gerencia. Congelado. |
| **Orden NN** | El tramo pertenece a una orden aprobada. Congelado, con su Nº de orden (reemplaza al viejo "En Orden N" por línea). |
| **Cerrado** | El pedido del tramo está pagado: inmutable, con sello de fecha y sin controles. |

El **saldo pendiente** de la línea (`qty_total − Σ tramos comprometidos`) también
es derivado: un ítem está completo cuando llega a cero.

El **coeficiente de índice** del tramo sigue el mismo corte (mig 070): mientras
el tramo está **en cotización** el coeficiente es **VIVO** —no se persiste; lo
gobierna la configuración de índice vigente de la solicitud y toda la planilla
viva se recalcula al instante al moverla—. Se **SELLA al ENVIAR** el tramo a
aprobación (no al cotizar): Gerencia revisa un número que no se mueve. El sello
persiste código, modo, meses y el valor de índice de ambos extremos; se
**descarta** si la orden se devuelve o se anula (el tramo vuelve a vivo) y
**nunca se recalcula** una vez aprobado/pagado.

El **stock** es parte del tramo, no un tramo aparte (`qty_stock` convive con
`qty_buy`; mig 069/072): una cantidad declarada al cotizar, sin módulo de
inventario. Consume saldo igual que la compra. Su **valorización** sigue el
mismo ciclo vivo/sellado del coeficiente (proveedor elegido en vivo → sellada
al enviar en `stock_unit_value_ars`). **CAJA vs VALOR:** monto a caja =
`qty_buy × precio elegido` (el stock aporta CERO a caja); valor de referencia
del tramo = cantidad total × valor unitario. Conviven, se muestran etiquetados
y **NUNCA se suman**; Gerencia autoriza únicamente el monto a caja. Un tramo
enteramente de stock recorre el mismo circuito (sin ramas por composición) con
caja cero y **sin exigir proveedor**: sin cotizar, el stock se valoriza a la
referencia vigente indexada y el envío a aprobación procede igual (el proveedor
sólo es obligatorio cuando hay cantidad a comprar — ahí se gasta plata).

El **desvío de pago** (T7, mig 073) es el registro de la diferencia entre el
precio APROBADO y el EFECTIVAMENTE PAGADO (precio real, proveedor real, motivo
opcional — el motivo NUNCA bloquea el pago). Regla canónica: **el desempeño de
compra se mide sobre el precio APROBADO**, nunca sobre el pagado — el desvío
posterior le es ajeno al comprador. El desvío se reporta como **línea propia,
separada** (`orderDeviationTotal`), jamás sumado ni mezclado con el desempeño.

El **desempeño de compra** (T8) se mide **por TRAMO** y se acumula a la
solicitud: precio aprobado vs la referencia INDEXADA con el **coeficiente
sellado de ese tramo** (los cerrados no se re-indexan), sobre la cantidad a
COMPRA (`qty_buy` — el stock no gasta caja). Positivo = sobrecosto; negativo =
mejora. El **avance** de la solicitud es "X de N ítems": un ítem cuenta como
completo SÓLO cuando su saldo llega a cero (stock o compra por igual), sin
fracciones ni categorías intermedias. La derivación canónica de la radiografía
(un renglón por tramo resuelto + totales) vive en
`app/dashboard/compras-b/resumen.ts` (`deriveCaseResumen`), pura y tipada — es
el dato que consume el Resumen y el que Gerencia consumirá cuando se diseñe. Un cancelado/devuelto **con devolución del
dinero** (`cancel_refunded = true`) deja de sumar al costo real; sin devolución
(o legacy null) sigue sumando. Todo el circuito compara **netos sin IVA** (el
renglón de material, no el total de factura); el único cartel "+ IVA" del área
vive en el total principal de la cabecera del caso. Al pagar, el tramo queda
definitivamente inmutable: el registro de desvío vive en `purchase_order_items`
y no abre ninguna vía para modificar tramo, sello o snapshot.

**Etiqueta eliminada.** Se elimina la etiqueta combinada "Manual OT modificado
oficial". Cuando Compras valida un precio Manual OT mediante consulta a proveedor
real, el ítem transiciona a "Actualizado" sin conservar rastro de la combinación.

**Madurez de un ítem compuesto — regla de 3 estados (canónica).** Un compuesto
tiene **SÓLO 3 estados posibles**, decididos a partir de la madurez de **TODOS**
sus componentes (recursivo en anidados):

- **Actualizado** → TODOS los componentes están en "Actualizado" (oficial VIVO,
  con la caducidad por antigüedad aplicada en el momento de mirar). Sin ninguna
  excepción. *(Corrección 2026-08-02: antes bastaba con que todos COMPITIERAN
  —Actualizado o Proyectado—; el usuario lo corrigió: que un precio compita no
  significa que esté al día, y el compuesto no puede mostrarse más fresco que
  sus componentes. Un compuesto con algún componente Proyectado es Incompleto.)*
- **Sin precio** → TODOS los componentes están en "Sin precio".
- **Incompleto** → **CUALQUIER OTRO CASO** (toda mezcla). Incluye explícitamente:
  algunos con precio y otros sin precio; todos sin precio salvo uno; **algún
  componente Proyectado** (aunque compita); y **todos los componentes con precio
  pero alguno NO compite** (Desactualizado/Manual OT/Sugerido) ⇒ "Incompleto",
  **no** "Actualizado".

La única forma de NO ser "Incompleto" es la **homogeneidad**: o todos
Actualizados vivos, o todos sin precio. "Incompleto" no es un bucket de madurez
propio sino la cara visible de un compuesto que no está ni todo-al-día ni
todo-vacío. **La derivación es EN VIVO** (espejo del ítem vivo): la madurez de
cada componente se resuelve con el aging canónico al momento de mirar (mig 054 +
063; el estado del anidado propaga el peor estado real de su sub-árbol, nunca un
"oficial" hardcodeado), sin snapshots ni caches intermedios — la única excepción
son las revisiones congeladas, que leen su snapshot declarado.

Corolarios:
- Esta regla rige en **TODAS** las vistas sin excepción: panel de Análisis de OT,
  lista y cascada de composiciones de Compras A (incl. la cascada de catálogo, que
  antes usaba un modelo binario oficial/no-oficial), árbol de Solicitudes,
  Compras B y Gerencia.
- Sólo cambia **qué etiqueta se muestra**. No toca la lógica de precios ni el
  *breakdown* interno del compuesto, que sigue mostrando el detalle real
  componente por componente en el pop-up (y usa el **peor estado** entre
  componentes para los buckets de madurez).
- Implementación: helper único `compositeState(componentMaturities[])` en
  `lib/priceMaturity.ts` (devuelve `'actualizado' | 'incompleto' | 'sin_precio'`;
  "actualizado" = todos los componentes Actualizados vivos), con `compositeLabel`/
  `compositeTone` derivando etiqueta y tono desde ese estado. La derivación de
  madurez por antigüedad + el predicado de competencia viven en `lib/priceAging.ts`
  (fuente única de T1/T2/coeficiente y de `agedMaturity`/`competesForBestPrice`).

**Convención visual.** Los estados que requieren atención (precio no confirmado o
de confiabilidad reducida) se señalizan de forma sutil y consistente en toda la
aplicación. La definición visual fina corresponde a la etapa de UX/UI; la regla
normativa es: **un mismo estado se representa con la misma señal visual en toda la
aplicación**. Esto incluye realces y gestos, no sólo etiquetas: el **resalte del
"mejor precio" = verde sage** (tokens `--win-soft`/`--win-border`) y el **gesto de
colapsar columnas = chevron direccional** (no la "pestañita" `Panel*`) son señales
unificadas entre OT y Compras (y heredables a las demás áreas). El catálogo visual
fino vive en `docs/DESIGN_SYSTEM.md` (§6 iconografía, §7 patrones de área heredables).

**Capa derivada de presentación sobre la máquina canónica (Compras A · Solicitudes).**
Las etapas del **tablero de carriles** (`solicitud → proceso → prov → listo`, + cancelado)
y el **estado de obra** (activa/historial) son una **capa de presentación DERIVADA**, no
una máquina de estados nueva: se calculan con helpers PUROS en `lib/priceRequests`
(`deriveCarrilStage`, `deriveCancelledStageAt`, `deriveObraEstado`) desde los ítems vivos
+ datos aditivos (mig 051: `asked_at`, `compras_opened_at`). La **verdad** para OT y el
rollup sigue siendo `price_review_requests.status` (`open/in_progress/resolved/cancelled`)
— no se toca (§trabajo sensible). El estado de obra **no se almacena** (se deriva;
reactivación automática al llegar un pedido `open`). Además, `REQUEST_STATUS_STYLE` (fuente
única de estilos de estado de solicitud) quedó **tokenizado** (sale el
`indigo/amber/emerald/gray` crudo → tonos por token, alineado a `TONE_BADGE_CLASS`),
propagando a OT que consume la constante.

**Capa derivada del PEDIDO (Compras B · Seguimiento, Tanda C6 — mismo criterio).**
Las etapas del tablero de pedidos (`pago → facturas → envío → listo`) y la resolución
por ítem (`cancelado/devuelto`) son también **capa de presentación DERIVADA**: helpers
PUROS en `app/dashboard/compras-b/ordersShared` (`derivePedidoStage`, `orderItemResolved`,
`deriveOrderState`) desde eventos persistidos aditivos (mig 061/065/067: `paid_at`,
llegadas, adjuntos, `delivery_days`, `cancelled_at`/`cancel_kind`). La etapa **nunca se
almacena**; el vocabulario visual vive en `ORDER_STATE_STYLE` / `PEDIDO_STAGE_LABEL`
(fuente única, tonos por token — paleta de etapas espejo de Compras A: primera neutra,
proceso celeste `--info`, esperando proveedor naranja `--warn`, listo verde `--pos`).

**Precio BORRADOR (Compras A · Solicitudes — categoría aparte, no es precio oficial).**
Un **precio borrador** (mig 053: `price_request_items.draft_*`) es un precio **informal**
que Compras carga cuando no consigue un oficial a tiempo (urgencia). Es una categoría
**distinta del precio vivo/oficial y del snapshot** (§8): **NO** escribe `supplier_prices`,
**NO** crea/actualiza precio oficial, **NO** cuenta en la cobertura de precios del catálogo y
**NO se propaga** — vive SÓLO en la cotización/ticket que lo pidió y "muere" ahí (otra
cotización que necesite ese ítem lo ve sin precio y vuelve a pedirlo). El aislamiento es
**intencional**: empuja a cargar el oficial eventualmente. Se muestra con chip **"Borrador"**
(`text-warn`/`bg-warn-soft`, DS §7), claramente distinto del oficial, en Compras y en el
análisis de la revisión de OT que lo solicitó.

---

## 6. Optimistic UI

**Obligatorio y transversal.** Toda interacción de usuario que implique carga,
edición, selección o manipulación de datos debe implementar Optimistic UI: la
interfaz refleja el cambio de inmediato y el servidor confirma de forma
asíncrona. Aplica a la totalidad de los módulos —Catálogo, Compras A, Oficina
Técnica, Gerencia, Compras B— y a todos los módulos futuros (stock, logística,
obra). No es una decisión por módulo: es un requisito transversal.

**Criterio único de implementación.** El patrón de Optimistic UI debe ser
homogéneo y de calidad equivalente en toda la aplicación. Dentro de un mismo flujo
de trabajo no pueden coexistir interacciones con y sin Optimistic UI (p. ej., carga
de precio optimista junto a una selección no optimista que interrumpe el flujo).
La continuidad de la interacción es un requisito de usabilidad en flujos de trabajo
intensivos.

**Exclusión.** La navegación entre secciones (cambio de módulo o de vista, carga
inicial de una pantalla) no requiere Optimistic UI; un tiempo de carga en la
transición entre secciones es aceptable y esperable. El Optimistic UI aplica al
trabajo dentro de una sección, no al desplazamiento entre secciones.

**Capa de procesamiento.** El Optimistic UI requiere una implementación de servidor
correctamente optimizada para sostenerlo. Reglas: el reflejo en interfaz debe ser
exacto respecto de lo que el servidor efectivamente ejecuta (no se muestran datos
no confirmados ni inventados); la base de datos es la única fuente de verdad; y el
procesamiento del servidor debe acotarse a lo afectado por la mutación, de modo que
el impacto sea de segundos. Una implementación no optimizada produce los síntomas
conocidos: duplicación de registros, colisión de datos y reversión de cambios.

---

## 7. Lógica compartida (biblioteca central)

**Fuente única por función.** Toda lógica utilizada en más de un punto de la
aplicación reside en la biblioteca central de utilidades (`lib/`) y se importa
desde allí. Está prohibido duplicar o reimplementar una misma función en módulos
distintos.

**Procedimiento.** Ante una necesidad, se verifica primero si la biblioteca ya
provee una solución aplicable. Si existe y es adecuada, se reutiliza (parametrizando
si una variante puntual lo requiere, en lugar de duplicar). Si no existe solución
aplicable, se implementa y se incorpora a la biblioteca para su reutilización
posterior.

**Dominios prioritarios.** La regla aplica con especial rigor a: cálculo monetario
(precio neto, descuentos, conversión de divisa), búsqueda de texto y normalización
de denominación/identidad. Estas operaciones deben existir una única vez y ser
consumidas por todos los módulos, de modo que no puedan producir resultados
divergentes para una misma entrada. El cálculo monetario es crítico por su impacto
económico.

---

## 8. Datos vivos, snapshots y caché

Un dato presentado en interfaz debe corresponder a una de tres categorías
explícitas. Ninguna fila puede contener datos de categoría ambigua.

1. **Vivo (regla general).** El dato se lee directamente de su fuente de origen
   (catálogo, receta, variante) en cada render. Si el origen cambia, la interfaz
   refleja el cambio. Corresponde a la mayoría de los casos, por el principio de
   identidad viva.

2. **Snapshot (excepción intencional).** Captura inmutable que no se actualiza por
   diseño. Debe nombrarse con el sufijo `_snapshot` o residir en una tabla
   `*_snapshots`, de modo que su naturaleza congelada sea inequívoca. Uso
   exclusivo: congelación intencional (cotizaciones comprometidas con el cliente,
   solicitudes congeladas en su estado de pedido).

3. **Caché (solo por rendimiento demostrado).** Copia que se mantiene actualizada
   automáticamente mediante un mecanismo declarado. Se emplea únicamente cuando se
   demuestra que la lectura desde la fuente viva es insuficiente en rendimiento
   para un caso concreto. De existir, debe documentarse el proceso que la mantiene
   sincronizada.

**Regla.** Ningún campo puede ser una copia de datos que no sea ni snapshot
declarado ni caché con mecanismo de sincronización documentado. La condición
intermedia ("limbo") es la causa raíz de las incoherencias entre atributos de un
mismo ítem. Los campos que actualmente replican información del catálogo a nivel de
línea de presupuesto deben resolverse según el principio de identidad viva: leer
desde el catálogo vivo y dejar de ser copia. El uso de caché se reserva a casos con
problema de rendimiento medido.

---

## 9. Convenciones de código vigentes

Convenciones ya consolidadas en la base de código, registradas como criterio
establecido a mantener.

- **Nomenclatura de columnas de base de datos:** `is_*` (booleanos), `*_id`
  (claves foráneas), `*_at` (marcas temporales), `*_snapshot` (datos congelados),
  `derived_from_*` (trazabilidad de variantes derivadas).
- **Migraciones:** aditivas y reversibles, numeradas secuencialmente y con nombre
  descriptivo, con documentación interna del problema que resuelven y de su
  procedimiento de reversión. Sin operaciones bloqueantes. **Paridad local ↔
  remoto = ESQUEMA + TRACKING:** toda migración se aplica a local **y** remoto en el
  mismo cierre, y **ambos** el esquema **y** el registro
  (`supabase_migrations.schema_migrations`) quedan alineados — no basta con que el
  objeto exista en el remoto si la fila de tracking falta (las herramientas oficiales
  de Supabase la re-intentarían). Antes de tocar el remoto rige el **gate de
  confirmación de conexión** (host hosted enmascarado, `*.supabase.co` ≠ `127.0.0.1`).
  Si se aplica con el script Python (que no escribe tracking), registrar la fila de
  `schema_migrations` en el mismo cierre, con el formato `0NN`/nombre-de-archivo.
  Detalle operativo en `CLAUDE.md` §11.1.
- **Componentes y acciones:** nomenclatura consistente por tipo; acciones de
  servidor con patrón verbo + sustantivo; utilidades con nombre descriptivo.
- **Estructura por módulo:** patrón uniforme (componente de servidor que obtiene
  datos + componente cliente interactivo + acciones de servidor co-localizadas).
  La lógica genuinamente compartida reside en las carpetas comunes.
- **Tipografía única Inter-SF, sin mono (normativo, app-wide):** la app usa una
  **única familia, Inter**, con features OpenType estilo Apple SF Pro
  (`cv05`/`cv08`/`ss03`) aplicadas a nivel `body` global. **No existe fuente
  monoespaciada en el producto:** números, montos, unidades y multiplicadores `×N`
  van en Inter con `tabular-nums` (ancho de dígitos parejo), nunca en `font-mono`.
  Las maquetas/HTML de guía no son fuente de tipografía: ante conflicto gana
  Inter-SF, salvo pedido explícito de respetar una fuente puntual. Criterio fino y
  motivos en `docs/DESIGN_SYSTEM.md` §4.
- **Capa de tokens de identidad (white-label):** la identidad visual de la app
  vive en una capa de tokens por **rol**, no en colores concretos dispersos por los
  componentes (cambio consciente respecto del estadio previo de "Tailwind nativo sin
  tokens"). Los tokens se definen en `app/globals.css` (tres temas: oscuro/grey/claro)
  y se exponen como utilidades Tailwind semánticas en `tailwind.config.ts`
  (`bg-surface`, `text-fg`, `text-accent`, `border-line`, …). Los componentes
  consumen tokens por rol; **está prohibido introducir colores crudos** de la paleta
  Tailwind en UI nueva o re-skineada. Cambiar la identidad/acento a futuro es
  re-apuntar valores de tokens, sin tocar componentes. El criterio fino (tipografía,
  iconografía, componentes, gráficos, anti-bug de theming) está en
  `docs/DESIGN_SYSTEM.md` — **lectura obligatoria para cualquier cambio de UI**.
- **Alineación de grilla (app-wide).** Toda lista/tabla/comparación/grupo de
  acciones alinea columnas y controles como rejilla coherente con **anchos
  compartidos entre cards/filas/secciones** (un control repetido por fila cae
  siempre en la misma columna; barras de %, precios y unidades incluidas). La
  prolijidad **nunca** trunca ni esconde info: si no entra, se ensancha/reorganiza o
  se usa ícono+tooltip. Regla canónica y patrón de implementación
  (`grid-template-columns` compartido o `table-fixed`+`<colgroup>` único) en
  `docs/DESIGN_SYSTEM.md` §1.6 y §7.

---

## 10. Pruebas automatizadas (E2E)

**Cadencia por tanda.** Las pruebas E2E se ejecutan al cierre de un bloque de
trabajo (un módulo completo o un conjunto de funcionalidades acumuladas), no tras
cada cambio individual. Se favorece su ejecución en ventanas de no trabajo para no
interrumpir el avance. No se establece la regla de bloqueo de integración por
ausencia de prueba; se establece que toda tanda cerrada quede cubierta.

**Las pruebas validan la aplicación, no su propia fragilidad.** Una prueba que
falla por no localizar un elemento de interfaz (por estar mal especificada) no
constituye un defecto de la aplicación, sino una prueba frágil. Las pruebas deben
ser robustas y orientarse al comportamiento real del usuario, de modo que un fallo
señale un defecto efectivo del sistema.

---

## 11. Invariantes de performance / no-regresión

Reglas duras nacidas de optimizaciones ya pagadas (migs 046/048/049, Optimistic
UI, realtime acotado, fallback barato). Su estado vigente y la deuda que queda
abierta están en `docs/CURRENT_STATE.md` §3.7 y §5.4. **Regla de conducta:** al
tocar estas zonas NO se
des-evoluciona; si un cambio nuevo choca con un invariante, se plantea el
costo/beneficio y se propone la mejor opción ANTES de implementar — nunca se
re-rompe el invariante "porque era más fácil".

- **Compuestos en un (1) round-trip.** El árbol completo de un compuesto se
  resuelve vía `compute_composite_cascade` (mig 046); el precio de un conjunto
  de recetas vía `compute_recipe_totals` (mig 048, defaults de la org) o
  `compute_recipe_prices` (mig 049, set arbitrario de recetas). Prohibido el
  patrón RPC-por-receta en loop (O(N) viajes), tanto serial como paralelo.
  Las tres RPC delegan en `_compute_recipe_impl` (paridad de números); NO son
  caché: leen la fuente viva en cada llamada.
- **Estado/precio de ítems desde la fuente única.** La madurez y el display de
  estado derivan de `lib/priceMaturity` (`buildAnalysisRows`, `compositeState`) y
  de `lib/priceAging` (caducidad por antigüedad + competencia: `agedMaturity`,
  `competesForBestPrice`, T1/T2/coeficiente) sobre datos vivos, **read-time**. Nada
  de cache redundante en `budget_items` ni reimplementaciones locales (§5, §7, §8).
  `is_min_price` es una pista, no la autoridad de competencia (§5).
- **Sin `router.refresh()` global como reflejo de mutaciones.** El reflejo de
  una mutación es Optimistic UI + procesamiento acotado a lo afectado (§6).
  `router.refresh()` queda para reconciliación eventual (evento realtime
  filtrado por ids relevantes, debounced) — no como respuesta a cada mutación.
- **Sin poll global pesado.** El fallback ante canal Realtime caído es el
  poller barato de `lib/realtimeFallback.ts`: firma mínima scoped a los ids
  relevantes de la pantalla + backoff exponencial + pausa con pestaña oculta,
  refresh SOLO si la firma cambió, vivo SOLO mientras el canal está caído.
  Prohibido reintroducir el poll de página entera por reloj (los viejos
  45s/30s).
- **El catálogo se trae al entrar y se reusa.** Un render de página puede traer
  el catálogo completo una vez; lo prohibido es re-traerlo por reloj o como
  efecto de cada mutación. El re-fetch ocurre al navegar o cuando algo
  relevante cambió (realtime filtrado).
- **Dev y E2E corren contra la instancia local de Supabase** (ver
  `docs/LOCAL_SUPABASE.md`); el hosted no recibe tráfico de corridas normales.
  En E2E, el login es ÚNICO por corrida (storageState del setup project), no
  por test.
- **Comunicación/estado entre áreas = tiempo real por defecto (ley permanente).**
  Toda funcionalidad de COMUNICACIÓN o CAMBIO DE ESTADO entre áreas —chat
  Compras↔OT, llegada y actualización de solicitudes/pedidos y su tren de estados
  en el tablero, aprobaciones de Gerencia, recepción de materiales en Compras B,
  futuras notificaciones— debe reflejarse EN VIVO: si alguien mira la pantalla y
  otra área genera un evento que le concierne, aparece solo en pocos segundos, sin
  recargar ni salir y volver a entrar. La latencia normal ida-y-vuelta es aceptable;
  lo inaceptable es que no aparezca hasta el F5. **Mecanismo:** canal Realtime
  (`postgres_changes`) filtrado por los ids relevantes de la pantalla + debounce de
  ráfaga (patrón `RevisionWorkspace`), con el fallback barato de
  `lib/realtimeFallback.ts` cuando el canal cae (nunca poll de página entera; ver
  reglas de arriba). De aquí en adelante, todo lo que se construya o re-trabaje que
  implique comunicación/estado entre áreas NACE en tiempo real; lo que pertenezca a
  módulos aún no terminados (Gerencia, Compras B, tren de estados de revisión
  diferido) cumple la ley cuando esos módulos se construyan. Publicar una tabla
  nueva a Realtime es una migración aditiva (patrón mig 036, `ALTER PUBLICATION
  supabase_realtime ADD TABLE …`), sujeta al flujo de §11/§11.1 de `CLAUDE.md`.

---

*Documento vivo. Se actualiza ante la aparición de criterios nuevos de carácter
recurrente.*

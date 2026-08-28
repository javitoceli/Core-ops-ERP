# Lecciones acumuladas — Claude Code en Core Ops ERP

Dos tipos de entrada, ambas para leer al inicio de cada sesión:
- **Correcciones** (abajo, por fecha): un error que el usuario corrigió, para no
  repetirlo.
- **Criterios aprobados reutilizables** (sección siguiente): cuando el usuario
  aprueba "así debe quedar este tipo de elemento", se sedimenta el **principio**
  para replicarlo. Forma parte del contrato `docs/CRITERIO.md` (Pieza 5).

**Regla del bucle:** se guarda el **enfoque/principio resuelto por token** (que
funcione en los 3 temas), **nunca** el color crudo de un tema puntual. Ej.: "la
nota de aviso resalta lo justo, se nota sin gritar, con el token de alerta del
tema" — no "usar `amber-700`".

---

## Criterios aprobados reutilizables (UI / cálculo)

### 2026-08-27 — Un error de acción se muestra DONDE se disparó, no sólo en el banner de cabecera

**Contexto (pulido final de Compras B):** "el tramo enviado a aprobación sigue
en la mesa de trabajo". La salida de los tramos es derivada y correcta; el
síntoma aparecía cuando el server RECHAZABA el envío (típicamente por el gate
"una sola orden en revisión"): el optimista sacaba las filas, el reload las
devolvía, y el motivo quedaba en el banner de error del tope del panel —
invisible desde el paquete, que vive al pie de una pantalla larga.

**Criterio:** en una pantalla larga, además del banner general, el bloque que
dispara la acción muestra el error inline con el mismo token de negativo y
dice qué pasó con el trabajo ("los tramos siguen en la mesa"). Un rollback
optimista silencioso se lee como bug de la app, no como rechazo del server.

**Corolario de gate:** un bloqueo global ("no podés enviar mientras haya una
orden en revisión") es aceptable sólo mientras no exista una protección más
fina. Cuando la protección real es por unidad (acá: el tramo enviado ya no
está disponible), el bloqueo global se levanta y la unicidad se cae del
esquema (mig 080 dropea el índice parcial de la 065).

### 2026-08-07 — Badge de mensajes: el número cuenta SOLO no-leídos del otro lado, nunca el total

**Criterio (corrección del usuario, Tanda C Compras B):** en cualquier indicador
de hilo/chat de la app, la semántica del badge es: **gris/apagado = sin hilo**;
**ícono en verde (acento) SIN número = hilo activo sin no-leídos**; **número
SOLO para mensajes no leídos del otro lado** (al abrir el hilo el número
desaparece y queda el verde). Mostrar el total de mensajes como contador es un
error: un número permanente deja de significar "hay algo nuevo". Aplica a todo
badge de comunicación entre áreas (tokens: novedad = `--info` con
`breathe-novelty`; hilo leído = acento).

### 2026-08-05 — Atenuar íconos con `opacity-*` de elemento, NUNCA con alpha de token (`text-faint/30`)

**Criterio (corrección del usuario, Tanda A Compras B):** los tokens de color del
proyecto están definidos como `var(--x)` cruda en `tailwind.config.ts`, así que el
modificador de alpha de Tailwind (`text-faint/30`) se **ignora en silencio** y el
elemento queda a plena intensidad (síntoma: "ícono de nota vacía con trazo grueso
oscuro en tema claro"). Para un estado apagado/recesivo: **`opacity-30/40` a nivel
elemento** (funciona en los 3 temas) + trazo fino (`strokeWidth 1.5`) si el ícono
debe verse "suave y fino". Alternativa cuando hace falta alpha real de color:
`color-mix(in srgb, var(--token) N%, transparent)` en el call-site (patrón del glow
ámbar). Revisar este anti-patrón al tocar cualquier ícono con `/NN` sobre token.

### 2026-08-02 — Compuesto "Actualizado" SÓLO si TODOS sus componentes están Actualizados VIVOS

**Criterio (corrección del usuario, post-smoke):** el estado de un compuesto es
**espejo del ítem vivo**: "Actualizado" exige TODOS los componentes en oficial
VIGENTE (aging aplicado al momento de mirar). Que un componente COMPITA
(Proyectado) no alcanza — el compuesto no puede verse más fresco que sus
componentes: con algún Proyectado/Desactualizado/Manual OT se muestra
**"Incompleto"** (la regla de 3 estados sigue intacta). La derivación es EN VIVO
y por la fuente canónica (`lib/priceMaturity.compositeState` +
`lib/priceAging.agedMaturity`; en SQL, `_compute_recipe_impl` propaga el peor
estado REAL del sub-árbol de un anidado — mig 063; antes hardcodeaba
`'oficial'`). **Nunca** derivar estado de compuesto con criterio pre-madurez
(EXISTS de oficial sin mirar fecha, `source` crudo sin envejecer): esas vías
producen "Actualizado" con componentes Proyectados en su fila real.

### 2026-06-28 — La solicitud consolida por identidad como Análisis, pero la clave OMITE `source`

**Criterio:** los ítems de una solicitud de precio se muestran CONSOLIDADOS por
identidad (una fila ×N, no una por instancia), reusando la clave de identidad de
OT · Análisis (catalog_item efectivo + designación + unidad + marca normalizadas
con `normalizeIdentity`; compuestos por `recipe_id`). **Matiz aprobado:** a
diferencia de Análisis, la clave de la SOLICITUD **no incluye `source`**. Razón:
la granularidad correcta para Compras es la que resuelve el trigger 029 (por
catalog_item + unidad + marca, sin mirar source) — "una fila = un precio a cargar
= todas las instancias que el trigger cierra juntas". Incluir source partiría
filas que igual se resuelven en bloque. Las acciones que NO son cargar-precio
(pedir/borrador/cancelar) se abren en abanico (`fanOut`) sobre las instancias
abiertas (`instanceIds`); el abanico no es transaccional pero el resync por
`revalidatePath` reconcilia. Aplicado en `lib`/`solicitudes/buildVM.ts`
(`itemIdentityKey`, `toConsolidatedItemVM`) y, en display, en la pestaña
Solicitudes de OT (`RevisionRequestsTab`, clave reducida designación+source porque
su fila no trae catalog_item/unidad/marca).


### 2026-06-28 — Si una función única ya existe para un cálculo, se REUSA (no copia inline)

**Criterio:** cuando hay una función única para un cálculo (`lib/money`,
`lib/priceCompare`, `lib/textSearch`, etc.), el call-site la **importa y la usa**;
no se mantiene una copia inline idéntica al lado. Si otra área necesita lo mismo,
consume la misma función.

**Matiz (decidido por el usuario):** esto **no** obliga a perseguir diferencias de
**centavo** por redondeo entre paths cuando la fórmula y el rate (mismo Banco
Nación) son los mismos — eso es deuda aceptable, riesgo sin beneficio. La regla es
sobre **no duplicar la fórmula**, no sobre emparejar el último centavo. Aplicado:
deduplicación de `comparableArs` (OT) y de la conversión en `compras-b/actions.ts`
hacia `netPriceArs`, sin cambiar ningún valor calculado.

---

## 2026-05-19 — No correr `npm run build` mientras `npm run dev` está activo

**Contexto**: durante validación de Fase 2.B.1, ejecuté `npm run build` para
verificar el build de producción. El dev server (`npm run dev`) estaba
corriendo en paralelo en otra terminal. Resultado: el directorio `.next/`
quedó con artefactos de producción que el dev server no esperaba; los chunks
de JavaScript del cliente devolvían 404 (`/_next/static/chunks/app/login/page.js`),
React nunca hidrataba los inputs controlados, y todos los tests E2E que
requerían interacción con el browser fallaron porque los formularios no
absorbían valores del `fill()`.

**Síntoma**: tests E2E fallan en `loginAs` con timeout en `waitForURL` aunque
el snapshot del browser muestra el form correctamente renderizado (pero
vacío y sin error visible).

**Diagnóstico**: revisar la consola del browser durante el test:
`page.on('console', (msg) => ...)` y `page.on('requestfailed', ...)`.
Si aparecen 404 en `/_next/static/chunks/...`, el `.next` está mezclado.

**Regla**: si necesito validar el build de producción, hacer **alguno** de:
1. Avisar al usuario antes para que pause `npm run dev`.
2. Usar otro directorio o `--no-cache` si la build infra lo soporta.
3. Después de un `npm run build` accidental, decirle al usuario que reinicie
   `npm run dev` antes de correr los tests E2E.

**Validaciones que NO afectan `.next`**: `npx tsc --noEmit`, `npm run lint`.
Estas son seguras de correr en cualquier momento **respecto de `.next`** — pero
ver la lección del 2026-06-03: NO correrlas en paralelo al servidor del E2E.

---

## 2026-06-03 — No correr `tsc`/`lint`/procesos pesados en paralelo al server del E2E

**Contexto**: durante la verificación del fix de "avisar actualización" corrí
`npx tsc --noEmit` + `npx next lint` en paralelo mientras el `webServer` de
Playwright (`next build && next start`) estaba levantado y corriendo la suite.
El `next start` único corre con heap acotado y bajo carga; los dos type-checks
(cada uno compila TODO el proyecto) lo dejaron sin CPU/memoria.

**Síntoma**: la primera corrida del test agotó el timeout de 120s (colgada
contra un server starvado) y el server **murió**; las repeticiones siguientes
fallaron con `net::ERR_CONNECTION_REFUSED` en `/login`. **Falsos rojos**: el
código estaba bien — la re-corrida limpia dio verde determinista.

**Regla**: cuando corre `npm run test:e2e` (o cualquier cosa que levante el
server de test), NO correr en paralelo `tsc --noEmit`, `next lint`, otro
`build`, ni procesos pesados. Correrlos ANTES o DESPUÉS de la suite, nunca
durante. Matiz sobre la lección anterior: `tsc`/`lint` no tocan `.next` (son
seguros para el build artifact), pero **compiten por CPU/RAM** con el server del
E2E → falsos rojos por starvation, no por el código.

---

## 2026-06-22 — No sobre-pausar por gate §11 cuando el usuario ya definió el alcance

**Contexto**: al planificar la lista de pedidos fusionada, frené con
`AskUserQuestion` para confirmar el alcance y "el gate antes de cablear montos"
(Actualizar precio / variante). El usuario rechazó la pregunta y aclaró que en
LOCAL el **gate §11 está desactivado**: ejecutar de una todo lo monetario, sin
checkpoints, porque no hay datos vivos ni plata real; las trabas se reinstalan al
ir a vivo.

**Lección**: cuando el usuario entrega una spec detallada y por fases con los
gates ya marcados, no re-preguntar por confirmaciones que la spec ya resuelve.
En LOCAL no aplicar el gate §11 (ver memoria `gate-11-local-disabled`). Reservar
`AskUserQuestion` para forks reales sin default; un alcance ya escrito no es uno.

---

## 2026-08-13 — El coeficiente de índice NO se congela al cotizar: se sella al ENVIAR

**Contexto**: en T2 del rediseño por tramos implementé el coeficiente de índice
como atributo congelado "al cotizar el tramo por primera vez" (regla 2.g del
master prompt original: `stampSegmentIndex` disparado desde `saveQuoteOption`).
El usuario ANULÓ esa regla en la tanda siguiente: la referencia indexada es una
ayuda para quien cotiza contra proveedores, no un instrumento de facturación —
debe moverse mientras se trabaja y quedarse fija recién cuando la decisión sale
de manos de Compras B.

**Ciclo de vida correcto (mig 070)**: en cotización → coeficiente VIVO, jamás
persistido, recalcula toda la planilla al tocar código/modo/mes base/valor (sin
aviso ni confirmación — es lo esperado); enviado a aprobación → SELLADO en la
transición de ENVÍO (registro completo: código, modo, meses y valores de ambos
extremos); devuelto o anulado → sello DESCARTADO, vuelve a vivo; aprobado/pagado
→ nunca se recalcula.

**Lección**: cuándo congelar un número derivado no es un detalle de
implementación — es una decisión de producto sobre QUIÉN necesita el número
quieto (Gerencia al revisar) y quién lo necesita vivo (quien cotiza). Ante un
dato derivado que se persiste, preguntar "¿en qué transición deja de ser mío?"
en vez de asumir "primer uso = congelar".

---

## 2026-08-16 — Stock sin proveedor: no inventar gates que el modelo no pide

**Contexto**: en T5 el modelo decía que un tramo enteramente de stock "debería
poder cotizarse igual; si no se cotiza, cae a la referencia indexada". Yo lo
interpreté conservadoramente como "la caída a referencia gobierna la
VALORIZACIÓN, pero el envío a aprobación sigue exigiendo proveedor" — un gate
uniforme que el texto no pedía. El usuario lo corrigió en T6: obligar a cotizar
un proveedor cuando no se compra nada bloquea material ya disponible; la caída
a referencia existe PRECISAMENTE para ese caso, y el envío procede sin
proveedor (el proveedor es obligatorio sólo cuando qty a comprar > 0).

**Lección**: cuando el modelo prevé explícitamente una degradación ("si no se
cotiza, cae a X"), esa degradación es un CAMINO VÁLIDO del flujo, no un estado
defectuoso que un gate deba impedir. Ante la duda entre "gate uniforme más
estricto" y "el fallback previsto por el modelo", el fallback previsto manda —
y si igual parece riesgoso, declarar la interpretación en el resumen (eso sí
se hizo y permitió corregirla rápido).

---

## 2026-08-16 — El motivo de un desvío es información opcional, no un gate

**Contexto**: en el análisis del rediseño (FASE 2, Punto 5) yo había fijado
"pagar con desvío exige motivo obligatorio", con la idea de que un registro sin
motivo pierde valor de reporte. El master prompt de T7 lo anuló explícitamente:
el motivo está DISPONIBLE (lista corta + texto libre) pero NO se exige, no se
marca como error y no se insiste — el pago nunca se bloquea por falta de motivo.
La lista sirve para agrupar después; el registro del monto real es lo esencial
y llega igual sin motivo.

**Lección**: obligatoriedad es fricción, y la fricción en un registro
administrativo hace que el usuario lo evite o cargue basura para pasar el gate.
Cuando el valor central de una feature es que el dato REAL quede registrado
(plata pagada de verdad), todo campo secundario debe ser barato u opcional:
mejor un desvío sin motivo que un pago sin registrar. No promover campos de
contexto a requisitos sin pedido explícito del usuario.

---

## 2026-08-22 — Un índice único PARCIAL no sirve de árbitro de ON CONFLICT vía PostgREST

**Contexto**: la mig 069 reemplazó los únicos por línea de Compras B por índices
únicos **parciales** (`... where segment_id is not null`). Todo `.upsert()` de
supabase-js pasa por PostgREST, que genera `ON CONFLICT (cols)` **sin** el
predicado `WHERE`; Postgres entonces no encuentra árbitro y falla con 42P10
("there is no unique or exclusion constraint matching the ON CONFLICT
specification"). Resultado: guardar precio / seleccionar proveedor fallaba en el
server y el rollback optimista hacía que la UI "se revirtiera sola" — el bug
parecía de cliente pero era de esquema.

**Regla**: cualquier índice único que un `.upsert(..., { onConflict })` use como
árbitro debe ser **completo** (sin `WHERE`). Si se necesita permitir múltiples
NULL en una columna, el índice completo ya lo da gratis (NULLS DISTINCT es el
default) — el parcial no aporta nada y rompe el upsert. Fix en la mig 074.
Síntoma para diagnosticar rápido: mutación optimista que se revierte + banner
con SQL crudo ⇒ mirar el error del server, no adivinar desde el cliente.


---

## 2026-08-23 — NUNCA re-emitir un entero agrupado es-AR dentro de un input editable

**Contexto**: el pulido mayor de Compras B introdujo la regla de tipeo "el
punto es coma decimal" (`parseDecimalAr`) y, en la misma tanda, un formateo
`toLocaleString('es-AR')` al perder foco. El guardián detectó la colisión:
tipear `1500` → blur → el input muestra `"1.500"` → guardar re-parsea `"1.500"`
como **1,5** — corrupción ×1000 determinística en el rango típico de precios.

**Regla**: todo número que se re-emite dentro de un input editable se formatea
con `fmtDecimalInput` (`lib/parseDecimalAr`): coma decimal y **sin separador de
miles**. El agrupado (`fmtQty`/`printQty`/`toLocaleString` con miles) queda
para display de sólo lectura. Ante cualquier formateo nuevo de inputs
numéricos, verificar el round-trip formato → parseo con la regla de tipeo
vigente antes de cerrar.

---

## 2026-08-24 — "Asignar todo" no puede tocar la cantidad que aporta un compuesto

**Contexto**: la bolsa (Compras B, paso 1) calculaba el saldo libre de una línea
como `qty_total − Σ tramos`. Pero `qty_total` incluye lo que la línea recibe de
los COMPUESTOS que la contienen. Resultado: "Asignar todo" creaba tramos por el
total —aporte de compuestos incluido— con reparto (`shares`) en cero, y en
«2. Carga de precios» aparecían componentes explotados de compuestos que nadie
había asignado. El síntoma que vio el usuario fue una fila duplicada con un
badge "+comp.", pero la causa era de MODELO, no de display.

**Criterio (regla dura)**: la cantidad de una línea tiene **dos procedencias que
no se mezclan**. `compositeQty` (Σ de los origins `component`) se asigna
ÚNICAMENTE asignando su compuesto; `directTotal = qty_total − compositeQty` es
lo único que la fila del ítem puede mover. La separación es fuente única y vive
en los dos lados: `lineBalance` (cliente, `segments.ts`) y `lineDirectCapacity`
+ `bagAssignLines` (server, `actions.ts`). Una línea sin porción directa **no es
una fila de la bolsa**: toda su cantidad vive dentro del compuesto.

**Lección**: cuando una entidad agrega cantidades de dos orígenes con reglas de
edición distintas, el "libre" no es una resta contra el total — hay que
derivar una capacidad POR ORIGEN. Un badge explicativo ("+comp.") es señal de
que el modelo está mezclando dos cosas: si hace falta explicar en la fila de
dónde viene una cantidad, probablemente esa cantidad no debería estar ahí.

---

## 2026-08-24 — El signo de un resultado se lee al revés del signo de un costo

**Contexto**: el Resumen mostraba un ahorro como `−$175.538` en verde y un
sobrecosto como `+$123.790` en rojo, porque internamente la magnitud mide COSTO
(positivo = gastaste de más). Es correcto como dato y se lee al revés de lo
intuitivo: el usuario lee "resultado", y un ahorro es una ganancia.

**Criterio aprobado**: la convención de DISPLAY se invierte —ahorro `+` verde,
sobrecosto `−` rojo— y se resuelve **una sola vez** en la capa de display
(`caseShared.resultAmount` / `resultPct` / `resultCls`). La derivación (que
consume Gerencia) NO se toca: sigue midiendo costo. Alcance declarado: aplica a
mejora/sobrecosto, desempeño y desvío de pago; **no** aplica a comparaciones de
PRECIO contra una referencia ("vs base: −3,5%" en un slot), que son posición de
precio y se leen literalmente.

**Lección**: ante un pedido de "invertir el signo", invertir en el borde de
display y nunca en el derivador — así el dato sigue significando una sola cosa
para todos sus consumidores. Y declarar explícitamente dónde NO aplica: una
regla de signo aplicada sin frontera convierte un indicador correcto en uno
ambiguo.


---

## 2026-08-25 — Cantidades de un compuesto: SIEMPRE el mínimo entre componentes

**Contexto**: segunda corrección al mismo cálculo. `compositeBalance` medía el
estado del compuesto con el MÁXIMO entre componentes ("robustez numérica") y
acumulaba partes de "en curso" por segmento a través de TODOS los componentes.
Resultado: "Llave Combinación" pedida 4 mostraba comprado 1 + en curso 1 +
saldo 1 (no cierra) y aparecía comprada y en curso a la vez, porque un
componente pagado y otro sin resolver se contaban por separado.

**Regla (aprobada como producto)**: una unidad de compuesto EXISTE sólo si
TODOS sus componentes la aportan — toda métrica del compuesto se agrega con
`min(métrica_componente / perUnit)`: comprado = min(pagado), en vuelo =
min(asignado+comprometido), en curso = en vuelo − comprado, saldo = pedida −
comprado − en curso. Cierra por construcción. La etiqueta de "en curso" es la
del componente MÁS ATRASADO en el flujo (tooltip: "N componente(s) en X").

**Lección**: al agregar estados de N componentes en un padre, el máximo mide
"el que más avanzó" (optimista y errado para cierre) y la suma cuenta doble.
Para semántica de "completitud del conjunto", la agregación correcta es el
mínimo. Ante un derivado de colección con números que no cierran contra el
total, revisar primero el operador de agregación.

---

## 2026-08-25 — fetch cacheado de un dato de dinero: el stale silencioso es un bug de plata

**Contexto**: la cotización del dólar oficial (que convierte TODOS los ítems
USD) se pedía con `next: { revalidate: 3600 }`. La semántica
stale-while-revalidate de Next sirve el valor viejo y revalida en background;
si esa revalidación falla en silencio (server local corriendo días, red caída
en ese momento), el valor queda CLAVADO indefinidamente. Se detectó mostrando
"21 de agosto" un 25 de agosto con la fuente al día (verificado con curl).

**Regla**: un dato que mueve dinero y cambia por fuera de la app se pide SIN
cache (`cache: 'no-store'`) con timeout corto y fallback en cascada; el cache
horario queda para lo tolerante a atraso (la serie histórica de un gráfico).
Antes de culpar a la fuente externa, verificarla directo (curl) — acá la
fuente estaba bien y el bug era nuestro cache.

---

## 2026-08-26 — Conteo por procedencia: una cantidad se cuenta en la fila donde fue pedida

**Contexto**: la separación suelto/compuesto (mig 076) ya gobernaba las columnas
de la fila del ítem en Solicitud, pero el HISTORIAL de tramos desplegado seguía
mostrando `segmentQty` (total del tramo, reparto de compuestos incluido): "Caja
Embutir" pedida 50 tenía un Tramo 2 de 6 uni cuando sólo 5 eran suyas (la sexta
venía de "Llave Combinación"). Los tramos sumaban más que la cantidad pedida y
aparecían unidades sin origen visible. La tarjeta "Avance sobre el total"
también contaba la línea entera (`committed`/`saldo` mezclados).

**Regla**: en SOLICITUD cada cantidad se contabiliza en la fila donde fue
pedida — columnas, historial de tramos y avance usan SÓLO la porción directa
(`directTotal` / `directCommitted`); lo aportado por un compuesto vive en la fila
del compuesto (`compositeBalance`, mínimo entre componentes). La suma de los
tramos de una fila cierra por construcción contra su cantidad pedida. Carga de
precios (fusión frente al proveedor) y Resumen (lo efectivamente comprado) sí
muestran el total — con el desglose de procedencia en tooltip.

**Lección**: una separación de procedencia hay que llevarla a TODAS las
lecturas de la misma vista, no sólo a las que motivaron el bug. Cuando una
regla se aplica "a la fila", revisar cada sub-vista subordinada (historial,
tarjeta de avance, contadores) que lee el mismo dato con otro helper.

---

## 2026-08-26 — Pedido no ejecutado: la celda "En curso" debía quedar minimalista

**Contexto**: en una tanda anterior se pidió que la celda EN CURSO mostrara
sólo la cantidad y la ubicación en tooltip; se dejó la ubicación inline
("● 15 uni — orden 04"), lo que ensanchaba la fila. El usuario tuvo que
repetir el pedido.

**Regla**: celda = ÚNICAMENTE el número (con la señal de acento sutil);
ubicación y desglose por etapa en el tooltip ("25 uni — carga de precios ·
25 uni — orden 03"); el tooltip de compuestos (componente más atrasado) va en
el MISMO tooltip, nunca en la celda.

**Lección**: cuando un pedido de UI dice "sólo X en la celda", no "mejorar"
agregando contexto inline. Y al cerrar, verificar cada punto del pedido contra
el render final, no contra la intención: un punto omitido es un pedido a
repetir.

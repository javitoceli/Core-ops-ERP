# Core Ops ERP — resumen de producto para la presentación

> Documento para leer antes de presentar el producto. Describe lo que la aplicación hace
> hoy (2026-09-03), lo que no hace todavía y cómo mostrarla. Todo lo que afirma es
> verificable en el código, en `docs/CURRENT_STATE.md` o en `docs/linea_de_tiempo.md`.
> No es material de marketing: donde algo está a medias, lo dice.

---

## 1. Qué problema resuelve

Una empresa de instalaciones eléctricas industriales no vende un producto: cotiza una obra
a partir de un cómputo, gana o pierde esa cotización, y si la gana compra los materiales a
lo largo de meses, en tandas, con precios que cambian entre el día que cotizó y el día que
compra. El ciclo real tiene tres momentos que las herramientas genéricas tratan como si
fueran uno solo.

El primer momento es el **cómputo**: la oficina técnica arma la lista de materiales y mano
de obra de la obra, organizada por niveles y tipologías (una planta baja con veinte
oficinas iguales no se computa veinte veces: se computa una vez y se multiplica). Ese
cómputo necesita precios, y los precios los tiene otra área —Compras— que los consigue
llamando a proveedores. Entre ambas hay un ida y vuelta constante: "¿cuánto vale este cable
en marca X?", "no hay de esa marca, ¿sirve la Y?", "este compuesto cambió, volvé a
cotizarlo". En una planilla ese ida y vuelta vive en mails y WhatsApp, y el precio que
termina en la cotización no tiene fecha ni origen.

El segundo momento es la **cotización**: la gerencia toma el costo directo, aplica
beneficios y ajustes, y decide el precio final. El número que se le manda al cliente tiene
que quedar congelado: si tres semanas después el dólar se movió, la cotización enviada
sigue siendo la que se envió.

El tercer momento es la **compra por tramos**: cuando el cliente acepta, la obra no se
compra entera el primer día. Se compra el cable de la primera etapa en marzo, los tableros
en mayo, la iluminación en agosto. Cada tramo se cotiza con tres proveedores, se elige
uno, la gerencia aprueba una orden, se paga, se factura, llega. Para saber si Compras
compró bien hay que comparar contra lo cotizado, pero lo cotizado tiene cinco meses y la
comparación honesta exige actualizarlo con un índice, no mirarlo crudo. Parte del material
puede salir de stock propio y no de caja. Y al final alguien tiene que poder responder
"¿cuánto salió de verdad esta obra y cuánto habíamos previsto?".

Un ERP genérico modela compras como un catálogo con órdenes; una planilla modela el
cómputo pero pierde la trazabilidad en cuanto dos personas la tocan. Ninguno de los dos
tiene el concepto de precio que envejece, de solicitud de precio como conversación entre
áreas, de tramo de compra con su referencia indexada, ni de stock declarado dentro de un
tramo. Core Ops ERP está construido alrededor de exactamente ese ciclo, con el caso piloto
de IEC como primera configuración.

---

## 2. Qué hace hoy, área por área

La aplicación es web (Next.js sobre Supabase/Postgres), con login por usuario y
contraseña, y se instala como aplicación de escritorio desde Edge o Chrome. Tiene un Panel
General con una tarjeta por área y, dentro de cada área, una navegación propia.

### Oficina Técnica

Es el área más cerrada. Tiene la lista de obras, el detalle de cada obra con sus
revisiones, y el **workspace de cómputo** de una revisión, que es la pantalla central del
producto.

El cómputo se organiza en **niveles** (planta baja, primer piso) y **tipologías** dentro
de cada nivel (oficina tipo, baño tipo), cada una con su multiplicador; el total de la
revisión se arma multiplicando cada ítem por su tipología y su nivel. La tabla se divide
por categoría (canalización, cables, cajas, módulos, tableros, etc.) y cada categoría de
material tiene un **porcentaje de Varios** editable que se suma al subtotal.

La carga de ítems no es de tipeo libre: cada fila elige familia y designación desde el
catálogo con un buscador tolerante a acentos y orden de palabras, y hay una barra de carga
rápida para agregar ítems sin salir del teclado. Lo que no existe en el catálogo entra por
una fila manual. Cambiar la unidad de un ítem limpia su precio, porque el precio pertenecía
a la otra unidad.

Los **compuestos** (por ejemplo, una boca de iluminación con su caja, su caño, su cable y
su módulo) son ítems del catálogo con **receta**: una lista de componentes con cantidad y,
opcionalmente, marca fija. El precio del compuesto se calcula en la base de datos a partir
del precio vigente de cada componente, de forma recursiva (un compuesto puede contener
otro). Oficina Técnica es dueña de la estructura de la receta; Compras es dueña de precios
y marcas. Cuando OT cambia una receta que ya se pidió, avisa a Compras desde la propia
pantalla.

Cada revisión tiene un panel de **Solicitud de precio** con dos pestañas: **Análisis**
(qué ítems tienen precio vigente, cuáles están viejos y cuáles no tienen) y
**Solicitudes** (las que se mandaron a Compras, con su fecha objetivo, su estado y un hilo
de consulta por ítem). El panel **Resumen** muestra los totales y comparaciones entre
niveles y lleva el botón **Enviar a Gerencia**. Un tercer panel, **Compras B**, muestra las
consultas que Compras hace sobre esta obra durante la compra, y aparece sólo cuando la obra
está en compra.

La columna derecha es un gadget de lectura: totales, peso por rubro, cobertura de precios.
Hay modo foco que esconde ambas columnas laterales.

### Compras A — Cotización

Es el lado del comprador que consigue precios. Tiene tres pantallas.

**Precios** es el catálogo de precios por ítem: un árbol categoría → familia, la tabla de
ítems y, al abrir uno, el detalle con todos los precios cargados por proveedor, la
dispersión entre ofertas y el mejor resaltado. Desde ahí se cargan precios nuevos. Un
gadget lateral muestra el **dólar oficial** vivo con su evolución de 30 días y el
**historial semanal del menor precio** del ítem abierto. Hay una protección contra errores
de carga: si el precio tipeado es groseramente distinto del mejor vigente, la app pide
confirmación antes de guardar.

**Solicitudes** es el tablero donde llegan los pedidos de precio de Oficina Técnica. Cada
obra es una tarjeta; cada pedido es un **carril** que avanza por cuatro etapas —solicitud,
en proceso, esperando proveedor, precio listo— con una señal distinta para lo urgente y
para lo recién llegado. Abrir el pedido muestra los ítems consolidados por identidad: si
OT pidió el mismo cable en doce lugares, Compras ve una fila "×12" y carga el precio una
sola vez. Desde ahí se marca "pedido a proveedor", se carga un **precio borrador**
(informal, sirve para que OT avance, no entra al catálogo) o el **precio oficial**. La
**marca pedida** viaja fija desde OT; Compras carga el precio de esa marca o asigna una
**variante** de otra marca, y en ambos casos el pedido se resuelve automáticamente para
todas las instancias del ítem. Cada ítem tiene un hilo de consulta con OT, con adjuntos.

**Catálogo** es la cuarta pestaña del área y se describe aparte.

### Catálogo

Es el ABM de la estructura: categorías, familias y códigos, unidades y presets de cómputo.
Los ítems en sí se administran desde la pantalla de Precios de Compras A. El catálogo del
piloto se importó desde las planillas históricas de IEC con scripts idempotentes y tiene
hoy 1.342 ítems en ocho categorías (31 de ellos compuestos con receta), 11 proveedores y
488 precios activos (conteo del 2026-09-03 sobre la base local, que es la que se espejó a
la demo).

### Compras B — Obra

Es el área más grande: cubre la compra completa de una obra ganada. Cuando una revisión
queda aceptada por el cliente, la primera vez que Compras B la abre se genera la
**solicitud de compra**: una planilla congelada con una fila por ítem, cantidades
consolidadas y la referencia de precio con la que se cotizó (los compuestos ya explotados
en sus componentes, con la trazabilidad de qué aportó cada uno). Esa planilla no se
recalcula sola: es el punto fijo contra el que se mide toda la compra.

La compra avanza por **seis pasos** que se leen como un tren:

1. **Solicitud** es la bolsa. Es el único lugar donde se deciden cantidades: qué parte de
   cada ítem se compra ahora (eso crea un **tramo**), qué parte sale de **stock** propio, y
   qué queda pendiente. Los compuestos se asignan enteros y el sistema reparte a sus
   componentes. Cada fila muestra pedido, comprado, en curso y saldo, y las cantidades de
   un tramo cancelado vuelven al saldo.
2. **Carga de precios** es la pantalla de quien está al teléfono: hasta tres proveedores
   por tramo con precio, marca, plazo y moneda. Cada precio se compara contra la referencia
   cotizada **actualizada por índice CAC** (materiales), no contra el número viejo. Un tramo
   nuevo de un ítem ya comprado hereda los proveedores del tramo anterior, marcados como
   sin validar hasta que alguien los confirma.
3. **Estrategia** es donde se elige: proveedor por tramo, a mano o con tres reglas
   automáticas (menor precio, menor plazo, equilibrio), con la posibilidad de fijar una
   elección para que las reglas no la toquen y de tildar qué tramos entran en el envío. Al
   pie está el envío a aprobación de Gerencia.
4. **Órdenes de compra** lista las órdenes en espera y las aprobadas. Desde una orden
   aprobada se generan los **pedidos** por proveedor. Una orden devuelta por Gerencia
   retiene sus tramos hasta que Compras la retoma o elimina el registro.
5. **Seguimiento de pedidos** es un tablero de carriles por pedido: pago (con registro de
   desvío si se pagó otro precio u otro proveedor), facturas, envío (plazo por proveedor,
   llegadas parciales, cancelaciones con o sin devolución del dinero, reserva del stock) y
   listo.
6. **Resumen de compra** es el registro de la plata que ya salió: un renglón por tramo
   pagado, con lo cotizado, lo indexado, lo aprobado, el desvío al pagar y el valor de
   stock, y totales al pie. Se imprime en A4 apaisado.

En la cabecera viven cuatro tarjetas: avance, total, la **tarjeta del índice CAC** (mes
base, mes aplicado, valores, porcentaje) y el **dólar de referencia** (automático con
gráfico o manual). Cambiar el índice recalcula toda la planilla viva al instante; el
coeficiente se sella cuando el tramo se envía a aprobación y no se toca más.

Compras B tiene hilo de consulta por línea con Oficina Técnica, exportación a PDF y Excel
de lo que muestra cada paso, e impresión por orden y por pedido.

### Gerencia

Tiene un shell de tres columnas —áreas, obras, tablero— con modo foco. Dos tableros:

- **Dashboard de la revisión**: costo directo de materiales y mano de obra, beneficio
  sobre materiales y beneficio general con porcentajes editables, ajustes ad hoc
  (logística, riesgo, financiación), composición del precio cotizado, cascada de precio,
  composición de materiales por rubro y estadísticas por nivel. Los porcentajes son una
  simulación local del gerente: se guardan en el navegador, no en la base.
- **Aprobación de órdenes de compra**: cuando Compras B envía una orden, Gerencia la ve
  con cuatro estrategias comparadas (la propuesta de Compras, menor precio, menor plazo,
  equilibrio), el ahorro o sobrecosto contra lo cotizado indexado, el monto a caja a
  autorizar y —si hay stock— el valor del stock aparte, sin sumar. Aprueba (se congela un
  snapshot, se asigna número de orden y se guarda el dólar del momento) o devuelve con
  comentario. Si hay varias órdenes esperando, las ve todas y elige cuál abrir; si la orden
  es corrección de una devuelta, lo dice. Puede además dejar una consulta de detalle
  técnico, que aparece en la Estrategia de Compras B.

La pasada visual de Gerencia con los tokens del sistema se hizo el 2026-09-03; la revisión
del dueño del producto en los tres temas sigue pendiente.

### Pañol

Declarado en la navegación, sin pantalla. Hoy lo más cercano es la reserva de stock dentro
de Compras B: un tramo puede declarar qué cantidad sale de stock y Seguimiento pide que esa
reserva se marque antes de dar el pedido por listo. No hay inventario ni descuento de
existencias.

### Los conceptos que atraviesan las áreas

- **Madurez de precio por edad.** Un precio oficial nace *Actualizado*, pasa a
  *Proyectado* a los 30 días y a *Desactualizado* a los 120, con plazos configurables por
  organización. Entre los que compiten gana el menor; un precio viejo no gana por ser
  oficial. Un compuesto sólo se muestra *Actualizado* si todos sus componentes lo están.
- **Snapshots que no se mueven.** La cotización enviada al cliente, la planilla de la
  solicitud de compra, la orden aprobada y el sello del índice son puntos fijos. Todo lo
  demás es vivo y se propaga.
- **Identidad viva del ítem.** Un ítem tiene una sola identidad; cambiar su marca o unidad
  lo cambia en todos lados. No hay copias desactualizadas.
- **Comunicación en tiempo real entre áreas.** Una solicitud que llega, un precio que se
  carga, una orden que Gerencia aprueba, un mensaje en un hilo: aparecen en la pantalla de
  la otra área sin recargar. Si el canal se cae, hay un respaldo barato que verifica cambios
  sin recargar la página entera.
- **Precio borrador, marca pedida y variante.** Descritos en Compras A: son las tres
  piezas que permiten que Compras avance sin romper la identidad del pedido.
- **Memoria de decisiones.** Quién fijó una elección y cuándo, el motivo opcional del
  fijado, el comentario de una devolución, el medio por el que Gerencia dio el OK, el
  motivo de un desvío al pagar: se registran sin exigirse, y quedan para leerlos después.

---

## 3. Decisiones de diseño que vale la pena contar

**No hay inferencia por IA en la lógica.** Todo lo que la aplicación calcula —madurez,
competencia de precios, coeficiente de índice, estrategias, saldos, resultados— es
determinista y explicable: la misma entrada produce la misma salida y cada número se puede
seguir hasta su origen. La "lectura ejecutiva" de Gerencia son frases armadas a partir de
los números, no un modelo. Hay un botón "Asistente IA — próximamente" en el dashboard de
la revisión que hoy no hace nada.

**Tokens semánticos y tres temas.** Ningún componente conoce un color: consume roles
(superficie, texto, acento, positivo, negativo, alerta) que se resuelven en tres temas
—oscuro, gris y claro—. Cambiar la identidad visual de la empresa es cambiar valores en
un archivo, no tocar pantallas. Hay un lint que falla si alguien introduce un color crudo.

**Realtime como ley.** Toda comunicación o cambio de estado entre áreas nace en vivo. No
es una feature de una pantalla: es una regla del proyecto que cada módulo nuevo cumple al
construirse.

**Las funciones se ganan el lugar.** Se agrega lo que el flujo real pide y se saca lo que
no cumple una función: el panel de flujo viejo de Compras B se desmontó cuando el envío
pasó a vivir en Estrategia, la palabra "paquete" se eliminó de la interfaz, el motivo de
un desvío es opcional porque un motivo obligatorio produce basura, y el bloqueo global de
"una sola orden en revisión" se levantó cuando la protección real por tramo lo hizo
innecesario.

**La interfaz responde al instante.** Toda acción del usuario se refleja en pantalla de
inmediato y el servidor confirma en segundo plano; si falla, el cambio se revierte y el
motivo se muestra donde se disparó la acción. No hay pantallas grises esperando al
servidor.

**Los números de dinero pasan por una sola función.** Conversión de dólar, descuento,
redondeo a centavos: viven en un módulo y todas las áreas lo usan. Lo mismo para la
madurez, la búsqueda de texto y el índice.

---

## 4. Lo que NO está todavía

- **Permisos por área.** Hay login, pero cualquier usuario que entra ve y opera todas las
  áreas. El selector "Ver como…" de la demo sólo cambia la navegación que se muestra; no
  restringe nada.
- **Bloqueo de edición concurrente.** Dos personas pueden editar el mismo cómputo o la
  misma solicitud a la vez. Los cambios se propagan en vivo, pero no hay un mecanismo que
  avise "esto lo está editando otro".
- **El tren de estados de la revisión entre OT y Compras B.** De todas las transiciones
  (Gerencia observa, aprueba para enviar, enviada al cliente, aceptada, rechazada,
  reemplazada) sólo "Enviar a Gerencia" tiene botón. Las demás existen como acciones de
  servidor sin pantalla; la obra de demostración llegó a "aceptada por el cliente" por
  datos, no por la interfaz. Es el hueco principal del sistema.
- **Memoria de proveedores.** Está analizado y sin implementar: que Compras B recuerde a
  qué proveedor le compró cada producto y a qué precio para sugerirlo la próxima vez. Hoy
  sólo se heredan los proveedores entre tramos del mismo ítem dentro de la misma obra.
- **Entorno de prueba.** Hay desarrollo local (Supabase en Docker) y una demostración
  publicada en Vercel con una foto de los datos locales. No hay un entorno intermedio ni
  datos de producción; la foto de la demo se rehace a mano.
- **Rendimiento con muchas obras.** Compras B y Gerencia cargan todos los datos de la
  organización al abrir la página. Con el piloto funciona; con decenas de obras activas va
  a necesitar cargar por obra. Está medido y documentado, no resuelto.
- **Autorización urgente y anulación** de una orden aprobada: la anulación está; la
  autorización urgente quedó sin entrada en la interfaz al rediseñar Compras B.
- **Panel de configuración de OT** para los plazos de madurez y el coeficiente de
  proyección. Hoy son los valores por defecto (30 / 90 días, coeficiente 1,0, que es un
  placeholder: un Proyectado no ajusta su precio todavía).
- **Pañol y Técnicos de Obra**: sólo declarados.
- **Tests automáticos.** La suite E2E se escribió en mayo y junio y quedó atrás de la
  reestructura de Compras B; hoy la validación por tanda es lint, tipos y build, más prueba
  manual. La reconciliación de la suite está pendiente.

---

## 5. Recorrido sugerido para una demo de 15 minutos

Antes de empezar: entrar a la demo publicada con el usuario administrador, elegir el tema
oscuro (es el default) y tener dos pestañas abiertas para mostrar el tiempo real. Los
tiempos son aproximados.

1. **Panel General (1 min).** Abrir `/dashboard`. Mostrar las tarjetas de área y contar el
   ciclo: cómputo → cotización → compra. Si la demo tiene "Ver como…" habilitado, mostrar
   que cada área tiene su propia navegación.

2. **Oficina Técnica — el cómputo (3 min).** Abrir la obra de demostración y su revisión.
   Mostrar la columna de estructura (niveles y tipologías con multiplicador), la tabla por
   categoría, cargar un ítem desde la barra rápida, cambiar el porcentaje de Varios de una
   categoría y ver el subtotal moverse. Abrir un compuesto y mostrar sus componentes en el
   tooltip. Abrir el panel Solicitud de precio → Análisis: señalar los chips de madurez
   (Actualizado, Proyectado, Desactualizado, Sin precio) y mandar una solicitud a Compras.

3. **Compras A — Solicitudes, en la otra pestaña (3 min).** Sin recargar, la solicitud
   apareció en el tablero con la señal de novedad. Abrir el carril: los ítems consolidados
   "×N", la marca pedida. Cargar un precio borrador y ver el carril avanzar a Listo con la
   marca "borradores"; después cargar el oficial de esa marca y ver que se resuelve para
   todas las instancias. Escribir un mensaje en el hilo y volver a la pestaña de OT: el
   badge de no leídos se encendió solo.

4. **Compras A — Precios (1 min).** Abrir un ítem cualquiera: precios por proveedor,
   dispersión, mejor precio resaltado, dólar oficial con su curva y el historial del menor
   precio. Cargar un precio disparatado para mostrar el aviso anti-error y cancelar.

5. **Compras B — pasos 1 a 3 (4 min).** Abrir la obra demo. **Solicitud**: asignar
   cantidad a un ítem, marcar parte como stock, mostrar comprado / en curso / saldo.
   **Carga de precios**: cargar un proveedor en un tramo, mostrar la comparación contra la
   referencia indexada y tocar la tarjeta CAC para que la planilla recalcule en vivo.
   **Estrategia**: elegir a mano, aplicar "menor precio", fijar uno, tildar y enviar a
   aprobación.

6. **Gerencia — aprobación (2 min).** En Gerencia → Compras B, la orden apareció sin
   recargar. Comparar las cuatro estrategias, mostrar el monto a caja y el valor de stock
   aparte, y aprobar. Volver a Compras B: la orden ya tiene número.

7. **Compras B — pasos 4 a 6 (1 min).** Generar pedidos por proveedor, en Seguimiento
   confirmar un pago (o registrar un desvío), y cerrar en Resumen mostrando que sólo entra
   lo pagado, con el signo del resultado y el botón de impresión.

Si sobra tiempo: cambiar de tema desde el menú de cuenta y mostrar que toda la app sigue
coherente; instalar la app desde el navegador.

Qué evitar en la demo: las transiciones de estado de la revisión que no tienen botón
(observar, aprobar para enviar, aceptar), Pañol, y cualquier obra que no sea la de
demostración en Compras B.

---

## 6. Cronología breve

- **Abril 2026.** Arranque: esquema base, catálogo con taxonomía, workspace de cómputo
  manual, Compras A con carga de precios, primer dashboard de Gerencia de sólo lectura.
- **Mayo 2026.** Flujo de revisiones y elegibilidad para Compras B; carga del catálogo
  piloto de IEC desde Excel; compuestos con receta, cálculo recursivo en la base, roles
  OT/Compras y marca fija; solicitudes de precio OT ⇄ Compras con resolución por
  identidad; madurez de compuesto en tres estados; Optimistic UI en Compras B y Gerencia;
  primera suite E2E; componentes base (Button, Badge, Modal, Tabs).
- **Junio 2026.** Supabase local para desarrollo; rediseño de OT y de Carga de precios de
  Compras A (dispersión, globos por proveedor, dólar oficial, historial semanal,
  anti-error); Inter como fuente única y capa de tokens con tres temas; navegación por área
  de dos estados; tablero de carriles de Solicitudes, hilo por ítem con adjuntos, precio
  borrador; caducidad por antigüedad que reemplaza el oficial-first; ley de tiempo real
  entre áreas; lint de criterio.
- **Julio 2026.** Precios en dólares derivados del oficial vivo; paridad local ↔ remoto.
- **Agosto 2026.** Compras B V2 completa: planilla congelada, órdenes, pedidos, chat con OT,
  exports; reestructura Solicitud → Orden → Pedido; el tramo como unidad de compra con
  referencia indexada por CAC/ICC, coeficiente vivo/sellado, herencia entre tramos, stock
  dentro del tramo, desvío al pagar; reestructura de seis pasos ("la bolsa"); pulido final
  con conteo por procedencia, N órdenes en espera, devolución que retiene tramos y Resumen
  como registro de lo pagado.
- **Septiembre 2026.** Preparación de la demo: despliegue en Vercel con el Supabase hosted,
  pulido de Solicitudes (orden de tickets, borrador que lleva a Listo, Actualizar / Nuevo,
  variante), app instalable, espejo de datos local → hosted, pasada visual de Gerencia y
  este documento.

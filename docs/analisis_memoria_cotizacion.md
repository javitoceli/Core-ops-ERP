# Análisis — Memoria de cotización por producto (punto I, 2026-08-25)

> **Estado: ANÁLISIS, sin implementar.** Pedido de la tanda "Compras B — bugs
> pendientes, ajustes visuales y análisis de memoria". Evalúa el modelo
> propuesto por el usuario; no introduce decisiones nuevas sin acordar.

## El modelo propuesto (resumen)

Guardar, por organización, el **último precio cotizado por producto +
proveedor** (proveedor, marca, precio unitario, fecha — sin plazo). Al abrir
un tramo, precargar los 3 proveedores más recientes como **heredados sujetos a
validación** (mecánica ya existente); en el selector de proveedor, destacar
los que tienen memoria. Clave = nombre del producto tal como llega de OT
(nombre nuevo ⇒ memoria vacía, aceptado). Sin historial navegable, sin
administración.

## 1. Viabilidad y complejidad real

**Viable y de complejidad MEDIA-BAJA.** Los tres pilares ya existen:

- La mecánica de **herencia sin validar** (`inherited_pending`, T4/mig 071) es
  exactamente el estado que la memoria necesita: precio precargado con su
  fecha original, que no cuenta como cotización válida hasta confirmarse y
  bloquea el envío si no se valida. La memoria es "herencia entre solicitudes"
  en lugar de "herencia entre tramos" — mismo contrato, otra fuente.
- El **punto de escritura es único**: `saveQuoteOption` (toda cotización pasa
  por ahí). Un upsert adicional a la tabla de memoria en esa acción cubre el
  100 % de las escrituras, incluida la validación de un heredado con precio
  nuevo.
- El **punto de lectura es único**: `openSegment` / `inheritOptionsInto`. Hoy
  la herencia copia del último tramo de la MISMA línea; la memoria agrega un
  fallback cuando no hay tramo previo (solicitud nueva).

Estimación honesta: una migración (tabla + RLS + índice), ~30 líneas en
`saveQuoteOption`, ~60 en la lectura al abrir tramo, y el destacado en el
selector del `SlotEditor`. Una tanda corta.

## 2. Dónde vivirían los datos

Tabla nueva, p. ej. `org_quote_memory`:

```
organization_id  uuid  (RLS por is_org_member, como todo)
product_key      text  — nombre normalizado (ver riesgos)
supplier_id      uuid null + supplier_name text  — proveedor (libre incluido)
brand            text null
currency / unit_price / discount_pct / net_price_ars  — como quote_options
usd_rate         numeric null (si USD: el dólar de esa cotización)
price_date       date  — fecha de la cotización
unique (organization_id, product_key, supplier_key)
```

- **Alcance por organización** (obligatorio — la memoria de IEC no puede
  filtrar a otra org). RLS `is_org_member`, patrón de `price_index_values`.
- **`product_key`**: recomendación — `normalizeIdentity(designation)`
  (`lib/textSearch`, ya usado para identidad de líneas), no el nombre crudo:
  neutraliza mayúsculas/acentos/espacios dobles sin cambiar el contrato
  "nombre distinto ⇒ memoria vacía".
- **`supplier_key`**: `supplier_id` cuando existe; para proveedores de texto
  libre, el nombre normalizado. Un registro por producto+proveedor, upsert.
- **Reset de la base**: la memoria es un dato OPERATIVO acumulado, no
  derivable — un `db:reset` la pierde, igual que las cotizaciones mismas. Si
  eso importa en dev, entra en el seed como cualquier otro dato demo. En
  producción no hay resets.

## 3. Convivencia con la herencia entre tramos

**No se superponen: son la misma mecánica con fuentes en cascada.** Regla
propuesta (a confirmar cuando se implemente):

1. Si la línea tiene tramos previos con cotizaciones → **gana la herencia
   entre tramos** (ya implementada; es más específica: mismo caso, misma
   obra, mismas condiciones).
2. Si NO hay tramo previo (solicitud nueva, producto recién llegado) → la
   memoria puebla hasta 3 slots como `inherited_pending`, con la `price_date`
   original de cada proveedor.

El slot heredado de memoria es indistinguible del heredado entre tramos para
el resto del sistema (mismo flag, mismo gate de envío, misma validación de un
click) — cero ramas nuevas río abajo.

## 4. Riesgos

- **Colisiones de nombre** (dos productos distintos, mismo nombre): la
  memoria mostraría precios del otro producto. Mitigación real: cuando la
  línea tiene `catalog_item_id` (la mayoría, vía OT), usar ESE id como clave
  primaria de memoria y el nombre sólo como fallback para líneas manuales.
  Recomendación fuerte: clave = `catalog_item_id ?? nombre normalizado`.
  Cambia poco el modelo y elimina el riesgo grueso; el criterio "nombre
  cambia ⇒ memoria vacía" se mantiene para las líneas sin ítem de catálogo.
- **Escrituras concurrentes** (dos usuarios cotizan el mismo producto): el
  upsert por clave única resuelve — gana el último write. Riesgo real bajo:
  el peor caso es que la memoria guarde el precio de hace 5 minutos en lugar
  del de hace 2. Sin transaccionalidad extra.
- **Precio viejo que parece vigente**: mitigado por diseño — llega como
  heredado sin validar con su fecha visible ("cotizado hace N meses") y el
  envío se bloquea hasta validar. Es el mismo contrato anti-riesgo de T4.
- **USD**: guardar moneda + dólar de esa cotización (como ya hace la
  herencia); al validar, el usuario decide si el precio sigue.

## 5. Rendimiento al abrir un tramo con muchos ítems

Hoy `bagAssignLines` / `openSegment` ya hacen 1-2 queries por línea al crear
tramos en bloque. La memoria agrega **una sola query por lote** si se lee bien:
`select ... from org_quote_memory where organization_id = X and product_key in
(…claves de las líneas…) order by price_date desc` y se reparte en memoria
(top 3 por producto). Con el índice único de la tabla es un lookup barato;
impacto esperable: despreciable frente a lo existente. La regla es NO leer
por-línea en loop (LEY DE PERFORMANCE §2 del Master Plan).

## 6. ¿Hay un modelo más simple que logre lo mismo?

Se evaluaron dos alternativas:

- **"Sin tabla": leer las últimas quote_options de otras solicitudes.** Query
  sobre `purchase_quote_options` join `purchase_case_lines` por identidad, al
  abrir el tramo. Evita la tabla y el doble-write… pero la "memoria" queda
  esparcida en N casos (query cara y creciente), depende de que los casos
  viejos no se archiven/borren, y la semántica "último precio por proveedor"
  exige un `distinct on` por producto+proveedor sobre una tabla que crece con
  cada solicitud. Más frágil y más lenta que una tabla chica de último-valor.
  **No recomendada.**
- **Usar `supplier_prices` (el catálogo de Compras A).** Ya es una memoria de
  precios por producto+proveedor… pero con OTRO contrato: es la fuente
  oficial de referencia (madurez, competencia, cascada a presupuestos).
  Escribir ahí cada cotización telefónica de Compras B contaminaría la
  referencia comercial con precios operativos no curados, y dispararía
  triggers de cascada. **Explícitamente NO** — son dos vidas distintas del
  precio (referencia curada vs. memoria operativa), como ya se separaron los
  dos coeficientes de índice.

**Conclusión:** el modelo propuesto ES el simple correcto. Único ajuste
recomendado: clave por `catalog_item_id` con fallback a nombre normalizado
(punto 4), y lectura por lote (punto 5). Nada más — sin historial, sin
pantallas de administración, tal como se pidió.

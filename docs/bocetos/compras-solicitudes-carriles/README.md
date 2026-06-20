# IEC · Compras — Solicitudes · CARRILES (variante swimlanes)

Variante de la pantalla de **Solicitudes** de Compras. Misma idea que el "Tablero por
obra", pero el tablero **no apila tarjetas en columnas**: cada pedido tiene **su propio
carril horizontal** y se desliza por las 4 etapas de izquierda a derecha. El pedido 3
puede terminar antes que el 1 — cada uno mantiene su fila, **nunca se mezclan ni se
pisan**. Al hacer clic en un pedido se abre un **drawer** con el checklist de ítems.

> Es la alternativa a `handoff_compras_solicitudes/` (que usa columnas Kanban).
> Mismo sistema visual, mismos tokens y los **3 temas**. Elegí una de las dos.

Entrega **HTML + CSS + JS plano** (sin build, sin framework). Abrí
`Compras - Solicitudes Carriles (pulido).html` y funciona.

![preview](preview.png)

---

## 1. Estructura de archivos

```
Compras - Solicitudes Carriles (pulido).html   → pantalla (markup + orden de scripts)
DESIGN_TOKENS.css     → tokens copy-paste (dark + light + grey)
assets/
  boceto-c.css        → SISTEMA DE DISEÑO: tokens, Inter, 3 temas, componentes base
  carriles.css        → estilos propios (panel de obras, globo, carriles, drawer)
  carriles.js         → lógica + datos mock (OBRAS) + render + drawer + temas
  iec-icons.js        → íconos SVG. window.icon(name) / window.hydrateIcons(root)
  iec-logo-blanco.png
screenshots/          → 3 temas + pedido abierto (drawer)
preview.png
```
Carga al final del `<body>`: `iec-icons.js` y luego `carriles.js`. `boceto-c.css`
primero (tokens), `carriles.css` después.

---

## 2. Layout

`.app { grid-template-columns: 62px 304px 1fr }` — igual que la otra variante:
**rail mini** · **panel de obras** (pestañas Tablero oficial / Historial + buscador +
filtros por área y urgencia) · **main** (globo de la obra + tablero de carriles).
El **drawer** del pedido abierto se monta en `#drawerHost` (fijo, sobre todo).

---

## 3. El tablero de carriles (`.swim`)

Una **grilla**: filas = pedidos, columnas = las 4 etapas.

| # | Etapa | key | En la celda |
|---|---|---|---|
| 1 | **Solicitud** | `solicitud` | lo que llegó de O. Técnica: mensaje del técnico + fecha. Botón *abrir → pasa a proceso* |
| 2 | **En proceso** | `proceso` | analizando ítems |
| 3 | **Esperando proveedor** | `prov` | pedí x/total · faltan N por pedir |
| 4 | **Precio listo** | `listo` | x/x con precio · cotización lista |

Cada fila tiene **una sola celda activa** (donde está la tarjeta, en la etapa actual);
las etapas ya recorridas muestran un **nodo ✓** sobre un **riel sólido**, y las
pendientes un **nodo hueco** sobre **riel punteado**. Así se lee de un vistazo dónde va
cada pedido sin que se mezclen entre sí. Los **cancelados** quedan con su fila atenuada,
detenidos en su etapa (riel cortado).

> **Cambio de nombre:** la primera etapa se llama **"Solicitud"** (no "Pedido") para no
> confundir con el concepto general de pedidos. Ahí aparece la solicitud tal como llegó.

---

## 4. El pedido abierto — drawer (`.drawer`)

Click en un pedido (carril o etiqueta) → se abre el drawer. **Si estaba en *Solicitud*,
al abrirlo pasa solo a *En proceso*** (ya lo viste — no hace falta tildar "visto").

Contenido:
- **Cabecera**: título, Rev, pill de etapa, de quién/cuándo, urgencia y el **mensaje de
  Oficina Técnica**.
- **Tabla de ítems** (`.ditab`), una fila por ítem (`line`):
  - **Designación** + **comentario de O. Técnica** sobre el ítem (ej: *"confirmar IP65"*).
  - **Consultar a técnica** (`.qbtn`): abre un **hilo puntual sobre ese ítem** para
    reconsultas del proveedor (temperatura de color, marca alternativa, etc.) — diálogo
    Compras ↔ O. Técnica acotado al ítem, **sin spam**. Muestra un contador si ya hay
    mensajes.
  - **Cant · Un**.
  - **Marcar pedido** (`.ask`): tilde "pedí al proveedor" (guarda proveedor + fecha como
    ayuda-memoria de qué falta pedir).
  - **Precio**: ✓ verde con el valor (listo) · "esperando…" (pedido) · "— por pedir".
- **Footer**: barra de avance (con precio / esperando) + **"faltan N por pedir"** +
  *Cargar precio*.

### Avance automático (sin drag obligatorio)
La etapa del pedido se **deriva de sus ítems** (`deriveStage`): abrir → *proceso* ·
tildás "pedí" en algún ítem → *prov* · todos con precio → *listo*. Cada acción en el
drawer **re-renderiza el carril** y lo hace avanzar solo. El drag manual entre celdas
queda como opción para correcciones, no como mecánica principal.

---

## 5. Temas
**3 oficiales** vía `<html data-theme>`: `dark` (charcoal, default) · `grey` (grafito) ·
`light` (claro cálido). Botón en la topbar; persiste en `localStorage['iec.carriles.theme']`.
Todo el color sale de tokens (sin hex sueltos). Mismo anti-bug de theming que el resto
(no transicionar `background` pintado por `var()`).

---

## 6. Modelo de datos (en `carriles.js`, reemplazar por back-end)

```js
// obra (un globo)
{ id, name, area, requester, client, created, state, note, sleepInfo/closedInfo, pedidos:[…] }

// pedido (un carril)
{
  rev, title, stage,            // 'solicitud'|'proceso'|'prov'|'listo'|'cancelado'
  when, msg, by, urgent, reason,
  lines: [ … ]                  // ítems (ver abajo). Si falta, se sintetizan desde `count`
  count: { total, priced, asked } // sólo para pedidos sin detalle de ítems (demo)
}

// line (ítem)
{
  desig, qty, un,
  ot,                           // comentario de O. Técnica sobre el ítem | null
  asked: { prov, date } | null, // marcado "pedí al proveedor"
  price: '$ …' | null,          // precio cargado → ítem listo
  consult: [ { by:'compras'|'tecnica', text, when } ]   // hilo puntual del ítem
}
```
Derivados que calcula el script: `deriveStage(p)`, `lineStats(p)`, totales y % de la
obra (`obraTotals`), badge (`obraBadge`), mini-caminito (`miniFlow`).

Reglas a validar en el back: `price` implica `asked`; el pedido avanza por acciones
(abrir / marcar pedido / cargar precio), no por mover tarjetas; al cargar **todos** los
precios el pedido queda *listo* y Compras puede avisar a O. Técnica.

---

## 7. Checklist para producción
- [ ] Reemplazar `OBRAS` (misma forma); quitar `synthLines()`/`count` (relleno de demo).
- [ ] Cablear `Marcar pedido` y `Cargar precio` a los endpoints reales.
- [ ] Persistir el **hilo de consulta** por ítem y notificar a O. Técnica.
- [ ] Auto-avance de etapa server-side (derivado de los ítems) + opción de override manual.
- [ ] Archivar/"resurgir" obras (Historial ↔ Tablero oficial).

Sin dependencias externas salvo la fuente Inter (Google Fonts, en `boceto-c.css`).
Íconos: set propio en el prototipo; en producción la guía usa **Lucide**.

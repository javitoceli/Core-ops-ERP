# Investigación — Lista de pedidos fusionada (Compras A · Solicitudes)

> Entrega para aprobación. **No implementa nada.** Resume el sistema **anterior** de
> solicitud de precios (código presente, sin uso en pantalla) y lo compara con el
> **drawer actual** de Solicitudes (carriles), para proponer una síntesis: densidad
> de datos técnicos del anterior + foco y limpieza del actual.
> Maqueta interactiva: [`lista-pedidos-fusionada.html`](./lista-pedidos-fusionada.html)
> (un solo archivo, dos propuestas A/B navegables).

---

## 1. El sistema ANTERIOR (lista densa) — qué mostraba a Compras

Vivía en `app/dashboard/compras-a/RequestsSection.tsx`. La pantalla era un listado de
**solicitudes como tarjetas/burbujas** agrupadas por proyecto + revisión; al abrir una
tarjeta se desplegaba `RequestDetail`, que es la parte relevante para esta tarea: la
**tabla plana (flat) de ítems** que veía Compras.

### 1.1 Columnas de `RequestDetail` (tabla flat de ítems simples)

| Columna | Origen del dato | Notas |
|---|---|---|
| **Designación** | `designation_snapshot` | + `×N` si N tipologías pidieron el mismo ítem (consolidación) |
| **Categoría · Familia** | `category_name_snapshot` · `family_code_snapshot` | snapshot al pedir |
| **Un.** | `unit_symbol_snapshot` | unidad/formato pedido |
| **Marca** | `brand_snapshot` | la marca que fijó OT (ver §2) |
| **Estado precio** | `current_source` → `maturityLabel` | badge canónico (Actualizado/Proyectado/Sugerido/Sin precio) + chip "Oficial modificado" |
| **Precio al pedir** | `current_price_ars` | **snapshot** del precio que OT tenía al crear el pedido (NO se actualiza); si se resuelve, debajo "▸ oficial: $…" |
| **Impacto ≈** | `estimated_impact_ars` (sumado por grupo) | peso económico del ítem en la revisión |
| **Observación OT** | `ot_note` | comentario libre de OT (resaltado violeta si hay nota) |
| **Estado** | derivado open/resolved/cancelled | Abierto (N/M) · Resuelto (N/M) · Cerrado s/precio |
| **(acciones)** | — | "Cargar oficial" + "Cerrar sin precio" |

Datos densos extra que NO están como columna pero sí en la lógica:
- **Consolidación por identidad efectiva** (`consolidateKey`): si OT pidió el mismo ítem
  en varias tipologías, Compras ve **una fila ×N**; cargar el oficial cierra todas a la vez
  (cascade del trigger 029).
- **Resaltado violeta "Modificado por OT"** (`diffsForGroup`): marca **por campo**
  (marca / unidad / precio) lo que OT cargó o cambió a mano respecto del oficial del que
  derivó. Nunca pinta la fila entera.
- **Compuestos**: los ítems-componente NO van en la tabla flat sino en un **árbol
  jerárquico** (`CompositeRequestCard` → `CompositeTreeNodeRow`), con cascada visible,
  estado por hoja, y banner "Composición modificada por OT" (tachados).

### 1.2 Cabecera de cada solicitud (tarjeta)
Fecha de envío, `target_date` (con aviso "necesario para…"), estado de workflow canónico
(Pendiente/En proceso/Realizado/Cancelada), contadores (ítems / abiertos / resueltos /
sin precio) e **Impacto total ≈**. Botón "Cancelar/Cerrar solicitud".

---

## 2. La marca fijada por OT — cómo se presentaba

- OT fija la marca de un ítem; viaja con el pedido como **`brand_snapshot`** en
  `price_request_item` (ver `CURRENT_STATE` §3.2 brand lock, §3.5 variante).
- En la tabla flat, la marca aparece como **columna "Marca"** (texto), y si OT la cargó a
  mano se tiñe de **violeta "Modificado por OT"** (`diffsForGroup`).
- Al cargar el precio (`PriceAddForm` con `lockedBrand`), el input "Marca" sale
  **deshabilitado/gris** (`bg-raise text-muted cursor-not-allowed`) con title
  "Marca fijada por Oficina Técnica". Compras carga el precio **de esa marca**.
- En DB la resolución es **estricta** (trigger 029, `CURRENT_STATE` §3.5): el pedido se
  cierra sólo si `catalog_item_id` + unidad/formato + **marca** coinciden. `brand_snapshot`
  vacío = pedido genérico (cualquier marca cierra).

---

## 3. "Asignar variante (otra marca)" — cómo funcionaba

Mecanismo en `PriceAddForm` (prop **`allowVariant`**) + acción `addSupplierPrice`
(flujo `variant=true`). `CURRENT_STATE` §3.5.

**UI** (`PriceAddForm`):
- Sólo si hay `lockedBrand` **y** `allowVariant=true` (`variantEligible`). Aparece un
  checkbox **"Asignar variante (otra marca)"** (violeta) debajo de la marca bloqueada.
- Al tildarlo: el input "Marca" se **habilita vacío y requerido** (borde violeta); aviso:
  "Cierra el pedido con esta marca y la propaga a los ítems hermanos de la revisión que
  pedían **{marca original}**". Un hidden `variant=true/false` viaja al server.
- Validación cliente: con variante tildada, marca vacía → error.

**Server** (`addSupplierPrice`, `variant=true && fromRequestItemId`):
1. Inserta el precio normal — **sin huella de "variante"** en `supplier_prices` (es un
   oficial más; la marca original sólo vive en `brand_snapshot`, histórica).
2. El trigger 029 **no** resuelve (marca nueva ≠ `brand_snapshot`). La action **resuelve
   manualmente** el `price_request_item` solicitante.
3. **Pin** al budget_item solicitante con la marca nueva.
4. **Propaga a hermanos** de la misma revisión: `budget_items` con designación normalizada
   igual + marca actual = `brand_snapshot` original. Camina budget_item → typology → level
   → revision. NO toca `derived_from_*`, NO toca schema ni el trigger.
5. Rollup de cabecera (incluye `request_id` del variante).

**Dónde se permitía / no:**
- `allowVariant=true` → ítem **simple** de cómputo (la tabla flat).
- `allowVariant=false` → **componente de receta** (la marca fija del componente vive en
  catálogo; para cambiarla hay que editar la receta, no reasignar por pedido).

---

## 4. Qué tiene el ANTERIOR que el drawer ACTUAL no tiene

| Capacidad | Anterior | Drawer actual |
|---|---|---|
| Columna **Categoría · Familia** | ✅ | ❌ (sólo designación + unidad inline) |
| Columna **Unidad** explícita | ✅ | parcial (inline "un: x") |
| Columna **Marca** explícita | ✅ | ❌ (la marca sólo aparece dentro del form de carga) |
| **Estado de precio** (madurez) visible | ✅ badge | ❌ (se quitó a propósito, punto 7c) |
| **Precio al pedir** (snapshot) / **Impacto ≈** | ✅ | ❌ |
| **Consolidación ×N** por identidad | ✅ | ❌ (cada ítem suelto) |
| **Resaltado violeta por campo** (`diffsForGroup`) | ✅ | parcial → reemplazado por **slotChanges Opción C** |
| **Árbol de compuestos** en el pedido | ✅ | (el carril ya separa compuestos) |
| Formato **lista densa** que escala a muchos ítems | ✅ tabla | ⚠️ lista de cards, menos densa |

## 5. Qué tiene el ACTUAL que conviene conservar (fortalezas)

- **Minimalismo y foco en la tarea de Compras**: el objetivo es "conseguir el precio de
  cada ítem"; se quitó el ruido técnico interno (estado de workflow por ítem, punto 7c).
- **Prolijidad visual**: drawer lateral limpio, tipografía y tokens del Design System,
  precio "vivo" a la derecha (resuelto / esperando… / — por pedir).
- **Marcar pedido al proveedor** con registro **"Pedido a {prov} · fecha/hora"** (para
  reclamar demoras) — esto el anterior NO lo tenía.
- **Hilo "Consultar" por ítem** (Compras↔OT, `ConsultaThread`) — nuevo respecto del anterior.
- **Precio BORRADOR por ítem** (informal, aislado, mig 053) — nuevo.
- **Nota de OT** como ícono ámbar + tooltip (Opción E1).
- **`slotChanges` Opción C**: "anterior → nuevo" con tachado (borde frío) para lo que OT
  cambió. Más legible que el violeta por celda del anterior.
- **Optimistic UI** en todo, sin `router.refresh` global.

## 6. Qué sigue VIVO en el código vs. qué quedó sólo documentado

**Vivo y en uso por el drawer actual** (NO tocar):
- `PriceAddForm` con `lockedBrand` / `allowVariant` → lo usa `PedidoDrawer` (`ItemRow`):
  `lockedBrand={item.brandLocked ? item.brandSnapshot : undefined}`,
  `allowVariant={!item.recipeIdSnapshot}`.
- `addSupplierPrice` flujo `variant=true` → se dispara desde el form del drawer.
- `brand_snapshot`, trigger 029, pin + propagación a hermanos → infra viva.
- `ItemVM.slotChanges` (Opción C), `draftPrice` (mig 053), `messages` (consulta).

**Huérfano en pantalla pero presente** (NO borrar, decisión del usuario):
- `RequestsSection.tsx` (tarjetas/burbujas + `RequestDetail` flat + `CompositeRequestCard`).
  Sin importadores: `precios/page.tsx` dejó de traer requests/request_items/árboles.
  Es el **molde de la lista densa** a recuperar.

> **Nota (2026-08-08).** Este punto quedó superado: la lista fusionada se implementó y
> `RequestsSection.tsx` / `RequestDetail.tsx` **fueron eliminados del repo**. La referencia
> original apuntaba a la tabla "tandas recientes" de `CURRENT_STATE`, que ya no existe (el
> documento dejó de ser changelog).

**Sólo documentado / histórico**: la marca "original" de una variante (vive en
`brand_snapshot`, no se materializa en catálogo); el detalle del trigger 029 y del pin.

---

## 7. Síntesis propuesta (lo que reflejan las dos maquetas)

Recuperar del **anterior**: columnas técnicas por ítem (designación, categoría·familia,
unidad, marca) en **formato lista/planilla** que soporta muchos ítems; selección múltiple.

Conservar del **actual**: drawer limpio, precio que carga Compras (sin precio previo),
"Marcar pedido → Pedido a {prov} · fecha", borrador por ítem, slotChanges Opción C,
optimistic. **Drawer más ancho (~media pantalla).**

**Fusión clave — marca pedida + Consultar + variante = UNA sola función:**
- La marca pedida por OT se ve **fijada/gris** ("se necesita esta marca").
- Si no se consigue, Compras **consulta a OT** (hilo) y/o, con la opción de **variante**,
  propone/carga **otra marca**. La vieja "asignar variante" y el "Consultar" nuevo quedan
  unificados en un único control por ítem.

**Ítem oficial modificado por OT**: la fila muestra **"marca anterior → marca nueva"** con
la anterior **tachada** (borde frío, Opción C ya elegida); el ítem llega **sin precio**.

**Acciones por ítem (3)**: "Marcar pedido", "Cargar precio", "Borrador" — sin interrumpir
el flujo de la lista. "Cargar precio" y "Borrador" disponibles aun sin haber marcado pedido.
El form de carga y el de borrador **se mantienen como están** (no se rediseñan).

**Selección múltiple**: checkbox por fila + "Dar de baja seleccionados" con confirmación;
la baja individual también con confirmación.

**Diferencia A vs B**: ubicación de las 3 acciones — **A: a la derecha de cada fila**;
**B: debajo de cada fila**.

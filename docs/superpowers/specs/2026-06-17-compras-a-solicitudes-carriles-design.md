# Spec — Compras A · Solicitudes (tablero de carriles)

> **Estado:** aprobado para planificación (rev. 2026-06-17 — decisiones post-revisión: Historial DENTRO/derivado; pedido particular y Gerencia-origen FUERA; hilo con brainstorm del lado-OT) · **Fecha:** 2026-06-17 · **Flujo:** trunk-based directo sobre `main` (CLAUDE.md §18)
>
> Cuarta pantalla del rediseño área por área (después de OT y de Compras A · Carga de
> precios). Construye la pantalla **Compras A → Solicitudes** (`app/dashboard/compras-a/solicitudes`),
> el **lado-Compras del flujo de solicitudes de precio** que del lado OT ya existe
> (`RevisionRequestsTab`). Es la pestaña hoy deshabilitada en `lib/nav/config.ts`.
>
> **Artefacto visual de guía (Claude Design):** `Compras - Solicitudes Carriles (pulido).html`
> + `assets/carriles.css` / `carriles.js` + screenshots. Es **guía MUY precisa de comportamiento
> e interacción** (carriles por pedido, auto-avance derivado de los ítems, drawer del pedido
> con checklist + hilo de consulta por ítem, 3 temas). Se implementa con **tokens reales** de
> la app y tipografía **Inter-SF** (los tokens y la fuente del boceto NO son fuente de verdad:
> ante conflicto gana el Design System).

## 0. Documentos rectores

- `docs/MASTER_PLAN.md` — Optimistic UI (§6); catálogo canónico de estados / regla de 3
  estados del compuesto (§5); lógica compartida (§7); identidad viva / snapshots / datos
  vivos vs caché (§2, §3, §8); invariantes de performance / 1 round-trip / sin `router.refresh`
  global (§11); migraciones aditivas + paridad local↔remoto esquema+tracking (§9); capa de
  tokens (§9).
- `docs/DESIGN_SYSTEM.md` — tokens por rol (§2); proporción 70/22/8 (§1); app shell rail
  global + columna de área + pestañas deshabilitadas (§7); patrones de área heredables
  (selección de árbol, contraste de buscador, globos, resalte sage, click-to-open) (§7);
  iconografía Lucide + chevron de colapso (§6); tipografía Inter-SF sin mono (§4); anti-bug de
  theming (§5); tooltips por portal (§8).
- `CLAUDE.md` — Optimistic UI obligatorio sin excepción (§3.1); componentes base reutilizables
  (§4); patrones existentes (§3); alcance acotado (§7); trabajo sensible / schema-RLS-precios-
  estados (§11) + flujo de migraciones esquema+tracking (§11.1); causa raíz vs parche (§12);
  trunk-based directo sobre `main` (§18); cierre con resumen breve (§15).
- Spec OT⇄Compras de referencia: feature Solicitudes (globos OT) — `RevisionRequestsTab.tsx`,
  `lib/priceRequests.ts`. Specs de unificación: `…2026-06-15-compras-a-carga-precios-rediseno-design.md`.

Regla dura transversal: **consumir tokens por rol mediante utilidades semánticas, nunca
colores crudos de la paleta Tailwind.**

## 1. Objetivo

Dar a Compras el **tablero de la cola de solicitudes de precio** que llegan **solo de Oficina
Técnica**, con la mecánica del boceto: una obra = un globo; cada **pedido = un carril
horizontal** que avanza por 4 etapas; **auto-avance derivado de los ítems**; **drawer** del
pedido con checklist de ítems, **«marcar pedido al proveedor»**, **hilo de consulta por ítem**
con OT, y la **costura «Cargar precio»** que abre el sistema de carga existente. Todo cableado
a la **máquina de estados canónica ya existente** (no se inventa una nueva) y a la **fuente de
verdad de precios** (catálogo/ofertas reales — no se crea almacén paralelo). 3 temas, Inter-SF,
Optimistic UI sin excepción.

## 2. Punto de partida (qué existe hoy)

### 2.1 La máquina de estados — YA existe y se reutiliza tal cual
Fuente única `lib/priceRequests.ts` (compartida OT⇄Compras):
- **Solicitud** (`price_review_requests`): estados `open` (Pendiente) → `in_progress` (En
  proceso) → `resolved` (Realizado) / `cancelled` (Cancelada). **Derivados de los ítems** por
  `computeRequestStatus(items)` / `rollupRequestStatus({supabase,orgId,requestId})`.
  `requestStatusLabel`, `isRequestActive`.
- **Ítem** (`price_request_items`): `open` (Pendiente) / `resolved` (Resuelto) / `cancelled`
  (Dado de baja). `REQUEST_ITEM_STATUS_LABEL`.
- Columnas reales de `price_review_requests`: `id, organization_id, project_id, revision_id,
  recipe_id, request_type ('revision'|'composition'), requested_by, status, note, created_at,
  updated_at, resolved_at, target_date`.
- Columnas reales de `price_request_items`: `…, designation_snapshot, category_name_snapshot,
  family_code_snapshot, unit_symbol_snapshot, brand_snapshot, brand_locked_snapshot, current_source,
  current_price_ars, estimated_impact_ars, ot_note, status, resolved_supplier_price_id, resolved_at,
  superseded_at, superseded_by, cancelled_at, change_reason, recipe_id_snapshot`.

### 2.2 La costura «Cargar precio» — YA existe y se reutiliza
- `PriceAddForm.tsx` (props clave: `itemId`, `requestItemId`, `lockedBrand`, `allowVariant`,
  `lockedSupplierId`, `currentBestArs`, `onSaved(resolvedItemIds)`) → `addSupplierPrice(formData)`
  → **trigger 029** resuelve por identidad estricta y devuelve `resolvedItemIds` exactos →
  pin a `budget_items` + rollup de cabeceras. El precio cae a catálogo/oficial. **No se
  reconstruye nada de esto.**
- Cancelación: `cancelPriceRequest` / `cancelPriceRequestItem` + `rollupRequestStatus`
  (ya compartidas; OT las envuelve).

### 2.3 Compuestos — YA resuelto
- Árbol en 1 round-trip: RPC `compute_composite_cascade(p_recipe_id)` (wrapper `buildRecipeTree`).
- Snapshot de receta pedida: `recipe_id_snapshot` (mig 047). Keys: `cascadeNodeKey`.
- Madurez: `lib/priceMaturity` (`compositeState`/`compositeLabel`/`compositeTone`, regla de 3 estados).

### 2.4 El shell del área — YA existe y se hereda
- Rail global icon-only ("IEC") + columna de pestañas de Compras A (**Inicio / Precios /
  Catálogo / Solicitudes (disabled)**), derivado de `lib/nav` (`Sidebar.tsx`). `ThemeToggle` en
  el `Header`. Página de área = server component (datos en `Promise.all`) → client component
  (`PurchasesClient.tsx` como patrón). Tokens por rol, 3 temas, `transition-theme`.

### 2.5 Lo que NO existe hoy (lo que el boceto agrega — fuente de las migraciones)
- **«Pedí al proveedor» por ítem** (proveedor + fecha): no hay estado intermedio "pedido,
  esperando cotización". Es lo que mueve la etapa *Esperando proveedor* y los contadores
  *pedí X/Y · faltan N por pedir*.
- **«Obra vista/tomada por Compras»**: no hay marca de que Compras abrió el pedido (el
  boceto: abrir = pasa de *Solicitud* a *En proceso*).
- **Urgencia manual** marcada por una persona: existe `target_date` (la fecha "vence"), pero
  no un flag explícito de urgencia.
- **Hilo de consulta por ítem** Compras↔OT: no existe en ningún lado (`purchase_consultations`
  es de Compras B, post-adjudicación). Los avisos cruzados OT↔Compras están **diferidos a
  beta** (sin push).
- **Activas / Historial de obra**: hoy no hay estados de obra en la base y **no se agregan** —
  el estado se **deriva** de los pedidos de la obra (§3.10). Sin migración de estado de obra.
- **Novedad de solicitud** (recién llegada, sin abrir por Compras): se **deriva** de
  `compras_opened_at` (Migración A) + el stage; es señal visual aparte, **no es urgencia**.

### 2.6 Deuda de unificación detectada
`REQUEST_STATUS_STYLE` en `lib/priceRequests.ts` usa **colores crudos** (`indigo/amber/emerald/
gray`) — paleta transitoria. La pantalla nueva consume tonos por token; se aprovecha para
tokenizar esa constante (beneficia también a OT). Win chico de §5 (señal visual consistente).

## 3. Diseño aprobado (decisiones cerradas)

### 3.1 Principio rector — capa derivada sobre máquina canónica
La **máquina de estados canónica NO se toca** (es trabajo sensible §11). Las 4 etapas del
carril son una **capa de presentación derivada del lado-Compras**, calculada de los ítems +
los datos aditivos nuevos. La verdad para OT y el rollup sigue siendo `open/in_progress/
resolved/cancelled`. Helper compartido (en `lib/priceRequests.ts`):

```
deriveCarrilStage(request, itemsVivos) → 'solicitud'|'proceso'|'prov'|'listo'|'cancelado'
  itemsVivos = items.filter(!superseded_at && !cancelled_at)
  cancelado : request.status === 'cancelled'  → se calcula la etapa "habría sido" y el carril
              se dibuja DETENIDO en esa etapa real (corrige el hardcode a 'proceso' del boceto)
  listo     : itemsVivos.length>0 && todos resolved
  prov      : ≥1 ítem vivo con asked_at y todavía open  (pedido al proveedor, esperando precio)
  proceso   : compras_opened_at seteado (o ≥1 resolved) y sin pedidos pendientes
  solicitud : nada hecho (sin abrir, 0 asked, 0 resolved)
```

### 3.2 Fuente única de verdad del precio (punto crítico)
El **precio del carril es VIVO, no snapshot**: ítem `resolved` → muestra el `supplier_price`
que lo cerró (leído vivo, vía `resolved_supplier_price_id` / madurez canónica); ítem abierto →
"esperando…" (si `asked`) o "— por pedir". **No se crea ningún almacén de precios paralelo.**
El único dato nuevo por ítem es `asked` (workflow / ayuda-memoria), que **no es un precio**.

### 3.3 Modelo de datos — 2 migraciones aditivas

**Migración A (sub-tanda 1)** — aditiva, reversible, RLS heredada (`is_org_member`):
- `price_request_items`:
  - `asked_at timestamptz` — cuándo Compras marcó "pedí al proveedor".
  - `asked_supplier_id uuid references suppliers(id) on delete set null` — a quién (catálogo).
  - `asked_supplier_text text` — fallback si el proveedor no está en catálogo.
- `price_review_requests`:
  - `is_urgent boolean not null default false` — urgencia manual.
  - `compras_opened_at timestamptz` — Compras tomó/abrió el pedido (solicitud→proceso).
  - (`target_date` ya existe → es la fecha "vence".)
- **NULL/false = comportamiento idéntico a hoy** (flujos OT/Compras existentes intactos).

**Migración B (sub-tanda 2)** — tabla nueva:
- `price_request_item_messages`: `id uuid pk default gen_random_uuid()`, `organization_id uuid
  not null`, `request_item_id uuid not null references price_request_items(id) on delete cascade`,
  `author_role text not null check (author_role in ('compras','ot'))`, `author_id uuid`,
  `body text not null`, `created_at timestamptz not null default now()`. RLS `is_org_member
  (organization_id)` (select/insert; sin update/delete por ahora). Índice por `request_item_id`.
- **Sin notificación push** (respeta el diferido de avisos a beta; el hilo se ve in-app en
  Compras y en la pestaña Solicitudes de OT).

Ambas: aplicar a **local Y remoto en el mismo cierre**, con **esquema + tracking** alineados y
**gate de confirmación de conexión** (host hosted enmascarado, `*.supabase.co` ≠ `127.0.0.1`),
dejar entorno en local al terminar (CLAUDE.md §11.1 / MASTER_PLAN §9).

### 3.4 Layout reconciliado con el área (no duplicar nav ni tema)
Montado dentro del shell existente (rail global + pestañas de Compras A — heredados, **no se
rediseñan**). El boceto trae su propio rail mini y su botón de tema: **se descartan** (los
provee el shell real). Layout interno de la pantalla:

- **Panel Obras** (izq., ~300px, `bg-surface`): control segmentado **Activas** / **Historial**
  (ambos habilitados — estado de obra **derivado**, §3.10; Historial con **carga perezosa**) ·
  **buscador** tokenizado (contraste OT, motor `matchesQuery`/`normalizeForSearch`, §4 motor
  único) · **filtros** por área (`operating_area`) + **Con urgencia** (`is_urgent`) · lista de
  **globos de obra** (nombre, badge de estado, mini-caminito, conteo / aviso de urgencia +
  **señal de novedad** si la obra tiene solicitudes recién llegadas sin abrir, distinta de la
  urgencia — §3.10) — todo derivado vivo de los pedidos de la obra.
- **Main**: **globo de la obra** (nombre, cliente, área, "pidió", creada + acciones) sobre la
  cabecera + **tablero de carriles** (`.swim`: 1 pedido = 1 fila; columnas = las 4 etapas;
  nodo ✓ sobre riel sólido en etapas recorridas, nodo hueco sobre riel punteado en pendientes;
  cancelados con fila atenuada detenida en su etapa real). Barra de avance global de la obra
  (con precio / esperando / por pedir).
- **Drawer del pedido** (overlay, `#drawerHost`): cabecera (título, Rev, pill de etapa,
  de quién/cuándo, urgencia + mensaje de OT) + **tabla de ítems** (designación + comentario OT
  + botón **consultar** · cant·un · **marcar pedido** [proveedor+fecha] · **precio**) + footer
  (barra de avance, "faltan N por pedir", **«Cargar precio»**). **Excepción declarada** al
  click-to-open inline de tablas (DESIGN_SYSTEM §7): un board no expande inline; su detalle es
  un drawer overlay. Justificada y registrada.

Todo el color por tokens, 3 temas verificados, `transition-theme` (anti-bug §5), íconos
lucide-react (trazo 2, 18–20px; chevron direccional para colapsar §6), Inter + `tabular-nums`
(sin mono).

### 3.5 La costura «Cargar precio» (no se reconstruye)
El botón «Cargar precio» del drawer (y la acción por ítem) abre `PriceAddForm` existente con
`requestItemId` + `lockedBrand`/`allowVariant`/`lockedSupplierId` según el ítem → `addSupplierPrice`
→ trigger 029 resuelve → `resolvedItemIds` → Optimistic marca esos ítems `resolved` → el
carril **avanza solo** (re-deriva stage). El precio cae a catálogo/oficial. **No carga precios
en esta pantalla; abre el sistema existente.** Compuestos: se carga el oficial por hoja desde
el árbol del `recipe_id_snapshot` (igual criterio que OT).

### 3.6 Marcar pedido al proveedor (auto-avance)
Toggle por ítem "pedí al proveedor" → setea/limpia `asked_at` + `asked_supplier_id` (o `_text`)
con Optimistic. Mueve la etapa a *prov* y alimenta "pedí X/Y · faltan N por pedir". Es
ayuda-memoria de qué falta pedir; **no toca precios ni la máquina canónica**.

### 3.7 Hilo de consulta por ítem (Compras↔OT, sin spam)
**Caso de uso real:** al pedir precio, el proveedor le hace a Compras preguntas técnicas que
Compras (no técnico) no puede contestar (ej. «esta UPS, ¿activa o pasiva?, ¿online?»). Parado en
el ítem de la solicitud, Compras abre el globito de consulta, pega la pregunta, y le llega a OT
**en ese ítem, con contexto**. OT responde.

Por ítem: hilo acotado de mensajes (`price_request_item_messages`). Contador de mensajes en el
botón «consultar». Sin notificación push (diferido a beta). Optimistic en el envío.
- **Lado Compras** (escribir/leer desde el drawer): como se describe arriba.
- **Lado OT** (leer/responder): el **cómo y dónde** le llega el mensaje a OT puntualmente en el
  ítem **NO se resuelve como «adición mínima» a ciegas**. Se diseña con **brainstorming
  (superpowers) ANTES de codificar** (checkpoint, §9 sub-tanda 4). Hipótesis a evaluar: llega en
  la misma pantalla donde OT originó la solicitud de precio (las consultas por ítem viven ahí).
  Se proponen enfoque + alternativas y se surfacea para OK del usuario **antes** de tocar OT.
  **Único cruce de alcance a OT, declarado §6**; invariante: verificar que OT **no regrese**.
  - **Decisión aprobada (brainstorm 2026-06-17) — Enfoque A:** el hilo vive **inline en la
    pestaña «Solicitudes» de OT** (`RevisionRequestsTab`, dentro de `PriceRequestPanel`), por
    ítem, **reusando `ConsultaThread`** (se mueve a `components/ui/` como componente
    compartido Compras↔OT, CLAUDE.md §4). OT lee y responde ahí; el envío usa
    `author_role: 'ot'` (acción nueva `postRevisionItemMessage` en el `actions.ts` de OT;
    misma RLS `is_org_member`). **Señal "necesita OT" DERIVADA, sin migración:** un hilo
    necesita respuesta de OT si su **último mensaje es de `compras`**; con eso se pinta un
    contador/realce en el ítem, en el globo del pedido y en la pestaña «Solicitudes» (in-app,
    **no push**). Datos: el server de la revisión suma un fetch de `price_request_item_messages`
    y lo pasa por props (`page → RevisionWorkspace → PriceRequestPanel → RevisionRequestsTab`).

### 3.8 Urgencia manual
La marca una persona: toggle `is_urgent` + fecha límite (`target_date`) + advertencia visual
(banda que respira, `animate-breathe`). **El sistema no reordena ni prioriza solo**; el filtro
"Con urgencia" solo filtra. Optimistic.

### 3.9 Qué entra como carril / globo
- **Globo (obra)** = `project` (name, client, `cotizante`/`requested_by`, `operating_area`,
  `created_at`). **Solo Oficina Técnica origina solicitudes.** Vista **Activas** = obras con
  trabajo pendiente; **Historial** = obras con todas sus solicitudes resueltas/canceladas
  (estado derivado, §3.10).
- **Carril (pedido)** = `price_review_request` (tipos `revision` **y** `composition`), agrupando
  los del proyecto (a través de sus revisiones). Se incluyen los `cancelled` (carril atenuado
  detenido en su etapa real); los `resolved` quedan como carriles "listos".

### 3.10 Activas / Historial (estado de obra DERIVADO) + novedad
**No se almacenan estados de obra** (no hay snooze/archivar/resurgir como datos): el estado se
**deriva** de los pedidos de la obra. Evita la migración pesada de "estado de obra".
- **Activa** = la obra tiene ≥1 solicitud con trabajo pendiente (≥1 ítem vivo `open`).
- **Historial** = todas las solicitudes de la obra están resueltas/canceladas. El historial de
  pedidos previos **se conserva entero** (vive in-app; no se exporta ni se borra).
- **Reactivación automática:** llega una solicitud nueva con ítem `open` → la obra vuelve sola a
  **Activas** conservando su historial. Helper compartido `deriveObraEstado(requestsDeLaObra)`.
- **Override manual:** sólo se agrega un flag si aparece un caso que la derivación no cubra (no
  previsto hoy; default = derivado — evaluarlo en el plan).
- **Carga perezosa del Historial:** la lista de Historial trae **solo cabeceras** (nombre,
  cliente, área, conteos); el **detalle** de una obra de Historial (carriles + ítems) se lee
  **sólo al abrirla** — respeta los invariantes de performance (1 round-trip, sin re-fetch
  global, sin `router.refresh`).
- **Señal de novedad (requisito):** que se note cuándo llega una solicitud **nueva** y de qué
  obra, y se distingan las **recién llegadas** (sin abrir por Compras: `compras_opened_at IS
  NULL`, stage *solicitud*) de las que están **en proceso / esperando / listas** (stage
  derivado). **Novedad ≠ urgencia:** señal visual propia (p. ej. punto/badge de novedad en el
  globo), **NO** se reusa la banda que respira (`animate-breathe`) de urgencia.

## 4. Naturaleza del trabajo (para secuenciar)

### A. Reutilización directa (sin reconstruir)
Máquina de estados (`lib/priceRequests`), madurez (`lib/priceMaturity`), dinero (`lib/money`),
búsqueda (`lib/textSearch`), `addSupplierPrice`+trigger 029, `cancelPriceRequest(Item)`,
`compute_composite_cascade`+`cascadeNodeKey`, componentes base (`Button`/`Modal`/`Badge`/`Tabs`),
shell del área + nav (`lib/nav`).

### B. Presentación/derivación desde datos existentes + aditivos
Tablero de carriles, globos de obra, drawer, barras de avance, `deriveCarrilStage`,
**`deriveObraEstado`** (activa/historial, derivado de los pedidos) y **señal de novedad**
(derivada de `compras_opened_at` + stage). Estado local + Optimistic (espejo de props, resync
por `useEffect([prop])`), **sin `router.refresh` global** (reconciliación por realtime
filtrado/targeted si hace falta).

### C. Funciones nuevas con diseño de datos (flag explícito)
- **Migración A** (asked + urgent + opened) → habilita las 4 etapas reales.
- **Migración B** (hilo de mensajes) + adición mínima de lectura/respuesta en OT.
- Acciones nuevas (auth `getActionCtx` + `ActionResult<T>`, Optimistic con revert):
  `markRequestItemAsked` / `unmarkRequestItemAsked`, `markRequestOpenedByCompras`,
  `setRequestUrgent`, `postRequestItemMessage`. Cargar precio y cancelar **reusan** las existentes.

## 5. Unificación normativa (criterio)
Mismo problema = misma solución; se registra para que las demás áreas hereden:
- Buscador (contraste oscuro/grey), selección, globos/burbujas, botones, resalte sage, tabla
  click-to-open: se consumen los patrones ya normados en DESIGN_SYSTEM §7.
- **Nuevo patrón a registrar:** *tablero de carriles (swimlanes) + drawer de pedido* como
  patrón de "cola/triage" heredable (Compras B/Gerencia podrían reusarlo).
- **Tokenizar `REQUEST_STATUS_STYLE`** (sacar `indigo/amber/emerald/gray` crudos → tonos por
  token); propaga a OT. Nota en MASTER_PLAN §5 (señal visual consistente).
- `deriveCarrilStage` + formateadores de fecha como **helpers compartidos** (no duplicar
  OT↔Compras), sin abrir refactor profundo (§12).
Registro al cerrar: DESIGN_SYSTEM.md (board de carriles + drawer) + MASTER_PLAN.md (capa
derivada sobre máquina canónica; tokenización de estados de solicitud).

## 6. Alcance / fuera de alcance

**Dentro:**
- Pantalla `app/dashboard/compras-a/solicitudes` (panel Obras + tablero de carriles + drawer),
  habilitando la pestaña en `lib/nav/config.ts`. **Solo Oficina Técnica origina solicitudes.**
- **Vistas Activas / Historial** del panel de Obras (estado de obra **derivado**, sin migración;
  reactivación automática; carga perezosa del Historial) + **señal de novedad** de solicitud
  recién llegada (derivada, distinta de la urgencia) — §3.10.
- Migración A + Migración B (aditivas, local+remoto con tracking).
- Costura «Cargar precio» (reuso), marcar pedido, urgencia manual, hilo de consulta por ítem
  (Compras como en §3.7; **lado OT con checkpoint de brainstorm antes de codificar** — único
  cruce a OT, declarado).
- Cancelado que frena en su etapa real; sacar synthLines/count del boceto; Inter-SF +
  tabular-nums; lucide-react; 3 temas con anti-bug.
- Registro normativo en DESIGN_SYSTEM/MASTER_PLAN.

**Fuera (declarado):**
- **Estados de obra explícitos almacenados** (snooze/archivar/resurgir como datos): **no se
  construyen** — Activas/Historial se **deriva** (§3.10). Sólo se agregaría un flag de override
  si la derivación no alcanza (no previsto hoy).
- **Pedido particular / carga manual de pedidos informales**: **diferido** a etapa futura (se
  diseñará con cuidado el desde-dónde/cómo, sin romper la metodología de OT). No se le cierra la
  puerta, pero no se contempla en esta tanda.
- **Gerencia (y otras áreas) como origen de solicitudes**: por ahora **solo OT** origina. No se
  agrega capacidad de pedido a Gerencia, Compras B ni otras áreas (sus acciones quedan como
  están); el cómo piden se diseñará más adelante junto con el pedido particular.
- **Export a Excel** de una obra cerrada: posible extra a futuro, **no** es la estrategia (el
  historial vive in-app; no se exporta+borra).
- **Notificación push** OT↔Compras (diferido a beta; el hilo se ve in-app).
- Cambios a la máquina de estados canónica, a la lógica de precios, a snapshots o a RLS más
  allá de las dos migraciones aditivas declaradas.

## 7. Invariantes y reglas duras (no romper)
- **Optimistic UI en TODA mutación** (abrir pedido, marcar pedido, cargar precio, enviar
  consulta, marcar urgencia, cancelar): espejo local + resync por props, **sin `router.refresh`
  global** (MASTER_PLAN §6/§11, CLAUDE §3.1). Revert + aviso inline ante fallo del server.
- **Máquina de estados canónica intacta** (`lib/priceRequests`); el stage del carril es capa
  derivada. No se cambian transiciones (§11 trabajo sensible).
- **Precio vivo, no snapshot paralelo** (MASTER_PLAN §2/§8). Estados/madurez desde
  `lib/priceMaturity` (regla de 3 estados en compuestos).
- **Compuestos en 1 round-trip** (RPC 046) — no RPC-por-receta en loop.
- **Lógica compartida** reusada, no duplicada (§7). Migraciones **aditivas + reversibles**,
  paridad esquema+tracking local↔remoto, gate de conexión (§9/§11.1).
- **Tokens por rol** en 3 temas; `transition-theme` en superficies tokenizadas (anti-bug §5);
  Inter-SF sin mono; tooltips por portal (§8). Verificar en oscuro/grey/claro antes de cerrar.

## 8. Mapa de archivos (tentativo — lo precisa el plan de implementación)

**Nuevos:**
- `app/dashboard/compras-a/solicitudes/page.tsx` — server component (datos en `Promise.all`).
- `app/dashboard/compras-a/solicitudes/SolicitudesClient.tsx` — shell (panel Obras + board),
  estado local + Optimistic.
- Componentes de la pantalla: panel de obras (lista + filtros + buscador), board de carriles
  (`.swim`), tarjeta de etapa, drawer del pedido (checklist + hilo + footer). En
  `app/dashboard/compras-a/solicitudes/` (co-localizados), reusando componentes base.
- `supabase/migrations/*.sql` ×2 — siguientes números tras 050 (p. ej. **051** asked+urgent+
  opened y **052** item_messages; el número final lo fija el plan de implementación).
- Acciones nuevas (en `app/dashboard/compras-a/actions.ts` o archivo de solicitudes):
  `markRequestItemAsked`/`unmark`, `markRequestOpenedByCompras`, `setRequestUrgent`,
  `postRequestItemMessage`.

**Modificados:**
- `lib/nav/config.ts` — habilitar pestaña Solicitudes (de `disabled` a `href`).
- `lib/priceRequests.ts` — `deriveCarrilStage` + `deriveObraEstado` (helpers compartidos) +
  tokenizar `REQUEST_STATUS_STYLE`.
- `app/dashboard/oficina-tecnica/.../RevisionRequestsTab.tsx` (u otra ubicación que defina el
  brainstorm) — lado OT del hilo: **diseño con brainstorm antes de codificar** (sub-tanda 4);
  cruce mínimo y declarado a OT (verificar que OT no regrese).
- `docs/DESIGN_SYSTEM.md` / `docs/MASTER_PLAN.md` — registro normativo.
- `docs/CURRENT_STATE.md` — al cierre de cada sub-tanda.
- `types/index.ts` — tipos de los campos/tabla nuevos.

**A reusar (referencia):** `PurchasesClient.tsx` (esqueleto shell), `PriceAddForm.tsx`,
`PriceListView.tsx`/`CompositeCascade.tsx` (árbol), `RevisionRequestsTab.tsx` (globos OT),
`components/ui/*`, `lib/ui-classes.ts`, `helpers.tsx` (`rowToggleProps`, `cascadeNodeKey`).

**Sin tocar:** trigger 029, `addSupplierPrice` (salvo consumo), `_compute_recipe_impl`/RPCs de
cálculo, resolución de `source`/madurez, snapshots comerciales, RLS existente.

## 9. Secuencia de ejecución (sub-tandas)
1. **Sub-tanda 1 — Tablero (Activas):** migración A → pantalla (panel Obras vista Activas +
   carriles + drawer) + marcar pedido + urgencia + **señal de novedad** (derivada de
   `compras_opened_at`) + costura «Cargar precio» (reuso) contra el flujo real. Habilitar
   pestaña. Cierre: lint/tsc/build + render en 3 temas + smoke; commit + push + CURRENT_STATE.
2. **Sub-tanda 2 — Activas / Historial (derivado):** control segmentado habilitado + vista
   Historial con **carga perezosa** (solo cabeceras; detalle al abrir) + **reactivación
   automática** (llega ítem `open` → la obra vuelve a Activas conservando su historial). Sin
   migración (estado derivado). Cierre igual.
3. **Sub-tanda 3 — Hilo de consulta · lado Compras:** migración B + hilo en el drawer (Compras:
   escribir/leer, contador en «consultar», Optimistic). Cierre igual.
4. **Sub-tanda 4 — Hilo de consulta · lado OT:** **CHECKPOINT de brainstorm (superpowers) ANTES
   de codificar** — proponer cómo/dónde llega el mensaje a OT puntualmente en el ítem +
   alternativas, y surfacear para **OK del usuario**; recién con OK, codificar (cruce mínimo y
   declarado a OT; verificar que OT no regrese). Cierre igual.

*(Futuro, fuera de este spec):* pedido particular / carga manual; Gerencia y otras áreas como
origen; export a Excel del historial; flag de override de Historial si la derivación no alcanza.

## 10. Riesgos y mitigaciones
- **No des-evolucionar la máquina canónica:** el stage es derivado; los campos nuevos son
  aditivos y NULL-compatibles. Smoke del flujo OT→Compras (crear solicitud, cargar precio,
  resolver, cancelar) tras la migración A.
- **Optimistic en una pantalla con varias mutaciones:** un solo patrón (espejo local + resync),
  revert ante error; no mezclar con `router.refresh` global. Probar abrir/marcar/cargar/cancelar.
- **Cruce a OT (hilo):** **lado OT con brainstorm + OK del usuario ANTES de codificar** (§9
  sub-tanda 4); cruce mínimo y declarado; verificar que la pestaña Solicitudes de OT no regrese
  visual ni funcionalmente.
- **Historial derivado / carga perezosa:** la lista de Historial trae sólo cabeceras; el detalle
  se lee al abrir (sin re-fetch global). Verificar que la **reactivación automática** (llega ítem
  `open` → vuelve a Activas) no recargue todo el tablero ni pierda el historial previo.
- **Novedad ≠ urgencia:** señal de novedad con su propia marca visual; no reusar la banda que
  respira de urgencia.
- **Paridad de migraciones:** aplicar a local+remoto con esquema+tracking y gate de conexión;
  dejar entorno en local. Verificar por `list_tables` + `list_migrations`.
- **3 temas:** verificar carriles, riel, drawer y badges en oscuro/grey/claro; tooltips por portal.

## 11. Criterio de testing
Por sub-tanda (CLAUDE.md §0). Validación liviana al cerrar: `npm run lint` → `tsc --noEmit` →
`npm run build` (dev apagado, §16). Evidencia funcional: render de la pantalla en los **3 temas**
+ smoke de los flujos tocados (abrir pedido, marcar pedido, cargar precio→avance, hilo, cancelar,
filtros/búsqueda). **E2E sólo si el usuario lo pide** (§18); tests robustos, no frágiles.

---

*Spec de diseño. La planificación de ejecución (tandas) se produce con la skill writing-plans
a partir de este documento.*

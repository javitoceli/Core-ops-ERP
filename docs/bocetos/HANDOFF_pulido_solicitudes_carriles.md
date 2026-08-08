# HANDOFF — Pulido nº1: Compras A · Solicitudes (Carriles) + feature precio borrador

> **Cómo usar este archivo:** abrí un chat NUEVO en `c:\Proyectos\IEC-erp` y pegá:
> *"Leé `docs/bocetos/HANDOFF_pulido_solicitudes_carriles.md` y ejecutá la tanda según ese
> plan, respetando los checkpoints."*
> Este documento es autocontenido: no depende de adjuntos del chat donde se generó.

---

## 0. Qué es esto

Pulido nº1 del área **Solicitudes (variante Carriles)** de **Compras A**, que YA está
implementada en el repo. Es mayormente **corrección sobre lo existente + recuperar riqueza
visual** que se simplificó de más respecto del boceto de Claude Design, MÁS una **feature
nueva acotada (precio borrador)**. Ejecución directa salvo **un checkpoint** que requiere
proponer opciones y esperar OK del usuario (resalte visual de "marca modificada por OT",
punto 7b).

**Reglas del proyecto vigentes y de lectura obligatoria antes de tocar nada:**
- `CLAUDE.md` (raíz) — reglas de operación.
- `docs/MASTER_PLAN.md` — patrones canónicos. Secciones relevantes: §5 catálogo de estados
  (línea ~122), §6 Optimistic UI (~206), §7 lógica compartida (~237), §8 snapshots/caché
  (~259), §11 invariantes de performance (~354).
- `docs/DESIGN_SYSTEM.md` — lectura obligatoria para CUALQUIER cambio de UI. Secciones: §2
  tokens (~56), §7 componentes (~251), nav rail+columna (~306), patrones de área heredables
  incl. tablero carriles + drawer (~331/360).
- `docs/CURRENT_STATE.md` — estado vigente. Compras A · Solicitudes en §2.2; el flujo de
  solicitudes OT ⇄ Compras A en §3.5; migraciones aplicadas en §4.
- `docs/lessons_claude_code.md` — leer al inicio, no repetir errores.

**Flujo (trunk-based, §18 de CLAUDE.md):** se trabaja directo sobre `main`. Cierre por
**sub-trabajo**: ejecutar → commit (formato §14, **sin atribución a IA**) → **push a origin**
→ actualizar `docs/CURRENT_STATE.md` en el mismo cierre. **NO E2E** salvo pedido explícito;
validación liviana `lint` / `tsc --noEmit` / `build` por sub-trabajo (con el dev server
ABAJO — ver §16; el usuario levanta el dev él mismo, no autoarrancarlo).

---

## 1. Referencia visual (boceto de Claude Design)

Guardado en `docs/bocetos/compras-solicitudes-carriles/` (HTML + CSS + JS plano, sin build):
- `Compras - Solicitudes Carriles (pulido).html` — markup + orden de scripts.
- `assets/carriles.css` — estilos propios (panel de obras, globo, **carriles/swimlanes**, drawer).
- `assets/carriles.js` — lógica + datos mock + render + drawer + temas.
- `assets/boceto-c.css` — sistema de diseño del boceto (tokens, Inter, 3 temas, componentes).
- `assets/iec-icons.js` — set de íconos del prototipo (en PRODUCCIÓN se usa **Lucide**).
- `DESIGN_TOKENS.css`, `README.md`, `_NOTA_REFERENCIA.md`.

**Cuando este plan dice "igual al boceto" / "recuperar la riqueza del boceto" / "estética de
Claude Design", se refiere a ESOS archivos.** Leerlos y respetar su jerarquía visual,
densidad de datos e indicadores. NO simplificarlos ni reinterpretarlos — la implementación
actual perdió detalle por reinterpretar; este pulido es para recuperarlo.

> Las PNG originales (preview + screenshots de los 3 temas + drawer) no se pudieron guardar.
> Descripción textual: el drawer muestra una tabla densa con columnas **Ítem (designación) ·
> Cant·Un · Pedí al proveedor · Precio**; estado "Pedido" en **naranja** (chip con check),
> precio listo en **verde** (✓), "esperando…" en naranja, "— por pedir" en gris; footer con
> barra de avance bicolor (verde con-precio / naranja esperando) + "faltan N por pedir" +
> botón "Cargar precio". El tablero muestra 1 fila por pedido recorriendo 4 etapas con riel
> sólido (recorrido, nodo ✓) y punteado (pendiente, nodo hueco), y globitos "Analizando" /
> "Esperando precios" con un puntito por ítem (gris→verde al cargar precio).

**Regla de diseño transversal:** los **tokens de la app SIEMPRE ganan** sobre la
tipografía/colores crudos del boceto. Consumir utilidades semánticas (`bg-surface`,
`text-fg`/`text-muted`/`text-faint`, `text-accent`, `border-line`…), **nunca colores crudos**
de Tailwind. 3 temas (dark/grey/light). Respetar el **anti-bug de theming** (no transicionar
`background` pintado por `var()`; limitar transiciones a border-color/box-shadow/transform/
color/filter).

---

## 2. Mapa del repo (dónde vive cada cosa)

**Solicitudes Carriles — `app/dashboard/compras-a/solicitudes/`:**
- `page.tsx` — server component; fetch + arma ObraVM/CarrilVM con `buildVM.ts`; resuelve
  precios vivos sólo para ítems activos; separa Activas (detalle completo) / Historial
  (header-only, lazy).
- `SolicitudesClient.tsx` — orquestador + **Optimistic UI** (patrón snapshot/revert manual,
  ~líneas 132-149; sin `router.refresh`). Callbacks: `onOpenPedido`, `onToggleAsked`,
  `onSetUrgent`, `onPriceSaved`, `onCancelItem`, `onCancelPedido`. Re-derivación local con
  `rederiveCarril`/`rederiveObra`.
- `ObrasPanel.tsx` — panel izquierdo (tabs Activas/Historial, buscador, filtro de área +
  urgencia, lista de obras con badge/novedad).
- `CarrilesBoard.tsx` — globo de la obra + tablero de carriles (4 etapas, nodos, riel).
- `PedidoDrawer.tsx` — drawer del pedido (tabla de ítems, AskControl "Marcar pedido",
  Cargar precio inline, Consultar por ítem, Cancelar pedido/ítem, footer avance).
- `types.ts` — `CarrilStage` = `'solicitud'|'proceso'|'prov'|'listo'|'cancelado'`;
  `STAGE_ORDER`, `STAGE_LABEL`; `ItemVM`, `CarrilVM`, `ObraVM`.
- `buildVM.ts` — `REQUEST_SELECT`/`ITEM_SELECT`/`MESSAGE_SELECT`, `toCarrilVM`, `toItemVM`.
- `actions.ts` — `markRequestItemAsked`, `unmarkRequestItemAsked`,
  `markRequestOpenedByCompras`, `setRequestUrgent`, `fetchObraHistorialDetail`,
  `postRequestItemMessage`.

**Form de precio (reusado, NO rediseñar):** `app/dashboard/compras-a/PriceAddForm.tsx`
(proveedor + marca + moneda + precio + descuento + neto + fecha + obs + formato/unidad base;
guards de precio atípico tanda 5c; `addSupplierPrice` resuelve ítems vía trigger 029).

**Acciones de precio/cancelación (padre):** `app/dashboard/compras-a/actions.ts` —
`addSupplierPrice`, `cancelPriceRequest`, `cancelPriceRequestItem`.

**Lógica canónica:** `lib/priceRequests.ts` — `deriveCarrilStage`, `deriveCancelledStageAt`,
`deriveObraEstado`, `computeRequestStatus`. `lib/priceCompare.ts` — `comparableArs`.
`lib/money.ts` — formato. **No duplicar estas reglas: reusarlas.**

**Lado Oficina Técnica (para cancelar desde OT + marca modificada):**
- `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/PriceRequestPanel.tsx`
  — tabs Análisis + Solicitudes; cancel handlers (~832-873).
- `.../RevisionRequestsTab.tsx` — globos de solicitudes por estado, hilo por ítem.
- `.../actions.ts` — `cancelRevisionRequest`/`cancelRevisionRequestItem` (~1432-1456, wrappers
  de Compras A), `postRevisionItemMessage` (~238-266), `editBudgetItemInline` (~756-943,
  detecta cambio de marca y deriva variante), `createPriceReviewRequest` (~1247-1423).
- Trigger **029** (`supabase/migrations/029_resolve_requests_strict_identity.sql`) exige match
  exacto de **marca + unidad** para auto-resolver; un `brand_snapshot` distinto NO resuelve con
  oficial de otra marca.

**Navegación / shell:**
- `lib/nav/config.ts` — **fuente única** de navegación (`NAV_AREAS`). Compras A tabs (~46-57):
  Inicio / Precios / Catálogo / Solicitudes.
- `components/layout/Sidebar.tsx` — `GlobalRail` (rail de íconos) + `AreaColumn` (columna de
  tabs del área).
- `components/layout/AppShell.tsx`, `Header.tsx`.
- `components/layout/NavViewSwitcher.tsx` + `NavViewContext.tsx` — **"Dev · Ver como"**
  (`NAV_PREVIEW_ENABLED = NODE_ENV !== 'production'`; storage `coreops:nav-view`).
- `components/LogoutButton.tsx`, `components/theme/ThemeToggle.tsx` (cicla dark→grey→light).
- Landing actual: `app/dashboard/page.tsx` (Panel General con `AreaCard`).

**Precios (para punto 3):** `app/dashboard/compras-a/precios/page.tsx` +
`app/dashboard/compras-a/PurchasesClient.tsx` (topbar ~268; toggle **"Solicitudes" VIEJO**
~336-359 que abre `RequestsSection.tsx`). `HelpGadget.tsx` panel derecho.

**Catálogo ABM:** `app/dashboard/catalogo/page.tsx` + `CatalogClient.tsx` (tabs Categorías /
Familias-Códigos / Unidades / Presets). **Modal reusable con blur:**
`components/ui/CenteredOverlay.tsx` (`bg-black/45 backdrop-blur-md`, "Esc para cerrar"); base
`components/ui/Modal.tsx` (`<dialog>` nativo).

**DB / migraciones:** `supabase/migrations/` — última **052**, próxima **053**.
`scripts/db/apply_migration.py` corre el SQL pero **NO** escribe tracking. `price_request_items`
ya tiene (mig 023 + 028 + 047): `designation_snapshot`, `category_name_snapshot`,
`unit_symbol_snapshot`, `current_source` (`'oficial'|'manual_ot'|'proyectado'|'sugerido'|
'sin_precio'`), `current_price_ars`, `ot_note`, `brand_snapshot`, `recipe_id_snapshot`,
`status`, `asked_at`/`asked_supplier_id`/`asked_supplier_text`, `resolved_supplier_price_id`.

---

## LEYES DE PERFORMANCE (jerarquía alta, no negociable)

- **Optimistic UI obligatorio en TODA mutación** (CLAUDE.md §3.1): la UI responde al instante,
  el server impacta en background; si falla, revertir snapshot + error inline. NUNCA congelar/
  deshabilitar masivamente esperando al server. Reusar el patrón ya presente en
  `SolicitudesClient.tsx`. Aplica a: seleccionar marca/precio, cargar/editar precio, marcar
  pedido, cancelar, togglear filtro, etc.
- **No sobre-pedir datos:** lazy donde corresponda (el detalle de un pedido/obra se trae al
  abrirlo, no de entrada — ya existe `fetchObraHistorialDetail`). 1 round-trip por acción, sin
  re-fetch global.

---

## 3. Trabajos (sub-tandas sugeridas)

> Orden sugerido: **A** (nav/shell) → **B** (panel obras) → **C** (tablero+drawer) →
> **D** (cancelar desde OT) → **E** (nota OT + marca modificada [checkpoint 7b]) →
> **F** (migración + precio borrador). Cada uno cierra con commit+push+CURRENT_STATE.
> Mantener el alcance (CLAUDE.md §7): no tocar otras áreas salvo lo que estos puntos piden.

### SUB-TANDA A — Navegación (vale para TODAS las áreas) + Ver como + Precios topbar

**A1) Navegación de dos estados** (registrar el patrón en DESIGN_SYSTEM § nav del área):
- **Landing del área (Inicio):** logo IEC arriba EN GRANDE + las pestañas del área
  desarrolladas (Inicio / Precios / Catálogo / Solicitudes), cada una con su **ÍCONO + nombre
  completo**. Una sola columna ancha. **SIN** rail de íconos, **SIN** ícono de área tipo carrito.
- **Dentro de una pantalla** (Precios/Catálogo/Solicitudes): el rail colapsa a **IEC chico +
  iconografía**; hover sobre cada ícono → tooltip con el nombre. La columna de contenido pasa a
  ser primaria. **Dos columnas, no tres.**
- Tocar `lib/nav/config.ts` / `components/layout/Sidebar.tsx` / `AppShell.tsx` /
  `app/dashboard/page.tsx` según corresponda.

**A2) Selector "Ver como" (admin) — sacarlo de la barra fija:** hoy "DEV · VER COMO" está
integrado a la topbar fija mezclado con cerrar sesión + tema. Convertirlo en control
**FLOTANTE** (chip en una esquina, ej. abajo-izquierda), separado de los controles reales de
usuario (cerrar sesión, tema), que esos van fijos. Objetivo: al quitar el andamiaje de admin
(o entrar un usuario real de área) no queda renglón vacío ni se mezcla lo temporal con lo de
producción. Tocar `Header.tsx` + `NavViewSwitcher.tsx`.

**A3) Pestaña PRECIOS — reemplazar "Solicitudes" por acceso a "Catálogo":** el botón
"Solicitudes" del topbar de Precios abre el sistema VIEJO (globos pendientes,
`RequestsSection.tsx`) → **sacarlo** (choca con el sistema nuevo de Carriles). En su lugar un
acceso **"Catálogo"** que abra el ABM de catálogo como **GADGET MODAL con blur de fondo**
(estilo gadget OT, reusar `components/ui/CenteredOverlay.tsx`): se abre encima, se trabaja, se
cierra, y quedás parado donde estabas en Precios. Topbar de Precios resultante:
**Compuestos / Catálogo / Proveedores / Foco**. Tocar `PurchasesClient.tsx` (~336-359) +
montar `CatalogClient` dentro del overlay.

### SUB-TANDA B — Panel de obras (izquierda)

- **Card de obra (recuperar versión rica del boceto):** título + badge del área que pidió +
  quién pidió + fecha de creación + **"X/Y listos"** + **"N pedidos · M ítems con precio"**
  (total sumado de todos los pedidos). Mantener el **badge (circulito)** normal vs urgente.
- **Barritas de estado de la card = TRES estados** (una por pedido; no cuatro, para no saturar
  el resumen):
  - **no visto** = celeste con "respiración"/pulse → "abrime". Al abrirlo, deja de pulsar.
  - **en curso** (sea "en proceso" o "esperando proveedor") = celeste sólido estático.
  - **listo** = verde sólido.
  El detalle fino de etapa (proceso vs esperando proveedor) NO va acá; va en el tablero.
  Para "no visto": que se lea claramente como pendiente de abrir, **probando pulse celeste**
  (el usuario validará visualmente si la base va gris+pulse o celeste+pulse).
- **Urgencia:** card con pedido urgente lleva un **resplandor que respira, naranja-rojizo SUAVE**
  (avisar sin alarmar), además del texto "1 pedido urgente · vence DD mmm".
- **Filtros = chips/burbujas** (estilo boceto): "Filtrar: Of. Técnica · Con urgencia" (las
  demás áreas se sumarán como chips cuando se definan roles). **NO** el dropdown actual.
- **Buscador "Buscar obra o cliente"** (mantener; usar `lib/textSearch`). Mismo patrón en el
  tab Historial.

### SUB-TANDA C — Tablero de la obra (centro) + drawer

- **Header de la obra (versión boceto):** título + área + quién pidió + fecha creada + **NOMBRE
  DEL CLIENTE** (ej. "Constructora del Centro S.A."). Recuperar igual.
- **Botones del header:** "Cerrar y archivar" **SE MANTIENE** (manda al Historial, avisa a OT).
  **"Pedir actualización" SE SACA** (el sentido es al revés: OT pide a Compras, no Compras a OT).
- **Lógica de cerrar/archivar:** si todo terminado → archiva directo. Si hay pedidos sin
  finalizar → confirmación in-app ("hay pedidos sin terminar, ¿seguro?") + opción de motivo
  (rellenable o vacío; vacío archiva igual). Sin restringir. (Modal in-app, NO `confirm` nativo.)
- **Gadget "Cotización de la obra"** (N ítems · M pedidos · barra de progreso · % · X con precio
  / Y esperando / Z por pedir): **mantener tal cual el boceto** (indicador-"minijuego").
- **Columna PEDIDO:** sacar el concepto "Etapa" del header por ahora. **NO unificar Pedido con
  Solicitud** (mantener dos columnas). Header del pedido = **NÚMERO DE TICKET** (no el nombre,
  que sería monótono) + Rev + área + técnico + fecha/hora + símbolo de urgencia. Ej.:
  *"Ticket 001 · Rev 00 · Of. Técnica · Téc. Gómez · hoy 08:15"*.
- **Columna SOLICITUD:** callout del técnico en cursiva + "abrir → pasa a proceso" (abrir
  fuerza a Compras a verlo y avanza a En proceso). Mantener.
- **Colores de etapa en el tablero (los cuatro):** Solicitud = **gris/neutro** · En proceso =
  **CELESTE** · Esperando proveedor = **NARANJA** · Precio listo = **VERDE**. (Verde reservado
  para "completo".) *Nota:* en el boceto "proceso" usa lima/verde; acá la app usa **celeste**
  para "en proceso" — el verde queda exclusivo de "listo". Definir/usar tokens de la app para
  celeste (revisar si ya existe un token info/celeste; si no, agregarlo a la capa de tokens en
  los 3 temas, registrándolo en DESIGN_SYSTEM).
- **Líneas del tablero:** usar el estilo de **GUIONES SEPARADOS** del boceto (más limpios, con
  presencia), NO la línea de puntitos juntos actual. La línea punteada debe **LLEGAR hasta el
  círculo** de la etapa, no quedar corta. (Ref. boceto: `.swcell.future::before` con
  `repeating-linear-gradient(90deg, var(--line-2) 0 5px, transparent 5px 11px)`.)
- **Globitos "Analizando" / "Esperando precios"** (puntitos = uno por ítem del pedido,
  gris→verde al cargar precio): igual al boceto (`.iseg.mini` + `miniSegs`).
- **Drawer del pedido (recuperar riqueza del boceto):** ítem · cantidad · unidad · Marcar
  pedido/Pedido · precio · consultar por ítem · footer "avance · Cargar precio"; **jerarquía de
  color del estado "Pedido" en NARANJA**. **AGREGAR: fecha y hora del pedido en cada fila**
  (herramienta para reclamar al proveedor). El "consultar por ítem" (campo "sólo este ítem, sin
  spam → Of. Técnica") se mantiene.
- **Cancelar pedido:** botón en el drawer. Al cancelar pide **motivo** (rellenable o vacío; no
  frena). El texto **"Cancelado acá" → "Cancelado" + fecha** (y motivo si se cargó). El "acá" se
  quita. El cancelado **frena en la etapa real** (usar `deriveCancelledStageAt`), no se hardcodea.
- **Sacar del drawer/tablero los controles que NO son de Compras:** en la versión actual
  aparece "Marcar urgente / Necesaria para [fecha]" del lado Compras — eso lo maneja **OT**, no
  Compras. Quitarlo del lado Compras (la acción `setRequestUrgent` sigue existiendo para OT).

### SUB-TANDA D — Cancelar desde el lado OT (NO es checkpoint; ubicación a criterio)

Agregar la opción para que **OT pueda cancelar un pedido**, ubicándola donde resulte mejor
(tocar la pantalla de OT si hace falta: `PriceRequestPanel.tsx` / `RevisionRequestsTab.tsx`).
**No pedir permiso — hacerlo y el usuario lo revisa después.**
**Regla:** si OT cancela, **NO se cancela solo en Compras** → le llega un **AVISO** a Compras y
Compras decide (puede que ya haya cargado precios y quiera cerrar). Modelar como una señal/
intención de cancelación de OT que Compras ve y resuelve, no como cancelación directa. El
cancelado frena en la etapa real, no se hardcodea.

### SUB-TANDA E — Nota OT (col. 8) + Marca modificada por OT (punto 7 — **CHECKPOINT 7b**)

**E1) Columna de NOTA (comunicación OT → Compras por ítem):** columna con íconos de nota en
**gris/deshabilitado** por defecto. El ítem con comentario de OT (`ot_note`, ej. "esta marca
tiene dos versiones, usá la mejor / es para exterior, IP65") muestra el ícono **ILUMINADO**
(efecto cálido **ámbar/camel — NO violeta**), señalando "OT te quiere decir algo". **Hover = el
texto** (tooltip; recordar regla del proyecto: tooltips siempre por encima de todo, no tapados
por scroll/overflow). Evita texto gigante que rompa el layout. Es **distinto** del resalte de
marca de 7b.

**E2) Ítem oficial con DATOS modificados por OT (marca, unidad, u OTRO slot) — la "profundidad"
que falta en el boceto:** cuando OT pide el precio de un ítem que YA es oficial (ya tenía precio)
pero cambiándole **algún dato** (la marca, la unidad, la designación… **cualquier slot que OT
edite** — p. ej. unidad `m`→`paquete` y/o marca `PRM`→`Samet`), a Compras tiene que llegarle
claro que se pide ESE ítem PERO CON ESE CAMBIO — no que es un ítem nuevo, y no que ya está
pedido/resuelto.
- **(a)** El ítem llega **SIN precio** (en cero / por pedir), NO con el precio oficial viejo de
  la versión anterior. (Evita que el sistema lo tome como "ya con precio/pedido" y evita bugs.)
- **(b) CHECKPOINT — RESUELTO (ver §4):** **cada slot modificado por OT** (no sólo la marca)
  llega **RESALTADO** para que Compras detecte de un vistazo que es un oficial con datos cambiados
  (y no lo cancele pensando "esto ya lo cargué mil veces"). Tratamiento elegido: **Opción C**
  (reemplazo `anterior → nuevo` por slot). Usar la decisión y sus matices registrados en §4.
- **(c)** **NO** mostrarle a Compras el estado técnico del ítem (sin precio / manual OT /
  proyectado / oficial). A Compras le importa **qué conseguir y si hay algo especial**; el
  estado interno es ruido. Sólo se comunica QUÉ cambió OT (marca resaltada + la nota de E1).

> Nota de datos para E2: el `brand_snapshot` ya viaja en `price_request_items` (mig 028). La
> "marca modificada" se detecta comparando contra el oficial previo del ítem; el ítem entra con
> `status='open'` y sin resolver. Revisar `editBudgetItemInline` / `createPriceReviewRequest` y
> el VM (`toItemVM`/`ItemVM`) para exponer el flag a la UI de Compras **sin** filtrar estado
> interno. No tocar la lógica de precios/snapshots (CLAUDE.md §11) más allá de lo necesario para
> exponer el flag de "marca cambiada".

### SUB-TANDA F — Precio borrador (feature nueva — opción A, aislada del catálogo)

**Contexto:** en cotizaciones urgentes, a veces Compras no consigue un precio oficial a tiempo
(proveedores no responden) y necesita cargar un precio informal (ej. de Mercado Libre) para no
pasar "cero" y destrabar la urgencia. Ese precio **NO es oficial**: es un **"precio borrador"**
(nombre exacto: "precio borrador", NO "sugerido").

**Migración 053 (aditiva, NULL-compatible):** agregar a `price_request_items`:
`draft_price numeric(14,2) NULL`, `draft_currency text NULL` (CHECK in ('ARS','USD')),
`draft_at timestamptz NULL`, `draft_note text NULL`. No toca catálogo ni `supplier_prices`.
- Aplicar a **local Y remoto en el mismo cierre** (CLAUDE.md §11.1): gate de confirmación de
  host (mostrar host enmascarado de `.env.hosted.local`, confirmar que es `*.supabase.co`/pooler
  y NO `127.0.0.1`); aplicar con `scripts/db/apply_migration.py` **y registrar la fila de
  tracking** en `supabase_migrations.schema_migrations` (version `'053'`, name =
  `price_request_item_draft_price` o el sufijo real del archivo, `on conflict do nothing`).
  Dejar el entorno en **local** (`npm run env:local`) al terminar. Verificar paridad esquema +
  tracking por ambas vías.
- Regenerar types si corresponde (`lib/database.types.ts` / generación de tipos Supabase).

**Diseño (opción A — elegida a conciencia por NO contaminar y empujar al precio oficial):**
- Al cargar precio en un ítem, además de la carga oficial, existe la opción **"cargar como
  borrador" POR ÍTEM** (NO un toggle global — el default sigue siendo oficial; el borrador es
  una salida puntual). El form de borrador se **simplifica**: **moneda + precio**
  (marca/origen opcionales). Implementar como variante acotada del flujo de carga; **NO**
  rediseñar `PriceAddForm.tsx` (la carga oficial se mantiene tal cual).
- El borrador es un campo nuevo del ítem (`price_request_item`): vive ahí. **NO escribe
  `supplier_prices`, NO crea/actualiza precio oficial, NO cuenta en la cobertura de precios del
  catálogo.** El ítem en "varios" sigue figurando SIN precio oficial.
- El borrador vive **SÓLO en la cotización/ticket que lo pidió**. Se refleja en el análisis de
  la revisión de OT que lo solicitó, marcado con un **chip "BORRADOR"** (claramente distinto del
  oficial). **NO se propaga:** otras cotizaciones que necesiten ese ítem (que existe en "varios")
  lo ven SIN precio y deben volver a pedirlo a Compras (que de nuevo podrá cargarlo oficial o
  borrador). El borrador "muere" en su cotización.
- Queda **registrado en el ticket/historial** que ese precio fue borrador, con fecha/hora.
- **Razón del diseño (NO "mejorarlo" propagándolo):** el aislamiento ES el punto. Propagar el
  borrador a otras cotizaciones reduce el incentivo de cargar oficial y ensucia la percepción del
  catálogo. Que cada repetición vuelva a pedirlo es intencional: empuja a que, eventualmente,
  alguien lo cargue oficial.

---

## 4. CHECKPOINT 7b — Resalte de "marca modificada por OT" (opciones propuestas)

> **Esperar OK del usuario antes de codificar 7b.** El usuario rechazó el violeta. La paleta de
> estado ya está muy ocupada (gris=solicitud, celeste=proceso, naranja=esperando proveedor +
> estado "Pedido" + urgencia, verde=listo/oficial, rojo=cancelar, ámbar=nota OT de E1). Por eso
> las opciones se apoyan en **forma + ícono (⇄ swap, `arrowsLeftRight` existe en el set) +
> contorno/rayado neutro**, evitando pisar un color de estado. Incluir SIEMPRE una **leyenda**
> que explique qué significa el resalte.

**Opción A — Chip de cambio con ícono ⇄ + contorno punteado (neutro)**
La marca pedida va en un chip con borde **punteado**, ícono **⇄** a la izquierda, fondo `raise`
muy sutil, texto en `text` bold. El ícono + el dashed comunican "cambiada" sin color de estado.
Leyenda: *"⇄ marca cambiada por Oficina Técnica — conseguir esta marca."*

**Opción B — Rayado diagonal sutil de fondo + tag "⇄ marca"**
La celda de la marca lleva un **rayado diagonal sutil** (repeating-linear-gradient en tono
neutro-acentuado, coherente con el riel "future" del boceto) + un pequeño tag "⇄ marca". El
rayado señala "atención, algo cambió acá" sin pintar un estado.

**Opción C — Reemplazo explícito old→new (tachado + flecha)**
Mostrar `~~marca anterior~~ → **Samet**` (vieja tachada en `faint`, nueva en bold) dentro de un
contenedor con un **borde-izquierdo de acento frío sutil (NO violeta)**. Comunica el reemplazo
explícitamente. *Variante 7a-safe:* omitir la marca vieja y dejar solo "→ Samet (marca nueva)".

**DECISIÓN DEL USUARIO (7b):** **Opción C** (reemplazo explícito `valor anterior → valor nuevo`,
con barra-izquierda de acento **frío, NO violeta**) como punto de partida.

- **Generalización clave (importante):** el indicador de "modificado" **NO es sólo para la
  marca**, sino para **CUALQUIER slot/dato que OT haya editado** del ítem oficial. Ejemplo del
  usuario: si OT cambia la **unidad** (`m` → `paquete`) **Y** la **marca** (`PRM` → `Samet`),
  **AMBOS** slots llegan con el indicador `anterior → nuevo`. Aplica a marca, unidad, designación
  y cualquier otro campo que OT tipee/edite.
- **Arrancar con C** y, si queda muy cargado (varios slots modificados en un mismo ítem),
  **reevaluar y probar otra opción** (A chip ⇄ / B rayado). El usuario valida visualmente en los
  3 temas.
- **Implicancia de datos:** para renderizar `anterior → nuevo` por slot, la UI de Compras
  necesita, por cada slot modificado, el **valor oficial anterior** y el **valor pedido por OT**.
  Los snapshots del pedido ya existen en `price_request_items` (`unit_symbol_snapshot`,
  `brand_snapshot`, `designation_snapshot`, …); falta exponer el **valor previo del oficial** por
  slot (vía el oficial del que deriva — `derived_from_catalog_item_id` /
  `derived_from_supplier_price_id` en el budget item — o snapshoteando el valor anterior al crear
  la solicitud). Diseñarlo en la implementación **sin filtrar estado técnico interno** a Compras
  (punto 7c): sólo se muestra QUÉ cambió (`anterior → nuevo`) + la nota de E1. Detección de qué
  cambió: reusar/extender la lógica de `criticalChanged` en `editBudgetItemInline`
  (`oficina-tecnica/.../actions.ts` ~809-815), que ya compara `free_description`, `brand`,
  `unit_symbol`, `unit_price`.

---

## 5. Validación y cierre

- `npm run lint` / `npx tsc --noEmit` / `npm run build` limpios por sub-trabajo (dev server
  ABAJO; nunca `build` con dev activo — corrompe `.next`). **NO E2E** salvo pedido explícito.
- Verificación visual en los **3 temas** la hace el usuario; dejar la pantalla lista.
- **Commit + push por sub-trabajo** (formato §14, sin atribución a IA). **`docs/CURRENT_STATE.md`
  al día** en el mismo cierre.
- **Registrar en DESIGN_SYSTEM / MASTER_PLAN:** (1) el patrón de **nav de dos estados**; (2) la
  **paleta de etapas** (gris/celeste/naranja/verde) y el token celeste si se agrega; (3) las
  **barritas de 3 estados** del resumen de la card; (4) el **precio borrador** (qué es, dónde
  vive, que **NO** toca catálogo ni cobertura).

## 6. Fuera de alcance / cuidados

- No tocar la lógica de precios/dinero, snapshots comerciales, RLS ni transiciones de estado
  fuera de lo que estos puntos piden (CLAUDE.md §11). La única estructura nueva es el campo
  borrador (053).
- No agregar features no pedidas. Si aparece algo roto en código adyacente, anotarlo en el
  reporte, no arreglarlo solo (§7).
- Mantener consistencia con patrones existentes (Optimistic UI, combobox jerárquico, tokens).
  Ante dos patrones distintos para lo mismo, frenar y preguntar.

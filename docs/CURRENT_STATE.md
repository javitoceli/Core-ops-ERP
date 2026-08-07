# IEC-ERP — Estado Actual (foto técnica · act. 2026-06-20: OT cerrada + nav de DOS ESTADOS + Compras A · Solicitudes (pulido nº1: carriles swimlanes + panel rico + cancelar-desde-OT señal + nota OT/Opción C + precio borrador) · tipografía Inter-SF sin mono · mig 053 local+remoto · 2026-06-21: caducidad por antigüedad + competencia por madurez (Actualizado+Proyectado compiten; Desactualizado no) reemplaza oficial-first · mig 054 local+remoto · 2026-06-28: mecanismo de criterio auto-verificable (contrato `docs/CRITERIO.md` + enforcement ESLint `lint:criterio` con baseline + gate de cierre + bucle de aprendizaje) · dedup monetaria pura (comparableArs OT + conversión compras-b:494 → fuente única, sin cambiar ningún valor) · 2026-06-28: remoto reanudado y puesto a la par del local — mig 055 aplicada al remoto (054 ya estaba); tracking remoto 001→055, objetos + RLS verificados; entorno de vuelta en LOCAL · 2026-06-28: Compras A · Solicitudes pulido nº2 — lista de pedidos del drawer (`PedidoDrawer`) **agrupada por categoría** (mismo idiom que OT · Análisis: encabezado sobrio + filas) con **filas más densas** y columnas Unidad/Marca/Estado angostas; el chip **"consultar"** dejó de colgar bajo el ítem y pasó a un **ícono junto a la columna Obs** (nota gris-apagada si vacía, ámbar+glow si hay nota); pedir/cargar **no reordena** (el ítem cambia su Gestión en su lugar); **globitos tipo batería** (verde acumula al principio) y **novedad celeste con pulse** en los tickets recién llegados del tablero (`CarrilesBoard`, distinta del resplandor de urgencia); OT: botón **"Solicitar revisión"→"Solicitar precios"**; árbol de Catálogo de Compras A (`CatalogTree`): puntito de estado **verde/gris anclado** en columna fija; el filtro **"Compuestos" se apaga solo** al elegir una familia; los controles de **tema + cerrar sesión** salieron de la barra superior a un **control de cuenta al pie del sidebar** (`AccountMenu`: configuración placeholder + selector de tema + logout) · 2026-06-28: **barra superior eliminada** en las vistas de pestañas (Solicitudes/Catálogo/Precios…) — el área de trabajo ocupa todo el alto y la hamburguesa de mobile pasó a un **botón flotante** (`AppShell`; se borró `components/layout/Header.tsx`, ya sin uso); **fix de raíz** del warning de React en Solicitudes ("Cannot update a component (Router) while rendering"): la **carga perezosa del Historial** (`SolicitudesClient`) se movió de un updater impuro de `setDetail` a un **`useEffect`** con guard por ref + `.catch`; **artefacto de variantes** del recuadro de pedido del tablero en `docs/bocetos/tablero-pedido-variantes.html` (base sin barra lateral + franja superior de acento + 3 halos de novedad perimetral por token `--info`, en los 3 temas); **decisión del usuario: se MANTIENE el recuadro actual del tablero** (no se rediseña la card — se descartaron las variantes de diseño de `docs/bocetos/tablero-pedido-tarjetas.html`) y se aplica el **halo de novedad** (anillo + glow azul por token `--info`, keyframe `breathe-novelty` en `tailwind.config.ts`, correcto en los 3 temas) **sólo al recuadro de la etapa "Solicitud"** de un pedido recién llegado (`isNew`, `CarrilesBoard`); al abrirlo pasa a proceso y el halo se apaga. Se quitaron los puntitos celestes de novedad que se habían probado en el tablero (la novedad del panel izquierdo de Activas queda como estaba) · 2026-06-28: Solicitudes — **(1) ítems CONSOLIDADOS por identidad** (una fila ×N, no por instancia; reusa el criterio de OT · Análisis, clave **sin `source`** alineada al trigger 029 — cargar un precio resuelve todas las instancias; acciones pedir/borrador/cancelar en abanico sobre `instanceIds`) en el PedidoDrawer de Compras y en la pestaña Solicitudes de OT; conteos/globitos/avance pasan a contar por ítem consolidado. **(2) Indicador de mensaje NO LEÍDO** (mig 056, aditiva: `last_read_compras_at`/`last_read_ot_at` en `price_request_items`): el ícono de consulta **respira** en color novedad/info + contador, se apaga al abrir (Compras con read-state pleno; OT por heurística last-msg-de-Compras). **(3) Chat Compras↔OT y tablero en TIEMPO REAL** (mig 057 publica `price_request_item_messages`+adjuntos+`price_review_requests`+`price_request_items` a `supabase_realtime`; canal `postgres_changes` filtrado por org/request_item + debounce→`router.refresh` + fallback barato, patrón `RevisionWorkspace`). **(4) LEY permanente** de tiempo real en comunicación/estado entre áreas: CRITERIO §8 + MASTER_PLAN §11. Sweep: OT Cómputo y Compras Precios ya estaban en vivo; Gerencia y Compras B (módulos no terminados) nacen en vivo al construirse. **Migs 056/057 aplicadas a LOCAL y REMOTO** (esquema + publicación + tracking `0NN`; **paridad 001→057** en ambos, verificada esquema + tracking). Regla de migraciones **actualizada a sincronización automática local→remoto en el mismo cierre, SIN gate de confirmación** (dev sin datos de producción; CLAUDE.md §11.1 reescrito — sólo verificación de conexión no bloqueante). Pendientes reales: **prueba funcional del realtime con 2 sesiones reales contra el hosted**, **afinar el read-state de OT** (columna `last_read_ot_at` ya cableada; hoy OT usa heurística), y **Gerencia / Compras B / tren de estados de revisión** (módulos no terminados — nacen en vivo al construirse, por la ley §11) · 2026-07-05: **precios USD → peso derivado del dólar oficial VIVO en toda la app** (mig 058 local+remoto, **paridad 001→058**): se persiste sólo el monto USD; display de Compras A, competencia de menor precio, RPC de compuestos (`_compute_recipe_impl`) y el ARS cacheado de `budget_items` en revisiones NO congeladas convierten con la tasa vigente — tabla **`org_usd_rate`** (refrescada ~1h por `lib/usdRateLive.getLiveUsdRate` desde las pages) + **trigger** que re-deriva el ARS cacheado (simples pinneados + cascada de recetas + `is_min_price`) al cambiar la tasa; `supplier_prices.usd_rate` queda como **referencia histórica/fallback** (no se eliminó). **Única excepción: snapshot comercial** — al enviar al cliente se captura y congela el dólar (`budget_revisions.usd_rate_at_send`; chip "Dólar ref." en la revisión congelada). **Madurez USD: SOLO 2 estados** (Actualizado ≤T1+T2 → Desactualizado; sin Proyectado ni coeficiente — el dólar ya ajusta el peso; el reloj cuenta desde la última edición del monto USD, mover el dólar NO lo reinicia — `usd_rate` salió de `economicChanged`). Forms de Compras A **sin input manual de cotización** (muestran la oficial vigente, el server la persiste como referencia). Fix adyacente: `precios/page.tsx` colapsaba `price_state='desactualizado'` (mig 054) a `sin_precio` — corregido a la jerarquía canónica. Pulido posterior (misma tanda): **montos USD siempre con 2 decimales** en display (`fmtPrice` — el usuario ve el 16,13 exacto con el que se convierte; ARS sigue entero) + fix de hydration en `<colgroup>` (PriceListView y CompositeRows: sólo `<col>` como hijos, sin comentarios/espacios inline). Verificado con dato real (NH01 Metal Ce): neto exacto 16,1330 × tasa viva 1510 (`org_usd_rate`, dolarapi) = $24.361; el snapshot viejo de la fila (1425) ya no participa) · 2026-08-01: **Compras B — Tanda 0 de criterio (re-skin token + limpieza)**: los 34 colores crudos del área migrados a tokens semánticos (azul informativo→`info`, violeta Fijado/equilibrio→`info-violet` = tono canónico "manual", teal tracking→`accent-soft`, indigo ×N→`bg-raise` como el ×N de Compras A) y los **2 últimos diálogos nativos del repo** (`alert`/`confirm` en `ExecutionStage`) reemplazados por error inline + `useConfirmModal`; **baseline `lint:criterio` podado a CERO entradas de compras-b** (área enforced); eliminada la **capa muerta** `updateTracking` (tracking/facturas por ítem sobre `purchase_approved_items` — sin ningún call-site de UI; `purchase_tracking_events` queda sólo como log de reapertura). Sin cambios funcionales ni de layout. Es la primera tanda del plan aprobado de cierre de Compras B (Fase 1 contrastada: sigue Tanda 1 — planilla congelada + explosión de compuestos + re-key a líneas + re-skin de navegación) · 2026-08-01: **Compras B — Tanda 1: PLANILLA CONGELADA + explosión de compuestos + re-key a líneas + re-skin de navegación (mig 059)**. (1) **Modelo nuevo**: `purchase_case_lines` (planilla congelada por caso — snapshot DECLARADO §8: una fila por identidad consolidada, multiplicadores aplicados, referencia cotizada + madurez REAL congeladas al crear el caso; sin precio = no aporta al total, brecha visible) + `purchase_case_line_origins` (trazabilidad: qué budget_item directo o qué compuesto aportó cuánto y con qué precio) + columnas aditivas `line_id` en options/selections/approved (budget_item_id queda nullable legacy; **muere la agrupación V1.3 por siblings** — la consolidación es real). (2) **Explosión** (`caseFreeze.ts`, corre en `ensurePurchaseCase`, idempotente): recorrido en memoria del árbol de recetas con fetch bulk por profundidad (sin RPC-por-receta en loop, §11), pin de precio > tiering mig 054 (oficial vigente ×coef > desactualizado > manual_ot > sugerido) con brand/supplier lock, USD por tasa oficial viva (058), consolidación por identidad (catalog_item+marca; manuales por descripción normalizada). (3) **UI**: layout migrado al patrón de Solicitudes de Compras A — `ObrasPanelB` (tabs Activas/Archivo + buscador + TRES FUENTES FIJAS: "Compras A" [vacía, flujo futuro], "Oficina Técnica" [unificada, sin privada/pública] y "Gerencia" [estrategias en revisión — la obra se muestra ahí, no duplicada]) + panel principal `CasePanel` (banda de KPIs conservada + brecha con/sin precio; dólar Auto/Manual + USD especial intocables; críticos pendientes top-5 conservado). Planilla con **3 vistas**: por categoría (default, editable), por proveedor elegido (grupos de compra) y **por compuesto** (desplegable con totales exactos por compuesto + ítems directos; sólo lectura), chip de madurez congelada por línea (Badge canónico). (4) **Estrategia verificada sobre líneas**: `lib/compras-b-strategy` re-keyed a line_id; `caseShared` ahora re-exporta el neto efectivo desde la lib (**A12 cerrado**: una sola `effectiveNetArs`); umbral de equilibrio sigue configurable por sesión (persistencia por org anotada como mejora futura). `approveStrategy` snapshotea por línea con `qty_total` (**cierra la deuda de quantity_base sin multiplicadores**). (5) **Retirada la UI de ejecución por bloques** (ExecutionStage + constants; tablas quedan, limpieza en migración posterior; pestaña "3. Órdenes de compra" como placeholder de la Tanda 2) y el destino "oficina_tecnica" del form de consultas (queda sólo Gerencia; el hilo por ítem a OT llega en Tanda 3). (6) **Gerencia adaptada**: `ComprasBApprovalDashboard` consume las líneas del caso (cotizado congelado) en vez de rearmar budget_items+multiplicadores; page/client de Gerencia traen `purchase_case_lines`. (7) **Demo extendida**: ítem suelto "Caja Embutir 5×10" ×50 que consolida con los componentes de la Llave Combinación (66 total) — dry-run local: 29 ítems → 33 líneas, 2 compuestos explotados (uno ANIDADO), 1 consolidación mixta. ⚠️ **Mig 059 aplicada + trackeada sólo en LOCAL**: el proyecto hosted está **PAUSADO** (DNS NXDOMAIN; pooler sin tenant; Management API timeout) — al reactivarlo, aplicar `scripts/db/apply_migration.py supabase/migrations/059_purchase_case_lines.sql` con la DATABASE_URL hosted + INSERT de tracking `('059','purchase_case_lines')`, según §11.1 · 2026-08-01: **Compras B — Tanda 1.1 (correcciones post-smoke del usuario; Tanda 2 sigue frenada)**. **Migraciones**: hosted REACTIVADO por el usuario → **mig 059 aplicada al remoto + tracking** y **mig 060 nueva** (`brand_locked` en `purchase_case_lines` + backfill desde `catalog_item_components` vía origins) aplicada a **local Y remoto + tracking → paridad 001→060** (verificada vía MCP `list_migrations`). **Nav/identidad**: la página pasó a segmento opcional **`[[...caso]]`** — abrir un caso navega (shallow, `history.pushState` nativo de Next 15) a `/dashboard/compras-b/caso/<revId>` → el **Sidebar compartido colapsa al rail de íconos** (chip IEC 30×30 + ícono Inicio sin texto), igual que OT/Compras A; deep-link congela el caso si hace falta (boot effect); el "IEC tipográfico blanco" era el MISMO Sidebar siempre-expandido, no otro logo. Selector dev **"Ver como" reubicado** (`bottom-16`, no pisa el badge de Next). **`color-scheme` por tema en `globals.css`** (dark/grey→dark, light→light): los `<select>` nativos y scrollbars rinden en el esquema del tema (fix de raíz de "opciones atenuadas casi invisibles"; alcance global, declarado). El switcher de tema YA estaba disponible en Compras B (AccountMenu al pie del sidebar — ahora también en el rail colapsado como avatar). **KPIs**: "Total compra elegido"→**"Total estrategia de compra elegida"** (también en Resumen de estrategia); card de diferencia con **psicología invertida** (`DiffCard`): monto grande + % vs cotizado — mejora=verde "mejora del X% sobre lo cotizado", empeora=rojo "sobrecosto del X%" + **`animate-breathe-urgent`** (card respira), neutro sin selección. **Top 5**: renombrado **"Top 5 por impacto pendiente"** y rediseñado sobrio (ranking tipográfico numerado + punto warn discreto en card `border-line`, ya no caja ámbar que compite con la tabla). **Carga de precios** (pestaña 1 renombrada; "Planilla de compra" queda reservado para la etapa post-aprobación de T2): columna **"Estado ref." ELIMINADA** (decisión del usuario; la brecha global se conserva), bloque de referencia **compactado** (Cant+Un juntas, P.cot con total apilado, Referencia=prov+marca+obs apilados) priorizando Prov. 1/2/3, **grilla única de columnas** (`colGroup()` compartido + `table-fixed`, patrón OT — alineación entre globos imposible de romper), vistas reducidas a **"Por categoría" (trabajo) + "Por compuesto" (SOLO lectura**, hint visible; sin Estado ref.; "Por proveedor" salió — reaparece en estrategia y en la planilla de T2). **Slots**: inputs/selects del form con variante compacta de `IN`/`SEL` (fondo `bg-inset` + `text-fg` en los 3 temas — fix del globo claro con texto claro), botón guardar→combo CTA; chip de reemplazo ahora muestra **"Marca: {nombre}"**; **marca exigida señalizada** (candado + `info-violet` en fila/slot/estrategia, chip "Marca exigida: {marca}" en el editor, borde warn al cargar reemplazo — permitido pero consciente; autorización OT llega en T3). Campo **"Disponibilidad" SIN tocar** — el mensaje del usuario referenciaba una "decisión pendiente abajo" que no venía incluida. **Estrategia/planilla**: "Sobrecosto" (badge + conteo KPI) **redefinido SIEMPRE vs P. cotizado de la línea** (antes comparaba contra el slot más barato; la comparación entre slots queda como pista ★ sin alarma; umbral 0,1%, también en snapshot aprobado — antes 5%); **fila resaltada en rojo suave** (`bg-neg-soft` + borde izq. neg) en carga de precios Y estrategia cuando la selección supera lo cotizado — lo que mejora no se marca. Demo local ya cubre marca exigida: backfill 060 marcó 4 líneas TeclaStar (Mod. Bastidor/Ciego/Combinación/Tapa) del compuesto Llave Combinación; Mod. Simple queda sin lock como contraste. Validación: lint + lint:criterio + tsc + build limpios. (El smoke de esta tanda fue aprobado — ver 2026-08-02.) · 2026-08-02: **Compras B — Tandas 1.2→5 (cierre de la Fase 1 aprobada)**. **T1.2 (correcciones finas post-smoke)**: campo Disponibilidad → **switch "Stock"** de un click (ON = hay stock y el plazo dice en cuánto lo entregan, 0 = mismo día; OFF + plazo = fabricación/espera; persiste `'stock'|null` en la columna text existente, sin migración; componente base nuevo `components/ui/Switch.tsx`); DiffCard con leyenda secundaria **"parcial — falta cargar el X%"** mientras el avance de precios está incompleto (desaparece al completar/aprobar); encabezados **"Precio cot." / "Precio ref."** (no se abrevia Precio); columna Referencia con tooltips **"Proveedor: X" / "Marca: Y"** (proveedor arriba, marca abajo); bloque de referencia reordenado **uni → USD → tot** con rótulos suaves a la izquierda; madurez por línea confirmada **eliminada del todo** (sin punto ni tooltip — la señal de referencia vieja se pensará a futuro como comunicación Compras B → Compras A). **T2 — órdenes de compra patrón GLOBO (mig 061)**: tablas aditivas `purchase_orders` / `purchase_order_items` / `purchase_order_arrivals` / `purchase_order_invoices` + bucket privado `ordenes-facturas` (imagen/PDF 8 MB, RLS por org en tabla y storage) + las 4 publicadas a realtime; pestaña "3. Órdenes de compra" (`OrdersStage`): **pendiente de ordenar agrupado por proveedor aprobado** (checkbox + cantidad editable default pendiente, validada contra el pendiente real server-side), barra de creación con proveedor/fecha esperada/notas (opcionales, nunca bloquean) y **alerta proveedor ≠ aprobado** (se permite, queda señalizada en creación y en el globo); globos de orden con **estado DERIVADO** de llegadas (Pendiente/Parcial/Completa — vocabulario en `ordersShared.ORDER_STATE_STYLE`, sin doble verdad), **llegadas que restan del pendiente y SIEMPRE reversibles** (deshacer restituye), **facturas adjuntas POR ORDEN** (Nº opcional, URL firmada perezosa, quitar), **diferencia aprobado vs real SIMPLIFICADA** (un total real opcional por orden vs el total aprobado), eliminar orden (confirmación in-app) devuelve los ítems al pendiente; la 1ª orden pasa el caso `strategy_approved → tracking`; snapshot aprobado intocado (las órdenes referencian, no editan). **T3 — chat por LÍNEA Compras B ↔ OT (mig 062)**: `purchase_line_messages` (texto, author compras_b|ot, RLS select/insert) + read-state por lado en `purchase_case_lines` (`last_read_compras_b_at`/`last_read_ot_at`, no-leído derivado read-time patrón 056) + realtime; en Carga de precios cada fila lleva **ícono de consulta** (no-leído respira en `info` + contador; abrir sella lectura optimista sin reload) e hilo bajo la fila reusando **ConsultaThread** compartido; lado OT = **pestaña espejo** (`ComprasBThreadsPanel` + botón **"Compras B"** en la topbar de la revisión, sólo si hay caso, con badge de no-leídos): hilos con consultas primero (no-leídos arriba) + "Otras líneas" con buscador para iniciar hilo en cualquier línea; **realtime en ambos lados** (Compras B: canal scoped al caso activo → debounce → `reloadCase` acotado; OT: tabla sumada al canal existente de la revisión; fallback de firma barata en ambos, cubriendo mensajes + órdenes/llegadas/facturas). **T4 — export opción (a), SIN dependencias nuevas**: `lib/comprasExport.ts` fuente única (CSV con BOM + `;` + decimal coma que Excel es-AR abre directo; PDF = ventana de impresión con documento de papel — **excepción declarada** al sistema de tokens, mismo criterio que el backdrop de CenteredOverlay); botones **PDF / Excel** de la planilla completa en el breadcrumb del caso (cotizado vs elegido por línea + totales; si el caso está aprobado exporta del **snapshot inmutable**) + **PDF por orden** (impresora en el globo: obra/cliente/rev, fechas, ítems con precio aprobado, total, "Llegado" sólo si hubo llegadas, total real y diferencia si cargados). **T5 — cierre**: seed demo **repetible** `scripts/db/seed_compras_b_demo.py` (sólo toca el caso `[DEMO Compras B]`: reset a pending_pricing + 12 líneas de mayor impacto con 3 opciones c/u — más barato/plazo largo, stock inmediato más caro, intermedio, 1 opción **USD que sigue al dólar global**, 1 **reemplazo sobre marca exigida** — + 1 consulta de Compras B **sin leer** para encender el badge de OT; persistido en el seed local vía `db:seed:export`); **guardian-master-plan sobre el diff acumulado: PASA — 1 mayor + 4 menores + 4 notas, TODAS corregidas en el mismo cierre** (fetchAllRows en las 4 colecciones de órdenes §13 [page + getCaseData], formatters de moneda/fecha/cantidad unificados en `lib/comprasExport` §7 [caseShared/ordersShared re-exportan], vocabulario de estado de orden a `ordersShared`, firma del fallback de OT ahora cubre `purchase_line_messages` y la de Compras B las facturas, upload de factura con try/finally + reflejo `addInvoices` [no queda "Subiendo…" colgado], `postCaseLineMessage` valida que la línea pertenezca al caso). Migs **061 y 062 aplicadas a LOCAL Y REMOTO con tracking en el mismo cierre — paridad 001→062 verificada** (MCP `list_migrations`); entorno en LOCAL. Validación por tanda: lint + lint:criterio + tsc + build limpios. **Pendiente: smoke completo del usuario en los 3 temas** (planilla + estrategia + órdenes + chat en vivo con 2 sesiones + exports); la prueba funcional de realtime contra el hosted sigue pendiente de sesión con 2 clientes · 2026-08-02: **Correcciones POST-SMOKE GENERAL (3 áreas, mig 063)**. **(Á1) Compuestos — estado espejo del ítem vivo (corrección de criterio del usuario)**: "Actualizado" ahora exige TODOS los componentes en oficial VIVO (aging aplicado al mirar); cualquier Proyectado ⇒ **"Incompleto"** (regla de 3 estados intacta; `compositeState` endurecido en `lib/priceMaturity`; MASTER_PLAN §2 actualizado en el mismo diff; criterio sedimentado en lessons). **Mig 063** (`_compute_recipe_impl`, base 058): el `price_state` de un compuesto ANIDADO propaga el **peor estado real de su sub-árbol** (antes hardcodeaba `'oficial'` — criterio pre-madurez de la 032); precios/totales INTACTOS (`price_source` del anidado queda nominal `'oficial'`; los consumidores usan `price_state`). Cascada de Compras A: hojas y anidados **envejecen con `agedMaturity`** (antes `source` crudo / EXISTS sin fecha; usa `DEFAULT_PRICE_AGING` como el resto del cliente — plumbear la config de la org cuando exista el panel). **Evidencia**: compuesto "test 00" → componentes `['proyectado','proyectado']` → **Incompleto** (antes Actualizado). **Paridad 001→063 local+remoto** (esquema + tracking; se repararon además las filas de tracking 061/062 que faltaban en LOCAL). **(Á2) OT · Cómputo — edición sin tipeo libre**: columna mínima **"Fam."** (# | Fam. | Designación…) con ícono carpeta + tooltip del nombre completo + dropdown de familias de la categoría (la familia elegida queda PENDIENTE como filtro y la real cambia al elegir ítem); **designación NO tipeable** — click → dropdown con los ítems de la familia activa (buscador tolerante; conserva la cantidad; **re-link explícito** `relink_catalog_item_id` en `updateBudgetItem`: valida org, rechaza compuestos, limpia `derived_from_*`/`recipe_id`, revalida pin contra el ítem nuevo — NO es derivación; compuestos siguen por selector de receta o alta/baja y el picker lista sólo simples); **observación editable inline** (click en la celda → popover; Enter/click-afuera guarda, Escape cancela); unidad/marca SÓLO desde Editar y **cambiar la unidad limpia el precio** (pertenecía a la otra unidad; queda para nueva solicitud); en Editar, familia y designación van como hidden read-only (los E2E de compuestos siguen verdes); ítems inexistentes SÓLO por la fila Manual (Varios). Componente base nuevo **`components/ui/AnchoredPopover.tsx`** (portal + auto-flip + cierre outside/Escape — consolida el patrón de los selectores inline). **Color M.O. = teal `--mdo` en TODAS las vistas del par** (InsightGadget usaba gris `bg-muted` y track por defecto — ahora espejo del Resumen; par de la paleta pastel de Gerencia migrado a `--accent`/`--mdo`; regla: turquesa=M.O., lima=material, siempre). Card "Total cómputo" del Resumen: **Σ multiplicadores de nivel** ("7 niveles" = PB ×1 + Nivel 3-8 ×6), sin conteo de secciones. **(Á3) Compras B — carga de precios + estrategia**: chat por ítem movido de la designación a **columna fija de íconos junto al bloque de Referencia** (col 148px): **ícono de NOTA** (StickyNote ámbar + glow por token si la línea trae observación heredada, apagado `text-faint/30` si no; tooltip por portal; sólo lectura — reemplaza el chip "Obs.") + **globo de chat patrón ConsultIconButton de Compras A** (botón 28×28 con borde, `Mail`/`MessageSquare`, no-leído = **`breathe-novelty` por token `--info`** + contador flotante — nota: el patrón real de Compras A es celeste-novedad por token, NO ámbar; resuelve por tema en los 3); **slots con layout de filas FIJAS** (proveedor / marca / precio ARS / plazo — líneas sin dato pintan "—", alineación idéntica entre slots y filas; USD compacto "USD X" gris al lado del ARS y TODO el detalle —bruto/desc/neto/tasa y su origen especial|global-auto|global-manual— al tooltip por portal; **chip naranja ⇄ "Marca: {nueva}" SÓLO para reemplazo sobre marca exigida**, sin candado la marca cambiada se muestra normal) + **toggle de selección rápida** (Switch en el header del slot: un click selecciona sin abrir el form, cambiar de slot mueve la selección, apagar limpia; NO fija — el motivo/fijación sigue en el "Seleccionar" del form); form del slot: **marca patrón Compras A** (sin candado: UN solo campo prellenado con la cotizada, editable sin señal, sin campo Reemplazo; con candado: campo BLOQUEADO + checkbox "Usar otra marca de reemplazo" — cierra el bug de tipear sobre la exigida y guardar sin señal), aviso de dólar global compactado a una línea (con "usar especial" inline) + **data-box "Neto c/desc."** en vivo (moneda cargada vía `netUsdUnit` —firma ampliada a Pick<>— + ARS por `netPriceArs`); **sobrecosto**: el tinte `bg-neg-soft` **persiste en hover** (carga de precios Y estrategia) y en la tabla de estrategia la fila va **roja UNIFORME de punta a punta** (pisa el verde `bg-accent-soft` de la zona de selección y el gris de la cotizada; sticky laminado `linear-gradient(neg-soft)+surface-2`); KPI de sobrecosto: **sheen periódico** (`kpi-sheen` en tailwind.config: franja `color-mix(var(--neg))`, sólo transform — anti-bug theming) además del breathe-urgent; **"Limpiar selecciones"** en la barra de Estrategia automática (modal in-app de 3 vías: "Sí — salvo fijados" / "No — todo" / Cancelar; nueva action `clearCaseSelections` — fijado = `fixed_manually && reason`; al limpiar se DESACTIVA la estrategia activa para que el próximo guardado no la re-aplique) + acción **"Limpiar" individual en el chip Fijado** de la tabla de estrategia (espejo de carga de precios); los botones de estrategia siguen aplicando en silencio. **Seed demo REINICIADO** (`seed_compras_b_demo.py`: caso [DEMO Compras B] en `pending_pricing`, 12 líneas × 3 opciones, 1 USD auto, 1 consulta sin leer) para re-probar el flujo completo (el feedback de órdenes llega en el próximo smoke). **Guardian sobre el diff: PASA — 2 observaciones corregidas en el cierre** (neto USD del data-box → `netUsdUnit` fuente única; glow ámbar de la nota → `color-mix(var(--warn))` en el call-site nuevo Y en el precedente de PedidoDrawer — fix adyacente de 1 línea, declarado) + 2 notas a futuro (config de aging de la org al cliente; `price_source` nominal del anidado). Baseline `lint:criterio` PODADO (pasteles del par en Gerencia). Validación: lint + lint:criterio + tsc + build limpios. · 2026-08-05: **Compras B — REESTRUCTURA Solicitud→Orden→Pedido · Tanda A (pulidos pre-reestructura, mig 064 local+remoto, paridad 001→064)**. Plan de Fase 1 aprobado con decisiones D1–D6 (una orden en revisión por vez; "anular orden" reemplaza a reopenStrategy; "proveedor real" opcional en el pedido; drop de `purchase_execution_*` recién en la Tanda B5; retirar `real_total_ars` de la UI a favor del reprecio por ítem; PDF de la Orden como documento de aprobación). **A1 — toggle = FIJADO**: el Switch del slot selecciona y FIJA (jerarquía usuario: las estrategias automáticas no lo pisan; se limpia con "Limpiar selecciones" o el "Limpiar" individual); **fijado = `fixed_manually` solo** (el motivo dejó de ser parte de la definición) en `lib/compras-b-strategy`, `applyAutoRule`/`applyEquilibrioRule`/`clearCaseSelections`, badges y KPIs (incluye `ComprasBApprovalDashboard` de Gerencia — cruce declarado, definición compartida); **quién/cuándo fijó automático** (mig 064: `fixed_by`/`fixed_at` en `purchase_item_selections`; se estampa al PASAR a fijado y se preserva al cargar el motivo después); el form del slot quedó SOLO para cargar datos (se eliminó el botón "Seleccionar" y el popup de motivo). **A2 — motivo opcional sin popup**: sólo cuando el fijado queda en SOBRECOSTO vs cotizado aparece un chip discreto "+ motivo" (✎ si ya tiene) en la celda de selección → popover AnchoredPopover con motivo REASON_LABEL + detalle, opcional, nunca bloquea. **A3**: el modal "Limpiar selecciones" recuperó el fondo/borde estándar (`bg-surface-2` + `border-line` + `shadow-modal`; el `<dialog>` base es transparente). **A4 — adjuntos en el chat por línea B↔OT** (paridad Compras A): tabla `purchase_line_message_attachments` (mig 064, espejo de la 055) REUSANDO el bucket privado `consulta-adjuntos` (mismas policies por org); `postCaseLineMessage` pasó a FormData (texto y/o archivos, valida mime/8MB, sube {org}/{msg}/uuid.ext, devuelve URLs firmadas), `getLineAttachmentUrl` para apertura perezosa; ConsultaThread con `canAttach` en Compras B (staged + Ctrl+V) y la pestaña espejo de OT muestra/abre adjuntos (OT no adjunta, igual que en Compras A); embeds en getCaseData/page de Compras B y page de la revisión de OT; realtime: tabla publicada + suscripción en ambos canales + firmas de fallback con embed de adjuntos (el adjunto se inserta después del mensaje — sin esto un refresh temprano los perdía). **A5 — nota vacía suave**: el trazo grueso oscuro en tema claro era `text-faint/30` con token `var()` cruda (Tailwind ignora el alpha EN SILENCIO — regla aprendida: atenuar íconos con `opacity-*` de elemento, no con alpha de token) → `text-faint opacity-30` + `strokeWidth 1.5` en ItemGridRow y fix espejo en el precedente de PedidoDrawer (1 línea, declarado); con contenido sigue `text-warn` + glow por token. **A6 — sobrecosto rojo uniforme también en carga de precios**: la fila en sobrecosto pinta TODAS sus celdas `bg-neg-soft` punta a punta (pisa el verde de slots seleccionados y de la celda Selección; hover no lo apaga; sticky de designación laminado `linear-gradient(neg-soft)+surface-2`) + **recuadro fino rojo (`ring-1 ring-neg` inset) en el slot del proveedor elegido causante** (el ring info de edición gana mientras se edita); en Estrategia ya estaba total (verificado Á3.7). Validación: lint ✓ lint:criterio ✓ tsc ✓ build ✓; esquema+tracking+realtime 064 verificados por query en local Y remoto. · 2026-08-05: **Compras B — Tanda B1 de la REESTRUCTURA: entidades Solicitud/Orden + aprobación PARCIAL por orden (mig 065 local+remoto, paridad 001→065; FRENO para verificación del usuario antes de B2)**. **Modelo (nombres de UI)**: SOLICITUD DE COMPRA ≡ `purchase_cases` (re-mapeo; `request_number` aditivo, unique pasó a `(revision_id, request_number)` — el panel futuro de OT crea la Solicitud 02 sin reestructura); **ORDEN DE COMPRA = `purchase_approvals` (NUEVA)** + `purchase_approval_lines` (subconjunto): se crea al pedir aprobación (status `review`, líneas lockeadas), Gerencia aprueba (`approved` + **Nº de orden asignado AL APROBAR** + fecha + dólar del momento) o devuelve (`returned` + comentario, libera líneas); `annulled` = anulación D2 (sólo sin pedidos, con motivo, devuelve líneas a vivas; el snapshot queda como historial y TODOS los consumidores filtran por órdenes `approved`); **D1 garantizado en DB** (unique parcial: una sola `review` por caso); PEDIDO ≡ `purchase_orders` (mig 061; nombre interno viejo DOCUMENTADO) con aditivas `approval_id` + `paid_at`/`paid_by` (B6) + `real_supplier_id/name` (D3) + `real_unit_price_ars` en `purchase_order_items` (B6; `real_total_ars` queda legacy D5); `purchase_approved_items.approval_id` = ítems congelados de la orden (trigger de inmutabilidad intacto). **BACKFILL idempotente**: caso ya aprobado → Orden 01 retroactiva `approved` con sus approved items + approval_lines + pedidos colgados (verificado en local: 1 caso → Orden 01, 13 ítems, 13 líneas, 0 huérfanos; remoto sin datos de compra → no-op correcto). **Actions**: `requestOrderApproval` (subconjunto = selecciones vivas fuera de órdenes; error legible si hay `review` pendiente), `approveOrder` (snapshot SOLO del subconjunto, sin borrar órdenes previas; caso → `tracking` con ≥1 orden), `returnOrder`, `annulOrder`; `reopenStrategy` y el flujo de caso completo (`approveStrategy`/`returnToCompras`/`requestStrategyReview`) ELIMINADOS; `applyAutoRule`/`applyEquilibrioRule` ganan `scopeLineIds` (Gerencia sobre el subconjunto) y NUNCA tocan líneas lockeadas; `clearCaseSelections` y `setItemSelection` respetan el lock server-side; `createPurchaseOrder` valida orden `approved` (anuladas afuera) y estampa `approval_id`; `getCaseData` suma approvals+approvalLines al bundle. **Estados del caso re-semantizados**: `pending_pricing` = trabajando; `tracking` = ≥1 orden aprobada (lock POR LÍNEA, nunca global — sólo `closed`/`superseded` bloquean la planilla); `strategy_review`/`strategy_approved` legacy (no se escriben más). **UI Compras B**: líneas en órdenes ATENUADAS con chip "En Orden N"/"En revisión" (toggle/slots/limpiar deshabilitados; chat y nota SIGUEN activos), Estrategia opera sólo líneas vivas (aviso de cuántas están en órdenes; sin botón Reabrir), FlowPanel re-target (chips de órdenes con líneas/total/fecha + anular inline + banner de devolución + "Solicitar aprobación de orden"; admin aprueba la pendiente), KPI "todo aprobado" sólo con TODAS las líneas en órdenes; fuente "Gerencia" del panel de obras = orden en revisión (no case status). **Realtime**: `purchase_approvals`+`purchase_approval_lines` publicadas + canal y firma de fallback de Compras B. **Gerencia (adaptación mínima)**: page trae approvals/approval_lines; lista prioriza "Orden pendiente" (pill por token); `ComprasBApprovalDashboard` scopea líneas/estrategias al subconjunto de la orden en revisión, aprueba con `approveOrder` (reglas scoped) o devuelve con `returnOrder`; sin pendiente muestra resumen congelado de órdenes vigentes. Validación: lint ✓ lint:criterio ✓ tsc ✓ build ✓. Freno B1 verificado y aprobado por el usuario; continúa B2→B5 sin freno. · 2026-08-05: **Compras B — Tanda B2: pestaña 3 "Órdenes de compra" + pedidos multi-proveedor + scope fino de KPIs**. **Pestaña 3 NUEVA (`OrdersListStage`)**: las órdenes aprobadas como **bloques colapsables** ("Orden 01"…) con encabezado (fecha de aprobación, **total congelado**, **dólar del momento**, estado de ejecución "pedido $X · restan $Y"/"todo pedido") + franja informativa si hay una orden en revisión; adentro, los ítems congelados en **DOS vistas** (por categoría default / por proveedor) con **checkbox por ítem Y por grupo** (marcar un grupo selecciona todo su contenido, deseleccionable individual), **cantidad a pedir editable default = pendiente** (aprobado − ya pedido) con "restan X" visible por ítem, y barra de generación **SIN pregunta de proveedor (B4)**: el pedido se nombra por su contenido (un proveedor → ese nombre; varios → "Proveedores varios (N)"; helper `orderDisplayName` en ordersShared) — fecha esperada y notas siguen opcionales. **D6**: ícono de impresora en el bloque → **PDF de la Orden como documento de aprobación** (fecha, ítems congelados, cantidades, precios unitarios congelados, total y dólar del momento). **Pestaña 4 "Seguimiento de pedidos" (`TrackingStage`)**: los globos (mig 061) movidos acá, **agrupados por su Orden de compra** (sección "Orden 01" con sus pedidos; grupo "Sin orden asociada" para legacy); todo lo construido se conserva (estados derivados, llegadas reversibles, facturas, eliminar devuelve al pendiente, PDF del pedido — ahora "Pedido 01" + nombre derivado); la **diferencia simplificada por pedido (`real_total_ars`) salió de la UI (D5)** — la reemplaza el reprecio por ítem (B3). `OrdersStage.tsx` ELIMINADO (partido en los dos nuevos). **KPIs scoped (B2 fino)**: la banda de estrategia (avance, total elegido, DiffCard, contadores) opera SOLO sobre líneas vivas (fuera de órdenes); "Total cotizado material" sigue global con sub "N en órdenes"; avance medido contra el material vivo. Validación: lint ✓ lint:criterio ✓ tsc ✓ build ✓. · 2026-08-06: **Compras B — Tanda B3: ciclo del pedido creado→pagado→llegó→completado + reprecio por ítem (B6) + proveedor real (D3)**. **Estados**: `deriveOrderState` re-derivado con el pago como evento (`paid_at` persistido, mig 065 — no derivable de llegadas): todo llegado → **Completado**; algo llegado → **Llegó parcial**; pagado sin llegadas → **Pagado** (chip `info-violet`); si no → **Creado** — vocabulario canónico en `ORDER_STATE_STYLE` (tokens, 3 temas). **B6 — pago con pregunta ÚNICA**: "Marcar pagado" abre modal in-app "¿Se mantiene el precio unitario aprobado?" → **Sí** = paga sin fricción; **No** = lista de ítems del pedido con precio congelado SOLO lectura + campo de precio real pagado (vacío = se mantuvo el aprobado) → guarda reprecios + marca pagado en una sola action encadenada; **todo corregible después** ("precios reales" re-abre la lista en modo edición; "deshacer" desmarca el pago CONSERVANDO los reprecios — la plata real se defiende con las facturas); nuevas actions `setOrderPaid` + `saveOrderReprices` (valida pertenencia al pedido); footer del globo muestra **Real: $X (±diff)** vía `orderRealTotal` (Σ qty × real ?? aprobado — fuente única que alimentará el Resumen de compra). **D3 — proveedor real**: línea "Proveedor real: …" en el footer (select de proveedores o texto libre, opcional, editable siempre, nunca bloquea; `updateOrderMeta` extendida) — si difiere de los aprobados del pedido dispara la **misma alerta "≠ aprobado"** de siempre (que ahora deriva del proveedor real, con fallback al `supplier_name` legacy). Validación: lint ✓ lint:criterio ✓ tsc ✓ build ✓. · 2026-08-06: **Compras B — Tanda B4: pestaña 5 "Resumen de compra" (B7) + rail en cascada (B8) + renombres (B9)**. **B7 (`SummaryStage`)**: acumulado 100% DERIVADO (sin tablas nuevas) por ítem a través de los pedidos PAGADOS — cada compra como subítem (Pedido NN · fecha de pago · cantidad × precio unitario real (con "aprob. $X" si difiere) = total, adicional coloreado), con **Total aprobado / Costo real / Adicional** por ítem, por categoría y **global de la solicitud** (4 cards: total aprobado de órdenes vigentes, costo real pagado, adicional en rojo/verde, ítems con compra); ítems sin compras pagadas atenuados "sin compras"; SOLO lectura con leyenda "las correcciones se hacen en el pedido (pestaña 4)". **B8 — rail en cascada (`ObrasPanelB` + VM en ComprasBClient)**: la obra seleccionada despliega su **Solicitud NN** (chip "orden en revisión" si aplica) → sus **órdenes** (fecha · total congelado) → los **pedidos aparecen al click en una orden** (no fijos; label = Pedido NN · proveedor derivado + chip de estado); **click en cualquier nodo navega la interfaz a ese contexto** (solicitud→pestaña 1; orden→pestaña 3 con el bloque abierto vía `CaseNavRequest`/`focusApprovalId`; pedido→pestaña 4), patrón niveles/tipologías de OT (hairline + indent). **B9 — renombres**: breadcrumb con "/ Solicitud 01", "Caso pausado"→"Solicitud pausada", textos de caso→solicitud en client/pricing/strategy/actions; los globos ya decían "Pedido NN" (B2). **Nombres internos que quedan con el sentido viejo (DOCUMENTADO)**: tablas `purchase_cases` (=solicitud), `purchase_orders`/`purchase_order_*` (=pedido), ruta `/compras-b/caso/<revId>`, y componentes `CasePanel`/`getCaseData`/`CaseMutateApi` — renombrarlos sería un refactor sin valor funcional; la UI es coherente. Validación: lint ✓ lint:criterio ✓ tsc ✓ build ✓. · 2026-08-06: **Compras B — Tanda B5: CIERRE de la reestructura (seed + drop 016 + guardian)**. **Mig 066 (D4 — la ÚNICA destructiva del paquete, ejecutada al final)**: drop de `purchase_execution_batches`/`_items` + sus 3 enums (muertas desde T1; verificado 0 filas y 0 referencias en local Y remoto antes del drop) — aplicada local+remoto con tracking, **paridad 001→066 verificada**. **Seed demo re-armado** (`seed_compras_b_demo.py`, idempotente, sólo caso `[DEMO Compras B]`; persistido con `db:seed:export`): 12 líneas × 3 opciones (1 USD auto) · **Orden 01** (4 líneas al más barato, hace 3 días) y **Orden 02** (3 líneas con stock/sobrecosto, ayer) aprobadas con dólar del momento · **Pedido 01 multi-proveedor** (3 proveedores, cantidades parciales, estado creado — para practicar llegadas/pago) · **Pedido 02 PAGADO con reprecio** (+6% en un ítem → alimenta el Resumen) · 3 líneas vivas fijadas (1 en sobrecosto → chip "+ motivo") + resto sin selección para armar la **Orden 03** en el smoke · 1 consulta sin leer (badge OT). **Guardian sobre el diff acumulado (Tandas A+B1–B5): 2 bloqueantes + 6 observaciones + 5 notas — TODOS corregidos en el mismo cierre salvo 1 nota aceptada**: (bloq.) devolución de orden en Gerencia ahora refleja optimista (`onPatchApproval` + form cierra al click) y los reprecios B6 se reflejan al instante (`patchOrderItem` en `CaseMutateApi`, aplicado en pagar y en editar); (obs.) `saveQuoteOption`/`deleteQuoteOption` ganaron el lock server-side de líneas en órdenes (el slot congelado no se edita ni por API), el scope de las reglas automáticas pasó de `scopeLineIds` (cliente) a **`scopeApprovalId` derivado server-side** de `purchase_approval_lines` (sin puerta lateral), `purchase_approvals` con `fetchAllRows` en ambas pages (§13), **Gerencia ganó realtime mínimo** (canal `purchase_approvals` → debounce → `router.refresh`, patrón RevisionWorkspace — las solicitudes de aprobación llegan en vivo), un pedido PAGADO no se elimina (guard server+UI: deshacer el pago primero) y el optimista de "Solicitar aprobación" lockea las líneas reales del subconjunto; (notas §7) helpers únicos `fmtApprovalNumber` + `approvedItemTotal` en ordersShared reemplazan 6+ copias inline, `fmtDateShort` duplicada eliminada, el PDF del pedido imprime el total real del reprecio (no el `real_total_ars` legacy). **Nota aceptada (declarada)**: `saveOrderReprices` hace N updates seriales (escala demo; batch cuando duela). Validación final: lint ✓ lint:criterio ✓ tsc ✓ build ✓. **REESTRUCTURA COMPLETA (Tandas A + B1–B5) — pendiente: smoke completo del usuario en los 3 temas** (ciclo entero: cargar precios → toggle-fijar → solicitar orden → aprobar/devolver en Gerencia (en vivo) → generar pedido multi-proveedor → llegadas → pagar con reprecio → Resumen de compra → rail en cascada → exports/PDFs). · 2026-08-07: **Compras B — Tanda C: correcciones POST-SMOKE de la reestructura (mig 067 local+remoto, paridad 001→067)**. **(C1) Navegación al patrón OT**: pantalla INICIAL de obras (`ObrasHomeB`, equivalente a "Proyectos" de OT — fuentes Compras A/OT/Gerencia + Archivo + buscador, nombre/cliente/badge/totales mínimos) → click abre el ESPACIO DE TRABAJO con **rail lateral patrón "Estructura"** (`SolicitudRail`: SOLICITUD nodo de primer nivel → ÓRDENES hijas → PEDIDOS sólo al click en una orden; barra de neón `animate-navglow` en el nodo activo, colapso a tira fina, "‹ Obras" vuelve); `ObrasPanelB` ELIMINADO (el listado fuentes+obras en columna no escalaba); la pestaña activa vive lifted en `ComprasBClient` (el rail resalta el contexto); **borradores del slot EN MEMORIA** (Map a nivel módulo `caso|línea|slot`: navegar/minimizar NO pierde lo tipeado; "descartar" explícito; guardar consume) y **click en el slot alterna maximizar/minimizar** el editor (conservando borrador). **(C2)**: KPI renombrado "Total material cotizado"; card de avance con **"X de Y" GRANDE** (líneas con precio seleccionado / total; barra derivada del MISMO conteo — guardian) + líneas "N con proveedor sin seleccionar" / "M sin proveedor"; ítems en órdenes con **`sent-texture`** (misma señal §5 que el "ya pedido" de OT) + cursor not-allowed sobre slots y Selección; **filtro "Ocultar ítems en órdenes"**; divisor fuerte (`border-l-2 line-2`) entre Prov. 3 y Selección; **badge del chat corregido**: número SOLO para no-leídos del otro lado (verde sin número = hilo leído; gris = sin hilo; antes contaba el total: mal). **(C3) Estrategia = acá se arma la orden**: **switch por fila + por categoría + Seleccionar/Deseleccionar todo**; estrategias automáticas, Resumen (KPIs scoped + chip "sobre N tildados") y **"Solicitar aprobación de orden"** operan sobre los tildados (server: `scopeLineIds` que INTERSECTA la elegibilidad — nunca amplía — y valida pertenencia + que todo tildado tenga proveedor; vacío = comportamiento previo); reglas automáticas con **reflejo optimista** (espejo client-side cheapest/fastest/umbral, sin pisar fijados); **cambio de proveedor INLINE** en "Prov. elegido" (popover con los slots cargados + popup fantasma al hover con marca/precio unit./total/plazo; elegir acá = FIJADO sin pregunta de motivo — el chip "+ motivo" queda sólo en carga de precios; Limpiar individual ya disponible); filtro "Ocultar ítems sin proveedores cargados"; nada ensancha las filas (switch dentro de la celda sticky). **(C4)**: encabezados de grupo con tipografía de header + fondo/borde propios y **fila de rótulos** (Ítem / Cant. aprob. / Restan / P. unitario / A pedir / Total aprob.) con el **precio unitario congelado** por ítem. **(C5) FIX bloqueante de impresión/PDF**: `openPrintWindow` usaba `window.open('','_blank','noopener')` → con `noopener` Chrome devuelve null (ventana about:blank vacía, sin documento ni diálogo); reescrito con **iframe oculto persistente** (singleton reescrito por impresión, sin carrera con el diálogo) — planilla, orden y pedido imprimen. **(C6) Pestaña 4 REHECHA como tablero de carriles** (patrón CarrilesBoard de Compras A: riel recorrido sólido `--accent` / pendiente en guiones que llegan al círculo, globo en la etapa actual, nodo ✓ CLICKEABLE para reabrir y corregir): **filas = pedidos AGRUPADOS por su orden** (bloque "Orden 01" con los suyos, nunca mezclados), etapas **Pago → Facturas → Envío → Listo** 100% DERIVADAS (`derivePedidoStage`/`orderItemResolved` en ordersShared — primer gate no cumplido = etapa actual; documentado en MASTER_PLAN §5; paleta espejo de Compras A: primera neutra · celeste `--info` · naranja `--warn` · verde `--pos` exclusivo de listo); cada globo abre un **drawer overlay** (patrón PedidoDrawer): **PAGO** = por ítem precio aprobado RO + precio real (default = aprobado; igual ⇒ null se mantuvo) + **PROVEEDOR REAL POR ÍTEM** (vacío = aprobado; distinto = señal "≠ aprobado") + "Marcar pagado" — REEMPLAZA el modal "¿se mantiene el precio?" y el proveedor real a nivel pedido (columnas D3 quedan legacy como fallback); la lógica de reprecio y su alimentación del Resumen (pestaña 5) intactas; **FACTURAS** = adjuntos múltiples (facturas/fotos) asociables a un ítem específico o al pedido entero (con ≥1 avanza; no bloquea por completitud); **ENVÍO** = días de entrega por ítem (default = plazo del proveedor aprobado, EDITABLE; el reloj corre desde el pago) + cuenta regresiva visible ("faltan Nd" / vencido en alerta `--neg`) + llegadas parciales reversibles + **resolver sin entrega** (cancelado/devuelto + nota, deshacible, sin afectar el resto); **LISTO** = registro de cierre RO; PDF del pedido y eliminación (pagado exige deshacer el pago) conservados en el carril; globitos tipo batería (verde resuelto / naranja en camino / rojo vencido / gris cancelado). **Mig 067** (ADITIVA: `real_supplier_name`/`delivery_days`/`cancelled_at`/`cancel_kind`/`cancel_note` en `purchase_order_items` + `order_item_id` en `purchase_order_invoices`) aplicada a **LOCAL Y REMOTO con tracking en el mismo cierre — paridad 001→067 verificada** (esquema + fila, ambas vías); realtime: firma del fallback ampliada con el tracking por ítem + `paid_at`. **Guardian sobre el diff: PASA — 3 observaciones + 1 nota corregidas en el cierre** (barra de avance con base única de conteo; capa derivada del pedido documentada en MP §5; reflejo optimista de las reglas automáticas; `CASE_STATUS_CHIP` a fuente única en caseShared) **+ 2 notas aceptadas y declaradas**: `saveOrderReprices` sigue con updates seriales (escala demo) y el ítem "devuelto" sigue sumando a valor pleno en `orderRealTotal`/Resumen (decisión pendiente para cuando se trabaje la pestaña 5 — EXPLÍCITAMENTE fuera de alcance en esta tanda, sólo sigue recibiendo los reprecios). **Seed demo re-armado y coherente con el tablero** (Pedido 01 creado → etapa Pago; Pedido 02 pagado sin facturas → etapa Facturas). Validación: lint ✓ lint:criterio ✓ tsc ✓ build ✓. **Pendiente: smoke del usuario en los 3 temas** (nav nueva + tablero + feedback del Resumen que quedó afuera).

> **Propósito de este documento.** Foto de referencia técnica de la aplicación
> HOY, pensada para que un chat nuevo (sin el historial de esta sesión) pueda
> entender el subsistema de compuestos, el flujo OT⇄Compras, las migraciones
> aplicadas y el próximo paso estratégico (sección 7). El changelog histórico
> vive en el git log.
>
> **Foto al 2026-06-14.** **Oficina Técnica / Cómputo está CERRADA** (rediseño
> hi-fi integrado) y la **navegación por área/rol** es la **última feature
> integrada**: el sidebar se deriva de una config única filtrable por área, con un
> **selector solo-dev "Ver como…"** para previsualizar cada área como la vería su
> usuario final y volver a la vista de administrador. El próximo foco es el
> **rediseño visual área por área** (Compras A, Catálogo, Compras B, Gerencia)
> apoyado en ese previsualizador.

---

## 0. Stack y convenciones

- **Next.js 15 App Router · React 19 · TypeScript strict (sin `any`) · Tailwind con capa de tokens de identidad por rol** (white-label; 3 temas oscuro/grey/claro). Los componentes consumen utilidades semánticas (`bg-surface`, `text-fg`, `text-accent`, `border-line`…), **nunca colores crudos** de la paleta Tailwind. Documento canónico de UI: `docs/DESIGN_SYSTEM.md` (lectura obligatoria al tocar UI). La capa de tokens entró con el rediseño hi-fi de OT/Cómputo; los call-sites aún no re-skineados conservan la paleta default como compatibilidad transitoria.
- **Supabase**: Postgres + RLS uniforme con `is_org_member(organization_id)`. Acceso desde la app vía `@supabase/ssr` (cliente PostgREST sobre HTTP, pool de requests chico → la saturación que se vio en perf históricas era de pool HTTP, no de conexiones PG crudas).
- **Mutaciones**: Server Actions + `revalidatePath` (nivel ruta). **Sin `router.refresh` global en Compras A** (eliminado en 2.J/mig 046 — reflejo local vía estado + `PriceMutationContext`). RPC PL/pgSQL para operaciones atómicas y cálculo de precios.
- **Optimistic UI obligatorio** en TODA mutación de usuario (regla dura §2.1 de `CLAUDE.md`). Patrón: estado local espejo de props, resync vía `useEffect([prop])`. **Única fuente de verdad = la DB; el optimistic refleja exactamente lo que hizo el server, no inventa.**
- **Migraciones**: `scripts/db/apply_migration.py` (psycopg2 + `DATABASE_URL` de `.env.local`).
- **E2E**: Playwright en build-mode (`npm run test:e2e` levanta `build && start`). Pre-hook `scripts/check-no-dev-server.cjs` aborta si :3000 está ocupado. NUNCA correr `npm run build` con `npm run dev` activo (corrompe `.next`). `globalTeardown` barre los datos de test al cerrar la suite (§17 de `CLAUDE.md`).
- **Entorno local-first**: dev y E2E corren contra **Supabase local (Docker)** — no contra el hosted. El hosted recibe sólo **pruebas puntuales de latencia/feel** cuando se decide. "Correr E2E en local" implica **reconstruir el local antes de testear** (`npm run db:reset`, que reaplica las 49 migraciones + seed del piloto). Switch de perfil con `npm run env:local` / `env:hosted` (`.env.local`/`.env.test.local`; el perfil hosted se preserva en `.env.hosted.local`). El **login admin local** lo garantiza `npm run db:bootstrap-admin` (Auth Admin API de gotrue; corre solo al final de `db:reset`), así no depende del hash del seed. Detalle en `docs/LOCAL_SUPABASE.md` y §5.1bis.
- **MASTER_PLAN normativo**: `docs/MASTER_PLAN.md` es el documento de criterio del producto. **Lectura obligatoria antes de tocar código** (`CLAUDE.md` Regla 1): si la app ya resuelve un patrón se reutiliza; las excepciones se declaran explícitas. No improvisar criterio fuera de él.
- **Helpers compartidos (fuente única)**: `lib/money.ts` (`netPriceArs`/`perBasePriceArs` — cálculo monetario ARS), `lib/textSearch.ts` (`matchesQuery`/`normalizeForSearch`/`normalizeIdentity` — búsqueda y normalización de identidad), `lib/priceMaturity.ts` (catálogo canónico de etiquetas/tonos de estado + `compositeState`), `lib/ui-classes.ts` (`IN`/`SEL`/`BTN` — constantes visuales, T6), `lib/auth/getActionCtx.ts` (auth único de server actions + `ActionResult<T>`, T4), `lib/nav/` (fuente única de navegación por área/rol). Antes cada vista/action tenía sus propias tablas/normalizadores/helpers locales.
- **Decisión de dinero vigente (A12, §7)**: el **neto en USD redondea a centavos** vía `netPriceArs` de `lib/money` — fuente única. La comparación de slots de Compras B dejó de hacer la conversión USD inline y consume el helper canónico (mismos números, redondeo consistente). **No se cambió ninguna fórmula de precio.** (2026-06-28: re-deduplicadas dos copias inline que habían reaparecido —`compras-b/actions.ts:494` → `netPriceArs`, y el `comparableArs` local de OT → `lib/priceCompare`— sin alterar ningún valor calculado. Las diferencias de centavo entre paths con mismo rate/fórmula se aceptan como deuda, no se persiguen.)
- **Dólar vivo para precios USD (2026-07-05, mig 058)**: fuente única de conversión USD→ARS = **tasa oficial vigente** (`org_usd_rate`, cache DB de dolarapi/argentinadatos ~1h; `lib/usdRateLive.getLiveUsdRate` la refresca y su trigger re-deriva el ARS cacheado de `budget_items`/recetas/`is_min_price` en revisiones editables). `comparableArs`/`bestComparableArs` aceptan la tasa viva por parámetro (fallback: snapshot por fila). Congelamiento SÓLO al enviar al cliente (`budget_revisions.usd_rate_at_send`). Madurez USD 2 estados en `agedMaturity`/`calcStatus`/`_compute_recipe_impl` (currency-aware). Ventana conocida (pre-existente): `final_quote_price` se calcula al APROBAR pero los ítems siguen vivos hasta ENVIAR — si el dólar (o cualquier precio) se mueve entre ambos pasos, el número aprobado y los ítems congelados pueden diferir.
- **Criterio auto-verificable (2026-06-28)**: contrato corto `docs/CRITERIO.md` (qué se verifica + dónde vive la regla; apunta a las fuentes, no las redefine). Enforcement mecánico aislado del lint general: `npm run lint:criterio` (config `eslint.criterio.config.mjs` + regla `no-raw-color-classes` + `no-alert`) con baseline `eslint-suppressions.json` que congela los desvíos preexistentes (área-agnóstico) → **sólo falla código nuevo**. Corre en la validación por tanda junto a `lint`/`tsc`/`build`. Gate de cierre + bucle de aprendizaje (criterios aprobados → `docs/lessons_claude_code.md`) descritos en `CLAUDE.md` §5/§8. Regla universal: al trabajar/re-skinear **cualquier** área se migran sus colores crudos a token y se podan del baseline (`docs/CRITERIO.md` §4). **2026-06-28: OT, Compras A y Catálogo limpiados** — los 22 desvíos de color crudo migrados a tokens (`text-info`/`bg-info-soft` para el azul-compuesto, `text-info-violet` para variante/snapshot, `border-info`/`hover:brightness-110` en botones), sin cambiar comportamiento ni layout; sus entradas salieron del baseline → enforced de verdad. **Deuda preexistente restante** (grandfathered, se limpia al re-skinear cada área): Compras B/Gerencia 90 + `lib/constants.ts` 17 (mapas estado→clase de revisión/presupuesto) = 107.

---

## 1. Estado vigente

La aplicación está **consolidada en un único `main`** (= `origin/main`, sin ramas de
feature): tras el cierre de Oficina Técnica y la integración de la **navegación por
área/rol**, se trabaja **trunk-based directo sobre `main`** (CLAUDE.md §18 — un solo
desarrollador, app no productiva; sin ramas ni PRs). El rediseño hi-fi de OT/Cómputo
y la navegación por área/rol son las dos features integradas más recientes. Dos
bloques de UI cerrados:

### ✅ Oficina Técnica / Cómputo — cerrada

El **rediseño hi-fi de Oficina Técnica → Cómputo** (pantalla de revisión:
`app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/`) está
integrado. Cubre los dos specs de `docs/superpowers/specs/` (rediseño `2026-06-07` +
refinamiento `2026-06-08`): app shell (rail de íconos + topbar full-width + modo
Foco), columna **Estructura** única (niveles + tipologías con guía hairline y glow de
acento), tabla de cómputo "efecto sándwich", **omnibar** de carga rápida, **gadget de
insight** (donut Cobertura + gauge M.O./Material + barras Peso por rubro), panel
**Solicitud de precio** (`PriceRequestPanel`) + rail + etiqueta de estado de precio,
token **Manual OT = violeta**, conteos por identidad y la regla de 3 estados del
compuesto en el panel Análisis. **Invariante respetado:** el motor nivel×tipología y
los montos base persistidos NO se tocaron — todo es agregación/visualización y skin
tokenizado (sin colores crudos, 3 temas).

> **Diferido a Gerencia — `RevisionFlowControls`.** El rediseño **desmontó el bloque
> "Flujo de revisión"** (`RevisionFlowControls.tsx`): en el panel Resumen sólo
> quedaron **Cancelar** y el CTA **"Enviar a Gerencia"** (barra hi-fi del footer,
> reusa `sendRevisionToManagement`). El resto de transiciones post-envío (aprobar /
> marcar enviada / aceptar / recotizar / reemplazo) quedó **sin punto de montaje en
> UI**, **diferido al módulo Gerencia** (tren de estados). El componente sigue en el
> repo (con `SENDABLE_REVISION_STATUSES` como espejo cosmético; el server valida
> siempre). **En los tests E2E esas transiciones se conducen a nivel de datos**
> (service-role, helper `snapshotRevisionCompositions` en `tests/e2e/helpers/db.ts`,
> que replica fielmente `flowActions.takeRecipeSnapshots` para no debilitar las
> aserciones de snapshot). Cuando Gerencia tenga su pantalla, esas transiciones se
> reconducen por UI real.

### ✅ Navegación por área/rol + previsualizador solo-dev

El sidebar dejó de tener las áreas hardcodeadas: ahora se **deriva de una fuente
única tipada** (`lib/nav/`). Andamiaje **listo-para-permisos** sin implementar
permisos todavía (no toca auth ni RLS; no es control de acceso). Tres piezas:

- **Config única** (`lib/nav/config.ts` + `types.ts` + `match.ts`): universo de áreas
  — Panel General, Oficina Técnica, Compras A, Compras B, Gerencia, Catálogo, y
  **Pañol / Técnicos de Obra como "Pronto"** (deshabilitadas) — cada una con su id,
  label, ícono (lucide), flag de habilitada y un array de items (`label`, `href`,
  ícono). Los `href` apuntan **sólo a rutas que ya existen** en `app/`; un área sin
  navegación interna propia queda con una sola entrada "Inicio" a su landing.
  Extensible: agregar items por área no toca componentes. `match.ts` resuelve
  ítem/área activa por prefijo más largo.
- **Sidebar derivado** (`components/layout/Sidebar.tsx`): vista **admin** (todas las
  áreas; la activa despliega sus sub-items en cascada) y vista de **área** (sólo los
  items de esa área, en plano; su "Inicio" ocupa el lugar del Panel General).
- **Selector "Ver como…"** en la topbar (`NavViewSwitcher` + `NavViewContext`):
  **SÓLO-DEV** (gateado por `NODE_ENV !== 'production'`, **no llega a producción**),
  persistido en localStorage. Cambia qué muestra el sidebar y a qué landing salta,
  nada más: como admin se elige "ver como Oficina Técnica", se ve sólo el mundo de
  OT, y se vuelve a admin. La futura capa de permisos (login + permisos por área, hoy
  inexistente) reemplazará este andamiaje.

**Validación:** `npm run lint` ✓ · `tsc --noEmit` ✓. La feature de nav se validó con
lint + tsc; la **suite E2E no se re-corrió** contra el sidebar nuevo. La vista admin
conserva los enlaces de área existentes (mismas rutas), así que la navegación de los
specs se espera intacta — confirmar en la próxima corrida completa.

### ✅ Compras A · Carga de precios — rediseñada (2026-06-16)

Primera área del **rediseño visual área por área** cerrada (specs/plan en
`docs/superpowers/`). Pantalla `app/dashboard/compras-a/` llevada al idioma visual de
OT, **sin tocar la lógica de precios/estados/Optimistic**. Lo integrado:

- **Shell**: árbol **cascada única** categoría→familia (criterio OT: guioncito
  navglow + cobertura barra fina) · topbar tokenizado (se eliminaron `bg-blue-600`/
  `indigo-*`; buscador con contraste OT) · **gadget derecho "Ayuda rápida"** (~312px,
  colapsable) · **modo foco** que colapsa árbol+gadget pero deja reabrirlos.
- **Tabla compacta** (`table-fixed`, anchos controlados) + caret de fila + fila
  clickeable que abre el detalle. CTA "Nuevo ítem" = `<Button variant="primary">`.
- **Detalle del ítem**: resumen + **dispersión de ofertas** (`PriceDispersion`) +
  **globos por proveedor** (reshape de `PriceListView`, contraste OT, sin barras
  proporcionales, pack en `text-info-violet`) + footer "Agregar proveedor". **Resalte
  del mejor = verde sage** (tokens `--win-soft`/`--win-border`, 3 temas) + ★.
- **Gadget**: **Dólar oficial venta** (número grande + sparkline de tendencia + %30d;
  fuente: `dolarapi` para el valor + `argentinadatos` para la serie — **ya NO BCRA**)
  · **Historial de precio (menor) semanal** del ítem abierto (`PriceHistoryChart`:
  tooltip por portal, fechas AR, selector semana/mes/año + ventana 12m) · **alta
  rápida de proveedor**.
- **Anti-error de carga** (`lib/priceGuards.ts`): modal in-app si el precio tipeado es
  groseramente atípico vs el mejor actual (**≥35% menor** o **≥2,5× mayor**, tuneable).
- **Funciones nuevas de datos** (Tanda 5): dólar BCRA→**oficial venta** con fallback ·
  **historial semanal** (tabla aditiva `item_price_min_weekly`, **mig 050**; semana en
  curso viva computada en cliente + semanas pasadas congeladas; helpers
  `lib/priceCompare.ts` / `lib/priceHistory.ts` defensivos).
- **Registro normativo**: patrones unificados en `DESIGN_SYSTEM.md` (§6 chevron de
  colapso, §7 patrones de área heredables, §8 tooltips por portal) + nota en
  `MASTER_PLAN.md §5`. La **iconografía de colapso de OT** se unificó al chevron de
  Compras (`StructureColumn`/`InsightGadget`).

### ✅ Compras A · Navegación + interacción + tipografía + paridad (2026-06-16)

Cierra los diferidos de la tanda de nav del rediseño anterior:

- **Navegación del área (rail minimal):** el sidebar pasó al patrón **rail global
  icon-only** ("IEC" arriba + un ícono por área) **+ columna de nav del área
  expandida** (`components/layout/Sidebar.tsx`, derivado de `lib/nav`). Compras A
  tiene pestañas **Inicio / Precios / Catálogo / Solicitudes (deshabilitada)**.
  `NavItem` soporta `disabled`. Patrón normado en `DESIGN_SYSTEM §7` (heredable a
  Compras B, Gerencia y futuras áreas).
- **Rutas movidas:** la pantalla de carga/visualización de precios vive ahora en
  **`/dashboard/compras-a/precios`** (mismo `PurchasesClient`, sólo cambió la ruta);
  **`/dashboard/compras-a` = Inicio placeholder** del área. El `revalidatePath` de
  las actions de Compras A y de OT, y el tile del Panel General, apuntan a `/precios`.
- **Catálogo = pestaña de Compras A:** se quitó `catalogo` como área del rail
  (`NAV_AREAS`); la **ruta `/dashboard/catalogo` se conserva** (se accede como
  pestaña).
- **Tabla de ítems 100% click-to-open:** se eliminó la **columna de acciones puente**;
  filas simples **y compuestas** abren su detalle/cascada al clickear la fila (caret
  + a11y por teclado, helper único `rowToggleProps`). El alta del primer precio sigue
  por el footer "Agregar proveedor" del detalle. Patrón en `DESIGN_SYSTEM §7`. **Los
  dos diferidos ("columna puente" + "click-to-open de compuestos") quedan RESUELTOS.**
- **Detalle del ítem:** columnas **alineadas entre globos** de proveedor (`table-fixed`
  + `colgroup` compartido en `PriceListView`) — sólo fix visual.
- **Tipografía Inter-SF sin mono (app-wide):** familia única Inter con features SF
  (cv05/cv08/ss03) a nivel `body` global; **no hay fuente monoespaciada** — números,
  montos, unidades y `×N` van en Inter con `tabular-nums`. JetBrains Mono eliminada
  (`layout.tsx`/`tailwind.config.ts`/`--font-mono`). Normado en `DESIGN_SYSTEM §4` +
  `MASTER_PLAN §9`.
- **Mig 050 aplicada también al REMOTO** (`item_price_min_weekly`, sólo estructura,
  sin seed) con **gate de confirmación de conexión**; entorno devuelto a `env:local`.
  **Paridad de esquema local↔remoto normada** (`CLAUDE.md §11.1` / `MASTER_PLAN §9`).
- **Backlog diferido (NO ejecutado):** reset de datos de demo/prueba (quitar ítems de
  testeo que no son del Excel original + seed demo del historial, dejando sólo datos
  reales). Se conservan los datos demo para una presentación (ver el plan
  `docs/superpowers/plans/2026-06-15-…`).

**Validación:** lint ✓ · tsc ✓ · build ✓. **E2E no corrida** (estos cambios tocan
selectores de nav/tabla — se reconcilian en la próxima pasada completa).

### 🟡 Compras A · Solicitudes — tablero de carriles (sub-tandas 1–4: Activas + Historial + hilo Compras+OT) (2026-06-17)

Lado-Compras del flujo de solicitudes de precio (el lado-OT ya existía en
`RevisionRequestsTab`). Pantalla `app/dashboard/compras-a/solicitudes/`
(`page.tsx` server + `SolicitudesClient` + `ObrasPanel`/`CarrilesBoard`/`PedidoDrawer`),
pestaña habilitada en `lib/nav/config.ts`.

- **Capa derivada sobre la máquina canónica** (NO se toca `open/in_progress/resolved/cancelled`):
  helpers PUROS en `lib/priceRequests` — `deriveCarrilStage` (4 etapas
  solicitud→proceso→prov→listo; cancelado **detenido en su etapa real** vía
  `deriveCancelledStageAt`) y `deriveObraEstado` (activa/historial, para la sub-tanda 2).
- **Precio VIVO** del ítem resuelto leído del `supplier_price` que lo cerró
  (`comparableArs`), sin almacén paralelo (MASTER_PLAN §2/§8).
- **Optimistic UI** en toda mutación (marcar pedido, abrir pedido, urgencia, cargar
  precio, cancelar) con revert + aviso inline; **sin `router.refresh` global**.
- **Costura «Cargar precio»** reusa `PriceAddForm` (+ trigger 029) por ítem; `onSaved`
  refleja los `resolvedItemIds` exactos y el carril avanza solo.
- **Señal de novedad** (recién llegado, derivada de `compras_opened_at`) **≠ urgencia**
  (banda `animate-breathe`): dos señales visuales distintas.
- `REQUEST_STATUS_STYLE` **tokenizado** (sale el `indigo/amber/emerald/gray` crudo →
  tonos por token; propaga a OT que consume la constante).
- **mig 051** (`asked_*` + `is_urgent` + `compras_opened_at`) aplicada **local + remoto**
  con esquema + tracking y gate de conexión; entorno devuelto a `env:local`.
- **Activas / Historial DERIVADO (sub-tanda 2):** segmento del panel con ambos habilitados;
  Historial = obras con todas sus solicitudes resueltas/canceladas (`deriveObraEstado`), con
  **carga perezosa** (lista = sólo cabeceras; el detalle se trae al abrir vía la action
  `fetchObraHistorialDetail`). **Reactivación automática** = pura derivación en el server (al
  llegar un pedido `open` la obra reaparece en Activas en el próximo resync). Sin migración.
  Builders de VM compartidos en `buildVM.ts` (DRY page ↔ action).
- **Hilo de consulta por ítem · lado Compras (sub-tanda 3, mig 052):** tabla nueva
  `price_request_item_messages` (RLS `is_org_member`; select/insert; sin push). Caso de uso:
  el proveedor le hace a Compras una pregunta técnica → Compras la pega en el globito del
  ítem y le queda registrada para OT. Componente `ConsultaThread` en el drawer (Compras
  escribe/lee; contador en «Consultar»; envío **optimista** con revert). `postRequestItemMessage`
  (author_role `compras`). Mensajes traídos por `page.tsx` y por `fetchObraHistorialDetail`.
  mig 052 aplicada **local + remoto** con esquema + tracking (gate).
- **Hilo de consulta · lado OT (sub-tanda 4, sin migración — reusa 052):** brainstorm
  cerrado con OK (Enfoque A). OT lee/responde el hilo **inline en cada ítem** de la pestaña
  «Solicitudes» (`RevisionRequestsTab`, dentro de `PriceRequestPanel`), reusando el
  **`ConsultaThread` compartido** (movido a `components/ui/`). Acción `postRevisionItemMessage`
  (author_role `ot`). **Señal "necesita OT" DERIVADA, sin migración** (último mensaje del hilo
  = de Compras): contador/realce en el ítem, en el globo del pedido y en la pestaña
  «Solicitudes» (in-app, no push). Único cruce a OT, declarado; no-regresión verificada
  (lint/tsc/build). Datos: el server de la revisión suma el fetch de
  `price_request_item_messages` y lo pasa por props.

**Pendiente:** **smoke visual en los 3 temas** (lo corre el usuario en su dev server; el
boceto Claude Design no está en el repo) — pantalla de Solicitudes (Compras) **y** la pestaña
Solicitudes de OT con el hilo. **Validación (sub-tandas 1–4):** lint ✓ · tsc ✓ · build ✓.

### 🟡 Pulido nº1 · Solicitudes Carriles + nav de dos estados (en curso, 2026-06-20)

Pulido del área Compras A · Solicitudes (recupera riqueza visual del boceto Claude Design) +
features acotadas. Plan en `docs/bocetos/HANDOFF_pulido_solicitudes_carriles.md` (referencia
visual en `docs/bocetos/compras-solicitudes-carriles/`). Se ejecuta por sub-tandas (A→F),
commit por sub-trabajo.

- **Sub-tanda A — Navegación de DOS ESTADOS + "Ver como" flotante + Precios topbar:**
  - **Nav del área de dos estados** (`Sidebar.tsx`, deriva de `lib/nav`): se reemplazó el
    rail-global-icon-only + columna de área (tres columnas) por **una sola columna de la nav
    del área** que **expande en la landing** (IEC grande + pestañas con ícono+nombre) y
    **colapsa a rail de íconos dentro de una pantalla** (IEC chico + íconos con tooltip;
    **dos columnas, no tres**). El logo IEC vuelve al **Panel General** (hub entre áreas).
    Normado en `DESIGN_SYSTEM §7`.
  - **"Ver como" (dev) FLOTANTE:** salió de la barra superior a un **chip flotante**
    abajo-izquierda (`NavViewSwitcher` montado en `AppShell`); el `Header` queda sólo con
    tema + cerrar sesión (sin renglón de andamiaje).
  - **Precios topbar:** se quitó el toggle **"Solicitudes" VIEJO** (globos, `RequestsSection`)
    —su función vive ahora en la pestaña Solicitudes (carriles)— y se agregó **"Catálogo"**,
    que abre el ABM (`CatalogClient`) como **gadget modal con blur** (reusa `CenteredOverlay`),
    con datos **perezosos** (`fetchCatalogData`, action nueva; no se sobre-piden en cada
    render). Topbar resultante: **Compuestos / Catálogo / Proveedores / Foco**. Como efecto,
    `precios/page.tsx` dejó de traer requests/request_items/proyectos/revisiones y de armar los
    árboles de cascada del viejo sistema (se eliminó el **loop de RPC `compute_composite_cascade`**
    del render — LEY DE PERFORMANCE). `RequestsSection.tsx` queda **huérfano** (sin importadores;
    no se borró, a decisión del usuario).
  - **Validación A:** lint ✓ · tsc ✓ · build ✓. Sin migración.
- **Sub-tanda B — Panel de obras (card rica):** `ObrasPanel.tsx` recupera la riqueza del
  boceto: card con título + badge de estado canónico + chip de área + quién pidió + fecha +
  **barritas de 3 estados** (una por pedido: no-visto = celeste `bg-info` + `animate-pulse`;
  en-curso = celeste sólido; listo = `bg-pos`) + "N pedidos · M/T con precio · X/Y listos" +
  aviso de urgencia con fecha. **Filtros = CHIPS** (área multi-toggle + "Con urgencia"),
  reemplaza el dropdown. **Urgencia = resplandor `animate-breathe-urgent`** (naranja-rojizo,
  nueva animación en `tailwind.config`) ≠ novedad (punto/barrita celeste). Helper PURO
  `carrilSummary.ts` (`bucketCarril`/`carrilCardState`/`obraSummary`/`urgentSummary`), fuente
  única consumida también por `CarrilesBoard` (se quitó el `bucketCarril` duplicado).
  Normado en `DESIGN_SYSTEM §5/§7`. **Validación B:** lint ✓ · tsc ✓ · build ✓. Sin migración.
- **Sub-tanda C — Tablero de obra (swimlanes del boceto) + drawer rico:** `CarrilesBoard.tsx`
  reescrito al patrón **swimlane**: globo de obra (título + **cliente** + área + quién pidió +
  fecha) + gadget **"Cotización de la obra"** (avance bicolor verde/naranja + %) + **"Cerrar y
  archivar"** (sacó "Pedir actualización"). Cada carril = etiqueta (**Ticket NNN** · Rev · área ·
  técnico · fecha/hora · urgencia) + 4 celdas de etapa con **riel** (recorrido `bg-accent` sólido /
  pendiente en **guiones** que llegan al círculo) y, en la etapa actual, tarjeta con **globitos**
  (un punto por ítem). **Paleta de etapas:** solicitud gris · proceso **celeste** (token `--info`,
  reusado) · prov **naranja** · listo **verde** (verde exclusivo de "listo"). Cancelado se dibuja
  detenido en su etapa real + atenuado, con "Cancelado · fecha · motivo".
  - **Cerrar y archivar:** `archiveObra` (action nueva) cancela los pedidos sin terminar (con
    motivo opcional vía `ReasonPromptModal`) → la obra cae a Historial (deriveObraEstado) y la
    cancelación se ve en OT. Confirmación in-app (no `confirm` nativo).
  - **Drawer:** pill de etapa coloreado por etapa; **fecha y hora del pedido** en cada fila
    (junto a "Pedido a X", para reclamar al proveedor); "Pedido" en **naranja**; footer con
    barra de avance + **Cancelar pedido** (pide motivo, `ReasonPromptModal`). El "Cancelado acá"
    pasó a "Cancelado · fecha · motivo". Se **quitaron del lado Compras los controles de
    urgencia** (Marcar urgente / Necesaria para) — la urgencia la fija OT; Compras la ve
    sólo-lectura. `setRequestUrgent` queda reservada para OT.
  - `cancelPriceRequest(requestId, reason?)` sella `resolved_at` + guarda el motivo en
    `change_reason` de los ítems (sin columna nueva — §6). VM: `cancelledAt`/`cancelReason` en
    `CarrilVM`; `change_reason` sumado a `ITEM_SELECT`. Helpers `ReasonPromptModal` +
    `carrilSummary.obraSummary` (extendido con esperando/porPedir/pct). Normado en
    `DESIGN_SYSTEM §5/§7`. **Validación C:** lint ✓ · tsc ✓ · build ✓. Sin migración.
- **Sub-tanda D — Cancelar desde OT = SEÑAL (no cancelación directa):** OT ya no cancela el
  pedido directo; emite una **solicitud de cancelación a Compras** que Compras ve y decide
  (puede que ya haya cargado precios y quiera cerrar igual). **Sin migración:** la intención
  viaja como **mensaje-marcador** del hilo de consulta (mig 052, autoría `ot`, marcador
  `CANCEL_REQUEST_MARKER` anclado al primer ítem) — helpers puros en `lib/priceRequests`
  (`formatCancelRequestMessage`/`isCancelRequestMessage`/`cancelRequestReason`). El marcador
  **NO se muestra** en el hilo (se filtra del display en ambos lados); sólo dispara la señal.
  - **OT** (`RevisionRequestsTab` + `PriceRequestPanel`): el botón "Cancelar solicitud" pasó a
    **"Solicitar cancelación a Compras"** (acción `requestRevisionCancellation`, optimista con
    set local → "Cancelación solicitada"). El cancelar **ítem** suelto de OT sigue directo.
  - **Compras** (`buildVM`→`CarrilVM.cancelRequested/cancelRequestReason`): **flag "OT pidió
    cancelar"** en el carril + **banner** en el drawer; Compras resuelve con su "Cancelar
    pedido" existente (que frena en la etapa real). `cancelRevisionRequest` (OT) queda huérfana.
  - **Validación D:** lint ✓ · tsc ✓ · build ✓. Sin migración.
- **Sub-tanda E — Nota de OT (ámbar) + dato cambiado por OT (Opción C, generalizada):** en el
  drawer de Compras, cada ítem lleva un **ícono de nota** (`StickyNote`): **ámbar** + **tooltip
  por portal** (`HoverTooltip` nuevo, por encima de todo) si hay `ot_note`; gris si no. Cuando
  OT modificó un dato de un ítem que **ya era oficial** (marca/unidad/designación — **cualquier
  slot**), se muestra **`anterior → nuevo`** por slot (borde-izquierdo **frío** `border-l-info`,
  NO violeta) + **leyenda** (checkpoint 7b = Opción C, generalizada). El "anterior" se deriva del
  oficial del que deriva el ítem (`derived_from_catalog_item_id`/`derived_from_supplier_price_id`),
  **sin columna nueva** — `computeSlotChanges`/`buildOfficialLookups` en `buildVM.ts`
  (comparación por `normalizeIdentity`). `page.tsx` + `fetchObraHistorialDetail` traen marca del
  `supplier_price` y designación/unidad del `catalog_item` origen. A Compras **NO** se le muestra
  el estado técnico interno (se quitó el label de status del ítem en el drawer; punto 7c). El
  ítem modificado llega **sin precio** (open) — comportamiento ya vigente. `ItemVM.slotChanges`
  nuevo. Normado en `DESIGN_SYSTEM §7/§8`. **Validación E:** lint ✓ · tsc ✓ · build ✓. Sin migración.
- **Sub-tanda F — Precio BORRADOR (feature nueva, opción A, mig 053):** Compras puede cargar un
  **precio borrador** (informal, ej. Mercado Libre) **por ítem** cuando no consigue oficial a
  tiempo. **Aislado a conciencia:** vive en `price_request_items` (mig 053: `draft_price` +
  `draft_currency` CHECK ARS/USD + `draft_at` + `draft_note`); **NO** escribe `supplier_prices`,
  **NO** crea oficial, **NO** cuenta en cobertura del catálogo; **muere en su cotización** (otras
  cotizaciones lo ven sin precio y vuelven a pedirlo). Form **simplificado** (moneda + precio +
  origen opcional), variante acotada — `PriceAddForm` NO se tocó. Drawer: botón "Borrador" + chip
  **BORRADOR** (warn, distinto del oficial) con fecha/hora + quitar; optimista
  (`saveDraftPrice`/`clearDraftPrice`). **Se refleja en OT** con un chip **Borrador** en el ítem
  de la pestaña Solicitudes (`OtRequestItemRow` + select + `RevisionRequestsTab`). Cliente Supabase
  **sin tipos generados** → no hizo falta regenerar types.
  - **mig 053 aplicada LOCAL + REMOTO en el mismo cierre** (gate de conexión confirmado, host
    `db.abyujctnolewixwcpvik.supabase.co`): remoto con **esquema + tracking**
    (`schema_migrations` `053`/`price_request_item_draft_price`), remoto **001→053 continuo**;
    local con esquema (el tracking local lo rehace `db:reset`, igual que 051/052). Entorno queda
    en **local**.
  - **Validación F:** lint ✓ · tsc ✓ · build ✓.
- **Ajustes finos (2026-06-20):** (1) **filtro "Compuestos" de Precios** — las tablas por
  familia ahora comparten `table-fixed` + `colgroup` idéntico (mismo criterio que `SearchSection`
  y la tabla de carga de precios), así las columnas (Designación / Categoría·Familia / Un. /
  Estado / Composición / Precio) caen **alineadas verticalmente entre todas las tarjetas**, como
  planilla (`CompositeRows.tsx` → `CompositesFilterSection`). (2) Aviso de **precio borrador**
  recortado: se quitó la frase "empujá a cargar el oficial cuando lo consigas"; se conserva que
  es informal/no oficial, que no cuenta para el catálogo y que vive sólo en ese pedido
  (`PedidoDrawer.tsx` → `DraftPriceForm`). **Validación:** lint ✓ · tsc ✓ · build ✓. Sin migración.
- **Lista de pedidos fusionada — diseño definitivo + verificación de ítem vivo (2026-06-21):**
  Parte 0 (los 2 arreglos directos de Precios) ya estaba **aplicada** en `624d74d` (alineación de
  columnas del filtro Compuestos vía `table-fixed`+`colgroup` en `CompositeRows.tsx`; recorte del
  aviso de borrador en `PedidoDrawer.tsx`) → se verificó en código y no requirió nuevo cambio.
  **Maqueta `docs/bocetos/lista-pedidos-fusionada.html` reconstruida sobre la BASE VISUAL de
  Claude Design** (boceto `compras-solicitudes-carriles`): mismos tokens (3 temas dark/grey/light),
  check **"pedir a proveedor"** (patrón `.ask`), **"consultar" como ícono bajo el ítem** (canal
  genérico Compras↔OT, separado de la variante), y **footer con camión** (barra de avance "pedí
  x/total · con precio x/total" + "faltan N por pedir" + Cargar precio). 8 columnas (checkbox ·
  Ítem+cat·fam·**consultar** · Unidad · Marca · **Estado** (sólo chip; referencia de precio en
  tooltip) · Obs · │ **Gestión** (lleva los números CONSEGUIDOS: "$… oficial"/"$… borrador"/"Pedido
  a X·fecha"/"por cargar") · **Acciones** (pedido · carga · borrador, ancladas a la izquierda));
  badge de madurez canónico de **5
  estados** (Actualizado verde / Proyectado ámbar / Manual OT violeta / **Desactualizado rojo**
  (nº viejo + señal de riesgo) / Sin precio gris — "Sugerido" omitido, no implementado en
  V1); **indicador de modificación por OT** = chip de **borde punteado** + tooltip
  "marca original: X → modificada a: Y" (igual en marca y unidad; la **designación** no se modifica
  inline); marca **fijada** = candado (sin texto "fijada por OT"); acción de carga **dependiente del
  estado** ("Cargar oficial" vs **"Actualizar precio"**, NO desplegado por defecto, con form
  precargado + aviso de sobrescritura). **Consultar y variante SEPARADOS** (cambio de este pulido):
  "Consultar" es canal genérico bajo el ítem; **"proponer otra marca (variante)" se movió DENTRO del
  form "Cargar oficial"** (marca bloqueada + check `allowVariant`). §9: un Proyectado/Actualizado al
  que OT le cambia marca/unidad pasa a **Manual OT** (el ejemplo Proyectado llega con su marca
  original, sin candado/mod). **Informe Parte 6** entregado aparte en
  `docs/bocetos/INFORME_modelo_item_vivo.md`. Hallazgo clave (oficial-first) **RESUELTO en mig
  054** (ver abajo): la resolución pasó a **competencia por madurez** (Actualizado + Proyectado
  compiten por menor; Desactualizado/Manual OT/Sugerido/Borrador/Sin precio no). Sólo docs/maqueta:
  sin migración, sin tocar lógica de app, sin build.
- **Lista de pedidos fusionada — pulido del artefacto (2026-06-22):** seis ajustes finos sobre
  `docs/bocetos/lista-pedidos-fusionada.html` (sigue siendo SÓLO maqueta, sin tocar app): (1) grilla
  realineada como tabla con drawer más ancho (`min(1500px,95vw)`) y **Unidad ensanchada** (110px,
  chip `caja x100` en una línea, ya no pisa la marca); (2) **divisoria vertical también entre Gestión
  y Acciones** → Gestión queda encerrada entre dos líneas; (3) **Acciones con slots de ancho fijo**
  (`148/144/76/30`) → los botones no cambian de tamaño ni posición entre estados (el check
  Pedir/Pedido ocupa el mismo slot, Cargar/Actualizar mismo ancho, eliminar siempre en su lugar);
  (4) **íconos candado y nota rounded "finos"** (Lucide, fuera de `icon()` para conservar trazo
  redondeado) + nota encendida en ámbar con **glow** más marcado; (5) **consulta = chat registrado
  por ítem** (hilo ida/vuelta Compras↔OT guardado, contador `✉ N`, burbujas tipo mensajería); (6)
  **adjuntar imagen/PDF** en la consulta (botón clip, chip de adjunto dentro del mensaje, adjunto
  staged sobre el input). Verificado con render Playwright en los 3 temas (sin errores de consola).
  Sin migración, sin lógica de app, sin build.
- **Lista de pedidos fusionada — IMPLEMENTADA en la app (2026-06-22):** la maqueta se llevó a la
  pantalla real, **reemplazando `PedidoDrawer`** (lista `ItemRow`) dentro de `SolicitudesClient` (el
  board de carriles se conserva; **§11 desactivado en local** por pedido del usuario → se cablearon
  las acciones monetarias sin gate). **Datos:** `ItemVM` extendido con **madurez** (`agedMaturity`
  sobre el precio que el ítem referencia —resuelto o el oficial del que deriva—; `'sin_precio'` si no
  hay), **precio de referencia** (`comparableArs`, tooltip) y **precio referenciado completo**
  (`Price`, para Actualizar); `family_code_snapshot` + `source`/`price_date` sumados a los selects
  (`buildVM`/`page`/`fetchObraHistorialDetail`). **Layout** (`PedidoDrawer.tsx` reescrito en tokens
  semánticos, drawer `w-[95vw] max-w-[1500px]`): 7 columnas (Ítem+cat·familia+consultar · Unidad ·
  Marca con candado · Estado=chip de madurez `Badge`+referencia en tooltip · Obs ámbar con glow ·
  **Gestión encerrada entre dos divisorias** · Acciones con **slots de ancho fijo**), chips de
  modificación de OT (marca/unidad) con tooltip "original→modificada", footer con barra de avance +
  camión. **Acciones cableadas a la lógica viva:** Pedir/Pedido (`markRequestItemAsked`), **Cargar
  oficial** (`PriceAddForm`+`addSupplierPrice`, marca bloqueada+variante), **Actualizar precio**
  (Proyectado/Desactualizado → `PriceEditForm`+`updateSupplierPrice` vía `PriceMutationContext`,
  sobrescribe el precio vivo con aviso; reflejo optimista re-deriva madurez), **Borrador**
  (`saveDraftPrice`/`clear`), cancelar. Optimistic UI (nuevo handler `onPriceUpdated`). **Consulta =
  chat por ítem con adjuntos** (`ConsultaThread` extendido: botón adjuntar + **pegado Ctrl+V** de
  imagen + chips staged + chips en el mensaje con carga perezosa de URL firmada). **Mig 055**
  (`price_request_item_message_attachments` + bucket privado `consulta-adjuntos` 8 MB imagen/PDF +
  RLS `is_org_member` por carpeta-org) **aplicada y trackeada en LOCAL** (remoto queda para el deploy;
  embed PostgREST verificado HTTP 200). **Coeficiente de Proyectado en ×1.0** (placeholder
  parametrizado, lib/priceAging). Huérfano **`RequestsSection`/`RequestDetail` eliminado** (estaba
  muerto). **Validación:** lint ✓ · tsc ✓ · build ✓ · mig aplicada/verificada. **Pendiente:** smoke
  visual en la app corriendo (lo hace el usuario con `npm run dev`) y aplicar mig 055 al remoto al ir
  a vivo.
- **Correcciones lista fusionada + alineación global + doc de carga (2026-06-23):** (1) **doble `$`**
  en Estado/Gestión arreglado (`fmtArsInt` ya antepone `$`; se quitó el prefijo duplicado en
  `PedidoDrawer`). (2) **Adjuntos de consulta visibles de ambos lados:** el lado OT no cargaba los
  adjuntos (su query de mensajes no los traía). Se centralizó en `lib/consultaAttachments.ts` (bucket,
  tipos/tamaño, embed `ATTACHMENTS_EMBED`, firmado batch `signConsultaUrls`); ahora **Compras y OT
  firman las URLs server-side** (RLS `is_org_member` por carpeta-org → ambos roles ven/abren) y
  `ConsultaThread` muestra **thumbnail** de imagen (no sólo el nombre) + chip para PDF. La RLS de
  lectura ya era correcta; el bug era de carga. (3) **OT · Análisis — columnas alineadas ENTRE cards:**
  los globos por estado usaban una `<table>` por globo (anchos propios); ahora todas comparten
  `table-fixed` + un `<colgroup>` único → las columnas (designación/categoría/precio/barra/impacto)
  alinean entre cards; designación trunca con tooltip. (4) **Regla de alineación de grilla** agregada
  como principio app-wide en `docs/DESIGN_SYSTEM.md` §1.6 + nota en §7 (Tablas densas) + pointer en
  `docs/MASTER_PLAN.md` §9: anchos compartidos entre cards/filas, control repetido siempre en su
  columna, y **nunca truncar/esconder para alinear** (ensanchar/reorganizar/tooltip). (5) **Borrador
  sobre Proyectado/Desactualizado — confirmado sin cambios:** `saveDraftPrice` sólo escribe `draft_*`
  en `price_request_items` (status open), no toca `supplier_prices` ni el catálogo; la madurez se
  deriva del precio referenciado (oficial añejado), independiente del borrador → el ítem **permanece
  Proyectado/Desactualizado** y el borrador no cuenta como actualización. (6) **Doc
  `docs/CARGA_ITEMS_EXCEL.md`** con el procedimiento real de carga del catálogo desde el F6
  (`scripts/import/*`: fuente, requisitos, orden canalización→cables→cajas→módulos→`run_all_remaining`,
  dry-run/`--execute`, idempotencia, verificación, limpiezas de Módulos). **Validación:** lint ✓ ·
  tsc ✓ · build ✓. Sin migración nueva. Pendiente: smoke visual en la app corriendo.
- **Caducidad por antigüedad + competencia por precio (mig 054 — reemplaza oficial-first):** el
  precio oficial envejece por el reloj en 3 buckets — **Actualizado** (0–T1) → **Proyectado**
  (T1–T1+T2, ajustado por **coeficiente monótono ≥ 1**) → **Desactualizado** (> T1+T2). **Compiten
  por menor precio sólo Actualizado + Proyectado**; Desactualizado se muestra como referencia de
  riesgo (no compite), igual que Manual OT/Sugerido/Borrador/Sin precio. **T1/T2/coeficiente**
  configurables (default IEC 30/90/1.0) en tabla nueva `org_price_aging_settings` (RLS
  `is_org_member`, seed por org), preparados para un futuro panel de OT (no construido). **Resolución
  READ-TIME** (no caché, MP §8): fuente única `lib/priceAging` (`agedMaturity`/`competesForBestPrice`/
  coeficiente), consumida por la lista de Compras A (`calcStatus`), el análisis de OT (`bestPrices`
  envejecido en `page.tsx`) y, server-side vía `current_date`, por `_compute_recipe_impl`
  (reescrito: tiering competidores→fallback, `price_state` deriva edad, proyectado × coef) y
  `compute_composite_cascade` (ranking de madurez con `desactualizado`). `is_min_price` (mig 020)
  queda como **pista ★** ("oficial más barato"), **no** autoridad de competencia. Estado nuevo
  `desactualizado` agregado al set canónico (`lib/priceMaturity`: label/tono rojo `bad`; recolor:
  Proyectado→ámbar `warn`, Sin precio→gris `info` para distinguirlo del rojo) y al CHECK de
  `price_request_items.current_source`. **Con el coeficiente identidad (1.0) los TOTALES no
  cambian** — sólo cambian las etiquetas de madurez (envejecen) y qué precio gana cuando hay un
  Desactualizado más barato que uno fresco. **Snapshots intactos** (read-time sobre datos vivos).
  Validación: lint ✓ · tsc ✓ · build ✓. Aplicada **local** (esquema + tracking; se reconcilió el
  tracking 050–054, que estaba sin registrar aunque el esquema ya existía). **Remoto: aplicado tras
  el gate de conexión §11.1** (esquema + tracking).

### Tandas recientes (más nueva primero)

| Commit | Tag | Qué trae |
|--------|-----|----------|
| _(pend.)_ | **Compras B · Tanda 1 — planilla congelada + explosión (mig 059)** | Planilla de compras CONGELADA por caso (`purchase_case_lines` + `origins`, snapshot declarado §8) con compuestos explotados recursivamente y consolidación real por identidad (adiós siblings V1.3); options/selections/approved re-keyed a `line_id`; nav re-skineada al patrón Solicitudes (3 fuentes fijas + Archivo + buscador); planilla con 3 vistas (categoría/proveedor/compuesto) + brecha sin-precio + chip de madurez congelada; A12 cerrado (una sola `effectiveNetArs`); `approveStrategy` con `qty_total` (deuda de multiplicadores cerrada); UI de bloques retirada (órdenes de compra = Tanda 2); Gerencia adaptada a líneas. Mig 059 sólo LOCAL (hosted pausado — pendiente al reactivar). |
| `736c3d5` | **Compras B · Tanda 0 — criterio** | 34 colores crudos → tokens en los 7 archivos del área (mapa: azul→`info`, violeta→`info-violet`, teal→`accent-soft`, indigo ×N→`bg-raise`); `alert`/`confirm` nativos de `ExecutionStage` → inline + `useConfirmModal` (cero diálogos nativos en el repo); baseline criterio de compras-b podado a cero (área enforced); capa muerta `updateTracking` eliminada. Sin cambios funcionales. |
| `0abe387`→`2688811` | **Nav del área + click-to-open + tipografía Inter-SF + mig 050 remoto** | Rail global icon-only ("IEC") + columna de nav del área (pestañas Inicio/Precios/Catálogo/Solicitudes-disabled); precios movidos a `/dashboard/compras-a/precios`, Inicio = placeholder; Catálogo fuera del rail (pestaña). Tabla de ítems 100% click-to-open (sin columna de acciones; simples y compuestos abren al clickear la fila, a11y por teclado). Columnas alineadas entre globos del detalle. Tipografía única Inter-SF (cv05/cv08/ss03 a body global), `font-mono`→Inter+`tabular-nums` app-wide, JetBrains eliminada. Mig 050 aplicada al **remoto** (gate de conexión) + paridad de esquema normada. Lint/tsc/build ✓; E2E diferida. |
| `8e53348` | **Navegación por área/rol + selector dev "Ver como…"** | Fuente única `lib/nav` (áreas→items, sólo rutas existentes); sidebar derivado (vista admin en cascada / vista de área plana); selector de previsualización **solo-dev** gateado por `NODE_ENV`. Listo-para-permisos, sin tocar auth/RLS. Validado lint + tsc. |
| `e515e64` (merge) · `ff18031` | **Cierre de OT/Cómputo + consolidación** | Integración del rediseño hi-fi de OT y limpieza de ramas de feature. `ff18031` ignora logs locales de dev/test. Suite E2E actualizada al rediseño: **55 pass / 0 fail / 6 skips**. |
| `fb979a9` · `3999cc8` · `8a7aa65` | **Rediseño del panel de cómputo (OT)** | Panel **Solicitud de precio** + rail + etiqueta de estado de precio (`PriceRequestPanel`). Suite E2E al día con el panel, el cómputo y el flujo de estados (transiciones post-envío conducidas a nivel de datos — `RevisionFlowControls` diferido a Gerencia). |
| `1eabaae`→`8362e68` | **Fix "avisar actualización" + test endurecido** | `notifyCompositionUpdate` ya **no duplica** solicitudes de componentes ya cotizados: (A) el envío por panel (`createPriceReviewRequest`) apaga `has_unsent_changes` de las recetas enviadas (igual que `publishCompositionForPricing`), así "avisar" sólo re-cotiza lo editado DESPUÉS; (B) `supersedeRevisionRequestsForRecipe` busca el item existente entre `open+resolved` y **reemplaza** el resuelto (superseded → nuevo open) en vez de duplicarlo. El test del Grupo 2 pasa a aserción **determinista** sobre el set vivo (antes `find()` sin `ORDER BY` flapeaba con el orden de filas de la DB remota). Sin migración. |
| `a26c6d3` | **Bumps de timeout E2E** | polls de estado de DB remota 15s/12s→30s (la latencia remota generaba falsos rojos). |
| `a669e92` | **A1 — batch de totales de compuestos (mig 048)** | RPC `compute_recipe_totals(org)` colapsa las **~31 RPC** de la LISTA de Compras A en **1** round-trip (**O(N)→O(1)**), **parity exacto** (delega en `_compute_recipe_impl`, misma fórmula y números). Aditiva, reversible, `SECURITY INVOKER`. **No es caché** (lee la fuente viva). |
| `fc07fa6` · `80f4713` · `aac15c3` | **Harness + instrumentación E2E** | **H1**: heap del server de test a **8192** → suite estable en un solo `next start`. Instrumentación `[perf]` del render de Compras A (stages + RPC counts + memoria). Cobertura E2E end-to-end de Compras B con precondición vía flujo real. |
| `da396a4`→`3ed9ed8` | **Remediación T1–T16 + A12** | **Fase A (correctness):** snapshot comercial acotado por revisión (T1, §11 con OK), reversión optimista + cancelación parcial con aviso (T2), `window.confirm`→modal in-app (T3). **Fase B (invariantes/§7):** auth único `getActionCtx` + `ActionResult<T>` (T4), rollup único en `lib/priceRequests` + `cancelled_at` (T5), `normalizeIdentity` + helper subcategoría + `lib/ui-classes` (T6). **Fase C (React):** memoización/higiene de hooks + debounce Realtime (T7), fragmentar `PurchasesClient` (T8) y `CasePanel` (T9). **Fase D (perf app-side):** scoping de queries por revisión/caso (T10), batching de pins/upserts + paralelización + type-safety (T11). **A12:** neto USD de Compras B vía `netPriceArs` (fuente única §7). **Fase E (a11y + visual base):** aria-labels (T12), `Button`+`Badge` (T13), `Tabs`→gray-900 (T14), `Modal` `<dialog>`+focus trap (T15), escala tipográfica+tracking (T16). Sin migración (salvo 048 de A1). |
| `2c5cb5d` | **Feature Solicitudes (OT⇄Compras)** | Pestaña "Solicitudes" en el panel de Análisis de OT: ítems enviados a Compras agrupados en **globos** (uno por `price_review_request`), con estado de workflow canónico, fecha de envío / `target_date` y compuestos agrupados por receta. Sólo lectura + cancelar (solicitud / ítem) con Optimistic UI. Etiquetas unificadas OT⇄Compras en `lib/priceRequests.ts`. **Cero migración**: reusa `price_review_requests`/`price_request_items`. E2E `solicitudes-ot.spec.ts`, spec en `docs/specs/`. |
| `6df8a04` | **Madurez compuesto = 3 estados** | `compositeState` en `lib/priceMaturity`: un compuesto es **Actualizado** (todos oficiales) / **Sin precio** (todos sin precio) / **Incompleto** (cualquier mezcla, incl. *todos con precio pero alguno no oficial*). Fuente única; aplica en todas las vistas (incl. cascada de catálogo de Compras A). MASTER_PLAN §5. |
| `265fd8a`→`21786e7` | **Tandas A · B · C** | **A** — helpers unificados (`lib/money.ts`, `lib/textSearch` con `normalizeIdentity`). **B** — estado de precio unificado contra el catálogo canónico de `lib/priceMaturity`; `family_code` vivo en grilla OT. **C** — optimistic UI en **Compras B** y **Gerencia** (espejo local + reload acotado, sin `revalidatePath`/`router.refresh` global). |

**Estado de validación:** tsc + lint + build limpios. **Suite E2E: 55 passed / 6 skips por diseño / 0 fallas** (al cierre de OT/Cómputo); la feature de navegación por área/rol se validó con lint + tsc y aún no se re-corrió contra el sidebar nuevo (ver arriba). La suite corre **contra Supabase local** (Docker; ver §0 "Entorno local-first" y §5.1bis), estable en un solo `next start` con heap 8192 (H1). El build de producción se corre al cierre de cada tanda con el dev server bajado (Regla 16).

---

## 2. Migraciones aplicadas (001 → 053)

Todas aditivas salvo 031 (drop de columna sin uso). Schema sin cambios destructivos. Las **relevantes para compuestos** en negrita. **Migración vigente más alta: 053** (Compras A · Solicitudes — precio BORRADOR por ítem `price_request_items.draft_*`, aditiva/reversible). El set vive en `supabase/migrations/` (001→050); abajo el detalle desde 032 (compuestos). El rediseño de OT y la navegación por área/rol **no agregaron migraciones**; el rediseño de **Compras A agregó la 050** (historial de precio). **050 aplicada a local Y remoto, con ESQUEMA + TRACKING alineados** (se aplicó al remoto con el gate de confirmación de conexión — ver `CLAUDE.md §11.1`). Las migs **044–050** se habían aplicado al remoto vía el script Python **sin escribir el tracking** (`supabase_migrations.schema_migrations` figuraba hasta 043 aunque el esquema ya tenía 044–050); el **2026-06-17 se reconcilió** insertando esas 7 filas con el formato `0NN`/nombre-de-archivo, **sin re-ejecutar SQL**. Remoto ahora **001→050 continuo**, tracking = esquema = local. De acá en más, aplicar al remoto de una forma que **también** escriba el tracking (norma `CLAUDE.md §11.1` / `MASTER_PLAN §9`). La **mig 051** (2026-06-17, Compras A · Solicitudes) se aplicó a **local + remoto en el mismo cierre**, con esquema + tracking alineados (gate de conexión; fila de tracking en formato `051`); remoto **001→051 continuo**. La **mig 052** (hilo de consulta por ítem) siguió el mismo procedimiento (gate + tracking formato `052`); remoto **001→052 continuo**. La **mig 053** (precio borrador por ítem) siguió el mismo procedimiento (gate de conexión confirmado + tracking formato `053`/`price_request_item_draft_price`); remoto **001→053 continuo**.

| # | Qué hace |
|---|----------|
| 032 | Ítems compuestos: `catalog_items.kind` (`simple`/`composite`), tablas `catalog_item_recipes` + `catalog_item_components` + `catalog_recipe_snapshots`, función `compute_recipe_unit_price` recursiva, triggers anti-ciclos + recompute reactivo. |
| 033 | RLS de tablas de recetas → member-rw (`is_org_member`). |
| 034 | `budget_items.recipe_id` (override de receta por budget_item). |
| **035** | **`recipe_id` reinterpretado como pin explícito**. `_compute_recipe_impl` amplía matching a TODOS los `source` con prioridad `oficial > manual_ot > proyectado > sugerido` y reporta **`price_state`** granular en el jsonb de salida. **Base del cálculo actual.** |
| 036 | Realtime publish para `supplier_prices`, `catalog_item_components`, `catalog_item_recipes`. |
| 037 | Solicitudes tipo `composition`: `price_review_requests.request_type` + `recipe_id` + `project_id` nullable. `price_request_items.brand_locked_snapshot`/`supplier_locked_snapshot`. |
| 038 | Snapshots + supersede: `catalog_recipe_snapshots` (taken_by, unique `(revision_id, recipe_id)`). `price_request_items.superseded_at/by` + `cancelled_at` + `change_reason`. `catalog_item_components.has_unsent_changes`/`pending_delete` + trigger de tracking. |
| 039 | Cascade de precio vivo de compuesto → `budget_items`. |
| 040 | Complemento desde el trigger de `supplier_prices`. |
| **041** | **Cascada de precio recursiva hacia arriba**: `cascade_recipe_recompute(recipe_id, depth)` recompone estado + `budget_items` y sube por la cadena de anidación (cap 5). |
| **042** | **Supersede transitivo**: `recipes_dependent_on(recipe_id)` (CTE recursiva). Propaga supersede a solicitudes cuyo budget_item pinnea un ancestro. |
| **043** | **Selección de precio por componente**: `catalog_item_components.selected_supplier_price_id`. `_compute_recipe_impl` (CREATE OR REPLACE) usa el precio elegido si sigue vigente; si no, cae al más barato. NULL = idéntico a mig 035. |
| **044** | **Elección de receta de compuesto anidado**: `catalog_item_components.selected_recipe_id`. `_compute_recipe_impl` baja por la receta elegida del anidado si es válida; si no, por `is_default`. NULL = idéntico a mig 043. |
| **045** | **Autoría de receta**: `catalog_item_recipes.created_by_role` (`ot`/`compras`). Metadata pura, no toca `_compute_recipe_impl`. |
| **046** | **RPC `compute_composite_cascade(recipe_id)`**: árbol anotado completo (estructura + `isOfficial` por hoja + total + madurez) en **1 round-trip**, reusando `_compute_recipe_impl`. Elimina el walk N+1 serial de `buildCascade`/`buildRecipeTree` (~6.8s → ~223ms). Aditiva, reversible. |
| **047** | **`recipe_id_snapshot` en `price_request_items`** (FK `on delete set null` + índice parcial). Congela qué receta pidió OT por componente, para que el árbol que Compras muestra en el pedido se construya con esa receta — no con la viva del budget_item. Fallback legacy: snapshot null → `recipe_id` vivo. |
| **048** | **RPC `compute_recipe_totals(org_id)`** (A1): total + `components_resolved` de la receta `is_default` de **cada** compuesto de la org en **1 round-trip**, para la LISTA de Compras A (antes ~31 RPC `compute_recipe_unit_price`, O(N)). Delega en `_compute_recipe_impl(r, 0)` → **parity exacto** con `compute_recipe_unit_price` y `compute_composite_cascade`. Aditiva (`CREATE FUNCTION`+`GRANT`), `SECURITY INVOKER`, reversible. NO es caché (lee la fuente viva en cada llamada). |
| **049** | **RPC `compute_recipe_prices(recipe_ids[])`** (tanda egress): resultado completo de `_compute_recipe_impl` (total + `components_resolved` + `missing_count` + `is_ready`) para un **SET arbitrario** de recetas en **1 round-trip**. Cubre lo que 048 no: recetas no-default (pinneadas/publicadas) que la pantalla de revisión de OT (B6) y el editor de composiciones precomputan. Paridad verificada contra `compute_recipe_unit_price` (40/40 recetas, 0 diferencias). Aditiva, `SECURITY INVOKER` (el join RLS descarta ids no visibles), reversible. NO es caché. |
| 050 | **`item_price_min_weekly`** (rediseño Compras A): muestreo **semanal** del menor precio comparable (unidad base, ARS) por ítem, para el gráfico de historial del gadget. Tabla aditiva/reversible, RLS `is_org_member(organization_id)`, `unique(org, item, week_start)`. La semana en curso se computa **viva** en cliente/server (no se persiste hasta cerrar); las pasadas se congelan acá. Escritura **best-effort** (`recordWeeklyMin`, defensiva: si la tabla falta no rompe). No toca lógica de precios. |
| **051** | **Carriles de Compras A · Solicitudes**: `price_request_items.asked_at`/`asked_supplier_id`/`asked_supplier_text` ("pedí al proveedor") + `price_review_requests.is_urgent`/`compras_opened_at` (urgencia manual + "Compras tomó/abrió el pedido"). Alimentan la **capa derivada** de etapas del carril + la señal de novedad. ADITIVA (NULL/false = comportamiento previo), reversible. NO toca la máquina de estados, el trigger 029 ni RLS. Aplicada **local + remoto** con esquema + tracking. |
| **052** | **Hilo de consulta por ítem (Compras↔OT)**: tabla `price_request_item_messages` (`organization_id`, `request_item_id` FK→`price_request_items` on delete cascade, `author_role` check `compras`/`ot`, `author_id`, `body`, `created_at`) + índice `(request_item_id, created_at)`. RLS `is_org_member` (select/insert; sin update/delete). ADITIVA, reversible. Sin notificación push (el hilo se ve in-app). Aplicada **local + remoto** con esquema + tracking. |
| **053** | **Precio BORRADOR por ítem (Compras A · Solicitudes)**: `price_request_items.draft_price numeric(14,2)` + `draft_currency text` (CHECK `ARS`/`USD`) + `draft_at timestamptz` + `draft_note text`, todas NULL. Precio informal/no oficial que vive SÓLO en el pedido: NO escribe `supplier_prices`, NO crea oficial, NO cuenta en cobertura. ADITIVA y NULL-compatible (NULL = comportamiento previo); no toca catálogo, la máquina de estados, el trigger 029 ni RLS. REVERSIBLE (drop de las 4 columnas). Aplicada **local + remoto** con esquema + tracking (gate). |

> **Excepciones autorizadas a "no tocar `_compute_recipe_impl`":** mig 043 y 044 (CREATE OR REPLACE con comportamiento NULL-compatible). mig 045/046/047/048/049 NO tocan esa función — 046, 048 y 049 sólo la **reusan** (parity exacto).

**Mig 029** (anterior, central): `resolve_price_requests_for_official` — resolución de solicitudes por **identidad estricta** (catalog_item + unidad efectiva + marca, normalizadas). NO se toca en ninguna tanda nueva.

---

## 3. Arquitectura de compuestos

### 3.1 Modelo de datos
- `catalog_items.kind`: `simple` | `composite`.
- `catalog_item_recipes`: las **recetas** de un compuesto. Columnas: `composite_item_id`, `name`, `is_default`, `state` (`borrador`→`pendiente`→`listo`), **`created_by_role`** (mig 045).
- `catalog_item_components`: los **componentes** de una receta. Campos relevantes: `recipe_id`, `component_item_id`, `quantity`, `brand_text`, `brand_locked`, `supplier_id`, `supplier_locked`, `display_order`, **`selected_supplier_price_id`** (043), **`selected_recipe_id`** (044, anidados).
- `budget_items.recipe_id`: pin explícito de la receta efectiva en una revisión.

### 3.2 Cálculo de precio — `_compute_recipe_impl` (RPC `compute_recipe_unit_price`)
Función PL/pgSQL **recursiva** (cap depth 5). Por componente: simple → `selected_supplier_price_id` si vigente + matchea brand/supplier lock, si no más barato per-base con prioridad de source. Composite anidado → recursa a `selected_recipe_id ?? is_default`. Devuelve `(total, components_resolved jsonb, missing_count, is_ready)`. Cada entrada con `price_state` (`oficial`/`manual`/`proyectado`/`sugerido`/`sin_precio`) y `missing`.

### 3.3 Madurez / estados visibles del ítem (catálogo canónico)
**Fuente única**: `lib/priceMaturity.ts`. Antes cada vista tenía sus propias tablas de etiqueta/estilo; hoy todas derivan de acá (panel OT, Compras A, Compras B, Gerencia, Catálogo).

**Ítem simple** → madurez directa: `oficial`→"Actualizado", `manual_ot`→"Manual OT", `proyectado`→"Proyectado", `sugerido`→"Sugerido", `sin_precio`→"Sin precio". Tonos `good/warn/bad/info`.

**Ítem compuesto** → **3 estados canónicos** vía `compositeState(componentMaturities[])` (recursivo sobre TODAS las hojas):
- **Actualizado** — TODOS los componentes oficiales, sin excepción.
- **Sin precio** — TODOS los componentes sin precio.
- **Incompleto** — cualquier otra mezcla, **incluido "todos con precio pero alguno NO oficial"** (proyectado/sugerido/manual_ot). La única forma de NO ser Incompleto es la homogeneidad.

`compositeLabel(state)`/`compositeTone(state)` derivan etiqueta y tono de ese estado. Rige en TODAS las vistas: panel de Análisis OT, lista y cascada de Compras A (incl. la **cascada de catálogo**, que antes usaba un binario oficial/no-oficial), árbol de Solicitudes, Compras B y Gerencia. Normado en MASTER_PLAN §5.

**Breakdown interno** (buckets del pop-up, peso económico): conserva el **peor estado entre componentes** — ranking `oficial(0) > manual_ot(1) > proyectado(2) > sugerido(3) > sin_precio(4)` —, que NO se muestra como etiqueta.

**Etiqueta de estado = SOLO madurez canónica.** El workflow de la solicitud (pendiente/resuelto, "Cargar oficial", contador X/Y) quedó FUERA de la columna Estado del panel OT y del árbol de Solicitudes. El gating de selección (`all_open`) se conserva; la vista del workflow de solicitudes se construyó en la feature **Solicitudes** (pestaña del panel OT — ver §4.5).

### 3.4 Modelo de roles OT / Compras (mig 045)
- **ESTRUCTURA** (componentes, cantidades, anidados) → solo OT.
- **PRECIO + MARCA** de componentes existentes → Compras.
- Compras puede **DUPLICAR** una receta SOLO para cambiar marcas (`duplicateRecipeForPricing` estampa `created_by_role='compras'`). La copia nace con marcas desbloqueadas y estructura congelada (readonly en el editor de OT).

### 3.5 Marca fija (brand lock)
- OT fija marca de un componente (`brand_locked=true` + `brand_text`).
- Con marca fija, el cálculo solo considera precios de ESA marca; sin precio → componente "Sin precio".
- Respetado en TRES capas: (a) `_compute_recipe_impl`, (b) RPC 046 `_cascade_nodes.isOfficial` filtra por marca, (c) `collectLeafPendingComponents` en revisión filtra por marca al chequear "tiene oficial".

### 3.6 La cascada — RPC `compute_composite_cascade` (mig 046)
`getRecipeCascade(recipeId)` y `buildRecipeTree(recipeId)` son thin wrappers sobre la RPC `compute_composite_cascade(p_recipe_id)`. Devuelve `{ recipeId, recipeName, total, maturity, nodes }` en **1 round-trip** (~223ms para compuestos pesados). El cliente NO camina el árbol en JS; el RPC ya emite la estructura anotada (designación, kind, cantidad, `isOfficial` por hoja simple respetando brand_lock, `selectedSupplierPriceId`, hijos recursivos cap 5).

La estructura es **readonly**; lo editable son precios/marcas/selección via `selectComponentPrice`, `selectComponentRecipe`, `duplicateRecipeForPricing`.

### 3.7 Snapshot de receta en pedidos (mig 047)
Cada `price_request_item` de un compuesto guarda **`recipe_id_snapshot`** (la receta pedida al momento de solicitar). El árbol que Compras muestra en la tarjeta del pedido se construye con ese snapshot, no con la receta viva del budget_item. Si OT cambia la receta después de solicitar, el pedido en Compras sigue mostrando la receta original. Un mismo compuesto con dos solicitudes de recetas distintas → dos tarjetas separadas. Snapshot null en pedidos legacy / items simples → fallback al `recipe_id` vivo del budget_item.

**Helper compartido**: `cascadeNodeKey(parentKey, idx, catalogItemId)` para keys de React en todos los árboles de cascada (4 sitios). Evita colisiones cuando el mismo catalog_item aparece en más de una rama.

---

## 4. Flujo de carga de precio y resolución de solicitudes

### 4.1 Trigger 029 — resolución por identidad estricta (DB, fuente de verdad)
`resolve_price_requests_for_official` (mig 029, AFTER INSERT/UPDATE en `supplier_prices`): al insertar `oficial + active`, cierra los `price_request_items` abiertos que coinciden en `catalog_item_id` + **unidad/formato efectivo** + **marca** (con `brand_snapshot` vacío = pedido genérico, cualquier marca cierra).

### 4.2 Carga de precio oficial — `addSupplierPrice`
1. Inserta el `supplier_price`. Trigger 029 corre en DB y resuelve estricto.
2. Lee `price_request_items` con `resolved_supplier_price_id = inserted.id` (lo que el trigger efectivamente resolvió) y devuelve **`resolvedItemIds: string[]`**.
3. Cascade pin: pinea `budget_items` respetando `REVISION_LOCKED_STATUSES`.
4. Idempotencia ~10s: dedup defensivo si llega el mismo precio (anti doble-fire / reintento).
5. Rollup cabeceras de los requests tocados.

### 4.3 Marca bloqueada + variante (Tanda 2, sin migración nueva)
**Decisión de diseño**: simple. Sin aprobación, sin distintivo de "variante" en catálogo. La marca pedida por OT viaja como `brand_snapshot` en el `price_request_item`. Compras tiene dos opciones:

1. **Cargar el oficial de esa marca** → trigger 029 resuelve normal (flujo previo, sin cambios).
2. **Tildar "Asignar variante (otra marca)"** en `PriceAddForm` → input de marca habilitado para escribir OTRA marca. Validación cliente: brand vacío → error.

Cuando `variant=true && fromRequestItemId`, `addSupplierPrice`:
1. Inserta el precio normalmente — **sin huella de "variante" en `supplier_prices`**. El precio variante es un oficial más, indistinguible. La marca pedida original ("888") NO existe en el catálogo en ningún lado (vive sólo en `brand_snapshot` del request, histórico).
2. Trigger 029 no resuelve (marca no matchea brand_snapshot). La action **resuelve manualmente** el `price_request_item` solicitante.
3. **Pin** al budget_item solicitante con la nueva marca.
4. **Propaga a hermanos** de la misma revisión: `budget_items` con `designación normalizada igual + brand actual = brand_snapshot original`. NO toca `derived_from_*`.
5. Rollup cabecera.

`allowVariant` se pasa como prop al form:
- `RequestDetail` (tabla flat de simples): `allowVariant={true}`.
- `CompositeTreeNodeRow` (componentes de receta en pedido): `allowVariant={false}` (la marca fija de un componente vive en catálogo, no se reasigna por pedido).

### 4.4 Reflejo optimista
- `PriceAddForm`: estado `saving` simple, sin `useTransition`. Escritura awaiteada; form cierra al instante; botón disabled = idempotencia. Devuelve `resolvedItemIds` al caller.
- `RequestsSection`: `markResolved(resolvedItemIds)` marca SÓLO esos ids exactos (no por catalog_item_id → evita falso "resuelto" + rollback). `hideReq`/`unhideReq` para cancelación optimista.
- `PriceMutationContext` (Compras A): mutación de precios local (add/update/remove) sin `router.refresh` global.

**Una sola fuente de verdad: la DB. El optimistic marca exactamente lo que el trigger / la action resolvieron.**

### 4.5 Vista de Solicitudes en OT — globos (feature Solicitudes, cero migración)
`RevisionRequestsTab.tsx` (pestaña "Solicitudes" del panel de Análisis): los ítems que OT envió a Compras, agrupados en **globos** (un globo = un `price_review_request`). Cada globo lleva fecha de envío, `target_date` (con aviso de atraso), estado de workflow canónico (Pendiente / En proceso / Realizado / Cancelada) y contadores de ítems (pendientes / resueltos / de baja / fuera de cotización). Activas arriba; realizadas atenuadas (línea de tiempo para reclamar demoras, no se disuelven); canceladas bajo toggle. Compuestos: los ítems-componente se agrupan bajo su compuesto por `recipe_id_snapshot` + designación viva del budget_item. **Sólo lectura + cancelar** (solicitud completa o ítem suelto) con Optimistic UI (reversión ante error del server + `router.refresh` de reconciliación). Etiquetas de estado unificadas OT⇄Compras en **`lib/priceRequests.ts`** (fuente única). La verdad vive en la DB: acá se LEE el rollup server-side.

### 4.6 Resaltado de campos manuales en Compras A (`diffsForGroup`)
En la tabla de ítems del pedido (Compras A), el violeta "Modificado por OT" marca los campos accionables que OT cargó/modificó a mano y que Compras debe conseguir/verificar: **marca, unidad y precio**. Dos señales que se SUMAN: (1) **delta sobre un oficial derivado** — el snapshot difiere del oficial elegido como base (variantes `derived_from_*`, comportamiento previo intacto); (2) **carga manual** — `current_source = 'manual_ot'`, que cubre el ítem cargado a mano sobre un `catalog_item` normal aunque NO haya oficial de base. Designación/categoría NO se pintan en el caso manual (para "ítem todo manual" está el cartel "Manual OT"); nunca se tiñe la fila entera. Criterio en un solo lugar (`diffsForGroup`, §7 lógica compartida).

---

## 5. ✅ RESUELTO — el árbol de cascada lento (mig 046, histórico)

> El árbol abre en **1 round-trip (~223ms vs 6.8s)** vía `compute_composite_cascade` (mig 046). Se eliminó el walk N+1 serial (`buildCascade` y su gemelo `buildRecipeTree`). Se sacó **todo** `router.refresh()` global de Compras A. Optimistic unificado, idempotencia en `addSupplierPrice`, atajo de receta default corregido. Detalle histórico en versiones anteriores de este archivo (git log).

### 5.1 Lista de Compras A — A1 (mig 048): ~31 RPC → 1
La LISTA de Compras A calculaba total + madurez de **cada** compuesto con una RPC `compute_recipe_unit_price` por compuesto (~31 RPC recursivas, **O(N)**, escala mal al crecer los compuestos). **A1** las colapsa en **1** vía `compute_recipe_totals(org)` (mig 048): mismo `_compute_recipe_impl`, **números idénticos** (parity §11), sólo cambia el nº de viajes. La madurez la sigue derivando el cliente desde `components_resolved` (`lib/priceMaturity`). Instrumentación `[perf]` (env `NEXT_PUBLIC_PERF_LOG` / `PERF_LOG`) mide stages + RPC counts + memoria del render.

### 5.1bis Tanda egress (mig 049 + fallback barato + Supabase local)
El egress del Supabase de dev (>5,5 GB/mes) era **repetición, no volumen**. Cuatro frentes cerrados (normados en **MASTER_PLAN §11**, chequeados por `guardian-master-plan`):
1. **Pantalla de revisión de OT** (`revisiones/[revisionId]/page.tsx`) — pantalla **nunca migrada** al patrón batch de 048: precomputaba TODAS las recetas publicadas (B6) con ~40 RPC `compute_recipe_unit_price` por render. Ahora **1 RPC** `compute_recipe_prices(set)` (mig 049). El editor de composiciones (`recetas/[compositeId]/page.tsx`) igual: N RPC → 1.
2. **Fallback de Realtime caído** — los dos `setInterval(() => router.refresh(), 30s)` (RevisionWorkspace, CompositeEditorClient) re-ejecutaban la página entera por reloj; además el `CLOSED` tardío del canal podía **revivir el interval después del cleanup** → pollers huérfanos acumulándose al navegar. Reemplazados por `lib/realtimeFallback.ts` (`createFallbackPoller`): firma mínima scoped a los ids relevantes + backoff 30s→×2→5min + pausa con pestaña oculta + `refresh` SOLO si la firma cambió + `dispose()` inmune al CLOSED tardío. Vivo SOLO mientras el canal está caído.
   - **Cierre (commit follow-up).** El **canal en vivo** del editor de composiciones quedaba como observación del guardián: nombre global estático (`'composite-editor-prices'` → colisión entre instancias / suscripciones zombi) y handlers `() => router.refresh()` sin filtro ni debounce. Alineado al patrón de `RevisionWorkspace`: nombre **scopeado** por `composite.id`, **filtro por ids vigentes** y **debounce 400ms**. Observación cerrada; invariante §11 sin deuda pendiente en esta zona.
   - **Consolidación (commit follow-up 2).** El helper `pickStr` y el debouncer R8 quedaban duplicados textualmente entre `RevisionWorkspace` y `CompositeEditorClient`. Extraídos a **`lib/realtimeFallback.ts`** (`pickStr` + `createDebouncer`) y consumidos desde ahí por ambos (§7 lógica compartida). `lib/realtimeFallback.ts` es ahora la fuente única de Realtime client-side: `createFallbackPoller`, `stableSignature`, `pickStr`, `createDebouncer`.
3. **E2E: login único por corrida** — proyecto `setup` de Playwright (`auth.setup.ts`) + `storageState`; `loginAs` corto-circuita con sesión activa (1 navegación). `smoke.spec.ts` opta por storage vacío (valida el flujo real de login).
4. **Supabase local para dev y E2E** — `docs/LOCAL_SUPABASE.md`: `npm run db:seed:export` (seed con datos del piloto + usuarios auth con mismos UUID/hash, gitignoreado) → `db:start` → `db:reset` → `env:local`. **ACTIVADO**: stack local arriba (API :54321 / DB :54322), las 49 migraciones + seed cargados; `env:local` activo → dev y E2E corren sin egress. El **login admin local** lo garantiza `npm run db:bootstrap-admin` (Auth Admin API; encadenado a `db:reset`).

### 5.2 Diagnóstico de performance vigente
**La app está sana app-side.** Lo que pesaba históricamente era, en este orden: (1) **latencia de la DB remota** (Supabase ↔ Argentina, ~50-150 ms/query — piso físico), (2) **piso ~400 ms de auth + página** por request (`auth.getUser` + queries de página), y (3) **compilación de `next dev`** (JIT por ruta). Los tres **colapsan en un deploy co-localizado** (server en la misma región que Supabase + build de producción): NO son deuda de código.

**Matiz por el entorno local-first:** dev y E2E **ya no pagan (1)** — corren contra Supabase local (round-trip de localhost). La latencia remota quedó como consideración **estricta de deploy / pruebas de feel en hosted**, no del trabajo diario. A1 ya quitó el O(N) de la lista de Compras A.

**Deudas app-side restantes** (no urgentes, documentadas en `docs/PERFORMANCE_MEASUREMENTS.md` / `PERFORMANCE_AUDIT.md`): scope-down de **Compras B / Gerencia** (hoy **cargan datasets globales del org** — riesgo vigente al crecer el piloto) y auth claim-based (sacar la query a `organization_members` de cada server action).

---

## 6. Display de estados — coherencia "ítem vivo" (Tanda 2)

Tres fixes de display alineados al mismo principio: **el display deriva del dato vivo, no de proxies/cache stale**.

### 6.1 Badge "Abierta" en panel OT — filtrado por receta viva del miembro
`computeDupStates` (`RevisionAnalysisPanel.tsx`) re-bucketizado como `Map<budget_item_id, Array<{recipe_id_snapshot, state}>>`. `dupStateForMember` filtra entries: `snapshot null` (legacy/simple) o `snapshot === m.recipe_id` matchea; otros snapshots se ignoran. **Cancelled NO entra al bucket** (fila libre, como si la solicitud no existiera para el cómputo). Prioridad: `open > resolved`.

Resultado: si OT pide receta "12" y luego cambia a "test3", el badge "Abierta" desaparece de la fila en test3 (la solicitud sigue viva en Compras, pero no le pertenece a la receta que OT está viendo).

### 6.2 Marca del compuesto coherente con receta viva
En `RevisionAnalysisPanel.tsx`, `rows` post-procesa `AnalysisItem.brand`: para compuestos (`is_composite && recipe_id`), reemplaza el brand por `recipeNameById[recipe_id]` vivo. **Para simples, brand intacto** (marca del proveedor).

Causa que se evita: `updateBudgetItemRecipe` actualiza `recipe_id + unit_price` pero NO `brand`. Sin este fix, la fila mostraba precio de la receta nueva con nombre de la receta vieja. **Bonus**: el key de `consolidate()` también usa este brand → dos budget_items del mismo compuesto en recetas distintas quedan en filas separadas, no se mezclan.

### 6.3 S1 — buscador de recetas OT
`RecipesDashboardClient.tsx` migrado de `.toLowerCase().includes()` plano a **`matchesQuery` / `normalizeForSearch`** de `lib/textSearch.ts`. Comportamiento idéntico al buscador del cómputo y al resto de la app (case/diacrítico/orden insensible, tokens).

### 6.4 Patrón compartido `cascadeNodeKey`
Helper único para keys React en árboles de cascada (`cascadeNodeKey(parentKey, idx, catalogItemId)`). Usado en los 4 sitios de iteración recursiva en Compras A. Evita duplicate-key warnings cuando el mismo `catalog_item` aparece en más de una rama.

---

## 7. Próximo paso estratégico — INVARIANTES

> **ESTADO 2026-06-14.** El paso dedicado de **diseñar las invariantes del sistema
> sigue SIN INICIAR** (la Fase B de la remediación ejecutó su núcleo —ver abajo—,
> pero el trabajo explícito de invariantes como tal no se arrancó). Queda como
> deuda/criterio permanente vigente. **El foco inmediato** es el **rediseño visual
> área por área** (Compras A → Catálogo → Compras B → Gerencia): con el
> previsualizador **"Ver como…"** YA integrado (§1), se puede entrar a cada área
> como su usuario final y rediseñarla de forma ordenada. Las invariantes se retoman
> después de ese barrido, o antes si reaparece el patrón "display lee proxy stale".
>
> **ACTUALIZACIÓN 2026-06-03:** la **Fase B de la remediación (T4–T6)** ejecutó el núcleo de este plan de invariantes — fuentes únicas de auth (`getActionCtx` + `ActionResult<T>`), rollup de solicitudes (`lib/priceRequests`), normalización de identidad (`normalizeIdentity`) y constantes visuales (`lib/ui-classes`). Queda vigente lo de abajo como **criterio permanente**.
>
> **Decisión registrada al cierre de la Tanda 2.** Durante esta etapa apareció ~10 veces el mismo patrón: "una fila / un display lee proxy viejo o cache stale (snapshot, `family_code`, `derived_from`, `is_default`, brand sin filtrar por lock, etc.)". Cada vez se diagnosticó puntualmente y se aplicó un fix focal. Funcionó, pero es jugar al topo.
>
> **El próximo paso es DISEÑAR LAS INVARIANTES del sistema** — reglas escritas en código que fuercen la coherencia del "ítem vivo" sin depender de la disciplina caso-por-caso. Ejemplos a considerar:
> - El display de cualquier campo deriva SIEMPRE de la fuente canónica (catalog/recipe vivos, supplier_price pinneado), NUNCA de cache redundante en `budget_items`.
> - Los snapshots viven en `price_request_items` (momento de solicitar), no en el render. Cualquier "snapshot" en otra tabla debe estar marcado como histórico-only y aislado del display.
> - Los lookups que filtran "tiene oficial" / "pendiente" siempre respetan `brand_locked + brand_text` y `selected_recipe_id ?? is_default`.
> - Tipos canónicos: un `AnalysisRow` debería traer su brand/categoría/familia ya resueltos desde el lookup vivo, no campos opcionales que cada componente reinterpreta.
>
> Tras invariantes, orden tentativo: (2) Superpowers + subagentes (workflow tooling). (3) Diseño visual / UX final por área (en curso vía el rediseño área por área). (4) Próximas features de producto: **precios proyectados/sugeridos** y el módulo **Gerencia**. (5) Extensión de variante a compuestos (hoy `allowVariant=false`).

---

## 8. Pendientes de producto (abiertos)

1. **Editar precio oficial desde Solicitudes**: editar el monto de un oficial cargado, desde el detalle de la solicitud, sin volver al catálogo.
2. **Punto ámbar que no pasa a oficial**: hay casos donde un componente/compuesto sigue mostrando estado no-oficial pese a tener oficial — sin diagnóstico de raíz cerrado. **Probablemente cubierto por el plan de invariantes (sección 7).**
3. **Ítem manual sin familia prolija**: ítems creados por OT que caen a "Varios <cat>". CASO B cerró la promoción en una pasada, pero falta reclasificación posterior.
4. **Variante para compuestos** (diferido): hoy `allowVariant=false` en árboles de pedidos. Extensión post-invariantes.
5. **Pulidos menores de Solicitudes**: ajustes finos de la pestaña de globos (UX, copy, edge cases) tras uso real.
6. ~~**Compras B — archivo grande a dividir**~~ → **RESUELTO (T9)**: `CasePanel.tsx` partido en stages (`PricingStage` / `StrategyStage` / `ExecutionStage`) + `caseShared`. `PurchasesClient.tsx` también fragmentado por sección (T8).

### Módulos por construir / rediseñar
7. **Rediseño visual área por área** (foco inmediato — ver §7): Compras A, Catálogo, Compras B, Gerencia, usando el previsualizador "Ver como…". Aún sobre la base de tokens (Fase E: `Button`/`Badge`/`Tabs`/`Modal`/escala tipográfica).
8. **Gerencia — tren de estados de revisión**: pantalla propia que reciba las transiciones post-"Enviar a Gerencia" hoy diferidas (`RevisionFlowControls` desmontado — ver §1).
9. **Áreas "Pronto"**: Pañol y Técnicos de Obra están declaradas en la config de navegación pero deshabilitadas (sin pantalla todavía).
10. **Deudas visuales incrementales**: migrar los últimos usos de la clase `BTN` vieja a `<Button>`; completar la migración de `text-[Npx]` arbitrarios a la escala (`ui-label`/`ui-sm`/`ui-base`/`ui-body`/`ui-heading`); modales inline sueltos aún sin migrar al `Modal` base. Todo incremental, sin bloqueo.
11. **UX del "doble pedido" al avisar (observación, no bug)**: cuando OT "avisa" un cambio de un compuesto que **no** tiene solicitud de composición activa, `notifyCompositionUpdate` propaga el supersede a la solicitud de **revisión** Y además crea una solicitud `type='composition'`. Genera dos "asks" para el mismo componente. Decidir si se mantiene o se acota.

### Archivado / feature futura (explícitamente diferido)
- **Editor de cómputo OT — swap por ítem de la misma familia** (cambiar 100mm por 150mm desde un desplegable).
- **Sistema de avisos OT↔Compras** (decisión: comunicación humana fuera de la app hasta beta).

---

## Apéndice A — Modelo de datos clave

| Tabla | Campos relevantes |
|-------|-------------------|
| `catalog_items` | id, designation, category_id, family_id, unit_id (FK), **kind** (`simple`/`composite`) |
| `catalog_item_recipes` | id, composite_item_id, name, is_default, state (`borrador`/`pendiente`/`listo`), **created_by_role** (mig 045) |
| `catalog_item_components` | id, recipe_id, component_item_id, quantity, brand_text, brand_locked, supplier_id, supplier_locked, display_order, **selected_supplier_price_id** (043), **selected_recipe_id** (044), has_unsent_changes, pending_delete |
| `supplier_prices` | id, catalog_item_id, supplier_id, brand, net_price (computed), currency, usd_rate, **source** (`oficial`/`manual_ot`/`proyectado`/`sugerido`), active, pack_quantity, **pack_unit_id**. FKs entrantes `on delete set null` → hard-delete seguro. |
| `budget_items` | id, typology_id, catalog_item_id (nullable), supplier_price_id (pin), **recipe_id** (pin de receta), derived_from_* |
| `price_review_requests` | id, project_id, revision_id, **request_type** (`revision`/`composition`), recipe_id, status, target_date |
| `price_request_items` | id, request_id, catalog_item_id, budget_item_id, **unit_symbol_snapshot**, **brand_snapshot**, **brand_locked_snapshot**, status, resolved_supplier_price_id, superseded_at/by, cancelled_at, change_reason, **recipe_id_snapshot** (mig 047) |

### Triggers DB activos relevantes
- `resolve_price_requests_for_official` (029): resolución estricta (sección 4.1).
- `refresh_min_price_for_item` (020): solo `source='oficial'` gana `is_min_price`.
- Recompute en `catalog_item_components` y `supplier_prices` (032/039/040/041/043/044).
- `check_recipe_not_cyclic`, `validate_recipe_composite_kind`, `auto_default_first_recipe`.

### RPCs PL/pgSQL relevantes
- `compute_recipe_unit_price(recipe_id)` (mig 032/035/043/044): precio + components_resolved + price_state recursivo.
- `cascade_recipe_recompute(recipe_id, depth)` (mig 041): recompone hacia arriba cap 5.
- `compute_composite_cascade(recipe_id)` (mig 046): árbol anotado completo (1 round-trip).
- `compute_recipe_totals(org_id)` (mig 048): totales de las recetas default de la org (1 round-trip, lista Compras A).
- `compute_recipe_prices(recipe_ids[])` (mig 049): resultado completo por SET de recetas (1 round-trip, revisión OT + editor).
- `recipes_dependent_on(recipe_id)` (mig 042): CTE recursiva hacia arriba para supersede.
- `create_price_review_request_atomic(...)` (mig 026/028): header + items en una transacción.

---

## Apéndice B — Estado del piloto IEC (datos)
- 7 categorías base + **Módulos** poblada (54 ítems / 5 familias / **28 recetas** + "Varios Módulos").
- ~1.275 catalog_items base + ~439 supplier_prices base, 11 proveedores.
- **31 compuestos** activos.

## Apéndice C — Tests E2E
Suite Playwright en build-mode (`npm run test:e2e` → `build && start`), contra **Supabase local** (ver §0 "Entorno local-first"; "correr E2E en local" reconstruye el local con `db:reset` antes de testear).
- **Cobertura por área**: `catalogo.spec.ts`, `compras-a.spec.ts`, `compras-b.spec.ts`, `gerencia.spec.ts`, `smoke.spec.ts`.
- **Compuestos**: `compuestos.spec.ts`, `composiciones-flujo-completo.spec.ts`, `compuestos-en-revision.spec.ts`, `composiciones-escenarios-complejos.spec.ts` (recortada 26→18; redundancia documentada en `RECORTE-scale-suite.md`), `avisos-compuestos-solicitudes.spec.ts`.
- **Compras B end-to-end**: `compras-b-flujo-completo.spec.ts` (precondición vía flujo real).
- **Solicitudes**: `solicitudes-ot.spec.ts` — feature OT⇄Compras.
- **Auto-limpieza obligatoria** (`CLAUDE.md` §17): cada test borra lo que crea; red de seguridad vía `globalTeardown` (`tests/e2e/global-teardown.ts` → `scripts/clean-e2e-data.mjs`, barrido idempotente por marcador `[E2E…]` / `E2E-PROV-…`, orden FK-safe). Mantenimiento manual: `npm run clean:e2e` / `clean:e2e:dry`.
- **Estado actual: suite completa 55 passed / 6 skips por diseño / 0 fallas** (al cierre de OT/Cómputo), corrida estable en un solo `next start` con `NODE_OPTIONS=--max-old-space-size=8192` (**H1**). El test del Grupo 2 de `composiciones-escenarios-complejos.spec.ts` asevera el **set vivo determinista** (no `find()` sin orden). La feature de **navegación por área/rol** se validó con lint + tsc; la suite **no se re-corrió** contra el sidebar nuevo (la vista admin conserva los enlaces de área existentes — pendiente confirmarlo en una corrida).
- **Transiciones de estado de revisión a nivel de datos**: como el rediseño difirió `RevisionFlowControls` al módulo Gerencia (ver §1), los specs que necesitan llevar una revisión más allá de "Enviar a Gerencia" conducen esas transiciones **vía service-role** (helper `snapshotRevisionCompositions` en `helpers/db.ts`, réplica fiel de `flowActions.takeRecipeSnapshots`), no por clicks de UI inexistente.

## Apéndice D — Variables de entorno
```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY   # solo server actions / scripts
DATABASE_URL                # psycopg2, scripts/db + scripts/import (URL-encode @ → %40)
```
USD rate (gadget Compras A): **oficial venta** — valor de `https://dolarapi.com/v1/dolares/oficial` (campo `venta`) + serie histórica de `https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial` (para el sparkline). Ambas públicas, revalidan 3600s. Es el dólar con el que se cotizan precios en USD. (Se descartó el BCRA, que daba la cotización de referencia, no la venta.)
Login admin local + credenciales de test E2E: `.env.test.local` (`TEST_USER_EMAIL` / `TEST_USER_PASSWORD`); garantizadas por `npm run db:bootstrap-admin` (ver `docs/LOCAL_SUPABASE.md`).

---

> **Para el chat nuevo que vaya a atacar la sección 7 (invariantes):** empezar mapeando los display sites que aún derivan de cache redundante (auditoría parcial registrada al cierre de la Tanda 2). El criterio canónico está en `lib/priceMaturity.buildAnalysisRows` para items y en `compute_composite_cascade` (mig 046) para compuestos. Cualquier nuevo lugar que muestre estado/marca/categoría debe enchufarse a esas dos fuentes, no a snapshots redundantes en `budget_items`. No reintroducir `router.refresh` global ni el poll de 45s. Una sola fuente de verdad: la DB.
>
> **Estos criterios quedaron NORMADOS en `docs/MASTER_PLAN.md` §11** ("Invariantes de performance / no-regresión", tanda egress): compuestos en 1 round-trip (046/048/049), estado vía `lib/priceMaturity`, sin `router.refresh` global, sin poll pesado (fallback = `lib/realtimeFallback.ts`), catálogo traído al entrar y reusado, fuente única = la DB. `guardian-master-plan` los chequea en cada diff (sección G).

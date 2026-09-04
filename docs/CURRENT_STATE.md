# CURRENT_STATE — Core Ops ERP · foto al 2026-09-03

---

## 0. Propósito y mantenimiento de este documento

Este archivo es la **foto del estado presente de la aplicación**: qué existe, cómo
funciona, qué está cerrado, qué está a medias, qué reglas de negocio rigen y qué
migraciones hay aplicadas. Está pensado para que una sesión nueva —humana o Claude
Code, sin el historial de la conversación anterior— se oriente sin leer el git log.

**No es un changelog.** El histórico vive en el `git log` y en `docs/linea_de_tiempo.md`.
Acá no se narra qué cambió en cada tanda ni qué había antes.

### Cómo se mantiene (regla dura)

- Al cerrar una tanda se **REESCRIBE la sección del cuerpo** que quedó desactualizada.
  Está **prohibido apendear al encabezado H1**, agregar bloques "act. YYYY-MM-DD" o
  acumular narrativa de tanda en ninguna parte del documento.
- El H1 es **una línea corta con la fecha de la foto**, y esa fecha se actualiza en cada
  reescritura.
- Todo en **presente y descriptivo**: "el precio USD se convierte con la tasa viva", no
  "se cambió la conversión de USD". Un pendiente que se resuelve **se elimina**, no se
  tacha ni se anota como resuelto.
- **Excepción documentada:** cuando una decisión histórica explica un nombre confuso
  (tabla o columna con el sentido viejo), se deja una nota corta de una o dos líneas.
- El documento **no debe superar un tamaño razonable de lectura** (~1.000 líneas). Si una
  sección crece más que eso, se **sintetiza**: el detalle fino va al código, a
  `MASTER_PLAN.md`, a `DESIGN_SYSTEM.md` o al doc específico del tema.

### Documentos hermanos

| Documento | Qué resuelve |
|---|---|
| `docs/MASTER_PLAN.md` | Criterio normativo del producto (estados, identidad viva, snapshots, optimistic, performance). Lectura obligatoria antes de tocar código. |
| `docs/DESIGN_SYSTEM.md` | Identidad visual: tokens por rol, tipografía, iconografía, componentes, gráficos. Lectura obligatoria para cualquier cambio de UI. |
| `docs/CRITERIO.md` | Contrato corto de qué se verifica y dónde vive cada regla; base del enforcement mecánico y del gate de cierre. |
| `docs/lessons_claude_code.md` | Bucle de aprendizaje: correcciones del usuario y criterios aprobados reutilizables. |
| `docs/DEPLOY_DEMO.md` | Despliegue de demostración en Vercel contra el Supabase hosted: qué está preparado, pasos literales en el panel y verificación. |
| `docs/RESUMEN_PRODUCTO.md` | Resumen de producto para quien lo presenta: problema, capacidades por área, decisiones de diseño, lo que falta, recorrido de demo y cronología. |
| `CLAUDE.md` | Reglas de operación de Claude Code en el repo. |

---

## 1. Stack, entorno y convenciones vigentes

### 1.1 Stack

- **Next.js 15 (App Router) · React 19 · TypeScript estricto sin `any` · Tailwind con capa
  de tokens de identidad por rol** (white-label, tres temas oscuro/grey/claro). Los
  componentes consumen utilidades semánticas (`bg-surface`, `text-fg`, `text-accent`,
  `border-line`…) y **nunca colores crudos** de la paleta Tailwind.
- **Supabase**: Postgres + RLS uniforme por `is_org_member(organization_id)`. La app entra
  vía `@supabase/ssr` (PostgREST sobre HTTP).
- **Mutaciones**: Server Actions con auth único (`lib/auth/getActionCtx` + `ActionResult<T>`)
  y RPC PL/pgSQL para cálculo de precios y operaciones atómicas.
- **Optimistic UI obligatorio** en toda mutación de usuario (`CLAUDE.md` §3.1,
  `MASTER_PLAN` §6). El patrón es estado local espejo de props con resync por
  `useEffect([prop])`; la DB sigue siendo la única fuente de verdad y el optimista refleja
  exactamente lo que hizo el server, sin inventar. **Sin `router.refresh` global** en las
  pantallas de trabajo (Compras A y Compras B recargan acotado).
- **Tipografía**: familia única Inter con features SF (cv05/cv08/ss03) a nivel `body`. **No
  hay fuente monoespaciada**: números y montos van en Inter con `tabular-nums`.
- **Íconos**: Lucide.
- **Diálogos**: cero `alert`/`confirm`/`prompt` nativos en el repo. Todo in-app vía
  `components/ui/` (`Modal`, `useConfirmModal`, `CenteredOverlay`, `AnchoredPopover`).
- **Sin dependencias nuevas** salvo aprobación explícita. Los exports a PDF se hacen con
  una ventana de impresión propia (`lib/comprasExport`), no con una librería.

Componentes base compartidos en `components/ui/`: `Button`, `Badge`, `Modal`, `Tabs`,
`Switch`, `HoverTooltip`, `AnchoredPopover`, `CenteredOverlay`, `ConsultaThread`,
`useConfirmModal`, más `charts/` (`MiniSparkline`, `PriceHistoryChart`). Shell y navegación
en `components/layout/` (`AppShell`, `Sidebar`, `IconRail`, `AccountMenu`, `NavViewSwitcher`,
`NavViewContext`) y tema en `components/theme/`.

### 1.2 Entorno y datos

El proyecto es **local-first**: dev y E2E corren contra **Supabase local (Docker)**, no
contra el hosted. El hosted recibe el esquema (paridad 001→081) y **una foto completa de los
datos de local** (catálogo, organización, los dos usuarios admin con el mismo hash de
contraseña que local, proyecto demo de Compras B, índices, dólar y los 15 archivos de
Storage) para servir al **despliegue de demostración en Vercel** (`docs/DEPLOY_DEMO.md`).
Esa foto no se sincroniza sola: se repite con `python scripts/db/mirror_local_to_hosted.py`
(dump del local en memoria, truncate + carga en hosted con `session_replication_role =
replica` en una transacción, `auth.users` incluido, verificación de conteos tabla por tabla
y copia de Storage por API con verificación por objeto; `--dry-run` sólo compara). Última
foto: 2026-09-03. Región del proyecto hosted: East US.

- Perfiles: `npm run env:local` / `npm run env:hosted` / `npm run env:status`
  (`.env.local` / `.env.test.local`; el perfil hosted se preserva en `.env.hosted.local`).
- Reconstrucción del local: `npm run db:reset` (reaplica las 81 migraciones + `supabase/seed.sql`)
  y luego `npm run db:bootstrap-admin`, que garantiza el login admin vía Auth Admin API en
  lugar de depender del hash del seed.
- El seed local se regenera desde datos reales con `npm run db:seed:export`.
- Demo de Compras B: `python scripts/db/seed_compras_b_demo.py`, idempotente y acotado al
  caso marcado `[DEMO Compras B]`. El reset completo es anterior al modelo de tramos (arma
  órdenes por línea, sin `segment_id`); el modo `--solo-devuelta` agrega al estado actual
  —sin resetear— una orden DEVUELTA por Gerencia con comentario y contenido real: hasta
  4 ítems con sus tres proveedores, precio elegido e índice sellado, RETENIDOS por la
  orden (mig 081) y retomables desde el paso 4.
- Detalle operativo en `docs/LOCAL_SUPABASE.md`.

**Despliegue de demostración.** La app compila en producción sin cambios de código
específicos de Vercel; sólo necesita `NEXT_PUBLIC_SUPABASE_URL` y
`NEXT_PUBLIC_SUPABASE_ANON_KEY` cargadas **antes** del primer build (el cliente browser se
crea a nivel de módulo y el build falla sin ellas). `next.config.ts` fija
`serverActions.bodySizeLimit = '4mb'` porque los adjuntos viajan por Server Action y Vercel
corta el body en 4,5 MB; en consecuencia el máximo declarado de adjuntos (consultas y
facturas) es **4 MB** (`CONSULTA_MAX_BYTES`, `ORDER_INVOICE_MAX_BYTES`, con rótulos
`*_MAX_LABEL` para la UI). Los buckets siguen en 8 MB. En el plan gratuito de Vercel el
dominio de producción es público: la barrera de acceso es el login de la app. Vercel sólo
despliega pushes cuyo autor de commit está vinculado a la cuenta de GitHub conectada: el
repo fija `user.email` en la dirección noreply de GitHub del usuario (detalle y diagnóstico
en `docs/DEPLOY_DEMO.md` §4).

**Límite de PostgREST**: cap server-side de 1000 filas que ignora `.range()` mayor. Las
queries de listado que pueden exceder 1000 filas usan `fetchAllRows` de
`lib/supabaseHelpers.ts` (`CLAUDE.md` §13).

### 1.3 Migraciones y paridad local ↔ remoto

Las migraciones son archivos versionados en `supabase/migrations/` (`0NN_nombre.sql`) y se
aplican con `python scripts/db/apply_migration.py` (psycopg2 + `DATABASE_URL`).

La regla dura es **paridad de ESQUEMA + TRACKING en el mismo cierre**: toda migración
aplicada en local se aplica también al remoto sin gate de confirmación, y en ambos lados
queda la fila correspondiente en `supabase_migrations.schema_migrations` (`version` = prefijo
numérico `0NN` del archivo, `name` = sufijo sin `0NN_` ni `.sql`). El script Python **no**
escribe el tracking: hay que insertarlo explícitamente. Al terminar, el entorno vuelve a
LOCAL. Procedimiento completo en `CLAUDE.md` §11.1.

**Estado verificado (2026-08-28):** tracking de **local Y remoto en 001 → 081 continuo,
sin huecos**, coincidente con los archivos de `supabase/migrations/`.
Las server actions escriben vía PostgREST: los índices únicos que un `.upsert()` usa de
árbitro de `ON CONFLICT` **no pueden ser parciales** (PostgREST no emite el predicado
`WHERE` y Postgres responde 42P10) — regla incorporada tras el bug de la 069, corregido en
la 074.

### 1.4 Criterio, enforcement y validación por tanda

`docs/CRITERIO.md` es el contrato corto de qué se verifica. El enforcement mecánico corre
aislado del lint general:

```
npm run lint            # next lint
npx tsc --noEmit        # tipos
npm run build           # con el dev server ABAJO (prebuild lo verifica)
npm run lint:criterio   # color crudo de paleta + diálogos nativos
```

`lint:criterio` usa `eslint.criterio.config.mjs` (reglas `criterio/no-raw-color-classes` y
`no-alert`) con baseline en `eslint-suppressions.json`, que congela los desvíos
preexistentes: **sólo falla código nuevo**. Al re-skinear un área se migran sus colores
crudos a token y se podan sus entradas del baseline.

**Baseline vigente: 17 supresiones**, todas de color crudo en `lib/constants.ts` (el mapa
`REV_STATUS_STYLE` de estados de revisión, sin re-skin porque el tren de estados no tiene
UI). Las cinco áreas —Oficina Técnica, Compras A, Compras B, Catálogo y Gerencia— están en
cero, es decir enforced de verdad.

El gate de cierre de tandas con cambios de UI o de cálculo agrega el checklist de los 7
principios de `CRITERIO.md` §5 y, en diffs grandes o dudosos, el agente
`guardian-master-plan`.

**Flujo de trabajo:** trunk-based directo sobre `main`, sin ramas ni PRs. Cada tarea cierra
con commit (sin atribución a IA), push a `origin` y actualización de este documento.

### 1.5 Helpers de fuente única

Un cálculo o criterio compartido vive en un solo lugar. Los vigentes:

| Módulo | Qué resuelve |
|---|---|
| `lib/money.ts` | `netPriceArs` / `perBasePriceArs` — cálculo monetario ARS con redondeo a centavos. Única conversión de neto. |
| `lib/priceCompare.ts` | `comparableArs` / `bestComparableArs` / `isBaseUnitVariant` / `weekStartOf` — precio comparable por unidad base (no redondea a centavos, a propósito). |
| `lib/priceMaturity.ts` | Catálogo canónico de madurez: etiquetas, tonos, `compositeState`, `buildAnalysisRows`, `summarizeAnalysis`. |
| `lib/priceAging.ts` | Caducidad por antigüedad y competencia: `agedMaturity`, `competesForBestPrice`, `projectedArs`, `DEFAULT_PRICE_AGING`. |
| `lib/priceRequests.ts` | Estados y rollup de solicitudes, etapas del carril (`deriveCarrilStage`, `deriveObraEstado`) y marcador de pedido de cancelación. |
| `lib/textSearch.ts` | `normalizeIdentity` / `normalizeForSearch` / `matchesQuery` — identidad y búsqueda tolerante. |
| `lib/parseDecimalAr.ts` | Parser ÚNICO de números tipeados es-AR (tipeando, el punto es coma decimal; los miles se tipean sin separador) + `normalizePastedNumber` (en el PEGADO, punto seguido de tres dígitos = miles). El comportamiento global de campos editables (focus selecciona el contenido, Escape restaura, Enter confirma, paste numérico normalizado) vive en `components/EditableFieldsBehavior`, montado en `AppShell` para toda la app. |
| `lib/usdRateLive.ts` · `lib/usd-rate.ts` | Tasa oficial viva (cache DB) y serie histórica del sparkline. |
| `lib/comprasExport.ts` | Export único: CSV para Excel es-AR (`downloadCsv`), ventana de impresión (`openPrintWindow`) y formatters `printMoney`/`printQty`/`printDate`. |
| `lib/realtimeFallback.ts` | Realtime client-side: `createFallbackPoller`, `stableSignature`, `pickStr`, `createDebouncer`. |
| `lib/supabaseHelpers.ts` | `fetchAllRows` (paginación real contra el cap de 1000 de PostgREST). |
| `lib/compras-b-strategy.ts` | Estrategias de compra y neto efectivo: `netUsdUnit`, `effectiveNetArs`, `pickOptionForStrategy`, `computeStrategyAggregate`. |
| `lib/consultaAttachments.ts` · `lib/orderInvoices.ts` | Buckets privados, MIME/tamaño y firmado de URLs de adjuntos y facturas. |
| `lib/priceGuards.ts` | `priceLoadWarning` — anti-error de carga (precio groseramente atípico). |
| `lib/priceHistory.ts` | Historial semanal del menor precio (`recordWeeklyMin`, `getWeeklyHistory`). |
| `lib/revisionMaturity.ts` | Madurez y cobertura a nivel revisión (multiplicadores, buckets de cobertura). |
| `lib/nav/` | Fuente única de navegación por área (`config.ts`, `types.ts`, `match.ts`). |
| `lib/ui-classes.ts` | Constantes visuales `IN` / `SEL` / `BTN` / `FONT_FEATURES`. |
| `lib/auth/getActionCtx.ts` | Auth único de server actions + `ActionResult<T>`. |

En Compras B hay además dos módulos de fuente única locales al área:
`app/dashboard/compras-b/caseShared.ts` (formato y estado del caso, `CaseMutateContext`) y
`ordersShared.ts` (derivación de estado de pedidos, cantidades, totales y numeración).

---

## 2. Estado por área

### 2.0 Shell, navegación e identidad

La navegación se deriva de una **fuente única tipada** (`lib/nav/config.ts`): cada área
declara id, label, ícono, flag de habilitada y sus items, y cada `href` apunta a una ruta
que ya existe. `match.ts` resuelve área/ítem activo por prefijo más largo.

El sidebar (`components/layout/Sidebar.tsx`) tiene **dos estados**: expandido en la landing
del área (IEC grande + pestañas con ícono y nombre) y colapsado a **rail de íconos** dentro
de una pantalla de trabajo (IEC chico + tooltips). El logo IEC vuelve al Panel General.
**No hay barra superior** en las vistas de pestañas: el área de trabajo ocupa todo el alto y
la hamburguesa de mobile es un botón flotante (`AppShell`). Tema y cerrar sesión viven en el
`AccountMenu` al pie del sidebar.

El selector **"Ver como…"** (`NavViewSwitcher`, chip flotante abajo-izquierda) existe fuera
de producción y, en producción, sólo si el build lleva `NEXT_PUBLIC_NAV_PREVIEW=1` (gate de
`NAV_PREVIEW_ENABLED` en `NavViewContext`, pensado para la demo en Vercel; sin la variable
no aparece). Persistido en localStorage: cambia qué muestra el
sidebar y a qué landing salta para previsualizar cada área como su usuario final. Es
andamiaje listo-para-permisos; **no es control de acceso** y no toca auth ni RLS. La capa de
permisos por área todavía no existe.

Áreas declaradas: Panel General, Oficina Técnica, Compras A — Cotización (con pestañas
Inicio / Precios / Catálogo / Solicitudes), Compras B — Obra, Gerencia, y **Pañol** y
**Técnicos de Obra** como deshabilitadas.

El Panel General (`app/dashboard/page.tsx`) es la grilla de tarjetas por área, derivada de
`DASHBOARD_AREAS` en `lib/constants.ts`.

**Instalable como aplicación.** `app/manifest.ts` publica el manifest (`/manifest.webmanifest`:
nombre «IEC ERP», `display: standalone`, `start_url` `/dashboard`, colores = `--bg` del tema
oscuro por defecto) y Edge/Chrome ofrecen instalar la app con ventana propia. Íconos en
`public/icons/` (192, 512 y maskable 512) más `app/icon.png` (favicon) y `app/apple-icon.png`,
generados desde el isotipo del wordmark por `scripts/brand/gen-pwa-icons.ps1` (System.Drawing,
sin dependencias npm). Sin service worker ni modo offline. El middleware de auth excluye el
manifest de su matcher para que también sea válido desde `/login`.

### 2.1 Oficina Técnica — cerrada

**Código:** `app/dashboard/oficina-tecnica/**`

Rutas: lista de proyectos (`/oficina-tecnica`), detalle de proyecto con sus revisiones
(`/[projectId]`), **workspace de cómputo** (`/[projectId]/revisiones/[revisionId]`), y el
mundo de compuestos: listado (`/recetas`), alta (`/recetas/nuevo`) y editor
(`/recetas/[compositeId]`).

El **workspace de cómputo** es la pantalla central del área y está cerrada visual y
funcionalmente. `RevisionWorkspace.tsx` es el shell cliente: estado lifted de ítems y
secciones, CRUD optimista, cálculo de totales, realtime y montaje de los paneles.

- Columna izquierda **Estructura** (`StructureColumn`): niveles y tipologías con guía
  hairline y glow de acento.
- Tabla de cómputo por categoría (`TypologyComputeBlock` → `SubcategoryComputeSection`),
  con **omnibar** de carga rápida (`ComputeOmnibar`) y chips de categorías
  (`CategoryChips`). El encabezado de cada categoría material muestra, junto al subtotal,
  el **% de Varios editable** (mismo dato que la fila "Varios" interna, sincronizados al
  instante), visible y corregible con la categoría contraída.
- Columna derecha **gadget de insight** (`InsightGadget`): totales, peso por rubro y
  cobertura de precios. El color de M.O. es teal (`--mdo`) y el de material lima
  (`--accent`) en todas las vistas del par.
- Topbar con botones que abren paneles modales excluyentes: **Solicitud de precio**,
  **Resumen**, **Compras B** (sólo si la obra tiene solicitud de compra, con badge de no
  leídos) y **Foco**.
- El panel **Solicitud de precio** (`PriceRequestPanel`) es el único que tiene pestañas
  internas: **Análisis** y **Solicitudes** (con contador de activas). El panel **Resumen**
  (`RevisionSummaryPanel`) muestra KPIs, comparación de niveles y drill-in, y su footer
  lleva el CTA **"Enviar a Gerencia"**.

**Edición sin tipeo libre.** La grilla tiene una columna mínima **"Fam."** (`# | Fam. |
Designación | Cantidad | Unidad | Marca | Precio unit. | Total base | Obs. | Acciones`) con
ícono de carpeta, tooltip del nombre completo y dropdown de familias de la categoría. La
**designación no es tipeable**: al clickearla se abre un `AnchoredPopover` con los ítems de
la familia activa y buscador tolerante; el re-link es explícito en `updateBudgetItem`
(valida org, rechaza compuestos, limpia `derived_from_*`/`recipe_id` y revalida el pin). La
observación se edita inline por popover. Unidad y marca sólo desde Editar, y **cambiar la
unidad limpia el precio** porque pertenecía a la otra unidad. Los ítems inexistentes entran
sólo por la fila Manual (Varios). Los compuestos se cambian por selector de receta, no por
el picker de ítems.

**Editor de compuestos** (`CompositeEditorClient`): ABM de recetas y componentes con
selector jerárquico categoría→familia→ítem, editor inline de ítem manual, publicación para
cotizar y aviso de cambios a Compras.

**Realtime:** canal `revision-realtime-${revisionId}` con seis suscripciones filtradas —
`supplier_prices`, `catalog_item_components`, `catalog_item_recipes`,
`price_request_item_messages`, `purchase_line_messages` y
`purchase_line_message_attachments` — con debounce de 400 ms y fallback de firma barata. El
editor de compuestos tiene su propio canal scopeado por compuesto.

**Lo que falta:** el **tren de estados de la revisión** más allá de "Enviar a Gerencia".
`RevisionFlowControls.tsx` sigue en el repo pero **está desmontado** (sólo se importa de él
la constante `SENDABLE_REVISION_STATUSES`); las transiciones posteriores existen como server
actions en `flowActions.ts` pero **no tienen punto de montaje en UI** — ver §2.5 y §3.1.

### 2.2 Compras A — Cotización

**Código:** `app/dashboard/compras-a/**`

Tres rutas: **Inicio** (`/compras-a`, placeholder), **Precios** (`/compras-a/precios`) y
**Solicitudes** (`/compras-a/solicitudes`). El Catálogo es la cuarta pestaña del área pero
su ruta vive fuera (§2.3).

#### Precios — cerrada

Pantalla de carga y visualización de precios (`PurchasesClient`), en tres columnas:

- **Árbol** en cascada única categoría→familia (`CatalogTree`), con guioncito navglow y
  barra fina de cobertura.
- **Tabla** compacta de ítems (`ItemsSection`, `SearchSection`, `CompositeRows`), 100%
  click-to-open: filas simples y compuestas abren su detalle o su cascada al clickear la
  fila, con a11y por teclado. No hay columna de acciones puente.
- **Detalle del ítem** (`PriceListView`): resumen, dispersión de ofertas y un globo por
  proveedor con las columnas alineadas entre globos (`table-fixed` + `colgroup`
  compartido). El mejor precio se resalta en verde sage. El alta de precio sale del footer
  "Agregar proveedor".
- **Gadget derecho "Ayuda rápida"** (`HelpGadget`, colapsable): **dólar oficial venta**
  (número grande + sparkline + variación de 30 días), **historial semanal del menor precio**
  del ítem abierto (`PriceHistoryChart`) y alta rápida de proveedor.
- **Modo foco** que colapsa árbol y gadget dejándolos reabribles.
- La topbar de la pantalla ofrece **Compuestos / Catálogo / Proveedores / Foco**; Catálogo
  abre el ABM como gadget modal con datos perezosos.
- **Anti-error de carga** (`lib/priceGuards`): modal in-app si el precio tipeado es
  groseramente atípico contra el mejor actual (≥35 % menor o ≥2,5× mayor).
- La cascada de compuestos y el alta/edición de precios reflejan local vía
  `PriceMutationContext`, **sin `router.refresh` global y sin polling**.

#### Solicitudes — operativa, pendiente de smoke

Tablero de carriles del lado Compras del flujo de solicitudes de precio.

- **Panel de obras** (`ObrasPanel`): pestañas Activas / Historial, buscador, chips de
  filtro por área y "Con urgencia", y una card por obra con estado, quién pidió, fecha,
  barritas por pedido y resumen de avance. Historial es derivado (obras con todas sus
  solicitudes resueltas o canceladas) y se carga perezoso.
- **Tablero** (`CarrilesBoard`): un carril por pedido con cuatro etapas
  solicitud → proceso → proveedor → listo, riel de recorrido sólido y pendiente en guiones,
  y globitos por ítem en la etapa actual. Las filas van en **orden fijo por número de
  ticket ascendente** (001 arriba; cada ticket nuevo se agrega al final), independiente de
  la etapa: un pedido avanza dentro de su carril y nunca cambia de fila. Un pedido cancelado se dibuja detenido en su etapa real. La urgencia
  respira; la novedad es una señal distinta (halo azul en la etapa "Solicitud" de un pedido
  recién llegado, que se apaga al abrirlo).
- **Precio borrador y etapa Listo.** Un pedido con todos sus ítems con precio —oficial o
  borrador— llega a Listo (`deriveCarrilStage`, `stageItemHasPrice`). Si alguno es borrador,
  la card de Listo lleva tono warn y la marca «Listo · N borradores» (y el pill del drawer
  lo repite, y la barrita del pedido en la card de obra va en warn en vez de verde —
  `carrilCardState` = `listoBorrador`), distinta del verde del listo sólo con oficiales; los
  globitos pintan el borrador como esperando (naranja). El borrador **no** mueve la cabecera canónica
  (`computeRequestStatus`: el pedido sigue abierto para OT) ni cuenta como "con precio" en
  los resúmenes. **El oficial siempre gana**: al resolverse un ítem su borrador deja de
  mostrarse en Compras (`toItemVM` sólo expone `draft*` de ítems abiertos; el optimista lo
  limpia) y en OT (chip Borrador sólo en ítems abiertos). El borrador muere en su
  cotización: no escribe en el catálogo.
- **Drawer del pedido** (`PedidoDrawer`): planilla densa con los ítems **consolidados por
  identidad** (una fila ×N, no por instancia; cargar un precio resuelve todas las
  instancias y las acciones se abren en abanico sobre `instanceIds`). Columnas Ítem+categoría,
  **Cant.** (cifra a la derecha, tooltip "usado N veces"), Unidad, Marca con candado, Estado
  (chip de madurez), Obs., Gestión encerrada entre divisorias y Acciones con slots de ancho
  fijo. Los ítems simples se agrupan por categoría; los **componentes de un compuesto** se
  agrupan bajo un encabezado «Compuesto · <nombre>» (clave = `recipe_id_snapshot`; nombre =
  `compositeName`, resuelto vía `catalog_item_recipes.composite_item_id`), llevan la marca
  «parte de <compuesto>» bajo su designación y el candado explica que la marca fija vive en
  la composición y se cambia desde la receta.
- **Acciones de precio.** Desde el drawer se marca **Pedido a proveedor**, se carga un
  **precio borrador** y se cancela. El 2.º slot depende de lo que el ítem referencia:
  sin precio o con oficial vigente → **Cargar oficial**; con precio Proyectado/Desactualizado
  → el par **Actualizar** (reemplaza el vigente, mismo ID; tooltip lo dice) y **Nuevo**
  (agrega un precio —la marca pedida u otro proveedor— sin tocar el vigente; el panel lo
  recuerda). En ambos casos el alta (`PriceAddForm`) prefija la **marca pedida** en sólo
  lectura (es la identidad que cierra el pedido, trigger 029) y ofrece **Asignar variante
  (otra marca)** en ítems simples; los componentes de receta no admiten variante.
- **Cierre de obra**: "Cerrar y archivar" cancela los pedidos sin terminar con motivo
  opcional y la obra cae a Historial.
- **Hilo de consulta por ítem** con adjuntos, no leídos y realtime (§3.7).

**Realtime:** canal `solicitudes-realtime` sobre `price_review_requests`,
`price_request_items` y `price_request_item_messages`, filtrado por organización en cliente,
debounce 400 ms y fallback de firma barata.

**Pendiente:** smoke visual del usuario en los 3 temas.

### 2.3 Catálogo

**Código:** `app/dashboard/catalogo/**` · Ruta `/dashboard/catalogo`

ABM de la estructura del catálogo, con cuatro pestañas: **Categorías**, **Familias /
Códigos**, **Unidades** y **Presets de cómputo**. Los **ítems no se gestionan acá** (se
gestionan desde Compras A); la pestaña de Items fue retirada y la query de `catalog_items`
salió de la página.

Se accede como pestaña de Compras A, y `PurchasesClient` además lo monta como gadget modal
alimentándolo con `fetchCatalogData()`. No tiene realtime.

### 2.4 Compras B — Obra

**Código:** `app/dashboard/compras-b/**` · Ruta `/dashboard/compras-b` y
`/dashboard/compras-b/caso/<revisionId>` (segmento opcional `[[...caso]]`, navegación
shallow).

Área más grande del sistema y la más recientemente reestructurada. Cubre el ciclo completo
de compra de obra sobre una planilla congelada. El vocabulario de UI y el mapeo a las tablas
está en §3.6.

**Navegación (patrón OT):** pantalla inicial de obras (`ObrasHomeB`) agrupadas por
**PROCEDENCIA** —Compras A, Oficina Técnica y Gerencia: qué área originó la solicitud de
compra— más Archivo y buscador. La sección **no depende del estado ni cambia nunca**:
mandar una orden a aprobación de Gerencia no mueve la obra de lugar (el avance se lee en el
chip de la tarjeta y en el paso 4). Hoy el ÚNICO origen habilitado es **Oficina Técnica**
—la revisión aceptada por el cliente es lo que abre la solicitud—, así que todas las obras
viven ahí y las otras dos secciones quedan vacías hasta que existan esos orígenes. Al abrir
una obra se entra
al **espacio de trabajo** con un rail lateral tipo "Estructura" (`SolicitudRail`): la
**Solicitud** como nodo de primer nivel, sus **Órdenes** como hijas y los **Pedidos** de una
orden al clickearla. El nodo activo lleva barra de neón y el rail colapsa a tira fina.
Clickear cualquier nodo lleva la interfaz a ese contexto.

**Seis pasos** (`CasePanel`; navegación por el **tren de etapas** `StepNav`: seis tarjetas
numeradas y prominentes en la parte superior, cada una con un pulso de conteo vivo — se
leen como un flujo 1 → 6, no como filtros):

| # | Paso | Componente | Qué hace |
|---|---|---|---|
| 1 | `Solicitud` | `RequestStage` | **La bolsa**: compuestos ARMADOS como una línea + ítems sueltos por categoría, sin precios. El ÚNICO lugar donde se tocan cantidades; historial de tramos resueltos subordinado por ítem. |
| 2 | `Carga de precios` | `PricingStage` | SOLO PRECIOS: el paquete en armado ya explotado y fusionado por producto — 3 slots por tramo, referencia actualizada. Sin selección, sin estado, sin fijado. |
| 3 | `Estrategia` | `StrategyStage` | Tres mecanismos independientes (elegir proveedor · fijar · tilde de inclusión con modo sombra) + **armado del envío** (`PackageReviewPanel`): revisión del paquete y "Enviar a aprobación" (nunca bloqueado por otra orden en espera). |
| 4 | `Órdenes de compra` | `OrdersListStage` | Las órdenes en espera de aprobación (N, apiladas arriba) y las aprobadas como bloques colapsables, con generación de pedidos multi-proveedor. |
| 5 | `Seguimiento de pedidos` | `TrackingStage` | Tablero de carriles Pago → Facturas → Envío → Listo; la **reserva de la porción de stock** es la segunda condición de Envío. |
| 6 | `Resumen de compra` | `SummaryStage` | El **registro de la plata que ya salió**: un renglón por compra pagada (y por stock reservado), agrupado bajo su ítem en orden cronológico, con totales al pie e impresión A4. |

`FlowPanel` **quedó fuera de uso**: su barra («Solicitud NN · Órdenes de compra», con
"Solicitar aprobación de orden" y "Autorización urgente") no se renderiza en ningún paso.
El envío a Gerencia vive en «3. Estrategia» (`PackageReviewPanel`) y la aprobación
directa, en la propia orden en revisión del paso 4. El archivo se conserva porque ahí
viven también la **anulación** de una orden aprobada y la **autorización urgente**, cuyo
rediseño está diferido: hoy esas dos acciones **no tienen entrada en la UI**.

**Solicitud (paso 1 — la bolsa).** REGLA MAESTRA: las cantidades se definen ÚNICAMENTE
acá — ningún otro paso edita una cantidad. Los **compuestos llegan ARMADOS** y viven
**DENTRO de la categoría en la que se computaron en OT** (mig 077:
`composite_category_name` congelada en los origins), mezclados con los ítems simples en la
misma tabla, distinguidos sólo por el MISMO ícono de compuesto de OT (`Stack2Icon`) + el
tooltip con los componentes por unidad. La cantidad se asigna sobre el compuesto entero y
`setCompositeAssignment` la reparte a los tramos de sus componentes registrando el reparto
exacto en `purchase_case_segment_composite_shares` (mig 076); la fila del ítem simple
gobierna la porción DIRECTA + toggle **"usar stock"**. **Regla dura de separación
suelto / compuesto:** la cantidad de una línea tiene dos procedencias que no se mezclan
— `compositeQty` (Σ origins `component`) sólo se asigna asignando el compuesto, y
`directTotal` (qty_total − compositeQty) es lo único que la fila puede mover. La fila
muestra su porción directa como CANT. PEDIDA y una línea sin porción directa **no
aparece**; los componentes existen recién en «2. Carga de precios» y sólo para los
compuestos efectivamente asignados. La separación es fuente única (`lineBalance` en el
cliente, `lineDirectCapacity` + `bagAssignLines` en el server), así que "asignar todo"
ya no puede cargar el aporte de un compuesto como cantidad suelta. Asignación en bloque
con **botones de dos estados**: GLOBAL "Asignar todas las categorías / Quitar todas las
categorías" y, por categoría, "Asignar todo / Quitar todo" — ambos con los compuestos
incluidos (`setBagAssignment`). **Quitar en bloque pide una confirmación breve** con el
conteo ("Se van a quitar N ítems asignados") sólo cuando hay algo asignado. **Bajar una cantidad a cero NO destruye
trabajo**: el tramo queda DURMIENTE (qty 0) reteniendo sus cotizaciones marcadas como
heredadas — al re-asignar reaparecen con su antigüedad; "Quitar todo" opera igual y por eso
no pide confirmación. Estado en **cuatro columnas**: CANT. PEDIDA (fija, de OT) ·
COMPRADO (sólo lo PAGADO en Seguimiento) · EN CURSO (asignado sin pagar) · SALDO DISP.
(pedida − comprado − en curso: lo asignado descuenta saldo desde que se asigna —
protección contra la doble compra). **La celda EN CURSO es minimalista:** muestra
ÚNICAMENTE la cantidad total (punto celeste con respiración lenta + número en `text-info`);
dónde está va en tooltip ("15 uni — orden 04"; lo enviado y todavía sin resolver dice
"esperando aprobación en órdenes", porque el número se asigna recién al aprobarse; repartida
en etapas las lista: "25 uni — carga de precios · 25 uni — esperando aprobación en órdenes"). **Conteo por procedencia:** cada cantidad se
contabiliza en la fila donde fue pedida — los tramos de un ítem (columnas Comprado / En
curso / Saldo Y el historial desplegado) muestran únicamente su porción DIRECTA, cuya suma
cierra contra la cantidad pedida de la fila; lo aportado por un compuesto se cuenta en la
fila del compuesto. La tarjeta "Avance sobre el total" usa la misma vara (filas de bolsa
por `directCommitted` + compuestos por `compositeBalance.committedUnits`). Carga de precios
(fusión por producto) y Resumen (lo efectivamente comprado) siguen mostrando el total del
tramo. **Regla de cierre del compuesto:** sus unidades se miden con el MÍNIMO entre
componentes — cuenta como COMPRADO sólo cuando TODOS sus componentes están comprados y
pagados; mientras haya uno sin resolver sigue EN CURSO, y el mismo tooltip de esa celda
agrega el componente más atrasado en el flujo ("1 componente en carga de precios").
**Cancelados/devueltos vuelven
al saldo:** la cantidad marcada como cancelada o devuelta en Seguimiento deja de contar
como comprada y vuelve al SALDO DISP. (con o sin devolución del dinero — eso afecta al
costo, no al saldo), tanto en display (`segmentEffectiveSplit`, lo cancelado come primero
la parte suelta) como en la capacidad server-side de asignación. Un ítem con
saldo cero y nada en curso se muestra **atenuado**, y un filtro de dos estados ("Ocultar
completos") los saca de la vista. El historial de tramos resueltos se despliega como
**bloque de contraste** (`bg-inset`, contenido dentro del ítem, sin líneas divisorias),
con indentación. Una línea sin tramos es válida (bolsa sin asignar).

**Carga de precios (paso 2 — SOLO PRECIOS).** La pantalla de quien está llamando por
teléfono y anotando. **Densidad:** la designación tiene ancho acotado (trunca con
tooltip) y cant. / precio cot. / referencia quedan pegadas a su izquierda; todo el ancho
ganado va a las tres columnas de proveedor, donde el contenido se reparte en **dos
columnas internas sin divisoria** (izquierda: proveedor · marca · unitario · USD;
derecha: plazo · "vs base" · "vs act."), de modo que la fila baja notablemente. El
**editor de proveedor es un panel desplegado** con marco propio sobre el fondo hundido de
la tabla, con **muesca apuntadora** (maqueta E.1-A): un rombo en el borde superior
alineado con la columna del proveedor en edición, y muesca + borde superior con acento
info sutil (color-mix sobre token) que identifica de un vistazo a qué proveedor se le
está cargando precio. **Columnas re-balanceadas** (punto medio): designación elástica
(porción sustancial legible + tooltip), precio cot./referencia con ancho para la marca
completa, y proveedores a ancho FIJO (200px) donde las dos columnas internas se leen como
un bloque del MISMO proveedor (pegadas entre sí, margen contra el borde derecho, borde
más firme entre proveedores).
**Sin columna de selección, sin estado, sin fijado** — eso vive en Estrategia. Los
compuestos llegan EXPLOTADOS y FUSIONADOS por producto (cada componente en su categoría
real, con el desglose de procedencia en tooltip). El unitario mostrado es el ACTUALIZADO;
su tooltip es CORTO y de formato fijo: «Precio original: $X (MM/AAAA) — actualizado
<mes> (+N%)» (sin "congelado", el porcentaje reemplaza al coeficiente; si el ítem se
cotizó en USD suma el monto USD y el dólar de esa cotización). Un proveedor nuevo **se
carga siempre en el primer casillero libre** (1 → 2 → 3, sin huecos intermedios). El
editor de proveedor se abre como **extensión de su fila** (fila y panel comparten fondo
`bg-raise`, sin línea de acento suelta ni corte). Las comparaciones van con etiquetas
cortas ("vs base: −3,5%" / "vs actualizado: −7,2%"), y la etiqueta de antigüedad de un
heredado muestra la fecha exacta de carga en tooltip. Dos pistas del mismo lenguaje (★,
nunca alarma) en cada tramo: **menor precio** junto al unitario (token acento) y **menor
plazo** junto a los días (token `info`, sólo con dos o más opciones con plazo) — de un
vistazo se lee si el más barato es también el más rápido. La herencia de proveedores entre
tramos (T4) sigue igual (heredado sin validar, confirmable de un click).

**Estrategia (paso 3 — tres mecanismos con nombres distintos).** Un ítem aparece
automáticamente con al menos un precio válido cargado, **sin proveedor preelegido**. (1)
**Elegir proveedor**: manual con click en la opción (NO fija — es una prueba) o automático
con los tres botones, ahora con **color e ícono por estrategia** (menor precio = pos ·
menor plazo = info · equilibrio = info-violet; color como código, recuadro teñido sólo en
activo), de ida y vuelta: re-apretar el activo QUITA sus elecciones (las fijadas no se
tocan). "Limpiar estrategia" (ex "Limpiar selecciones") limpia elecciones, no
inclusiones. (2) **Fijar**: columna propia (pin) con "desfijar todo" en su cabecera; el
motivo del fijado en sobrecosto sigue siendo un chip opcional. (3) **Incluir en el
paquete**: tilde por fila + **tilde por categoría** (mismo control, incluye/excluye todo
el grupo) + botón **"Incluir todo" / "Quitar todo"** en la cabecera de «Comparación y
elección». **Al INCLUIR un ítem sin proveedor elegido se le asigna automáticamente el de
menor precio** (sólo en el gesto de incluir; elegido o fijado previos se respetan). Regla
de inclusión SIN excepciones: sin tildes el paquete lo componen todos los tramos listos;
con al menos un tilde, EXCLUSIVAMENTE los tildados (los demás quedan en modo sombra y NO
entran aunque tengan proveedor). Encabezados de OPCIÓN 1/2/3 con el tratamiento azul de
las columnas de proveedor; ELEGIDO conserva el verde; el chip de la opción elegida con
sobrecosto se muestra en la **variante roja** del mismo diseño. Al cierre del paso vive la
**«Solicitud de orden a Gerencia»** (`PackageReviewPanel`, mecánica T6 intacta), con
jerarquía de CONCLUSIÓN (barra CTA `bg-cta-bg` con ícono de envío) y separada de la mesa
de trabajo por una **flecha de traspaso** (maqueta E.2-C: flecha hacia abajo + "N ítems
incluidos"). La palabra **«paquete» se eliminó de toda la UI** (se dice "ítems incluidos"
o equivalente según contexto): quitar/reincorporar un tramo del envío y **Enviar a
aprobación**. Si el server rechaza el envío, el motivo se muestra **inline en el propio
paquete** (además del banner de cabecera) y los tramos vuelven a la tabla; los tramos
enviados salen de la tabla en el acto. El **cartel de devolución NO es permanente**:
aparece sólo mientras hay una devolución RETOMADA activa —una sola, la que se está
corrigiendo— con su fecha y el comentario de Gerencia, y desaparece al enviar la
corrección o al eliminar el registro.

**Ciclo del paquete.** Hay UN paquete en armado por solicitud (= todos los tramos en
cotización). Al ENVIAR, los tramos salen de los pasos 2 y 3 y quedan en Órdenes, en
revisión: la salida es DERIVADA (`deriveSegmentContext` → tramo `review` → sin tramo
abierto en la línea) y el server rechaza cualquier edición de precio o selección sobre un
tramo lockeado. **Pueden convivir varias órdenes en espera** (mig 080): el envío no se
bloquea por una revisión pendiente — lo que protege del doble envío es que el tramo
enviado ya no está en la mesa. Si se ANULA una orden aprobada, sus tramos vuelven al
paquete y, si mientras tanto se estaba armando otro para la misma línea, **se FUSIONAN**
(`mergeQuotingSiblings`: sobrevive el tramo con más cotizaciones, absorbe las cantidades
del otro — una línea nunca queda con dos tramos en cotización). Aprobado y pagado: sello e
inmutabilidad como siempre.

**Devolución (mig 081).** Devolver **no libera nada**: la orden devuelta **RETIENE sus
tramos** (estado derivado `returned`, lockeado, con su sello de índice intacto). Esas
cantidades no se pueden asignar ni cotizar en ningún lado y en «1. Solicitud» siguen
contando en EN CURSO, con tooltip «en una orden devuelta — retomala en órdenes para
trabajarla». Se liberan por **una sola de dos vías**: *Retomar esta orden* o *Eliminar el
registro*. **Retomar se aprieta UNA vez** (`resumeReturnedOrder`): plasma los tramos en la
mesa tal como se enviaron —cantidades, proveedores y elección viven en el propio tramo—,
descarta su sello de índice, fusiona con lo que se esté armando en la misma línea (**el
tramo liberado es el que sobrevive**: trae el trabajo enviado y su fila de
`purchase_approval_lines`, que es el contenido del registro), tilda lo retomado y navega a
Estrategia; desde ahí los ítems quedan libres. El sello `resumed_at` hace desaparecer el
botón: la orden queda como registro y no se retoma dos veces. Se trabaja **una devolución
por vez** (el server rechaza retomar otra mientras haya una retomada sin corregir).

**Órdenes y pedidos (paso 4).** La pantalla **administra cómo se agrupan los pedidos**, y
nada más. Cada orden aprobada es un bloque **contraído por defecto** cuyo encabezado
lleva número · estado · fecha · monto · dólar de referencia; al desplegarlo, el listado de
ítems SÓLO LECTURA (designación, proveedor, P. unitario y total) agrupado por categoría o
por proveedor con el conmutador. **Sin CANT. APROB. / RESTAN** (la repartición parcial ya
no existe: cada ítem se pide por su pendiente completo) y sin barra inferior de
contadores, fecha esperada ni notas. Dos acciones: "Generar pedidos por proveedor" (N
pedidos, uno por proveedor) y "Pedido único" (`generatePurchaseOrders`); más la impresión
de la orden. **Estado visible:** las órdenes enviadas y aún sin aprobar (una o VARIAS)
aparecen ARRIBA de las aprobadas como bloques celestes **«En espera de aprobación»**,
apilados en orden de envío (la más antigua primero), SIN número (se asigna al aprobarse) y
distinguidas por fecha y hora de envío y monto, cada una con su contenido desplegable y su
**autorización directa** — que ofrece, sin exigir, registrar el medio del OK de Gerencia
(mail / WhatsApp / llamada / otro) y una observación de respaldo (`authorization_channel`
/ `authorization_note`, mig 078). La numeración permanente de las aprobadas no cambia.
**Envío con una devolución retomada activa:** al apretar «Enviar a aprobación» aparece un
modal con dos caminos —**enviar como corrección** de la orden devuelta del DD/MM
(`corrects_approval_id`, mig 081: Gerencia la recibe marcada como tal) o **como orden
nueva** sin vínculo—. Sin devolución retomada el envío es directo, sin popup. **Anular** vive discreta en el encabezado de cada orden
aprobada (motivo obligatorio; sólo sin pedidos — hoy es la única corrección posible de
una orden aprobada). **Órdenes devueltas:** bloque ámbar con chip, fecha de envío, monto,
comentario de Gerencia y **contenido desplegable** (los ítems con los que se había
enviado: cantidades, proveedor y precios), más la leyenda de si *retiene sus ítems* o ya
fue *retomada*. Dos acciones: **«Retomar esta orden»** —sólo mientras no se retomó— y
**«Eliminar el registro»**, que pide confirmación advirtiendo que se pierde el comentario
de Gerencia y que, si la orden todavía retenía sus ítems, los libera a la mesa de trabajo.
**El Nº de orden es
permanente:** una orden anulada conserva su número, no se reutiliza y las siguientes
continúan desde el último emitido — la secuencia queda con huecos y eso es correcto.

**Seguimiento (paso 5).** La numeración de pedidos **se reinicia en cada orden**
(mig 079): Orden 01 → Pedido 01, 02…; el identificador completo es **«Orden 0X · Pedido
0Y»** (`fmtPedidoFull`, en títulos de drawer, confirmaciones e impresión; dentro del
grupo de su orden alcanza "Pedido 0Y"). Cada pedido tiene la acción **«contenido»** que
despliega EN LÍNEA (sin modal) una tabla **agrupada por proveedor con su subtotal**
(así llega el material: el proveedor entrega en bloque), con designación · marca ·
cantidad · unidad · precio unitario · total por fila y el total del pedido al pie. La
tabla está **acotada a la izquierda** (no se estira al ancho del carril: los números se
leen cerca de la designación) y los subtotales usan la misma regla que el total —un
cancelado con devolución del dinero no suma. Cada pedido recorre etapas 100 % derivadas (`derivePedidoStage`):
**Pago** (confirmación "¿se respetó lo aprobado?" — camino rápido de un click, o registro
de **desvío** por ítem con una sola línea de ayuda: "Si el precio o el proveedor difieren
del aprobado, cargalos acá. El motivo es opcional."), **Facturas** (adjuntos asociables a
un ítem o al pedido; con uno ya avanza, y la factura **no es un bloqueo**: «Continuar sin
factura» pasa a Envío con confirmación explícita — `invoice_skipped_at`, mig 079 — y
cargarla después sigue siendo lo esperado), **Envío** (el plazo
se lleva a nivel de PROVEEDOR con sus ítems agrupados debajo — el proveedor entrega en
bloque; el plazo por ítem queda disponible para excepciones; cuenta regresiva, llegadas
parciales reversibles, resolución cancelado/devuelto con la única pregunta ¿hubo devolución
del dinero?) y **Listo**. La porción de stock de un tramo es la **segunda condición de
Envío** (mig 080): la tarjeta de la etapa muestra "llegada: X/N resueltos" y "reserva de
stock (N uni) · pendiente/reservada", y el drawer de Envío lleva el bloque **Reserva de
stock** con los checkboxes **reservada / entregada** y una **observación corta opcional**
(`stock_reserve_note`, guarda al salir del campo — `setSegmentStockReserve`; seguimiento,
no inventario). Un pedido **no pasa a Listo** (ni su chip a "Completado") mientras su
reserva no esté tildada como reservada; "entregada" es informativa y no bloquea (se
resuelve cuando exista Pañol). Un tramo **100 % stock**, que no genera pedido, sigue en la
sección "Reservas de stock sin pedido" con los mismos checkboxes. Todo es
corregible: deshacer el pago conserva los desvíos, eliminar un pedido devuelve sus ítems al
pendiente y un pedido pagado no se elimina sin deshacer el pago primero.

**Tarjetas de cabecera (compactas).** En Solicitud y Carga de precios la cabecera es UNA
sola fila de cuatro tarjetas del mismo alto, en este orden: **1. Avance** (según el paso:
"X de N ítems completos" con desglose, o "Avance de carga de precios" — "X de N con precio
cargado") · **2. Total** (según el paso, con "+ IVA": cotizado vigente + mejora acumulada
en Solicitud; total del paquete en Carga de precios) · **3. Actualización por índice CAC**
(§3.8; cada fila en UNA línea horizontal — mes + valor en columnas elásticas — y el
porcentaje grande en su PROPIA ZONA a la derecha, columna fija separada por un filete,
dimensionada hasta "+150%" con el estado debajo: nunca se cruza con los campos ni con la
leyenda "cotizado: …") · **4. Dólar de referencia** (tarjeta compacta con toggle Auto/Manual; en modo AUTOMÁTICO
incorpora el **gráfico de evolución del dólar** con selector de periodicidad diario /
semanal / mensual — `components/ui/charts/UsdRateChart`, serie fechada de
`lib/usd-rate.fetchUsdRateSeries`; en manual no hay gráfico, el valor es fijo). Los dos
avances (Solicitud y Carga de precios) usan la **misma tarjeta con barra de progreso**.
Debajo, el
**Top 5 por impacto pendiente** a ancho completo (sólo Carga de precios), y recién después
el área de trabajo — el objetivo es que el área de trabajo quede visible sin scroll.
ESTRATEGIA: sus indicadores viven dentro del paso (4.e). ÓRDENES: cantidad de órdenes,
proveedores involucrados y total aprobado/restante + `FlowPanel`. SEGUIMIENTO: pedidos por
etapa y caja pagada. RESUMEN: sin tarjetas (sus totales van al pie).

**Resumen (paso 6) — el registro de la plata que ya salió.** **REGLA DE UNIVERSO: sólo
entra lo PAGADO, más la porción de stock ya RESERVADA en Seguimiento.** Un tramo aprobado
sin pagar NO aparece (no hay "— sin pagar"): se confirma el pago en su pedido y entra solo;
la porción de stock entra al tildarse como reservada, con su plata en STOCK (VALOR) y caja
cero (un tramo 100 % stock sin proveedor se valoriza a su referencia indexada sellada —
muestra monto, no guión). **Un renglón por tramo**, agrupado bajo su ítem en orden
cronológico ("este cable se compró tres veces"). Cada renglón, en UNA sola línea:
**«Tramo N — Orden 0X»**, fecha de la orden y cuándo entró al registro
("23/08/26 — pagado 07/08/26"; en un renglón de stock, "— stock reservado 05/08/26"),
cantidad con partida
compra/stock (la EFECTIVAMENTE comprada, compuestos incluidos; si parte vino de un
compuesto, el desglose de procedencia va en tooltip: "5 directas + 1 de Llave
Combinación", y en la impresión como nota chica), proveedor (o "a referencia indexada"
en stock sin cotizar), **unitario
aprobado y total del tramo** (unitario × cantidad), la referencia indexada **compactada
en una línea** («base marzo 26: $106.055 → act. junio 26: $110.334 (+4%)»; el sello
completo con serie y coeficiente queda en tooltip, porque el índice ya está declarado en
la cabecera de la solicitud), mejora o sobrecosto del tramo, desvío de pago con su motivo
—separado por un borde propio: es plata gastada de más o de menos al pagar, NUNCA se
suma al desempeño— y caja / valor de stock. **Los totales al pie miden el MISMO universo**
que los renglones: cotizado original e indexado **de lo registrado** (no de la solicitud
entera — ese vive en la tarjeta de cabecera con su propia derivación), caja gastada
(pedidos pagados, con la regla de devolución), desempeño acumulado, desvío acumulado
separado, y devueltos con/sin devolución del dinero. **Convención de signo referida al RESULTADO** (regla de todo Compras B): un ahorro se
escribe **«+$175.538» en verde** y un sobrecosto **«−$123.790» en rojo**. La derivación
interna sigue midiendo COSTO (+ = sobrecosto, `resumen.ts`, que es lo que consume
Gerencia); la inversión es de display y vive una sola vez en `caseShared`
(`resultAmount` / `resultPct` / `resultCls`), consumida por el Resumen, los indicadores
de Estrategia, la Δ % de la tabla, el paquete y la tarjeta de cabecera. **No** aplica a
las comparaciones de PRECIO contra una referencia ("vs base −3,5%" en un slot), que son
posición de precio y se leen literalmente. Sin tarjetas ni gráficos; el signo
porta el significado (sobrevive impreso en B/N) y hay botón **Imprimir resumen** (A4
apaisado vía `openPrintWindow`, con anchos fijos por columna: CANT. dimensionada para
cinco dígitos más la unidad —la partida compra/stock y la procedencia bajan a renglones
chicos—, y el ancho liberado va a ÍTEM / TRAMO para que una designación larga entre en
dos o tres renglones; suma de anchos = 100 %, una sola hoja de ancho). Un tramo
enteramente de stock imprime "—" en APROB. UNIT. y TOTAL APROB. porque no tiene snapshot
de compra (caja 0): su valor va en STOCK (VALOR). La derivación es 100 % pura en
`resumen.ts` (`deriveCaseResumen`) — el mismo dato tipado queda disponible para Gerencia
sin depender de la UI de Compras B.

**Exports** (`lib/comprasExport`): los botones PDF/Excel del breadcrumb exportan **lo del
paso activo** — en Solicitud, sólo categorías + numeración + designación + cantidad pedida
+ unidad (sin proveedores, precios ni estados); en Carga de precios, el paquete con
cantidad, precio cotizado, marca y proveedor de referencia (sin columnas de proveedor
1/2/3, apto A4 vertical para anotar a mano); en el resto de los pasos, la planilla
completa (del snapshot inmutable si el caso está aprobado). Además: PDF por orden, PDF por
pedido y la impresión del Resumen.

**Realtime:** canal `compras-b-case-${caseId}` sobre ocho tablas
(`purchase_line_messages`, `purchase_line_message_attachments`, `purchase_approvals`,
`purchase_approval_lines`, `purchase_orders`, `purchase_order_items`,
`purchase_order_arrivals`, `purchase_order_invoices`), filtrado por caso, con debounce de
400 ms y **reload acotado** vía `getCaseData` — nunca refresh global. Fallback de firma
barata cubriendo las mismas tablas.

**Errores de servidor.** Ninguna server action de Compras B devuelve `error.message` crudo
a la UI: el detalle técnico (SQL/PostgREST/Storage) va al log del server vía
`lib/dbError.ts` y al banner llega un mensaje breve en lenguaje de usuario.

**Pendiente:** la **autorización urgente** sigue sin entrada en la UI (quedó en
`FlowPanel`, fuera de uso; rediseño diferido). La **memoria de cotización por producto**
está analizada y sin implementar (`docs/analisis_memoria_cotizacion.md`). Smoke del usuario
en los 3 temas sobre las últimas tandas (flujo completo de devolución: retención,
contenido de la devuelta, retomar una sola vez, cartel al pie y envío como corrección;
obras agrupadas por procedencia, N órdenes en espera, error inline del envío, reserva de
stock en Envío con observación, Resumen sólo con lo pagado + stock reservado, contenido del
pedido por proveedor, marcador de menor plazo, impresión del Resumen, tarjeta CAC; regla de
mínimo en compuestos, cancelados que vuelven al saldo, numeración de pedidos por orden,
continuar sin factura).

### 2.5 Gerencia — parcial

**Código:** `app/dashboard/gerencia/**` · Ruta `/dashboard/gerencia`

Shell de tres columnas (`GerenciaClient`): áreas → lista de proyectos → dashboard, con modo
foco, espejo local optimista de las colecciones de compras y recarga acotada del caso. Las
áreas del panel son inicio, OT privada, OT pública, Compras B, obras y archivo. La columna
de áreas es una superficie `bg-surface` y el ítem activo (área, obra en la lista, nivel o
estrategia) lleva la regla de acento de 2,5 px con `animate-navglow` + `bg-nav-on` y texto
`text-accent-ink`, el mismo patrón de selección de OT y Compras B.

**Capa visual.** El área consume únicamente tokens semánticos (cero supresiones en
`lint:criterio`). Las tarjetas son superficies neutras (`bg-surface-2` / `border-line`); el
color identifica cada segmento del precio con un punto y con el borde izquierdo de la
cascada: Materiales = `--accent`, M.O. = `--mdo` (par canónico app-wide), Beneficio
Materiales = `--info`, Beneficio General = `--info-violet`, y los ajustes ad hoc ciclan
`--warn`, `--accent-deep`, `--bar-fill` y mezclas `color-mix` de info / violeta / mdo con
`--bg`. Inputs y selects con el tratamiento denso de `lib/ui-classes` (`bg-inset`,
`border-line-2`, foco en acento). Los chips de estado de la solicitud replican los tonos de
`caseShared.CASE_STATUS_CHIP`; el chip «Fijado» usa el violeta de `info-violet` como en
Compras B; ahorro / sobrecosto se leen con `text-pos` / `text-neg`, la misma señal que el
resultado en Compras B. Botón de aprobar con el combo CTA (`bg-cta-bg` + tilde en acento);
devolver en `warn-soft` y consulta técnica en `info-soft`. El ranking de rubros lleva el
líder en acento y el resto en `bg-bar-fill`. Pendiente: smoke del usuario en los 3 temas.

Dos dashboards:

- **`ProjectDashboard`** — dashboard ejecutivo del presupuesto de una revisión: costo
  directo de materiales y mano de obra, estadísticas por nivel, beneficios y ajustes
  porcentuales editables, composición por rubro y gráficos. Es cómputo local sobre props:
  no usa server actions y los ajustes se persisten en `localStorage`. Lleva un botón
  flotante «Asistente IA — próximamente» que no hace nada (placeholder).
- **`ComprasBApprovalDashboard`** — aprobación de **órdenes de compra**: se scopea al
  subconjunto de líneas de la orden en revisión, compara las cuatro estrategias, y aprueba
  (snapshot + número de orden + dólar del momento) o devuelve con comentario. Con **varias
  órdenes en espera** (mig 080) las lista todas arriba —fecha de envío · tramos · monto a
  caja de la propuesta que llegó— y se elige cuál abrir; la resolución sigue siendo de a
  una, pero ninguna queda invisible. Si la orden entrante es la **corrección** de una que
  esta misma área devolvió (mig 081) lo dice arriba, con la fecha de la devuelta y el
  comentario con el que se había rechazado. Sin orden pendiente muestra el resumen
  congelado de las órdenes vigentes.

**Realtime:** canal `gerencia-purchase-approvals` sobre `purchase_approvals` con debounce de
500 ms; a diferencia del resto, dispara `router.refresh()` global y **no tiene fallback
poller**.

**Lo que falta:** el área **no tiene el tren de estados de la revisión**, que es su pieza
principal pendiente. No tiene `actions.ts` propio: consume las de Compras B. La consulta de
detalle técnico que emite Gerencia (`createConsultation`) se ve en la Estrategia de Compras
B, no en OT. Deuda de layout: las alturas del shell restan un topbar de 3 rem que ya no
existe (`min-h-[calc(100vh-3rem)]`), sin efecto visible porque el `main` del `AppShell`
scrollea igual.

### 2.6 Áreas declaradas sin construir

**Pañol** y **Técnicos de Obra** están en la config de navegación como deshabilitadas, sin
pantalla ni datos.

---

## 3. Modelo de datos y flujos canónicos

### 3.1 Cómputo y estados de la revisión

Un **proyecto** tiene **revisiones** (`budget_revisions`); cada revisión tiene **niveles**
(`budget_levels`) y **tipologías** (`budget_typologies`), y el cómputo son los
`budget_items` colgados de una tipología dentro de una **sección de cómputo** de la revisión
(`budget_revision_compute_sections`, propiedad de la revisión, no del template). El total se
arma con el motor nivel × tipología: cada ítem multiplica por el multiplicador de su
tipología y el de su nivel.

Los estados vigentes de una revisión (`lib/constants.ts`) son `borrador`,
`en_revision_gerencia`, `observada`, `aprobada_para_enviar`, `enviada_cliente`,
`aceptada_cliente`, `rechazada_cliente`, `reemplazada` y `cancelada`, más un set legacy
anterior a la migración 015 que se conserva por compatibilidad de datos. Los editables son
borrador, observada y en revisión de gerencia; el resto queda **lockeado en DB** por el
trigger de bloqueo.

Compras B se habilita sólo con la revisión `aceptada_cliente`, y muestra como preview de
sólo lectura las `aprobada_para_enviar` y `enviada_cliente`.

**Punto abierto:** de todas las transiciones sólo está montada en UI **"Enviar a Gerencia"**
(footer del panel Resumen de OT). `requestRevisionChanges`, `approveRevisionForClient`,
`markRevisionSentToClient`, `markRevisionAcceptedByClient`, `rejectOrCancelRevision`,
`recotizarRevision` y `createReplacementRevisionFromAccepted` existen como server actions sin
pantalla. Los tests E2E que necesitan avanzar una revisión conducen esas transiciones a
nivel de datos con service-role.

### 3.2 Compuestos y recetas

- `catalog_items.kind` distingue `simple` de `composite`.
- `catalog_item_recipes` son las **recetas** de un compuesto (`composite_item_id`, `name`,
  `is_default`, `state` borrador→pendiente→listo, `created_by_role`).
- `catalog_item_components` son los **componentes** de una receta (`quantity`, `brand_text`,
  `brand_locked`, `supplier_id`, `supplier_locked`, `display_order`,
  `selected_supplier_price_id`, `selected_recipe_id`).
- `budget_items.recipe_id` es el **pin explícito** de la receta efectiva en una revisión.

**Cálculo.** `_compute_recipe_impl` es la función PL/pgSQL recursiva (cap de profundidad 5)
que resuelve el precio. Por componente simple usa `selected_supplier_price_id` si sigue
vigente y matchea los locks de marca/proveedor; si no, cae al más barato por unidad base con
la regla de competencia de §3.3. Por componente compuesto anidado recursa por
`selected_recipe_id ?? is_default`. Devuelve total, `components_resolved` en jsonb,
`missing_count` e `is_ready`, con `price_state` por entrada. **El `price_state` de un anidado
propaga el peor estado real de su sub-árbol**, no un valor nominal.

Las tres RPC públicas delegan en esa misma función, con paridad exacta de números, y **no
son caché**: leen la fuente viva en cada llamada. El invariante de performance es
**compuestos en un round-trip** — está prohibido el patrón RPC-por-receta en loop
(`MASTER_PLAN` §11).

**Roles.** La **estructura** (componentes, cantidades, anidados) es de OT. El **precio y la
marca** de componentes existentes son de Compras. Compras puede **duplicar** una receta sólo
para cambiar marcas (`duplicateRecipeForPricing`, que estampa `created_by_role='compras'`);
la copia nace con marcas desbloqueadas y estructura congelada.

**Marca fija (brand lock).** OT fija la marca de un componente (`brand_locked` +
`brand_text`); con marca fija el cálculo sólo considera precios de esa marca y, sin precio de
esa marca, el componente queda "Sin precio". Se respeta en tres capas: la función de cálculo,
el anotado de la cascada y el chequeo de "tiene oficial" al armar solicitudes.

**Cascada.** `getRecipeCascade` y `buildRecipeTree` son wrappers finos sobre
`compute_composite_cascade`, que devuelve el árbol anotado completo en un round-trip
(designación, kind, cantidad, `isOfficial` por hoja respetando brand lock,
`selectedSupplierPriceId`, hijos recursivos). El cliente no camina el árbol en JS. La
estructura es readonly desde Compras: lo editable son precios, marcas y selección.

**Snapshot de receta en pedidos.** Cada `price_request_item` de un compuesto guarda
`recipe_id_snapshot`: el árbol que Compras ve en el pedido se construye con esa receta y no
con la viva del budget_item, así que si OT cambia la receta después de solicitar, el pedido
sigue mostrando la original. Un mismo compuesto con dos solicitudes de recetas distintas
produce dos tarjetas separadas. Snapshot nulo cae al `recipe_id` vivo.

### 3.3 Precios: madurez, caducidad y competencia

**Fuente única:** `lib/priceMaturity.ts` (catálogo de estados) + `lib/priceAging.ts`
(envejecimiento y competencia). La resolución es **read-time sobre datos vivos**, sin caché.

Un precio con origen `oficial` **envejece por el reloj**:

| Estado visible | Condición | ¿Compite por menor precio? |
|---|---|---|
| **Actualizado** (`oficial`) | edad ≤ T1 | Sí |
| **Proyectado** | T1 < edad ≤ T1+T2 | Sí, con el precio × coeficiente |
| **Desactualizado** | edad > T1+T2 | No — se muestra como referencia de riesgo |
| **Manual OT** (`manual_ot`) | cargado por OT sin validar | No |
| **Sugerido** | referencial (no implementado en V1) | No |
| **Sin precio** | sin monto | No |

Entre los que compiten gana el **menor precio**. Esto reemplaza el criterio "oficial-first":
un oficial viejo ya no gana por ser oficial. `is_min_price` queda como pista ★ ("oficial más
barato"), no como autoridad de competencia.

**T1, T2 y el coeficiente son configurables por organización** en
`org_price_aging_settings`, con default IEC **30 / 90 / 1.0** — es decir Desactualizado a
partir de los 120 días. El coeficiente es monótono ≥ 1 (sólo sube) y hoy está en **1.0 como
placeholder parametrizado**, así que no altera ningún total: lo que cambia con la edad son
las etiquetas y quién gana la competencia. La tabla es la autoridad y la lee el server; el
default de `lib/priceAging` es el fallback del cliente hasta que exista el panel de OT que la
edite.

`desactualizado` es una madurez **derivada**: vive en la capa de madurez y nunca en
`supplier_prices.source`.

**Madurez de un compuesto: sólo 3 estados** (`compositeState`, recursivo sobre todas las
hojas):

- **Actualizado** — TODOS los componentes en oficial vivo, con el aging ya aplicado.
- **Sin precio** — TODOS los componentes sin precio.
- **Incompleto** — cualquier otra mezcla, incluido "todos con precio pero alguno
  Proyectado / Desactualizado / Manual OT / Sugerido".

La única forma de no ser Incompleto es la homogeneidad: un compuesto no puede verse más
fresco que sus componentes. Rige en todas las vistas (Análisis de OT, lista y cascada de
Compras A, árbol de Solicitudes, Compras B y Gerencia).

**Precio borrador.** Compras puede cargar un precio informal por ítem de solicitud
(`price_request_items.draft_*`): no escribe `supplier_prices`, no crea oficial, no cuenta en
la cobertura del catálogo y **muere en su cotización**. La madurez del ítem se sigue
derivando del precio referenciado, así que un borrador no rejuvenece un Proyectado ni un
Desactualizado.

**Historial.** `item_price_min_weekly` guarda el muestreo semanal del menor precio comparable
por ítem. La semana en curso se computa viva; las pasadas quedan congeladas ahí. La escritura
es best-effort y defensiva.

### 3.4 USD contra el dólar vivo

**El valor ACTUAL del oficial se pide SIN CACHE** (`fetchOfficialUsdRate`: `cache:
'no-store'` + timeout corto; el fallback de argentinadatos, también sin cache). Bug
2026-08-25: con `next: { revalidate: 3600 }` el fetch-cache de Next servía
stale-while-revalidate y, con revalidaciones en background fallando en silencio en un
server local de larga corrida, la cotización quedó clavada días en un valor viejo — los
ítems USD convertían contra un dólar vencido sin señal. La serie histórica del gráfico
sí se cachea 1h (para una curva, la hora de atraso es irrelevante).

**Sólo se persiste el monto en USD.** El peso se deriva siempre de la **tasa oficial vigente**,
que vive en `org_usd_rate` (cache DB de dolarapi/argentinadatos, refrescada aproximadamente
cada hora por `lib/usdRateLive.getLiveUsdRate` desde las páginas). Convierten con esa tasa el
display de Compras A, la competencia por menor precio, la RPC de compuestos y el ARS cacheado
de `budget_items` en revisiones no congeladas — este último re-derivado por un trigger cuando
la tasa cambia. `supplier_prices.usd_rate` queda como **referencia histórica y fallback**; no
se eliminó.

Los formularios de Compras A no piden la cotización a mano: muestran la oficial vigente y el
server la persiste como referencia. Los montos USD se muestran siempre con dos decimales
(el ARS va entero).

**Madurez USD: sólo 2 estados** — Actualizado (edad ≤ T1+T2) → Desactualizado. Nunca pasa por
Proyectado ni recibe el coeficiente, porque el dólar ya ajusta el peso y sería doble ajuste.
El reloj cuenta desde la última edición del monto en USD; mover el dólar **no** lo reinicia.

**Única excepción — congelamiento comercial:** al enviar la revisión al cliente se captura y
congela el dólar en `budget_revisions.usd_rate_at_send`, y la revisión congelada muestra el
chip "Dólar ref.". En Compras B, cada orden aprobada congela además el dólar de su momento.

> **Ventana conocida (preexistente):** `final_quote_price` se calcula al APROBAR pero los
> ítems siguen vivos hasta ENVIAR. Si el dólar o cualquier precio se mueve entre esos dos
> pasos, el número aprobado y los ítems congelados pueden diferir.

### 3.5 Solicitudes de precio OT ⇄ Compras A

**Modelo:** `price_review_requests` (cabecera: proyecto, revisión, `request_type`
`revision`|`composition`, `recipe_id`, status, `target_date`, `is_urgent`,
`compras_opened_at`) y `price_request_items` (ítem pedido, con `unit_symbol_snapshot`,
`brand_snapshot`, `brand_locked_snapshot`, `recipe_id_snapshot`, `asked_*`, `draft_*`,
read-state por rol, resolución y supersede).

**Resolución por identidad estricta (DB, fuente de verdad).** El trigger
`resolve_price_requests_for_official` (mig 029) corre AFTER INSERT/UPDATE sobre
`supplier_prices`: al insertarse un precio `oficial + active`, cierra los
`price_request_items` abiertos que coinciden en `catalog_item_id` + unidad o formato
efectivo + marca. Un `brand_snapshot` vacío es un pedido genérico y lo cierra cualquier
marca. **Este trigger no se toca.**

**Carga de un oficial** (`addSupplierPrice`): inserta el precio y deja correr el trigger;
lee qué `price_request_items` quedaron con `resolved_supplier_price_id` y devuelve esos
`resolvedItemIds` exactos; pinea los `budget_items` respetando los estados lockeados; aplica
una idempotencia de ~10 s contra doble-fire; y recalcula el rollup de las cabeceras tocadas.
El reflejo optimista marca **exactamente esos ids**, no por `catalog_item_id`.

**Marca pedida y variante.** La marca pedida viaja como `brand_snapshot` (con
`brand_locked_snapshot` sólo en componentes de receta). En el drawer de Compras el alta de
precio la prefija en sólo lectura —es la identidad por la que el trigger cierra el pedido—;
Compras carga el oficial de esa marca (el trigger resuelve normal) o tilda "asignar variante
(otra marca)": entonces el precio se inserta como un oficial más, **sin huella de variante** en
`supplier_prices`, la action resuelve el ítem manualmente, pinea el budget_item solicitante y
propaga a los hermanos de la misma revisión con igual designación normalizada y marca actual
igual a la pedida. La variante está habilitada para ítems simples y **no** para componentes
de receta, cuya marca fija vive en el catálogo.

**Vista en OT.** La pestaña Solicitudes del panel Solicitud de precio agrupa los ítems
enviados en **globos** (un globo = una `price_review_request`), con fecha de envío,
`target_date` con aviso de atraso, estado de workflow y contadores. Los componentes de un
compuesto se agrupan bajo él por `recipe_id_snapshot`. OT lee, responde el hilo y puede
cancelar.

**Cancelar desde OT es una señal, no una cancelación directa.** OT emite una *solicitud de
cancelación* que Compras ve y decide (puede haber cargado precios y querer cerrar igual). La
intención viaja como mensaje-marcador del hilo, que no se muestra en la conversación.

**Etiqueta de estado = sólo madurez.** El workflow de la solicitud (pendiente/resuelto,
contadores) queda fuera de la columna Estado tanto en OT como en el árbol de Solicitudes.

**Señal de "modificado por OT".** En Compras A el violeta marca los campos accionables que
OT cargó o modificó a mano —marca, unidad y precio—, por dos vías que se suman: delta contra
el oficial del que deriva, y `current_source = 'manual_ot'`. Nunca se tiñe la fila entera.
El criterio vive en un solo lugar (`diffsForGroup`).

### 3.6 Compras: Obra → Solicitud de compra → Orden de compra → Pedido

Éste es el vocabulario canónico de Compras B. Los nombres internos de tabla quedaron con el
sentido viejo y **no se renombran** porque sería un refactor sin valor funcional; la UI es
coherente:

| Concepto de UI | Tabla | Nota |
|---|---|---|
| **Obra** | `projects` + `budget_revisions` | La revisión `aceptada_cliente` habilita la compra. |
| **Solicitud de compra** | `purchase_cases` (+ `purchase_case_lines`, `purchase_case_line_origins`) | Nombre interno viejo: nació como "caso". Numerada por `request_number`, única por `(revision_id, request_number)`. |
| **Tramo** | `purchase_case_line_segments` | La **unidad de compra**: N por línea. Se cotiza, se aprueba y se paga por tramo. |
| **Orden de compra** | `purchase_approvals` (+ `purchase_approval_lines`, `purchase_approved_items`) | Es la entidad **nueva**: lo que Gerencia aprueba. Se compone de **tramos**. |
| **Pedido** | `purchase_orders` (+ `_items`, `_arrivals`, `_invoices`) | Nombre interno viejo: la tabla se creó cuando "orden" significaba pedido al proveedor. |

**1 · La planilla congelada.** Al crear la Solicitud, `caseFreeze.ts` **explota los
compuestos** recursivamente (recorrido en memoria con fetch bulk por profundidad, sin
RPC-por-receta), aplica los multiplicadores, **consolida por identidad** (catalog_item +
marca; los manuales por descripción normalizada) y congela una fila por identidad en
`purchase_case_lines`, con la referencia cotizada y su madurez real al momento. La
trazabilidad de qué budget_item directo o qué compuesto aportó cuánto y con qué precio queda
en `purchase_case_line_origins`. Una línea sin precio no aporta al total y la brecha queda
visible. La marca exigida viaja a la línea en `brand_locked`.

Es un **snapshot declarado**: la planilla no se recalcula sola. El pin de precio se resuelve
con la regla de competencia de §3.3, con lock de marca y proveedor, y el USD por tasa viva.

**2 · El TRAMO, unidad de compra (mig 069).** Un tramo **existe sólo si se asignó
cantidad** en el paso 1 (Solicitud): asignar crea el tramo, quitar la asignación lo
elimina y la cantidad vuelve al saldo derivado (una línea sin tramos es la bolsa sin
asignar; el congelado no crea tramos automáticos). Una línea se compra en **N tramos
sucesivos**, que pueden estar separados por meses. Un tramo lleva su cantidad partida en
`qty_stock` (se cubre con stock, no sale de caja) y `qty_buy` (se compra) — **conviven en
el mismo tramo**, no son tramos distintos. Mientras está en cotización su coeficiente de
índice es **vivo** (no se persiste; lo gobierna la tarjeta de índice de la solicitud) y se
**sella al enviarlo a aprobación** (mig 070, ver §3.8). **La cantidad se decide antes de
cotizar**, nunca después de aprobar.

**Tramos DURMIENTES y reparto por compuesto (mig 076).** Un tramo con cantidad 0 es
DURMIENTE: retiene las cotizaciones cargadas (marcadas heredadas sin validar) para que
editar la cantidad nunca destruya trabajo; no participa del paquete ni del envío, y si no
tiene cotizaciones se elimina directamente. `purchase_case_segment_composite_shares`
registra qué parte de la cantidad de cada tramo proviene de cada compuesto armado en la
bolsa (el resto es cantidad suelta); la fusión de tramos (`mergeQuotingSiblings`) suma los
repartos en el sobreviviente.

**El STOCK es parte del tramo (T5, mig 072).** Es una cantidad **declarada** al asignar
(sin módulo de inventario, sin descuento de existencias) que consume saldo igual que la
compra. Se declara en la celda de asignación de la Solicitud: toggle "usar stock" + casilla
de cuánto de la cantidad asignada sale de stock. Su
**valorización sigue el ciclo vivo/sellado del coeficiente**: vivo sin proveedor → referencia
indexada; vivo con proveedor elegido → el precio de ese proveedor (cambiarlo mueve el valor
al instante); al enviar → se sella en `stock_unit_value_ars`; devuelto/anulado → se descarta;
pagado → inmutable. **CAJA vs VALOR:** monto a caja = `qty_buy × precio elegido` (el stock
aporta CERO); valor del tramo = cantidad total × valor unitario. En la celda del Elegido
conviven etiquetados ("caja:" / "stock:") y **nunca se suman**. Un tramo enteramente de
stock recorre el mismo circuito (cotizar → enviar → aprobar) con caja cero, **sin exigir
proveedor**: puede cotizarse para valorizarlo mejor, pero si no se cotiza se valoriza a la
referencia vigente indexada y el envío procede igual (sólo la cantidad a comprar > 0 exige
proveedor — ahí sí se gasta plata). Su orden se aprueba sin snapshot de compra (no hay
compra que congelar); como no genera pedido, su reserva aparece en Seguimiento en la
sección "Reservas de stock sin pedido", con los mismos checkboxes. En un pedido, la
porción de stock del tramo es una línea de **reserva** marcable (reservada/entregada,
mig 075).

Al asignarse un tramo nuevo sobre una línea que ya tuvo tramos, el nuevo **hereda los
proveedores y sus precios** del último tramo con cotizaciones, en estado *heredado sin
validar* (mig 071): atenuados e itálicos en el slot, con la antigüedad visible en la fila
("cotizado hace N meses", contada desde `price_date`, que viaja intacto en la copia). La
**selección no se hereda** — la decisión de compra es la decisión del tramo. Un heredado se
valida confirmándolo (un click, no cambia precio ni fecha) o escribiendo un precio encima
(pasa a cotización de este tramo, con fecha nueva); también puede eliminarse. Mientras haya
heredados sin validar, el tramo **no puede enviarse a aprobación** (botón bloqueado con el
motivo + revalidación server-side) y las reglas automáticas no los eligen.

Lo que **no** se persiste: el **estado del tramo** (En cotización / En revisión / Orden NN /
Cerrado) y el **saldo pendiente** de la línea (`qty_total − Σ tramos comprometidos`) se
derivan en `segments.ts`, igual que el estado del pedido. Un ítem está completo cuando su
saldo llega a cero. Sólo puede haber **un tramo en cotización por línea** a la vez: si una
devolución o anulación liberara un segundo, se **fusionan** (`mergeQuotingSiblings`:
sobrevive el de más cotizaciones y absorbe las cantidades del otro — un solo paquete en
armado por solicitud).

En la planilla de precios, un ítem del paquete se lee en **una fila** (la de su tramo en
cotización); el historial de tramos resueltos se despliega subordinado bajo el ítem en la
Solicitud, y la radiografía completa vive en el Resumen.

**3 · Cotizar y elegir.** Compras carga hasta tres opciones **por tramo**
(`purchase_quote_options.segment_id`, en el paso 2 — sólo precios) y ELIGE en el paso 3
(`purchase_item_selections.segment_id`): manual con click en la opción (NO fija) o con los
botones automáticos. **Fijar es un gesto aparte** (`setSelectionFixed`, columna propia):
protege la elección de los botones (`fixed_manually` + `fixed_by`/`fixed_at`); el motivo es
opcional y sólo se ofrece, como chip discreto, cuando el fijado queda en sobrecosto.
Cotizar **no** persiste nada del índice: el tramo sigue vivo y su referencia se mueve con
la tarjeta.

**4 · Pedir aprobación.** "Solicitar aprobación de orden" crea una **Orden de compra** en
estado `review` con el subconjunto de **tramos** elegidos, que quedan **lockeados** (sus
slots y su selección no se editan, ni por UI ni por API; el chat y la nota siguen activos, y
los otros tramos de la misma línea siguen vivos). En esa misma transición de envío se
**sella el coeficiente de índice** de cada tramo del subconjunto (código, modo, mes base,
mes aplicado y el valor de índice de ambos extremos — mig 070): Gerencia revisa un número
que no se mueve mientras decide. La DB garantiza **una sola orden en revisión por
solicitud** (índice único parcial).

**5 · Gerencia decide.** Aprobar sella `approved`, asigna el **número de orden en ese
momento**, la fecha y el **dólar del momento**, y congela un ítem por **tramo** en
`purchase_approved_items` — con `quantity_approved` = la cantidad a comprar del tramo, no la
línea entera — bajo el trigger de inmutabilidad (los tramos enteramente de stock no generan
snapshot: no hay compra que congelar). En el bloque de decisión, cuando la orden lleva
stock, Gerencia ve el **monto a caja a autorizar** y el **valor de stock aparte** ("no sale
de caja"), nunca sumados. Devolver la deja `returned` con comentario,
libera los tramos y **descarta su sello** (índice + valor de stock: vuelven a vivos,
gobernados por el vigente). Anular (`annulled`) sólo es posible si la orden no tiene
pedidos, exige motivo y devuelve los tramos a vivos, también descartando el sello; el
snapshot queda como historial. Todos los consumidores filtran por órdenes `approved`.

**6 · Pedir al proveedor.** Sobre una orden aprobada se generan **Pedidos**
(`purchase_orders`), posiblemente multi-proveedor. **Lo aprobado se compra completo** (T6):
se eligen QUÉ ítems van a cada pedido, nunca cantidades — cada ítem va por su pendiente
entero, calculado server-side. No existe repartición posterior a la aprobación: para
comprar menos se anula la orden, el tramo vuelve al saldo y se rearma antes de cotizar. Las
**entregas parciales del proveedor** (llegadas) son otro circuito y siguen intactas. Un
pedido se nombra por su contenido. La primera orden aprobada lleva la solicitud a estado
`tracking`.

**7 · Ejecutar el pedido.** El estado del pedido es **derivado**, nunca almacenado como
doble verdad: Creado → Pagado → Llegó parcial → Completado, a partir de `paid_at` y de las
llegadas (`purchase_order_arrivals`, siempre reversibles). Al pagar se confirma si se
respetó lo aprobado; si no, el **registro de desvío** por ítem (mig 073) guarda precio real
(`real_unit_price_ars`), proveedor real y motivo opcional (`reprice_reason` +
`reprice_reason_text` — disponible, nunca exigido). El desvío es una **línea propia,
separada**: el desempeño de compra se mide sobre el precio APROBADO y el desvío nunca se le
suma ni se le mezcla (en el Resumen es la card "Desvío de pago"; el dato tipado para
Gerencia es `orderDeviationTotal` / `deriveSegmentPaidDeviation` en `ordersShared`). Las
facturas se adjuntan al pedido o a un ítem concreto. El costo real acumulado
(`orderRealTotal` = Σ cantidad × precio real ?? aprobado) alimenta el Resumen de compra y
**excluye** los cancelados/devueltos con devolución del dinero (`cancel_refunded = true`;
false o null legacy siguen sumando: la plata se gastó). Todo el circuito compara **netos**
(el renglón de material, nunca el total de factura): el único cartel "+ IVA" del área vive
en el total principal de la cabecera del caso, y no se repite. El registro de desvío no
abre ninguna vía para modificar el tramo pagado: vive en `purchase_order_items`; el sello
del tramo y el snapshot aprobado siguen inmutables.

**Estados de la solicitud.** `pending_pricing` significa "trabajando"; `tracking`, "tiene al
menos una orden aprobada" — el lock es **por tramo, nunca global ni por línea**, así que una
línea con un tramo cerrado y otro en cotización sigue trabajable. Sólo `closed` y `superseded` bloquean la planilla entera.
`strategy_review` y `strategy_approved` son **legacy**: quedaron del flujo de aprobación del
caso completo y ya no se escriben.

> **Columnas legacy que sobreviven:** `purchase_orders.real_total_ars` (diferencia
> simplificada por pedido, reemplazada por el reprecio por ítem) sigue escribiéndose desde
> `updateOrderMeta` y se usa como fallback de impresión cuando no hay reprecio.
> `purchase_orders.real_supplier_id`/`real_supplier_name` (proveedor real a nivel pedido)
> quedaron como fallback del proveedor real **por ítem**. `budget_item_id` en options,
> selections y approved items es nullable legacy: la clave real es `line_id`.
> `purchase_tracking_events` quedó sólo como log de reapertura.

### 3.7 Comunicación entre áreas y tiempo real

**Ley permanente:** toda comunicación y todo estado que cruza áreas viaja **en vivo**
(`CRITERIO` §8, `MASTER_PLAN` §11). Un módulo nuevo nace en vivo.

Hay dos hilos de consulta, con el mismo componente compartido `components/ui/ConsultaThread`
y el mismo patrón:

| Hilo | Tabla | Adjuntos | Lados |
|---|---|---|---|
| Por **ítem de solicitud de precio** (Compras A ⇄ OT) | `price_request_item_messages` | `price_request_item_message_attachments`, bucket privado `consulta-adjuntos` | Compras escribe y adjunta desde el drawer del pedido; OT lee, responde inline en su pestaña Solicitudes y abre adjuntos (no adjunta). |
| Por **línea de la planilla** (Compras B ⇄ OT) | `purchase_line_messages` | `purchase_line_message_attachments`, mismo bucket | Compras B escribe y adjunta desde la fila; OT tiene una **pestaña espejo** (`ComprasBThreadsPanel`, botón "Compras B" en la topbar de la revisión) con las consultas primero y buscador para iniciar hilo en cualquier línea. |

**No leídos.** El read-state se persiste por lado (`last_read_compras_at`/`last_read_ot_at` en
`price_request_items`; `last_read_compras_b_at`/`last_read_ot_at` en `purchase_case_lines`) y
el no-leído se **deriva read-time** comparando contra el último mensaje del otro lado. El
ícono de consulta respira en color novedad con contador y se apaga al abrir, con sellado
optimista. El contador cuenta **sólo los mensajes del otro lado**, no el total del hilo.

**Realtime.** Las tablas publicadas en `supabase_realtime` son `supplier_prices`,
`catalog_item_components`, `catalog_item_recipes`, `price_review_requests`,
`price_request_items`, `price_request_item_messages`,
`price_request_item_message_attachments`, `purchase_line_messages`,
`purchase_line_message_attachments`, `purchase_approvals`, `purchase_approval_lines`,
`purchase_orders`, `purchase_order_items`, `purchase_order_arrivals` y
`purchase_order_invoices`.

El patrón de suscripción es uniforme: canal **scopeado** por entidad activa (revisión, caso,
compuesto), filtro por ids vigentes, **debounce de 400 ms** y recarga —acotada donde existe
(`reloadCase`), `router.refresh()` donde no—. Mientras el canal está caído entra el
**fallback barato** de `lib/realtimeFallback`: firma mínima scopeada a los ids relevantes,
backoff 30 s → ×2 → cap 5 min, pausa con la pestaña oculta, refresh sólo si la firma cambió
y `dispose()` inmune al `CLOSED` tardío. Nunca un `setInterval` que re-ejecute la página por
reloj.

**Pendiente:** la prueba funcional del realtime con **dos sesiones reales contra el hosted**
sigue sin hacerse.

### 3.8 Indexación de la referencia congelada (Compras B)

La referencia de una solicitud (`purchase_case_lines.ref_*`) es un snapshot que **no se toca
nunca**. Lo que envejece se resuelve con una **función**, no con un dato nuevo encima:

```
referenciaVigente = precioCongelado × coeficiente
coeficiente       = índice(mes aplicado) / índice(mes base)
```

**Fuente única:** `lib/priceIndex.ts` (módulo puro). Escalón mensual; sin progresión diaria,
sin mes de gracia y **sin extrapolar**: si el mes pedido no está publicado se usa el último
mes publicado anterior y se reporta el atraso (misma degradación que la tasa viva de
`lib/usdRateLive`). Sin mes base, sin serie o sin el valor del mes base, el coeficiente es
**1,00 exacto** y la UI dice por qué — nunca se adivina un número.

**Serie:** `price_index_values` (mig 068) — una fila por `(organización, código, mes, origen)`.
`auto` y `manual` conviven para el mismo mes; el modo activo de la solicitud decide cuál
gobierna. RLS por organización y publicada a realtime.

**La tarjeta (compacta).** "Actualización por índice CAC · Materiales", una de las cuatro
tarjetas de cabecera (§2.4), carga manual y sin alternativas en la interfaz de Compras B
(sin selector de código, sin Auto/Manual, sin "Traer automático" — el cliente ICC se
conserva en el repo para los proyectados). Los dos extremos usan el MISMO patrón de
interacción, alineados: mes (input month) + valor del índice contiguos, para el mes base y
para el aplicado (`purchase_cases.applied_index_month`, mig 076; null = mes corriente).
**Mes base cotizado vs aplicado:** el cotizado (derivado de `budget_revisions.emitted_at`)
es dato fijo; el aplicado (columna `base_index_month`) por defecto es el cotizado y puede
cambiarse explícitamente — cuando difieren, ambos quedan visibles (el cotizado atenuado).
El porcentaje grande se calcula en vivo como (aplicado ÷ base − 1) × 100; el aviso de
estado ("índice sin actualizar hace N meses", falta de dato) va AL LADO del porcentaje,
separado por guion — sin leyenda "Índice al día · carga manual". Si falta un valor: guion
y motivo, nunca "0%". Un **botón de consulta** abre la fuente en pestaña nueva; la URL es
editable desde la tarjeta y se guarda por organización (`org_index_settings.consult_url`,
mig 077; default `cifrasonline.com.ar/indice-cac`). Cambiar cualquier valor recalcula
toda la planilla al instante; el mes aplicado elegido gobierna también el sellado del
envío. En el resto de la app la actualización se lee como texto (`indexUpdateLegend`) con
el coeficiente numérico sólo en tooltip, y los meses van con nombre (`fmtMonthAr`).

**Códigos vigentes:** `CAC_MATERIALES` (CAMARCO, carga manual) e `ICC_MATERIALES` (INDEC,
carga automática desde el CSV oficial — ver "Carga automática del ICC" más abajo). La API
`apis.datos.gob.ar` quedó **descartada como fuente**: verificado el 2026-08-09, su única
serie ICC-Materiales (`109.3_I1M_1993_A_19`) está discontinuada desde 10/2015 y las series
"ICC" vigentes de ese catálogo pertenecen al **Índice de Confianza del Consumidor**
(colisión de sigla). No se usa ninguna serie de esa API para el ICC.

**El cociente no mezcla nada sin decirlo.** `resolveCoefficient` ancla el `index_code` en el
resultado y valida que numerador y denominador salgan de la **misma serie** (si no, degrada a
1 en vez de mezclar bases — CAC e ICC tienen bases distintas y un cociente mixto daría un
número plausible y falso). Si el mes base y el aplicado se resolvieron de **orígenes
distintos** (auto/manual), el resultado lo reporta (`mixedSource`) y la tarjeta lo dice
("base manual · aplicado automático") — señal, no bloqueo. Cuando el coeficiente **no se
calculó** (sin mes base / sin serie / sin dato del base) la tarjeta muestra un guion, nunca
"0%": un porcentaje sólo aparece si hubo cálculo.

**Mes base:** `purchase_cases.base_index_month`, poblado desde `budget_revisions.emitted_at`
(el sello del envío al cliente, que se reescribe en cada reenvío ⇒ es el mes del **último**
envío congelado). Editable a mano desde la tarjeta, y entonces queda marcado como `manual`.

**El coeficiente sobre ítems USD — excepción declarada a §3.4/§5.** La referencia USD ya
quedó **pesificada** al congelar (`ref_unit_price_ars` con su `ref_usd_rate`) y el
coeficiente corre sobre ese peso congelado. Está prohibido reconvertir con dólar vivo *y*
además aplicar el coeficiente. La moneda y la tasa originales quedan sólo como trazabilidad.

**No confundir con `projection_coefficient`** (`org_price_aging_settings`, §3.3): ese
envejece un precio del **catálogo** al elegirlo como referencia, *antes* del congelado; este
actualiza una referencia **ya congelada**, *después*. Son dos coeficientes distintos y
cerrar el pendiente de §5.2 con este índice lo aplicaría dos veces.

**Ciclo de vida del coeficiente (mig 070).** Un tramo **en cotización** usa el coeficiente
**vivo** de la solicitud, que no se persiste: cambiar el código, el modo, el mes base o un
valor cargado recalcula **toda la planilla viva al instante, sin recarga** — incluidos los
tramos con proveedores cargados y elegido. El coeficiente se **sella al enviar** el tramo a
aprobación (registro completo: código, modo, meses y valores de ambos extremos, en
`purchase_case_line_segments.index_*`), se **descarta** si Gerencia devuelve la orden o si
se anula (el tramo vuelve a vivo), y una vez aprobado/pagado **nunca se recalcula**, ni
aunque cambie la configuración de índice de la solicitud.

**Quién usa el coeficiente.** La referencia **indexada** es la que gobierna la comparación
en pantalla: la fila muestra el precio indexado arriba y el original con su mes debajo, en la
misma columna (sin columnas nuevas), y el sobrecosto/ahorro se mide contra el indexado, tanto
en Compras B como en el dashboard de Gerencia (que lee el sello del tramo — misma vara). El
total de una línea se suma tramo por tramo con el coeficiente de cada uno. Un tramo sellado
bajo un **código distinto** del vigente lleva una marca fina en su fila (`≠ CAC · Materiales`)
con el detalle del sello al pasar el cursor; cambiar el código de la solicitud con tramos
sellados bajo otro pide **confirmación previa** indicando cuántos son (los vivos no cuentan:
se recalculan solos y es lo esperado).

**Carga automática del ICC.** Operativa desde el CSV de series históricas del INDEC
(`/ftp/cuadros/economia/indice_icc_general_capitulos.csv`, enlazado en Nivel4-Tema-3-5-33):
`periodo;nivel_general_aperturas;indice_icc`, separador `;`, decimal con coma, base
ene-2022 = 100, una fila por capítulo. Se filtra `materiales`. Verificado el 2026-08-09:
54 meses hasta 06/2026, con +1,81 % de junio sobre mayo — el mismo dato que informa INDEC.
La URL es configurable por entorno (`ICC_MATERIALES_CSV_URL`) y la carga no es dependencia
dura: si la descarga falla, la app sigue con el último valor cargado y lo dice.

---

## 4. Migraciones aplicadas (001 → 081)

Las 81 migraciones viven en `supabase/migrations/`. Todas son aditivas salvo cuatro
excepciones declaradas: **022** (reversa quirúrgica de la 021), **031** (drop de
`catalog_families.code`, sin uso), **066** (drop de la capa de ejecución por bloques de la
016, muerta y verificada en cero filas antes del drop) y **075** (borra tramos en
cotización sin trabajo del demo, derivables — migración al modelo "la bolsa").

**Tracking de local y remoto verificado en 001 → 081 continuo**, coincidente con los
archivos (2026-08-28).

| Bloque | Qué introduce |
|---|---|
| **001 – 013** | Esquema base MVP: organizaciones y membresías, catálogo (categorías, subcategorías, familias, unidades, ítems), proveedores y precios, proyectos, revisiones, niveles, tipologías, `budget_items`, templates de carga y secciones de cómputo propiedad de la revisión. |
| **014 – 016** | Compras B V1: casos de compra, opciones de cotización, selecciones, ítems aprobados, consultas y seguimiento; flujo de revisión con bitácora de estados y snapshot comercial; ejecución por bloques (dropeada en la 066). |
| **017 – 020** | "Varios" automático por categoría, índices de performance por organización y procedencia de precio (`source` + `is_min_price`). |
| **021 – 031** | Flujo OT ⇄ Compras A: solicitudes de revisión de precios, `target_date`, variantes comerciales por proveedor, unidad desde catálogo y `brand_snapshot`, **029 resolución por identidad estricta**, constraints únicos. (021 introdujo una capa de aceptación de ítems que la 022 revirtió; 031 dropeó `catalog_families.code`.) |
| **032 – 038** | Compuestos: recetas, componentes, snapshots de receta, cálculo recursivo, `recipe_id` como pin con `price_state` granular, realtime de recetas, solicitudes de tipo composición, supersede. |
| **039 – 044** | Cascada de precio hacia `budget_items`, cascada recursiva hacia arriba, supersede transitivo, y selección explícita de precio y de receta anidada por componente. |
| **045 – 049** | Autoría de receta, y las tres RPC de un round-trip: cascada anotada (046), totales de las recetas default de la org (048) y precios de un set arbitrario de recetas (049), más el snapshot de receta pedida (047). |
| **050 – 053** | Compras A: historial semanal del menor precio, carriles de Solicitudes (`asked_*`, urgencia, apertura), hilo de consulta por ítem y precio borrador. |
| **054** | Caducidad por antigüedad + competencia por madurez (`org_price_aging_settings`), que reemplaza el criterio oficial-first. |
| **055 – 057** | Adjuntos del hilo, read-state por rol y publicación a realtime del chat y de las solicitudes. |
| **058** | El peso de un precio USD se deriva del dólar oficial vivo (`org_usd_rate` + trigger de re-derivación). |
| **059 – 060** | Compras B: planilla congelada por caso (`purchase_case_lines` + origins, re-key a `line_id`) y marca exigida en la línea. |
| **061 – 062** | Pedidos al proveedor con llegadas y facturas (bucket privado `ordenes-facturas`) y hilo de consulta por línea Compras B ⇄ OT. |
| **063** | El estado de un componente compuesto anidado propaga el peor estado real de su sub-árbol. |
| **064** | Quién y cuándo fijó una selección + adjuntos del hilo por línea. |
| **065** | Reestructura Solicitud → Orden → Pedido: `purchase_approvals` + `purchase_approval_lines`, numeración de solicitud, y las columnas de pago, proveedor real y reprecio del pedido. |
| **066** | Drop de `purchase_execution_batches` / `purchase_execution_batch_items` y sus 3 enums. |
| **067** | Seguimiento por ítem del pedido: proveedor real, días de entrega, cancelación/devolución y factura asociable a un ítem. |
| **068** | Serie mensual de índices (`price_index_values`, RLS + realtime) y mes base / código / modo de indexación en la solicitud. |
| **069** | El **TRAMO** como unidad de compra: `purchase_case_line_segments` (RLS + realtime) y `segment_id` en cotizaciones, selección, líneas de orden, ítems congelados e ítems de pedido. Los únicos por línea (`pqo_case_line_slot_uq`, `pis_case_line_uq`, `(approval_id, line_id)`) se reemplazan por sus equivalentes por tramo. Migra los datos demo existentes: un tramo por `purchase_order_item`, coeficiente 1.00, y el remanente vuelve al saldo. |
| **070** | Ciclo de vida del coeficiente: vivo en cotización, **sellado al enviar** a aprobación. Columnas del registro sellado en el tramo (`index_mode`, `index_base_value`, `index_applied_value`, `index_sealed_at`); limpia el coeficiente de los tramos vivos del demo y completa código/modo/sello en los sellados. |
| **071** | Herencia de proveedores entre tramos: `purchase_quote_options.inherited_pending` (precio heredado sin validar, con índice parcial para el gate del envío). |
| **072** | Valorización del stock sellada con el tramo: `purchase_case_line_segments.stock_unit_value_ars` (precio del proveedor elegido al enviar; el stock aporta cero a caja y su valor nunca se suma al monto a autorizar). |
| **073** | Reprecio como registro de DESVÍO al pagar: `reprice_reason` (enum) + `reprice_reason_text` (motivo opcional, nunca bloquea) y `cancel_refunded` (¿hubo devolución del dinero? define si un cancelado/devuelto sigue sumando al costo real) en `purchase_order_items`. |
| **074** | Fix del bug 42P10: los únicos por tramo de la 069 eran índices **parciales** y PostgREST no los puede usar como árbitro de `ON CONFLICT` — se recrean como índices únicos completos (misma semántica de unicidad con NULLS DISTINCT). |
| **075** | Reserva de stock en Seguimiento (`stock_reserved_at` / `stock_delivered_at` en el tramo) + migración del demo al modelo "la bolsa": se disuelven los tramos en cotización sin trabajo (sin cotizaciones, sin selección activa, sin paso por órdenes ni pedidos) — su cantidad vuelve al saldo derivado. |
| **076** | Pulido mayor: tramos **durmientes** (check de cantidad total relajado a ≥ 0 — poner en cero preserva las cotizaciones como heredadas), `purchase_cases.applied_index_month` (mes aplicado elegible de la tarjeta CAC) y `purchase_case_segment_composite_shares` (reparto exacto por compuesto de la cantidad de cada tramo — la bolsa asigna compuestos armados). |
| **077** | Pulido final pasos 1–3: `purchase_case_line_origins.composite_category_name` (categoría congelada donde el compuesto se computó en OT, con backfill desde `budget_items` — la bolsa lo agrupa en su categoría) y `org_index_settings` (URL de consulta del índice editable por organización). |
| **078** | Autorización directa de una orden desde Compras B: `purchase_approvals.authorization_channel` (mail / whatsapp / llamada / otro) + `authorization_note` — respaldo OPCIONAL del OK de Gerencia; nunca bloquea la aprobación. |
| **079** | Numeración de pedidos POR ORDEN (unique `(approval_id, order_number)` reemplaza al por-caso, con renumeración backfill de los pedidos existentes dentro de cada orden) + `purchase_orders.invoice_skipped_at` (avanzar a Envío sin factura, con confirmación — la factura deja de ser bloqueo). |
| **080** | N órdenes en espera por solicitud: drop del índice parcial `purchase_approvals_one_review_uq` (la protección contra el doble envío es el lock por tramo) + `purchase_case_line_segments.stock_reserve_note` (observación corta opcional de la reserva de stock en Seguimiento). |
| **081** | La orden DEVUELTA retiene sus tramos: `purchase_approvals.resumed_at` (null = retenidos, fuera de los pasos 2 y 3; con sello = ya retomados y el botón desaparece) + `corrects_approval_id` (la orden que corrige a una devuelta, visible en Gerencia). Backfill: las devueltas existentes se marcan retomadas — sus tramos ya estaban en la mesa bajo la regla vieja. |

> **Excepciones autorizadas a "no tocar `_compute_recipe_impl`":** 035, 043, 044, 054, 058 y
> 063 la reescriben con `CREATE OR REPLACE` y comportamiento compatible. 046, 048 y 049 sólo
> la **reusan**, con paridad exacta de números.

---

## 5. Pendientes y deuda técnica abiertos

### 5.1 Verificación pendiente

0. **Suite E2E suspendida por pedido del usuario** desde el rediseño por tramos: no se
   escriben, actualizan ni corren specs hasta nuevo aviso. Los 12 specs siguen keyeando por
   línea (`tests/e2e/*`, `tests/e2e/helpers/db.ts`) y quedarán rojos cuando se retomen; la
   validación por tanda es `lint` + `lint:criterio` + `tsc` + `build`.

1. **Smoke del usuario en los 3 temas** — Compras B completa (nav nueva, planilla,
   estrategia, órdenes, tablero de pedidos, Resumen, exports) y Compras A · Solicitudes.
2. **Realtime contra el hosted con dos sesiones reales** — nunca se probó funcionalmente;
   el esquema y la publicación sí están verificados.
3. **Suite E2E desactualizada.** Los 12 specs de `tests/e2e/` no se tocan desde el
   2026-06-13, es decir antes del tablero de Solicitudes, del dólar vivo y de toda la
   reestructura de Compras B. La cifra histórica de "55 passed / 6 skips" corresponde a
   aquella fecha y **no es válida hoy**: los specs de Compras B y de nav apuntan a UI que ya
   no existe. Requiere una pasada de reconciliación antes de volver a correrla.

### 5.2 Módulos por construir

4. **Gerencia — tren de estados de la revisión.** Es el hueco principal del sistema: siete
   transiciones existen como server action sin pantalla (§3.1).
6. **Panel de configuración de OT** para editar T1/T2 y el coeficiente de proyección de
   `org_price_aging_settings`, y para plumbear esa config de la organización al cliente (hoy
   el cliente usa el default de `lib/priceAging`).
7. **Coeficiente de Proyectado real.** Hoy es 1.0, un placeholder parametrizado: falta
   definir la fórmula (inflación / USD / CAC).
8. **Pañol** y **Técnicos de Obra**: declaradas en la navegación, sin pantalla.
9. **Capa de permisos por área** (login + permisos). El selector "Ver como…" es sólo el
   andamiaje de previsualización.

### 5.3 Deuda funcional conocida

10. **Ítem manual sin familia prolija.** Los ítems creados por OT caen a "Varios <cat>" y
    falta la reclasificación posterior. La action `promoteManualItemToVarios` existe en
    Compras A **pero no tiene call-site en UI**.
11. **Variante de marca para compuestos.** Hoy sólo está habilitada para ítems simples: en
    los árboles de pedido va deshabilitada, porque la marca fija de un componente vive en el
    catálogo.
12. **Doble pedido al avisar un cambio de compuesto.** Cuando OT avisa un cambio de un
    compuesto que no tiene solicitud de composición activa, `notifyCompositionUpdate` propaga
    el supersede a la solicitud de revisión **y además** crea una solicitud de tipo
    composición, generando dos pedidos para el mismo componente. Falta decidir si se mantiene
    o se acota.
13. **Actions huérfanas.** Sin call-site en UI: `promoteManualItemToVarios`,
    `removeRevisionComputeSection` y `cancelRevisionRequest` (reemplazada por
    `requestRevisionCancellation`, que emite la señal en vez de cancelar directo).
13b. **Seed completo del demo de Compras B anterior a los tramos.** El reset de
    `scripts/db/seed_compras_b_demo.py` arma órdenes, ítems congelados y pedidos por línea
    (sin `segment_id`); sólo el modo `--solo-devuelta` usa el modelo vigente. Migrar el
    reset completo a tramos antes de volver a usarlo como arranque.
13c. **Reserva de stock "entregada".** Es un sello informativo sin efecto; su semántica
    real (entrega a obra) se define cuando exista Pañol.
13d. **Procedencia de la solicitud sin dato propio.** La agrupación de `ObrasHomeB` es por
    procedencia, pero hoy no hay columna que la registre: se deriva como Oficina Técnica
    porque es el único origen habilitado. Cuando exista una compra nacida en Compras A o en
    Gerencia habrá que persistir el origen en `purchase_cases` y leerlo desde ahí.

### 5.4 Deuda de performance y escala

14. **Compras B y Gerencia cargan datasets globales de la organización.** La page de Compras
    B toca 17 tablas y la de Gerencia 15 en un solo `Promise.all`, sin scope-down por
    proyecto. Está declarado en comentario en el código y es el riesgo vigente al crecer el
    piloto. Detalle en `docs/PERFORMANCE_MEASUREMENTS.md` y `docs/PERFORMANCE_AUDIT.md`.
15. **Auth claim-based**: sacar la query a `organization_members` de cada server action.
16. **Gerencia sin fallback de realtime** y con `router.refresh()` global, a diferencia del
    resto de la app.
17. **Invariantes del sistema.** Nunca se arrancó como trabajo dedicado. El patrón que las
    motiva —"un display lee un proxy viejo o caché stale"— se viene resolviendo caso por
    caso. Las reglas que ya están normadas viven en `MASTER_PLAN` §8 y §11: el display deriva
    siempre de la fuente canónica y nunca de caché redundante en `budget_items`; los
    snapshots viven donde se declaran y están aislados del display; los lookups de "tiene
    oficial" respetan `brand_locked` y `selected_recipe_id ?? is_default`.

### 5.5 Deuda visual incremental

18. Migrar los últimos usos de la constante `BTN` a `<Button>` (quedan call-sites en Compras
    A, Catálogo y dos pantallas de OT), completar la migración de `text-[Npx]` arbitrarios a
    la escala tipográfica y llevar los modales inline sueltos al `Modal` base. Todo
    incremental, sin bloqueo.

### 5.6 Explícitamente diferido

- Editor de cómputo de OT: **swap por ítem de la misma familia** (cambiar 100 mm por 150 mm
  desde un desplegable).
- **Sistema de avisos OT ↔ Compras**: la comunicación humana queda fuera de la app hasta
  beta.
- **Reset de datos de demo**: se conservan los datos de prueba para presentaciones.

---

## 6. Apéndices

### A. Modelo de datos

**Catálogo y precios**

| Tabla | Campos relevantes |
|---|---|
| `catalog_items` | designation, category_id, family_id, unit_id, **kind** (`simple`/`composite`) |
| `catalog_categories` · `catalog_subcategories` · `catalog_families` · `catalog_subcategory_families` · `catalog_units` | Estructura del catálogo |
| `supplier_prices` | catalog_item_id, supplier_id, brand, net_price (computed), currency, usd_rate (referencia histórica), **source** (`oficial`/`manual_ot`/`proyectado`/`sugerido`), active, pack_quantity, pack_unit_id, is_min_price. FKs entrantes `on delete set null`. |
| `org_usd_rate` | Tasa oficial vigente por organización (cache de la fuente viva) |
| `org_price_aging_settings` | t1_days, t2_days, coeficiente de proyección, por organización |
| `org_index_settings` | URL de consulta del índice de actualización, por organización (mig 077) |
| `item_price_min_weekly` | Menor precio comparable por ítem y semana (unidad base, ARS) |

**Compuestos**

| Tabla | Campos relevantes |
|---|---|
| `catalog_item_recipes` | composite_item_id, name, is_default, state (`borrador`/`pendiente`/`listo`), created_by_role |
| `catalog_item_components` | recipe_id, component_item_id, quantity, brand_text, brand_locked, supplier_id, supplier_locked, display_order, selected_supplier_price_id, selected_recipe_id, has_unsent_changes, pending_delete |
| `catalog_recipe_snapshots` | Snapshot de composición por revisión, unique `(revision_id, recipe_id)` |

**Cómputo y revisión**

| Tabla | Campos relevantes |
|---|---|
| `projects` · `budget_revisions` | Obra y sus revisiones; status, usd_rate_at_send, final_quote_price |
| `budget_levels` · `budget_typologies` · `budget_revision_compute_sections` | Estructura y multiplicadores del cómputo |
| `budget_items` | typology_id, catalog_item_id (nullable), supplier_price_id (pin), **recipe_id** (pin de receta), derived_from_* |
| `revision_status_events` · `revision_commercial_snapshots` | Bitácora inmutable de transiciones y snapshot comercial |
| `price_snapshots` · `pending_catalog_items` · `financial_rules` · `minor_material_rules` · `load_templates` · `load_template_subcategories` | Soporte del cómputo |

**Solicitudes de precio**

| Tabla | Campos relevantes |
|---|---|
| `price_review_requests` | project_id, revision_id, **request_type** (`revision`/`composition`), recipe_id, status, target_date, is_urgent, compras_opened_at |
| `price_request_items` | request_id, catalog_item_id, budget_item_id, unit_symbol_snapshot, brand_snapshot, brand_locked_snapshot, **recipe_id_snapshot**, status, resolved_supplier_price_id, superseded_at/by, cancelled_at, change_reason, asked_*, draft_*, last_read_compras_at, last_read_ot_at |
| `price_request_item_messages` (+ `_attachments`) | Hilo de consulta por ítem y sus adjuntos |

**Compras B** (mapeo de vocabulario en §3.6)

| Tabla | Campos relevantes |
|---|---|
| `purchase_cases` | revision_id, request_number, status (`pending_pricing`/`tracking`/`closed`; `strategy_*` legacy) |
| `purchase_case_lines` | Planilla congelada: identidad consolidada, cantidad total, referencia cotizada, madurez congelada, brand_locked, read-state por lado |
| `purchase_case_line_origins` | Qué budget_item o compuesto aportó cuánto a cada línea |
| `purchase_quote_options` | Opciones de cotización por línea (proveedor, marca, moneda, precio, descuento, dólar auto/manual, plazo) |
| `purchase_item_selections` | Selección por línea: selected_option_id, fixed_manually, fixed_by, fixed_at, motivo |
| `purchase_approvals` (+ `purchase_approval_lines`) | **Orden de compra**: status `review`/`approved`/`returned`/`annulled`, order_number, fecha y dólar de aprobación |
| `purchase_approved_items` | Ítems congelados de la orden, con trigger de inmutabilidad |
| `purchase_orders` (+ `_items`, `_arrivals`, `_invoices`) | **Pedido** al proveedor: paid_at/paid_by, real_unit_price_ars, real_supplier_name, delivery_days, cancelled_at/cancel_kind/cancel_note por ítem; facturas asociables al pedido o a un ítem |
| `purchase_line_messages` (+ `_attachments`) | Hilo de consulta por línea Compras B ⇄ OT |
| `purchase_consultations` · `purchase_tracking_events` | Consultas a Gerencia; log de reapertura |

### B. Triggers activos relevantes

- `resolve_price_requests_for_official` (029) — resolución de solicitudes por identidad
  estricta al insertar un oficial (§3.5).
- `refresh_min_price_for_item` (007/008/020) — sólo `source='oficial'` gana `is_min_price`,
  comparando en ARS.
- `trg_org_usd_rate_refresh` (058) — re-deriva el ARS cacheado de `budget_items`, la cascada
  de recetas e `is_min_price` cuando cambia la tasa.
- Recompute reactivo de recetas y `budget_items` desde `catalog_item_components` y
  `supplier_prices` (032/039/040/041/043/044).
- `check_recipe_not_cyclic`, `validate_recipe_composite_kind`, `auto_default_first_recipe`,
  `validate_budget_item_recipe_override` — integridad del modelo de compuestos.
- `enforce_revision_lock` — bloquea la escritura sobre revisiones en estado lockeado.
- `enforce_approved_price_immutable` — congela los ítems aprobados de una orden.
- `flag_component_unsent_changes` — marca cambios de composición sin avisar.

### C. RPCs PL/pgSQL

| RPC | Qué devuelve |
|---|---|
| `compute_recipe_unit_price(recipe_id)` | Precio + `components_resolved` + `price_state` recursivo de una receta. |
| `compute_composite_cascade(recipe_id)` | Árbol anotado completo en 1 round-trip (estructura + `isOfficial` por hoja + total + madurez). |
| `compute_recipe_totals(org_id)` | Total y componentes resueltos de la receta default de **cada** compuesto de la organización, en 1 round-trip (lista de Compras A). |
| `compute_recipe_prices(recipe_ids[])` | Resultado completo para un **set arbitrario** de recetas en 1 round-trip (revisión de OT y editor de composiciones). |
| `cascade_recipe_recompute(recipe_id, depth)` | Recompone estado y `budget_items` subiendo por la cadena de anidación (cap 5). |
| `recipes_dependent_on(recipe_id)` | CTE recursiva hacia arriba, para el supersede transitivo. |
| `create_price_review_request_atomic(...)` | Cabecera + ítems de una solicitud en una transacción. |
| `is_org_member(org_id)` · `org_role(org_id)` · `is_revision_locked(...)` | Predicados de RLS y de bloqueo. |

Las cuatro primeras delegan en `_compute_recipe_impl` (más el helper `_cascade_nodes`), con
paridad exacta de números. Ninguna es caché.

### D. Tests E2E

Suite Playwright en **build-mode**: `npm run test:e2e` levanta `npm run build && npm run start`
vía `webServer`, con un proyecto `setup` (`auth.setup.ts` + `storageState`) del que depende el
proyecto `chromium`, de modo que hay **un solo login por corrida**. El pre-hook
`scripts/check-no-dev-server.cjs` aborta si el puerto 3000 está ocupado; **nunca** correr el
build con el dev server activo. Para debugging local explícito está `npm run test:e2e:dev`,
que acepta falsos rojos.

Specs presentes (12 archivos, 55 casos declarados):

- **Por área**: `smoke.spec.ts`, `catalogo.spec.ts`, `compras-a.spec.ts`, `compras-b.spec.ts`,
  `gerencia.spec.ts`.
- **Compuestos**: `compuestos.spec.ts`, `composiciones-flujo-completo.spec.ts`,
  `compuestos-en-revision.spec.ts`, `composiciones-escenarios-complejos.spec.ts`,
  `avisos-compuestos-solicitudes.spec.ts`.
- **End-to-end de Compras B**: `compras-b-flujo-completo.spec.ts`.
- **Solicitudes**: `solicitudes-ot.spec.ts`.

Helpers en `tests/e2e/helpers/` (`auth`, `db`, `composites`, `selectors`, `ui`). Las
transiciones de estado de revisión que no tienen UI se conducen a nivel de datos con
service-role (`snapshotRevisionCompositions` en `helpers/db.ts`).

**Auto-limpieza obligatoria** (`CLAUDE.md` §17): cada test borra lo que crea, y
`globalTeardown` barre todo lo marcado aunque un test haya crasheado, con la lógica única en
`scripts/clean-e2e-data.mjs` (idempotente, orden FK-safe, sólo borra marcadores `[E2E…]` /
`E2E-PROV-…`). Mantenimiento manual: `npm run clean:e2e` y `npm run clean:e2e:dry`.

**Los specs están desactualizados** contra la UI actual — ver §5.1.

### E. Variables de entorno

```
NEXT_PUBLIC_SUPABASE_URL      # únicas dos que necesita la app (y Vercel)
NEXT_PUBLIC_SUPABASE_ANON_KEY
NEXT_PUBLIC_NAV_PREVIEW       # =1 habilita "Ver como…" en un build de producción (demo)
SUPABASE_SERVICE_ROLE_KEY     # sólo scripts (clean-e2e, verify) y tests; la app NO la usa
DATABASE_URL                  # psycopg2: scripts/db + scripts/import (URL-encode @ → %40)
ICC_MATERIALES_CSV_URL        # opcional: override del CSV del ICC (INDEC)
PERF_LOG / NEXT_PUBLIC_PERF_LOG  # opcional: logging de performance
```

Credenciales de test E2E y login admin local en `.env.test.local` (`TEST_USER_EMAIL` /
`TEST_USER_PASSWORD`), garantizadas por `npm run db:bootstrap-admin`.

**Fuentes externas de la cotización USD** (públicas, revalidación 3600 s): valor de
`https://dolarapi.com/v1/dolares/oficial` (campo `venta`) y serie histórica de
`https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial` para el sparkline. Es el
**dólar oficial venta**, que es con el que se cotizan los precios en USD.

### F. Datos del piloto IEC

Catálogo cargado desde el F6 (conteo sobre la base local del 2026-09-03, espejada al
hosted ese mismo día): 8 categorías, **1.342 ítems** de catálogo (31 compuestos), **488
precios activos** de proveedor y **11 proveedores** activos. El procedimiento de carga está
en `docs/CARGA_ITEMS_EXCEL.md` (`scripts/import/*`: orden canalización → cables → cajas →
módulos, dry-run e idempotencia).

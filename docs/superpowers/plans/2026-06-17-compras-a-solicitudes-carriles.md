# Compras A · Solicitudes (tablero de carriles) — Plan de implementación

> **For agentic workers:** REQUIRED SUB-SKILL: usar superpowers:subagent-driven-development (recomendado) o superpowers:executing-plans para ejecutar tarea por tarea. Los pasos usan checkbox (`- [ ]`).

**Goal:** Construir la pantalla **Compras A → Solicitudes** (`app/dashboard/compras-a/solicitudes`): tablero de carriles por pedido derivado de la máquina de estados canónica, con panel de Obras (Activas/Historial derivado), drawer del pedido (marcar pedido, cargar precio reusando el sistema existente, hilo de consulta por ítem con OT), urgencia manual y señal de novedad.

**Architecture:** Capa de **presentación derivada** sobre la máquina de estados canónica (`lib/priceRequests`), que NO se toca. Las 4 etapas del carril (`solicitud → proceso → prov → listo`, + `cancelado`) se calculan con `deriveCarrilStage` a partir de los ítems vivos + datos aditivos (`asked_at`, `compras_opened_at`). El estado de obra (Activa/Historial) se **deriva** de los estados de sus pedidos (sin migración de estado). Precio **vivo** (catálogo/oficial), nunca snapshot paralelo. Server component con fetch en `Promise.all` → client component con estado local espejo + **Optimistic UI** (sin `router.refresh` global).

**Tech Stack:** Next.js 15 (App Router) · React 19 · TypeScript estricto sin `any` · Supabase (Postgres + RLS `is_org_member`) · Server Actions (`getActionCtx` + `ActionResult<T>`) · Tailwind con capa de tokens por rol (3 temas) · lucide-react · Inter-SF + `tabular-nums`.

**Fuente visual de verdad:** el boceto Claude Design (`Compras - Solicitudes Carriles (pulido).html` + `assets/carriles.css`/`carriles.js`) es artefacto **externo** (no está en el repo) — guía MUY precisa de comportamiento/interacción. Ante conflicto gana `docs/DESIGN_SYSTEM.md`. **Nota de altura de detalle:** este plan da código completo para lo determinista (migraciones, tipos, helpers puros, server actions, nav). Para los componentes visuales da **contrato preciso** (props, estructura, tokens, comportamiento, cableado optimista) en vez de JSX pixel-a-pixel, porque la verdad visual vive en el boceto + DESIGN_SYSTEM y prescribir JSX exacto sería adivinar. Esto NO es placeholder: cada componente lista sus props, su layout, sus tokens y sus mutaciones optimistas.

---

## Reglas de ejecución (del proyecto — CLAUDE.md / MASTER_PLAN, prioritarias sobre defaults de skills)

- **Sin TDD estricto** (CLAUDE.md §0). No hay ciclo red/green obligatorio. Validación por sub-tanda: `npm run lint` → `npx tsc --noEmit` → `npm run build` (con **dev server apagado**, §16) + **render en los 3 temas** (oscuro/grey/claro) + **smoke** de los flujos tocados. E2E **sólo si el usuario lo pide**.
- **Dev server lo levanta el usuario** (memoria). No autoarrancar `npm run dev`. Antes de `npm run build` confirmar que el puerto 3000 está libre (el pre-hook `scripts/check-no-dev-server.cjs` aborta si no).
- **No correr `tsc`/`lint`/`build` en paralelo entre sí ni con un server de test** (lessons 2026-06-03): secuenciales.
- **Optimistic UI obligatorio sin excepción** (CLAUDE.md §3.1): toda mutación refleja al instante en estado local; el server impacta en background; revert + aviso inline si falla. Nunca congelar/deshabilitar la UI esperando al server. Patrón `__draftStatus: 'saving' | 'failed'` ya usado en OT (`RevisionWorkspace.tsx`, `SubcategoryComputeSection.tsx`).
- **Tokens por rol** mediante utilidades semánticas (`bg-surface`, `text-fg`, `text-accent`, `border-line`…), **nunca** colores crudos de Tailwind. `transition-theme` en superficies tokenizadas (anti-bug DESIGN_SYSTEM §5). Tooltips por portal (§8).
- **Trunk-based directo sobre `main`** (CLAUDE.md §18): al cerrar cada sub-tanda → commit (sin atribución a IA, §14) → `git push origin main` → actualizar `docs/CURRENT_STATE.md`.
- **Migraciones aditivas** local **y** remoto en el mismo cierre, con **esquema + tracking** y **gate de confirmación de conexión** (CLAUDE.md §11.1). Dejar el entorno en local (`npm run env:local`) al terminar.
- **Trabajo sensible** (CLAUDE.md §11): NO tocar la máquina de estados canónica, trigger 029, lógica de precios/dinero, snapshots, RLS más allá de las dos migraciones aditivas declaradas.

---

## Estructura de archivos

**Crear:**
- `supabase/migrations/051_solicitudes_carriles_workflow.sql` — Migración A (asked_* + is_urgent + compras_opened_at).
- `supabase/migrations/052_price_request_item_messages.sql` — Migración B (hilo de consulta).
- `app/dashboard/compras-a/solicitudes/page.tsx` — server component (fetch en `Promise.all`).
- `app/dashboard/compras-a/solicitudes/SolicitudesClient.tsx` — shell: panel Obras + board + drawer; estado local + Optimistic.
- `app/dashboard/compras-a/solicitudes/ObrasPanel.tsx` — panel izq.: segmento Activas/Historial + buscador + filtros + lista de globos de obra (con señal de novedad).
- `app/dashboard/compras-a/solicitudes/CarrilesBoard.tsx` — main: globo de la obra + tablero de carriles (`.swim`) + barra de avance global.
- `app/dashboard/compras-a/solicitudes/PedidoDrawer.tsx` — drawer overlay del pedido: cabecera + tabla de ítems + footer (marcar pedido, cargar precio, urgencia, hilo).
- `app/dashboard/compras-a/solicitudes/ConsultaThread.tsx` — hilo de consulta por ítem (sub-tanda 3).
- `app/dashboard/compras-a/solicitudes/types.ts` — view-models de la pantalla (ObraVM, CarrilVM, ItemVM, stage).
- `app/dashboard/compras-a/solicitudes/actions.ts` — server actions nuevas de la pantalla.
- `app/dashboard/compras-a/solicitudes/carriles.module.css` — sólo los conectores del riel (lo que no expresa Tailwind limpio); todo el color por tokens.

**Modificar:**
- `lib/priceRequests.ts` — `CarrilStage` + `deriveCarrilStage` + `deriveObraEstado` (helpers compartidos puros) + tokenizar `REQUEST_STATUS_STYLE`.
- `lib/nav/config.ts` — habilitar pestaña Solicitudes.
- `types/index.ts` — extender `PriceReviewRequest` y `PriceRequestItem`; agregar `PriceRequestItemMessage`.
- `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionRequestsTab.tsx` (u otra ubicación que defina el brainstorm) — lado OT del hilo (sub-tanda 4, **con checkpoint de brainstorm**).
- `docs/DESIGN_SYSTEM.md` / `docs/MASTER_PLAN.md` — registro normativo.
- `docs/CURRENT_STATE.md` — al cierre de cada sub-tanda.

**Reusar sin reconstruir:** `PriceAddForm.tsx` (carga de precio + trigger 029), `cancelPriceRequest`/`cancelPriceRequestItem`/`refreshPriceRequestStatus`/`addSupplierPrice` (en `compras-a/actions.ts`), `compute_composite_cascade` (RPC 046) + `buildRecipeTree`, `lib/priceMaturity`, `lib/money`, `lib/textSearch` (`matchesQuery`/`normalizeForSearch`), `lib/supabaseHelpers` (`fetchAllRows`), `components/ui/*` (`Button`/`Modal`/`Badge`/`Tabs`/`Tooltip`), `lib/ui-classes`, shell de área + `lib/nav`.

**Sin tocar:** trigger 029, `_compute_recipe_impl`/RPCs de cálculo, resolución de `source`/madurez, snapshots comerciales, RLS existente, transiciones de la máquina canónica.

---

## Contratos de datos (compartidos por todas las sub-tandas)

### Tipos de vista (`app/dashboard/compras-a/solicitudes/types.ts`)
```ts
import type { PriceRequestStatus } from '@/types';

// Etapa derivada del carril (capa de presentación; NO es la máquina canónica).
export type CarrilStage = 'solicitud' | 'proceso' | 'prov' | 'listo' | 'cancelado';

// Estado de obra derivado (sin almacenar).
export type ObraEstado = 'activa' | 'historial';

// Ítem de un pedido tal como lo consume el board/drawer (campos vivos + aditivos).
export interface ItemVM {
  id: string;
  designation: string;            // designation_snapshot
  categoryName: string | null;    // category_name_snapshot
  unitSymbol: string | null;      // unit_symbol_snapshot
  otNote: string | null;          // ot_note (comentario de OT)
  status: 'open' | 'resolved' | 'cancelled';
  superseded: boolean;            // superseded_at != null
  // Precio vivo: si resolved, el supplier_price que lo cerró (resuelto en page.tsx).
  resolvedPriceArs: number | null;
  // Workflow "pedí al proveedor".
  askedAt: string | null;
  askedSupplierId: string | null;
  askedSupplierText: string | null;
  // Para reabrir el sistema de carga existente.
  catalogItemId: string | null;
  budgetItemId: string | null;
  recipeIdSnapshot: string | null;
  brandSnapshot: string | null;
  brandLockedSnapshot: boolean | null;
  // Hilo (sub-tanda 3): contador para el botón "consultar".
  messageCount: number;
}

// Carril = un pedido (price_review_request) con sus ítems vivos.
export interface CarrilVM {
  requestId: string;
  requestType: 'revision' | 'composition';
  revisionId: string | null;
  revisionLabel: string | null;   // "Rev N — nombre"
  headerStatus: PriceRequestStatus; // estado canónico (source of truth)
  stage: CarrilStage;             // derivado
  isUrgent: boolean;
  targetDate: string | null;
  comprasOpenedAt: string | null;
  createdAt: string;
  items: ItemVM[];
}

// Globo de obra = un project con sus carriles.
export interface ObraVM {
  projectId: string;
  name: string;
  client: string | null;
  operatingArea: string;          // operating_area
  cotizante: string | null;       // o requested_by
  createdAt: string;
  estado: ObraEstado;             // derivado
  hasNovelty: boolean;            // ≥1 pedido recién llegado sin abrir (compras_opened_at null && open)
  carriles: CarrilVM[];           // vacío en globos de Historial header-only (sub-tanda 2)
  // Resumen para el header-only de Historial:
  pedidoCount: number;
  lastActivityAt: string;         // max(updated_at) de sus pedidos
}
```

### Helpers puros (`lib/priceRequests.ts`)
```ts
// CarrilStage importado del módulo de la pantalla NO se puede (priceRequests es lib
// compartida y no debe importar de app/). Se define el tipo acá y la pantalla lo reexporta.
export type CarrilStage = 'solicitud' | 'proceso' | 'prov' | 'listo' | 'cancelado';

/** Subconjunto de campos de price_request_items para derivar la etapa. Estructural. */
export type StageItem = {
  status: string;
  superseded_at: string | null;
  cancelled_at: string | null;
  asked_at: string | null;
};

/** Capa derivada sobre la máquina canónica. La verdad para OT/rollup sigue siendo
 *  open/in_progress/resolved/cancelled. */
export function deriveCarrilStage(
  request: { status: string; compras_opened_at: string | null },
  items: ReadonlyArray<StageItem>,
): CarrilStage {
  const live = items.filter((i) => !i.superseded_at && !i.cancelled_at);
  if (request.status === 'cancelled') return 'cancelado';
  if (live.length > 0 && live.every((i) => i.status === 'resolved')) return 'listo';
  const anyAskedOpen = live.some((i) => i.status === 'open' && i.asked_at);
  if (anyAskedOpen) return 'prov';
  const anyResolved = live.some((i) => i.status === 'resolved');
  if (request.compras_opened_at || anyResolved) return 'proceso';
  return 'solicitud';
}

/** ¿La etapa "habría sido" si no estuviera cancelada? Para dibujar el carril
 *  cancelado DETENIDO en su etapa real (corrige el hardcode a 'proceso' del boceto). */
export function deriveCancelledStageAt(
  request: { compras_opened_at: string | null },
  items: ReadonlyArray<StageItem>,
): Exclude<CarrilStage, 'cancelado'> {
  const s = deriveCarrilStage({ status: 'open', compras_opened_at: request.compras_opened_at }, items);
  return s === 'cancelado' ? 'solicitud' : s;
}

/** Estado de obra DERIVADO de los estados de sus pedidos (sin almacenar).
 *  Activa = ≥1 pedido con trabajo pendiente (open/in_progress). Historial = todos
 *  resolved/cancelled. Reactivación automática: llega un pedido open → vuelve a activa. */
export function deriveObraEstado(
  requests: ReadonlyArray<{ status: string }>,
): 'activa' | 'historial' {
  return requests.some((r) => r.status === 'open' || r.status === 'in_progress')
    ? 'activa'
    : 'historial';
}
```

### Mapa de etapas → presentación (en `app/.../solicitudes/types.ts` o un `stagePresentation.ts`)
```ts
export const STAGE_ORDER: Exclude<CarrilStage, 'cancelado'>[] = ['solicitud', 'proceso', 'prov', 'listo'];
export const STAGE_LABEL: Record<CarrilStage, string> = {
  solicitud: 'Solicitud',
  proceso:   'En proceso',
  prov:      'Esperando proveedor',
  listo:     'Listo',
  cancelado: 'Cancelado',
};
```

---

## Sub-tanda 1 — Tablero (Activas) + Migración A

Entrega: pantalla funcional mostrando **obras Activas**, sus carriles derivados, drawer del pedido con **marcar pedido al proveedor**, **urgencia manual**, **señal de novedad** y la costura **«Cargar precio»** (reuso). Pestaña habilitada.

### Task 1.1 — Migración A: SQL aditiva

**Files:** Create `supabase/migrations/051_solicitudes_carriles_workflow.sql`

- [ ] **Step 1: Escribir el SQL** (aditivo, NULL/false = comportamiento idéntico a hoy)

```sql
-- ==========================================================================
-- 051_solicitudes_carriles_workflow.sql
-- Core Ops ERP — Datos aditivos para el tablero de carriles de Compras A.
--   · price_request_items: "pedí al proveedor" (asked_at + a quién).
--   · price_review_requests: urgencia manual + "Compras abrió el pedido".
-- ADITIVA · NULL/false = comportamiento idéntico a hoy (flujos OT/Compras intactos).
-- NO toca máquina de estados, trigger 029, RLS, ni otras columnas. REVERSIBLE.
-- Reverso:
--   alter table price_request_items  drop column if exists asked_at, drop column if exists asked_supplier_id, drop column if exists asked_supplier_text;
--   alter table price_review_requests drop column if exists is_urgent, drop column if exists compras_opened_at;
--   drop index if exists idx_price_request_items_asked;
-- ==========================================================================

alter table price_request_items
  add column if not exists asked_at timestamptz,
  add column if not exists asked_supplier_id uuid references suppliers(id) on delete set null,
  add column if not exists asked_supplier_text text;

alter table price_review_requests
  add column if not exists is_urgent boolean not null default false,
  add column if not exists compras_opened_at timestamptz;

-- "Faltan N por pedir": ítems abiertos aún sin pedir.
create index if not exists idx_price_request_items_asked
  on price_request_items(request_id)
  where status = 'open' and asked_at is null;

-- ==========================================================================
-- FIN 051_solicitudes_carriles_workflow.sql
-- ==========================================================================
```

- [ ] **Step 2: Commit del archivo de migración** (aún sin aplicar)

```bash
git add supabase/migrations/051_solicitudes_carriles_workflow.sql
git commit -m "feat(compras-a): migración 051 — datos de carriles (asked + urgencia + opened)"
```

### Task 1.2 — Aplicar Migración A a local + remoto (CHECKPOINT de gate)

**Sigue CLAUDE.md §11.1 al pie de la letra: esquema + tracking en el mismo cierre, con gate.**

- [ ] **Step 1: Confirmar entorno y aplicar a LOCAL**

```bash
npm run env:status        # ver perfil activo
npm run env:local         # asegurar local
# Aplicar a local (stack supabase local):
npx supabase migration up
```
Expected: 051 aplicada en local sin error.

- [ ] **Step 2: Verificar local** (vía MCP supabase)

Usar `mcp__supabase__list_tables` → confirmar columnas nuevas en `price_request_items` y `price_review_requests`. Si el MCP apunta a remoto, verificar local con `npx supabase migration list` (debe listar 051).

- [ ] **Step 3: GATE de conexión remota — SURFACEAR AL USUARIO** ⛔

Extraer el `host` de `DATABASE_URL` del perfil hosted (`.env.hosted.local`), **enmascarando credenciales**, y mostrarlo. Confirmar con el usuario que es el proyecto REMOTO (host `*.supabase.co`/pooler, **NO** `127.0.0.1`) **ANTES** de ejecutar nada contra remoto. **No continuar sin OK.**

- [ ] **Step 4: Aplicar a REMOTO con DATABASE_URL hosted** (el env var tiene prioridad por `setdefault`)

```powershell
# PowerShell: setear DATABASE_URL al hosted (host confirmado en Step 3) sin swapear .env.local
$env:DATABASE_URL = "<hosted-url-confirmada>"
python scripts/db/apply_migration.py supabase/migrations/051_solicitudes_carriles_workflow.sql
```
Expected: SQL aplicado en remoto. (El script NO escribe tracking → Step 5.)

- [ ] **Step 5: Registrar el tracking en remoto** (mismo cierre — formato `0NN`/nombre-de-archivo)

```sql
-- Ejecutar contra remoto (mismo $env:DATABASE_URL) vía psql o mcp__supabase__execute_sql:
insert into supabase_migrations.schema_migrations (version, name, statements)
values ('051', 'solicitudes_carriles_workflow', null)
on conflict (version) do nothing;
```

- [ ] **Step 6: Verificar paridad remoto** — `mcp__supabase__list_tables` (columnas presentes) **y** `mcp__supabase__list_migrations` (fila `051`). Ambas deben coincidir con local.

- [ ] **Step 7: Volver a LOCAL**

```bash
# Limpiar el override y dejar el entorno en local:
# (PowerShell) Remove-Item Env:DATABASE_URL
npm run env:local
npm run env:status   # confirmar local
```

### Task 1.3 — Extender tipos

**Files:** Modify `types/index.ts:217-254`

- [ ] **Step 1: Agregar campos a `PriceReviewRequest`** (después de `resolved_at`, dentro de la interface)

```ts
  // mig 025: fecha "vence" del pedido.
  target_date: string | null;
  // mig 051: urgencia manual + "Compras tomó/abrió el pedido".
  is_urgent: boolean;
  compras_opened_at: string | null;
```
> Verificar si `target_date` ya existe en la interface; si está, no duplicar.

- [ ] **Step 2: Agregar campos a `PriceRequestItem`** (junto a los snapshots / antes de `created_at`)

```ts
  // mig 028: snapshots de marca (ya en DB; agregar si faltan en el tipo).
  brand_snapshot: string | null;
  brand_locked_snapshot: boolean | null;
  unit_symbol_snapshot: string | null;
  recipe_id_snapshot: string | null;
  superseded_at: string | null;
  cancelled_at: string | null;
  // mig 051: workflow "pedí al proveedor".
  asked_at: string | null;
  asked_supplier_id: string | null;
  asked_supplier_text: string | null;
```
> Agregar SOLO los que falten (varios ya pueden estar). No romper los existentes.

- [ ] **Step 3: `npx tsc --noEmit`** — Expected: limpio (o sólo errores en archivos aún no creados de esta tanda).

### Task 1.4 — Helpers compartidos + tokenizar estados

**Files:** Modify `lib/priceRequests.ts`

- [ ] **Step 1: Tokenizar `REQUEST_STATUS_STYLE`** (sacar `indigo/amber/emerald/gray` crudos → tonos por token)

```ts
// Antes (crudo): 'text-indigo-700 bg-indigo-50 border-indigo-200', etc.
// Después (por token — beneficia también a OT que consume esta constante):
export const REQUEST_STATUS_STYLE: Record<PriceRequestStatus, string> = {
  open:        'text-info-ink bg-info-surface border-info-line',
  in_progress: 'text-warn-ink bg-warn-surface border-warn-line',
  resolved:    'text-ok-ink bg-ok-surface border-ok-line',
  cancelled:   'text-muted bg-surface-2 border-line',
};
```
> Usar los **nombres reales** de los tokens semánticos del proyecto (verificar en `docs/DESIGN_SYSTEM.md` §2 y en `tailwind.config.ts` los utilitarios disponibles: p. ej. `info/warn/ok` o equivalentes). Si el set semántico difiere, mapear al más cercano. NO inventar tokens que no existan.

- [ ] **Step 2: Agregar `CarrilStage`, `StageItem`, `deriveCarrilStage`, `deriveCancelledStageAt`, `deriveObraEstado`** (código completo en la sección "Contratos de datos" arriba). Pegar tal cual.

- [ ] **Step 3: `npx tsc --noEmit`** — Expected: limpio.

- [ ] **Step 4: Commit**

```bash
git add types/index.ts lib/priceRequests.ts
git commit -m "feat(compras-a): tipos + helpers derivados de carriles y estado de obra; tokeniza estados de solicitud"
```

### Task 1.5 — View-models + presentación de etapas

**Files:** Create `app/dashboard/compras-a/solicitudes/types.ts`

- [ ] **Step 1: Crear el archivo** con `ItemVM`, `CarrilVM`, `ObraVM`, `STAGE_ORDER`, `STAGE_LABEL` (código en "Contratos de datos"). Reexportar `CarrilStage`/`ObraEstado` desde `@/lib/priceRequests` para un único origen del tipo.

- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 1.6 — Server actions de la pantalla

**Files:** Create `app/dashboard/compras-a/solicitudes/actions.ts`

Patrón idéntico a `compras-a/actions.ts` (`getActionCtx` + scope por `organization_id` + `revalidatePath` + `ActionResult`). El comportamiento optimista vive en el cliente; estas actions sólo persisten y devuelven `{ success }`/`{ error }`.

- [ ] **Step 1: Escribir las actions**

```ts
'use server';

import { revalidatePath } from 'next/cache';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import type { ActionResult } from '@/lib/types/actions';

const REVALIDATE = '/dashboard/compras-a/solicitudes';

/** Compras marcó "pedí al proveedor" en un ítem (proveedor del catálogo o texto libre). */
export async function markRequestItemAsked(
  itemId: string,
  supplier: { id: string | null; text: string | null },
): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_request_items')
    .update({
      asked_at: new Date().toISOString(),
      asked_supplier_id: supplier.id,
      asked_supplier_text: supplier.text,
    })
    .eq('id', itemId)
    .eq('organization_id', orgId)
    .eq('status', 'open');
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Deshacer "pedí al proveedor". */
export async function unmarkRequestItemAsked(itemId: string): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_request_items')
    .update({ asked_at: null, asked_supplier_id: null, asked_supplier_text: null })
    .eq('id', itemId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Compras abrió/tomó el pedido (solicitud → proceso). Idempotente: sólo sella si estaba null. */
export async function markRequestOpenedByCompras(requestId: string): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_review_requests')
    .update({ compras_opened_at: new Date().toISOString() })
    .eq('id', requestId)
    .eq('organization_id', orgId)
    .is('compras_opened_at', null);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}

/** Urgencia manual + fecha límite (target_date). El sistema NO reordena solo. */
export async function setRequestUrgent(
  requestId: string,
  isUrgent: boolean,
  targetDate: string | null,
): Promise<ActionResult> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  const { error } = await supabase
    .from('price_review_requests')
    .update({ is_urgent: isUrgent, target_date: targetDate })
    .eq('id', requestId)
    .eq('organization_id', orgId);
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true };
}
```

- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 1.7 — Server component (page.tsx)

**Files:** Create `app/dashboard/compras-a/solicitudes/page.tsx`

Modelo de `precios/page.tsx` (auth → org → `Promise.all` → client). Diferencias clave:
- `price_review_requests`: **incluir `cancelled`** (el board los dibuja detenidos) + columnas nuevas (`is_urgent, compras_opened_at, target_date`). NO usar el `.in('status', ['open','in_progress','resolved'])` de precios.
- `projects`: agregar `operating_area, cotizante, created_at` al select.
- Resolver el **precio vivo** de cada ítem `resolved` desde `resolved_supplier_price_id` (join a `supplier_prices.net_price`/ARS) — leer vivo, no snapshot.
- Árboles de compuesto **sólo para pedidos activos** (mismo patrón `activeRequestIds` de precios; mig 046, 1 round-trip por receta, paralelizado).
- Construir los `ObraVM`/`CarrilVM`/`ItemVM` server-side usando `deriveCarrilStage` + `deriveObraEstado` + `computeRequestStatus`.
- **Sub-tanda 1:** enviar al cliente **sólo las obras Activas** con detalle completo. (Historial llega en sub-tanda 2.)

- [ ] **Step 1: Escribir page.tsx** con:
  - Header `getCurrentUserOrg()` → redirects (igual que precios).
  - `Promise.all`: categories/units/suppliers (para PriceAddForm) + `price_review_requests` (sin filtro de status, con nuevas columnas) + `price_request_items` (todas las columnas que usa el VM, incl. `asked_*`, `brand_snapshot`, `brand_locked_snapshot`, `superseded_at`, `cancelled_at`, `recipe_id_snapshot`, `resolved_supplier_price_id`) + `projects` (con `operating_area, cotizante, created_at`) + `budget_revisions` + `supplier_prices` (para resolver precio vivo y para PriceAddForm) + `usdRateInfo`.
  - Agrupar items por `request_id`; requests por `project_id`.
  - Derivar `stage` por carril y `estado` por obra; filtrar a `estado === 'activa'`.
  - Construir `compositeTrees` para requests activos (patrón `activeRequestIds`).
  - Resolver `resolvedPriceArs` por ítem desde el `supplier_prices` cargado (map por id).
  - `messageCount` = 0 por ahora (sub-tanda 3 lo llena).
  - Pasar al `SolicitudesClient` las obras activas + catálogos para PriceAddForm + `usdRateInfo` + `compositeTrees`.

- [ ] **Step 2: `npx tsc --noEmit`** — Expected: errores sólo por `SolicitudesClient` aún inexistente.

### Task 1.8 — Client shell + estado + Optimistic

**Files:** Create `app/dashboard/compras-a/solicitudes/SolicitudesClient.tsx`

Contrato:
- `'use client'`. Props: `obras: ObraVM[]`, catálogos para PriceAddForm (`suppliers`, `units`, `usdRateInfo`), `compositeTrees`.
- **Estado local espejo** de `obras` (snapshot inicial de props) + `useEffect([obras])` para resync cuando el server revalida. **Sin `router.refresh` global.**
- Selección de obra (id) → muestra su board en el main. Selección de pedido (requestId) → abre `PedidoDrawer`.
- **Optimistic helpers** (mutan el estado local al instante; llaman la action; revert + aviso inline si falla). Patrón `__draftStatus` por entidad tocada:
  - `onToggleAsked(itemId, supplier)` → set `askedAt` local; re-derivar stage del carril; `markRequestItemAsked`/`unmarkRequestItemAsked`.
  - `onOpenPedido(requestId)` → set `comprasOpenedAt` local (si null) + re-derivar stage + limpiar novedad; `markRequestOpenedByCompras`; abrir drawer.
  - `onSetUrgent(requestId, isUrgent, targetDate)` → set local; `setRequestUrgent`.
  - `onPriceSaved(resolvedItemIds)` → marcar esos ítems `resolved` local + re-derivar stage + recomputar `headerStatus` con `computeRequestStatus`; (la persistencia ya la hizo `addSupplierPrice` + trigger 029).
  - `onCancelItem(itemId)` / `onCancelPedido(requestId)` → reusar `cancelPriceRequestItem`/`cancelPriceRequest`; optimistic local.
- Recalcular `estado` de obra tras cada cambio: si una obra queda toda resolved/cancelled, sale de Activas (en sub-tanda 1 simplemente desaparece de la lista; el resync de props lo confirma).

- [ ] **Step 1: Escribir el shell** con estado espejo, selección, y los handlers optimistas anteriores. Usar un reducer o updater inmutable que reconstruya `carriles[].stage` con `deriveCarrilStage` tras cada mutación local.
- [ ] **Step 2: `npx tsc --noEmit`** — Expected: errores sólo por componentes hijos aún inexistentes.

### Task 1.9 — Panel de Obras

**Files:** Create `app/dashboard/compras-a/solicitudes/ObrasPanel.tsx`

Contrato (DESIGN_SYSTEM §7 + boceto):
- Ancho ~300px, `bg-surface`, `transition-theme`.
- **Segmento Activas / Historial** (componente `Tabs`/segmented existente). En sub-tanda 1: Activas activo; Historial presente pero inerte (se cablea en sub-tanda 2 — no romper).
- **Buscador** tokenizado con contraste OT (motor `matchesQuery`/`normalizeForSearch` de `lib/textSearch`; **motor único**, no reimplementar). Filtra globos por nombre/cliente.
- **Filtros**: por área (`operating_area`, valores reales del enum) + toggle **Con urgencia** (`is_urgent`).
- **Lista de globos**: por obra → nombre, badge de estado (peor estado de sus carriles vía `REQUEST_STATUS_STYLE` tokenizado), mini-caminito (puntos de etapa), conteo, aviso de urgencia (banda `animate-breathe` SÓLO si urgente), y **señal de novedad** (punto/badge propio si `hasNovelty`, **distinto** de la urgencia — no reusar `animate-breathe`). Click → selecciona la obra.
- Íconos lucide (trazo 2, 18–20px), `text-muted`/`text-faint` en reposo, `text-accent-ink` en activo.

- [ ] **Step 1: Escribir el componente** consumiendo `obras` filtradas + callbacks de selección/filtro desde el client. Novedad y urgencia como dos señales visuales separadas.
- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio (salvo board/drawer).

### Task 1.10 — Board de carriles

**Files:** Create `app/dashboard/compras-a/solicitudes/CarrilesBoard.tsx` + `carriles.module.css`

Contrato:
- Cabecera: globo de la obra (nombre, cliente, área, "pidió" = cotizante, creada DD/MM/YY [formato argentino — memoria], + acciones).
- Tablero `.swim`: **1 pedido = 1 fila**; columnas = las 4 etapas (`STAGE_ORDER`). Nodo ✓ sobre riel sólido en etapas recorridas; nodo hueco sobre riel punteado en pendientes. La etapa actual = `carril.stage`. **Cancelado**: fila atenuada, detenida en `deriveCancelledStageAt` (NO en 'proceso').
- Barra de avance global de la obra: con precio / esperando / por pedir (derivado de los ítems vivos).
- `carriles.module.css`: SÓLO los conectores del riel (línea sólida/punteada entre nodos) que Tailwind no expresa limpio; color por **var de token**, no hardcode. Resto con utilidades semánticas.
- Click en una fila → `onOpenPedido(requestId)` (abre drawer + sella `compras_opened_at`).

- [ ] **Step 1: Escribir el board** + CSS module de conectores. Verificar las 4 etapas y el caso cancelado.
- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio (salvo drawer).

### Task 1.11 — Drawer del pedido (con costura «Cargar precio»)

**Files:** Create `app/dashboard/compras-a/solicitudes/PedidoDrawer.tsx`

Contrato:
- Overlay (`#drawerHost`/portal), `bg-surface`, `transition-theme`. **Excepción declarada** al click-to-open inline (DESIGN_SYSTEM §7): un board no expande inline; su detalle es drawer.
- Cabecera: título, Rev, pill de etapa (`STAGE_LABEL[stage]`), de quién/cuándo, **toggle urgencia + fecha límite** (`onSetUrgent`) + mensaje de OT (`note`).
- **Tabla de ítems**: designación + comentario OT (`otNote`) · cant·un · **marcar pedido** (toggle `asked`, con selector de proveedor: combobox de `suppliers` del catálogo + fallback texto → `onToggleAsked`) · **precio** (vivo: si `resolved` muestra `resolvedPriceArs` formateado con `lib/money`; si abierto y `asked` → "esperando…"; si abierto sin asked → "— por pedir") · botón **consultar** (placeholder en sub-tanda 1; hilo real en sub-tanda 3) · acción **cancelar ítem**.
- Footer: barra de avance, "faltan N por pedir" (ítems open sin asked), **«Cargar precio»** → abre `PriceAddForm` existente con `requestItemId` + `lockedBrand`/`allowVariant`/`lockedSupplierId` según el ítem, `currentBestArs`, y `onSaved={onPriceSaved}`. Compuestos: cargar el oficial por hoja desde el árbol del `recipe_id_snapshot` (usar `compositeTrees`, mismo criterio que OT/precios).
- Cancelar pedido completo → `onCancelPedido`.
- **Optimistic** en todo: marcar pedido, urgencia, cargar precio (`onSaved` refleja los `resolvedItemIds` exactos), cancelar.

- [ ] **Step 1: Escribir el drawer** reusando `PriceAddForm` (import desde `../PriceAddForm`) y los formateadores de `helpers.tsx`/`lib/money`. Botón "consultar" inerte por ahora (se activa en sub-tanda 3).
- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 1.12 — Habilitar la pestaña

**Files:** Modify `lib/nav/config.ts:56-57`

- [ ] **Step 1: Reemplazar** la entrada disabled

```ts
// Antes:
//   { label: 'Solicitudes', href: '#', icon: FileText, disabled: true },
// Después:
{ label: 'Solicitudes', href: '/dashboard/compras-a/solicitudes', icon: FileText },
```

- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 1.13 — Validación de la sub-tanda 1

- [ ] **Step 1: Confirmar dev server apagado** (puerto 3000 libre). Si está activo, pedir al usuario que lo pause (memoria: el dev lo levanta el usuario).
- [ ] **Step 2:** `npm run lint` — Expected: sin warnings nuevos.
- [ ] **Step 3:** `npx tsc --noEmit` — Expected: limpio.
- [ ] **Step 4:** `npm run build` — Expected: build limpio.
- [ ] **Step 5: Render en 3 temas + smoke** (el usuario levanta `npm run dev` o se navega el build): abrir `/dashboard/compras-a/solicitudes`; verificar en **oscuro/grey/claro**: panel Obras, globos (urgencia vs novedad como señales distintas), board de carriles (4 etapas + cancelado detenido en su etapa real), drawer. Smoke de mutaciones: marcar pedido → carril pasa a *Esperando proveedor*; cargar precio (flujo real `PriceAddForm`→trigger 029) → ítem `resolved` y carril avanza solo; urgencia → banda respira; cancelar. Tooltips por portal.
- [ ] **Step 6: Registro normativo** en `docs/DESIGN_SYSTEM.md` (patrón "board de carriles/swimlanes + drawer de pedido" como cola/triage heredable; excepción al click-to-open inline) y `docs/MASTER_PLAN.md` (capa derivada sobre máquina canónica; tokenización de estados de solicitud).
- [ ] **Step 7: Actualizar `docs/CURRENT_STATE.md`** (estado vigente: Solicitudes Activas operativo + mig 051 local+remoto).
- [ ] **Step 8: Commit + push**

```bash
git add app/dashboard/compras-a/solicitudes lib/nav/config.ts docs/DESIGN_SYSTEM.md docs/MASTER_PLAN.md docs/CURRENT_STATE.md
git commit -m "feat(compras-a): tablero de Solicitudes (Activas) — carriles derivados, drawer, marcar pedido, urgencia, novedad y costura Cargar precio"
git push origin main
```

---

## Sub-tanda 2 — Activas / Historial (derivado, carga perezosa)

Entrega: el segmento **Activas / Historial** habilitado; vista Historial con **carga perezosa** (sólo cabeceras; detalle al abrir); **reactivación automática** (sale de derivación — no hay estado almacenado). **Sin migración.**

### Task 2.1 — Action de detalle perezoso de una obra de Historial

**Files:** Modify `app/dashboard/compras-a/solicitudes/actions.ts`

- [ ] **Step 1: Agregar `fetchObraHistorialDetail`** — devuelve los `CarrilVM`/`ItemVM` (y trees si hay compuestos) de UNA obra, calculados server-side con los mismos helpers que page.tsx.

```ts
import { deriveCarrilStage, computeRequestStatus } from '@/lib/priceRequests';
import type { CarrilVM } from './types'; // si type-only no rompe el 'use server'

export async function fetchObraHistorialDetail(projectId: string): Promise<
  { error: string } | { success: true; carriles: CarrilVM[] }
> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, orgId } = ctx;
  // 1 round-trip de requests + items de ESTE proyecto; resolver precio vivo;
  // derivar stage por carril. (Compuestos resueltos NO requieren árbol: muestran
  // resolvedPriceArs. Sólo armar tree si un carril cancelado lo necesita.)
  // ...construir y devolver carriles.
  return { success: true, carriles: [] };
}
```
> Extraer la construcción de `CarrilVM`/`ItemVM` de page.tsx a un helper compartido (p. ej. `solicitudes/buildVM.ts`) para no duplicar la lógica entre page.tsx y esta action (DRY; CLAUDE.md §7 lógica compartida).

- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 2.2 — page.tsx: Activas con detalle, Historial header-only

**Files:** Modify `app/dashboard/compras-a/solicitudes/page.tsx`

- [ ] **Step 1:** Tras agrupar requests por proyecto, derivar `estado` por obra (`deriveObraEstado`). Para **Activas**: construir `ObraVM` completo (carriles + items + trees) como en sub-tanda 1. Para **Historial**: construir `ObraVM` **header-only** (`name, client, operatingArea, cotizante, createdAt, estado:'historial', pedidoCount, lastActivityAt`, `carriles: []`). Esto evita traer items/trees de todo el histórico → carga perezosa real.
- [ ] **Step 2:** Pasar ambas listas al client (`obrasActivas`, `obrasHistorial`).
- [ ] **Step 3: `npx tsc --noEmit`** — Expected: limpio.

### Task 2.3 — Client + Panel: segmento Historial + lazy fetch

**Files:** Modify `SolicitudesClient.tsx`, `ObrasPanel.tsx`

- [ ] **Step 1: ObrasPanel** — habilitar el segmento Historial; al estar en Historial, listar `obrasHistorial` (header-only: nombre, cliente, área, conteo, última actividad DD/MM/YY). Sin señal de novedad (Historial no tiene pendientes).
- [ ] **Step 2: SolicitudesClient** — al seleccionar una obra de Historial sin carriles cargados, llamar `fetchObraHistorialDetail(projectId)` (estado `loading` local, sin bloquear el resto de la UI), cachear el resultado en el estado local de esa obra y renderizar el board read-only. **Reactivación automática**: documentar/implementar que es pura derivación — cuando llega un pedido `open` (resync de props), `deriveObraEstado` devuelve `'activa'` y la obra aparece en Activas conservando su historial; no hay código de "resurgir".
- [ ] **Step 3: `npx tsc --noEmit`** — Expected: limpio.

### Task 2.4 — Validación + cierre sub-tanda 2

- [ ] **Step 1:** dev apagado → `npm run lint` → `npx tsc --noEmit` → `npm run build` (secuenciales).
- [ ] **Step 2: Render 3 temas + smoke:** alternar Activas/Historial; abrir una obra de Historial → se carga el detalle al abrir (perezoso); verificar que una obra con todo resuelto/cancelado aparece en Historial y, si recibe un pedido nuevo open, vuelve a Activas (simular o verificar con datos).
- [ ] **Step 3:** Actualizar `docs/CURRENT_STATE.md`.
- [ ] **Step 4: Commit + push**

```bash
git add app/dashboard/compras-a/solicitudes docs/CURRENT_STATE.md
git commit -m "feat(compras-a): Solicitudes — vista Historial derivada con carga perezosa y reactivación automática"
git push origin main
```

---

## Sub-tanda 3 — Hilo de consulta por ítem · lado Compras + Migración B

Entrega: hilo de mensajes por ítem en el drawer (Compras escribe/lee), contador en «consultar», optimistic en el envío. **Sin notificación push** (diferido a beta).

### Task 3.1 — Migración B: tabla de mensajes

**Files:** Create `supabase/migrations/052_price_request_item_messages.sql`

- [ ] **Step 1: Escribir el SQL**

```sql
-- ==========================================================================
-- 052_price_request_item_messages.sql
-- Core Ops ERP — Hilo de consulta por ítem entre Compras y OT (sin push).
-- ADITIVA · tabla nueva · RLS is_org_member · sin update/delete por ahora.
-- Reverso: drop table if exists price_request_item_messages;
-- ==========================================================================

create table if not exists price_request_item_messages (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  request_item_id uuid not null references price_request_items(id) on delete cascade,
  author_role text not null check (author_role in ('compras', 'ot')),
  author_id uuid references auth.users(id) on delete set null,
  body text not null,
  created_at timestamptz not null default now()
);

create index if not exists idx_price_request_item_messages_item
  on price_request_item_messages(request_item_id, created_at);

alter table price_request_item_messages enable row level security;

create policy price_request_item_messages_member_select on price_request_item_messages
  for select using (is_org_member(organization_id));

create policy price_request_item_messages_member_insert on price_request_item_messages
  for insert with check (is_org_member(organization_id));

-- ==========================================================================
-- FIN 052_price_request_item_messages.sql
-- ==========================================================================
```

- [ ] **Step 2: Commit del archivo** `git add … && git commit -m "feat(compras-a): migración 052 — hilo de consulta por ítem (price_request_item_messages)"`.

### Task 3.2 — Aplicar Migración B (mismo proceso §11.1 que Task 1.2)

- [ ] **Step 1:** `npm run env:local` → `npx supabase migration up` (local) → verificar tabla (`list_tables`).
- [ ] **Step 2: GATE remoto — SURFACEAR** (host hosted enmascarado, `*.supabase.co`). No continuar sin OK. ⛔
- [ ] **Step 3:** `$env:DATABASE_URL=<hosted>` → `python scripts/db/apply_migration.py supabase/migrations/052_price_request_item_messages.sql`.
- [ ] **Step 4: Tracking remoto**: `insert into supabase_migrations.schema_migrations (version, name, statements) values ('052','price_request_item_messages', null) on conflict do nothing;`
- [ ] **Step 5:** Verificar paridad (`list_tables` + `list_migrations` = `052`). Volver a local (`Remove-Item Env:DATABASE_URL; npm run env:local`).

### Task 3.3 — Tipo + action de mensajes

**Files:** Modify `types/index.ts`, `app/dashboard/compras-a/solicitudes/actions.ts`

- [ ] **Step 1: Tipo** en `types/index.ts`

```ts
export interface PriceRequestItemMessage {
  id: string;
  organization_id: string;
  request_item_id: string;
  author_role: 'compras' | 'ot';
  author_id: string | null;
  body: string;
  created_at: string;
}
```

- [ ] **Step 2: Action** `postRequestItemMessage` (author_role = 'compras')

```ts
export async function postRequestItemMessage(
  requestItemId: string,
  body: string,
): Promise<{ error: string } | { success: true; id: string; created_at: string }> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return { error: ctx.error };
  const { supabase, user, orgId } = ctx;
  const text = body.trim();
  if (!text) return { error: 'Mensaje vacío' };
  const { data, error } = await supabase
    .from('price_request_item_messages')
    .insert({ organization_id: orgId, request_item_id: requestItemId, author_role: 'compras', author_id: user.id, body: text })
    .select('id, created_at')
    .single();
  if (error) return { error: error.message };
  revalidatePath(REVALIDATE);
  return { success: true, id: data.id, created_at: data.created_at };
}
```

- [ ] **Step 3: `npx tsc --noEmit`** — Expected: limpio.

### Task 3.4 — page.tsx: traer mensajes de los ítems activos

**Files:** Modify `app/dashboard/compras-a/solicitudes/page.tsx`

- [ ] **Step 1:** Agregar al `Promise.all` el fetch de `price_request_item_messages` para los ítems de pedidos activos (o todos; tabla chica al inicio). Mapear a `messageCount` por ítem y, opcionalmente, precargar los mensajes de la obra seleccionada. (Detalle perezoso por ítem es válido también — decidir según volumen; al inicio, contar + cargar al abrir el hilo.)
- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 3.5 — ConsultaThread + cableado en el drawer

**Files:** Create `app/dashboard/compras-a/solicitudes/ConsultaThread.tsx`; Modify `PedidoDrawer.tsx`

Contrato:
- Popover/sección por ítem (el "globito de consulta"): lista de mensajes (autor Compras/OT diferenciados por token, fecha DD/MM/YY HH:mm) + textarea + enviar.
- Botón «consultar» del ítem muestra el `messageCount`.
- **Optimistic**: al enviar, agregar el mensaje al estado local al instante (`__draftStatus: 'saving'`); `postRequestItemMessage`; al confirmar, reemplazar por el real (id/created_at); si falla, marcar `'failed'` + permitir reintento, sin perder el texto.

- [ ] **Step 1: Escribir `ConsultaThread`** y cablearlo al botón «consultar» del drawer (activar el placeholder de la sub-tanda 1).
- [ ] **Step 2: `npx tsc --noEmit`** — Expected: limpio.

### Task 3.6 — Validación + cierre sub-tanda 3

- [ ] **Step 1:** dev apagado → `npm run lint` → `npx tsc --noEmit` → `npm run build`.
- [ ] **Step 2: Render 3 temas + smoke:** abrir un ítem, escribir una consulta, ver el contador subir, ver el mensaje optimista y su confirmación; verificar que el hilo se ve in-app (sin push).
- [ ] **Step 3:** `docs/CURRENT_STATE.md`.
- [ ] **Step 4: Commit + push** `feat(compras-a): hilo de consulta por ítem (lado Compras) + migración 052`.

---

## Sub-tanda 4 — Hilo de consulta por ítem · lado OT  ⛔ CHECKPOINT DE BRAINSTORM

> **NO codificar antes del brainstorm + OK del usuario.** Único cruce de alcance a OT, declarado. Invariante: verificar que OT **no regrese** (visual ni funcionalmente).

### Task 4.0 — Brainstorm (superpowers) ANTES de codificar

- [ ] **Step 1: Invocar `superpowers:brainstorming`** para diseñar **cómo y dónde** le llega a OT el mensaje, puntualmente en el ítem. Insumo: el caso de uso real (proveedor pregunta algo técnico → Compras consulta → OT responde en ese ítem, con contexto). Leer antes: `RevisionRequestsTab.tsx` y la pantalla donde OT originó la solicitud de precio (las consultas por ítem viven ahí — hipótesis a evaluar).
- [ ] **Step 2: Proponer enfoque + alternativas** (mínimo: (a) en `RevisionRequestsTab` el ítem muestra el hilo y permite responder; (b) en la pantalla de origen de la solicitud de precio de OT; (c) un indicador de "consultas pendientes" en el globo de OT). Evaluar contra: no regresión de OT, mínimo cruce, reuso del `ConsultaThread`, Optimistic, sin push.
- [ ] **Step 3: SURFACEAR al usuario** la propuesta y **esperar OK** antes de tocar OT. ⛔

### Task 4.1 — Implementar lado OT (sólo tras OK)

- [ ] **Step 1:** Implementar lo aprobado: leer/responder el hilo del ítem desde OT, reusando `ConsultaThread` con `author_role: 'ot'` (nueva action `postRequestItemMessageAsOt` o parámetro de rol con guard server-side de que el usuario pertenece a OT). Optimistic; sin push.
- [ ] **Step 2:** Verificar **no regresión de OT** (la pestaña Solicitudes / pantalla tocada se ve y funciona igual que antes, sólo se suma el hilo).
- [ ] **Step 3: `npx tsc --noEmit`** — Expected: limpio.

### Task 4.2 — Validación + cierre sub-tanda 4

- [ ] **Step 1:** dev apagado → `npm run lint` → `npx tsc --noEmit` → `npm run build`.
- [ ] **Step 2: Render 3 temas + smoke:** Compras consulta en un ítem → OT lo ve y responde en ese ítem → Compras ve la respuesta. Verificar no regresión de OT.
- [ ] **Step 3:** `docs/CURRENT_STATE.md`.
- [ ] **Step 4: Commit + push** `feat(ot): responder hilo de consulta por ítem (cruce mínimo declarado)`.

---

## Self-review (cobertura del spec)

- §3.1 capa derivada → `deriveCarrilStage` + `deriveCancelledStageAt` (Task 1.4). ✔
- §3.2 precio vivo (no snapshot paralelo) → resolución desde `resolved_supplier_price_id` en page.tsx (Task 1.7). ✔
- §3.3 Migración A + B → Tasks 1.1/1.2 y 3.1/3.2 (esquema+tracking+gate). ✔
- §3.4 layout (panel Obras + main board + drawer; descartar rail/tema del boceto) → Tasks 1.9/1.10/1.11. ✔
- §3.5 costura «Cargar precio» (reuso PriceAddForm + trigger 029, `onSaved`) → Task 1.11/1.8. ✔
- §3.6 marcar pedido (asked) → Task 1.6/1.11. ✔
- §3.7 hilo (Compras lado; OT con brainstorm) → Sub-tandas 3 y 4. ✔
- §3.8 urgencia manual (banda respira; sin reordenar) → Task 1.6/1.9/1.11. ✔
- §3.9 globo/carril (solo OT origina; incluir cancelled/resolved) → Task 1.7. ✔
- §3.10 Activas/Historial derivado + carga perezosa + novedad → Sub-tanda 2 + novedad en Task 1.7/1.9. ✔
- §5 unificación normativa (tokenizar `REQUEST_STATUS_STYLE`; registrar board/drawer) → Task 1.4 + 1.13. ✔
- §6 fuera de alcance (pedido particular, Gerencia-origen, push, export Excel) → no se construyen. ✔
- §7 invariantes (Optimistic sin `router.refresh`; máquina intacta; 1 round-trip; tokens 3 temas) → reglas de ejecución + handlers optimistas. ✔

**Riesgo abierto a vigilar:** el boceto no está en el repo; la fidelidad visual del `.swim`/conectores se valida contra DESIGN_SYSTEM + screenshots externos en el render de 3 temas (Task 1.13). Si aparece divergencia visual sustantiva, surfacearla antes de cerrar la sub-tanda 1.

---

*Plan de implementación. Ejecución trunk-based por sub-tanda; el lado-OT del hilo (sub-tanda 4) tiene checkpoint de brainstorm + OK del usuario antes de codificar.*

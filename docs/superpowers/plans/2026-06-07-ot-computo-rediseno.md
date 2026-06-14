# Rediseño OT · Cómputo — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Rediseñar la pantalla Oficina Técnica → Cómputo (rail IEC, columna Estructura única, omnibar + chips, secciones reskineadas, gadget de insight, modo Foco) sin romper el motor nivel×tipología.

**Architecture:** Refactor incremental sobre la revisión (`app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/`). Se conserva intacto el `useMemo` de totales y los handlers Optimistic UI de `RevisionWorkspace`, las server actions y la lógica interna de la tabla. Se reorganiza el shell y se agregan piezas nuevas, todo tokenizado (sin colores crudos).

**Tech Stack:** Next.js 15 (App Router), React, TypeScript estricto, Tailwind con capa de tokens semánticos (`docs/DESIGN_SYSTEM.md`), Supabase + Server Actions, Lucide icons.

> **Convención de testing de este proyecto (CLAUDE.md §0):** el TDD estricto red/green NO rige. Cada task cierra con **verificación = `npm run lint` + `npx tsc --noEmit` + `npm run build` (dev server apagado)** y un smoke funcional descrito. E2E de la suite OT al cierre del bloque (CLAUDE.md §16/§17). Antes de cualquier build: confirmar que el dev server NO está corriendo (el pre-hook `scripts/check-no-dev-server.cjs` aborta si el puerto 3000 está ocupado).
>
> **Edits sobre archivos grandes** (`RevisionWorkspace.tsx` ~1421 líneas, `SubcategoryComputeSection.tsx` ~2028): se especifican como operaciones `Edit` con el bloque exacto a reemplazar y el JSX nuevo (no se reproduce el archivo completo — CLAUDE.md §10).

---

## File Structure

**Nuevos**
- `components/layout/IconRail.tsx` — rail de área colapsado a íconos (reusable).
- `components/ui/charts/Donut.tsx` — donut segmentado tokenizado.
- `components/ui/charts/GaugeSemi.tsx` — gauge semicircular 2 valores.
- `components/ui/charts/BarsRanking.tsx` — barras horizontales ranking.
- `lib/revisionMaturity.ts` — helpers compartidos de madurez (lookup + multipliers + deriveCompositeMaturity).
- `.../revisiones/[revisionId]/StructureColumn.tsx` — columna única niveles+tipologías.
- `.../revisiones/[revisionId]/NewTypologyModal.tsx` — alta tipología (blanco/duplicar).
- `.../revisiones/[revisionId]/ComputeOmnibar.tsx` — carga rápida.
- `.../revisiones/[revisionId]/CategoryChips.tsx` — chips de categoría.
- `.../revisiones/[revisionId]/InsightGadget.tsx` — panel de insight.

**Modificados**
- `app/globals.css`, `tailwind.config.ts` — token violeta (Manual OT).
- `lib/priceMaturity.ts` — tono `manual` (violeta).
- `.../revisiones/[revisionId]/actions.ts` — `duplicateTypology`.
- `.../revisiones/[revisionId]/RevisionWorkspace.tsx` — shell, topbar, Foco, wiring.
- `.../revisiones/[revisionId]/SubcategoryComputeSection.tsx` — reskin encabezado/subtotal + tokenización.
- `.../revisiones/[revisionId]/RevisionAnalysisPanel.tsx` — usar `lib/revisionMaturity` (behavior-preserving).

**Intocables:** matemática de totales, server actions de alta/edición/eliminación, schema/RLS/migraciones/precios/snapshots.

---

## TANDA 1 — Token de madurez (Manual OT = violeta)

### Task 1: Token violeta en la capa de identidad

**Files:**
- Modify: `app/globals.css` (3 bloques de tema)
- Modify: `tailwind.config.ts:18-46` (colors)

- [ ] **Step 1: Agregar el token en el tema oscuro (`:root`)**

En `app/globals.css`, después de la línea `--neg-soft: rgba(232, 104, 90, .13);` (dentro de `:root`, ~línea 77) agregar:

```css
    --info-violet: #a78bfa;
    --info-violet-soft: rgba(167, 139, 250, .16);
```

- [ ] **Step 2: Agregar el token en el tema grey**

En el bloque `[data-theme="grey"]`, después de `--neg-soft: rgba(224, 115, 101, .14);` (~línea 111) agregar:

```css
    --info-violet: #b29bff;
    --info-violet-soft: rgba(178, 155, 255, .16);
```

- [ ] **Step 3: Agregar el token en el tema claro**

En el bloque `[data-theme="light"]`, después de `--neg-soft: rgba(193, 72, 60, .11);` (~línea 145) agregar:

```css
    --info-violet: #6d4fcb;
    --info-violet-soft: rgba(109, 79, 203, .13);
```

- [ ] **Step 4: Exponer las utilidades Tailwind**

En `tailwind.config.ts`, dentro de `colors` (después de `"neg-soft": "var(--neg-soft)",`, línea 43) agregar:

```ts
        "info-violet": "var(--info-violet)",
        "info-violet-soft": "var(--info-violet-soft)",
```

- [ ] **Step 5: Verificar build**

Run: `npx tailwindcss -i app/globals.css -o /dev/null 2>&1 | head` (o directamente el build en Task 2).
Expected: sin errores de parseo de CSS.

- [ ] **Step 6: Commit**

```bash
git add app/globals.css tailwind.config.ts
git commit -m "feat(tokens): token info-violet (3 temas) para estado Manual OT"
```

### Task 2: Tono `manual` (violeta) en priceMaturity

**Files:**
- Modify: `lib/priceMaturity.ts:46`, `:49-55`, `:109-122`

- [ ] **Step 1: Agregar el tono `manual` al type `MaturityTone`**

Reemplazar (línea 46):

```ts
export type MaturityTone = 'good' | 'warn' | 'bad' | 'info';
```

por:

```ts
export type MaturityTone = 'good' | 'warn' | 'bad' | 'info' | 'manual';
```

- [ ] **Step 2: Reasignar el tono de `manual_ot`**

En `MATURITY_TONE` (líneas 49-55), cambiar la entrada `manual_ot`:

```ts
export const MATURITY_TONE: Record<PriceMaturity, MaturityTone> = {
  oficial:    'good',
  proyectado: 'info',
  manual_ot:  'manual',
  sugerido:   'warn',
  sin_precio: 'bad',
};
```

- [ ] **Step 3: Agregar las clases del tono `manual` a los tres records**

Reemplazar el bloque de records (líneas 109-122) por:

```ts
/** Relleno sólido (dot indicador, barra de proporción). */
export const TONE_DOT_CLASS: Record<MaturityTone, string> = {
  good: 'bg-accent', warn: 'bg-warn', bad: 'bg-neg', info: 'bg-muted', manual: 'bg-info-violet',
};
/** Texto coloreado (sin fondo). */
export const TONE_TEXT_CLASS: Record<MaturityTone, string> = {
  good: 'text-accent-ink', warn: 'text-warn', bad: 'text-neg', info: 'text-muted', manual: 'text-info-violet',
};
/** Badge: texto + fondo suave + borde. */
export const TONE_BADGE_CLASS: Record<MaturityTone, string> = {
  good: 'bg-accent-soft text-accent-ink border-transparent',
  warn: 'bg-warn-soft text-warn border-transparent',
  bad:  'bg-neg-soft text-neg border-transparent',
  info: 'bg-surface-2 text-muted border-line-2',
  manual: 'bg-info-violet-soft text-info-violet border-transparent',
};
```

- [ ] **Step 4: Verificar tsc (exhaustividad) + build**

Run: `npx tsc --noEmit`
Expected: PASS. Si algún `switch`/`Record<MaturityTone,...>` en la app no contempla `manual`, tsc lo marca acá — agregar la rama `manual` donde corresponda (mismo tratamiento que `warn`).

Run: `npm run build`
Expected: build limpio.

- [ ] **Step 5: Smoke funcional**

Abrir una revisión con un ítem Manual OT y abrir el panel **Análisis**: el badge "Manual OT" se ve **violeta** (antes ámbar). Actualizado verde, Sin precio rojo sin cambios.

- [ ] **Step 6: Commit**

```bash
git add lib/priceMaturity.ts
git commit -m "feat(madurez): Manual OT pasa a tono violeta (unificacion badge/grafico)"
```

---

## TANDA 2 — App shell de Cómputo (rail + topbar + grid + Foco)

### Task 3: Componente IconRail

**Files:**
- Create: `components/layout/IconRail.tsx`

- [ ] **Step 1: Crear el componente**

```tsx
'use client';

import Link from 'next/link';
import { Table2, LayoutGrid, Layers, CalendarClock, User, Settings, type LucideIcon } from 'lucide-react';

type RailKey = 'home' | 'computo' | 'compuestos' | 'obra';

type RailItem = {
  key: RailKey;
  label: string;
  href: string;
  icon: LucideIcon;
  disabled?: boolean;
};

const ITEMS: RailItem[] = [
  { key: 'home',       label: 'Inicio',                    href: '/dashboard',                   icon: LayoutGrid },
  { key: 'computo',    label: 'Cómputo',                   href: '#',                            icon: Table2 },
  { key: 'compuestos', label: 'Ítems compuestos',          href: '/dashboard/oficina-tecnica/recetas', icon: Layers },
  { key: 'obra',       label: 'Coordinación de Obra',      href: '#',                            icon: CalendarClock, disabled: true },
];

function RailIcon({ item, active }: { item: RailItem; active: boolean }) {
  const Icon = item.icon;
  return (
    <div className="group relative flex justify-center">
      <span
        className={[
          'relative flex h-9 w-9 items-center justify-center rounded-btn transition-theme duration-200',
          item.disabled
            ? 'text-faint/40 cursor-default'
            : active
              ? 'text-accent-ink'
              : 'text-faint hover:text-fg hover:bg-raise',
        ].join(' ')}
      >
        {active && (
          <span
            aria-hidden
            className="absolute -left-[11px] top-1/2 h-[22px] w-[3px] -translate-y-1/2 rounded-r bg-accent animate-navglow"
          />
        )}
        <Icon size={19} strokeWidth={2} aria-hidden />
      </span>
      {/* Tooltip */}
      <span className="pointer-events-none absolute left-full top-1/2 z-50 ml-2 -translate-y-1/2 whitespace-nowrap rounded-input border border-line-2 bg-card px-2 py-1 text-ui-sm text-fg opacity-0 shadow-pop transition-opacity duration-150 group-hover:opacity-100">
        {item.label}{item.disabled ? ' · Pronto' : ''}
      </span>
    </div>
  );
}

export default function IconRail({ activeKey }: { activeKey: RailKey }) {
  return (
    <nav
      aria-label="Áreas"
      className="flex w-[52px] shrink-0 flex-col items-center border-r border-line bg-surface py-3"
    >
      {/* Marca colapsada — placeholder "IEC" hasta tener el SVG vectorizado */}
      <div className="mb-4 flex h-[30px] w-[30px] items-center justify-center rounded-input bg-cta-bg text-ui-sm font-bold tracking-ui-tight text-accent app-logo">
        IEC
      </div>

      <div className="flex flex-1 flex-col items-center gap-1.5">
        {ITEMS.map((item) =>
          item.disabled || item.key === activeKey ? (
            <RailIcon key={item.key} item={item} active={item.key === activeKey} />
          ) : (
            <Link key={item.key} href={item.href} aria-label={item.label}>
              <RailIcon item={item} active={false} />
            </Link>
          ),
        )}
      </div>

      <div className="flex flex-col items-center gap-1.5 border-t border-line pt-3">
        <RailIcon item={{ key: 'home', label: 'Perfil', href: '#', icon: User }} active={false} />
        <RailIcon item={{ key: 'home', label: 'Configuración', href: '#', icon: Settings }} active={false} />
      </div>
    </nav>
  );
}
```

- [ ] **Step 2: Verificar tsc + build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS (el componente todavía no se usa; sólo compila).

- [ ] **Step 3: Commit**

```bash
git add components/layout/IconRail.tsx
git commit -m "feat(shell): IconRail de area (rail IEC colapsado a iconos)"
```

### Task 4: Topbar nueva + grid con rail + Foco

**Files:**
- Modify: `RevisionWorkspace.tsx` (imports, header ~808-884, body ~886-887, asides condicionales ~890, Foco)

> En esta tanda el rail y la topbar nueva conviven con las columnas Niveles/Tipologías y el gadget existentes (se reemplazan en Tandas 3 y 5). El objetivo es shell + topbar + Foco funcionando.

- [ ] **Step 1: Imports**

En el bloque de imports de `RevisionWorkspace.tsx`, agregar:

```tsx
import IconRail from '@/components/layout/IconRail';
import { ThemeToggle } from '@/components/theme/ThemeToggle';
import { Calculator, FileText, Focus, Moon } from 'lucide-react';
```

(El `Moon` no se usa directamente; `ThemeToggle` ya maneja su ícono — quitarlo del import si tsc marca no-usado.)

- [ ] **Step 2: Reemplazar el `<header>` (líneas 809-884) por la topbar nueva**

```tsx
      {/* ── Topbar ─────────────────────────────────────────────────────────── */}
      <header className="flex h-12 shrink-0 items-center gap-3 border-b border-line bg-surface px-4 min-w-0">
        <Link
          href={`/dashboard/oficina-tecnica/${projectId}`}
          className="shrink-0 text-muted transition-theme hover:text-fg"
          title={`Volver a ${project.name}`}
          aria-label={`Volver a ${project.name}`}
        >
          <ChevronLeft size={18} strokeWidth={2} aria-hidden />
        </Link>

        {/* Breadcrumb */}
        <div className="flex min-w-0 items-center gap-2 text-ui-base">
          <span className="truncate font-semibold text-fg">{project.name}</span>
          <span className="shrink-0 text-faint">·</span>
          <span className="shrink-0 font-mono font-semibold text-fg">{fmtRev(revision.revision_number)}</span>
          {displayLevel && (
            <span className="hidden shrink-0 items-center gap-1 rounded-chip border border-cta-border bg-surface-2 px-2 py-0.5 text-ui-sm text-accent-ink md:inline-flex">
              <span className="text-faint">NIVEL</span> {displayLevel.name}
            </span>
          )}
          {displayTypology && (
            <span className="hidden shrink-0 items-center gap-1 rounded-chip border border-cta-border bg-surface-2 px-2 py-0.5 text-ui-sm text-accent-ink lg:inline-flex">
              <span className="text-faint">TIP</span> {displayTypology.name}
            </span>
          )}
        </div>

        {/* Chip de estado (tokenizado; Borrador = warn) */}
        <StatusChip status={revision.status} />

        <div className="ml-auto flex shrink-0 items-center gap-1">
          <button
            type="button"
            onClick={() => setShowAnalysis(true)}
            className="inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
            title="Análisis de madurez de precios y solicitudes a Compras"
          >
            <Calculator size={16} strokeWidth={2} aria-hidden /> Análisis
          </button>
          <button
            type="button"
            onClick={() => setShowSummary(true)}
            className="inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
          >
            <FileText size={16} strokeWidth={2} aria-hidden /> Resumen
          </button>
          <ThemeToggle />
          <button
            type="button"
            onClick={() => setFocusMode((p) => !p)}
            className={`inline-flex items-center gap-1.5 rounded-input px-2.5 py-1 text-ui-base transition-theme ${
              focusMode
                ? 'border border-line-2 bg-raise font-medium text-fg'
                : 'text-muted hover:bg-raise hover:text-fg'
            }`}
            title={focusMode ? 'Salir de modo foco' : 'Modo foco: solo cómputo y panel'}
          >
            <Focus size={16} strokeWidth={2} aria-hidden /> {focusMode ? 'Salir' : 'Foco'}
          </button>
        </div>
      </header>
```

- [ ] **Step 3: Agregar el import de `ChevronLeft` y un componente `StatusChip` local**

En imports: `import { ChevronLeft } from 'lucide-react';` (unificar con el import de Step 1).

Al final del archivo (después del componente `RevisionWorkspace`), agregar el helper:

```tsx
function StatusChip({ status }: { status: RevisionStatus }) {
  // Tokenizado local (no toca REV_STATUS_STYLE legacy). Borrador = warn con punto;
  // resto = neutro. La etiqueta sale del catálogo canónico.
  const isDraft = status === 'borrador';
  return (
    <span
      className={`inline-flex shrink-0 items-center gap-1.5 rounded-chip border px-2 py-0.5 text-ui-sm font-medium ${
        isDraft
          ? 'border-transparent bg-warn-soft text-warn'
          : 'border-line-2 bg-surface-2 text-muted'
      }`}
    >
      {isDraft && <span className="h-1.5 w-1.5 rounded-full bg-warn" aria-hidden />}
      {REV_STATUS_LABEL[status]}
    </span>
  );
}
```

- [ ] **Step 4: Envolver el cuerpo con el rail y ajustar el wrapper raíz**

Reemplazar la apertura del cuerpo. La línea 806 actual:

```tsx
    <div className="h-screen flex flex-col overflow-hidden bg-raise">
```

se mantiene, pero el `<div className="flex flex-1 min-h-0 overflow-hidden">` (línea 887) se convierte en:

```tsx
      {/* ── Cuerpo: rail + paneles ───────────────────────────────────────── */}
      <div className="flex flex-1 min-h-0 overflow-hidden">
        {!focusMode && <IconRail activeKey="computo" />}
```

(El rail va antes de las columnas Niveles/Tipologías existentes. El resto del body queda igual por ahora.)

- [ ] **Step 5: Ajustar Foco — el rail y la nav se ocultan; el gadget permanece**

Cambiar la condición del gadget (línea 1053). Hoy:

```tsx
        {gadgetOpen && displayTypology && !focusMode && (
```

por:

```tsx
        {gadgetOpen && displayTypology && (
```

(El gadget deja de ocultarse en Foco. El rail ya está condicionado a `!focusMode` en Step 4; las columnas Niveles/Tipologías ya están condicionadas a `!focusMode` en el código existente.)

- [ ] **Step 6: Verificar tsc + lint + build**

Run: `npx tsc --noEmit && npm run lint && npm run build`
Expected: PASS. Quitar imports no usados que marque el linter.

- [ ] **Step 7: Smoke funcional**

Abrir una revisión: aparece el rail IEC a la izquierda; la topbar muestra breadcrumb con chips Nivel/Tipología y el chip Borrador (warn con punto); el toggle de tema cicla los 3 temas; **Foco** oculta rail + columnas Niveles/Tipologías y mantiene tabla + gadget.

- [ ] **Step 8: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx"
git commit -m "feat(computo): rail IEC + topbar nueva + Foco mantiene el gadget"
```

---

## TANDA 3 — Columna Estructura + duplicar tipología

### Task 5: Server action `duplicateTypology`

**Files:**
- Modify: `.../revisiones/[revisionId]/actions.ts` (agregar al final, junto a `createTypology`)

- [ ] **Step 1: Agregar la action**

```ts
// ── duplicateTypology ─────────────────────────────────────────────────────
// Crea una tipología nueva en `levelId` y copia los budget_items de
// `sourceTypologyId` con quantity_base = 0 (el usuario recarga cantidades).
// Conserva todos los vínculos vivos (catálogo, receta, derivadas, marca, unidad,
// precio, observación). NO toca schema/RLS/precios/estados (§11). Sigue el
// patrón de createTypology + insert de budget_items.
export async function duplicateTypology(
  projectId: string,
  revisionId: string,
  levelId: string,
  sourceTypologyId: string,
  formData: FormData,
) {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  // Validar nivel y tipología origen pertenecen a la org.
  const { data: level } = await supabase
    .from('budget_levels')
    .select('id')
    .eq('id', levelId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!level) return { error: 'Nivel no encontrado' };

  const { data: source } = await supabase
    .from('budget_typologies')
    .select('id')
    .eq('id', sourceTypologyId)
    .eq('organization_id', orgId)
    .maybeSingle();
  if (!source) return { error: 'Tipología de origen no encontrada' };

  const name = (formData.get('name') as string)?.trim();
  if (!name) return { error: 'El nombre es obligatorio' };
  const description = (formData.get('description') as string)?.trim() || null;
  const multiplier = parseFloat(formData.get('multiplier') as string) || 1;

  const { data: last } = await supabase
    .from('budget_typologies')
    .select('display_order')
    .eq('level_id', levelId)
    .order('display_order', { ascending: false })
    .limit(1)
    .maybeSingle();

  const { data: created, error: insErr } = await supabase
    .from('budget_typologies')
    .insert({
      organization_id: orgId,
      level_id: levelId,
      name,
      description,
      multiplier,
      display_order: last !== null ? last.display_order + 1 : 0,
    })
    .select('id')
    .single();
  if (insErr || !created) return { error: insErr?.message ?? 'No se pudo crear la tipología' };

  // Copiar líneas de la origen con cantidades en 0.
  const { data: srcItems } = await supabase
    .from('budget_items')
    .select(
      'subcategory_key, family_code, free_description, brand, unit_symbol, unit_price, notes, display_order, catalog_item_id, derived_from_catalog_item_id, derived_from_supplier_price_id, supplier_price_id, recipe_id',
    )
    .eq('typology_id', sourceTypologyId)
    .order('display_order', { ascending: true });

  if (srcItems && srcItems.length > 0) {
    const rows = srcItems.map((it) => ({
      organization_id: orgId,
      typology_id: created.id,
      quantity_base: 0, // cantidades vacías por diseño
      subcategory_key: it.subcategory_key,
      family_code: it.family_code,
      free_description: it.free_description,
      brand: it.brand,
      unit_symbol: it.unit_symbol,
      unit_price: it.unit_price,
      notes: it.notes,
      display_order: it.display_order,
      catalog_item_id: it.catalog_item_id,
      derived_from_catalog_item_id: it.derived_from_catalog_item_id,
      derived_from_supplier_price_id: it.derived_from_supplier_price_id,
      supplier_price_id: it.supplier_price_id,
      recipe_id: it.recipe_id,
    }));
    const { error: copyErr } = await supabase.from('budget_items').insert(rows);
    if (copyErr) return { error: `Tipología creada pero falló la copia de ítems: ${copyErr.message}` };
  }

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  return { success: true, typologyId: created.id };
}
```

- [ ] **Step 2: Verificar columnas reales de `budget_items`**

Run: `npx tsc --noEmit`
Expected: PASS. Si tsc marca columnas inexistentes en el insert (p. ej. una de las `derived_from_*` o `supplier_price_id`), comparar contra el `select` de `page.tsx:196-198` (que lista las columnas vigentes) y ajustar. No agregar columnas que no existan.

- [ ] **Step 3: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts"
git commit -m "feat(computo): action duplicateTypology (copia items con cantidades en 0)"
```

### Task 6: NewTypologyModal (blanco / duplicar)

**Files:**
- Create: `.../revisiones/[revisionId]/NewTypologyModal.tsx`

- [ ] **Step 1: Crear el modal**

Usa el `Modal` base del proyecto. Recibe `levels` para listar tipologías de toda la revisión como orígenes de duplicación.

```tsx
'use client';

import { useState, useTransition } from 'react';
import Modal from '@/components/ui/Modal';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { createTypology, duplicateTypology } from './actions';

type TypologyLite = { id: string; name: string };
type LevelLite = { id: string; name: string; budget_typologies: TypologyLite[] };

export default function NewTypologyModal({
  open,
  onClose,
  projectId,
  revisionId,
  levelId,
  levels,
}: {
  open: boolean;
  onClose: () => void;
  projectId: string;
  revisionId: string;
  levelId: string;
  levels: LevelLite[];
}) {
  const [mode, setMode] = useState<'blank' | 'duplicate'>('blank');
  const [sourceId, setSourceId] = useState('');
  const [error, setError] = useState<string | null>(null);
  const [isPending, start] = useTransition();

  // Todas las tipologías de la revisión (de cualquier nivel) como orígenes.
  const sources = levels.flatMap((l) =>
    l.budget_typologies.map((t) => ({ id: t.id, label: `${l.name} · ${t.name}` })),
  );
  const canDuplicate = sources.length > 0;

  function handleSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const fd = new FormData(e.currentTarget);
    start(async () => {
      const result =
        mode === 'duplicate'
          ? await duplicateTypology(projectId, revisionId, levelId, sourceId, fd)
          : await createTypology(projectId, revisionId, levelId, fd);
      if (result.error) setError(result.error);
      else { onClose(); setMode('blank'); setSourceId(''); }
    });
  }

  return (
    <Modal open={open} onClose={onClose} title="Nueva tipología">
      <form onSubmit={handleSubmit} className="space-y-4">
        {/* Selector de modo */}
        <div className="flex gap-2">
          <button
            type="button"
            onClick={() => setMode('blank')}
            className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme ${
              mode === 'blank' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'
            }`}
          >
            En blanco
          </button>
          <button
            type="button"
            disabled={!canDuplicate}
            onClick={() => setMode('duplicate')}
            title={canDuplicate ? '' : 'No hay tipologías para copiar'}
            className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme disabled:opacity-40 ${
              mode === 'duplicate' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'
            }`}
          >
            Duplicar existente
          </button>
        </div>

        {mode === 'duplicate' && (
          <div>
            <label className="mb-1 block text-ui-sm font-medium text-fg">
              Copiar de <span className="text-neg">*</span>
            </label>
            <select
              required
              value={sourceId}
              onChange={(e) => setSourceId(e.target.value)}
              className={SEL}
            >
              <option value="" disabled>Elegí una tipología…</option>
              {sources.map((s) => (
                <option key={s.id} value={s.id}>{s.label}</option>
              ))}
            </select>
            <p className="mt-1 text-ui-sm text-faint">
              Copia los ítems (familia + ítem) con las cantidades vacías. Recargás sólo las cantidades.
            </p>
          </div>
        )}

        <div className="grid grid-cols-[1fr_auto] gap-3">
          <div>
            <label className="mb-1 block text-ui-sm font-medium text-fg">
              Nombre <span className="text-neg">*</span>
            </label>
            <input name="name" type="text" required autoFocus maxLength={200}
              placeholder="Ej: Monoambiente, Local tipo A…" className={IN} />
          </div>
          <div>
            <label className="mb-1 block text-ui-sm font-medium text-fg">Multiplicador</label>
            <input name="multiplier" type="number" step="0.001" min="0" defaultValue="1"
              className={`${IN} w-24`} />
          </div>
        </div>
        <div>
          <label className="mb-1 block text-ui-sm font-medium text-fg">Descripción</label>
          <input name="description" type="text" maxLength={300}
            placeholder="Descripción breve" className={IN} />
        </div>

        {error && <p className="text-ui-sm text-neg">{error}</p>}

        <div className="flex items-center gap-3">
          <button type="submit" disabled={isPending || (mode === 'duplicate' && !sourceId)} className={BTN}>
            {isPending ? 'Guardando…' : mode === 'duplicate' ? 'Duplicar tipología' : 'Crear tipología'}
          </button>
          <button type="button" onClick={onClose} className="text-ui-base text-muted hover:text-fg">
            Cancelar
          </button>
        </div>
      </form>
    </Modal>
  );
}
```

- [ ] **Step 2: Verificar la firma de `Modal`**

Leer `components/ui/Modal.tsx` y confirmar las props (`open`, `onClose`, `title`, `children`). Ajustar el uso si la API difiere (p. ej. si usa `isOpen` en vez de `open`).

Run: `npx tsc --noEmit`
Expected: PASS tras alinear las props del Modal.

- [ ] **Step 3: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/NewTypologyModal.tsx"
git commit -m "feat(computo): NewTypologyModal con alta en blanco o duplicando"
```

### Task 7: StructureColumn + wiring (reemplaza las 2 columnas)

**Files:**
- Create: `.../revisiones/[revisionId]/StructureColumn.tsx`
- Modify: `RevisionWorkspace.tsx` (reemplazar los 2 `<aside>` de Niveles/Tipologías + strip por `StructureColumn`)

- [ ] **Step 1: Crear StructureColumn**

Visual aprobado: nivel activo con texto verde + chevron; tipologías indentadas con guía gris; tipología activa con tramo neón + texto verde + recuadro. Reusa `EditLevelInline`/`EditTypologyInline` para la edición inline (se renderizan en su modo "vista" propio, que ya trae el botón "editar"). Para mantener el visual nuevo, este componente NO usa el render de vista de esos inline; en cambio dispara `onEditLevel`/`onEditTypology` que abren su modo edición — **alternativa simple:** mantener `EditLevelInline`/`EditTypologyInline` SOLO para edición, y renderizar acá la fila de vista nueva. Para no duplicar la lógica de guardado, este componente renderiza la fila de vista nueva y, al tocar "editar", monta el inline existente en modo edición.

```tsx
'use client';

import { useState } from 'react';
import { ChevronRight, ChevronDown, Plus } from 'lucide-react';
import { BTN } from '@/lib/ui-classes';
import EditLevelInline from './EditLevelInline';
import EditTypologyInline from './EditTypologyInline';
import NewLevelForm from './NewLevelForm';
import NewTypologyModal from './NewTypologyModal';

type TypologyRow = { id: string; name: string; description: string | null; multiplier: number; display_order: number };
type LevelRow = { id: string; name: string; description: string | null; multiplier: number; display_order: number; budget_typologies: TypologyRow[] };

function fmtMult(m: number | string) { return `×${parseFloat(String(m))}`; }

export default function StructureColumn({
  levels,
  displayLevelId,
  displayTypologyId,
  onSelectLevel,
  onSelectTypology,
  projectId,
  revisionId,
  locked,
}: {
  levels: LevelRow[];
  displayLevelId: string | null;
  displayTypologyId: string | null;
  onSelectLevel: (level: LevelRow) => void;
  onSelectTypology: (typ: TypologyRow) => void;
  projectId: string;
  revisionId: string;
  locked: boolean;
}) {
  const [editingLevelId, setEditingLevelId] = useState<string | null>(null);
  const [editingTypId, setEditingTypId] = useState<string | null>(null);
  const [newTypOpen, setNewTypOpen] = useState(false);

  return (
    <aside className="flex w-56 shrink-0 flex-col overflow-hidden border-r border-line bg-surface">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <p className="text-ui-label font-semibold uppercase tracking-label text-faint">Estructura</p>
      </div>

      <ul className="flex-1 overflow-y-auto py-1.5">
        {levels.length === 0 ? (
          <li className="px-4 py-4 text-ui-base text-faint">Sin niveles.</li>
        ) : (
          levels.map((level) => {
            const isActiveLevel = displayLevelId === level.id;
            if (editingLevelId === level.id) {
              return (
                <li key={level.id}>
                  <EditLevelInline
                    level={level} isActive={isActiveLevel} onSelect={() => onSelectLevel(level)}
                    projectId={projectId} revisionId={revisionId} locked={locked}
                    /* EditLevelInline arranca en modo vista; para forzar edición se
                       reusa tal cual: tras guardar, cerramos editing. Si su API no
                       expone "edición forzada", dejar editingLevelId en null y usar
                       el botón "editar" interno del inline. */
                  />
                </li>
              );
            }
            return (
              <li key={level.id}>
                {/* Fila de NIVEL (vista nueva) */}
                <div className="group relative flex items-center gap-2 px-3 py-2">
                  <button
                    type="button"
                    onClick={() => onSelectLevel(level)}
                    className="flex min-w-0 flex-1 items-center gap-2 text-left"
                  >
                    {isActiveLevel
                      ? <ChevronDown size={13} strokeWidth={2} className="shrink-0 text-accent-ink" aria-hidden />
                      : <ChevronRight size={13} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />}
                    <span className={`truncate text-ui-base font-semibold ${isActiveLevel ? 'text-accent-ink' : 'text-fg'}`} title={level.name}>
                      {level.name}
                    </span>
                    <span className="ml-auto shrink-0 font-mono text-ui-label text-faint">{fmtMult(level.multiplier)}</span>
                  </button>
                  {!locked && (
                    <button type="button" onClick={() => setEditingLevelId(level.id)}
                      className="text-ui-label text-faint opacity-0 transition-theme hover:text-fg group-hover:opacity-100">
                      editar
                    </button>
                  )}
                </div>

                {/* Tipologías del nivel activo (indentadas + guía gris) */}
                {isActiveLevel && (
                  <div className="ml-[22px] border-l border-line-2/60 py-0.5">
                    {level.budget_typologies.length === 0 ? (
                      <p className="px-3 py-1.5 text-ui-sm text-faint">Sin tipologías.</p>
                    ) : (
                      level.budget_typologies.map((typ) => {
                        const on = displayTypologyId === typ.id;
                        if (editingTypId === typ.id) {
                          return (
                            <EditTypologyInline key={typ.id} typology={typ} isActive={on}
                              onSelect={() => onSelectTypology(typ)} projectId={projectId}
                              revisionId={revisionId} locked={locked} />
                          );
                        }
                        return (
                          <div key={typ.id} className="group relative">
                            <button
                              type="button"
                              onClick={() => onSelectTypology(typ)}
                              className={`relative flex w-full items-center gap-2 rounded-r-input py-1.5 pl-4 pr-3 text-left text-ui-sm transition-theme ${
                                on ? 'bg-raise font-semibold text-accent-ink' : 'text-muted hover:bg-row-hover hover:text-fg'
                              }`}
                            >
                              {on && (
                                <span aria-hidden className="absolute -left-px top-1.5 bottom-1.5 w-[2.5px] rounded bg-accent animate-navglow" />
                              )}
                              <span className="truncate" title={typ.name}>{typ.name}</span>
                              <span className={`ml-auto shrink-0 font-mono text-ui-label ${on ? 'text-muted' : 'text-faint'}`}>{fmtMult(typ.multiplier)}</span>
                            </button>
                          </div>
                        );
                      })
                    )}
                    {!locked && (
                      <button type="button" onClick={() => setNewTypOpen(true)}
                        className="flex items-center gap-1 py-1.5 pl-4 pr-3 text-ui-sm text-faint transition-theme hover:text-fg">
                        <Plus size={13} strokeWidth={2} aria-hidden /> Nueva tipología
                      </button>
                    )}
                  </div>
                )}
              </li>
            );
          })
        )}
      </ul>

      {!locked && (
        <div className="border-t border-line px-3 py-3">
          <NewLevelForm projectId={projectId} revisionId={revisionId} />
        </div>
      )}

      {displayLevelId && (
        <NewTypologyModal
          open={newTypOpen}
          onClose={() => setNewTypOpen(false)}
          projectId={projectId}
          revisionId={revisionId}
          levelId={displayLevelId}
          levels={levels}
        />
      )}
    </aside>
  );
}
```

> **Nota de edición inline:** `EditLevelInline`/`EditTypologyInline` arrancan en modo vista con su propio botón "editar". Para integrarlos limpio: en Step 1, en lugar de duplicar su fila de vista, se puede renderizar el inline existente directamente (con su vista) y abandonar la fila de vista nueva — pero eso pierde el visual aprobado. **Decisión:** mantener la fila de vista nueva y, al editar, agregarles a `EditLevelInline`/`EditTypologyInline` una prop opcional `startEditing?: boolean` (default false) que los monte ya en modo edición. Implementar esa prop en ambos (un `useState(startEditing ?? false)` en vez de `useState(false)`), y al guardar/cancelar llamar un `onDone` que limpie `editingLevelId`/`editingTypId`. Esto es un cambio chico y aditivo en esos dos archivos.

- [ ] **Step 2: Agregar prop `startEditing`/`onDone` a EditLevelInline y EditTypologyInline**

En `EditLevelInline.tsx`: cambiar `const [editing, setEditing] = useState(false);` por `useState(startEditing ?? false)` y agregar props `startEditing?: boolean; onDone?: () => void;`. En el `else` de `handleSubmit` y en Cancelar, llamar `onDone?.()`. Igual en `EditTypologyInline.tsx`. Pasar `startEditing onDone={() => setEditingLevelId(null)}` desde StructureColumn.

- [ ] **Step 3: Wire en RevisionWorkspace — reemplazar las 2 columnas + strip**

En `RevisionWorkspace.tsx`, eliminar los dos `<aside>` (Niveles, líneas 890-921; Tipologías, 924-968) y el strip de colapso (971-984), y en su lugar (después de `{!focusMode && <IconRail activeKey="computo" />}`) poner:

```tsx
        {!focusMode && (
          <StructureColumn
            levels={levels}
            displayLevelId={displayLevelId}
            displayTypologyId={displayTypologyId}
            onSelectLevel={handleSelectLevel}
            onSelectTypology={handleSelectTypology}
            projectId={projectId}
            revisionId={revisionId}
            locked={revLocked}
          />
        )}
```

Agregar import: `import StructureColumn from './StructureColumn';`. Quitar imports que queden sin uso (`NewLevelForm`, `NewTypologyForm`, `EditLevelInline`, `EditTypologyInline` ya se consumen dentro de StructureColumn; `navCollapsed` y su `useState` se eliminan). `handleSelectLevel`/`handleSelectTypology` ya existen (líneas 796-803) y se reusan.

- [ ] **Step 4: Verificar tsc + lint + build**

Run: `npx tsc --noEmit && npm run lint && npm run build`
Expected: PASS. Eliminar `navCollapsed`/`setNavCollapsed` y los imports sobrantes.

- [ ] **Step 5: Smoke funcional**

Crear nivel; seleccionar un nivel (se expande, texto verde); seleccionar tipología (recuadro + neón + texto verde); "Nueva tipología" → modal → en blanco crea vacía; → duplicar desde una tipología de **otro nivel** copia los ítems con cantidades en 0; editar nombre/multiplicador funciona; el total de la revisión no cambia por duplicar (cantidades 0 = aporte 0).

- [ ] **Step 6: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/StructureColumn.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/EditLevelInline.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/EditTypologyInline.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx"
git commit -m "feat(computo): columna Estructura unica (niveles+tipologias anidadas)"
```

---

## TANDA 4 — Tabla: omnibar + chips + secciones

### Task 8: Handlers de routing en RevisionWorkspace + ComputeOmnibar

**Files:**
- Modify: `RevisionWorkspace.tsx` (agregar `onOmnibarAdd` + estado `activeSectionKey`)
- Create: `.../revisiones/[revisionId]/ComputeOmnibar.tsx`

- [ ] **Step 1: Handler `resolveSectionForCategory` + `onOmnibarAdd` en RevisionWorkspace**

Agregar dentro del componente, cerca de los otros handlers. Importar la action de sección:

```tsx
import { addRevisionComputeSection } from './actions';
```

```tsx
  // Tanda 4 — alta rápida desde el omnibar. Resuelve la sección de la categoría
  // del ítem; si no existe, la crea (operación estructural, breve await) y luego
  // alta optimista del ítem. Si existe, 100% optimista.
  const onOmnibarAdd = useCallback(
    async (catalogItemId: string, fields: NewItemFields) => {
      const item = effectiveCatalogData?.items.find((i) => i.id === catalogItemId);
      const categoryId = item?.category_id ?? null;
      // sección existente para esa categoría (subcategory_key === catalog_category_id)
      let section = sectionsState.find((s) => s.catalogCategoryId === categoryId);
      if (!section && categoryId) {
        // crear sección material por default (las de M.O. se crean por "+ Categoría")
        const fd = new FormData();
        fd.set('catalog_category_id', categoryId);
        fd.set('cost_type', 'material');
        const res = await addRevisionComputeSection(projectId, revisionId, fd);
        if (res.error) return { error: res.error };
        // revalidatePath del server refresca props → sectionsState se resincroniza;
        // para no esperar el round-trip completo, empujamos una sección optimista.
        const tempSection: ComputeSection = {
          key: categoryId,
          label: catalogData?.categories.find((c) => c.id === categoryId)?.name ?? categoryId,
          costType: 'material',
          catalogCategoryId: categoryId,
          sectionId: ('sectionId' in res ? (res.sectionId as string) : null) ?? null,
          variosPct: 0.15,
        };
        setSectionsState((prev) =>
          prev.some((s) => s.key === categoryId) ? prev : [...prev, tempSection],
        );
        section = tempSection;
      }
      if (!section) return { error: 'No se pudo resolver la categoría del ítem' };
      onItemCreate(displayTypology!.id, section.key, fields);
      setActiveSectionKey(section.key);
      return { ok: true };
    },
    [effectiveCatalogData, sectionsState, catalogData, projectId, revisionId, onItemCreate, displayTypology],
  );
```

Agregar el estado de sección activa (cerca de los otros `useState`):

```tsx
  const [activeSectionKey, setActiveSectionKey] = useState<string | null>(null);
```

> Confirmar que `addRevisionComputeSection` devuelve el id de la sección creada; si hoy sólo devuelve `{ success }`, agregar `sectionId` a su return (cambio aditivo en `actions.ts`). Si no se puede, dejar `sectionId: null` y confiar en el resync de props (el ítem optimista cae en `key=categoryId`, que coincide con el `subcategory_key` que el server asigna).

- [ ] **Step 2: Crear ComputeOmnibar**

Buscador con el motor canónico `matchesQuery` (`lib/textSearch`). Al elegir un ítem, muestra cantidad inline + (unidad/marca/precio precargados como en la add-row). Confirmar con Enter o "+ Cargar".

```tsx
'use client';

import { useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import type { CatalogData, NewItemFields } from './SubcategoryComputeSection';

export default function ComputeOmnibar({
  catalogData,
  onAdd,
  disabled,
}: {
  catalogData: CatalogData | null;
  onAdd: (catalogItemId: string, fields: NewItemFields) => Promise<{ ok?: boolean; error?: string }>;
  disabled?: boolean;
}) {
  const [q, setQ] = useState('');
  const [openList, setOpenList] = useState(false);
  const [picked, setPicked] = useState<{ id: string; designation: string } | null>(null);
  const [qty, setQty] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  const recipesByComposite = catalogData?.recipesByComposite ?? {};
  function isCompositeSelectable(i: { id: string; kind?: 'simple' | 'composite' }) {
    if (i.kind !== 'composite') return true;
    return (recipesByComposite[i.id]?.length ?? 0) > 0;
  }

  const matches = useMemo(() => {
    if (!catalogData || q.trim().length < 2) return [];
    return catalogData.items
      .filter(isCompositeSelectable)
      .filter((i) => matchesQuery(i.designation, q))
      .slice(0, 12);
  }, [catalogData, q]);

  function pick(id: string, designation: string) {
    setPicked({ id, designation });
    setOpenList(false);
    setQ(designation);
    setTimeout(() => qtyRef.current?.focus(), 0);
  }

  async function commit() {
    setError(null);
    if (!picked || !catalogData) { setError('Elegí un ítem de la lista'); return; }
    const item = catalogData.items.find((i) => i.id === picked.id);
    if (!item) { setError('Ítem no encontrado'); return; }
    const qtyNum = parseFloat((qty || '1').replace(',', '.'));

    // Precarga marca/unidad/precio igual que handleItemChange de la add-row.
    const unit = item.unit_id ? (catalogData.unitMap[item.unit_id] ?? '') : '';
    let brand = ''; let price: number | null = null;
    let supplierPriceId: string | null = null; let recipeId: string | null = null;

    if (item.kind === 'composite') {
      const recipes = catalogData.recipesByComposite?.[item.id] ?? [];
      const def = recipes.find((r) => r.is_default) ?? recipes[0] ?? null;
      recipeId = def?.id ?? null;
      brand = def?.name ?? '';
      const total = def ? (catalogData.recipePricesById?.[def.id]?.total ?? null) : null;
      price = total != null ? Math.round(total) : null;
    } else {
      const options = catalogData.officialOptionsByCatalogId?.[item.id] ?? [];
      if (options.length > 0) {
        const cheapest = options[0];
        brand = cheapest.brand ?? '';
        price = Math.round(cheapest.per_base_ars);
        supplierPriceId = cheapest.id;
      } else {
        const bp = catalogData.bestPrices[item.id];
        brand = bp?.brand ?? '';
        if (bp && bp.net_price != null) {
          price = bp.currency === 'USD' && bp.usd_rate ? Math.round(bp.net_price * bp.usd_rate) : Math.round(bp.net_price);
        }
      }
    }

    const fields: NewItemFields = {
      free_description: item.designation,
      family_code: item.family_id ? (catalogData.families.find((f) => f.id === item.family_id)?.name ?? null) : null,
      brand: brand || null,
      unit_symbol: unit || null,
      quantity_base: Number.isFinite(qtyNum) ? qtyNum : 0,
      unit_price: price,
      notes: null,
      catalog_item_id: item.id,
      supplier_price_id: supplierPriceId,
      recipe_id: item.kind === 'composite' ? recipeId : null,
    };

    const res = await onAdd(item.id, fields);
    if (res.error) { setError(res.error); return; }
    setPicked(null); setQ(''); setQty('1');
  }

  return (
    <div className="mb-4">
      <div className="flex items-center gap-2 rounded-card border border-line-2 bg-surface-2 px-3 py-2.5">
        <Search size={18} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />
        <div className="relative flex-1">
          <input
            type="text"
            value={q}
            disabled={disabled}
            onChange={(e) => { setQ(e.target.value); setPicked(null); setOpenList(true); }}
            onFocus={() => setOpenList(true)}
            onBlur={() => setTimeout(() => setOpenList(false), 150)}
            placeholder="Agregá un ítem — escribí código o descripción…"
            aria-label="Agregar ítem"
            className="w-full bg-transparent text-ui-body text-fg placeholder:text-faint focus:outline-none"
          />
          {openList && matches.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-72 overflow-y-auto rounded-input border border-line bg-surface shadow-pop">
              {matches.map((i) => (
                <button key={i.id} type="button"
                  onMouseDown={(e) => { e.preventDefault(); pick(i.id, i.designation); }}
                  className="block w-full truncate px-3 py-2 text-left text-ui-base text-fg transition-theme hover:bg-row-hover">
                  {i.designation}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Cantidad inline (aparece al elegir) */}
        {picked && (
          <input
            ref={qtyRef}
            type="text"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') void commit(); }}
            aria-label="Cantidad"
            className="w-20 rounded-input border border-line-2 bg-inset px-2 py-1.5 text-right text-ui-base text-fg focus:border-accent focus:outline-none"
          />
        )}

        <button type="button" disabled={disabled} onClick={() => void commit()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-ui-base font-semibold text-white transition-theme hover:brightness-110">
          <Plus size={16} strokeWidth={2} className="text-accent" aria-hidden /> Cargar
        </button>
      </div>
      {error && <p className="mt-1 text-ui-sm text-neg">{error}</p>}
    </div>
  );
}
```

- [ ] **Step 3: Verificar tsc + build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS (el omnibar todavía no se monta; se monta en Task 9).

- [ ] **Step 4: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/ComputeOmnibar.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts"
git commit -m "feat(computo): omnibar de carga rapida con auto-ruteo a categoria"
```

### Task 9: CategoryChips + montaje de omnibar/chips en TypologyComputeBlock

**Files:**
- Create: `.../revisiones/[revisionId]/CategoryChips.tsx`
- Modify: `TypologyComputeBlock.tsx` (montar omnibar arriba + chips + pasar `activeSectionKey`)
- Modify: `RevisionWorkspace.tsx` (pasar `onOmnibarAdd`, `activeSectionKey`, `setActiveSectionKey` al bloque)

- [ ] **Step 1: Crear CategoryChips**

```tsx
'use client';

import { Plus } from 'lucide-react';
import type { ComputeSection } from '@/lib/constants';

export default function CategoryChips({
  sections,
  itemsCountBySection,
  activeKey,
  onSelect,
  itemCount,
  rightAddSlot,
}: {
  sections: ComputeSection[];
  itemsCountBySection: Record<string, number>;
  activeKey: string | null;
  onSelect: (key: string) => void;
  itemCount: number;
  rightAddSlot: React.ReactNode; // AddSectionForm (reusa la lógica existente)
}) {
  return (
    <div className="mb-3 flex flex-wrap items-center gap-2">
      {sections.map((s) => {
        const on = activeKey === s.key;
        return (
          <button key={s.key} type="button" onClick={() => onSelect(s.key)}
            className={`inline-flex items-center gap-1.5 rounded-btn border px-3 py-1.5 text-ui-sm transition-theme ${
              on ? 'border-cta-border text-fg' : 'border-line-2 bg-surface-2 text-muted hover:text-fg'
            }`}>
            {on && <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden />}
            {s.label}
          </button>
        );
      })}
      <div className="text-faint">{rightAddSlot}</div>
      <span className="ml-auto text-ui-label uppercase tracking-label text-faint">
        {itemCount} ítems · {sections.length} categorías
      </span>
    </div>
  );
}
```

- [ ] **Step 2: Montar omnibar + chips en TypologyComputeBlock**

`TypologyComputeBlock.tsx` recibe nuevas props (`onOmnibarAdd`, `activeSectionKey`, `onSelectSection`) y un `catalogData`/`computeSections` que ya tiene. Arriba del listado de secciones, renderizar:

```tsx
      <ComputeOmnibar catalogData={catalogData} onAdd={onOmnibarAdd} disabled={locked} />
      <CategoryChips
        sections={computeSections}
        itemsCountBySection={{}}
        activeKey={activeSectionKey}
        onSelect={onSelectSection}
        itemCount={items.length}
        rightAddSlot={
          <AddSectionForm projectId={projectId} revisionId={revisionId}
            categories={availableCategories} usedCategoryIds={usedCategoryIds} locked={locked} />
        }
      />
```

Agregar imports de `ComputeOmnibar` y `CategoryChips`; agregar las props al type de `Props`; quitar el `AddSectionForm` viejo del encabezado "Cómputo" (líneas 113-123) ya que ahora vive en los chips. Pasar `activeSectionKey`/`onSelectSection` a cada `SubcategoryComputeSection` como `open`/`onToggleOpen` (Task 10).

- [ ] **Step 3: Wire props desde RevisionWorkspace**

En el render de `TypologyComputeBlock` (línea 1026), agregar:

```tsx
                onOmnibarAdd={onOmnibarAdd}
                activeSectionKey={activeSectionKey}
                onSelectSection={(key) => setActiveSectionKey(key)}
```

- [ ] **Step 4: Verificar tsc + lint + build**

Run: `npx tsc --noEmit && npm run lint && npm run build`
Expected: PASS.

- [ ] **Step 5: Smoke funcional**

El omnibar busca por descripción; elegir un ítem muestra el campo cantidad; "+ Cargar" lo agrega a la sección de su categoría (y la crea si no existía). Los chips listan las categorías en uso y "N ítems · M categorías" a la derecha. "+ Categoría" sigue creando secciones.

- [ ] **Step 6: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/CategoryChips.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/TypologyComputeBlock.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx"
git commit -m "feat(computo): chips de categoria + montaje del omnibar en el bloque"
```

### Task 10: Reskin del encabezado de sección + subtotal alineado + tokenización

**Files:**
- Modify: `SubcategoryComputeSection.tsx` (encabezado 1237-1250; toggle controlado; tokenización de colores crudos)

- [ ] **Step 1: Encabezado con regla de acento + subtotal siempre visible y alineado**

Reemplazar el `<button>` de toggle (líneas 1237-1250) por un encabezado en grid de 3 columnas (regla · medio · subtotal fijo a la derecha). El subtotal se calcula de `totalBase`+`variosBase`:

```tsx
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="grid w-full grid-cols-[3px_1fr_auto] items-center gap-2.5 px-3 py-2.5 text-left transition-theme hover:bg-row-hover"
        aria-expanded={open}
      >
        <span className={`h-4 w-[3px] rounded ${open ? 'bg-accent' : 'bg-line-2'}`} aria-hidden />
        <span className="flex min-w-0 items-center gap-2.5">
          <span className={`truncate text-ui-base font-semibold ${open ? 'text-fg' : 'text-muted'}`}>{subcategoryLabel}</span>
          <span className="shrink-0 text-ui-label text-faint">{items.length} ítems</span>
          {missingInSection > 0 && (
            <span className="shrink-0 rounded-chip bg-warn-soft px-1.5 py-0.5 text-ui-label text-warn">
              ⚠ {missingInSection} sin precio
            </span>
          )}
        </span>
        <span className="flex w-[150px] items-center justify-end gap-2 text-ui-sm text-muted tabular-nums">
          <span className="text-faint">Subtotal</span>
          <span className="font-semibold text-fg">{fmtPesos(totalBase + variosBase)}</span>
          <span className="w-3 text-center text-faint">{open ? '▴' : '▾'}</span>
        </span>
      </button>
```

Agregar antes del return el conteo de faltantes de la sección:

```tsx
  const missingInSection = items.filter((i) => i.unit_price == null || i.unit_price === 0).length;
```

- [ ] **Step 2: Toggle controlado por la sección activa (chips)**

`SubcategoryComputeSection` recibe `open`/`onToggleOpen` opcionales del padre (chips). Si llegan, el estado `open` se deriva de `activeSectionKey === subcategoryKey`; si no, usa su `useState` local. Cambiar:

```tsx
  const [openLocal, setOpenLocal] = useState(false);
  const open = controlledOpen ?? openLocal;
  const setOpen = (fn: (p: boolean) => boolean) => {
    if (onToggleOpen) onToggleOpen(subcategoryKey);
    else setOpenLocal(fn);
  };
```

(Props nuevas: `controlledOpen?: boolean; onToggleOpen?: (key: string) => void;`. El padre `TypologyComputeBlock` pasa `controlledOpen={activeSectionKey === sec.key}` y `onToggleOpen={onSelectSection}`.)

- [ ] **Step 3: Tokenizar los colores crudos del archivo**

Reemplazos exactos (todas son utilidades semánticas equivalentes):
- `bg-blue-400` (línea ~1079) → `bg-accent` ; `bg-emerald-400` (~1083) → `bg-muted`.
- `text-blue-600` (~1087, ~1822, ~1899) → `text-info-violet` (Stack2Icon de compuestos: violeta, coherente con Manual OT no — los compuestos usan acento. **Usar `text-accent-ink`** para el Stack2Icon, no violeta).
- `text-emerald-600` (~1088) → `text-muted`.
- `bg-blue-300` (~1147) → `bg-accent` ; `bg-emerald-300` (~1147) → `bg-muted`.
- `bg-blue-50` / `hover:bg-blue-50` en RecipeSelectorInline (~706-708) → `bg-row-hover` / `hover:bg-row-hover`.
- `text-violet-700` (pack format, ~584) → `text-info-violet`.
- `text-blue-700` (~1313) → `text-accent-ink`.

> Nota: el azul/esmeralda eran material/labor. Tras el cambio, **material = acento, labor = muted** (coincide con el gauge del gadget). El `Stack2Icon` (compuesto) va en `text-accent-ink`.

- [ ] **Step 4: Verificar tsc + lint + build**

Run: `npx tsc --noEmit && npm run lint && npm run build`
Expected: PASS. Grep de control: `rg "blue-|emerald-|violet-700|gray-[0-9]" "app/.../SubcategoryComputeSection.tsx"` → sin resultados.

- [ ] **Step 5: Smoke funcional**

Secciones colapsan/expanden; el subtotal se ve alineado en todas (abiertas y cerradas); clic en chip abre la sección correspondiente; alta/edición/eliminación/Varios optimista intactos; compuestos con su selector de receta sin regresión; sin colores crudos.

- [ ] **Step 6: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/TypologyComputeBlock.tsx"
git commit -m "feat(computo): reskin de secciones (regla acento + subtotal alineado) + tokenizacion"
```

---

## TANDA 5 — Gadget de insight

### Task 11: Helper de madurez compartido + componentes de gráfico

**Files:**
- Create: `lib/revisionMaturity.ts`
- Modify: `RevisionAnalysisPanel.tsx` (usar el helper — behavior-preserving)
- Create: `components/ui/charts/Donut.tsx`, `GaugeSemi.tsx`, `BarsRanking.tsx`

- [ ] **Step 1: Extraer el helper de madurez**

`lib/revisionMaturity.ts` con la lógica HOY inline en `RevisionAnalysisPanel.tsx:41-66, 364-429`:

```ts
import {
  buildAnalysisRows, summarizeAnalysis, compositeState,
  type PriceMaturity, type CompositeState, type AnalysisCatalogLookup,
  type TypologyMultiplierMap, type AnalysisItem,
} from '@/lib/priceMaturity';
import type { CatalogData, ComponentResolved } from '@/app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection';

const COMPONENT_STATE_TO_MATURITY: Record<ComponentResolved['price_state'], PriceMaturity> = {
  oficial: 'oficial', manual: 'manual_ot', proyectado: 'proyectado', sugerido: 'sugerido', sin_precio: 'sin_precio',
};
const MATURITY_RANK: Record<PriceMaturity, number> = {
  oficial: 0, manual_ot: 1, proyectado: 2, sugerido: 3, sin_precio: 4,
};

export function deriveCompositeMaturity(components: ComponentResolved[]): { worst: PriceMaturity; state: CompositeState } {
  if (components.length === 0) return { worst: 'sin_precio', state: 'sin_precio' };
  let worst: PriceMaturity = 'oficial';
  const maturities: PriceMaturity[] = [];
  for (const c of components) {
    const m = c.missing ? 'sin_precio' : COMPONENT_STATE_TO_MATURITY[c.price_state];
    maturities.push(m);
    if (MATURITY_RANK[m] > MATURITY_RANK[worst]) worst = m;
  }
  return { worst, state: compositeState(maturities) };
}

type LevelLite = { multiplier: number | string; budget_typologies: { id: string; multiplier: number | string }[] };

export function buildMultipliers(levels: LevelLite[]): TypologyMultiplierMap {
  const out: TypologyMultiplierMap = {};
  for (const lvl of levels) {
    const lvlMult = parseFloat(String(lvl.multiplier));
    for (const typ of lvl.budget_typologies) out[typ.id] = { typMult: parseFloat(String(typ.multiplier)), lvlMult };
  }
  return out;
}

export function buildRevisionLookup(catalogData: CatalogData | null): AnalysisCatalogLookup {
  const categoriesById: Record<string, string> = {};
  const familyNameById: Record<string, string> = {};
  const catalogItemsById: Record<string, { category_id: string | null; family_id: string | null; unit_id: string | null }> = {};
  const bestPriceSourceById: Record<string, 'oficial' | 'manual_ot' | 'proyectado' | 'sugerido'> = {};
  const recipeMaturityById: Record<string, PriceMaturity> = {};
  const recipeCompositeStateById: Record<string, CompositeState> = {};
  if (catalogData) {
    for (const c of catalogData.categories) categoriesById[c.id] = c.name;
    for (const f of catalogData.families) familyNameById[f.id] = f.name;
    for (const ci of catalogData.items) {
      catalogItemsById[ci.id] = { category_id: ci.category_id ?? null, family_id: ci.family_id ?? null, unit_id: ci.unit_id ?? null };
    }
    for (const [id, bp] of Object.entries(catalogData.bestPrices)) bestPriceSourceById[id] = bp.source ?? 'oficial';
    if (catalogData.recipePricesById) {
      for (const [rid, rp] of Object.entries(catalogData.recipePricesById)) {
        const { worst, state } = deriveCompositeMaturity(rp.components_resolved ?? []);
        recipeMaturityById[rid] = worst;
        recipeCompositeStateById[rid] = state;
      }
    }
  }
  return {
    categoriesById, familyNameById, unitSymbolById: catalogData?.unitMap ?? {},
    catalogItemsById, bestPriceSourceById,
    supplierPriceSourceById: catalogData?.supplierPriceSourceById ?? {},
    recipeMaturityById, recipeCompositeStateById,
  };
}

export type { AnalysisItem };
export { buildAnalysisRows, summarizeAnalysis };
```

- [ ] **Step 2: Refactor del panel para usar el helper (sin cambiar comportamiento)**

En `RevisionAnalysisPanel.tsx`: borrar las definiciones locales `COMPONENT_STATE_TO_MATURITY` (41-47), `MATURITY_RANK` (50-52) y `deriveCompositeMaturity` (56-66); importar `deriveCompositeMaturity, buildRevisionLookup, buildMultipliers` de `@/lib/revisionMaturity`. Reemplazar el `useMemo` `lookup` (364-407) por `useMemo(() => buildRevisionLookup(catalogData), [catalogData])` y el `multipliers` (420-429) por `useMemo(() => buildMultipliers(levels), [levels])`.

Run: `npx tsc --noEmit`
Expected: PASS. El panel sigue mostrando lo mismo (mismo cálculo, sólo movido).

- [ ] **Step 3: Donut.tsx**

El color de cada segmento se pasa por `style={{ stroke }}` con un token CSS (`var(--accent)`, etc.) — robusto, no depende de que existan utilidades `stroke-*`. El track usa `var(--bar-track)`.

```tsx
type Seg = { value: number; color: string; label: string };

export default function Donut({
  segments, size = 78, stroke = 6, centerTop, centerBottom,
}: {
  segments: Seg[];
  size?: number;
  stroke?: number;
  centerTop?: string;
  centerBottom?: string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const C = 100; // circunferencia normalizada (r = 15.915)
  let offset = 0;
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" role="img" aria-label="Distribución">
      <circle cx="21" cy="21" r="15.915" fill="none" style={{ stroke: 'var(--bar-track)' }} strokeWidth={stroke} />
      {segments.map((seg, i) => {
        const len = (seg.value / total) * C;
        const el = (
          <circle key={i} cx="21" cy="21" r="15.915" fill="none"
            style={{ stroke: seg.color }} strokeWidth={stroke}
            strokeDasharray={`${len} ${C - len}`} strokeDashoffset={-offset}
            transform="rotate(-90 21 21)" />
        );
        offset += len;
        return el;
      })}
      {centerTop && <text x="21" y="20.5" textAnchor="middle" style={{ fill: 'var(--text)' }} fontSize="7.5" fontWeight="700">{centerTop}</text>}
      {centerBottom && <text x="21" y="26" textAnchor="middle" style={{ fill: 'var(--faint)' }} fontSize="3.2">{centerBottom}</text>}
    </svg>
  );
}
```

> `InsightGadget` invoca `Donut` con `segments=[{ value, color: 'var(--accent)' | 'var(--info-violet)' | …, label }]` — coincide con el tipo `Seg` de arriba.

- [ ] **Step 4: GaugeSemi.tsx**

```tsx
export default function GaugeSemi({
  value, // 0..1 (proporción del primer color)
  color = 'var(--accent)',
  track = 'var(--bar-track)',
  centerLabel,
  size = 84,
}: {
  value: number;
  color?: string;
  track?: string;
  centerLabel?: string;
  size?: number;
}) {
  const pct = Math.max(0, Math.min(1, value));
  const len = Math.PI * 32; // longitud del arco (r=32)
  return (
    <svg width={size} height={size * 0.58} viewBox="0 0 80 46" role="img" aria-label="Proporción">
      <path d="M8 42 A32 32 0 0 1 72 42" fill="none" stroke={track} strokeWidth="7" strokeLinecap="round" />
      <path d="M8 42 A32 32 0 0 1 72 42" fill="none" stroke={color} strokeWidth="7" strokeLinecap="round"
        strokeDasharray={`${len * pct} ${len}`} />
      {centerLabel && <text x="40" y="38" textAnchor="middle" className="fill-fg" fontSize="11" fontWeight="700">{centerLabel}</text>}
    </svg>
  );
}
```

- [ ] **Step 5: BarsRanking.tsx**

```tsx
type Bar = { label: string; value: number };

export default function BarsRanking({ bars }: { bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  const total = bars.reduce((s, b) => s + b.value, 0) || 1;
  const sorted = [...bars].sort((a, b) => b.value - a.value);
  return (
    <div className="flex flex-col gap-2">
      {sorted.map((b, i) => {
        const pct = Math.round((b.value / total) * 100);
        return (
          <div key={b.label}>
            <div className="mb-1 flex justify-between text-ui-sm">
              <span className={i === 0 ? 'text-fg' : 'text-muted'}>{b.label}</span>
              <span className={`tabular-nums ${i === 0 ? 'font-semibold text-accent-ink' : 'text-faint'}`}>{pct}%</span>
            </div>
            <div className="h-1 overflow-hidden rounded bg-bar-track">
              <div className="h-full rounded" style={{ width: `${Math.round((b.value / max) * 100)}%`, background: i === 0 ? 'var(--accent)' : 'var(--bar-fill)' }} />
            </div>
          </div>
        );
      })}
    </div>
  );
}
```

- [ ] **Step 6: Verificar tsc + build**

Run: `npx tsc --noEmit && npm run build`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add lib/revisionMaturity.ts components/ui/charts "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionAnalysisPanel.tsx"
git commit -m "feat(charts): Donut/GaugeSemi/BarsRanking + helper de madurez compartido"
```

### Task 12: InsightGadget + wiring (reemplaza el gadget viejo)

**Files:**
- Create: `.../revisiones/[revisionId]/InsightGadget.tsx`
- Modify: `RevisionWorkspace.tsx` (reemplazar el `<aside>` gadget 1053-1180 por `InsightGadget`)

- [ ] **Step 1: Crear InsightGadget**

Recibe los datos ya calculados por el motor (`revisionTotal`, `totalMatl`, `totalLabor`, etc.) + `items`/`levels`/`catalogData` para la cobertura, y un `scope` con toggle. Para la cobertura usa el helper compartido.

```tsx
'use client';

import { useMemo, useState } from 'react';
import { TriangleAlert } from 'lucide-react';
import Donut from '@/components/ui/charts/Donut';
import GaugeSemi from '@/components/ui/charts/GaugeSemi';
import BarsRanking from '@/components/ui/charts/BarsRanking';
import { MATURITY_LABEL } from '@/lib/priceMaturity';
import { buildAnalysisRows, summarizeAnalysis, buildMultipliers, buildRevisionLookup } from '@/lib/revisionMaturity';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';
import type { ComputeSection } from '@/lib/constants';

type LevelRow = { id: string; name: string; multiplier: number; budget_typologies: { id: string; name: string; multiplier: number }[] };

function fmtPesos(n: number) { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function pct(part: number, total: number) { return total > 0 ? Math.round((part / total) * 100) : 0; }

const MATURITY_COLOR: Record<string, string> = {
  oficial: 'var(--accent)', manual_ot: 'var(--info-violet)', proyectado: 'var(--warn)',
  sugerido: 'var(--warn)', sin_precio: 'var(--neg)',
};

export default function InsightGadget({
  revisionTotal, totalMatl, totalLabor,
  items, levels, catalogData, sections,
  displayTypologyId,
  revMissingCount,
}: {
  revisionTotal: number;
  totalMatl: number;
  totalLabor: number;
  items: ManualItemRow[];
  levels: LevelRow[];
  catalogData: CatalogData | null;
  sections: ComputeSection[];
  displayTypologyId: string | null;
  revMissingCount: number;
}) {
  const [scope, setScope] = useState<'rev' | 'typ'>('rev');

  const scopedItems = scope === 'typ' && displayTypologyId
    ? items.filter((i) => i.typology_id === displayTypologyId)
    : items;

  const lookup = useMemo(() => buildRevisionLookup(catalogData), [catalogData]);
  const multipliers = useMemo(() => buildMultipliers(levels), [levels]);

  const rows = useMemo(
    () => buildAnalysisRows(
      scopedItems.map((i) => ({
        id: i.id, typology_id: i.typology_id, catalog_item_id: i.catalog_item_id,
        recipe_id: i.recipe_id, free_description: i.free_description, family_code: i.family_code,
        brand: i.brand, unit_symbol: i.unit_symbol, unit_price: i.unit_price, quantity_base: i.quantity_base,
        notes: i.notes, derived_from_catalog_item_id: i.derived_from_catalog_item_id,
        derived_from_supplier_price_id: i.derived_from_supplier_price_id, supplier_price_id: i.supplier_price_id,
      })),
      multipliers, lookup,
    ),
    [scopedItems, multipliers, lookup],
  );
  const breakdown = useMemo(() => summarizeAnalysis(rows), [rows]);

  // Total/Mat/MdO según scope
  const total = scope === 'rev' ? revisionTotal : rows.reduce((s, r) => s + r.impactArs, 0);
  const matSet = new Set(sections.filter((s) => s.costType === 'material').map((s) => s.key));
  const matl = scope === 'rev' ? totalMatl : rows.filter((r) => matSet.has(items.find((i) => i.id === r.id)?.subcategory_key ?? '')).reduce((s, r) => s + r.impactArs, 0);
  const labor = scope === 'rev' ? totalLabor : total - matl;

  // Cobertura — buckets con count > 0
  const buckets = (['oficial', 'manual_ot', 'proyectado', 'sugerido', 'sin_precio'] as const)
    .map((k) => ({ k, count: breakdown[k].count }))
    .filter((b) => b.count > 0);
  const coveredPct = pct(breakdown.oficial.count, breakdown.totalCount);

  // Peso por rubro (por sección, impacto)
  const weightBySection = useMemo(() => {
    const m: Record<string, number> = {};
    for (const r of rows) {
      const key = items.find((i) => i.id === r.id)?.subcategory_key ?? '_';
      m[key] = (m[key] ?? 0) + r.impactArs;
    }
    return sections
      .map((s) => ({ label: s.label, value: m[s.key] ?? 0 }))
      .filter((b) => b.value > 0);
  }, [rows, sections, items]);

  return (
    <aside className="flex w-60 shrink-0 flex-col overflow-y-auto border-l border-line bg-surface">
      {/* Total */}
      <div className="border-b border-line px-4 py-3">
        <div className="mb-1.5 flex items-center justify-between">
          <span className="text-ui-label font-semibold uppercase tracking-label text-faint">Total cómputo</span>
          <span className="flex overflow-hidden rounded-input border border-line-2 text-ui-label">
            <button type="button" onClick={() => setScope('rev')} className={`px-2 py-0.5 ${scope === 'rev' ? 'bg-raise text-fg' : 'text-faint'}`}>Rev</button>
            <button type="button" onClick={() => setScope('typ')} disabled={!displayTypologyId} className={`px-2 py-0.5 ${scope === 'typ' ? 'bg-raise text-fg' : 'text-faint'}`}>Tip</button>
          </span>
        </div>
        <p className="text-[30px] font-bold leading-none tabular-nums tracking-ui-tight text-fg">{fmtPesos(total)}</p>
        <p className="mt-1.5 text-ui-sm text-muted">Mat <b className="text-fg">{pct(matl, total)}%</b> · M.O. <b className="text-fg">{pct(labor, total)}%</b></p>
      </div>

      {/* Cobertura de precios */}
      <div className="border-b border-line px-4 py-3">
        <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">Cobertura de precios</p>
        <div className="flex items-center gap-3.5">
          <Donut
            segments={buckets.map((b) => ({ value: b.count, color: MATURITY_COLOR[b.k], label: MATURITY_LABEL[b.k] }))}
            centerTop={`${coveredPct}%`} centerBottom="actualizado"
          />
          <div className="flex flex-1 flex-col gap-1.5">
            {buckets.map((b) => (
              <div key={b.k} className="flex items-center gap-2 text-ui-sm">
                <span className="h-2 w-2 rounded-sm" style={{ background: MATURITY_COLOR[b.k] }} />
                <span className="text-muted">{MATURITY_LABEL[b.k]}</span>
                <span className="ml-auto font-semibold tabular-nums text-fg">{b.count}</span>
              </div>
            ))}
          </div>
        </div>
      </div>

      {/* M.O. vs Material */}
      <div className="border-b border-line px-4 py-3">
        <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">M.O. vs Material</p>
        <div className="flex items-center gap-3.5">
          <GaugeSemi value={total > 0 ? matl / total : 0} centerLabel={`${pct(matl, total)}%`} />
          <div className="flex flex-1 flex-col gap-1.5 text-ui-sm">
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-accent" /><span className="text-muted">Material</span><span className="ml-auto font-semibold tabular-nums text-fg">{fmtPesos(matl)}</span></div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 rounded-sm bg-muted" /><span className="text-muted">M.O.</span><span className="ml-auto font-semibold tabular-nums text-fg">{fmtPesos(labor)}</span></div>
          </div>
        </div>
      </div>

      {/* Peso por rubro */}
      {weightBySection.length > 0 && (
        <div className="border-b border-line px-4 py-3">
          <p className="mb-2.5 text-ui-label font-semibold uppercase tracking-label text-faint">Peso por rubro</p>
          <BarsRanking bars={weightBySection} />
        </div>
      )}

      {/* Alerta (sin botón Enviar a Compras) */}
      {revMissingCount > 0 && (
        <div className="m-3.5 flex items-start gap-2 rounded-card border border-warn/40 bg-warn-soft px-3 py-2.5 text-ui-sm text-warn animate-breathe">
          <TriangleAlert size={16} strokeWidth={2} className="mt-0.5 shrink-0" aria-hidden />
          <span><b>{revMissingCount} ítem{revMissingCount !== 1 ? 's' : ''} sin precio</b> — pedí revisión a Compras A.</span>
        </div>
      )}
    </aside>
  );
}
```

- [ ] **Step 2: Wire en RevisionWorkspace (reemplazar el gadget viejo)**

Reemplazar el `<aside>` del gadget (líneas 1053-1180) por:

```tsx
        {gadgetOpen && (
          <InsightGadget
            revisionTotal={revisionTotal}
            totalMatl={totalMatl}
            totalLabor={totalLabor}
            items={itemsState}
            levels={levels}
            catalogData={effectiveCatalogData}
            sections={sectionsState}
            displayTypologyId={displayTypologyId}
            revMissingCount={revMissingCount}
          />
        )}
```

Agregar `import InsightGadget from './InsightGadget';`. Quitar `pctStr`/`fmtCurrency`/`fmtMult` si quedan sin uso tras eliminar el gadget viejo (verificar — `fmtMult`/`fmtCurrency` se usan también en el panel Resumen, mantener los que sigan en uso).

- [ ] **Step 3: Gadget colapsable dentro de Foco**

El botón de colapso del gadget vivía en el header viejo. Agregar a la topbar (Task 4) un botón de toggle del gadget visible siempre (también en Foco):

```tsx
          <button type="button" onClick={() => setGadgetOpen((p) => !p)}
            className="inline-flex items-center rounded-input px-2 py-1 text-ui-base text-muted transition-theme hover:bg-raise hover:text-fg"
            title={gadgetOpen ? 'Ocultar panel' : 'Mostrar panel'} aria-pressed={gadgetOpen}>
            {gadgetOpen ? '⊙' : '○'}
          </button>
```

(Insertarlo antes del botón Foco.)

- [ ] **Step 4: Verificar tsc + lint + build**

Run: `npx tsc --noEmit && npm run lint && npm run build`
Expected: PASS. Limpiar helpers/imports sin uso.

- [ ] **Step 5: Smoke funcional**

El gadget muestra Total con toggle Rev/Tip (los números coinciden con el motor); el donut de Cobertura refleja la madurez real (Manual OT violeta); el gauge M.O./Material; las barras de Peso por rubro ordenadas mayor→menor con líder en acento; la alerta "X ítems sin precio" SIN botón "Enviar a Compras A". En Foco, el gadget se mantiene y se puede colapsar/expandir desde la topbar. Verificar en los 3 temas (anti-bug: superficies con `transition-theme`).

- [ ] **Step 6: Commit**

```bash
git add "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/InsightGadget.tsx" "app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx"
git commit -m "feat(computo): gadget de insight (cobertura/MO-material/peso) sin CTA de Compras"
```

---

## Cierre del bloque

- [ ] **E2E de la suite OT** (CLAUDE.md §16): con dev apagado, `npm run test:e2e` (corre contra build precompilado). Verificar que las pruebas de OT/cómputo siguen verdes; ajustar selectores frágiles si rompieron por el reskin (no son defectos de la app). Auto-limpieza §17 intacta.
- [ ] **Verificación en los 3 temas** (oscuro/grey/claro) de toda la pantalla.
- [ ] **Resumen de cierre** (CLAUDE.md §15): un párrafo breve, producto + archivos clave + estado de validación + pendientes.

---

## Self-Review (checklist del autor)

**Cobertura del spec:**
- Rail IEC → Task 3/4 ✓ · Estructura única → Task 7 ✓ · Duplicar tipología → Task 5/6 ✓ ·
  Omnibar → Task 8/9 ✓ · Chips → Task 9 ✓ · Reskin secciones + subtotal → Task 10 ✓ ·
  Gadget (donut/gauge/barras/alerta, sin CTA) → Task 11/12 ✓ · Toggle Rev/Tip → Task 12 ✓ ·
  Foco mantiene gadget colapsable → Task 4/12 ✓ · Manual OT violeta app-wide → Task 1/2 ✓ ·
  M.O. gris / Material acento → Task 10/12 ✓ · Subtotal alineado → Task 10 ✓.

**Riesgos abiertos a confirmar en ejecución (no bloquean el plan):**
1. API real de `components/ui/Modal.tsx` (props) — Task 6 Step 2 lo verifica antes de usar.
2. `addRevisionComputeSection` debe devolver `sectionId` para el caso omnibar→categoría nueva; si no, se agrega (aditivo) o se cae al resync de props — Task 8 Step 1.
3. Columnas exactas de `budget_items` en el insert de `duplicateTypology` — Task 5 Step 2 valida contra el `select` de `page.tsx`.
4. `EditLevelInline`/`EditTypologyInline` necesitan prop `startEditing`/`onDone` — Task 7 Step 2 (cambio aditivo chico).
5. Generación de utilidades `stroke-*` — Task 11 Step 3 usa `style={{ stroke: ... }}` para no depender de ellas.

**Sin placeholders de tipos:** los tipos `NewItemFields`, `CatalogData`, `ManualItemRow`, `ComputeSection`, `ComponentResolved`, `AnalysisItem` se importan de sus fuentes existentes; no se inventan firmas nuevas salvo props locales declaradas en cada componente.

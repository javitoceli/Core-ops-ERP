# Refinamiento OT · Cómputo (Fase B, 2ª tanda) — Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: usar `superpowers:executing-plans` o
> `superpowers:subagent-driven-development` para ejecutar tarea por tarea. Steps con
> checkbox (`- [ ]`).
>
> **Criterio de testing (CLAUDE.md §0):** TDD NO es obligatorio en este proyecto.
> La validación de cada tanda es `npm run lint` → `npx tsc --noEmit` → `npm run build`
> (con **dev server apagado**, CLAUDE.md §16) + smoke manual de la pantalla. Se
> agregan tests sólo donde aporten y sean robustos. No hay gate de "sin test no se
> mergea".

**Goal:** Pulir la pantalla OT → Cómputo ya rediseñada en cálculo del gadget/panel,
jerarquía visual de la tabla, omnibar, panel Análisis, layout y duplicar tipología,
sin tocar el motor nivel×tipología ni los montos base persistidos.

**Architecture:** Cambios acotados a los componentes de la revisión
(`app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/`) + reuso de
`lib/revisionMaturity` / `lib/priceMaturity`. Optimistic UI (Master Plan §6) y
tokens por rol (Design System) en todo lo que se reskinea.

**Tech Stack:** Next.js 15 (App Router), React, TypeScript estricto, Tailwind con
capa de tokens, Supabase + Server Actions, Lucide.

**Spec:** `docs/superpowers/specs/2026-06-08-ot-computo-refinamiento-design.md`.

**Invariante:** no se tocan el motor de totales nivel×tipología, los montos base
persistidos, `buildAnalysisRows`/resolución de `source`, ni schema/RLS/precios/
snapshots/transiciones (§11).

---

## Archivos por tanda

| Tanda | Archivos |
|---|---|
| 1 | `RevisionWorkspace.tsx` (memo `totals`), `RevisionAnalysisPanel.tsx` |
| 2 | `RevisionWorkspace.tsx` (grid + Foco), `InsightGadget.tsx` (charts) |
| 3 | `SubcategoryComputeSection.tsx` (reskin + B9; export `BrandSelectorInline`) |
| 4 | `ComputeOmnibar.tsx`, `actions.ts` (`addRevisionComputeSection` skipRevalidate), `RevisionWorkspace.tsx` (`onOmnibarAdd`), reuso `BrandSelectorInline` |
| 5 | `RevisionAnalysisPanel.tsx` |
| 6 | `NewTypologyModal.tsx`, `actions.ts` (`duplicateTypology`) |

---

## Tanda 1 — Cálculo gadget + panel (A1, A2, A3, D1) · *prioritaria*

### Task 1.1 — A1: gadget modo Tipología = individual ×1

**Files:** Modify `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx` (memo `totals`, ~líneas 885–917).

- [ ] **Step 1.1.1 — Quitar el factor de multiplicadores del scope Tipología.**

Reemplazar el bloque actual:

```ts
    const lvlMultActive = displayLevel ? parseFloat(String(displayLevel.multiplier)) : 1;
    const tMultActive = displayTypology ? parseFloat(String(displayTypology.multiplier)) : 1;
    const typAppliedFactor = tMultActive * lvlMultActive;
    const typTotal = typologyBase * typAppliedFactor;     // = typologyTimesN × lvlMult, incluye Varios
    const typMatl = typBaseMatl * typAppliedFactor;       // typBaseMatl ya incluye Varios (material)
    const typLabor = typBaseLabor * typAppliedFactor;
```

por:

```ts
    // A1 — modo Tipología del gadget = tipología INDIVIDUAL (×1): SIN multiplicador
    // de repetición de la tipología ni del nivel. Son los montos base (que ya
    // incluyen el 15% Varios), tal como el usuario quiere ver lo que cuesta ESA
    // tipología sola mientras computa. El modo Rev (revisionTotal/totalMatl/
    // totalLabor) sigue con todos los multiplicadores.
    const typTotal = typologyBase;
    const typMatl = typBaseMatl;
    const typLabor = typBaseLabor;
```

- [ ] **Step 1.1.2 — Peso por rubro (Tip) sin factores, base + Varios por sección.**

Reemplazar el bloque `sectionWeightsTyp` actual:

```ts
    const sectionWeightsTyp = displayTypology
      ? sectionsState
          .map((sec) => {
            const base = sumByTypKey[displayTypology.id]?.[sec.key] ?? 0;
            const value = base * typAppliedFactor
              + variosAppliedForSection(sec.key, [displayTypology.id]);
            return { key: sec.key, label: sec.label, value };
          })
          .filter((s) => s.value > 0)
      : [];
```

por:

```ts
    const sectionWeightsTyp = displayTypology
      ? sectionsState
          .map((sec) => {
            const base = sumByTypKey[displayTypology.id]?.[sec.key] ?? 0;
            // A1 — individual ×1: base + Varios base de la sección, SIN factores.
            // (material: subVariosPct=0.15; labor: 0 → queda en base).
            const value = base * (1 + (subVariosPct[sec.key] ?? 0));
            return { key: sec.key, label: sec.label, value };
          })
          .filter((s) => s.value > 0)
      : [];
```

Nota: `subVariosPct` ya está definido al inicio del memo. `typAppliedFactor`,
`lvlMultActive` y `tMultActive` quedan sin uso → se eliminan con el Step 1.1.1.

- [ ] **Step 1.1.3 — Verificación a mano + build.**

Verificación manual (con dev del usuario): elegí una tipología con `×N ≠ 1` en un
nivel con `×M ≠ 1`. En el gadget, toggle **Tip**: Total = suma de subtotales de
categoría (base + 15% Varios) SIN multiplicar; Mat/M.O. coherentes; Peso por rubro
suma = Total. Toggle **Rev**: Total completo multiplicado (sin cambios). Donut de
Cobertura: igual conteo en ambos scopes.

Build (dev apagado):
```
npm run lint
npx tsc --noEmit
npm run build
```
Expected: limpio.

- [ ] **Step 1.1.4 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx
git commit -m "fix(computo): gadget modo Tipologia = tipologia individual (x1)"
```

### Task 1.2 — A2 + A3 + D1: panel Análisis cuenta ítems distintos por bucket de display

**Files:** Modify `RevisionAnalysisPanel.tsx`.

- [ ] **Step 1.2.1 — Importar tipos de cobertura.**

En el import de `@/lib/revisionMaturity` (ya importa `buildRevisionLookup, buildMultipliers`), agregar `type CoverageBucket`:

```ts
import { buildRevisionLookup, buildMultipliers, type CoverageBucket } from '@/lib/revisionMaturity';
```

- [ ] **Step 1.2.2 — Helper local de bucket de display + orden.**

Agregar cerca de `MATURITY_ORDER` (top del archivo, fuera del componente):

```ts
// Orden de display de los buckets de cobertura del panel (= gadget).
const COVERAGE_ORDER: CoverageBucket[] = [
  'oficial', 'manual_ot', 'incompleto', 'proyectado', 'sugerido', 'sin_precio',
];

// Bucket de DISPLAY de una fila consolidada (Master Plan §5): compuesto → estado
// de 3 valores (actualizado→oficial, incompleto, sin_precio); simple → source.
// Coherente con coverageBucketOf del gadget.
function displayBucketOf(g: { is_composite: boolean; composite_state: CompositeState; source: PriceMaturity }): CoverageBucket {
  if (g.is_composite) {
    if (g.composite_state === 'actualizado') return 'oficial';
    if (g.composite_state === 'incompleto') return 'incompleto';
    return 'sin_precio';
  }
  return g.source;
}

// Tono/label de un bucket de cobertura (incompleto usa su propio par).
function bucketTone(b: CoverageBucket) { return b === 'incompleto' ? INCOMPLETE_TONE : MATURITY_TONE[b]; }
function bucketLabel(b: CoverageBucket) { return b === 'incompleto' ? INCOMPLETE_LABEL : MATURITY_LABEL[b]; }
```

(`CompositeState`, `PriceMaturity`, `INCOMPLETE_TONE`, `INCOMPLETE_LABEL`,
`MATURITY_TONE`, `MATURITY_LABEL` ya están importados.)

- [ ] **Step 1.2.3 — Conteo por identidad + bucket de display.**

Después de `consolidatedRows` (y antes de `incompleteCount`), agregar:

```ts
  // A2/A3 — cobertura por cantidad de ítems DISTINTOS (identidad), clasificada por
  // bucket de display. Reemplaza el conteo por instancia (summarizeAnalysis). Un
  // mismo ítem en N tipologías cuenta 1; un compuesto incompleto va sólo a
  // Incompleto (no también a Sin precio).
  const coverageCounts = useMemo(() => {
    const out: Record<CoverageBucket, number> = {
      oficial: 0, manual_ot: 0, proyectado: 0, sugerido: 0, sin_precio: 0, incompleto: 0,
    };
    for (const g of consolidatedRows) out[displayBucketOf(g)] += 1;
    return out;
  }, [consolidatedRows]);
  const coverageTotal = consolidatedRows.length;
```

Reemplazar el cómputo de `sinPrecioCount` (hoy `countBreakdown.sin_precio.count`)
por el conteo distinto:

```ts
  const sinPrecioCount = coverageCounts.sin_precio;
```

`incompleteCount` puede pasar a `coverageCounts.incompleto` (mismo valor):

```ts
  const incompleteCount = coverageCounts.incompleto;
```

`countBreakdown` (summarizeAnalysis) queda **sin uso** tras los pasos siguientes →
eliminar su `useMemo`. `knownRows`/`knownBreakdown` (lectura B) **se mantienen**.

- [ ] **Step 1.2.4 — Filtro por bucket de display.**

Reemplazar `filteredRows` por:

```ts
  const filteredRows = useMemo(() => {
    let r: ConsolidatedRow[];
    if (filterSrc === 'all') {
      // 'all' excluye los oficiales (no accionables) — por bucket de display.
      r = consolidatedRows.filter((g) => displayBucketOf(g) !== 'oficial');
    } else {
      r = consolidatedRows.filter((g) => displayBucketOf(g) === filterSrc);
    }
    return [...r].sort((a, b) => b.impact_ars_sum - a.impact_ars_sum);
  }, [consolidatedRows, filterSrc]);
```

(El branch especial `filterSrc === 'incompleto'` desaparece: queda cubierto por
`displayBucketOf(g) === 'incompleto'`.)

- [ ] **Step 1.2.5 — KPI "A · Cobertura por cantidad" por bucket de display (+ D1).**

Reemplazar el render del bloque A (hoy `countBreakdown.totalCount === 0 ?` + map de
`MATURITY_ORDER` sobre `countBreakdown`) por:

```tsx
              {coverageTotal === 0 ? (
                <p className="text-[11px] text-faint italic">Sin ítems.</p>
              ) : (
                <div className="space-y-1.5">
                  {COVERAGE_ORDER.map((b) => {
                    const count = coverageCounts[b];
                    if (count === 0) return null;
                    const tone = bucketTone(b);
                    return (
                      <div key={b} className="flex items-center gap-2">
                        <span className={`h-1.5 w-1.5 rounded-full shrink-0 ${TONE_DOT_CLASS[tone]}`} />
                        <span className={`flex-1 ${TONE_TEXT_CLASS[tone]}`}>{bucketLabel(b)}</span>
                        <span className="font-mono text-fg tabular-nums">
                          {count} ítem{count !== 1 ? 's' : ''}
                        </span>
                        <span className="text-faint w-8 text-right tabular-nums">
                          {pct(count, coverageTotal)}
                        </span>
                      </div>
                    );
                  })}
                </div>
              )}
```

D1 queda cubierto: `manual_ot` está en `COVERAGE_ORDER`, su tono `manual` →
`TONE_DOT_CLASS['manual'] = 'bg-info-violet'` → punto violeta visible.

- [ ] **Step 1.2.6 — Chips de filtro por bucket de display.**

Reemplazar el bloque de chips (hoy map de `MATURITY_ORDER` sobre `countBreakdown` +
chip `incompleto` aparte) por un único map sobre `COVERAGE_ORDER`:

```tsx
              {COVERAGE_ORDER.map((b) => {
                const count = coverageCounts[b];
                if (count === 0) return null;
                const tone   = bucketTone(b);
                const active = filterSrc === b;
                return (
                  <button
                    key={b} type="button"
                    onClick={() => setFilterSrc((c) => c === b ? 'all' : b)}
                    className={`text-[10px] border rounded px-2 py-0.5 transition-theme ${
                      active
                        ? TONE_BADGE_CLASS[tone] + ' ring-1 ring-offset-1 ring-accent'
                        : 'border-line text-muted hover:bg-row-hover'
                    }`}
                  >
                    {bucketLabel(b)} ({count})
                  </button>
                );
              })}
              {filterSrc !== 'all' && (
                <button
                  type="button" onClick={() => setFilterSrc('all')}
                  className="text-[10px] text-faint underline hover:text-muted"
                >
                  limpiar
                </button>
              )}
```

`filterSrc` ya es `PriceMaturity | 'all' | 'incompleto'`, compatible con
`CoverageBucket | 'all'`. Ajustar el tipo del `useState` a
`CoverageBucket | 'all'` si tsc lo pide. El texto inferior que usa
`MATURITY_LABEL[filterSrc]` se cambia a `bucketLabel(filterSrc)` cuando
`filterSrc !== 'all'`.

- [ ] **Step 1.2.7 — Empty-state A y referencias a countBreakdown.**

Buscar usos restantes de `countBreakdown` y migrarlos: el `totalCount === 0` ya se
reemplazó por `coverageTotal === 0`. Confirmar que no quede ninguna referencia
(tsc fallará si queda).

- [ ] **Step 1.2.8 — Validación + build.**

Manual: panel Análisis con un ítem repetido en varias tipologías → conteo A lo
cuenta 1 (caso "9 instancias → 3 distintos"). Un compuesto incompleto aparece sólo
en *Incompleto* (no en Sin precio). Chips coherentes con la lista al filtrar.
Manual OT con su punto violeta. 3 temas. Si Manual OT no aparece pese a haber ítems
Manual OT visibles → reportar (posible resolución manual→oficial, §11), NO tocar
`buildAnalysisRows`.

```
npm run lint && npx tsc --noEmit && npm run build
```

- [ ] **Step 1.2.9 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionAnalysisPanel.tsx
git commit -m "fix(ot-analisis): cobertura por items distintos + Incompleto gana a Sin precio + punto Manual OT"
```

---

## Tanda 2 — Layout shell + tamaño de gráficos (E1, E2, E3)

### Task 2.1 — E1: topbar full-width + gadget dentro del cuerpo

**Files:** Modify `RevisionWorkspace.tsx` (JSX raíz, ~líneas 947–1116).

- [ ] **Step 2.1.1 — Mover `<InsightGadget>` dentro de la fila del cuerpo.**

Hoy el árbol es: `IconRail · [columna media: topbar + body] · InsightGadget` (el
gadget es hermano de la columna media → corre a lo alto de la topbar). Objetivo:
`IconRail · [columna derecha: topbar(full-width) · body(Estructura · main · gadget)]`.

Acción: cortar el bloque `<InsightGadget …/>` (actualmente tras el cierre de la
columna media) y pegarlo **dentro** del `div` del cuerpo
(`<div className="flex flex-1 min-h-0 overflow-hidden">`), como último hijo después
de `</main>`. La topbar ya vive dentro de la columna media (que ahora abarca rail→
borde), así que pasa a ocupar todo el ancho a la derecha del rail. El gadget queda
como columna derecha bajo la topbar, alineado con Estructura.

Resultado esperado: la línea superior de "Insight" alinea con la topbar (sin el
desfase actual).

- [ ] **Step 2.1.2 — Validación visual (3 temas).** Topbar de rail a borde derecho;
Estructura (izq) y gadget (der) como dos columnas bajo la barra, líneas superiores
alineadas.

### Task 2.2 — E2: modo Foco (rail oculto; Estructura + gadget minimizados)

**Files:** Modify `RevisionWorkspace.tsx`.

- [ ] **Step 2.2.1 — Colapsar Estructura y gadget al entrar en Foco.**

Reemplazar el handler del botón Foco (hoy `onClick={() => setFocusMode((p) => !p)}`)
por uno que además ajuste los colapsos:

```tsx
              onClick={() => {
                setFocusMode((p) => {
                  const next = !p;
                  // E2 — al entrar en Foco: Estructura y gadget minimizados
                  // (reabribles); al salir: ambos reabren.
                  setStructureOpen(!next);
                  setGadgetOpen(!next);
                  return next;
                });
              }}
```

- [ ] **Step 2.2.2 — Renderizar Estructura colapsada en Foco (no removerla).**

Hoy `{!focusMode && (<StructureColumn …/>) }` la quita en Foco. Cambiar para que se
renderice siempre (ya soporta `collapsed`):

```tsx
          {/* Estructura: siempre montada; en Foco arranca colapsada (E2). */}
          <StructureColumn
            levels={levels}
            displayLevelId={displayLevelId}
            displayTypologyId={displayTypologyId}
            onSelectLevel={handleSelectLevel}
            onSelectTypology={handleSelectTypology}
            projectId={projectId}
            revisionId={revisionId}
            locked={revLocked}
            collapsed={!structureOpen}
            onToggleCollapse={() => setStructureOpen((p) => !p)}
          />
```

El `IconRail` sigue oculto en Foco (`{!focusMode && <IconRail … />}` queda igual).
El gadget ya se renderiza siempre y respeta `collapsed={!gadgetOpen}`.

- [ ] **Step 2.2.3 — Validación.** Foco: rail oculto; topbar + tabla visibles;
Estructura y gadget como tiras finas reabribles; salir de Foco reabre ambos.

### Task 2.3 — E3: agrandar donut y gauge del gadget

**Files:** Modify `InsightGadget.tsx`.

- [ ] **Step 2.3.1 — Pasar `size` mayor y reacomodar el bloque.**

En el bloque **Cobertura de precios**, pasar el donut a tamaño grande ocupando el
ancho útil, con la leyenda debajo (en vez de a un costado chico). Reemplazar el
`flex items-center gap-3.5` por un layout columna (gráfico centrado grande + leyenda
debajo a ancho completo). Donut `size` ~128–150 (probar contra la maqueta). Ej.:

```tsx
        <div className="flex flex-col items-center gap-3">
          <Donut
            size={140}
            segments={buckets.map((b) => ({ value: b.count, color: COVERAGE_COLOR[b.k], label: COVERAGE_LABEL[b.k] }))}
            centerTop={`${coveredPct}%`} centerBottom="actualizado"
          />
          <div className="grid w-full grid-cols-2 gap-x-3 gap-y-1.5">
            {buckets.map((b) => (
              <div key={b.k} className="flex items-center gap-2 text-ui-sm">
                <span className="h-2 w-2 shrink-0 rounded-sm" style={{ background: COVERAGE_COLOR[b.k] }} />
                <span className="truncate text-muted">{COVERAGE_LABEL[b.k]}</span>
                <span className="ml-auto font-semibold tabular-nums text-fg">{b.count}</span>
              </div>
            ))}
          </div>
        </div>
```

En el bloque **M.O. vs Material**, agrandar el gauge ocupando el ancho útil, leyenda
debajo. `GaugeSemi size` ~180–200 (probar). Ej.:

```tsx
        <div className="flex flex-col items-center gap-3">
          <GaugeSemi size={190} value={total > 0 ? matl / total : 0} centerLabel={`${pct(matl, total)}%`} />
          <div className="flex w-full flex-col gap-1.5 text-ui-sm">
            <div className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-sm bg-accent" /><span className="text-muted">Material</span><span className="ml-auto whitespace-nowrap font-semibold tabular-nums text-fg">{fmtPesos(matl)}</span></div>
            <div className="flex items-center gap-2"><span className="h-2 w-2 shrink-0 rounded-sm bg-muted" /><span className="text-muted">M.O.</span><span className="ml-auto whitespace-nowrap font-semibold tabular-nums text-fg">{fmtPesos(labor)}</span></div>
          </div>
        </div>
```

Ajustar finos contra la maqueta. **No** tocar `Donut.tsx`/`GaugeSemi.tsx` (el texto
interno escala con el viewBox). El gadget sigue `w-72`; no se ensancha. Barras de
Peso por rubro sin cambios.

- [ ] **Step 2.3.2 — Validación + build.** Donut y gauge con presencia de la maqueta;
leyendas (con punto violeta de Manual OT) legibles y alineadas; sin ensanchar el
gadget; 3 temas; colapso/Foco siguen ok.

```
npm run lint && npx tsc --noEmit && npm run build
```

- [ ] **Step 2.3.3 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/InsightGadget.tsx
git commit -m "feat(computo): topbar full-width, Foco minimiza Estructura+gadget, graficos del gadget mas grandes"
```

---

## Tanda 3 — Tabla efecto "sándwich" (B1–B9)

**Files:** Modify `SubcategoryComputeSection.tsx` (reskin tokenizado; lógica de
alta/edición/Varios/optimista/compuestos **intacta**).

> Reskin guiado por la maqueta Cloud Design. Todo con tokens por rol (sin colores
> crudos). Cada step es un ajuste acotado; validar el conjunto al cierre.

- [ ] **Step 3.1 — B1: título de categoría con más jerarquía.** Subir tamaño/peso del
  nombre de categoría en el header de sección (p. ej. `text-ui-heading`/`font-semibold`),
  por encima de código/familia e ítems.
- [ ] **Step 3.2 — B8: header de sección colapsado un gris más claro.** Header
  colapsado con fondo un paso más claro que el fondo (`bg-surface-2`/`bg-raise` según
  contraste en los 3 temas), distinguible aun minimizado.
- [ ] **Step 3.3 — B6 + B5: efecto sándwich.** El header de categoría y el área de
  carga (fila unificada + inputs) comparten color (los dos "panes"). Inputs del área
  de carga (Designación/Marca/Observación, hoy cajas claras) → tokens oscuros
  (`bg-inset`/`bg-surface-2`, `border-line-2`, `text-fg`).
- [ ] **Step 3.4 — B2: fila "Varios 15%" con color de ítem normal.** Quitar el
  resalte (verde) de la fila Varios; mismo tratamiento que una fila de ítem.
- [ ] **Step 3.5 — B3: código/familia + ítems color unificado.** Unificar color de
  texto de las filas internas (código/familia e ítems).
- [ ] **Step 3.6 — B4 + B7: densidad.** Filas internas más compactas (formato lista);
  "Total: N" (cantidad acumulada) como subtexto gris (`text-faint`) que no ensancha
  ni parte la fila; más separación **entre** grupos de categoría.
- [ ] **Step 3.7 — B9: cantidad editable inline.**

En la celda de cantidad de cada fila existente, agregar edición inline: click en el
número → input editable in situ → **Enter guarda** (vía `onItemEdit` con el patch de
`quantity_base`), **Esc cancela**, **blur guarda**. Patrón análogo al input de Varios
(blur commitea; Enter hace blur). El botón "Editar" sigue para el resto (unidad,
marca, precio). Mantener Optimistic UI: el cambio se refleja al instante y revierte
ante error (lo maneja `onItemEdit` del padre).

Esqueleto (estado local de edición por fila):
```tsx
// dentro de la fila de ítem
const [editingQty, setEditingQty] = useState(false);
const [qtyDraft, setQtyDraft] = useState(String(item.quantity_base));
// ...
{editingQty ? (
  <input
    autoFocus
    type="text" inputMode="decimal"
    value={qtyDraft}
    onChange={(e) => setQtyDraft(e.target.value)}
    onKeyDown={(e) => {
      if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
      if (e.key === 'Escape') { setQtyDraft(String(item.quantity_base)); setEditingQty(false); }
    }}
    onBlur={() => {
      const n = parseFloat(qtyDraft.replace(',', '.'));
      if (Number.isFinite(n) && n !== item.quantity_base) {
        onItemEdit(item.id, { /* patch con quantity_base: n y el resto del item */ });
      }
      setEditingQty(false);
    }}
    className="w-20 rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-accent"
  />
) : (
  <button type="button" onClick={() => { setQtyDraft(String(item.quantity_base)); setEditingQty(true); }}
    className="tabular-nums hover:text-fg" disabled={locked}>
    {/* render actual de la cantidad */}
  </button>
)}
```
El `EditItemPatch` requiere los campos del ítem (free_description, etc.); construir
el patch a partir del `item` actual cambiando sólo `quantity_base` (mismo shape que
usa el form de edición existente). Verificar el tipo `EditItemPatch` en
`SubcategoryComputeSection.tsx` y completar el patch con los valores vigentes del
ítem.

- [ ] **Step 3.8 — Validación + build.** 3 temas; alta por add-row; editar/eliminar
  optimista; Varios; compuestos (selector de receta) sin regresión; edición inline
  de cantidad guarda optimista y revierte ante error; jerarquía sándwich legible.

```
npm run lint && npx tsc --noEmit && npm run build
```

- [ ] **Step 3.9 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection.tsx
git commit -m "feat(computo): jerarquia sandwich de la tabla + cantidad editable inline (B1-B9)"
```

---

## Tanda 4 — Omnibar (C1–C5)

### Task 4.1 — Exportar `BrandSelectorInline`

**Files:** Modify `SubcategoryComputeSection.tsx`.

- [ ] **Step 4.1.1 — Exportar el componente** (hoy interno) para reusarlo desde la
  omnibar:
```ts
export function BrandSelectorInline(/* ...firma actual... */) { /* ... */ }
```
Mantener el tipo de `options` (`OfficialOption[]`) y `onPickOption` tal cual. Si
arrastra imports/clases internas (`IN_S`, `ChevronDown`), confirmar que estén
disponibles para el export (ya viven en el módulo).

### Task 4.2 — C3 + C4 + C2 + C1 en la omnibar

**Files:** Modify `ComputeOmnibar.tsx`.

- [ ] **Step 4.2.1 — C3: subir/quitar el límite del buscador.** Cambiar
  `.slice(0, 12)` por un límite alto (p. ej. `.slice(0, 50)`) o quitarlo; el
  desplegable ya scrollea (`max-h-72 overflow-y-auto`). Mantener `q.trim().length < 2`.
- [ ] **Step 4.2.2 — C4: selección de marca/unidad (no auto-elegir la más barata).**
  Para ítems simples con `officialOptionsByCatalogId[item.id]`, reemplazar el input
  de texto de Marca por `<BrandSelectorInline options={...} value={brand}
  onManualChange={...} onPickOption={(o) => { setBrand(o.brand ?? ''); setPrice(...);
  setSupplierPriceId(o.id); setLastOfficialPickId(o.id); }} />` (mismo `onPickOption`
  que la add-row). Se puede precargar la primera opción, pero el usuario la cambia
  desde el dropdown. Para compuestos se mantiene la composición readonly.
- [ ] **Step 4.2.3 — C2: barra de carga adosada a la omnibar.** Quitar el `mt-2` y el
  borde de "globo" separado del bloque de carga (`picked && (...)`); integrarlo
  adosado bajo la omnibar como un único contenedor (mismo borde/superficie, sin
  separación), de modo que se sienta parte de la omnibar mientras se carga; al
  cargar (reset), desaparece.
- [ ] **Step 4.2.4 — C1: formatear precios estáticos.** En cualquier precio que se
  muestre como **texto** en la omnibar/dropdowns, usar `$` + miles
  (`'$ ' + Math.round(n).toLocaleString('es-AR')`). El input editable de precio queda
  crudo (decisión validada). El `BrandSelectorInline` ya formatea sus opciones.

### Task 4.3 — C5: auto-crear categoría con Optimistic UI

**Files:** Modify `actions.ts` (`addRevisionComputeSection`), `RevisionWorkspace.tsx`
(`onOmnibarAdd`).

- [ ] **Step 4.3.1 — `addRevisionComputeSection`: opción `skipRevalidate`.**

Agregar un 4º parámetro opcional y gatear el `revalidatePath`:

```ts
export async function addRevisionComputeSection(
  projectId: string,
  revisionId: string,
  formData: FormData,
  opts?: { skipRevalidate?: boolean },
) {
  // ... (sin cambios hasta el final) ...
  if (!opts?.skipRevalidate) {
    revalidatePath(`/dashboard/oficina-tecnica/${projectId}/revisiones/${revisionId}`);
  }
  return { success: true, sectionId: createdSection.id as string };
}
```
Los demás callers (no pasan `opts`) mantienen el revalidate.

- [ ] **Step 4.3.2 — `onOmnibarAdd`: rama de categoría nueva 100% optimista.**

Reemplazar la rama actual (que **espera** `addRevisionComputeSection` + `createBudgetItem`)
por: sección optimista instantánea → persistir la sección **sin revalidate** (no
borra la fila optimista en vuelo) → ítem por `onItemCreate` (optimista; su
`createBudgetItem` revalida al final, con sección + ítem ya en DB → resync sano).

```ts
      if (!categoryId) return { error: 'No se pudo resolver la categoría del ítem' };

      // C5 — categoría NUEVA con Optimistic UI. Sección temporal instantánea
      // (key = categoryId = subcategory_key que asigna el server).
      const tempSection: ComputeSection = {
        key: categoryId,
        label: catalogData?.categories.find((c) => c.id === categoryId)?.name ?? categoryId,
        costType: 'material',
        catalogCategoryId: categoryId,
        sectionId: null,
        variosPct: 0.15,
      };
      setSectionsState((prev) =>
        prev.some((s) => s.key === categoryId) ? prev : [...prev, tempSection],
      );
      setOpenSections((prev) => new Set(prev).add(categoryId));

      // Persistir la sección SIN revalidate (el revalidate refrescaría props antes
      // de que exista el ítem y borraría la fila optimista — B16). Reconciliar el
      // sectionId real; si falla (≠ "ya agregada"), revertir la sección optimista.
      const secFd = new FormData();
      secFd.set('catalog_category_id', categoryId);
      secFd.set('cost_type', 'material');
      const secRes = await addRevisionComputeSection(projectId, revisionId, secFd, { skipRevalidate: true });
      if ('error' in secRes && secRes.error && !/ya está agregada/i.test(secRes.error)) {
        setSectionsState((prev) => prev.filter((s) => s.key === categoryId ? s.sectionId != null : true));
        return { error: secRes.error };
      }
      if ('sectionId' in secRes && secRes.sectionId) {
        setSectionsState((prev) =>
          prev.map((s) => (s.key === categoryId ? { ...s, sectionId: secRes.sectionId as string } : s)),
        );
      }

      // Ítem 100% optimista (su createBudgetItem revalida al final → resync sano).
      onItemCreate(displayTypology.id, categoryId, fields);
      return { ok: true };
```
Se mantiene un `await` sólo para el insert de la sección (single insert, sin
revalidate, ~sub-segundo); el ítem aparece optimista. Si la espera de la sección se
percibe, escalar a una acción combinada `addSectionWithItem` (un solo revalidate al
final) — **decisión declarada**: si al quitar el revalidate reaparece el bug del
revalidate (duplicación/colisión/reversión, §6), reportar opciones en vez de dejarlo
roto.

- [ ] **Step 4.3.3 — Validación + build.** Buscar "Al" trae todos los matches y
  scrollea; selección de marca/unidad disponible (no auto-cheapest); categoría nueva
  aparece instantánea sin duplicar/colgar; precios estáticos formateados; barra de
  carga adosada; 3 temas.

```
npm run lint && npx tsc --noEmit && npm run build
```

- [ ] **Step 4.3.4 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/ComputeOmnibar.tsx app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/SubcategoryComputeSection.tsx app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionWorkspace.tsx
git commit -m "feat(computo): omnibar - todos los matches, eleccion de marca, barra adosada, formato precio, alta de categoria optimista"
```

---

## Tanda 5 — Panel Análisis: ítems pedidos + grupos (D2, D3)

**Files:** Modify `RevisionAnalysisPanel.tsx`.

- [ ] **Step 5.1 — D2: fila "ya pedida" en solo-lectura de fila completa.** En
  `renderRow`, cuando `alreadyRequested` (`g.all_open`): aplicar el tratamiento a
  **todas las celdas** (no sólo la designación): texto atenuado (`text-muted`/
  `text-faint`) en designación, categoría, unidad, marca, precio e impacto; fondo
  hundido/rayado tokenizado; checkbox deshabilitado (ya lo está). Verificar que no
  permita reenviar (el `disabled={!canSel}` ya cubre `all_open`). Las filas parciales
  (`open_member_count > 0` sin `all_open`) siguen enviables con su indicador "N en
  solicitud".
- [ ] **Step 5.2 — D3: contraste de grupos (modo "Por categoría").** Mejorar el
  encabezado de cada grupo (`categoryGroups`) para que se distinga dónde empieza/
  termina: subir contraste/peso del nombre y separación entre grupos, con tokens
  (`bg-surface-2`/`bg-raise`, `border-line-2`), legible en los 3 temas.
- [ ] **Step 5.3 — Validación + build.** Fila pedida atenuada en toda la fila y no
  reenviable; fila parcial enviable; grupos distinguibles en 3 temas.

```
npm run lint && npx tsc --noEmit && npm run build
```

- [ ] **Step 5.4 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/RevisionAnalysisPanel.tsx
git commit -m "feat(ot-analisis): fila ya pedida en solo-lectura completa + mejor contraste de grupos"
```

---

## Tanda 6 — Duplicar tipología (F1)

### Task 6.1 — `duplicateTypology`: modo de cantidades

**Files:** Modify `actions.ts` (`duplicateTypology`).

- [ ] **Step 6.1.1 — Leer el modo y traer `quantity_base`.**

En `duplicateTypology`, leer el modo del form y agregar `quantity_base` al SELECT:

```ts
  const quantityMode = (formData.get('quantity_mode') as string) === 'same' ? 'same' : 'empty';
```
SELECT (agregar `quantity_base`):
```ts
    .select(
      'subcategory_key, family_code, free_description, brand, unit_symbol, unit_price, notes, display_order, catalog_item_id, derived_from_catalog_item_id, derived_from_supplier_price_id, supplier_price_id, recipe_id, quantity_base',
    )
```
Y en el map de filas:
```ts
      quantity_base: quantityMode === 'same' ? (it.quantity_base ?? 0) : 0,
```
(El resto del insert queda igual; sin tocar precios/estados/schema.)

### Task 6.2 — `NewTypologyModal`: toggle vacías/iguales

**Files:** Modify `NewTypologyModal.tsx`.

- [ ] **Step 6.2.1 — Estado + toggle en modo duplicar.**

Agregar estado:
```tsx
const [qtyMode, setQtyMode] = useState<'empty' | 'same'>('empty');
```
Dentro del bloque `mode === 'duplicate'`, debajo del selector de origen, agregar el
toggle (in-app, no `window.confirm`):
```tsx
              <div className="mt-3">
                <span className="mb-1 block text-ui-sm font-medium text-fg">Cantidades</span>
                <div className="flex gap-2">
                  <button type="button" onClick={() => setQtyMode('empty')}
                    className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme ${qtyMode === 'empty' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'}`}>
                    Vacías
                  </button>
                  <button type="button" onClick={() => setQtyMode('same')}
                    className={`flex-1 rounded-input border px-3 py-2 text-ui-base transition-theme ${qtyMode === 'same' ? 'border-accent text-fg' : 'border-line-2 text-muted hover:text-fg'}`}>
                    Iguales al origen
                  </button>
                </div>
                <p className="mt-1 text-ui-sm text-faint">
                  {qtyMode === 'empty'
                    ? 'Copia los ítems con cantidades en 0 (recargás sólo las cantidades).'
                    : 'Copia los ítems con las mismas cantidades del origen.'}
                </p>
              </div>
```
Quitar/ajustar el texto fijo actual ("…con las cantidades vacías…") para no duplicar
el mensaje.

- [ ] **Step 6.2.2 — Pasar el modo al submit.**

En `handleSubmit`, antes de llamar a `duplicateTypology`, setear en el `fd`:
```ts
    if (mode === 'duplicate') fd.set('quantity_mode', qtyMode);
```
Resetear `qtyMode` a `'empty'` en el `onClose`/success (junto a `setMode('blank')`).

- [ ] **Step 6.2.3 — Validación + build.** Duplicar en blanco; duplicar con vacías
  (cantidades 0); duplicar con iguales (copia exacta de cantidades); matemática de
  multiplicadores intacta (el set vivo sigue dando los mismos totales).

```
npm run lint && npx tsc --noEmit && npm run build
```

- [ ] **Step 6.2.4 — Commit.**
```
git add app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/NewTypologyModal.tsx app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/actions.ts
git commit -m "feat(computo): duplicar tipologia con cantidades vacias o iguales"
```

---

## Self-review (cobertura del spec)

- **A1** → Task 1.1. **A2/A3** → Task 1.2 (1.2.3–1.2.6). **D1** → Task 1.2.5.
- **E1** → Task 2.1. **E2** → Task 2.2. **E3** → Task 2.3.
- **B1–B9** → Task 3.1–3.7 (B9 = 3.7).
- **C1** → 4.2.4. **C2** → 4.2.3. **C3** → 4.2.1. **C4** → 4.2.2 (+ export 4.1). **C5** → Task 4.3.
- **D2** → Task 5.1. **D3** → Task 5.2.
- **F1** → Task 6.1 + 6.2.

Sin placeholders de lógica: el código de A1, A2/A3/D1, C5, F1 está completo; las
tandas visuales (B, D3, E3, C2) dan el objetivo + tokens/clases concretas, a afinar
contra la maqueta durante la ejecución (reskin, no lógica).

**Riesgo declarado (C5):** si al quitar el revalidate reaparece el bug del revalidate,
reportar opciones (acción combinada `addSectionWithItem` con un único revalidate) en
vez de dejarlo lento o roto.

# Spec — Refinamiento Oficina Técnica · Cómputo (Fase B, segunda tanda)

> **Estado:** aprobado para planificación · **Fecha:** 2026-06-08 · **Rama:** `feat/ot-computo-rediseno`
>
> Continuación del rediseño de OT → Cómputo
> (`app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/`). El layout
> base (rail / topbar / Estructura / gadget / Foco), el token `--info-violet`
> (Manual OT = violeta) y la consolidación por identidad ya están en la rama. Este
> spec cubre una **segunda tanda de refinamientos** (cálculo del gadget/panel,
> jerarquía visual de la tabla, omnibar, análisis y duplicar tipología).

## 0. Documentos rectores

- `docs/MASTER_PLAN.md` — Optimistic UI (§6), catálogo de estados / regla de 3
  estados del compuesto (§5), lógica compartida (§7), identidad viva / snapshots
  (§2, §8), trabajo sensible / precios (§11), capa de tokens (§9).
- `docs/DESIGN_SYSTEM.md` — tokens por rol (§2), proporción 70/22/8 (§1),
  densidad en tablas (§1.3), app shell rail/topbar/foco (§7), gráficos (§8),
  iconografía Lucide (§6), anti-bug de theming (§5).
- `CLAUDE.md` — Optimistic UI obligatorio, no colores crudos, alcance acotado,
  causa raíz vs parche (§12).
- Spec previo: `docs/superpowers/specs/2026-06-07-ot-computo-rediseno-design.md`.

Regla dura transversal: **consumir tokens por rol mediante utilidades semánticas,
nunca colores crudos de la paleta Tailwind**.

## 1. Objetivo

Pulir la pantalla de Cómputo ya rediseñada en cinco frentes: (A) corregir el
**cálculo/visualización** del gadget y del panel Análisis; (B) **jerarquía visual**
de la tabla ("efecto sándwich" + densidad); (C) **omnibar** de carga rápida; (D)
**panel Análisis** (ítems pedidos y contraste de grupos); (E) **layout** (topbar
full-width, modo Foco y tamaño de los gráficos del gadget); (F) **duplicar
tipología**.

**Invariante duro:** el motor nivel×tipología y los **montos base guardados NO se
tocan**. Los cambios de cálculo de este spec son de **agregación / visualización**
(qué se suma para mostrar, cómo se cuenta, qué se multiplica en cada vista), no del
precio persistido ni de la matemática de multiplicación que ya rige exports,
Análisis y Gerencia.

## 2. Decisiones validadas con el usuario

1. **Gadget en modo Tipología = tipología individual (×1).** Mientras se computa,
   el usuario quiere ver lo que cuesta **esa** tipología sola (ej. un depto), no el
   resultado multiplicado por repetición de tipología ni por nivel. La
   multiplicación queda "de fondo" (Rev, exports, Análisis/Gerencia).
2. **Conteos por ítem distinto (identidad), no por instancia.** El gadget ya cuenta
   bien; el panel Análisis se alinea (un mismo material en varias tipologías = 1
   ítem).
3. **Incompleto gana a Sin precio** (compuestos): un compuesto incompleto va sólo
   al bucket/chip *Incompleto*, nunca también a *Sin precio* (gadget **y** panel).
4. **Modo Foco:** se oculta el **rail de íconos**; quedan **topbar + tabla**;
   **Estructura (izq) y gadget (der) se renderizan minimizados** (tiras reabribles),
   no removidos. Al salir de Foco se reabren.
5. **D1 — punto Manual OT:** el faltante está en la lista *"A · Cobertura"* del
   panel Análisis. El fix es de **render/bucketing**; **no se toca la resolución de
   precios** (§11). Si se confirma que el faltante proviene de que un precio tipeado
   a mano resuelve como *Actualizado* (porque el ítem de catálogo tiene un oficial),
   se **reporta** en vez de cambiar la resolución.
6. **C1 — formato de precio:** sólo **textos estáticos** (dropdowns, resúmenes,
   labels) llevan `$` + miles; el **input editable de precio queda crudo** mientras
   se tipea (estándar de campos numéricos).
7. **F1 — duplicar:** opción "cantidades **vacías** o **iguales**"; default
   **vacías** (comportamiento actual).

## 3. Tandas

Cada tanda cierra con `npm run lint` → `tsc --noEmit` → `npm run build` limpios
(dev apagado) + evidencia funcional de la pantalla afectada. Sin push ni merge.

### Tanda 1 — Cálculo gadget + panel (A1, A2, A3, D1) · *prioritaria · números a mano*

Toca: `RevisionWorkspace.tsx` (memo `totals`), `RevisionAnalysisPanel.tsx`,
`lib/revisionMaturity.ts` (reuso, sin cambiar el cálculo de madurez).

- **A1 — Tipología individual ×1.** En el `useMemo` `totals` de `RevisionWorkspace`:
  - `typTotal = typologyBase` · `typMatl = typBaseMatl` · `typLabor = typBaseLabor`
    (estos ya incluyen el 15% Varios base; hoy se multiplican por
    `typAppliedFactor = tMult × lvlMult` — se quita ese factor).
  - `sectionWeightsTyp`: cada sección = base de la sección en la tipología + Varios
    base de esa sección, **sin** `typAppliedFactor`.
  - El donut de **Cobertura** en scope Tip ya es por **conteo** (no ponderado por
    monto) → no requiere cambio.
  - Modo **Rev** queda intacto (todos los multiplicadores).
  - **Verificación a mano (obligatoria):** para una tipología con multiplicador ≠ 1
    dentro de un nivel con multiplicador ≠ 1, el gadget en Tip debe mostrar la suma
    de los subtotales de categoría (base + 15% Varios) **sin** multiplicar; el mismo
    gadget en Rev debe seguir mostrando el total completo multiplicado.

- **A2 — Conteo por ítem distinto en el panel.** La lectura *"A · Cobertura por
  cantidad de ítems"* (hoy `summarizeAnalysis(rows)`, que cuenta **una fila por
  budget_item** por su `source`) pasa a contar **ítems distintos por identidad**,
  usando el mismo modelo que el gadget (`coverageBreakdown` / bucket de display).
  Implementación: derivar los conteos de los `consolidatedRows` (ya consolidados
  por identidad efectiva) clasificados por **bucket de display** (compuesto →
  estado de 3 valores; simple → `source`), de modo que el conteo de cada chip sea
  igual a la cantidad de filas que muestra al filtrar por ese bucket.

- **A3 — Incompleto gana a Sin precio (panel).** El conteo, los chips de filtro y
  el contador "sin precio" del panel se computan por **bucket de display**
  (`coverageBucketOf`), no por `source` (peor estado). Así un compuesto incompleto
  aparece sólo en *Incompleto*. El **filtro** selecciona filas por bucket de
  display (coherente con el conteo del chip). El gadget ya cumple A3.

- **Lo que NO cambia:** la lectura *"B · Confiabilidad sobre monto conocido"* sigue
  ponderada por **monto** y por **peor estado** (`summarizeAnalysis` sobre las
  filas con precio), conforme Master Plan §5 ("el breakdown sigue usando el peor
  estado … para los buckets de madurez"). El monto suma instancias (un ítem en N
  tipologías aporta N× su impacto).

- **D1 — Punto Manual OT en "A · Cobertura".** Garantizar que el bucket **Manual OT
  (violeta, `--info-violet`)** se renderice en esa lista cuando hay ítems
  manual_ot. La rework de A2/A3 (incluir el orden de buckets con su dot por tono)
  debe contemplarlo explícitamente. Verificación con dato real: si no aparece por
  conteo 0 pese a haber ítems Manual OT visibles, **reportar** (posible resolución
  manual→oficial, §11) sin tocar `buildAnalysisRows`/lógica de precios.

- **Validación:** números del gadget (Tip vs Rev) verificados a mano; panel:
  conteo A = ítems distintos (caso "9 instancias → 3 distintos"); compuesto
  incompleto sólo en *Incompleto*; chip/lista coherentes; Manual OT con su punto
  violeta; 3 temas.
- **Master Plan §5 / §7:** sólo cambia qué etiqueta/conteo se muestra y se reusa la
  lógica compartida; no se duplica ni se altera el cálculo de madurez ni de precio.

### Tanda 2 — Shell de layout + tamaño de gráficos (E1, E2, E3)

Toca: `RevisionWorkspace.tsx` (estructura del grid + Foco), `InsightGadget` /
`StructureColumn` (condición de render — ya soportan colapso — y, en el gadget,
tamaño/espaciado del bloque de gráficos). Los componentes
`components/ui/charts/Donut.tsx` / `GaugeSemi.tsx` se invocan con `size` mayor
(el prop ya existe y el texto interno escala con el viewBox); no se modifican salvo
que el reacomodo del bloque lo requiera.

- **E1 — Topbar full-width.** Reordenar el árbol para que la **topbar** abarque del
  rail al borde derecho y el `InsightGadget` quede **dentro de la fila del cuerpo**
  (debajo de la topbar), como columna derecha. Resultado: Estructura (izq) y gadget
  (der) son dos columnas alineadas con la línea superior; se elimina el desfase
  actual entre "Insight" y la barra de Foco.
  - Árbol objetivo: `rail · [ topbar(full-width) / (Estructura · main · gadget) ]`.

- **E2 — Modo Foco.** Al entrar en Foco: ocultar `IconRail`; `setStructureOpen(false)`
  y `setGadgetOpen(false)`. **Renderizar** `StructureColumn` y `InsightGadget` en
  estado **colapsado** (tira fina con flecha de reabrir) en lugar de removerlos
  (hoy `!focusMode && <StructureColumn/>` los quita: pasa a renderizarse siempre,
  colapsado en Foco). Topbar y tabla visibles. Al salir de Foco, reabrir ambos.

- **E3 — Tamaño de los gráficos del gadget.** El **donut de Cobertura** (hoy
  `size=78`) y el **gauge M.O. vs Material** (hoy `size=84`) se ven
  sub-dimensionados frente a la maqueta: quedan como una fracción centrada chica.
  Aumentar el tamaño de render para que cada gráfico tenga **presencia y ocupe el
  ancho útil del gadget** (no una fracción chica), reacomodando el espaciado interno
  del bloque (p. ej. gráfico arriba ocupando el ancho útil y leyenda debajo, o
  gráfico más grande con su leyenda; lo define la maqueta). Las **barras de Peso por
  rubro mantienen** su tratamiento.
  - **Respetar:** el ancho de la columna del gadget (`w-72`) y el layout de la
    columna derecha (E1) **no cambian**; el gadget **no se ensancha**. Tokens de
    gráficos por rol (DESIGN_SYSTEM §8), sin colores crudos. Donut, gauge y sus
    leyendas (con sus puntos de color, **incluido el violeta de Manual OT**) siguen
    legibles y alineados.

- **Validación:** alineación de la línea superior en los 3 temas; Foco oculta rail,
  deja topbar+tabla, Estructura y gadget minimizados y reabribles; salir restaura;
  donut y gauge con la proporción/presencia de la maqueta, leyendas legibles y
  alineadas, sin ensanchar el gadget ni romper el responsive de la columna, en los
  3 temas.

### Tanda 3 — Tabla de cómputo, efecto "sándwich" (B1–B9)

Toca: `SubcategoryComputeSection.tsx` (reskin, lógica de alta/edición/Varios/
optimista/compuestos **intacta**). Todo tokenizado (sin colores crudos).

- **B1** — Título de categoría con más jerarquía (mayor que código/familia e ítems).
- **B2** — Fila "Varios 15%" con el **color de ítem normal** (no resaltada en
  verde); es un ítem más.
- **B3** — Código/familia + ítems con color unificado.
- **B4** — Filas más compactas, formato lista; el dato de cantidad acumulada
  ("Total: N") como **subtexto gris** que no ensancha ni parte la fila.
- **B5** — Inputs del área de carga (Designación, Marca, Observación) en **oscuro**
  (tokens `bg-inset`/`bg-surface-2`), no cajas blancas.
- **B6** — El área de carga (fila unificada + inputs) **comparte el color del header
  de la categoría** → header de categoría y área de carga = los dos "panes" que
  enmarcan el grupo (efecto sándwich).
- **B7** — Más separación **entre grupos** de categoría (filas internas más juntas).
- **B8** — Header de sección **colapsado**: un gris un toque más claro que el fondo,
  distinguible aun minimizado.
- **B9** — **Cantidad editable inline:** clic en el número de cantidad de una fila
  existente → editar in situ → **Enter guarda** / **Esc cancela** / **blur guarda**
  (vía el handler optimista `onItemEdit`). El botón "Editar" sigue para el resto
  (unidad, marca, precio).

- **Validación:** 3 temas; alta por add-row; editar/eliminar optimista; Varios;
  compuestos (selector de receta) sin regresión; edición inline de cantidad guarda
  optimista y revierte ante error.

### Tanda 4 — Omnibar de carga rápida (C1–C5)

Toca: `ComputeOmnibar.tsx`; reuso de `BrandSelectorInline` (hoy en
`SubcategoryComputeSection.tsx` — se exporta o se extrae a archivo propio);
`actions.ts` (`addRevisionComputeSection` / acción combinada para C5);
`RevisionWorkspace.tsx` (`onOmnibarAdd`).

- **C1** — Formatear precios **estáticos** ($ + miles) en la omnibar y sus
  dropdowns. El input editable de precio queda crudo (decisión §2.6).
- **C2** — Barra de carga (cantidad/unidad/marca/precio) **adosada** a la omnibar
  mientras se carga (no globo separado con `mt-2`); al cargar, desaparece.
- **C3** — Subir/quitar el límite de resultados: hoy `matches = … .slice(0, 12)`.
  Mostrar todos los matches (catálogo completo, ya viene por `fetchAllRows`); el
  desplegable scrollea (`max-h` + overflow). Cuanto más preciso el término, menos
  resultados.
- **C4** — Al seleccionar un ítem con varias opciones oficiales, **dejar elegir
  marca/unidad** como en la carga normal: reusar `BrandSelectorInline` (dropdown de
  opciones oficiales con marca · proveedor · formato · precio formateado) en lugar
  de auto-elegir la más barata como única opción. Se puede precargar la primera,
  pero el usuario la cambia desde el dropdown.
- **C5** — Auto-crear categoría con **Optimistic UI** (aparición instantánea; el
  server cae atrás).
  - **Causa raíz del lag/bug actual:** `addRevisionComputeSection` dispara
    `revalidatePath`, que re-sincroniza `itemsState` desde props y **borra la fila
    optimista en vuelo** → hoy se espera el round-trip completo (~10–15 s percibidos).
  - **Enfoque:** acción combinada **sección + ítem** que **no** dispara
    `revalidatePath` global; el cliente pinta sección temporal + fila optimista al
    instante y reconcilia con los ids reales que devuelve la acción. La sección debe
    existir server-side antes del insert del ítem (secuencia dentro de la acción
    para evitar violación de FK).
  - **Mitigación / salida declarada:** si al quitar el `revalidatePath` reaparece el
    bug del revalidate (duplicación / colisión / reversión — Master Plan §6),
    **reportar opciones** en vez de dejarlo lento o roto.

- **Validación:** buscar "Al" trae todos los matches y scrollea; selección de
  marca/unidad disponible; alta optimista de categoría nueva instantánea sin
  duplicar/colgar; precios estáticos formateados; 3 temas.

### Tanda 5 — Panel Análisis: ítems pedidos + grupos (D2, D3)

Toca: `RevisionAnalysisPanel.tsx`.

- **D2 — Ítems ya pedidos en solo-lectura.** La fila "ya pedida" (`g.all_open`)
  recibe tratamiento de **fila completa** de solo-lectura (todas las celdas
  atenuadas + sombreado/rayado tokenizado, no sólo la designación), con el
  **checkbox deshabilitado** (no se puede reenviar). Hay base del commit `057745a`;
  se completa al tratamiento de fila entera y se verifica que no permita reenvío.
  Las filas **parciales** (`open_member_count > 0` sin `all_open`) siguen enviables
  para los miembros no pedidos, con su indicador "N en solicitud".
- **D3 — Contraste de grupos.** Mejorar la jerarquía/contraste de los encabezados
  de grupo del modo "Por categoría" (Artefactos, Canalización…) para que se
  distinga dónde empieza/termina cada grupo, en los **3 temas** (elección de
  contraste con tokens, no del tema).

- **Validación:** fila pedida atenuada y no reenviable; fila parcial enviable;
  grupos distinguibles en los 3 temas.

### Tanda 6 — Duplicar tipología (F1)

Toca: `NewTypologyModal.tsx`, `actions.ts` (`duplicateTypology`).

- **F1 — "cantidades vacías o iguales".** Tras elegir el origen, agregar el toggle:
  - **Vacías** (default) → ítems con `quantity_base = 0` (como hoy).
  - **Iguales** → ítems con las **mismas cantidades** del origen.
- `duplicateTypology` recibe el modo (p. ej. `formData` `quantity_mode: 'empty' |
  'same'`); el SELECT de `budget_items` agrega `quantity_base`; en "same" usa
  `it.quantity_base`, en "empty" `0`. Conserva todos los vínculos vivos (catálogo,
  receta, derivadas, marca, unidad, precio, observación). **No toca schema/RLS/
  precios/estados** (§11).

- **Validación:** duplicar en blanco; duplicar con cantidades vacías (0); duplicar
  con cantidades iguales (copia exacta); matemática de multiplicadores intacta.

## 4. Mapa de archivos

**Modificados**
- `.../revisiones/[revisionId]/RevisionWorkspace.tsx` (T1 totals, T2 layout/Foco, T4 onOmnibarAdd)
- `.../revisiones/[revisionId]/RevisionAnalysisPanel.tsx` (T1 conteos/filtro/D1, T5 D2/D3)
- `.../revisiones/[revisionId]/SubcategoryComputeSection.tsx` (T3 reskin + B9; exportar `BrandSelectorInline` para T4)
- `.../revisiones/[revisionId]/ComputeOmnibar.tsx` (T4 C1–C5)
- `.../revisiones/[revisionId]/NewTypologyModal.tsx` (T6)
- `.../revisiones/[revisionId]/actions.ts` (T4 acción combinada/no-revalidate; T6 `duplicateTypology` modo cantidades)
- `.../revisiones/[revisionId]/InsightGadget.tsx` (T2: render colapsado en Foco; T2 E3: tamaño/espaciado del bloque de gráficos), `StructureColumn.tsx` (T2: render colapsado en Foco; ya soportan colapso)
- `components/ui/charts/Donut.tsx`, `GaugeSemi.tsx` (T2 E3: se invocan con `size` mayor; sin cambio del componente salvo que el reacomodo del bloque lo requiera)
- `lib/revisionMaturity.ts` (T1: reuso de `coverageBreakdown`/bucket de display; sin cambiar el cálculo)

**Posible extracción**
- `BrandSelectorInline` (y helpers de precio por unidad) a archivo propio si T4 lo
  requiere para reuso limpio desde la omnibar (sin cambiar comportamiento).

**Sin tocar:** motor de totales nivel×tipología y montos base persistidos; server
actions de alta/edición/eliminación de ítems; `buildAnalysisRows` y la resolución
de `source`/madurez; schema/RLS/migraciones/precios/snapshots/transiciones de estado.

## 5. Riesgos y mitigaciones

- **T1 (cálculo):** es la tanda sensible. A1 cambia qué se multiplica en la vista
  Tip; A2/A3 cambian conteo/bucketing del panel. Mitigación: verificación a mano de
  Tip vs Rev y del caso "instancias → distintos"; B-monto y la resolución de
  precios quedan intactos (§5/§11).
- **T4 C5 (optimista nueva categoría):** parte más delicada (revalidate vs fila
  optimista). Mitigación: acción combinada sin revalidate global + reconciliación
  por ids devueltos; salida declarada: reportar opciones si reaparece el bug.
- **T3 (tabla ~2028 líneas):** sólo reskin de jerarquía/densidad + B9; lógica de
  alta/edición/Varios/optimista/compuestos intacta. Mitigación: smoke completo de
  esos flujos tras la tanda.
- **D1:** posible que el faltante venga de la resolución manual→oficial (no de
  render). Mitigación: si es así, reportar (§11), no cambiar la resolución.

## 6. Fuera de alcance

- Rediseño de las pantallas Resumen y del flujo de envío a Compras (vive en
  Análisis; sólo se ajusta la solo-lectura de filas pedidas y el contraste).
- Cambios de schema, RLS, migraciones, precios, snapshots, transiciones de estado.
- La resolución de `source`/madurez de precios (lógica de precios, §11).

## 7. Criterio de testing

Por tanda, según corresponda (CLAUDE.md §0): validación funcional manual de la
pantalla + lint/tsc/build (dev apagado, CLAUDE.md §16). No rige gate de "sin test
no se mergea". E2E de la suite OT se corre al cierre del bloque, contra build
precompilado, con auto-limpieza de datos (§17). No se introduce fragilidad por
timing. La verificación a mano de los números de T1 es parte del cierre de esa
tanda.

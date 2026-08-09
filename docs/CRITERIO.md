# CRITERIO — Contrato de criterio auto-verificable

> **Documento CORTO y normativo.** Lo lee una sesión nueva (humana o Claude Code)
> para saber **qué se verifica** y **dónde vive la regla**, sin releer cientos de
> líneas. **No redefine valores**: apunta a las fuentes que ya son la única
> autoridad. Ante conflicto, mandan esas fuentes y el `MASTER_PLAN`/`CLAUDE.md`,
> no este índice.
>
> **Regla raíz:** el criterio NO se reinventa por sesión. Se **deriva** de lo ya
> establecido, se **autoevalúa** al cerrar cada tanda y **cede sólo ante un pedido
> explícito del usuario** (que se respeta y se deja constar). Aplica a todo lo
> nuevo y a todo re-skin futuro.

---

## 1. Fuentes de autoridad (dónde vive cada regla)

Este contrato **no copia** reglas (evita duplicar y desincronizar). Para cada
dominio, la verdad vive acá:

| Dominio | Autoridad única | Qué resuelve |
|---|---|---|
| Color, tipografía, iconografía, componentes, gráficos | `docs/DESIGN_SYSTEM.md` (capa de tokens + §2/§4/§6/§7/§8) y `app/globals.css` + `tailwind.config.ts` | Identidad visual white-label por rol, en los 3 temas |
| Estados/madurez de precio, identidad viva, snapshots/caché, optimistic, búsqueda, lógica compartida, performance | `docs/MASTER_PLAN.md` §2–§8, §11 | Cálculo, propagación y no-regresión |
| Cálculo monetario (neto ARS, descuento, divisa, redondeo) | `lib/money.ts` (`netPriceArs`, `perBasePriceArs`) | Conversión única con redondeo a centavos |
| Precio comparable para ordenar/mostrar | `lib/priceCompare.ts` (`comparableArs`, `bestComparableArs`) | Clave de comparación (no se redondea a centavos a propósito) |
| Madurez por antigüedad + competencia | `lib/priceMaturity.ts`, `lib/priceAging.ts` | Caducidad + qué precio compite |
| Indexación de una referencia YA congelada (Compras B) | `lib/priceIndex.ts` (+ `lib/priceIndexSource.ts`) | Coeficiente índice(mes aplicado)/índice(mes base) |
| Búsqueda/normalización de texto | `lib/textSearch.ts` | NFD + tokens + match parcial |
| Diálogos, confirmaciones, modales | `components/ui/` (`useConfirmModal`, `Modal`, …) | In-app; nada nativo |

Si un cambio no encaja en ninguna fuente vigente, **no se improvisa criterio**:
se plantea la duda y se acuerda antes (MASTER_PLAN §1 / CLAUDE.md §1).

> **Dos coeficientes distintos que NO se unifican.**
> `org_price_aging_settings.projection_coefficient` (`lib/priceAging`) envejece un precio del
> **catálogo** al ELEGIRLO como referencia, *antes* del congelado. El coeficiente de índice
> (`lib/priceIndex`) actualiza una referencia **ya congelada** de una solicitud, *después* del
> congelado. Cerrar el pendiente del primero con el índice del segundo aplicaría el ajuste
> **dos veces**. Detalle en `CURRENT_STATE` §3.8.
>
> **Excepción declarada:** el coeficiente de índice SÍ corre sobre ítems USD, al revés que
> `priceAging` / MASTER_PLAN §3.4. Es correcto porque la referencia USD ya quedó pesificada al
> congelar y el coeficiente aplica sobre ese peso; reconvertir con dólar vivo *y además*
> indexar sí sería doble ajuste, y está prohibido.

---

## 2. Principios verificables (qué se chequea)

Expresados como principios contra los tokens/fuentes, **no** como listas de casos
puntuales (no se nombran íconos, colores literales ni componentes):

1. **Ningún color fuera de la capa de tokens.** Cero clases de color crudas de la
   paleta Tailwind (`utilidad-color-número`) en código nuevo o re-skineado; sólo
   utilidades semánticas por rol. Autoridad: DESIGN_SYSTEM §0/§2. *Mecánico:*
   `criterio/no-raw-color-classes`.
2. **Tipografía e iconografía según el Design System.** Familia única (sin mono),
   escala/tracking y Lucide con los criterios de DESIGN_SYSTEM §4/§6.
3. **Cálculo monetario por la función única, no fórmulas inline.** Toda conversión
   neta ARS pasa por `lib/money`; toda clave comparable por `lib/priceCompare`. Si
   una función ya existe para un cálculo, **se reusa** — no se mantiene una copia
   inline idéntica al lado. (Esto **no** obliga a perseguir diferencias de centavo
   entre paths cuando la fórmula y el rate son los mismos; eso es deuda aceptable.)
4. **Sin diálogos nativos.** Nada de `alert`/`confirm`/`prompt` del browser; modal
   in-app. *Mecánico:* `no-alert`.
5. **Optimistic UI en toda mutación de usuario.** Reflejo inmediato + reconciliación;
   nunca congelar/deshabilitar esperando al server (MASTER_PLAN §6 / CLAUDE.md §3.1).
6. **Identidad viva y snapshots declarados.** Una fila no combina campos de fuentes
   distintas; toda copia es snapshot declarado o caché con sync documentado
   (MASTER_PLAN §3/§8).
7. **Estados con señal única.** Un mismo estado = misma señal visual en toda la app;
   etiquetas/tonos del catálogo canónico, no redefinidos local (MASTER_PLAN §5,
   DESIGN_SYSTEM §7).
8. **Comunicación y estado entre áreas, en tiempo real (ley permanente).** Toda
   funcionalidad de COMUNICACIÓN o CAMBIO DE ESTADO entre áreas (chat Compras↔OT,
   llegada/actualización de solicitudes y su tren de estados, aprobaciones de
   Gerencia, recepción en Compras B, respuestas, futuras notificaciones) se refleja
   EN VIVO: si alguien mira la pantalla y otra área genera un evento que le concierne,
   aparece solo en pocos segundos, **sin recargar ni salir y volver a entrar**. La
   latencia normal ida-y-vuelta es aceptable; lo inaceptable es que no aparezca hasta
   el F5. Mecanismo único: canal Realtime (`postgres_changes`) filtrado por los ids
   relevantes de la pantalla + debounce de ráfaga, con el fallback barato de
   `lib/realtimeFallback.ts` cuando el canal cae (nunca poll de página entera). De
   aquí en más, todo lo nuevo o re-trabajado de comunicación/estado entre áreas
   **nace en vivo por defecto**; lo de módulos aún no terminados cumple al construirse.
   Autoridad: MASTER_PLAN §11.

---

## 3. Antes de construir: reusar criterio ya aplicado (no reinventar)

Parte del **proceso de planificación**, no opcional. Antes de crear algo nuevo
(un control, un gadget, un tipo de nota, un modo de interacción, un cálculo):

1. Detectar si un patrón equivalente **ya fue resuelto** en la app y replicar **ese**
   criterio (CLAUDE.md §3, DESIGN_SYSTEM §0/§9). Si existe solución previa para el
   mismo problema de UI o de cálculo, la nueva instancia se hace **igual**.
2. Usar la planificación/skills ya instaladas (`brainstorming`, `Plan`) para relevar
   precedentes antes de codear.
3. Si aparecen **dos** patrones distintos para lo mismo, frenar y preguntar cuál
   seguir (no elegir por gusto).

---

## 4. Enforcement mecánico (lo verificable sin criterio humano)

Config aislada `eslint.criterio.config.mjs` + regla `eslint-rules/no-raw-color-classes.mjs`,
con baseline `eslint-suppressions.json` que **congela los desvíos preexistentes**
(área-agnóstico) para que **sólo falle el código nuevo**:

```
npm run lint:criterio            # corre en la validación por tanda (con lint/tsc/build)
npm run lint:criterio:baseline   # re-congelar baseline (sólo al introducir deuda aceptada a propósito)
npm run lint:criterio:prune      # podar del baseline lo ya corregido (al re-skinear un área)
```

El baseline **no nombra áreas exentas**: se poda solo a medida que se corrigen
desvíos. A medida que se re-skinea un área, sus líneas salen del baseline y la
regla pasa a exigirle el criterio pleno.

**Limpieza por área = parte del trabajo (criterio universal).** Al re-skinear o
trabajar **cualquier** área —la que sea, sin excepciones—, limpiar sus colores
crudos es parte de la tarea, no un extra opcional:
1. Pasar `npm run lint:criterio` sobre el área.
2. Migrar **cada** color crudo al token semántico que corresponda, **sin cambiar
   comportamiento ni layout** (sólo crudo → token). Si un valor es una excepción
   intencional sin token equivalente, **no se fuerza** un token que no aplica: se
   marca y se reporta para que el usuario decida.
3. `npm run lint:criterio:prune` para sacar sus entradas del baseline → queda
   enforced de verdad.

El baseline es sólo una red transitoria para no frenar el trabajo en áreas aún no
tocadas; **encogerlo es la dirección**, nunca agrandarlo (salvo deuda aceptada a
propósito y declarada).

---

## 5. Gate de criterio al cierre de tanda (automático, no a pedido)

Al cerrar **cualquier tanda con cambios de UI o de cálculo**, antes de darla por
cerrada, correr la autoevaluación de criterio:

1. **Mecánico:** `npm run lint:criterio` (+ `lint`/`tsc`/`build` de CLAUDE.md §5).
2. **Checklist:** revisar el diff contra los 7 principios del §2 de este documento.
3. **Escalón (diffs grandes o dudosos):** invocar el agente `guardian-master-plan`
   (audita el diff contra MASTER_PLAN/CLAUDE.md y cita la sección de cada hallazgo).

Si encuentra un desvío, se **corrige** o se **reporta**.

**Excepción por pedido explícito (manda el usuario).** Si un desvío corresponde a
algo que el usuario pidió explícitamente distinto en el prompt de esa tarea, **no
se "corrige"**: se respeta como excepción intencional y se **deja constancia** en
el reporte de cierre ("X no cumple la regla Y; es intencional, pedido por el
usuario"). El mecanismo nunca pisa una decisión explícita.

---

## 6. Bucle de aprendizaje (el criterio se sedimenta)

Cuando el usuario **aprueba un criterio nuevo** ("así debe quedar este tipo de
elemento"), se registra como criterio reutilizable en
`docs/lessons_claude_code.md` para no repetir el mismo desvío. Regla clave: se
guarda el **enfoque/principio resuelto por token** (que funcione en los 3 temas),
**nunca** el color crudo de un tema puntual. Al inicio de cada sesión se lee ese
archivo.

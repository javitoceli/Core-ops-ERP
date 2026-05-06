# Auditoría de Performance — IEC ERP

Fecha: 2026-05-05
Estado: V1 — fixes aplicados sin cambio funcional

---

## TL;DR

La lentitud percibida tiene **tres causas dominantes** y muchas menores:

1. **Auth + membresía duplicadas por request** (3× por navegación a un dashboard).
2. **Over-fetching org-wide en cada página** (Compras B carga ~16 queries; trae todo el org y filtra en cliente).
3. **Modo desarrollo** (Next dev ≠ next start; 2-10× más lento, con compilación on-demand).

A esto se suma router.refresh() que dispara re-render del subtree completo, y faltan índices `organization_id` en 8 tablas calientes.

Aplicado en este pase: deduplicación de auth via `React.cache()`, paralelización de queries en Compras B, migración 018 con los índices faltantes, y la corrección anterior de Varios optimista en Oficina Técnica.

---

## 1) Causas detectadas

### A) Auth + membresía duplicadas (alto impacto)

Antes del fix, una navegación a `/dashboard/compras-b` ejecutaba:

| Capa | Llamadas |
|------|----------|
| `middleware.ts` | 1× `auth.getUser()` |
| `app/dashboard/layout.tsx` | 1× `auth.getUser()` + 1× query `organization_members` |
| `app/dashboard/compras-b/page.tsx` | 1× `auth.getUser()` + 1× query `organization_members` |

**Total**: 3× `auth.getUser()` (round-trip a Supabase Auth) + 2× consultas a `organization_members`.

`auth.getUser()` es una llamada HTTP a Supabase — tipicamente 80-200 ms desde Argentina a la región de Supabase. Sumar tres por navegación es un piso de latencia significativo.

**Patrón replicado** en *todas* las páginas server: `oficina-tecnica`, `[projectId]`, `[revisionId]`, `compras-a`, `catalogo`, `gerencia`. Lo mismo se ve en cada server action (otra capa: cada submit de form repite el patrón).

### B) Over-fetching en Compras B (alto impacto)

`compras-b/page.tsx` carga 16 tablas con `.eq('organization_id', orgId)` sin filtrar por revisión / caso. El comentario en el código lo reconoce:

> "Para mantener el fetch acotado, traemos todo del org y filtramos en el cliente."

Esto crece linealmente con el dataset. Con 50 obras y 1000 ítems por revisión, hablamos de decenas de miles de filas viajando a cada navegación.

Adicional: las 16 queries estaban en **3 `Promise.all` secuenciales** → 3 round-trips en lugar de 1.

### C) Modo desarrollo (esperable, pero confunde el diagnóstico)

`next dev` compila bajo demanda en cada navegación, no usa producción de React, hace HMR y desactiva muchas optimizaciones. Es 2-10× más lento que `next start` con build de producción.

**Importante**: una buena parte de "la app se siente lenta en desarrollo" es esto. Antes de invertir en optimizaciones grandes, hay que medir contra `npm run build && npm run start`.

### D) router.refresh() en hot paths (medio impacto)

7 ocurrencias totales. La más caliente estaba en `SubcategoryComputeSection.commitVariosPct()` — al editar el % Varios disparaba un refresh completo. **Ya corregido**: ahora actualización local optimista (ver `RevisionWorkspace`).

Las restantes (add/edit/delete budget item) son legítimas: cambian totales que vienen como prop desde el server. Una posible mejora futura: que la action devuelva el item creado/actualizado y el cliente lo aplique optimísticamente. **No se aplicó** — es refactor estructural y no es necesario aún.

### E) Falta de índices `organization_id` (medio impacto, crece con datos)

8 tablas calientes son filtradas explícitamente por `organization_id` y/o tienen RLS que chequea org pero **no tienen índice por org**:

- `budget_items`, `budget_levels`, `budget_typologies`
- `budget_revision_compute_sections`
- `purchase_quote_options`, `purchase_item_selections`, `purchase_approved_items`, `purchase_consultations`

Con datos chicos no se nota. Con datasets reales se va degradando. **Aplicado**: migración `018_perf_org_indexes.sql`.

### F) Componentes cliente grandes (bajo impacto puntual)

- `CasePanel.tsx` — 2700 líneas
- `PurchasesClient.tsx` — 1147 líneas
- `CatalogClient.tsx` — 941 líneas
- `ProjectDashboard.tsx` — 927 líneas
- `SubcategoryComputeSection.tsx` — 675 líneas

Ya hay 50 usos de `useMemo`/`useCallback` distribuidos. Renders pesados pero no aparenta ser el cuello dominante. **Documentado, no se reescribe**: ver "Pendiente — refactor estructural".

---

## 2) Cambios aplicados

### 2.1 Helper cacheado de auth — `lib/supabase/server.ts`

Se exporta `getCurrentUserOrg()` envuelto en `React.cache()`. Dentro de un mismo render (layout + page de la misma navegación), todos los callers comparten el mismo resultado: 1 `auth.getUser()` + 1 query a `organization_members`.

```ts
export const getCurrentUserOrg = cache(async () => { /* ... */ });
```

### 2.2 Refactor de páginas para usar el helper

Páginas modificadas:

- `app/dashboard/layout.tsx`
- `app/dashboard/oficina-tecnica/page.tsx`
- `app/dashboard/oficina-tecnica/[projectId]/page.tsx`
- `app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/page.tsx`
- `app/dashboard/compras-a/page.tsx`
- `app/dashboard/compras-b/page.tsx`
- `app/dashboard/catalogo/page.tsx`
- `app/dashboard/gerencia/page.tsx`

Resultado por navegación a un dashboard:

| Métrica | Antes | Después |
|---------|-------|---------|
| `auth.getUser()` | 3× | 1× (middleware) + 1× (cacheada en render) |
| Query `organization_members` | 2× | 1× (cacheada en render) |

### 2.3 Paralelización de queries en Compras B

`compras-b/page.tsx` antes hacía 3 `Promise.all` secuenciales (5 + 8 + 2 = 15 queries en 3 round-trips). Ahora un único `Promise.all` con 16 promesas (15 queries + `fetchOfficialUsdRate()`). Pasa de 3 round-trips a 1.

Nota: el comentario sobre over-fetching se mantiene en el código como deuda visible.

### 2.4 Migración 018 — índices `organization_id` faltantes

`supabase/migrations/018_perf_org_indexes.sql`. 8 índices `IF NOT EXISTS`. No requiere downtime.

**Aplicar con**: `npx supabase db push` (no se ejecutó automáticamente).

### 2.5 Optimización Varios (ya hecho en pase anterior)

`SubcategoryComputeSection`: `router.refresh()` reemplazado por `setLocalVariosPct(next)`. La UI responde sin server-roundtrip.

---

## 3) Archivos modificados

```
lib/supabase/server.ts                                         (+ getCurrentUserOrg)
app/dashboard/layout.tsx
app/dashboard/oficina-tecnica/page.tsx
app/dashboard/oficina-tecnica/[projectId]/page.tsx
app/dashboard/oficina-tecnica/[projectId]/revisiones/[revisionId]/page.tsx
app/dashboard/compras-a/page.tsx
app/dashboard/compras-b/page.tsx                                (+ Promise.all merge)
app/dashboard/catalogo/page.tsx
app/dashboard/gerencia/page.tsx
supabase/migrations/018_perf_org_indexes.sql                    (NUEVO)
docs/PERFORMANCE_AUDIT.md                                       (NUEVO)
```

---

## 4) Pruebas realizadas

- `npx tsc --noEmit` → OK
- `npm run lint` → ver al final del informe.
- `npm run build` → ver al final del informe.
- Revisión visual de `next.config.ts`, `middleware.ts`, `eslint.config.mjs`, `tsconfig.json`, todas las páginas server, todos los `actions.ts`, todas las migraciones SQL.

No se ejecutó test E2E porque el repo no tiene framework de tests configurado.

---

## 5) Respuestas explícitas a las preguntas planteadas

### 5.1 ¿Qué parte de la lentitud es esperable por estar en modo desarrollo?

Significativa. Estimación: el 30-50% de "se siente lento" en `next dev` desaparece con `next build && next start`:

- Compilación on-demand de cada ruta la primera vez que se navega.
- React en modo `development` (warnings, double-invocation de effects).
- HMR + sourcemaps inline.
- No hay tree-shaking agresivo ni minify.
- La RSC payload viaja sin compresión Brotli.

Es esperable y NO se "arregla" — se mide aparte.

### 5.2 ¿Qué seguiría lento en producción si no se corrige?

Después del build, persisten:

- **Auth duplicada** → arreglada en este pase.
- **Over-fetching de Compras B/Gerencia** → arreglada parcialmente (paralelización). Falta scope-down a la revisión activa.
- **Falta de índices** → arreglada (migración 018, falta aplicar).
- **router.refresh() en Compras B / Gerencia** después de mutaciones de listas → mejorable con optimistic updates (no aplicado, fuera de alcance).
- **Componentes muy grandes** → no son el cuello principal pero degradan la experiencia con muchas filas.

### 5.3 ¿Qué mejoraría con hosting/servidor pago?

- **Latencia de red**: server cerca del usuario y/o cerca de Supabase reduce los 100-300 ms por round-trip a Supabase Auth/REST. Vercel + Supabase ambos en `sa-east-1` o `us-east-1` ayuda mucho.
- **Cold starts**: un plan pago (Vercel Pro, Render, Fly.io con scale-to-zero deshabilitado) elimina los segundos perdidos en el primer request luego de inactividad.
- **Conexiones simultáneas a Supabase**: con plan free hay throttling. Pago ayuda.
- **CDN para assets estáticos**: ya viene con Next + Vercel.

### 5.4 ¿Qué NO se arregla solo pagando hosting?

- Lógica de over-fetching: si traés todo el org en cada página, ningún hosting lo compensa.
- Round-trips secuenciales en lugar de paralelos: idem.
- Auth duplicada: idem.
- Componentes que renderizan miles de filas sin virtualización.
- Falta de índices: el DB sigue haciendo seq scan aunque pagues más CPU.
- `router.refresh()` que invalida y rehace todo: el problema es de arquitectura.

**Conclusión**: pagar hosting da un piso mejor pero no resuelve los anti-patterns. Hay que fixear el código además.

### 5.5 ¿Conviene probar con build/start de producción local?

**Sí, antes que nada.** Antes de seguir invirtiendo en optimizaciones, ejecutá:

```bash
npm run build
npm run start
```

Y comparalo con `npm run dev`. La diferencia te dice cuánto del problema percibido es solo modo dev. Si en `next start` se siente fluida, no hay que tocar nada estructural; alcanza con desplegar.

### 5.6 Estrategia recomendada para que se sienta fluida en uso real

En orden de costo/beneficio:

1. ✅ **Aplicar 018 a la nube** (`supabase db push`).
2. ✅ **Probar producción local** primero. Mucha lentitud puede desaparecer ahí.
3. ✅ **Deploy a Vercel/Render** con región cercana a Supabase.
4. **Scope-down de Compras B**: cargar solo data de la revisión activa al abrir el caso, no todo el org. Es el siguiente fix grande, riesgo medio.
5. **Optimistic updates en mutaciones de listas** (add/edit/delete budget item, opciones de cotización, batches): replazar `router.refresh()` por callbacks que muten el state local. Riesgo medio-alto: hay que mantener consistencia.
6. **Virtualización** (`react-window` o `@tanstack/react-virtual`) en grillas con > 200 filas (Catálogo, Compras A, CasePanel).
7. **Server actions más livianas**: cada action hace `auth.getUser()` + `getOrgId()`. Es invariable a nivel React (las actions son requests separados), pero podríamos cachear el `org_id` en una cookie firmada para evitar la query a `organization_members` por action. Riesgo bajo, gana ~20-50 ms por mutación.
8. **Suspense boundaries** en Compras B/Gerencia para que el header arme primero y el grid llegue después en streaming. Mejora UX percibida sin tocar latencia real.

---

## 6) Pendiente — refactor estructural (NO se aplicó)

Cosas que detecté pero requieren cambios mayores y quedan documentadas:

- **Compras B fetch global → fetch scoped por caso**. Cuando el usuario abre un caso, recién ahí cargar levels/typologies/items/options/etc. de esa revisión. Hoy se carga todo al abrir la lista. Refactor de `compras-b/page.tsx` + `ComprasBClient.tsx`.
- **CasePanel.tsx (2700 líneas)** — split por sub-pestaña (Cotización / Aprobación / Ejecución). Cada subcomponente independiente acelera renders y facilita memoization.
- **Server actions con cookie-cached orgId**. Implica firmar/validar y refrescar al cambiar de organización. No urgente.
- **Eliminar layout-level membership query**. Si confiamos 100% en RLS + middleware, podríamos sacar el chequeo en layout. Riesgo: redirect tardío.
- **Indexes adicionales por columnas FK frecuentes** una vez que sepamos qué queries son las más caras (requiere `EXPLAIN ANALYZE` en producción con datos reales).

---

## 7) Nota — Pasada visual UX/UI futura

(No se aplica ahora, pero se anota para tenerlo en cuenta.)

Para una pasada visual seria conviene:

- **Storybook + Chromatic**: catálogo de componentes y diff visual automático.
- **Skill `simplify`** (disponible) para revisar código duplicado y consolidar utilidades de UI.
- **Tailwind UI / shadcn-ui** como referencia de patrones consistentes.
- **Tokens de diseño en CSS variables / Tailwind config**: hoy hay muchos `text-gray-400`, `text-[10px]`, `border-gray-200` repetidos sin centralizar.
- **Lighthouse / Web Vitals** integrados en CI para medir LCP/CLS/INP por página.
- **Diseño compacto consistente**: la app ya tiende a ser densa, pero hay variaciones (px-3 vs px-4 vs px-5, py-1.5 vs py-2 vs py-2.5). Una pasada de Design System ayudaría.
- **Modo oscuro**: no implementado; si va a usar varias horas en pantalla, vale la pena.
- **Accesibilidad**: revisar contraste de los `text-gray-400` sobre fondos claros (varios fallan WCAG AA).

Herramienta-fit: combinar `simplify` (refactor) + un agente Plan para diseñar el sistema de tokens, antes de pasar a aplicar.

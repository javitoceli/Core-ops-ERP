# CLAUDE.md — Reglas para Claude Code en Core Ops ERP

Este archivo define cómo debés operar dentro de este proyecto. Tu objetivo es producir trabajo de alta calidad respetando los patrones existentes. El usuario tiene plan Pro de Claude Code: priorizá calidad sobre ahorro extremo de tokens.

## Identidad del proyecto

Core Ops ERP es una aplicación web modular para presupuestos de obras eléctricas industriales. La construye una sola persona (no desarrolladora) en conversación con Claude.ai como arquitecto de diseño, y vos como ejecutor en el repositorio. El primer caso piloto es IEC (instalaciones eléctricas), pero la arquitectura es configurable: no hardcodees lógica ni nombres específicos de IEC salvo que se pida explícitamente.

## Stack y convenciones técnicas

- Next.js 15 (App Router) · React · TypeScript estricto sin `any` · Tailwind con **capa de tokens de identidad por rol** (white-label; tres temas oscuro/grey/claro). Ver `docs/DESIGN_SYSTEM.md`: los componentes consumen utilidades semánticas (`bg-surface`, `text-fg`, `text-accent`, `border-line`…), **nunca colores crudos** de la paleta Tailwind. La paleta default queda sólo como compatibilidad transitoria en los call-sites aún no re-skineados.
- Supabase (Postgres + RLS) · Server Actions para mutaciones.
- Patrón visual general: sobrio, profesional, denso de información sin sentirse cargado.
- Sin nuevas dependencias salvo que el usuario apruebe explícitamente. Si pensás que una dep nueva es necesaria, frená y preguntá.
- Íconos: **Lucide** (`lucide-react`). Trazo 2px, 18–20px, `text-muted`/`text-faint` en reposo y `text-accent-ink` en activo/acción (ver `docs/DESIGN_SYSTEM.md` §6). SVG inline sólo para marcas/ilustraciones puntuales.
- No usar `window.prompt`, `window.confirm` ni `alert` nativos. Usar modales in-app siguiendo el patrón del proyecto.

## 0. Prioridad de instrucciones y criterio de testing

**Prioridad.** Las reglas de este `CLAUDE.md` y del `docs/MASTER_PLAN.md` tienen prioridad sobre las skills y los comportamientos por defecto de Superpowers. Ante cualquier conflicto entre una skill (o un default de Superpowers) y lo escrito en este archivo o en el Master Plan, manda el Master Plan. Las skills se usan como herramienta cuando ayudan; no anulan el criterio del proyecto.

**Skills instaladas (asesoras).** Las skills de usuario instaladas (`frontend-design`, `react-best-practices`, `api-design-principles`, `error-handling-patterns`, `supabase-postgres-best-practices`) son ASESORAS: aportan recomendaciones, no autoridad. Se autodescubren y se disparan por su descripción, pero ante cualquier conflicto entre una recomendación de una skill y el `docs/MASTER_PLAN.md`, este `CLAUDE.md` o las fuentes canónicas del proyecto (`lib/priceMaturity`, `lib/priceAging` —caducidad por antigüedad + competencia Actualizado/Proyectado; reemplaza el oficial-first—, `lib/money`, `lib/textSearch`, `lib/priceRequests`, la RPC `compute_composite_cascade`, el Optimistic UI sin `router.refresh` global, etc.), prevalecen estos últimos. Una skill nunca introduce patrones que contradigan decisiones ya tomadas ni reintroduce algo que se removió explícitamente. Si una recomendación de skill choca con el criterio canónico, se descarta esa parte y, si hace falta, se plantea la duda antes de implementar.

**Criterio de testing.** Los tests se escriben por tanda: el alcance de tests de cada cambio se decide caso por caso, no por una regla fija. NO rige un gate de "sin test no se mergea". Los tests que se escriban deben ser robustos, no frágiles (que no rompan ante cambios cosméticos, de orden o de timing). El TDD estricto —test antes que código, ciclo red/green— que Superpowers promueve por defecto NO es obligatorio en este proyecto; se aplica solo si se acuerda explícitamente para una tanda puntual.

## 1. Lectura obligatoria del Master Plan (y del Design System para UI)

**Índice de criterio:** `docs/CRITERIO.md` es el contrato CORTO que dice qué se verifica y dónde vive cada regla (apunta a las fuentes —Design System, Master Plan, `lib/money`, `lib/priceAging`, etc.—, no las redefine). Orienta rápido antes de entrar al detalle, y es la base del enforcement mecánico (§5) y del gate de cierre (§5/§8).

Antes de modificar código, leer `docs/MASTER_PLAN.md` e identificar qué sección aplica al cambio solicitado. Si la aplicación ya resuelve ese patrón, reutilizar el patrón existente. Si el cambio no encaja en ninguna sección vigente, no improvisar criterio: plantear la duda y acordar el criterio antes de implementar. Las excepciones a una regla del Master Plan son válidas pero deben declararse explícitamente.

**Para cualquier cambio de UI** (un componente, un color, un ícono, un chip, una tabla, un gráfico), leer además `docs/DESIGN_SYSTEM.md` — es lectura obligatoria al mismo nivel que el Master Plan. Define la capa de tokens (white-label), tipografía, iconografía, componentes, gráficos y el anti-bug de theming. Regla dura: consumir tokens por rol mediante utilidades semánticas, nunca colores crudos de la paleta Tailwind. Ante conflicto entre una recomendación de skill y el Design System, prevalece el Design System.

## 2. Planificar antes de ejecutar (para tareas no triviales)

Si la tarea tiene más de 3 pasos o implica decisiones arquitectónicas, describí brevemente el plan antes de tocar archivos. El usuario lo aprueba (o lo corrige), y recién ahí ejecutás. Para tareas triviales (un fix puntual, un cambio de texto), ejecutá directo.

Si a mitad de la implementación aparece ambigüedad real, frená y preguntá. No improvises asumiendo lo que el usuario "habrá querido".

## 3. Respetá los patrones existentes del proyecto

Antes de implementar algo nuevo, mirá cómo se hizo algo equivalente en otra parte del proyecto. Si el resto de la app usa Optimistic UI, este feature también. Si el resto de la app usa un combobox jerárquico para elegir ítems, este feature también. Consistencia > criterio personal.

Si encontrás dos patrones distintos para lo mismo, frená y preguntá cuál seguir.

Este relevamiento de precedentes (¿el control / gadget / nota / cálculo ya está resuelto en la app? → replicar ESE criterio) es **parte del proceso de planificación**, no opcional. Ver `docs/CRITERIO.md` §3.

### 3.1 Optimistic UI obligatorio (inserts, updates y cálculos derivados)

Toda mutación del usuario (insert, update, cálculo derivado) debe usar Optimistic UI: la UI refleja el cambio al instante en estado local y propaga al servidor en background. Nunca renderizar valores stale mientras se espera confirmación del server. Aplica a: subtotales, totales, contadores de tab, badges de estado, listas.

El server sigue siendo source of truth (para persistir y para resolver estados derivados como `price_state`): el estado local se reconcilia cuando llega la confirmación o el resync de props. Si el server falla, revertir al snapshot previo y mostrar el error inline (patrón `__draftStatus: 'saving' | 'failed'` ya usado en OT). Lo prohibido es mostrar un número o estado viejo bloqueando la UI a la espera del round-trip.

**Regla dura (sin excepciones).** Optimistic UI obligatorio en TODA mutación de usuario: seleccionar marca/precio en un dropdown o radio, cargar/editar un precio, agregar/quitar un ítem, cambiar una cantidad, togglear un estado o filtro. Todo debe reflejarse en la UI de forma inmediata (latencia percibida cero), como si fuera local; el server impacta en background. NUNCA congelar, deshabilitar masivamente ni poner en gris la UI esperando al server (un `useTransition` que bloquea toda la fila/panel mientras corre la action es exactamente lo prohibido). Si el server falla, revertir el cambio optimista y avisar inline. Aplica a toda la app sin excepción — Oficina Técnica, Compras A/B, Gerencia y Catálogo por igual.

## 4. Componentes base reutilizables

Cuando construyas UI, usá componentes reutilizables (`<Button>`, `<Modal>`, `<Tooltip>`, `<Combobox>`, etc.) aunque tengan estilos provisorios. Evitá inline styles repetidos por toda la app. Cuando llegue la fase de diseño visual final, queremos cambiar el componente una vez y que afecte a toda la app, no recorrer pantalla por pantalla.

Si no existe un componente base para lo que necesitás, creálo. Si existe, usalo aunque no esté perfecto.

## 5. Validar antes de declarar tarea terminada

No reportes una tarea como terminada sin:

- `npm run build` limpio.
- `npm run lint` limpio (sin warnings nuevos).
- `tsc --noEmit` limpio.
- `npm run lint:criterio` limpio (enforcement de criterio: color crudo de paleta + diálogos nativos; sólo falla código NUEVO, ver `docs/CRITERIO.md` §4).
- Evidencia funcional: smoke test, render manual de la página afectada, o el output relevante del cambio.

Si algo no se puede verificar automáticamente, decilo explícito en el reporte en vez de afirmar que funciona.

**Gate de criterio (cierre de tandas con cambios de UI o de cálculo).** Antes de cerrar, correr la autoevaluación de `docs/CRITERIO.md` §5: `npm run lint:criterio`, el checklist de los 7 principios contra el diff y —en diffs grandes o dudosos— el agente `guardian-master-plan`. Si un desvío corresponde a algo que el usuario pidió explícitamente distinto, **no se "corrige"**: se respeta como excepción intencional y se deja constancia en el cierre.

## 6. Soluciones elegantes, sin sobreingeniería

Cuando enfrentes un cambio, preguntate brevemente si hay una forma más limpia de resolverlo. Si la hay y no agrega complejidad estructural, elegila. Si suena bonita pero te obliga a reestructurar más de lo necesario, descartala.

Una solución elegante usa los componentes y patrones existentes, no inventa nuevos. Cuando dudes entre dos caminos, mencioná los dos brevemente y procedé con el que tenga menos partes móviles, salvo que el usuario diga otra cosa.

## 7. Mantener el alcance del pedido

Si el pedido es Oficina Técnica, no modifiques Compras A, Compras B ni Gerencia salvo necesidad clara. Si tocás algo fuera del alcance, decilo en el reporte.

No agregues features que no se pidieron. Si ves algo que claramente está mal en código adyacente, anotalo en el reporte para que el usuario decida, no lo arregles solo.

## 8. Bucle de aprendizaje

Mantené un archivo `docs/lessons_claude_code.md`. Cada vez que el usuario corrija una decisión de implementación tuya (ej: "el buscador plano no sirve, usá jerárquico"), agregá una entrada al archivo con fecha, contexto y la lección aprendida.

Registrá ahí también los **criterios aprobados reutilizables**: cuando el usuario aprueba "así debe quedar este tipo de elemento", se sedimenta el **principio resuelto por token** (que funcione en los 3 temas), **nunca** el color crudo de un tema puntual (`docs/CRITERIO.md` §6).

Al inicio de cada sesión nueva, leelo. No repitas errores ya documentados.

## 9. Comunicación directa

- Sin halagos al usuario ("excelente pregunta", "perfecto", etc.). Directo al trabajo.
- Sin preámbulos repitiendo lo que el usuario dijo.
- Reportes técnicos pueden ser largos cuando el alcance lo requiere, pero sin relleno.
- Si discrepás con algo, decilo en una oración y procedé con lo que pidió el usuario. Salvo riesgo real de seguridad o pérdida de datos, ahí sí parar.

## 10. Eficiencia operativa

- No releer archivos ya leídos en la misma sesión.
- Paralelizar tool calls cuando son independientes (leer 3 archivos en un mensaje, no en 3).
- Edit (cambio parcial) > Write (reescritura completa) salvo que el cambio sea mayoritario.
- Si ya editaste un archivo, no copies su contenido completo en la respuesta. El usuario ve el diff.
- Para buscar algo específico, usá Grep/Read directo. No invoques Agent salvo búsquedas amplias o tareas complejas.

## 11. Trabajo sensible

No tocar sin pedido explícito: schema de DB, migraciones aplicadas, RLS policies, snapshots comerciales, lógica de precios o de dinero, transiciones de estado de revisión.

Si una corrección requiere tocar algo de esta lista, frená y avisá antes.

### 11.1 Skills de base de datos y flujo de migraciones

La skill `supabase-postgres-best-practices` puede asesorar sobre queries, índices, RLS y diseño de datos, pero NO autoriza cambios de schema, estados o precios fuera del flujo de migraciones. Todo cambio estructural en la DB sigue pasando por una migración aditiva versionada (§11 + `scripts/db/apply_migration.py`): la skill aconseja; nunca saltea el proceso de migración. Una recomendación de la skill no es, por sí sola, autorización para tocar nada de la lista de Trabajo sensible de §11.

**Paridad local ↔ remoto = ESQUEMA + TRACKING (regla dura).** Toda migración se aplica a **local Y remoto en el MISMO cierre** (no se deja el remoto atrás "para el deploy"): ni el esquema ni el **registro de migraciones** (`supabase_migrations.schema_migrations`) deben divergir. No alcanza con que el objeto exista en el remoto: la fila de tracking de esa versión también debe estar, o las herramientas oficiales de Supabase (CLI / `db push` / `db diff`) creerán que la migración falta y la re-intentarán → errores "ya existe".

**Sincronización automática al remoto (SIN gate de confirmación).** Como es entorno de desarrollo (un solo dev, sin app en vivo ni datos de producción), cada migración aplicada en local se aplica **también al remoto en el MISMO cierre, automáticamente y sin pedir confirmación previa**. NO se difiere el remoto "para el deploy" ni "para una sesión hosted aparte" (eso fue lo que dejó 056/057 sólo en local); la única excepción es que el usuario pida explícitamente posponerlo. Igual rige una **verificación de conexión NO bloqueante** (para no apuntar a ciegas, no para frenar): antes de ejecutar, extraer el `host` de la `DATABASE_URL` del perfil hosted (`.env.hosted.local`), comprobar que es el REMOTO (host `*.supabase.co`/pooler, **NO** `127.0.0.1`) y reportarlo enmascarado — sin esperar confirmación. Si algo falla al aplicar, se corrige en el momento (es el mismo proyecto). La prueba **funcional** que sí necesita el hosted (p. ej. realtime con 2 sesiones) es aparte y no bloquea la aplicación del esquema.

Aplicar al remoto **de una forma que TAMBIÉN escriba el tracking**:
- `scripts/db/apply_migration.py` corre el SQL pero **NO** escribe `schema_migrations`. Si se usa, hay que **registrar la fila de tracking en el mismo cierre** (INSERT en `supabase_migrations.schema_migrations` respetando el formato de las filas existentes: `version` con el **prefijo numérico `0NN`** del archivo — no el timestamp del CLI — y `name` = sufijo del archivo sin `0NN_` ni `.sql`; `statements` puede ir NULL; `on conflict (version) do nothing`).
- `mcp__supabase__apply_migration` (cuando el MCP no esté en read-only) escribe el tracking solo.
- Setear `DATABASE_URL` en el entorno tiene prioridad sobre `.env.local` (el script usa `setdefault`), así se apunta al hosted **sin** swapear `.env.local`.

Al terminar, **dejar el entorno en LOCAL** (`npm run env:local`) para que dev/E2E sigan contra local. Verificar la paridad por **ambas** vías: presencia del objeto (p. ej. `list_tables`) **y** la fila de tracking (`list_migrations` / `schema_migrations`).

> Nota (2026-06-17): las migs **044–050 se habían aplicado al remoto vía el script Python sin tracking** (el registro figuraba hasta 043 aunque el esquema ya tenía 044–050). Se **reconcilió** el tracking insertando esas 7 filas con el formato `0NN`/nombre-de-archivo (sin re-ejecutar SQL); remoto ahora 001→050, esquema = tracking = local.
>
> Nota (2026-06-28): **056/057 quedaron una tanda sólo en local** por diferir el remoto "para la sesión hosted" (gate de confirmación + prueba de realtime). Se aplicaron al remoto (esquema + publicación + tracking `0NN`) y se **reescribió la regla de arriba a sincronización automática sin gate**: no volver a diferir el esquema al remoto. Remoto y local ahora **001→057**, esquema = tracking = paridad.

## 12. Causa raíz vs parche pragmático

En esta fase del proyecto (construcción de features iniciales, módulos sin terminar), los parches pragmáticos son válidos cuando la causa raíz toca módulos que todavía no están construidos. No abras refactors profundos sin pedido explícito.

Cuando el proyecto entre en beta y los módulos principales estén funcionando, cambia el criterio: ahí sí causa raíz.

## 13. Limitación conocida de PostgREST

PostgREST en Supabase tiene un cap server-side de 1000 filas por query que ignora `.range()` con límites mayores. Para queries de listado que pueden exceder 1000 filas, usar el helper `fetchAllRows` de `lib/supabaseHelpers.ts` (paginación real con múltiples queries de 1000). Excepciones: `.single()`, `.maybeSingle()` o filtros que acoten naturalmente a <1000 filas.

## 14. Atribución en commits

Los mensajes de commit deben describir solo el cambio técnico, sin atribución a Claude, Anthropic o cualquier herramienta de IA.

Prohibido en mensajes de commit:
- Líneas tipo `Co-Authored-By: Claude <noreply@anthropic.com>`.
- Frases tipo `Generated with Claude Code` o similares.
- Referencias a que el cambio fue pedido por el usuario o sugerido por una herramienta.
- Cualquier marca, firma o atribución a IA.

Formato esperado:
```
fix(area): título corto del cambio

Descripción opcional del cambio si aplica.
```

Sin firmas, sin footer de atribución, sin nada más. La aplicación es propiedad del usuario y los commits reflejan solo su autoría.

## 15. Cierre de tarea: resumen breve, no reporte

Al terminar cualquier tarea, no escribir un reporte técnico extenso. Cerrar con un resumen de un párrafo breve, en tono natural, que el usuario pueda copiar a otro chat sin filtrar.

Formato: [qué se hizo en términos de producto], [archivos o áreas clave], [estado de validación], [pendientes si los hay]. Máximo 15 líneas.

La investigación y el detalle técnico van en commits y docs, no en el chat con el usuario.

## 16. E2E corre contra build precompilado

La suite E2E (`npm run test:e2e`) DEBE correrse contra `npm run build && npm run start`, no contra `npm run dev`. El dev mode introduce flakiness por JIT compilation e hidratación (race conditions en clicks de UI). La config de Playwright (`playwright.config.ts`) ya levanta el server de producción automáticamente vía `webServer`.

Para correr contra dev (debugging local explícito), usar `npm run test:e2e:dev` (config `playwright.dev.config.ts`) y aceptar que puede haber falsos rojos.

ANTES de correr cualquier test o build:
- Verificar que el dev server NO esté activo (mata el build / corrompe `.next`).
- Si está activo, detenerlo (Ctrl+C). El pre-hook `scripts/check-no-dev-server.cjs` (enganchado a `prebuild` y `pretest:e2e`) aborta con mensaje claro si el puerto 3000 está ocupado.

CRÍTICO: nunca correr `npm run build` con dev server activo. Corrompe `.next` y rompe tanto build como E2E.

## 17. E2E no deja datos residuales (auto-limpieza obligatoria)

Todo test E2E limpia los datos que creó al finalizar (teardown). La suite no debe dejar datos residuales en la base: después de correrla, la base queda tan limpia como antes.

- Cada test/fixture que inserta datos debe borrarlos en su `cleanup`/`finally`, de forma no destructiva para datos reales.
- Los datos de test se marcan SIEMPRE con un marcador reconocible (convención `[E2E …]` en `catalog_items.designation` y `budget_items.free_description`; `E2E extra…` en recetas; `E2E-PROV-…` en opciones de proveedor). Un dato sin marcador no es identificable como test: nunca borrar por heurística.
- Red de seguridad: `globalTeardown` (`tests/e2e/global-teardown.ts`) corre al cerrar la suite y barre TODO lo marcado, aunque un test haya crasheado antes de su cleanup. La lógica vive en `scripts/clean-e2e-data.mjs` (fuente única; idempotente; sólo borra lo marcado).
- Mantenimiento manual: `npm run clean:e2e` (barrido real) y `npm run clean:e2e:dry` (inventario sin borrar).
- Regla dura: borrar EXCLUSIVAMENTE registros con marcador de test. Ante cualquier duda sobre si un registro es real o de test, NO borrar y reportar.

## 18. Flujo de trabajo: trunk-based directo sobre `main`

Contexto: un solo desarrollador, app NO productiva. **No hay flujo de ramas ni PRs.** Se trabaja directo sobre `main`.

- **Sin ramas.** No abrir ramas de feature (`feat/*`, `fix/*`, etc.) ni proponerlas. Todo cambio se hace sobre `main`. El repo mantiene un único `main`, local = `origin/main`.
- **Cierre de cada tarea (en este orden):**
  1. Ejecutar el cambio sobre `main`.
  2. Commitear (formato y reglas de §14 — sin atribución a IA).
  3. **Push a `origin`** (GitHub es el respaldo; cada tarea cerrada queda pusheada).
  4. **Actualizar `docs/CURRENT_STATE.md`** en el mismo cierre, reflejando el estado vigente, **según las reglas de §19** (se reescribe la sección afectada; nunca se apendea). **Un solo `CURRENT_STATE.md` siempre al día** — nunca dejar una copia desactualizada ni una versión paralela en otra rama.
- **Tests E2E:** correrlos **solo cuando el usuario los pida explícitamente**, no por tanda (sigue rigiendo el criterio de testing de §0; las validaciones livianas `lint`/`tsc` siguen siendo el default razonable al cerrar). 
- **Reversión:** cuando el usuario pida deshacer algo, hacerlo **vía git** (`git revert` para cambios ya pusheados; `git reset` para lo local aún no pusheado), sin aislar en ramas. Preferir `revert` sobre `reset --hard` cuando el commit ya está en `origin`.
- **Excepción:** usar una rama efímera solo si el usuario lo pide explícitamente para una tarea puntual; al terminar, se mergea a `main` y se borra. No es el modo por defecto.

## 19. Actualización de `docs/CURRENT_STATE.md`

`CURRENT_STATE.md` es la **foto del estado presente de la aplicación** (qué existe, cómo funciona, qué está cerrado, qué está a medias, qué reglas rigen, qué migraciones hay aplicadas). **NO es un changelog.** La misma regla está documentada en el §0 del propio archivo.

- **Al cerrar una tanda se REESCRIBE la sección afectada del cuerpo.** Se busca la sección que quedó desactualizada y se reemplaza su texto por cómo funciona ahora.
- **Prohibido apendear al encabezado.** El H1 es una línea corta con la fecha de la foto, y esa fecha se actualiza en cada reescritura. Nada de concatenar actualizaciones ahí ni de agregar bloques "act. YYYY-MM-DD" al cuerpo.
- **Prohibido acumular narrativa de tanda.** Nada de "se cambió X", "antes era Y", tablas de tandas recientes ni listas de sub-tandas. Sólo presente descriptivo.
- **El histórico va al `git log` y a `docs/linea_de_tiempo.md`**, no acá. Un pendiente resuelto **se elimina** de la lista, no se tacha ni se anota como resuelto.
- **Excepción documentada:** cuando una decisión histórica explica un nombre confuso (tabla o columna con el sentido viejo), se deja una nota corta de una o dos líneas.
- **Tamaño acotado:** el documento no debe superar un tamaño razonable de lectura (~1.000 líneas). Si una sección crece más que eso, se **sintetiza** y el detalle fino se deriva al código, a `MASTER_PLAN.md`, a `DESIGN_SYSTEM.md` o al doc específico del tema.
- **Lo que no se pudo verificar se marca como "no verificado"** en vez de arrastrarse por inercia de la versión anterior.

# Lecciones acumuladas — Claude Code en Core Ops ERP

Cada entrada documenta una corrección del usuario que vale recordar para no
repetir el error. Leer al inicio de cada sesión nueva.

---

## 2026-05-19 — No correr `npm run build` mientras `npm run dev` está activo

**Contexto**: durante validación de Fase 2.B.1, ejecuté `npm run build` para
verificar el build de producción. El dev server (`npm run dev`) estaba
corriendo en paralelo en otra terminal. Resultado: el directorio `.next/`
quedó con artefactos de producción que el dev server no esperaba; los chunks
de JavaScript del cliente devolvían 404 (`/_next/static/chunks/app/login/page.js`),
React nunca hidrataba los inputs controlados, y todos los tests E2E que
requerían interacción con el browser fallaron porque los formularios no
absorbían valores del `fill()`.

**Síntoma**: tests E2E fallan en `loginAs` con timeout en `waitForURL` aunque
el snapshot del browser muestra el form correctamente renderizado (pero
vacío y sin error visible).

**Diagnóstico**: revisar la consola del browser durante el test:
`page.on('console', (msg) => ...)` y `page.on('requestfailed', ...)`.
Si aparecen 404 en `/_next/static/chunks/...`, el `.next` está mezclado.

**Regla**: si necesito validar el build de producción, hacer **alguno** de:
1. Avisar al usuario antes para que pause `npm run dev`.
2. Usar otro directorio o `--no-cache` si la build infra lo soporta.
3. Después de un `npm run build` accidental, decirle al usuario que reinicie
   `npm run dev` antes de correr los tests E2E.

**Validaciones que NO afectan `.next`**: `npx tsc --noEmit`, `npm run lint`.
Estas son seguras de correr en cualquier momento **respecto de `.next`** — pero
ver la lección del 2026-06-03: NO correrlas en paralelo al servidor del E2E.

---

## 2026-06-03 — No correr `tsc`/`lint`/procesos pesados en paralelo al server del E2E

**Contexto**: durante la verificación del fix de "avisar actualización" corrí
`npx tsc --noEmit` + `npx next lint` en paralelo mientras el `webServer` de
Playwright (`next build && next start`) estaba levantado y corriendo la suite.
El `next start` único corre con heap acotado y bajo carga; los dos type-checks
(cada uno compila TODO el proyecto) lo dejaron sin CPU/memoria.

**Síntoma**: la primera corrida del test agotó el timeout de 120s (colgada
contra un server starvado) y el server **murió**; las repeticiones siguientes
fallaron con `net::ERR_CONNECTION_REFUSED` en `/login`. **Falsos rojos**: el
código estaba bien — la re-corrida limpia dio verde determinista.

**Regla**: cuando corre `npm run test:e2e` (o cualquier cosa que levante el
server de test), NO correr en paralelo `tsc --noEmit`, `next lint`, otro
`build`, ni procesos pesados. Correrlos ANTES o DESPUÉS de la suite, nunca
durante. Matiz sobre la lección anterior: `tsc`/`lint` no tocan `.next` (son
seguros para el build artifact), pero **compiten por CPU/RAM** con el server del
E2E → falsos rojos por starvation, no por el código.

---

## 2026-06-22 — No sobre-pausar por gate §11 cuando el usuario ya definió el alcance

**Contexto**: al planificar la lista de pedidos fusionada, frené con
`AskUserQuestion` para confirmar el alcance y "el gate antes de cablear montos"
(Actualizar precio / variante). El usuario rechazó la pregunta y aclaró que en
LOCAL el **gate §11 está desactivado**: ejecutar de una todo lo monetario, sin
checkpoints, porque no hay datos vivos ni plata real; las trabas se reinstalan al
ir a vivo.

**Lección**: cuando el usuario entrega una spec detallada y por fases con los
gates ya marcados, no re-preguntar por confirmaciones que la spec ya resuelve.
En LOCAL no aplicar el gate §11 (ver memoria `gate-11-local-disabled`). Reservar
`AskUserQuestion` para forks reales sin default; un alcance ya escrito no es uno.

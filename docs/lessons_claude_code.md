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
Estas son seguras de correr en cualquier momento.

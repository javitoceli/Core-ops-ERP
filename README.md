# Core Ops ERP

Aplicación web modular para gestión de presupuestos de obras eléctricas
industriales. Piloto: IEC.

Stack: Next.js 15 (App Router) · React 19 · TypeScript estricto · Supabase
(Postgres + RLS) · Tailwind nativo.

## Desarrollo

```bash
npm install
npm run dev     # http://localhost:3000
```

Variables de entorno: ver `.env.local.example`. El proyecto usa
`NEXT_PUBLIC_SUPABASE_URL` y `NEXT_PUBLIC_SUPABASE_ANON_KEY` para el cliente
y `SUPABASE_SERVICE_ROLE_KEY` (server-only) para tareas administrativas.

## Build / lint / typecheck

```bash
npm run build
npm run lint
npx tsc --noEmit
```

Los tres tienen que pasar limpios antes de mergear a `main`.

## Testing

### Tests E2E (Playwright)

Los tests viven en `tests/e2e/`.

**Setup inicial:**

1. Crear un usuario de test en Supabase (Authentication → Users) y asegurarse
   de que tenga membership en `organization_members`.
2. Copiar las credenciales a `.env.test.local` (no se committea):

   ```
   TEST_USER_EMAIL=tu-usuario-de-test@dominio.com
   TEST_USER_PASSWORD=...
   TEST_BASE_URL=http://localhost:3000
   # Opcional, solo para tests que necesitan setup/teardown directo en DB:
   SUPABASE_SERVICE_ROLE_KEY=eyJ...
   ```

3. Levantar la app: `npm run dev` (en otra terminal).

**Correr:**

```bash
npm run test:e2e            # headless, default
npm run test:e2e:ui         # UI mode (interactivo, ideal para debug)
npm run e2e:headed          # headed sin UI mode
npx playwright test compuestos.spec.ts   # un solo spec
```

**Reportes:**

```bash
npx playwright show-report
```

Genera `playwright-report/` con traces y screenshots de fallos.

### Suites existentes

- `smoke.spec.ts` — smoke de navegación + perf + login + carga de ítem manual.
- `compuestos.spec.ts` — flujo Fase 2.B (render, tooltip, cambio de
  composición persistente, exclusión de compuestos sin composiciones del
  combobox).

Tests que necesitan `SUPABASE_SERVICE_ROLE_KEY` se skipean automáticamente
con mensaje claro si la variable no está set.

## Migraciones de DB

```bash
npx supabase migration up           # aplicar en local
npx supabase db push                # push a remote (con review previo)
```

Las migraciones están en `supabase/migrations/`. Antes de aplicar a producción
revisar el contenido y confirmar con el dueño del proyecto.

## Documentación interna

- `docs/CURRENT_STATE.md` — estado actual del proyecto, fases, deuda técnica.
- `docs/lessons_claude_code.md` — lecciones acumuladas de pair con IA.
- `docs/decisiones/` — ADRs.
- `CLAUDE.md` — reglas para que Claude Code opere en este repo.

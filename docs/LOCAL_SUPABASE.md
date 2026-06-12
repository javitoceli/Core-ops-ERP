# Supabase local — dev y E2E sin egress

> **Por qué.** El egress del proyecto hosted de dev (>5,5 GB/mes) venía de la
> repetición contra la nube — renders de dev, corridas E2E (~150 tests), polls —
> no del volumen (la tabla más grande pesa ~1 MB). Con la instancia local,
> **ninguna corrida normal de dev o E2E pega a la nube**; el hosted queda para
> deploy/produción y para refrescar el seed.

## Requisito previo (única instalación manual)

**Docker Desktop** (https://docs.docker.com/desktop/setup/install/windows-install/).
`supabase start` corre el stack local en contenedores; sin Docker no arranca.
A 2026-06-11 esta máquina NO tiene Docker/WSL instalado — es el único paso
pendiente para activar el flujo local.

Todo lo demás ya está en el repo: CLI (`supabase` en devDependencies),
`supabase/config.toml`, las migraciones (`supabase/migrations/001…049`) y los
scripts de abajo.

## Puesta en marcha (primera vez)

```bash
# 1. Generar el seed desde el hosted (única lectura completa a la nube).
#    Exporta datos del piloto + usuarios auth (mismos UUID y password hash →
#    las mismas credenciales funcionan en local). Va a supabase/seed.sql
#    (gitignoreado: datos reales + hashes).
npm run db:seed:export

# 2. Levantar el stack local (primera vez descarga imágenes Docker).
npm run db:start

# 3. Aplicar las 49 migraciones + cargar el seed.
npm run db:reset

# 4. Apuntar dev y E2E al local. Guarda automáticamente el perfil hosted
#    vigente en .env.hosted.local antes de pisar nada.
npm run env:local
```

Desde acá, `npm run dev` y `npm run test:e2e` corren 100% contra local.

## Comandos

| Comando | Qué hace |
|---|---|
| `npm run db:start` / `db:stop` | Levanta / detiene el stack local (Docker). |
| `npm run db:reset` | Recrea la DB local: migraciones + `supabase/seed.sql`. |
| `npm run db:seed:export` | Regenera el seed leyendo del hosted (usa `.env.hosted.local` si existe, si no `.env.local`). |
| `npm run env:local` / `env:hosted` | Cambia `NEXT_PUBLIC_SUPABASE_URL` / `ANON_KEY` / `DATABASE_URL` (`.env.local`) y `SUPABASE_SERVICE_ROLE_KEY` (`.env.test.local`) entre instancias. |
| `npm run env:status` | Muestra a qué instancia apunta el repo. |

Studio local: http://127.0.0.1:54323 · API: http://127.0.0.1:54321.

## Reglas operativas

- **Migraciones**: `scripts/db/apply_migration.py` usa `DATABASE_URL` → con
  `env:local` activo migra el LOCAL. Para migrar el hosted: `npm run env:hosted`,
  aplicar, y volver con `npm run env:local`. (Propiedad de seguridad: migrar el
  hosted pasa a ser un acto consciente, no un accidente.)
- **Seed**: regenerarlo cuando convenga refrescar el dataset local con lo que
  haya en el hosted (`db:seed:export` + `db:reset`). El seed carga con
  `session_replication_role=replica` (triggers/FKs desactivados): los datos
  quedan idénticos al origen, sin re-disparar recomputes.
- **E2E**: la suite sigue auto-limpiando sus datos (`CLAUDE.md` §17); contra
  local además podés resetear todo con `db:reset` sin costo.
- **Realtime** está habilitado en `config.toml` (paridad con hosted, mig 036);
  `max_rows = 1000` replica el cap de PostgREST hosted (`CLAUDE.md` §13).
- Después de cambiar de entorno, **reiniciar `npm run dev`** (lee env al arrancar).
- **Rotación de keys del hosted**: `.env.hosted.local` guarda una copia del
  service role key y del `DATABASE_URL`. Si se rotan credenciales del proyecto
  hosted, regenerar (o borrar) también ese archivo — no alcanza con actualizar
  `.env.local`/`.env.test.local`.

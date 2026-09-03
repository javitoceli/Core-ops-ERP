# Deploy de demostración — Vercel + Supabase hosted

Procedimiento para dejar la app accesible desde cualquier navegador, con fines de
**demostración**. No es producción: no hay endurecimiento de seguridad ni
optimización. Se publica lo que hay en `main`.

Todo lo que dice "listo" en la sección 1 ya fue hecho desde el repositorio. Lo que
te toca a vos es la sección 2 (panel de Vercel) y la 3 (verificación).

---

## 1. Qué ya está preparado (no hay que hacer nada acá)

- **Base de datos hosted** (proyecto Supabase `abyu…`, región East US): esquema
  001→081 y **datos espejo del local** (catálogo completo, organización, usuarios,
  proyecto demo con Compras B armado, índices, dólar). Los 15 archivos de Storage
  (facturas y adjuntos de consulta) también están copiados. Los buckets privados
  `consulta-adjuntos` y `ordenes-facturas` existen con sus políticas, y la
  publicación de Realtime está al día.
- **Usuarios de acceso en hosted**: los dos usuarios admin de la organización
  "IEC ERP DEV". La contraseña es **la misma que usás en local**
  (`TEST_USER_PASSWORD` de `.env.test.local`). Verificado con un login real.
- **Código**: el build de producción compila limpio. El selector "Ver como…" del
  sidebar se habilita con la variable `NEXT_PUBLIC_NAV_PREVIEW=1`; sin ella, no
  aparece. Los adjuntos aceptan hasta 4 MB (techo que Vercel puede cumplir).

---

## 2. Lo que hacés vos en el panel de Vercel

Vas a necesitar: una cuenta en Vercel (el plan gratuito "Hobby" alcanza) y acceso
a tu cuenta de GitHub donde vive el repositorio `javitoceli/Core-ops-ERP`.

### 2.1 Crear la cuenta y conectar GitHub

1. Entrá a <https://vercel.com/signup> y elegí **Continue with GitHub**. Autorizá
   a Vercel a ver tus repositorios cuando GitHub lo pida.
2. Al terminar el registro, elegí el plan **Hobby** (gratis).

### 2.2 Importar el repositorio (pero NO desplegar todavía)

1. En el panel de Vercel, botón **Add New…** (arriba a la derecha) → **Project**.
2. En la lista **Import Git Repository** buscá `Core-ops-ERP`. Si no aparece,
   hacé clic en **Adjust GitHub App Permissions** y dale acceso a ese repositorio.
3. Clic en **Import** al lado del repositorio.
4. Se abre la pantalla **Configure Project**. Dejá todo como viene:
   - *Framework Preset*: debe decir **Next.js** (lo detecta solo).
   - *Root Directory*: `./` (sin cambiar).
   - *Build and Output Settings*: sin cambiar.
5. **No hagas clic en Deploy todavía.** Primero hay que cargar las variables
   (paso 2.3). Si desplegás sin ellas, el build falla con un error del estilo
   *"Your project's URL and Key are required"*. No es grave —se arregla cargando
   las variables y volviendo a desplegar— pero es evitable.

### 2.3 Cargar las variables de entorno

En esa misma pantalla **Configure Project**, abrí la sección **Environment
Variables** (está plegada; hacé clic para expandirla). Vas a cargar **tres**
variables, una por una: escribís el nombre en el campo *Key*, el valor en *Value*
y apretás **Add**.

| Key (nombre exacto, respetar mayúsculas) | Value (de dónde lo sacás) |
|---|---|
| `NEXT_PUBLIC_SUPABASE_URL` | El valor de esa misma línea en tu archivo `.env.hosted.local` (empieza con `https://` y termina en `.supabase.co`). También está en Supabase → tu proyecto → **Settings → API → Project URL**. |
| `NEXT_PUBLIC_SUPABASE_ANON_KEY` | El valor de esa misma línea en `.env.hosted.local` (una cadena larga que empieza con `eyJ`). También en Supabase → **Settings → API → Project API keys → `anon` `public`**. |
| `NEXT_PUBLIC_NAV_PREVIEW` | Escribí exactamente `1`. Habilita el selector "Ver como…" en la demo. |

Cuidados:

- **Sin comillas, sin espacios** antes o después del valor. Copiá y pegá el
  valor tal cual está en el archivo, nada más.
- **NO cargues** `DATABASE_URL` ni `SUPABASE_SERVICE_ROLE_KEY`. La app publicada
  no los usa y son secretos que no deben salir de tu máquina.
- Vercel ofrece marcar a qué entornos aplica cada variable (Production, Preview,
  Development). Dejá los tres tildados, que es el default.

Cuando las tres estén listadas, recién ahí hacé clic en **Deploy**.

### 2.4 Esperar el primer deploy

1. Vercel muestra el build en vivo. Tarda entre 2 y 4 minutos.
2. Cuando termina, aparece **Congratulations!** con una vista previa y un botón
   **Continue to Dashboard**.
3. En el panel del proyecto, arriba, está la dirección pública. Tiene la forma
   `https://core-ops-erp.vercel.app` (Vercel puede agregarle un sufijo si el
   nombre ya estaba tomado; la dirección exacta es la que ves en **Domains**).

Si el build falla, abrí el deployment (clic sobre él) y mirá el **Build Logs**. El
error casi siempre es una variable mal cargada: andá a **Settings → Environment
Variables**, corregila y luego **Deployments → (el último) → ⋯ → Redeploy**.

### 2.5 Cambiar variables más adelante

Cualquier cambio de variables se hace en **Settings → Environment Variables** del
proyecto y **sólo toma efecto en el próximo deploy**: después de cambiar algo, ir a
**Deployments → (el último) → ⋯ → Redeploy**.

- Para **apagar el selector "Ver como…"**: borrar `NEXT_PUBLIC_NAV_PREVIEW` (o
  ponerle cualquier valor distinto de `1`) y redeployar.

### 2.6 Deploys siguientes

Cada `git push` a `main` dispara un deploy nuevo automáticamente. No hay que
hacer nada en Vercel.

### 2.7 Sobre restringir quién puede entrar

En el plan gratuito, la dirección pública del proyecto **es pública**: la
protección de Vercel ("Vercel Authentication") sólo cubre las vistas previas, no
el dominio de producción, y la protección por contraseña es paga. La barrera real
es el **login de la propia app**: quien no tenga usuario y contraseña de Supabase
ve la pantalla de ingreso y no pasa de ahí. Para la demo eso alcanza; no
compartas la contraseña por canales públicos.

---

## 3. Cómo verificar que quedó bien

Hacelo desde un navegador **fuera de tu máquina** (el celular con datos móviles
sirve) para confirmar que no depende de nada local.

1. **Abrir la dirección pública.** Debe mostrar la portada "IEC Obras & Servicios"
   con el botón *Ingresar al sistema*.
2. **Ingresar.** Clic en *Ingresar al sistema* → pantalla de login → usuario
   `iec.cao2026@gmail.com` (o el otro admin) y la contraseña de local. Debe
   redirigir al **Panel General**.
3. **Ver datos.** Entrar a **Catálogo**: tiene que listar ítems (son 1.342). Si
   está vacío o da error, las variables `NEXT_PUBLIC_SUPABASE_*` apuntan mal.
4. **Compras B.** Entrar a **Compras B**: debe aparecer el caso
   *[DEMO Compras B] Nave Industrial · Planta Córdoba* con sus órdenes y
   pedidos. En un pedido con facturas, abrir una: tiene que verse el archivo
   (prueba que Storage quedó bien).
5. **Selector "Ver como…".** En la parte superior del sidebar debe estar el
   selector de vista. Si no aparece, falta `NEXT_PUBLIC_NAV_PREVIEW=1` o no se
   redeployó después de cargarla.
6. **Dólar.** En Compras A o Compras B, la tarjeta del dólar oficial debe mostrar
   un valor y una fecha reciente (prueba que el servidor de Vercel llega a
   dolarapi.com).

Si los seis pasos pasan, la demo está arriba.

---

## 4. Notas para quien mantenga esto

- **El autor del commit tiene que estar vinculado a la cuenta de GitHub conectada a
  Vercel.** En el plan Hobby, Vercel sólo despliega los pushes cuyo *git author*
  (nombre/email del commit) corresponde a la cuenta conectada; si el email no está
  verificado en esa cuenta, el deploy queda en **"Deployment was blocked"** y
  producción sigue en el commit anterior (el panel puede mostrar "Ready" del deploy
  viejo). Por eso el repo fija `user.email` en
  `25699207+javitoceli@users.noreply.github.com` (dirección noreply de GitHub, que
  siempre se vincula). Para diagnosticar sin entrar a Vercel:
  `GET /repos/javitoceli/Core-ops-ERP/deployments/{id}/statuses` en la API de GitHub
  muestra el estado que Vercel publicó por commit. Un deploy del dashboard (Import /
  Redeploy) no pasa por esa verificación.

- Los datos de hosted son **una foto** del local (última: 2026-09-03). No se
  sincronizan solos: si en local se cargan datos nuevos que la demo necesita, se
  repite el espejo con `python scripts/db/mirror_local_to_hosted.py` (con el
  entorno en LOCAL: lee `.env.local` + `.env.test.local` como origen y
  `.env.hosted.local` como destino). Hace el dump del local en memoria, truncate +
  carga en hosted con `session_replication_role = replica` en una sola
  transacción (`auth.users` incluido), verifica los conteos tabla por tabla y
  copia los archivos de Storage por API con la service role key verificando
  cantidad y tamaño por objeto. `--dry-run` sólo compara conteos; `--skip-storage`
  omite los archivos. Lo que haya en hosted se descarta. Las migraciones nuevas,
  en cambio, siguen la regla habitual: local y remoto en el mismo cierre, y el
  script exige paridad de esquema antes de escribir.
- Límite de adjuntos: Vercel corta el body de cualquier request en **4,5 MB**
  (todos los planes) y Next limita las Server Actions a 1 MB por defecto. Por eso
  `next.config.ts` fija `serverActions.bodySizeLimit = '4mb'` y los máximos
  declarados (`CONSULTA_MAX_BYTES`, `ORDER_INVOICE_MAX_BYTES`) son 4 MB. Los
  buckets de Storage siguen admitiendo 8 MB: no es necesario bajarlos porque la
  app valida antes.
- El host directo de Postgres de hosted (`db.<ref>.supabase.co`) resuelve sólo
  por IPv6. La app no lo usa (habla REST por HTTPS), pero los scripts que
  conectan a Postgres tienen que correr desde una máquina con IPv6 (la de
  desarrollo lo tiene; un contenedor Docker sin IPv6, no).

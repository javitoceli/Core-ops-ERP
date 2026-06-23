# Carga de ítems del catálogo desde Excel (F6)

Procedimiento REAL con el que se cargó el catálogo de IEC (categorías, familias,
ítems y precios de proveedor) desde la planilla Excel del cliente. Documentado
para poder **repetir la carga tal cual** en la limpieza de pre-producción, sin
adivinar. Fuente de verdad = los scripts en `scripts/import/`; este doc explica
cómo se usan y en qué orden.

> Estado: los scripts viven en el repo y son **idempotentes** y **dry-run por
> defecto**. Lo único que NO está versionado dentro del flujo es la lógica de
> normalización "a mano" de cada categoría (mappers de designación por familia):
> esa lógica YA vive en cada `run_import.py` y no hay que reconstruirla.

## 1. Fuente

- **Planilla:** `scripts/import/canalizacion/source/TC.P3.F6 - DATOS GENERALES - Rev.01.xlsm`
  (un único archivo `.xlsm`; las demás categorías leen de ahí, no se duplica).
- Cada **categoría** es una hoja del libro (ej. `C-ALUMINIO`, `C-COBRE`,
  `H-PROTECCIONES`, `G-GABINETES`, `F-ARTEFACTOS`, `I-PAT`, …).
- Layout por fila (común a todas las hojas): col **Orden** (numérica) · col
  **Designación** (texto) · col **Unidad** · y **tres bloques de proveedor** en
  las columnas que empiezan en índice 4, 11 y 18 (proveedor · desc% · marca ·
  precio · moneda · _(col)_ · fecha). Moneda `U$D`/`USD` → USD con
  `usd_rate` default **1425**; fecha vacía → **2026-01-01**.

## 2. Requisitos

- **Python 3** con: `openpyxl`, `psycopg2-binary`, `python-dotenv`.
  ```bash
  python -m pip install openpyxl psycopg2-binary python-dotenv
  ```
- **`DATABASE_URL`** apuntando a la base destino, leído de `.env.local`
  (los scripts hacen `load_dotenv('.env.local')`). Para cargar en LOCAL,
  dejar el entorno en local (`npm run env:local`) y verificar que
  `DATABASE_URL` sea `…@127.0.0.1:54322/postgres`.
  > Para cargar contra el REMOTO rige el **gate de confirmación de conexión**
  > de `CLAUDE.md §11.1` (host `*.supabase.co`/pooler, nunca a ciegas).
- La base debe tener **exactamente una** fila en `organizations` (los scripts
  abortan si hay 0 o >1: toman ese `organization_id` como dueño de todo).

## 3. Scripts y orden de ejecución

Todos comparten el mismo patrón: **dry-run** (lee, valida contra conteos
esperados, reporta, NO toca la DB) y, sólo si el dry-run da OK, **`--execute`**
(inserta dentro de **una transacción atómica**; si algo falla, `ROLLBACK`).

Orden con el que se cargó (idempotente: re-correr no duplica):

1. **Canalización** (piloto) — `scripts/import/canalizacion/`
   - Se generó SQL y se aplicó: `generate_sql.py` → `canalizacion_import.sql`
     (también hay `run_import.py`). Ver `PREVIEW_canalizacion.md`.
2. **Cables** (AL + CU) — `python scripts/import/cables/run_import.py [--execute]`
3. **Cajas** — `python scripts/import/cajas/run_import.py [--execute]`
4. **Módulos** — `python scripts/import/modulos/run_import.py [--execute]`
   (datos auxiliares en `modulos/data.py`). Ver §5: tuvo limpieza posterior.
5. **Restantes en una sola transacción** — Artefactos · Gabinetes ·
   Protecciones · PAT:
   ```bash
   python scripts/import/run_all_remaining.py            # dry-run
   python scripts/import/run_all_remaining.py --execute  # ejecuta (atómico global)
   python scripts/import/run_all_remaining.py --only=pat # filtra a una categoría
   ```

Cada `run_import.py` acepta:
```bash
python <script>.py            # dry-run: reporte de plan + validación de conteos
python <script>.py --execute  # ejecuta el import (transacción única)
```

## 4. Qué inserta (modelo)

Por categoría, de forma idempotente (busca antes de insertar; lookup
case/whitespace-insensitive donde aplica):

- `catalog_categories` (ON CONFLICT por `(org, name)`).
- `catalog_subcategories` (una interna con el mismo nombre).
- `catalog_units` (reusa `m`/`uni` si ya existen).
- `catalog_families` (normales por nombre + una `kind='varios'` por categoría;
  mig 031: las familias **no** tienen `code`).
- `catalog_subcategory_families` (link).
- `suppliers` (reusa por nombre normalizado; hay tablas de normalización de
  proveedor/marca por script, y se descartan placeholders tipo "Proveedor 1").
- `catalog_items` (idempotente por `(family_id, unit_id, lower(trim(designation)))`;
  `status='activo'` si tiene precio, `sin_precio` si no; `cost_type='material'`).
- `supplier_prices` (siempre INSERT — no hay unique; `source='oficial'`,
  `discount_pct` normalizado a %, `price_date` o default, `usd_rate` si USD).

Las **designaciones** se normalizan por familia con mappers dedicados (em-dash
` — ` como separador, `×` entre dígitos, arreglo de typos del Excel, etc.):
esa lógica vive en cada `run_import.py` / `run_all_remaining.py`.

## 5. Reproducir una carga limpia (pre-producción)

1. Partir de una base **vacía de catálogo** con **una sola** organización
   (en local: `npm run db:reset` deja el esquema + admin; luego cargar).
2. `npm run env:local` y confirmar `DATABASE_URL` local.
3. Instalar dependencias Python (§2).
4. Correr cada categoría primero en **dry-run**, revisar que los conteos
   detectados == esperados (los scripts marcan ✅/❌ por familia) y que no haya
   "Filas sin mapeo" ni "Unidad desconocida"; recién entonces `--execute`.
5. Seguir el **orden** de §3.
6. **Verificación** (cada script corre un bloque post-commit; además, manual):
   ```sql
   select cc.name, count(distinct cf.id) familias, count(distinct ci.id) items
   from catalog_categories cc
   left join catalog_families cf on cf.category_id = cc.id
   left join catalog_items ci on ci.category_id = cc.id
   group by cc.name order by cc.name;
   select count(*) from supplier_prices;
   ```

### Limpiezas posteriores conocidas (sólo Módulos)

La categoría **Módulos** necesitó arreglos post-import (compuestos/recetas):
ver `scripts/cleanup/` — `cleanup_modulos.py`, `fix_modulos_recipe_names.py`,
`fix_modulos_dirty_flag.py`, `fix_varios_modulos.py`,
`modulos_post_import_verify.py` (+ los reportes `*_report.txt`). Si se rehace la
carga de Módulos, revisar esos scripts y sus reportes antes de darla por buena.

## 6. Notas

- Si una familia da **❌ esperado≠detectado** o aparecen **filas sin mapeo**, el
  `--execute` aborta (en `run_all_remaining.py`) o conviene frenar: suele ser un
  cambio de filas en el Excel (los rangos de fila están hardcodeados por familia).
  Hay que ajustar los `row_range`/mappers de esa familia y volver a dry-run.
- `usd_rate` default (1425) y fecha default (2026-01-01) son del momento de la
  carga inicial; revisarlos si se recarga más adelante.

# Scale Testing — Oficina Técnica

Guía de referencia para las pruebas de escala del módulo de Oficina Técnica (OT).
Objetivo: medir tiempos reales de carga y detectar cuellos de botella antes de optimizar.

---

## Scripts disponibles

| Script | Ítems | Fórmula | Cuándo usar |
|---|---|---|---|
| `scale_test_seed_5k_supabase_editor.sql` | **5 000** | 50 tipologías × 100 | Empezar siempre aquí |
| `scale_test_seed_10k_supabase_editor.sql` | **10 000** | 50 tipologías × 200 | Solo si 5K pasó OK |
| `scale_test_seed_40k_supabase_editor.sql` | **40 000** | 50 tipologías × 800 | Stress extremo — ver advertencias |

Todos los scripts viven en `supabase/scripts/`.

---

## Orden de ejecución recomendado

```
5K → 10K → 40K
```

**Reglas para pasar al siguiente nivel:**

- **5K → 10K**: la revisión 5K cargó en < 30 s, sin errores de consola JS.
- **10K → 40K**: la revisión 10K cargó en < 60 s, sin errores de consola JS.

Si algún nivel falla (timeout, errores JS, browser sin respuesta), **frenar y optimizar** antes de continuar.

---

## Cómo ejecutar un script

### Desde Supabase SQL Editor

1. Abrí **Supabase Dashboard → SQL Editor → New query**.
2. Pegá el contenido completo del script.
3. **Una sola organización** → Run directo.  
   **Más de una** → editá la variable `target_org_id` cerca de la línea 50:
   ```sql
   target_org_id uuid := 'tu-org-uuid-aqui';
   ```
   Podés consultar los UUIDs con:
   ```sql
   SELECT id, name FROM organizations;
   ```
4. Clic en **Run** y esperá el resultado.

### Qué debería ver

La consola muestra progreso paso a paso (panel "Messages" o inline):
```
[1/6] Organización auto-detectada: <uuid>
[2/6] Categorías activas existentes: 5
      Creando 3 categoría(s) de prueba [SCALE-TEST]...
[3/6] Proyecto y revisión creados. project_id=<uuid>
[4/6] Estructura OK: 10 niveles, 50 tipologías, 8 secciones.
[5/6] Ítems insertados: 5000 (verificado ✓)
[6/6] Seed completado exitosamente.
```

La grilla de resultados muestra una fila resumen:

| Proyecto | project_id | revision_id | Niveles | Tipologías | Secciones | Ítems | Categ. sintéticas |
|---|---|---|---|---|---|---|---|
| [SCALE-TEST-5K] Obra... | uuid | uuid | 10 | 50 | 8 | **5000** | 0–8 |

---

## Verificar que se crearon exactamente N ítems

El script ya tiene una aserción interna que hace rollback automático si el conteo no coincide. Para verificar manualmente después:

```sql
SELECT p.name, COUNT(bi.*) AS total_items
FROM projects p
JOIN budget_revisions br ON br.project_id = p.id
JOIN budget_levels bl ON bl.revision_id = br.id
JOIN budget_typologies bt ON bt.level_id = bl.id
LEFT JOIN budget_items bi ON bi.typology_id = bt.id
WHERE p.name LIKE '[SCALE-TEST%'
GROUP BY p.name
ORDER BY p.created_at DESC;
```

Resultado esperado para 5K: `total_items = 5000`.

---

## Correr Playwright después del seed

Los tests de escala de Playwright están en `tests/e2e/scale_ot.spec.ts`.

```bash
# Terminal A: app corriendo
npm run build && npm run start   # build para medir sin overhead de dev

# Terminal B: exportar credenciales y correr
export PLAYWRIGHT_TEST_EMAIL=tu@email.com
export PLAYWRIGHT_TEST_PASSWORD=tupassword

npm run e2e -- tests/e2e/scale_ot.spec.ts            # silencioso
npm run e2e:headed -- tests/e2e/scale_ot.spec.ts     # con browser visible
```

**Ver resultados:**
- Screenshots: `test-results/scale-5k-workspace.png`
- Reporte HTML: `npx playwright show-report`
- Métricas en consola: bloque `══ RESUMEN DE MÉTRICAS ══`

---

## Métricas que medir

| Métrica | Cómo medirla | Umbral aceptable |
|---|---|---|
| **Tiempo primer ítem visible** | Playwright: `tFirstItem` | < 30 s en 5K, < 60 s en 10K |
| **Tiempo hasta `networkidle`** | DevTools → Network | — (referencia) |
| **Errores de consola JS** | Playwright captura automático | 0 errores relevantes |
| **Memoria del proceso browser** | DevTools → Performance | Sin crecimiento sostenido |
| **Tiempo de query en Supabase** | Dashboard → Logs → API | < 3 s para revision page |

---

## Señales de peligro — cuándo frenar

Frenar inmediatamente si ocurre cualquiera de estas señales:

- ❌ El browser se queda sin respuesta por más de 30 s al abrir la revisión.
- ❌ Errores de consola JS `RangeError: Maximum call stack` o `out of memory`.
- ❌ La query de carga de revisión tarda más de 10 s en Supabase Logs.
- ❌ El test de Playwright falla con timeout antes de ver el primer ítem.
- ❌ `tFirstItem > 60 000 ms` — el workspace no es usable con esa cantidad de datos.

En esos casos: **no pasar al siguiente nivel**. Revisar primero:
1. ¿El query de la página de revisión está parallelizado? (ver `Promise.all` en `page.tsx`)
2. ¿Hay índices en `budget_items(typology_id)` y `budget_typologies(level_id)`?
3. ¿La serialización JSON del Server Component es el cuello de botella?

---

## Limpieza de datos

Ejecutar en SQL Editor (en una consulta separada, después de confirmar con el SELECT):

```sql
-- Ver qué se va a borrar
SELECT 'proyecto'  AS tipo, id::text, name FROM projects          WHERE name LIKE '[SCALE-TEST%'
UNION ALL
SELECT 'categoria',         id::text, name FROM catalog_categories WHERE name LIKE '[SCALE-TEST%';

-- Borrar todo (cascade elimina revisiones, niveles, tipologías, secciones e ítems)
BEGIN;
DELETE FROM projects           WHERE name LIKE '[SCALE-TEST%';
DELETE FROM catalog_categories WHERE name LIKE '[SCALE-TEST%';
COMMIT;
```

El `DELETE FROM projects` en cascada elimina automáticamente:
- `budget_revisions`
- `budget_levels`
- `budget_typologies`
- `budget_revision_compute_sections`
- `budget_items`

El `DELETE FROM catalog_categories` elimina solo las categorías sintéticas.
Las categorías reales de la organización **no se tocan**.

---

## Advertencia sobre 40K

El script `scale_test_seed_40k_supabase_editor.sql` crea **40 000 ítems** en una sola revisión.
Esto equivale a aproximadamente **80× el máximo esperado en una obra real** (500 ítems).

- Su propósito es encontrar el punto de quiebre del sistema.
- Es esperable que el browser tarde mucho o no pueda renderizar la revisión completa.
- No es una regresión si 40K es lento — es información útil para decidir si se necesita paginación virtual, lazy loading por nivel/tipología, o carga por demanda.
- **No ejecutar en un ambiente de producción compartido.**

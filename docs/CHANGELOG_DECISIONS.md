# CHANGELOG_DECISIONS — IEC Obras & Servicios

Archivo vivo para registrar modificaciones de criterio, alcance o reglas de negocio.

**Regla:** Cuando una decisión futura contradiga una decisión anterior, no se borra la anterior sin dejar rastro. Se registra el cambio aquí con fecha, motivo y referencia al ADR o regla afectada.

---

## Formato de entrada

```
## [FECHA] — [TÍTULO DEL CAMBIO]

**Decisión anterior:** descripción breve de lo que existía.
**Decisión nueva:** descripción breve del cambio.
**Motivo:** por qué se cambió.
**Afecta a:** ADR-XXX / DOMAIN_MODEL / MVP_01_SCOPE / etc.
**Autor:** nombre o rol de quien tomó la decisión.
```

---

## Historial

## 2026-04-26 — Hardening del schema inicial: RLS por rol y bloqueo de revisiones

**Contexto:** Antes de avanzar a UI se endureció `001_initial_schema.sql`.

**Cambios:**

1. **RLS por rol en tablas de configuración.** Las tablas `catalog_categories`, `catalog_subcategories`, `catalog_families`, `catalog_subcategory_families`, `catalog_units`, `load_templates` y `load_template_subcategories` ahora tienen lectura para cualquier miembro de la organización pero escritura solo para rol `admin`. El resto de tablas mantiene la política MVP por membresía hasta que se defina la matriz fina por área.

2. **Bloqueo en DB de revisiones cerradas.** Se agregó la función `is_revision_locked(uuid)` y el trigger `enforce_revision_lock()` aplicado como BEFORE UPDATE OR DELETE en `budget_levels`, `budget_typologies`, `budget_items` y `price_snapshots`. Estados cerrados: `aprobado`, `emitido`, `aceptado`, `rechazado`, `recotizado`, `anulado`. INSERT queda permitido (necesario para poblar `price_snapshots` durante el cierre). Existe un escape hatch vía GUC `app.bypass_revision_lock = 'on'` para operaciones administrativas en una transacción autorizada.

3. **Excepciones documentadas:** `financial_rules` y `minor_material_rules` no reciben el bloqueo porque son org-scope (no tienen `revision_id`). Sus valores se congelan por revisión en `budget_revisions.global_minor_pct/benefit_*_pct` y en `price_snapshots.minor_material_pct/financial_rule_snapshot`. Las reglas org-level pueden seguir evolucionando sin afectar revisiones cerradas.

**Aclaración modelo Project / Revisions:** Aceptamos formalmente el modelo `projects` (contenedor de obra/cotización) → `budget_revisions` (cada versión). No es un error de la decisión anterior; la entrada del 2026-04-26 sobre Presupuesto/Revisión sigue vigente y es la decisión definitiva por ahora.

**Afecta a:** supabase/migrations/001_initial_schema.sql, supabase/README.md.

---

## 2026-04-26 — Simplificación schema: Presupuesto colapsado dentro de Revisión

**Decisión anterior:** `DOMAIN_MODEL.md` describía la jerarquía como Proyecto → Presupuesto → Revisión, donde `Presupuesto` era un contenedor de revisiones de un proyecto.

**Decisión nueva:** La migración `001_initial_schema.sql` colapsa esa dupla en una sola tabla `budget_revisions` que apunta directamente a `projects`, con `revision_number` único por proyecto. La entidad `Presupuesto` no se materializa como tabla.

**Motivo:** En el flujo real, cada proyecto tiene un único presupuesto que evoluciona por revisiones. No se identificó un caso donde dos presupuestos paralelos del mismo proyecto justifiquen una tabla intermedia. Si en el futuro aparece esa necesidad (ej. cotizaciones alternativas A/B sobre el mismo proyecto), se introduce un `budgets` y se migran las revisiones existentes.

**Afecta a:** DOMAIN_MODEL.md (sección Presupuesto / Revisión queda como descripción conceptual; el schema no la replica 1:1), supabase/migrations/001_initial_schema.sql, supabase/README.md.

**Autor:** Decisión de implementación al iniciar el schema, alineada con la lista de tablas pedida para el MVP 01.

---

## 2026-04-26 — Categorías, subcategorías y plantillas de carga configurables por administrador

**Decisión anterior:** Las subcategorías se describían como "categorías funcionales fijas dentro de una tipología". Si bien se indicaba que eran "configurables en base de datos", no había un modelo de datos explícito, ni se definía quién podía modificarlas, ni cómo se vinculaban con las familias/códigos del catálogo.

**Decisión nueva:** Se incorporan cuatro nuevas entidades al dominio: `Categoria`, `Subcategoria`, `SubcategoriaFamilia` y `PlantillaCarga` (con su detalle `PlantillaSubcategoria`). El rol `admin` es el único que puede crear, editar, activar/desactivar y vincular estas entidades. El usuario de Oficina Técnica ve una estructura estable definida por la plantilla aplicada a la tipología. El selector en cascada depende de la tabla `subcategoria_familias`, no de constantes en el frontend.

**Motivo:** Clarificar la separación de responsabilidades entre el usuario operativo y el administrador. Garantizar que el sistema pueda adaptarse a otros rubros (gas, sanitario, civil) sin cambios de código. Hacer explícito el modelo de datos que soporta el selector en cascada.

**Afecta a:** ADR-003 (complementa), ADR-011 (nuevo), DOMAIN_MODEL.md (sección Subcategoría reemplazada y ampliada), MVP_01_SCOPE.md (panel admin agregado, criterio 7 agregado).

**Autor:** Decisión de negocio y arquitectura — sesión de diseño inicial.

---

## 2026-04-26 — Documento creado

**Contexto:** Inicio del proyecto. Las decisiones fundacionales están documentadas en ARCHITECTURE_DECISIONS.md (ADR-001 a ADR-010) y DOMAIN_MODEL.md.

Cualquier modificación a partir de este punto debe registrarse en este archivo antes de modificar los documentos de referencia.

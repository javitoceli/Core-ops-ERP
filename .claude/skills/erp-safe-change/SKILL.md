# erp-safe-change

Checklist de seguridad antes de aplicar un cambio en este repo.

## Cuándo invocar

```
/erp-safe-change
```

Antes de cualquier cambio que toque: acciones de servidor, queries Supabase, cálculos de presupuesto, flujo de estados de revisión, o cualquier tabla con `_items`, `_revisions`, `_snapshots`.

## Checklist (ejecutar en orden)

**1. Alcance**
- [ ] ¿El cambio toca solo el módulo pedido? Si toca Compras B, Gerencia o Catálogo sin razón, parar.
- [ ] ¿Modifica schema, migraciones o RLS? Si sí → necesita confirmación explícita del usuario.

**2. Datos reales**
- [ ] ¿El cambio puede mutar `budget_items`, `budget_revisions`, `projects` en producción de forma irreversible?
- [ ] Si es una Server Action: ¿tiene validación de `organization_id` vía RLS o `is_org_member()`?
- [ ] Si toca `status` de una revisión: ¿respeta `REVISION_LOCKED_STATUSES`?

**3. Optimistic UI**
- [ ] Si es un insert/update/delete en OT: ¿el temp row tiene `__draftStatus`?
- [ ] ¿El parent (RevisionWorkspace) maneja el rollback en caso de error del servidor?
- [ ] ¿El action retorna `{ error, row }` para que el cliente pueda reconciliar?

**4. TypeScript**
- [ ] Correr `npx tsc --noEmit` antes de declarar listo.
- [ ] Sin `any` implícito en funciones nuevas.

**5. Build**
- [ ] `npm run build` pasa sin errores ni warnings nuevos.

## Salida esperada

Responder con ✅ o ❌ por cada punto. Si hay ❌, explicar en 1 línea y proponer fix antes de continuar.

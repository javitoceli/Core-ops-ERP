# erp-ux-review

Revisión rápida de UX antes de dar por terminado un componente o flujo.

## Cuándo invocar

```
/erp-ux-review
```

Después de implementar una pantalla, formulario, tabla o flujo de estado nuevo. También útil para revisar cambios de layout o feedback visual.

## Criterios de revisión

**1. Sobriedad y profesionalismo**
- [ ] Sin colores llamativos innecesarios. Paleta: grises, bordes suaves, acentos mínimos.
- [ ] Sin íconos decorativos que no aporten información.
- [ ] Tipografía consistente con el resto (clases Tailwind `text-sm`, `text-xs`, `font-medium`).

**2. Feedback de estado**
- [ ] ¿Los estados de carga tienen skeleton o indicador visible? (no pantalla en blanco)
- [ ] ¿Los errores muestran mensaje accionable, no solo "Error"?
- [ ] ¿Las acciones destructivas piden confirmación o son reversibles?
- [ ] ¿El optimistic UI muestra claramente "guardando…" y "error + reintentar"?

**3. Densidad de información**
- [ ] ¿Las tablas muestran datos relevantes sin scroll horizontal en 1280px?
- [ ] ¿Los formularios inline no tapan la tabla subyacente?
- [ ] ¿Los números (precios, cantidades) están alineados a la derecha?

**4. Flujo de trabajo diario**
- [ ] ¿El flujo más común (agregar ítem, cambiar cantidad, ver total) requiere ≤ 3 clics?
- [ ] ¿Los inputs aceptan coma y punto decimal (contexto argentino: `1.234,56`)?
- [ ] ¿El tab order es lógico en formularios de fila?

**5. Consistencia con el resto de la app**
- [ ] ¿Usa los mismos componentes de botón/badge/status que el resto del módulo?
- [ ] ¿Los labels de estado usan las mismas constantes (`REV_STATUS_LABEL`, `COST_TYPE_GROUP_LABEL`)?

## Salida esperada

Lista de ✅/❌. Por cada ❌: nombre del componente afectado + fix sugerido en 1 línea.
No reescribir componentes completos: solo señalar qué cambiar y dónde.

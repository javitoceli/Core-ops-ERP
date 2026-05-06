# IEC-ERP — Estado Actual (checkpoint 2026-05-03)

> Actualiza el checkpoint anterior (2026-04-28). Cubre la implementación completa de Compras B (V1.1–V1.8) y el dashboard de aprobación en Gerencia.

## Stack
- Next.js 15 App Router · React 19 · TypeScript strict · Tailwind CSS
- Supabase + PostgreSQL (BaaS) · Server Actions + `revalidatePath`

---

## Módulos implementados

### 1. Oficina Técnica (OT Privada / Pública)
- CRUD proyectos, revisiones (vacía / desde plantilla / duplicada), niveles, tipologías, ítems
- Workspace de cómputo 3 paneles: Niveles → Tipologías → Ítems
- Carga asistida desde catálogo: selector Familia → Ítem, autocompleta precio/marca/unidad
- `budget_revision_compute_sections`: secciones propias por revisión (ADR-016)
- Resumen de costos: Tip. base / Tip. ×N / Nivel aplicado / Total cómputo, con desglose Mat/MdO
- Dashboard Gerencia: `ProjectDashboard` con totales y contexto ejecutivo

### 2. Catálogo + Compras A
- Catálogo: Categorías → Familias/Códigos → Ítems. Módulo admin en `/dashboard/catalogo`
- Compras A: workspace de precios por proveedor, mejor precio ARS/USD, carga multi-fila
- `supplier_prices` con `usd_rate`, badge de estado de precio (Actualizado/A revisar/Vencido/Sin precio)

### 3. Compras B (flujo completo — V1.1 a V1.8)
Archivos principales: `app/dashboard/compras-b/`

#### Flujo de estados (`purchase_cases.status`)
```
pending_pricing → strategy_review → [gerencia aprueba] → strategy_approved → tracking → closed
                                  ↘ [gerencia devuelve] → pending_pricing
```

#### Funcionalidades implementadas (por versión)
| Versión | Feature |
|---------|---------|
| V1.1 | Grid compacto de cotización, separación visual de estados, SlotEditor |
| V1.2 | Corrección bug slot editor, FlowPanel neutral, active strategy state |
| V1.3 | Top críticos sort global, columnas referencia compactas, resumen por proveedor, barra de progreso |
| V1.4 | Tasa USD global por caso (BCRA vía dolarapi.com), UsdRatePanel Auto/Manual, override por slot |
| V1.5 | Fix bug override: detección por `usd_rate_source='manual'` (no comparación de valor) |
| V1.6 | Fix `approveStrategy` USD efectivo; `applyEquilibrioRule` server action; Strategy tab rediseñado (agrupado por categoría, 15 columnas, lead diff, botón equilibrio con threshold) |
| V1.7 | Snapshot congelado post-aprobación (`ApprovedSnapshotTable`); `reopenStrategy` con trazabilidad |
| V1.8 | Dashboard de aprobación Gerencia (`ComprasBApprovalDashboard`); `returnToCompras` action; `lib/compras-b-strategy.ts` |

#### Semántica USD efectivo
- `usd_rate_source = 'auto'`: sigue la tasa global en vivo → recalcula con `globalUsdRate` actual
- `usd_rate_source = 'manual'`: override puntual → usa `opt.usd_rate` guardado
- Al snapshot (`approveStrategy`): se pasa `globalUsdRate` al action y se recalcula en el momento

#### Helpers compartidos: `lib/compras-b-strategy.ts`
- `netUsdUnit`, `isOverride`, `effectiveRate`, `effectiveNetArs`
- `pickOptionForStrategy(itemId, strategy, options, selections, globalRate, thresholdDays)`
- `computeStrategyAggregate(itemIds, cotizadoByItem, options, selections, globalRate, strategy, thresholdDays)`
- `StrategyKind = 'proposal' | 'min_price' | 'min_lead' | 'equilibrio'`

#### Agrupación conservadora de ítems (siblings)
- Catalogados: agrupa por `catalog_item_id + brand + unit`
- Manuales: agrupa por `description + subcategory_key + unit + brand` (normalizado)
- Acciones propagadas a siblings: save/delete/select en SlotEditor

### 4. Gerencia
Archivos principales: `app/dashboard/gerencia/`

#### Áreas
| Area key | Proyectos incluidos |
|----------|---------------------|
| `ot_privada` | `operating_area = 'oficina_tecnica_privada'` |
| `ot_publica` | `operating_area = 'oficina_tecnica_publica'` |
| `compras_b` | Con `purchase_case` activo (cualquier estado) |
| `obras` | Status `aceptado` o `emitido` |

#### ComprasBApprovalDashboard (`gerencia/ComprasBApprovalDashboard.tsx`)
- 4 tarjetas de estrategia con delta precio/plazo vs propuesta
- Executive summary: BigCards (total ARS/USD, avg lead, savings) + SmallCards
- Lectura ejecutiva: texto automático basado en reglas (no IA)
- Planilla de estrategia: tabla toggle por categoría (8 columnas)
- Panel de acción: Aprobar / Devolver a Compras / Solicitar detalle técnico
- Flujo approve: si estrategia ≠ proposal → aplica regla auto primero → `approveStrategy(caseId, globalUsdRate)`
- Modo aprobado: oculta selectores de estrategia, muestra snapshot `approvedAgg`

#### Modo foco (focus=true) — FIJADO en V1.8 fix
```tsx
// Renderiza ComprasBApprovalDashboard cuando area=compras_b && selectedCase
// Renderiza ProjectDashboard para el resto de áreas
if (focus && selectedProject && selectedRevision) { ... }
```

---

## Esquema de tablas relevantes (Compras B)

| Tabla | Descripción |
|-------|-------------|
| `purchase_cases` | Caso de compra por revisión, con `status` y notas de trazabilidad |
| `purchase_quote_options` | Cotizaciones por ítem/slot/proveedor con `usd_rate_source` |
| `purchase_item_selections` | Selección activa por ítem (`fixed_manually`, `reason`) |
| `purchase_approved_items` | Snapshot congelado post-aprobación (inmutable) |
| `suppliers` | Proveedores activos por organización |

---

## Deudas técnicas conocidas

### Alta prioridad
- [ ] **Tracking post-aprobación**: UI para actualizar `tracking_status`, `purchase_date`, `invoice_number`, `invoiced_price_ars`, `eta_date` en `purchase_approved_items`
- [ ] **RBAC básico**: diferenciar rol `compras` vs `gerencia` vs `admin`; actualmente cualquier autenticado accede a Gerencia

### Media prioridad
- [ ] **Notificaciones in-app**: cuando un caso cambia de estado (ej. gerencia devuelve → notificar comprador)
- [ ] **Historial de revisiones de precio**: guardar `price_history` por opción de cotización
- [ ] **Exportar planilla Excel/PDF** desde ComprasBApprovalDashboard
- [ ] **Paginación/virtualización**: listas de ítems se cargan completas en cliente; puede escalar mal

### Baja prioridad
- [ ] Tests E2E para el flujo completo de aprobación
- [ ] USD rate cache más granular por organización
- [ ] Módulo Obras: pestaña existe pero sin contenido funcional

---

## Orden de desarrollo recomendado

1. **Tracking post-aprobación** — completar el ciclo de vida de cada compra aprobada
2. **RBAC básico** — roles mínimos para operación segura
3. **Notificaciones in-app** — al menos una señal cuando cambia estado
4. **Módulo Obras** — actualmente placeholder
5. **Exportaciones** — PDF de presupuesto aprobado, Excel de comparativa de cotizaciones

---

## Variables de entorno requeridas

```
NEXT_PUBLIC_SUPABASE_URL
NEXT_PUBLIC_SUPABASE_ANON_KEY
SUPABASE_SERVICE_ROLE_KEY   # solo server actions
```

La tasa USD se obtiene de `https://dolarapi.com/v1/dolares/oficial` (pública, sin API key).
Revalidación: cada 3600 segundos en el servidor (Next.js `fetch` con `revalidate`).

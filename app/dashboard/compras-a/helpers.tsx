'use client';

import type { KeyboardEvent } from 'react';
import { ChevronRight } from 'lucide-react';
import type { CostType } from '@/types';
import type { PriceMaturity } from '@/lib/priceMaturity';
import { comparableArs, isBaseUnitVariant } from '@/lib/priceCompare';
import { priceAgeDays, DEFAULT_PRICE_AGING } from '@/lib/priceAging';
import type { Price, PriceStatus, CompositeInfo } from './types';

// Re-export de los puros de comparación (fuente única: @/lib/priceCompare). Los
// ~9 archivos del folder que los importan de `./helpers` siguen funcionando.
// `providerBests`/`pickBestForRow` de este archivo los usan importados.
export { comparableArs, isBaseUnitVariant } from '@/lib/priceCompare';

// ── Display constants ─────────────────────────────────────────────────────────
export const COST_LABEL: Record<CostType, string> = {
  material: 'Material', labor: 'Mano de Obra', service: 'Servicio',
  equipment: 'Equipo', subcontract: 'Subcontrato',
};
// El estado de frescura del precio simple (calcStatus) se proyecta sobre el
// catálogo canónico de madurez con la regla de caducidad (lib/priceAging):
//   actualizado (0–T1) → Actualizado · a_revisar (T1–T1+T2) → Proyectado (compite)
//   · vencido (>T1+T2) → Desactualizado (no compite, riesgo).
export const STATUS_TO_MATURITY: Record<PriceStatus, PriceMaturity> = {
  sin_precio:  'sin_precio',
  actualizado: 'oficial',
  a_revisar:   'proyectado',
  vencido:     'desactualizado',
};

// §5 — el estado de un ítem/componente es SIEMPRE su madurez canónica de precio
// (lib/priceMaturity). El avance de la solicitud (pendiente/resuelto) NO se rotula
// como etiqueta sobre el ítem: vive en las ACCIONES de la hoja (Cargar oficial /
// Re-cotizar) y en el avance global de la solicitud. Por eso se eliminó el mapa
// de "estados de workflow por hoja" que antes se mostraba como badge del ítem.

export function fmtArsInt(n: number): string {
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

// ── Helpers ───────────────────────────────────────────────────────────────────
export function calcStatus(prices: Price[]): PriceStatus {
  if (prices.length === 0) return 'sin_precio';
  const best = prices.find((p) => p.is_min_price) ?? prices[0];
  // Caducidad por antigüedad con la config compartida (default IEC; fuente
  // autoritativa = org_price_aging_settings, leída server-side). Umbrales T1 y
  // T1+T2, no números mágicos.
  const days = priceAgeDays(best.price_date);
  const { t1Days, t2Days } = DEFAULT_PRICE_AGING;
  // 058 — precios USD: SOLO 2 estados (Actualizado ≤ T1+T2 → Desactualizado).
  // Sin "a_revisar"/Proyectado: el peso ya sigue al dólar oficial vivo. El
  // reloj cuenta desde la última edición del monto USD (price_date).
  if (best.currency === 'USD') {
    return days <= t1Days + t2Days ? 'actualizado' : 'vencido';
  }
  if (days <= t1Days) return 'actualizado';
  if (days <= t1Days + t2Days) return 'a_revisar';
  return 'vencido';
}

/** Cantidad de proveedores distintos entre los precios de un ítem.
 *  Las ofertas sin proveedor colapsan en un único bucket. */
export function countSuppliers(prices: Price[]): number {
  return new Set(prices.map((p) => p.supplier_id ?? '__none__')).size;
}

export function fmtPrice(n: number | null, currency = 'ARS'): string {
  if (n === null) return '—';
  // ARS: entero (pesos redondeados, convención de toda la app).
  if (currency === 'ARS') return `$ ${Math.round(n).toLocaleString('es-AR')}`;
  // USD (u otra divisa): SIEMPRE 2 decimales — el usuario debe ver el número
  // exacto con el que la app convierte (16,13 × dólar, no "16" × dólar). Sólo
  // formato de display; el cálculo usa el neto sin redondear.
  return `${currency} ${n.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
}

export function fmtDate(d: string): string {
  return new Date(d + 'T12:00:00').toLocaleDateString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
  });
}

/**
 * V2.2 — selección del "mejor precio principal" para la fila del ítem.
 *
 * Regla: SOLO compiten variantes cuya unidad de venta es la unidad BASE del
 * ítem. No mezclamos rollos/bobinas/cajas con el precio principal — esos
 * formatos quedan visibles dentro de su proveedor pero no se ofrecen como
 * precio principal del ítem.
 *
 * Criterio "es base unit":
 *   · pack_quantity <= 1 (o null), Y
 *   · pack_unit_id == itemUnitId (o ambos null/legacy sin pack), Y
 *   · pack_size_label vacío (legacy) o pack_unit_id explícito = itemUnitId.
 *
 * Si no hay variantes base, devolvemos undefined → la fila muestra "—"
 * (el ítem aún no tiene precio en su unidad base, hay solo packs).
 * is_min_price del trigger se conserva como ★ pero solo informa.
 *
 * 058 — `liveUsdRate`: tasa oficial viva para comparar filas USD (fallback al
 * snapshot de la fila si no se pasa; ver comparableArs).
 */
export function pickBestForRow(
  prices: Price[], itemUnitId: string | null, liveUsdRate?: number | null,
): Price | undefined {
  if (prices.length === 0) return undefined;
  const base = prices.filter((p) => isBaseUnitVariant(p, itemUnitId));
  if (base.length === 0) return undefined;
  return [...base].sort((a, b) => {
    const aA = comparableArs(a, liveUsdRate) ?? Infinity;
    const bA = comparableArs(b, liveUsdRate) ?? Infinity;
    return aA - bA;
  })[0];
}

/** Mejor precio comparable (unidad base, ARS) por proveedor. Para dispersión + resumen.
 *  Sólo entra el que tiene oferta en la unidad base (comparación simple). */
export type ProviderBest = { supplierId: string | null; name: string; brand: string | null; ars: number };
export function providerBests(
  prices: Price[], itemUnitId: string | null, supMap: Record<string, string>,
  liveUsdRate?: number | null,
): ProviderBest[] {
  const byProv = new Map<string, ProviderBest>();
  for (const p of prices) {
    if (!isBaseUnitVariant(p, itemUnitId)) continue;
    const ars = comparableArs(p, liveUsdRate);
    if (ars == null) continue;
    const key = p.supplier_id ?? '__none__';
    const cur = byProv.get(key);
    if (!cur || ars < cur.ars) {
      byProv.set(key, { supplierId: p.supplier_id, name: p.supplier_id ? (supMap[p.supplier_id] ?? '—') : 'Sin prov.', brand: p.brand ?? null, ars });
    }
  }
  return Array.from(byProv.values()).sort((a, b) => a.ars - b.ars);
}

// ── Fase 2.G (B5) — display de moneda consistente en toda la app ──────────────
// El número GRANDE siempre en ARS (convertido al dólar oficial si el origen es
// USD). Si el precio se cotiza en USD, se muestra el origen en chico: inline
// "(USD 25,66)" para superficies compactas; apilado debajo en gris para tablas.
// NUNCA presentar un número en USD como si fuera ARS sin indicarlo.
export function fmtUsdAmount(net: number): string {
  return 'USD ' + net.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}
export function MoneyDual({ p, inline = false, liveUsdRate }: {
  p: Price | undefined; inline?: boolean; liveUsdRate?: number | null;
}) {
  if (!p) return <span className="text-faint">—</span>;
  const net = p.net_price ?? p.unit_price ?? null;
  if (p.currency === 'USD') {
    const ars = comparableArs(p, liveUsdRate);
    const arsStr = ars !== null ? '$ ' + Math.round(ars).toLocaleString('es-AR') : '—';
    const usdStr = net !== null ? fmtUsdAmount(net) : null;
    if (inline) {
      return (
        <span className="tabular-nums text-fg" data-currency="usd">
          {arsStr}{usdStr && <span className="ml-1 text-[9px] text-faint">({usdStr})</span>}
        </span>
      );
    }
    return (
      <span className="inline-flex flex-col items-end leading-tight" data-currency="usd">
        <span className="tabular-nums text-fg">{arsStr}</span>
        {usdStr && <span className="text-[9px] text-faint">{usdStr}</span>}
      </span>
    );
  }
  return (
    <span className="tabular-nums text-fg">
      {net !== null ? '$ ' + Math.round(net).toLocaleString('es-AR') : '—'}
    </span>
  );
}

// ── Shared CSS (IN/SEL/BTN en lib/ui-classes — fuente única §7) ──────────────
export const BTN_S = 'rounded border border-line px-2 py-0.5 text-[10px] text-muted hover:bg-row-hover transition-theme disabled:opacity-50';

// Helper compartido: key estable para nodos de un árbol cascada cuando el mismo
// catalog_item puede aparecer en más de una rama. UNA sola forma para todos los
// árboles (cascada del catálogo, árbol del pedido de revisión, futuros árboles de
// Compras B / Gerencia). Combina idx + catalog_item_id; el path acumulado del
// padre evita colisiones entre niveles.
export function cascadeNodeKey(parentKey: string | null, idx: number, catalogItemId: string): string {
  return parentKey ? `${parentKey}/${idx}-${catalogItemId}` : `${idx}-${catalogItemId}`;
}

export const EMPTY_COMPOSITE_INFO: CompositeInfo = { recipeId: null, recipeName: null, total: 0, maturity: 'sin_precio', compositeState: 'sin_precio', nodes: [], recipes: [] };

/** Props para una <tr> 100% click-to-open (toggle del detalle/cascada) con acceso
 *  por teclado. La fila ES el único modo de abrir el ítem (simple o compuesto): no
 *  hay columna de acciones. role/tabIndex/onKeyDown aseguran operación por teclado
 *  (Enter/Espacio). Si hay un control interactivo DENTRO de la fila, ese control
 *  debe hacer e.stopPropagation() para no togglear la fila. */
export function rowToggleProps(onToggle: () => void) {
  return {
    role: 'button' as const,
    tabIndex: 0,
    onClick: onToggle,
    onKeyDown: (e: KeyboardEvent) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        onToggle();
      }
    },
  };
}

/** Caret de fila de tabla (Designación). Rota 90° + accent-ink cuando la fila está abierta. */
export function RowCaret({ open }: { open: boolean }) {
  return (
    <ChevronRight
      size={13}
      strokeWidth={2}
      aria-hidden
      className={`mr-1.5 inline-block shrink-0 align-[-2px] transition-transform duration-200 ${
        open ? 'rotate-90 text-accent-ink' : 'text-faint'
      }`}
    />
  );
}

// ── Fase 2.C — Composiciones ────────────────────────────────────────────────
// SVG inline (tabler ti-stack-2), mismo patrón "sin lib de íconos".
export function Stack2Icon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}

// ── Fase 2.D.3 — árbol jerárquico de un compuesto en el globo de revisión ─────
export function Stack2Mini({ className = 'w-3.5 h-3.5' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}

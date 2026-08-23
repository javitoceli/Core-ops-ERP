'use client';

import { useCallback, useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { ChevronDown, ChevronUp, TriangleAlert, StickyNote, Folder } from 'lucide-react';
import { updateSectionVariosPct } from './actions';
import { matchesQuery } from '@/lib/textSearch';
import { comparableArs as comparableArsBase } from '@/lib/priceCompare';
import { maturityLabel, type PriceMaturity } from '@/lib/priceMaturity';
// Fase 2.D.3 — Stack2Icon + tooltip de componentes extraídos a un módulo
// compartido para reuso en el panel Solicitud de precio.
import { Stack2Icon, CompositeDesignationCell } from './CompositeTooltip';
import { useConfirmModal } from '@/components/ui/useConfirmModal';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import AnchoredPopover from '@/components/ui/AnchoredPopover';

// ── Types exported for parent components ─────────────────────────────────────

export type BestPriceEntry = {
  id: string; net_price: number | null; brand: string | null;
  currency: string; usd_rate: number | null; price_date: string;
  // Madurez DERIVADA read-time (agedMaturity en page.tsx): un oficial reciente es
  // 'oficial' (Actualizado); añejado 'proyectado'; viejo 'desactualizado'.
  // 'manual_ot'/'sugerido' se mapean 1:1.
  source?: PriceMaturity;
};

export type CatalogData = {
  categories: { id: string; name: string }[];
  // categoryIds: lista de categorías a las que pertenece la familia.
  //   - Familias normales: vía catalog_subcategory_families → catalog_subcategories.category_id
  //   - Familia Varios: incluye su category_id directo (catalog_families.category_id)
  // Reemplaza la inferencia previa basada en items, que ocultaba familias sin items.
  families:   { id: string; name: string; categoryIds: string[]; kind?: 'normal' | 'varios' }[];
  items:      { id: string; designation: string; family_id: string | null; unit_id: string | null; category_id: string | null; kind?: 'simple' | 'composite' }[];
  unitMap:    Record<string, string>;          // unit_id → symbol
  bestPrices: Record<string, BestPriceEntry>;  // catalog_item_id → best price
  // V1.2.3 — supplier_price_id → source. Permite al Panel resolver la
  // madurez de derivadas pinneadas a un supplier_price que no necesariamente
  // es is_min_price (ej: oficial histórico). Opcional para compatibilidad.
  supplierPriceSourceById?: Record<string, PriceMaturity>;
  // V1.2.4 — opciones oficiales por catalog_item_id (sorted asc por net_price_ars).
  // Permite que OT elija entre varias marcas/proveedores/precios oficiales del
  // mismo catalog_item sin disparar derivación falsa.
  officialOptionsByCatalogId?: Record<string, OfficialOption[]>;
  // Fase 2.B — recetas publicadas (state IN ('pendiente','listo')) por
  // catalog_item composite. Vacío o ausente → el compuesto no se ofrece en
  // el combobox. Si tiene >1 entry no-borrador y >1 default, eso es un bug
  // de DB (la mig 032 garantiza unicidad de default por compuesto).
  recipesByComposite?: Record<string, RecipeLite[]>;
  // Fase 2.B — precompute de precios por recipe (compute_recipe_unit_price
  // ejecutado server-side). Alimenta el tooltip y el badge de precio de la
  // fila de compuesto. Solo recetas referenciadas en esta revisión.
  recipePricesById?: Record<string, RecipePriceData>;
  // Fase 2.D — cuando la revisión está enviada/aceptada, las composiciones se
  // leen del snapshot congelado. snapshotMetaByRecipe tiene la fecha por receta
  // para el badge "Snapshot"; isSnapshotView marca el modo a nivel revisión.
  snapshotMetaByRecipe?: Record<string, { snapshotted_at: string }>;
  isSnapshotView?: boolean;
  // 058 — tasa oficial USD viva (getLiveUsdRate en page.tsx) para convertir
  // bestPrices USD a pesos en display. Fallback: snapshot por fila.
  liveUsdRate?: number | null;
};

// Fase 2.B — receta publicada (no-borrador) referenciable desde el cómputo.
export type RecipeLite = {
  id: string;
  name: string;
  is_default: boolean;
  state: 'pendiente' | 'listo';
  // Fase 2.H (B8) — autoría: 'compras' = variante solo-marcas hecha por Compras.
  created_by_role?: 'ot' | 'compras';
};

// Fase 2.B — resultado pre-computado de compute_recipe_unit_price.
export type RecipePriceData = {
  total: number;
  components_resolved: ComponentResolved[];
  missing_count: number;
  is_ready: boolean;
};

// Fase 2.B — un componente resuelto (entrada del jsonb components_resolved).
export type ComponentResolved = {
  component_id: string;
  component_item_id: string;
  designation: string;
  quantity: number;
  brand_resolved: string | null;
  brand_text: string | null;
  unit_price_ars: number | null;
  line_subtotal: number;
  price_state: 'oficial' | 'manual' | 'proyectado' | 'desactualizado' | 'sugerido' | 'sin_precio';
  missing: boolean;
};

// V1.2.4 — una opción oficial concreta de un catalog_item.
// V2 base (mig 027) — extendida con pack info para variantes comerciales.
export type OfficialOption = {
  id:            string;       // supplier_price_id
  supplier_id:   string | null;
  supplier_name: string | null;
  brand:         string | null;
  unit_price:    number;
  discount_pct:  number;
  net_price:     number;       // en moneda original
  currency:      string;
  usd_rate:      number | null;
  price_date:    string;
  net_price_ars: number;       // ABSOLUTO: precio del pack convertido a ARS
  // V2 base — variante comercial.
  //   · pack_size_label: "rollo 100 m", "bobina 5000 m"... null = unidad simple.
  //   · pack_quantity:   cantidad en unidad BASE por pack (null = 1).
  //   · per_base_ars:    net_price_ars / pack_quantity (o = net_price_ars si null).
  //                      Es el valor que va a budget_items.unit_price.
  pack_size_label: string | null;
  pack_quantity:   number | null;
  per_base_ars:    number;
  // V2.1 — símbolo del catalog_unit del formato (resuelto en page.tsx).
  // Fuente de verdad para mostrar la unidad de venta. Si null, fallback a pack_size_label.
  pack_unit_symbol?: string | null;
  // V2.2 — FK al catalog_unit (para comparar identidad de formato).
  pack_unit_id?: string | null;
};

// ── Price status helpers ──────────────────────────────────────────────────────

type PriceStatus = 'sin_precio' | 'actualizado' | 'a_revisar' | 'vencido' | 'manual_ot';

// §5 — las bandas (a_revisar/vencido) se mapean al catálogo canónico de madurez.
// Con la regla nueva (caducidad lib/priceAging): Actualizado (oficial reciente) ·
// Proyectado (añejado, compite) · Desactualizado (viejo, no compite). La madurez
// ya viene DERIVADA en bestPrices.source (agedMaturity); acá sólo se rotula.
const STATUS_TO_MATURITY: Record<PriceStatus, PriceMaturity> = {
  sin_precio: 'sin_precio', actualizado: 'oficial',
  a_revisar: 'proyectado', vencido: 'desactualizado', manual_ot: 'manual_ot',
};

// §7 — la fórmula "precio comparable en ARS" es única y vive en lib/priceCompare
// (comparableArs). Acá sólo se adapta el caso `undefined`; la conversión no se
// re-implementa (BestPriceEntry es estructuralmente compatible con ComparablePrice).
function comparableArs(p: BestPriceEntry | undefined, liveUsdRate?: number | null): number | null {
  return p ? comparableArsBase(p, liveUsdRate) : null;
}

function calcPriceStatus(p: BestPriceEntry | undefined, liveUsdRate?: number | null): PriceStatus {
  if (!p || comparableArs(p, liveUsdRate) === null) return 'sin_precio';
  // p.source YA viene envejecido (agedMaturity en page.tsx, con la config de la
  // org): mapeamos esa madurez derivada a la banda de display, sin re-envejecer
  // acá (evita doble cálculo y desajustes de umbral).
  switch (p.source) {
    case 'manual_ot':      return 'manual_ot';
    case 'proyectado':     return 'a_revisar';
    case 'desactualizado': return 'vencido';
    case 'sin_precio':     return 'sin_precio';
    default:               return 'actualizado'; // oficial reciente (Actualizado)
  }
}

// CSS shorthands (compact inputs)
const IN_S  = 'w-full rounded border border-line-2 bg-inset px-2 py-1 text-xs text-fg placeholder:text-faint focus:outline-none focus:ring-1 focus:ring-accent';
const SEL_S = 'w-full rounded border border-line-2 px-2 py-1 text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent bg-inset';

export type ManualItemRow = {
  id: string;
  typology_id: string;
  subcategory_key: string | null;
  family_code: string | null;
  free_description: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  display_order: number;
  catalog_item_id?: string | null;
  // V1.2 — variante derivada de un oficial modificado por OT.
  derived_from_catalog_item_id?: string | null;
  derived_from_supplier_price_id?: string | null;
  supplier_price_id?: string | null;
  // Fase 2.B (mig 034 + 035) — pin de receta para budget_items que apuntan
  // a un compuesto. Solo aplica si catalog_item es kind='composite'.
  recipe_id?: string | null;
  // ── Estado optimista (cliente only) ─────────────────────────────────────
  // Server nunca devuelve estos campos; existen sólo para reflejar
  // mutaciones en vuelo en la UI sin bloquearla.
  //  · 'saving' → fila pintada con opacidad reducida + indicador "guardando…"
  //  · 'failed' → fila con borde rojo + botones reintentar/descartar
  // El id de un draft de creación empieza con `temp-`. Se reemplaza por la
  // fila real al confirmar el insert.
  __draftStatus?: 'saving' | 'failed';
  __draftError?: string;
};

// Datos crudos de la fila de carga unificada — lo único que el componente
// hijo le entrega al padre. El padre se encarga de armar la draft row, el
// FormData y la llamada al action.
export type NewItemFields = {
  free_description: string;
  family_code: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  catalog_item_id: string | null;
  supplier_price_id: string | null;
  // V2.6 — si el usuario auto-completó desde una opción oficial y luego
  // tipeó manualmente sobre marca/unidad/precio, se trata como variante
  // derivada (mismo flujo que update). El frontend envía:
  //   · catalog_item_id = null (no linkear al oficial),
  //   · derived_from_catalog_item_id = el oficial original,
  //   · derived_from_supplier_price_id = la opción oficial elegida antes del manual edit.
  derived_from_catalog_item_id?: string | null;
  derived_from_supplier_price_id?: string | null;
  // Fase 2.B — pin de receta para ítems compuestos. Si el catalog_item es
  // composite, el cliente resuelve la default y la envía acá; el server
  // confirma con su propia query antes de insertar (defensa).
  recipe_id?: string | null;
};

// Patch de edición — sólo los campos editables inline.
export type EditItemPatch = {
  free_description: string;
  family_code: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  // V1.2.4 — pin a una opción oficial concreta.
  //   · undefined  → campo NO incluido en el form (legacy, no cambiar).
  //   · string     → pinear a ese supplier_price (oficial pick válido).
  //   · null       → limpiar pin (modo manual → derivar si critical changed).
  supplier_price_id?: string | null;
  // Á2.1 — re-link explícito a OTRO catalog_item (selector de ítem por fila).
  //   · undefined → no cambiar el vínculo (comportamiento legacy).
  //   · string    → re-vincular el budget_item a ese catalog_item SIMPLE,
  //                 conservando cantidad; el server valida y limpia
  //                 derived_from_* (elegir un ítem real NO es derivación).
  catalog_item_id?: string;
};

// V2.3 — Formato/unidad de venta: derivado del pack_unit_id de las opciones
// oficiales. Cada catalog_item puede tener su unidad base + N formatos pack
// (rollo100, bobina, caja). Esta función dedupa los formatos efectivamente
// ofrecidos por algún supplier_price oficial.
type FormatOption = {
  unitId: string | null;     // pack_unit_id; null = base unit
  unitSymbol: string;
  isBase: boolean;
};

function extractFormats(
  options: OfficialOption[],
  baseUnitSymbol: string | null,
  baseUnitId: string | null,
): FormatOption[] {
  const seen = new Map<string, FormatOption>();
  for (const o of options) {
    const isBase = !o.pack_unit_id || o.pack_unit_id === baseUnitId;
    const key = isBase ? '__base__' : (o.pack_unit_id as string);
    const symbol = isBase ? (baseUnitSymbol ?? '') : (o.pack_unit_symbol ?? '');
    if (!symbol) continue;
    if (!seen.has(key)) {
      seen.set(key, {
        unitId: isBase ? null : (o.pack_unit_id ?? null),
        unitSymbol: symbol,
        isBase,
      });
    }
  }
  return [...seen.values()].sort((a, b) => {
    if (a.isBase !== b.isBase) return a.isBase ? -1 : 1;
    return a.unitSymbol.localeCompare(b.unitSymbol);
  });
}

function optionMatchesFormat(
  o: OfficialOption,
  format: FormatOption,
  baseUnitId: string | null,
): boolean {
  if (format.isBase) return !o.pack_unit_id || o.pack_unit_id === baseUnitId;
  return o.pack_unit_id === format.unitId;
}

function optionMatchesUnitSymbol(
  o: OfficialOption,
  unitSymbol: string,
  baseUnitSymbol: string | null,
): boolean {
  const sym = (unitSymbol ?? '').trim();
  if (!sym) return false;
  if (o.pack_unit_symbol) return o.pack_unit_symbol === sym;
  // Sin pack_unit_symbol: opción base. Empareja si rowUnit coincide con base.
  return sym === (baseUnitSymbol ?? '');
}

// V2.5 — Decide el precio a usar en la fila de OT según la unidad actual:
//   · Si la unidad de la fila == pack_unit_symbol de la opción → precio del PACK
//     (net_price_ars, ej. $999.999 del rollo100).
//   · Si la unidad de la fila == unidad base (sin pack en la opción) → per_base_ars.
//   · Mismatch (raro) → per_base_ars como conservador.
function priceForRowUnit(
  opt: OfficialOption,
  rowUnit: string,
  baseUnitSymbol: string | null,
): number {
  const norm = (s: string | null | undefined) =>
    (s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
  const optUnit = opt.pack_unit_symbol ?? baseUnitSymbol ?? '';
  if (norm(optUnit) === norm(rowUnit)) {
    return opt.pack_unit_symbol ? opt.net_price_ars : opt.per_base_ars;
  }
  return opt.per_base_ars;
}

// V2.3 — Selector inline de unidad/formato de venta. Análogo a
// BrandSelectorInline pero más compacto: chevron solo si hay >1 formato
// oficial disponible. Clic en opción → llama onPickFormat (no deriva).
// Tipeo manual → onManualChange (rompe pin oficial si había uno).
function UnitSelectorInline({
  value, onManualChange, formats, onPickFormat,
  form, name, placeholder = 'm, u…',
}: {
  value: string;
  onManualChange: (v: string) => void;
  formats: FormatOption[];
  onPickFormat: (f: FormatOption) => void;
  form?: string;
  name?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  type Pos = { top: number; left: number; width: number; maxHeight: number };
  const [pos, setPos] = useState<Pos | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);

  const computePos = useCallback((): Pos | null => {
    const el = anchorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
    const desired   = 200;
    const safeMargin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - safeMargin;
    const spaceAbove = rect.top - safeMargin;
    const minWidth = Math.max(160, rect.width);
    if (spaceBelow >= desired || spaceBelow >= spaceAbove) {
      return {
        top: rect.bottom + 2, left: rect.left, width: minWidth,
        maxHeight: Math.max(80, Math.min(desired, spaceBelow)),
      };
    }
    const maxHeight = Math.max(80, Math.min(desired, spaceAbove));
    return { top: rect.top - maxHeight - 2, left: rect.left, width: minWidth, maxHeight };
  }, []);

  useEffect(() => {
    if (!open) return;
    function update() {
      const p = computePos();
      if (!p) { setOpen(false); return; }
      setPos(p);
    }
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [open, computePos]);

  // Sin opciones múltiples → input plano (sin chevron, sin dropdown).
  if (formats.length <= 1) {
    return (
      <input
        type="text"
        value={value}
        onChange={(e) => onManualChange(e.target.value)}
        maxLength={20}
        placeholder={placeholder}
        form={form}
        name={name}
        aria-label="Unidad"
        className="w-20 rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
      />
    );
  }

  return (
    <div className="relative inline-block" ref={anchorRef}>
      <input
        type="text"
        value={value}
        onChange={(e) => onManualChange(e.target.value)}
        maxLength={20}
        placeholder={placeholder}
        form={form}
        name={name}
        aria-label="Unidad"
        className="w-20 rounded border border-line-2 bg-surface-2 px-2 py-1 pr-5 text-xs focus:outline-none focus:ring-1 focus:ring-accent"
      />
      <button
        type="button"
        onClick={() => {
          if (open) { setOpen(false); return; }
          const p = computePos();
          if (p) setPos(p);
          setOpen(true);
        }}
        className="absolute right-1 top-1/2 -translate-y-1/2 text-faint hover:text-fg text-xs leading-none"
        title={`${formats.length} formatos oficiales disponibles`}
        aria-label={`${formats.length} formatos oficiales disponibles`}
        aria-expanded={open}
        tabIndex={-1}
      >
        <ChevronDown size={12} strokeWidth={2} aria-hidden />
      </button>
      {open && pos && createPortal(
        <div
          className="fixed z-[9999] overflow-y-auto rounded border border-line bg-surface shadow-lg"
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
        >
          <div className="px-3 py-1.5 text-[10px] uppercase tracking-wider text-faint border-b border-line bg-inset">
            Formato / unidad de venta · {formats.length}
          </div>
          {formats.map((f) => (
            <button
              key={f.unitId ?? '__base__'}
              type="button"
              onMouseDown={(e) => {
                e.preventDefault();
                onPickFormat(f);
                setOpen(false);
              }}
              className="w-full text-left px-3 py-1.5 text-xs hover:bg-accent-soft border-b border-line last:border-0"
            >
              <span className="text-fg">{f.unitSymbol}</span>
              {f.isBase && (
                <span className="ml-1 text-[9px] text-accent-ink">(base)</span>
              )}
            </button>
          ))}
        </div>,
        document.body,
      )}
    </div>
  );
}

// V1.2.4 — Selector inline de marca con opciones oficiales.
// Cuando el catalog_item tiene >1 opciones oficiales, muestra un chevron que
// despliega un combobox con (marca · proveedor · precio ARS · USD si aplica).
// Clic en opción → llama onPickOption (oficial pick, no deriva).
// Tipeo manual → llama onManualChange (limpia supplier_price_id → derivará si
// el server detecta criticalChanged contra el oficial original).
// Exportado (Tanda 4 · C4) para reuso en la omnibar de carga rápida.
export function BrandSelectorInline({
  value, onManualChange, options, onPickOption,
  form, name, placeholder = '—',
}: {
  value: string;
  onManualChange: (v: string) => void;
  options: OfficialOption[];
  onPickOption: (opt: OfficialOption) => void;
  form?: string;
  name?: string;
  placeholder?: string;
}) {
  const [open, setOpen] = useState(false);
  type Pos = { top: number; left: number; width: number; maxHeight: number };
  const [pos, setPos] = useState<Pos | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);

  const computePos = useCallback((): Pos | null => {
    const el = anchorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
    const desired   = 220;
    const safeMargin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - safeMargin;
    const spaceAbove = rect.top - safeMargin;
    // Mismo patrón que combobox de designación: prefiere abajo si entra,
    // si no entra abajo abre arriba.
    const minWidth = Math.max(240, rect.width);
    if (spaceBelow >= desired || spaceBelow >= spaceAbove) {
      return {
        top: rect.bottom + 2,
        left: rect.left,
        width: minWidth,
        maxHeight: Math.max(80, Math.min(desired, spaceBelow)),
      };
    }
    const maxHeight = Math.max(80, Math.min(desired, spaceAbove));
    return {
      top: rect.top - maxHeight - 2,
      left: rect.left,
      width: minWidth,
      maxHeight,
    };
  }, []);

  useEffect(() => {
    if (!open) return;
    function update() {
      const p = computePos();
      if (!p) { setOpen(false); return; }
      setPos(p);
    }
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [open, computePos]);

  // Sin opciones múltiples → input plano, sin selector.
  // (1 opción ya está aplicada vía handleItemChange; no hay nada que elegir.)
  if (options.length <= 1) {
    return (
      <input
        type="text"
        value={value}
        onChange={(e) => onManualChange(e.target.value)}
        maxLength={100}
        placeholder={placeholder}
        form={form}
        name={name}
        aria-label="Marca"
        className={IN_S}
      />
    );
  }

  function fmtArs(n: number) { return Math.round(n).toLocaleString('es-AR'); }

  return (
    <div className="relative" ref={anchorRef}>
      <input
        type="text"
        value={value}
        onChange={(e) => onManualChange(e.target.value)}
        maxLength={100}
        placeholder={placeholder}
        form={form}
        name={name}
        aria-label="Marca"
        className={`${IN_S} pr-6`}
      />
      <button
        type="button"
        onClick={() => {
          if (open) { setOpen(false); return; }
          const p = computePos();
          if (p) setPos(p);
          setOpen(true);
        }}
        className="absolute right-1 top-1/2 -translate-y-1/2 text-faint hover:text-fg text-xs leading-none"
        title={`${options.length} opciones oficiales disponibles`}
        aria-label={`${options.length} opciones oficiales disponibles`}
        aria-expanded={open}
        tabIndex={-1}
      >
        <ChevronDown size={12} strokeWidth={2} aria-hidden />
      </button>
      {open && pos && createPortal(
        <div
          className="fixed z-[9999] overflow-y-auto rounded border border-line bg-surface shadow-lg"
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
        >
          <div className="px-3 py-1.5 text-[10px] uppercase tracking-wider text-faint border-b border-line bg-inset">
            Opciones oficiales · {options.length}
          </div>
          {options.map((o) => {
            const hasPack = !!o.pack_quantity && o.pack_quantity > 0;
            // V2.1 — preferir pack_unit_symbol (FK catalog_units) sobre pack_size_label (legacy).
            const formatLabel = o.pack_unit_symbol
              ? (hasPack ? `${o.pack_unit_symbol} × ${o.pack_quantity}` : o.pack_unit_symbol)
              : o.pack_size_label;
            return (
              <button
                key={o.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  onPickOption(o);
                  setOpen(false);
                }}
                className="w-full text-left px-3 py-1.5 text-xs hover:bg-accent-soft border-b border-line last:border-0"
              >
                <div>
                  <span className="font-medium text-fg">{o.brand ?? 'Sin marca'}</span>
                  <span className="text-muted"> · {o.supplier_name ?? 'Sin proveedor'}</span>
                  {formatLabel && (
                    <span className="text-info-violet"> · {formatLabel}</span>
                  )}
                </div>
                <div className="tabular-nums text-[11px] text-fg mt-0.5">
                  $ {fmtArs(o.net_price_ars)}
                  {o.currency === 'USD' && (
                    <span className="text-[10px] text-faint"> (USD {fmtArs(o.net_price)})</span>
                  )}
                  {hasPack && (
                    <span className="text-[10px] text-accent-ink ml-2">
                      ≈ $ {fmtArs(o.per_base_ars)}/unidad base
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────
// Fase 2.B — RecipeSelectorInline
// ──────────────────────────────────────────────────────────────────────────
// Análogo a BrandSelectorInline pero para recetas de un compuesto.
// Si hay 1 sola receta no-borrador, render como texto plano sin chevron.
// Si hay >1, chevron + dropdown con cada receta: dot de estado +
// "default" si aplica. Click → onPickRecipe (optimistic en el caller).
function RecipeSelectorInline({
  currentRecipeId,
  recipes,
  onPickRecipe,
}: {
  currentRecipeId: string | null;
  recipes: RecipeLite[];
  onPickRecipe: (recipeId: string) => void;
}) {
  const [open, setOpen] = useState(false);
  type Pos = { top: number; left: number; width: number; maxHeight: number };
  const [pos, setPos] = useState<Pos | null>(null);
  const anchorRef = useRef<HTMLDivElement>(null);

  const computePos = useCallback((): Pos | null => {
    const el = anchorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;
    const desired = 220;
    const safeMargin = 8;
    const spaceBelow = window.innerHeight - rect.bottom - safeMargin;
    const spaceAbove = rect.top - safeMargin;
    const minWidth = Math.max(180, rect.width);
    if (spaceBelow >= desired || spaceBelow >= spaceAbove) {
      return { top: rect.bottom + 2, left: rect.left, width: minWidth, maxHeight: Math.max(80, Math.min(desired, spaceBelow)) };
    }
    const maxHeight = Math.max(80, Math.min(desired, spaceAbove));
    return { top: rect.top - maxHeight - 2, left: rect.left, width: minWidth, maxHeight };
  }, []);

  useEffect(() => {
    if (!open) return;
    function update() {
      const p = computePos();
      if (!p) { setOpen(false); return; }
      setPos(p);
    }
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update, { passive: true });
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [open, computePos]);

  const current = recipes.find((r) => r.id === currentRecipeId) ?? null;
  const label = current?.name ?? '— sin composición —';

  // 1 sola receta → texto plano, no interactivo.
  if (recipes.length <= 1) {
    return <span className="text-xs text-fg" data-testid="recipe-selector-trigger">{label}</span>;
  }

  return (
    <div className="relative inline-block" ref={anchorRef}>
      <button
        type="button"
        onClick={() => {
          if (open) { setOpen(false); return; }
          const p = computePos();
          if (p) setPos(p);
          setOpen(true);
        }}
        className="text-xs text-fg hover:text-fg inline-flex items-center gap-1"
        title={`${recipes.length} composiciones disponibles`}
        aria-expanded={open}
        data-testid="recipe-selector-trigger"
      >
        <span className="truncate max-w-[14rem]">{label}</span>
        <ChevronDown size={12} strokeWidth={2} className="text-faint shrink-0" aria-hidden />
      </button>
      {open && pos && createPortal(
        <div
          className="fixed z-[9999] overflow-y-auto rounded border border-line bg-surface shadow-lg"
          style={{ top: pos.top, left: pos.left, width: pos.width, maxHeight: pos.maxHeight }}
        >
          <div className="px-3 py-1.5 text-[10px] uppercase tracking-wider text-faint border-b border-line bg-inset">
            Composición · {recipes.length} disponibles
          </div>
          {recipes.map((r) => {
            const isActive = r.id === currentRecipeId;
            return (
              <button
                key={r.id}
                type="button"
                onMouseDown={(e) => {
                  e.preventDefault();
                  if (!isActive) onPickRecipe(r.id);
                  setOpen(false);
                }}
                className={[
                  'w-full text-left px-3 py-1.5 text-xs hover:bg-row-hover border-b border-line last:border-0 flex items-center gap-2',
                  isActive ? 'bg-row-hover' : '',
                ].join(' ')}
              >
                <span
                  className={[
                    'w-1.5 h-1.5 rounded-full shrink-0',
                    r.state === 'listo' ? 'bg-pos' : 'bg-warn',
                  ].join(' ')}
                />
                <span className="flex-1 text-fg truncate">{r.name}</span>
                {r.is_default && (
                  <span className="text-[9px] uppercase tracking-wider text-faint">default</span>
                )}
              </button>
            );
          })}
        </div>,
        document.body,
      )}
    </div>
  );
}

const TABLE_HEADERS = [
  '#',
  'Fam.',
  'Designación',
  'Cantidad',
  'Unidad',
  'Marca',
  'Precio unit.',
  'Total base',
  'Obs.',
  'Acciones',
];

// '#' va a la izquierda (pegado al borde): la numeración 01/02/03 arranca el
// renglón sin espacio muerto antes de la Designación. 'Fam.' es una columna
// mínima de ícono: la familia completa vive en el tooltip; click → cambiar.
const RIGHT_ALIGN = new Set(['Cantidad', 'Precio unit.', 'Total base']);
const CENTER_ALIGN = new Set(['Obs.', 'Fam.']);

function fmtNum(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  return n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
}

function fmtPesos(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

export default function SubcategoryComputeSection({
  subcategoryKey,
  subcategoryLabel,
  items,
  projectId,
  revisionId,
  typologyId,
  levelMultiplier,
  typologyMultiplier,
  locked,
  catalogData,
  catalogCategoryId,
  sectionId,
  variosPct,
  costType,
  onItemCreate,
  onItemEdit,
  onItemDelete,
  onItemRetryCreate,
  onItemDiscardDraft,
  onItemDismissError,
  onItemRecipeChange,
  onVariosChanged,
  allRevisionItems,
  controlledOpen,
  onToggleOpen,
}: {
  subcategoryKey: string;
  subcategoryLabel: string;
  items: ManualItemRow[];
  projectId: string;
  revisionId: string;
  typologyId: string;
  levelMultiplier: number;
  typologyMultiplier: number;
  locked: boolean;
  catalogData: CatalogData | null;
  /** Direct category UUID from DB template — preferred over name-matching. */
  catalogCategoryId: string | null;
  /** id de la fila en budget_revision_compute_sections — null si fallback legacy */
  sectionId: string | null;
  /** % "Varios" guardado para la sección (0..1). 0 si fallback legacy o labor. */
  variosPct: number;
  costType: string;
  // ── Optimistic mutation handlers (lifted al RevisionWorkspace) ─────────
  // Estos NO esperan al server: aplican el cambio local sincrónicamente y
  // disparan la action en background. La UI nunca queda bloqueada.
  onItemCreate: (typologyId: string, subcategoryKey: string, fields: NewItemFields) => void;
  onItemEdit: (itemId: string, patch: EditItemPatch) => void;
  onItemDelete: (itemId: string) => void;
  onItemRetryCreate: (tempId: string) => void;
  onItemDiscardDraft: (tempId: string) => void;
  onItemDismissError: (itemId: string) => void;
  /** Fase 2.B — cambio de receta pinneada en un budget_item composite. */
  onItemRecipeChange?: (itemId: string, recipeId: string) => void;
  onVariosChanged: (sectionId: string, pct: number) => void;
  /** Todos los ítems de la revisión (cross-typology) para lookup de marca/precio provisional. */
  allRevisionItems?: ManualItemRow[];
  /** Apertura controlada por el padre (chips de categoría). Si llega, manda
   *  sobre el estado local; si no, la sección usa su propio useState. */
  controlledOpen?: boolean;
  onToggleOpen?: (key: string) => void;
}) {
  const editFormId = useId();
  // Apertura: controlada por el padre (chips) si llega `onToggleOpen`; si no,
  // estado local. `open` se deriva de `controlledOpen` cuando está presente.
  const [openLocal, setOpenLocal] = useState(false);
  const open = controlledOpen ?? openLocal;
  const setOpen = (fn: (p: boolean) => boolean) => {
    if (onToggleOpen) onToggleOpen(subcategoryKey);
    else setOpenLocal(fn);
  };
  const [error, setError]         = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);
  // V1.2.4 — estado controlado para marca/precio + supplier_price_id en modo
  // edición. Permite que el selector de opciones oficiales actualice los
  // inputs y propague supplier_price_id al submit del form de edición.
  const [editBrand,            setEditBrand]            = useState('');
  const [editPrice,            setEditPrice]            = useState('');
  const [editSupplierPriceId,  setEditSupplierPriceId]  = useState<string | null>(null);
  // V2.3 — unit controlled para que el selector de formato pueda actualizarla.
  const [editUnit,             setEditUnit]             = useState('');

  // B9 — edición inline de la CANTIDAD (clic en el número → editar → Enter).
  // Independiente de editingId (edición de fila completa). Sólo cambia
  // quantity_base; preserva el resto (supplier_price_id omitido = sin tocar pin).
  const [editingQtyId, setEditingQtyId] = useState<string | null>(null);
  const [qtyDraft, setQtyDraft] = useState('');
  function commitQtyInline(item: ManualItemRow) {
    const n = parseFloat(qtyDraft.replace(',', '.'));
    setEditingQtyId(null);
    if (!Number.isFinite(n) || n === item.quantity_base) return;
    onItemEdit(item.id, {
      free_description: item.free_description ?? '',
      family_code: item.family_code,
      brand: item.brand,
      unit_symbol: item.unit_symbol,
      quantity_base: n,
      unit_price: item.unit_price,
      notes: item.notes,
      // supplier_price_id omitido (undefined) → server preserva el pin actual.
    });
  }

  // ── Á2.1 — interacción directa sobre la fila (sin tipeo) ──────────────────
  // · Ícono "Fam." → popover para cambiar la familia (queda PENDIENTE como
  //   filtro del selector de ítems; la familia real cambia al elegir ítem).
  // · Click en la designación → popover con los ítems de la familia activa.
  // · Click en la celda Obs. → editor inline de la observación.
  // Un solo anchor compartido: el elemento clickeado (AnchoredPopover, portal).
  const [popAnchor, setPopAnchor] = useState<HTMLElement | null>(null);
  const [famPickerRowId, setFamPickerRowId] = useState<string | null>(null);
  const [pendingFamilyByRow, setPendingFamilyByRow] = useState<Record<string, string>>({});
  const [itemPickerRowId, setItemPickerRowId] = useState<string | null>(null);
  const [itemPickerFilter, setItemPickerFilter] = useState('');
  const [editingNotesId, setEditingNotesId] = useState<string | null>(null);
  const [notesDraft, setNotesDraft] = useState('');

  function commitNotesInline(item: ManualItemRow) {
    const next = notesDraft.trim() || null;
    setEditingNotesId(null);
    if (next === (item.notes ?? null)) return;
    onItemEdit(item.id, {
      free_description: item.free_description ?? '',
      family_code: item.family_code,
      brand: item.brand,
      unit_symbol: item.unit_symbol,
      quantity_base: item.quantity_base,
      unit_price: item.unit_price,
      notes: next,
      // supplier_price_id omitido (undefined) → server preserva el pin actual.
    });
  }

  // ── Estado fila unificada de carga ─────────────────────────────────────────
  // rowFamId === '' → modo Manual; rowFamId !== '' → familia del catálogo elegida
  const [rowFamId,      setRowFamId]      = useState('');
  const [rowItemId,     setRowItemId]     = useState('');
  const [rowFamilyCode, setRowFamilyCode] = useState('');
  const [rowDesc,       setRowDesc]       = useState('');
  const [rowBrand,      setRowBrand]      = useState('');
  const [rowUnit,       setRowUnit]       = useState('');
  const [rowQty,        setRowQty]        = useState('1');
  const [rowPrice,      setRowPrice]      = useState('');
  const [rowNotes,      setRowNotes]      = useState('');
  // V1.2.4 — supplier_price_id pinneado por la selección oficial actual
  // (null = manual/sin pick). Se actualiza al elegir opción y se limpia
  // si el usuario tipea manualmente sobre marca/precio.
  const [rowSupplierPriceId, setRowSupplierPriceId] = useState<string | null>(null);
  // V2.6 — última opción oficial que el usuario aplicó (auto o pick explícito).
  // NO se limpia al tipear manual (sí rowSupplierPriceId). Sirve para que el
  // submit detecte "el usuario partió de un oficial y se desvió" → derivar.
  const [rowLastOfficialPickId, setRowLastOfficialPickId] = useState<string | null>(null);
  // Fase 2.B — pin de receta para fila de carga de compuesto. Null si el ítem
  // de la fila no es compuesto. Se setea en handleItemChange con la receta
  // default usable; el server action lo respeta tal cual.
  const [rowRecipeId, setRowRecipeId] = useState<string | null>(null);
  // Búsqueda textual tolerante dentro de la familia activa (Varios u otra).
  // Se limpia al cambiar de familia. Vacío = mostrar todo (orden natural).
  const [rowItemFilter, setRowItemFilter] = useState('');
  const [rowComboOpen,  setRowComboOpen]  = useState(false);
  const comboAnchorRef = useRef<HTMLDivElement>(null);
  // V1.2.2 — auto-flip arriba/abajo + max-height ajustada al viewport.
  // Antes el dropdown abría siempre hacia abajo y quedaba tapado por la barra
  // de Windows cuando el input estaba cerca del borde inferior. Ahora elegimos
  // el lado con más espacio y limitamos la altura al espacio disponible.
  type ComboPos = {
    placement: 'below' | 'above';
    top: number; left: number; width: number; maxHeight: number;
  };
  const [comboPos,      setComboPos]      = useState<ComboPos | null>(null);

  const computeComboPos = useCallback((): ComboPos | null => {
    const el = comboAnchorRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    // Si el anchor salió del viewport, no hay posición válida.
    if (rect.bottom < 0 || rect.top > window.innerHeight) return null;

    const desired   = 208;  // max-h-52 original (~13rem)
    const safeMargin = 8;   // gap mínimo al borde del viewport
    const spaceBelow = window.innerHeight - rect.bottom - safeMargin;
    const spaceAbove = rect.top - safeMargin;

    // Preferimos abajo si entra. Si no, abrimos arriba si hay más espacio ahí.
    // Si ninguno alcanza, abrimos en el lado más grande con altura cap.
    if (spaceBelow >= desired || spaceBelow >= spaceAbove) {
      return {
        placement: 'below',
        top:       rect.bottom + 2,
        left:      rect.left,
        width:     rect.width,
        maxHeight: Math.max(80, Math.min(desired, spaceBelow)),
      };
    }
    const maxHeight = Math.max(80, Math.min(desired, spaceAbove));
    return {
      placement: 'above',
      top:       rect.top - maxHeight - 2,
      left:      rect.left,
      width:     rect.width,
      maxHeight,
    };
  }, []);

  // Recalcula posición del dropdown en scroll/resize mientras está abierto.
  // Cierra si el anchor sale del viewport. Listeners pasivos → sin impacto en perf.
  useEffect(() => {
    if (!rowComboOpen) return;
    function update() {
      const p = computeComboPos();
      if (!p) { setRowComboOpen(false); return; }
      setComboPos(p);
    }
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update,  { passive: true });
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [rowComboOpen, computeComboPos]);

  // ── Handlers fila unificada ────────────────────────────────────────────────

  function handleFamChange(newFamId: string) {
    setRowFamId(newFamId);
    setRowItemId('');
    setRowItemFilter('');
    setRowComboOpen(false);
    // Mig 031: catalog_families ya no tiene code; el "family_code" del row
    // (texto libre asociado al budget_item) se autocompleta con el name.
    const fam = catalogData?.families.find((f) => f.id === newFamId);
    setRowFamilyCode(newFamId ? (fam?.name ?? '') : '');
    setRowDesc('');
    setRowBrand('');
    setRowUnit('');
    setRowPrice('');
    setRowSupplierPriceId(null);
    setRowLastOfficialPickId(null);
  }

  function handleItemChange(newItemId: string) {
    setRowItemId(newItemId);
    if (!newItemId) return;
    const item = catalogData?.items.find((i) => i.id === newItemId);
    if (!item) return;
    setRowDesc(item.designation);
    setRowUnit(item.unit_id ? (catalogData?.unitMap[item.unit_id] ?? '') : '');

    // Fase 2.B — composite path: setear pin de receta default, qty 1, sin
    // brand ni supplier_price_id. El precio es calculado, no editable.
    if (item.kind === 'composite') {
      const recipes = catalogData?.recipesByComposite?.[item.id] ?? [];
      const defaultRecipe = recipes.find((r) => r.is_default) ?? recipes[0] ?? null;
      // Fase 2.E (B6) — precarga: marca = nombre de la receta default; precio =
      // total computado de la receta (readonly, deriva de los componentes).
      const total = defaultRecipe ? (catalogData?.recipePricesById?.[defaultRecipe.id]?.total ?? null) : null;
      setRowBrand(defaultRecipe?.name ?? '');
      setRowPrice(total != null ? String(Math.round(total)) : '');
      setRowQty('1');
      setRowSupplierPriceId(null);
      setRowLastOfficialPickId(null);
      setRowRecipeId(defaultRecipe?.id ?? null);
      return;
    }

    // Simple path (legacy). Asegurar que rowRecipeId queda limpio.
    setRowRecipeId(null);

    // V1.2.4 — preferir opciones oficiales explícitas: default cheapest absoluto.
    // V2.5 — el precio guardado depende de la unidad de la fila: si la fila
    // está en unidad base, per_base_ars; si está en pack, net_price_ars.
    const options = catalogData?.officialOptionsByCatalogId?.[newItemId] ?? [];
    if (options.length > 0) {
      const cheapest = options[0]; // V2.2 sort: base-unit-variants primero, luego ASC
      const baseSym = item.unit_id ? (catalogData?.unitMap[item.unit_id] ?? null) : null;
      const targetUnit = baseSym ?? '';  // default rowUnit ya está en base
      setRowBrand(cheapest.brand ?? '');
      setRowPrice(String(Math.round(priceForRowUnit(cheapest, targetUnit, baseSym))));
      setRowSupplierPriceId(cheapest.id);
      setRowLastOfficialPickId(cheapest.id);
      return;
    }

    // Fallback (sin oficiales): bestPrices (manual_ot) o ítem provisional cross-typology.
    const bp = catalogData?.bestPrices[newItemId];
    const officialArs = comparableArs(bp, catalogData?.liveUsdRate);
    const needsRef = !bp || bp.brand == null || officialArs === null;
    const refItem = needsRef
      ? (allRevisionItems?.find(
          (ri) => ri.catalog_item_id === newItemId && (ri.brand || ri.unit_price != null),
        ) ?? null)
      : null;
    setRowBrand(bp?.brand ?? refItem?.brand ?? '');
    setRowPrice(
      officialArs !== null
        ? String(Math.round(officialArs))
        : refItem?.unit_price != null
          ? String(refItem.unit_price)
          : '',
    );
    // bp puede ser un manual_ot — NO es oficial pick, queda null.
    setRowSupplierPriceId(null);
    setRowLastOfficialPickId(null);
  }

  // Fase 2.E (B6) — cambiar la receta del compuesto en la fila de carga (antes
  // de "Agregar"): actualiza pin + marca (nombre receta) + precio (total) en vivo.
  function handleRowRecipeChange(recipeId: string) {
    setRowRecipeId(recipeId);
    const recipes = catalogData?.recipesByComposite?.[rowItemId] ?? [];
    const rec = recipes.find((r) => r.id === recipeId) ?? null;
    setRowBrand(rec?.name ?? '');
    const total = catalogData?.recipePricesById?.[recipeId]?.total ?? null;
    setRowPrice(total != null ? String(Math.round(total)) : '');
  }

  function resetRow() {
    setRowFamId(''); setRowItemId(''); setRowFamilyCode('');
    setRowDesc(''); setRowBrand(''); setRowUnit('');
    setRowQty('1'); setRowPrice(''); setRowNotes('');
    setRowItemFilter(''); setRowComboOpen(false);
    setRowSupplierPriceId(null);
    setRowLastOfficialPickId(null);
    setRowRecipeId(null);
  }

  // ── handleUnifiedAdd: 100% local-first ─────────────────────────────────
  // Validación rápida → arma `NewItemFields` → llama al padre → resetea fila
  // SIN esperar al server. El padre se encarga de pintar la draft row con
  // estado "saving" y reconciliar cuando vuelve la respuesta. Esta función
  // retorna en < 1 ms para poder cargar ítems en seguidilla.
  function handleUnifiedAdd() {
    setError(null);

    let fields: NewItemFields;

    if (rowFamId) {
      // Modo catálogo: familia seleccionada, ítem requerido
      if (!rowItemId) { setError('Seleccioná un ítem o elegí "— Manual —"'); return; }
      const item = catalogData?.items.find((i) => i.id === rowItemId);
      if (!item) { setError('Ítem no encontrado'); return; }
      const qtyNum = parseFloat((rowQty || '1').replace(',', '.'));
      const priceNum = rowPrice === '' ? null : parseFloat(rowPrice.replace(',', '.'));
      // V2.6 — detección de derivación al crear:
      // si el usuario partió de una opción oficial (rowLastOfficialPickId set)
      // pero ahora no hay pin (rowSupplierPriceId null), significa que tipeó
      // algo manual sobre marca/unidad/precio. Se trata como variante derivada
      // (mismo modelo que V1.2.1 en updateBudgetItem).
      const isDerived = !rowSupplierPriceId && !!rowLastOfficialPickId;
      fields = {
        free_description: rowDesc || item.designation,
        family_code:       rowFamilyCode || null,
        brand:             rowBrand || null,
        unit_symbol:       rowUnit || null,
        quantity_base:     Number.isFinite(qtyNum) ? qtyNum : 0,
        unit_price:        priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
        notes:             rowNotes || null,
        // Si es derivada: catalog_item_id null + derived_from_*.
        // Si no: linkea normalmente al catálogo con su supplier_price_id (o null si no hay).
        catalog_item_id:                  isDerived ? null         : item.id,
        supplier_price_id:                isDerived ? null         : rowSupplierPriceId,
        derived_from_catalog_item_id:     isDerived ? item.id      : null,
        derived_from_supplier_price_id:   isDerived ? rowLastOfficialPickId : null,
        // Fase 2.B — pin de receta para composites. Para simples queda null.
        recipe_id:                         item.kind === 'composite' ? rowRecipeId : null,
      };
    } else {
      // Modo manual
      if (!rowDesc.trim()) { setError('La designación es obligatoria'); return; }
      const qtyNum = parseFloat((rowQty || '0').replace(',', '.'));
      const priceNum = rowPrice === '' ? null : parseFloat(rowPrice.replace(',', '.'));
      fields = {
        free_description: rowDesc.trim(),
        family_code:       rowFamilyCode || null,
        brand:             rowBrand || null,
        unit_symbol:       rowUnit || null,
        quantity_base:     Number.isFinite(qtyNum) ? qtyNum : 0,
        unit_price:        priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
        notes:             rowNotes || null,
        catalog_item_id:   null,
        supplier_price_id: null,
      };
    }

    // Fire-and-forget: el padre dispara la action en background.
    onItemCreate(typologyId, subcategoryKey, fields);
    resetRow();
  }

  // ── Derived values ─────────────────────────────────────────────────────────

  // Familias asociadas a la categoría — fuente de verdad: catalog_subcategory_families
  // + catalog_families.category_id (Varios). Cada familia trae `categoryIds` ya armado
  // desde el loader, lo que permite que aparezcan familias recién creadas SIN ítems.
  const famOptions = catalogCategoryId
    ? (catalogData?.families.filter((f) => f.categoryIds.includes(catalogCategoryId)) ?? [])
    : (catalogData?.families ?? []);

  // Items filtered by selected family (or all items in category when no family).
  // Si hay rowItemFilter, aplicamos búsqueda textual tolerante (matchesQuery).
  // Fase 2.B: excluir compuestos sin recetas publicadas (no son seleccionables).
  const recipesByComposite = catalogData?.recipesByComposite ?? {};
  function isCompositeSelectable(i: { id: string; kind?: 'simple' | 'composite' }): boolean {
    if (i.kind !== 'composite') return true;
    return (recipesByComposite[i.id]?.length ?? 0) > 0;
  }
  const baseItems = (rowFamId
    ? (catalogData?.items.filter((i) => i.family_id === rowFamId) ?? [])
    : catalogCategoryId
      ? (catalogData?.items.filter((i) => i.category_id === catalogCategoryId) ?? [])
      : (catalogData?.items ?? []))
    .filter(isCompositeSelectable);
  const rowFilteredItems = rowItemFilter.trim()
    ? baseItems.filter((i) => matchesQuery(i.designation, rowItemFilter))
    : baseItems;

  // Price status for selected catalog item (shown inline in price cell)
  const rowSelItem = catalogData?.items.find((i) => i.id === rowItemId) ?? null;
  const rowBpData  = rowSelItem ? catalogData?.bestPrices[rowSelItem.id] : undefined;
  const rowStatus  = calcPriceStatus(rowBpData, catalogData?.liveUsdRate);

  // V2.3 — formatos oficiales disponibles para el ítem seleccionado (load row).
  // Mostramos chevron en Unidad solo si hay >1. Mostramos chevron en Marca solo
  // si hay >1 opción del formato seleccionado.
  const rowAllOptions = rowItemId
    ? (catalogData?.officialOptionsByCatalogId?.[rowItemId] ?? [])
    : [];
  const rowBaseUnitSymbol = rowSelItem?.unit_id
    ? (catalogData?.unitMap[rowSelItem.unit_id] ?? null)
    : null;
  const rowBaseUnitId = rowSelItem?.unit_id ?? null;
  const rowAvailableFormats = extractFormats(rowAllOptions, rowBaseUnitSymbol, rowBaseUnitId);
  // Opciones de marca filtradas por la unidad actual (rowUnit).
  // Si rowUnit no matchea ningún formato oficial → array vacío (modo manual).
  const rowBrandOptionsForUnit = rowAllOptions.filter((o) =>
    optionMatchesUnitSymbol(o, rowUnit, rowBaseUnitSymbol),
  );

  function handleRowPickFormat(f: FormatOption) {
    setRowUnit(f.unitSymbol);
    // Auto-pickear el menor precio de ESE formato.
    const candidates = rowAllOptions.filter((o) => optionMatchesFormat(o, f, rowBaseUnitId));
    if (candidates.length === 0) {
      setRowSupplierPriceId(null);
      return;
    }
    const cheap = candidates[0];
    setRowBrand(cheap.brand ?? '');
    // V2.5 — si el formato elegido es pack (no base), el unit_price del row
    // es el precio del PACK, no el equivalente per-base.
    setRowPrice(String(Math.round(priceForRowUnit(cheap, f.unitSymbol, rowBaseUnitSymbol))));
    setRowSupplierPriceId(cheap.id);
    setRowLastOfficialPickId(cheap.id);
  }

  // ── Á2.1 — helpers de los popovers de fila ─────────────────────────────────

  // Familia REAL de la fila: catalog_item → family_id; manuales por el nombre
  // guardado en family_code (si matchea una familia del catálogo).
  function realFamilyId(item: ManualItemRow): string | null {
    const ci = item.catalog_item_id
      ? catalogData?.items.find((c) => c.id === item.catalog_item_id)
      : null;
    if (ci?.family_id) return ci.family_id;
    if (item.family_code) {
      return catalogData?.families.find((f) => f.name === item.family_code)?.id ?? null;
    }
    return null;
  }
  // Familia EFECTIVA para el selector de ítems: la pendiente (ícono Fam.) o la real.
  function rowFamilyId(item: ManualItemRow): string | null {
    return pendingFamilyByRow[item.id] ?? realFamilyId(item);
  }

  // Elegir OTRO ítem del catálogo para una fila existente: conserva la cantidad
  // cargada y precarga unidad/marca/precio del nuevo ítem (misma precarga que
  // la fila de carga). Re-link explícito: el server valida y limpia
  // derived_from_* (elegir un ítem real del catálogo NO es derivación).
  function applyRowItemPick(row: ManualItemRow, targetId: string) {
    const target = catalogData?.items.find((i) => i.id === targetId);
    if (!target) return;
    const baseSym = target.unit_id ? (catalogData?.unitMap[target.unit_id] ?? '') : '';
    const options = catalogData?.officialOptionsByCatalogId?.[targetId] ?? [];
    let brand: string | null = null;
    let price: number | null = null;
    let pin: string | null = null;
    if (options.length > 0) {
      const cheapest = options[0];
      brand = cheapest.brand ?? null;
      price = Math.round(priceForRowUnit(cheapest, baseSym, baseSym || null));
      pin = cheapest.id;
    } else {
      const bp = catalogData?.bestPrices[targetId];
      const ars = comparableArs(bp, catalogData?.liveUsdRate);
      brand = bp?.brand ?? null;
      price = ars != null ? Math.round(ars) : null;
    }
    const famName = target.family_id
      ? (catalogData?.families.find((f) => f.id === target.family_id)?.name ?? null)
      : null;
    onItemEdit(row.id, {
      free_description: target.designation,
      family_code: famName ?? row.family_code,
      brand,
      unit_symbol: baseSym || null,
      quantity_base: row.quantity_base, // conserva la cantidad cargada
      unit_price: price,
      notes: row.notes,
      supplier_price_id: pin,
      catalog_item_id: targetId,
    });
    setPendingFamilyByRow((prev) => {
      if (!(row.id in prev)) return prev;
      const next = { ...prev };
      delete next[row.id];
      return next;
    });
    setItemPickerRowId(null);
  }

  const totalMultiplier = levelMultiplier * typologyMultiplier;

  const totalBase = items.reduce(
    (s, i) => s + i.quantity_base * (i.unit_price ?? 0),
    0
  );

  // ── "Varios" automático (V1.10) ────────────────────────────────────────────
  // Sólo aplica a secciones de costo material y cuando hay sección persistida.
  // Cálculo en pantalla: subtotalCategoría × variosPct. El % se guarda a nivel
  // sección (ver migración 017). En pantalla se muestra el % editable y el
  // monto resultante "base" (sin multiplicadores) y "aplicado" (con mult).
  const showVarios = costType === 'material' && sectionId != null;
  // localVariosPct: refleja el cambio optimísticamente sin forzar router.refresh().
  const [localVariosPct, setLocalVariosPct] = useState(variosPct);
  const variosBase = showVarios ? totalBase * (localVariosPct || 0) : 0;
  // B14 — el "Apl: $X" se removió de la fila Varios; el monto aplicado (con
  // multiplicadores) lo computan los totales en el padre. Acá sólo mostramos la
  // base, por lo que `variosApplied` ya no se calcula localmente.
  // Math.round evita artefactos de punto flotante (0.15*100 = 15.000…002)
  const [variosDraft, setVariosDraft] = useState<string>(
    String(Math.round(variosPct * 100))
  );
  const [variosPending, startVariosTransition] = useTransition();
  function commitVariosPct() {
    if (!sectionId) return;
    const raw = variosDraft.replace(',', '.');
    const num = parseFloat(raw);
    if (!Number.isFinite(num) || num < 0 || num > 100) return;
    const next = Math.round((num / 100) * 10000) / 10000;
    if (Math.abs(next - (localVariosPct || 0)) < 1e-6) return;
    startVariosTransition(async () => {
      const result = await updateSectionVariosPct(projectId, revisionId, sectionId, next);
      if (!result.error) {
        setLocalVariosPct(next); // local
        onVariosChanged(sectionId, next); // notifica al padre para totales globales
      }
    });
  }
  // Mismo dato en dos lugares (header de categoría + fila interna "Varios"):
  // un único elemento compartido garantiza que editar uno refleje el otro.
  const variosPctInput = (
    <span className="inline-flex items-center gap-0.5">
      <input
        type="text"
        inputMode="decimal"
        value={variosDraft}
        onChange={(e) => setVariosDraft(e.target.value)}
        onBlur={commitVariosPct}
        onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
        disabled={locked || variosPending}
        aria-label="Porcentaje Varios"
        title="Default 15% material — editable"
        className="w-12 rounded border border-line-2 bg-surface-2 px-1.5 py-0.5 text-xs leading-tight text-right text-fg focus:outline-none focus:ring-1 focus:ring-accent disabled:opacity-50"
      />
      <span className="text-[11px] text-muted">%</span>
    </span>
  );

  // ── handleEditSubmit: edit optimista ───────────────────────────────────
  // Lee los campos del form, arma EditItemPatch, dispara el handler del
  // padre y cierra la fila de edición sincrónicamente. La fila queda con
  // los nuevos valores aplicados localmente y un indicador "guardando…"
  // hasta que el server confirme. Si falla, el padre revierte y marca el
  // error inline.
  function handleEditSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingId) return;
    setEditError(null);
    const fd = new FormData(e.currentTarget);
    const desc = (fd.get('free_description') as string)?.trim() ?? '';
    if (!desc) { setEditError('La designación es obligatoria'); return; }
    const qtyRaw = (fd.get('quantity_base') as string) ?? '0';
    const priceRaw = (fd.get('unit_price') as string) ?? '';
    const qtyNum = parseFloat(qtyRaw.replace(',', '.'));
    const priceNum = priceRaw === '' ? null : parseFloat(priceRaw.replace(',', '.'));
    const patch: EditItemPatch = {
      free_description: desc,
      family_code:      ((fd.get('family_code') as string) ?? '').trim() || null,
      brand:            ((fd.get('brand')       as string) ?? '').trim() || null,
      unit_symbol:      ((fd.get('unit_symbol') as string) ?? '').trim() || null,
      quantity_base:    Number.isFinite(qtyNum) ? qtyNum : 0,
      unit_price:       priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
      notes:            ((fd.get('notes')       as string) ?? '').trim() || null,
      // V1.2.4 — supplier_price_id: opción oficial pinneada (o null si manual).
      // El server valida; si está vacío y criticalChanged sobre un oficial,
      // dispara derivación de V1.2.1.
      supplier_price_id: editSupplierPriceId,
    };
    onItemEdit(editingId, patch);
    setEditingId(null);
  }

  // ── handleDelete: delete optimista ─────────────────────────────────────
  // El ítem se quita inmediatamente de la lista. Si falla, el padre lo
  // restaura con marca de error.
  const { confirm, confirmModal } = useConfirmModal();
  async function handleDelete(itemId: string) {
    const ok = await confirm({
      title: 'Eliminar ítem',
      message: '¿Eliminar este ítem? Esta acción no se puede deshacer.',
      confirmLabel: 'Eliminar',
      danger: true,
    });
    if (!ok) return;
    onItemDelete(itemId);
  }

  // Ítems sin precio cargado en la sección (chip de faltantes del encabezado).
  const missingInSection = items.filter((i) => i.unit_price == null || i.unit_price === 0).length;

  return (
    // Sándwich: el cuerpo abierto va sobre gris OSCURO (bg-inset) para los ítems;
    // el header de categoría y la fila de carga son el gris CLARO (bg-surface-2),
    // los dos panes. COLAPSADA queda toda en gris claro (B8).
    <div
      className={`rounded-md border overflow-hidden transition-theme ${
        open ? 'border-line-2 bg-inset shadow-card' : 'border-line bg-surface-2'
      }`}
    >
      {confirmModal}
      {/* Header partido en botón (zona izquierda) + celda derecha clickeable:
          el % Varios editable no puede vivir dentro de un <button> (HTML
          inválido), así que la celda derecha toglea por onClick y el input
          corta la propagación. */}
      <div className="flex w-full items-stretch bg-surface-2 transition-theme hover:bg-row-hover">
        <button
          type="button"
          onClick={() => setOpen((p) => !p)}
          className="grid min-w-0 flex-1 grid-cols-[3px_1fr] items-center gap-2.5 px-3 py-2.5 text-left"
          aria-expanded={open}
        >
          <span
            className={`h-4 w-[3px] rounded ${open ? 'bg-accent' : 'bg-line-2'}`}
            style={open ? { boxShadow: 'var(--accent-glow)' } : undefined}
            aria-hidden
          />
          <span className="flex min-w-0 items-center gap-2.5">
            <span className={`truncate text-ui-heading font-semibold ${open ? 'text-fg' : 'text-muted'}`}>{subcategoryLabel}</span>
            <span className="shrink-0 text-ui-label text-faint">{items.length} ítems</span>
            {missingInSection > 0 && (
              <span className="shrink-0 inline-flex items-center gap-1 rounded-chip bg-warn-soft px-1.5 py-0.5 text-ui-label text-warn">
                <TriangleAlert size={12} strokeWidth={2} aria-hidden />
                {missingInSection} sin precio
              </span>
            )}
          </span>
        </button>
        {/* B10 — celda derecha de layout FIJO: % Varios (mismo dato que la fila
            interna) · label anclado · número de ancho fijo right-aligned
            tabular · chevron a x fija. Así el número y el chevron quedan
            alineados entre todas las secciones sin importar el largo del monto. */}
        <div
          className="flex shrink-0 cursor-pointer items-center gap-2 py-2.5 pr-3 text-ui-sm text-muted"
          onClick={() => setOpen((p) => !p)}
        >
          {showVarios && (
            <span
              className="inline-flex items-center gap-1"
              onClick={(e) => e.stopPropagation()}
            >
              <span className="text-faint">Varios</span>
              {variosPctInput}
            </span>
          )}
          <span className="text-faint">Subtotal</span>
          <span className="w-32 text-right font-semibold text-fg tabular-nums">{fmtPesos(totalBase + variosBase)}</span>
          <span className="flex w-4 items-center justify-center text-faint">
            {open ? <ChevronUp size={14} strokeWidth={2} aria-hidden /> : <ChevronDown size={14} strokeWidth={2} aria-hidden />}
          </span>
        </div>
      </div>

      {open && (
        <div className="bg-inset border-t border-line-2">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                {/* Encabezados de columna = mismo gris claro que el header de
                    categoría (pan superior del sándwich); los ítems van debajo
                    sobre el gris oscuro. */}
                <tr className="bg-surface-2 text-muted">
                  {TABLE_HEADERS.map((h) => (
                    <th
                      key={h}
                      className={`px-3 py-1.5 font-medium whitespace-nowrap ${
                        CENTER_ALIGN.has(h) ? 'text-center' : RIGHT_ALIGN.has(h) ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={TABLE_HEADERS.length}
                      className="px-3 py-4 text-center text-faint italic"
                    >
                      Sin ítems cargados.
                    </td>
                  </tr>
                ) : (
                  items.map((item, idx) => {
                    const qtyTotal = item.quantity_base * totalMultiplier;
                    const itemBase = item.quantity_base * (item.unit_price ?? 0);

                    // Detección de composite + familia viva — compartida entre
                    // modo edición y modo vista (Á2.1: la columna Fam. existe en ambos).
                    const catalogItemForRow = item.catalog_item_id
                      ? catalogData?.items.find((ci) => ci.id === item.catalog_item_id)
                      : null;
                    const isComposite = catalogItemForRow?.kind === 'composite';
                    // §8 (campos vivos) — family_code en vivo para ítems vinculados
                    // al catálogo: catalog_item_id → family_id → families.name. La
                    // copia en budget_items.family_code queda solo como fallback
                    // para ítems libres (sin catalog_item_id). Coherente con
                    // buildAnalysisRows / panel de Análisis.
                    const liveFamilyName = catalogItemForRow?.family_id
                      ? (catalogData?.families.find((f) => f.id === catalogItemForRow.family_id)?.name ?? null)
                      : null;
                    const displayFamilyCode = liveFamilyName ?? item.family_code;
                    const isTempItem = item.id.startsWith('temp-');

                    // ── Modo edición ──────────────────────────────────────────
                    if (editingId === item.id) {
                      // Para items composite, los campos designación, marca,
                      // unidad y precio NO son editables desde el cómputo (la
                      // composición es la fuente de verdad). Renderizamos una
                      // variante de la fila de edit con inputs hidden para
                      // preservar los valores actuales y texto plano para
                      // comunicar al usuario que esos campos vienen de la
                      // receta. Mantenemos editables: cantidad y observación.
                      // Para cambiar de composición, el RecipeSelectorInline
                      // en la celda Marca de la fila normal es el único
                      // punto válido.
                      if (isComposite) {
                        return (
                          <tr key={item.id} className="border-t border-line bg-warn-soft">
                            <td className="px-3 py-2 text-left tabular-nums text-faint whitespace-nowrap">
                              {String(idx + 1).padStart(2, '0')}
                            </td>
                            {/* Fam.: ícono con tooltip (Á2.1) + hidden que preserva el valor */}
                            <td className="px-1.5 py-2 text-center">
                              <input form={editFormId} name="family_code" type="hidden" value={item.family_code ?? ''} />
                              <HoverTooltip label={displayFamilyCode ?? 'Sin familia'}>
                                <span className="inline-flex" aria-label={`Familia: ${displayFamilyCode ?? '—'}`}>
                                  <Folder size={15} strokeWidth={2} className="text-faint" aria-hidden />
                                </span>
                              </HoverTooltip>
                            </td>
                            {/* Designación: read-only + hidden + nota */}
                            <td className="px-3 py-2 text-fg">
                              <div className="truncate">{item.free_description || '—'}</div>
                              <div className="text-[10px] text-accent-ink mt-0.5">
                                Composición · cambiá componentes en Ítems compuestos
                              </div>
                              <input form={editFormId} name="free_description" type="hidden" value={item.free_description ?? ''} />
                            </td>
                            {/* Cantidad: editable */}
                            <td className="px-2 py-1.5 text-right">
                              <input form={editFormId} name="quantity_base" type="text" inputMode="decimal"
                                aria-label="Cantidad"
                                defaultValue={String(item.quantity_base)}
                                className="w-24 rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-accent" />
                            </td>
                            {/* Unidad: read-only + hidden */}
                            <td className="px-3 py-2 text-fg">
                              {item.unit_symbol || '—'}
                              <input form={editFormId} name="unit_symbol" type="hidden" value={item.unit_symbol ?? ''} />
                            </td>
                            {/* Marca: read-only + hidden (la composición resuelve la marca por componente) */}
                            <td className="px-3 py-2 text-faint italic text-[11px]">
                              —
                              <input form={editFormId} name="brand" type="hidden" value={item.brand ?? ''} />
                            </td>
                            {/* Precio: read-only + hidden (lo recalcula compute_recipe_unit_price) */}
                            <td className="px-3 py-2 text-right text-fg whitespace-nowrap">
                              {fmtPesos(item.unit_price)}
                              <input form={editFormId} name="unit_price" type="hidden" value={item.unit_price ?? ''} />
                            </td>
                            <td className="px-3 py-2 text-right text-faint text-xs">—</td>
                            {/* Observación: editable */}
                            <td className="px-2 py-1.5">
                              <input form={editFormId} name="notes" type="text" maxLength={300}
                                aria-label="Observación"
                                defaultValue={item.notes ?? ''}
                                className="w-full rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent" />
                            </td>
                            <td className="px-2 py-1.5 whitespace-nowrap">
                              <button form={editFormId} type="submit"
                                className="rounded bg-cta-bg border border-cta-border px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110 transition-theme mr-1">
                                Guardar
                              </button>
                              <button type="button" onClick={() => { setEditingId(null); setEditError(null); }}
                                className="text-[10px] text-muted hover:text-fg transition-theme">
                                Cancelar
                              </button>
                            </td>
                          </tr>
                        );
                      }
                      return (
                        <tr key={item.id} className="border-t border-line bg-warn-soft">
                          <td className="px-3 py-2 text-left tabular-nums text-faint whitespace-nowrap">
                            {String(idx + 1).padStart(2, '0')}
                          </td>
                          {/* Á2.1 — familia y designación NO tipeables: hidden que
                              preservan el valor. Se cambian desde la fila en modo
                              vista (ícono Fam. / click en designación), no acá. */}
                          <td className="px-1.5 py-2 text-center">
                            <input form={editFormId} name="family_code" type="hidden" value={item.family_code ?? ''} />
                            <HoverTooltip label={displayFamilyCode ?? 'Sin familia'}>
                              <span className="inline-flex" aria-label={`Familia: ${displayFamilyCode ?? '—'}`}>
                                <Folder size={15} strokeWidth={2} className="text-faint" aria-hidden />
                              </span>
                            </HoverTooltip>
                          </td>
                          <td className="px-3 py-2 text-fg">
                            <input form={editFormId} name="free_description" type="hidden" value={item.free_description ?? ''} />
                            <div className="max-w-[22rem] truncate" title={item.free_description ?? '—'}>
                              {item.free_description || '—'}
                            </div>
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input form={editFormId} name="quantity_base" type="text" inputMode="decimal"
                              aria-label="Cantidad"
                              defaultValue={String(item.quantity_base)}
                              className="w-24 rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-accent" />
                          </td>
                          <td className="px-2 py-1.5">
                            {/* V2.3 — selector inline de unidad/formato oficial. */}
                            {(() => {
                              const editAllOptions = item.catalog_item_id
                                ? (catalogData?.officialOptionsByCatalogId?.[item.catalog_item_id] ?? [])
                                : [];
                              const editBaseUnitSymbol = item.catalog_item_id
                                ? (catalogData?.items.find((ci) => ci.id === item.catalog_item_id)?.unit_id
                                    ? (catalogData?.unitMap[catalogData.items.find((ci) => ci.id === item.catalog_item_id)!.unit_id!] ?? null)
                                    : null)
                                : null;
                              const editBaseUnitId = item.catalog_item_id
                                ? (catalogData?.items.find((ci) => ci.id === item.catalog_item_id)?.unit_id ?? null)
                                : null;
                              const editFormats = extractFormats(editAllOptions, editBaseUnitSymbol, editBaseUnitId);
                              return (
                                <UnitSelectorInline
                                  value={editUnit}
                                  onManualChange={(v) => {
                                    setEditUnit(v);
                                    if (editSupplierPriceId) setEditSupplierPriceId(null);
                                    // Á2.1 — cambiar la unidad invalida el precio (el
                                    // precio pertenecía a la otra unidad): se limpia y
                                    // el ítem queda para nueva solicitud de precio.
                                    if (v.trim().toLowerCase() !== (item.unit_symbol ?? '').trim().toLowerCase()) {
                                      setEditPrice('');
                                    }
                                  }}
                                  formats={editFormats}
                                  onPickFormat={(f) => {
                                    setEditUnit(f.unitSymbol);
                                    const candidates = editAllOptions.filter((o) => optionMatchesFormat(o, f, editBaseUnitId));
                                    if (candidates.length > 0) {
                                      const cheap = candidates[0];
                                      setEditBrand(cheap.brand ?? '');
                                      // V2.5 — precio según unidad elegida.
                                      setEditPrice(String(Math.round(priceForRowUnit(cheap, f.unitSymbol, editBaseUnitSymbol))));
                                      setEditSupplierPriceId(cheap.id);
                                    } else {
                                      setEditSupplierPriceId(null);
                                      // Á2.1 — formato sin opciones oficiales: el precio
                                      // previo pertenecía a otra unidad → se limpia.
                                      if (f.unitSymbol.trim().toLowerCase() !== (item.unit_symbol ?? '').trim().toLowerCase()) {
                                        setEditPrice('');
                                      }
                                    }
                                  }}
                                  form={editFormId}
                                  name="unit_symbol"
                                />
                              );
                            })()}
                          </td>
                          <td className="px-2 py-1.5">
                            {/* V2.3 — marca filtrada al formato/unidad actual. */}
                            {(() => {
                              const editAllOptions = item.catalog_item_id
                                ? (catalogData?.officialOptionsByCatalogId?.[item.catalog_item_id] ?? [])
                                : [];
                              const editBaseUnitSymbol = item.catalog_item_id
                                ? (catalogData?.items.find((ci) => ci.id === item.catalog_item_id)?.unit_id
                                    ? (catalogData?.unitMap[catalogData.items.find((ci) => ci.id === item.catalog_item_id)!.unit_id!] ?? null)
                                    : null)
                                : null;
                              const editBrandOptions = editAllOptions.filter((o) =>
                                optionMatchesUnitSymbol(o, editUnit, editBaseUnitSymbol),
                              );
                              return (
                                <BrandSelectorInline
                                  value={editBrand}
                                  onManualChange={(v) => {
                                    setEditBrand(v);
                                    if (editSupplierPriceId) setEditSupplierPriceId(null);
                                  }}
                                  options={editBrandOptions}
                                  onPickOption={(o) => {
                                    setEditBrand(o.brand ?? '');
                                    // V2.5 — precio según editUnit vs pack del oficial.
                                    setEditPrice(String(Math.round(priceForRowUnit(o, editUnit, editBaseUnitSymbol))));
                                    setEditSupplierPriceId(o.id);
                                  }}
                                  form={editFormId}
                                  name="brand"
                                />
                              );
                            })()}
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input form={editFormId} name="unit_price" type="text" inputMode="decimal"
                              aria-label="Precio unit."
                              value={editPrice}
                              onChange={(e) => {
                                setEditPrice(e.target.value);
                                if (editSupplierPriceId) setEditSupplierPriceId(null);
                              }}
                              placeholder="—"
                              className="w-28 rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-accent" />
                          </td>
                          <td className="px-2 py-1.5 text-right text-faint text-xs">—</td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="notes" type="text" maxLength={300}
                              aria-label="Observación"
                              defaultValue={item.notes ?? ''}
                              className="w-full rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-accent" />
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <button form={editFormId} type="submit"
                              className="rounded bg-cta-bg border border-cta-border px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110 transition-theme mr-1">
                              Guardar
                            </button>
                            <button type="button" onClick={() => { setEditingId(null); setEditError(null); }}
                              className="text-[10px] text-muted hover:text-fg transition-theme">
                              Cancelar
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    // ── Modo vista ────────────────────────────────────────────
                    // Draft state visual:
                    //  · saving → opacidad reducida + "guardando…" en celda Acciones.
                    //  · failed → row con tinte rojo + reintentar/descartar.
                    const isDraftSaving = item.__draftStatus === 'saving';
                    const isDraftFailed = item.__draftStatus === 'failed';
                    const rowCls = isDraftFailed
                      ? 'border-t border-neg bg-neg-soft'
                      : isDraftSaving
                      ? 'border-t border-line opacity-60'
                      : 'border-t border-line';

                    // Fase 2.B — datos derivados del composite.
                    const compositeRecipes = isComposite && item.catalog_item_id
                      ? (catalogData?.recipesByComposite?.[item.catalog_item_id] ?? [])
                      : [];
                    const pinnedRecipe = item.recipe_id
                      ? compositeRecipes.find((r) => r.id === item.recipe_id) ?? null
                      : null;
                    const recipePrice = item.recipe_id
                      ? catalogData?.recipePricesById?.[item.recipe_id] ?? null
                      : null;
                    // Fase 2.D — fecha del snapshot si la revisión está congelada.
                    const snapshotAt = item.recipe_id
                      ? catalogData?.snapshotMetaByRecipe?.[item.recipe_id]?.snapshotted_at ?? null
                      : null;
                    // Á2.1 — gadgets de fila: sólo filas reales, desbloqueadas y
                    // simples (los compuestos cambian por selector de receta o
                    // alta/baja; su designación conserva el tooltip de cascada).
                    const canPickRow = !locked && !isComposite && !isTempItem && !isDraftSaving && !!catalogData;
                    const pendingFamId = pendingFamilyByRow[item.id] ?? null;
                    const pendingFamName = pendingFamId
                      ? (catalogData?.families.find((f) => f.id === pendingFamId)?.name ?? null)
                      : null;
                    const famTooltip = pendingFamName && pendingFamName !== displayFamilyCode
                      ? `${displayFamilyCode ?? '—'} → ${pendingFamName} (elegí ítem)`
                      : (displayFamilyCode ?? 'Sin familia');
                    return (
                      <tr key={item.id} className={rowCls}>
                        {/* # de ítem. Pegado a la izquierda. */}
                        <td className="px-3 py-1.5 text-left tabular-nums text-faint whitespace-nowrap">
                          {String(idx + 1).padStart(2, '0')}
                        </td>
                        {/* Á2.1 — Fam.: columna mínima de ícono. Tooltip = nombre
                            completo de la familia; click → dropdown para cambiarla. */}
                        <td className="px-1.5 py-1.5 text-center">
                          <HoverTooltip label={famTooltip}>
                            <button
                              type="button"
                              disabled={!canPickRow}
                              onClick={(e) => {
                                setPopAnchor(e.currentTarget);
                                setItemPickerRowId(null);
                                setEditingNotesId(null);
                                setFamPickerRowId(item.id);
                              }}
                              aria-label={`Familia: ${famTooltip}`}
                              className="inline-flex rounded p-0.5 transition-theme enabled:hover:bg-raise disabled:cursor-default"
                            >
                              <Folder
                                size={15}
                                strokeWidth={2}
                                className={pendingFamName ? 'text-accent-ink' : 'text-faint'}
                                aria-hidden
                              />
                            </button>
                          </HoverTooltip>
                        </td>
                        <td className="px-3 py-1.5 text-fg">
                          {isComposite ? (
                            <CompositeDesignationCell
                              designation={item.free_description ?? '—'}
                              recipeName={pinnedRecipe?.name ?? '—'}
                              authorRole={pinnedRecipe?.created_by_role ?? 'ot'}
                              components={recipePrice?.components_resolved ?? []}
                              snapshotAt={snapshotAt}
                            />
                          ) : (
                            // Á2.1 — designación NO tipeable: click → dropdown con
                            // los ítems de la familia activa (conserva la cantidad).
                            <button
                              type="button"
                              disabled={!canPickRow}
                              onClick={(e) => {
                                setPopAnchor(e.currentTarget);
                                setFamPickerRowId(null);
                                setEditingNotesId(null);
                                setItemPickerFilter('');
                                setItemPickerRowId(item.id);
                              }}
                              title={`${item.free_description ?? '—'}${displayFamilyCode ? ` (${displayFamilyCode})` : ''}`}
                              className="block w-full max-w-[22rem] truncate text-left transition-theme enabled:hover:text-accent-ink disabled:cursor-default"
                            >
                              {item.free_description || '—'}
                            </button>
                          )}
                          {isDraftFailed && item.__draftError && (
                            <div className="text-[10px] text-neg mt-0.5">
                              ✕ {item.__draftError}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right text-fg whitespace-nowrap">
                          {editingQtyId === item.id ? (
                            <input
                              autoFocus
                              onFocus={(e) => e.target.select()}
                              type="text"
                              inputMode="decimal"
                              value={qtyDraft}
                              onChange={(e) => setQtyDraft(e.target.value)}
                              onKeyDown={(e) => {
                                if (e.key === 'Enter') (e.target as HTMLInputElement).blur();
                                if (e.key === 'Escape') { setQtyDraft(String(item.quantity_base)); setEditingQtyId(null); }
                              }}
                              onBlur={() => commitQtyInline(item)}
                              aria-label="Cantidad"
                              className="w-20 rounded border border-line-2 bg-surface-2 px-2 py-1 text-xs text-right text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                            />
                          ) : (
                            <button
                              type="button"
                              disabled={locked}
                              onClick={() => { setQtyDraft(String(item.quantity_base)); setEditingQtyId(item.id); }}
                              title={locked ? `En obra: ${fmtNum(qtyTotal)}` : `En obra: ${fmtNum(qtyTotal)} — clic para editar`}
                              className="tabular-nums transition-theme hover:text-accent-ink disabled:cursor-default"
                            >
                              {fmtNum(item.quantity_base)}
                            </button>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-fg">{item.unit_symbol || '—'}</td>
                        <td className="px-3 py-1.5 text-fg">
                          {isComposite ? (
                            <RecipeSelectorInline
                              currentRecipeId={item.recipe_id ?? null}
                              recipes={compositeRecipes}
                              onPickRecipe={(rid) => onItemRecipeChange?.(item.id, rid)}
                            />
                          ) : (
                            <div className="max-w-[8rem] truncate" title={item.brand ?? ''}>{item.brand || '—'}</div>
                          )}
                        </td>
                        <td className="px-3 py-1.5 text-right whitespace-nowrap">
                          {(() => {
                            // Sutilizar precio si no es oficial: gris suave + punto ámbar.
                            // Detalle completo del estado vive en el panel "Análisis".
                            // Fase 2.D.2 — los compuestos no tienen supplier_price propio:
                            // su price_state se deriva de los componentes resueltos
                            // (en vivo para borrador/aprobada, del snapshot para
                            // enviada/aceptada). Es "oficial" sólo si TODOS los
                            // componentes están en oficial; si alguno falta o es
                            // manual/proyectado/sugerido, se sutiliza.
                            let isOfficial: boolean;
                            if (isComposite) {
                              const comps = recipePrice?.components_resolved ?? [];
                              isOfficial =
                                comps.length > 0 &&
                                comps.every((c) => c.price_state === 'oficial');
                            } else {
                              // El estado se deriva del precio PINEADO REAL del
                              // budget_item (supplier_price_id), no de
                              // bestPrices[catalog_item_id] — que es undefined para
                              // ítems derivados/manuales (catalog_item_id null) y los
                              // dejaba en cursiva aunque Compras hubiera cargado el
                              // oficial (CASO A). Coherente con el panel de Análisis,
                              // que también resuelve por el pin real.
                              //
                              // NO usamos derived_from_supplier_price_id: un derivado
                              // (marca/precio modificados en la precarga) es una
                              // modificación manual → Manual OT hasta que Compras cargue
                              // ESA marca como oficial (lo que recién ahí setea un
                              // supplier_price_id real). Mirar derived_from lo pintaría
                              // oficial por derivar de uno, que es justo lo que NO debe.
                              // Fallback a bestPrices cuando no hay pin (catalogado sin
                              // elegir opción explícita).
                              const pinId = item.supplier_price_id ?? null;
                              const pinnedSource = pinId ? catalogData?.supplierPriceSourceById?.[pinId] : undefined;
                              const bp = item.catalog_item_id
                                ? catalogData?.bestPrices[item.catalog_item_id]
                                : undefined;
                              isOfficial = pinnedSource
                                ? pinnedSource === 'oficial'
                                : (!!bp && (bp.source ?? 'oficial') === 'oficial');
                            }
                            const hasPrice = item.unit_price != null;
                            const cls = !hasPrice
                              ? 'text-faint'
                              : isOfficial
                                ? 'text-fg'
                                : 'text-muted italic';
                            return (
                              <span className={`${cls} inline-flex items-center gap-1`}>
                                {fmtPesos(item.unit_price)}
                                {hasPrice && !isOfficial && (
                                  <span
                                    title="Precio no oficial — ver Solicitud de precio"
                                    className="inline-block h-1.5 w-1.5 rounded-full bg-warn"
                                  />
                                )}
                              </span>
                            );
                          })()}
                        </td>
                        <td className="px-3 py-1.5 text-right font-medium text-fg whitespace-nowrap">
                          {item.unit_price == null ? '—' : fmtPesos(itemBase)}
                        </td>
                        {/* Observación = ícono (no estira la fila); el texto al hover.
                            Á2.1 — click directo sobre la celda → editor inline. */}
                        <td className="px-3 py-1.5 text-center">
                          <button
                            type="button"
                            disabled={locked || isTempItem || isDraftSaving}
                            onClick={(e) => {
                              setPopAnchor(e.currentTarget);
                              setFamPickerRowId(null);
                              setItemPickerRowId(null);
                              setNotesDraft(item.notes ?? '');
                              setEditingNotesId(item.id);
                            }}
                            title={item.notes ?? 'Agregar observación'}
                            aria-label={item.notes ? 'Editar observación' : 'Agregar observación'}
                            className="inline-flex rounded p-0.5 transition-theme enabled:hover:bg-raise disabled:cursor-default"
                          >
                            <StickyNote
                              size={15}
                              strokeWidth={2}
                              className={item.notes ? 'text-accent-ink' : 'text-faint/40'}
                              aria-hidden
                            />
                          </button>
                        </td>
                        <td className="px-3 py-1.5 whitespace-nowrap">
                          {isDraftSaving ? (
                            <span className="text-[10px] text-faint italic">guardando…</span>
                          ) : isDraftFailed && isTempItem ? (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => onItemRetryCreate(item.id)}
                                className="text-[10px] text-warn hover:brightness-110 font-medium transition-theme">
                                Reintentar
                              </button>
                              <button type="button"
                                onClick={() => onItemDiscardDraft(item.id)}
                                className="text-[10px] text-muted hover:text-fg transition-theme">
                                Descartar
                              </button>
                            </div>
                          ) : isDraftFailed ? (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => onItemDismissError(item.id)}
                                className="text-[10px] text-muted hover:text-fg transition-theme">
                                Cerrar error
                              </button>
                            </div>
                          ) : !locked ? (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => {
                                  setEditingId(item.id);
                                  setEditError(null);
                                  // V1.2.4 — estado controlado para selector de
                                  // marca/precio + pin actual.
                                  // V2.3 — también unit (controlled).
                                  setEditBrand(item.brand ?? '');
                                  setEditPrice(item.unit_price != null ? String(item.unit_price) : '');
                                  setEditUnit(item.unit_symbol ?? '');
                                  setEditSupplierPriceId(item.supplier_price_id ?? null);
                                }}
                                className="text-[10px] text-faint hover:text-fg transition-theme">
                                Editar
                              </button>
                              <button type="button"
                                onClick={() => handleDelete(item.id)}
                                className="text-[10px] text-neg hover:brightness-110 transition-theme">
                                Eliminar
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })
                )}

                {/* ── Fila "Varios" automática — B2: es un ítem más, sin resalte
                    verde (mismo color que las filas normales). ──────────────── */}
                {showVarios && (
                  <tr className="border-t border-line">
                    <td className="px-3 py-1.5 text-muted italic whitespace-nowrap">—</td>
                    <td className="px-1.5 py-1.5 text-center text-faint">—</td>
                    <td className="px-3 py-1.5 text-fg">
                      Varios
                    </td>
                    <td className="px-3 py-1.5 text-faint italic">—</td>
                    <td className="px-3 py-1.5 text-faint italic">—</td>
                    <td className="px-3 py-1.5 text-right text-faint">—</td>
                    <td className="px-3 py-1.5 text-right">
                      {variosPctInput}
                    </td>
                    {/* B14 — sólo el monto base; el "Apl: $X" se removió de la UI.
                        variosApplied sigue calculándose para los totales. */}
                    <td className="px-3 py-1.5 text-right font-medium text-fg whitespace-nowrap">
                      {variosBase > 0 ? fmtPesos(variosBase) : '—'}
                    </td>
                    {/* Obs.: igual que un ítem normal (no infla el renglón). La
                        pista "15% editable" vive en el title del input del %. */}
                    <td className="px-3 py-1.5 text-center text-faint">—</td>
                    <td className="px-3 py-1.5" />
                  </tr>
                )}

                {/* ── Fila unificada de carga ─────────────────────────────── */}
                {!locked && (
                  <tr className="border-t border-line-2 bg-surface-2">

                    {/* Código / Familia — selector compacto (angosto). Abarca las
                        columnas # + Fam. (Á2.1): la Designación arranca en el mismo
                        x que en las filas de ítem. */}
                    <td className="px-2 py-1.5" colSpan={2}>
                      {catalogData ? (
                        <>
                          <select
                            value={rowFamId}
                            onChange={(e) => handleFamChange(e.target.value)}
                            aria-label="Código / Familia"
                            className="w-20 rounded border border-line-2 bg-inset px-1.5 py-1 text-xs text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                          >
                            <option value="">Manual</option>
                            {famOptions.map((f) => (
                              <option key={f.id} value={f.id}>{f.name}</option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <input
                          value={rowFamilyCode}
                          onChange={(e) => setRowFamilyCode(e.target.value)}
                          maxLength={50}
                          placeholder="—"
                          aria-label="Código / Familia"
                          className={IN_S}
                        />
                      )}
                    </td>

                    {/* Designación / Ítem */}
                    <td className="px-2 py-1.5 min-w-[180px]">
                      {catalogData && rowFamId ? (
                        <div className="relative" ref={comboAnchorRef}>
                          <input
                            type="text"
                            value={rowComboOpen
                              ? rowItemFilter
                              : (rowItemId ? (catalogData.items.find((i) => i.id === rowItemId)?.designation ?? '') : '')}
                            onChange={(e) => { setRowItemFilter(e.target.value); if (!rowComboOpen) setRowComboOpen(true); }}
                            onFocus={() => {
                              // Calcular posición ANTES de abrir para evitar flash
                              // en el primer render. El useEffect mantiene la posición
                              // al hacer scroll/resize.
                              const p = computeComboPos();
                              if (p) setComboPos(p);
                              setRowComboOpen(true);
                            }}
                            onClick={() => {
                              // V1.2.3 — si el input ya tiene foco (post-selección),
                              // un click no dispara onFocus → el dropdown no reabre.
                              // Reabrimos explícitamente desde click también.
                              if (!rowComboOpen) {
                                const p = computeComboPos();
                                if (p) setComboPos(p);
                                setRowComboOpen(true);
                              }
                            }}
                            onBlur={() => setTimeout(() => setRowComboOpen(false), 150)}
                            placeholder="Buscar ítem…"
                            aria-label="Designación"
                            className={IN_S}
                          />
                          {rowComboOpen && comboPos && createPortal(
                            <div
                              className="fixed z-[9999] overflow-y-auto rounded border border-line bg-surface shadow-lg min-w-[26rem]"
                              style={{
                                top:       comboPos.top,
                                left:      comboPos.left,
                                width:     comboPos.width,
                                maxHeight: comboPos.maxHeight,
                              }}
                            >
                              {rowFilteredItems.length === 0 ? (
                                <div className="px-3 py-2 text-[11px] text-faint italic">Sin coincidencias</div>
                              ) : (
                                rowFilteredItems.map((i) => {
                                  const isComposite = i.kind === 'composite';
                                  const recipes = isComposite ? (recipesByComposite[i.id] ?? []) : [];
                                  const defaultRecipe = recipes.find((r) => r.is_default) ?? recipes[0];
                                  const showRecipeName = recipes.length > 1 && !!defaultRecipe;
                                  return (
                                    <button
                                      key={i.id}
                                      type="button"
                                      title={i.designation}
                                      onMouseDown={(e) => {
                                        e.preventDefault();
                                        handleItemChange(i.id);
                                        setRowComboOpen(false);
                                      }}
                                      className="w-full text-left px-3 py-2.5 text-xs hover:bg-row-hover text-fg border-b border-line last:border-0 truncate flex items-center gap-2"
                                    >
                                      {isComposite && (
                                        <Stack2Icon className="w-3.5 h-3.5 shrink-0 text-accent-ink" />
                                      )}
                                      <span className="truncate">
                                        {i.designation}
                                        {showRecipeName && (
                                          <span className="text-muted"> ({defaultRecipe!.name})</span>
                                        )}
                                      </span>
                                    </button>
                                  );
                                })
                              )}
                            </div>,
                            document.body
                          )}
                        </div>
                      ) : (
                        <input
                          value={rowDesc}
                          onChange={(e) => setRowDesc(e.target.value)}
                          maxLength={300}
                          placeholder="Designación *"
                          aria-label="Designación"
                          className={IN_S}
                        />
                      )}
                    </td>

                    {/* Cantidad */}
                    <td className="px-2 py-1.5 text-right">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={rowQty}
                        onChange={(e) => setRowQty(e.target.value)}
                        aria-label="Cantidad"
                        className="w-24 rounded border border-line-2 bg-inset px-2 py-1 text-xs text-right text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                      />
                    </td>

                    {/* Unidad — V2.3: selector inline con formatos oficiales del ítem. */}
                    <td className="px-2 py-1.5">
                      <UnitSelectorInline
                        value={rowUnit}
                        onManualChange={(v) => {
                          setRowUnit(v);
                          // Tipeo manual de unidad → rompe pin oficial.
                          if (rowSupplierPriceId) setRowSupplierPriceId(null);
                        }}
                        formats={rowAvailableFormats}
                        onPickFormat={handleRowPickFormat}
                      />
                    </td>

                    {/* Marca — V2.3: filtrada al formato/unidad. Fase 2.E (B6):
                        para compuestos, selector de composición (= "marca") con
                        las recetas publicadas; al cambiar, precio/marca en vivo. */}
                    <td className="px-2 py-1.5">
                      {rowSelItem?.kind === 'composite' ? (
                        (() => {
                          const recs = catalogData?.recipesByComposite?.[rowItemId] ?? [];
                          if (recs.length > 1) {
                            return (
                              <select
                                value={rowRecipeId ?? ''}
                                onChange={(e) => handleRowRecipeChange(e.target.value)}
                                className={SEL_S}
                                data-testid="row-recipe-selector"
                              >
                                {recs.map((r) => (
                                  <option key={r.id} value={r.id}>{r.name}{r.is_default ? ' (default)' : ''}</option>
                                ))}
                              </select>
                            );
                          }
                          return (
                            <span className="inline-flex items-center gap-1 text-xs text-muted">
                              <Stack2Icon className="w-3 h-3 text-accent-ink shrink-0" />
                              {rowBrand || '—'}
                            </span>
                          );
                        })()
                      ) : (
                        <BrandSelectorInline
                          value={rowBrand}
                          onManualChange={(v) => {
                            setRowBrand(v);
                            // V1.2.4 — tipeo manual rompe el pin oficial.
                            if (rowSupplierPriceId) setRowSupplierPriceId(null);
                          }}
                          options={rowBrandOptionsForUnit}
                          onPickOption={(o) => {
                            setRowBrand(o.brand ?? '');
                            // V2.5 — precio según la unidad de la fila: si rowUnit
                            // coincide con el pack del oficial, usar net_price_ars
                            // (precio del pack); si está en base, per_base_ars.
                            setRowPrice(String(Math.round(priceForRowUnit(o, rowUnit, rowBaseUnitSymbol))));
                            setRowSupplierPriceId(o.id);
                            setRowLastOfficialPickId(o.id);
                          }}
                        />
                      )}
                    </td>

                    {/* Precio unit. — simple: auto-completado editable.
                        Fase 2.E (B6): compuesto: total de la receta, readonly.
                        B13: celda `relative` para anclar la etiqueta de madurez
                        en `absolute` (Proyectado/Sugerido). Ahora INLINE a la
                        derecha del input —hacia Total base—, no apilada debajo;
                        el `absolute` mantiene el input alineado con la columna y
                        no empuja alto ni ancho. */}
                    <td className="relative px-2 py-1.5 text-right">
                      {rowSelItem?.kind === 'composite' ? (
                        <input
                          type="text"
                          value={rowPrice}
                          readOnly
                          title="Precio derivado de la composición (se calcula desde los componentes)"
                          aria-label="Precio unit."
                          className="w-28 rounded border border-line bg-inset px-2 py-1 text-xs text-right text-muted cursor-not-allowed"
                          data-testid="row-composite-price"
                        />
                      ) : (
                        <input
                          type="text"
                          inputMode="decimal"
                          value={rowPrice}
                          onChange={(e) => {
                            setRowPrice(e.target.value);
                            // V1.2.4 — tipeo manual de precio rompe el pin oficial.
                            if (rowSupplierPriceId) setRowSupplierPriceId(null);
                          }}
                          placeholder="0.00"
                          aria-label="Precio unit."
                          className="w-28 rounded border border-line-2 bg-inset px-2 py-1 text-xs text-right text-fg focus:outline-none focus:ring-1 focus:ring-accent"
                        />
                      )}
                      {rowSelItem && rowSelItem.kind !== 'composite' && rowStatus !== 'actualizado' && (
                        <span className={`pointer-events-none absolute left-full top-1/2 ml-1 -translate-y-1/2 whitespace-nowrap text-[9px] leading-none ${
                          rowStatus === 'sin_precio' ? 'text-faint' : 'text-warn'
                        }`}>
                          {maturityLabel(STATUS_TO_MATURITY[rowStatus])}
                        </span>
                      )}
                    </td>

                    {/* Total base (placeholder) */}
                    <td className="px-2 py-1.5 text-right text-faint">—</td>

                    {/* Observación */}
                    <td className="px-2 py-1.5">
                      <input
                        value={rowNotes}
                        onChange={(e) => setRowNotes(e.target.value)}
                        maxLength={300}
                        placeholder="—"
                        aria-label="Observación"
                        className={IN_S}
                      />
                    </td>

                    {/* Acción — siempre habilitado: la action corre en background */}
                    <td className="px-2 py-1.5">
                      <button
                        type="button"
                        onClick={handleUnifiedAdd}
                        className="rounded bg-cta-bg border border-cta-border px-2 py-1 text-[10px] font-medium text-white hover:brightness-110 transition-theme whitespace-nowrap"
                      >
                        + Agregar
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {/* ── Á2.1 — popovers de fila (portal): familia / ítem / observación ── */}
          <AnchoredPopover
            anchorEl={popAnchor}
            open={famPickerRowId != null}
            onClose={() => setFamPickerRowId(null)}
            minWidth={230}
          >
            {(() => {
              const row = items.find((i) => i.id === famPickerRowId);
              if (!row) return null;
              const activeFamId = rowFamilyId(row);
              return (
                <>
                  <div className="px-3 py-1.5 text-[10px] uppercase tracking-wider text-faint border-b border-line bg-inset">
                    Familia de la fila · {famOptions.length}
                  </div>
                  {famOptions.map((f) => (
                    <button
                      key={f.id}
                      type="button"
                      onMouseDown={(e) => {
                        e.preventDefault();
                        setFamPickerRowId(null);
                        setPendingFamilyByRow((prev) => {
                          const next = { ...prev };
                          if (f.id === realFamilyId(row)) delete next[row.id];
                          else next[row.id] = f.id;
                          return next;
                        });
                        // Encadenar: elegida la familia, abrir el selector de ítems.
                        setItemPickerFilter('');
                        setItemPickerRowId(row.id);
                      }}
                      className={`w-full text-left px-3 py-1.5 text-xs hover:bg-accent-soft border-b border-line last:border-0 ${
                        f.id === activeFamId ? 'bg-row-hover' : ''
                      }`}
                    >
                      <span className="text-fg">{f.name}</span>
                      {f.id === activeFamId && (
                        <span className="ml-1 text-[9px] text-accent-ink">(actual)</span>
                      )}
                    </button>
                  ))}
                </>
              );
            })()}
          </AnchoredPopover>

          <AnchoredPopover
            anchorEl={popAnchor}
            open={itemPickerRowId != null}
            onClose={() => setItemPickerRowId(null)}
            minWidth={340}
            desiredHeight={280}
          >
            {(() => {
              const row = items.find((i) => i.id === itemPickerRowId);
              if (!row) return null;
              const famId = rowFamilyId(row);
              const famName = famId
                ? (catalogData?.families.find((f) => f.id === famId)?.name ?? null)
                : null;
              // Sólo ítems SIMPLES: cambiar a un compuesto se hace por la fila
              // de carga (requiere pin de receta).
              const pool = (famId
                ? (catalogData?.items.filter((i) => i.family_id === famId) ?? [])
                : catalogCategoryId
                  ? (catalogData?.items.filter((i) => i.category_id === catalogCategoryId) ?? [])
                  : (catalogData?.items ?? []))
                .filter((i) => i.kind !== 'composite');
              const filtered = itemPickerFilter.trim()
                ? pool.filter((i) => matchesQuery(i.designation, itemPickerFilter))
                : pool;
              return (
                <>
                  <div className="px-3 py-1.5 text-[10px] uppercase tracking-wider text-faint border-b border-line bg-inset">
                    Ítems de {famName ?? 'la categoría'} · {filtered.length}
                  </div>
                  <div className="border-b border-line bg-inset p-1.5">
                    <input
                      autoFocus
                      value={itemPickerFilter}
                      onChange={(e) => setItemPickerFilter(e.target.value)}
                      placeholder="Filtrar…"
                      aria-label="Filtrar ítems"
                      className={IN_S}
                    />
                  </div>
                  {filtered.length === 0 ? (
                    <div className="px-3 py-2 text-[11px] text-faint italic">Sin coincidencias</div>
                  ) : (
                    filtered.map((i) => (
                      <button
                        key={i.id}
                        type="button"
                        title={i.designation}
                        onMouseDown={(e) => {
                          e.preventDefault();
                          applyRowItemPick(row, i.id);
                        }}
                        className={`w-full truncate text-left px-3 py-1.5 text-xs hover:bg-accent-soft border-b border-line last:border-0 ${
                          i.id === row.catalog_item_id ? 'bg-row-hover' : ''
                        }`}
                      >
                        <span className="text-fg">{i.designation}</span>
                        {i.id === row.catalog_item_id && (
                          <span className="ml-1 text-[9px] text-accent-ink">(actual)</span>
                        )}
                      </button>
                    ))
                  )}
                </>
              );
            })()}
          </AnchoredPopover>

          <AnchoredPopover
            anchorEl={popAnchor}
            open={editingNotesId != null}
            onClose={() => {
              const row = items.find((i) => i.id === editingNotesId);
              if (row) commitNotesInline(row);
              else setEditingNotesId(null);
            }}
            minWidth={280}
            desiredHeight={110}
            closeOnEscape={false}
          >
            {(() => {
              const row = items.find((i) => i.id === editingNotesId);
              if (!row) return null;
              return (
                <div className="p-2">
                  <input
                    autoFocus
                    value={notesDraft}
                    onChange={(e) => setNotesDraft(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') commitNotesInline(row);
                      if (e.key === 'Escape') setEditingNotesId(null);
                    }}
                    maxLength={300}
                    placeholder="Observación…"
                    aria-label="Observación"
                    className={IN_S}
                  />
                  <p className="mt-1 text-[9px] text-faint">Enter o click afuera guarda · Escape cancela</p>
                </div>
              );
            })()}
          </AnchoredPopover>

          {error && (
            <p className="px-3 py-1.5 text-[10px] text-neg border-t border-line">{error}</p>
          )}

          {/* Formulario oculto para edición de ítem existente */}
          <form id={editFormId} onSubmit={handleEditSubmit} className="hidden" />
          {editError && (
            <p className="px-3 pb-2 text-[10px] text-neg">{editError}</p>
          )}
          {/* Pie de totales removido — el subtotal (base + Varios) vive en el header
              de la categoría, visible siempre. */}
        </div>
      )}
    </div>
  );
}

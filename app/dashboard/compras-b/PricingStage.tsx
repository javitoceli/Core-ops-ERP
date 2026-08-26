'use client';

import { useMemo, useState } from 'react';
import type {
  CaseRow, SupplierLite, CaseLineRow, QuoteOptionRow,
  LineMessageRow, SegmentCompositeShareRow,
} from './types';
import { applyAutoRule, applyEquilibrioRule } from './actions';
import { fmt, type RunAction } from './caseShared';
import { LineRows, type EditingCell } from './ItemGridRow';
import { segmentQty, type LineBalance } from './segments';

// ── PASO 2: CARGA DE PRECIOS — SOLO PRECIOS (pulido punto 3) ────────────────
// La pantalla de quien está llamando por teléfono y anotando. Muestra
// ÚNICAMENTE los ítems del paquete en armado (tramos en cotización con
// cantidad), ya EXPLOTADOS y FUSIONADOS por producto (punto 6): cada
// componente en su categoría real, una sola línea por producto con la
// cantidad sumada y el desglose de procedencia en tooltip. Sin selección,
// sin estado, sin fijado — eso vive en «3. Estrategia». Sin vista "por
// compuesto": queda sólo la agrupación por categoría.

// `refUnitIndexed` = referencia congelada × coeficiente vigente del ítem; es la
// que gobierna la comparación. `subtotal` deriva de ella (T2/T3).
export type LineRow = CaseLineRow & {
  categoryName: string;
  subtotal: number;
  refUnitIndexed: number | null;
};

// Anchos de columna COMPARTIDOS por TODAS las tablas de categoría: colgroup
// idéntico + table-fixed → la alineación vertical entre globos es imposible de
// romper por construcción (patrón OT · PriceRequestPanel). Designación =
// flexible (col sin width). OJO: <colgroup> sólo admite <col> como hijos —
// sin espacios ni comentarios (hydration error de React).
// D (re-balance) — punto medio entre la versión vertical original y la
// compresión anterior: DESIGNACIÓN vuelve a ser la columna elástica (se lee
// una porción sustancial antes de truncar, tooltip para el resto), PRECIO
// COT. y REFERENCIA con ancho para que la marca se vea completa, y los TRES
// proveedores a ancho FIJO (200px — `PROV_COL_PX` en ItemGridRow, que además
// posiciona la muesca del editor contando desde la derecha).
function colGroup() {
  return (
    <colgroup>
      <col style={{ width: 32 }} />
      <col />
      <col style={{ width: 62 }} />
      <col style={{ width: 96 }} />
      <col style={{ width: 150 }} />
      <col style={{ width: 200 }} />
      <col style={{ width: 200 }} />
      <col style={{ width: 200 }} />
    </colgroup>
  );
}

export function PricingStage(props: {
  rows: LineRow[];
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  /** Cotizaciones cuelgan del TRAMO (mig 069). */
  optsBySegment: Map<string, QuoteOptionRow[]>;
  /** Reparto por compuesto (mig 076): tooltip de procedencia de la fusión. */
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  balByLine: Map<string, LineBalance>;
  /** Coeficiente vigente de la solicitud (los tramos sellados usan el suyo). */
  liveCoef: number;
  isPending: boolean;
  onAction: RunAction;
  activeStrategy: 'min_price' | 'min_lead' | 'equilibrio' | null;
  caseId: string;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  equilibrioThreshold: number;
  lineMessages: LineMessageRow[];
  /** C3 — tildes de Estrategia: la re-aplicación de la estrategia activa tras
   *  guardar un precio respeta el mismo alcance. */
  strategyScopeIds: string[];
}) {
  const {
    rows, purchaseCase, suppliers, optsBySegment, sharesBySegment, balByLine, liveCoef,
    isPending, onAction, activeStrategy, caseId, globalUsdRate,
    globalUsdMode, equilibrioThreshold, lineMessages, strategyScopeIds,
  } = props;

  // Hilo por línea (Tanda 3): mensajes agrupados por line_id.
  const msgsByLine = useMemo(() => {
    const m = new Map<string, LineMessageRow[]>();
    for (const msg of lineMessages) {
      if (!m.has(msg.line_id)) m.set(msg.line_id, []);
      m.get(msg.line_id)!.push(msg);
    }
    return m;
  }, [lineMessages]);

  // B.3 — el paquete: líneas con tramo EN COTIZACIÓN y cantidad asignada (un
  // tramo durmiente sólo guarda precios — no está en el paquete).
  const packageRows = useMemo(
    () => rows.filter((r) => {
      const open = balByLine.get(r.id)?.open;
      return open != null && segmentQty(open) > 1e-9;
    }),
    [rows, balByLine],
  );

  // Grupos por categoría (rows ya viene ordenado por impacto económico).
  const grouped = useMemo(() => {
    const order: string[] = [];
    const map = new Map<string, LineRow[]>();
    for (const r of packageRows) {
      if (!map.has(r.categoryName)) { order.push(r.categoryName); map.set(r.categoryName, []); }
      map.get(r.categoryName)!.push(r);
    }
    return order.map((label) => ({ label, items: map.get(label)! }));
  }, [packageRows]);

  return (
    <div className="space-y-4">
      {grouped.length === 0 ? (
        <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
          No hay ítems incluidos todavía — asigná cantidades en «1. Solicitud» para empezar a cotizar.
        </p>
      ) : grouped.map((g) => (
        <PlanillaGrid
          key={g.label}
          label={g.label}
          items={g.items}
          optsBySegment={optsBySegment}
          sharesBySegment={sharesBySegment}
          balByLine={balByLine}
          liveCoef={liveCoef}
          suppliers={suppliers}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={onActionWithStrategy}
          rawOnAction={onAction}
          globalUsdRate={globalUsdRate}
          globalUsdMode={globalUsdMode}
          msgsByLine={msgsByLine}
        />
      ))}
    </div>
  );

  // Tras guardar/borrar un precio, re-aplicar la estrategia activa (no pisa
  // fijados; C3 — respeta el alcance de tildes de Estrategia si hay).
  function onActionWithStrategy<T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) {
    onAction(async () => {
      const r = await fn();
      if (!(r && 'error' in r && r.error) && activeStrategy) {
        const scope = strategyScopeIds.length > 0 ? strategyScopeIds : undefined;
        if (activeStrategy === 'equilibrio') {
          await applyEquilibrioRule(caseId, equilibrioThreshold, globalUsdRate, undefined, scope);
        } else {
          await applyAutoRule(caseId, activeStrategy, globalUsdRate, undefined, scope);
        }
      }
      return r;
    }, optimistic);
  }
}

// ── Grilla de carga (por categoría) ─────────────────────────────────────────

function PlanillaGrid(props: {
  label: string;
  items: LineRow[];
  optsBySegment: Map<string, QuoteOptionRow[]>;
  sharesBySegment: Map<string, SegmentCompositeShareRow[]>;
  balByLine: Map<string, LineBalance>;
  liveCoef: number;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  onAction: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  rawOnAction: RunAction;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  msgsByLine: Map<string, LineMessageRow[]>;
}) {
  const {
    label, items, optsBySegment, sharesBySegment, balByLine, liveCoef, suppliers,
    purchaseCase, isPending, onAction, rawOnAction, globalUsdRate, globalUsdMode, msgsByLine,
  } = props;
  const [editing, setEditing] = useState<EditingCell>(null);
  // Hilo por línea abierto (uno por grupo; el ícono de la fila alterna).
  const [threadOpen, setThreadOpen] = useState<string | null>(null);

  const groupTotal = items.reduce((s, i) => s + i.subtotal, 0);
  // B1 — la planilla completa sólo se bloquea cerrada o reemplazada.
  const lockedCase = purchaseCase.status === 'closed' || (purchaseCase.status as string) === 'superseded';

  return (
    <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
      <div className="flex items-baseline justify-between px-4 py-2 bg-inset border-b border-line">
        <h3 className="text-ui-base font-semibold text-fg">{label}</h3>
        <span className="text-ui-sm text-muted tabular-nums">{fmt(groupTotal)} · {items.length} ítem{items.length !== 1 ? 's' : ''}</span>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full table-fixed text-[11px] border-collapse min-w-[1320px]">
          {colGroup()}
          <thead>
            <tr className="bg-inset text-ui-label uppercase tracking-label text-muted">
              <th className="text-right px-2 py-1.5 font-semibold sticky left-0 bg-inset z-10">#</th>
              <th className="text-left px-2 py-1.5 font-semibold">Designación</th>
              <th className="text-right px-1.5 py-1.5 font-semibold">Cant.</th>
              {/* Zona referencia congelada (índice compacto) */}
              <th className="text-right px-1.5 py-1.5 font-semibold border-l border-line">Precio cot.</th>
              <th className="text-left px-1.5 py-1.5 font-semibold">Referencia</th>
              {[1, 2, 3].map((s) => (
                <th key={s} className="text-left px-2 py-1.5 font-semibold border-l border-line-2 bg-info-soft text-info">
                  Prov. {s}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {items.map((line, i) => {
              const balance = balByLine.get(line.id);
              if (!balance) return null;
              return (
                <LineRows
                  key={line.id}
                  index={i}
                  line={line}
                  balance={balance}
                  shares={balance.open ? (sharesBySegment.get(balance.open.id) ?? []) : []}
                  optsBySegment={optsBySegment}
                  editing={editing}
                  onEdit={(segmentId, slot) => setEditing({ segmentId, slot })}
                  onCloseEdit={() => setEditing(null)}
                  suppliers={suppliers}
                  purchaseCase={purchaseCase}
                  isPending={isPending}
                  lockedCase={lockedCase}
                  onAction={rawOnAction}
                  onSaveOrDelete={onAction}
                  globalUsdRate={globalUsdRate}
                  globalUsdMode={globalUsdMode}
                  liveCoef={liveCoef}
                  messages={msgsByLine.get(line.id) ?? []}
                  threadOpen={threadOpen === line.id}
                  onToggleThread={() => setThreadOpen((prev) => (prev === line.id ? null : line.id))}
                />
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

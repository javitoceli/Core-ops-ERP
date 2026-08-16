'use client';

import { useContext, useState, type ReactNode } from 'react';
import {
  Lock, MessageSquare, Mail, StickyNote, ArrowLeftRight,
  ChevronDown, ChevronRight, Package, Plus, Trash2,
} from 'lucide-react';
import { netPriceArs } from '@/lib/money';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import { Switch } from '@/components/ui/Switch';
import AnchoredPopover from '@/components/ui/AnchoredPopover';
import type {
  CaseRow, SupplierLite, CaseLineRow, QuoteOptionRow, SelectionRow, LineMessageRow,
  SegmentRow,
} from './types';
import {
  setItemSelection, saveQuoteOption, deleteQuoteOption, postCaseLineMessage,
  getLineAttachmentUrl, markLineReadComprasB, openSegment, deleteSegment, setSegmentQty,
  confirmInheritedOption,
} from './actions';
import {
  fmt, fmtUsd, usdTag, netUsdUnit, effectiveNetArs, effectiveRate, rateSourceLabel,
  isOverCotizado, isUnderCotizado, REASON_LABEL, CaseMutateContext,
  type RunAction,
} from './caseShared';
import {
  segmentQty, segmentCoefficient, isSegmentLocked, segmentChip, stockUnitValueArs,
  type SegmentState, type LineBalance,
} from './segments';
import { REPRICE_REASON_LABEL, type SegmentPaidDeviation } from './ordersShared';
import {
  fmtMonthAr, indexedRefArs, indexCodeMeta, monthKey, monthsBetween, DEFAULT_INDEX_CODE,
} from '@/lib/priceIndex';
import { SlotEditor } from './SlotEditor';
import { ConsultaThread, type ThreadMessage, type ThreadAttachment } from '@/components/ui/ConsultaThread';

// ── LineRows — un ÍTEM de la planilla y sus TRAMOS (mig 069) ────────────────
// Regla de lectura (la interfaz es prioridad de primer orden):
//   · Un ítem con UN SOLO tramo se lee en UNA fila — la del tramo. No se
//     duplica en maestra + hija: sería el doble de filas sin información nueva.
//   · Con DOS O MÁS tramos aparece la fila maestra (identidad, SALDO PENDIENTE,
//     referencia) y los tramos cuelgan indentados EN LA MISMA TABLA (mismo
//     colgroup: nada de tabla anidada, que rompe la alineación de columnas).
//   · El despliegue arranca abierto sólo si queda algo en cotización.
// La zona de cotización (los 3 slots) vive SIEMPRE en la fila del tramo, así la
// superficie de trabajo no crece al partir un ítem.

type Line = CaseLineRow & { categoryName: string; subtotal: number; refUnitIndexed: number | null };

const fmtQty = (q: number) => (Number.isInteger(q) ? q.toLocaleString('es-AR') : q.toFixed(2).replace('.', ','));

/** C.3 (T4) — antigüedad de un precio heredado, contada desde que se CARGÓ en
 *  el tramo anterior (price_date viaja intacto en la herencia). En la fila. */
function inheritedAgeLabel(priceDate: string): string {
  const n = Math.max(0, monthsBetween(monthKey(priceDate), monthKey(new Date())));
  if (n === 0) return 'cotizado este mes';
  return `cotizado hace ${n} mes${n !== 1 ? 'es' : ''}`;
}

export type EditingCell = { segmentId: string; slot: number } | null;

type CommonProps = {
  line: Line;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
  onSaveOrDelete: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  liveCoef: number;
};

export function LineRows(props: CommonProps & {
  balance: LineBalance;
  segStates: Map<string, SegmentState>;
  segOrderNumber: Map<string, number | null>;
  segClosedOn: Map<string, string>;
  /** T7 — desvío de pago registrado del tramo pagado (información, no error). */
  segPaidDev: Map<string, SegmentPaidDeviation>;
  optsBySegment: Map<string, QuoteOptionRow[]>;
  selBySegment: Map<string, SelectionRow>;
  editing: EditingCell;
  onEdit: (segmentId: string, slot: number) => void;
  onCloseEdit: () => void;
  messages: LineMessageRow[];
  threadOpen: boolean;
  onToggleThread: () => void;
}) {
  const {
    line, balance, segStates, segOrderNumber, segClosedOn, segPaidDev, optsBySegment, selBySegment,
    editing, onEdit, onCloseEdit, messages, threadOpen, onToggleThread, ...common
  } = props;

  const segments = balance.segments;
  const multi = segments.length > 1;
  // Apertura DERIVADA, no recordada: si queda algo por cotizar se muestra.
  const [openOverride, setOpenOverride] = useState<boolean | null>(null);
  const expanded = openOverride ?? balance.open != null;

  // C.1 (T4) — fuente de la herencia al abrir un tramo nuevo: las cotizaciones
  // del ÚLTIMO tramo (mayor seq) que tenga alguna. Va al botón para que el
  // reflejo optimista muestre los heredados al instante (el server copia igual).
  const inheritSrcOpts = (() => {
    for (let i = segments.length - 1; i >= 0; i--) {
      const list = optsBySegment.get(segments[i].id) ?? [];
      if (list.length > 0) return list;
    }
    return [] as QuoteOptionRow[];
  })();

  const identity = (
    <LineIdentity line={line} segmentCount={segments.length} />
  );
  const reference = (
    <LineReference
      line={line}
      messages={messages}
      threadOpen={threadOpen}
      onToggleThread={onToggleThread}
    />
  );

  if (!multi) {
    const seg = segments[0] ?? null;
    return (
      <SegmentRowView
        {...common}
        line={line}
        segment={seg}
        state={seg ? segStates.get(seg.id) ?? 'quoting' : 'quoting'}
        orderNumber={seg ? segOrderNumber.get(seg.id) ?? null : null}
        closedOn={seg ? segClosedOn.get(seg.id) ?? null : null}
        paidDev={seg ? segPaidDev.get(seg.id) ?? null : null}
        options={seg ? optsBySegment.get(seg.id) ?? [] : []}
        selection={seg ? selBySegment.get(seg.id) : undefined}
        identityCell={identity}
        referenceCell={reference}
        qtyCell={<QtyCell qty={seg ? segmentQty(seg) : line.qty_total} stock={seg ? Number(seg.qty_stock) : 0} unit={line.unit_symbol} />}
        editing={editing && seg && editing.segmentId === seg.id ? editing.slot : null}
        onEdit={(slot) => seg && onEdit(seg.id, slot)}
        onCloseEdit={onCloseEdit}
        canRemove={false}
        extraRows={threadOpen ? <ThreadRow line={line} messages={messages} onAction={common.onAction} purchaseCase={common.purchaseCase} /> : null}
        freeQty={balance.free}
        nextSeq={(segments.at(-1)?.seq ?? 0) + 1}
        inheritOptions={inheritSrcOpts}
      />
    );
  }

  return (
    <>
      <tr className="border-t border-line hover:bg-row-hover">
        <td className="px-2 py-1.5 sticky left-0 bg-surface-2 z-10 border-l-2 border-l-transparent">
          <div className="flex items-center gap-1">
            <button
              type="button"
              onClick={() => setOpenOverride(!expanded)}
              aria-expanded={expanded}
              title={expanded ? 'Ocultar tramos' : 'Ver tramos'}
              className="shrink-0 rounded p-0.5 text-muted hover:bg-raise hover:text-fg transition-theme"
            >
              {expanded
                ? <ChevronDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
                : <ChevronRight className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
            </button>
            {identity}
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right whitespace-nowrap">
          <div className="tabular-nums font-medium text-fg">
            {fmtQty(balance.saldo)}
            {line.unit_symbol && <span className="ml-1 text-[10px] text-muted">{line.unit_symbol}</span>}
          </div>
          <div className="text-[9px] text-faint tabular-nums">
            {balance.saldo > 1e-9 ? `saldo de ${fmtQty(balance.qtyTotal)}` : 'completo'}
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums border-l border-line">
          <RefPriceCell
            line={line}
            coefficient={props.liveCoef}
            qty={line.qty_total}
            totalOverride={line.subtotal}
          />
        </td>
        <td className="px-1.5 py-1.5">{reference}</td>
        <td colSpan={4} className="px-2 py-1.5 border-l border-line text-[10px] text-faint">
          {segments.length} tramo{segments.length !== 1 ? 's' : ''}
          {balance.open ? ' · 1 en cotización' : ''}
        </td>
        <td className="px-2 py-1.5">
          {balance.free > 1e-9 && !props.lockedCase && (
            <OpenSegmentButton
              line={line}
              free={balance.free}
              nextSeq={(segments.at(-1)?.seq ?? 0) + 1}
              inheritOptions={inheritSrcOpts}
              onAction={common.onAction}
            />
          )}
        </td>
      </tr>
      {expanded && segments.map((seg) => {
        const st = segStates.get(seg.id) ?? 'quoting';
        return (
          <SegmentRowView
            key={seg.id}
            {...common}
            line={line}
            segment={seg}
            state={st}
            orderNumber={segOrderNumber.get(seg.id) ?? null}
            closedOn={segClosedOn.get(seg.id) ?? null}
            paidDev={segPaidDev.get(seg.id) ?? null}
            options={optsBySegment.get(seg.id) ?? []}
            selection={selBySegment.get(seg.id)}
            identityCell={
              <span className="pl-5 text-[10px] text-muted">Tramo {seg.seq}</span>
            }
            referenceCell={null}
            qtyCell={<QtyCell qty={segmentQty(seg)} stock={Number(seg.qty_stock)} unit={line.unit_symbol} />}
            editing={editing && editing.segmentId === seg.id ? editing.slot : null}
            onEdit={(slot) => onEdit(seg.id, slot)}
            onCloseEdit={onCloseEdit}
            canRemove={st === 'quoting' && segments.length > 1}
            extraRows={null}
            freeQty={0}
            nextSeq={(segments.at(-1)?.seq ?? 0) + 1}
            inheritOptions={inheritSrcOpts}
          />
        );
      })}
      {threadOpen && (
        <ThreadRow line={line} messages={messages} onAction={common.onAction} purchaseCase={common.purchaseCase} />
      )}
    </>
  );
}

// ── Celdas compartidas ──────────────────────────────────────────────────────

function LineIdentity({ line, segmentCount }: { line: Line; segmentCount: number }) {
  return (
    <div className="flex min-w-0 items-center gap-1.5">
      <div className="min-w-0 truncate font-medium text-fg" title={line.designation}>
        {line.designation}
      </div>
      {line.is_component && (
        <span
          title="Cantidad consolidada: incluye componentes de compuestos (ver vista Por compuesto)"
          className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-raise text-muted border border-transparent cursor-help"
        >
          comp.
        </span>
      )}
      {segmentCount > 1 && (
        <span className="shrink-0 text-[9px] text-faint tabular-nums">{segmentCount} tramos</span>
      )}
    </div>
  );
}

/** Cantidad de un tramo. El stock lleva ícono (lo que pide atención); la compra
 *  no lleva nada (DS §6: lo normal no se señaliza). */
function QtyCell({ qty, stock, unit }: { qty: number; stock: number; unit: string | null }) {
  const hasStock = stock > 1e-9;
  return (
    <>
      <div className="tabular-nums text-fg whitespace-nowrap">
        {fmtQty(qty)}
        {unit && <span className="ml-1 text-[10px] text-muted">{unit}</span>}
      </div>
      {hasStock && (
        <div className="flex items-center justify-end gap-0.5 text-[9px] text-muted tabular-nums">
          <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
          {fmtQty(stock)} stock
        </div>
      )}
    </>
  );
}

/** Cantidad EDITABLE del tramo en cotización: es donde se parte el ítem y donde
 *  se DECLARA el stock (T5) — un solo gesto, sin diálogo. El input principal es
 *  la cantidad TOTAL del tramo (bajarla libera saldo y habilita "Abrir tramo");
 *  el stock es la parte de ese total que NO sale de caja (compra = total −
 *  stock). Sin stock declarado la fila se lee igual que siempre: la oferta de
 *  declarar aparece recién al pasar el cursor por la fila. */
function EditableQtyCell({ segment, line, freeQty, onAction }: {
  segment: SegmentRow; line: Line; freeQty: number; onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [draft, setDraft] = useState<string | null>(null);
  const [stockDraft, setStockDraft] = useState<string | null>(null);
  const [declaringStock, setDeclaringStock] = useState(false);
  const stock = Number(segment.qty_stock);
  const total = stock + Number(segment.qty_buy);
  const max = total + freeQty;

  function save(qtyStock: number, qtyBuy: number) {
    onAction(
      () => setSegmentQty({ segmentId: segment.id, qtyStock, qtyBuy }),
      () => mut.upsertSegments([{ ...segment, qty_stock: qtyStock, qty_buy: qtyBuy }]),
    );
  }

  function commitTotal(raw: string) {
    setDraft(null);
    const value = Number(raw.replace(',', '.'));
    if (!Number.isFinite(value) || value <= 0 || Math.abs(value - total) < 1e-9) return;
    const nextTotal = Math.min(value, max);
    const nextStock = Math.min(stock, nextTotal);
    save(nextStock, nextTotal - nextStock);
  }

  function commitStock(raw: string) {
    setStockDraft(null);
    setDeclaringStock(false);
    const value = Number((raw.trim() || '0').replace(',', '.'));
    if (!Number.isFinite(value) || value < 0 || Math.abs(value - stock) < 1e-9) return;
    const nextStock = Math.min(value, total);
    save(nextStock, total - nextStock);
  }

  const hasStock = stock > 1e-9;
  return (
    <>
      <div className="flex items-center justify-end gap-1">
        <input
          type="text"
          inputMode="decimal"
          value={draft ?? fmtQty(total)}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={(e) => commitTotal(e.target.value)}
          onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
          title={`Cantidad total de este tramo (máximo ${fmtQty(max)}). Bajarla libera saldo para abrir otro tramo.`}
          className="w-16 rounded-input border border-line-2 bg-inset px-1 py-0.5 text-right text-[11px] tabular-nums text-fg transition-theme focus:outline-none focus:border-accent"
        />
        {line.unit_symbol && <span className="text-[10px] text-muted">{line.unit_symbol}</span>}
      </div>
      {(hasStock || declaringStock) ? (
        <div className="mt-0.5 flex items-center justify-end gap-1 text-[9px] text-muted">
          <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
          <input
            type="text"
            inputMode="decimal"
            autoFocus={declaringStock}
            value={stockDraft ?? (hasStock ? fmtQty(stock) : '')}
            placeholder="0"
            onChange={(e) => setStockDraft(e.target.value)}
            onBlur={(e) => commitStock(e.target.value)}
            onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
            title={`Parte del tramo cubierta con stock: no sale de caja y se valoriza aparte. El resto (${fmtQty(total - stock)}) se compra.`}
            className="w-12 rounded-input border border-line-2 bg-inset px-1 py-px text-right text-[10px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
          />
          <span>stock</span>
        </div>
      ) : (
        // T5 — declarar stock es UN gesto: la oferta aparece al pasar el cursor
        // por la fila y no agrega nada cuando no hay stock (caso mayoritario).
        <button
          type="button"
          onClick={() => setDeclaringStock(true)}
          className="mt-0.5 hidden group-hover:inline-flex items-center gap-0.5 text-[9px] text-faint hover:text-fg"
          title="Declarar una parte del tramo cubierta con stock (no sale de caja)"
        >
          <Package className="h-3 w-3" strokeWidth={2} aria-hidden />
          + stock
        </button>
      )}
    </>
  );
}

/** FASE 5.e — referencia INDEXADA arriba (la que gobierna) y original con su
 *  mes debajo, en la MISMA columna. Cero columnas nuevas. */
function RefPriceCell({ line, coefficient, qty, totalOverride }: {
  line: Line; coefficient: number; qty: number; totalOverride?: number;
}) {
  if (line.ref_unit_price_ars == null) return <span className="text-faint">—</span>;
  const indexed = indexedRefArs(line.ref_unit_price_ars, coefficient) ?? 0;
  const moved = Math.abs(coefficient - 1) > 0.0005;
  return (
    <>
      <div className="flex items-baseline justify-between gap-1">
        <span className="shrink-0 text-[8px] text-faint">uni:</span>
        <span className="text-fg font-medium">{fmt(indexed)}</span>
      </div>
      {moved && (
        <div className="flex items-baseline justify-between gap-1">
          <span className="shrink-0 text-[8px] text-faint">{fmtMonthAr(line.ref_price_date)}:</span>
          <span className="text-[9px] text-faint">{fmt(line.ref_unit_price_ars)}</span>
        </div>
      )}
      {line.ref_currency === 'USD' && line.ref_unit_price_usd != null && (
        <div className="text-[8px] text-faint">({usdTag(line.ref_unit_price_usd)})</div>
      )}
      <div className="flex items-baseline justify-between gap-1">
        <span className="shrink-0 text-[8px] text-faint">tot:</span>
        <span className="text-[9px] text-faint italic">{fmt(totalOverride ?? indexed * qty)}</span>
      </div>
    </>
  );
}

function OpenSegmentButton({ line, free, nextSeq, inheritOptions, onAction }: {
  line: Line; free: number; nextSeq: number;
  /** C.1 (T4) — cotizaciones del último tramo con precios: el reflejo optimista
   *  las muestra como heredadas al instante (el server copia lo mismo). */
  inheritOptions: QuoteOptionRow[];
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  return (
    <button
      type="button"
      onClick={() => {
        const tmpSegId = `tmp-seg-${line.id}-${nextSeq}`;
        onAction(
          () => openSegment({ caseId: line.case_id, lineId: line.id }),
          () => {
            mut.upsertSegments([{
              id: tmpSegId,
              case_id: line.case_id, line_id: line.id, seq: nextSeq,
              qty_stock: 0, qty_buy: free,
              index_code: null, index_mode: null, index_coefficient: null,
              index_base_month: null, index_applied_month: null,
              index_base_value: null, index_applied_value: null,
              index_sealed_at: null, stock_unit_value_ars: null,
              quoted_at: null, created_at: new Date().toISOString(),
            }]);
            if (inheritOptions.length > 0) {
              mut.upsertOptions(inheritOptions.map((o) => ({
                ...o, id: `tmp-inh-${tmpSegId}-${o.slot}`,
                segment_id: tmpSegId, inherited_pending: true,
              })));
            }
          },
        );
      }}
      title={`Abrir un tramo nuevo por el saldo sin asignar (${fmtQty(free)} ${line.unit_symbol ?? ''})${inheritOptions.length > 0 ? ` — hereda los ${inheritOptions.length} proveedor${inheritOptions.length !== 1 ? 'es' : ''} del tramo anterior, sin validar` : ''}`}
      className="inline-flex items-center gap-1 rounded-chip border border-line-2 bg-surface-2 px-1.5 py-0.5 text-[9px] text-muted transition-theme hover:border-accent hover:text-accent-ink"
    >
      <Plus className="h-3 w-3" strokeWidth={2} aria-hidden />
      Abrir tramo
    </button>
  );
}

// ── Fila de TRAMO (la zona de trabajo) ──────────────────────────────────────

function SegmentRowView(props: CommonProps & {
  segment: SegmentRow | null;
  state: SegmentState;
  orderNumber: number | null;
  closedOn: string | null;
  /** T7 — desvío de pago del tramo pagado (null = se respetó lo aprobado). */
  paidDev: SegmentPaidDeviation | null;
  options: QuoteOptionRow[];
  selection: SelectionRow | undefined;
  identityCell: ReactNode;
  referenceCell: ReactNode;
  qtyCell: ReactNode;
  editing: number | null;
  onEdit: (slot: number) => void;
  onCloseEdit: () => void;
  canRemove: boolean;
  extraRows: ReactNode;
  /** Cantidad del ítem que todavía no entró en ningún tramo (0 = no ofrecer). */
  freeQty: number;
  nextSeq: number;
  /** C.1 (T4) — fuente de herencia para "Abrir tramo" (ver OpenSegmentButton). */
  inheritOptions: QuoteOptionRow[];
}) {
  const {
    line, segment, state, orderNumber, closedOn, paidDev, options, selection,
    identityCell, referenceCell, qtyCell, editing, onEdit, onCloseEdit,
    canRemove, extraRows, freeQty, nextSeq, inheritOptions,
    suppliers, purchaseCase, isPending, lockedCase: lockedCaseProp,
    onAction, onSaveOrDelete, globalUsdRate, globalUsdMode, liveCoef,
  } = props;
  const mut = useContext(CaseMutateContext);

  const segLocked = isSegmentLocked(state);
  const lockedCase = lockedCaseProp || segLocked || !segment;

  const [reasonAnchor, setReasonAnchor] = useState<HTMLElement | null>(null);
  const [reasonDraft, setReasonDraft] = useState<string>('');
  const [reasonTextDraft, setReasonTextDraft] = useState<string>('');

  const selOpt = options.find((o) => o.id === selection?.selected_option_id) ?? null;

  // Menor neto efectivo entre slots — PISTA (★), nunca alarma.
  const minNet = options.reduce((m, o) => {
    const eff = effectiveNetArs(o, globalUsdRate);
    return eff > 0 && (m === 0 || eff < m) ? eff : m;
  }, 0);

  const segQty = segment ? segmentQty(segment) : line.qty_total;
  // Un tramo SELLADO (enviado a aprobación en adelante) compara contra SU
  // coeficiente sellado; uno vivo, con el vigente de la solicitud (se mueve al
  // tocar el índice, sin recarga — incluso con proveedores ya cargados).
  const coef = segmentCoefficient(segment, liveCoef);
  // B.3 — tramo sellado bajo un código de índice distinto del vigente: marca
  // fina con el detalle al pasar el cursor (sólo sellados; los vivos usan
  // siempre el vigente y no pueden divergir).
  const caseIndexCode = purchaseCase.index_code ?? DEFAULT_INDEX_CODE;
  const sealedOtherCode = segLocked && segment?.index_code != null && segment.index_code !== caseIndexCode
    ? segment.index_code : null;
  const refUnit = indexedRefArs(line.ref_unit_price_ars, coef) ?? 0;
  const selEff = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
  const overCotizado = !!selOpt && isOverCotizado(selEff, refUnit);

  const isEditing = editing !== null;

  function quickSelect(optId: string, next: boolean) {
    if (!segment) return;
    onAction(() => setItemSelection({
      caseId: purchaseCase.id, segmentId: segment.id,
      optionId: next ? optId : null,
      fixedManually: next, reason: null, reasonText: null,
    }), () => {
      mut.upsertSelections([{
        id: selection?.id ?? `tmp-${segment.id}`,
        case_id: purchaseCase.id, line_id: line.id, segment_id: segment.id, budget_item_id: null,
        selected_option_id: next ? optId : null, fixed_manually: next,
        reason: null, reason_text: null,
        fixed_at: next ? new Date().toISOString() : null,
      }]);
    });
  }

  // C.2 (T4) — validar un heredado sin tocarlo: un click, sin diálogo. La vía
  // equivalente es escribir un precio encima desde el editor del slot.
  function confirmInherited(opt: QuoteOptionRow) {
    onAction(
      () => confirmInheritedOption(opt.id),
      () => mut.upsertOptions([{ ...opt, inherited_pending: false }]),
    );
  }

  function saveFixReason() {
    if (!segment || !selection?.selected_option_id) { setReasonAnchor(null); return; }
    const optionId = selection.selected_option_id;
    const reason = reasonDraft || null;
    const reasonText = reasonTextDraft.trim() || null;
    setReasonAnchor(null);
    onAction(() => setItemSelection({
      caseId: purchaseCase.id, segmentId: segment.id,
      optionId, fixedManually: true, reason, reasonText,
    }), () => {
      mut.upsertSelections([{ ...(selection as SelectionRow), reason, reason_text: reasonText }]);
    });
  }

  // §5 — UN SOLO chip de estado por fila de tramo (etiqueta de segments.ts, no
  // inventada acá). Un tramo congelado no muestra contadores de cotización.
  const stateChip = state === 'quoting' ? null : segmentChip(state, orderNumber);

  const priceBadge = (() => {
    const n = options.length;
    if (n === 0) return { label: '0 prov.', cls: 'bg-raise text-faint border-line' };
    if (n === 1) return { label: '1 prov.', cls: 'bg-warn-soft text-warn border-warn' };
    if (n === 2) return { label: '2 prov.', cls: 'bg-info-soft text-info border-info' };
    return { label: '3 prov.', cls: 'bg-accent-soft text-accent-ink border-accent' };
  })();

  const selBadge = (() => {
    if (!selection?.selected_option_id) {
      return options.length > 0 ? { label: 'Sin sel.', cls: 'bg-warn-soft text-warn border-warn' } : null;
    }
    if (selection.fixed_manually) return { label: 'Fijado', cls: 'bg-info-violet-soft text-info-violet border-transparent' };
    if (overCotizado) return { label: 'Sobrecosto', cls: 'bg-neg-soft text-neg border-neg' };
    if (selOpt && isUnderCotizado(selEff, refUnit)) return { label: 'Ahorro', cls: 'bg-accent-soft text-accent-ink border-accent' };
    return { label: 'OK', cls: 'bg-info-soft text-info border-info' };
  })();

  return (
    <>
      <tr className={`group border-t border-line ${state === 'closed' ? 'text-muted' : ''} ${segLocked && state !== 'closed' ? 'opacity-55' : ''} ${overCotizado ? 'bg-neg-soft' : 'hover:bg-row-hover'}`}>
        <td
          className={`px-2 py-1.5 sticky left-0 bg-surface-2 z-10 border-l-2 ${overCotizado ? 'border-l-neg' : 'border-l-transparent'}`}
          style={overCotizado ? { background: 'linear-gradient(0deg, var(--neg-soft), var(--neg-soft)), var(--surface-2)' } : undefined}
        >
          {identityCell}
        </td>
        <td className="px-1.5 py-1.5 text-right">
          {segment && state === 'quoting' && !lockedCaseProp
            ? <EditableQtyCell segment={segment} line={line} freeQty={freeQty} onAction={onAction} />
            : qtyCell}
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums border-l border-line">
          <RefPriceCell line={line} coefficient={coef} qty={segQty} />
          {sealedOtherCode && segment && (
            <HoverTooltip
              label={`Sellado bajo ${indexCodeMeta(sealedOtherCode).label} · coeficiente ×${Number(segment.index_coefficient ?? 1).toLocaleString('es-AR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })} (base ${fmtMonthAr(segment.index_base_month)} → aplicado ${fmtMonthAr(segment.index_applied_month)}). El índice vigente de la solicitud es ${indexCodeMeta(caseIndexCode).label}; el sello no se recalcula.`}
            >
              <span className="text-[8px] text-faint underline decoration-dotted underline-offset-2 cursor-help">
                ≠ {indexCodeMeta(sealedOtherCode).label}
              </span>
            </HoverTooltip>
          )}
        </td>
        <td className="px-1.5 py-1.5">{referenceCell}</td>

        {[1, 2, 3].map((slot) => {
          const opt = options.find((o) => o.slot === slot);
          const eff = opt ? effectiveNetArs(opt, globalUsdRate) : 0;
          const isMin = opt && minNet > 0 && eff === minNet;
          const isSel = opt && selOpt?.id === opt.id;
          const isEditingThis = editing === slot;
          const effRate = opt ? effectiveRate(opt, globalUsdRate) : null;
          return (
            <td
              key={slot}
              className={[
                'px-2 py-1.5 border-l border-line',
                segLocked
                  ? (state === 'closed' ? 'cursor-not-allowed' : 'sent-texture cursor-not-allowed')
                  : [
                      'cursor-pointer',
                      overCotizado ? 'bg-neg-soft' : 'hover:bg-row-hover',
                      isSel && !overCotizado ? 'bg-accent-soft' : '',
                      isSel && overCotizado && !isEditingThis ? 'ring-1 ring-neg ring-inset' : '',
                      isEditingThis ? `ring-2 ring-info ring-inset ${overCotizado ? '' : 'bg-info-soft'}` : '',
                    ].join(' '),
              ].join(' ')}
              onClick={() => {
                if (lockedCase) return;
                if (isEditingThis) onCloseEdit();
                else onEdit(slot);
              }}
            >
              {opt ? (
                <div className="space-y-0.5">
                  <div className="flex items-center gap-1">
                    <div className={`min-w-0 flex-1 truncate font-medium ${opt.inherited_pending ? 'text-muted' : 'text-fg'}`}>{opt.supplier_name_snapshot ?? '—'}</div>
                    <span onClick={(e) => e.stopPropagation()} className="shrink-0">
                      <Switch
                        checked={!!isSel}
                        disabled={isPending || lockedCase}
                        onChange={(next) => quickSelect(opt.id, next)}
                        title={isSel ? 'Seleccionado — click para quitar la selección' : 'Seleccionar este proveedor para el tramo'}
                      />
                    </span>
                  </div>
                  <div className="min-h-[14px] text-[9px] text-muted truncate">
                    {opt.alt_brand ? (
                      line.brand_locked ? (
                        <span
                          className="inline-flex max-w-full items-center gap-0.5 rounded-chip border border-warn bg-warn-soft px-1 text-warn"
                          title={`Reemplaza la marca exigida (${line.brand})`}
                        >
                          <ArrowLeftRight className="h-2.5 w-2.5 shrink-0" strokeWidth={2} aria-hidden />
                          <span className="truncate">Marca: {opt.alt_brand}</span>
                        </span>
                      ) : (
                        <span className="truncate">{opt.alt_brand}</span>
                      )
                    ) : (
                      opt.brand || '—'
                    )}
                  </div>
                  {/* C.5 — el precio heredado sin validar se distingue a simple
                      vista (atenuado + itálica), sin color fuerte ni íconos. */}
                  <div className={`text-[10px] tabular-nums ${opt.inherited_pending ? 'text-muted italic' : 'text-fg font-medium'}`}>
                    {fmt(eff)}
                    {isMin && <span className="ml-1 text-accent-ink">★</span>}
                    {opt.currency === 'USD' && (
                      <HoverTooltip
                        label={`Bruto: USD ${fmtUsd(opt.unit_price)} · Desc: ${opt.discount_pct ?? 0}% · Neto: USD ${fmtUsd(netUsdUnit(opt))} · Tasa: $${effRate != null ? effRate.toLocaleString('es-AR') : '—'} (${rateSourceLabel(opt, globalUsdMode)})`}
                      >
                        <span className="ml-1 cursor-help text-[9px] font-normal tabular-nums text-faint">
                          {usdTag(netUsdUnit(opt))}
                        </span>
                      </HoverTooltip>
                    )}
                  </div>
                  {opt.inherited_pending && !segLocked ? (
                    // C.3 — antigüedad EN LA FILA + validación de un click (C.5:
                    // confirmar tres líneas toma segundos).
                    <div className="flex items-center justify-between gap-1 text-[9px]">
                      <span className="truncate text-faint italic">{inheritedAgeLabel(opt.price_date)}</span>
                      {/* Una fila tmp (herencia optimista en vuelo) todavía no
                          existe en el server: se confirma al llegar su id real. */}
                      <button
                        type="button"
                        disabled={isPending || lockedCase || opt.id.startsWith('tmp-')}
                        onClick={(e) => { e.stopPropagation(); confirmInherited(opt); }}
                        className="shrink-0 text-accent-ink underline underline-offset-2 hover:brightness-110 disabled:opacity-50"
                        title="Validar este precio heredado como cotización de este tramo (no cambia el precio ni su fecha). Para actualizarlo, abrí el slot y escribí el precio nuevo."
                      >
                        Confirmar
                      </button>
                    </div>
                  ) : (
                    <div className="min-h-[13px] text-[9px] text-faint">
                      {opt.lead_time_days != null ? `${opt.lead_time_days}d` : '—'}
                    </div>
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-faint italic">{segLocked ? '' : '+ cargar'}</span>
              )}
            </td>
          );
        })}

        <td className={`px-2 py-1.5 border-l-2 border-line-2 ${segLocked && state !== 'closed' ? 'sent-texture cursor-not-allowed' : overCotizado ? 'bg-neg-soft' : 'bg-accent-soft'}`}>
          {selOpt ? (
            <div className="space-y-0.5">
              <div className="font-medium text-fg truncate">{selOpt.supplier_name_snapshot ?? '—'}</div>
              {segment && Number(segment.qty_stock) > 1e-9 ? (
                // T5 — CAJA vs VALOR: el stock no sale de caja y su valor va
                // APARTE, etiquetado. Los dos montos nunca se suman.
                <>
                  <div className="flex items-baseline justify-between gap-1">
                    <span className="shrink-0 text-[8px] text-faint">caja:</span>
                    <span className="text-[10px] tabular-nums text-fg">{fmt(selEff * Number(segment.qty_buy))}</span>
                  </div>
                  <div
                    className="flex items-baseline justify-between gap-1"
                    title="Valor del stock declarado — no sale de caja y no se suma al monto de compra"
                  >
                    <span className="shrink-0 text-[8px] text-faint">stock:</span>
                    <span className="text-[9px] tabular-nums text-faint">
                      {fmt((stockUnitValueArs(segment, line.ref_unit_price_ars, liveCoef, selEff) ?? 0) * Number(segment.qty_stock))}
                    </span>
                  </div>
                </>
              ) : (
                <div className="text-[10px] tabular-nums text-fg">{fmt(selEff * segQty)}</div>
              )}
              {selOpt.currency === 'USD' && (
                <div className="text-[9px] tabular-nums text-faint">
                  ({usdTag(netUsdUnit(selOpt) * (segment && Number(segment.qty_stock) > 1e-9 ? Number(segment.qty_buy) : segQty))} · {rateSourceLabel(selOpt, globalUsdMode)})
                </div>
              )}
              {selection?.fixed_manually && (
                <div className="flex flex-wrap items-center gap-1">
                  <span className="text-[9px] text-info-violet">
                    Fijado{selection.reason ? `: ${REASON_LABEL[selection.reason]}` : ''}
                  </span>
                  {overCotizado && !lockedCase && (
                    <button
                      type="button"
                      onClick={(e) => {
                        setReasonDraft(selection.reason ?? '');
                        setReasonTextDraft(selection.reason_text ?? '');
                        setReasonAnchor(e.currentTarget);
                      }}
                      className="rounded-chip border border-line-2 bg-surface-2 px-1 py-px text-[9px] text-muted transition-theme hover:border-neg hover:text-neg"
                      title={selection.reason ? 'Editar el motivo del fijado' : 'Registrar un motivo del sobrecosto (opcional)'}
                    >
                      {selection.reason ? '✎ motivo' : '+ motivo'}
                    </button>
                  )}
                </div>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-faint italic">—</span>
          )}
          {reasonAnchor && (
            <AnchoredPopover anchorEl={reasonAnchor} open onClose={() => setReasonAnchor(null)} minWidth={240} desiredHeight={190}>
              <div className="space-y-1.5 p-2.5">
                <p className="text-[10px] font-semibold text-fg">Motivo del fijado (opcional)</p>
                <select
                  value={reasonDraft}
                  onChange={(e) => setReasonDraft(e.target.value)}
                  className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg transition-theme focus:outline-none focus:border-accent"
                >
                  <option value="">— sin motivo —</option>
                  {Object.entries(REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
                </select>
                <input
                  type="text"
                  value={reasonTextDraft}
                  onChange={(e) => setReasonTextDraft(e.target.value)}
                  placeholder="Detalle (opcional)"
                  className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
                />
                <div className="flex items-center justify-end gap-2">
                  <button type="button" onClick={() => setReasonAnchor(null)} className="text-[10px] text-muted hover:text-fg">Cancelar</button>
                  <button
                    type="button"
                    onClick={saveFixReason}
                    className="rounded-btn border border-cta-border bg-cta-bg px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110"
                  >
                    Guardar
                  </button>
                </div>
              </div>
            </AnchoredPopover>
          )}
        </td>

        <td className="px-2 py-1.5">
          <div className="flex flex-col gap-0.5">
            {stateChip ? (
              <>
                <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit font-medium ${stateChip.cls}`}>
                  {stateChip.label}
                </span>
                {state === 'closed' && closedOn && (
                  <span className="text-[9px] text-faint tabular-nums">
                    pagado {new Date(closedOn).toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' })}
                  </span>
                )}
                {/* T7 — desvío de pago visible en la fila del tramo pagado:
                    información, no error (sin badge de alarma). */}
                {state === 'closed' && paidDev && (
                  <HoverTooltip
                    label={[
                      paidDev.realUnit != null
                        ? `Pagado a ${fmt(paidDev.realUnit)} (aprobado ${fmt(paidDev.approvedUnit)})`
                        : null,
                      paidDev.realSupplier ? `Proveedor real: ${paidDev.realSupplier}` : null,
                      paidDev.reason ? `Motivo: ${REPRICE_REASON_LABEL[paidDev.reason]}` : null,
                      paidDev.reasonText,
                    ].filter(Boolean).join(' · ')}
                  >
                    <span className="w-fit text-[9px] text-faint tabular-nums underline decoration-dotted underline-offset-2 cursor-help">
                      {paidDev.realUnit != null ? `a ${fmt(paidDev.realUnit)}` : 'otro proveedor'}
                    </span>
                  </HoverTooltip>
                )}
              </>
            ) : (
              <>
                <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${priceBadge.cls}`}>{priceBadge.label}</span>
                {selBadge && <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${selBadge.cls}`}>{selBadge.label}</span>}
              </>
            )}
          </div>
          {!segLocked && selection?.selected_option_id && segment && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => onAction(() => setItemSelection({
                caseId: purchaseCase.id, segmentId: segment.id,
                optionId: null, fixedManually: false, reason: null, reasonText: null,
              }), () => {
                mut.upsertSelections([{
                  id: selection?.id ?? `tmp-${segment.id}`,
                  case_id: purchaseCase.id, line_id: line.id, segment_id: segment.id, budget_item_id: null,
                  selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
                }]);
              })}
              className="block mt-1 text-[9px] text-faint hover:text-neg underline"
              title="Limpiar selección y fijación"
            >
              Limpiar
            </button>
          )}
          {freeQty > 1e-9 && !lockedCaseProp && (
            <div className="mt-1">
              <OpenSegmentButton line={line} free={freeQty} nextSeq={nextSeq} inheritOptions={inheritOptions} onAction={onAction} />
            </div>
          )}
          {canRemove && segment && (
            <button
              type="button"
              onClick={() => onAction(
                () => deleteSegment(segment.id),
                () => mut.removeSegment(segment.id),
              )}
              title="Eliminar el tramo — su cantidad vuelve al saldo del ítem"
              className="mt-1 inline-flex items-center gap-0.5 text-[9px] text-faint hover:text-neg"
            >
              <Trash2 className="h-3 w-3" strokeWidth={2} aria-hidden />
              Quitar tramo
            </button>
          )}
        </td>
      </tr>

      {isEditing && editing != null && segment && (
        <tr>
          <td colSpan={9} className="bg-inset px-4 py-3 border-t border-line">
            <SlotEditor
              key={`${segment.id}-slot-${editing}`}
              slot={editing}
              option={options.find((o) => o.slot === editing)}
              line={line}
              suppliers={suppliers}
              caseId={purchaseCase.id}
              isSelected={!!selOpt && selOpt.slot === editing}
              isPending={isPending}
              lockedCase={lockedCase}
              minNet={minNet}
              onSave={(payload) => {
                const existing = options.find((o) => o.slot === editing);
                const usdRate = payload.currency === 'USD' ? (payload.usdRate ?? null) : null;
                onSaveOrDelete(() => saveQuoteOption({
                  caseId: purchaseCase.id,
                  segmentId: segment.id,
                  slot: editing,
                  ...payload,
                }), () => mut.upsertOptions([{
                  id: existing?.id ?? `tmp-${segment.id}-${editing}`,
                  case_id: purchaseCase.id, line_id: line.id, segment_id: segment.id, budget_item_id: null,
                  slot: editing,
                  supplier_id: payload.supplierId ?? null,
                  supplier_name_snapshot: payload.supplierName?.trim() || null,
                  brand: payload.brand?.trim() || null,
                  alt_brand: payload.altBrand?.trim() || null,
                  currency: payload.currency,
                  unit_price: payload.unitPrice,
                  discount_pct: payload.discountPct,
                  net_price_ars: netPriceArs({
                    unitPrice: payload.unitPrice, discountPct: payload.discountPct,
                    currency: payload.currency, usdRate,
                  }),
                  usd_rate: usdRate,
                  usd_rate_source: payload.currency === 'USD' ? (payload.usdRateSource ?? 'manual') : null,
                  lead_time_days: payload.leadTimeDays ?? null,
                  availability: payload.availability?.trim() || null,
                  notes: payload.notes?.trim() || null,
                  // El server re-fecha SIEMPRE al guardar (price_date = hoy);
                  // mismo reflejo acá. Sobre un heredado además lo valida (C.2).
                  price_date: new Date().toISOString().slice(0, 10),
                  inherited_pending: false,
                }]));
              }}
              onDelete={(id) => onSaveOrDelete(
                () => deleteQuoteOption(id),
                () => mut.removeOptions((o) => o.id === id),
              )}
              currentSelection={selection}
              onClose={onCloseEdit}
              globalUsdRate={globalUsdRate}
              globalUsdMode={globalUsdMode}
            />
          </td>
        </tr>
      )}
      {extraRows}
    </>
  );
}

// ── Referencia congelada del ítem + comunicación (nota y chat) ──────────────

function LineReference({ line, messages, threadOpen, onToggleThread }: {
  line: Line;
  messages: LineMessageRow[];
  threadOpen: boolean;
  onToggleThread: () => void;
}) {
  const mut = useContext(CaseMutateContext);
  const unreadCount = messages.filter((m) =>
    m.author_role === 'ot'
    && (!line.last_read_compras_b_at || m.created_at > line.last_read_compras_b_at)
  ).length;

  function handleToggleThread() {
    if (!threadOpen && unreadCount > 0) {
      mut.patchLine(line.id, { last_read_compras_b_at: new Date().toISOString() });
      void markLineReadComprasB([line.id]);
    }
    onToggleThread();
  }

  return (
    <div className="flex items-center gap-1.5">
      <div className="min-w-0 flex-1">
        <div
          className="text-[10px] text-faint truncate cursor-help"
          title={line.ref_supplier_name ? `Proveedor: ${line.ref_supplier_name}` : 'Proveedor: —'}
        >
          {line.ref_supplier_name ?? '—'}
        </div>
        <div className="min-w-0">
          {line.brand ? (
            line.brand_locked ? (
              <span
                className="inline-flex max-w-full min-w-0 cursor-help items-center gap-0.5 text-[10px] text-info-violet"
                title={`Marca: ${line.brand} — exigida por cotización; cargar un reemplazo es una acción consciente`}
              >
                <Lock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                <span className="truncate">{line.brand}</span>
              </span>
            ) : (
              <span className="block min-w-0 truncate cursor-help text-[10px] text-faint" title={`Marca: ${line.brand}`}>{line.brand}</span>
            )
          ) : null}
        </div>
      </div>
      <div className="flex shrink-0 items-center gap-1">
        {line.notes ? (
          <HoverTooltip label={line.notes}>
            <StickyNote
              className="h-4 w-4 shrink-0 cursor-help text-warn [filter:drop-shadow(0_0_4px_color-mix(in_srgb,var(--warn)_50%,transparent))]"
              strokeWidth={2}
              aria-label="Observación del ítem"
            />
          </HoverTooltip>
        ) : (
          <StickyNote className="h-4 w-4 shrink-0 text-faint opacity-30" strokeWidth={1.5} aria-label="Sin observación" />
        )}
        <button
          type="button"
          onClick={handleToggleThread}
          title={unreadCount > 0
            ? `Consulta con Oficina Técnica — ${unreadCount} mensaje${unreadCount !== 1 ? 's' : ''} sin leer`
            : messages.length > 0
              ? 'Consulta con Oficina Técnica — abrir hilo'
              : 'Consultar a Oficina Técnica sobre este ítem'}
          className={[
            'relative grid h-7 w-7 shrink-0 place-items-center rounded-input border transition-theme',
            unreadCount > 0
              ? 'border-info bg-info-soft text-info motion-safe:animate-breathe-novelty'
              : threadOpen || messages.length > 0
                ? 'border-accent bg-accent-soft text-accent-ink'
                : 'border-line-2 bg-surface-2 text-faint hover:text-fg',
          ].join(' ')}
        >
          {messages.length > 0
            ? <Mail className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            : <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />}
          {unreadCount > 0 && (
            <span className="absolute -right-1 -top-1 grid h-3.5 min-w-3.5 place-items-center rounded-full bg-info px-0.5 text-[8px] font-bold tabular-nums text-bg">
              {unreadCount}
            </span>
          )}
        </button>
      </div>
    </div>
  );
}

// ── Hilo por línea (fila colSpan; excluyente con el editor de slot) ─────────

function ThreadRow({ line, messages, onAction, purchaseCase }: {
  line: Line;
  messages: LineMessageRow[];
  onAction: RunAction;
  purchaseCase: CaseRow;
}) {
  const mut = useContext(CaseMutateContext);
  const [attUrlById, setAttUrlById] = useState<Record<string, string>>({});
  const [threadErr, setThreadErr] = useState<string | null>(null);

  function sendThreadMessage(body: string, files: File[]) {
    const tmpId = `tmp-msg-${Math.random().toString(36).slice(2)}`;
    const tmp: LineMessageRow = {
      id: tmpId,
      case_id: purchaseCase.id,
      line_id: line.id,
      author_role: 'compras_b',
      body,
      created_at: new Date().toISOString(),
      attachments: files.map((f, i) => ({
        id: `${tmpId}-a${i}`, file_name: f.name, mime_type: f.type,
        storage_path: '', url: URL.createObjectURL(f),
      })),
    };
    const fd = new FormData();
    fd.set('caseId', purchaseCase.id);
    fd.set('lineId', line.id);
    fd.set('body', body);
    for (const f of files) fd.append('files', f);
    setThreadErr(null);
    onAction(async () => {
      const r = await postCaseLineMessage(fd);
      if ('success' in r && r.message.attachments?.length) {
        setAttUrlById((prev) => {
          const next = { ...prev };
          for (const a of r.message.attachments!) if (a.url) next[a.id] = a.url;
          return next;
        });
      }
      return r;
    }, () => mut.addLineMessage(tmp));
  }

  async function openAttachment(att: ThreadAttachment) {
    if (att.url) { window.open(att.url, '_blank', 'noopener'); return; }
    const res = await getLineAttachmentUrl(att.id);
    if ('error' in res) { setThreadErr(res.error); return; }
    setAttUrlById((prev) => ({ ...prev, [att.id]: res.url }));
    window.open(res.url, '_blank', 'noopener');
  }

  return (
    <tr>
      <td colSpan={9} className="bg-inset px-4 py-3 border-t border-line">
        <div className="max-w-2xl">
          <p className="text-[10px] font-semibold text-info mb-0.5">
            Consulta a Oficina Técnica — {line.designation}
          </p>
          <ConsultaThread
            messages={messages.map((m): ThreadMessage => ({
              id: m.id,
              authorRole: m.author_role === 'compras_b' ? 'compras' : 'ot',
              body: m.body,
              createdAt: m.created_at,
              attachments: m.attachments?.map((a): ThreadAttachment => ({
                id: a.id, name: a.file_name, mimeType: a.mime_type,
                url: a.url ?? attUrlById[a.id] ?? null,
              })),
            }))}
            canPost
            canAttach
            onSend={sendThreadMessage}
            onOpenAttachment={openAttachment}
            error={threadErr}
            placeholder="Preguntale a Oficina Técnica sobre este ítem…"
          />
        </div>
      </td>
    </tr>
  );
}

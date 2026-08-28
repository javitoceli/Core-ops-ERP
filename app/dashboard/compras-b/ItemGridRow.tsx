'use client';

import { useContext, useState, type ReactNode } from 'react';
import {
  Lock, MessageSquare, Mail, StickyNote, ArrowLeftRight, Package,
} from 'lucide-react';
import { netPriceArs } from '@/lib/money';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import type {
  CaseRow, SupplierLite, CaseLineRow, QuoteOptionRow, LineMessageRow,
  SegmentRow, SegmentCompositeShareRow,
} from './types';
import {
  saveQuoteOption, deleteQuoteOption, postCaseLineMessage,
  getLineAttachmentUrl, markLineReadComprasB,
  confirmInheritedOption,
} from './actions';
import {
  fmt, usdTag, netUsdUnit, effectiveNetArs, pctStr,
  CaseMutateContext, type RunAction,
} from './caseShared';
import { fmtDateAr } from './ordersShared';
import { segmentQty, segmentCoefficient, type LineBalance } from './segments';
import {
  fmtMonthAr, indexedRefArs, monthKey, monthsBetween,
} from '@/lib/priceIndex';
import { SlotEditor } from './SlotEditor';
import { PctComparison } from './PctComparison';
import { ConsultaThread, type ThreadMessage, type ThreadAttachment } from '@/components/ui/ConsultaThread';

// D — ancho FIJO de cada columna de proveedor (espejo del colGroup de
// PricingStage): permite posicionar la muesca del editor desde la DERECHA.
const PROV_COL_PX = 200;
// E.1 — acento SUTIL que vincula el panel del editor con el proveedor en
// edición (mismo tono info del recuadro del slot; color-mix = patrón aprobado
// para alpha sobre token, lección 2026-08-05).
const EDITOR_ACCENT = 'color-mix(in srgb, var(--info) 55%, var(--line-2))';

// ── LineRows — un ÍTEM del PAQUETE EN ARMADO (pulido punto 3) ───────────────
// La planilla de precios es SOLO PRECIOS: la pantalla de quien está llamando
// por teléfono y anotando. Queda: designación, cantidad (read-only — se edita
// en «1. Solicitud»), precio cotizado + actualizado, referencia (marca y
// proveedor cotizados), notas/mensajes y los tres slots de proveedor. La
// SELECCIÓN, el ESTADO y el FIJADO viven en «3. Estrategia», no acá.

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
  index: number;
  balance: LineBalance;
  /** Fusión (punto 6): desglose de procedencia del tramo (compuestos + suelto). */
  shares: SegmentCompositeShareRow[];
  optsBySegment: Map<string, QuoteOptionRow[]>;
  editing: EditingCell;
  onEdit: (segmentId: string, slot: number) => void;
  onCloseEdit: () => void;
  messages: LineMessageRow[];
  threadOpen: boolean;
  onToggleThread: () => void;
}) {
  const {
    index, line, balance, shares, optsBySegment,
    editing, onEdit, onCloseEdit, messages, threadOpen, onToggleThread, ...common
  } = props;

  // B.3 — la fila del ítem ES la de su tramo en cotización con cantidad
  // asignada (un tramo durmiente no está en el paquete).
  const seg = balance.open;
  if (!seg || segmentQty(seg) <= 1e-9) return null;

  return (
    <SegmentRowView
      {...common}
      index={index}
      line={line}
      segment={seg}
      shares={shares}
      options={optsBySegment.get(seg.id) ?? []}
      referenceCell={
        <LineReference
          line={line}
          messages={messages}
          threadOpen={threadOpen}
          onToggleThread={onToggleThread}
        />
      }
      editing={editing && editing.segmentId === seg.id ? editing.slot : null}
      onEdit={(slot) => onEdit(seg.id, slot)}
      onCloseEdit={onCloseEdit}
      extraRows={threadOpen ? <ThreadRow line={line} messages={messages} onAction={common.onAction} purchaseCase={common.purchaseCase} /> : null}
    />
  );
}

// ── Celdas ──────────────────────────────────────────────────────────────────

/** Cantidad A COMPRAR del tramo, read-only (regla maestra: se edita en
 *  «1. Solicitud»). Punto 6 — si la cantidad viene fusionada de varias
 *  procedencias (compuestos y/o suelto), el desglose va en tooltip. */
function QtyCell({ qty, stock, unit, shares }: {
  qty: number; stock: number; unit: string | null;
  shares: SegmentCompositeShareRow[];
}) {
  const hasStock = stock > 1e-9;
  const allStock = qty <= 1e-9 && hasStock;
  const shareSum = shares.reduce((s, x) => s + Number(x.qty), 0);
  const direct = Math.max(0, qty + stock - shareSum);
  const originTip = shares.length > 0
    ? [
        ...shares.map((s) => `${fmtQty(Number(s.qty))}${unit ? ` ${unit}` : ''} del compuesto ${s.composite_designation ?? '—'}`),
        direct > 1e-9 ? `${fmtQty(direct)}${unit ? ` ${unit}` : ''} suelto` : null,
      ].filter(Boolean).join(' · ')
    : null;

  const main = allStock ? (
    <div
      className="flex items-center justify-end gap-0.5 text-[10px] text-muted tabular-nums cursor-help"
      title="Tramo enteramente de stock: no se compra nada. Cotizar es opcional — sirve como búsqueda de precio de referencia."
    >
      <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
      {fmtQty(stock)}
      {unit && <span className="text-[10px]">{unit}</span>}
    </div>
  ) : (
    <div className="tabular-nums text-fg whitespace-nowrap">
      {fmtQty(qty)}
      {unit && <span className="ml-1 text-[10px] text-muted">{unit}</span>}
    </div>
  );

  return (
    <>
      {originTip ? (
        <HoverTooltip label={`Procedencia: ${originTip}`}>
          <div className="cursor-help underline decoration-dotted decoration-[color:var(--line-2)] underline-offset-2">{main}</div>
        </HoverTooltip>
      ) : main}
      {allStock ? (
        <div className="text-[9px] text-faint">ref. de stock</div>
      ) : hasStock && (
        <div className="flex items-center justify-end gap-0.5 text-[9px] text-muted tabular-nums">
          <Package className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
          +{fmtQty(stock)} stock
        </div>
      )}
    </>
  );
}

/** El unitario mostrado es el ACTUALIZADO (indexado). E.2 — tooltip CORTO con
 *  formato fijo: «Precio original: $X (MM/AAAA) — actualizado <mes> (+N%)».
 *  Sin la palabra "congelado" y sin coeficiente numérico (lo reemplaza el
 *  porcentaje). Ítem cotizado en USD: se agrega el monto USD y el dólar de esa
 *  cotización. */
function RefPriceCell({ line, coefficient, qty, appliedMonth }: {
  line: Line; coefficient: number; qty: number; appliedMonth: string;
}) {
  if (line.ref_unit_price_ars == null) return <span className="text-faint">—</span>;
  const indexed = indexedRefArs(line.ref_unit_price_ars, coefficient) ?? 0;
  const mm = line.ref_price_date ? monthKey(line.ref_price_date) : null;
  const mmStr = mm ? `${mm.slice(5, 7)}/${mm.slice(0, 4)}` : null;
  const coefPct = (coefficient - 1) * 100;
  const originTip = [
    [
      `Precio original: ${fmt(line.ref_unit_price_ars)}${mmStr ? ` (${mmStr})` : ''}`,
      line.ref_currency === 'USD' && line.ref_unit_price_usd != null
        ? `${usdTag(line.ref_unit_price_usd)}${line.ref_usd_rate != null ? ` · dólar $${Number(line.ref_usd_rate).toLocaleString('es-AR')}` : ''}`
        : null,
    ].filter(Boolean).join(' · '),
    Math.abs(coefficient - 1) > 0.0005
      ? `actualizado ${fmtMonthAr(appliedMonth)} (${coefPct > 0 ? '+' : '−'}${pctStr(Math.abs(coefPct))})`
      : null,
  ].filter(Boolean).join(' — ');
  return (
    <>
      <div className="flex items-baseline justify-between gap-1">
        <span className="shrink-0 text-[8px] text-faint">uni:</span>
        <HoverTooltip label={originTip}>
          <span className="cursor-help text-fg font-medium underline decoration-dotted decoration-[color:var(--line-2)] underline-offset-2">
            {fmt(indexed)}
          </span>
        </HoverTooltip>
      </div>
      <div className="flex items-baseline justify-between gap-1">
        <span className="shrink-0 text-[8px] text-faint">tot:</span>
        <span className="text-[9px] text-faint italic">{fmt(indexed * qty)}</span>
      </div>
    </>
  );
}

// ── Fila de TRAMO (la zona de trabajo: sólo precios) ────────────────────────

function SegmentRowView(props: CommonProps & {
  index: number;
  segment: SegmentRow;
  shares: SegmentCompositeShareRow[];
  options: QuoteOptionRow[];
  referenceCell: ReactNode;
  editing: number | null;
  onEdit: (slot: number) => void;
  onCloseEdit: () => void;
  extraRows: ReactNode;
}) {
  const {
    index, line, segment, shares, options,
    referenceCell, editing, onEdit, onCloseEdit, extraRows,
    suppliers, purchaseCase, isPending, lockedCase,
    onAction, onSaveOrDelete, globalUsdRate, globalUsdMode, liveCoef,
  } = props;
  const mut = useContext(CaseMutateContext);

  // Menor neto efectivo entre slots — PISTA (★), nunca alarma.
  const minNet = options.reduce((m, o) => {
    const eff = effectiveNetArs(o, globalUsdRate);
    return eff > 0 && (m === 0 || eff < m) ? eff : m;
  }, 0);
  // Menor plazo de entrega entre slots — misma pista, en token `info`: de un
  // vistazo se lee si el más barato es también el más rápido. Sólo cuando hay
  // al menos dos opciones con plazo (con una sola no hay comparación).
  const leadOpts = options.filter((o) => o.lead_time_days != null);
  const minLead = leadOpts.length >= 2
    ? leadOpts.reduce((m, o) => Math.min(m, o.lead_time_days as number), Infinity)
    : null;

  const segQty = segmentQty(segment);
  const coef = segmentCoefficient(segment, liveCoef);
  const refUnitIndexed = indexedRefArs(line.ref_unit_price_ars, coef);
  const appliedMonth = purchaseCase.applied_index_month
    ? monthKey(purchaseCase.applied_index_month)
    : monthKey(new Date());

  const isEditing = editing !== null;

  // C.2 (T4) — validar un heredado sin tocarlo: un click, sin diálogo.
  function confirmInherited(opt: QuoteOptionRow) {
    onAction(
      () => confirmInheritedOption(opt.id),
      () => mut.upsertOptions([{ ...opt, inherited_pending: false }]),
    );
  }

  return (
    <>
      {/* B.1 — el editor NO se funde con la fila: vuelve a ser un panel
          desplegado (revert del pulido anterior). La fila conserva su fondo. */}
      <tr className="group border-t border-line hover:bg-row-hover">
        <td className="px-2 py-1.5 text-right text-[10px] tabular-nums text-faint sticky left-0 z-10 bg-surface-2">
          {String(index + 1).padStart(2, '0')}
        </td>
        <td className="px-2 py-1.5">
          <div className="flex min-w-0 items-center gap-1.5">
            <div className="min-w-0 truncate font-medium text-fg" title={line.designation}>
              {line.designation}
            </div>
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right">
          <QtyCell qty={Number(segment.qty_buy)} stock={Number(segment.qty_stock)} unit={line.unit_symbol} shares={shares} />
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums border-l border-line">
          <RefPriceCell line={line} coefficient={coef} qty={segQty} appliedMonth={appliedMonth} />
        </td>
        <td className="px-1.5 py-1.5">{referenceCell}</td>

        {[1, 2, 3].map((slot) => {
          const opt = options.find((o) => o.slot === slot);
          const eff = opt ? effectiveNetArs(opt, globalUsdRate) : 0;
          const isMin = opt && minNet > 0 && eff === minNet;
          const isFastest = opt && minLead != null && opt.lead_time_days === minLead;
          const isEditingThis = editing === slot;
          return (
            <td
              key={slot}
              className={[
                // D — las dos columnas internas son UN bloque de ESTE
                // proveedor: pegadas entre sí y con margen contra el borde
                // derecho (pr-3.5), para que el plazo y los % no parezcan del
                // proveedor siguiente; borde entre proveedores más firme.
                'pl-2 pr-3.5 py-1.5 border-l border-line-2 cursor-pointer hover:bg-row-hover',
                isEditingThis ? 'ring-2 ring-info ring-inset bg-info-soft' : '',
              ].join(' ')}
              onClick={() => {
                if (lockedCase) return;
                if (isEditingThis) { onCloseEdit(); return; }
                // A.3 — cargar un proveedor NUEVO siempre abre el PRIMER
                // casillero libre (1 → 2 → 3): nunca quedan huecos intermedios.
                if (!opt) {
                  const firstFree = [1, 2, 3].find((s) => !options.some((o) => o.slot === s));
                  onEdit(firstFree ?? slot);
                  return;
                }
                onEdit(slot);
              }}
            >
              {opt ? (
                /* B.2 — DOS COLUMNAS INTERNAS, sin línea divisoria: a la
                   izquierda la identidad y la plata (proveedor · marca ·
                   unitario · USD); a la derecha el plazo y las dos
                   comparaciones. El contenido deja de apilarse en vertical y
                   la fila baja notablemente. */
                <div className="flex items-start gap-1.5">
                  <div className="min-w-0 flex-1 space-y-0.5">
                    <div className={`min-w-0 truncate font-medium ${opt.inherited_pending ? 'text-muted' : 'text-fg'}`}>
                      {opt.supplier_name_snapshot ?? '—'}
                    </div>
                    <div className="text-[9px] text-muted truncate">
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
                    {/* C.5 — el precio heredado sin validar se distingue a
                        simple vista (atenuado + itálica), sin color fuerte. */}
                    <div className={`text-[10px] tabular-nums ${opt.inherited_pending ? 'text-muted italic' : 'text-fg font-medium'}`}>
                      {fmt(eff)}
                      {isMin && <span className="ml-1 text-accent-ink">★</span>}
                    </div>
                    {opt.currency === 'USD' && (
                      <div className="text-[9px] tabular-nums text-faint">
                        {usdTag(netUsdUnit(opt))}
                      </div>
                    )}
                  </div>

                  <div className="w-[72px] shrink-0 space-y-0.5 text-right">
                    <div className="text-[9px] tabular-nums text-faint">
                      {opt.lead_time_days != null ? `${opt.lead_time_days}d` : '—'}
                      {isFastest && (
                        <span className="ml-1 text-[10px] text-info" title="Menor plazo de entrega entre las opciones cargadas">★</span>
                      )}
                    </div>
                    {/* 3.a — DOS comparaciones en porcentaje (montos en
                        tooltip): vs base y vs actualizado. */}
                    {!opt.inherited_pending && eff > 0 && line.ref_unit_price_ars != null && (
                      <SlotComparisons
                        eff={eff}
                        base={line.ref_unit_price_ars}
                        indexed={refUnitIndexed}
                      />
                    )}
                    {opt.inherited_pending && (
                      // C.3 — antigüedad EN LA FILA + validación de un click.
                      // E.3 — la fecha EXACTA de carga va en el tooltip.
                      <>
                        <HoverTooltip label={`Cargado el ${fmtDateAr(opt.price_date)}`}>
                          <span className="block cursor-help truncate text-[9px] italic text-faint">
                            {inheritedAgeLabel(opt.price_date)}
                          </span>
                        </HoverTooltip>
                        {/* Una fila tmp (herencia optimista en vuelo) todavía
                            no existe en el server: se confirma al llegar su id. */}
                        <button
                          type="button"
                          disabled={isPending || lockedCase || opt.id.startsWith('tmp-')}
                          onClick={(e) => { e.stopPropagation(); confirmInherited(opt); }}
                          className="text-[9px] text-accent-ink underline underline-offset-2 hover:brightness-110 disabled:opacity-50"
                          title="Validar este precio heredado como cotización de este tramo (no cambia el precio ni su fecha). Para actualizarlo, abrí el slot y escribí el precio nuevo."
                        >
                          Confirmar
                        </button>
                      </>
                    )}
                  </div>
                </div>
              ) : (
                <span className="text-[10px] text-faint italic">+ cargar</span>
              )}
            </td>
          );
        })}
      </tr>

      {isEditing && editing != null && (
        <tr>
          {/* E.1 (maqueta A) — panel desplegado con MUESCA APUNTADORA: un
              rombo en el borde superior, alineado con la columna del
              proveedor en edición (posicionado desde la derecha — las tres
              columnas de proveedor son fijas, PROV_COL_PX). La muesca y el
              borde superior llevan el acento info sutil para identificar de
              un vistazo a qué proveedor se le está cargando precio. */}
          <td colSpan={8} className="relative bg-inset px-4 pb-3 pt-2 border-t-0">
            <span
              aria-hidden
              className="pointer-events-none absolute top-[3px] z-[1] h-[11px] w-[11px] rotate-45 rounded-[1px] bg-surface-2"
              style={{
                right: `${(3 - editing + 0.5) * PROV_COL_PX - 6}px`,
                borderTop: `1px solid ${EDITOR_ACCENT}`,
                borderLeft: `1px solid ${EDITOR_ACCENT}`,
              }}
            />
            <div className="ml-6">
              <SlotEditor
                key={`${segment.id}-slot-${editing}`}
                frameStyle={{ borderTopColor: EDITOR_ACCENT }}
                slot={editing}
                option={options.find((o) => o.slot === editing)}
                line={line}
                suppliers={suppliers}
                caseId={purchaseCase.id}
                isPending={isPending}
                lockedCase={lockedCase}
                minNet={minNet}
                refUnitIndexed={refUnitIndexed}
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
                onClose={onCloseEdit}
                globalUsdRate={globalUsdRate}
                globalUsdMode={globalUsdMode}
              />
            </div>
          </td>
        </tr>
      )}
      {extraRows}
    </>
  );
}

// 3.a — las dos comparaciones del slot (widget compartido PctComparison, §7).
// B.2 — etiquetas cortas («vs base» / «vs act.») y alineadas a la derecha:
// viven en la columna interna derecha de la celda de proveedor.
function SlotComparisons({ eff, base, indexed }: {
  eff: number; base: number; indexed: number | null;
}) {
  return (
    <div className="flex flex-col items-end gap-0 text-[8.5px] leading-tight">
      <PctComparison label="vs base" value={eff} reference={base} />
      {indexed != null && Math.abs(indexed - base) > 0.005 && (
        <PctComparison label="vs act." value={eff} reference={indexed} />
      )}
    </div>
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
      <td colSpan={8} className="bg-inset px-4 py-3 border-t border-line">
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

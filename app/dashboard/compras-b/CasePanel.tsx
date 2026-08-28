'use client';

import { useEffect, useMemo, useState } from 'react';
import { FileDown, FileSpreadsheet } from 'lucide-react';
import {
  downloadCsv, openPrintWindow, escapeHtml, printMoney, printQty, printDate,
  type CsvCell,
} from '@/lib/comprasExport';
import type {
  ProjectRow, RevisionRow, CaseRow, SupplierLite, CaseLineRow, CaseLineOriginRow,
  QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
  ApprovalRow, ApprovalLineRow,
  OrderRow, OrderItemRow, OrderArrivalRow, OrderInvoiceRow, LineMessageRow,
  PriceIndexValueRow, SegmentRow, SegmentCompositeShareRow,
} from './types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { UsdRateChart, type UsdChartPoint } from '@/components/ui/charts/UsdRateChart';
import { parseDecimalAr } from '@/lib/parseDecimalAr';
import {
  fmt, fmtRev, pctStr, effectiveNetArs, isOverCotizado, isUnderCotizado,
  resultAmount, resultCls,
  CaseMutateContext, type RunAction, type CaseMutateApi, type LineLock,
  type CaseNavRequest, type CaseStageKey,
} from './caseShared';
import { setItemSelection } from './actions';
import {
  approvedItemTotal, orderedQtyByApproved,
  pendingToOrder, arrivedQtyByOrderItem, derivePedidoStage, orderRealTotal, orderStockPending,
} from './ordersShared';
import { cotizadoOriginalTotal, deriveCaseResumen } from './resumen';
import {
  deriveSegmentContext, lineBalance, lineIndexedTotal, segmentQty, segmentCoefficient,
  compositeShareReaders, stockUnitValueArs,
  type LineBalance,
} from './segments';
import {
  monthKey, resolveCoefficient, fmtMonthAr, DEFAULT_INDEX_CODE, DEFAULT_INDEX_MODE,
} from '@/lib/priceIndex';
import { StepNav, type StepDef } from './StepNav';
import { RequestStage, buildComposites, compositeBalance } from './RequestStage';
import { PricingStage, type LineRow } from './PricingStage';
import { StrategyStage } from './StrategyStage';
import { type PackageRow } from './PackageReviewPanel';
import { OrdersListStage, type ReviewItem } from './OrdersListStage';
import { TrackingStage } from './TrackingStage';
import { SummaryStage } from './SummaryStage';
import { PriceIndexPanel } from './PriceIndexPanel';

// Re-export para consumidores externos (ComprasBClient importa el tipo desde acá).
export type { CaseMutateApi, RunAction } from './caseShared';

// ── Component ────────────────────────────────────────────────────────────────

type Props = {
  project: ProjectRow;
  revision: RevisionRow;
  purchaseCase: CaseRow;
  suppliers: SupplierLite[];
  lines: CaseLineRow[];                    // planilla congelada del caso (mig 059)
  origins: CaseLineOriginRow[];            // trazabilidad (vista por compuesto)
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approvals: ApprovalRow[];                // órdenes de compra (aprobaciones B1)
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  orderArrivals: OrderArrivalRow[];
  orderInvoices: OrderInvoiceRow[];
  lineMessages: LineMessageRow[];
  /** TRAMOS del caso (mig 069) — la unidad de compra. */
  segments: SegmentRow[];
  /** Reparto por compuesto de cada tramo (mig 076). */
  segmentCompositeShares: SegmentCompositeShareRow[];
  /** Serie de índice de la org (mig 068) — alimenta la tarjeta de indexación. */
  priceIndexValues: PriceIndexValueRow[];
  /** D.6 (mig 077) — URL de consulta del índice de la org (null = default). */
  indexConsultUrl: string | null;
  focusMode: boolean;
  onToggleFocus: () => void;
  usdRateInfo: UsdRateInfo;
  /** D — serie fechada del dólar oficial (gráfico de evolución en modo auto). */
  usdSeries: UsdChartPoint[];
  caseMutate: CaseMutateApi;
  /** C1 — pestaña activa, controlada por el shell (el rail resalta el nodo). */
  stage: CaseStageKey;
  onStageChange: (s: CaseStageKey) => void;
  /** B8 — navegación desde el rail: orden/pedido a enfocar en la pestaña. */
  navRequest: CaseNavRequest | null;
  /** C1 — volver a la pantalla inicial de obras. */
  onBack: () => void;
};

export default function CasePanel(props: Props) {
  const {
    project, revision, purchaseCase, suppliers, lines, origins,
    options, selections, approvals, approvalLines, approved, consultations,
    orders, orderItems, orderArrivals, orderInvoices, lineMessages, segments,
    segmentCompositeShares, priceIndexValues, indexConsultUrl,
    focusMode, onToggleFocus, usdRateInfo, usdSeries, caseMutate,
    stage, onStageChange, navRequest, onBack,
  } = props;

  const [error, setError] = useState<string | null>(null);
  const isPending = false;
  const [activeStrategy, setActiveStrategy] = useState<'min_price' | 'min_lead' | 'equilibrio' | null>(null);
  const [equilibrioThreshold, setEquilibrioThreshold] = useState<number>(2);

  // ── USD rate global por caso ─────────────────────────────────────────────
  const [usdMode, setUsdMode] = useState<'auto' | 'manual'>(usdRateInfo.available ? 'auto' : 'manual');
  const [manualRate, setManualRate] = useState<string>(
    usdRateInfo.rate != null ? String(usdRateInfo.rate) : ''
  );
  const globalUsdRate: number | null = usdMode === 'auto'
    ? usdRateInfo.rate
    : (parseDecimalAr(manualRate) || null);

  // ── Locks por línea (B1, mig 065) ────────────────────────────────────────
  // Una línea dentro de una orden queda lockeada: 'review' = en revisión de
  // Gerencia; 'order' = ya en la Orden N (atenuada, no editable). El resto de
  // la solicitud SIGUE VIVO — no hay lock global salvo cerrado/reemplazado.
  const approvalById = useMemo(() => new Map(approvals.map((a) => [a.id, a])), [approvals]);

  // ── TRAMOS (T2, mig 069) ─────────────────────────────────────────────────
  // Estado del tramo y saldo de la línea: TODO derivado (MP §8). El lock dejó
  // de ser por línea — una línea con un tramo cerrado y otro en cotización
  // sigue viva.
  const segCtx = useMemo(
    () => deriveSegmentContext(segments, approvals, approvalLines, orders, orderItems),
    [segments, approvals, approvalLines, orders, orderItems],
  );
  // A.1 — aporte de COMPUESTOS por línea (origins `component`) y reparto por
  // tramo: el balance separa la porción suelta de la que viene de compuestos.
  const compositeQtyByLine = useMemo(() => {
    const m = new Map<string, number>();
    for (const o of origins) {
      if (o.origin_kind !== 'component') continue;
      m.set(o.line_id, (m.get(o.line_id) ?? 0) + Number(o.qty));
    }
    return m;
  }, [origins]);
  const shareSumBySegment = useMemo(() => {
    const m = new Map<string, number>();
    for (const s of segmentCompositeShares) {
      m.set(s.segment_id, (m.get(s.segment_id) ?? 0) + Number(s.qty));
    }
    return m;
  }, [segmentCompositeShares]);
  const balByLine = useMemo(() => {
    const m = new Map<string, LineBalance>();
    const shareSumOf = (segId: string) => shareSumBySegment.get(segId) ?? 0;
    // B.3 — lo cancelado/devuelto en Seguimiento vuelve al saldo disponible.
    const cancelledOf = (segId: string) => segCtx.cancelledQty.get(segId) ?? 0;
    for (const l of lines) {
      m.set(l.id, lineBalance(l, segments, segCtx.state, {
        compositeQty: compositeQtyByLine.get(l.id) ?? 0,
        shareSumOf,
        cancelledOf,
      }));
    }
    return m;
  }, [lines, segments, segCtx, compositeQtyByLine, shareSumBySegment]);
  /** Línea → id de su tramo EN COTIZACIÓN (el que reciben las acciones). */
  const openSegIdByLine = useMemo(() => {
    const m = new Map<string, string>();
    for (const [lineId, bal] of balByLine) if (bal.open) m.set(lineId, bal.open.id);
    return m;
  }, [balByLine]);

  // Mig 076 — reparto por compuesto de cada tramo + tramos con cotizaciones
  // (la bolsa preserva el trabajo al poner cantidades en cero).
  const sharesBySegment = useMemo(() => {
    const m = new Map<string, SegmentCompositeShareRow[]>();
    for (const s of segmentCompositeShares) {
      if (!m.has(s.segment_id)) m.set(s.segment_id, []);
      m.get(s.segment_id)!.push(s);
    }
    return m;
  }, [segmentCompositeShares]);
  const segsWithOptions = useMemo(() => {
    const s = new Set<string>();
    for (const o of options) if (o.segment_id) s.add(o.segment_id);
    return s;
  }, [options]);
  // B.4 — tramos con al menos una cotización VÁLIDA (no heredada sin validar):
  // la bolsa distingue «en curso — estrategia» de «— carga de precios».
  const segsWithValidOptions = useMemo(() => {
    const s = new Set<string>();
    for (const o of options) if (o.segment_id && !o.inherited_pending) s.add(o.segment_id);
    return s;
  }, [options]);

  // Coeficiente VIGENTE de la solicitud (A.0.1): gobierna TODOS los tramos en
  // cotización — incluidos los que ya tienen proveedores y elegido — y se
  // recalcula en vivo al mover código, modo, mes base o un valor del índice
  // desde la tarjeta de cabecera (sin recarga). El coeficiente del tramo se
  // SELLA recién al enviarlo a aprobación. Se conserva el objeto COMPLETO
  // (código, meses, estado): la leyenda del paquete (paso 3, Estrategia) lo muestra.
  const liveCoefInfo = useMemo(() => {
    const points = priceIndexValues.map((v) => ({
      indexCode: v.index_code,
      periodMonth: monthKey(v.period_month),
      value: Number(v.value),
      source: v.source,
      publishedAt: v.published_at,
      note: v.note,
    }));
    return resolveCoefficient({
      points,
      code: purchaseCase.index_code ?? DEFAULT_INDEX_CODE,
      baseMonth: purchaseCase.base_index_month,
      // Mig 076 — el MES APLICADO se elige en la tarjeta (null = corriente).
      appliedMonth: purchaseCase.applied_index_month
        ? monthKey(purchaseCase.applied_index_month)
        : monthKey(new Date()),
      mode: purchaseCase.index_mode ?? DEFAULT_INDEX_MODE,
    });
  }, [priceIndexValues, purchaseCase.index_code, purchaseCase.base_index_month, purchaseCase.index_mode, purchaseCase.applied_index_month]);
  const liveCoef = liveCoefInfo.coefficient;

  // El lock que ve la LÍNEA es el de su tramo más avanzado cuando ya no le
  // queda nada en cotización; con saldo vivo, la línea sigue trabajable.
  const lineLocks = useMemo(() => {
    const m = new Map<string, LineLock>();
    for (const l of lines) {
      const bal = balByLine.get(l.id);
      if (!bal || bal.open) continue;   // tiene tramo vivo → no está lockeada
      let lock: LineLock | null = null;
      for (const s of bal.segments) {
        const st = segCtx.state.get(s.id);
        if (st === 'approved' || st === 'closed') {
          lock = { kind: 'order', orderNumber: segCtx.orderNumber.get(s.id) ?? null };
          break;
        }
        if (st === 'review' && !lock) lock = { kind: 'review' };
      }
      if (lock) m.set(l.id, lock);
    }
    return m;
  }, [lines, balByLine, segCtx]);
  // Ítems congelados de órdenes VIGENTES (anuladas quedan como historial).
  const approvedActive = useMemo(
    () => approved.filter((a) => {
      if (!a.approval_id) return true; // legacy pre-backfill
      return approvalById.get(a.approval_id)?.status === 'approved';
    }),
    [approved, approvalById],
  );

  // Vista "todo aprobado" (KPIs congelados) sólo cuando TODAS las líneas están
  // en órdenes aprobadas; con aprobación parcial los KPIs siguen vivos.
  const isApproved = lines.length > 0 && lines.every((l) => lineLocks.get(l.id)?.kind === 'order');

  // ── Líneas ordenadas por impacto económico (categoría desc, línea desc) ──
  // La REFERENCIA que gobierna es la INDEXADA: precio congelado × coeficiente.
  // Un tramo SELLADO (enviado a aprobación en adelante) usa el coeficiente que
  // quedó sellado en él; los vivos siguen al vigente de la solicitud, así que
  // mover el índice actualiza la pantalla al instante sin tocar lo sellado.
  const rows: LineRow[] = useMemo(() => {
    const list: LineRow[] = lines.map((l) => {
      const bal = balByLine.get(l.id);
      const coef = segmentCoefficient(bal?.open, liveCoef);
      const refUnitIndexed = l.ref_unit_price_ars != null ? l.ref_unit_price_ars * coef : null;
      return {
        ...l,
        categoryName: l.category_name ?? '—',
        refUnitIndexed,
        // El total NO re-indexa lo ya cotizado: suma tramo por tramo con el
        // coeficiente de cada uno (MP §8) + lo sin asignar al vigente.
        subtotal: bal ? lineIndexedTotal(l.ref_unit_price_ars, bal, liveCoef) : 0,
      };
    });
    const catTotal = new Map<string, number>();
    for (const r of list) catTotal.set(r.categoryName, (catTotal.get(r.categoryName) ?? 0) + r.subtotal);
    list.sort((a, b) => {
      const tb = (catTotal.get(b.categoryName) ?? 0) - (catTotal.get(a.categoryName) ?? 0);
      if (tb !== 0) return tb;
      if (a.categoryName !== b.categoryName) return a.categoryName.localeCompare(b.categoryName);
      return b.subtotal - a.subtotal;
    });
    return list;
  }, [lines, balByLine, liveCoef]);

  // Total de referencia cubierto por precios + brecha visible (líneas sin precio).
  const totalMaterial = rows.reduce((s, r) => s + r.subtotal, 0);
  // T8.1 — el ORIGINAL (referencia congelada, sin coeficiente) acompaña al
  // vigente indexado: sin él, el gasto que supera al cotizado alarma sin
  // contexto; con ambos se entiende de dónde sale la diferencia. Fuente única
  // compartida con los totales del Resumen (§7).
  const totalOriginal = cotizadoOriginalTotal(rows);
  const sinPrecio = rows.filter((r) => r.ref_unit_price_ars == null);

  // B2 — el KPI/resumen de ESTRATEGIA opera sobre las líneas aún NO ordenadas
  // (las que están en órdenes ya tienen su total congelado en el bloque de la
  // orden). liveRows = zona de trabajo viva.
  const liveRows = useMemo(() => rows.filter((r) => !lineLocks.has(r.id)), [rows, lineLocks]);
  // Material vivo = la cantidad del tramo abierto de cada línea a referencia
  // vigente (no la línea entera: lo ya comprometido tiene su total congelado).
  const liveMaterial = liveRows.reduce((s, r) => {
    const openSeg = balByLine.get(r.id)?.open;
    const qty = openSeg ? segmentQty(openSeg) : 0;
    return s + (r.refUnitIndexed != null ? qty * r.refUnitIndexed : 0);
  }, 0);

  // C3 — selección por switches de la Estrategia: acota las estrategias
  // automáticas, el Resumen de estrategia y "Solicitar aprobación de orden".
  const [strategySel, setStrategySel] = useState<Set<string>>(new Set());
  useEffect(() => {
    // Una línea que entra a una orden (o desaparece) sale de la selección.
    setStrategySel((prev) => {
      if (prev.size === 0) return prev;
      const valid = new Set(liveRows.map((r) => r.id));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (valid.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [liveRows]);

  // C.2 (T4) — tramos con precios HEREDADOS sin validar: bloquean el envío a
  // aprobación (el server revalida; acá se deshabilita el botón con el motivo).
  const inheritedPendingSegments = useMemo(() => {
    const s = new Set<string>();
    for (const o of options) if (o.inherited_pending && o.segment_id) s.add(o.segment_id);
    return s;
  }, [options]);

  // Cotizaciones y selección cuelgan del TRAMO (mig 069).
  const selBySegment = useMemo(() => {
    const m = new Map<string, SelectionRow>();
    for (const s of selections) if (s.segment_id) m.set(s.segment_id, s);
    return m;
  }, [selections]);
  const optsBySegment = useMemo(() => {
    const m = new Map<string, QuoteOptionRow[]>();
    for (const o of options) {
      if (!o.segment_id) continue;
      if (!m.has(o.segment_id)) m.set(o.segment_id, []);
      m.get(o.segment_id)!.push(o);
    }
    for (const arr of m.values()) arr.sort((a, b) => a.slot - b.slot);
    return m;
  }, [options]);
  // Vistas de trabajo (Estrategia / resumen vivo): lo del tramo EN COTIZACIÓN.
  const selByLine = useMemo(() => {
    const m = new Map<string, SelectionRow>();
    for (const [lineId, bal] of balByLine) {
      const sel = bal.open ? selBySegment.get(bal.open.id) : undefined;
      if (sel) m.set(lineId, sel);
    }
    return m;
  }, [balByLine, selBySegment]);
  const optsByLine = useMemo(() => {
    const m = new Map<string, QuoteOptionRow[]>();
    for (const [lineId, bal] of balByLine) {
      m.set(lineId, bal.open ? (optsBySegment.get(bal.open.id) ?? []) : []);
    }
    return m;
  }, [balByLine, optsBySegment]);

  // T6.C — EL PAQUETE: los tramos listos para enviar a Gerencia. Listo = con
  // proveedor elegido, o enteramente de stock (T6.A: sin compra no se exige
  // proveedor — el stock se valoriza a la referencia indexada). Se arma acá
  // con los MISMOS derivados de la planilla (§7: una sola vara) y lo consumen
  // el PackageReviewPanel de Estrategia (revisión + envío) y el FlowPanel (mismo subset).
  const packageRows = useMemo<PackageRow[]>(() => {
    const out: PackageRow[] = [];
    // A.1 — regla de inclusión SIN excepciones: sin tildes, el paquete lo
    // componen todos los tramos listos; con AL MENOS UN tilde, EXCLUSIVAMENTE
    // los tildados (los demás quedan en sombra y NO entran, aunque tengan
    // proveedor elegido).
    const scoped = strategySel.size > 0;
    for (const r of rows) {
      if (scoped && !strategySel.has(r.id)) continue;
      const open = balByLine.get(r.id)?.open;
      if (!open) continue;
      // Mig 076 — un tramo DURMIENTE (qty 0, sólo retiene precios) no está en
      // el paquete ni se envía.
      if (segmentQty(open) <= 1e-9) continue;
      const sel = selBySegment.get(open.id);
      const opt = sel?.selected_option_id
        ? (optsBySegment.get(open.id) ?? []).find((o) => o.id === sel.selected_option_id) ?? null
        : null;
      const qtyBuy = Number(open.qty_buy);
      const qtyStock = Number(open.qty_stock);
      if (!opt && qtyBuy > 1e-9) continue;   // compra sin proveedor: no está listo
      const eff = opt ? effectiveNetArs(opt, globalUsdRate) : null;
      out.push({
        segmentId: open.id,
        designation: r.designation,
        unitSymbol: r.unit_symbol,
        qtyStock,
        qtyBuy,
        supplierName: opt?.supplier_name_snapshot ?? null,
        unitPrice: eff,
        stockUnitValue: qtyStock > 1e-9
          ? stockUnitValueArs(open, r.ref_unit_price_ars, liveCoef, eff)
          : null,
        stockByReference: qtyStock > 1e-9 && !opt && open.stock_unit_value_ars == null,
        refUnitIndexed: r.refUnitIndexed,
        inheritedPending: inheritedPendingSegments.has(open.id),
      });
    }
    return out;
  }, [rows, balByLine, selBySegment, optsBySegment, globalUsdRate, liveCoef, inheritedPendingSegments, strategySel]);

  // G.1 — ÍTEMS de las órdenes EN ESPERA DE APROBACIÓN (paso 4): el contenido
  // que se mandó, derivado en vivo de sus tramos congelados (selección
  // lockeada). Mig 080: pueden ser VARIAS a la vez — un listado por orden.
  const reviewItemsByApproval = useMemo(() => {
    const reviewIds = new Set(approvals.filter((a) => a.status === 'review').map((a) => a.id));
    const m = new Map<string, ReviewItem[]>();
    if (reviewIds.size === 0) return m;
    const lineById = new Map(lines.map((l) => [l.id, l]));
    const segById = new Map(segments.map((sg) => [sg.id, sg]));
    for (const al of approvalLines) {
      if (!reviewIds.has(al.approval_id) || !al.segment_id) continue;
      const seg = segById.get(al.segment_id);
      if (!seg) continue;
      const ln = lineById.get(al.line_id);
      const sel = selBySegment.get(seg.id);
      const opt = sel?.selected_option_id
        ? (optsBySegment.get(seg.id) ?? []).find((o) => o.id === sel.selected_option_id) ?? null
        : null;
      const eff = opt ? effectiveNetArs(opt, globalUsdRate) : null;
      if (!m.has(al.approval_id)) m.set(al.approval_id, []);
      m.get(al.approval_id)!.push({
        designation: ln?.designation ?? '—',
        unit: ln?.unit_symbol ?? null,
        qty: segmentQty(seg),
        supplier: opt?.supplier_name_snapshot ?? null,
        unitPrice: eff,
        total: eff != null ? Number(seg.qty_buy) * eff : 0,
      });
    }
    for (const list of m.values()) list.sort((a, b) => b.total - a.total);
    return m;
  }, [approvals, approvalLines, segments, lines, selBySegment, optsBySegment, globalUsdRate]);

  // G.3 — RETOMAR una orden devuelta: re-marca sus ítems como incluidos, repone
  // la selección de proveedor donde se haya perdido (fusión de tramos) y lleva
  // la vista a Estrategia. Lo que se envíe después es una orden NUEVA — sin
  // vínculo con la devuelta ni estados especiales de envío.
  function handleRetomar(approvalId: string) {
    const als = approvalLines.filter((l) => l.approval_id === approvalId);
    const lineIds: string[] = [];
    const calls: { segId: string; optId: string; lineId: string; selId?: string }[] = [];
    for (const al of als) {
      const openId = openSegIdByLine.get(al.line_id);
      if (!openId) continue;   // la línea ya está dentro de otra orden
      lineIds.push(al.line_id);
      const curSel = selBySegment.get(openId);
      if (curSel?.selected_option_id) continue;   // la elección sobrevivió intacta
      // Proveedor que tenía en la orden devuelta → misma opción del tramo vivo.
      const oldSel = selections.find((x) => x.segment_id === al.segment_id && x.selected_option_id);
      const oldOpt = oldSel ? options.find((o) => o.id === oldSel.selected_option_id) : undefined;
      const supplier = oldOpt?.supplier_name_snapshot ?? null;
      if (!supplier) continue;
      const match = (optsBySegment.get(openId) ?? [])
        .find((o) => !o.inherited_pending && o.supplier_name_snapshot === supplier);
      if (match) calls.push({ segId: openId, optId: match.id, lineId: al.line_id, selId: curSel?.id });
    }
    setStrategySel(new Set(lineIds));
    onStageChange('strategy');
    if (calls.length > 0) {
      runAction(async () => {
        for (const c of calls) {
          const r = await setItemSelection({
            caseId: purchaseCase.id, segmentId: c.segId, optionId: c.optId,
            fixedManually: false, reason: null, reasonText: null,
          });
          if (r && 'error' in r && r.error) return r;
        }
        return { success: true as const };
      }, () => caseMutate.upsertSelections(calls.map((c) => ({
        id: c.selId ?? `tmp-${c.lineId}`,
        case_id: purchaseCase.id, line_id: c.lineId, segment_id: c.segId,
        budget_item_id: null, selected_option_id: c.optId,
        fixed_manually: false, reason: null, reason_text: null,
      }))));
    }
  }

  // Stats agregados vivos — SOLO líneas fuera de órdenes (B2: el resumen de
  // estrategia opera sobre lo aún no ordenado; el avance se mide contra el
  // material vivo).
  const stats = useMemo(() => {
    let pricedSubtotal = 0;
    let selectedTotal  = 0;
    let manualFixCount = 0;
    let mandatoryBrandCount = 0;
    let overcostCount = 0;
    let savingCount = 0;
    let promoCount = 0;
    for (const r of liveRows) {
      const sel = selByLine.get(r.id);
      const openSeg = balByLine.get(r.id)?.open ?? null;
      const segQty = openSeg ? segmentQty(openSeg) : 0;
      const cotSeg = r.refUnitIndexed != null ? segQty * r.refUnitIndexed : 0;
      if (sel?.selected_option_id && openSeg) {
        const opt = options.find((o) => o.id === sel.selected_option_id);
        if (opt) {
          pricedSubtotal += cotSeg;
          const effOpt = effectiveNetArs(opt, globalUsdRate);
          const selSub = segQty * effOpt;
          selectedTotal += selSub;
          if (sel.fixed_manually) manualFixCount++;
          if (sel.reason === 'marca_obligatoria') mandatoryBrandCount++;
          if (sel.reason === 'promo_valida' || sel.reason === 'urgencia') promoCount++;
          // Sobrecosto/ahorro SIEMPRE vs el P. cotizado de referencia de la
          // línea — la comparación entre slots no lleva etiqueta de alarma.
          if (isUnderCotizado(selSub, cotSeg)) savingCount++;
          if (isOverCotizado(selSub, cotSeg)) overcostCount++;
        }
      }
    }
    return {
      progressPct: liveMaterial > 0 ? (pricedSubtotal / liveMaterial) * 100 : 0,
      pricedSubtotal,
      selectedTotal,
      diff: selectedTotal - pricedSubtotal,
      diffPct: pricedSubtotal > 0 ? ((selectedTotal - pricedSubtotal) / pricedSubtotal) * 100 : 0,
      manualFixCount, mandatoryBrandCount, overcostCount, savingCount, promoCount,
    };
  }, [liveRows, selByLine, balByLine, options, liveMaterial, globalUsdRate]);

  // Estadísticas DESDE EL SNAPSHOT APROBADO (congeladas; sin dólar vivo).
  const approvedStats = useMemo(() => {
    if (!isApproved) return null;
    let cotizado = 0;
    let elegido  = 0;
    let savingCount = 0;
    let overcostCount = 0;
    let manualFixCount = 0;
    let maxLeadDays = 0;
    const lineById = new Map(rows.map((r) => [r.id, r]));
    for (const a of approvedActive) {
      const itemTotal = approvedItemTotal(a);
      elegido += itemTotal;
      const line = a.line_id ? lineById.get(a.line_id) : undefined;
      const cot = line ? line.subtotal : 0;
      cotizado += cot;
      if (isUnderCotizado(itemTotal, cot)) savingCount++;
      if (isOverCotizado(itemTotal, cot)) overcostCount++;
      if (a.reason) manualFixCount++;
      if (a.lead_time_days_approved != null && a.lead_time_days_approved > maxLeadDays) {
        maxLeadDays = a.lead_time_days_approved;
      }
    }
    const diff = elegido - cotizado;
    const diffPct = cotizado > 0 ? (diff / cotizado) * 100 : 0;
    return {
      cotizado, elegido, diff, diffPct,
      savingCount, overcostCount, manualFixCount,
      maxLeadDays: maxLeadDays || null,
      withChoice: approvedActive.length,
    };
  }, [isApproved, approvedActive, rows]);

  const effStats = useMemo(() => {
    if (isApproved && approvedStats) {
      return {
        ...stats,
        pricedSubtotal: approvedStats.cotizado,
        selectedTotal:  approvedStats.elegido,
        diff:           approvedStats.diff,
        diffPct:        approvedStats.diffPct,
        savingCount:    approvedStats.savingCount,
        overcostCount:  approvedStats.overcostCount,
        manualFixCount: approvedStats.manualFixCount,
        progressPct:    100,
      };
    }
    return stats;
  }, [isApproved, approvedStats, stats]);

  // Críticos pendientes: top 5 ítems del PAQUETE sin precio cargado, por
  // impacto — orienta por dónde empezar a llamar en listas largas (punto 9:
  // opera sobre el paquete; sale al cargar precio).
  const criticalPending = useMemo(() => {
    return rows
      .filter((r) => {
        const open = balByLine.get(r.id)?.open;
        if (!open || segmentQty(open) <= 1e-9) return false;
        const opts = (optsBySegment.get(open.id) ?? []).filter((o) => !o.inherited_pending);
        return opts.length === 0;
      })
      .slice()
      .sort((a, b) => b.subtotal - a.subtotal)
      .slice(0, 5);
  }, [rows, balByLine, optsBySegment]);

  // ── Punto 9 — datos de las tarjetas por paso ─────────────────────────────
  // SOLICITUD: avance con desglose + cotizado vigente fusionado con la mejora
  // acumulada (desempeño de los tramos ya resueltos, del mismo derivador que
  // el Resumen — §7 una sola vara).
  const resumen = useMemo(
    () => deriveCaseResumen({
      lines, segments, approvals, approvalLines, approved: approvedActive,
      orders, orderItems,
    }),
    [lines, segments, approvals, approvalLines, approvedActive, orders, orderItems],
  );
  const resumenTotals = resumen.totals;
  // CONTEO POR PROCEDENCIA (misma vara que la tabla de Solicitud): los ítems
  // son las FILAS de la bolsa — la porción DIRECTA de cada línea (una línea
  // alimentada sólo por compuestos no es una fila) + cada COMPUESTO, medido
  // con `compositeBalance` (mínimo entre componentes). Lo aportado por un
  // compuesto se cuenta en el compuesto, nunca en el ítem que comparte producto.
  const avance = useMemo(() => {
    let completos = 0, parciales = 0, sinComprar = 0, total = 0;
    const tally = (pedida: number, committed: number) => {
      total++;
      if (pedida - committed <= 1e-9) completos++;
      else if (committed > 1e-9) parciales++;
      else sinComprar++;
    };
    for (const r of rows) {
      const bal = balByLine.get(r.id);
      if (!bal || bal.directTotal <= 1e-9) continue;
      tally(bal.directTotal, bal.directCommitted);
    }
    const readers = compositeShareReaders(
      sharesBySegment,
      new Map(segments.map((s) => [s.id, s])),
      (segId) => segCtx.cancelledQty.get(segId) ?? 0,
    );
    for (const c of buildComposites(rows, origins)) {
      const b = compositeBalance(c, balByLine, segCtx.state, segCtx.orderNumber, segsWithValidOptions, readers.myShareOf(c.key), readers.shareScaleOf);
      tally(c.qty, b.committedUnits);
    }
    return { completos, parciales, sinComprar, total };
  }, [rows, balByLine, origins, segments, sharesBySegment, segCtx, segsWithValidOptions]);
  // CARGA DE PRECIOS: avance y total del paquete en armado.
  const paquete = useMemo(() => {
    let count = 0; let withPrice = 0; let total = 0;
    for (const r of rows) {
      const open = balByLine.get(r.id)?.open;
      if (!open || segmentQty(open) <= 1e-9) continue;
      count++;
      const opts = (optsBySegment.get(open.id) ?? []).filter((o) => !o.inherited_pending);
      if (opts.length > 0) withPrice++;
      total += r.refUnitIndexed != null ? segmentQty(open) * r.refUnitIndexed : 0;
    }
    return { count, withPrice, total };
  }, [rows, balByLine, optsBySegment]);
  // ÓRDENES: cantidad de órdenes, proveedores involucrados y plata.
  const ordersCards = useMemo(() => {
    const nApproved = approvals.filter((a) => a.status === 'approved').length;
    const nReview = approvals.filter((a) => a.status === 'review').length;
    const supplierNames = new Set<string>();
    let totalAprobado = 0;
    for (const a of approvedActive) {
      if (a.supplier_name_snapshot) supplierNames.add(a.supplier_name_snapshot);
      totalAprobado += approvedItemTotal(a);
    }
    const ordered = orderedQtyByApproved(orderItems);
    let pendiente = 0;
    for (const a of approvedActive) {
      pendiente += pendingToOrder(a, ordered) * (a.net_price_ars_approved ?? 0);
    }
    return { nApproved, nReview, suppliers: supplierNames.size, totalAprobado, pendiente };
  }, [approvals, approvedActive, orderItems]);
  // SEGUIMIENTO: pedidos por etapa y caja pagada.
  const trackingCards = useMemo(() => {
    const itemsByOrder = new Map<string, OrderItemRow[]>();
    for (const it of orderItems) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id)!.push(it);
    }
    const invoicesByOrder = new Map<string, number>();
    for (const v of orderInvoices) invoicesByOrder.set(v.order_id, (invoicesByOrder.get(v.order_id) ?? 0) + 1);
    const arrived = arrivedQtyByOrderItem(orderArrivals);
    const counts = { pago: 0, facturas: 0, envio: 0, listo: 0 };
    let cajaPagada = 0;
    const apById = new Map(approvedActive.map((a) => [a.id, a]));
    // Mig 080 — la reserva de stock pendiente retiene el pedido en Envío.
    const segById = new Map(segments.map((s) => [s.id, s]));
    for (const o of orders) {
      const its = itemsByOrder.get(o.id) ?? [];
      counts[derivePedidoStage(o, its, arrived, invoicesByOrder.get(o.id) ?? 0, orderStockPending(its, segById))]++;
      if (o.paid_at) cajaPagada += orderRealTotal(its, apById);
    }
    return { total: orders.length, ...counts, cajaPagada };
  }, [orders, orderItems, orderArrivals, orderInvoices, approvedActive, segments]);

  // B.1 — el tren de seis pasos: cada tarjeta con su pulso (conteo vivo).
  const steps = useMemo<StepDef[]>(() => {
    const withFree = rows.filter((r) => (balByLine.get(r.id)?.directFree ?? 0) > 1e-9).length;
    const inPackage = openSegIdByLine.size;
    const withSel = Array.from(selByLine.values()).filter((s) => s.selected_option_id).length;
    const nReview = approvals.filter((a) => a.status === 'review').length;
    const nApproved = approvals.filter((a) => a.status === 'approved').length;
    // El paso 6 cuenta lo REGISTRADO (pagado + stock reservado), que es
    // exactamente lo que el Resumen muestra — no los tramos resueltos.
    const registered = resumen.groups.reduce(
      (s, g) => s + g.items.reduce((n, it) => n + it.tramos.length, 0), 0);
    return [
      {
        key: 'request', label: 'Solicitud',
        sub: withFree > 0 ? `${withFree} con saldo` : 'todo asignado',
      },
      {
        key: 'pricing', label: 'Carga de precios',
        sub: inPackage > 0 ? `${inPackage} incluidos` : 'sin ítems incluidos',
      },
      {
        key: 'strategy', label: 'Estrategia',
        sub: withSel > 0 ? `${withSel} con selección` : 'sin selecciones',
      },
      {
        key: 'orders', label: 'Órdenes de compra',
        sub: [
          nReview > 0 ? `${nReview} en revisión` : null,
          `${nApproved} aprobada${nApproved !== 1 ? 's' : ''}`,
        ].filter(Boolean).join(' · '),
      },
      {
        key: 'tracking', label: 'Seguimiento de pedidos',
        sub: `${orders.length} pedido${orders.length !== 1 ? 's' : ''}`,
      },
      {
        key: 'summary', label: 'Resumen de compra',
        sub: registered > 0
          ? `${registered} tramo${registered !== 1 ? 's' : ''} registrado${registered !== 1 ? 's' : ''}`
          : 'sin compras pagadas',
      },
    ];
  }, [rows, balByLine, openSegIdByLine, selByLine, approvals, orders, resumen]);

  const runAction: RunAction = (fn, optimistic) => {
    setError(null);
    optimistic?.();
    void (async () => {
      const r = await fn();
      if (r && 'error' in r && r.error) {
        setError(r.error as string);
        await caseMutate.reloadCase(purchaseCase.id);
        return;
      }
      await caseMutate.reloadCase(purchaseCase.id);
    })();
  };

  const isSuperseded = (purchaseCase.status as string) === 'superseded';
  const isReplacement = !!revision.replaces_revision_id;

  // ── Export de la planilla (Tanda 4, opción a: CSV + impresión→PDF) ────────
  // Una fila por línea de la planilla congelada: referencia cotizada + elección
  // (viva con dólar global, o del snapshot inmutable si el caso está aprobado).
  type ExportRow = {
    categoria: string; designacion: string; marca: string; cant: number;
    unidad: string; precioCot: number | null; subtotalCot: number;
    provSel: string; precioSel: number | null; subtotalSel: number | null;
    diff: number | null; estado: string;
  };
  function buildExportRows(): ExportRow[] {
    const approvedByLine = new Map(approvedActive.filter((a) => a.line_id).map((a) => [a.line_id!, a]));
    return rows.map((r) => {
      const base = {
        categoria: r.categoryName,
        designacion: r.designation,
        marca: r.brand ? (r.brand_locked ? `${r.brand} (exigida)` : r.brand) : '',
        cant: r.qty_total,
        unidad: r.unit_symbol ?? '',
        precioCot: r.ref_unit_price_ars,
        subtotalCot: r.subtotal,
      };
      if (isApproved) {
        const a = approvedByLine.get(r.id);
        if (!a) return { ...base, provSel: '', precioSel: null, subtotalSel: null, diff: null, estado: 'Sin aprobar' };
        const sub = (a.net_price_ars_approved ?? 0) * (a.quantity_approved ?? 0);
        return {
          ...base,
          provSel: a.supplier_name_snapshot ?? '',
          precioSel: a.net_price_ars_approved,
          subtotalSel: sub,
          diff: sub - r.subtotal,
          estado: a.reason ? 'Fijado' : 'Aprobado',
        };
      }
      const sel = selByLine.get(r.id);
      const opt = sel?.selected_option_id
        ? (optsByLine.get(r.id) ?? []).find((o) => o.id === sel.selected_option_id) ?? null
        : null;
      if (!opt) {
        const nOpts = (optsByLine.get(r.id) ?? []).length;
        return { ...base, provSel: '', precioSel: null, subtotalSel: null, diff: null, estado: nOpts > 0 ? 'Sin selección' : 'Sin precios' };
      }
      const eff = effectiveNetArs(opt, globalUsdRate);
      const sub = eff * r.qty_total;
      const estado = sel?.fixed_manually
        ? 'Fijado'
        : isOverCotizado(sub, r.subtotal) ? 'Sobrecosto'
        : isUnderCotizado(sub, r.subtotal) ? 'Ahorro' : 'OK';
      return {
        ...base,
        provSel: opt.supplier_name_snapshot ?? '',
        precioSel: eff,
        subtotalSel: sub,
        diff: sub - r.subtotal,
        estado,
      };
    });
  }
  const exportBaseName = `planilla-compra-${project.name.replace(/[^\w\-]+/g, '-').toLowerCase()}-rev${String(revision.revision_number).padStart(2, '0')}`;
  const exportTitle = `Planilla de compra — ${project.name} · ${fmtRev(revision.revision_number)}`;

  function handleExportCsv() {
    const data = buildExportRows();
    const rowsCsv: CsvCell[][] = [
      ['Categoría', 'Designación', 'Marca', 'Cant.', 'Unidad', 'Precio cot. unit. (ARS)', 'Subtotal cotizado (ARS)', 'Proveedor elegido', 'Precio elegido unit. (ARS)', 'Subtotal elegido (ARS)', 'Diferencia (ARS)', 'Estado'],
      ...data.map((d): CsvCell[] => [
        d.categoria, d.designacion, d.marca, d.cant, d.unidad,
        d.precioCot, d.subtotalCot, d.provSel, d.precioSel, d.subtotalSel, d.diff, d.estado,
      ]),
      [],
      ['Totales', '', '', '', '', '', effStats.pricedSubtotal, '', '', effStats.selectedTotal, effStats.diff, isApproved ? 'Snapshot aprobado' : `Avance ${Math.round(effStats.progressPct)}%`],
    ];
    downloadCsv(`${exportBaseName}.csv`, rowsCsv);
  }

  function handleExportPdf() {
    const data = buildExportRows();
    const today = new Date();
    const cell = (v: number | null) => v != null ? printMoney(v) : '—';
    const body = `
<h1>${escapeHtml(exportTitle)}</h1>
<p class="meta">${project.client ? escapeHtml(project.client) + ' · ' : ''}Emitido: ${printDate(today.toISOString())} · ${isApproved ? 'Estrategia APROBADA (snapshot inmutable)' : `En curso — avance ${Math.round(effStats.progressPct)}%`}</p>
<table>
<thead><tr>
<th>Categoría</th><th>Designación</th><th>Marca</th><th class="num">Cant.</th><th>Un.</th>
<th class="num">Precio cot.</th><th class="num">Subt. cotizado</th>
<th>Proveedor elegido</th><th class="num">Precio elegido</th><th class="num">Subt. elegido</th>
<th class="num">Diferencia</th><th>Estado</th>
</tr></thead>
<tbody>
${data.map((d) => `<tr>
<td>${escapeHtml(d.categoria)}</td><td>${escapeHtml(d.designacion)}</td><td>${escapeHtml(d.marca)}</td>
<td class="num">${printQty(d.cant)}</td><td>${escapeHtml(d.unidad)}</td>
<td class="num">${cell(d.precioCot)}</td><td class="num">${cell(d.subtotalCot)}</td>
<td>${escapeHtml(d.provSel) || '<span class="muted">—</span>'}</td>
<td class="num">${cell(d.precioSel)}</td><td class="num">${cell(d.subtotalSel)}</td>
<td class="num">${d.diff != null ? (d.diff > 0 ? '+' : '') + printMoney(d.diff) : '—'}</td>
<td>${escapeHtml(d.estado)}</td>
</tr>`).join('')}
<tr class="total">
<td colspan="6">Totales</td>
<td class="num">${printMoney(effStats.pricedSubtotal)}</td>
<td></td><td></td>
<td class="num">${printMoney(effStats.selectedTotal)}</td>
<td class="num">${(effStats.diff > 0 ? '+' : '') + printMoney(effStats.diff)}</td>
<td></td>
</tr>
</tbody>
</table>
${sinPrecio.length > 0 ? `<p class="warn">${sinPrecio.length} ítem${sinPrecio.length !== 1 ? 's' : ''} sin precio de referencia — fuera del total cotizado.</p>` : ''}`;
    openPrintWindow(exportTitle, body);
  }

  // ── B.8 — export del PASO 1 (Solicitud): SOLO categorías, numeración,
  // designación, cantidad pedida y unidad. Nada de proveedores, precios ni
  // estados. Espeja la estructura de la bolsa: compuestos armados dentro de
  // su categoría, ítems simples por su porción suelta.
  type BagExportGroup = { categoria: string; items: { num: string; designacion: string; cant: number; unidad: string }[] };
  function buildBagExportGroups(): BagExportGroup[] {
    const composites = buildComposites(rows, origins);
    const compQtyByLine = new Map<string, number>();
    for (const o of origins) {
      if (o.origin_kind !== 'component') continue;
      compQtyByLine.set(o.line_id, (compQtyByLine.get(o.line_id) ?? 0) + Number(o.qty));
    }
    const order: string[] = [];
    const byCat = new Map<string, { composites: typeof composites; lines: { designacion: string; cant: number; unidad: string }[] }>();
    const ensure = (label: string) => {
      if (!byCat.has(label)) { order.push(label); byCat.set(label, { composites: [], lines: [] }); }
      return byCat.get(label)!;
    };
    for (const r of rows) {
      const direct = Number(r.qty_total) - (compQtyByLine.get(r.id) ?? 0);
      if (direct <= 1e-9) continue;
      ensure(r.categoryName).lines.push({ designacion: r.designation, cant: direct, unidad: r.unit_symbol ?? '' });
    }
    for (const c of composites) ensure(c.category).composites.push(c);
    return order.map((categoria) => {
      const g = byCat.get(categoria)!;
      const items = [
        ...g.composites.map((c) => ({ designacion: c.designation, cant: c.qty, unidad: 'u' })),
        ...g.lines,
      ].map((it, i) => ({ ...it, num: String(i + 1).padStart(2, '0') }));
      return { categoria, items };
    });
  }
  function handleExportRequestCsv() {
    const groups = buildBagExportGroups();
    const rowsCsv: CsvCell[][] = [['Categoría', '#', 'Designación', 'Cant. pedida', 'Unidad']];
    for (const g of groups) {
      for (const it of g.items) rowsCsv.push([g.categoria, it.num, it.designacion, it.cant, it.unidad]);
      rowsCsv.push([g.categoria, '', `Subtotal — ${g.items.length} ítem${g.items.length !== 1 ? 's' : ''}`, '', '']);
    }
    downloadCsv(`solicitud-${exportBaseName}.csv`, rowsCsv);
  }
  function handleExportRequestPdf() {
    const groups = buildBagExportGroups();
    const title = `Solicitud de materiales — ${project.name} · ${fmtRev(revision.revision_number)}`;
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${project.client ? escapeHtml(project.client) + ' · ' : ''}Emitido: ${printDate(new Date().toISOString())}</p>
<table>
<thead><tr><th style="width:36px" class="num">#</th><th>Designación</th><th class="num" style="width:90px">Cant. pedida</th><th style="width:60px">Un.</th></tr></thead>
<tbody>
${groups.map((g) => `
<tr class="total"><td colspan="4">${escapeHtml(g.categoria)} <span class="muted">· ${g.items.length} ítem${g.items.length !== 1 ? 's' : ''}</span></td></tr>
${g.items.map((it) => `<tr>
<td class="num">${it.num}</td><td>${escapeHtml(it.designacion)}</td>
<td class="num">${printQty(it.cant)}</td><td>${escapeHtml(it.unidad)}</td>
</tr>`).join('')}`).join('')}
</tbody>
</table>`;
    openPrintWindow(title, body);
  }

  // ── E.5 — export del PASO 2 (Carga de precios): el paquete en armado con
  // precio cotizado, marca y proveedor de referencia. SIN columnas de
  // proveedor 1/2/3 — pensado para imprimir en A4 vertical y anotar a mano.
  type PricingExportGroup = { categoria: string; subtotal: number; items: { num: string; designacion: string; cant: number; unidad: string; precio: number | null; marca: string; proveedor: string }[] };
  function buildPricingExportGroups(): PricingExportGroup[] {
    const order: string[] = [];
    const byCat = new Map<string, PricingExportGroup['items']>();
    for (const r of rows) {
      const open = balByLine.get(r.id)?.open;
      if (!open || segmentQty(open) <= 1e-9) continue;
      if (!byCat.has(r.categoryName)) { order.push(r.categoryName); byCat.set(r.categoryName, []); }
      byCat.get(r.categoryName)!.push({
        num: '', designacion: r.designation, cant: segmentQty(open),
        unidad: r.unit_symbol ?? '', precio: r.refUnitIndexed,
        marca: r.brand ?? '', proveedor: r.ref_supplier_name ?? '',
      });
    }
    return order.map((categoria) => {
      const items = byCat.get(categoria)!.map((it, i) => ({ ...it, num: String(i + 1).padStart(2, '0') }));
      const subtotal = items.reduce((s, it) => s + (it.precio ?? 0) * it.cant, 0);
      return { categoria, subtotal, items };
    });
  }
  function handleExportPricingCsv() {
    const groups = buildPricingExportGroups();
    const rowsCsv: CsvCell[][] = [['Categoría', '#', 'Designación', 'Cant.', 'Unidad', 'Precio cot. unit. (ARS)', 'Marca', 'Proveedor ref.']];
    for (const g of groups) {
      for (const it of g.items) rowsCsv.push([g.categoria, it.num, it.designacion, it.cant, it.unidad, it.precio, it.marca, it.proveedor]);
      rowsCsv.push([g.categoria, '', 'Subtotal', '', '', g.subtotal, '', '']);
    }
    downloadCsv(`carga-precios-${exportBaseName}.csv`, rowsCsv);
  }
  function handleExportPricingPdf() {
    const groups = buildPricingExportGroups();
    const title = `Carga de precios — ${project.name} · ${fmtRev(revision.revision_number)}`;
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${project.client ? escapeHtml(project.client) + ' · ' : ''}Emitido: ${printDate(new Date().toISOString())} · precios de referencia actualizados</p>
<table>
<thead><tr>
<th style="width:30px" class="num">#</th><th>Designación</th>
<th class="num" style="width:64px">Cant.</th><th style="width:44px">Un.</th>
<th class="num" style="width:86px">Precio cot.</th><th style="width:90px">Marca</th><th style="width:110px">Proveedor ref.</th>
</tr></thead>
<tbody>
${groups.map((g) => `
<tr class="total"><td colspan="4">${escapeHtml(g.categoria)}</td><td class="num">${printMoney(g.subtotal)}</td><td colspan="2" class="muted">subtotal ref.</td></tr>
${g.items.map((it) => `<tr>
<td class="num">${it.num}</td><td>${escapeHtml(it.designacion)}</td>
<td class="num">${printQty(it.cant)}</td><td>${escapeHtml(it.unidad)}</td>
<td class="num">${it.precio != null ? printMoney(it.precio) : '—'}</td>
<td>${escapeHtml(it.marca) || '<span class="muted">—</span>'}</td>
<td>${escapeHtml(it.proveedor) || '<span class="muted">—</span>'}</td>
</tr>`).join('')}`).join('')}
</tbody>
</table>`;
    openPrintWindow(title, body);
  }

  // Los botones de la cabecera exportan LO DEL PASO activo (B.8 / E.5); el
  // resto de los pasos conserva la planilla completa (cotizado vs elegido).
  const exportPdfForStage = stage === 'request' ? handleExportRequestPdf
    : stage === 'pricing' ? handleExportPricingPdf
    : handleExportPdf;
  const exportCsvForStage = stage === 'request' ? handleExportRequestCsv
    : stage === 'pricing' ? handleExportPricingCsv
    : handleExportCsv;

  return (
    <CaseMutateContext.Provider value={caseMutate}>
    <div className="px-6 py-5">
      {isSuperseded && (
        <div className="mb-3 rounded-md border border-warn bg-warn-soft px-4 py-2 text-xs text-warn">
          <strong>Solicitud pausada por reemplazo:</strong> esta revisión fue reemplazada por una nueva por cambio de alcance.
          La carga histórica queda consultable pero las ediciones operativas están restringidas.
        </div>
      )}
      {isReplacement && !isSuperseded && (
        <div className="mb-3 rounded-md border border-warn bg-warn-soft px-4 py-2 text-xs text-warn">
          Esta es una <strong>revisión de reemplazo</strong> de una revisión anterior.
        </div>
      )}
      {isApproved && (
        <div className="mb-3 rounded-md border border-accent bg-accent-soft px-4 py-2 text-[12px] text-accent-ink">
          <strong>Solicitud completamente ordenada</strong> — todas las líneas están en órdenes de compra aprobadas (precios congelados). Cambios al dólar o a las opciones <em>no</em> modifican las órdenes.
        </div>
      )}

      {/* Breadcrumb + Focus toggle */}
      <div className="flex items-center justify-between gap-3 mb-3">
        <div className="text-ui-sm text-muted">
          <button
            type="button"
            onClick={onBack}
            className="text-faint underline-offset-2 transition-theme hover:text-fg hover:underline"
            title="Volver a la lista de obras"
          >
            Compras B
          </button>
          <span className="mx-1.5 text-faint">/</span>
          <span className="text-fg font-medium">{project.name}</span>
          {project.client && (
            <>
              <span className="mx-1.5 text-faint">·</span>
              <span className="text-muted">{project.client}</span>
            </>
          )}
          <span className="mx-1.5 text-faint">/</span>
          <span className="text-fg tabular-nums">{fmtRev(revision.revision_number)}</span>
          <span className="mx-1.5 text-faint">/</span>
          <span className="text-fg">Solicitud {String(purchaseCase.request_number ?? 1).padStart(2, '0')}</span>
        </div>
        <div className="flex items-center gap-1.5">
          {/* Export planilla (Tanda 4, opción a): CSV Excel-friendly + PDF vía
              impresión del navegador. Exporta cotizado vs elegido por línea. */}
          <button
            type="button"
            onClick={exportPdfForStage}
            className="inline-flex items-center gap-1 text-ui-sm text-muted hover:text-fg border border-line rounded px-2 py-1 transition-theme"
            title={stage === 'request'
              ? 'Exportar la solicitud (categorías, designación, cantidad y unidad) como PDF'
              : stage === 'pricing'
                ? 'Exportar los ítems incluidos (con referencia, sin proveedores) como PDF — apto A4 vertical'
                : 'Exportar la planilla como PDF (diálogo de impresión → Guardar como PDF)'}
          >
            <FileDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            PDF
          </button>
          <button
            type="button"
            onClick={exportCsvForStage}
            className="inline-flex items-center gap-1 text-ui-sm text-muted hover:text-fg border border-line rounded px-2 py-1 transition-theme"
            title={stage === 'request'
              ? 'Exportar la solicitud (categorías, designación, cantidad y unidad) como Excel'
              : stage === 'pricing'
                ? 'Exportar los ítems incluidos (con referencia, sin proveedores) como Excel'
                : 'Exportar la planilla como Excel (CSV con separador ; y acentos)'}
          >
            <FileSpreadsheet className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            Excel
          </button>
          <button
            type="button"
            onClick={onToggleFocus}
            className="text-ui-sm text-muted hover:text-fg border border-line rounded px-2 py-1"
          >
            {focusMode ? '‹‹ Salir de foco' : '›› Modo foco'}
          </button>
        </div>
      </div>

      {/* B.1 — el tren de seis pasos, prominente en la parte superior */}
      <StepNav steps={steps} active={stage} onChange={onStageChange} />

      {/* Punto 9 — cada paso muestra SOLO lo que le sirve (tarjetas por paso,
          compactas: no empujan el área de trabajo fuera de pantalla). */}

      {/* F.1 — la barra «Solicitud NN · Órdenes de compra» (solicitar
          aprobación / autorización urgente) YA NO existe en ningún paso: el
          envío a Gerencia vive en «3. Estrategia» y la aprobación directa, en
          la propia orden en revisión del paso 4. */}

      {/* C — cabecera COMPACTA: una sola fila de tarjetas del mismo alto
          (1. avance · 2. total · 3. índice CAC · 4. dólar), después el Top a
          ancho completo, y recién entonces el área de trabajo. */}
      {stage === 'request' && (
        <div className="mb-3 grid grid-cols-2 items-stretch gap-3 xl:grid-cols-4">
          <ProgressCard
            label="Avance sobre el total"
            done={avance.completos}
            total={avance.total}
            doneNoun="ítems completos"
            detail={`${avance.completos} completo${avance.completos !== 1 ? 's' : ''} · ${avance.parciales} parcial${avance.parciales !== 1 ? 'es' : ''} · ${avance.sinComprar} sin comprar`}
          />
          <CotizadoCard
            vigente={totalMaterial}
            original={totalOriginal}
            baseMonth={purchaseCase.base_index_month}
            mejora={-resumenTotals.desempeno}
            sinPrecio={sinPrecio.length}
          />
          <PriceIndexPanel
            purchaseCase={purchaseCase}
            values={priceIndexValues}
            quotedBaseMonth={revision.emitted_at ? monthKey(new Date(revision.emitted_at)) : null}
            consultUrl={indexConsultUrl}
            isApproved={isApproved}
            onAction={runAction}
            mutate={caseMutate}
          />
          <UsdRateCard
            info={usdRateInfo}
            series={usdSeries}
            mode={usdMode}
            manualRate={manualRate}
            onChangeMode={setUsdMode}
            onChangeManualRate={setManualRate}
            isApproved={isApproved}
          />
        </div>
      )}

      {stage === 'pricing' && (
        <>
          <div className="mb-3 grid grid-cols-2 items-stretch gap-3 xl:grid-cols-4">
            <ProgressCard
              label="Avance de carga de precios"
              done={paquete.withPrice}
              total={paquete.count}
              doneNoun="con precio cargado"
              detail={paquete.count > 0 && paquete.withPrice >= paquete.count
                ? 'todo lo incluido cotizado'
                : `restan ${paquete.count - paquete.withPrice} sin cotizar`}
            />
            <Card
              label="Total de ítems incluidos"
              value={fmt(paquete.total)}
              valueSuffix="+ IVA"
              sub="a precio de referencia actualizado"
            />
            <PriceIndexPanel
              purchaseCase={purchaseCase}
              values={priceIndexValues}
              quotedBaseMonth={revision.emitted_at ? monthKey(new Date(revision.emitted_at)) : null}
              consultUrl={indexConsultUrl}
              isApproved={isApproved}
              onAction={runAction}
              mutate={caseMutate}
            />
            <UsdRateCard
              info={usdRateInfo}
              series={usdSeries}
              mode={usdMode}
              manualRate={manualRate}
              onChangeMode={setUsdMode}
              onChangeManualRate={setManualRate}
              isApproved={isApproved}
            />
          </div>
          {/* Top por impacto pendiente — a ancho completo, opera sobre el
              paquete; sale al cargar precio. */}
          {criticalPending.length > 0 && (
            <div className="mb-3 rounded-lg border border-line bg-surface-2 px-4 py-2">
              <div className="flex items-baseline justify-between gap-3">
                <h3 className="text-ui-label font-semibold uppercase tracking-label text-muted">
                  Top {criticalPending.length} por impacto pendiente
                </h3>
                <span className="text-ui-label text-faint">sin precio cargado — salen al cotizar</span>
              </div>
              <ol className="mt-1 divide-y divide-line">
                {criticalPending.map((r, i) => (
                  <li key={r.id} className="flex items-center gap-3 py-1">
                    <span className="w-4 shrink-0 text-right text-ui-body font-semibold tabular-nums text-faint">{i + 1}</span>
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-hidden />
                    <span className="min-w-0 flex-1 truncate text-ui-base text-fg" title={r.designation}>
                      {r.designation}
                      <span className="ml-2 text-ui-sm text-faint">{r.categoryName}</span>
                    </span>
                    <span className="shrink-0 text-ui-base font-medium tabular-nums text-fg">{fmt(r.subtotal)}</span>
                  </li>
                ))}
              </ol>
            </div>
          )}
        </>
      )}

      {stage === 'orders' && (
        <div className="mb-3 grid grid-cols-3 gap-3">
          <Card
            label="Órdenes de compra"
            value={String(ordersCards.nApproved)}
            sub={ordersCards.nReview > 0
              ? `aprobadas · ${ordersCards.nReview} en revisión de Gerencia`
              : 'aprobadas'}
          />
          <Card
            label="Proveedores involucrados"
            value={String(ordersCards.suppliers)}
            sub="en las órdenes aprobadas"
          />
          <Card
            label="Total aprobado"
            value={fmt(ordersCards.totalAprobado)}
            sub={ordersCards.pendiente > 1 ? `restan pedir ${fmt(ordersCards.pendiente)}` : 'todo pedido'}
          />
        </div>
      )}

      {stage === 'tracking' && trackingCards.total > 0 && (
        <div className="mb-3 grid grid-cols-2 gap-3">
          <Card
            label="Pedidos"
            value={String(trackingCards.total)}
            sub={[
              trackingCards.pago > 0 ? `${trackingCards.pago} por pagar` : null,
              trackingCards.facturas > 0 ? `${trackingCards.facturas} sin comprobante` : null,
              trackingCards.envio > 0 ? `${trackingCards.envio} en camino` : null,
              trackingCards.listo > 0 ? `${trackingCards.listo} listos` : null,
            ].filter(Boolean).join(' · ') || 'sin movimientos'}
          />
          <Card
            label="Caja pagada"
            value={fmt(trackingCards.cajaPagada)}
            sub="pedidos pagados, a precio real"
          />
        </div>
      )}

      {error && (
        <div className="mb-3 rounded-md border border-neg bg-neg-soft px-4 py-2 text-xs text-neg">{error}</div>
      )}

      {stage === 'request' && (
        <RequestStage
          rows={rows}
          origins={origins}
          shares={segmentCompositeShares}
          balByLine={balByLine}
          segStates={segCtx.state}
          segOrderNumber={segCtx.orderNumber}
          segClosedOn={segCtx.closedOn}
          segsWithOptions={segsWithOptions}
          segsWithValidOptions={segsWithValidOptions}
          segCancelled={segCtx.cancelledQty}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={runAction}
        />
      )}
      {stage === 'pricing'  && (
        <PricingStage
          rows={rows}
          purchaseCase={purchaseCase}
          suppliers={suppliers}
          optsBySegment={optsBySegment}
          sharesBySegment={sharesBySegment}
          balByLine={balByLine}
          liveCoef={liveCoef}
          isPending={isPending}
          onAction={runAction}
          activeStrategy={activeStrategy}
          caseId={purchaseCase.id}
          globalUsdRate={globalUsdRate}
          globalUsdMode={usdMode}
          equilibrioThreshold={equilibrioThreshold}
          lineMessages={lineMessages}
          strategyScopeIds={Array.from(strategySel).map((id) => openSegIdByLine.get(id)).filter((v): v is string => !!v)}
        />
      )}
      {stage === 'strategy' && (
        <StrategyStage
          purchaseCase={purchaseCase}
          stats={effStats}
          rows={rows}
          lineLocks={lineLocks}
          balByLine={balByLine}
          options={options}
          selByLine={selByLine}
          consultations={consultations}
          isPending={isPending}
          onAction={runAction}
          activeStrategy={activeStrategy}
          onSetStrategy={setActiveStrategy}
          globalUsdRate={globalUsdRate}
          equilibrioThreshold={equilibrioThreshold}
          onSetEquilibrioThreshold={setEquilibrioThreshold}
          isApproved={isApproved}
          approved={approvedActive}
          strategySel={strategySel}
          onSetStrategySel={setStrategySel}
          openSegIdByLine={openSegIdByLine}
          approvals={approvals}
          packageRows={packageRows}
          liveCoefInfo={liveCoefInfo}
        />
      )}
      {stage === 'orders' && (
        <OrdersListStage
          purchaseCase={purchaseCase}
          approvals={approvals}
          approvedActive={approvedActive}
          orders={orders}
          orderItems={orderItems}
          reviewItemsByApproval={reviewItemsByApproval}
          onRetomar={handleRetomar}
          isPending={isPending}
          onAction={runAction}
          focusApprovalId={navRequest?.approvalId ?? null}
          globalUsdRate={globalUsdRate}
          printHeader={{ projectName: project.name, projectClient: project.client, revisionLabel: fmtRev(revision.revision_number) }}
        />
      )}
      {stage === 'tracking' && (
        <TrackingStage
          purchaseCase={purchaseCase}
          approvals={approvals}
          approvalLines={approvalLines}
          lines={lines}
          approved={approvedActive}
          orders={orders}
          orderItems={orderItems}
          arrivals={orderArrivals}
          invoices={orderInvoices}
          suppliers={suppliers}
          segments={segments}
          isPending={isPending}
          onAction={runAction}
          focusOrderId={navRequest?.orderId ?? null}
          printHeader={{ projectName: project.name, projectClient: project.client, revisionLabel: fmtRev(revision.revision_number) }}
        />
      )}
      {stage === 'summary' && (
        <SummaryStage
          lines={lines}
          segments={segments}
          approvals={approvals}
          approvalLines={approvalLines}
          approved={approvedActive}
          orders={orders}
          orderItems={orderItems}
          shares={segmentCompositeShares}
          printHeader={{ projectName: project.name, projectClient: project.client, revisionLabel: fmtRev(revision.revision_number) }}
        />
      )}
    </div>
    </CaseMutateContext.Provider>
  );
}

// ── UI atoms ────────────────────────────────────────────────────────────────

function Card({ label, value, valueSuffix, sub, warnSub, accent }: {
  label: string; value: string; valueSuffix?: string; sub?: string; warnSub?: string; accent?: 'green' | 'red' | 'gray';
}) {
  const cls = accent === 'green' ? 'text-accent-ink' : accent === 'red' ? 'text-neg' : 'text-fg';
  return (
    <div className="h-full rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">{label}</p>
      <p className={`mt-1.5 text-base font-semibold tabular-nums ${cls}`}>
        {value}
        {valueSuffix && <span className="ml-1 text-[10px] font-normal text-faint">{valueSuffix}</span>}
      </p>
      {sub && <p className="mt-0.5 text-ui-label text-faint">{sub}</p>}
      {warnSub && <p className="mt-0.5 text-ui-label font-medium text-warn">{warnSub}</p>}
    </div>
  );
}

// Punto 9 (Solicitud) — cotizado vigente FUSIONADO con la mejora acumulada:
// número grande (vigente indexado) + «mejora del X% sobre lo cotizado» con la
// plata ya resuelta (desempeño de tramos aprobados/pagados, misma vara que el
// Resumen). Lleva el único cartel «+ IVA» del área.
function CotizadoCard({ vigente, original, baseMonth, mejora, sinPrecio }: {
  vigente: number; original: number; baseMonth: string | null;
  /** Positivo = mejora (desempeño acumulado con signo invertido). */
  mejora: number; sinPrecio: number;
}) {
  const pct = vigente > 0 ? (Math.abs(mejora) / vigente) * 100 : 0;
  const hasResult = Math.abs(mejora) > 1;
  return (
    <div className="h-full rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">Total cotizado vigente</p>
      <p className="mt-1.5 text-lg font-semibold tabular-nums leading-none text-fg">
        {fmt(vigente)}
        <span className="ml-1 text-[10px] font-normal text-faint">+ IVA</span>
      </p>
      {hasResult ? (
        /* G.5 — `mejora` viene con signo invertido (positivo = ahorro): para el
           helper de resultado se pasa el delta de COSTO (−mejora). */
        <p className={`mt-1 text-ui-label font-medium ${resultCls(-mejora)}`}>
          {mejora > 0 ? 'mejora' : 'sobrecosto'} del {pctStr(pct)} sobre lo cotizado — {resultAmount(-mejora, fmt)} hasta ahora
        </p>
      ) : (
        <p className="mt-1 text-ui-label text-faint">sin compras resueltas todavía</p>
      )}
      <p className="mt-0.5 text-ui-label text-faint">
        original {fmt(original)}{baseMonth ? ` · base ${fmtMonthAr(baseMonth)}` : ''}
        {sinPrecio > 0 && <span className="text-warn"> · {sinPrecio} sin precio, fuera del total</span>}
      </p>
    </div>
  );
}

// C — tarjeta compacta del dólar de referencia (misma fila y alto que las
// otras tres tarjetas de cabecera; antes era una franja a ancho completo).
function UsdRateCard({ info, series, mode, manualRate, onChangeMode, onChangeManualRate, isApproved }: {
  info: UsdRateInfo;
  /** D — serie fechada: el gráfico acompaña SOLO al modo automático. */
  series: UsdChartPoint[];
  mode: 'auto' | 'manual';
  manualRate: string;
  onChangeMode: (m: 'auto' | 'manual') => void;
  onChangeManualRate: (v: string) => void;
  isApproved?: boolean;
}) {
  const effective = mode === 'auto' ? info.rate : (parseDecimalAr(manualRate) || null);
  const dateStr = info.date
    ? new Date(info.date).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: '2-digit' })
    : null;
  return (
    <div className="h-full rounded-lg border border-line bg-surface-2 px-4 py-3 flex flex-col gap-1.5">
      <div className="flex items-center gap-2">
        <p className="min-w-0 flex-1 truncate text-ui-label text-muted leading-none">Dólar de referencia</p>
        <div className={[
          'flex shrink-0 items-center rounded border border-line overflow-hidden',
          isApproved ? 'opacity-60' : '',
        ].join(' ')}>
          <button
            type="button"
            onClick={() => onChangeMode('auto')}
            disabled={!info.available || isApproved}
            className={[
              'px-1.5 py-0.5 text-[9px] font-medium transition-theme disabled:cursor-not-allowed disabled:opacity-40',
              mode === 'auto' ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:bg-row-hover',
            ].join(' ')}
            title={info.available ? `Auto: ${info.source}` : 'Fuente automática no disponible'}
          >
            Auto
          </button>
          <button
            type="button"
            onClick={() => onChangeMode('manual')}
            disabled={isApproved}
            className={[
              'px-1.5 py-0.5 text-[9px] font-medium transition-theme disabled:cursor-not-allowed disabled:opacity-50',
              mode === 'manual' ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:bg-row-hover',
            ].join(' ')}
          >
            Manual
          </button>
        </div>
      </div>
      {mode === 'manual' ? (
        <input
          type="text"
          inputMode="decimal"
          value={manualRate}
          onChange={(e) => onChangeManualRate(e.target.value)}
          placeholder="rate"
          disabled={isApproved}
          className="w-28 rounded-input border border-line-2 bg-inset px-2 py-1 text-right text-base font-semibold tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent disabled:text-muted disabled:opacity-70"
        />
      ) : (
        <p className="text-base font-semibold leading-none tabular-nums text-fg">
          ${effective != null ? effective.toLocaleString('es-AR') : '—'}
        </p>
      )}
      <p className="text-ui-label leading-tight text-faint">
        {isApproved
          ? 'Dólar actual — no modifica estrategia aprobada'
          : mode === 'auto'
            ? (info.available ? `${info.source}${dateStr ? ` · ${dateStr}` : ''}` : 'Fuente automática no disponible — usando manual')
            : 'Aplicado a todos los slots USD sin override puntual'}
        {!info.available && info.error && !isApproved && (
          <span className="ml-1 text-warn" title={info.error}>Sin actualización automática.</span>
        )}
      </p>
      {/* D — la evolución del dólar acompaña SÓLO al modo automático (en
          manual el valor es fijo y una curva no significa nada). */}
      {mode === 'auto' && <div className="mt-auto"><UsdRateChart series={series} /></div>}
    </div>
  );
}

// A.4 — tarjeta de AVANCE con barra: fuente única de los dos avances del área
// (Solicitud «X de N ítems completos» y Carga de precios «X de N con precio
// cargado»). La barra es el dato de un vistazo; el detalle, la letra chica.
// Un ítem cuenta como COMPLETO sólo con saldo en cero (T8.2 — sin fracciones).
function ProgressCard({ label, done, total, doneNoun, detail }: {
  label: string; done: number; total: number; doneNoun: string; detail?: string;
}) {
  const pct = total > 0 ? (done / total) * 100 : 0;
  const clamped = Math.max(0, Math.min(100, pct));
  const barColor = pct >= 80 ? 'bg-pos' : pct >= 40 ? 'bg-info' : 'bg-warn';
  return (
    <div className="h-full rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">{label}</p>
      <p className="mt-1.5 text-lg font-semibold leading-none tabular-nums text-fg">
        {done}
        <span className="mx-1 text-ui-sm font-normal text-muted">de</span>
        {total}
        <span className="ml-1.5 text-ui-sm font-normal text-faint">{doneNoun}</span>
      </p>
      <div className="mt-2 h-1.5 rounded-full bg-bar-track overflow-hidden">
        <div className={`h-full transition-all ${barColor}`} style={{ width: `${clamped}%` }} />
      </div>
      {detail && <p className="mt-1.5 text-ui-label tabular-nums text-muted">{detail}</p>}
    </div>
  );
}

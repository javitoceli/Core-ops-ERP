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
  PriceIndexValueRow, SegmentRow,
} from './types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import {
  fmt, fmtRev, pctStr, effectiveNetArs, isOverCotizado, isUnderCotizado,
  CaseMutateContext, type RunAction, type CaseMutateApi, type LineLock,
  type CaseNavRequest, type CaseStageKey,
} from './caseShared';
import { approvedItemTotal, deriveSegmentPaidDeviation } from './ordersShared';
import { cotizadoOriginalTotal } from './resumen';
import {
  deriveSegmentContext, lineBalance, lineIndexedTotal, segmentQty, segmentCoefficient,
  stockUnitValueArs,
  type LineBalance,
} from './segments';
import {
  monthKey, resolveCoefficient, fmtMonthAr, DEFAULT_INDEX_CODE, DEFAULT_INDEX_MODE,
} from '@/lib/priceIndex';
import { FlowPanel } from './FlowPanel';
import { StepNav, type StepDef } from './StepNav';
import { RequestStage } from './RequestStage';
import { PricingStage, type LineRow } from './PricingStage';
import { StrategyStage } from './StrategyStage';
import { type PackageRow } from './PackageReviewPanel';
import { OrdersListStage } from './OrdersListStage';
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
  /** Serie de índice de la org (mig 068) — alimenta la tarjeta de indexación. */
  priceIndexValues: PriceIndexValueRow[];
  focusMode: boolean;
  onToggleFocus: () => void;
  usdRateInfo: UsdRateInfo;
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
    orders, orderItems, orderArrivals, orderInvoices, lineMessages, segments, priceIndexValues,
    focusMode, onToggleFocus, usdRateInfo, caseMutate,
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
    : (parseFloat(manualRate) || null);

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
  // T7 — desvío de pago por tramo pagado, visible en la fila (información, no
  // error): precio/proveedor realmente pagados si difieren del aprobado.
  const paidDevBySegment = useMemo(
    () => deriveSegmentPaidDeviation(orders, orderItems, new Map(approved.map((a) => [a.id, a]))),
    [orders, orderItems, approved],
  );
  const balByLine = useMemo(() => {
    const m = new Map<string, LineBalance>();
    for (const l of lines) m.set(l.id, lineBalance(l, segments, segCtx.state));
    return m;
  }, [lines, segments, segCtx]);
  /** Línea → id de su tramo EN COTIZACIÓN (el que reciben las acciones). */
  const openSegIdByLine = useMemo(() => {
    const m = new Map<string, string>();
    for (const [lineId, bal] of balByLine) if (bal.open) m.set(lineId, bal.open.id);
    return m;
  }, [balByLine]);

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
      appliedMonth: monthKey(new Date()),
      mode: purchaseCase.index_mode ?? DEFAULT_INDEX_MODE,
    });
  }, [priceIndexValues, purchaseCase.index_code, purchaseCase.base_index_month, purchaseCase.index_mode]);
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
    for (const r of rows) {
      const open = balByLine.get(r.id)?.open;
      if (!open) continue;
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
  }, [rows, balByLine, selBySegment, optsBySegment, globalUsdRate, liveCoef, inheritedPendingSegments]);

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

  // Críticos pendientes: top 5 ítems del PAQUETE sin selección por impacto —
  // orienta por dónde empezar a buscar precios en listas largas (conservado,
  // acotado al paquete en armado — B.3).
  const criticalPending = useMemo(() => {
    return rows
      .filter((r) => balByLine.get(r.id)?.open != null && !selByLine.get(r.id)?.selected_option_id)
      .slice()
      .sort((a, b) => b.subtotal - a.subtotal)
      .slice(0, 5);
  }, [rows, selByLine, balByLine]);

  // B.1 — el tren de seis pasos: cada tarjeta con su pulso (conteo vivo).
  const steps = useMemo<StepDef[]>(() => {
    const withFree = rows.filter((r) => (balByLine.get(r.id)?.free ?? 0) > 1e-9).length;
    const inPackage = openSegIdByLine.size;
    const withSel = Array.from(selByLine.values()).filter((s) => s.selected_option_id).length;
    const nReview = approvals.filter((a) => a.status === 'review').length;
    const nApproved = approvals.filter((a) => a.status === 'approved').length;
    let resolved = 0;
    for (const s of segments) if ((segCtx.state.get(s.id) ?? 'quoting') !== 'quoting') resolved++;
    return [
      {
        key: 'request', label: 'Solicitud',
        sub: withFree > 0 ? `${withFree} con saldo` : 'todo asignado',
      },
      {
        key: 'pricing', label: 'Carga de precios',
        sub: inPackage > 0 ? `${inPackage} en paquete` : 'paquete vacío',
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
        sub: resolved > 0 ? `${resolved} tramo${resolved !== 1 ? 's' : ''} resuelto${resolved !== 1 ? 's' : ''}` : 'sin movimientos',
      },
    ];
  }, [rows, balByLine, openSegIdByLine, selByLine, approvals, orders, segments, segCtx]);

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
            onClick={handleExportPdf}
            className="inline-flex items-center gap-1 text-ui-sm text-muted hover:text-fg border border-line rounded px-2 py-1 transition-theme"
            title="Exportar la planilla como PDF (diálogo de impresión → Guardar como PDF)"
          >
            <FileDown className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
            PDF
          </button>
          <button
            type="button"
            onClick={handleExportCsv}
            className="inline-flex items-center gap-1 text-ui-sm text-muted hover:text-fg border border-line rounded px-2 py-1 transition-theme"
            title="Exportar la planilla como Excel (CSV con separador ; y acentos)"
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

      {/* Flujo de órdenes de compra — panel superior consolidado (B1) */}
      <FlowPanel
        purchaseCase={purchaseCase}
        approvals={approvals}
        approvalLines={approvalLines}
        approvedActive={approvedActive}
        orders={orders}
        liveSendableSegmentIds={packageRows.map((p) => p.segmentId)}
        strategySelection={Array.from(strategySel)
          .map((id) => openSegIdByLine.get(id))
          .filter((v): v is string => !!v)}
        inheritedPendingSegmentIds={inheritedPendingSegments}
        isPending={isPending}
        onAction={runAction}
        globalUsdRate={globalUsdRate}
      />

      {/* Banda de KPIs — sensación de avance (conservada; congelada si aprobado) */}
      <div className="mb-4 grid grid-cols-2 md:grid-cols-4 gap-3">
        <Card
          // T8.1 — el VIGENTE (indexado, tramo a tramo) lleva el peso visual;
          // el original con su mes base acompaña para dar contexto a la
          // diferencia (sin él, que el gasto supere al cotizado alarma solo).
          label="Total cotizado vigente"
          value={fmt(totalMaterial)}
          // T7 — ÚNICO cartel de IVA del área: todo el circuito compara netos
          // (el renglón de material, nunca el total de factura). No repetir.
          valueSuffix="+ IVA"
          sub={[
            `original ${fmt(totalOriginal)}${purchaseCase.base_index_month ? ` · base ${fmtMonthAr(purchaseCase.base_index_month)}` : ''}`,
            sinPrecio.length > 0
              ? `${rows.length - sinPrecio.length} de ${rows.length} con referencia`
              : `${rows.length} ítem${rows.length === 1 ? '' : 's'} material`,
          ].join(' · ')}
          warnSub={sinPrecio.length > 0 ? `${sinPrecio.length} sin precio — fuera del total` : undefined}
        />
        {isApproved ? (
          <Card
            label="Avance"
            value="Todo en órdenes"
            accent="green"
            sub={`${approvedActive.length} ítem${approvedActive.length === 1 ? '' : 's'} congelados`}
          />
        ) : (
          // T8.2 — "X de N ítems": un ítem cuenta como COMPLETO sólo cuando su
          // saldo llega a cero (comprometido en tramos: stock o compra por
          // igual). Sin categorías intermedias ni fracciones — completo o no.
          // Las dos líneas secundarias siguen orientando qué falta trabajar.
          <ProgressCard
            selectedCount={rows.filter((r) => (balByLine.get(r.id)?.saldo ?? Number(r.qty_total)) <= 1e-9).length}
            totalCount={rows.length}
            unselectedWithOptions={liveRows.filter((r) => !selByLine.get(r.id)?.selected_option_id && (optsByLine.get(r.id) ?? []).length > 0).length}
            withoutProviders={liveRows.filter((r) => (optsByLine.get(r.id) ?? []).length === 0).length}
          />
        )}
        <Card
          label={isApproved ? 'Total compra aprobado' : 'Total estrategia de compra elegida'}
          value={fmt(effStats.selectedTotal)}
          sub={isApproved ? 'snapshot inmutable' : pctStr(stats.progressPct) + ' avance'}
        />
        <DiffCard
          diff={effStats.diff}
          diffPct={effStats.diffPct}
          isApproved={isApproved}
          hasChoice={isApproved
            ? approvedActive.length > 0
            : Array.from(selByLine.values()).some((s) => s.selected_option_id)}
          progressPct={effStats.progressPct}
        />
      </div>

      {/* T1 — control de indexación de la referencia congelada. Visible en toda
          la solicitud: el coeficiente gobierna la comparación de cualquier
          etapa, no sólo la carga de precios. */}
      <PriceIndexPanel
        purchaseCase={purchaseCase}
        values={priceIndexValues}
        segments={segments}
        isApproved={isApproved}
        onAction={runAction}
        mutate={caseMutate}
      />

      {/* USD rate global — visible en pricing/strategy */}
      {(stage === 'pricing' || stage === 'strategy') && (
        <UsdRatePanel
          info={usdRateInfo}
          mode={usdMode}
          manualRate={manualRate}
          onChangeMode={setUsdMode}
          onChangeManualRate={setManualRate}
          isApproved={isApproved}
        />
      )}

      {error && (
        <div className="mb-3 rounded-md border border-neg bg-neg-soft px-4 py-2 text-xs text-neg">{error}</div>
      )}

      {stage === 'request' && (
        <RequestStage
          rows={rows}
          balByLine={balByLine}
          segStates={segCtx.state}
          segOrderNumber={segCtx.orderNumber}
          segClosedOn={segCtx.closedOn}
          purchaseCase={purchaseCase}
          isPending={isPending}
          onAction={runAction}
        />
      )}
      {stage === 'pricing'  && (
        <PricingStage
          rows={rows}
          origins={origins}
          purchaseCase={purchaseCase}
          suppliers={suppliers}
          optsBySegment={optsBySegment}
          selBySegment={selBySegment}
          segStates={segCtx.state}
          segOrderNumber={segCtx.orderNumber}
          segClosedOn={segCtx.closedOn}
          segPaidDev={paidDevBySegment}
          balByLine={balByLine}
          liveCoef={liveCoef}
          isPending={isPending}
          onAction={runAction}
          criticalPending={criticalPending}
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
          isPending={isPending}
          onAction={runAction}
          focusApprovalId={navRequest?.approvalId ?? null}
          printHeader={{ projectName: project.name, projectClient: project.client, revisionLabel: fmtRev(revision.revision_number) }}
        />
      )}
      {stage === 'tracking' && (
        <TrackingStage
          purchaseCase={purchaseCase}
          approvals={approvals}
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
          liveCoef={liveCoef}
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
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-3">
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

// Diferencia vs cotizado — psicología invertida: monto grande + porcentaje.
// Mejora = verde silencioso; empeora = rojo y el card respira (alerta viva).
// Neutro cuando no hay selección. Congelado si el caso está aprobado.
// Con carga incompleta, una leyenda secundaria recuerda cuánto falta cargar
// para que el ahorro/sobrecosto parcial no se lea como resultado final.
function DiffCard({ diff, diffPct, isApproved, hasChoice, progressPct }: {
  diff: number; diffPct: number; isApproved: boolean; hasChoice: boolean; progressPct: number;
}) {
  const improves = hasChoice && diff < 0;
  const worse    = hasChoice && diff > 0;
  const missingPct = Math.max(0, 100 - progressPct);
  const incomplete = hasChoice && missingPct > 0.05;
  const label = !hasChoice
    ? 'Diferencia vs cotizado'
    : isApproved
      ? (improves ? 'Ahorro aprobado' : worse ? 'Sobrecosto aprobado' : 'Diferencia aprobada')
      : (improves ? 'Ahorro estimado' : worse ? 'Sobrecosto estimado' : 'Diferencia vs cotizado');
  const valueCls = improves ? 'text-accent-ink' : worse ? 'text-neg' : 'text-fg';
  return (
    <div className={[
      'relative overflow-hidden rounded-lg border px-4 py-3 transition-theme',
      worse
        ? 'border-neg bg-surface-2 motion-safe:animate-breathe-urgent'
        : 'border-line bg-surface-2',
    ].join(' ')}>
      {worse && (
        // Á3.8 — reflejo (sheen) periódico que recorre el card: hace la alerta
        // claramente visible sin estridencia. Sólo transform (anti-bug de
        // theming); el tinte sale del token --neg → funciona en los 3 temas.
        <span
          aria-hidden
          className="pointer-events-none absolute inset-y-0 left-0 w-1/2 motion-safe:animate-kpi-sheen"
          style={{ background: 'linear-gradient(105deg, transparent 0%, color-mix(in srgb, var(--neg) 14%, transparent) 50%, transparent 100%)' }}
        />
      )}
      <p className="text-ui-label text-muted leading-none">{label}</p>
      <p className={`mt-1.5 text-lg font-semibold tabular-nums leading-none ${valueCls}`}>
        {hasChoice ? `${diff < 0 ? '−' : diff > 0 ? '+' : ''}${fmt(Math.abs(diff))}` : '—'}
      </p>
      {!hasChoice ? (
        <p className="mt-1 text-ui-label text-faint">Sin selecciones todavía</p>
      ) : improves ? (
        <p className="mt-1 text-ui-label font-medium text-accent-ink">
          mejora del {pctStr(Math.abs(diffPct))} sobre lo cotizado
        </p>
      ) : worse ? (
        <p className="mt-1 text-ui-label font-medium text-neg">
          sobrecosto del {pctStr(Math.abs(diffPct))} sobre lo cotizado
        </p>
      ) : (
        <p className="mt-1 text-ui-label text-faint">igual a lo cotizado</p>
      )}
      {incomplete && (
        <p className="mt-0.5 text-ui-label text-faint">
          parcial — falta cargar el {pctStr(missingPct)}
        </p>
      )}
    </div>
  );
}

function UsdRatePanel({ info, mode, manualRate, onChangeMode, onChangeManualRate, isApproved }: {
  info: UsdRateInfo;
  mode: 'auto' | 'manual';
  manualRate: string;
  onChangeMode: (m: 'auto' | 'manual') => void;
  onChangeManualRate: (v: string) => void;
  isApproved?: boolean;
}) {
  const effective = mode === 'auto' ? info.rate : (parseFloat(manualRate) || null);
  const dateStr = info.date
    ? new Date(info.date).toLocaleDateString('es-AR', { day: '2-digit', month: 'short', year: '2-digit' })
    : null;
  return (
    <div className={[
      'mb-3 rounded-lg border px-3 py-2 flex items-center gap-3 flex-wrap',
      isApproved ? 'border-line bg-inset' : 'border-line bg-surface-2',
    ].join(' ')}>
      <div className="flex items-center gap-1.5">
        <span className="text-ui-label font-semibold uppercase tracking-wider text-muted">Dólar referencia</span>
      </div>
      <div className={[
        'flex items-center gap-1 rounded border border-line overflow-hidden',
        isApproved ? 'opacity-60' : '',
      ].join(' ')}>
        <button
          type="button"
          onClick={() => onChangeMode('auto')}
          disabled={!info.available || isApproved}
          className={[
            'text-ui-label font-medium px-2 py-1 transition-theme disabled:opacity-40 disabled:cursor-not-allowed',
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
            'text-ui-label font-medium px-2 py-1 transition-theme disabled:opacity-50 disabled:cursor-not-allowed',
            mode === 'manual' ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:bg-row-hover',
          ].join(' ')}
        >
          Manual
        </button>
      </div>
      {mode === 'manual' ? (
        <input
          type="text"
          inputMode="decimal"
          value={manualRate}
          onChange={(e) => onChangeManualRate(e.target.value)}
          placeholder="rate"
          disabled={isApproved}
          className="w-24 rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-sm text-right tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent disabled:text-muted disabled:opacity-70"
        />
      ) : (
        <span className="text-[12px] font-semibold tabular-nums text-fg">
          ${effective != null ? effective.toLocaleString('es-AR') : '—'}
        </span>
      )}
      <span className="text-ui-label text-faint">
        {isApproved
          ? 'Dólar actual — no modifica estrategia aprobada'
          : mode === 'auto'
            ? (info.available ? `${info.source}${dateStr ? ` · ${dateStr}` : ''}` : 'Fuente automática no disponible — usando manual')
            : 'Aplicado a todos los slots USD sin override puntual'}
      </span>
      {!info.available && info.error && !isApproved && (
        <span className="text-ui-label text-warn" title={info.error}>
          No se pudo actualizar dólar automático.
        </span>
      )}
    </div>
  );
}

// C2 — el dato principal es "X de Y" GRANDE (líneas con precio seleccionado /
// total de líneas de la solicitud); la barra deriva del MISMO conteo (guardian:
// una sola base por card) y debajo van las dos líneas que explican qué falta.
function ProgressCard({ selectedCount, totalCount, unselectedWithOptions, withoutProviders }: {
  selectedCount: number; totalCount: number;
  unselectedWithOptions: number; withoutProviders: number;
}) {
  const pct = totalCount > 0 ? (selectedCount / totalCount) * 100 : 0;
  const clamped = Math.max(0, Math.min(100, pct));
  const barColor = pct >= 80 ? 'bg-pos' : pct >= 40 ? 'bg-info' : 'bg-warn';
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">Avance</p>
      <p className="mt-1.5 text-lg font-semibold leading-none tabular-nums text-fg">
        {selectedCount}
        <span className="mx-1 text-ui-sm font-normal text-muted">de</span>
        {totalCount}
        <span className="ml-1.5 text-ui-sm font-normal text-faint">ítems completos</span>
      </p>
      <div className="mt-2 h-1.5 rounded-full bg-bar-track overflow-hidden">
        <div className={`h-full transition-all ${barColor}`} style={{ width: `${clamped}%` }} />
      </div>
      <div className="mt-1.5 space-y-0.5 text-ui-label">
        <p className={unselectedWithOptions > 0 ? 'text-warn tabular-nums' : 'text-faint tabular-nums'}>
          {unselectedWithOptions} ítem{unselectedWithOptions !== 1 ? 's' : ''} con proveedor sin seleccionar
        </p>
        <p className={withoutProviders > 0 ? 'text-warn tabular-nums' : 'text-faint tabular-nums'}>
          {withoutProviders} ítem{withoutProviders !== 1 ? 's' : ''} sin proveedor
        </p>
      </div>
    </div>
  );
}

'use client';

// ── ComprasBClient — shell del área ─────────────────────────────────────────
// Navegación patrón OT (Tanda C1): PANTALLA INICIAL de obras (ObrasHomeB,
// equivalente a "Proyectos" de OT — fuentes Compras A / OT / Gerencia +
// Archivo) → click en una obra abre su ESPACIO DE TRABAJO: rail lateral
// estilo "Estructura" (SolicitudRail: solicitud → órdenes → pedidos, con
// colapso a tira fina) + panel principal (CasePanel). El panel de columna
// fija de obras quedó eliminado (no escalaba con muchas obras activas).
// Estado local ESPEJO de props (resync por useEffect) + Optimistic UI en toda
// mutación + reload acotado por caso (getCaseData), sin refresh global.

import { useMemo, useState, useEffect, useCallback, useRef } from 'react';
import { usePathname } from 'next/navigation';
import { supabase as supabaseBrowser } from '@/lib/supabase/client';
import { createFallbackPoller, stableSignature, pickStr, createDebouncer } from '@/lib/realtimeFallback';
import type {
  ProjectRow, RevisionRow, CaseRow, SupplierLite, CaseLineRow, CaseLineOriginRow,
  QuoteOptionRow, SelectionRow, ApprovedItemRow, ConsultationRow,
  ApprovalRow, ApprovalLineRow,
  OrderRow, OrderItemRow, OrderArrivalRow, OrderInvoiceRow, LineMessageRow,
  PriceIndexValueRow, SegmentRow, SegmentCompositeShareRow,
} from './types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import type { UsdChartPoint } from '@/components/ui/charts/UsdRateChart';
import { effectiveNetArs } from '@/lib/compras-b-strategy';
import { ensurePurchaseCase, getCaseData } from './actions';
import { fmt, type CaseNavRequest, type CaseStageKey } from './caseShared';
import {
  arrivedQtyByOrderItem, deriveOrderState, orderStockPending, fmtOrderNumber, fmtApprovalNumber,
  orderDisplayName, approvedItemTotal, fmtDateAr, ORDER_STATE_STYLE,
} from './ordersShared';
import CasePanel, { type CaseMutateApi } from './CasePanel';
import { ObrasHomeB, type ObraEntry, type ObraStats } from './ObrasHomeB';
import { SolicitudRail, type CascadeVM } from './SolicitudRail';

type Props = {
  initialRevId: string | null;
  revisions: RevisionRow[];
  projects: ProjectRow[];
  cases: CaseRow[];
  suppliers: SupplierLite[];
  lines: CaseLineRow[];
  origins: CaseLineOriginRow[];
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  orderArrivals: OrderArrivalRow[];
  orderInvoices: OrderInvoiceRow[];
  lineMessages: LineMessageRow[];
  /** TRAMOS (mig 069) — la unidad de compra de cada línea. */
  segments: SegmentRow[];
  /** Reparto por compuesto de cada tramo (mig 076). */
  segmentCompositeShares: SegmentCompositeShareRow[];
  /** Serie de índice de la org (mig 068) — dato de organización, no del caso. */
  priceIndexValues: PriceIndexValueRow[];
  /** D.6 (mig 077) — URL de consulta del índice de la org (null = default). */
  indexConsultUrl: string | null;
  usdRateInfo: UsdRateInfo;
  /** D — serie fechada del dólar oficial para el gráfico de evolución. */
  usdSeries: UsdChartPoint[];
};

export default function ComprasBClient(props: Props) {
  const { initialRevId, revisions, projects, suppliers, usdRateInfo } = props;

  const pathname = usePathname();
  const [activeRevId, setActiveRevId] = useState<string | null>(initialRevId);
  const [error, setError]             = useState<string | null>(null);
  const [focusMode, setFocusMode]     = useState(false);
  const [opening, setOpening]         = useState(false);
  // C1 — pestaña activa de la solicitud (lifted: el rail resalta el nodo del
  // contexto actual) + colapso del rail (patrón Estructura de OT).
  const [stage, setStage]             = useState<CaseStageKey>('request');
  const [railCollapsed, setRailCollapsed] = useState(false);

  // URL profunda del caso (/dashboard/compras-b/caso/<revId>): el Sidebar
  // compartido colapsa al rail al salir del landing (igual que OT/Compras A).
  // pushState nativo = shallow (Next 15 lo integra con usePathname), sin
  // re-fetch del server. Back/forward del navegador reconcilian acá.
  useEffect(() => {
    const m = pathname.match(/\/compras-b\/caso\/([^/]+)/);
    const urlRev = m?.[1] ?? null;
    setActiveRevId((prev) => (prev === urlRev ? prev : urlRev));
  }, [pathname]);

  // Espejo local de las colecciones scoped al caso (Optimistic UI, Tanda C).
  const [cases, setCases]                 = useState(props.cases);
  const [lines, setLines]                 = useState(props.lines);
  const [origins, setOrigins]             = useState(props.origins);
  const [options, setOptions]             = useState(props.options);
  const [selections, setSelections]       = useState(props.selections);
  const [approvals, setApprovals]         = useState(props.approvals);
  const [approvalLines, setApprovalLines] = useState(props.approvalLines);
  const [approved, setApproved]           = useState(props.approved);
  const [consultations, setConsultations] = useState(props.consultations);
  const [orders, setOrders]               = useState(props.orders);
  const [orderItems, setOrderItems]       = useState(props.orderItems);
  const [orderArrivals, setOrderArrivals] = useState(props.orderArrivals);
  const [orderInvoices, setOrderInvoices] = useState(props.orderInvoices);
  const [lineMessages, setLineMessages]   = useState(props.lineMessages);
  const [segments, setSegments]           = useState(props.segments);
  const [segmentCompositeShares, setSegmentCompositeShares] = useState(props.segmentCompositeShares);
  const [priceIndexValues, setPriceIndexValues] = useState(props.priceIndexValues);
  useEffect(() => { setCases(props.cases); }, [props.cases]);
  useEffect(() => { setLines(props.lines); }, [props.lines]);
  useEffect(() => { setOrigins(props.origins); }, [props.origins]);
  useEffect(() => { setOptions(props.options); }, [props.options]);
  useEffect(() => { setSelections(props.selections); }, [props.selections]);
  useEffect(() => { setApprovals(props.approvals); }, [props.approvals]);
  useEffect(() => { setApprovalLines(props.approvalLines); }, [props.approvalLines]);
  useEffect(() => { setApproved(props.approved); }, [props.approved]);
  useEffect(() => { setConsultations(props.consultations); }, [props.consultations]);
  useEffect(() => { setOrders(props.orders); }, [props.orders]);
  useEffect(() => { setOrderItems(props.orderItems); }, [props.orderItems]);
  useEffect(() => { setOrderArrivals(props.orderArrivals); }, [props.orderArrivals]);
  useEffect(() => { setOrderInvoices(props.orderInvoices); }, [props.orderInvoices]);
  useEffect(() => { setLineMessages(props.lineMessages); }, [props.lineMessages]);
  useEffect(() => { setSegments(props.segments); }, [props.segments]);
  useEffect(() => { setSegmentCompositeShares(props.segmentCompositeShares); }, [props.segmentCompositeShares]);
  useEffect(() => { setPriceIndexValues(props.priceIndexValues); }, [props.priceIndexValues]);

  // Refs espejo para que reloadCase (callback estable) scopee órdenes/ítems del
  // caso sin leer estado stale ni anidar setStates.
  const ordersRef = useRef(orders);
  useEffect(() => { ordersRef.current = orders; }, [orders]);
  const orderItemsRef = useRef(orderItems);
  useEffect(() => { orderItemsRef.current = orderItems; }, [orderItems]);
  const segmentsRef = useRef(segments);
  useEffect(() => { segmentsRef.current = segments; }, [segments]);

  // ── Lookups ───────────────────────────────────────────────────────────────
  const projMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const caseByRevision = useMemo(() => new Map(cases.map((c) => [c.revision_id, c])), [cases]);
  const linesByCase = useMemo(() => {
    const m = new Map<string, CaseLineRow[]>();
    for (const l of lines) {
      if (!m.has(l.case_id)) m.set(l.case_id, []);
      m.get(l.case_id)!.push(l);
    }
    return m;
  }, [lines]);

  const globalRate = usdRateInfo.available ? usdRateInfo.rate : null;

  // ── Stats por caso (para las cards de obra) ───────────────────────────────
  const statsByCase = useMemo(() => {
    const optById = new Map(options.map((o) => [o.id, o]));
    // T2 — la selección es POR TRAMO: el avance se pondera por la cantidad del
    // tramo elegido, no por la línea entera.
    const selBySegment = new Map<string, SelectionRow>();
    for (const s of selections) {
      if (s.segment_id) selBySegment.set(s.segment_id, s);
    }
    const segsByLineId = new Map<string, SegmentRow[]>();
    for (const sg of segments) {
      if (!segsByLineId.has(sg.line_id)) segsByLineId.set(sg.line_id, []);
      segsByLineId.get(sg.line_id)!.push(sg);
    }
    const result = new Map<string, ObraStats>();
    for (const [caseId, caseLines] of linesByCase) {
      let mt = 0, pt = 0, st = 0, sinPrecio = 0;
      for (const l of caseLines) {
        const sub = l.ref_unit_price_ars != null ? l.qty_total * l.ref_unit_price_ars : 0;
        if (l.ref_unit_price_ars == null) sinPrecio++;
        mt += sub;
        for (const sg of segsByLineId.get(l.id) ?? []) {
          const sel = selBySegment.get(sg.id);
          if (!sel?.selected_option_id) continue;
          const opt = optById.get(sel.selected_option_id);
          if (!opt) continue;
          const qty = Number(sg.qty_stock) + Number(sg.qty_buy);
          pt += l.ref_unit_price_ars != null ? qty * l.ref_unit_price_ars : 0;
          st += qty * effectiveNetArs(opt, globalRate);
        }
      }
      result.set(caseId, {
        materialTotal: mt,
        progressPct: mt > 0 ? (pt / mt) * 100 : 0,
        diff: st - pt,
        pricedTotal: pt,
        sinPrecioCount: sinPrecio,
        linesCount: caseLines.length,
      });
    }
    return result;
  }, [linesByCase, options, selections, segments, globalRate]);

  // ── Clasificación por PROCEDENCIA (panel de obras) ────────────────────────
  // Las secciones Compras A / Oficina Técnica / Gerencia dicen QUIÉN ORIGINÓ la
  // solicitud de compra, no en qué estado está ni qué área la está mirando: una
  // obra entra por su origen y NO se mueve nunca de sección (mandar una orden a
  // aprobación de Gerencia no la cambia de lugar — el estado vive en el chip de
  // la tarjeta y en el paso 4). Hoy el ÚNICO origen habilitado es Oficina
  // Técnica: la revisión aceptada por el cliente es lo que abre la solicitud en
  // Compras B, así que todas las obras van ahí y las otras dos quedan vacías
  // hasta que existan esos orígenes (una compra de stock nacida en Compras A,
  // una compra directa ordenada por Gerencia).
  const obras = useMemo(() => {
    const toEntry = (r: RevisionRow): ObraEntry | null => {
      const p = projMap.get(r.project_id);
      if (!p) return null;
      const pc = caseByRevision.get(r.id) ?? null;
      return { revision: r, project: p, purchaseCase: pc, stats: pc ? statsByCase.get(pc.id) ?? null : null };
    };
    const activasOT: ObraEntry[] = [];
    const archivo: ObraEntry[] = [];
    for (const r of revisions) {
      const e = toEntry(r);
      if (!e) continue;
      const p = e.project;
      if (p.status === 'finalizado' || p.status === 'cancelado') { archivo.push(e); continue; }
      if (p.status !== 'activo') continue;
      activasOT.push(e);
    }
    return {
      activas: {
        comprasA: [] as ObraEntry[],
        oficinaTecnica: activasOT,
        gerencia: [] as ObraEntry[],
      },
      archivo,
    };
  }, [revisions, projMap, caseByRevision, statsByCase]);

  // ── B8 — cascada del rail: solicitud → órdenes → pedidos por obra ────────
  const cascadeByRev = useMemo(() => {
    const approvedByApproval = new Map<string, number>();
    const approvedById = new Map(approved.map((a) => [a.id, a]));
    for (const a of approved) {
      if (!a.approval_id) continue;
      const ap = approvals.find((x) => x.id === a.approval_id);
      if (ap?.status !== 'approved') continue;
      approvedByApproval.set(
        a.approval_id,
        (approvedByApproval.get(a.approval_id) ?? 0) + approvedItemTotal(a),
      );
    }
    const itemsByOrder = new Map<string, OrderItemRow[]>();
    for (const it of orderItems) {
      if (!itemsByOrder.has(it.order_id)) itemsByOrder.set(it.order_id, []);
      itemsByOrder.get(it.order_id)!.push(it);
    }
    const arrivedByItem = arrivedQtyByOrderItem(orderArrivals);
    // Mig 080 — la reserva de stock pendiente frena el "Completado" del pedido.
    const segById = new Map(segments.map((s) => [s.id, s]));

    const m = new Map<string, CascadeVM>();
    for (const c of cases) {
      const caseApprovals = approvals
        .filter((a) => a.case_id === c.id && a.status === 'approved')
        .sort((a, b) => (a.order_number ?? 0) - (b.order_number ?? 0));
      const inReview = approvals.some((a) => a.case_id === c.id && a.status === 'review');
      // C1 — el rail necesita el VM SIEMPRE (el nodo Solicitud existe aunque
      // no haya órdenes todavía), no sólo con flujo de aprobación en curso.
      const ordenes = caseApprovals.map((ap) => {
        const pedidos = orders
          .filter((o) => o.approval_id === ap.id)
          .sort((a, b) => a.order_number - b.order_number)
          .map((o) => {
            const its = itemsByOrder.get(o.id) ?? [];
            const st = ORDER_STATE_STYLE[deriveOrderState(o, its, arrivedByItem, orderStockPending(its, segById))];
            return {
              orderId: o.id,
              label: `${fmtOrderNumber(o)} · ${orderDisplayName(o, its, approvedById)}`,
              stateLabel: st.label,
              stateCls: st.cls,
            };
          });
        return {
          approvalId: ap.id,
          label: fmtApprovalNumber(ap.order_number),
          meta: `${ap.approved_at ? fmtDateAr(ap.approved_at) : '—'} · ${fmt(approvedByApproval.get(ap.id) ?? 0)}`,
          pedidos,
        };
      });
      m.set(c.revision_id, {
        solicitudLabel: `Solicitud ${String(c.request_number ?? 1).padStart(2, '0')}`,
        inReview,
        ordenes,
      });
    }
    return m;
  }, [cases, approvals, approved, orders, orderItems, orderArrivals, segments]);

  // B8 — click en un nodo del rail navega la interfaz a ese contexto.
  const [navRequest, setNavRequest] = useState<CaseNavRequest | null>(null);
  const navTokenRef = useRef(0);

  const activeRev  = revisions.find((r) => r.id === activeRevId) ?? null;
  const activeCase = activeRev ? caseByRevision.get(activeRev.id) ?? null : null;
  const activeProject = activeRev ? projMap.get(activeRev.project_id) ?? null : null;
  const activeLines = activeCase ? (linesByCase.get(activeCase.id) ?? []) : [];

  // Colecciones de órdenes scoped al caso activo (llegadas/facturas vía ids).
  const caseOrders = useMemo(
    () => (activeCase ? orders.filter((o) => o.case_id === activeCase.id) : []),
    [orders, activeCase],
  );
  const caseOrderItems = useMemo(() => {
    const ids = new Set(caseOrders.map((o) => o.id));
    return orderItems.filter((i) => ids.has(i.order_id));
  }, [orderItems, caseOrders]);
  const caseOrderArrivals = useMemo(() => {
    const ids = new Set(caseOrderItems.map((i) => i.id));
    return orderArrivals.filter((a) => ids.has(a.order_item_id));
  }, [orderArrivals, caseOrderItems]);
  const caseOrderInvoices = useMemo(() => {
    const ids = new Set(caseOrders.map((o) => o.id));
    return orderInvoices.filter((v) => ids.has(v.order_id));
  }, [orderInvoices, caseOrders]);
  const caseLineMessages = useMemo(
    () => (activeCase ? lineMessages.filter((m) => m.case_id === activeCase.id) : []),
    [lineMessages, activeCase],
  );
  const caseSegments = useMemo(
    () => (activeCase ? segments.filter((s) => s.case_id === activeCase.id) : []),
    [segments, activeCase],
  );
  const caseShares = useMemo(
    () => (activeCase ? segmentCompositeShares.filter((s) => s.case_id === activeCase.id) : []),
    [segmentCompositeShares, activeCase],
  );

  // Reload acotado: trae del server TODO lo scoped al caso y reemplaza su slice
  // en cada colección local (reconcilia el optimista con la verdad de la DB).
  const reloadCase = useCallback(async (caseId: string) => {
    const r = await getCaseData(caseId);
    if ('error' in r) { setError(r.error); return; }
    const d = r.data;
    if (d.case) setCases((prev) => prev.map((c) => (c.id === caseId ? d.case! : c)));
    setLines((prev) => [...prev.filter((l) => l.case_id !== caseId), ...d.lines]);
    setOrigins((prev) => [...prev.filter((o) => o.case_id !== caseId), ...d.origins]);
    setOptions((prev) => [...prev.filter((o) => o.case_id !== caseId), ...d.options]);
    setSelections((prev) => [...prev.filter((s) => s.case_id !== caseId), ...d.selections]);
    setApprovals((prev) => [...prev.filter((a) => a.case_id !== caseId), ...d.approvals]);
    setApprovalLines((prev) => [...prev.filter((l) => l.case_id !== caseId), ...d.approvalLines]);
    setApproved((prev) => [...prev.filter((a) => a.case_id !== caseId), ...d.approved]);
    setConsultations((prev) => [...prev.filter((c) => c.case_id !== caseId), ...d.consultations]);
    // Órdenes: llegadas/facturas no llevan case_id — se scopean con los ids de
    // las órdenes/ítems del caso (viejos, leídos del ref espejo + recién
    // llegados). Updaters puros, sin setState anidado.
    const oldOrderIds = new Set(ordersRef.current.filter((o) => o.case_id === caseId).map((o) => o.id));
    const newOrderIds = new Set(d.orders.map((o) => o.id));
    const inCase = (id: string) => oldOrderIds.has(id) || newOrderIds.has(id);
    const oldItemIds = new Set(orderItemsRef.current.filter((i) => inCase(i.order_id)).map((i) => i.id));
    const newItemIds = new Set(d.orderItems.map((i) => i.id));
    const itemInCase = (id: string) => oldItemIds.has(id) || newItemIds.has(id);
    setOrders((prev) => [...prev.filter((o) => o.case_id !== caseId), ...d.orders]);
    setOrderItems((prev) => [...prev.filter((i) => !inCase(i.order_id)), ...d.orderItems]);
    setOrderArrivals((prev) => [...prev.filter((a) => !itemInCase(a.order_item_id)), ...d.orderArrivals]);
    setOrderInvoices((prev) => [...prev.filter((v) => !inCase(v.order_id)), ...d.orderInvoices]);
    setLineMessages((prev) => [...prev.filter((m) => m.case_id !== caseId), ...d.lineMessages]);
    setSegments((prev) => [...prev.filter((s) => s.case_id !== caseId), ...d.segments]);
    setSegmentCompositeShares((prev) => [...prev.filter((s) => s.case_id !== caseId), ...d.segmentCompositeShares]);
    // La serie de índice es de la ORG (no del caso): se reemplaza entera.
    setPriceIndexValues(d.priceIndexValues);
  }, []);

  // API de mutación optimista que consume CasePanel (vía contexto).
  const caseMutate = useMemo<CaseMutateApi>(() => ({
    upsertSelections: (rows) => setSelections((prev) => {
      const keys = new Set(rows.map((r) => r.case_id + '|' + r.line_id));
      return [...prev.filter((s) => !keys.has(s.case_id + '|' + s.line_id)), ...rows];
    }),
    upsertOptions: (rows) => setOptions((prev) => {
      const keys = new Set(rows.map((r) => r.case_id + '|' + r.line_id + '|' + r.slot));
      return [...prev.filter((o) => !keys.has(o.case_id + '|' + o.line_id + '|' + o.slot)), ...rows];
    }),
    removeOptions: (pred) => setOptions((prev) => prev.filter((o) => !pred(o))),
    patchCase: (caseId, patch) => setCases((prev) => prev.map((c) => (c.id === caseId ? { ...c, ...patch } : c))),
    addConsultation: (c) => setConsultations((prev) => [c, ...prev]),
    patchConsultation: (id, patch) => setConsultations((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c))),
    addOrder: (o, items) => {
      setOrders((prev) => [...prev.filter((x) => x.id !== o.id), o]);
      setOrderItems((prev) => [...prev.filter((i) => i.order_id !== o.id), ...items]);
    },
    patchOrder: (id, patch) => setOrders((prev) => prev.map((o) => (o.id === id ? { ...o, ...patch } : o))),
    removeOrder: (id) => {
      setOrderItems((prevItems) => {
        const itemIds = new Set(prevItems.filter((i) => i.order_id === id).map((i) => i.id));
        setOrderArrivals((prev) => prev.filter((a) => !itemIds.has(a.order_item_id)));
        return prevItems.filter((i) => i.order_id !== id);
      });
      setOrderInvoices((prev) => prev.filter((v) => v.order_id !== id));
      setOrders((prev) => prev.filter((o) => o.id !== id));
    },
    addArrival: (a) => setOrderArrivals((prev) => [...prev.filter((x) => x.id !== a.id), a]),
    removeArrival: (id) => setOrderArrivals((prev) => prev.filter((a) => a.id !== id)),
    patchOrderItem: (id, patch) => setOrderItems((prev) => prev.map((i) => (i.id === id ? { ...i, ...patch } : i))),
    addInvoices: (rows) => setOrderInvoices((prev) => {
      const ids = new Set(rows.map((r) => r.id));
      return [...prev.filter((v) => !ids.has(v.id)), ...rows];
    }),
    removeInvoice: (id) => setOrderInvoices((prev) => prev.filter((v) => v.id !== id)),
    addLineMessage: (m) => setLineMessages((prev) => [...prev.filter((x) => x.id !== m.id), m]),
    patchLine: (lineId, patch) => setLines((prev) => prev.map((l) => (l.id === lineId ? { ...l, ...patch } : l))),
    // Órdenes de compra (aprobaciones, B1) — reflejo optimista.
    addApproval: (a, segmentIds) => {
      const lineBySegment = new Map(segmentsRef.current.map((sg) => [sg.id, sg.line_id]));
      setApprovals((prev) => [...prev.filter((x) => x.id !== a.id), a]);
      setApprovalLines((prev) => [
        ...prev.filter((l) => l.approval_id !== a.id),
        ...segmentIds.map((segmentId, i) => ({
          id: `tmp-al-${a.id}-${i}`, case_id: a.case_id, approval_id: a.id,
          line_id: lineBySegment.get(segmentId) ?? '', segment_id: segmentId,
        })),
      ]);
    },
    patchApproval: (id, patch) => setApprovals((prev) => prev.map((a) => (a.id === id ? { ...a, ...patch } : a))),
    removeApproval: (id) => {
      setApprovals((prev) => prev.filter((a) => a.id !== id));
      setApprovalLines((prev) => prev.filter((l) => l.approval_id !== id));
    },
    // Tramos (T2): alta/edición optimista de la unidad de compra.
    upsertSegments: (rows) => setSegments((prev) => {
      const ids = new Set(rows.map((r) => r.id));
      return [...prev.filter((s) => !ids.has(s.id)), ...rows];
    }),
    removeSegment: (id) => {
      setSegments((prev) => prev.filter((s) => s.id !== id));
      setSegmentCompositeShares((prev) => prev.filter((s) => s.segment_id !== id));
    },
    // Reparto por compuesto (mig 076) — clave (segment, composite).
    upsertShares: (rows) => setSegmentCompositeShares((prev) => {
      const keys = new Set(rows.map((r) => r.segment_id + '|' + r.composite_key));
      return [...prev.filter((s) => !keys.has(s.segment_id + '|' + s.composite_key)), ...rows];
    }),
    removeShares: (pred) => setSegmentCompositeShares((prev) => prev.filter((s) => !pred(s))),
    // Índice (T1): la serie es de la org — clave (código, mes, origen).
    upsertIndexValues: (rows) => setPriceIndexValues((prev) => {
      const keys = new Set(rows.map((r) => r.index_code + '|' + r.period_month + '|' + r.source));
      return [...prev.filter((v) => !keys.has(v.index_code + '|' + v.period_month + '|' + v.source)), ...rows]
        .sort((a, b) => a.period_month.localeCompare(b.period_month));
    }),
    removeIndexValue: (code, month, source) => setPriceIndexValues((prev) =>
      prev.filter((v) => !(v.index_code === code && v.period_month === month && v.source === source))),
    reloadCase,
  }), [reloadCase]);

  const handleOpenCase = useCallback((revId: string) => {
    setActiveRevId(revId);
    setError(null);
    // Reestructura B.1 — abrir una obra aterriza en el paso 1 (Solicitud);
    // una navegación con destino específico (handleNavigate) pisa esto después.
    setStage('request');
    setNavRequest(null);
    if (typeof window !== 'undefined' && !window.location.pathname.endsWith(`/caso/${revId}`)) {
      window.history.pushState(null, '', `/dashboard/compras-b/caso/${revId}`);
    }
    const rev = revisions.find((r) => r.id === revId);
    if (!rev) return;
    const pc = caseByRevision.get(revId);
    const hasLines = pc ? (linesByCase.get(pc.id)?.length ?? 0) > 0 : false;
    if (pc && hasLines) return;
    // Sólo crear/congelar si la revisión está aceptada por el cliente.
    const operative = rev.status === 'aceptada_cliente' || rev.status === 'aceptado';
    if (!operative) return;
    setOpening(true);
    void (async () => {
      const result = await ensurePurchaseCase(rev.project_id, rev.id);
      if ('error' in result && result.error) { setError(result.error); setOpening(false); return; }
      if ('caseId' in result && result.caseId) {
        const newId = result.caseId;
        setCases((prev) => (prev.some((c) => c.id === newId)
          ? prev
          : [...prev, {
              id: newId, project_id: rev.project_id, revision_id: rev.id,
              status: 'pending_pricing', request_number: 1,
              urgent_authorization_at: null,
              urgent_authorization_note: null, approved_at: null, notes: null,
              // El mes base real lo resuelve el server (mig 068) y llega con el
              // reloadCase de la línea siguiente; el optimista arranca vacío.
              base_index_month: null, base_index_month_source: null,
              index_code: null, index_mode: null, applied_index_month: null,
            }]));
        // Traer la planilla recién congelada (y todo lo scoped al caso).
        await reloadCase(newId);
      }
      setOpening(false);
    })();
  }, [revisions, caseByRevision, linesByCase, reloadCase]);

  // B8/C1 — navegar desde el rail: enfoca la pestaña/orden/pedido clickeado
  // en el panel principal (la obra ya está abierta — el rail vive dentro del
  // espacio de trabajo).
  const handleNavigate = useCallback((revId: string, target: CaseStageKey, focus?: { approvalId?: string; orderId?: string }) => {
    handleOpenCase(revId);
    setStage(target);
    navTokenRef.current += 1;
    setNavRequest({ stage: target, approvalId: focus?.approvalId, orderId: focus?.orderId, token: navTokenRef.current });
  }, [handleOpenCase]);

  // C1 — volver a la pantalla inicial de obras (shallow, igual que abrir).
  const handleBack = useCallback(() => {
    setActiveRevId(null);
    setNavRequest(null);
    if (typeof window !== 'undefined' && window.location.pathname !== '/dashboard/compras-b') {
      window.history.pushState(null, '', '/dashboard/compras-b');
    }
  }, []);

  // Deep link (/caso/<revId> por URL directa): si el caso aún no existe o no
  // está congelado, abrirlo igual que un click en la card. Corre UNA vez.
  const bootRef = useRef(false);
  useEffect(() => {
    if (bootRef.current) return;
    bootRef.current = true;
    if (initialRevId) handleOpenCase(initialRevId);
  }, [initialRevId, handleOpenCase]);

  // ── Tiempo real del caso activo (ley §11) ────────────────────────────────
  // Chat por línea (mig 062) + estado de órdenes/llegadas/facturas (mig 061):
  // canal postgres_changes scoped al caso → debounce → reloadCase (reload
  // acotado, no refresh global). Si el canal se cae, fallback de firma barata
  // (patrón RevisionWorkspace). Los montos de referencia NO van por realtime.
  const activeCaseId = activeCase?.id ?? null;
  useEffect(() => {
    if (!activeCaseId) return;
    const refresh = createDebouncer(() => { void reloadCase(activeCaseId); }, 400);

    const fallbackPoller = createFallbackPoller({
      fetchSignature: async () => {
        const orderIds = ordersRef.current.filter((o) => o.case_id === activeCaseId).map((o) => o.id);
        const orderItemIds = orderItemsRef.current
          .filter((i) => orderIds.includes(i.order_id)).map((i) => i.id);
        const [msgs, aps, ords, its, arrs, invs] = await Promise.all([
          // Adjuntos embebidos (A4, mig 064): un mensaje no cambia al recibir
          // adjuntos — la firma los incluye vía embed para no perderlos.
          supabaseBrowser
            .from('purchase_line_messages')
            .select('id, attachments:purchase_line_message_attachments(id)')
            .eq('case_id', activeCaseId)
            .order('id'),
          // Órdenes de compra (aprobaciones, B1): estado + Nº en la firma.
          supabaseBrowser
            .from('purchase_approvals')
            .select('id, status, order_number')
            .eq('case_id', activeCaseId)
            .order('id'),
          supabaseBrowser
            .from('purchase_orders')
            .select('id, order_number, real_total_ars, expected_date, supplier_name, paid_at')
            .eq('case_id', activeCaseId)
            .order('id'),
          // C6 (mig 067) — el seguimiento por ítem (reprecio, proveedor real,
          // días de entrega, cancelado) también entra a la firma del fallback.
          orderIds.length > 0
            ? supabaseBrowser
                .from('purchase_order_items')
                .select('id, real_unit_price_ars, real_supplier_name, reprice_reason, reprice_reason_text, delivery_days, cancelled_at, cancel_refunded')
                .in('order_id', orderIds)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
          orderItemIds.length > 0
            ? supabaseBrowser
                .from('purchase_order_arrivals')
                .select('id, order_item_id, qty_arrived')
                .in('order_item_id', orderItemIds)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
          orderIds.length > 0
            ? supabaseBrowser
                .from('purchase_order_invoices')
                .select('id')
                .in('order_id', orderIds)
                .order('id')
            : Promise.resolve({ data: [], error: null }),
        ]);
        if (msgs.error || aps.error || ords.error || its.error || arrs.error || invs.error) return null;
        return stableSignature([msgs.data ?? [], aps.data ?? [], ords.data ?? [], its.data ?? [], arrs.data ?? [], invs.data ?? []]);
      },
      onChange: () => { void reloadCase(activeCaseId); },
    });

    const touchesCase = (payload: { new: unknown; old: unknown }, key: string) => {
      const v = pickStr(payload.new, key) ?? pickStr(payload.old, key);
      return v === activeCaseId;
    };
    const channel = supabaseBrowser
      .channel(`compras-b-case-${activeCaseId}`)
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_line_messages' }, (payload) => {
        if (touchesCase(payload, 'case_id')) refresh.trigger();
      })
      // A4 (mig 064): los adjuntos llegan DESPUÉS del mensaje en la misma
      // action — sin esta suscripción un refresh temprano podría perderlos.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_line_message_attachments' }, () => {
        refresh.trigger();
      })
      // B1 (mig 065): aprobaciones de órdenes en vivo (Gerencia aprueba/devuelve
      // → Compras B lo ve sin F5); las líneas del subconjunto llegan después de
      // la aprobación en la misma action (mismo criterio que los adjuntos).
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_approvals' }, (payload) => {
        if (touchesCase(payload, 'case_id')) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_approval_lines' }, (payload) => {
        if (touchesCase(payload, 'case_id')) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_orders' }, (payload) => {
        if (touchesCase(payload, 'case_id')) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_order_items' }, (payload) => {
        const orderId = pickStr(payload.new, 'order_id') ?? pickStr(payload.old, 'order_id');
        if (orderId && ordersRef.current.some((o) => o.id === orderId && o.case_id === activeCaseId)) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_order_arrivals' }, (payload) => {
        const itemId = pickStr(payload.new, 'order_item_id') ?? pickStr(payload.old, 'order_item_id');
        if (itemId && orderItemsRef.current.some((i) => i.id === itemId)) refresh.trigger();
      })
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_order_invoices' }, (payload) => {
        const orderId = pickStr(payload.new, 'order_id') ?? pickStr(payload.old, 'order_id');
        if (orderId && ordersRef.current.some((o) => o.id === orderId && o.case_id === activeCaseId)) refresh.trigger();
      })
      // T2 (mig 069): los tramos cambian de cantidad y de estado.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'purchase_case_line_segments' }, (payload) => {
        if (touchesCase(payload, 'case_id')) refresh.trigger();
      })
      // T1 (mig 068): la serie de índice es de la ORG — cualquier alta/edición
      // (otra pantalla, otro usuario) tiene que verse acá sin F5.
      .on('postgres_changes', { event: '*', schema: 'public', table: 'price_index_values' }, () => {
        refresh.trigger();
      });

    channel.subscribe((status) => {
      if (status === 'SUBSCRIBED') {
        fallbackPoller.stop();
      } else if (status === 'CHANNEL_ERROR' || status === 'TIMED_OUT' || status === 'CLOSED') {
        fallbackPoller.start();
      }
    });

    return () => {
      refresh.cancel();
      fallbackPoller.dispose();
      void supabaseBrowser.removeChannel(channel);
    };
  }, [activeCaseId, reloadCase]);

  // ── Render ────────────────────────────────────────────────────────────────
  // C1 — dos estados: PANTALLA INICIAL (lista de obras, sin rail) y ESPACIO DE
  // TRABAJO de una obra (rail de estructura + panel de la solicitud).
  if (!activeRev || !activeProject) {
    return (
      <div className="flex h-full min-h-0 flex-1 flex-col bg-bg text-fg transition-theme">
        <main className="relative min-w-0 flex-1 overflow-y-auto">
          {error && (
            <div className="absolute inset-x-0 top-0 z-20 mx-auto mt-2 w-fit rounded-btn border border-neg bg-neg-soft px-3 py-1.5 text-ui-sm text-neg shadow-pop">
              {error}
            </div>
          )}
          <ObrasHomeB
            activas={obras.activas}
            archivo={obras.archivo}
            onOpen={handleOpenCase}
          />
        </main>
      </div>
    );
  }

  return (
    <div className="flex h-full min-h-0 flex-1 bg-bg text-fg transition-theme">
      {!focusMode && (
        <SolicitudRail
          obraName={activeProject.name}
          obraClient={activeProject.client}
          cascade={activeCase ? cascadeByRev.get(activeRev.id) ?? null : null}
          activeStage={stage}
          focusApprovalId={navRequest?.approvalId ?? null}
          focusOrderId={navRequest?.orderId ?? null}
          onNavigate={(target, focus) => handleNavigate(activeRev.id, target, focus)}
          onBack={handleBack}
          collapsed={railCollapsed}
          onToggleCollapse={() => setRailCollapsed((v) => !v)}
        />
      )}

      <main className="relative flex min-w-0 flex-1 flex-col overflow-y-auto">
        {error && (
          <div className="absolute inset-x-0 top-0 z-20 mx-auto mt-2 w-fit rounded-btn border border-neg bg-neg-soft px-3 py-1.5 text-ui-sm text-neg shadow-pop">
            {error}
          </div>
        )}
        {!activeCase || (opening && activeLines.length === 0) ? (
          <div className="flex flex-1 items-center justify-center">
            <p className="text-ui-base text-muted">
              {opening ? 'Abriendo la solicitud y congelando la planilla…' : 'Esta revisión no es operable en Compras B.'}
            </p>
          </div>
        ) : (
          <CasePanel
            project={activeProject}
            revision={activeRev}
            purchaseCase={activeCase}
            suppliers={suppliers}
            lines={activeLines}
            origins={origins.filter((o) => o.case_id === activeCase.id)}
            options={options.filter((o) => o.case_id === activeCase.id)}
            selections={selections.filter((s) => s.case_id === activeCase.id)}
            approvals={approvals.filter((a) => a.case_id === activeCase.id)}
            approvalLines={approvalLines.filter((l) => l.case_id === activeCase.id)}
            approved={approved.filter((a) => a.case_id === activeCase.id)}
            consultations={consultations.filter((c) => c.case_id === activeCase.id)}
            orders={caseOrders}
            orderItems={caseOrderItems}
            orderArrivals={caseOrderArrivals}
            orderInvoices={caseOrderInvoices}
            lineMessages={caseLineMessages}
            segments={caseSegments}
            segmentCompositeShares={caseShares}
            priceIndexValues={priceIndexValues}
            indexConsultUrl={props.indexConsultUrl}
            focusMode={focusMode}
            onToggleFocus={() => setFocusMode((v) => !v)}
            usdRateInfo={usdRateInfo}
            usdSeries={props.usdSeries}
            caseMutate={caseMutate}
            stage={stage}
            onStageChange={setStage}
            navRequest={navRequest}
            onBack={handleBack}
          />
        )}
      </main>
    </div>
  );
}

// Tipos de filas Supabase compartidos entre server page y client.

export type ProjectRow = {
  id: string; name: string; client: string | null;
  status: string;
  operating_area: 'oficina_tecnica_privada' | 'oficina_tecnica_publica';
};

export type RevisionRow = {
  id: string; project_id: string; revision_number: number;
  name: string | null; status: string; created_at: string;
  replaces_revision_id?: string | null;
  /** Último envío congelado al cliente — de acá sale el MES BASE COTIZADO de
   *  la indexación (D.3): dato fijo, no editable, distinto del mes aplicado. */
  emitted_at?: string | null;
};

// SOLICITUD DE COMPRA (reestructura B1): el caso ES la solicitud — hoy 1:1 con
// la revisión ("Solicitud 01"); request_number deja la entidad lista para que
// el panel futuro de OT cree la 02/03 por obra sin reestructura.
export type CaseRow = {
  id: string; project_id: string; revision_id: string; status: string;
  request_number: number;
  urgent_authorization_at: string | null;
  urgent_authorization_note: string | null;
  approved_at: string | null;
  notes: string | null;
  /** Indexación de la referencia congelada (mig 068). base_index_month = mes del
   *  ÚLTIMO envío congelado de la cotización; null ⇒ sin indexación. */
  base_index_month: string | null;
  base_index_month_source: 'cotizacion' | 'manual' | null;
  index_code: string | null;
  index_mode: 'auto' | 'manual' | null;
  /** Mes APLICADO elegido en la tarjeta de índice (mig 076). NULL = mes
   *  corriente. Gobierna el coeficiente vivo y el sellado del envío. */
  applied_index_month: string | null;
};

// ── Serie de índice (mig 068) ───────────────────────────────────────────────
// Una fila por (código, mes, origen). auto y manual conviven para el mismo mes;
// el modo activo de la solicitud decide cuál gobierna. El coeficiente NO se
// almacena: se calcula en lib/priceIndex.
export type PriceIndexValueRow = {
  id: string;
  index_code: string;
  period_month: string;       // 'YYYY-MM-01'
  value: number;
  source: 'auto' | 'manual';
  source_ref: string | null;
  published_at: string | null;
  note: string | null;
  loaded_at: string;
};

// ── ORDEN DE COMPRA (mig 065) — aprobación parcial congelada ────────────────
// Se crea al pedir aprobación (status 'review'; las líneas del subconjunto se
// lockean). Gerencia aprueba ('approved' + Nº de orden + dólar del momento) o
// devuelve ('returned'). 'annulled' = anulación posterior (sólo sin pedidos).

export type ApprovalStatus = 'review' | 'approved' | 'returned' | 'annulled';

export type ApprovalRow = {
  id: string;
  case_id: string;
  /** Nº de ORDEN — se asigna al aprobar ("Orden 01"); null mientras está en revisión. */
  order_number: number | null;
  status: ApprovalStatus;
  requested_at: string;
  approved_at: string | null;
  usd_rate_at_approval: number | null;
  return_comment: string | null;
  annul_reason: string | null;
  /** Mig 081 — sello de RETOMADA de una orden devuelta: null = retiene sus
   *  tramos (no están disponibles en los pasos 2 y 3); con sello = ya se
   *  plasmaron en la mesa de trabajo y la orden queda como registro. */
  resumed_at: string | null;
  /** Mig 081 — orden DEVUELTA que esta orden corrige (null = independiente). */
  corrects_approval_id: string | null;
  /** F.3 (mig 078) — respaldo de una AUTORIZACIÓN DIRECTA hecha desde Compras B:
   *  medio por el que llegó el OK de Gerencia y nota libre. Opcional siempre. */
  authorization_channel: string | null;
  authorization_note: string | null;
  created_at: string;
};

export type ApprovalLineRow = {
  id: string;
  case_id: string;
  approval_id: string;
  line_id: string;
  /** Tramo aprobado (mig 069). Null sólo en filas legacy pre-tramos. */
  segment_id: string | null;
};

// ── TRAMO (mig 069) ─────────────────────────────────────────────────────────
// La unidad de compra. N por línea. `qty_stock` y `qty_buy` conviven en el
// mismo tramo: total del tramo = suma de las dos. El ESTADO no se persiste (se
// deriva de dónde está el tramo, ver segments.ts) y el SALDO de la línea
// tampoco (qty_total − Σ tramos resueltos).
export type SegmentRow = {
  id: string;
  case_id: string;
  line_id: string;
  seq: number;
  qty_stock: number;
  qty_buy: number;
  /** Registro SELLADO de indexación (mig 070): se estampa al ENVIAR el tramo a
   *  aprobación — no al cotizar. NULL = tramo vivo (usa el coeficiente vigente
   *  de la solicitud, calculado al vuelo). Se descarta si la orden se devuelve
   *  o se anula; nunca se recalcula una vez aprobado/pagado. */
  index_code: string | null;
  index_mode: 'auto' | 'manual' | null;
  index_coefficient: number | null;
  index_base_month: string | null;
  index_applied_month: string | null;
  /** Valores de índice de ambos extremos al sellar (null en sellos pre-070). */
  index_base_value: number | null;
  index_applied_value: number | null;
  index_sealed_at: string | null;
  /** T5 (mig 072) — valor unitario del STOCK sellado al enviar (precio del
   *  proveedor elegido en ese momento). NULL = vivo: se valoriza al proveedor
   *  elegido o, sin proveedor, a la referencia indexada. Nunca suma a caja. */
  stock_unit_value_ars: number | null;
  /** B.6 (mig 075) — reserva de la porción de stock en Seguimiento: sellos de
   *  seguimiento (reservada / entregada), no inventario. */
  stock_reserved_at: string | null;
  stock_delivered_at: string | null;
  /** Observación corta y opcional de la reserva (mig 080). */
  stock_reserve_note: string | null;
  quoted_at: string | null;
  created_at: string;
};

export type SupplierLite = { id: string; name: string };

// ── Planilla congelada (mig 059) ────────────────────────────────────────────
// Una fila por identidad consolidada del caso: compuestos ya explotados y
// sumados con los ítems sueltos, multiplicadores aplicados, referencia
// cotizada + madurez REAL congeladas al crear el caso (snapshot declarado §8).

// §7 — mismas etiquetas canónicas de lib/priceMaturity (no un union paralelo).
export type CaseLineMaturity = import('@/lib/priceMaturity').PriceMaturity;

export type CaseLineRow = {
  id: string;
  case_id: string;
  catalog_item_id: string | null;
  designation: string;
  family_code: string | null;
  category_id: string | null;
  category_name: string | null;
  unit_symbol: string | null;
  brand: string | null;
  /** true = la marca viene exigida desde la cotización (brand_locked de receta,
   *  mig 060). El reemplazo se permite pero queda señalizado (candado + tono). */
  brand_locked: boolean;
  qty_total: number;
  ref_unit_price_ars: number | null;   // null = sin precio (no aporta al total)
  ref_maturity: CaseLineMaturity;
  ref_supplier_name: string | null;
  ref_currency: 'ARS' | 'USD' | null;
  ref_unit_price_usd: number | null;
  ref_usd_rate: number | null;
  ref_price_date: string | null;
  is_component: boolean;
  display_order: number;
  notes: string | null;
  /** Read-state del hilo por línea (mig 062): sello de última lectura de cada
   *  lado; no-leído = mensajes del otro lado posteriores al sello. */
  last_read_compras_b_at: string | null;
  last_read_ot_at: string | null;
};

// ── Hilo por línea Compras B ↔ OT (mig 062, Tanda 3) ────────────────────────

/** Adjunto de un mensaje del hilo (mig 064; bucket compartido `consulta-adjuntos`).
 *  `url` sólo viene poblada en la respuesta del envío (recién subido, firmada);
 *  para adjuntos históricos se pide perezosa vía getLineAttachmentUrl. */
export type LineMessageAttachmentRow = {
  id: string;
  file_name: string;
  mime_type: string;
  storage_path: string;
  url?: string | null;
};

export type LineMessageRow = {
  id: string;
  case_id: string;
  line_id: string;
  author_role: 'compras_b' | 'ot';
  body: string;
  created_at: string;
  attachments?: LineMessageAttachmentRow[];
};

/** Reparto por COMPUESTO de la cantidad de un tramo (mig 076): qué parte de
 *  la cantidad del tramo proviene de la asignación del compuesto armado en la
 *  bolsa. El resto del tramo es cantidad suelta (directa). */
export type SegmentCompositeShareRow = {
  id: string;
  case_id: string;
  segment_id: string;
  composite_key: string;
  composite_catalog_item_id: string | null;
  composite_designation: string | null;
  qty: number;
};

export type CaseLineOriginRow = {
  id: string;
  case_id: string;
  line_id: string;
  budget_item_id: string | null;
  origin_kind: 'direct' | 'component';
  composite_catalog_item_id: string | null;
  composite_designation: string | null;
  /** Categoría congelada en la que el compuesto fue computado en OT (mig 077).
   *  La bolsa agrupa el compuesto armado dentro de esta categoría (B.3). */
  composite_category_name: string | null;
  composite_qty: number | null;
  per_unit_qty: number | null;
  qty: number;
  ref_unit_price_ars: number | null;
};

// ── Opciones / selección / aprobación (re-keyed a line_id, mig 059) ─────────

export type QuoteOptionRow = {
  id: string;
  case_id: string;
  line_id: string | null;              // identidad del ítem (se conserva)
  /** Clave vigente desde la mig 069: la cotización cuelga del TRAMO. */
  segment_id: string | null;
  budget_item_id: string | null;       // legacy (pre-059)
  slot: number;
  supplier_id: string | null;
  supplier_name_snapshot: string | null;
  brand: string | null;
  alt_brand: string | null;
  currency: 'ARS' | 'USD';
  unit_price: number;
  discount_pct: number;
  net_price_ars: number;
  usd_rate: number | null;
  usd_rate_source: 'auto' | 'manual' | null;
  lead_time_days: number | null;
  availability: string | null;
  notes: string | null;
  price_date: string;
  /** T4 (mig 071): true = precio HEREDADO del tramo anterior, sin validar. No
   *  cuenta como cotización válida y bloquea el envío a aprobación. Se limpia
   *  al confirmar o al escribir un precio encima; price_date conserva la fecha
   *  de carga ORIGINAL (la antigüedad visible se cuenta desde ahí). */
  inherited_pending: boolean;
};

export type SelectionRow = {
  id: string;
  case_id: string;
  line_id: string | null;
  /** Clave vigente desde la mig 069: la selección es POR TRAMO. */
  segment_id: string | null;
  budget_item_id: string | null;
  selected_option_id: string | null;
  /** A1 (mig 064): fijado = fixed_manually (el motivo es OPCIONAL — A2 — y ya
   *  no forma parte de la definición). Quién/cuándo fijó se estampa automático. */
  fixed_manually: boolean;
  reason: string | null;
  reason_text: string | null;
  fixed_by?: string | null;
  fixed_at?: string | null;
};

export type ApprovedItemRow = {
  id: string;
  case_id: string;
  /** Orden de compra a la que pertenece el ítem congelado (mig 065; null sólo legacy). */
  approval_id: string | null;
  line_id: string | null;
  /** Tramo cuyo snapshot congela esta fila (mig 069). Null en filas legacy
   *  cuya línea quedó partida en varios tramos: ahí el precio congelado del
   *  tramo se resuelve por (approval_id, line_id). */
  segment_id: string | null;
  budget_item_id: string | null;
  designation_snapshot: string;
  family_code_snapshot: string | null;
  category_name_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  quantity_approved: number;
  supplier_name_snapshot: string | null;
  brand_snapshot: string | null;
  currency: 'ARS' | 'USD';
  unit_price_approved: number;
  discount_pct_approved: number;
  net_price_ars_approved: number;
  usd_rate_used: number | null;
  lead_time_days_approved: number | null;
  approved_at: string;
  reason: string | null;
  reason_text: string | null;
  tracking_status: string;
  purchase_kind: string;
};

// ── Órdenes de compra (mig 061, Tanda 2) ────────────────────────────────────
// El estado de la orden (pendiente/parcial/completa) es DERIVADO de llegadas
// en la app (ordersShared.deriveOrderState) — no se persiste.

export type OrderRow = {
  id: string;
  case_id: string;
  order_number: number;
  /** Orden de compra (aprobación) de la que sale este pedido (mig 065). */
  approval_id: string | null;
  supplier_id: string | null;
  supplier_name: string | null;
  expected_date: string | null;   // opcional, nunca bloquea
  notes: string | null;
  real_total_ars: number | null;  // legacy (D5): lo reemplaza el reprecio por ítem
  /** Evento de pago (B6): el estado "pagado" no es derivable de llegadas. */
  paid_at: string | null;
  /** F.3 (mig 079) — el usuario eligió avanzar a Envío sin factura (con
   *  confirmación). La factura sigue siendo lo esperado, no un bloqueo. */
  invoice_skipped_at: string | null;
  /** Proveedor REAL opcional (D3): editable después de crear, nunca bloquea;
   *  si difiere del aprobado se señaliza (misma alerta actual). */
  real_supplier_id: string | null;
  real_supplier_name: string | null;
  created_at: string;
};

/** T7 (mig 073) — motivo del desvío de pago. Lista corta para agrupar;
 *  el caso raro va en texto libre. NUNCA obligatorio. */
export type RepriceReasonCode = 'aumento_proveedor' | 'cambio_proveedor' | 'otro';

export type OrderItemRow = {
  id: string;
  order_id: string;
  approved_item_id: string;
  line_id: string | null;
  /** Tramo que este ítem del pedido consume (mig 069). */
  segment_id: string | null;
  qty_ordered: number;
  /** T7 — registro de DESVÍO al pagar: precio unitario realmente pagado
   *  (null = se respetó el aprobado). No toca el snapshot ni el tramo. */
  real_unit_price_ars: number | null;
  /** C6 (mig 067) — proveedor REAL por ítem (null = igual al aprobado; cargado
   *  y distinto = señal "≠ aprobado"). Reemplaza en UI al de nivel pedido. */
  real_supplier_name: string | null;
  /** T7 (mig 073) — motivo del desvío (opcional SIEMPRE, nunca bloquea). */
  reprice_reason: RepriceReasonCode | null;
  reprice_reason_text: string | null;
  /** C6 — días de entrega editables (null = usar el plazo aprobado del ítem). */
  delivery_days: number | null;
  /** C6 — resolución sin entrega: cancelado/devuelto con nota (etapa Listo). */
  cancelled_at: string | null;
  cancel_kind: 'cancelado' | 'devuelto' | null;
  cancel_note: string | null;
  /** T7 (mig 073) — ¿hubo devolución del dinero? true = deja de sumar al costo
   *  real; false/null = sigue sumando (la plata se gastó / legacy). */
  cancel_refunded: boolean | null;
};

export type OrderArrivalRow = {
  id: string;
  order_item_id: string;
  qty_arrived: number;
  arrived_on: string;
  note: string | null;
  created_at: string;
};

export type OrderInvoiceRow = {
  id: string;
  order_id: string;
  /** C6 (mig 067) — adjunto asociado a un ítem específico del pedido
   *  (null = asociado al pedido entero). */
  order_item_id: string | null;
  storage_path: string;
  file_name: string;
  mime_type: string;
  size_bytes: number;
  invoice_number: string | null;
  created_at: string;
};

export type ConsultationRow = {
  id: string;
  case_id: string;
  target: 'gerencia' | 'oficina_tecnica';
  consultation_type: string | null;
  message: string;
  budget_item_ids: string[];
  status: 'abierta' | 'respondida' | 'cerrada';
  response: string | null;
  created_at: string;
  resolved_at: string | null;
};

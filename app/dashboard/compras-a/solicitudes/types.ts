// ── app/dashboard/compras-a/solicitudes/types.ts ────────────────────────────
// View-models de la pantalla de Solicitudes (tablero de carriles). Son la forma
// en que el server component (page.tsx) entrega los datos ya derivados al client
// component (SolicitudesClient). La etapa del carril y el estado de obra se
// derivan con los helpers PUROS de lib/priceRequests (fuente única, no duplicar).

import type { CarrilStage } from '@/lib/priceRequests';
import type { PriceRequestStatus } from '@/types';
import type { PriceMaturity } from '@/lib/priceMaturity';
import type { ThreadAttachment } from '@/components/ui/ConsultaThread';
import type { Price } from '../types';

export type { CarrilStage } from '@/lib/priceRequests';
export type ObraEstado = 'activa' | 'historial';
/** Vista del panel de Obras (segmento). Distinto de ObraEstado: el tab es la
 *  pestaña elegida; ObraEstado es el estado derivado de cada obra. */
export type TabKey = 'activas' | 'historial';

// ── Presentación de etapas ──────────────────────────────────────────────────
/** Orden visual de las 4 columnas del carril (cancelado se dibuja aparte). */
export const STAGE_ORDER: Exclude<CarrilStage, 'cancelado'>[] = [
  'solicitud', 'proceso', 'prov', 'listo',
];

export const STAGE_LABEL: Record<CarrilStage, string> = {
  solicitud: 'Solicitud',
  proceso:   'En proceso',
  prov:      'Esperando proveedor',
  listo:     'Listo',
  cancelado: 'Cancelado',
};

// ── Mensaje del hilo de consulta por ítem (sub-tanda 3) ─────────────────────
export interface MessageVM {
  id: string;
  authorRole: 'compras' | 'ot';
  body: string;
  createdAt: string;
  /** Adjuntos (imagen/PDF, mig 055). url null = se pide al tocar (carga perezosa). */
  attachments?: ThreadAttachment[];
}

// ── Slot que OT modificó respecto del oficial previo (sub-tanda E / 7b) ──────
/** Un dato del ítem que OT cambió respecto del oficial del que deriva. Opción C:
 *  se muestra `anterior → nuevo` por slot. `before` puede ser null si no se pudo
 *  resolver el valor previo (se muestra sólo el nuevo). */
export interface SlotChange {
  label: string;            // "Marca" | "Unidad" | "Designación"
  before: string | null;    // valor del oficial previo
  after: string;            // valor pedido por OT (snapshot)
}

// ── Ítem de un pedido (campos vivos + aditivos) ─────────────────────────────
// CONSOLIDADO por identidad (igual que OT · Análisis): un ítem usado N veces en la
// cotización es UNA fila con `count` (×N), no N filas. `id` es la instancia
// representativa (target del hilo de consulta); `instanceIds` son las instancias
// ABIERTAS del grupo, sobre las que se abren en abanico las acciones (pedir,
// borrador, cancelar). Cargar el precio resuelve TODAS las instancias del ítem en
// la cotización vía trigger 029 (no hace falta abanico para eso).
export interface ItemVM {
  id: string;
  /** Instancias ABIERTAS del grupo (mismo ítem usado N veces) — abanico de acciones. */
  instanceIds: string[];
  /** Veces que el ítem se usa en la cotización (×N), instancias no canceladas. */
  count: number;
  designation: string;            // designation_snapshot
  categoryName: string | null;    // category_name_snapshot
  familyCode: string | null;      // family_code_snapshot (para "categoría · familia")
  unitSymbol: string | null;      // unit_symbol_snapshot
  otNote: string | null;          // ot_note (comentario de OT)
  /** Slots que OT modificó vs el oficial previo (Opción C; vacío si nada cambió). */
  slotChanges: SlotChange[];
  // ── Madurez del PRECIO QUE EL ÍTEM REFERENCIA (resuelto, o el oficial del que
  //    deriva), envejecido con agedMaturity (lib/priceAging). 'sin_precio' si el
  //    ítem no referencia ningún precio. Fuente del chip Estado.
  maturity: PriceMaturity;
  /** Precio de referencia (ARS por unidad base, comparableArs) del precio referenciado;
   *  null si Sin precio. Sólo para tooltip (oficial/proyectado/desactualizado). */
  referenceArs: number | null;
  /** Fila completa del supplier_price referenciado (para "Actualizar precio" →
   *  updateSupplierPrice/PriceEditForm). null si el ítem no referencia un precio. */
  referencedPrice: Price | null;
  // Precio BORRADOR (sub-tanda F) — informal, vive sólo en este pedido. NO oficial,
  // NO escribe supplier_prices, NO cuenta en cobertura. null = sin borrador.
  draftPrice: number | null;
  draftCurrency: 'ARS' | 'USD' | null;
  draftAt: string | null;
  draftNote: string | null;
  status: 'open' | 'resolved' | 'cancelled';
  superseded: boolean;
  /** Precio VIVO: si resolved, el supplier_price que lo cerró (ARS por unidad). */
  resolvedPriceArs: number | null;
  // Workflow "pedí al proveedor".
  askedAt: string | null;
  askedSupplierId: string | null;
  askedSupplierText: string | null;
  // Para reabrir el sistema de carga existente (PriceAddForm).
  catalogItemId: string | null;
  budgetItemId: string | null;
  recipeIdSnapshot: string | null;
  /** Componente de un compuesto: designación del compuesto dueño de la receta
   *  pedida (recipe_id_snapshot). null si el ítem es simple o no se resolvió. */
  compositeName: string | null;
  brandSnapshot: string | null;
  brandLocked: boolean;
  /** Hilo de consulta por ítem (Compras↔OT). Seed del server; el envío es optimista. */
  messages: MessageVM[];
  /** Mensajes de OT no leídos por Compras (created_at > last_read_compras). Indicador "no leído". */
  unreadCount: number;
}

// ── Carril = un pedido (price_review_request) ───────────────────────────────
export interface CarrilVM {
  requestId: string;
  requestType: 'revision' | 'composition';
  revisionId: string | null;
  revisionLabel: string | null;       // "Rev N — nombre"
  headerStatus: PriceRequestStatus;   // estado canónico (source of truth)
  note: string | null;                // mensaje de OT en el pedido
  stage: CarrilStage;                 // derivado
  /** Si está cancelado, la etapa real en la que quedó detenido. */
  cancelledAtStage: Exclude<CarrilStage, 'cancelado'> | null;
  /** Fecha de cancelación (resolved_at del request cancelado), o null. */
  cancelledAt: string | null;
  /** Motivo de cancelación (change_reason de los ítems cancelados), o null. */
  cancelReason: string | null;
  /** Sub-tanda D — OT SOLICITÓ cancelar este pedido (señal; Compras decide). */
  cancelRequested: boolean;
  /** Motivo opcional de la solicitud de cancelación de OT. */
  cancelRequestReason: string | null;
  isUrgent: boolean;
  targetDate: string | null;
  comprasOpenedAt: string | null;
  /** Recién llegado a Compras: sin abrir y todavía pendiente. */
  isNew: boolean;
  createdAt: string;
  items: ItemVM[];
}

// ── Globo de obra = un project con sus carriles ─────────────────────────────
export interface ObraVM {
  projectId: string;
  name: string;
  client: string | null;
  operatingArea: string;          // operating_area
  cotizante: string | null;
  createdAt: string;
  estado: ObraEstado;             // derivado
  /** ≥1 pedido recién llegado sin abrir. Señal de NOVEDAD (≠ urgencia). */
  hasNovelty: boolean;
  /** ≥1 pedido marcado urgente. */
  hasUrgent: boolean;
  /** Carriles con detalle. Vacío en globos de Historial header-only (sub-tanda 2). */
  carriles: CarrilVM[];
  // Resumen (para el header-only de Historial y el badge del globo).
  pedidoCount: number;
  lastActivityAt: string;
}

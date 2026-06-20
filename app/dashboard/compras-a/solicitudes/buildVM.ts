// ── app/dashboard/compras-a/solicitudes/buildVM.ts ──────────────────────────
// Constructores PUROS de view-models del tablero de carriles (fuente única; los
// consumen page.tsx —Activas— y la action fetchObraHistorialDetail —Historial
// perezoso—). Sin acceso a Supabase: reciben filas crudas y devuelven VMs.

import {
  deriveCarrilStage, deriveCancelledStageAt, isCancelRequestMessage, cancelRequestReason,
  type StageItem,
} from '@/lib/priceRequests';
import { comparableArs } from '@/lib/priceCompare';
import { normalizeIdentity } from '@/lib/textSearch';
import type { CarrilVM, ItemVM, MessageVM, SlotChange } from './types';

// ── Filas crudas de Supabase (selects de la pantalla) ───────────────────────
export type RequestRow = {
  id: string;
  project_id: string;
  revision_id: string | null;
  request_type: 'revision' | 'composition';
  requested_by: string | null;
  status: 'open' | 'in_progress' | 'resolved' | 'cancelled';
  note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  target_date: string | null;
  is_urgent: boolean;
  compras_opened_at: string | null;
};
export type ItemRow = {
  id: string;
  request_id: string;
  catalog_item_id: string | null;
  budget_item_id: string | null;
  designation_snapshot: string;
  category_name_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  ot_note: string | null;
  status: 'open' | 'resolved' | 'cancelled';
  resolved_supplier_price_id: string | null;
  superseded_at: string | null;
  cancelled_at: string | null;
  asked_at: string | null;
  asked_supplier_id: string | null;
  asked_supplier_text: string | null;
  brand_snapshot: string | null;
  brand_locked_snapshot: boolean | null;
  recipe_id_snapshot: string | null;
  change_reason: string | null;
  derived_from_catalog_item_id: string | null;
  derived_from_supplier_price_id: string | null;
  draft_price: number | string | null;
  draft_currency: 'ARS' | 'USD' | null;
  draft_at: string | null;
  draft_note: string | null;
};
export type ProjectRow = {
  id: string; name: string; client: string | null;
  operating_area: string; cotizante: string | null; created_at: string;
};
export type RevisionRow = { id: string; revision_number: number; name: string | null };
export type PriceRow = { id: string; net_price: number | null; currency: string; usd_rate: number | null };
export type MessageRow = {
  id: string; request_item_id: string;
  author_role: 'compras' | 'ot'; body: string; created_at: string;
};

// ── Oficial del que deriva un ítem modificado por OT (sub-tanda E / 7b) ───────
// Para renderizar `anterior → nuevo` por slot necesitamos el valor PREVIO del
// oficial (sin columna nueva — §6): se deriva del oficial referenciado por
// derived_from_supplier_price_id (marca) y derived_from_catalog_item_id
// (designación + unidad). El "nuevo" son los snapshots del pedido.
export type OfficialBefore = { designation: string | null; unitSymbol: string | null };
export type OfficialLookups = {
  brandBySpId: Map<string, string | null>;
  officialByCatId: Map<string, OfficialBefore>;
};
export const EMPTY_OFFICIAL_LOOKUPS: OfficialLookups = {
  brandBySpId: new Map(), officialByCatId: new Map(),
};

export function buildOfficialLookups(
  spRows: ReadonlyArray<{ id: string; brand: string | null }>,
  catRows: ReadonlyArray<{ id: string; designation: string; unit_id: string | null }>,
  unitSymbolById: Map<string, string>,
): OfficialLookups {
  const brandBySpId = new Map<string, string | null>();
  for (const sp of spRows) brandBySpId.set(sp.id, sp.brand);
  const officialByCatId = new Map<string, OfficialBefore>();
  for (const c of catRows) {
    officialByCatId.set(c.id, {
      designation: c.designation,
      unitSymbol: c.unit_id ? (unitSymbolById.get(c.unit_id) ?? null) : null,
    });
  }
  return { brandBySpId, officialByCatId };
}

function normEq(a: string | null, b: string | null): boolean {
  return normalizeIdentity(a ?? '') === normalizeIdentity(b ?? '');
}

/** Slots que OT cambió respecto del oficial del que deriva el ítem (Opción C).
 *  Sólo aplica a ítems derivados (derived_from_*): si no derivan de nada, no hay
 *  "anterior" que comparar y no se resalta. Comparación por identidad normalizada
 *  (ignora cambios cosméticos). */
export function computeSlotChanges(it: ItemRow, lookups: OfficialLookups): SlotChange[] {
  if (!it.derived_from_catalog_item_id && !it.derived_from_supplier_price_id) return [];
  const official = it.derived_from_catalog_item_id
    ? lookups.officialByCatId.get(it.derived_from_catalog_item_id)
    : undefined;
  const changes: SlotChange[] = [];
  const brandBefore = it.derived_from_supplier_price_id
    ? (lookups.brandBySpId.get(it.derived_from_supplier_price_id) ?? null)
    : null;
  if (it.brand_snapshot && !normEq(brandBefore, it.brand_snapshot)) {
    changes.push({ label: 'Marca', before: brandBefore, after: it.brand_snapshot });
  }
  if (it.unit_symbol_snapshot && official && !normEq(official.unitSymbol, it.unit_symbol_snapshot)) {
    changes.push({ label: 'Unidad', before: official.unitSymbol, after: it.unit_symbol_snapshot });
  }
  if (it.designation_snapshot && official && !normEq(official.designation, it.designation_snapshot)) {
    changes.push({ label: 'Designación', before: official.designation, after: it.designation_snapshot });
  }
  return changes;
}

// Columnas comunes a todos los selects de price_request_items de la pantalla.
export const ITEM_SELECT =
  'id, request_id, catalog_item_id, budget_item_id, designation_snapshot, category_name_snapshot, unit_symbol_snapshot, ot_note, status, resolved_supplier_price_id, superseded_at, cancelled_at, asked_at, asked_supplier_id, asked_supplier_text, brand_snapshot, brand_locked_snapshot, recipe_id_snapshot, change_reason, derived_from_catalog_item_id, derived_from_supplier_price_id, draft_price, draft_currency, draft_at, draft_note';
export const REQUEST_SELECT =
  'id, project_id, revision_id, request_type, requested_by, status, note, created_at, updated_at, resolved_at, target_date, is_urgent, compras_opened_at';
export const MESSAGE_SELECT = 'id, request_item_id, author_role, body, created_at';

/** Mapa request_item_id → mensajes del hilo (ordenados por fecha asc). */
export function buildMessagesByItem(rows: ReadonlyArray<MessageRow>): Map<string, MessageVM[]> {
  const m = new Map<string, MessageVM[]>();
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const r of sorted) {
    const vm: MessageVM = { id: r.id, authorRole: r.author_role, body: r.body, createdAt: r.created_at };
    const arr = m.get(r.request_item_id);
    if (arr) arr.push(vm); else m.set(r.request_item_id, [vm]);
  }
  return m;
}

/** Ids de los supplier_prices que cerraron ítems resueltos (para resolver el precio vivo). */
export function resolvedPriceIdsOf(items: ReadonlyArray<ItemRow>): string[] {
  return Array.from(new Set(
    items
      .filter((i) => i.status === 'resolved' && i.resolved_supplier_price_id)
      .map((i) => i.resolved_supplier_price_id as string),
  ));
}

/** Mapa supplier_price_id → ARS comparable (fuente única lib/priceCompare). */
export function buildPriceArsMap(spRows: ReadonlyArray<PriceRow>): Map<string, number> {
  const m = new Map<string, number>();
  for (const sp of spRows) {
    const a = comparableArs(sp);
    if (a != null) m.set(sp.id, a);
  }
  return m;
}

export function revisionLabelOf(
  revId: string | null, revisionById: Map<string, RevisionRow>,
): string | null {
  if (!revId) return null;
  const r = revisionById.get(revId);
  if (!r) return null;
  return r.name ? `Rev ${r.revision_number} — ${r.name}` : `Rev ${r.revision_number}`;
}

export function toItemVM(
  it: ItemRow,
  priceArsById: Map<string, number>,
  messagesByItem: Map<string, MessageVM[]>,
  lookups: OfficialLookups = EMPTY_OFFICIAL_LOOKUPS,
): ItemVM {
  return {
    id: it.id,
    designation: it.designation_snapshot,
    categoryName: it.category_name_snapshot,
    unitSymbol: it.unit_symbol_snapshot,
    otNote: it.ot_note,
    slotChanges: computeSlotChanges(it, lookups),
    status: it.status,
    superseded: !!it.superseded_at,
    resolvedPriceArs:
      it.status === 'resolved' && it.resolved_supplier_price_id
        ? priceArsById.get(it.resolved_supplier_price_id) ?? null
        : null,
    askedAt: it.asked_at,
    askedSupplierId: it.asked_supplier_id,
    askedSupplierText: it.asked_supplier_text,
    catalogItemId: it.catalog_item_id,
    budgetItemId: it.budget_item_id,
    recipeIdSnapshot: it.recipe_id_snapshot,
    brandSnapshot: it.brand_snapshot,
    brandLocked: !!it.brand_locked_snapshot,
    // Los mensajes-marcador de "solicitud de cancelación" (sub-tanda D) son señal,
    // no charla: se filtran del hilo de consulta visible.
    messages: (messagesByItem.get(it.id) ?? []).filter((m) => !isCancelRequestMessage(m.body)),
    // Precio BORRADOR (sub-tanda F) — vive en el ítem; NO es oficial.
    draftPrice: it.draft_price != null ? Number(it.draft_price) : null,
    draftCurrency: it.draft_currency,
    draftAt: it.draft_at,
    draftNote: it.draft_note,
  };
}

export function toCarrilVM(
  req: RequestRow,
  itemsByRequest: Map<string, ItemRow[]>,
  revisionById: Map<string, RevisionRow>,
  priceArsById: Map<string, number>,
  messagesByItem: Map<string, MessageVM[]>,
  lookups: OfficialLookups = EMPTY_OFFICIAL_LOOKUPS,
): CarrilVM {
  const its = itemsByRequest.get(req.id) ?? [];
  const stageItems: StageItem[] = its.map((i) => ({
    status: i.status,
    superseded_at: i.superseded_at,
    cancelled_at: i.cancelled_at,
    asked_at: i.asked_at,
  }));
  const stage = deriveCarrilStage(req, stageItems);
  const cancelled = req.status === 'cancelled';
  const active = req.status === 'open' || req.status === 'in_progress';
  // Sub-tanda D — señal "OT solicitó cancelar" derivada de los mensajes-marcador.
  let cancelRequested = false;
  let cancelReqReason: string | null = null;
  if (active) {
    for (const i of its) {
      const marker = (messagesByItem.get(i.id) ?? []).find((m) => isCancelRequestMessage(m.body));
      if (marker) { cancelRequested = true; cancelReqReason = cancelRequestReason(marker.body); break; }
    }
  }
  return {
    requestId: req.id,
    requestType: req.request_type,
    revisionId: req.revision_id,
    revisionLabel: revisionLabelOf(req.revision_id, revisionById),
    headerStatus: req.status,
    note: req.note,
    stage,
    cancelledAtStage: cancelled ? deriveCancelledStageAt(req, stageItems) : null,
    cancelledAt: cancelled ? req.resolved_at : null,
    cancelReason: cancelled
      ? (its.find((i) => i.cancelled_at && i.change_reason)?.change_reason ?? null)
      : null,
    cancelRequested,
    cancelRequestReason: cancelReqReason,
    isUrgent: req.is_urgent,
    targetDate: req.target_date,
    comprasOpenedAt: req.compras_opened_at,
    isNew: req.status === 'open' && !req.compras_opened_at,
    createdAt: req.created_at,
    items: its.filter((i) => !i.superseded_at).map((i) => toItemVM(i, priceArsById, messagesByItem, lookups)),
  };
}

/** Agrupa filas de ítems por request_id. */
export function groupItemsByRequest(items: ReadonlyArray<ItemRow>): Map<string, ItemRow[]> {
  const m = new Map<string, ItemRow[]>();
  for (const it of items) {
    const arr = m.get(it.request_id);
    if (arr) arr.push(it); else m.set(it.request_id, [it]);
  }
  return m;
}

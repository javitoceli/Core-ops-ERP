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
import { agedMaturity, DEFAULT_PRICE_AGING, type PriceAgingConfig } from '@/lib/priceAging';
import type { Price } from '../types';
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
  family_code_snapshot: string | null;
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
  // Estado de lectura del hilo por rol (mig 056). Indicador de no-leído (Parte 2).
  last_read_compras_at: string | null;
  last_read_ot_at: string | null;
};
export type ProjectRow = {
  id: string; name: string; client: string | null;
  operating_area: string; cotizante: string | null; created_at: string;
};
export type RevisionRow = { id: string; revision_number: number; name: string | null };
export type PriceRow = { id: string; net_price: number | null; currency: string; usd_rate: number | null };

// ── Precio referenciado COMPLETO (para madurez + "Actualizar precio") ─────────
// Columnas del supplier_price que el ítem referencia (resuelto o derivado): se
// usan para (a) derivar la madurez con agedMaturity(source, price_date) y (b)
// precargar PriceEditForm al sobrescribir el precio vivo. Forma = `Price`.
export const FULL_PRICE_SELECT =
  'id, catalog_item_id, supplier_id, brand, unit_price, discount_pct, net_price, currency, usd_rate, price_date, is_min_price, notes, source, pack_size_label, pack_quantity, pack_unit_id';
export type SupplierPriceFullRow = Price & { brand: string | null };

/** Mapa id → fila completa del supplier_price (para madurez + Actualizar precio). */
export function buildReferencedFullMap(rows: ReadonlyArray<SupplierPriceFullRow>): Map<string, Price> {
  const m = new Map<string, Price>();
  for (const r of rows) m.set(r.id, r as Price);
  return m;
}

/** Id del precio que el ítem REFERENCIA: el resuelto si está cerrado, si no el
 *  oficial del que deriva. null si no referencia ninguno (→ Sin precio). */
export function referencedPriceIdOf(it: ItemRow): string | null {
  if (it.status === 'resolved' && it.resolved_supplier_price_id) return it.resolved_supplier_price_id;
  return it.derived_from_supplier_price_id;
}
export type MessageAttachmentRow = {
  id: string; file_name: string; mime_type: string; storage_path: string;
};
export type MessageRow = {
  id: string; request_item_id: string;
  author_role: 'compras' | 'ot'; body: string; created_at: string;
  attachments?: MessageAttachmentRow[];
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
  /** recipe_id_snapshot → designación del compuesto dueño de la receta (para
   *  identificar en el drawer a los componentes: "parte de <compuesto>"). */
  compositeByRecipeId: Map<string, string>;
};
export const EMPTY_OFFICIAL_LOOKUPS: OfficialLookups = {
  brandBySpId: new Map(), officialByCatId: new Map(), compositeByRecipeId: new Map(),
};

/** Fila mínima de catalog_item_recipes + designación del compuesto (la resuelve el
 *  loader con una segunda query a catalog_items por composite_item_id). */
export type RecipeOwnerRow = { id: string; composite_item_id: string };

export function buildOfficialLookups(
  spRows: ReadonlyArray<{ id: string; brand: string | null }>,
  catRows: ReadonlyArray<{ id: string; designation: string; unit_id: string | null }>,
  unitSymbolById: Map<string, string>,
  recipeRows: ReadonlyArray<RecipeOwnerRow> = [],
  compositeDesignationById: Map<string, string> = new Map(),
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
  const compositeByRecipeId = new Map<string, string>();
  for (const r of recipeRows) {
    const name = compositeDesignationById.get(r.composite_item_id);
    if (name) compositeByRecipeId.set(r.id, name);
  }
  return { brandBySpId, officialByCatId, compositeByRecipeId };
}

/** Ids de receta pedida (recipe_id_snapshot) distintos entre los ítems. */
export function recipeIdsOf(items: ReadonlyArray<ItemRow>): string[] {
  return Array.from(new Set(
    items.map((i) => i.recipe_id_snapshot).filter((x): x is string => !!x),
  ));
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
  'id, request_id, catalog_item_id, budget_item_id, designation_snapshot, category_name_snapshot, family_code_snapshot, unit_symbol_snapshot, ot_note, status, resolved_supplier_price_id, superseded_at, cancelled_at, asked_at, asked_supplier_id, asked_supplier_text, brand_snapshot, brand_locked_snapshot, recipe_id_snapshot, change_reason, derived_from_catalog_item_id, derived_from_supplier_price_id, draft_price, draft_currency, draft_at, draft_note, last_read_compras_at, last_read_ot_at';
export const REQUEST_SELECT =
  'id, project_id, revision_id, request_type, requested_by, status, note, created_at, updated_at, resolved_at, target_date, is_urgent, compras_opened_at';
export const MESSAGE_SELECT =
  'id, request_item_id, author_role, body, created_at, attachments:price_request_item_message_attachments(id, file_name, mime_type, storage_path)';

/** Mapa request_item_id → mensajes del hilo (ordenados por fecha asc). Los adjuntos
 *  llevan su URL firmada si se pasó `signedUrlByPath` (firmado batch en el loader);
 *  si no, url null y se resuelve al tocarlos (carga perezosa). */
export function buildMessagesByItem(
  rows: ReadonlyArray<MessageRow>,
  signedUrlByPath: Map<string, string> = new Map(),
): Map<string, MessageVM[]> {
  const m = new Map<string, MessageVM[]>();
  const sorted = [...rows].sort((a, b) => a.created_at.localeCompare(b.created_at));
  for (const r of sorted) {
    const vm: MessageVM = {
      id: r.id, authorRole: r.author_role, body: r.body, createdAt: r.created_at,
      attachments: (r.attachments ?? []).map((a) => ({
        id: a.id, name: a.file_name, mimeType: a.mime_type,
        url: signedUrlByPath.get(a.storage_path) ?? null,
      })),
    };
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

/** Mapa supplier_price_id → ARS comparable (fuente única lib/priceCompare).
 *  058 — `liveUsdRate`: tasa oficial viva para filas USD (fallback snapshot). */
export function buildPriceArsMap(
  spRows: ReadonlyArray<PriceRow>,
  liveUsdRate?: number | null,
): Map<string, number> {
  const m = new Map<string, number>();
  for (const sp of spRows) {
    const a = comparableArs(sp, liveUsdRate);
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
  referencedFullById: Map<string, Price> = new Map(),
  cfg: PriceAgingConfig = DEFAULT_PRICE_AGING,
  now: Date = new Date(),
): ItemVM {
  // Madurez del precio que el ítem referencia (resuelto o derivado), envejecido.
  // Sin referencia → 'sin_precio'. El precio de referencia (tooltip) y la fila
  // completa (Actualizar precio) salen del mismo id referenciado.
  const refId = referencedPriceIdOf(it);
  const referencedPrice = refId ? referencedFullById.get(refId) ?? null : null;
  // 058 — moneda al envejecer: USD tiene sólo 2 estados (ver lib/priceAging).
  const maturity = referencedPrice
    ? agedMaturity(referencedPrice.source, referencedPrice.price_date, cfg, now, referencedPrice.currency)
    : 'sin_precio';
  const referenceArs = refId ? priceArsById.get(refId) ?? null : null;
  return {
    id: it.id,
    // Single-instance por defecto; toConsolidatedItemVM los sobreescribe al agrupar.
    instanceIds: it.status === 'open' ? [it.id] : [],
    count: 1,
    designation: it.designation_snapshot,
    categoryName: it.category_name_snapshot,
    familyCode: it.family_code_snapshot,
    unitSymbol: it.unit_symbol_snapshot,
    otNote: it.ot_note,
    slotChanges: computeSlotChanges(it, lookups),
    maturity,
    referenceArs,
    referencedPrice,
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
    compositeName: it.recipe_id_snapshot
      ? (lookups.compositeByRecipeId.get(it.recipe_id_snapshot) ?? null)
      : null,
    brandSnapshot: it.brand_snapshot,
    brandLocked: !!it.brand_locked_snapshot,
    // Los mensajes-marcador de "solicitud de cancelación" (sub-tanda D) son señal,
    // no charla: se filtran del hilo de consulta visible.
    messages: (messagesByItem.get(it.id) ?? []).filter((m) => !isCancelRequestMessage(m.body)),
    // Single-instance: lo sobreescribe toConsolidatedItemVM con el cómputo del grupo.
    unreadCount: 0,
    // Precio BORRADOR (sub-tanda F) — vive en el ítem; NO es oficial. El oficial
    // siempre gana: un ítem que dejó de estar abierto (resuelto/cancelado) ya no
    // muestra su borrador aunque la columna siga cargada.
    draftPrice: it.status === 'open' && it.draft_price != null ? Number(it.draft_price) : null,
    draftCurrency: it.status === 'open' ? it.draft_currency : null,
    draftAt: it.status === 'open' ? it.draft_at : null,
    draftNote: it.status === 'open' ? it.draft_note : null,
  };
}

// ── Consolidación por identidad de ítem (igual criterio que OT · Análisis) ────
// Un ítem usado N veces en la cotización llega a la solicitud como N filas
// (price_request_items, una por budget_item). Para Compras es UN solo precio a
// buscar: consolidamos por identidad en UNA fila (×N). La clave reusa la de
// Análisis: catalog_item efectivo + designación + unidad + marca (normalizadas);
// los compuestos por recipe_id. Cargar el precio resuelve todas las instancias
// (trigger 029, por catalog_item + unidad + marca), así que el abanico de acciones
// (pedir/borrador/cancelar) cubre el resto.
//
// DIVERGENCIA INTENCIONAL respecto de la clave de Análisis: acá NO se incluye
// `source` en la clave. Análisis lo usa para separar oficial/manual_ot/etc. en su
// vista; para la SOLICITUD la granularidad correcta es la que resuelve el trigger
// 029 (catalog_item + unidad + marca, ignora source): consolidar por esa misma
// clave garantiza que "una fila = un precio a cargar = todas las instancias que el
// trigger cerrará juntas". Incluir source partiría filas que igual se resuelven en
// bloque. (Ver docs/lessons_claude_code.md.)
export function itemIdentityKey(it: ItemRow): string {
  if (it.recipe_id_snapshot) {
    return `recipe:${it.recipe_id_snapshot}|${normalizeIdentity(it.designation_snapshot)}`;
  }
  const eff = it.catalog_item_id ?? it.derived_from_catalog_item_id ?? null;
  const desc = normalizeIdentity(it.designation_snapshot);
  return [
    eff ?? `libre:${desc}`,
    desc,
    normalizeIdentity(it.unit_symbol_snapshot ?? ''),
    normalizeIdentity(it.brand_snapshot ?? ''),
  ].join('|');
}

/** Construye UNA ItemVM consolidada a partir de las instancias (no superseded) de
 *  una misma identidad dentro de un pedido. Campos de identidad del representante
 *  (idénticos en el grupo); campos de ESTADO agregados. */
export function toConsolidatedItemVM(
  rows: ItemRow[],
  priceArsById: Map<string, number>,
  messagesByItem: Map<string, MessageVM[]>,
  lookups: OfficialLookups = EMPTY_OFFICIAL_LOOKUPS,
  referencedFullById: Map<string, Price> = new Map(),
  cfg: PriceAgingConfig = DEFAULT_PRICE_AGING,
  now: Date = new Date(),
): ItemVM {
  const openRows = rows.filter((r) => r.status === 'open');
  const nonCancelled = rows.filter((r) => r.status !== 'cancelled');
  // Representante: una instancia ABIERTA si el grupo está abierto (la madurez/
  // referencia debe reflejar el estado vivo), si no la primera.
  const rep = openRows[0] ?? rows[0];
  const base = toItemVM(rep, priceArsById, messagesByItem, lookups, referencedFullById, cfg, now);

  const status: ItemRow['status'] =
    openRows.length > 0 ? 'open'
      : rows.some((r) => r.status === 'resolved') ? 'resolved'
        : 'cancelled';

  // "Pedido" sólo si TODAS las instancias abiertas están pedidas (el pedir se abre
  // a todas; un estado parcial se muestra como "por pedir").
  const allAsked = openRows.length > 0 && openRows.every((r) => r.asked_at);
  const askedRow = allAsked ? openRows[0] : undefined;
  const resolvedRow = rows.find((r) => r.status === 'resolved' && r.resolved_supplier_price_id);
  const draftRow = openRows.find((r) => r.draft_price != null);

  // Hilo de consulta: unión de los hilos de todas las instancias (deduplicado +
  // orden por fecha; los marcadores de cancelación ya se filtran en toItemVM, acá
  // re-filtramos por las instancias no representativas).
  const seen = new Set<string>();
  const merged: MessageVM[] = [];
  for (const r of rows) {
    for (const m of (messagesByItem.get(r.id) ?? [])) {
      if (isCancelRequestMessage(m.body) || seen.has(m.id)) continue;
      seen.add(m.id);
      merged.push(m);
    }
  }
  merged.sort((a, b) => a.createdAt.localeCompare(b.createdAt));

  // No leídos por Compras: mensajes de OT posteriores a la última lectura del grupo
  // (max de las instancias; null = nunca leído → todos cuentan).
  const groupLastReadCompras = rows.reduce<string | null>((max, r) => {
    const v = r.last_read_compras_at;
    return v && (max === null || v > max) ? v : max;
  }, null);
  const unreadCount = merged.filter(
    (m) => m.authorRole === 'ot' && (groupLastReadCompras === null || m.createdAt > groupLastReadCompras),
  ).length;

  return {
    ...base,
    id: rep.id,
    instanceIds: openRows.map((r) => r.id),
    count: nonCancelled.length,
    unreadCount,
    status,
    askedAt: askedRow?.asked_at ?? null,
    askedSupplierId: askedRow?.asked_supplier_id ?? null,
    askedSupplierText: askedRow?.asked_supplier_text ?? null,
    resolvedPriceArs:
      status === 'resolved' && resolvedRow?.resolved_supplier_price_id
        ? priceArsById.get(resolvedRow.resolved_supplier_price_id) ?? null
        : null,
    draftPrice: draftRow?.draft_price != null ? Number(draftRow.draft_price) : null,
    draftCurrency: draftRow?.draft_currency ?? null,
    draftAt: draftRow?.draft_at ?? null,
    draftNote: draftRow?.draft_note ?? null,
    messages: merged,
  };
}

export function toCarrilVM(
  req: RequestRow,
  itemsByRequest: Map<string, ItemRow[]>,
  revisionById: Map<string, RevisionRow>,
  priceArsById: Map<string, number>,
  messagesByItem: Map<string, MessageVM[]>,
  lookups: OfficialLookups = EMPTY_OFFICIAL_LOOKUPS,
  referencedFullById: Map<string, Price> = new Map(),
  cfg: PriceAgingConfig = DEFAULT_PRICE_AGING,
  now: Date = new Date(),
): CarrilVM {
  const its = itemsByRequest.get(req.id) ?? [];
  const stageItems: StageItem[] = its.map((i) => ({
    status: i.status,
    superseded_at: i.superseded_at,
    cancelled_at: i.cancelled_at,
    asked_at: i.asked_at,
    draft_price: i.draft_price,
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
    items: (() => {
      const liveRows = its.filter((i) => !i.superseded_at);
      const groups = new Map<string, ItemRow[]>();
      const order: string[] = [];
      for (const r of liveRows) {
        const k = itemIdentityKey(r);
        let arr = groups.get(k);
        if (!arr) { arr = []; groups.set(k, arr); order.push(k); }
        arr.push(r);
      }
      return order.map((k) =>
        toConsolidatedItemVM(groups.get(k)!, priceArsById, messagesByItem, lookups, referencedFullById, cfg, now));
    })(),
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

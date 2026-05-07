'use client';

import { useEffect, useId, useRef, useState, useTransition } from 'react';
import { createPortal } from 'react-dom';
import { updateSectionVariosPct } from './actions';
import { matchesQuery } from '@/lib/textSearch';

// ── Types exported for parent components ─────────────────────────────────────

export type BestPriceEntry = {
  id: string; net_price: number | null; brand: string | null;
  currency: string; usd_rate: number | null; price_date: string;
};

export type CatalogData = {
  categories: { id: string; name: string }[];
  // categoryIds: lista de categorías a las que pertenece la familia.
  //   - Familias normales: vía catalog_subcategory_families → catalog_subcategories.category_id
  //   - Familia Varios: incluye su category_id directo (catalog_families.category_id)
  // Reemplaza la inferencia previa basada en items, que ocultaba familias sin items.
  families:   { id: string; code: string; name: string; categoryIds: string[]; kind?: 'normal' | 'varios' }[];
  items:      { id: string; designation: string; family_id: string | null; unit_id: string | null; category_id: string | null }[];
  unitMap:    Record<string, string>;          // unit_id → symbol
  bestPrices: Record<string, BestPriceEntry>;  // catalog_item_id → best price
};

// ── Price status helpers ──────────────────────────────────────────────────────

type PriceStatus = 'sin_precio' | 'actualizado' | 'a_revisar' | 'vencido';

const STATUS_LABEL: Record<PriceStatus, string> = {
  sin_precio: 'Sin precio', actualizado: 'Actualizado',
  a_revisar: 'A revisar', vencido: 'Vencido',
};

function comparableArs(p: BestPriceEntry | undefined): number | null {
  if (!p) return null;
  if (p.currency === 'ARS') return p.net_price;
  if (p.currency === 'USD' && p.usd_rate && p.net_price !== null) return p.net_price * p.usd_rate;
  return null;
}

function calcPriceStatus(p: BestPriceEntry | undefined): PriceStatus {
  if (!p || comparableArs(p) === null) return 'sin_precio';
  const days = Math.floor(
    (Date.now() - new Date(p.price_date + 'T12:00:00').getTime()) / 86_400_000,
  );
  if (days <= 30) return 'actualizado';
  if (days <= 60) return 'a_revisar';
  return 'vencido';
}

// CSS shorthands (compact inputs)
const IN_S  = 'w-full rounded border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400';
const SEL_S = 'w-full rounded border border-gray-300 px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 bg-white';

export type ManualItemRow = {
  id: string;
  typology_id: string;
  subcategory_key: string | null;
  family_code: string | null;
  free_description: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  display_order: number;
  // ── Estado optimista (cliente only) ─────────────────────────────────────
  // Server nunca devuelve estos campos; existen sólo para reflejar
  // mutaciones en vuelo en la UI sin bloquearla.
  //  · 'saving' → fila pintada con opacidad reducida + indicador "guardando…"
  //  · 'failed' → fila con borde rojo + botones reintentar/descartar
  // El id de un draft de creación empieza con `temp-`. Se reemplaza por la
  // fila real al confirmar el insert.
  __draftStatus?: 'saving' | 'failed';
  __draftError?: string;
};

// Datos crudos de la fila de carga unificada — lo único que el componente
// hijo le entrega al padre. El padre se encarga de armar la draft row, el
// FormData y la llamada al action.
export type NewItemFields = {
  free_description: string;
  family_code: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
  catalog_item_id: string | null;
  supplier_price_id: string | null;
};

// Patch de edición — sólo los campos editables inline.
export type EditItemPatch = {
  free_description: string;
  family_code: string | null;
  brand: string | null;
  unit_symbol: string | null;
  quantity_base: number;
  unit_price: number | null;
  notes: string | null;
};

const TABLE_HEADERS = [
  'Código / Familia',
  'Designación',
  'Cantidad',
  'Unidad',
  'Marca',
  'Precio unit.',
  'Total base',
  'Observación',
  'Acciones',
];

const RIGHT_ALIGN = new Set(['Cantidad', 'Precio unit.', 'Total base']);

function fmtNum(n: number | null | undefined) {
  if (n == null || Number.isNaN(n)) return '—';
  return n.toLocaleString('es-AR', { minimumFractionDigits: 0, maximumFractionDigits: 4 });
}

function fmtPesos(n: number | null | undefined): string {
  if (n == null || Number.isNaN(n)) return '—';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

export default function SubcategoryComputeSection({
  subcategoryKey,
  subcategoryLabel,
  items,
  projectId,
  revisionId,
  typologyId,
  levelMultiplier,
  typologyMultiplier,
  locked,
  catalogData,
  catalogCategoryId,
  sectionId,
  variosPct,
  costType,
  onItemCreate,
  onItemEdit,
  onItemDelete,
  onItemRetryCreate,
  onItemDiscardDraft,
  onItemDismissError,
  onVariosChanged,
}: {
  subcategoryKey: string;
  subcategoryLabel: string;
  items: ManualItemRow[];
  projectId: string;
  revisionId: string;
  typologyId: string;
  levelMultiplier: number;
  typologyMultiplier: number;
  locked: boolean;
  catalogData: CatalogData | null;
  /** Direct category UUID from DB template — preferred over name-matching. */
  catalogCategoryId: string | null;
  /** id de la fila en budget_revision_compute_sections — null si fallback legacy */
  sectionId: string | null;
  /** % "Varios" guardado para la sección (0..1). 0 si fallback legacy o labor. */
  variosPct: number;
  costType: string;
  // ── Optimistic mutation handlers (lifted al RevisionWorkspace) ─────────
  // Estos NO esperan al server: aplican el cambio local sincrónicamente y
  // disparan la action en background. La UI nunca queda bloqueada.
  onItemCreate: (typologyId: string, subcategoryKey: string, fields: NewItemFields) => void;
  onItemEdit: (itemId: string, patch: EditItemPatch) => void;
  onItemDelete: (itemId: string) => void;
  onItemRetryCreate: (tempId: string) => void;
  onItemDiscardDraft: (tempId: string) => void;
  onItemDismissError: (itemId: string) => void;
  onVariosChanged: (sectionId: string, pct: number) => void;
}) {
  const editFormId = useId();
  const [open, setOpen]           = useState(false);
  const [error, setError]         = useState<string | null>(null);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [editError, setEditError] = useState<string | null>(null);

  // ── Estado fila unificada de carga ─────────────────────────────────────────
  // rowFamId === '' → modo Manual; rowFamId !== '' → familia del catálogo elegida
  const [rowFamId,      setRowFamId]      = useState('');
  const [rowItemId,     setRowItemId]     = useState('');
  const [rowFamilyCode, setRowFamilyCode] = useState('');
  const [rowDesc,       setRowDesc]       = useState('');
  const [rowBrand,      setRowBrand]      = useState('');
  const [rowUnit,       setRowUnit]       = useState('');
  const [rowQty,        setRowQty]        = useState('1');
  const [rowPrice,      setRowPrice]      = useState('');
  const [rowNotes,      setRowNotes]      = useState('');
  // Búsqueda textual tolerante dentro de la familia activa (Varios u otra).
  // Se limpia al cambiar de familia. Vacío = mostrar todo (orden natural).
  const [rowItemFilter, setRowItemFilter] = useState('');
  const [rowComboOpen,  setRowComboOpen]  = useState(false);
  const comboAnchorRef = useRef<HTMLDivElement>(null);
  const [comboRect,     setComboRect]     = useState<DOMRect | null>(null);

  // Recalcula posición del dropdown en scroll/resize mientras está abierto.
  // Cierra si el anchor sale del viewport. Listeners pasivos → sin impacto en perf.
  useEffect(() => {
    if (!rowComboOpen) return;
    function update() {
      const el = comboAnchorRef.current;
      if (!el) { setRowComboOpen(false); return; }
      const rect = el.getBoundingClientRect();
      if (rect.bottom < 0 || rect.top > window.innerHeight) {
        setRowComboOpen(false);
        return;
      }
      setComboRect(rect);
    }
    window.addEventListener('scroll', update, { capture: true, passive: true });
    window.addEventListener('resize', update,  { passive: true });
    return () => {
      window.removeEventListener('scroll', update, { capture: true });
      window.removeEventListener('resize', update);
    };
  }, [rowComboOpen]);

  // ── Handlers fila unificada ────────────────────────────────────────────────

  function handleFamChange(newFamId: string) {
    setRowFamId(newFamId);
    setRowItemId('');
    setRowItemFilter('');
    setRowComboOpen(false);
    const fam = catalogData?.families.find((f) => f.id === newFamId);
    setRowFamilyCode(newFamId ? (fam?.code ?? '') : '');
    setRowDesc('');
    setRowBrand('');
    setRowUnit('');
    setRowPrice('');
  }

  function handleItemChange(newItemId: string) {
    setRowItemId(newItemId);
    if (!newItemId) return;
    const item = catalogData?.items.find((i) => i.id === newItemId);
    if (!item) return;
    setRowDesc(item.designation);
    const bp = catalogData?.bestPrices[newItemId];
    setRowBrand(bp?.brand ?? '');
    setRowUnit(item.unit_id ? (catalogData?.unitMap[item.unit_id] ?? '') : '');
    const ars = comparableArs(bp);
    setRowPrice(ars !== null ? String(Math.round(ars)) : '');
  }

  function resetRow() {
    setRowFamId(''); setRowItemId(''); setRowFamilyCode('');
    setRowDesc(''); setRowBrand(''); setRowUnit('');
    setRowQty('1'); setRowPrice(''); setRowNotes('');
    setRowItemFilter(''); setRowComboOpen(false);
  }

  // ── handleUnifiedAdd: 100% local-first ─────────────────────────────────
  // Validación rápida → arma `NewItemFields` → llama al padre → resetea fila
  // SIN esperar al server. El padre se encarga de pintar la draft row con
  // estado "saving" y reconciliar cuando vuelve la respuesta. Esta función
  // retorna en < 1 ms para poder cargar ítems en seguidilla.
  function handleUnifiedAdd() {
    setError(null);

    let fields: NewItemFields;

    if (rowFamId) {
      // Modo catálogo: familia seleccionada, ítem requerido
      if (!rowItemId) { setError('Seleccioná un ítem o elegí "— Manual —"'); return; }
      const item = catalogData?.items.find((i) => i.id === rowItemId);
      if (!item) { setError('Ítem no encontrado'); return; }
      const bp = catalogData?.bestPrices[rowItemId];
      const qtyNum = parseFloat((rowQty || '1').replace(',', '.'));
      const priceNum = rowPrice === '' ? null : parseFloat(rowPrice.replace(',', '.'));
      fields = {
        free_description: rowDesc || item.designation,
        family_code:       rowFamilyCode || null,
        brand:             rowBrand || null,
        unit_symbol:       rowUnit || null,
        quantity_base:     Number.isFinite(qtyNum) ? qtyNum : 0,
        unit_price:        priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
        notes:             rowNotes || null,
        catalog_item_id:   item.id,
        supplier_price_id: bp?.id ?? null,
      };
    } else {
      // Modo manual
      if (!rowDesc.trim()) { setError('La designación es obligatoria'); return; }
      const qtyNum = parseFloat((rowQty || '0').replace(',', '.'));
      const priceNum = rowPrice === '' ? null : parseFloat(rowPrice.replace(',', '.'));
      fields = {
        free_description: rowDesc.trim(),
        family_code:       rowFamilyCode || null,
        brand:             rowBrand || null,
        unit_symbol:       rowUnit || null,
        quantity_base:     Number.isFinite(qtyNum) ? qtyNum : 0,
        unit_price:        priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
        notes:             rowNotes || null,
        catalog_item_id:   null,
        supplier_price_id: null,
      };
    }

    // Fire-and-forget: el padre dispara la action en background.
    onItemCreate(typologyId, subcategoryKey, fields);
    resetRow();
  }

  // ── Derived values ─────────────────────────────────────────────────────────

  // Familias asociadas a la categoría — fuente de verdad: catalog_subcategory_families
  // + catalog_families.category_id (Varios). Cada familia trae `categoryIds` ya armado
  // desde el loader, lo que permite que aparezcan familias recién creadas SIN ítems.
  const famOptions = catalogCategoryId
    ? (catalogData?.families.filter((f) => f.categoryIds.includes(catalogCategoryId)) ?? [])
    : (catalogData?.families ?? []);

  // Items filtered by selected family (or all items in category when no family).
  // Si hay rowItemFilter, aplicamos búsqueda textual tolerante (matchesQuery).
  const baseItems = rowFamId
    ? (catalogData?.items.filter((i) => i.family_id === rowFamId) ?? [])
    : catalogCategoryId
      ? (catalogData?.items.filter((i) => i.category_id === catalogCategoryId) ?? [])
      : (catalogData?.items ?? []);
  const rowFilteredItems = rowItemFilter.trim()
    ? baseItems.filter((i) => matchesQuery(i.designation, rowItemFilter))
    : baseItems;

  // Price status for selected catalog item (shown inline in price cell)
  const rowSelItem = catalogData?.items.find((i) => i.id === rowItemId) ?? null;
  const rowBpData  = rowSelItem ? catalogData?.bestPrices[rowSelItem.id] : undefined;
  const rowStatus  = calcPriceStatus(rowBpData);

  const totalMultiplier = levelMultiplier * typologyMultiplier;

  const totalBase = items.reduce(
    (s, i) => s + i.quantity_base * (i.unit_price ?? 0),
    0
  );

  // ── "Varios" automático (V1.10) ────────────────────────────────────────────
  // Sólo aplica a secciones de costo material y cuando hay sección persistida.
  // Cálculo en pantalla: subtotalCategoría × variosPct. El % se guarda a nivel
  // sección (ver migración 017). En pantalla se muestra el % editable y el
  // monto resultante "base" (sin multiplicadores) y "aplicado" (con mult).
  const showVarios = costType === 'material' && sectionId != null;
  // localVariosPct: refleja el cambio optimísticamente sin forzar router.refresh().
  const [localVariosPct, setLocalVariosPct] = useState(variosPct);
  const variosBase = showVarios ? totalBase * (localVariosPct || 0) : 0;
  const variosApplied = variosBase * totalMultiplier;
  // Math.round evita artefactos de punto flotante (0.15*100 = 15.000…002)
  const [variosDraft, setVariosDraft] = useState<string>(
    String(Math.round(variosPct * 100))
  );
  const [variosPending, startVariosTransition] = useTransition();
  function commitVariosPct() {
    if (!sectionId) return;
    const raw = variosDraft.replace(',', '.');
    const num = parseFloat(raw);
    if (!Number.isFinite(num) || num < 0 || num > 100) return;
    const next = Math.round((num / 100) * 10000) / 10000;
    if (Math.abs(next - (localVariosPct || 0)) < 1e-6) return;
    startVariosTransition(async () => {
      const result = await updateSectionVariosPct(projectId, revisionId, sectionId, next);
      if (!result.error) {
        setLocalVariosPct(next); // local
        onVariosChanged(sectionId, next); // notifica al padre para totales globales
      }
    });
  }

  // ── handleEditSubmit: edit optimista ───────────────────────────────────
  // Lee los campos del form, arma EditItemPatch, dispara el handler del
  // padre y cierra la fila de edición sincrónicamente. La fila queda con
  // los nuevos valores aplicados localmente y un indicador "guardando…"
  // hasta que el server confirme. Si falla, el padre revierte y marca el
  // error inline.
  function handleEditSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    if (!editingId) return;
    setEditError(null);
    const fd = new FormData(e.currentTarget);
    const desc = (fd.get('free_description') as string)?.trim() ?? '';
    if (!desc) { setEditError('La designación es obligatoria'); return; }
    const qtyRaw = (fd.get('quantity_base') as string) ?? '0';
    const priceRaw = (fd.get('unit_price') as string) ?? '';
    const qtyNum = parseFloat(qtyRaw.replace(',', '.'));
    const priceNum = priceRaw === '' ? null : parseFloat(priceRaw.replace(',', '.'));
    const patch: EditItemPatch = {
      free_description: desc,
      family_code:      ((fd.get('family_code') as string) ?? '').trim() || null,
      brand:            ((fd.get('brand')       as string) ?? '').trim() || null,
      unit_symbol:      ((fd.get('unit_symbol') as string) ?? '').trim() || null,
      quantity_base:    Number.isFinite(qtyNum) ? qtyNum : 0,
      unit_price:       priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
      notes:            ((fd.get('notes')       as string) ?? '').trim() || null,
    };
    onItemEdit(editingId, patch);
    setEditingId(null);
  }

  // ── handleDelete: delete optimista ─────────────────────────────────────
  // El ítem se quita inmediatamente de la lista. Si falla, el padre lo
  // restaura con marca de error.
  function handleDelete(itemId: string) {
    if (!window.confirm('¿Eliminar este ítem? Esta acción no se puede deshacer.')) return;
    onItemDelete(itemId);
  }

  return (
    <div className="rounded-md border border-gray-200 overflow-hidden">
      <button
        type="button"
        onClick={() => setOpen((p) => !p)}
        className="w-full flex items-center justify-between px-3 py-2 bg-gray-50 hover:bg-gray-100 transition-colors text-left"
      >
        <span className="text-xs font-medium text-gray-700">
          {subcategoryLabel}
          {items.length > 0 && (
            <span className="ml-2 text-[10px] text-gray-400">({items.length})</span>
          )}
        </span>
        <span className="text-[10px] text-gray-400 ml-2">{open ? '▲' : '▼'}</span>
      </button>

      {open && (
        <div className="bg-white border-t border-gray-200">
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-500">
                  {TABLE_HEADERS.map((h) => (
                    <th
                      key={h}
                      className={`px-3 py-2 font-medium whitespace-nowrap ${
                        RIGHT_ALIGN.has(h) ? 'text-right' : 'text-left'
                      }`}
                    >
                      {h}
                    </th>
                  ))}
                </tr>
              </thead>
              <tbody>
                {items.length === 0 ? (
                  <tr>
                    <td
                      colSpan={TABLE_HEADERS.length}
                      className="px-3 py-4 text-center text-gray-400 italic"
                    >
                      Sin ítems cargados.
                    </td>
                  </tr>
                ) : (
                  items.map((item) => {
                    const qtyTotal = item.quantity_base * totalMultiplier;
                    const itemBase = item.quantity_base * (item.unit_price ?? 0);

                    // ── Modo edición ──────────────────────────────────────────
                    if (editingId === item.id) {
                      return (
                        <tr key={item.id} className="border-t border-gray-100 bg-amber-50/40">
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="family_code" type="text" maxLength={50}
                              defaultValue={item.family_code ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="free_description" type="text" required maxLength={300}
                              defaultValue={item.free_description ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input form={editFormId} name="quantity_base" type="text" inputMode="decimal"
                              defaultValue={String(item.quantity_base)}
                              className="w-24 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="unit_symbol" type="text" maxLength={20}
                              defaultValue={item.unit_symbol ?? ''}
                              className="w-20 rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="brand" type="text" maxLength={100}
                              defaultValue={item.brand ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 text-right">
                            <input form={editFormId} name="unit_price" type="text" inputMode="decimal"
                              defaultValue={item.unit_price != null ? String(item.unit_price) : ''}
                              placeholder="—"
                              className="w-28 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 text-right text-gray-300 text-xs">—</td>
                          <td className="px-2 py-1.5">
                            <input form={editFormId} name="notes" type="text" maxLength={300}
                              defaultValue={item.notes ?? ''}
                              className="w-full rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400" />
                          </td>
                          <td className="px-2 py-1.5 whitespace-nowrap">
                            <button form={editFormId} type="submit"
                              className="rounded bg-gray-900 px-2 py-0.5 text-[10px] font-medium text-white hover:bg-gray-700 transition-colors mr-1">
                              Guardar
                            </button>
                            <button type="button" onClick={() => { setEditingId(null); setEditError(null); }}
                              className="text-[10px] text-gray-500 hover:text-gray-900 transition-colors">
                              Cancelar
                            </button>
                          </td>
                        </tr>
                      );
                    }

                    // ── Modo vista ────────────────────────────────────────────
                    // Draft state visual:
                    //  · saving → opacidad reducida + "guardando…" en celda Acciones.
                    //  · failed → row con tinte rojo + reintentar/descartar.
                    const isDraftSaving = item.__draftStatus === 'saving';
                    const isDraftFailed = item.__draftStatus === 'failed';
                    const isTempItem    = item.id.startsWith('temp-');
                    const rowCls = isDraftFailed
                      ? 'border-t border-red-200 bg-red-50/40'
                      : isDraftSaving
                      ? 'border-t border-gray-100 opacity-60'
                      : 'border-t border-gray-100';
                    return (
                      <tr key={item.id} className={rowCls}>
                        <td className="px-3 py-2 text-gray-700 whitespace-nowrap">
                          {item.family_code || '—'}
                        </td>
                        <td className="px-3 py-2 text-gray-900">
                          {item.free_description || '—'}
                          {isDraftFailed && item.__draftError && (
                            <div className="text-[10px] text-red-600 mt-0.5">
                              ✕ {item.__draftError}
                            </div>
                          )}
                        </td>
                        <td className="px-3 py-2 text-right text-gray-700 whitespace-nowrap">
                          <div>{fmtNum(item.quantity_base)}</div>
                          <div className="text-[10px] text-gray-400">Total: {fmtNum(qtyTotal)}</div>
                        </td>
                        <td className="px-3 py-2 text-gray-700">{item.unit_symbol || '—'}</td>
                        <td className="px-3 py-2 text-gray-700">{item.brand || '—'}</td>
                        <td className="px-3 py-2 text-right text-gray-700 whitespace-nowrap">
                          {fmtPesos(item.unit_price)}
                        </td>
                        <td className="px-3 py-2 text-right font-medium text-gray-900 whitespace-nowrap">
                          {item.unit_price == null ? '—' : fmtPesos(itemBase)}
                        </td>
                        <td className="px-3 py-2 text-gray-500">{item.notes || '—'}</td>
                        <td className="px-3 py-2 whitespace-nowrap">
                          {isDraftSaving ? (
                            <span className="text-[10px] text-gray-400 italic">guardando…</span>
                          ) : isDraftFailed && isTempItem ? (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => onItemRetryCreate(item.id)}
                                className="text-[10px] text-amber-600 hover:text-amber-800 font-medium transition-colors">
                                Reintentar
                              </button>
                              <button type="button"
                                onClick={() => onItemDiscardDraft(item.id)}
                                className="text-[10px] text-gray-500 hover:text-gray-900 transition-colors">
                                Descartar
                              </button>
                            </div>
                          ) : isDraftFailed ? (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => onItemDismissError(item.id)}
                                className="text-[10px] text-gray-500 hover:text-gray-900 transition-colors">
                                Cerrar error
                              </button>
                            </div>
                          ) : !locked ? (
                            <div className="flex gap-2">
                              <button type="button"
                                onClick={() => { setEditingId(item.id); setEditError(null); }}
                                className="text-[10px] text-gray-400 hover:text-gray-700 transition-colors">
                                Editar
                              </button>
                              <button type="button"
                                onClick={() => handleDelete(item.id)}
                                className="text-[10px] text-red-400 hover:text-red-600 transition-colors">
                                Eliminar
                              </button>
                            </div>
                          ) : null}
                        </td>
                      </tr>
                    );
                  })
                )}

                {/* ── Fila "Varios" automática ─────────────────────────────── */}
                {showVarios && (
                  <tr className="border-t border-gray-100 bg-emerald-50/30">
                    <td className="px-3 py-1.5 text-gray-500 italic whitespace-nowrap">—</td>
                    <td className="px-3 py-1.5 text-gray-700">
                      Varios <span className="text-[10px] text-gray-400">(automático sobre subtotal categoría)</span>
                    </td>
                    <td className="px-3 py-1.5 text-gray-300 italic">—</td>
                    <td className="px-3 py-1.5 text-gray-300 italic">—</td>
                    <td className="px-3 py-1.5 text-right text-gray-300">—</td>
                    <td className="px-3 py-1.5 text-right">
                      <div className="inline-flex items-center gap-0.5">
                        <input
                          type="text"
                          inputMode="decimal"
                          value={variosDraft}
                          onChange={(e) => setVariosDraft(e.target.value)}
                          onBlur={commitVariosPct}
                          onKeyDown={(e) => { if (e.key === 'Enter') (e.target as HTMLInputElement).blur(); }}
                          disabled={locked || variosPending}
                          className="w-14 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400 disabled:opacity-50"
                        />
                        <span className="text-[11px] text-gray-500">%</span>
                      </div>
                    </td>
                    <td className="px-3 py-1.5 text-right font-medium text-gray-900 whitespace-nowrap">
                      {variosBase > 0 ? fmtPesos(variosBase) : '—'}
                      {variosApplied > variosBase && (
                        <div className="text-[10px] text-gray-400">Apl: {fmtPesos(variosApplied)}</div>
                      )}
                    </td>
                    <td className="px-3 py-1.5 text-gray-400 italic text-[10px]">
                      Default 15% material — editable
                    </td>
                    <td className="px-3 py-1.5" />
                  </tr>
                )}

                {/* ── Fila unificada de carga ─────────────────────────────── */}
                {!locked && (
                  <tr className="border-t border-gray-200 bg-gray-50/60">

                    {/* Código / Familia */}
                    <td className="px-2 py-1.5 min-w-[130px]">
                      {catalogData ? (
                        <>
                          <select
                            value={rowFamId}
                            onChange={(e) => handleFamChange(e.target.value)}
                            className={SEL_S}
                          >
                            <option value="">— Manual —</option>
                            {famOptions.map((f) => (
                              <option key={f.id} value={f.id}>{f.code} — {f.name}</option>
                            ))}
                          </select>
                        </>
                      ) : (
                        <input
                          value={rowFamilyCode}
                          onChange={(e) => setRowFamilyCode(e.target.value)}
                          maxLength={50}
                          placeholder="—"
                          className={IN_S}
                        />
                      )}
                    </td>

                    {/* Designación / Ítem */}
                    <td className="px-2 py-1.5 min-w-[180px]">
                      {catalogData && rowFamId ? (
                        <div className="relative" ref={comboAnchorRef}>
                          <input
                            type="text"
                            value={rowComboOpen
                              ? rowItemFilter
                              : (rowItemId ? (catalogData.items.find((i) => i.id === rowItemId)?.designation ?? '') : '')}
                            onChange={(e) => { setRowItemFilter(e.target.value); if (!rowComboOpen) setRowComboOpen(true); }}
                            onFocus={() => {
                              if (comboAnchorRef.current) setComboRect(comboAnchorRef.current.getBoundingClientRect());
                              setRowComboOpen(true);
                            }}
                            onBlur={() => setTimeout(() => setRowComboOpen(false), 150)}
                            placeholder="Buscar ítem…"
                            className={IN_S}
                          />
                          {rowComboOpen && comboRect && createPortal(
                            <div
                              className="fixed z-[9999] max-h-52 overflow-y-auto rounded border border-gray-200 bg-white shadow-lg"
                              style={{ top: comboRect.bottom + 2, left: comboRect.left, width: comboRect.width }}
                            >
                              {rowFilteredItems.length === 0 ? (
                                <div className="px-3 py-2 text-[11px] text-gray-400 italic">Sin coincidencias</div>
                              ) : (
                                rowFilteredItems.map((i) => (
                                  <button
                                    key={i.id}
                                    type="button"
                                    onMouseDown={(e) => {
                                      e.preventDefault();
                                      handleItemChange(i.id);
                                      setRowComboOpen(false);
                                    }}
                                    className="w-full text-left px-3 py-1.5 text-xs hover:bg-gray-50 text-gray-800 border-b border-gray-50 last:border-0"
                                  >
                                    {i.designation}
                                  </button>
                                ))
                              )}
                            </div>,
                            document.body
                          )}
                        </div>
                      ) : (
                        <input
                          value={rowDesc}
                          onChange={(e) => setRowDesc(e.target.value)}
                          maxLength={300}
                          placeholder="Designación *"
                          className={IN_S}
                        />
                      )}
                    </td>

                    {/* Cantidad */}
                    <td className="px-2 py-1.5 text-right">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={rowQty}
                        onChange={(e) => setRowQty(e.target.value)}
                        className="w-24 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400"
                      />
                    </td>

                    {/* Unidad */}
                    <td className="px-2 py-1.5">
                      <input
                        value={rowUnit}
                        onChange={(e) => setRowUnit(e.target.value)}
                        maxLength={20}
                        placeholder="m, u…"
                        className="w-20 rounded border border-gray-300 bg-white px-2 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
                      />
                    </td>

                    {/* Marca */}
                    <td className="px-2 py-1.5">
                      <input
                        value={rowBrand}
                        onChange={(e) => setRowBrand(e.target.value)}
                        maxLength={100}
                        placeholder="—"
                        className={IN_S}
                      />
                    </td>

                    {/* Precio unit. — auto-completado desde catálogo, editable */}
                    <td className="px-2 py-1.5 text-right">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={rowPrice}
                        onChange={(e) => setRowPrice(e.target.value)}
                        placeholder="0.00"
                        className="w-28 rounded border border-gray-300 bg-white px-2 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400"
                      />
                      {rowSelItem && rowStatus !== 'actualizado' && (
                        <div className={`text-[9px] mt-0.5 ${
                          rowStatus === 'sin_precio' ? 'text-gray-400' : 'text-amber-600'
                        }`}>
                          {STATUS_LABEL[rowStatus]}
                        </div>
                      )}
                    </td>

                    {/* Total base (placeholder) */}
                    <td className="px-2 py-1.5 text-right text-gray-300">—</td>

                    {/* Observación */}
                    <td className="px-2 py-1.5">
                      <input
                        value={rowNotes}
                        onChange={(e) => setRowNotes(e.target.value)}
                        maxLength={300}
                        placeholder="—"
                        className={IN_S}
                      />
                    </td>

                    {/* Acción — siempre habilitado: la action corre en background */}
                    <td className="px-2 py-1.5">
                      <button
                        type="button"
                        onClick={handleUnifiedAdd}
                        className="rounded bg-gray-800 px-2 py-1 text-[10px] font-medium text-white hover:bg-gray-700 transition-colors whitespace-nowrap"
                      >
                        + Agregar
                      </button>
                    </td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>

          {error && (
            <p className="px-3 py-1.5 text-[10px] text-red-600 border-t border-gray-100">{error}</p>
          )}

          {/* Formulario oculto para edición de ítem existente */}
          <form id={editFormId} onSubmit={handleEditSubmit} className="hidden" />
          {editError && (
            <p className="px-3 pb-2 text-[10px] text-red-600">{editError}</p>
          )}

          {(items.length > 0 || (showVarios && variosBase > 0)) && (
            <div className="flex items-center justify-end gap-6 border-t border-gray-100 bg-gray-50 px-4 py-2 text-xs">
              <div className="flex items-baseline gap-1.5">
                <span className="text-gray-400">Total base subcategoría:</span>
                <span className="font-semibold text-gray-900">{fmtPesos(totalBase)}</span>
              </div>
              {showVarios && variosBase > 0 && (
                <div className="flex items-baseline gap-1.5">
                  <span className="text-gray-400">Varios:</span>
                  <span className="font-semibold text-emerald-700">{fmtPesos(variosBase)}</span>
                </div>
              )}
              {showVarios && (
                <div className="flex items-baseline gap-1.5">
                  <span className="text-gray-400">Subtotal cat. + Varios:</span>
                  <span className="font-semibold text-gray-900">{fmtPesos(totalBase + variosBase)}</span>
                </div>
              )}
            </div>
          )}
        </div>
      )}
    </div>
  );
}

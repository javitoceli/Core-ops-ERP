'use client';

import { useMemo, useState, useEffect, useCallback } from 'react';
import type {
  ProjectRow, RevisionRow, CaseRow, BudgetItemRow, LevelLite, TypologyLite,
  CategoryLite, ComputeSectionRow, SupplierLite, QuoteOptionRow, SelectionRow,
  ApprovedItemRow, ConsultationRow, QuotedPriceRow, EnrichedItem,
  ExecutionBatchRow, ExecutionBatchItemRow,
} from './types';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { ensurePurchaseCase, getCaseData } from './actions';
import CasePanel, { type CaseMutateApi } from './CasePanel';

// ── Filtros laterales (columna izquierda) ────────────────────────────────────

type AreaId = 'ot_privada' | 'ot_publica' | 'gerencia' | 'panol' | 'archivo';

const AREAS: { id: AreaId; label: string; helper: string }[] = [
  { id: 'ot_privada', label: 'Oficina Técnica Privada', helper: 'Obras privadas' },
  { id: 'ot_publica', label: 'Oficina Técnica Pública', helper: 'Licitaciones / públicas' },
  { id: 'gerencia',   label: 'Gerencia',                helper: 'Casos en revisión de estrategia' },
  { id: 'panol',      label: 'Pañol',                   helper: 'Stock — futuro' },
  { id: 'archivo',    label: 'Archivo',                 helper: 'Cerrados' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

function fmt(n: number): string { return '$ ' + Math.round(n).toLocaleString('es-AR'); }
function fmtRev(n: number): string { return `Rev. ${String(n).padStart(2, '0')}`; }
function pctStr(n: number): string {
  const r = Math.round(n * 10) / 10;
  return (Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',')) + '%';
}

// ── Agrupación conservadora V1.3 ────────────────────────────────────────────
// - Cataloged items: agrupa por catalog_item_id + brand + unidad (estable).
// - Manual items: sólo agrupa si descripción normalizada + categoría + unidad
//   + marca son idénticas. Si la unidad difiere, NO agrupa.
// - Si agrupa, suma applied_quantity y applied_subtotal en el primario;
//   guarda el resto como sibling_item_ids para que las acciones repliquen.
// - Si no estás seguro, NO agrupa (deuda visible).

function normalizeDesc(s: string | null | undefined): string {
  if (!s) return '';
  return s.toLowerCase().replace(/\s+/g, ' ').trim();
}

function groupKey(it: EnrichedItem): string {
  const cat  = it.subcategory_key ?? '';
  const unit = (it.unit_symbol ?? '').toLowerCase().trim();
  const brand = (it.brand ?? '').toLowerCase().trim();
  if (it.catalog_item_id) {
    // Cataloged: clave estable por catalog_item_id (+ brand/unit)
    return `cat|${cat}|${it.catalog_item_id}|${brand}|${unit}`;
  }
  const desc = normalizeDesc(it.free_description);
  if (!desc) return `unique|${it.id}`;  // sin descripción → no agrupar
  return `man|${cat}|${desc}|${unit}|${brand}`;
}

function groupEnrichedItems(items: EnrichedItem[]): EnrichedItem[] {
  const buckets = new Map<string, EnrichedItem[]>();
  for (const it of items) {
    const k = groupKey(it);
    if (!buckets.has(k)) buckets.set(k, []);
    buckets.get(k)!.push(it);
  }
  const out: EnrichedItem[] = [];
  for (const group of buckets.values()) {
    if (group.length === 1) { out.push(group[0]); continue; }
    // Verificar compatibilidad fuerte: mismas unidades (después de trim/lower)
    const units = new Set(group.map((g) => (g.unit_symbol ?? '').toLowerCase().trim()));
    if (units.size > 1) { out.push(...group); continue; }
    // Mantener orden por display_order del primario
    group.sort((a, b) => a.display_order - b.display_order);
    const primary = group[0];
    const totalQty = group.reduce((s, g) => s + g.applied_quantity, 0);
    const totalSub = group.reduce((s, g) => s + g.applied_subtotal, 0);
    const noteList = Array.from(new Set(group.map((g) => g.notes).filter(Boolean))) as string[];
    out.push({
      ...primary,
      applied_quantity: totalQty,
      applied_subtotal: totalSub,
      notes: noteList.length > 0 ? noteList.join(' · ') : null,
      sibling_item_ids: group.slice(1).map((g) => g.id),
      grouped_count: group.length,
    });
  }
  return out;
}

// ── Component ────────────────────────────────────────────────────────────────

type Props = {
  revisions: RevisionRow[];
  projects: ProjectRow[];
  cases: CaseRow[];
  suppliers: SupplierLite[];
  categories: CategoryLite[];
  levels: LevelLite[];
  typologies: TypologyLite[];
  items: BudgetItemRow[];
  sections: ComputeSectionRow[];
  options: QuoteOptionRow[];
  selections: SelectionRow[];
  approved: ApprovedItemRow[];
  consultations: ConsultationRow[];
  quotedPrices: QuotedPriceRow[];
  usdRateInfo: UsdRateInfo;
  execBatches: ExecutionBatchRow[];
  execBatchItems: ExecutionBatchItemRow[];
};

export default function ComprasBClient(props: Props) {
  const {
    revisions, projects, suppliers, categories, levels, typologies,
    items, sections, quotedPrices, usdRateInfo,
  } = props;

  const [area, setArea]               = useState<AreaId>('ot_privada');
  const [activeRevId, setActiveRevId] = useState<string | null>(null);
  const [error, setError]             = useState<string | null>(null);
  const [focusMode, setFocusMode]     = useState(false);
  const [opening, setOpening]         = useState(false);

  // Tanda C — Optimistic UI: las 7 colecciones scoped al caso viven en estado
  // local (espejo de props). Las mutaciones las patchean al instante (caseMutate)
  // y se reconcilian con getCaseData (reloadCase = reload acotado del caso, en
  // vez de revalidatePath global). Resync con props al navegar/revalidar.
  const [cases, setCases]                   = useState(props.cases);
  const [options, setOptions]               = useState(props.options);
  const [selections, setSelections]         = useState(props.selections);
  const [approved, setApproved]             = useState(props.approved);
  const [consultations, setConsultations]   = useState(props.consultations);
  const [execBatches, setExecBatches]       = useState(props.execBatches);
  const [execBatchItems, setExecBatchItems] = useState(props.execBatchItems);
  useEffect(() => { setCases(props.cases); }, [props.cases]);
  useEffect(() => { setOptions(props.options); }, [props.options]);
  useEffect(() => { setSelections(props.selections); }, [props.selections]);
  useEffect(() => { setApproved(props.approved); }, [props.approved]);
  useEffect(() => { setConsultations(props.consultations); }, [props.consultations]);
  useEffect(() => { setExecBatches(props.execBatches); }, [props.execBatches]);
  useEffect(() => { setExecBatchItems(props.execBatchItems); }, [props.execBatchItems]);

  // ── Lookup maps ───────────────────────────────────────────────────────────
  const projMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const caseByRevision = useMemo(() => new Map(cases.map((c) => [c.revision_id, c])), [cases]);
  const levelToRev = useMemo(() => new Map(levels.map((l) => [l.id, l.revision_id])), [levels]);
  const lvlMultMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const l of levels) m.set(l.id, Number(l.multiplier ?? 1));
    return m;
  }, [levels]);
  const typoToRev  = useMemo(() => {
    const m = new Map<string, string>();
    for (const t of typologies) {
      const rev = levelToRev.get(t.level_id);
      if (rev) m.set(t.id, rev);
    }
    return m;
  }, [typologies, levelToRev]);
  // Multiplicador combinado nivel × tipología por typology_id
  const typoMultMap = useMemo(() => {
    const m = new Map<string, number>();
    for (const t of typologies) {
      const lvl = lvlMultMap.get(t.level_id) ?? 1;
      m.set(t.id, Number(t.multiplier ?? 1) * lvl);
    }
    return m;
  }, [typologies, lvlMultMap]);
  const catNameMap = useMemo(() => new Map(categories.map((c) => [c.id, c.name])), [categories]);
  const supplierNameMap = useMemo(() => new Map(suppliers.map((s) => [s.id, s.name])), [suppliers]);
  const quotedByCatalog = useMemo(() => {
    const m = new Map<string, QuotedPriceRow>();
    for (const q of quotedPrices) m.set(q.catalog_item_id, q);
    return m;
  }, [quotedPrices]);

  // Items enriquecidos por revisión (cantidad/total ya aplicados)
  const itemsByRev = useMemo(() => {
    const m = new Map<string, EnrichedItem[]>();
    for (const it of items) {
      const revId = typoToRev.get(it.typology_id);
      if (!revId) continue;
      const mult = typoMultMap.get(it.typology_id) ?? 1;
      const appliedQty = Number(it.quantity_base ?? 0) * mult;
      const appliedSub = appliedQty * Number(it.unit_price ?? 0);
      const quoted = it.catalog_item_id ? quotedByCatalog.get(it.catalog_item_id) : null;
      const enriched: EnrichedItem = {
        ...it,
        applied_quantity: appliedQty,
        applied_subtotal: appliedSub,
        quoted_supplier_name: quoted?.supplier_id ? (supplierNameMap.get(quoted.supplier_id) ?? null) : null,
        quoted_brand: quoted?.brand ?? it.brand ?? null,
        quoted_currency: quoted?.currency ?? null,
        quoted_unit_price: quoted?.unit_price ?? quoted?.net_price ?? null,
        quoted_price_date: quoted?.price_date ?? null,
      };
      if (!m.has(revId)) m.set(revId, []);
      m.get(revId)!.push(enriched);
    }
    // Agrupación conservadora V1.3 — colapsa duplicados seguros por revisión
    const grouped = new Map<string, EnrichedItem[]>();
    for (const [rev, list] of m.entries()) grouped.set(rev, groupEnrichedItems(list));
    return grouped;
  }, [items, typoToRev, typoMultMap, quotedByCatalog, supplierNameMap]);

  // ── Stats por revisión: total cotizado materiales + avance ponderado ──────
  type Stats = {
    materialTotal: number;     // Σ q × precio cotizado (excluye Mano de Obra)
    pricedTotal: number;       // Σ donde hay opción seleccionada
    progressPct: number;
    selectedTotal: number;     // Σ precio seleccionado actual
    diff: number;              // ahorro/sobrecosto vs cotizado
    itemsCount: number;
  };
  const statsByRev = useMemo(() => {
    const result = new Map<string, Stats>();
    // sectionsByRev → cost_type por catalog_category_id (clave que coincide con subcategory_key UUID)
    const sectionMap = new Map<string, Map<string, string>>();
    for (const s of sections) {
      if (!sectionMap.has(s.revision_id)) sectionMap.set(s.revision_id, new Map());
      sectionMap.get(s.revision_id)!.set(s.catalog_category_id, s.cost_type);
    }
    // Selections by case_id+item
    const selByCaseItem = new Map<string, SelectionRow>();
    for (const s of selections) selByCaseItem.set(s.case_id + '|' + s.budget_item_id, s);
    const optMap = new Map(options.map((o) => [o.id, o]));

    for (const rev of revisions) {
      const pc = caseByRevision.get(rev.id);
      let mt = 0, pt = 0, st = 0, n = 0;
      const secCT = sectionMap.get(rev.id);
      const enrichedRev = itemsByRev.get(rev.id) ?? [];
      for (const it of enrichedRev) {
        const ct = it.subcategory_key && secCT ? secCT.get(it.subcategory_key) : null;
        if (ct === 'labor') continue;  // Compras B no compra MdO
        n++;
        mt += it.applied_subtotal;
        if (pc) {
          const sel = selByCaseItem.get(pc.id + '|' + it.id);
          if (sel?.selected_option_id) {
            const opt = optMap.get(sel.selected_option_id);
            if (opt) {
              pt += it.applied_subtotal;
              st += it.applied_quantity * (opt.net_price_ars ?? 0);
            }
          }
        }
      }
      result.set(rev.id, {
        materialTotal: mt,
        pricedTotal: pt,
        progressPct: mt > 0 ? (pt / mt) * 100 : 0,
        selectedTotal: st,
        diff: st - (pt || 0),
        itemsCount: n,
      });
    }
    return result;
  }, [revisions, sections, options, selections, itemsByRev, caseByRevision]);

  // ── Filtro por área lateral ────────────────────────────────────────────────
  const filteredRevisions = useMemo(() => {
    return revisions.filter((r) => {
      const p = projMap.get(r.project_id);
      if (!p) return false;
      switch (area) {
        case 'ot_privada':
          return p.operating_area === 'oficina_tecnica_privada' && p.status === 'activo';
        case 'ot_publica':
          return p.operating_area === 'oficina_tecnica_publica' && p.status === 'activo';
        case 'gerencia': {
          // Casos cuya estrategia está en revisión por Gerencia
          const pc = caseByRevision.get(r.id);
          return pc?.status === 'strategy_review';
        }
        case 'panol':
          return false;  // futuro
        case 'archivo':
          return p.status === 'finalizado' || p.status === 'cancelado';
        default:
          return false;
      }
    });
  }, [revisions, projMap, area, caseByRevision]);

  const activeRev  = revisions.find((r) => r.id === activeRevId) ?? null;
  const activeCase = activeRev ? caseByRevision.get(activeRev.id) ?? null : null;
  const activeProject = activeRev ? projMap.get(activeRev.project_id) ?? null : null;

  // Reload acotado: trae del server TODO lo scoped al caso y reemplaza su slice
  // en cada colección local. Equivalente al reloadView() de Compras A; sustituye
  // al revalidatePath global. Reconcilia el optimista con la verdad de la DB.
  const reloadCase = useCallback(async (caseId: string) => {
    const r = await getCaseData(caseId);
    if ('error' in r) { setError(r.error); return; }
    const d = r.data;
    if (d.case) setCases((prev) => prev.map((c) => (c.id === caseId ? d.case! : c)));
    setOptions((prev) => [...prev.filter((o) => o.case_id !== caseId), ...d.options]);
    setSelections((prev) => [...prev.filter((s) => s.case_id !== caseId), ...d.selections]);
    setApproved((prev) => [...prev.filter((a) => a.case_id !== caseId), ...d.approved]);
    setConsultations((prev) => [...prev.filter((c) => c.case_id !== caseId), ...d.consultations]);
    setExecBatches((prev) => [...prev.filter((b) => b.purchase_case_id !== caseId), ...d.execBatches]);
    setExecBatchItems((prev) => [...prev.filter((bi) => bi.purchase_case_id !== caseId), ...d.execBatchItems]);
  }, []);

  // API de mutación optimista que consume CasePanel (vía contexto). Cada patch
  // refleja EXACTO lo que el server va a escribir; lo computado (net, totales,
  // snapshot) lo trae reloadCase. La DB es la única fuente de verdad.
  const caseMutate = useMemo<CaseMutateApi>(() => ({
    upsertSelections: (rows) => setSelections((prev) => {
      const keys = new Set(rows.map((r) => r.case_id + '|' + r.budget_item_id));
      return [...prev.filter((s) => !keys.has(s.case_id + '|' + s.budget_item_id)), ...rows];
    }),
    upsertOptions: (rows) => setOptions((prev) => {
      const keys = new Set(rows.map((r) => r.case_id + '|' + r.budget_item_id + '|' + r.slot));
      return [...prev.filter((o) => !keys.has(o.case_id + '|' + o.budget_item_id + '|' + o.slot)), ...rows];
    }),
    removeOptions: (pred) => setOptions((prev) => prev.filter((o) => !pred(o))),
    patchCase: (caseId, patch) => setCases((prev) => prev.map((c) => (c.id === caseId ? { ...c, ...patch } : c))),
    addConsultation: (c) => setConsultations((prev) => [c, ...prev]),
    patchConsultation: (id, patch) => setConsultations((prev) => prev.map((c) => (c.id === id ? { ...c, ...patch } : c))),
    addBatch: (b) => setExecBatches((prev) => [...prev, b]),
    removeBatch: (id) => {
      setExecBatches((prev) => prev.filter((b) => b.id !== id));
      setExecBatchItems((prev) => prev.filter((bi) => bi.batch_id !== id));
    },
    patchBatch: (id, patch) => setExecBatches((prev) => prev.map((b) => (b.id === id ? { ...b, ...patch } : b))),
    patchBatchItem: (id, patch) => setExecBatchItems((prev) => prev.map((bi) => (bi.id === id ? { ...bi, ...patch } : bi))),
    reloadCase,
  }), [reloadCase]);

  function handleOpenCase(revId: string) {
    setActiveRevId(revId);
    setError(null);
    const pc = caseByRevision.get(revId);
    if (pc) return;
    const rev = revisions.find((r) => r.id === revId);
    if (!rev) return;
    // Sólo intentar crear caso si la revisión está aceptada por el cliente.
    // Preview (aprobada_para_enviar/enviada_cliente) sólo lectura.
    const operative = rev.status === 'aceptada_cliente' || rev.status === 'aceptado';
    if (!operative) return;
    setOpening(true);
    void (async () => {
      const result = await ensurePurchaseCase(rev.project_id, rev.id);
      setOpening(false);
      if ('error' in result && result.error) { setError(result.error); return; }
      // Reflejar el caso nuevo (o existente) en el espejo local sin refresh global.
      if ('caseId' in result && result.caseId) {
        const newId = result.caseId;
        setCases((prev) => (prev.some((c) => c.id === newId)
          ? prev
          : [...prev, {
              id: newId, project_id: rev.project_id, revision_id: rev.id,
              status: 'pending_pricing', urgent_authorization_at: null,
              urgent_authorization_note: null, approved_at: null, notes: null,
            }]));
      }
    })();
  }

  // Datos del caso activo, filtrados/computados (items enriquecidos + secciones)
  const activeData = useMemo(() => {
    if (!activeRev) return null;
    const revItems = itemsByRev.get(activeRev.id) ?? [];
    const sectionByCat = new Map(
      sections.filter((s) => s.revision_id === activeRev.id)
        .map((s) => [s.catalog_category_id, s.cost_type])
    );
    return {
      items: revItems,
      sectionByCat,
    };
  }, [activeRev, itemsByRev, sections]);

  // ── Render ────────────────────────────────────────────────────────────────
  return (
    <div className="min-h-[calc(100vh-3rem)] bg-gray-50">
      <div
        className={`grid min-h-[calc(100vh-3rem)] ${focusMode ? 'grid-cols-[1fr]' : 'grid-cols-[200px_320px_1fr]'}`}
      >

        {/* Col 1 — Áreas */}
        {!focusMode && (
        <aside className="border-r border-gray-200 bg-white px-3 py-5">
          <div className="px-2 mb-3">
            <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Compras B</h2>
          </div>
          <nav className="space-y-0.5">
            {AREAS.map((a) => {
              const active = area === a.id;
              return (
                <button
                  key={a.id}
                  onClick={() => { setArea(a.id); setActiveRevId(null); }}
                  className={[
                    'w-full text-left px-2.5 py-2 rounded-md transition-colors',
                    active ? 'bg-gray-900 text-white' : 'text-gray-600 hover:bg-gray-100',
                  ].join(' ')}
                >
                  <div className="text-[12px] font-medium leading-tight">{a.label}</div>
                  <div className={`text-[10px] mt-0.5 ${active ? 'text-gray-300' : 'text-gray-400'}`}>{a.helper}</div>
                </button>
              );
            })}
          </nav>
        </aside>
        )}

        {/* Col 2 — Lista de obras/revisiones habilitadas */}
        {!focusMode && (
        <aside className="border-r border-gray-200 bg-white">
          <div className="px-4 py-4 border-b border-gray-100">
            <h2 className="text-[11px] font-semibold text-gray-700">Obras habilitadas</h2>
            <p className="text-[10px] text-gray-400 mt-0.5">
              {filteredRevisions.length} revisión{filteredRevisions.length !== 1 ? 'es' : ''}
            </p>
          </div>
          <div className="overflow-y-auto" style={{ maxHeight: 'calc(100vh - 9rem)' }}>
            {filteredRevisions.length === 0 ? (
              <p className="px-4 py-10 text-center text-[11px] text-gray-400 italic">
                Sin obras habilitadas.<br/>
                <span className="text-[10px]">(operativo sólo con revisiones aceptadas por el cliente)</span>
              </p>
            ) : (
              <ul className="divide-y divide-gray-100">
                {filteredRevisions.map((rev) => {
                  const p = projMap.get(rev.project_id);
                  const pc = caseByRevision.get(rev.id);
                  const s = statsByRev.get(rev.id);
                  const isActive = activeRevId === rev.id;
                  const okGerencia = pc?.status === 'strategy_approved' || pc?.status === 'tracking' || pc?.status === 'closed';
                  return (
                    <li key={rev.id}>
                      <button
                        onClick={() => handleOpenCase(rev.id)}
                        className={[
                          'w-full text-left px-4 py-3 transition-colors',
                          isActive ? 'bg-gray-900/[0.04]' : 'hover:bg-gray-50',
                        ].join(' ')}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0 flex-1">
                            <div className="text-[12px] font-medium text-gray-900 truncate">{p?.name ?? '—'}</div>
                            {p?.client && <div className="text-[10px] text-gray-400 truncate mt-0.5">{p.client}</div>}
                            <div className="flex items-center gap-2 mt-1.5 text-[10px]">
                              <span className="font-mono text-gray-500">{fmtRev(rev.revision_number)}</span>
                              <span className="text-gray-300">·</span>
                              <span className={[
                                'rounded px-1 py-0.5 border text-[9px]',
                                pc?.status === 'pending_pricing'   ? 'bg-amber-50 text-amber-700 border-amber-200' :
                                pc?.status === 'strategy_review'   ? 'bg-blue-50 text-blue-700 border-blue-200'    :
                                pc?.status === 'strategy_approved' ? 'bg-emerald-50 text-emerald-700 border-emerald-200' :
                                pc?.status === 'tracking'          ? 'bg-teal-50 text-teal-700 border-teal-200'   :
                                pc?.status === 'closed'            ? 'bg-gray-100 text-gray-500 border-gray-200'  :
                                                                     'bg-gray-50 text-gray-500 border-gray-200',
                              ].join(' ')}>
                                {!pc ? 'Nuevo' :
                                 pc.status === 'pending_pricing'   ? 'Carga precios' :
                                 pc.status === 'strategy_review'   ? 'Rev. estrategia' :
                                 pc.status === 'strategy_approved' ? 'Aprobado' :
                                 pc.status === 'tracking'          ? 'Seguimiento' :
                                 pc.status === 'closed'            ? 'Cerrado' : pc.status}
                              </span>
                              {okGerencia && <span className="text-emerald-600 text-[9px]" title="OK Gerencia">✓</span>}
                              {pc?.urgent_authorization_at && <span className="text-amber-600 text-[9px]" title="Autorización urgente">⚡</span>}
                              {rev.replaces_revision_id && <span className="text-amber-600 text-[9px]" title="Revisión de reemplazo">↻</span>}
                            </div>
                            {s && s.materialTotal > 0 && (
                              <div className="mt-2">
                                <div className="flex items-baseline justify-between text-[9px] text-gray-500">
                                  <span>{fmt(s.materialTotal)}</span>
                                  <span className="tabular-nums">{pctStr(s.progressPct)}</span>
                                </div>
                                <div className="mt-1 h-1 rounded-full overflow-hidden bg-gray-100">
                                  <div className="h-full bg-emerald-400" style={{ width: `${Math.min(100, s.progressPct)}%` }} />
                                </div>
                                {s.diff !== 0 && s.pricedTotal > 0 && (
                                  <div className={`text-[9px] mt-1 ${s.diff < 0 ? 'text-emerald-600' : 'text-red-500'}`}>
                                    {s.diff < 0 ? '−' : '+'}{fmt(Math.abs(s.diff))} vs cotizado
                                  </div>
                                )}
                              </div>
                            )}
                          </div>
                        </div>
                      </button>
                    </li>
                  );
                })}
              </ul>
            )}
          </div>
        </aside>
        )}

        {/* Col 3 — Panel principal */}
        <main className="bg-gray-50 overflow-y-auto" style={{ maxHeight: 'calc(100vh - 3rem)' }}>
          {error && (
            <div className="m-4 rounded-md border border-red-200 bg-red-50 px-4 py-2 text-xs text-red-700">{error}</div>
          )}
          {!activeRev || !activeProject ? (
            <div className="h-full flex items-center justify-center px-8 py-20">
              <div className="max-w-sm text-center">
                <div className="mx-auto w-10 h-10 rounded-full bg-gray-100 mb-4" />
                <h3 className="text-sm font-medium text-gray-700">Compras B — Compras para Obra</h3>
                <p className="mt-1 text-[11px] text-gray-400 leading-relaxed">
                  Seleccioná una obra habilitada en la columna central para empezar a cargar precios y armar la estrategia de compra.
                </p>
              </div>
            </div>
          ) : !activeCase ? (
            <div className="h-full flex items-center justify-center px-8 py-20">
              <p className="text-[11px] text-gray-500 italic">
                {opening ? 'Abriendo caso de compra…' : 'Seleccionando…'}
              </p>
            </div>
          ) : activeData && (
            <CasePanel
              project={activeProject}
              revision={activeRev}
              purchaseCase={activeCase}
              suppliers={suppliers}
              items={activeData.items}
              sectionByCat={activeData.sectionByCat}
              catNameMap={catNameMap}
              options={options.filter((o) => o.case_id === activeCase.id)}
              selections={selections.filter((s) => s.case_id === activeCase.id)}
              approved={approved.filter((a) => a.case_id === activeCase.id)}
              consultations={consultations.filter((c) => c.case_id === activeCase.id)}
              focusMode={focusMode}
              onToggleFocus={() => setFocusMode((v) => !v)}
              usdRateInfo={usdRateInfo}
              execBatches={execBatches.filter((b) => b.purchase_case_id === activeCase.id)}
              execBatchItems={execBatchItems.filter((bi) => bi.purchase_case_id === activeCase.id)}
              caseMutate={caseMutate}
            />
          )}
        </main>
      </div>
    </div>
  );
}

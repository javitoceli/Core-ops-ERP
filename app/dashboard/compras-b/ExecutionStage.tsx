'use client';

import { useState, useContext } from 'react';
import type {
  CaseRow, SupplierLite, ApprovedItemRow, ExecutionBatchRow, ExecutionBatchItemRow,
} from './types';
import {
  ensureExecutionBatches, updateExecutionBatch, updateExecutionBatchItem,
  createExecutionBatch, deleteExecutionBatch,
} from './actions';
import {
  DIFF_MINOR_PCT, DIFF_MINOR_ARS, DIFF_MAJOR_PCT, DIFF_MAJOR_ARS,
} from './execution-constants';
import { fmt, CaseMutateContext, type RunAction } from './caseShared';
import { Button } from '@/components/ui/Button';
import { useConfirmModal } from '@/components/ui/useConfirmModal';

// ── ETAPA 3: EJECUCIÓN / SEGUIMIENTO (V1.9) ─────────────────────────────────
// Ejecuta la estrategia aprobada en bloques de compra agrupados por proveedor.
// Pendiente = aprobado − Σ comprado (en bloques no cancelados).

const BATCH_STATUS_LABEL: Record<string, string> = {
  draft: 'Borrador', ordered: 'Pedido', partially_purchased: 'Parcial',
  purchased: 'Comprado', cancelled: 'Cancelado',
};
const ITEM_STATUS_LABEL: Record<string, string> = {
  pending: 'Pendiente', partial: 'Parcial', purchased: 'Comprado', cancelled: 'Cancelado',
};

export function ExecutionStage(props: {
  purchaseCase: CaseRow;
  approved: ApprovedItemRow[];
  batches: ExecutionBatchRow[];
  batchItems: ExecutionBatchItemRow[];
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
}) {
  const { purchaseCase, approved, batches, batchItems, suppliers, isPending, onAction } = props;

  const unlocked = ['strategy_approved', 'tracking', 'closed'].includes(purchaseCase.status);

  if (!unlocked) {
    return (
      <div className="rounded-lg border border-warn bg-warn-soft px-5 py-8 text-center">
        <p className="text-[12px] font-semibold text-warn">🔒 Ejecución bloqueada</p>
        <p className="mt-1 text-[11px] text-warn">
          La ejecución se habilita después de aprobar estrategia.
        </p>
      </div>
    );
  }

  if (approved.length === 0) {
    return (
      <p className="rounded-md border border-dashed border-line bg-surface-2 py-10 text-center text-[11px] text-faint italic">
        No hay ítems aprobados todavía. Aprobá la estrategia para generar el snapshot.
      </p>
    );
  }

  // ── Pendientes calculados desde batch_items no cancelados ───────────────────
  // pending = approved_quantity − Σ purchased_quantity (en batches no cancelados)
  const purchasedByApproved = new Map<string, number>();
  for (const bi of batchItems) {
    const b = batches.find((bb) => bb.id === bi.batch_id);
    if (b?.status === 'cancelled') continue;
    if (bi.status === 'cancelled') continue;
    purchasedByApproved.set(bi.approved_item_id,
      (purchasedByApproved.get(bi.approved_item_id) ?? 0) + Number(bi.purchased_quantity ?? 0));
  }

  type PendingRow = ApprovedItemRow & {
    pendingQty: number;
    purchasedQty: number;
    completed: boolean;
  };
  const pendingRows: PendingRow[] = approved.map((a) => {
    const bought = purchasedByApproved.get(a.id) ?? 0;
    const pending = Math.max(0, a.quantity_approved - bought);
    return {
      ...a,
      pendingQty: pending,
      purchasedQty: bought,
      completed: bought >= a.quantity_approved && a.quantity_approved > 0,
    };
  });

  // Agrupar pendientes por categoría
  const groupedPending = new Map<string, PendingRow[]>();
  for (const r of pendingRows) {
    const cat = r.category_name_snapshot ?? '—';
    if (!groupedPending.has(cat)) groupedPending.set(cat, []);
    groupedPending.get(cat)!.push(r);
  }

  // ── Layout ────────────────────────────────────────────────────────────────
  const noBatches = batches.length === 0;

  return (
    <div className="space-y-3">
      {noBatches && (
        <div className="rounded-lg border border-info bg-info-soft px-4 py-3 flex items-center justify-between gap-4">
          <div>
            <p className="text-[12px] font-semibold text-fg">Generar bloques iniciales</p>
            <p className="text-[10px] text-muted mt-0.5">
              Se crearán bloques de compra agrupados por proveedor aprobado a partir del snapshot.
            </p>
          </div>
          <Button
            variant="primary"
            size="md"
            disabled={isPending}
            onClick={() => onAction(() => ensureExecutionBatches(purchaseCase.id))}
          >
            Generar bloques por proveedor
          </Button>
        </div>
      )}

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-3">
        {/* ── Col izq: Pendiente de compra ─────────────────────────────────── */}
        <div className="rounded-lg border border-line bg-surface-2">
          <div className="px-4 py-2.5 border-b border-line flex items-baseline justify-between">
            <h3 className="text-[12px] font-semibold text-fg">Pendiente de compra</h3>
            <span className="text-[10px] text-faint tabular-nums">
              {pendingRows.filter((r) => !r.completed).length} de {pendingRows.length}
            </span>
          </div>
          <div className="divide-y divide-line max-h-[700px] overflow-y-auto">
            {Array.from(groupedPending.entries()).map(([cat, rows]) => (
              <div key={cat}>
                <div className="px-4 py-1.5 bg-inset text-[10px] font-medium text-muted uppercase tracking-wider">{cat}</div>
                {rows.map((r) => (
                  <PendingItemRow key={r.id} row={r} />
                ))}
              </div>
            ))}
          </div>
        </div>

        {/* ── Col der: Bloques de compra ──────────────────────────────────── */}
        <div className="space-y-3">
          <div className="flex items-center justify-between">
            <h3 className="text-[12px] font-semibold text-fg">Bloques de compra</h3>
            {!noBatches && (
              <NewBatchButton caseId={purchaseCase.id} suppliers={suppliers} isPending={isPending} onAction={onAction} />
            )}
          </div>
          {batches.length === 0 ? (
            <p className="rounded-md border border-dashed border-line bg-surface-2 py-8 text-center text-[11px] text-faint italic">
              Sin bloques. Generá los iniciales por proveedor.
            </p>
          ) : (
            batches.map((b) => (
              <BatchCard
                key={b.id}
                batch={b}
                items={batchItems.filter((bi) => bi.batch_id === b.id)}
                suppliers={suppliers}
                isPending={isPending}
                onAction={onAction}
              />
            ))
          )}
        </div>
      </div>
    </div>
  );
}

function PendingItemRow({ row }: { row: ApprovedItemRow & { pendingQty: number; purchasedQty: number; completed: boolean } }) {
  const totalAprob = row.net_price_ars_approved * row.quantity_approved;
  return (
    <div className={[
      'px-4 py-2 text-[11px]',
      row.completed ? 'bg-inset text-faint' : 'bg-surface-2',
    ].join(' ')}>
      <div className="flex items-start justify-between gap-2">
        <div className="min-w-0 flex-1">
          <div className={['truncate', row.completed ? 'line-through' : 'text-fg font-medium'].join(' ')}>
            {row.designation_snapshot}
          </div>
          <div className="text-[10px] text-faint mt-0.5">
            {row.supplier_name_snapshot ?? '—'}{row.brand_snapshot ? ` · ${row.brand_snapshot}` : ''}
          </div>
        </div>
        <div className="text-right shrink-0">
          <div className="tabular-nums text-[11px]">{fmt(totalAprob)}</div>
          <div className="text-[9px] mt-0.5 tabular-nums">
            {row.completed ? (
              <span className="text-accent-ink">✓ Completo</span>
            ) : (
              <>
                <span className="text-muted">{fmtQty(row.pendingQty)}</span>
                <span className="text-faint"> / </span>
                <span className="text-faint">{fmtQty(row.quantity_approved)} {row.unit_symbol_snapshot ?? ''}</span>
              </>
            )}
          </div>
        </div>
      </div>
      {row.purchasedQty > 0 && !row.completed && (
        <div className="mt-1 text-[9px] text-info tabular-nums">
          Comprado parcial: {fmtQty(row.purchasedQty)}
        </div>
      )}
    </div>
  );
}

function fmtQty(n: number): string {
  const r = Math.round(n * 1000) / 1000;
  return Number.isInteger(r) ? r.toLocaleString('es-AR') : r.toString().replace('.', ',');
}

function NewBatchButton({ caseId, suppliers, isPending, onAction }: {
  caseId: string;
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [show, setShow] = useState(false);
  const [supId, setSupId] = useState('');
  const [supName, setSupName] = useState('');

  if (!show) {
    return (
      <button
        type="button"
        onClick={() => setShow(true)}
        className="text-[10px] text-info hover:brightness-110 font-medium"
      >+ Nuevo bloque</button>
    );
  }

  return (
    <div className="flex items-center gap-1.5">
      <select
        value={supId}
        onChange={(e) => {
          const id = e.target.value;
          setSupId(id);
          const s = suppliers.find((s) => s.id === id);
          if (s) setSupName(s.name);
        }}
        className="rounded border border-line px-1.5 py-1 text-[10px]"
      >
        <option value="">— proveedor —</option>
        {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
      </select>
      <input
        value={supName}
        onChange={(e) => setSupName(e.target.value)}
        placeholder="o nombre"
        className="rounded border border-line px-1.5 py-1 text-[10px] w-32"
      />
      <button
        type="button"
        disabled={isPending || !supName.trim()}
        onClick={() => {
          const sname = supName.trim() || 'Sin proveedor';
          const now = new Date().toISOString();
          onAction(
            () => createExecutionBatch({ caseId, supplierId: supId || null, supplierName: supName }),
            () => mut.addBatch({
              id: `tmp-${crypto.randomUUID()}`,
              organization_id: '', purchase_case_id: caseId,
              supplier_id: supId || null, supplier_name: sname,
              approved_supplier_name: null, title: `Compra — ${sname}`,
              status: 'draft', planned_total_ars: 0, actual_total_ars: 0,
              difference_total_ars: 0, difference_pct: 0, difference_level: null,
              difference_reason: null, gerencia_alert_required: false,
              purchase_date: null, eta_date: null, invoice_number: null,
              remito_number: null, attachment_url: null, notes: null,
              created_at: now, updated_at: now,
            }),
          );
          setShow(false); setSupId(''); setSupName('');
        }}
        className="rounded bg-raise text-white text-[10px] px-2 py-1 disabled:opacity-50"
      >Crear</button>
      <button
        type="button"
        onClick={() => { setShow(false); setSupId(''); setSupName(''); }}
        className="text-[10px] text-muted"
      >×</button>
    </div>
  );
}

function BatchCard(props: {
  batch: ExecutionBatchRow;
  items: ExecutionBatchItemRow[];
  suppliers: SupplierLite[];
  isPending: boolean;
  onAction: RunAction;
}) {
  const { batch, items, suppliers, isPending, onAction } = props;
  const mut = useContext(CaseMutateContext);
  const { confirm, confirmModal } = useConfirmModal();
  const [open, setOpen] = useState(false);
  const [editMeta, setEditMeta] = useState(false);
  const [metaError, setMetaError] = useState<string | null>(null);

  const [supplierName, setSupplierName] = useState(batch.supplier_name);
  const [purchaseDate, setPurchaseDate] = useState(batch.purchase_date ?? '');
  const [etaDate, setEtaDate] = useState(batch.eta_date ?? '');
  const [invoice, setInvoice] = useState(batch.invoice_number ?? '');
  const [remito, setRemito] = useState(batch.remito_number ?? '');
  const [attachUrl, setAttachUrl] = useState(batch.attachment_url ?? '');
  const [notes, setNotes] = useState(batch.notes ?? '');
  const [diffReason, setDiffReason] = useState(batch.difference_reason ?? '');
  const [batchStatus, setBatchStatus] = useState(batch.status);

  const supplierChanged =
    batch.approved_supplier_name &&
    batch.supplier_name.toLowerCase().trim() !== batch.approved_supplier_name.toLowerCase().trim();

  function handleSaveMeta() {
    const reasonRequired = batch.difference_level === 'medium' || batch.difference_level === 'major';
    if (reasonRequired && !diffReason.trim()) {
      setMetaError('Motivo obligatorio para diferencias mayores al umbral menor.');
      return;
    }
    setMetaError(null);
    onAction(() => updateExecutionBatch({
      batchId: batch.id,
      supplierName: supplierName.trim() || undefined,
      status: batchStatus,
      purchaseDate: purchaseDate || null,
      etaDate: etaDate || null,
      invoiceNumber: invoice || null,
      remitoNumber: remito || null,
      attachmentUrl: attachUrl || null,
      notes: notes || null,
      differenceReason: diffReason || null,
    }), () => mut.patchBatch(batch.id, {
      supplier_name: supplierName.trim() || batch.supplier_name,
      status: batchStatus,
      purchase_date: purchaseDate || null,
      eta_date: etaDate || null,
      invoice_number: invoice || null,
      remito_number: remito || null,
      attachment_url: attachUrl || null,
      notes: notes || null,
      difference_reason: diffReason || null,
    }));
    setEditMeta(false);
  }

  const diffColor = batch.difference_level === 'major' ? 'text-neg'
                  : batch.difference_level === 'medium' ? 'text-warn'
                  : 'text-muted';

  return (
    <div className="rounded-lg border border-line bg-surface-2">
      {/* Header */}
      <div className="px-4 py-2.5 border-b border-line">
        <div className="flex items-start justify-between gap-3">
          <div className="min-w-0 flex-1">
            <button onClick={() => setOpen((v) => !v)} className="text-left w-full">
              <div className="flex items-center gap-2">
                <span className="text-[12px] font-semibold text-fg truncate">{batch.title}</span>
                <span className={[
                  'rounded px-1.5 py-0.5 border text-[9px]',
                  batch.status === 'draft'                ? 'bg-raise text-muted border-line' :
                  batch.status === 'ordered'              ? 'bg-info-soft text-info border-info' :
                  batch.status === 'partially_purchased'  ? 'bg-warn-soft text-warn border-warn' :
                  batch.status === 'purchased'            ? 'bg-accent-soft text-accent-ink border-accent' :
                                                            'bg-neg-soft text-neg border-neg',
                ].join(' ')}>{BATCH_STATUS_LABEL[batch.status]}</span>
                {supplierChanged && (
                  <span className="rounded bg-warn-soft text-warn border border-warn px-1.5 py-0.5 text-[9px]">
                    Proveedor distinto al aprobado
                  </span>
                )}
                {batch.gerencia_alert_required && (
                  <span className="rounded bg-neg-soft text-neg border border-neg px-1.5 py-0.5 text-[9px] font-semibold">
                    ⚠ Diferencia grande — avisar a Gerencia
                  </span>
                )}
              </div>
              <div className="mt-1 text-[10px] text-muted flex items-center gap-3 flex-wrap">
                <span>{items.length} ítem{items.length === 1 ? '' : 's'}</span>
                <span className="tabular-nums">aprobado {fmt(batch.planned_total_ars)}</span>
                <span className="tabular-nums">real {fmt(batch.actual_total_ars)}</span>
                {batch.difference_total_ars !== 0 && (
                  <span className={`tabular-nums ${diffColor}`}>
                    {batch.difference_total_ars > 0 ? '+' : '−'}{fmt(Math.abs(batch.difference_total_ars))}
                    {' '}({batch.difference_pct > 0 ? '+' : ''}{batch.difference_pct.toFixed(1).replace('.', ',')}%)
                  </span>
                )}
                {batch.purchase_date && <span>Compra: {batch.purchase_date}</span>}
                {batch.invoice_number && <span>Fact: {batch.invoice_number}</span>}
              </div>
            </button>
          </div>
          <div className="flex items-center gap-1 shrink-0">
            <button onClick={() => setEditMeta((v) => !v)} className="text-[10px] text-muted hover:text-fg">{editMeta ? 'Cancelar' : 'Editar'}</button>
            <button
              onClick={() => {
                void (async () => {
                  const ok = await confirm({
                    title: 'Eliminar bloque',
                    message: `¿Eliminar el bloque "${batch.title}"? Los ítems aprobados quedan en pendientes.`,
                    confirmLabel: 'Eliminar',
                    danger: true,
                  });
                  if (ok) onAction(() => deleteExecutionBatch(batch.id), () => mut.removeBatch(batch.id));
                })();
              }}
              className="text-[10px] text-neg hover:brightness-110"
            >Eliminar</button>
          </div>
        </div>
      </div>

      {/* Editor de metadata */}
      {editMeta && (
        <div className="px-4 py-3 bg-inset border-b border-line">
          <div className="grid grid-cols-2 md:grid-cols-4 gap-2 text-[11px]">
            <div>
              <label className="text-[9px] text-faint block">Proveedor (real)</label>
              <input
                list={`sup-list-${batch.id}`}
                value={supplierName}
                onChange={(e) => setSupplierName(e.target.value)}
                className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]"
              />
              <datalist id={`sup-list-${batch.id}`}>
                {suppliers.map((s) => <option key={s.id} value={s.name} />)}
              </datalist>
            </div>
            <div>
              <label className="text-[9px] text-faint block">Estado</label>
              <select value={batchStatus} onChange={(e) => setBatchStatus(e.target.value as ExecutionBatchRow['status'])} className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]">
                {Object.entries(BATCH_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
              </select>
            </div>
            <div>
              <label className="text-[9px] text-faint block">Fecha compra</label>
              <input type="date" value={purchaseDate} onChange={(e) => setPurchaseDate(e.target.value)} className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-faint block">ETA entrega</label>
              <input type="date" value={etaDate} onChange={(e) => setEtaDate(e.target.value)} className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-faint block">N° factura</label>
              <input value={invoice} onChange={(e) => setInvoice(e.target.value)} className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]" />
            </div>
            <div>
              <label className="text-[9px] text-faint block">N° remito</label>
              <input value={remito} onChange={(e) => setRemito(e.target.value)} className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]" />
            </div>
            <div className="col-span-2">
              <label className="text-[9px] text-faint block">
                Factura/Remito — link o referencia
                <span className="text-[8px] text-warn ml-1">(deuda: upload real con Storage pendiente)</span>
              </label>
              <input value={attachUrl} onChange={(e) => setAttachUrl(e.target.value)} placeholder="https://… o ref interna" className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]" />
            </div>
            <div className="col-span-2 md:col-span-4">
              <label className="text-[9px] text-faint block">Observación</label>
              <input value={notes} onChange={(e) => setNotes(e.target.value)} className="w-full rounded border border-line bg-surface-2 px-1.5 py-1 text-[11px]" />
            </div>
            {(batch.difference_level === 'medium' || batch.difference_level === 'major') && (
              <div className="col-span-2 md:col-span-4">
                <label className={`text-[9px] block font-semibold ${batch.difference_level === 'major' ? 'text-neg' : 'text-warn'}`}>
                  Motivo obligatorio (diferencia {batch.difference_level === 'major' ? 'grande' : 'media'})
                </label>
                <textarea
                  value={diffReason} onChange={(e) => setDiffReason(e.target.value)} rows={2}
                  placeholder="Proveedor cambió precio / promo vencida / urgencia / sin stock / compra en otro proveedor / decisión coordinada con Gerencia"
                  className={[
                    'w-full rounded border px-1.5 py-1 text-[11px]',
                    batch.difference_level === 'major' ? 'border-neg bg-neg-soft' : 'border-warn bg-warn-soft',
                  ].join(' ')}
                />
              </div>
            )}
          </div>
          {metaError && (
            <p className="mt-2 rounded border border-neg bg-neg-soft px-2 py-1 text-[10px] text-neg">{metaError}</p>
          )}
          <div className="mt-2 flex items-center justify-between text-[9px] text-faint">
            <span>
              Umbrales: menor ≤{DIFF_MINOR_PCT}% o ≤${DIFF_MINOR_ARS.toLocaleString('es-AR')} · grande &gt;{DIFF_MAJOR_PCT}% o &gt;${DIFF_MAJOR_ARS.toLocaleString('es-AR')}
            </span>
            <button
              type="button" disabled={isPending}
              onClick={handleSaveMeta}
              className="rounded bg-raise hover:brightness-110 disabled:opacity-50 text-white text-[11px] font-medium px-3 py-1"
            >Guardar bloque</button>
          </div>
        </div>
      )}

      {/* Tabla de ítems */}
      {open && items.length > 0 && (
        <div className="px-2 py-2 overflow-x-auto">
          <table className="w-full text-[10px]">
            <thead>
              <tr className="text-muted border-b border-line">
                <th className="text-left px-2 py-1 font-medium">Ítem</th>
                <th className="text-right px-1 py-1 font-medium">Cant. aprob.</th>
                <th className="text-right px-1 py-1 font-medium">Cant. plan.</th>
                <th className="text-right px-1 py-1 font-medium">Cant. compr.</th>
                <th className="text-right px-1 py-1 font-medium">P.U. aprob.</th>
                <th className="text-right px-1 py-1 font-medium">P.U. real</th>
                <th className="text-right px-1 py-1 font-medium">Subtot. aprob.</th>
                <th className="text-right px-1 py-1 font-medium">Subtot. real</th>
                <th className="text-right px-1 py-1 font-medium">Δ</th>
                <th className="text-left px-1 py-1 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody>
              {items.map((bi) => (
                <BatchItemRow key={bi.id} item={bi} isPending={isPending} onAction={onAction} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      {open && items.length === 0 && (
        <p className="px-4 py-3 text-[10px] text-faint italic">Bloque vacío. (Aún no soportamos agregar ítems manualmente al bloque — deuda V1.9)</p>
      )}
      {confirmModal}
    </div>
  );
}

function BatchItemRow({ item, isPending, onAction }: {
  item: ExecutionBatchItemRow;
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  const [editing, setEditing] = useState(false);
  const [planned, setPlanned] = useState(String(item.planned_quantity ?? 0));
  const [bought, setBought]   = useState(String(item.purchased_quantity ?? 0));
  const [realUp, setRealUp]   = useState(item.real_unit_price_ars != null ? String(item.real_unit_price_ars) : '');
  const [status, setStatus]   = useState(item.status);
  const [notes, setNotes]     = useState(item.notes ?? '');

  const diff = (item.real_subtotal_ars ?? 0) - item.approved_subtotal_ars;
  const diffPct = item.approved_subtotal_ars > 0 ? (diff / item.approved_subtotal_ars) * 100 : 0;
  const diffColor = Math.abs(diffPct) > DIFF_MAJOR_PCT ? 'text-neg'
                  : Math.abs(diffPct) > DIFF_MINOR_PCT ? 'text-warn' : 'text-muted';

  function save() {
    const plannedN = parseFloat(planned) || 0;
    const boughtN = parseFloat(bought) || 0;
    const realN = realUp ? (parseFloat(realUp) || 0) : null;
    onAction(() => updateExecutionBatchItem({
      itemId: item.id,
      plannedQuantity: plannedN,
      purchasedQuantity: boughtN,
      realUnitPriceArs: realN,
      status,
      notes: notes || null,
    }), () => mut.patchBatchItem(item.id, {
      planned_quantity: plannedN,
      purchased_quantity: boughtN,
      real_unit_price_ars: realN,
      real_subtotal_ars: realN != null ? Math.round(realN * boughtN * 100) / 100 : null,
      status,
      notes: notes || null,
    }));
    setEditing(false);
  }

  if (editing) {
    return (
      <tr className="bg-info-soft">
        <td className="px-2 py-1">
          <div className="text-[10px] font-medium text-fg truncate max-w-[260px]">{item.designation_snapshot}</div>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} placeholder="notas" className="mt-1 w-full rounded border border-line px-1 py-0.5 text-[9px]" />
        </td>
        <td className="px-1 py-1 text-right tabular-nums text-muted">{fmtQty(item.approved_quantity)}</td>
        <td className="px-1 py-1"><input value={planned} onChange={(e) => setPlanned(e.target.value)} className="w-16 rounded border border-line px-1 py-0.5 text-[10px] text-right tabular-nums" /></td>
        <td className="px-1 py-1"><input value={bought} onChange={(e) => setBought(e.target.value)} className="w-16 rounded border border-line px-1 py-0.5 text-[10px] text-right tabular-nums" /></td>
        <td className="px-1 py-1 text-right tabular-nums text-muted">{fmt(item.approved_unit_price_ars)}</td>
        <td className="px-1 py-1"><input value={realUp} onChange={(e) => setRealUp(e.target.value)} placeholder={String(item.approved_unit_price_ars)} className="w-20 rounded border border-line px-1 py-0.5 text-[10px] text-right tabular-nums" /></td>
        <td className="px-1 py-1 text-right tabular-nums text-muted">{fmt(item.approved_subtotal_ars)}</td>
        <td className="px-1 py-1 text-right tabular-nums text-fg">
          {realUp && bought ? fmt(parseFloat(realUp) * parseFloat(bought)) : '—'}
        </td>
        <td className="px-1 py-1 text-right text-faint">—</td>
        <td className="px-1 py-1">
          <select value={status} onChange={(e) => setStatus(e.target.value as ExecutionBatchItemRow['status'])} className="rounded border border-line px-1 py-0.5 text-[9px]">
            {Object.entries(ITEM_STATUS_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <div className="mt-1 flex gap-1">
            <button type="button" disabled={isPending} onClick={save} className="rounded bg-raise text-white text-[9px] px-2 py-0.5 disabled:opacity-50">Guardar</button>
            <button type="button" onClick={() => setEditing(false)} className="text-[9px] text-muted">Cancelar</button>
          </div>
        </td>
      </tr>
    );
  }

  return (
    <tr className="border-b border-line hover:bg-row-hover cursor-pointer" onClick={() => setEditing(true)}>
      <td className="px-2 py-1">
        <div className="text-[10px] font-medium text-fg truncate max-w-[260px]">{item.designation_snapshot}</div>
        {item.notes && <div className="text-[9px] text-faint truncate max-w-[260px]">{item.notes}</div>}
      </td>
      <td className="px-1 py-1 text-right tabular-nums text-muted">{fmtQty(item.approved_quantity)} {item.unit_snapshot ?? ''}</td>
      <td className="px-1 py-1 text-right tabular-nums text-fg">{fmtQty(item.planned_quantity)}</td>
      <td className="px-1 py-1 text-right tabular-nums text-fg font-medium">{fmtQty(item.purchased_quantity)}</td>
      <td className="px-1 py-1 text-right tabular-nums text-muted">{fmt(item.approved_unit_price_ars)}</td>
      <td className="px-1 py-1 text-right tabular-nums">{item.real_unit_price_ars != null ? fmt(item.real_unit_price_ars) : <span className="text-faint">—</span>}</td>
      <td className="px-1 py-1 text-right tabular-nums text-muted">{fmt(item.approved_subtotal_ars)}</td>
      <td className="px-1 py-1 text-right tabular-nums">{item.real_subtotal_ars != null ? fmt(item.real_subtotal_ars) : <span className="text-faint">—</span>}</td>
      <td className={`px-1 py-1 text-right tabular-nums ${diffColor}`}>
        {item.real_subtotal_ars != null && diff !== 0 ? `${diff > 0 ? '+' : '−'}${fmt(Math.abs(diff))}` : '—'}
      </td>
      <td className="px-1 py-1">
        <span className={[
          'rounded px-1 py-0.5 border text-[9px]',
          item.status === 'pending'   ? 'bg-raise text-muted border-line' :
          item.status === 'partial'   ? 'bg-warn-soft text-warn border-warn' :
          item.status === 'purchased' ? 'bg-accent-soft text-accent-ink border-accent' :
                                         'bg-neg-soft text-neg border-neg',
        ].join(' ')}>{ITEM_STATUS_LABEL[item.status]}</span>
      </td>
    </tr>
  );
}

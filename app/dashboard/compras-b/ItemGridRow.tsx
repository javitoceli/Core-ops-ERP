'use client';

import { useContext } from 'react';
import { Lock, MessageSquare } from 'lucide-react';
import { netPriceArs } from '@/lib/money';
import type { CaseRow, SupplierLite, CaseLineRow, QuoteOptionRow, SelectionRow, LineMessageRow } from './types';
import { setItemSelection, saveQuoteOption, deleteQuoteOption, postCaseLineMessage, markLineReadComprasB } from './actions';
import {
  fmt, fmtUsd, usdTag, netUsdUnit, effectiveNetArs, effectiveRate, rateSourceLabel,
  isOverCotizado, isUnderCotizado, REASON_LABEL, CaseMutateContext, type RunAction,
} from './caseShared';
import { SlotEditor } from './SlotEditor';
import { ConsultaThread, type ThreadMessage } from '@/components/ui/ConsultaThread';

// ── ItemGridRow — una LÍNEA de la planilla congelada ────────────────────────
// Bloque de referencia compacto (índice de consulta): Cant+Un juntas, P. cot.
// con total apilado, Referencia = prov + marca (+candado si exigida) + obs.
// El ancho de cada columna lo fija el colgroup compartido de PlanillaGrid.

type Line = CaseLineRow & { categoryName: string; subtotal: number };

export function ItemGridRow(props: {
  line: Line;
  options: QuoteOptionRow[];
  selOpt: QuoteOptionRow | null;
  selection: SelectionRow | undefined;
  editing: number | null;
  onEdit: (slot: number) => void;
  onCloseEdit: () => void;
  suppliers: SupplierLite[];
  purchaseCase: CaseRow;
  isPending: boolean;
  lockedCase: boolean;
  onAction: RunAction;
  onSaveOrDelete: <T>(fn: () => Promise<T & { error?: string }>, optimistic?: () => void) => void;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
  /** Hilo por línea Compras B ↔ OT (Tanda 3, mig 062). */
  messages: LineMessageRow[];
  threadOpen: boolean;
  onToggleThread: () => void;
}) {
  const { line, options, selOpt, selection, editing, onEdit, onCloseEdit, suppliers, purchaseCase, isPending, lockedCase, onAction, onSaveOrDelete, globalUsdRate, globalUsdMode, messages, threadOpen, onToggleThread } = props;
  const mut = useContext(CaseMutateContext);

  // No-leído = mensajes de OT posteriores al sello de lectura de Compras B.
  const unreadCount = messages.filter((m) =>
    m.author_role === 'ot'
    && (!line.last_read_compras_b_at || m.created_at > line.last_read_compras_b_at)
  ).length;

  function handleToggleThread() {
    if (!threadOpen && unreadCount > 0) {
      // Leer apaga la señal al instante (optimista); el server sella en
      // background. Sin reload: leer no cambia datos para otros (patrón 056).
      mut.patchLine(line.id, { last_read_compras_b_at: new Date().toISOString() });
      void markLineReadComprasB([line.id]);
    }
    onToggleThread();
  }

  // Menor neto efectivo entre slots — PISTA (★) y gate del motivo de fijación,
  // nunca etiqueta de alarma (el sobrecosto se mide contra el P. cotizado).
  const minNet = options.reduce((m, o) => {
    const eff = effectiveNetArs(o, globalUsdRate);
    return eff > 0 && (m === 0 || eff < m) ? eff : m;
  }, 0);

  const selEff = selOpt ? effectiveNetArs(selOpt, globalUsdRate) : 0;
  const refUnit = line.ref_unit_price_ars;
  // Selección por encima de lo cotizado → fila señalizada (rojo suave). Lo que
  // mejora no se marca: el estado bueno es silencioso.
  const overCotizado = !!selOpt && isOverCotizado(selEff, refUnit ?? 0);

  // Badge 1: prices count (independent of selection)
  const priceBadge = (() => {
    const n = options.length;
    if (n === 0) return { label: '0 prov.', cls: 'bg-raise text-faint border-line' };
    if (n === 1) return { label: '1 prov.', cls: 'bg-warn-soft text-warn border-warn' };
    if (n === 2) return { label: '2 prov.', cls: 'bg-info-soft text-info border-info' };
    return { label: '3 prov.', cls: 'bg-accent-soft text-accent-ink border-accent' };
  })();

  // Badge 2: modo de selección — sobrecosto/ahorro SIEMPRE vs P. cotizado de la
  // línea (la comparación entre slots no lleva alarma).
  const selBadge = (() => {
    if (!selection?.selected_option_id) {
      return options.length > 0
        ? { label: 'Sin sel.', cls: 'bg-warn-soft text-warn border-warn' }
        : null;
    }
    if (selection.fixed_manually && selection.reason)
      return { label: 'Fijado', cls: 'bg-info-violet-soft text-info-violet border-transparent' };
    if (overCotizado)
      return { label: 'Sobrecosto', cls: 'bg-neg-soft text-neg border-neg' };
    if (selOpt && isUnderCotizado(selEff, refUnit ?? 0))
      return { label: 'Ahorro', cls: 'bg-accent-soft text-accent-ink border-accent' };
    return { label: 'OK', cls: 'bg-info-soft text-info border-info' };
  })();

  const isEditing = editing !== null;
  const fmtQty = (q: number) => Number.isInteger(q) ? q.toLocaleString('es-AR') : q.toFixed(2).replace('.', ',');

  return (
    <>
      <tr className={`border-t border-line hover:bg-row-hover ${overCotizado ? 'bg-neg-soft' : ''}`}>
        <td className={`px-2 py-1.5 sticky left-0 bg-surface-2 z-10 border-l-2 ${overCotizado ? 'border-l-neg' : 'border-l-transparent'}`}>
          <div className="flex items-center gap-1.5">
            <div className="font-medium text-fg truncate" title={line.designation}>
              {line.designation}
            </div>
            {line.is_component && (
              <span
                title="Cantidad consolidada: incluye componentes de compuestos (ver vista Por compuesto)"
                className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-raise text-muted border border-transparent cursor-help"
              >
                comp.
              </span>
            )}
            {/* Consulta a OT por línea: gris-apagado sin hilo; con hilo, visible;
                no-leído respira en color novedad + contador (patrón Solicitudes). */}
            <button
              type="button"
              onClick={handleToggleThread}
              title={unreadCount > 0
                ? `Consulta con Oficina Técnica — ${unreadCount} mensaje${unreadCount !== 1 ? 's' : ''} sin leer`
                : messages.length > 0
                  ? 'Consulta con Oficina Técnica — abrir hilo'
                  : 'Consultar a Oficina Técnica sobre este ítem'}
              className={[
                'shrink-0 inline-flex items-center gap-0.5 transition-theme',
                threadOpen
                  ? 'text-info'
                  : unreadCount > 0
                    ? 'text-info motion-safe:animate-pulse'
                    : messages.length > 0
                      ? 'text-muted hover:text-info'
                      : 'text-faint hover:text-info',
              ].join(' ')}
            >
              <MessageSquare className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
              {unreadCount > 0 && (
                <span className="text-[9px] font-semibold tabular-nums">{unreadCount}</span>
              )}
            </button>
          </div>
        </td>
        <td className="px-1.5 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
          {fmtQty(line.qty_total)}
          {line.unit_symbol && <span className="ml-1 text-[10px] text-muted">{line.unit_symbol}</span>}
        </td>
        {/* Zona referencia congelada — índice compacto, no zona de trabajo.
            Orden: unitario (destacado) → USD si aplica → total. Rótulos suaves
            a la izquierda ("uni:"/"tot:"), valores alineados a la derecha. */}
        <td className="px-1.5 py-1.5 text-right tabular-nums border-l border-line">
          {line.ref_unit_price_ars != null ? (
            <>
              <div className="flex items-baseline justify-between gap-1">
                <span className="shrink-0 text-[8px] text-faint">uni:</span>
                <span className="text-fg font-medium">{fmt(line.ref_unit_price_ars)}</span>
              </div>
              {line.ref_currency === 'USD' && line.ref_unit_price_usd != null && (
                <div className="text-[8px] text-faint">({usdTag(line.ref_unit_price_usd)})</div>
              )}
              <div className="flex items-baseline justify-between gap-1">
                <span className="shrink-0 text-[8px] text-faint">tot:</span>
                <span className="text-[9px] text-faint italic">{fmt(line.subtotal)}</span>
              </div>
            </>
          ) : (
            <span className="text-faint">—</span>
          )}
        </td>
        {/* Referencia: PROVEEDOR arriba, MARCA abajo — el tooltip identifica
            cuál es cuál en el apilado. */}
        <td className="px-1.5 py-1.5">
          <div
            className="text-[10px] text-faint truncate cursor-help"
            title={line.ref_supplier_name ? `Proveedor: ${line.ref_supplier_name}` : 'Proveedor: —'}
          >
            {line.ref_supplier_name ?? '—'}
          </div>
          <div className="flex items-center gap-1 min-w-0">
            {line.brand ? (
              line.brand_locked ? (
                <span
                  className="inline-flex min-w-0 cursor-help items-center gap-0.5 text-[10px] text-info-violet"
                  title={`Marca: ${line.brand} — exigida por cotización; cargar un reemplazo es una acción consciente`}
                >
                  <Lock className="h-3 w-3 shrink-0" strokeWidth={2} aria-hidden />
                  <span className="truncate">{line.brand}</span>
                </span>
              ) : (
                <span className="min-w-0 truncate cursor-help text-[10px] text-faint" title={`Marca: ${line.brand}`}>{line.brand}</span>
              )
            ) : null}
            {line.notes && (
              <span
                title={line.notes}
                className="shrink-0 text-[8px] rounded px-1 py-0.5 bg-warn-soft text-warn border border-warn cursor-help"
              >
                Obs.
              </span>
            )}
          </div>
        </td>
        {[1, 2, 3].map((slot) => {
          const opt = options.find((o) => o.slot === slot);
          const eff = opt ? effectiveNetArs(opt, globalUsdRate) : 0;
          const isMin = opt && minNet > 0 && eff === minNet;
          const isSel = opt && selOpt?.id === opt.id;
          const isEditingThis = editing === slot;
          const effRate = opt ? effectiveRate(opt, globalUsdRate) : null;
          return (
            <td
              key={slot}
              className={[
                'px-2 py-1.5 border-l border-line cursor-pointer hover:bg-row-hover',
                isSel ? 'bg-accent-soft' : '',
                isEditingThis ? 'ring-2 ring-info ring-inset bg-info-soft' : '',
              ].join(' ')}
              onClick={() => !lockedCase && onEdit(slot)}
            >
              {opt ? (
                <div className="space-y-0.5">
                  <div className="font-medium text-fg truncate">{opt.supplier_name_snapshot ?? '—'}</div>
                  {(opt.alt_brand || opt.brand) && (
                    <div className="text-[9px] text-muted truncate">
                      {opt.alt_brand
                        ? <span className="text-warn" title={line.brand_locked ? `Reemplaza la marca exigida (${line.brand})` : 'Marca de reemplazo'}>Marca: {opt.alt_brand}</span>
                        : opt.brand}
                    </div>
                  )}
                  <div className="text-[10px] tabular-nums text-fg font-medium">
                    {fmt(eff)}
                    {isMin && <span className="ml-1 text-accent-ink">★</span>}
                  </div>
                  {opt.currency === 'USD' && (
                    <div
                      className="text-[9px] tabular-nums text-faint"
                      title={`Bruto: ${fmtUsd(opt.unit_price)} USD · Desc: ${opt.discount_pct ?? 0}% · Neto: ${fmtUsd(netUsdUnit(opt))} USD`}
                    >
                      ({usdTag(netUsdUnit(opt))}{effRate != null ? ` @ ${effRate} ${rateSourceLabel(opt, globalUsdMode)}` : ''})
                    </div>
                  )}
                  {opt.lead_time_days != null && (
                    <div className="text-[9px] text-faint">{opt.lead_time_days}d</div>
                  )}
                </div>
              ) : (
                <span className="text-[10px] text-faint italic">+ cargar</span>
              )}
            </td>
          );
        })}
        <td className="px-2 py-1.5 border-l border-line bg-accent-soft">
          {selOpt ? (
            <div className="space-y-0.5">
              <div className="font-medium text-fg truncate">{selOpt.supplier_name_snapshot ?? '—'}</div>
              <div className="text-[10px] tabular-nums text-fg">
                {fmt(selEff * line.qty_total)}
              </div>
              {selOpt.currency === 'USD' && (
                <div className="text-[9px] tabular-nums text-faint">
                  ({usdTag(netUsdUnit(selOpt) * line.qty_total)} · {rateSourceLabel(selOpt, globalUsdMode)})
                </div>
              )}
              {selection?.fixed_manually && selection.reason && (
                <div className="text-[9px] text-info-violet">Fijado: {REASON_LABEL[selection.reason]}</div>
              )}
            </div>
          ) : (
            <span className="text-[10px] text-faint italic">—</span>
          )}
        </td>
        <td className="px-2 py-1.5">
          <div className="flex flex-col gap-0.5">
            <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${priceBadge.cls}`}>{priceBadge.label}</span>
            {selBadge && <span className={`text-[9px] rounded px-1.5 py-0.5 border w-fit ${selBadge.cls}`}>{selBadge.label}</span>}
          </div>
          {selection?.selected_option_id && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => onAction(() => setItemSelection({
                caseId: purchaseCase.id, lineId: line.id,
                optionId: null, fixedManually: false, reason: null, reasonText: null,
              }), () => {
                mut.upsertSelections([{
                  id: selection?.id ?? `tmp-${line.id}`,
                  case_id: purchaseCase.id, line_id: line.id, budget_item_id: null,
                  selected_option_id: null, fixed_manually: false, reason: null, reason_text: null,
                }]);
              })}
              className="block mt-1 text-[9px] text-faint hover:text-neg underline"
              title="Limpiar selección y fijación"
            >
              Limpiar
            </button>
          )}
        </td>
      </tr>
      {isEditing && editing != null && (
        <tr>
          <td colSpan={9} className="bg-inset px-4 py-3 border-t border-line">
            <SlotEditor
              key={`${line.id}-slot-${editing}`}
              slot={editing}
              option={options.find((o) => o.slot === editing)}
              line={line}
              suppliers={suppliers}
              caseId={purchaseCase.id}
              isSelected={!!selOpt && selOpt.slot === editing}
              isPending={isPending}
              lockedCase={lockedCase}
              minNet={minNet}
              onSelect={(reason, reasonText, fixed) => {
                const opt = options.find((o) => o.slot === editing);
                onAction(() => setItemSelection({
                  caseId: purchaseCase.id,
                  lineId: line.id,
                  optionId: opt?.id ?? null,
                  fixedManually: fixed,
                  reason: reason ?? null,
                  reasonText: reasonText ?? null,
                }), () => {
                  mut.upsertSelections([{
                    id: selection?.id ?? `tmp-${line.id}`,
                    case_id: purchaseCase.id, line_id: line.id, budget_item_id: null,
                    selected_option_id: opt?.id ?? null, fixed_manually: fixed,
                    reason: reason ?? null, reason_text: reasonText ?? null,
                  }]);
                });
              }}
              onSave={(payload) => {
                // §3.1 — reflejo INMEDIATO del precio guardado (espejo exacto de
                // lo que el server va a escribir; lib/money para el neto, §7).
                const existing = options.find((o) => o.slot === editing);
                const usdRate = payload.currency === 'USD' ? (payload.usdRate ?? null) : null;
                onSaveOrDelete(() => saveQuoteOption({
                  caseId: purchaseCase.id,
                  lineId: line.id,
                  slot: editing,
                  ...payload,
                }), () => mut.upsertOptions([{
                  id: existing?.id ?? `tmp-${line.id}-${editing}`,
                  case_id: purchaseCase.id, line_id: line.id, budget_item_id: null,
                  slot: editing,
                  supplier_id: payload.supplierId ?? null,
                  supplier_name_snapshot: payload.supplierName?.trim() || null,
                  brand: payload.brand?.trim() || null,
                  alt_brand: payload.altBrand?.trim() || null,
                  currency: payload.currency,
                  unit_price: payload.unitPrice,
                  discount_pct: payload.discountPct,
                  net_price_ars: netPriceArs({
                    unitPrice: payload.unitPrice, discountPct: payload.discountPct,
                    currency: payload.currency, usdRate,
                  }),
                  usd_rate: usdRate,
                  usd_rate_source: payload.currency === 'USD' ? (payload.usdRateSource ?? 'manual') : null,
                  lead_time_days: payload.leadTimeDays ?? null,
                  availability: payload.availability?.trim() || null,
                  notes: payload.notes?.trim() || null,
                  price_date: existing?.price_date ?? new Date().toISOString().slice(0, 10),
                }]));
              }}
              onDelete={(id) => onSaveOrDelete(
                () => deleteQuoteOption(id),
                () => mut.removeOptions((o) => o.id === id),
              )}
              currentSelection={selection}
              onClose={onCloseEdit}
              globalUsdRate={globalUsdRate}
              globalUsdMode={globalUsdMode}
            />
          </td>
        </tr>
      )}
      {threadOpen && (
        <tr>
          <td colSpan={9} className="bg-inset px-4 py-3 border-t border-line">
            <div className="max-w-2xl">
              <p className="text-[10px] font-semibold text-info mb-0.5">
                Consulta a Oficina Técnica — {line.designation}
              </p>
              <ConsultaThread
                messages={messages.map((m): ThreadMessage => ({
                  id: m.id,
                  // Display compartido del hilo: compras_b se pinta como 'compras'.
                  authorRole: m.author_role === 'compras_b' ? 'compras' : 'ot',
                  body: m.body,
                  createdAt: m.created_at,
                }))}
                canPost
                onSend={(body) => {
                  const tmp: LineMessageRow = {
                    id: `tmp-msg-${Math.random().toString(36).slice(2)}`,
                    case_id: purchaseCase.id,
                    line_id: line.id,
                    author_role: 'compras_b',
                    body,
                    created_at: new Date().toISOString(),
                  };
                  onAction(
                    () => postCaseLineMessage(purchaseCase.id, line.id, body),
                    () => mut.addLineMessage(tmp),
                  );
                }}
                error={null}
                placeholder="Preguntale a Oficina Técnica sobre este ítem…"
              />
            </div>
          </td>
        </tr>
      )}
    </>
  );
}

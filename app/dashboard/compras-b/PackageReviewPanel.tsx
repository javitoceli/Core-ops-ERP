'use client';

import { useEffect, useMemo, useState, useContext } from 'react';
import { Send } from 'lucide-react';
import type { CaseRow } from './types';
import { requestOrderApproval } from './actions';
import { fmt, pctStr, resultAmount, resultCls, CaseMutateContext, type RunAction } from './caseShared';
import { fmtQty } from './ordersShared';
import {
  indexCodeMeta, coefficientComputed, coefficientStatusLabel, indexUpdateLegend,
  fmtCoefAr, type IndexCoefficient,
} from '@/lib/priceIndex';
import { Button } from '@/components/ui/Button';

// ── EL PAQUETE — revisión y ARMADO DEL ENVÍO a Gerencia (T6.C) ──────────────
// Reestructura B.4/B.5: vive al cierre del paso «3. Estrategia» (comparación y
// armado del envío). Mecánica T6 sin cambios: resumen legible de qué se pide,
// a quién, cuánto sale de caja y si le gana o no a la referencia. NO es una
// segunda planilla: sin edición de cantidades (se corrigen en Solicitud) ni de
// cotizaciones. Al ENVIAR, los tramos salen de Carga de precios y Estrategia
// (quedan en Órdenes, en revisión); si Gerencia devuelve, vuelven al paquete.
// Mig 080 — pueden convivir VARIAS órdenes en espera: el envío nunca se
// bloquea por una revisión pendiente; lo que protege del doble envío es que
// el tramo enviado ya no está en la mesa. Si el server rechaza el envío, el
// motivo se muestra ACÁ (no sólo en el banner de cabecera, fuera de vista al
// pie de Estrategia) y los tramos vuelven a la tabla.

/** Fila del PAQUETE a enviar (un tramo listo). La arma CasePanel con los
 *  mismos derivados de la planilla (§7: una sola vara). */
export type PackageRow = {
  segmentId: string;
  designation: string;
  unitSymbol: string | null;
  qtyStock: number;
  qtyBuy: number;
  /** Proveedor elegido (null = tramo enteramente de stock sin cotizar). */
  supplierName: string | null;
  /** Neto efectivo del elegido (null = sin proveedor). */
  unitPrice: number | null;
  /** Valor unitario que gobierna el stock (proveedor o referencia). */
  stockUnitValue: number | null;
  /** true = el stock se valoriza a la referencia indexada (sin proveedor). */
  stockByReference: boolean;
  refUnitIndexed: number | null;
  inheritedPending: boolean;
};

export function PackageReviewPanel({ purchaseCase, rows: allRows, liveCoefInfo, globalUsdRate, lastReturnedComment, isPending, onAction }: {
  purchaseCase: CaseRow;
  rows: PackageRow[];
  liveCoefInfo: IndexCoefficient;
  globalUsdRate: number | null;
  lastReturnedComment: string | null;
  isPending: boolean;
  onAction: RunAction;
}) {
  const mut = useContext(CaseMutateContext);
  // C.2 — "sacar del paquete" es local: el tramo sigue en cotización con todo
  // su trabajo; sólo queda fuera de ESTE envío. Reincorporable en la misma vista.
  const [excluded, setExcluded] = useState<Set<string>>(new Set());
  // Tramos enviados desde esta vista: salen de la tabla en el acto. La salida
  // real es derivada (el tramo queda lockeado en su orden); este set sólo
  // cubre el instante hasta que el reflejo optimista/resync los saca de `rows`
  // y se poda solo en cuanto ya no están (si el envío falla, reaparecen).
  const [sentIds, setSentIds] = useState<Set<string>>(new Set());
  const [sendError, setSendError] = useState<string | null>(null);
  useEffect(() => {
    setSentIds((prev) => {
      if (prev.size === 0) return prev;
      const present = new Set(allRows.map((r) => r.segmentId));
      const next = new Set(Array.from(prev).filter((id) => present.has(id)));
      return next.size === prev.size ? prev : next;
    });
  }, [allRows]);
  const rows = useMemo(() => allRows.filter((r) => !sentIds.has(r.segmentId)), [allRows, sentIds]);
  const included = useMemo(() => rows.filter((r) => !excluded.has(r.segmentId)), [rows, excluded]);

  const agg = useMemo(() => {
    let caja = 0; let stockVal = 0; let valor = 0; let ref = 0;
    let inheritedCount = 0; let stockByProv = 0; let stockByRef = 0;
    for (const r of included) {
      const qtyTotal = r.qtyStock + r.qtyBuy;
      if (r.unitPrice != null) caja += r.qtyBuy * r.unitPrice;
      if (r.qtyStock > 1e-9 && r.stockUnitValue != null) {
        stockVal += r.qtyStock * r.stockUnitValue;
        if (r.stockByReference) stockByRef++; else stockByProv++;
      }
      // Valor del tramo (T5): total × unitario que lo gobierna. Un tramo de
      // stock sin proveedor vale exactamente su referencia (aporte neutro al Δ).
      valor += qtyTotal * (r.unitPrice ?? r.stockUnitValue ?? r.refUnitIndexed ?? 0);
      ref += qtyTotal * (r.refUnitIndexed ?? 0);
      if (r.inheritedPending) inheritedCount++;
    }
    const diff = valor - ref;
    return {
      caja, stockVal, diff,
      diffPct: ref > 0 ? (diff / ref) * 100 : 0,
      inheritedCount, stockByProv, stockByRef,
      hasStock: stockVal > 0 || stockByRef > 0 || stockByProv > 0,
    };
  }, [included]);

  function toggle(segmentId: string) {
    setExcluded((prev) => {
      const next = new Set(prev);
      if (next.has(segmentId)) next.delete(segmentId);
      else next.add(segmentId);
      return next;
    });
  }

  function handleSend() {
    const ids = included.map((r) => r.segmentId);
    if (ids.length === 0) return;
    const tmpId = `tmp-approval-${Math.random().toString(36).slice(2)}`;
    onAction(async () => {
      const r = await requestOrderApproval(purchaseCase.id, ids, globalUsdRate);
      if (r && 'error' in r && r.error) setSendError(r.error);
      return r;
    }, () => {
      setSendError(null);
      setSentIds((prev) => new Set([...prev, ...ids]));
      mut.addApproval({
        id: tmpId, case_id: purchaseCase.id, order_number: null, status: 'review',
        requested_at: new Date().toISOString(), approved_at: null,
        usd_rate_at_approval: null, return_comment: null, annul_reason: null,
        authorization_channel: null, authorization_note: null,
        created_at: new Date().toISOString(),
      }, ids);
    });
    setExcluded(new Set());
  }

  const sendBlocked = agg.inheritedCount > 0
    ? `Hay precios heredados sin validar en ${agg.inheritedCount} tramo${agg.inheritedCount !== 1 ? 's' : ''} — confirmalos, reescribilos o eliminá esas líneas`
    : included.length === 0
      ? 'No hay ítems incluidos'
      : null;

  // Punto 5 — el usuario lee MESES, no coeficientes (el número va en tooltip).
  const meta = indexCodeMeta(liveCoefInfo.code);
  const coefLegend = coefficientComputed(liveCoefInfo)
    ? `${meta.label} · ${indexUpdateLegend(liveCoefInfo.baseMonth, liveCoefInfo.appliedPoint?.periodMonth ?? liveCoefInfo.appliedMonth)}`
    : `${meta.label} · ${coefficientStatusLabel(liveCoefInfo)}`;
  const coefTip = coefficientComputed(liveCoefInfo) ? fmtCoefAr(liveCoefInfo.coefficient) : undefined;

  return (
    // F.6 — este bloque es la CONCLUSIÓN del paso (lo que se envía), no otra
    // mesa de trabajo: barra CTA del sistema (bg-cta-bg, título blanco, ícono
    // acento — DS §7) para diferenciarlo de «Comparación y elección».
    <div className="rounded-lg border border-cta-border bg-surface-2 overflow-hidden">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-cta-border bg-cta-bg px-4 py-2.5">
        <span className="grid h-5 w-5 shrink-0 place-items-center rounded bg-accent" aria-hidden>
          <Send className="h-3 w-3 text-bg" strokeWidth={2.5} />
        </span>
        {/* F.5 — el paquete ES la solicitud de orden que va a Gerencia */}
        <span className="text-ui-base font-semibold text-white">Solicitud de orden a Gerencia</span>
        <span className="text-[10px] tabular-nums text-white/70">
          {included.length} tramo{included.length !== 1 ? 's' : ''}
          {excluded.size > 0 && ` · ${excluded.size} fuera`}
        </span>
        <span
          className="text-[10px] text-white/60"
          title={`Referencia contra la que se comparan los ítems incluidos (vigente de la solicitud)${coefTip ? ` · coeficiente ${coefTip}` : ''}`}
        >
          Comparado contra referencia actualizada — {coefLegend}
        </span>
        <div className="ml-auto">
          <Button
            variant="primary"
            size="sm"
            disabled={isPending || !!sendBlocked}
            onClick={handleSend}
            title={sendBlocked ?? `Envía estos ${included.length} tramos a aprobación de Gerencia`}
          >
            Enviar a aprobación
          </Button>
        </div>
      </div>

      {sendError && (
        <div className="border-b border-line bg-neg-soft px-4 py-1.5 text-[10px] text-neg">
          <strong>No se pudo enviar:</strong> {sendError}
          <span className="ml-1.5">— los tramos siguen en la mesa de trabajo.</span>
        </div>
      )}

      {lastReturnedComment && (
        <div className="border-b border-line bg-warn-soft px-4 py-1.5 text-[10px] text-warn">
          <strong>Orden devuelta por Gerencia:</strong> {lastReturnedComment}
          <span className="ml-1.5">— los tramos volvieron a la mesa de trabajo: corregí y volvé a enviar.</span>
        </div>
      )}

      {rows.length === 0 ? (
        <p className="px-4 py-5 text-[11px] text-faint italic">
          Sin tramos listos para enviar — elegí proveedor en «2. Carga de precios» (o asigná un tramo de stock en «1. Solicitud»).
        </p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <table className="w-full text-[11px] border-collapse min-w-[860px]">
              <thead className="bg-inset text-[9px] uppercase tracking-wider text-faint">
                <tr>
                  <th className="text-left px-4 py-1.5 font-semibold">Ítem</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Cantidad</th>
                  <th className="text-left px-2 py-1.5 font-semibold">Proveedor</th>
                  <th className="text-right px-2 py-1.5 font-semibold">P. unitario</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Caja</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Valor ref.</th>
                  <th className="text-right px-2 py-1.5 font-semibold">Δ</th>
                  <th className="px-2 py-1.5" />
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => {
                  const out = excluded.has(r.segmentId);
                  const qtyTotal = r.qtyStock + r.qtyBuy;
                  const unitVal = r.unitPrice ?? r.stockUnitValue ?? r.refUnitIndexed;
                  const cajaRow = r.unitPrice != null ? r.qtyBuy * r.unitPrice : 0;
                  const refRow = qtyTotal * (r.refUnitIndexed ?? 0);
                  const valorRow = qtyTotal * (unitVal ?? 0);
                  const diffRow = valorRow - refRow;
                  const neutral = refRow <= 0 || Math.abs(diffRow) < refRow * 0.001;
                  return (
                    <tr key={r.segmentId} className={`border-t border-line ${out ? 'opacity-55' : 'hover:bg-row-hover'}`}>
                      <td className="px-4 py-1.5">
                        <div className="max-w-[280px] truncate text-fg" title={r.designation}>{r.designation}</div>
                        {r.inheritedPending && (
                          <div className="text-[9px] text-warn">precios heredados sin validar</div>
                        )}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-fg whitespace-nowrap">
                        {fmtQty(qtyTotal)}{r.unitSymbol ? ` ${r.unitSymbol}` : ''}
                        {r.qtyStock > 1e-9 && (
                          <div className="text-[9px] text-muted">
                            {r.qtyBuy > 1e-9 ? `${fmtQty(r.qtyStock)} stock · ${fmtQty(r.qtyBuy)} compra` : 'todo stock'}
                          </div>
                        )}
                      </td>
                      <td className="px-2 py-1.5">
                        {r.supplierName
                          ? <span className="text-fg">{r.supplierName}</span>
                          : <span className="text-faint italic" title="Tramo enteramente de stock sin cotizar: se valoriza a la referencia vigente indexada">a referencia indexada</span>}
                      </td>
                      <td className={`px-2 py-1.5 text-right tabular-nums ${r.supplierName ? 'text-fg' : 'text-faint italic'}`}>
                        {unitVal != null ? fmt(unitVal) : '—'}
                      </td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-fg">{fmt(cajaRow)}</td>
                      <td className="px-2 py-1.5 text-right tabular-nums text-muted italic">{fmt(refRow)}</td>
                      {/* G.5 — signo de RESULTADO: ahorro +, sobrecosto −. */}
                      <td className={`px-2 py-1.5 text-right tabular-nums ${neutral ? 'text-faint' : resultCls(diffRow)}`}>
                        {neutral ? '—' : resultAmount(diffRow, fmt)}
                      </td>
                      <td className="px-2 py-1.5 text-right">
                        <button
                          type="button"
                          onClick={() => toggle(r.segmentId)}
                          className={`text-[10px] underline underline-offset-2 ${out ? 'text-accent-ink hover:brightness-110' : 'text-faint hover:text-neg'}`}
                          title={out
                            ? 'Volver a incluir el tramo en este envío'
                            : 'Sacar el tramo de este envío — sigue en cotización con todo su trabajo'}
                        >
                          {out ? 'Reincorporar' : 'Quitar'}
                        </button>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Totales: caja y stock APARTE, nunca sumados (T5) + resultado agregado */}
          <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1 border-t border-line bg-inset px-4 py-2">
            <span className="text-[12px] text-fg">
              Monto a caja de los ítems incluidos: <strong className="tabular-nums">{fmt(agg.caja)}</strong>
            </span>
            {agg.hasStock && (
              <span
                className="text-[11px] text-muted"
                title="El stock declarado no sale de caja: su valor se muestra aparte y no se suma al monto a autorizar"
              >
                Valor de stock (no sale de caja): <span className="tabular-nums">{fmt(agg.stockVal)}</span>
                <span className="ml-1 text-faint">
                  {agg.stockByRef > 0 && agg.stockByProv > 0
                    ? '(proveedor y referencia)'
                    : agg.stockByRef > 0 ? '(a referencia indexada)' : '(a precio de proveedor)'}
                </span>
              </span>
            )}
            <span className={`text-[11px] tabular-nums ${Math.abs(agg.diff) < 1 ? 'text-faint' : resultCls(agg.diff)}`}>
              {Math.abs(agg.diff) < 1
                ? 'igual a la referencia'
                : `${agg.diff < 0 ? 'mejora' : 'sobrecosto'} de ${resultAmount(agg.diff, fmt)} (${pctStr(Math.abs(agg.diffPct))}) vs referencia`}
            </span>
          </div>
        </>
      )}
    </div>
  );
}

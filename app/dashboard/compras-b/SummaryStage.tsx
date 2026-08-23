'use client';

import { useMemo } from 'react';
import { Printer } from 'lucide-react';
import type {
  CaseLineRow, SegmentRow, ApprovalRow, ApprovalLineRow, ApprovedItemRow,
  OrderRow, OrderItemRow,
} from './types';
import { fmt } from './caseShared';
import { fmtDateAr, fmtQty, fmtApprovalNumber, REPRICE_REASON_LABEL } from './ordersShared';
import {
  deriveCaseResumen, type ResumenTramo, type ResumenItem, type ResumenTotals,
} from './resumen';
import { fmtCoefAr, indexCodeMeta, indexUpdateLegend } from '@/lib/priceIndex';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';

// ── PESTAÑA 5: RESUMEN DE COMPRA — LA RADIOGRAFÍA (T8) ──────────────────────
// Informe completo de lo que pasó en la solicitud: un renglón por TRAMO
// RESUELTO, agrupado bajo su ítem en orden cronológico ("este cable se compró
// tres veces"), con la referencia sellada contra la que se comparó, el
// desempeño del tramo, el desvío de pago (línea propia, T7) y caja / valor de
// stock separados. Totales al pie. Pensado para leerse de arriba abajo y para
// IMPRIMIRSE en A4 (jerarquía tipográfica que sobrevive al blanco y negro: el
// signo porta el significado, el color sólo acompaña). Sin tarjetas ni
// gráficos: es un registro cronológico y verificable, no un tablero.
// Derivación 100 % pura en `resumen.ts` — el mismo dato tipado disponible
// para Gerencia. Montos netos (el único cartel "+ IVA" vive en la cabecera).

/** Signo explícito: en papel B/N el color se pierde — el signo es el portador.
 *  Única definición (fmt === printMoney): sirve a pantalla e impresión. */
const signed = (v: number) => `${v > 0 ? '+' : v < 0 ? '−' : ''}${fmt(Math.abs(v))}`;
const signedCls = (v: number) => (v > 0 ? 'text-neg' : v < 0 ? 'text-accent-ink' : 'text-faint');

type PrintHeader = { projectName: string; projectClient: string | null; revisionLabel: string };

export function SummaryStage(props: {
  lines: CaseLineRow[];
  segments: SegmentRow[];
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];   // ítems congelados de órdenes vigentes
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  liveCoef: number;
  printHeader: PrintHeader;
}) {
  const {
    lines, segments, approvals, approvalLines, approved, orders, orderItems,
    liveCoef, printHeader,
  } = props;

  const resumen = useMemo(
    () => deriveCaseResumen({
      lines, segments, approvals, approvalLines, approved, orders, orderItems,
      liveCoefficient: liveCoef,
    }),
    [lines, segments, approvals, approvalLines, approved, orders, orderItems, liveCoef],
  );

  if (resumen.groups.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-ui-body font-medium text-fg">Resumen de compra</p>
        <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
          Acá queda la radiografía de la solicitud: un renglón por cada tramo
          resuelto, con su proveedor, la referencia indexada contra la que se
          comparó, el desempeño de compra y el desvío de pago. Se puebla al
          aprobarse las primeras órdenes.
        </p>
      </div>
    );
  }

  function handlePrint() {
    const title = `Resumen de compra — ${printHeader.projectName} · ${printHeader.revisionLabel}`;
    const t = resumen.totals;
    const body = `
<h1>${escapeHtml(title)}</h1>
<p class="meta">${printHeader.projectClient ? escapeHtml(printHeader.projectClient) + ' · ' : ''}Emitido: ${printDate(new Date().toISOString())} · Montos netos</p>
<table>
<thead><tr>
<th>Ítem / tramo</th><th>Fecha</th><th class="num">Cant.</th><th>Proveedor</th>
<th class="num">Aprob. unit.</th><th>Referencia indexada</th>
<th class="num">Mejora/Sobrec.</th><th class="num">Desvío pago</th>
<th class="num">Caja</th><th class="num">Stock (valor)</th>
</tr></thead>
<tbody>
${resumen.groups.map((g) => `
<tr class="total"><td colspan="8">${escapeHtml(g.category)}</td><td class="num">${printMoney(g.caja)}</td><td></td></tr>
${g.items.map((it) => `
<tr>
<td><strong>${escapeHtml(it.designation)}</strong>${it.brand ? ` <span class="muted">${escapeHtml(it.brand)}</span>` : ''}</td>
<td></td>
<td class="num">${printQty(it.qtyResolved)}${it.qtyTotal > it.qtyResolved + 1e-9 ? ` de ${printQty(it.qtyTotal)}` : ''}${it.unitSymbol ? ` ${escapeHtml(it.unitSymbol)}` : ''}</td>
<td></td><td></td><td></td>
<td class="num">${it.performance !== 0 ? signed(it.performance) : '—'}</td>
<td class="num">${it.deviation !== 0 ? signed(it.deviation) : '—'}</td>
<td class="num">${printMoney(it.caja)}</td>
<td class="num">${it.stockValue > 0 ? printMoney(it.stockValue) : '—'}</td>
</tr>
${it.tramos.map((tr) => `
<tr>
<td class="muted">· ${escapeHtml(fmtApprovalNumber(tr.orderNumber))}</td>
<td>${tr.resolvedOn ? printDate(tr.resolvedOn) : '—'}${tr.paidOn ? ` · pagado ${printDate(tr.paidOn)}` : ' · sin pagar'}</td>
<td class="num">${printQty(tr.qtyStock + tr.qtyBuy)}${tr.qtyStock > 1e-9 ? ` (${printQty(tr.qtyBuy)} compra · ${printQty(tr.qtyStock)} stock)` : ''}</td>
<td>${tr.supplierName ? escapeHtml(tr.supplierName) : '<span class="muted">a referencia indexada</span>'}${tr.realSupplierName ? ` <span class="muted">(real: ${escapeHtml(tr.realSupplierName)})</span>` : ''}</td>
<td class="num">${tr.approvedUnit != null ? printMoney(tr.approvedUnit) : '—'}</td>
<td>${refCellText(tr)}</td>
<td class="num">${tr.performance != null && tr.performance !== 0 ? signed(tr.performance) : '—'}</td>
<td class="num">${tr.deviation != null ? signed(tr.deviation) : '—'}${devDetailText(tr)}</td>
<td class="num">${printMoney(tr.caja)}</td>
<td class="num">${tr.stockValue != null ? printMoney(tr.stockValue) : '—'}</td>
</tr>`).join('')}`).join('')}`).join('')}
</tbody>
</table>
<table style="margin-top:12px">
<tbody>
<tr><td>Total cotizado original${t.cotizadoOriginal > 0 ? ' (referencia congelada)' : ''}</td><td class="num">${printMoney(t.cotizadoOriginal)}</td></tr>
<tr><td>Total cotizado vigente (indexado)</td><td class="num">${printMoney(t.cotizadoVigente)}</td></tr>
<tr><td>Total a caja gastado (${t.pedidosPagados} pedido${t.pedidosPagados !== 1 ? 's' : ''} pagado${t.pedidosPagados !== 1 ? 's' : ''})</td><td class="num">${printMoney(t.cajaGastada)}</td></tr>
<tr><td>Desempeño de compra acumulado (aprobado vs referencia sellada)</td><td class="num">${signed(t.desempeno)}</td></tr>
<tr><td>Desvío de pago acumulado (separado del desempeño)</td><td class="num">${signed(t.desvio)}</td></tr>
<tr><td>Devueltos/cancelados con devolución del dinero</td><td class="num">${t.devueltos.conDevolucion.count} · ${printMoney(t.devueltos.conDevolucion.amount)}</td></tr>
<tr><td>Devueltos/cancelados sin devolución (la plata se gastó)</td><td class="num">${t.devueltos.sinDevolucion.count} · ${printMoney(t.devueltos.sinDevolucion.amount)}</td></tr>
</tbody>
</table>`;
    openPrintWindow(title, body);
  }

  return (
    <div className="space-y-4">
      <div className="flex items-baseline justify-between gap-3">
        <p className="text-[10px] text-faint">
          Un renglón por tramo resuelto, en orden cronológico bajo su ítem. Solo
          lectura — las correcciones se hacen en el pedido (paso 5, Seguimiento) y este
          registro se re-deriva solo. Montos netos.
        </p>
        <button
          type="button"
          onClick={handlePrint}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-line bg-surface-2 px-2.5 py-1 text-[11px] font-medium text-fg transition-theme hover:bg-row-hover"
          title="Imprimir / guardar como PDF el resumen completo (A4)"
        >
          <Printer className="h-3.5 w-3.5 text-muted" strokeWidth={2} aria-hidden />
          Imprimir resumen
        </button>
      </div>

      <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse min-w-[1240px]">
            <thead className="bg-inset text-[9px] uppercase tracking-wider text-muted">
              <tr>
                <th className="text-left px-3 py-1.5 font-semibold">Ítem / tramo</th>
                <th className="text-left px-2 py-1.5 font-semibold">Fecha</th>
                <th className="text-right px-2 py-1.5 font-semibold">Cant.</th>
                <th className="text-left px-2 py-1.5 font-semibold">Proveedor</th>
                <th className="text-right px-2 py-1.5 font-semibold">Aprob. unit.</th>
                <th className="text-left px-2 py-1.5 font-semibold">Referencia indexada</th>
                <th className="text-right px-2 py-1.5 font-semibold">Mejora/Sobrec.</th>
                <th className="text-right px-2 py-1.5 font-semibold">Desvío pago</th>
                <th className="text-right px-2 py-1.5 font-semibold">Caja</th>
                <th className="text-right px-2 py-1.5 font-semibold">Stock (valor)</th>
              </tr>
            </thead>
            {resumen.groups.map((g) => (
              <tbody key={g.category}>
                <tr className="bg-inset border-t border-line">
                  <td colSpan={8} className="px-3 py-1.5 text-[11px] font-semibold text-fg">{g.category}</td>
                  <td className="px-2 py-1.5 text-right text-[10px] font-medium tabular-nums text-muted">{fmt(g.caja)}</td>
                  <td />
                </tr>
                {g.items.map((it, idx) => (
                  <ItemBlock key={it.lineId} it={it} index={idx} />
                ))}
              </tbody>
            ))}
          </table>
        </div>
      </div>

      <TotalsFooter t={resumen.totals} />
    </div>
  );
}

// Celda de referencia: "original → actualizada" + leyenda EN TEXTO (punto 5:
// el usuario lee meses; el coeficiente numérico acompaña como dato menor).
function refMainText(tr: ResumenTramo, money: (v: number) => string): string {
  if (tr.refUnitOriginal == null) return '—';
  return tr.coefficient != null
    ? `${money(tr.refUnitOriginal)} → ${money(tr.refUnitIndexed ?? tr.refUnitOriginal)}`
    : money(tr.refUnitOriginal);
}
function refDetailText(tr: ResumenTramo): string | null {
  if (!tr.indexCode) return null;
  const coefNote = tr.coefficient != null ? ` (${fmtCoefAr(tr.coefficient)})` : '';
  return `${indexUpdateLegend(tr.baseMonth, tr.appliedMonth)} · ${indexCodeMeta(tr.indexCode).label}${coefNote}`;
}
function refCellText(tr: ResumenTramo): string {
  const main = refMainText(tr, printMoney);
  const detail = refDetailText(tr);
  return detail ? `${main}<br><span class="muted">${escapeHtml(detail)}</span>` : main;
}

// Detalle del desvío (motivo / resolución) — sólo impresión; en pantalla va
// en líneas propias del renglón.
function devDetailText(tr: ResumenTramo): string {
  const parts: string[] = [];
  if (tr.deviationReason) parts.push(REPRICE_REASON_LABEL[tr.deviationReason]);
  if (tr.deviationReasonText) parts.push(tr.deviationReasonText);
  if (tr.cancelled) {
    parts.push(`${tr.cancelled.kind}${tr.cancelled.refunded != null
      ? (tr.cancelled.refunded ? ' · dinero devuelto' : ' · sin devolución') : ''}`);
  }
  return parts.length > 0 ? `<br><span class="muted">${escapeHtml(parts.join(' — '))}</span>` : '';
}


function ItemBlock({ it, index }: { it: ResumenItem; index: number }) {
  return (
    <>
      <tr className="border-t border-line hover:bg-row-hover">
        <td className="px-3 py-1.5" colSpan={2}>
          {/* 12.b — numeración correlativa dentro de la categoría */}
          <span className="mr-1.5 text-[10px] tabular-nums text-faint">{String(index + 1).padStart(2, '0')}</span>
          <span className="font-medium text-fg">{it.designation}</span>
          {it.brand && <span className="ml-1.5 text-[10px] text-muted">{it.brand}</span>}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg">
          {fmtQty(it.qtyResolved)}
          {it.qtyTotal > it.qtyResolved + 1e-9 && (
            <span className="text-[10px] text-faint"> de {fmtQty(it.qtyTotal)}</span>
          )}
          {it.unitSymbol ? <span className="text-[10px] text-muted"> {it.unitSymbol}</span> : null}
        </td>
        <td className="px-2 py-1.5" colSpan={3} />
        <td className={`px-2 py-1.5 text-right tabular-nums font-medium ${signedCls(it.performance)}`}>
          {it.performance !== 0 ? signed(it.performance) : '—'}
        </td>
        <td className={`px-2 py-1.5 text-right tabular-nums ${signedCls(it.deviation)}`}>
          {it.deviation !== 0 ? signed(it.deviation) : '—'}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums font-medium text-fg">{fmt(it.caja)}</td>
        <td className="px-2 py-1.5 text-right tabular-nums text-muted">
          {it.stockValue > 0 ? fmt(it.stockValue) : '—'}
        </td>
      </tr>
      {it.tramos.map((tr) => <TramoRow key={tr.segmentId} tr={tr} unitSymbol={it.unitSymbol} />)}
    </>
  );
}

function TramoRow({ tr, unitSymbol }: { tr: ResumenTramo; unitSymbol: string | null }) {
  const qtyTotal = tr.qtyStock + tr.qtyBuy;
  const motivo = [
    tr.deviationReason ? REPRICE_REASON_LABEL[tr.deviationReason] : null,
    tr.deviationReasonText,
  ].filter(Boolean).join(' — ');
  return (
    <tr className="border-t border-line/50 bg-inset/40">
      <td className="py-1 pl-8 pr-3 text-[10px] text-muted whitespace-nowrap">
        {fmtApprovalNumber(tr.orderNumber)}
      </td>
      <td className="px-2 py-1 text-[10px] tabular-nums text-muted whitespace-nowrap">
        {tr.resolvedOn ? fmtDateAr(tr.resolvedOn) : '—'}
        <div className="text-[9px] text-faint">
          {tr.paidOn ? `pagado ${fmtDateAr(tr.paidOn)}` : 'sin pagar'}
        </div>
      </td>
      <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted">
        {fmtQty(qtyTotal)}{unitSymbol ? ` ${unitSymbol}` : ''}
        {tr.qtyStock > 1e-9 && (
          <div className="text-[9px] text-faint">
            {fmtQty(tr.qtyBuy)} compra · {fmtQty(tr.qtyStock)} stock
          </div>
        )}
      </td>
      <td className="px-2 py-1 text-[10px] text-muted">
        {tr.supplierName ?? <span className="italic text-faint">a referencia indexada</span>}
        {tr.realSupplierName && (
          <div className="text-[9px] text-faint" title="Proveedor real registrado al pagar (T7)">
            real: {tr.realSupplierName}
          </div>
        )}
      </td>
      <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted">
        {tr.approvedUnit != null ? fmt(tr.approvedUnit) : '—'}
      </td>
      <td className="px-2 py-1 text-[10px] tabular-nums text-muted whitespace-nowrap">
        {refMainText(tr, fmt)}
        {refDetailText(tr) && (
          <div className="text-[9px] text-faint">{refDetailText(tr)}</div>
        )}
      </td>
      <td className={`px-2 py-1 text-right text-[10px] tabular-nums ${tr.performance != null ? signedCls(tr.performance) : 'text-faint'}`}>
        {tr.performance != null && tr.performance !== 0 ? signed(tr.performance) : '—'}
      </td>
      <td className={`px-2 py-1 text-right text-[10px] tabular-nums ${tr.deviation != null ? signedCls(tr.deviation) : 'text-faint'}`}>
        {tr.deviation != null ? signed(tr.deviation) : '—'}
        {motivo && (
          <div className="max-w-40 truncate text-[9px] text-faint" title={motivo}>{motivo}</div>
        )}
        {tr.cancelled && (
          <div
            className="text-[9px] text-faint"
            title={tr.cancelled.refunded === true
              ? 'Hubo devolución del dinero: no suma al costo real'
              : tr.cancelled.refunded === false
                ? 'Sin devolución del dinero: sigue sumando al costo real'
                : undefined}
          >
            {tr.cancelled.kind}
            {tr.cancelled.refunded != null
              ? (tr.cancelled.refunded ? ' · dinero devuelto' : ' · sin devolución')
              : ''}
          </div>
        )}
      </td>
      <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted">{fmt(tr.caja)}</td>
      <td className="px-2 py-1 text-right text-[10px] tabular-nums text-faint">
        {tr.stockValue != null ? (
          <>
            {fmt(tr.stockValue)}
            {tr.stockByReference && <div className="text-[9px]">a ref.</div>}
          </>
        ) : '—'}
      </td>
    </tr>
  );
}

// ── Totales al pie — registro, no tablero: filas etiqueta → valor ───────────

function TotalsFooter({ t }: { t: ResumenTotals }) {
  const row = (label: string, value: string, cls = 'text-fg', sub?: string) => (
    <div className="flex items-baseline justify-between gap-4 px-4 py-1.5">
      <div className="min-w-0">
        <span className="text-[11px] text-muted">{label}</span>
        {sub && <span className="ml-1.5 text-[9px] text-faint">{sub}</span>}
      </div>
      <span className={`shrink-0 text-[12px] font-medium tabular-nums ${cls}`}>{value}</span>
    </div>
  );
  return (
    <div className="max-w-xl rounded-lg border border-line bg-surface-2 divide-y divide-line/60">
      {row('Total cotizado original', fmt(t.cotizadoOriginal), 'text-fg', 'referencia congelada')}
      {row('Total cotizado vigente', fmt(t.cotizadoVigente), 'text-fg', 'indexado')}
      {row(
        'Total a caja gastado',
        fmt(t.cajaGastada),
        'text-fg',
        `${t.pedidosPagados} pedido${t.pedidosPagados !== 1 ? 's' : ''} pagado${t.pedidosPagados !== 1 ? 's' : ''}`,
      )}
      {row(
        'Desempeño de compra acumulado',
        t.desempeno !== 0 ? signed(t.desempeno) : '—',
        signedCls(t.desempeno),
        'aprobado vs referencia sellada',
      )}
      {row(
        'Desvío de pago acumulado',
        t.desvio !== 0 ? signed(t.desvio) : '—',
        signedCls(t.desvio),
        'separado del desempeño',
      )}
      {row(
        'Devueltos con devolución del dinero',
        `${t.devueltos.conDevolucion.count} · ${fmt(t.devueltos.conDevolucion.amount)}`,
        'text-muted',
        'no suman al costo real',
      )}
      {row(
        'Devueltos sin devolución',
        `${t.devueltos.sinDevolucion.count} · ${fmt(t.devueltos.sinDevolucion.amount)}`,
        'text-muted',
        'la plata se gastó — siguen sumando',
      )}
    </div>
  );
}

'use client';

import { useMemo } from 'react';
import { Printer } from 'lucide-react';
import { HoverTooltip } from '@/components/ui/HoverTooltip';
import type {
  CaseLineRow, SegmentRow, ApprovalRow, ApprovalLineRow, ApprovedItemRow,
  OrderRow, OrderItemRow, SegmentCompositeShareRow,
} from './types';
import { fmt, resultAmount, resultCls } from './caseShared';
import { fmtDateAr, fmtQty, fmtApprovalNumber, REPRICE_REASON_LABEL } from './ordersShared';
import {
  deriveCaseResumen, fmtProcedencia,
  type ResumenTramo, type ResumenItem, type ResumenTotals,
} from './resumen';
import { fmtCoefAr, indexCodeMeta, indexUpdateLegend } from '@/lib/priceIndex';
import { openPrintWindow, escapeHtml, printMoney, printQty, printDate } from '@/lib/comprasExport';

// ── PESTAÑA 6: RESUMEN DE COMPRA — LA RADIOGRAFÍA (T8) ──────────────────────
// Registro de la plata que YA SALIÓ: un renglón por tramo con su compra
// PAGADA, más la porción de stock ya RESERVADA (ver `resumen.ts` — regla de
// universo). Lo aprobado sin pagar no está acá: se confirma el pago en el
// pedido (paso 5) y entra solo. Agrupado bajo su ítem en orden cronológico
// ("este cable se compró tres veces"), con la referencia sellada contra la que
// se comparó, el desempeño del tramo, el desvío de pago (línea propia, T7) y
// caja / valor de stock separados. Totales al pie sobre ese mismo universo. Pensado para leerse de arriba abajo y para
// IMPRIMIRSE en A4 (jerarquía tipográfica que sobrevive al blanco y negro: el
// signo porta el significado, el color sólo acompaña). Sin tarjetas ni
// gráficos: es un registro cronológico y verificable, no un tablero.
// Derivación 100 % pura en `resumen.ts` — el mismo dato tipado disponible
// para Gerencia. Montos netos (el único cartel "+ IVA" vive en la cabecera).

/** G.5 — signo explícito referido al RESULTADO (no al costo): un AHORRO se
 *  escribe «+$175.538» en verde y un SOBRECOSTO «−$123.790» en rojo. El dato
 *  interno sigue midiendo costo (+ = sobrecosto, `resumen.ts`): la inversión es
 *  de display y vive una sola vez en `caseShared` (fuente única del área).
 *  En papel B/N el color se pierde — el signo es el portador. */
const signed = (v: number) => resultAmount(v, fmt);
const signedCls = (v: number) => resultCls(v);

type PrintHeader = { projectName: string; projectClient: string | null; revisionLabel: string };

export function SummaryStage(props: {
  lines: CaseLineRow[];
  segments: SegmentRow[];
  approvals: ApprovalRow[];
  approvalLines: ApprovalLineRow[];
  approved: ApprovedItemRow[];   // ítems congelados de órdenes vigentes
  orders: OrderRow[];
  orderItems: OrderItemRow[];
  /** Reparto por compuesto de cada tramo (mig 076): desglose de procedencia
   *  en tooltip. El Resumen registra lo EFECTIVAMENTE comprado (total). */
  shares: SegmentCompositeShareRow[];
  printHeader: PrintHeader;
}) {
  const {
    lines, segments, approvals, approvalLines, approved, orders, orderItems,
    shares, printHeader,
  } = props;

  const resumen = useMemo(
    () => deriveCaseResumen({
      lines, segments, approvals, approvalLines, approved, orders, orderItems, shares,
    }),
    [lines, segments, approvals, approvalLines, approved, orders, orderItems, shares],
  );

  if (resumen.groups.length === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-ui-body font-medium text-fg">Resumen de compra</p>
        <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
          Acá queda el registro de la plata que ya salió: un renglón por cada
          compra pagada (y por cada reserva de stock), con su proveedor, la
          referencia indexada contra la que se comparó, el desempeño de compra y
          el desvío de pago. Se puebla al confirmar el pago de los primeros
          pedidos en «5. Seguimiento».
        </p>
      </div>
    );
  }

  function handlePrint() {
    const title = `Resumen de compra — ${printHeader.projectName} · ${printHeader.revisionLabel}`;
    const t = resumen.totals;
    // A4 APAISADO con anchos fijos por columna (table-layout fixed): CANT. se
    // dimensiona para cinco dígitos más la unidad y nada más (su partida
    // compra/stock y la procedencia bajan a renglones chicos que sí quiebran);
    // el ancho liberado va a ÍTEM / TRAMO para que una designación larga entre
    // en dos o tres renglones. Suma de anchos = 100 % → una sola hoja de ancho.
    const body = `
<style>
  @page { size: A4 landscape; margin: 10mm; }
  table.resumen { table-layout: fixed; font-size: 11px; }
  table.resumen th, table.resumen td { overflow-wrap: anywhere; }
  table.resumen td.qty { white-space: nowrap; }
  table.resumen .sub { display: block; white-space: normal; font-size: 9.5px; line-height: 1.25; }
</style>
<h1>${escapeHtml(title)}</h1>
<p class="meta">${printHeader.projectClient ? escapeHtml(printHeader.projectClient) + ' · ' : ''}Emitido: ${printDate(new Date().toISOString())} · Montos netos · Sólo compras pagadas y stock reservado</p>
<table class="resumen">
<colgroup>
<col style="width:20%"><col style="width:9%"><col style="width:6.5%"><col style="width:10%">
<col style="width:7.5%"><col style="width:8%"><col style="width:13.5%">
<col style="width:6.5%"><col style="width:6.5%"><col style="width:7%"><col style="width:5.5%">
</colgroup>
<thead><tr>
<th>Ítem / tramo</th><th>Fecha</th><th class="num">Cant.</th><th>Proveedor</th>
<th class="num">Aprob. unit.</th><th class="num">Total aprob.</th><th>Referencia indexada</th>
<th class="num">Mejora/Sobrec.</th><th class="num">Desvío de pago</th>
<th class="num">Caja</th><th class="num">Stock (valor)</th>
</tr></thead>
<tbody>
${resumen.groups.map((g) => `
<tr class="total"><td colspan="9">${escapeHtml(g.category)}</td><td class="num">${printMoney(g.caja)}</td><td></td></tr>
${g.items.map((it) => `
<tr>
<td><strong>${escapeHtml(it.designation)}</strong>${it.brand ? ` <span class="muted">${escapeHtml(it.brand)}</span>` : ''}</td>
<td></td>
<td class="num qty">${printQty(it.qtyResolved)}${it.unitSymbol ? ` ${escapeHtml(it.unitSymbol)}` : ''}${it.qtyTotal > it.qtyResolved + 1e-9 ? `<span class="sub muted">de ${printQty(it.qtyTotal)}</span>` : ''}</td>
<td></td><td></td><td></td><td></td>
<td class="num">${it.performance !== 0 ? signed(it.performance) : '—'}</td>
<td class="num">${it.deviation !== 0 ? signed(it.deviation) : '—'}</td>
<td class="num">${printMoney(it.caja)}</td>
<td class="num">${it.stockValue > 0 ? printMoney(it.stockValue) : '—'}</td>
</tr>
${it.tramos.map((tr) => `
<tr>
<td class="muted">Tramo ${tr.seq} — ${escapeHtml(fmtApprovalNumber(tr.orderNumber))}</td>
<td>${tr.resolvedOn ? printDate(tr.resolvedOn) : '—'}${escapeHtml(tramoWhen(tr))}</td>
<td class="num qty">${printQty(tr.qtyStock + tr.qtyBuy)}${it.unitSymbol ? ` ${escapeHtml(it.unitSymbol)}` : ''}${tr.qtyStock > 1e-9 ? `<span class="sub muted">${printQty(tr.qtyBuy)} compra · ${printQty(tr.qtyStock)} stock</span>` : ''}${tr.procedencia ? `<span class="sub muted">${escapeHtml(fmtProcedencia(tr.procedencia, printQty))}</span>` : ''}</td>
<td>${tr.supplierName ? escapeHtml(tr.supplierName) : '<span class="muted">a referencia indexada</span>'}${tr.realSupplierName ? ` <span class="muted">(real: ${escapeHtml(tr.realSupplierName)})</span>` : ''}</td>
<td class="num">${tr.approvedUnit != null ? printMoney(tr.approvedUnit) : '—'}</td>
<td class="num">${tr.approvedUnit != null ? printMoney(tr.approvedUnit * (tr.qtyStock + tr.qtyBuy)) : '—'}</td>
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
<tr><td>Cotizado original de lo registrado (referencia congelada)</td><td class="num">${printMoney(t.cotizadoOriginal)}</td></tr>
<tr><td>Cotizado indexado de lo registrado (coeficiente sellado de cada tramo)</td><td class="num">${printMoney(t.cotizadoVigente)}</td></tr>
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
        <p className="max-w-[70ch] text-[10px] text-faint">
          Sólo lo que ya se pagó, más el stock ya reservado: un renglón por
          tramo, en orden cronológico bajo su ítem. Si falta una compra, se
          confirma su pago en el pedido (paso 5, Seguimiento) y aparece acá.
          Sólo lectura — este registro se re-deriva solo. Montos netos.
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
                <th className="text-right px-2 py-1.5 font-semibold" title="Desempeño de compra: precio aprobado contra la referencia indexada sellada del tramo">Mejora/Sobrec.</th>
                <th className="border-l border-line-2 text-right px-2 py-1.5 font-semibold" title="Desvío de pago: plata realmente pagada de más o de menos respecto de lo aprobado. Es OTRA cosa que la mejora/sobrecosto — nunca se suman.">Desvío de pago</th>
                <th className="border-l border-line-2 text-right px-2 py-1.5 font-semibold">Caja</th>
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

// G.4 — REFERENCIA INDEXADA EN UNA SOLA LÍNEA:
//   «base marzo 26: $106.055 → act. junio 26: $110.334 (+4%)»
// El índice y su origen (CAC · Materiales, coeficiente) ya están declarados en
// la cabecera de la solicitud: repetirlos en cada fila era ruido. El detalle
// completo del sello queda en el tooltip, para quien lo necesite auditar.
function fmtMonthShort(month: string | null | undefined): string {
  if (!month) return '—';
  const m = /^(\d{4})-(\d{2})/.exec(month);
  if (!m) return '—';
  const d = new Date(`${m[1]}-${m[2]}-01T12:00:00`);
  return d.toLocaleDateString('es-AR', { month: 'short', year: '2-digit' }).replace('.', '');
}
function refMainText(tr: ResumenTramo, money: (v: number) => string): string {
  if (tr.refUnitOriginal == null) return '—';
  if (tr.coefficient == null) {
    return `base ${fmtMonthShort(tr.baseMonth)}: ${money(tr.refUnitOriginal)}`;
  }
  const pct = Math.round((tr.coefficient - 1) * 1000) / 10;
  const pctStr = `${pct > 0 ? '+' : pct < 0 ? '−' : ''}${Math.abs(pct).toLocaleString('es-AR', { maximumFractionDigits: 1 })}%`;
  return `base ${fmtMonthShort(tr.baseMonth)}: ${money(tr.refUnitOriginal)} → act. ${fmtMonthShort(tr.appliedMonth)}: ${money(tr.refUnitIndexed ?? tr.refUnitOriginal)} (${pctStr})`;
}
/** Detalle completo del sello — sólo tooltip (ya no se imprime por fila). */
function refDetailText(tr: ResumenTramo): string | null {
  if (!tr.indexCode) return null;
  const coefNote = tr.coefficient != null ? ` (${fmtCoefAr(tr.coefficient)})` : '';
  return `${indexUpdateLegend(tr.baseMonth, tr.appliedMonth)} · ${indexCodeMeta(tr.indexCode).label}${coefNote}`;
}
function refCellText(tr: ResumenTramo): string {
  return escapeHtml(refMainText(tr, printMoney));
}

/** Cuándo entró el renglón al registro: la fecha de pago de la compra o, en un
 *  renglón que entró sólo por su stock, la de la reserva. Fuente única de
 *  pantalla e impresión. */
function tramoWhen(tr: ResumenTramo): string {
  if (tr.paidOn) return ` — pagado ${fmtDateAr(tr.paidOn)}`;
  if (tr.stockReservedOn) return ` — stock reservado ${fmtDateAr(tr.stockReservedOn)}`;
  return '';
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
        <td className={`border-l border-line px-2 py-1.5 text-right tabular-nums ${signedCls(it.deviation)}`}>
          {it.deviation !== 0 ? signed(it.deviation) : '—'}
        </td>
        <td className="border-l border-line px-2 py-1.5 text-right tabular-nums font-medium text-fg">{fmt(it.caja)}</td>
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
  // G.1 — TODO el detalle secundario del tramo va en tooltip: la fila es UNA.
  const devTip = [
    tr.deviationReason ? REPRICE_REASON_LABEL[tr.deviationReason] : null,
    tr.deviationReasonText,
    tr.cancelled
      ? `${tr.cancelled.kind}${tr.cancelled.refunded != null
          ? (tr.cancelled.refunded ? ' · dinero devuelto (no suma al costo real)' : ' · sin devolución (la plata se gastó)')
          : ''}`
      : null,
  ].filter(Boolean).join(' — ') || undefined;
  return (
    <tr className="bg-inset">
      {/* G.1 (maqueta A) — bloque de contraste continuo + GUÍA VERTICAL que
          vincula los tramos a su ítem. G.2 — «Tramo N — Orden 0X». */}
      <td className="relative py-0.5 pl-8 pr-3 text-[10px] text-muted whitespace-nowrap">
        <span aria-hidden className="absolute bottom-0 left-[13px] top-0 w-px bg-line-2" />
        Tramo {tr.seq}
        <span className="text-faint"> — {fmtApprovalNumber(tr.orderNumber)}</span>
      </td>
      {/* G.2 — fecha de la orden Y cuándo entró al registro, en UNA línea. */}
      <td className="px-2 py-0.5 text-[10px] tabular-nums text-muted whitespace-nowrap">
        {tr.resolvedOn ? fmtDateAr(tr.resolvedOn) : '—'}
        <span className="text-faint">{tramoWhen(tr)}</span>
      </td>
      <td className="px-2 py-0.5 text-right text-[10px] tabular-nums text-muted whitespace-nowrap">
        {/* Conteo por procedencia: acá va lo EFECTIVAMENTE comprado (total del
            tramo, compuestos incluidos); el desglose "5 directas + 1 de Llave
            Combinación" vive en tooltip. */}
        {tr.procedencia ? (
          <HoverTooltip label={`Procedencia: ${fmtProcedencia(tr.procedencia, fmtQty)}`}>
            <span className="cursor-help underline decoration-dotted decoration-line-2 underline-offset-2">
              {fmtQty(qtyTotal)}{unitSymbol ? ` ${unitSymbol}` : ''}
            </span>
          </HoverTooltip>
        ) : (
          <>{fmtQty(qtyTotal)}{unitSymbol ? ` ${unitSymbol}` : ''}</>
        )}
        {tr.qtyStock > 1e-9 && (
          <span className="ml-1 text-[9px] text-faint" title={`${fmtQty(tr.qtyBuy)} de compra · ${fmtQty(tr.qtyStock)} de stock`}>
            ({fmtQty(tr.qtyStock)} stock)
          </span>
        )}
      </td>
      <td className="px-2 py-0.5 text-[10px] text-muted">
        <span className="block truncate" title={tr.realSupplierName ? `Proveedor real registrado al pagar: ${tr.realSupplierName}` : undefined}>
          {tr.supplierName ?? <span className="italic text-faint">a referencia indexada</span>}
          {tr.realSupplierName && <span className="ml-1 text-[9px] text-faint">· real: {tr.realSupplierName}</span>}
        </span>
      </td>
      {/* G.3 — unitario aprobado Y total del tramo (unitario × cantidad). */}
      <td className="px-2 py-0.5 text-right text-[10px] tabular-nums text-muted">
        {tr.approvedUnit != null ? (
          <>
            {fmt(tr.approvedUnit)}
            <span className="ml-1.5 font-medium text-fg" title="Total aprobado del tramo (unitario × cantidad)">
              {fmt(tr.approvedUnit * qtyTotal)}
            </span>
          </>
        ) : '—'}
      </td>
      {/* G.4 — referencia indexada en UNA línea; el sello completo, en tooltip. */}
      <td
        className="px-2 py-0.5 text-[10px] tabular-nums text-muted whitespace-nowrap"
        title={refDetailText(tr) ?? undefined}
      >
        {refMainText(tr, fmt)}
      </td>
      <td className={`px-2 py-0.5 text-right text-[10px] tabular-nums ${tr.performance != null ? signedCls(tr.performance) : 'text-faint'}`}>
        {tr.performance != null && tr.performance !== 0 ? signed(tr.performance) : '—'}
      </td>
      {/* G.6 — DESVÍO DE PAGO: columna propia, con borde a la izquierda. Es
          plata efectivamente gastada de más o de menos al pagar, NO el
          desempeño de compra: nunca deben leerse como una sola cosa. */}
      <td
        className={`border-l border-line px-2 py-0.5 text-right text-[10px] tabular-nums ${tr.deviation != null ? signedCls(tr.deviation) : 'text-faint'} ${devTip ? 'cursor-help' : ''}`}
        title={devTip}
      >
        {tr.deviation != null ? signed(tr.deviation) : '—'}
        {devTip && <span className="ml-0.5 text-[9px] text-faint">*</span>}
      </td>
      <td className="border-l border-line px-2 py-0.5 text-right text-[10px] tabular-nums text-muted">{fmt(tr.caja)}</td>
      <td
        className={`px-2 py-0.5 text-right text-[10px] tabular-nums text-faint ${tr.stockByReference ? 'cursor-help' : ''}`}
        title={tr.stockByReference ? 'Stock valorizado a la referencia indexada (sin proveedor)' : undefined}
      >
        {tr.stockValue != null ? fmt(tr.stockValue) : '—'}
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
      {row('Cotizado original de lo registrado', fmt(t.cotizadoOriginal), 'text-fg', 'referencia congelada')}
      {row('Cotizado indexado de lo registrado', fmt(t.cotizadoVigente), 'text-fg', 'con el coeficiente sellado de cada tramo')}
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

'use client';

import { useMemo } from 'react';
import { BadgeDollarSign } from 'lucide-react';
import type { ApprovalRow, ApprovedItemRow, OrderRow, OrderItemRow } from './types';
import { fmt } from './caseShared';
import { fmtOrderNumber, approvedItemTotal, fmtDateAr, fmtQty } from './ordersShared';

// ── PESTAÑA 5: RESUMEN DE COMPRA (B7) ───────────────────────────────────────
// Acumulado por ÍTEM a través de todos los pedidos PAGADOS: cada compra como
// subítem (cantidad, precio unitario real, fecha, total), con Total aprobado /
// Adicional (diferencia vs congelado, rojo cuando es mayor) / Costo total real,
// por ítem y global de la solicitud. 100% DERIVADO (approved items × pedidos
// pagados × reprecio) — sin tablas nuevas. SOLO LECTURA: las correcciones se
// hacen en el pedido (pestaña 4) y este resumen se re-deriva solo.

type Compra = {
  orderId: string;
  orderLabel: string;
  paidAt: string;
  qty: number;
  realUnit: number;
  frozenUnit: number;
  total: number;
  adicional: number; // qty × (real − congelado)
};

type ItemSummary = {
  a: ApprovedItemRow;
  totalAprobado: number;
  compras: Compra[];
  qtyComprada: number;
  costoReal: number;
  adicional: number;
};

export function SummaryStage(props: {
  approvals: ApprovalRow[];
  approved: ApprovedItemRow[];   // ítems congelados de órdenes vigentes
  orders: OrderRow[];
  orderItems: OrderItemRow[];
}) {
  const { approvals, approved, orders, orderItems } = props;

  const summary = useMemo(() => {
    const paidOrders = new Map(orders.filter((o) => o.paid_at).map((o) => [o.id, o]));
    const comprasByApproved = new Map<string, Compra[]>();
    for (const it of orderItems) {
      const o = paidOrders.get(it.order_id);
      if (!o) continue;
      const list = comprasByApproved.get(it.approved_item_id) ?? [];
      list.push({
        orderId: o.id,
        orderLabel: fmtOrderNumber(o),
        paidAt: o.paid_at!,
        qty: Number(it.qty_ordered),
        realUnit: 0,   // se completa abajo con el congelado del ítem
        frozenUnit: 0,
        total: 0,
        adicional: 0,
      });
      // Guardar el real crudo en una propiedad temporal vía closure no hace
      // falta: recomputamos abajo con el approved item a mano.
      list[list.length - 1].realUnit = it.real_unit_price_ars ?? Number.NaN;
      comprasByApproved.set(it.approved_item_id, list);
    }

    const items: ItemSummary[] = approved.map((a) => {
      const frozen = a.net_price_ars_approved ?? 0;
      const compras = (comprasByApproved.get(a.id) ?? []).map((c) => {
        const realUnit = Number.isNaN(c.realUnit) ? frozen : c.realUnit;
        return {
          ...c,
          realUnit,
          frozenUnit: frozen,
          total: c.qty * realUnit,
          adicional: c.qty * (realUnit - frozen),
        };
      }).sort((x, y) => x.paidAt.localeCompare(y.paidAt));
      const qtyComprada = compras.reduce((s, c) => s + c.qty, 0);
      const costoReal = compras.reduce((s, c) => s + c.total, 0);
      const adicional = compras.reduce((s, c) => s + c.adicional, 0);
      return {
        a,
        totalAprobado: approvedItemTotal(a),
        compras, qtyComprada, costoReal, adicional,
      };
    });

    // Orden: categoría por impacto aprobado; adentro, ítems por impacto.
    const byCat = new Map<string, ItemSummary[]>();
    const catOrder: string[] = [];
    for (const it of items.slice().sort((x, y) => y.totalAprobado - x.totalAprobado)) {
      const cat = it.a.category_name_snapshot ?? '—';
      if (!byCat.has(cat)) { catOrder.push(cat); byCat.set(cat, []); }
      byCat.get(cat)!.push(it);
    }
    const groups = catOrder.map((cat) => {
      const list = byCat.get(cat)!;
      return {
        cat,
        items: list,
        totalAprobado: list.reduce((s, i) => s + i.totalAprobado, 0),
        costoReal: list.reduce((s, i) => s + i.costoReal, 0),
        adicional: list.reduce((s, i) => s + i.adicional, 0),
      };
    }).sort((x, y) => y.totalAprobado - x.totalAprobado);

    const global = {
      totalAprobado: items.reduce((s, i) => s + i.totalAprobado, 0),
      costoReal: items.reduce((s, i) => s + i.costoReal, 0),
      adicional: items.reduce((s, i) => s + i.adicional, 0),
      itemsConCompra: items.filter((i) => i.compras.length > 0).length,
      itemsTotal: items.length,
      pedidosPagados: paidOrders.size,
    };
    return { groups, global };
  }, [approved, orders, orderItems]);

  const hasApproved = approvals.some((a) => a.status === 'approved') && approved.length > 0;

  if (!hasApproved) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-6 py-12 text-center">
        <p className="text-ui-body font-medium text-fg">Resumen de compra</p>
        <p className="mt-1.5 text-ui-base text-faint max-w-md mx-auto">
          Acá se acumula lo realmente comprado: cada pedido PAGADO aparece como
          subítem con su cantidad, precio real y fecha, comparado contra lo
          aprobado en las órdenes. Se puebla solo al pagar pedidos en la pestaña 4.
        </p>
      </div>
    );
  }

  const g = summary.global;

  return (
    <div className="space-y-4">
      {/* Global de la solicitud */}
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        <SummaryCard label="Total aprobado" value={fmt(g.totalAprobado)} sub="órdenes vigentes (congelado)" />
        <SummaryCard
          label="Costo total real pagado"
          value={fmt(g.costoReal)}
          sub={`${g.pedidosPagados} pedido${g.pedidosPagados !== 1 ? 's' : ''} pagado${g.pedidosPagados !== 1 ? 's' : ''}`}
        />
        <SummaryCard
          label="Adicional vs congelado"
          value={`${g.adicional > 0 ? '+' : g.adicional < 0 ? '−' : ''}${fmt(Math.abs(g.adicional))}`}
          sub="sobre lo comprado pagado"
          tone={g.adicional > 0 ? 'neg' : g.adicional < 0 ? 'pos' : undefined}
        />
        <SummaryCard
          label="Ítems con compra pagada"
          value={`${g.itemsConCompra} de ${g.itemsTotal}`}
          sub="del total aprobado"
        />
      </div>

      <p className="text-[10px] text-faint">
        Solo lectura — las correcciones (precios reales, pagos, llegadas) se hacen
        en el pedido, pestaña «4. Seguimiento de pedidos»; este resumen se
        actualiza solo.
      </p>

      {/* Acumulado por ítem, agrupado por categoría */}
      <div className="rounded-lg border border-line bg-surface-2 overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-[11px] border-collapse min-w-[1080px]">
            <thead className="bg-inset text-[9px] uppercase tracking-wider text-muted">
              <tr>
                <th className="text-left px-3 py-1.5 font-semibold">Ítem / compras pagadas</th>
                <th className="text-right px-2 py-1.5 font-semibold">Cant. aprobada</th>
                <th className="text-right px-2 py-1.5 font-semibold">Comprado</th>
                <th className="text-right px-2 py-1.5 font-semibold">Total aprobado</th>
                <th className="text-right px-2 py-1.5 font-semibold">Costo real</th>
                <th className="text-right px-2 py-1.5 font-semibold">Adicional</th>
              </tr>
            </thead>
            {summary.groups.map((grp) => (
              <tbody key={grp.cat}>
                <tr className="bg-inset border-t border-line">
                  <td colSpan={3} className="px-3 py-1.5 text-[11px] font-semibold text-fg">{grp.cat}</td>
                  <td className="px-2 py-1.5 text-right text-[10px] font-medium tabular-nums text-muted">{fmt(grp.totalAprobado)}</td>
                  <td className="px-2 py-1.5 text-right text-[10px] font-medium tabular-nums text-muted">{grp.costoReal > 0 ? fmt(grp.costoReal) : '—'}</td>
                  <td className={`px-2 py-1.5 text-right text-[10px] font-medium tabular-nums ${grp.adicional > 0 ? 'text-neg' : grp.adicional < 0 ? 'text-accent-ink' : 'text-muted'}`}>
                    {grp.adicional !== 0 ? `${grp.adicional > 0 ? '+' : '−'}${fmt(Math.abs(grp.adicional))}` : '—'}
                  </td>
                </tr>
                {grp.items.map((it) => {
                  const sinCompras = it.compras.length === 0;
                  return (
                    <ItemRows key={it.a.id} it={it} sinCompras={sinCompras} />
                  );
                })}
              </tbody>
            ))}
          </table>
        </div>
      </div>
    </div>
  );
}

function ItemRows({ it, sinCompras }: { it: ItemSummary; sinCompras: boolean }) {
  const { a } = it;
  return (
    <>
      <tr className={`border-t border-line ${sinCompras ? 'opacity-55' : 'hover:bg-row-hover'}`}>
        <td className="px-3 py-1.5">
          <div className="text-fg truncate max-w-[340px]" title={a.designation_snapshot}>
            {a.designation_snapshot}
            {a.brand_snapshot && <span className="ml-1.5 text-[10px] text-muted">{a.brand_snapshot}</span>}
            <span className="ml-1.5 text-[10px] text-faint">{a.supplier_name_snapshot ?? '—'}</span>
          </div>
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg">
          {fmtQty(a.quantity_approved ?? 0)}{a.unit_symbol_snapshot ? ` ${a.unit_symbol_snapshot}` : ''}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg">
          {sinCompras ? <span className="text-faint italic">sin compras</span> : fmtQty(it.qtyComprada)}
        </td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg font-medium">{fmt(it.totalAprobado)}</td>
        <td className="px-2 py-1.5 text-right tabular-nums text-fg font-medium">
          {sinCompras ? '—' : fmt(it.costoReal)}
        </td>
        <td className={`px-2 py-1.5 text-right tabular-nums font-medium ${it.adicional > 0 ? 'text-neg' : it.adicional < 0 ? 'text-accent-ink' : 'text-faint'}`}>
          {sinCompras || it.adicional === 0 ? '—' : `${it.adicional > 0 ? '+' : '−'}${fmt(Math.abs(it.adicional))}`}
        </td>
      </tr>
      {it.compras.map((c, i) => (
        <tr key={`${a.id}-c${i}`} className="border-t border-line/50 bg-inset/40">
          <td className="py-1 pl-8 pr-3">
            <span className="inline-flex items-center gap-1.5 text-[10px] text-muted">
              <BadgeDollarSign className="h-3 w-3 text-faint" strokeWidth={2} aria-hidden />
              {c.orderLabel}
              <span className="text-faint tabular-nums">pagado {fmtDateAr(c.paidAt)}</span>
            </span>
          </td>
          <td className="px-2 py-1" />
          <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted">{fmtQty(c.qty)}</td>
          <td className="px-2 py-1 text-right text-[10px] tabular-nums text-faint" title="Precio unitario real pagado">
            × {fmt(c.realUnit)}
            {c.realUnit !== c.frozenUnit && (
              <span className="ml-1 text-faint">(aprob. {fmt(c.frozenUnit)})</span>
            )}
          </td>
          <td className="px-2 py-1 text-right text-[10px] tabular-nums text-muted">{fmt(c.total)}</td>
          <td className={`px-2 py-1 text-right text-[10px] tabular-nums ${c.adicional > 0 ? 'text-neg' : c.adicional < 0 ? 'text-accent-ink' : 'text-faint'}`}>
            {c.adicional !== 0 ? `${c.adicional > 0 ? '+' : '−'}${fmt(Math.abs(c.adicional))}` : '—'}
          </td>
        </tr>
      ))}
    </>
  );
}

function SummaryCard({ label, value, sub, tone }: {
  label: string; value: string; sub?: string; tone?: 'neg' | 'pos';
}) {
  const cls = tone === 'neg' ? 'text-neg' : tone === 'pos' ? 'text-accent-ink' : 'text-fg';
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-3">
      <p className="text-ui-label text-muted leading-none">{label}</p>
      <p className={`mt-1.5 text-base font-semibold tabular-nums ${cls}`}>{value}</p>
      {sub && <p className="mt-0.5 text-ui-label text-faint">{sub}</p>}
    </div>
  );
}

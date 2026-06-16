'use client';

import { useState, useTransition } from 'react';
import { DollarSign, Truck, Plus, TrendingUp, TrendingDown } from 'lucide-react';
import { MiniSparkline } from '@/components/ui/charts/MiniSparkline';
import { PriceHistoryChart, type PricePoint } from '@/components/ui/charts/PriceHistoryChart';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { createSupplier } from './actions';
import type { Item, Supplier } from './types';

// ── HelpGadget ──────────────────────────────────────────────────────────────
// Columna derecha "Ayuda rápida" del shell de Compras A (24"): tres cards de
// apoyo a la carga de precios — Dólar oficial, Historial del ítem abierto y alta
// rápida de proveedor. Porta `.gad`/`.gcard` del mockup compras-a-carga-precios-v2
// a tokens por rol. El montaje/colapso vive en PurchasesClient.
//
// Datos diferidos a tandas posteriores: la serie histórica del dólar (sparkline,
// llega `[]` → no dibuja) y el historial real del ítem (`historySeries=[]` →
// placeholder). El componente queda construido contra su contrato.

// fecha ISO → "dd/mm/aa" (sin dependencias; tabular-nums en el render).
function fmtDate(iso: string | null): string {
  if (!iso) return '—';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '—';
  return d.toLocaleDateString('es-AR', { day: '2-digit', month: '2-digit', year: '2-digit' });
}

export function HelpGadget({
  usdRateInfo,
  usdHistory = [],
  openItem,
  suppliers,
  onSeeAllSuppliers,
  historySeries = [],
}: {
  usdRateInfo: UsdRateInfo;
  // Serie histórica del dólar oficial venta. Con < 2 puntos → sin curva ni badge.
  usdHistory?: number[];
  openItem: Item | null;
  suppliers: Supplier[];
  onSeeAllSuppliers: () => void;
  historySeries?: PricePoint[];
}) {
  // Alta de proveedor: replica EXACTO el patrón de SuppliersSection (useTransition +
  // createSupplier(FormData) + form.reset() en éxito, error inline). No se inventa
  // optimismo local distinto; el server revalida y trae el listado nuevo.
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createSupplier(new FormData(f));
      if (r.error) setError(r.error);
      else f.reset();
    });
  }

  const usdOk = usdRateInfo.available && usdRateInfo.rate != null;

  // Tendencia de la ventana: (último - primero) / primero. Con < 2 puntos o
  // primero == 0 → sin badge (anti-NaN). Alza ▲ en text-pos, baja ▼ en text-neg.
  const first = usdHistory[0];
  const last = usdHistory[usdHistory.length - 1];
  const usdTrend =
    usdHistory.length >= 2 && typeof first === 'number' && first !== 0 && typeof last === 'number'
      ? Math.round(((last - first) / first) * 1000) / 10
      : null;
  const fld =
    'h-[30px] w-full rounded-input border border-line-2 bg-inset px-[9px] text-ui-base text-fg placeholder:text-faint transition-theme duration-200 focus:outline-none focus:border-accent';

  return (
    <div className="flex flex-col gap-3">
      {/* ── Dólar oficial ── */}
      <div className="rounded-card border border-line bg-surface-2 p-[13px]">
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-label text-muted">
          <DollarSign size={13} strokeWidth={2} className="text-faint" aria-hidden />
          Dólar oficial
          <span className="ml-auto text-[10px] font-medium normal-case tracking-normal text-faint">
            {usdRateInfo.source}
          </span>
        </div>

        <div className="mt-2.5 flex items-end justify-between gap-2">
          <div className="text-[30px] font-bold leading-none tracking-ui-tight tabular-nums text-fg">
            {usdOk ? (
              <>
                <span className="mr-[3px] text-[0.5em] font-semibold text-muted">$</span>
                {Math.round(usdRateInfo.rate as number).toLocaleString('es-AR')}
              </>
            ) : (
              <span className="text-muted">—</span>
            )}
          </div>

          {/* % de tendencia de la ventana (oficial venta) + período. Alza ▲ pos / baja ▼ neg. */}
          {usdTrend != null && (
            <span
              className={`inline-flex items-center gap-0.5 text-[11px] font-semibold tabular-nums ${
                usdTrend >= 0 ? 'text-pos' : 'text-neg'
              }`}
            >
              {usdTrend >= 0 ? (
                <TrendingUp size={13} strokeWidth={2} aria-hidden />
              ) : (
                <TrendingDown size={13} strokeWidth={2} aria-hidden />
              )}
              {usdTrend >= 0 ? '+' : ''}{usdTrend.toLocaleString('es-AR', { minimumFractionDigits: 1, maximumFractionDigits: 1 })}%
              <span className="font-medium text-faint"> · 30d</span>
            </span>
          )}
        </div>

        {/* sparkline: serie histórica del dólar oficial venta. [] o < 2 puntos → no dibuja. */}
        <MiniSparkline points={usdHistory} />

        <div className="mt-2 flex justify-between text-[10.5px] text-faint">
          <span>ARS por USD</span>
          <span className="tabular-nums">
            {usdOk ? fmtDate(usdRateInfo.date) : 'no disponible'}
          </span>
        </div>
      </div>

      {/* ── Historial de precio (menor) del ítem abierto ── */}
      <div>
        <PriceHistoryChart series={historySeries} />
        {openItem && (
          <p className="mt-1.5 truncate px-0.5 text-[10.5px] text-faint" title={openItem.designation}>
            {openItem.designation}
          </p>
        )}
      </div>

      {/* ── Alta rápida de proveedor ── */}
      <div className="rounded-card border border-line bg-surface-2 p-[13px]">
        <div className="flex items-center gap-1.5 text-[10.5px] font-semibold uppercase tracking-label text-muted">
          <Truck size={13} strokeWidth={2} className="text-faint" aria-hidden />
          Proveedores
          <span className="ml-auto text-[10px] font-medium normal-case tracking-normal text-faint">
            <span className="tabular-nums">{suppliers.length}</span> activos
          </span>
        </div>

        <form onSubmit={onSubmit} className="mt-2.5 flex flex-col gap-2">
          <input
            name="name"
            required
            maxLength={200}
            placeholder="Nombre / razón social *"
            className={fld}
          />
          <input
            name="contact"
            maxLength={200}
            placeholder="Contacto (email, teléfono…)"
            className={fld}
          />
          {/* TODO futuro: campos extra de proveedor requieren migración (spec §4.C) */}
          <div className="mt-0.5 flex gap-2">
            <button
              type="submit"
              disabled={pending}
              className="inline-flex h-[30px] items-center gap-1.5 rounded-input border border-cta-border bg-accent-soft px-[9px] text-ui-sm font-semibold text-accent-ink transition-theme duration-200 hover:brightness-110 disabled:opacity-50"
            >
              <Plus size={12} strokeWidth={2} aria-hidden />
              {pending ? 'Guardando…' : 'Guardar proveedor'}
            </button>
            <button
              type="button"
              onClick={onSeeAllSuppliers}
              className="inline-flex h-[30px] items-center rounded-input border border-transparent px-[9px] text-ui-sm font-medium text-muted transition-theme duration-200 hover:bg-raise hover:text-fg"
            >
              Ver todos
            </button>
          </div>
        </form>
        {error && <p className="mt-2 text-ui-sm text-neg">{error}</p>}
      </div>
    </div>
  );
}

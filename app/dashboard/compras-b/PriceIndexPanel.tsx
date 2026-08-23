'use client';

// ── PriceIndexPanel — actualización por índice CAC (punto 5, reescrita) ─────
// La tarjeta es el control de sanidad del usuario, con la fórmula a la vista:
//
//   [ Actualización por índice CAC · Materiales ]
//   MES BASE (de la cotización, editable explícito) + su valor de índice
//   MES APLICADO (se elige mes y año) + su valor de índice
//   = porcentaje GRANDE, en vivo: (aplicado ÷ base − 1) × 100
//
// Carga manual, sin alternativas: sin selector de código, sin Auto/Manual,
// sin «Traer automático» ni diálogo de tabla mensual (el cliente ICC se
// conserva en el repo para los proyectados; sólo salió de esta interfaz).
// Si falta un valor: guion y motivo — nunca «0%». Cambiar cualquier valor
// recalcula toda la planilla al instante (el coeficiente vivo no se persiste).
// La tarjeta aparece en «1. Solicitud» y «2. Carga de precios» (mismo estado).

import { useMemo, useState } from 'react';
import { parseDecimalAr } from '@/lib/parseDecimalAr';
import { Pencil } from 'lucide-react';
import {
  DEFAULT_INDEX_CODE, DEFAULT_INDEX_MODE,
  coefficientComputed, coefficientPct, coefficientStatusLabel,
  fmtMonthAr, indexCodeMeta, mixedSourceLabel,
  monthKey, resolveCoefficient, seriesFor,
  type IndexSourceKind, type PriceIndexPoint,
} from '@/lib/priceIndex';
import type { CaseRow, PriceIndexValueRow } from './types';
import { pctStr, type RunAction, type CaseMutateApi } from './caseShared';
import { savePriceIndexValue, deletePriceIndexValue, setCaseIndexSettings } from './indexActions';

/** Valor del índice: número plano, sin símbolo de moneda (no es dinero). */
function fmtIndexValue(v: number): string {
  return v.toLocaleString('es-AR', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

/** Porcentaje con signo explícito: el usuario tiene que ver si sube o baja. */
function signedPct(n: number): string {
  const s = pctStr(Math.abs(n));
  if (Math.abs(n) < 0.05) return '0%';
  return (n > 0 ? '+' : '−') + s;
}

function toPoints(rows: PriceIndexValueRow[]): PriceIndexPoint[] {
  return rows.map((r) => ({
    indexCode: r.index_code,
    periodMonth: monthKey(r.period_month),
    value: Number(r.value),
    source: r.source,
    publishedAt: r.published_at,
    note: r.note,
  }));
}

type Props = {
  purchaseCase: CaseRow;
  values: PriceIndexValueRow[];
  /** Congelado = la solicitud ya no admite cambios de indexación. */
  isApproved: boolean;
  onAction: RunAction;
  mutate: CaseMutateApi;
};

export function PriceIndexPanel({ purchaseCase, values, isApproved, onAction, mutate }: Props) {
  const [editingBase, setEditingBase] = useState(false);

  const code = purchaseCase.index_code ?? DEFAULT_INDEX_CODE;
  const mode: IndexSourceKind = purchaseCase.index_mode ?? DEFAULT_INDEX_MODE;
  const meta = indexCodeMeta(code);

  const appliedMonth = purchaseCase.applied_index_month
    ? monthKey(purchaseCase.applied_index_month)
    : monthKey(new Date());
  const baseMonth = purchaseCase.base_index_month ? monthKey(purchaseCase.base_index_month) : null;

  const points = useMemo(() => toPoints(values), [values]);
  const series = useMemo(() => seriesFor(points, code), [points, code]);

  const coef = useMemo(() => resolveCoefficient({
    points, code, baseMonth: purchaseCase.base_index_month, appliedMonth, mode,
  }), [points, code, purchaseCase.base_index_month, appliedMonth, mode]);

  const pct = coefficientPct(coef.coefficient);
  const degraded = coef.status !== 'ok';
  const computed = coefficientComputed(coef);
  const mixed = mixedSourceLabel(coef);

  const setSettings = (patch: Parameters<typeof setCaseIndexSettings>[1]) => {
    onAction(
      () => setCaseIndexSettings(purchaseCase.id, patch),
      () => mutate.patchCase(purchaseCase.id, {
        ...(patch.baseIndexMonth !== undefined ? {
          base_index_month: patch.baseIndexMonth,
          base_index_month_source: patch.baseIndexMonth ? 'manual' as const : null,
        } : {}),
        ...(patch.appliedIndexMonth !== undefined ? {
          applied_index_month: patch.appliedIndexMonth,
        } : {}),
      }),
    );
  };

  const saveValue = (month: string, raw: string, current: number | null) => {
    const value = parseDecimalAr(raw);
    if (!Number.isFinite(value) || value <= 0) return;
    if (current != null && Math.abs(value - current) < 1e-9) return;
    onAction(
      () => savePriceIndexValue({ indexCode: code, periodMonth: month, value }),
      () => mutate.upsertIndexValues([{
        id: `tmp-idx-${code}-${month}`,
        index_code: code, period_month: month, value,
        source: 'manual', source_ref: null, published_at: null, note: null,
        loaded_at: new Date().toISOString(),
      }]),
    );
  };

  // Quitar un valor manual mal cargado (el automático del mes, si existe,
  // vuelve a gobernar). Reemplaza al borrado que vivía en el diálogo retirado.
  const removeValue = (month: string) => {
    onAction(
      () => deletePriceIndexValue({ indexCode: code, periodMonth: month }),
      () => mutate.removeIndexValue(code, month, 'manual'),
    );
  };

  /** Valor manual del mes (el que gobierna la carga desde la tarjeta). */
  const manualValueAt = (month: string | null): number | null => {
    if (!month) return null;
    const p = series.find((x) => x.periodMonth === month && x.source === 'manual');
    return p ? p.value : null;
  };
  const effectiveValueAt = (month: string | null): number | null => {
    if (!month) return null;
    const p = series.find((x) => x.periodMonth === month && x.source === mode)
      ?? series.find((x) => x.periodMonth === month);
    return p ? p.value : null;
  };

  return (
    <div className="mb-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5 flex items-center gap-x-5 gap-y-2 flex-wrap">
      {/* 1 · Identidad: carga manual, sin alternativas */}
      <span className="text-ui-label font-semibold uppercase tracking-wider text-muted">
        Actualización por índice {meta.label}
      </span>

      {/* 2 · MES BASE (de la cotización; editable explícito) + su valor */}
      <div className="flex items-center gap-1.5">
        <div className="leading-none">
          <p className="text-ui-label text-muted">Mes base</p>
          <p className="mt-1 flex items-center gap-1 text-ui-sm font-medium text-fg">
            {editingBase && !isApproved ? (
              <input
                type="month"
                autoFocus
                defaultValue={baseMonth ? baseMonth.slice(0, 7) : ''}
                onBlur={() => setEditingBase(false)}
                onChange={(e) => {
                  const v = e.target.value;
                  setSettings({ baseIndexMonth: v ? `${v}-01` : null });
                }}
                className="w-32 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-ui-sm tabular-nums text-fg focus:outline-none focus:border-accent"
              />
            ) : (
              <>
                <span>{fmtMonthAr(baseMonth)}</span>
                {!isApproved && (
                  <button
                    type="button"
                    onClick={() => setEditingBase(true)}
                    title="Editar el mes base (viene de la cotización enviada al cliente)"
                    className="rounded p-0.5 text-faint hover:bg-raise hover:text-fg transition-theme"
                  >
                    <Pencil size={12} strokeWidth={2} />
                  </button>
                )}
              </>
            )}
          </p>
        </div>
        <ValueCell
          month={baseMonth}
          manual={manualValueAt(baseMonth)}
          effective={effectiveValueAt(baseMonth)}
          disabled={isApproved || !baseMonth}
          onCommit={(raw) => baseMonth && saveValue(baseMonth, raw, manualValueAt(baseMonth))}
          onClear={baseMonth && !isApproved ? () => removeValue(baseMonth) : undefined}
          ariaLabel="Valor del índice del mes base"
        />
      </div>

      <span className="text-ui-sm text-faint">→</span>

      {/* 3 · MES APLICADO (se elige mes y año) + su valor */}
      <div className="flex items-center gap-1.5">
        <div className="leading-none">
          <p className="text-ui-label text-muted">Mes aplicado</p>
          <p className="mt-1">
            <input
              type="month"
              value={appliedMonth.slice(0, 7)}
              disabled={isApproved}
              onChange={(e) => {
                const v = e.target.value;
                setSettings({ appliedIndexMonth: v ? `${v}-01` : null });
              }}
              title="Mes al que se actualiza la referencia (escalón mensual)"
              className="w-32 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-ui-sm tabular-nums text-fg focus:outline-none focus:border-accent disabled:opacity-60"
            />
          </p>
        </div>
        <ValueCell
          month={appliedMonth}
          manual={manualValueAt(appliedMonth)}
          effective={effectiveValueAt(appliedMonth)}
          disabled={isApproved}
          onCommit={(raw) => saveValue(appliedMonth, raw, manualValueAt(appliedMonth))}
          onClear={!isApproved ? () => removeValue(appliedMonth) : undefined}
          ariaLabel="Valor del índice del mes aplicado"
        />
      </div>

      {/* 4 · Resultado: porcentaje grande, en vivo. 5 · Sin valor: guion + motivo. */}
      <div className="flex items-center gap-2">
        <span className="text-ui-sm text-faint">=</span>
        <p
          className={`text-xl font-bold tabular-nums tracking-ui-tight ${!computed ? 'text-faint' : degraded ? 'text-muted' : pct > 0.05 ? 'text-warn' : pct < -0.05 ? 'text-pos' : 'text-fg'}`}
          title={computed
            ? `Referencia actualizada = congelada × (${coef.appliedPoint ? fmtIndexValue(coef.appliedPoint.value) : '—'} ÷ ${coef.basePoint ? fmtIndexValue(coef.basePoint.value) : '—'})`
            : coefficientStatusLabel(coef)}
        >
          {computed ? signedPct(pct) : '—'}
        </p>
      </div>

      {/* Estado honesto: al día / atrasado / falta dato — nunca «0%» mudo. */}
      <div className="ml-auto flex items-center gap-3">
        {mixed && (
          <span
            className="text-ui-label text-warn"
            title="El mes base y el mes aplicado se resolvieron de orígenes distintos (auto/manual). Revisá que sea intencional."
          >
            {mixed}
          </span>
        )}
        <span className={`text-ui-label ${degraded ? 'text-warn' : 'text-faint'}`}>
          {coefficientStatusLabel(coef)}
          {!degraded && ` · carga manual (${meta.publisher})`}
        </span>
      </div>
    </div>
  );
}

// Celda de valor del índice: editable en la misma tarjeta. Muestra el valor
// manual (o el efectivo si no hay manual, atenuado como referencia). El «×»
// quita un valor manual mal cargado (el automático del mes vuelve a gobernar).
function ValueCell({ month, manual, effective, disabled, onCommit, onClear, ariaLabel }: {
  month: string | null;
  manual: number | null;
  effective: number | null;
  disabled: boolean;
  onCommit: (raw: string) => void;
  onClear?: () => void;
  ariaLabel: string;
}) {
  const [draft, setDraft] = useState<string | null>(null);
  const shown = manual ?? effective;
  return (
    <span className="relative inline-flex items-center">
      <input
        type="text"
        inputMode="decimal"
        disabled={disabled}
        value={draft ?? (shown != null ? fmtIndexValue(shown) : '')}
        placeholder="valor"
        aria-label={ariaLabel}
        title={month
          ? `Valor del índice de ${fmtMonthAr(month)}${manual == null && effective != null ? ' (traído de la serie; editarlo lo fija a mano)' : ''}`
          : 'Elegí primero el mes'}
        onChange={(e) => setDraft(e.target.value)}
        onBlur={(e) => {
          if (draft != null && e.target.value.trim() !== '') onCommit(e.target.value);
          setDraft(null);
        }}
        className={`w-24 rounded-input border border-line-2 bg-inset px-2 py-1 text-right text-ui-sm tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent disabled:opacity-60 ${manual != null && onClear ? 'pr-5' : ''}`}
      />
      {manual != null && onClear && !disabled && (
        <button
          type="button"
          onClick={onClear}
          title="Quitar el valor cargado a mano de este mes (si hay uno automático, vuelve a gobernar)"
          aria-label="Quitar valor manual"
          className="absolute right-1 grid h-3.5 w-3.5 place-items-center rounded text-[9px] leading-none text-faint transition-theme hover:bg-raise hover:text-neg"
        >
          ×
        </button>
      )}
    </span>
  );
}

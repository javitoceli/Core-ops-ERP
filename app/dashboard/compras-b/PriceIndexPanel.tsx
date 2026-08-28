'use client';

// ── PriceIndexPanel — actualización por índice CAC (tarjeta compacta, D) ────
// Tarjeta de cabecera (una de las cuatro de la fila, C): control de sanidad
// del usuario con la fórmula a la vista y el MISMO patrón de interacción para
// los dos extremos (D.2): mes + valor contiguos, alineados (D.1).
//
//   Mes base   [mes][valor]   ← editable; si difiere del COTIZADO (D.3), el
//                                cotizado queda visible como dato fijo atenuado
//   Mes aplicado [mes][valor]
//   = porcentaje GRANDE — con el aviso de atraso al lado (D.5)
//
// Carga manual, sin alternativas. Si falta un valor: guion y motivo — nunca
// «0%». Cambiar cualquier valor recalcula toda la planilla al instante (el
// coeficiente vivo no se persiste). D.6 — botón de consulta que abre la fuente
// en pestaña nueva; la URL es editable y se guarda por organización (mig 077).

import { useMemo, useState } from 'react';
import { parseDecimalAr } from '@/lib/parseDecimalAr';
import { ExternalLink, Pencil } from 'lucide-react';
import AnchoredPopover from '@/components/ui/AnchoredPopover';
import {
  DEFAULT_INDEX_CODE, DEFAULT_INDEX_MODE, DEFAULT_INDEX_CONSULT_URL,
  coefficientComputed, coefficientPct, coefficientStatusLabel,
  fmtMonthAr, indexCodeMeta, mixedSourceLabel,
  monthKey, resolveCoefficient, seriesFor,
  type IndexSourceKind, type PriceIndexPoint,
} from '@/lib/priceIndex';
import type { CaseRow, PriceIndexValueRow } from './types';
import { pctStr, type RunAction, type CaseMutateApi } from './caseShared';
import { savePriceIndexValue, deletePriceIndexValue, setCaseIndexSettings, saveIndexConsultUrl } from './indexActions';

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
  /** D.3 — mes base COTIZADO (del envío de la cotización): dato fijo. */
  quotedBaseMonth: string | null;
  /** D.6 — URL de consulta de la org (null = default en código). */
  consultUrl: string | null;
  /** Congelado = la solicitud ya no admite cambios de indexación. */
  isApproved: boolean;
  onAction: RunAction;
  mutate: CaseMutateApi;
};

export function PriceIndexPanel({ purchaseCase, values, quotedBaseMonth, consultUrl, isApproved, onAction, mutate }: Props) {
  const code = purchaseCase.index_code ?? DEFAULT_INDEX_CODE;
  const mode: IndexSourceKind = purchaseCase.index_mode ?? DEFAULT_INDEX_MODE;
  const meta = indexCodeMeta(code);

  const appliedMonth = purchaseCase.applied_index_month
    ? monthKey(purchaseCase.applied_index_month)
    : monthKey(new Date());
  const baseMonth = purchaseCase.base_index_month ? monthKey(purchaseCase.base_index_month) : null;
  const quoted = quotedBaseMonth ? monthKey(quotedBaseMonth) : null;
  const baseDiffers = quoted != null && baseMonth != null && quoted !== baseMonth;

  // D.6 — URL vigente con reflejo optimista local (dato de org, no del caso).
  const [urlOverride, setUrlOverride] = useState<string | null | undefined>(undefined);
  const [urlPop, setUrlPop] = useState<HTMLElement | null>(null);
  const [urlDraft, setUrlDraft] = useState('');
  const [urlError, setUrlError] = useState<string | null>(null);
  const effectiveUrl = (urlOverride !== undefined ? urlOverride : consultUrl) || DEFAULT_INDEX_CONSULT_URL;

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
  // vuelve a gobernar).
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

  function saveUrl() {
    const next = urlDraft.trim() || null;
    setUrlPop(null);
    setUrlError(null);
    const prev = effectiveUrl;
    setUrlOverride(next);
    void (async () => {
      const r = await saveIndexConsultUrl(next);
      if ('error' in r && r.error) {
        setUrlOverride(prev);
        setUrlError(r.error as string);
      }
    })();
  }

  // D.5 — TODO el estado en un mismo foco: el aviso va al lado del porcentaje.
  const statusSuffix = coef.status === 'ok' ? null : coefficientStatusLabel(coef);

  return (
    <div className="h-full rounded-lg border border-line bg-surface-2 px-4 py-3 flex flex-col gap-1.5">
      <div className="flex items-center gap-1.5">
        <p className="min-w-0 flex-1 truncate text-ui-label text-muted leading-none">
          Actualización por índice {meta.label}
        </p>
        {/* D.6 — consulta de la fuente + edición del enlace (por organización) */}
        <a
          href={effectiveUrl}
          target="_blank"
          rel="noopener noreferrer"
          title={`Consultar el índice en la fuente (pestaña nueva) — ${effectiveUrl}`}
          className="shrink-0 rounded p-0.5 text-faint transition-theme hover:bg-raise hover:text-fg"
        >
          <ExternalLink className="h-3.5 w-3.5" strokeWidth={2} aria-hidden />
          <span className="sr-only">Consultar la fuente del índice</span>
        </a>
        {!isApproved && (
          <button
            type="button"
            onClick={(e) => { setUrlDraft(effectiveUrl); setUrlError(null); setUrlPop(e.currentTarget); }}
            title="Editar el enlace de consulta (se guarda para toda la organización)"
            className="shrink-0 rounded p-0.5 text-faint transition-theme hover:bg-raise hover:text-fg"
          >
            <Pencil className="h-3 w-3" strokeWidth={2} aria-hidden />
            <span className="sr-only">Editar enlace de consulta</span>
          </button>
        )}
      </div>

      {/* C — UNA sola línea horizontal por fila: mes + valor, y el PORCENTAJE
          grande en su PROPIA ZONA a la derecha (columna fija del grid exterior,
          separada por un filete): nunca se cruza con los campos ni con la
          leyenda "cotizado: …", y conserva lugar hasta «+150%» con el estado
          debajo. Las columnas de mes y valor son elásticas (minmax(0,…)) para
          que el ancho de la tarjeta gobierne y no el intrínseco de los inputs. */}
      <div className="grid min-w-0 flex-1 grid-cols-[minmax(0,1fr)_auto] items-center gap-3">
        <div className="grid min-w-0 grid-cols-[auto_minmax(0,1.35fr)_minmax(0,1fr)] items-center gap-x-2 gap-y-1">
          <span className="text-[10px] text-muted">Mes base</span>
          <input
            type="month"
            value={baseMonth ? baseMonth.slice(0, 7) : ''}
            disabled={isApproved}
            onChange={(e) => {
              const v = e.target.value;
              setSettings({ baseIndexMonth: v ? `${v}-01` : null });
            }}
            title="Mes base APLICADO (por defecto, el de la cotización; cambiarlo es un gesto explícito)"
            className="w-full min-w-0 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-[11px] tabular-nums text-fg transition-theme focus:outline-none focus:border-accent disabled:opacity-60"
          />
          <ValueCell
            month={baseMonth}
            manual={manualValueAt(baseMonth)}
            effective={effectiveValueAt(baseMonth)}
            disabled={isApproved || !baseMonth}
            onCommit={(raw) => baseMonth && saveValue(baseMonth, raw, manualValueAt(baseMonth))}
            onClear={baseMonth && !isApproved ? () => removeValue(baseMonth) : undefined}
            ariaLabel="Valor del índice del mes base"
          />
          {/* D.3 — cuando el base aplicado difiere del cotizado, ambos visibles */}
          {baseDiffers && (
            <p className="col-span-3 -mt-0.5 text-[9px] leading-tight text-faint">
              cotizado: {fmtMonthAr(quoted)} <span className="opacity-70">(de la cotización, fijo)</span>
            </p>
          )}
          <span className="text-[10px] text-muted">Mes aplicado</span>
          <input
            type="month"
            value={appliedMonth.slice(0, 7)}
            disabled={isApproved}
            onChange={(e) => {
              const v = e.target.value;
              setSettings({ appliedIndexMonth: v ? `${v}-01` : null });
            }}
            title="Mes al que se actualiza la referencia (escalón mensual)"
            className="w-full min-w-0 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-[11px] tabular-nums text-fg transition-theme focus:outline-none focus:border-accent disabled:opacity-60"
          />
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

        {/* El porcentaje acompaña a los valores; el estado (atraso / falta de
            dato / mezcla de orígenes) queda en el mismo foco, debajo y chico. */}
        <div className="w-[96px] shrink-0 self-center border-l border-line pl-3 text-right">
          <p
            className={`text-2xl font-bold leading-none tabular-nums tracking-ui-tight ${!computed ? 'text-faint' : degraded ? 'text-muted' : pct > 0.05 ? 'text-warn' : pct < -0.05 ? 'text-pos' : 'text-fg'}`}
            title={[
              computed
                ? `Referencia actualizada = congelada × (${coef.appliedPoint ? fmtIndexValue(coef.appliedPoint.value) : '—'} ÷ ${coef.basePoint ? fmtIndexValue(coef.basePoint.value) : '—'})`
                : coefficientStatusLabel(coef),
              mixed ? `Orígenes mezclados: ${mixed} — revisá que sea intencional.` : null,
            ].filter(Boolean).join(' · ')}
          >
            {computed ? signedPct(pct) : '—'}
          </p>
          {(statusSuffix || mixed) && (
            <p className="mt-0.5 max-w-full truncate text-[9px] leading-tight text-warn" title={statusSuffix ?? mixed ?? undefined}>
              {statusSuffix ?? mixed}
            </p>
          )}
        </div>
      </div>
      {urlError && <p className="text-[9px] leading-tight text-neg">{urlError}</p>}

      {urlPop && (
        <AnchoredPopover anchorEl={urlPop} open onClose={() => setUrlPop(null)} minWidth={320} desiredHeight={120}>
          <div className="space-y-1.5 p-2.5">
            <p className="text-[10px] font-semibold text-fg">Enlace de consulta del índice</p>
            <input
              type="url"
              value={urlDraft}
              onChange={(e) => setUrlDraft(e.target.value)}
              placeholder={DEFAULT_INDEX_CONSULT_URL}
              className="w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
            />
            <div className="flex items-center justify-between gap-2">
              <span className="text-[9px] text-faint">Se guarda para toda la organización.</span>
              <div className="flex items-center gap-2">
                <button type="button" onClick={() => setUrlPop(null)} className="text-[10px] text-muted hover:text-fg">Cancelar</button>
                <button
                  type="button"
                  onClick={saveUrl}
                  className="rounded-btn border border-cta-border bg-cta-bg px-2 py-0.5 text-[10px] font-medium text-white hover:brightness-110"
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        </AnchoredPopover>
      )}
    </div>
  );
}

// Celda de valor del índice: editable en la misma tarjeta. Muestra el valor
// manual (o el efectivo si no hay manual, como referencia). El «×» quita un
// valor manual mal cargado (el automático del mes vuelve a gobernar).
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
    <span className="relative inline-flex w-full items-center">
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
        className={`w-full min-w-0 rounded-input border border-line-2 bg-inset py-0.5 pl-2 text-right text-[11px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent disabled:opacity-60 ${manual != null && onClear ? 'pr-6' : 'pr-2'}`}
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

'use client';

// ── PriceIndexPanel — control de indexación de la solicitud (T1) ─────────────
// Tarjeta de cabecera dedicada al índice. Es el CONTROL DE SANIDAD del usuario:
// muestra los dos valores que producen el coeficiente y el porcentaje que sale
// de ellos, de modo que cambiar un valor cambie el porcentaje a la vista.
//
//   índice(mes aplicado) ÷ índice(mes base) = porcentaje
//
// Esta tarjeta GOBIERNA el coeficiente vigente de la solicitud: cambiar código,
// modo, mes base o un valor cargado recalcula EN VIVO toda la planilla (los
// tramos en cotización no persisten coeficiente — A.0.1). Los tramos SELLADOS
// (enviados a aprobación en adelante) no se mueven; por eso cambiar el CÓDIGO
// con tramos sellados bajo otro pide confirmación previa (B.5).
//
// Criterio visual (Design System): una sola tira densa, tokens semánticos, sin
// badges apilados, números tabulares, y el porcentaje como único número grande.
// El porcentaje sólo se muestra cuando el coeficiente se CALCULÓ (B.4): en las
// degradaciones a 1 va un guion — "0%" sería indistinguible de un índice al
// día sin variación.

import { useMemo, useState } from 'react';
import { parseDecimalAr } from '@/lib/parseDecimalAr';
import { CalendarCog, Download, Pencil, Trash2 } from 'lucide-react';
import { Modal } from '@/components/ui/Modal';
import { Button } from '@/components/ui/Button';
import {
  INDEX_CODES, DEFAULT_INDEX_CODE, DEFAULT_INDEX_MODE,
  addMonths, coefficientComputed, coefficientPct, coefficientStatusLabel,
  fmtMonthAr, indexCodeMeta, mixedSourceLabel,
  monthKey, monthsBetween, resolveCoefficient, seriesFor,
  type IndexSourceKind, type PriceIndexPoint,
} from '@/lib/priceIndex';
import type { CaseRow, PriceIndexValueRow, SegmentRow } from './types';
import { pctStr, type RunAction, type CaseMutateApi } from './caseShared';
import {
  savePriceIndexValue, deletePriceIndexValue, setCaseIndexSettings,
  refreshAutoIndexSeries,
} from './indexActions';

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
  /** TRAMOS del caso: la tarjeta cuenta los sellados bajo otro código (B.5). */
  segments: SegmentRow[];
  /** Congelado = la solicitud ya no admite cambios de indexación. */
  isApproved: boolean;
  onAction: RunAction;
  mutate: CaseMutateApi;
};

export function PriceIndexPanel({ purchaseCase, values, segments, isApproved, onAction, mutate }: Props) {
  const [editingBase, setEditingBase] = useState(false);
  const [loadOpen, setLoadOpen] = useState(false);
  // B.5 — código destino pendiente de confirmación (hay tramos sellados bajo otro).
  const [codeConfirm, setCodeConfirm] = useState<string | null>(null);

  // Mes aplicado = mes corriente. Lo que se muestra acá es el coeficiente
  // VIGENTE, el que gobierna los tramos en cotización; los sellados llevan el
  // suyo propio y no se mueven.
  const [appliedMonth] = useState(() => monthKey(new Date()));

  const code = purchaseCase.index_code ?? DEFAULT_INDEX_CODE;
  const mode: IndexSourceKind = purchaseCase.index_mode ?? DEFAULT_INDEX_MODE;
  const meta = indexCodeMeta(code);

  const points = useMemo(() => toPoints(values), [values]);
  const series = useMemo(() => seriesFor(points, code), [points, code]);
  const hasAutoRows = useMemo(() => series.some((p) => p.source === 'auto'), [series]);

  const coef = useMemo(() => resolveCoefficient({
    points, code, baseMonth: purchaseCase.base_index_month, appliedMonth, mode,
  }), [points, code, purchaseCase.base_index_month, appliedMonth, mode]);

  const pct = coefficientPct(coef.coefficient);
  const degraded = coef.status !== 'ok';
  // B.4 — sin cálculo real no hay porcentaje que mostrar.
  const computed = coefficientComputed(coef);
  // B.2 — base y aplicado de orígenes distintos: señal visible, no bloqueo.
  const mixed = mixedSourceLabel(coef);
  const baseMonth = purchaseCase.base_index_month ? monthKey(purchaseCase.base_index_month) : null;

  // B.5 — tramos SELLADOS (coeficiente persistido) bajo un código distinto del
  // destino: el cambio de código pide confirmación indicando cuántos son.
  const sealedUnderOther = (target: string) =>
    segments.filter((s) => s.index_coefficient != null && s.index_code !== target).length;

  const handleCodeChange = (target: string) => {
    if (target === code) return;
    if (sealedUnderOther(target) > 0) setCodeConfirm(target);
    else setSettings({ indexCode: target });
  };

  const setSettings = (patch: Parameters<typeof setCaseIndexSettings>[1]) => {
    onAction(
      () => setCaseIndexSettings(purchaseCase.id, patch),
      () => mutate.patchCase(purchaseCase.id, {
        ...(patch.indexCode !== undefined ? { index_code: patch.indexCode } : {}),
        ...(patch.indexMode !== undefined ? { index_mode: patch.indexMode } : {}),
        ...(patch.baseIndexMonth !== undefined ? {
          base_index_month: patch.baseIndexMonth,
          base_index_month_source: patch.baseIndexMonth ? 'manual' as const : null,
        } : {}),
      }),
    );
  };

  return (
    <div className="mb-3 rounded-lg border border-line bg-surface-2 px-3 py-2.5 flex items-center gap-x-5 gap-y-2 flex-wrap">
      {/* Identidad + selector de código + modo */}
      <div className="flex items-center gap-2">
        <span className="text-ui-label font-semibold uppercase tracking-wider text-muted">Índice</span>
        <select
          value={code}
          disabled={isApproved}
          onChange={(e) => handleCodeChange(e.target.value)}
          className="rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-sm text-fg transition-theme focus:outline-none focus:border-accent disabled:opacity-60"
        >
          {INDEX_CODES.map((m) => (
            <option key={m.code} value={m.code}>{m.label}</option>
          ))}
        </select>
        <div className={`flex items-center rounded border border-line overflow-hidden ${isApproved ? 'opacity-60' : ''}`}>
          <button
            type="button"
            onClick={() => setSettings({ indexMode: 'auto' })}
            disabled={isApproved || !hasAutoRows}
            title={hasAutoRows ? 'Usar el valor traído de la fuente oficial' : (meta.autoNote ?? 'Sin datos automáticos cargados para este índice')}
            className={[
              'text-ui-label font-medium px-2 py-1 transition-theme disabled:opacity-40 disabled:cursor-not-allowed',
              mode === 'auto' ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:bg-row-hover',
            ].join(' ')}
          >
            Auto
          </button>
          <button
            type="button"
            onClick={() => setSettings({ indexMode: 'manual' })}
            disabled={isApproved}
            title="Usar el valor cargado a mano (override)"
            className={[
              'text-ui-label font-medium px-2 py-1 transition-theme disabled:opacity-50 disabled:cursor-not-allowed',
              mode === 'manual' ? 'bg-raise text-fg' : 'bg-surface-2 text-muted hover:bg-row-hover',
            ].join(' ')}
          >
            Manual
          </button>
        </div>
      </div>

      {/* La fórmula a la vista: aplicado ÷ base = porcentaje */}
      <div className="flex items-center gap-3">
        <IndexTerm
          caption="Aplicado"
          month={coef.appliedPoint?.periodMonth ?? appliedMonth}
          value={coef.appliedPoint?.value ?? null}
          alt={coef.alternatePoint}
        />
        <span className="text-ui-sm text-faint">÷</span>
        <div className="flex items-center gap-1">
          <IndexTerm
            caption="Base"
            month={baseMonth}
            value={coef.basePoint?.value ?? null}
          />
          {!isApproved && (
            editingBase ? (
              <input
                type="month"
                autoFocus
                defaultValue={baseMonth ? baseMonth.slice(0, 7) : ''}
                onBlur={() => setEditingBase(false)}
                onChange={(e) => {
                  const v = e.target.value;
                  setSettings({ baseIndexMonth: v ? `${v}-01` : null });
                }}
                className="w-28 rounded-input border border-line-2 bg-inset px-1.5 py-0.5 text-ui-sm tabular-nums text-fg focus:outline-none focus:border-accent"
              />
            ) : (
              <button
                type="button"
                onClick={() => setEditingBase(true)}
                title="Editar el mes base (viene del envío de la cotización al cliente)"
                className="rounded p-1 text-faint hover:bg-raise hover:text-fg transition-theme"
              >
                <Pencil size={13} strokeWidth={2} />
              </button>
            )
          )}
        </div>
        <span className="text-ui-sm text-faint">=</span>
        <div className="leading-none">
          {/* B.4 — el porcentaje sólo existe si el coeficiente se CALCULÓ; en
              las degradaciones a 1 va un guion (el texto de estado dice por qué). */}
          <p className={`text-lg font-semibold tabular-nums ${!computed ? 'text-faint' : degraded ? 'text-muted' : pct > 0.05 ? 'text-warn' : pct < -0.05 ? 'text-pos' : 'text-fg'}`}>
            {computed ? signedPct(pct) : '—'}
          </p>
          {computed && (
            <p className="mt-1 text-ui-label text-faint tabular-nums">
              × {coef.coefficient.toLocaleString('es-AR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}
            </p>
          )}
        </div>
      </div>

      {/* Estado + carga. Un solo texto de estado: al día / atrasado / falta dato.
          B.2 — si base y aplicado salieron de orígenes distintos, se dice cuál
          es cuál (con un manual puesto para neutralizar, ese cociente engaña). */}
      <div className="ml-auto flex items-center gap-3">
        {mixed && (
          <span
            className="text-ui-label text-warn"
            title="El mes base y el mes aplicado se resolvieron de orígenes distintos (auto/manual). El cociente mezcla las dos fuentes — revisá que sea intencional."
          >
            {mixed}
          </span>
        )}
        <span className={`text-ui-label ${degraded ? 'text-warn' : 'text-faint'}`}>
          {coefficientStatusLabel(coef)}
          {!degraded && ` · ${meta.publisher}`}
        </span>
        <Button
          variant="secondary"
          size="sm"
          onClick={() => setLoadOpen(true)}
          title="Cargar o corregir valores del índice"
        >
          <CalendarCog size={14} strokeWidth={2} />
          Cargar índice
        </Button>
      </div>

      {loadOpen && (
        <LoadIndexModal
          code={code}
          meta={meta}
          series={series}
          baseMonth={baseMonth}
          appliedMonth={appliedMonth}
          onClose={() => setLoadOpen(false)}
          onAction={onAction}
          mutate={mutate}
        />
      )}

      {/* B.5 — confirmación previa al cambio de código con tramos sellados bajo
          otro. Aviso puntual sobre una acción explícita, no cartel permanente. */}
      {codeConfirm && (
        <Modal onClose={() => setCodeConfirm(null)} ariaLabel="Confirmar cambio de índice">
          <div className="w-[min(94vw,440px)] rounded-modal border border-line bg-surface shadow-modal">
            <div className="border-b border-line px-4 py-3">
              <h2 className="text-ui-heading font-semibold text-fg">Cambiar el índice de la solicitud</h2>
            </div>
            <div className="px-4 py-3 space-y-1.5">
              <p className="text-ui-sm text-fg">
                {(() => { const n = sealedUnderOther(codeConfirm); return (
                  <>Hay <strong className="tabular-nums">{n}</strong> tramo{n !== 1 ? 's' : ''} sellado{n !== 1 ? 's' : ''} bajo otro índice.</>
                ); })()}
              </p>
              <p className="text-ui-label text-muted">
                Cambiar a {indexCodeMeta(codeConfirm).label} no los recalcula: quedan sellados con su
                coeficiente y marcados en la planilla. Los tramos en cotización pasan a usar el índice nuevo.
              </p>
            </div>
            <div className="flex justify-end gap-2 border-t border-line px-4 py-3">
              <Button variant="secondary" size="sm" onClick={() => setCodeConfirm(null)}>Cancelar</Button>
              <Button
                variant="primary"
                size="sm"
                onClick={() => { const target = codeConfirm; setCodeConfirm(null); setSettings({ indexCode: target }); }}
              >
                Cambiar a {indexCodeMeta(codeConfirm).label}
              </Button>
            </div>
          </div>
        </Modal>
      )}
    </div>
  );
}

// Término de la fórmula: mes arriba (chico) y valor abajo (tabular). Cuando el
// otro origen tiene dato para el mismo mes se muestra atenuado al lado — es el
// "ver los dos números" del modelo, sin duplicar la fila.
function IndexTerm({ caption, month, value, alt }: {
  caption: string;
  month: string | null;
  value: number | null;
  alt?: PriceIndexPoint | null;
}) {
  return (
    <div className="leading-none">
      <p className="text-ui-label text-muted">
        {caption} <span className="tabular-nums text-faint">{fmtMonthAr(month)}</span>
      </p>
      <p className="mt-1 text-ui-sm font-medium tabular-nums text-fg">
        {value != null ? fmtIndexValue(value) : <span className="text-faint">sin dato</span>}
        {alt && (
          <span className="ml-1.5 font-normal text-faint" title={`Valor ${alt.source === 'auto' ? 'automático' : 'manual'} del mismo mes`}>
            ({alt.source === 'auto' ? 'auto' : 'man'} {fmtIndexValue(alt.value)})
          </span>
        )}
      </p>
    </div>
  );
}

// ── Modal de carga de la serie ──────────────────────────────────────────────
// Una fila por mes, del más reciente al más viejo: valor automático (lectura) y
// valor manual (editable). Guardar es optimista; el server reconcilia.

function LoadIndexModal({ code, meta, series, baseMonth, appliedMonth, onClose, onAction, mutate }: {
  code: string;
  meta: ReturnType<typeof indexCodeMeta>;
  series: PriceIndexPoint[];
  baseMonth: string | null;
  appliedMonth: string;
  onClose: () => void;
  onAction: RunAction;
  mutate: CaseMutateApi;
}) {
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  // Ventana de meses: siempre los últimos 12, y desde el mes base si es anterior
  // (con tope de 36 para que la lista no se vuelva ilegible).
  const months = useMemo(() => {
    const span = baseMonth ? Math.min(36, Math.max(12, monthsBetween(baseMonth, appliedMonth) + 1)) : 12;
    return Array.from({ length: span }, (_, i) => addMonths(appliedMonth, -i));
  }, [baseMonth, appliedMonth]);

  const byMonth = useMemo(() => {
    const m = new Map<string, { auto: PriceIndexPoint | null; manual: PriceIndexPoint | null }>();
    for (const p of series) {
      const cur = m.get(p.periodMonth) ?? { auto: null, manual: null };
      if (p.source === 'auto') cur.auto = p; else cur.manual = p;
      m.set(p.periodMonth, cur);
    }
    return m;
  }, [series]);

  const saveMonth = (month: string, raw: string) => {
    const value = parseDecimalAr(raw);
    if (!Number.isFinite(value) || value <= 0) return;
    onAction(
      () => savePriceIndexValue({ indexCode: code, periodMonth: month, value }),
      () => mutate.upsertIndexValues([{
        id: `tmp-idx-${code}-${month}`,
        index_code: code, period_month: month, value,
        source: 'manual', source_ref: null, published_at: null, note: null,
        loaded_at: new Date().toISOString(),
      }]),
    );
    setDrafts((d) => { const n = { ...d }; delete n[month]; return n; });
  };

  const removeMonth = (month: string) => {
    onAction(
      () => deletePriceIndexValue({ indexCode: code, periodMonth: month }),
      () => mutate.removeIndexValue(code, month, 'manual'),
    );
  };

  return (
    <Modal onClose={onClose} ariaLabel={`Cargar índice ${meta.label}`}>
      <div className="w-[min(94vw,560px)] rounded-modal border border-line bg-surface shadow-modal">
        <div className="border-b border-line px-4 py-3">
          <h2 className="text-ui-heading font-semibold text-fg">Cargar índice · {meta.label}</h2>
          <p className="mt-0.5 text-ui-label text-muted">
            Escalón mensual. El valor manual es un override: cargar el mismo número que el mes base anula la indexación (coeficiente 1,00).
          </p>
        </div>

        <div className="flex items-center gap-2 border-b border-line px-4 py-2">
          <Button
            variant="secondary"
            size="sm"
            onClick={() => onAction(() => refreshAutoIndexSeries(code))}
            disabled={meta.loadMode !== 'auto'}
            title={meta.loadMode === 'auto' ? 'Traer la serie desde la fuente oficial' : 'Este índice es de carga manual'}
          >
            <Download size={14} strokeWidth={2} />
            Traer automático
          </Button>
          <span className="text-ui-label text-faint">
            {meta.autoNote ?? `Fuente: ${meta.publisher}`}
          </span>
        </div>

        <div className="max-h-[52vh] overflow-y-auto px-4 py-2">
          <table className="w-full text-ui-sm">
            <colgroup>
              <col className="w-24" /><col className="w-28" /><col /><col className="w-10" />
            </colgroup>
            <thead>
              <tr className="text-ui-label uppercase tracking-wider text-faint">
                <th className="py-1.5 text-left font-medium">Mes</th>
                <th className="py-1.5 text-right font-medium">Automático</th>
                <th className="py-1.5 text-right font-medium">Manual</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {months.map((m) => {
                const row = byMonth.get(m);
                const draft = drafts[m];
                const current = row?.manual ? fmtIndexValue(row.manual.value) : '';
                const isBase = m === baseMonth;
                return (
                  <tr key={m} className={`border-t border-line ${isBase ? 'bg-accent-soft/40' : ''}`}>
                    <td className="py-1.5 tabular-nums text-fg">
                      {fmtMonthAr(m)}
                      {isBase && <span className="ml-1 text-ui-label text-accent-ink">base</span>}
                    </td>
                    <td className="py-1.5 text-right tabular-nums text-muted">
                      {row?.auto ? fmtIndexValue(row.auto.value) : '—'}
                    </td>
                    <td className="py-1.5 text-right">
                      <input
                        type="text"
                        inputMode="decimal"
                        value={draft ?? current}
                        placeholder="—"
                        onChange={(e) => setDrafts((d) => ({ ...d, [m]: e.target.value }))}
                        onBlur={(e) => {
                          const v = e.target.value.trim();
                          if (v === '' || v === current) {
                            setDrafts((d) => { const n = { ...d }; delete n[m]; return n; });
                            return;
                          }
                          saveMonth(m, v);
                        }}
                        onKeyDown={(e) => { if (e.key === 'Enter') e.currentTarget.blur(); }}
                        className="w-28 rounded-input border border-line-2 bg-inset px-2 py-1 text-right tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent"
                      />
                    </td>
                    <td className="py-1.5 text-right">
                      {row?.manual && (
                        <button
                          type="button"
                          onClick={() => removeMonth(m)}
                          title="Quitar el valor manual de este mes"
                          className="rounded p-1 text-faint hover:bg-raise hover:text-neg transition-theme"
                        >
                          <Trash2 size={14} strokeWidth={2} />
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>

        <div className="flex justify-end border-t border-line px-4 py-3">
          <Button variant="secondary" size="sm" onClick={onClose}>Cerrar</Button>
        </div>
      </div>
    </Modal>
  );
}

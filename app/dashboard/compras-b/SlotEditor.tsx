'use client';

import { useState } from 'react';
import { Lock } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import type { CaseLineRow, SupplierLite, QuoteOptionRow, SelectionRow } from './types';
import {
  fmt, fmtUsd, pctStr, usdTag, netUsdUnit, effectiveNetArs, effectiveRate,
  rateSourceLabel, REASON_LABEL,
} from './caseShared';

// Variante compacta de IN/SEL (lib/ui-classes) para el form denso del slot:
// superficie hundida + texto del tema en los 3 temas (nunca inputs sin fondo,
// que en oscuro rinden globo claro con texto claro ilegible).
const IN_S = 'w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg placeholder:text-faint transition-theme focus:outline-none focus:border-accent';
const SEL_S = 'w-full rounded-input border border-line-2 bg-inset px-1.5 py-1 text-[11px] text-fg transition-theme focus:outline-none focus:border-accent';

export function SlotEditor(props: {
  slot: number;
  option: QuoteOptionRow | undefined;
  line: CaseLineRow;
  suppliers: SupplierLite[];
  caseId: string;
  isSelected: boolean;
  isPending: boolean;
  lockedCase: boolean;
  minNet: number;
  onSelect: (reason: string | null, reasonText: string | null, fixed: boolean) => void;
  onSave: (payload: {
    supplierId?: string | null; supplierName?: string; brand?: string; altBrand?: string;
    currency: 'ARS' | 'USD'; unitPrice: number; discountPct: number;
    usdRate?: number | null; usdRateSource?: 'auto' | 'manual' | null;
    leadTimeDays?: number | null; availability?: string; notes?: string; priceDate?: string;
  }) => void;
  onDelete: (id: string) => void;
  currentSelection: SelectionRow | undefined;
  onClose?: () => void;
  globalUsdRate: number | null;
  globalUsdMode: 'auto' | 'manual';
}) {
  const { slot, option, line, suppliers, isSelected, isPending, lockedCase, minNet, onSelect, onSave, onDelete, currentSelection, onClose, globalUsdRate, globalUsdMode } = props;

  const [supplierId, setSupplierId] = useState(option?.supplier_id ?? '');
  const [supplierName, setSupplierName] = useState(option?.supplier_name_snapshot ?? '');
  const [brand, setBrand] = useState(option?.brand ?? '');
  const [altBrand, setAltBrand] = useState(option?.alt_brand ?? '');
  const [currency, setCurrency] = useState<'ARS' | 'USD'>(option?.currency ?? 'ARS');
  const [unitPrice, setUnitPrice] = useState(String(option?.unit_price ?? ''));
  const [discount, setDiscount] = useState(String(option?.discount_pct ?? '0'));
  // Override puntual = se guardó explícitamente con source='manual'.
  // Si la opción no existe o usa source='auto', sigue al global vivo (no override).
  // (V1.5 fix) Antes se inferìa por diferencia numérica → falsos especiales
  // cuando el global cambiaba después de un save. Ahora se usa la señal explícita.
  const initialOverride = option?.currency === 'USD' && option?.usd_rate_source === 'manual';
  const [usdOverride, setUsdOverride] = useState<boolean>(initialOverride);
  const [usdRate, setUsdRate] = useState(
    String((initialOverride ? option?.usd_rate : globalUsdRate) ?? '')
  );
  const [leadDays, setLeadDays] = useState(String(option?.lead_time_days ?? ''));
  // Disponibilidad = SWITCH "Stock" (un click, sin tipeo): ON = hay stock (el
  // plazo dice en cuánto lo entregan; 0 = mismo día); OFF + plazo = sin stock
  // inmediato (fabricación/espera). Persiste en la columna text existente
  // ('stock' | null) — compat con datos viejos de texto libre.
  const [hasStock, setHasStock] = useState(
    (option?.availability ?? '').trim().toLowerCase().startsWith('stock')
  );
  const [notes, setNotes] = useState(option?.notes ?? '');

  const [showReason, setShowReason] = useState(false);
  const [reason, setReason] = useState<string>('');
  const [reasonText, setReasonText] = useState('');

  function handleSave() {
    const up = parseFloat(unitPrice) || 0;
    const dc = parseFloat(discount) || 0;
    // V1.5 — semántica explícita:
    // - usdOverride=true  → source='manual' (ignora el global, usa el rate puntual)
    // - usdOverride=false → source='auto'   (sigue al global vivo). Persistimos
    //   el global vigente como snapshot en usd_rate; el display siempre recalcula
    //   con el global vigente al render.
    let savedRate: number | null = null;
    let savedSource: 'auto' | 'manual' | null = null;
    if (currency === 'USD') {
      if (usdOverride) {
        savedRate = parseFloat(usdRate) || null;
        savedSource = 'manual';
      } else {
        savedRate = globalUsdRate;
        savedSource = 'auto';
      }
    }
    onSave({
      supplierId: supplierId || null,
      supplierName: supplierId ? suppliers.find((s) => s.id === supplierId)?.name : supplierName,
      brand, altBrand, currency,
      unitPrice: up, discountPct: dc,
      usdRate: savedRate,
      usdRateSource: savedSource,
      leadTimeDays: leadDays ? parseInt(leadDays, 10) : null,
      availability: hasStock ? 'stock' : '',
      notes,
    });
  }

  function handleSelectClick() {
    if (!option) return;
    const eff = effectiveNetArs(option, globalUsdRate);
    if (eff > 0 && minNet > 0 && eff > minNet * 1.001) {
      // No es el menor → pedir motivo
      setShowReason(true);
      return;
    }
    onSelect(null, null, false);
  }

  function confirmReason() {
    onSelect(reason || null, reasonText || null, true);
    setShowReason(false);
    setReason(''); setReasonText('');
  }

  const diffVsCotizado = option ? effectiveNetArs(option, globalUsdRate) - (line.ref_unit_price_ars ?? 0) : 0;
  const diffPct = option && (line.ref_unit_price_ars ?? 0) > 0
    ? (diffVsCotizado / (line.ref_unit_price_ars ?? 1)) * 100 : 0;

  function handleCancelReason() {
    setShowReason(false);
    setReason(''); setReasonText('');
    // No mutar selection acá: si el usuario cancela, no se fija nada.
    // Si la selección previa estaba fijada, sigue como estaba.
  }

  return (
    <div className={[
      'rounded border px-3 py-2 text-[11px]',
      isSelected ? 'border-accent bg-accent-soft' : 'border-line bg-surface-2',
    ].join(' ')}>
      <div className="flex items-center justify-between mb-1.5 flex-wrap gap-2">
        <div className="flex items-center gap-2 min-w-0">
          <span className="text-[10px] font-semibold text-info shrink-0">
            ▸ Editando Proveedor {slot}
          </span>
          <span className="text-[10px] text-muted truncate max-w-[400px]" title={line.designation}>
            — {line.designation}
          </span>
          {line.brand_locked && line.brand && (
            <span
              className="inline-flex shrink-0 items-center gap-1 rounded-chip bg-info-violet-soft px-1.5 py-0.5 text-[9px] font-medium text-info-violet"
              title="La cotización exige esta marca — cargar un reemplazo es una acción consciente"
            >
              <Lock className="h-3 w-3" strokeWidth={2} aria-hidden />
              Marca exigida: {line.brand}
            </span>
          )}
          {option && minNet > 0 && effectiveNetArs(option, globalUsdRate) === minNet && (
            <span className="text-[9px] bg-accent-soft text-accent-ink rounded px-1 py-0.5 shrink-0">Menor</span>
          )}
        </div>
        <div className="flex items-center gap-2">
          {option && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={handleSelectClick}
              className={[
                'text-[10px] font-medium rounded px-2 py-0.5 transition-theme',
                isSelected
                  ? 'bg-accent-deep text-white'
                  : 'bg-raise hover:brightness-110 text-fg',
              ].join(' ')}
            >
              {isSelected ? '✓ Seleccionado' : 'Seleccionar'}
            </button>
          )}
          {option && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => option && onDelete(option.id)}
              className="text-[10px] text-neg hover:brightness-110"
            >
              Eliminar
            </button>
          )}
          {onClose && (
            <button
              type="button"
              onClick={onClose}
              className="text-[11px] text-faint hover:text-fg"
            >
              Cerrar ✕
            </button>
          )}
        </div>
      </div>

      {showReason && (
        <div className="rounded bg-warn-soft border border-warn px-2 py-2 mb-2">
          <p className="text-[10px] font-semibold text-warn mb-1">Motivo (no es el menor precio)</p>
          <select
            value={reason}
            onChange={(e) => setReason(e.target.value)}
            className={`${SEL_S} mb-1.5`}
          >
            <option value="">— elegí motivo —</option>
            {Object.entries(REASON_LABEL).map(([k, v]) => <option key={k} value={k}>{v}</option>)}
          </select>
          <input
            type="text" value={reasonText}
            onChange={(e) => setReasonText(e.target.value)}
            placeholder="Detalle (opcional)"
            className={`${IN_S} mb-1.5`}
          />
          <div className="flex gap-2">
            <button onClick={confirmReason} disabled={!reason} className="rounded bg-warn hover:brightness-110 disabled:opacity-50 text-white text-[10px] font-medium px-2 py-0.5">Confirmar fijación</button>
            <button onClick={handleCancelReason} className="text-[10px] text-muted hover:text-fg">Cancelar</button>
          </div>
        </div>
      )}

      {/* Inputs de la opción */}
      <div className="grid grid-cols-2 md:grid-cols-6 gap-2">
        <div className="col-span-2">
          <label className="text-[9px] text-faint block">Proveedor</label>
          <select
            value={supplierId}
            onChange={(e) => { setSupplierId(e.target.value); const s = suppliers.find((x) => x.id === e.target.value); if (s) setSupplierName(s.name); }}
            className={SEL_S}
          >
            <option value="">— libre —</option>
            {suppliers.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
          </select>
          {!supplierId && (
            <input
              type="text" value={supplierName} onChange={(e) => setSupplierName(e.target.value)}
              placeholder="Proveedor (texto libre)"
              className={`${IN_S} mt-0.5`}
            />
          )}
        </div>
        <div>
          <label className="text-[9px] text-faint block">
            Marca {line.brand && (
              <span className={line.brand_locked ? 'text-info-violet' : 'text-muted'}>
                ({line.brand_locked ? 'exigida' : 'cot.'}: {line.brand})
              </span>
            )}
          </label>
          <input
            value={brand} onChange={(e) => setBrand(e.target.value)}
            placeholder={line.brand ?? ''}
            className={IN_S}
          />
        </div>
        <div>
          <label className={`text-[9px] block ${line.brand_locked ? 'text-warn' : 'text-faint'}`}>
            Reemplazo{line.brand_locked ? ' (marca exigida)' : ''}
          </label>
          <input
            value={altBrand} onChange={(e) => setAltBrand(e.target.value)}
            placeholder={line.brand ? `si ofrece otra marca` : ''}
            title={line.brand_locked ? 'Reemplaza una marca exigida por cotización — queda señalizado en la planilla' : undefined}
            className={line.brand_locked && altBrand.trim() ? `${IN_S} border-warn` : IN_S}
          />
        </div>
        <div>
          <label className="text-[9px] text-faint block">Moneda</label>
          <select value={currency} onChange={(e) => setCurrency(e.target.value as 'ARS' | 'USD')} className={SEL_S}>
            <option value="ARS">ARS</option><option value="USD">USD</option>
          </select>
        </div>
        <div>
          <label className="text-[9px] text-faint block">Precio unit.</label>
          <input value={unitPrice} onChange={(e) => setUnitPrice(e.target.value)} inputMode="decimal" className={`${IN_S} text-right`} />
        </div>
        <div>
          <label className="text-[9px] text-faint block">Desc. %</label>
          <input value={discount} onChange={(e) => setDiscount(e.target.value)} inputMode="decimal" className={`${IN_S} text-right`} />
        </div>
        {currency === 'USD' && (
          <div className="col-span-2 md:col-span-3 rounded border border-info bg-info-soft px-2 py-1.5">
            {!usdOverride ? (
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] text-fg">
                  Usa dólar global:{' '}
                  <span className="font-semibold tabular-nums">
                    ${globalUsdRate != null ? globalUsdRate.toLocaleString('es-AR') : '—'}
                  </span>{' '}
                  <span className="text-faint">({globalUsdMode})</span>
                </span>
                <button
                  type="button"
                  onClick={() => setUsdOverride(true)}
                  className="text-[10px] text-info hover:brightness-110 underline"
                >
                  Usar dólar especial para este ítem
                </button>
              </div>
            ) : (
              <div className="flex items-center gap-2 flex-wrap">
                <span className="text-[10px] font-semibold text-warn shrink-0">USD especial</span>
                <input
                  value={usdRate}
                  onChange={(e) => setUsdRate(e.target.value)}
                  inputMode="decimal"
                  placeholder="rate puntual"
                  className="w-24 rounded-input border border-warn bg-inset px-1.5 py-1 text-[11px] text-right tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => { setUsdOverride(false); setUsdRate(String(globalUsdRate ?? '')); }}
                  className="text-[10px] text-muted hover:text-fg underline"
                >
                  Volver al global (${globalUsdRate != null ? globalUsdRate.toLocaleString('es-AR') : '—'})
                </button>
              </div>
            )}
          </div>
        )}
        <div>
          <label className="text-[9px] text-faint block">Plazo (días)</label>
          <input value={leadDays} onChange={(e) => setLeadDays(e.target.value)} inputMode="numeric" className={`${IN_S} text-right`} />
        </div>
        <div>
          <label className="text-[9px] text-faint block">Stock</label>
          <div className="flex items-center h-[26px]">
            <Switch
              checked={hasStock}
              onChange={setHasStock}
              label={hasStock ? 'hay stock' : 'sin stock'}
              title={hasStock
                ? 'Hay stock — el plazo indica en cuánto lo entregan (0 = mismo día)'
                : 'Sin stock inmediato — el plazo indica la espera (fabricación/pedido)'}
            />
          </div>
        </div>
        <div className="col-span-2 md:col-span-3">
          <label className="text-[9px] text-faint block">Observación</label>
          <input value={notes} onChange={(e) => setNotes(e.target.value)} className={IN_S} />
        </div>
      </div>

      <div className="flex items-center justify-between mt-2 flex-wrap gap-2">
        <div className="text-[10px] text-muted tabular-nums">
          {option && (
            <>
              Neto ARS: <span className="font-medium text-fg">{fmt(effectiveNetArs(option, globalUsdRate))}</span>
              {option.currency === 'USD' && (
                <span
                  className="ml-1.5 text-faint"
                  title={`Bruto: ${fmtUsd(option.unit_price)} USD · Desc: ${option.discount_pct ?? 0}% · Neto: ${fmtUsd(netUsdUnit(option))} USD`}
                >
                  ({usdTag(netUsdUnit(option))}{(() => {
                    const r = effectiveRate(option, globalUsdRate);
                    return r != null ? ` @ ${r} ${rateSourceLabel(option, globalUsdMode)}` : '';
                  })()})
                </span>
              )}
              {(line.ref_unit_price_ars ?? 0) > 0 && (
                <span className={`ml-2 ${diffVsCotizado < 0 ? 'text-accent-ink' : diffVsCotizado > 0 ? 'text-neg' : ''}`}>
                  {diffVsCotizado > 0 ? '+' : ''}{fmt(diffVsCotizado)} ({pctStr(diffPct)} vs cot.)
                </span>
              )}
            </>
          )}
        </div>
        <button
          type="button"
          disabled={isPending || lockedCase}
          onClick={handleSave}
          className="rounded-btn border border-cta-border bg-cta-bg hover:brightness-110 disabled:opacity-50 text-white text-[10px] font-medium px-2.5 py-0.5"
        >
          {option ? 'Guardar cambios' : 'Cargar opción'}
        </button>
      </div>

      {/* Si esta opción está seleccionada y fijada, mostrarla */}
      {isSelected && currentSelection?.fixed_manually && currentSelection.reason && (
        <div className="mt-1.5 text-[10px] text-warn">
          Fijada manualmente — {REASON_LABEL[currentSelection.reason]}
          {currentSelection.reason_text && <> · {currentSelection.reason_text}</>}
        </div>
      )}
    </div>
  );
}

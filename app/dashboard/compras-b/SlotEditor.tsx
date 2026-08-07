'use client';

import { useEffect, useRef, useState } from 'react';
import { Lock } from 'lucide-react';
import { Switch } from '@/components/ui/Switch';
import { netPriceArs } from '@/lib/money';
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

// ── C1 — borradores del slot EN MEMORIA (por línea+slot) ────────────────────
// Si el usuario navega (o minimiza el editor) con un slot a medio cargar, lo
// tipeado NO se pierde: el borrador vive en este Map a nivel módulo (sobrevive
// al desmontaje del editor y a la navegación in-app) hasta que se guarda o se
// descarta explícitamente. Guardar sigue siendo sólo con el botón.
type SlotDraft = {
  supplierId: string; supplierName: string; brand: string; altBrand: string;
  useReplacement: boolean; currency: 'ARS' | 'USD'; unitPrice: string;
  discount: string; usdOverride: boolean; usdRate: string; leadDays: string;
  hasStock: boolean; notes: string;
};
const slotDrafts = new Map<string, SlotDraft>();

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
  const { slot, option, line, suppliers, caseId, isSelected, isPending, lockedCase, minNet, onSave, onDelete, currentSelection, onClose, globalUsdRate, globalUsdMode } = props;

  // Á3.5 — marca patrón Compras A: sin candado hay UN solo campo, prellenado
  // con la marca cotizada (cambiarla es normal, sin señal). Con candado el
  // campo queda BLOQUEADO en la exigida y el reemplazo se habilita explícito.
  const lockedBrand = !!(line.brand_locked && line.brand);

  // C1 — valores base derivados de la opción guardada (fuente de reset).
  // Override puntual USD = se guardó explícitamente con source='manual'
  // (V1.5: señal explícita, no inferencia numérica).
  const initialOverride = option?.currency === 'USD' && option?.usd_rate_source === 'manual';
  function fromOption(): SlotDraft {
    return {
      supplierId: option?.supplier_id ?? '',
      supplierName: option?.supplier_name_snapshot ?? '',
      brand: option?.brand ?? (line.brand ?? ''),
      altBrand: option?.alt_brand ?? '',
      useReplacement: !!option?.alt_brand,
      currency: option?.currency ?? 'ARS',
      unitPrice: String(option?.unit_price ?? ''),
      discount: String(option?.discount_pct ?? '0'),
      usdOverride: initialOverride,
      usdRate: String((initialOverride ? option?.usd_rate : globalUsdRate) ?? ''),
      leadDays: String(option?.lead_time_days ?? ''),
      // Disponibilidad = SWITCH "Stock" ('stock' | null en la columna text).
      hasStock: (option?.availability ?? '').trim().toLowerCase().startsWith('stock'),
      notes: option?.notes ?? '',
    };
  }

  // C1 — si hay borrador en memoria para esta línea+slot, se restaura.
  const draftKey = `${caseId}|${line.id}|${slot}`;
  const [hasDraft, setHasDraft] = useState(() => slotDrafts.has(draftKey));
  const init: SlotDraft = slotDrafts.get(draftKey) ?? fromOption();

  const [supplierId, setSupplierId] = useState(init.supplierId);
  const [supplierName, setSupplierName] = useState(init.supplierName);
  const [brand, setBrand] = useState(init.brand);
  const [altBrand, setAltBrand] = useState(init.altBrand);
  const [useReplacement, setUseReplacement] = useState(init.useReplacement);
  const [currency, setCurrency] = useState<'ARS' | 'USD'>(init.currency);
  const [unitPrice, setUnitPrice] = useState(init.unitPrice);
  const [discount, setDiscount] = useState(init.discount);
  const [usdOverride, setUsdOverride] = useState<boolean>(init.usdOverride);
  const [usdRate, setUsdRate] = useState(init.usdRate);
  const [leadDays, setLeadDays] = useState(init.leadDays);
  const [hasStock, setHasStock] = useState(init.hasStock);
  const [notes, setNotes] = useState(init.notes);

  // C1 — write-through del borrador: cualquier cambio del usuario lo persiste
  // en memoria (el primer render no escribe — abrir sin tocar no crea borrador;
  // tras "descartar" se re-arma para que el próximo tipeo vuelva a guardar).
  const draftArmedRef = useRef(false);
  useEffect(() => {
    if (!draftArmedRef.current) { draftArmedRef.current = true; return; }
    slotDrafts.set(draftKey, {
      supplierId, supplierName, brand, altBrand, useReplacement, currency,
      unitPrice, discount, usdOverride, usdRate, leadDays, hasStock, notes,
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [supplierId, supplierName, brand, altBrand, useReplacement, currency,
    unitPrice, discount, usdOverride, usdRate, leadDays, hasStock, notes]);

  // C1 — descartar el borrador explícitamente: vuelve a los valores guardados.
  function discardDraft() {
    slotDrafts.delete(draftKey);
    setHasDraft(false);
    draftArmedRef.current = false; // el reset de abajo no debe re-crear el borrador
    const base = fromOption();
    setSupplierId(base.supplierId);
    setSupplierName(base.supplierName);
    setBrand(base.brand);
    setAltBrand(base.altBrand);
    setUseReplacement(base.useReplacement);
    setCurrency(base.currency);
    setUnitPrice(base.unitPrice);
    setDiscount(base.discount);
    setUsdOverride(base.usdOverride);
    setUsdRate(base.usdRate);
    setLeadDays(base.leadDays);
    setHasStock(base.hasStock);
    setNotes(base.notes);
  }

  function handleSave() {
    // C1 — guardar consume el borrador (el ciclo del borrador termina acá).
    slotDrafts.delete(draftKey);
    setHasDraft(false);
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
      // Á3.5 — con marca exigida el campo va bloqueado (no se puede tipear
      // encima y guardar sin señal): brand = la exigida; el reemplazo sólo
      // existe si el checkbox lo habilitó. Sin candado: un solo campo, sin alt.
      brand: lockedBrand ? (line.brand ?? '') : brand,
      altBrand: lockedBrand && useReplacement ? altBrand : '',
      currency,
      unitPrice: up, discountPct: dc,
      usdRate: savedRate,
      usdRateSource: savedSource,
      leadTimeDays: leadDays ? parseInt(leadDays, 10) : null,
      availability: hasStock ? 'stock' : '',
      notes,
    });
  }

  const diffVsCotizado = option ? effectiveNetArs(option, globalUsdRate) - (line.ref_unit_price_ars ?? 0) : 0;
  const diffPct = option && (line.ref_unit_price_ars ?? 0) > 0
    ? (diffVsCotizado / (line.ref_unit_price_ars ?? 1)) * 100 : 0;

  // Á3.5 — neto c/descuento EN VIVO desde el estado del form (no la opción
  // guardada): en la moneda cargada (misma fórmula única netUsdUnit, §7) + ARS
  // derivado por lib/money.
  const liveUp = parseFloat(unitPrice) || 0;
  const liveDc = parseFloat(discount) || 0;
  const liveNetOrig = netUsdUnit({ unit_price: liveUp, discount_pct: liveDc });
  const liveRateForm = currency === 'USD'
    ? (usdOverride ? (parseFloat(usdRate) || null) : globalUsdRate)
    : null;
  const liveNetArs: number | null = currency === 'USD' && liveRateForm == null
    ? null
    : netPriceArs({ unitPrice: liveUp, discountPct: liveDc, currency, usdRate: liveRateForm });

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
          {/* A1 — el form queda SOLO para cargar datos: seleccionar/fijar vive
              en el toggle del slot (la selección con toggle ES el fijado). */}
          {hasDraft && (
            <span className="inline-flex items-center gap-1.5 text-[9px] text-warn" title="Se restauró lo tipeado sin guardar de este proveedor">
              borrador sin guardar
              <button
                type="button"
                onClick={discardDraft}
                className="underline hover:brightness-110"
                title="Descartar el borrador y volver a los valores guardados"
              >
                descartar
              </button>
            </span>
          )}
          {option && (
            <button
              type="button"
              disabled={isPending || lockedCase}
              onClick={() => {
                if (!option) return;
                slotDrafts.delete(draftKey);
                setHasDraft(false);
                onDelete(option.id);
              }}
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
        {lockedBrand ? (
          <>
            {/* Á3.5 — marca exigida: campo BLOQUEADO (no se puede tipear encima)
                + checkbox explícito para habilitar un reemplazo. */}
            <div>
              <label className="text-[9px] block text-info-violet">Marca (exigida)</label>
              <input
                value={line.brand ?? ''} readOnly
                title="Marca exigida por la cotización"
                className={`${IN_S} cursor-not-allowed bg-raise text-muted`}
              />
              <label className="mt-0.5 flex cursor-pointer items-center gap-1 text-[9px] text-warn">
                <input
                  type="checkbox"
                  checked={useReplacement}
                  onChange={(e) => { setUseReplacement(e.target.checked); if (!e.target.checked) setAltBrand(''); }}
                  className="h-3 w-3 accent-warn"
                />
                Usar otra marca de reemplazo
              </label>
            </div>
            {useReplacement && (
              <div>
                <label className="text-[9px] block text-warn">Marca de reemplazo</label>
                <input
                  value={altBrand} onChange={(e) => setAltBrand(e.target.value)}
                  autoFocus placeholder="marca nueva"
                  title="Reemplaza una marca exigida por cotización — queda señalizado en la planilla"
                  className={`${IN_S} border-warn`}
                />
              </div>
            )}
          </>
        ) : (
          // Á3.5 — sin candado: UN solo campo, prellenado con la cotizada y
          // editable directamente (cambiar la marca es normal: sin chip ni señal).
          <div>
            <label className="text-[9px] text-faint block">
              Marca{line.brand && <span className="text-muted"> (cot.: {line.brand})</span>}
            </label>
            <input
              value={brand} onChange={(e) => setBrand(e.target.value)}
              placeholder={line.brand ? `(cot.: ${line.brand})` : ''}
              className={IN_S}
            />
          </div>
        )}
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
        {/* Á3.5 — DATA-BOX no editable: neto c/descuento EN VIVO desde el form
            (moneda cargada + ARS derivado por lib/money). */}
        <div>
          <label className="text-[9px] text-faint block">Neto c/desc.</label>
          <div
            className="rounded-input border border-line-2 bg-raise px-1.5 py-1 text-right text-[11px] tabular-nums text-fg"
            title="Precio unitario neto con el descuento aplicado"
          >
            {currency === 'USD' ? (
              <>
                <span className="font-medium">{usdTag(liveNetOrig)}</span>
                <span className="ml-1 text-[9px] text-faint">
                  {liveNetArs != null ? `≈ ${fmt(liveNetArs)}` : '≈ —'}
                </span>
              </>
            ) : (
              <span className="font-medium">{fmt(liveNetArs ?? 0)}</span>
            )}
          </div>
        </div>
        {currency === 'USD' && (
          // Á3.5 — aviso de dólar COMPACTO (una línea chica al lado del data-box);
          // el override "especial" se abre acá mismo sin ocupar un banner.
          <div className="col-span-2 md:col-span-2 flex items-end">
            {!usdOverride ? (
              <p className="pb-1 text-[9px] leading-tight text-muted">
                dólar global{' '}
                <span className="font-semibold tabular-nums text-fg">
                  ${globalUsdRate != null ? globalUsdRate.toLocaleString('es-AR') : '—'}
                </span>{' '}
                <span className="text-faint">({globalUsdMode})</span>
                {' · '}
                <button
                  type="button"
                  onClick={() => setUsdOverride(true)}
                  className="text-info underline hover:brightness-110"
                >
                  usar especial
                </button>
              </p>
            ) : (
              <div className="flex flex-wrap items-center gap-1.5 pb-0.5">
                <span className="shrink-0 text-[9px] font-semibold text-warn">USD especial</span>
                <input
                  value={usdRate}
                  onChange={(e) => setUsdRate(e.target.value)}
                  inputMode="decimal"
                  placeholder="rate puntual"
                  className="w-20 rounded-input border border-warn bg-inset px-1.5 py-0.5 text-right text-[11px] tabular-nums text-fg placeholder:text-faint transition-theme focus:outline-none"
                />
                <button
                  type="button"
                  onClick={() => { setUsdOverride(false); setUsdRate(String(globalUsdRate ?? '')); }}
                  className="text-[9px] text-muted underline hover:text-fg"
                >
                  volver al global (${globalUsdRate != null ? globalUsdRate.toLocaleString('es-AR') : '—'})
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

      {/* Si esta opción está seleccionada y fijada, mostrarla (motivo opcional) */}
      {isSelected && currentSelection?.fixed_manually && (
        <div className="mt-1.5 text-[10px] text-warn">
          Fijada manualmente
          {currentSelection.reason && <> — {REASON_LABEL[currentSelection.reason]}</>}
          {currentSelection.reason_text && <> · {currentSelection.reason_text}</>}
        </div>
      )}
    </div>
  );
}

'use client';

import { useMemo, useRef, useState } from 'react';
import { Plus, Search, X } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import { BrandSelectorInline, type CatalogData, type NewItemFields, type OfficialOption } from './SubcategoryComputeSection';

type CatalogItem = CatalogData['items'][number];

const FLD =
  'rounded-input border border-line-2 bg-inset px-2 py-1 text-ui-base text-fg placeholder:text-faint focus:border-accent focus:outline-none';

export default function ComputeOmnibar({
  catalogData,
  onAdd,
  disabled,
}: {
  catalogData: CatalogData | null;
  onAdd: (catalogItemId: string, fields: NewItemFields) => Promise<{ ok?: boolean; error?: string }>;
  disabled?: boolean;
}) {
  const [q, setQ] = useState('');
  const [openList, setOpenList] = useState(false);
  const [picked, setPicked] = useState<CatalogItem | null>(null);
  // B17 — info del ítem visible/editable al elegir (igual que la add-row, menos familia).
  const [qty, setQty] = useState('1');
  const [brand, setBrand] = useState('');
  const [unit, setUnit] = useState('');
  const [price, setPrice] = useState('');
  // Pin oficial actual (se rompe al editar manualmente marca/precio) + última
  // opción oficial aplicada (para detectar derivación, igual que handleUnifiedAdd).
  const [supplierPriceId, setSupplierPriceId] = useState<string | null>(null);
  const [lastOfficialPickId, setLastOfficialPickId] = useState<string | null>(null);
  const [recipeId, setRecipeId] = useState<string | null>(null);
  const [pending, setPending] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  const isComposite = picked?.kind === 'composite';

  const recipesByComposite = catalogData?.recipesByComposite ?? {};
  function isCompositeSelectable(i: { id: string; kind?: 'simple' | 'composite' }) {
    if (i.kind !== 'composite') return true;
    return (recipesByComposite[i.id]?.length ?? 0) > 0;
  }

  const matches = useMemo(() => {
    if (!catalogData || q.trim().length < 2) return [];
    // C3 — mostrar TODOS los matches del catálogo (el desplegable scrollea).
    // Cuanto más preciso el término, menos resultados. Cap alto sólo como
    // guarda anti-render-masivo, no como límite funcional.
    return catalogData.items
      .filter(isCompositeSelectable)
      .filter((i) => matchesQuery(i.designation, q))
      .slice(0, 200);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogData, q]);

  // C4 — opciones oficiales del ítem simple elegido (para elegir marca, no
  // auto-fijar la más barata).
  const brandOptions: OfficialOption[] = picked && picked.kind !== 'composite'
    ? (catalogData?.officialOptionsByCatalogId?.[picked.id] ?? [])
    : [];

  // Precarga marca/unidad/precio igual que handleItemChange de la add-row.
  function pick(item: CatalogItem) {
    if (!catalogData) return;
    setPicked(item);
    setOpenList(false);
    setQ(item.designation);
    setQty('1');
    setUnit(item.unit_id ? (catalogData.unitMap[item.unit_id] ?? '') : '');

    if (item.kind === 'composite') {
      const recipes = catalogData.recipesByComposite?.[item.id] ?? [];
      const def = recipes.find((r) => r.is_default) ?? recipes[0] ?? null;
      const total = def ? (catalogData.recipePricesById?.[def.id]?.total ?? null) : null;
      setRecipeId(def?.id ?? null);
      setBrand(def?.name ?? '');
      setPrice(total != null ? String(Math.round(total)) : '');
      setSupplierPriceId(null);
      setLastOfficialPickId(null);
    } else {
      setRecipeId(null);
      const options = catalogData.officialOptionsByCatalogId?.[item.id] ?? [];
      if (options.length > 0) {
        const cheapest = options[0];
        setBrand(cheapest.brand ?? '');
        setPrice(String(Math.round(cheapest.per_base_ars)));
        setSupplierPriceId(cheapest.id);
        setLastOfficialPickId(cheapest.id);
      } else {
        const bp = catalogData.bestPrices[item.id];
        setBrand(bp?.brand ?? '');
        setPrice(
          bp && bp.net_price != null
            ? String(bp.currency === 'USD' && bp.usd_rate ? Math.round(bp.net_price * bp.usd_rate) : Math.round(bp.net_price))
            : '',
        );
        setSupplierPriceId(null);
        setLastOfficialPickId(null);
      }
    }
    setTimeout(() => qtyRef.current?.focus(), 0);
  }

  function reset() {
    setPicked(null); setQ(''); setQty('1');
    setBrand(''); setUnit(''); setPrice('');
    setSupplierPriceId(null); setLastOfficialPickId(null); setRecipeId(null);
  }

  async function commit() {
    if (pending) return;
    setError(null);
    if (!picked || !catalogData) { setError('Elegí un ítem de la lista'); return; }
    const item = picked;
    const qtyNum = parseFloat((qty || '1').replace(',', '.'));
    const priceNum = price === '' ? null : parseFloat(price.replace(',', '.'));

    // Derivación (igual que la add-row): si partió de una opción oficial y la
    // editó manualmente (rompió el pin), se manda como variante derivada.
    const isDerived = !isComposite && !supplierPriceId && !!lastOfficialPickId;

    const fields: NewItemFields = {
      free_description: item.designation,
      family_code: item.family_id
        ? (catalogData.families.find((f) => f.id === item.family_id)?.name ?? null)
        : null,
      brand: brand || null,
      unit_symbol: unit || null,
      quantity_base: Number.isFinite(qtyNum) ? qtyNum : 0,
      unit_price: priceNum != null && Number.isFinite(priceNum) ? priceNum : null,
      notes: null,
      catalog_item_id: isDerived ? null : item.id,
      supplier_price_id: isDerived ? null : supplierPriceId,
      derived_from_catalog_item_id: isDerived ? item.id : null,
      derived_from_supplier_price_id: isDerived ? lastOfficialPickId : null,
      recipe_id: isComposite ? recipeId : null,
    };

    setPending(true);
    try {
      const res = await onAdd(item.id, fields);
      if (res.error) { setError(res.error); return; }
      reset();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'No se pudo agregar el ítem');
    } finally {
      setPending(false);
    }
  }

  return (
    <div className="mb-4">
      <div className={`flex items-center gap-2 border border-line-2 bg-surface-2 px-3 py-2.5 ${picked ? 'rounded-t-card border-b-0' : 'rounded-card'}`}>
        <Search size={18} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />
        <div className="relative flex-1">
          <input
            type="text"
            value={q}
            disabled={disabled}
            onChange={(e) => { setQ(e.target.value); setPicked(null); setOpenList(true); }}
            onFocus={() => setOpenList(true)}
            onBlur={() => setTimeout(() => setOpenList(false), 150)}
            placeholder="Agregá un ítem — escribí código o descripción…"
            aria-label="Agregar ítem"
            className="w-full bg-transparent text-ui-body text-fg placeholder:text-faint focus:outline-none"
          />
          {/* B12 — velo de fondo MUY sutil detrás del dropdown: blur apenas
              perceptible + tinte casi imperceptible. z por debajo del dropdown
              y pointer-events-none para no robar el click de selección. */}
          {openList && matches.length > 0 && (
            <div
              className="fixed inset-0 z-30 bg-bg/10 backdrop-blur-[2px] pointer-events-none"
              aria-hidden
            />
          )}
          {openList && matches.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-72 overflow-y-auto rounded-input border border-line-2 bg-surface shadow-modal">
              {matches.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onMouseDown={(e) => { e.preventDefault(); pick(i); }}
                  className="block w-full truncate px-3 py-2 text-left text-ui-base text-fg transition-theme hover:bg-row-hover"
                >
                  {i.designation}
                </button>
              ))}
            </div>
          )}
        </div>

        {picked && (
          <button
            type="button"
            onClick={reset}
            title="Cancelar"
            aria-label="Cancelar selección"
            className="shrink-0 rounded-input p-1 text-faint transition-theme hover:bg-raise hover:text-fg"
          >
            <X size={16} strokeWidth={2} aria-hidden />
          </button>
        )}

        <button
          type="button"
          disabled={disabled || pending}
          onClick={() => void commit()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-ui-base font-semibold text-white transition-theme hover:brightness-110 disabled:opacity-50"
        >
          <Plus size={16} strokeWidth={2} className="text-accent" aria-hidden /> {pending ? 'Cargando…' : 'Cargar'}
        </button>
      </div>

      {/* C2 — barra de carga ADOSADA a la omnibar (no globo separado): comparte
          borde/superficie y se pega abajo mientras se carga; al cargar, desaparece. */}
      {picked && (
        <div className="flex flex-wrap items-end gap-2 rounded-b-card border border-t-0 border-line-2 bg-surface-2 px-3 py-2.5">
          <Field label="Cantidad">
            <input
              ref={qtyRef}
              type="text"
              inputMode="decimal"
              value={qty}
              onChange={(e) => setQty(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') void commit(); }}
              aria-label="Cantidad"
              className={`${FLD} w-20 text-right`}
            />
          </Field>
          <Field label="Unidad">
            <input
              type="text"
              value={unit}
              onChange={(e) => { setUnit(e.target.value); if (supplierPriceId) setSupplierPriceId(null); }}
              readOnly={isComposite}
              maxLength={20}
              placeholder="m, u…"
              aria-label="Unidad"
              className={`${FLD} w-24 ${isComposite ? 'cursor-not-allowed text-muted' : ''}`}
            />
          </Field>
          <Field label={isComposite ? 'Composición' : 'Marca'}>
            {isComposite ? (
              <input
                type="text"
                value={brand}
                readOnly
                aria-label="Composición"
                className={`${FLD} min-w-[10rem] flex-1 cursor-not-allowed text-muted`}
              />
            ) : brandOptions.length > 0 ? (
              // C4 — elegir marca/opción oficial (no auto-fijar la más barata).
              <div className="min-w-[10rem] flex-1">
                <BrandSelectorInline
                  value={brand}
                  onManualChange={(v) => { setBrand(v); if (supplierPriceId) setSupplierPriceId(null); }}
                  options={brandOptions}
                  onPickOption={(o) => {
                    setBrand(o.brand ?? '');
                    setPrice(String(Math.round(o.per_base_ars)));
                    setSupplierPriceId(o.id);
                    setLastOfficialPickId(o.id);
                  }}
                />
              </div>
            ) : (
              <input
                type="text"
                value={brand}
                onChange={(e) => { setBrand(e.target.value); if (supplierPriceId) setSupplierPriceId(null); }}
                maxLength={100}
                placeholder="—"
                aria-label="Marca"
                className={`${FLD} min-w-[10rem] flex-1`}
              />
            )}
          </Field>
          <Field label="Precio unit.">
            <input
              type="text"
              inputMode="decimal"
              value={price}
              onChange={(e) => { setPrice(e.target.value); if (supplierPriceId) setSupplierPriceId(null); }}
              readOnly={isComposite}
              placeholder="0,00"
              aria-label="Precio unitario"
              title={isComposite ? 'Precio derivado de la composición' : undefined}
              className={`${FLD} w-28 text-right ${isComposite ? 'cursor-not-allowed text-muted' : ''}`}
            />
          </Field>
        </div>
      )}

      {error && <p className="mt-1 text-ui-sm text-neg">{error}</p>}
    </div>
  );
}

function Field({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <label className="flex flex-col gap-0.5">
      <span className="text-ui-label uppercase tracking-label text-faint">{label}</span>
      {children}
    </label>
  );
}

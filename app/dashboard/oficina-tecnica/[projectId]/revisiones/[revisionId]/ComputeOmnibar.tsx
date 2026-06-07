'use client';

import { useMemo, useRef, useState } from 'react';
import { Plus, Search } from 'lucide-react';
import { matchesQuery } from '@/lib/textSearch';
import type { CatalogData, NewItemFields } from './SubcategoryComputeSection';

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
  const [picked, setPicked] = useState<{ id: string; designation: string } | null>(null);
  const [qty, setQty] = useState('1');
  const [error, setError] = useState<string | null>(null);
  const qtyRef = useRef<HTMLInputElement>(null);

  const recipesByComposite = catalogData?.recipesByComposite ?? {};
  function isCompositeSelectable(i: { id: string; kind?: 'simple' | 'composite' }) {
    if (i.kind !== 'composite') return true;
    // Excluye compuestos sin recetas publicadas (mismo criterio que la add-row).
    return (recipesByComposite[i.id]?.length ?? 0) > 0;
  }

  const matches = useMemo(() => {
    if (!catalogData || q.trim().length < 2) return [];
    return catalogData.items
      .filter(isCompositeSelectable)
      .filter((i) => matchesQuery(i.designation, q))
      .slice(0, 12);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [catalogData, q]);

  function pick(id: string, designation: string) {
    setPicked({ id, designation });
    setOpenList(false);
    setQ(designation);
    setTimeout(() => qtyRef.current?.focus(), 0);
  }

  async function commit() {
    setError(null);
    if (!picked || !catalogData) {
      setError('Elegí un ítem de la lista');
      return;
    }
    const item = catalogData.items.find((i) => i.id === picked.id);
    if (!item) {
      setError('Ítem no encontrado');
      return;
    }
    const qtyNum = parseFloat((qty || '1').replace(',', '.'));

    // Precarga marca/unidad/precio igual que handleItemChange de la add-row.
    const unit = item.unit_id ? (catalogData.unitMap[item.unit_id] ?? '') : '';
    let brand = '';
    let price: number | null = null;
    let supplierPriceId: string | null = null;
    let recipeId: string | null = null;

    if (item.kind === 'composite') {
      const recipes = catalogData.recipesByComposite?.[item.id] ?? [];
      const def = recipes.find((r) => r.is_default) ?? recipes[0] ?? null;
      recipeId = def?.id ?? null;
      brand = def?.name ?? '';
      const total = def ? (catalogData.recipePricesById?.[def.id]?.total ?? null) : null;
      price = total != null ? Math.round(total) : null;
    } else {
      const options = catalogData.officialOptionsByCatalogId?.[item.id] ?? [];
      if (options.length > 0) {
        const cheapest = options[0];
        brand = cheapest.brand ?? '';
        price = Math.round(cheapest.per_base_ars);
        supplierPriceId = cheapest.id;
      } else {
        const bp = catalogData.bestPrices[item.id];
        brand = bp?.brand ?? '';
        if (bp && bp.net_price != null) {
          price =
            bp.currency === 'USD' && bp.usd_rate
              ? Math.round(bp.net_price * bp.usd_rate)
              : Math.round(bp.net_price);
        }
      }
    }

    const fields: NewItemFields = {
      free_description: item.designation,
      family_code: item.family_id
        ? (catalogData.families.find((f) => f.id === item.family_id)?.name ?? null)
        : null,
      brand: brand || null,
      unit_symbol: unit || null,
      quantity_base: Number.isFinite(qtyNum) ? qtyNum : 0,
      unit_price: price,
      notes: null,
      catalog_item_id: item.id,
      supplier_price_id: supplierPriceId,
      recipe_id: item.kind === 'composite' ? recipeId : null,
    };

    const res = await onAdd(item.id, fields);
    if (res.error) {
      setError(res.error);
      return;
    }
    setPicked(null);
    setQ('');
    setQty('1');
  }

  return (
    <div className="mb-4">
      <div className="flex items-center gap-2 rounded-card border border-line-2 bg-surface-2 px-3 py-2.5">
        <Search size={18} strokeWidth={2} className="shrink-0 text-faint" aria-hidden />
        <div className="relative flex-1">
          <input
            type="text"
            value={q}
            disabled={disabled}
            onChange={(e) => {
              setQ(e.target.value);
              setPicked(null);
              setOpenList(true);
            }}
            onFocus={() => setOpenList(true)}
            onBlur={() => setTimeout(() => setOpenList(false), 150)}
            placeholder="Agregá un ítem — escribí código o descripción…"
            aria-label="Agregar ítem"
            className="w-full bg-transparent text-ui-body text-fg placeholder:text-faint focus:outline-none"
          />
          {openList && matches.length > 0 && (
            <div className="absolute left-0 right-0 top-full z-40 mt-1 max-h-72 overflow-y-auto rounded-input border border-line bg-surface shadow-pop">
              {matches.map((i) => (
                <button
                  key={i.id}
                  type="button"
                  onMouseDown={(e) => {
                    e.preventDefault();
                    pick(i.id, i.designation);
                  }}
                  className="block w-full truncate px-3 py-2 text-left text-ui-base text-fg transition-theme hover:bg-row-hover"
                >
                  {i.designation}
                </button>
              ))}
            </div>
          )}
        </div>

        {/* Cantidad inline (aparece al elegir) */}
        {picked && (
          <input
            ref={qtyRef}
            type="text"
            inputMode="decimal"
            value={qty}
            onChange={(e) => setQty(e.target.value)}
            onKeyDown={(e) => {
              if (e.key === 'Enter') void commit();
            }}
            aria-label="Cantidad"
            className="w-20 rounded-input border border-line-2 bg-inset px-2 py-1.5 text-right text-ui-base text-fg focus:border-accent focus:outline-none"
          />
        )}

        <button
          type="button"
          disabled={disabled}
          onClick={() => void commit()}
          className="inline-flex shrink-0 items-center gap-1.5 rounded-btn border border-cta-border bg-cta-bg px-3 py-1.5 text-ui-base font-semibold text-white transition-theme hover:brightness-110"
        >
          <Plus size={16} strokeWidth={2} className="text-accent" aria-hidden /> Cargar
        </button>
      </div>
      {error && <p className="mt-1 text-ui-sm text-neg">{error}</p>}
    </div>
  );
}

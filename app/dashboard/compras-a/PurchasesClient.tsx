'use client';

import { useState, useTransition, Fragment } from 'react';
import type { CostType } from '@/types';
import {
  createSupplier,
  createPurchaseItem,
  addSupplierPrice,
  deactivatePrice,
} from './actions';

// ── Types ─────────────────────────────────────────────────────────────────────
type Cat      = { id: string; name: string; active: boolean };
type Sub      = { id: string; category_id: string };
type SubFam   = { subcategory_id: string; family_id: string };
type Fam      = { id: string; code: string; name: string };
type Unit     = { id: string; symbol: string };
type Item     = {
  id: string; designation: string; category_id: string;
  family_id: string | null; unit_id: string | null; cost_type: CostType;
};
type Supplier = { id: string; name: string; contact: string | null; active: boolean };
type Price    = {
  id: string; catalog_item_id: string; supplier_id: string | null;
  brand: string | null; unit_price: number; discount_pct: number;
  net_price: number | null; currency: string; usd_rate: number | null;
  price_date: string; is_min_price: boolean; notes: string | null;
};
type PriceStatus = 'sin_precio' | 'actualizado' | 'a_revisar' | 'vencido';

// ── Display constants ─────────────────────────────────────────────────────────
const COST_LABEL: Record<CostType, string> = {
  material: 'Material', labor: 'Mano de Obra', service: 'Servicio',
  equipment: 'Equipo', subcontract: 'Subcontrato',
};
const STATUS_LABEL: Record<PriceStatus, string> = {
  sin_precio: 'Sin precio', actualizado: 'Actualizado',
  a_revisar: 'A revisar', vencido: 'Vencido',
};
const STATUS_STYLE: Record<PriceStatus, string> = {
  sin_precio:  'text-gray-500 bg-gray-100 border-gray-200',
  actualizado: 'text-emerald-700 bg-emerald-50 border-emerald-200',
  a_revisar:   'text-amber-700 bg-amber-50 border-amber-200',
  vencido:     'text-red-700 bg-red-50 border-red-200',
};

// ── Helpers ───────────────────────────────────────────────────────────────────
function calcStatus(prices: Price[]): PriceStatus {
  if (prices.length === 0) return 'sin_precio';
  const best = prices.find((p) => p.is_min_price) ?? prices[0];
  const days = Math.floor(
    (Date.now() - new Date(best.price_date).getTime()) / 86_400_000,
  );
  if (days <= 30) return 'actualizado';
  if (days <= 60) return 'a_revisar';
  return 'vencido';
}

function fmtPrice(n: number | null, currency = 'ARS'): string {
  if (n === null) return '—';
  const rounded = Math.round(n);
  if (currency === 'ARS') return `$ ${rounded.toLocaleString('es-AR')}`;
  return `${currency} ${rounded.toLocaleString('es-AR')}`;
}

function fmtDate(d: string): string {
  return new Date(d + 'T12:00:00').toLocaleDateString('es-AR', {
    day: '2-digit', month: '2-digit', year: '2-digit',
  });
}

/** Precio comparable en ARS para ordenar/mostrar. USD sin cotización → null. */
function comparableArs(p: Price): number | null {
  if (p.currency === 'ARS') return p.net_price;
  if (p.currency === 'USD' && p.usd_rate && p.net_price !== null)
    return p.net_price * p.usd_rate;
  return null;
}

/** Línea principal del mejor precio, siempre en ARS. */
function fmtBestPrice(best: Price | undefined): string {
  if (!best) return '—';
  if (best.currency === 'ARS') return fmtPrice(best.net_price, 'ARS');
  const ars = comparableArs(best);
  if (ars !== null) return `$ ${Math.round(ars).toLocaleString('es-AR')}`;
  return fmtPrice(best.net_price, best.currency); // USD sin cotización
}

// ── Shared CSS ────────────────────────────────────────────────────────────────
const IN    = 'w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400';
const SEL   = 'w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 bg-white';
const BTN   = 'rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors';
const BTN_S = 'rounded border border-gray-200 px-2 py-0.5 text-[10px] text-gray-500 hover:bg-gray-100 transition-colors disabled:opacity-50';

// ── Main component ────────────────────────────────────────────────────────────
export default function PurchasesClient({
  categories, subcategories, subfamilies, families,
  units, items, suppliers, prices,
}: {
  categories: Cat[];
  subcategories: Sub[];
  subfamilies: SubFam[];
  families: Fam[];
  units: Unit[];
  items: Item[];
  suppliers: Supplier[];
  prices: Price[];
}) {
  const [selectedCatId, setSelectedCatId] = useState('');
  const [selectedFamId, setSelectedFamId] = useState('');
  const [searchQuery,   setSearchQuery]   = useState('');
  const [showSuppliers, setShowSuppliers] = useState(false);
  const [priceViewId,   setPriceViewId]   = useState<string | null>(null);
  const [priceFormId,   setPriceFormId]   = useState<string | null>(null);
  const [showQuickAdd,  setShowQuickAdd]  = useState(false);

  // Lookups
  const catMap  = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const famMap  = Object.fromEntries(families.map((f) => [f.id, f]));
  const unitMap = Object.fromEntries(units.map((u) => [u.id, u.symbol]));
  const supMap  = Object.fromEntries(suppliers.map((s) => [s.id, s.name]));

  // family_id → category_id via subcategory bridge
  const famCatId: Record<string, string> = {};
  for (const sf of subfamilies) {
    const sub = subcategories.find((s) => s.id === sf.subcategory_id);
    if (sub && !famCatId[sf.family_id]) famCatId[sf.family_id] = sub.category_id;
  }

  // Prices indexed by item
  const pricesByItem: Record<string, Price[]> = {};
  for (const p of prices) (pricesByItem[p.catalog_item_id] ??= []).push(p);

  const filteredFamilies = selectedCatId
    ? families.filter((f) => famCatId[f.id] === selectedCatId)
    : families;

  const filteredItems = selectedFamId
    ? items.filter((i) => i.family_id === selectedFamId)
    : [];

  const q = searchQuery.trim().toLowerCase();
  const searchResults = q.length >= 2
    ? items.filter((i) =>
        i.designation.toLowerCase().includes(q) ||
        (i.family_id && (famMap[i.family_id]?.code ?? '').toLowerCase().includes(q)) ||
        (i.family_id && (famMap[i.family_id]?.name ?? '').toLowerCase().includes(q)) ||
        (catMap[i.category_id] ?? '').toLowerCase().includes(q),
      ).slice(0, 60)
    : [];

  function selCat(id: string) {
    setSelectedCatId(id); setSelectedFamId('');
    setPriceViewId(null); setPriceFormId(null); setShowSuppliers(false);
  }
  function selFam(id: string) {
    setSelectedFamId(id);
    setPriceViewId(null); setPriceFormId(null);
    setShowQuickAdd(false); setShowSuppliers(false);
  }
  function toggleView(id: string) {
    setPriceViewId((p) => (p === id ? null : id));
    setPriceFormId(null);
  }
  function toggleForm(id: string) {
    setPriceFormId((p) => (p === id ? null : id));
    setPriceViewId(null);
  }

  const selectedFam = selectedFamId ? famMap[selectedFamId] : null;

  return (
    <div className="flex h-full overflow-hidden bg-white">

      {/* ── Left: Categories ── */}
      <div className="w-40 shrink-0 border-r border-gray-200 flex flex-col">
        <div className="px-3 py-2.5 bg-gray-50 border-b border-gray-100 shrink-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Categorías
          </p>
        </div>
        <div className="flex-1 overflow-y-auto">
          <button
            onClick={() => selCat('')}
            className={`w-full text-left px-3 py-2 text-xs transition-colors ${
              !selectedCatId
                ? 'bg-gray-900 text-white font-medium'
                : 'text-gray-500 hover:bg-gray-50'
            }`}
          >
            Todas
          </button>
          {categories.map((cat) => (
            <button
              key={cat.id}
              onClick={() => selCat(cat.id)}
              className={`w-full text-left px-3 py-2 text-xs leading-snug transition-colors ${
                selectedCatId === cat.id
                  ? 'bg-gray-900 text-white font-medium'
                  : 'text-gray-700 hover:bg-gray-50'
              }`}
            >
              {cat.name}
            </button>
          ))}
        </div>
      </div>

      {/* ── Center: Families ── */}
      <div className="w-48 shrink-0 border-r border-gray-200 flex flex-col">
        <div className="px-3 py-2.5 bg-gray-50 border-b border-gray-100 shrink-0">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Familias / Códigos
          </p>
        </div>
        <div className="flex-1 overflow-y-auto">
          {filteredFamilies.length === 0 ? (
            <p className="px-3 py-4 text-[10px] text-gray-400 italic">
              {selectedCatId ? 'Sin familias en esta categoría.' : 'Sin familias.'}
            </p>
          ) : (
            filteredFamilies.map((fam) => (
              <button
                key={fam.id}
                onClick={() => selFam(fam.id)}
                className={`w-full text-left px-3 py-2 transition-colors ${
                  selectedFamId === fam.id ? 'bg-gray-900 text-white' : 'hover:bg-gray-50'
                }`}
              >
                <span
                  className={`block font-mono text-[10px] truncate ${
                    selectedFamId === fam.id ? 'text-gray-300' : 'text-gray-400'
                  }`}
                >
                  {fam.code}
                </span>
                <span
                  className={`block text-xs truncate ${
                    selectedFamId === fam.id ? 'text-white font-medium' : 'text-gray-700'
                  }`}
                >
                  {fam.name}
                </span>
              </button>
            ))
          )}
        </div>
      </div>

      {/* ── Right: Workspace ── */}
      <div className="flex-1 flex flex-col overflow-hidden">
        {/* Toolbar */}
        <div className="shrink-0 flex items-center gap-3 px-4 py-2 bg-white border-b border-gray-200">
          <div className="flex-1 min-w-0">
            {selectedFam ? (
              <p className="text-xs truncate">
                <span className="font-mono text-gray-400">{selectedFam.code}</span>
                {' — '}
                <span className="font-medium text-gray-800">{selectedFam.name}</span>
                {selectedCatId && (
                  <span className="text-gray-400"> · {catMap[selectedCatId]}</span>
                )}
              </p>
            ) : (
              <p className="text-xs text-gray-400">
                Seleccioná una familia para gestionar precios
              </p>
            )}
          </div>
          <input
            type="search"
            placeholder="Buscar designación, familia, categoría…"
            value={searchQuery}
            onChange={(e) => {
              setSearchQuery(e.target.value);
              if (e.target.value) { setPriceViewId(null); setPriceFormId(null); }
            }}
            className="w-64 rounded border border-gray-300 px-2.5 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
          />
          <button
            onClick={() => setShowSuppliers((p) => !p)}
            className={`shrink-0 rounded border px-3 py-1.5 text-xs font-medium transition-colors ${
              showSuppliers
                ? 'bg-gray-900 text-white border-gray-900'
                : 'border-gray-300 text-gray-600 hover:bg-gray-50'
            }`}
          >
            Proveedores{suppliers.length > 0 ? ` (${suppliers.length})` : ''}
          </button>
        </div>

        {/* Content */}
        <div className="flex-1 overflow-y-auto bg-gray-50">
          {showSuppliers ? (
            <SuppliersSection suppliers={suppliers} />
          ) : q.length >= 2 ? (
            <SearchSection
              results={searchResults}
              catMap={catMap}
              famMap={famMap}
              unitMap={unitMap}
              supMap={supMap}
              pricesByItem={pricesByItem}
              priceViewId={priceViewId}
              priceFormId={priceFormId}
              toggleView={toggleView}
              toggleForm={toggleForm}
              suppliers={suppliers}
            />
          ) : selectedFamId ? (
            <ItemsSection
              items={filteredItems}
              catId={selectedCatId}
              famId={selectedFamId}
              unitMap={unitMap}
              supMap={supMap}
              pricesByItem={pricesByItem}
              priceViewId={priceViewId}
              priceFormId={priceFormId}
              toggleView={toggleView}
              toggleForm={toggleForm}
              showQuickAdd={showQuickAdd}
              setShowQuickAdd={setShowQuickAdd}
              units={units}
              suppliers={suppliers}
            />
          ) : (
            <EmptySection categories={categories} />
          )}
        </div>
      </div>
    </div>
  );
}

// ── EmptySection ──────────────────────────────────────────────────────────────
function EmptySection({ categories }: { categories: Cat[] }) {
  return (
    <div className="p-6">
      {categories.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-sm font-medium text-gray-700">Sin categorías en el catálogo</p>
          <p className="mt-1 text-xs text-gray-400">
            Creá categorías y familias en el módulo Catálogo antes de gestionar precios.
          </p>
          <a
            href="/dashboard/catalogo"
            className="mt-3 inline-block text-xs text-gray-900 underline underline-offset-2 hover:text-gray-600"
          >
            Ir a Catálogo →
          </a>
        </div>
      ) : (
        <>
          <p className="text-sm text-gray-500 mb-6">
            Seleccioná una categoría y familia para ver y gestionar sus precios.
          </p>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
            Próximamente
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl">
            {([
              {
                title: 'Precios pendientes por proyecto',
                desc:  'Ítems usados en cómputo sin precio cargado.',
              },
              {
                title: 'Materiales urgentes',
                desc:  'Precios vencidos o sin proveedor activo.',
              },
              {
                title: 'Solicitudes desde Oficina Técnica',
                desc:  'Pedidos de cotización pendientes de respuesta.',
              },
            ] as const).map((f) => (
              <div
                key={f.title}
                className="rounded-lg border border-dashed border-gray-200 bg-white p-4 opacity-60"
              >
                <p className="text-xs font-medium text-gray-600">{f.title}</p>
                <p className="mt-1 text-[10px] text-gray-400 leading-relaxed">{f.desc}</p>
                <span className="mt-2 inline-block text-[10px] text-gray-300 border border-gray-200 rounded px-1.5 py-0.5">
                  Próximamente
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

// ── SuppliersSection ──────────────────────────────────────────────────────────
function SuppliersSection({ suppliers }: { suppliers: Supplier[] }) {
  const [error,   setError]  = useState<string | null>(null);
  const [pending, start]     = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createSupplier(new FormData(f));
      if (r.error) setError(r.error); else f.reset();
    });
  }

  return (
    <div className="p-4 max-w-2xl space-y-4">
      <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-100">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Proveedores{suppliers.length > 0 ? ` — ${suppliers.length}` : ''}
          </p>
        </div>
        {suppliers.length === 0 ? (
          <p className="px-4 py-8 text-xs text-gray-400 italic text-center">
            Sin proveedores. Creá el primero.
          </p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-gray-100 text-gray-500 text-left">
                <th className="px-3 py-2 font-medium">Nombre</th>
                <th className="px-3 py-2 font-medium">Contacto</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50/60">
                  <td className="px-3 py-2 font-medium text-gray-800">{s.name}</td>
                  <td className="px-3 py-2 text-gray-500">{s.contact || '—'}</td>
                  <td className="px-3 py-2">
                    {s.active
                      ? <span className="text-[10px] text-emerald-700">Activo</span>
                      : <span className="text-[10px] text-gray-400">Inactivo</span>
                    }
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-lg border border-gray-200 bg-white p-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Nuevo proveedor
        </p>
        <form onSubmit={onSubmit} className="flex gap-2 items-end flex-wrap">
          <div className="flex-1 min-w-40">
            <label className="block text-[10px] text-gray-500 mb-1">Nombre *</label>
            <input name="name" required maxLength={200} placeholder="Ej: Distribuidora Norte SRL" className={IN} />
          </div>
          <div className="flex-1 min-w-40">
            <label className="block text-[10px] text-gray-500 mb-1">Contacto</label>
            <input name="contact" maxLength={200} placeholder="Email, teléfono…" className={IN} />
          </div>
          <button type="submit" disabled={pending} className={BTN}>
            {pending ? 'Guardando…' : 'Agregar'}
          </button>
        </form>
        {error && <p className="mt-2 text-[10px] text-red-600">{error}</p>}
      </div>
    </div>
  );
}

// ── SearchSection ─────────────────────────────────────────────────────────────
function SearchSection({
  results, catMap, famMap, unitMap, supMap,
  pricesByItem, priceViewId, priceFormId, toggleView, toggleForm, suppliers,
}: {
  results: Item[];
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  supMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  priceViewId: string | null;
  priceFormId: string | null;
  toggleView: (id: string) => void;
  toggleForm: (id: string) => void;
  suppliers: Supplier[];
}) {
  if (results.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-gray-400 italic">Sin resultados para esa búsqueda.</p>
      </div>
    );
  }

  return (
    <div className="p-4">
      <p className="text-[10px] text-gray-400 mb-2">
        {results.length} resultado{results.length !== 1 ? 's' : ''}
      </p>
      <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
        <table className="w-full text-xs">
          <thead>
            <tr className="bg-gray-50 text-gray-500 text-left">
              <th className="px-3 py-2 font-medium">Designación</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Categoría · Familia</th>
              <th className="px-3 py-2 font-medium">Un.</th>
              <th className="px-3 py-2 font-medium">Estado</th>
              <th className="px-3 py-2 font-medium">Marca</th>
              <th className="px-3 py-2 font-medium whitespace-nowrap">Mejor precio (ARS)</th>
              <th className="px-3 py-2 font-medium">Proveedor</th>
              <th className="px-3 py-2 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {results.map((item) => {
              const itemPrices = pricesByItem[item.id] ?? [];
              const status     = calcStatus(itemPrices);
              const best       = itemPrices.find((p) => p.is_min_price) ?? itemPrices[0];
              return (
                <Fragment key={item.id}>
                  <tr className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 text-gray-900">{item.designation}</td>
                    <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                      {catMap[item.category_id] ?? '—'}
                      {item.family_id && famMap[item.family_id] && (
                        <span className="text-gray-400"> · {famMap[item.family_id].code}</span>
                      )}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
                      {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                    </td>
                    <td className="px-3 py-2">
                      <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${STATUS_STYLE[status]}`}>
                        {STATUS_LABEL[status]}
                      </span>
                    </td>
                    <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                      {best?.brand ?? '—'}
                    </td>
                    <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">
                      <div>{fmtBestPrice(best)}</div>
                      {best?.currency === 'USD' && best.net_price !== null && (
                        <div className="text-[10px] text-gray-400 font-normal">
                          USD {Math.round(best.net_price).toLocaleString('es-AR')}
                        </div>
                      )}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {best?.supplier_id ? (supMap[best.supplier_id] ?? '—') : (best ? 'Sin prov.' : '—')}
                    </td>
                    <td className="px-3 py-2 whitespace-nowrap">
                      <div className="flex gap-1 justify-end">
                        {itemPrices.length > 0 && (
                          <button onClick={() => toggleView(item.id)} className={BTN_S}>
                            {priceViewId === item.id ? 'Cerrar' : `Ver (${itemPrices.length})`}
                          </button>
                        )}
                        <button onClick={() => toggleForm(item.id)} className={BTN_S}>
                          {priceFormId === item.id ? 'Cerrar' : '+ Precio'}
                        </button>
                      </div>
                    </td>
                  </tr>
                  {priceViewId === item.id && (
                    <tr>
                      <td colSpan={8} className="px-4 py-3 bg-sky-50/30 border-b border-sky-100">
                        <PriceListView prices={itemPrices} supMap={supMap} />
                      </td>
                    </tr>
                  )}
                  {priceFormId === item.id && (
                    <tr>
                      <td colSpan={8} className="px-4 py-3 bg-amber-50/20 border-b border-amber-100">
                        <PriceAddForm itemId={item.id} suppliers={suppliers} onDone={() => toggleForm(item.id)} />
                      </td>
                    </tr>
                  )}
                </Fragment>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── ItemsSection ──────────────────────────────────────────────────────────────
function ItemsSection({
  items, catId, famId, unitMap, supMap, pricesByItem,
  priceViewId, priceFormId, toggleView, toggleForm,
  showQuickAdd, setShowQuickAdd, units, suppliers,
}: {
  items: Item[];
  catId: string;
  famId: string;
  unitMap: Record<string, string>;
  supMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  priceViewId: string | null;
  priceFormId: string | null;
  toggleView: (id: string) => void;
  toggleForm: (id: string) => void;
  showQuickAdd: boolean;
  setShowQuickAdd: (v: boolean) => void;
  units: Unit[];
  suppliers: Supplier[];
}) {
  return (
    <div className="p-4 space-y-3">
      {/* Quick-add toggle */}
      <div className="flex items-center justify-between">
        <p className="text-[10px] text-gray-400">
          {items.length} ítem{items.length !== 1 ? 's' : ''} en esta familia
        </p>
        <button
          onClick={() => setShowQuickAdd(!showQuickAdd)}
          className={`rounded border px-2.5 py-1 text-xs transition-colors ${
            showQuickAdd
              ? 'bg-gray-900 text-white border-gray-900'
              : 'border-gray-300 text-gray-600 hover:bg-gray-50'
          }`}
        >
          {showQuickAdd ? '✕ Cancelar' : '+ Nuevo ítem'}
        </button>
      </div>

      {showQuickAdd && (
        <QuickAddForm
          catId={catId}
          famId={famId}
          units={units}
          onDone={() => setShowQuickAdd(false)}
        />
      )}

      {items.length === 0 ? (
        <div className="rounded-lg border border-dashed border-gray-200 bg-white py-12 text-center">
          <p className="text-sm text-gray-400 italic">
            Sin ítems en esta familia. Creá el primero con el botón de arriba.
          </p>
        </div>
      ) : (
        <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
          <table className="w-full text-xs">
            <thead>
              <tr className="bg-gray-50 text-gray-500 text-left">
                <th className="px-3 py-2 font-medium">Designación</th>
                <th className="px-3 py-2 font-medium">Un.</th>
                <th className="px-3 py-2 font-medium">Tipo</th>
                <th className="px-3 py-2 font-medium">Estado</th>
                <th className="px-3 py-2 font-medium">Marca</th>
                <th className="px-3 py-2 font-medium whitespace-nowrap">Mejor precio (ARS)</th>
                <th className="px-3 py-2 font-medium">Proveedor</th>
                <th className="px-3 py-2 font-medium">Fecha</th>
                <th className="px-3 py-2 font-medium"></th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {items.map((item) => {
                const itemPrices = pricesByItem[item.id] ?? [];
                const status     = calcStatus(itemPrices);
                const best       = itemPrices.find((p) => p.is_min_price) ?? itemPrices[0];
                return (
                  <Fragment key={item.id}>
                    <tr className="hover:bg-gray-50/40">
                      <td className="px-3 py-2 text-gray-900">{item.designation}</td>
                      <td className="px-3 py-2 font-mono text-gray-500 whitespace-nowrap">
                        {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
                      </td>
                      <td className="px-3 py-2 text-gray-500 whitespace-nowrap">
                        {COST_LABEL[item.cost_type]}
                      </td>
                      <td className="px-3 py-2">
                        <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${STATUS_STYLE[status]}`}>
                          {STATUS_LABEL[status]}
                        </span>
                      </td>
                      <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                        {best?.brand ?? '—'}
                      </td>
                      <td className="px-3 py-2 font-mono font-medium text-gray-900 whitespace-nowrap">
                        <div>{fmtBestPrice(best)}</div>
                        {best?.currency === 'USD' && best.net_price !== null && (
                          <div className="text-[10px] text-gray-400 font-normal">
                            USD {Math.round(best.net_price).toLocaleString('es-AR')}
                          </div>
                        )}
                      </td>
                      <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                        {best?.supplier_id
                          ? (supMap[best.supplier_id] ?? '—')
                          : (best ? 'Sin prov.' : '—')}
                      </td>
                      <td className="px-3 py-2 text-gray-400 whitespace-nowrap">
                        {best ? fmtDate(best.price_date) : '—'}
                      </td>
                      <td className="px-3 py-2 whitespace-nowrap">
                        <div className="flex gap-1 justify-end">
                          {itemPrices.length > 0 && (
                            <button onClick={() => toggleView(item.id)} className={BTN_S}>
                              {priceViewId === item.id ? 'Cerrar' : `Precios (${itemPrices.length})`}
                            </button>
                          )}
                          <button onClick={() => toggleForm(item.id)} className={BTN_S}>
                            {priceFormId === item.id ? 'Cerrar' : '+ Precio'}
                          </button>
                        </div>
                      </td>
                    </tr>

                    {priceViewId === item.id && (
                      <tr>
                        <td colSpan={9} className="px-4 py-3 bg-sky-50/30 border-b border-sky-100">
                          <PriceListView prices={itemPrices} supMap={supMap} />
                        </td>
                      </tr>
                    )}
                    {priceFormId === item.id && (
                      <tr>
                        <td colSpan={9} className="px-4 py-3 bg-amber-50/20 border-b border-amber-100">
                          <PriceAddForm
                            itemId={item.id}
                            suppliers={suppliers}
                            onDone={() => toggleForm(item.id)}
                          />
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

// ── QuickAddForm ──────────────────────────────────────────────────────────────
type QRow = { id: string; designation: string; unit_id: string; cost_type: string };

function freshRow(last?: QRow): QRow {
  return {
    id: Math.random().toString(36).slice(2),
    designation: '',
    unit_id:   last?.unit_id   ?? '',
    cost_type: last?.cost_type ?? 'material',
  };
}

function QuickAddForm({
  catId, famId, units, onDone,
}: {
  catId: string;
  famId: string;
  units: Unit[];
  onDone: () => void;
}) {
  const [rows,    setRows]   = useState<QRow[]>([freshRow()]);
  const [error,   setError]  = useState<string | null>(null);
  const [pending, start]     = useTransition();

  function addRow() {
    setRows((rs) => [...rs, freshRow(rs[rs.length - 1])]);
  }
  function dupRow(idx: number) {
    setRows((rs) => {
      const copy = { ...rs[idx], id: Math.random().toString(36).slice(2), designation: '' };
      const next = [...rs];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }
  function removeRow(idx: number) {
    setRows((rs) => rs.filter((_, i) => i !== idx));
  }
  function updateRow(idx: number, field: keyof QRow, value: string) {
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  }

  const validCount = rows.filter((r) => r.designation.trim()).length;

  function handleSave() {
    setError(null);
    if (validCount === 0) { setError('Ingresá al menos una designación'); return; }
    start(async () => {
      for (const row of rows.filter((r) => r.designation.trim())) {
        const fd = new FormData();
        fd.set('category_id', catId);
        fd.set('family_id',   famId);
        fd.set('designation', row.designation.trim());
        fd.set('unit_id',     row.unit_id);
        fd.set('cost_type',   row.cost_type);
        const r = await createPurchaseItem(fd);
        if (r.error) { setError(r.error); return; }
      }
      setRows([freshRow()]);
      onDone();
    });
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-white p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Nuevos ítems en esta familia
      </p>

      {/* Cabecera de columnas */}
      <div className="flex gap-1.5 mb-1 px-0.5">
        <span className="flex-1 min-w-40 text-[10px] text-gray-400">Designación *</span>
        <span className="w-20 text-[10px] text-gray-400">Unidad</span>
        <span className="w-36 text-[10px] text-gray-400">Tipo de costo</span>
        <span className="w-14" />
      </div>

      <div className="space-y-1.5 mb-2">
        {rows.map((row, idx) => (
          <div key={row.id} className="flex gap-1.5 items-center">
            <input
              value={row.designation}
              onChange={(e) => updateRow(idx, 'designation', e.target.value)}
              placeholder={`Ítem ${idx + 1}`}
              maxLength={300}
              className={`${IN} flex-1 min-w-40`}
            />
            <select
              value={row.unit_id}
              onChange={(e) => updateRow(idx, 'unit_id', e.target.value)}
              className={`${SEL} w-20`}
            >
              <option value="">—</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            <select
              value={row.cost_type}
              onChange={(e) => updateRow(idx, 'cost_type', e.target.value)}
              className={`${SEL} w-36`}
            >
              <option value="material">Material</option>
              <option value="labor">Mano de Obra</option>
              <option value="service">Servicio</option>
              <option value="equipment">Equipo</option>
              <option value="subcontract">Subcontrato</option>
            </select>
            <button
              type="button"
              onClick={() => dupRow(idx)}
              title="Duplicar fila (hereda unidad y tipo)"
              className={BTN_S}
            >
              ⊕
            </button>
            {rows.length > 1 && (
              <button
                type="button"
                onClick={() => removeRow(idx)}
                title="Eliminar fila"
                className="rounded border border-red-200 px-2 py-0.5 text-[10px] text-red-500 hover:bg-red-50 transition-colors"
              >
                ✕
              </button>
            )}
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button type="button" onClick={addRow} className={BTN_S}>
          + Fila
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={pending || validCount === 0}
          className={BTN}
        >
          {pending
            ? 'Guardando…'
            : `Guardar ${validCount > 0 ? `${validCount} ` : ''}ítem${validCount !== 1 ? 's' : ''}`}
        </button>
        <button type="button" onClick={onDone} className={BTN_S}>
          Cancelar
        </button>
      </div>
      {error && <p className="mt-1.5 text-[10px] text-red-600">{error}</p>}
    </div>
  );
}

// ── PriceListView ─────────────────────────────────────────────────────────────
function PriceListView({
  prices, supMap,
}: {
  prices: Price[];
  supMap: Record<string, string>;
}) {
  const [pending, start] = useTransition();
  const [err,     setErr] = useState<string | null>(null);

  function handleDeactivate(priceId: string) {
    if (!window.confirm('¿Desactivar este precio?')) return;
    start(async () => {
      const r = await deactivatePrice(priceId);
      if (r?.error) setErr(r.error);
    });
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Precios activos
      </p>
      {err && <p className="mb-2 text-[10px] text-red-600">{err}</p>}
      <div className="overflow-auto">
        <table className="w-full text-xs">
          <thead>
            <tr className="text-gray-400 text-left border-b border-gray-200">
              <th className="pb-1 pr-4 font-medium">Proveedor</th>
              <th className="pb-1 pr-4 font-medium">Marca</th>
              <th className="pb-1 pr-4 font-medium">Mon.</th>
              <th className="pb-1 pr-4 font-medium whitespace-nowrap">P. informado</th>
              <th className="pb-1 pr-4 font-medium">Desc. %</th>
              <th className="pb-1 pr-4 font-medium whitespace-nowrap">P. neto</th>
              <th className="pb-1 pr-4 font-medium whitespace-nowrap">≈ ARS</th>
              <th className="pb-1 pr-4 font-medium">Fecha</th>
              <th className="pb-1 pr-4 font-medium">Observación</th>
              <th className="pb-1 font-medium"></th>
            </tr>
          </thead>
          <tbody className="divide-y divide-gray-100">
            {prices.map((p) => (
              <tr key={p.id} className={p.is_min_price ? 'bg-emerald-50/40' : ''}>
                <td className="py-1.5 pr-4 text-gray-700 whitespace-nowrap">
                  {p.supplier_id ? (supMap[p.supplier_id] ?? '—') : 'Sin prov.'}
                  {p.is_min_price && (
                    <span className="ml-1 text-[9px] text-emerald-600 font-bold">★</span>
                  )}
                </td>
                <td className="py-1.5 pr-4 text-gray-500">{p.brand || '—'}</td>
                <td className="py-1.5 pr-4 font-mono text-gray-500">{p.currency}</td>
                <td className="py-1.5 pr-4 font-mono text-gray-700 whitespace-nowrap">
                  {p.unit_price.toLocaleString('es-AR', {
                    minimumFractionDigits: 2, maximumFractionDigits: 2,
                  })}
                </td>
                <td className="py-1.5 pr-4 text-gray-500">
                  {p.discount_pct > 0 ? `${p.discount_pct}%` : '—'}
                </td>
                <td className="py-1.5 pr-4 font-mono font-medium text-gray-900 whitespace-nowrap">
                  {fmtPrice(p.net_price, p.currency)}
                </td>
                <td className="py-1.5 pr-4 font-mono text-gray-500 whitespace-nowrap">
                  {p.currency === 'USD' && p.usd_rate && p.net_price !== null
                    ? fmtPrice(p.net_price * p.usd_rate, 'ARS')
                    : '—'}
                </td>
                <td className="py-1.5 pr-4 text-gray-400 whitespace-nowrap">
                  {fmtDate(p.price_date)}
                </td>
                <td className="py-1.5 pr-4 text-gray-400 max-w-[160px] truncate">
                  {p.notes || '—'}
                </td>
                <td className="py-1.5">
                  <button
                    onClick={() => handleDeactivate(p.id)}
                    disabled={pending}
                    className="rounded border border-red-200 px-2 py-0.5 text-[10px] text-red-600 hover:bg-red-50 transition-colors disabled:opacity-50"
                  >
                    Desactivar
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </div>
  );
}

// ── PriceAddForm ──────────────────────────────────────────────────────────────
function PriceAddForm({
  itemId, suppliers, onDone,
}: {
  itemId: string;
  suppliers: Supplier[];
  onDone: () => void;
}) {
  const [unitPrice, setUnitPrice] = useState('');
  const [discPct,   setDiscPct]   = useState('0');
  const [currency,  setCurrency]  = useState('ARS');
  const [usdRate,   setUsdRate]   = useState('');
  const [error,     setError]     = useState<string | null>(null);
  const [pending,   start]        = useTransition();

  const netPrice = (parseFloat(unitPrice) || 0) * (1 - (parseFloat(discPct) || 0) / 100);
  const arsEquiv = currency === 'USD' && usdRate
    ? netPrice * (parseFloat(usdRate) || 0)
    : null;
  const today    = new Date().toISOString().slice(0, 10);

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await addSupplierPrice(new FormData(f));
      if (r.error) setError(r.error);
      else { f.reset(); setUnitPrice(''); setDiscPct('0'); setUsdRate(''); onDone(); }
    });
  }

  return (
    <div>
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
        Agregar precio
      </p>
      {suppliers.length === 0 && (
        <p className="mb-2 text-[10px] text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-1">
          No hay proveedores. Cerrá este panel, abrí &quot;Proveedores&quot; y creá uno primero.
        </p>
      )}
      <form onSubmit={onSubmit}>
        <input type="hidden" name="catalog_item_id" value={itemId} />
        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Proveedor</label>
            <select name="supplier_id" className={SEL} defaultValue="">
              <option value="">Sin proveedor</option>
              {suppliers.filter((s) => s.active).map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Marca</label>
            <input name="brand" maxLength={100} placeholder="Opcional" className={IN} />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Moneda</label>
            <select
              name="currency"
              className={SEL}
              value={currency}
              onChange={(e) => setCurrency(e.target.value)}
            >
              <option value="ARS">ARS</option>
              <option value="USD">USD</option>
            </select>
          </div>

          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio informado *</label>
            <input
              name="unit_price"
              type="number"
              step="0.01"
              min="0"
              required
              placeholder="0,00"
              className={IN}
              value={unitPrice}
              onChange={(e) => setUnitPrice(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Desc. %</label>
            <input
              name="discount_pct"
              type="number"
              step="0.01"
              min="0"
              max="100"
              className={IN}
              value={discPct}
              onChange={(e) => setDiscPct(e.target.value)}
            />
          </div>
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Precio neto</label>
            <div className="w-full rounded border border-gray-200 bg-gray-50 px-2 py-1.5 text-xs font-mono text-gray-700">
              {unitPrice ? fmtPrice(netPrice, currency) : '—'}
            </div>
          </div>
        </div>

        {/* Bloque cotización USD — solo visible cuando la moneda es USD */}
        {currency === 'USD' && (
          <div className="mt-2 mb-2 flex gap-3 items-end rounded border border-amber-200 bg-amber-50/60 p-2">
            <div className="w-36">
              <label className="block text-[10px] text-gray-600 mb-1 font-medium">
                Cotización USD * <span className="text-gray-400 font-normal">(ARS por USD)</span>
              </label>
              <input
                name="usd_rate"
                type="number"
                step="0.01"
                min="0.01"
                required
                placeholder="Ej: 1450"
                className={IN}
                value={usdRate}
                onChange={(e) => setUsdRate(e.target.value)}
              />
            </div>
            <div className="flex-1">
              <p className="text-[10px] text-gray-500 mb-1">Equivalente ARS (precio neto)</p>
              <div className="w-full rounded border border-amber-300 bg-white px-2 py-1.5 text-xs font-mono font-medium text-amber-800">
                {arsEquiv !== null && unitPrice ? fmtPrice(arsEquiv, 'ARS') : '—'}
              </div>
            </div>
          </div>
        )}

        <div className="grid grid-cols-2 gap-x-3 gap-y-2 sm:grid-cols-4">
          <div>
            <label className="block text-[10px] text-gray-500 mb-1">Fecha *</label>
            <input
              name="price_date"
              type="date"
              defaultValue={today}
              required
              className={IN}
            />
          </div>

          <div className="col-span-2">
            <label className="block text-[10px] text-gray-500 mb-1">Observación</label>
            <input name="notes" maxLength={300} placeholder="Opcional" className={IN} />
          </div>
          <div className="col-span-2 flex items-center gap-2 pt-1">
            <button type="submit" disabled={pending} className={BTN}>
              {pending ? 'Guardando…' : 'Guardar precio'}
            </button>
            <button type="button" onClick={onDone} className={BTN_S}>
              Cancelar
            </button>
          </div>
        </div>
        {error && <p className="mt-1.5 text-[10px] text-red-600">{error}</p>}
      </form>
    </div>
  );
}

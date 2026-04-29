'use client';

import { useState, useTransition } from 'react';
import type { CostType, CatalogItemStatus } from '@/types';
import {
  createCategory,
  createFamily,
  createUnit,
  createCatalogItem,
} from './actions';

// ── Local row types ────────────────────────────────────────────────────────────
type Cat    = { id: string; name: string; active: boolean };
type Sub    = { id: string; category_id: string; name: string; active: boolean };
type Fam    = { id: string; code: string; name: string; active: boolean };
type SubFam = { id: string; subcategory_id: string; family_id: string };
type Unit   = { id: string; symbol: string; name: string; active: boolean };
type Item   = {
  id: string;
  internal_code: string | null;
  category_id: string;
  subcategory_id: string;
  family_id: string | null;
  designation: string;
  unit_id: string | null;
  cost_type: CostType;
  status: CatalogItemStatus;
};

// 'items' tab hidden — items are created/managed in Compras A (ADR-014)
type Tab = 'categorias' | 'familias' | 'unidades';

// ── Display maps ───────────────────────────────────────────────────────────────
const STATUS_LABEL: Record<CatalogItemStatus, string> = {
  activo: 'Activo', inactivo: 'Inactivo', sin_precio: 'Sin precio', varios: 'Varios',
};
const STATUS_STYLE: Record<CatalogItemStatus, string> = {
  activo:     'text-emerald-700 bg-emerald-50 border-emerald-200',
  inactivo:   'text-gray-400 bg-gray-100 border-gray-200',
  sin_precio: 'text-amber-700 bg-amber-50 border-amber-200',
  varios:     'text-blue-700 bg-blue-50 border-blue-200',
};
const COST_LABEL: Record<CostType, string> = {
  material: 'Material', labor: 'MdO', service: 'Servicio',
  equipment: 'Equipo', subcontract: 'Subcontrato',
};

// ── Shared CSS snippets ───────────────────────────────────────────────────────
const IN  = 'w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400';
const SEL = 'w-full rounded border border-gray-300 px-2 py-1.5 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400 bg-white';
const BTN = 'rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-50 transition-colors';

// ── Main export ───────────────────────────────────────────────────────────────
export default function CatalogClient({
  categories,
  subcategories,
  families,
  subfamilies,
  units,
  isAdmin,
}: {
  categories: Cat[];
  subcategories: Sub[];
  families: Fam[];
  subfamilies: SubFam[];
  units: Unit[];
  // items prop removed — Items tab hidden; items managed in Compras A (ADR-014)
  isAdmin: boolean;
}) {
  const [tab, setTab] = useState<Tab>('categorias');

  const TABS: { id: Tab; label: string }[] = [
    { id: 'categorias', label: 'Categorías' },
    { id: 'familias',   label: 'Familias / Códigos' },
    { id: 'unidades',   label: 'Unidades' },
  ];

  return (
    <div className="max-w-5xl mx-auto px-6 py-8">
      <div className="mb-6">
        <h1 className="text-lg font-semibold text-gray-900">Catálogo</h1>
        <p className="text-sm text-gray-500 mt-0.5">
          Categorías · Familias / Códigos · Unidades
        </p>
      </div>

      {/* Tab nav */}
      <div className="flex border-b border-gray-200 mb-6">
        {TABS.map(({ id, label }) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`px-4 py-2 text-sm border-b-2 -mb-px transition-colors ${
              tab === id
                ? 'border-gray-900 text-gray-900 font-medium'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      {tab === 'categorias' && (
        <CategoriasTab categories={categories} isAdmin={isAdmin} />
      )}
      {tab === 'familias' && (
        <FamiliasTab
          categories={categories}
          subcategories={subcategories}
          families={families}
          subfamilies={subfamilies}
          isAdmin={isAdmin}
        />
      )}
      {tab === 'unidades' && (
        <UnidadesTab units={units} isAdmin={isAdmin} />
      )}
      {/* 'items' tab disabled — items are created/managed in Compras A (ADR-014) */}
    </div>
  );
}

// ── CategoriasTab ─────────────────────────────────────────────────────────────
function CategoriasTab({
  categories,
  isAdmin,
}: {
  categories: Cat[];
  isAdmin: boolean;
}) {
  const [error, setError]  = useState<string | null>(null);
  const [pending, start]   = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createCategory(new FormData(f));
      if (r.error) setError(r.error);
      else f.reset();
    });
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      {/* List */}
      <div className="lg:col-span-3">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Categorías
          {categories.length > 0 && (
            <span className="ml-2 font-normal text-gray-300">{categories.length}</span>
          )}
        </h2>
        {categories.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-400 italic border border-dashed border-gray-200 rounded-lg">
            Sin categorías. Creá la primera.
          </p>
        ) : (
          <div className="rounded-lg border border-gray-200 overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-500 text-left">
                  <th className="px-3 py-2 font-medium">Nombre</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {categories.map((cat) => (
                  <tr key={cat.id} className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 text-gray-800 font-medium">{cat.name}</td>
                    <td className="px-3 py-2">
                      {cat.active
                        ? <span className="text-[10px] text-emerald-700">Activo</span>
                        : <span className="text-[10px] text-gray-400">Inactivo</span>
                      }
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Form */}
      <div className="lg:col-span-2">
        {isAdmin ? (
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              Nueva categoría
            </p>
            <form onSubmit={onSubmit} className="space-y-2">
              <input
                name="name"
                required
                maxLength={100}
                placeholder="Nombre *  (ej: Canalización)"
                className={IN}
              />
              {error && <p className="text-[10px] text-red-600">{error}</p>}
              <button type="submit" disabled={pending} className={BTN}>
                {pending ? 'Guardando…' : '+ Agregar categoría'}
              </button>
            </form>
          </div>
        ) : (
          <p className="text-xs text-gray-400 italic">
            Solo administradores pueden modificar categorías.
          </p>
        )}
      </div>
    </div>
  );
}

// ── FamiliasTab ───────────────────────────────────────────────────────────────
function FamiliasTab({
  categories,
  subcategories,
  families,
  subfamilies,
  isAdmin,
}: {
  categories: Cat[];   // needed for group ordering
  subcategories: Sub[];
  families: Fam[];
  subfamilies: SubFam[];
  isAdmin: boolean;
}) {
  const [error, setError]  = useState<string | null>(null);
  const [pending, start]   = useTransition();

  // Build family → category name map via subcategory bridge
  const famCatName: Record<string, string> = {};
  for (const sf of subfamilies) {
    const sub = subcategories.find((s) => s.id === sf.subcategory_id);
    const cat = sub ? categories.find((c) => c.id === sub.category_id) : null;
    if (cat && !famCatName[sf.family_id]) famCatName[sf.family_id] = cat.name;
  }

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createFamily(new FormData(f));
      if (r.error) setError(r.error);
      else f.reset();
    });
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      {/* List */}
      <div className="lg:col-span-3">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Familias / Códigos
          {families.length > 0 && (
            <span className="ml-2 font-normal text-gray-300">{families.length}</span>
          )}
        </h2>
        {families.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-400 italic border border-dashed border-gray-200 rounded-lg">
            Sin familias. Creá la primera.
          </p>
        ) : (() => {
          // Group families by category name (via subfamilies bridge)
          const grouped: Record<string, Fam[]> = {};
          const uncategorized: Fam[] = [];
          for (const fam of families) {
            const catName = famCatName[fam.id];
            if (catName) {
              (grouped[catName] ??= []).push(fam);
            } else {
              uncategorized.push(fam);
            }
          }
          const catOrder = categories.map((c) => c.name).filter((n) => grouped[n]);
          const extraCats = Object.keys(grouped).filter((n) => !catOrder.includes(n));
          const allGroups = [...catOrder, ...extraCats];

          return (
            <div className="space-y-4">
              {allGroups.map((catName) => (
                <div key={catName} className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className="bg-gray-50 px-3 py-1.5 border-b border-gray-200">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-500">{catName}</span>
                    <span className="ml-2 text-[10px] text-gray-300">{grouped[catName].length}</span>
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {grouped[catName].map((fam) => (
                        <tr key={fam.id} className="hover:bg-gray-50/60">
                          <td className="px-3 py-2 font-mono text-gray-700 whitespace-nowrap w-28">{fam.code}</td>
                          <td className="px-3 py-2 text-gray-800">{fam.name}</td>
                          <td className="px-3 py-2 text-right">
                            {!fam.active && <span className="text-[10px] text-gray-400">Inactiva</span>}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ))}
              {uncategorized.length > 0 && (
                <div className="rounded-lg border border-gray-200 overflow-hidden">
                  <div className="bg-gray-50 px-3 py-1.5 border-b border-gray-200">
                    <span className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">Sin categoría</span>
                    <span className="ml-2 text-[10px] text-gray-300">{uncategorized.length}</span>
                  </div>
                  <table className="w-full text-xs">
                    <tbody className="divide-y divide-gray-100 bg-white">
                      {uncategorized.map((fam) => (
                        <tr key={fam.id} className="hover:bg-gray-50/60">
                          <td className="px-3 py-2 font-mono text-gray-700 whitespace-nowrap w-28">{fam.code}</td>
                          <td className="px-3 py-2 text-gray-800">{fam.name}</td>
                          <td className="px-3 py-2" />
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </div>
          );
        })()}
      </div>

      {/* Form */}
      <div className="lg:col-span-2">
        {isAdmin ? (
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              Nueva familia / código
            </p>
            <form onSubmit={onSubmit} className="space-y-2">
              <select name="category_id" required className={SEL} defaultValue="">
                <option value="" disabled>Categoría *</option>
                {categories.map((c) => (
                  <option key={c.id} value={c.id}>{c.name}</option>
                ))}
              </select>
              <input
                name="code"
                required
                maxLength={50}
                placeholder="Código *  (ej: BPC-PERF)"
                className={IN}
              />
              <input
                name="name"
                required
                maxLength={200}
                placeholder="Nombre *  (ej: BPC perforada)"
                className={IN}
              />
              {error && <p className="text-[10px] text-red-600">{error}</p>}
              <button type="submit" disabled={pending} className={BTN}>
                {pending ? 'Guardando…' : '+ Agregar familia'}
              </button>
            </form>
          </div>
        ) : (
          <p className="text-xs text-gray-400 italic">
            Solo administradores pueden modificar familias.
          </p>
        )}
      </div>
    </div>
  );
}

// ── UnidadesTab ───────────────────────────────────────────────────────────────
function UnidadesTab({
  units,
  isAdmin,
}: {
  units: Unit[];
  isAdmin: boolean;
}) {
  const [error, setError]  = useState<string | null>(null);
  const [pending, start]   = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createUnit(new FormData(f));
      if (r.error) setError(r.error);
      else f.reset();
    });
  }

  return (
    <div className="grid grid-cols-1 lg:grid-cols-5 gap-6">
      <div className="lg:col-span-3">
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Unidades de medida
          {units.length > 0 && (
            <span className="ml-2 font-normal text-gray-300">{units.length}</span>
          )}
        </h2>
        {units.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-400 italic border border-dashed border-gray-200 rounded-lg">
            Sin unidades. Creá la primera.
          </p>
        ) : (
          <div className="rounded-lg border border-gray-200 overflow-hidden">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-500 text-left">
                  <th className="px-3 py-2 font-medium">Símbolo</th>
                  <th className="px-3 py-2 font-medium">Nombre</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {units.map((u) => (
                  <tr key={u.id}>
                    <td className="px-3 py-2 font-mono text-gray-700">{u.symbol}</td>
                    <td className="px-3 py-2 text-gray-700">{u.name}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="lg:col-span-2">
        {isAdmin ? (
          <div className="rounded-lg border border-gray-200 bg-gray-50 p-4 space-y-2">
            <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
              Nueva unidad
            </p>
            <form onSubmit={onSubmit} className="space-y-2">
              <input
                name="symbol"
                required
                maxLength={20}
                placeholder="Símbolo  (m, kg, u…) *"
                className={IN}
              />
              <input
                name="name"
                required
                maxLength={100}
                placeholder="Nombre  (metro, kilogramo…) *"
                className={IN}
              />
              {error && <p className="text-[10px] text-red-600">{error}</p>}
              <button type="submit" disabled={pending} className={BTN}>
                {pending ? 'Guardando…' : '+ Agregar unidad'}
              </button>
            </form>
          </div>
        ) : (
          <p className="text-xs text-gray-400 italic">
            Solo administradores pueden crear unidades.
          </p>
        )}
      </div>
    </div>
  );
}

// ── ItemsTab — kept for reference; tab hidden (ADR-014: items live in Compras A) ──
// eslint-disable-next-line @typescript-eslint/no-unused-vars
function ItemsTab({
  items,
  categories,
  subcategories,
  subfamilies,
  families,
  units,
}: {
  items: Item[];
  categories: Cat[];
  subcategories: Sub[];
  subfamilies: SubFam[];
  families: Fam[];
  units: Unit[];
}) {
  const catMap  = Object.fromEntries(categories.map((c) => [c.id, c.name]));
  const famMap  = Object.fromEntries(families.map((f) => [f.id, `${f.code} — ${f.name}`]));
  const unitMap = Object.fromEntries(units.map((u) => [u.id, u.symbol]));

  return (
    <div className="space-y-6">
      <div>
        <h2 className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Ítems del catálogo
          {items.length > 0 && (
            <span className="ml-2 font-normal text-gray-300">{items.length}</span>
          )}
        </h2>

        {items.length === 0 ? (
          <p className="py-10 text-center text-sm text-gray-400 italic border border-dashed border-gray-200 rounded-lg">
            Sin ítems en el catálogo. Creá el primero abajo.
          </p>
        ) : (
          <div className="rounded-lg border border-gray-200 overflow-auto">
            <table className="w-full text-xs">
              <thead>
                <tr className="bg-gray-50 text-gray-500 text-left">
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Cód. interno</th>
                  <th className="px-3 py-2 font-medium">Designación</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Categoría</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Familia / Código</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Unidad</th>
                  <th className="px-3 py-2 font-medium whitespace-nowrap">Tipo</th>
                  <th className="px-3 py-2 font-medium">Estado</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-gray-100 bg-white">
                {items.map((item) => (
                  <tr key={item.id} className="hover:bg-gray-50/60">
                    <td className="px-3 py-2 font-mono text-gray-400 whitespace-nowrap">
                      {item.internal_code || '—'}
                    </td>
                    <td className="px-3 py-2 text-gray-900">{item.designation}</td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {catMap[item.category_id] || '—'}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {item.family_id ? (famMap[item.family_id] || '—') : '—'}
                    </td>
                    <td className="px-3 py-2 font-mono text-gray-600 whitespace-nowrap">
                      {item.unit_id ? (unitMap[item.unit_id] || '—') : '—'}
                    </td>
                    <td className="px-3 py-2 text-gray-600 whitespace-nowrap">
                      {COST_LABEL[item.cost_type]}
                    </td>
                    <td className="px-3 py-2">
                      <span
                        className={`inline-block text-[10px] font-medium border rounded px-1.5 py-0.5 ${STATUS_STYLE[item.status]}`}
                      >
                        {STATUS_LABEL[item.status]}
                      </span>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <ItemForm
        categories={categories}
        subcategories={subcategories}
        subfamilies={subfamilies}
        families={families}
        units={units}
      />
    </div>
  );
}

function ItemForm({
  categories,
  subcategories,
  subfamilies,
  families,
  units,
}: {
  categories: Cat[];
  subcategories: Sub[];
  subfamilies: SubFam[];
  families: Fam[];
  units: Unit[];
}) {
  const [selectedCatId, setSelectedCatId] = useState('');
  const [error, setError]  = useState<string | null>(null);
  const [pending, start]   = useTransition();

  // Filtrar familias por categoría usando el puente subcategoría
  const filteredFamilies = selectedCatId
    ? families.filter((fam) =>
        subfamilies.some(
          (sf) =>
            sf.family_id === fam.id &&
            subcategories.find((sub) => sub.id === sf.subcategory_id)?.category_id === selectedCatId,
        )
      )
    : [];

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault();
    setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createCatalogItem(new FormData(f));
      if (r.error) setError(r.error);
      else { f.reset(); setSelectedCatId(''); }
    });
  }

  return (
    <div className="rounded-lg border border-gray-200 bg-gray-50 p-4">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
        Nuevo ítem de catálogo
      </p>
      <form onSubmit={onSubmit} className="grid grid-cols-2 gap-3 md:grid-cols-3">

        <div className="col-span-2 md:col-span-3">
          <label className="block text-[10px] text-gray-500 mb-1">Designación *</label>
          <input
            name="designation"
            required
            maxLength={300}
            placeholder="Ej: BPC perforada 300 mm tramo recto"
            className={IN}
          />
        </div>

        <div>
          <label className="block text-[10px] text-gray-500 mb-1">Categoría *</label>
          <select
            name="category_id"
            required
            className={SEL}
            value={selectedCatId}
            onChange={(e) => setSelectedCatId(e.target.value)}
          >
            <option value="" disabled>Seleccioná…</option>
            {categories.map((c) => (
              <option key={c.id} value={c.id}>{c.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] text-gray-500 mb-1">Familia / Código</label>
          {/* key resets select when category changes */}
          <select key={selectedCatId} name="family_id" className={SEL} defaultValue="">
            <option value="">
              {selectedCatId
                ? (filteredFamilies.length === 0 ? 'Sin familias en esta categoría' : 'Sin familia (opcional)')
                : 'Primero elegí categoría'}
            </option>
            {filteredFamilies.map((f) => (
              <option key={f.id} value={f.id}>{f.code} — {f.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] text-gray-500 mb-1">Tipo de costo *</label>
          <select name="cost_type" required className={SEL} defaultValue="material">
            <option value="material">Material</option>
            <option value="labor">Mano de Obra</option>
            <option value="service">Servicio</option>
            <option value="equipment">Equipo</option>
            <option value="subcontract">Subcontrato</option>
          </select>
        </div>

        <div>
          <label className="block text-[10px] text-gray-500 mb-1">Unidad</label>
          <select name="unit_id" className={SEL} defaultValue="">
            <option value="">Sin unidad</option>
            {units.map((u) => (
              <option key={u.id} value={u.id}>{u.symbol} — {u.name}</option>
            ))}
          </select>
        </div>

        <div>
          <label className="block text-[10px] text-gray-500 mb-1">Código interno</label>
          <input
            name="internal_code"
            maxLength={100}
            placeholder="Ej: EL-001"
            className={IN}
          />
        </div>

        {error && (
          <div className="col-span-2 md:col-span-3">
            <p className="text-[10px] text-red-600">{error}</p>
          </div>
        )}

        <div className="col-span-2 md:col-span-3">
          <button type="submit" disabled={pending} className={BTN}>
            {pending ? 'Guardando…' : '+ Agregar ítem al catálogo'}
          </button>
        </div>

      </form>
    </div>
  );
}

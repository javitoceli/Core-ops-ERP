'use client';

import { useEffect, useMemo, useState, useTransition } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import type { RecipeState, ComputeRecipePriceResult } from '@/types';
import {
  updateCompositeItem,
  createRecipe,
  renameRecipe,
  setDefaultRecipe,
  deleteRecipe,
  transitionRecipeState,
  updateComponent,
  removeComponent,
} from '../actions';
import ComponentSearchCombobox from './ComponentSearchCombobox';

// ── Types (espejo de page.tsx) ─────────────────────────────────────────────

type Composite = {
  id: string;
  designation: string;
  category_id: string;
  subcategory_id: string;
  family_id: string | null;
  unit_id: string | null;
  kind: 'simple' | 'composite';
  notes: string | null;
};

type Recipe = {
  id: string;
  name: string;
  is_default: boolean;
  state: RecipeState;
  created_at: string;
  updated_at: string;
};

type ComponentRow = {
  id: string;
  recipe_id: string;
  component_item_id: string;
  quantity: number;
  brand_locked: boolean;
  brand_text: string | null;
  supplier_locked: boolean;
  supplier_id: string | null;
  notes: string | null;
  display_order: number;
  created_at: string;
};

type Category = { id: string; name: string };
type Family = { id: string; name: string; category_id: string; kind: string };
type SubcategoryFamily = { subcategory_id: string; family_id: string };
type Unit = { id: string; symbol: string; name: string };

type ItemSlim = {
  id: string;
  designation: string;
  category_id: string;
  family_id: string | null;
  unit_id: string | null;
  kind: 'simple' | 'composite';
};

type SupplierPrice = {
  catalog_item_id: string;
  supplier_id: string | null;
  brand: string | null;
  net_price: number;
  currency: string;
  usd_rate: number | null;
  pack_quantity: number | null;
};

type Supplier = { id: string; name: string };

// ── Pill helpers ───────────────────────────────────────────────────────────

const STATE_LABEL: Record<RecipeState, string> = {
  borrador: 'Borrador', pendiente: 'Pendiente', listo: 'Listo',
};
const STATE_CLASS: Record<RecipeState, string> = {
  borrador:  'text-gray-600 bg-gray-100 border-gray-200',
  pendiente: 'text-amber-700 bg-amber-50 border-amber-200',
  listo:     'text-emerald-700 bg-emerald-50 border-emerald-200',
};
const STATE_ORDER: Record<RecipeState, number> = {
  borrador: 0, pendiente: 1, listo: 2,
};
function worstState(rs: Recipe[]): RecipeState {
  if (rs.length === 0) return 'borrador';
  return rs.reduce<RecipeState>((a, r) =>
    STATE_ORDER[r.state] < STATE_ORDER[a] ? r.state : a, 'listo');
}

// ── Iconos ─────────────────────────────────────────────────────────────────

function StackIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}
function EditIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 20h9" />
      <path d="M16.5 3.5a2.121 2.121 0 1 1 3 3L7 19l-4 1 1-4Z" />
    </svg>
  );
}
function TrashIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M3 6h18" />
      <path d="M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2" />
      <path d="M19 6l-1 14a2 2 0 0 1-2 2H8a2 2 0 0 1-2-2L5 6" />
    </svg>
  );
}

// ── Formato de moneda (ARS) ────────────────────────────────────────────────

function fmtArs(n: number | null | undefined): string {
  if (n == null || !Number.isFinite(Number(n))) return '—';
  return new Intl.NumberFormat('es-AR', {
    style: 'currency', currency: 'ARS', maximumFractionDigits: 2,
  }).format(Number(n));
}

// ──────────────────────────────────────────────────────────────────────────

export default function CompositeEditorClient({
  composite,
  recipes,
  components,
  recipePrices,
  categories,
  families,
  subcategoryFamilies,
  units,
  allItems,
  supplierPrices,
  suppliers,
}: {
  composite: Composite;
  recipes: Recipe[];
  components: ComponentRow[];
  recipePrices: Record<string, ComputeRecipePriceResult | null>;
  categories: Category[];
  families: Family[];
  subcategoryFamilies: SubcategoryFamily[];
  units: Unit[];
  allItems: ItemSlim[];
  supplierPrices: SupplierPrice[];
  suppliers: Supplier[];
}) {
  const router = useRouter();
  const [pending, startTransition] = useTransition();

  // Auto-refresh cada 30s para reflejar cambios de precios desde Compras A.
  useEffect(() => {
    const id = setInterval(() => router.refresh(), 30_000);
    return () => clearInterval(id);
  }, [router]);

  const itemsById = useMemo(() => {
    const m: Record<string, ItemSlim> = {};
    for (const i of allItems) m[i.id] = i;
    return m;
  }, [allItems]);

  const catName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const c of categories) m[c.id] = c.name;
    return m;
  }, [categories]);
  const famName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const f of families) m[f.id] = f.name;
    return m;
  }, [families]);
  const unitSym = useMemo(() => {
    const m: Record<string, string> = {};
    for (const u of units) m[u.id] = u.symbol;
    return m;
  }, [units]);
  const supplierName = useMemo(() => {
    const m: Record<string, string> = {};
    for (const s of suppliers) m[s.id] = s.name;
    return m;
  }, [suppliers]);

  // Marcas y proveedores disponibles por catalog_item_id (vista del componente).
  const brandsByItem = useMemo(() => {
    const m: Record<string, string[]> = {};
    for (const p of supplierPrices) {
      if (!p.brand) continue;
      (m[p.catalog_item_id] ??= []);
      if (!m[p.catalog_item_id].includes(p.brand)) {
        m[p.catalog_item_id].push(p.brand.trim());
      }
    }
    return m;
  }, [supplierPrices]);

  const suppliersByItemAndBrand = useMemo(() => {
    // (catalog_item_id, brand_lower) → Set<supplier_id>
    const m: Record<string, Set<string>> = {};
    for (const p of supplierPrices) {
      if (!p.brand || !p.supplier_id) continue;
      const key = `${p.catalog_item_id}|${p.brand.trim().toLowerCase()}`;
      (m[key] ??= new Set()).add(p.supplier_id);
    }
    return m;
  }, [supplierPrices]);

  // Tabs de recetas
  const [activeRecipeId, setActiveRecipeId] = useState<string>(
    recipes[0]?.id ?? '',
  );
  // Modal "Renombrar receta"
  const [renamingId, setRenamingId] = useState<string | null>(null);
  const [renameValue, setRenameValue] = useState('');

  // Reset activo si la receta dejó de existir.
  useEffect(() => {
    if (recipes.length === 0) {
      setActiveRecipeId('');
    } else if (!recipes.find((r) => r.id === activeRecipeId)) {
      setActiveRecipeId(recipes[0].id);
    }
  }, [recipes, activeRecipeId]);

  const activeRecipe = recipes.find((r) => r.id === activeRecipeId);
  const activeComponents = components.filter((c) => c.recipe_id === activeRecipeId);
  const activePrice = activeRecipeId ? recipePrices[activeRecipeId] : null;

  // ── Acciones ─────────────────────────────────────────────────────────────

  const [headerError, setHeaderError] = useState<string | null>(null);

  function runAction(fn: () => Promise<{ error?: string } | { success: true }>) {
    startTransition(async () => {
      const res = await fn();
      if (res && 'error' in res && res.error) {
        setHeaderError(res.error);
      } else {
        setHeaderError(null);
        router.refresh();
      }
    });
  }

  // ── Form de ítem (designación + unidad) ──────────────────────────────────

  const [designation, setDesignation] = useState(composite.designation);
  const [unitId, setUnitId] = useState(composite.unit_id ?? '');
  const dirty =
    designation.trim() !== composite.designation ||
    (unitId || null) !== composite.unit_id;

  function saveItemFields() {
    const fd = new FormData();
    fd.set('id', composite.id);
    fd.set('designation', designation);
    fd.set('unit_id', unitId);
    runAction(() => updateCompositeItem(fd));
  }

  // ── Render ───────────────────────────────────────────────────────────────

  const globalState = worstState(recipes);

  return (
    <div className="px-6 py-6">
      <div className="mx-auto max-w-5xl">

        {/* Back */}
        <Link
          href="/dashboard/oficina-tecnica/recetas"
          className="inline-flex items-center gap-1 text-xs text-gray-400 hover:text-gray-700 mb-4"
        >
          ← Recetas y compuestos
        </Link>

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-2 min-w-0">
            <EditIcon className="w-5 h-5 text-gray-500" />
            <div className="min-w-0">
              <h1 className="text-lg font-semibold text-gray-900 truncate">
                Editar compuesto · {composite.designation}
              </h1>
              <p className="mt-0.5 text-xs text-gray-500">
                {catName[composite.category_id] ?? '—'}
                {composite.family_id && ` · ${famName[composite.family_id] ?? '—'}`}
              </p>
            </div>
          </div>
          <span
            className={[
              'shrink-0 text-[10px] font-medium border rounded px-1.5 py-0.5',
              STATE_CLASS[globalState],
            ].join(' ')}
          >
            {STATE_LABEL[globalState]}
          </span>
        </div>

        {headerError && (
          <div className="mb-4 rounded-md border border-red-200 bg-red-50 px-3 py-2 text-xs text-red-700">
            {headerError}
          </div>
        )}

        {/* Form de ítem */}
        <div className="rounded-lg border border-gray-200 bg-white px-4 py-3 mb-6">
          <div className="grid grid-cols-1 sm:grid-cols-[2fr_1fr_auto] gap-3 items-end">
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
                Designación
              </label>
              <input
                type="text"
                value={designation}
                onChange={(e) => setDesignation(e.target.value)}
                maxLength={300}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm focus:outline-none focus:ring-1 focus:ring-gray-400"
              />
            </div>
            <div>
              <label className="block text-[10px] font-medium uppercase tracking-wider text-gray-400 mb-1">
                Unidad
              </label>
              <select
                value={unitId}
                onChange={(e) => setUnitId(e.target.value)}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
              >
                <option value="">— Sin unidad —</option>
                {units.map((u) => (
                  <option key={u.id} value={u.id}>{u.symbol} — {u.name}</option>
                ))}
              </select>
            </div>
            <button
              type="button"
              onClick={saveItemFields}
              disabled={!dirty || pending}
              className="rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 disabled:opacity-40 transition-colors"
            >
              Guardar
            </button>
          </div>
          <div className="mt-2 flex items-center gap-2 text-[11px] text-gray-400">
            <StackIcon className="w-3.5 h-3.5 text-blue-600" />
            <span>kind = composite (no editable)</span>
          </div>
        </div>

        {/* Sección recetas */}
        <div className="flex items-center justify-between mb-2">
          <h2 className="text-sm font-semibold text-gray-900">Recetas del compuesto</h2>
          <button
            type="button"
            onClick={() => {
              const name = window.prompt('Nombre de la nueva receta:');
              if (!name) return;
              runAction(async () => {
                const res = await createRecipe(composite.id, name);
                if ('success' in res && res.recipeId) {
                  setActiveRecipeId(res.recipeId);
                }
                return res;
              });
            }}
            disabled={pending}
            className="text-xs font-medium text-blue-700 hover:text-blue-900 disabled:opacity-40"
          >
            + Nueva receta
          </button>
        </div>

        {/* Tabs de recetas */}
        {recipes.length === 0 ? (
          <div className="rounded-lg border border-dashed border-gray-200 bg-white py-8 text-center mb-4">
            <p className="text-xs text-gray-500">Sin recetas. Creá la primera con &quot;+ Nueva receta&quot;.</p>
          </div>
        ) : (
          <div className="flex gap-1 mb-3 border-b border-gray-200 overflow-x-auto">
            {recipes.map((r) => {
              const active = r.id === activeRecipeId;
              return (
                <button
                  key={r.id}
                  onClick={() => setActiveRecipeId(r.id)}
                  className={[
                    'flex items-center gap-2 px-3 py-2 text-xs font-medium border-b-2 transition-colors -mb-px shrink-0',
                    active
                      ? 'border-blue-600 text-blue-700 bg-blue-50'
                      : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300',
                  ].join(' ')}
                >
                  <span
                    className={[
                      'w-1.5 h-1.5 rounded-full',
                      r.state === 'borrador'  ? 'bg-gray-400'    :
                      r.state === 'pendiente' ? 'bg-amber-500'   :
                                                'bg-emerald-500',
                    ].join(' ')}
                  />
                  <span>{r.name}</span>
                  {r.is_default && (
                    <span className="text-[9px] uppercase tracking-wider text-gray-400">default</span>
                  )}
                </button>
              );
            })}
          </div>
        )}

        {/* Acciones de receta activa */}
        {activeRecipe && (
          <div className="flex flex-wrap items-center justify-between gap-2 mb-3">
            <div className="flex items-center gap-3 text-xs text-gray-500">
              <span>
                Receta <strong className="text-gray-700">{activeRecipe.name}</strong>
                {' · '}
                <span className={['inline-block text-[10px] font-medium border rounded px-1.5 py-0.5',
                  STATE_CLASS[activeRecipe.state]].join(' ')}>
                  {STATE_LABEL[activeRecipe.state]}
                </span>
              </span>
              {activePrice && (
                <span>
                  Total: <strong className="text-gray-900">{fmtArs(activePrice.total)}</strong>
                  {activePrice.missing_count > 0 && (
                    <span className="ml-1 text-amber-700">
                      · {activePrice.missing_count} sin precio
                    </span>
                  )}
                </span>
              )}
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={() => {
                  setRenamingId(activeRecipe.id);
                  setRenameValue(activeRecipe.name);
                }}
                disabled={pending}
                className="text-[11px] text-gray-500 hover:text-gray-900 disabled:opacity-40"
              >
                Renombrar
              </button>
              {!activeRecipe.is_default && (
                <button
                  type="button"
                  onClick={() => runAction(() => setDefaultRecipe(activeRecipe.id))}
                  disabled={pending}
                  className="text-[11px] text-gray-500 hover:text-gray-900 disabled:opacity-40"
                >
                  Marcar como default
                </button>
              )}
              {recipes.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (!window.confirm(`¿Borrar la receta "${activeRecipe.name}"?`)) return;
                    runAction(() => deleteRecipe(activeRecipe.id));
                  }}
                  disabled={pending}
                  className="text-[11px] text-red-600 hover:text-red-800 disabled:opacity-40"
                >
                  Borrar receta
                </button>
              )}
            </div>
          </div>
        )}

        {/* Modal renombrar */}
        {renamingId && (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/30">
            <div className="bg-white rounded-lg border border-gray-200 p-4 w-full max-w-sm">
              <h3 className="text-sm font-semibold text-gray-900 mb-3">Renombrar receta</h3>
              <input
                autoFocus
                value={renameValue}
                onChange={(e) => setRenameValue(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    runAction(() => renameRecipe(renamingId!, renameValue));
                    setRenamingId(null);
                  } else if (e.key === 'Escape') {
                    setRenamingId(null);
                  }
                }}
                className="w-full rounded border border-gray-300 px-2 py-1.5 text-sm mb-3 focus:outline-none focus:ring-1 focus:ring-gray-400"
              />
              <div className="flex justify-end gap-2">
                <button
                  onClick={() => setRenamingId(null)}
                  className="text-xs text-gray-500 hover:text-gray-900"
                >
                  Cancelar
                </button>
                <button
                  onClick={() => {
                    runAction(() => renameRecipe(renamingId!, renameValue));
                    setRenamingId(null);
                  }}
                  className="rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700"
                >
                  Guardar
                </button>
              </div>
            </div>
          </div>
        )}

        {/* Tabla de componentes de la receta activa */}
        {activeRecipe && (
          <div className="rounded-lg bg-gray-50 border border-gray-200 p-3 mb-4">
            {activeComponents.length === 0 ? (
              <p className="text-xs text-gray-400 italic px-2 py-4 text-center">
                Sin componentes. Agregá el primero con &quot;+ Agregar componente&quot; abajo.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full text-xs">
                  <thead>
                    <tr className="text-left text-[10px] font-medium uppercase tracking-wider text-gray-400 border-b border-gray-200">
                      <th className="py-1.5 pl-2 pr-2">Componente</th>
                      <th className="py-1.5 px-2 text-right w-20">Cant.</th>
                      <th className="py-1.5 px-2 w-44">Marca</th>
                      <th className="py-1.5 px-2 w-44">Prov.</th>
                      <th className="py-1.5 px-2 text-right w-28">Precio u.</th>
                      <th className="py-1.5 px-2 w-8" />
                    </tr>
                  </thead>
                  <tbody>
                    {activeComponents.map((cmp) => {
                      const item = itemsById[cmp.component_item_id];
                      const resolved = activePrice?.components_resolved
                        .find((r) => r.component_id === cmp.id);
                      return (
                        <ComponentRow
                          key={cmp.id}
                          component={cmp}
                          item={item}
                          resolvedPrice={resolved?.unit_price_ars ?? null}
                          missing={resolved?.missing ?? true}
                          brands={item ? (brandsByItem[item.id] ?? []) : []}
                          suppliersForBrand={(brand: string | null) => {
                            if (!item || !brand) return [];
                            const set = suppliersByItemAndBrand[
                              `${item.id}|${brand.trim().toLowerCase()}`
                            ];
                            if (!set) return [];
                            return Array.from(set).map((id) => ({
                              id,
                              name: supplierName[id] ?? '—',
                            }));
                          }}
                          unitSym={unitSym}
                          catName={catName}
                          disabled={pending}
                          onUpdate={(patch) => runAction(() => updateComponent(cmp.id, patch))}
                          onRemove={() => {
                            if (!window.confirm('¿Eliminar este componente de la receta?')) return;
                            runAction(() => removeComponent(cmp.id));
                          }}
                        />
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )}

            {/* Combobox para agregar */}
            <div className="mt-3 pt-3 border-t border-gray-200">
              <ComponentSearchCombobox
                recipeId={activeRecipe.id}
                composite={composite}
                allItems={allItems}
                categories={categories}
                families={families}
                units={units}
                supplierPrices={supplierPrices}
                onAdded={() => router.refresh()}
                disabled={pending}
              />
            </div>
          </div>
        )}

        {/* Footer con botones de transición */}
        {activeRecipe && (
          <div className="flex justify-end gap-2 mt-4">
            {activeRecipe.state === 'borrador' && (
              <button
                type="button"
                onClick={() => runAction(() => transitionRecipeState(activeRecipe.id, 'pendiente'))}
                disabled={pending || activeComponents.length === 0}
                className="rounded bg-blue-600 px-3 py-1.5 text-xs font-medium text-white hover:bg-blue-700 disabled:opacity-40 transition-colors"
              >
                Enviar a Compras A
              </button>
            )}
            {(activeRecipe.state === 'pendiente' || activeRecipe.state === 'listo') && (
              <button
                type="button"
                onClick={() => {
                  if (!window.confirm(
                    '¿Estás seguro? La receta quedará oculta para Compras A hasta que la vuelvas a enviar.',
                  )) return;
                  runAction(() => transitionRecipeState(activeRecipe.id, 'borrador'));
                }}
                disabled={pending}
                className="rounded border border-red-300 px-3 py-1.5 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-40 transition-colors"
              >
                Volver a borrador
              </button>
            )}
          </div>
        )}
      </div>
    </div>
  );
}

// ──────────────────────────────────────────────────────────────────────────
// Fila editable de un componente
// ──────────────────────────────────────────────────────────────────────────

function ComponentRow({
  component,
  item,
  resolvedPrice,
  missing,
  brands,
  suppliersForBrand,
  unitSym,
  catName,
  disabled,
  onUpdate,
  onRemove,
}: {
  component: ComponentRow;
  item: ItemSlim | undefined;
  resolvedPrice: number | null;
  missing: boolean;
  brands: string[];
  suppliersForBrand: (brand: string | null) => { id: string; name: string }[];
  unitSym: Record<string, string>;
  catName: Record<string, string>;
  disabled: boolean;
  onUpdate: (patch: {
    quantity?: number;
    brand_locked?: boolean;
    brand_text?: string | null;
    supplier_locked?: boolean;
    supplier_id?: string | null;
  }) => void;
  onRemove: () => void;
}) {
  const [quantity, setQuantity] = useState(String(component.quantity));
  const [brandText, setBrandText] = useState(component.brand_text ?? '');

  useEffect(() => { setQuantity(String(component.quantity)); }, [component.quantity]);
  useEffect(() => { setBrandText(component.brand_text ?? ''); }, [component.brand_text]);

  const isComposite = item?.kind === 'composite';
  const availableSuppliers = suppliersForBrand(brandText || null);

  return (
    <tr className="border-b border-gray-100 last:border-0 hover:bg-white">
      {/* Componente */}
      <td className="py-2 pl-2 pr-2">
        <div className="flex items-center gap-2 min-w-0">
          {isComposite && (
            <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
                 className="w-3.5 h-3.5 shrink-0 text-blue-600">
              <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
              <path d="M4 12l8 4l8 -4" />
              <path d="M4 16l8 4l8 -4" />
            </svg>
          )}
          <div className="min-w-0">
            <div className="text-gray-900 truncate">{item?.designation ?? '— ítem desconocido —'}</div>
            <div className="text-[10px] text-gray-400">
              [{item ? (catName[item.category_id] ?? '—') : '—'}]
              {item?.unit_id && ` · u. base ${unitSym[item.unit_id] ?? '—'}`}
            </div>
          </div>
        </div>
      </td>

      {/* Cantidad */}
      <td className="py-2 px-2 text-right">
        <input
          type="text"
          inputMode="decimal"
          value={quantity}
          onChange={(e) => setQuantity(e.target.value)}
          onBlur={() => {
            const n = parseFloat(quantity.replace(',', '.'));
            if (!Number.isFinite(n) || n <= 0) {
              setQuantity(String(component.quantity));
              return;
            }
            if (n !== component.quantity) onUpdate({ quantity: n });
          }}
          disabled={disabled}
          className="w-16 rounded border border-gray-300 px-1.5 py-1 text-xs text-right focus:outline-none focus:ring-1 focus:ring-gray-400"
        />
      </td>

      {/* Marca */}
      <td className="py-2 px-2">
        <div className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={component.brand_locked}
            onChange={(e) => {
              const checked = e.target.checked;
              if (!checked) {
                onUpdate({ brand_locked: false, supplier_locked: false, supplier_id: null });
              } else {
                // Al activar lock, requerimos brand_text. Si no hay, usar la primera marca disponible.
                const initial = component.brand_text ?? brands[0] ?? '';
                if (!initial) {
                  window.alert('Este ítem no tiene marcas conocidas. Cargá una marca manual en el form de Compras A primero.');
                  return;
                }
                setBrandText(initial);
                onUpdate({ brand_locked: true, brand_text: initial });
              }
            }}
            disabled={disabled || isComposite}
            className="shrink-0"
          />
          {component.brand_locked ? (
            brands.length > 0 ? (
              <select
                value={brandText}
                onChange={(e) => {
                  setBrandText(e.target.value);
                  onUpdate({
                    brand_text: e.target.value,
                    // Si cambió la marca y había supplier locked, limpiar.
                    supplier_locked: false, supplier_id: null,
                  });
                }}
                disabled={disabled}
                className="flex-1 min-w-0 rounded border border-gray-300 px-1.5 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
              >
                {brands.map((b) => <option key={b} value={b}>{b}</option>)}
              </select>
            ) : (
              <input
                value={brandText}
                onChange={(e) => setBrandText(e.target.value)}
                onBlur={() => onUpdate({ brand_text: brandText })}
                placeholder="Marca…"
                disabled={disabled}
                className="flex-1 min-w-0 rounded border border-gray-300 px-1.5 py-1 text-xs focus:outline-none focus:ring-1 focus:ring-gray-400"
              />
            )
          ) : (
            <span className="text-[10px] text-gray-400">cualquier marca</span>
          )}
        </div>
      </td>

      {/* Proveedor */}
      <td className="py-2 px-2">
        <div className="flex items-center gap-1.5">
          <input
            type="checkbox"
            checked={component.supplier_locked}
            onChange={(e) => {
              onUpdate({
                supplier_locked: e.target.checked,
                supplier_id: e.target.checked ? component.supplier_id : null,
              });
            }}
            disabled={disabled || isComposite || !component.brand_locked}
            className="shrink-0"
          />
          {component.supplier_locked ? (
            <select
              value={component.supplier_id ?? ''}
              onChange={(e) => onUpdate({ supplier_id: e.target.value || null })}
              disabled={disabled}
              className="flex-1 min-w-0 rounded border border-gray-300 px-1.5 py-1 text-xs bg-white focus:outline-none focus:ring-1 focus:ring-gray-400"
            >
              <option value="">— Elegir —</option>
              {availableSuppliers.map((s) => (
                <option key={s.id} value={s.id}>{s.name}</option>
              ))}
            </select>
          ) : (
            <span className="text-[10px] text-gray-400">
              {component.brand_locked ? 'cualquiera' : '—'}
            </span>
          )}
        </div>
      </td>

      {/* Precio */}
      <td className="py-2 px-2 text-right">
        {missing ? (
          <span className="text-amber-700 text-[11px]">Sin precio</span>
        ) : (
          <span className="text-gray-900 font-mono text-xs">{fmtArs(resolvedPrice)}</span>
        )}
      </td>

      {/* Acciones */}
      <td className="py-2 px-2">
        <button
          type="button"
          onClick={onRemove}
          disabled={disabled}
          className="text-gray-400 hover:text-red-600 disabled:opacity-40"
          title="Eliminar componente"
        >
          <TrashIcon className="w-3.5 h-3.5" />
        </button>
      </td>
    </tr>
  );
}

'use client';

import { useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { useRouter, useSearchParams } from 'next/navigation';
import type { RecipeState } from '@/types';
import { matchesQuery } from '@/lib/textSearch';

// ── Props (shapes vienen de page.tsx) ──────────────────────────────────────

type Composite = {
  id: string;
  designation: string;
  category_id: string;
  family_id: string | null;
  unit_id: string | null;
};

type Recipe = {
  id: string;
  composite_item_id: string;
  name: string;
  is_default: boolean;
  state: RecipeState;
};

type Component = { id: string; recipe_id: string };

type Category = { id: string; name: string; display_order: number };
type Family = { id: string; name: string; category_id: string; kind: string };
type Unit = { id: string; symbol: string };

// ── Estilos de pill por state ──────────────────────────────────────────────

const STATE_LABEL: Record<RecipeState, string> = {
  borrador:  'Borrador',
  pendiente: 'Pendiente',
  listo:     'Listo',
};
const STATE_CLASS: Record<RecipeState, string> = {
  borrador:  'text-gray-600 bg-gray-100 border-gray-200',
  pendiente: 'text-amber-700 bg-amber-50 border-amber-200',
  listo:     'text-emerald-700 bg-emerald-50 border-emerald-200',
};

const STATE_ORDER: Record<RecipeState, number> = {
  borrador: 0, pendiente: 1, listo: 2,
};

/** "Peor" estado entre las recetas del compuesto (borrador < pendiente < listo). */
function worstState(recipes: Recipe[]): RecipeState {
  if (recipes.length === 0) return 'borrador';
  return recipes.reduce<RecipeState>((acc, r) =>
    STATE_ORDER[r.state] < STATE_ORDER[acc] ? r.state : acc,
    'listo',
  );
}

// ── Iconos SVG inline ──────────────────────────────────────────────────────

function StackIcon({ className = 'w-4 h-4' }: { className?: string }) {
  // tabler:stack-2
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M12 4l-8 4l8 4l8 -4l-8 -4" />
      <path d="M4 12l8 4l8 -4" />
      <path d="M4 16l8 4l8 -4" />
    </svg>
  );
}

function SearchIcon({ className = 'w-4 h-4' }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2"
         strokeLinecap="round" strokeLinejoin="round" className={className}>
      <circle cx="11" cy="11" r="7" />
      <path d="m21 21-4.3-4.3" />
    </svg>
  );
}

// ── Main ───────────────────────────────────────────────────────────────────

type StateFilter = 'todos' | RecipeState;

export default function RecipesDashboardClient({
  composites,
  recipes,
  components,
  categories,
  families,
  units,
}: {
  composites: Composite[];
  recipes: Recipe[];
  components: Component[];
  categories: Category[];
  families: Family[];
  units: Unit[];
}) {
  const [stateFilter, setStateFilter] = useState<StateFilter>('todos');
  const [query, setQuery] = useState('');

  // ── Banner notice (?notice=enviada) — patrón mínimo sin lib de toast.
  // Auto-dismiss 4s + limpieza del query param.
  const router = useRouter();
  const searchParams = useSearchParams();
  const noticeRaw = searchParams.get('notice');
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const msg = noticeRaw === 'enviada'
      ? 'Composición creada y enviada a Compras para cotización de precios.'
      : noticeRaw === 'publicada'
        ? 'Composición publicada: todos los componentes ya tienen precio oficial.'
        : null;
    if (msg) {
      setNotice(msg);
      const url = new URL(window.location.href);
      url.searchParams.delete('notice');
      window.history.replaceState({}, '', url.toString());
      const t = setTimeout(() => setNotice(null), 4000);
      return () => clearTimeout(t);
    }
  }, [noticeRaw, router]);

  // Lookups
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

  // Recipes por compuesto + components count por receta
  const recipesByComposite = useMemo(() => {
    const m: Record<string, Recipe[]> = {};
    for (const r of recipes) (m[r.composite_item_id] ??= []).push(r);
    return m;
  }, [recipes]);

  const componentsByRecipe = useMemo(() => {
    const m: Record<string, number> = {};
    for (const c of components) m[c.recipe_id] = (m[c.recipe_id] ?? 0) + 1;
    return m;
  }, [components]);

  // Enriquecer compuestos con su peor state.
  const enriched = useMemo(() => {
    return composites.map((c) => {
      const recs = recipesByComposite[c.id] ?? [];
      const state = worstState(recs);
      return { ...c, recipes: recs, state };
    });
  }, [composites, recipesByComposite]);

  // Filtros
  const filtered = useMemo(() => {
    let arr = enriched;
    if (stateFilter !== 'todos') {
      arr = arr.filter((c) => c.state === stateFilter);
    }
    const q = query.trim();
    if (q.length >= 1) {
      // Buscador tokenizado canónico (lib/textSearch): mismo comportamiento que
      // el cómputo de OT y el resto de buscadores — case/diacrítico/orden
      // insensible. Haystack incluye designación + categoría + familia para
      // que tokens partidos entre campos también matcheen.
      arr = arr.filter((c) => {
        const hay = [
          c.designation,
          catName[c.category_id] ?? '',
          c.family_id ? (famName[c.family_id] ?? '') : '',
        ].join(' ');
        return matchesQuery(hay, q);
      });
    }
    return arr;
  }, [enriched, stateFilter, query, catName, famName]);

  // Contadores por state (sobre el total enriched, no filtrado por buscador).
  const stateCounts = useMemo(() => {
    const counts = { todos: enriched.length, borrador: 0, pendiente: 0, listo: 0 };
    for (const c of enriched) counts[c.state]++;
    return counts;
  }, [enriched]);

  // Agrupar por Categoría → Familia.
  type Group = {
    catId: string;
    catName: string;
    catOrder: number;
    families: { famId: string | null; famName: string; composites: typeof filtered }[];
  };

  const grouped = useMemo<Group[]>(() => {
    const byCat = new Map<string, Group>();
    for (const c of filtered) {
      const catId = c.category_id;
      let g = byCat.get(catId);
      if (!g) {
        const cat = categories.find((x) => x.id === catId);
        g = {
          catId,
          catName: cat?.name ?? '—',
          catOrder: cat?.display_order ?? 999,
          families: [],
        };
        byCat.set(catId, g);
      }
      const famId = c.family_id;
      let fg = g.families.find((f) => f.famId === famId);
      if (!fg) {
        fg = {
          famId,
          famName: famId ? (famName[famId] ?? '—') : 'Sin familia',
          composites: [],
        };
        g.families.push(fg);
      }
      fg.composites.push(c);
    }
    const arr = Array.from(byCat.values());
    arr.sort((a, b) => a.catOrder - b.catOrder || a.catName.localeCompare(b.catName));
    for (const g of arr) g.families.sort((a, b) => a.famName.localeCompare(b.famName));
    return arr;
  }, [filtered, categories, famName]);

  // ── Render ────────────────────────────────────────────────────────────────

  const FILTER_TABS: { key: StateFilter; label: string; count: number }[] = [
    { key: 'todos',     label: 'Todos',     count: stateCounts.todos },
    { key: 'borrador',  label: 'Borrador',  count: stateCounts.borrador },
    { key: 'pendiente', label: 'Pendiente', count: stateCounts.pendiente },
    { key: 'listo',     label: 'Listo',     count: stateCounts.listo },
  ];

  return (
    <div className="px-6 py-6">
      <div className="mx-auto max-w-5xl">

        {/* Notice banner */}
        {notice && (
          <div className="mb-4 rounded-md border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs text-emerald-800 flex items-center justify-between">
            <span>✓ {notice}</span>
            <button
              onClick={() => setNotice(null)}
              className="text-emerald-700 hover:text-emerald-900 text-[14px] leading-none"
              aria-label="Cerrar"
            >
              ×
            </button>
          </div>
        )}

        {/* Header */}
        <div className="flex items-start justify-between gap-4 mb-5">
          <div className="flex items-center gap-2">
            <StackIcon className="w-5 h-5 text-blue-600" />
            <h1 className="text-lg font-semibold text-gray-900">Ítems compuestos</h1>
          </div>
          <Link
            href="/dashboard/oficina-tecnica/recetas/nuevo"
            className="rounded bg-gray-900 px-3 py-1.5 text-xs font-medium text-white hover:bg-gray-700 transition-colors"
          >
            + Nuevo
          </Link>
        </div>

        {/* Buscador */}
        <div className="relative mb-3">
          <SearchIcon className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Buscar compuesto por nombre…"
            className="w-full rounded border border-gray-300 pl-9 pr-3 py-2 text-sm focus:outline-none focus:ring-1 focus:ring-gray-400"
          />
        </div>

        {/* Tabs de estado */}
        <div className="flex gap-1 mb-6 border-b border-gray-200">
          {FILTER_TABS.map((tab) => {
            const active = stateFilter === tab.key;
            return (
              <button
                key={tab.key}
                onClick={() => setStateFilter(tab.key)}
                className={[
                  'px-3 py-2 text-xs font-medium border-b-2 transition-colors -mb-px',
                  active
                    ? 'border-blue-600 text-blue-700 bg-blue-50'
                    : 'border-transparent text-gray-500 hover:text-gray-700 hover:border-gray-300',
                ].join(' ')}
              >
                {tab.label} · {tab.count}
              </button>
            );
          })}
        </div>

        {/* Empty state */}
        {grouped.length === 0 && (
          <div className="rounded-lg border border-dashed border-gray-200 bg-white py-14 text-center">
            <p className="text-sm font-medium text-gray-900">
              {composites.length === 0
                ? 'Sin compuestos todavía'
                : 'Ningún compuesto coincide con los filtros'}
            </p>
            <p className="mt-1 text-xs text-gray-500">
              {composites.length === 0
                ? 'Creá el primer compuesto con el botón "+ Nuevo".'
                : 'Probá cambiar el filtro de estado o el texto del buscador.'}
            </p>
          </div>
        )}

        {/* Lista agrupada */}
        {grouped.map((cat) => (
          <div key={cat.catId} className="mb-6">
            <h2 className="text-[11px] font-semibold uppercase tracking-wider text-gray-400 mb-2">
              {cat.catName}
            </h2>
            {cat.families.map((fam) => (
              <div key={fam.famId ?? 'none'} className="mb-3">
                <h3 className="text-[10px] font-medium uppercase tracking-wider text-gray-400 pl-2 mb-1.5">
                  {fam.famName}
                </h3>
                <ul className="space-y-1">
                  {fam.composites.map((c) => (
                    <li key={c.id}>
                      <Link
                        href={`/dashboard/oficina-tecnica/recetas/${c.id}`}
                        className="flex items-center gap-3 rounded border border-gray-200 bg-white px-3 py-2.5 hover:bg-gray-50 transition-colors"
                      >
                        <StackIcon className="w-[18px] h-[18px] text-blue-600 shrink-0" />
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-gray-900 truncate">
                            {c.designation}
                            {c.unit_id && (
                              <span className="ml-2 text-[11px] font-normal text-gray-400">
                                · {unitSym[c.unit_id] ?? '—'}
                              </span>
                            )}
                          </p>
                          <p className="mt-0.5 text-[11px] text-gray-500 truncate">
                            {c.recipes.length === 1
                              ? `1 composición · ${c.recipes[0].name} · ${componentsByRecipe[c.recipes[0].id] ?? 0} componentes`
                              : `${c.recipes.length} composiciones · ${c.recipes.map((r) => r.name).join(', ')}`}
                          </p>
                        </div>
                        <span
                          className={[
                            'shrink-0 text-[10px] font-medium border rounded px-1.5 py-0.5',
                            STATE_CLASS[c.state],
                          ].join(' ')}
                        >
                          {STATE_LABEL[c.state]}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </div>
            ))}
          </div>
        ))}
      </div>
    </div>
  );
}

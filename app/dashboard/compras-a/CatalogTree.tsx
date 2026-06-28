'use client';

import { useMemo, useState } from 'react';
import { ChevronRight, ChevronLeft } from 'lucide-react';
import type { Cat, Fam, Item, Price } from './types';

// ── Tanda 1 — Árbol cascada categoría→familia ─────────────────────────────────
// Reemplaza las dos columnas separadas (Categorías | Familias) por UNA cascada
// (criterio OT, ver StructureColumn). Porta la estructura/clases del mockup
// `docs/superpowers/mockups/compras-a-carga-precios-v2.html` (sección `.tree`)
// a utilidades Tailwind tokenizadas.
//
// Sólo SHELL/navegación: reusa el handler `selFam` del padre (que ya limpia
// priceViewId) y el bridge `famCatId` para filtrar familias por
// categoría. Cero queries nuevas: counts y cobertura se derivan de `items`
// + `pricesByItem` ya disponibles en el padre.

export default function CatalogTree({
  categories,
  families,
  items,
  pricesByItem,
  famCatId,
  selectedCatId,
  selectedFamId,
  selFam,
  onCollapse,
}: {
  categories: Cat[];
  families: Fam[];
  items: Item[];
  pricesByItem: Record<string, Price[]>;
  /** family_id → category_id (bridge subcategoría del padre). */
  famCatId: Record<string, string>;
  selectedCatId: string;
  selectedFamId: string;
  /** Selecciona una familia (limpia priceViewId y fija su categoría). */
  selFam: (id: string) => void;
  /** Colapsar el árbol (lo maneja el shell en PurchasesClient). */
  onCollapse: () => void;
}) {
  // Categorías abiertas (despliegue local, independiente de la selección — igual
  // que el árbol de OT). Al montar, abre la categoría de la familia seleccionada
  // (o la categoría seleccionada) para que la selección activa quede visible.
  const [openCatIds, setOpenCatIds] = useState<Set<string>>(() => {
    const initial = new Set<string>();
    if (selectedFamId && famCatId[selectedFamId]) initial.add(famCatId[selectedFamId]);
    else if (selectedCatId) initial.add(selectedCatId);
    return initial;
  });

  function toggleCat(id: string) {
    setOpenCatIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  }

  // Familias agrupadas por categoría (vía el bridge famCatId).
  const famsByCat = useMemo(() => {
    const m: Record<string, Fam[]> = {};
    for (const f of families) {
      const cid = famCatId[f.id];
      if (!cid) continue;
      (m[cid] ??= []).push(f);
    }
    return m;
  }, [families, famCatId]);

  // Conteo de ítems por familia (ítems con family_id === fam.id).
  const itemCountByFam = useMemo(() => {
    const m: Record<string, number> = {};
    for (const it of items) {
      if (it.family_id) m[it.family_id] = (m[it.family_id] ?? 0) + 1;
    }
    return m;
  }, [items]);

  // Cobertura por familia: ítems con ≥1 precio / total de ítems de la familia.
  // Derivada de items + pricesByItem (sin queries). 0 ítems → cov 0.
  const covByFam = useMemo(() => {
    const total: Record<string, number> = {};
    const withPrice: Record<string, number> = {};
    for (const it of items) {
      if (!it.family_id) continue;
      total[it.family_id] = (total[it.family_id] ?? 0) + 1;
      if ((pricesByItem[it.id]?.length ?? 0) > 0) {
        withPrice[it.family_id] = (withPrice[it.family_id] ?? 0) + 1;
      }
    }
    const m: Record<string, number> = {};
    for (const fid of Object.keys(total)) {
      const t = total[fid];
      m[fid] = t > 0 ? Math.round(((withPrice[fid] ?? 0) / t) * 100) : 0;
    }
    return m;
  }, [items, pricesByItem]);

  // Punto warn por categoría = señal REAL (no inventada): la categoría tiene al
  // menos un ítem (con familia) sin ningún precio cargado → cobertura incompleta.
  const warnByCat = useMemo(() => {
    const m: Record<string, boolean> = {};
    for (const it of items) {
      const cid = it.family_id ? famCatId[it.family_id] : null;
      if (!cid) continue;
      if ((pricesByItem[it.id]?.length ?? 0) === 0) m[cid] = true;
    }
    return m;
  }, [items, pricesByItem, famCatId]);

  return (
    <aside className="flex h-full flex-col overflow-hidden border-r border-line bg-surface transition-theme">
      {/* Header del árbol */}
      <div className="flex h-[54px] shrink-0 items-center gap-2 border-b border-line px-3">
        <span className="text-ui-label font-semibold uppercase tracking-label text-muted">
          Catálogo
        </span>
        <span className="flex-1" />
        <button
          type="button"
          onClick={onCollapse}
          title="Colapsar árbol"
          aria-label="Colapsar árbol"
          className="flex h-7 w-7 items-center justify-center rounded-input text-faint transition-theme hover:bg-raise hover:text-fg"
        >
          <ChevronLeft size={18} strokeWidth={2} aria-hidden />
        </button>
      </div>

      {/* Cuerpo scrolleable */}
      <div className="flex-1 overflow-y-auto px-2 pb-7 pt-2">
        {categories.length === 0 ? (
          <p className="px-2 py-4 text-ui-sm italic text-faint">Sin categorías.</p>
        ) : (
          categories.map((cat) => {
            const open = openCatIds.has(cat.id);
            const fams = famsByCat[cat.id] ?? [];
            const catCount = fams.reduce((a, f) => a + (itemCountByFam[f.id] ?? 0), 0);
            return (
              <div key={cat.id} className="mb-0.5">
                {/* Fila categoría (plegable) */}
                <button
                  type="button"
                  onClick={() => toggleCat(cat.id)}
                  aria-expanded={open}
                  className="flex h-9 w-full items-center gap-2 rounded-input px-2 text-left transition-theme hover:bg-row-hover"
                >
                  <ChevronRight
                    size={13}
                    strokeWidth={2}
                    aria-hidden
                    className={`shrink-0 transition-transform duration-200 ${
                      open ? 'rotate-90 text-accent-ink' : 'text-faint'
                    }`}
                  />
                  <span
                    className={`min-w-0 flex-1 truncate text-[13px] font-semibold ${
                      open ? 'text-accent-ink' : 'text-fg'
                    }`}
                    title={cat.name}
                  >
                    {cat.name}
                  </span>
                  {/* Contador en slot de ancho fijo + puntito de estado anclado a
                      la derecha (verde = todo con precio · gris = faltan precios).
                      El ancho fijo del número mantiene la columna de puntitos
                      alineada sin importar la cantidad de dígitos. */}
                  <span className="w-7 shrink-0 text-right text-ui-label tabular-nums text-faint">{catCount}</span>
                  <span className="grid w-3 shrink-0 place-items-center" aria-hidden>
                    {catCount > 0 && (
                      <span
                        className={`h-1.5 w-1.5 rounded-full ${warnByCat[cat.id] ? 'bg-faint' : 'bg-pos'}`}
                        title={warnByCat[cat.id] ? 'Le faltan precios' : 'Todos los ítems con precio'}
                      />
                    )}
                  </span>
                </button>

                {/* Familias de la categoría desplegada (guía hairline) */}
                {open && (
                  <div className="ml-2 border-l border-line py-0.5 pl-2">
                    {fams.length === 0 ? (
                      <p className="px-2 py-1.5 text-ui-sm italic text-faint">Sin familias.</p>
                    ) : (
                      fams.map((fam) => {
                        const on = selectedFamId === fam.id;
                        const cov = covByFam[fam.id] ?? 0;
                        const isHiCov = cov >= 70;
                        return (
                          <button
                            key={fam.id}
                            type="button"
                            onClick={() => selFam(fam.id)}
                            title={`Cobertura de precios ${cov}%`}
                            className={`group relative flex w-full flex-col gap-1 rounded-input px-2.5 py-2 text-left transition-theme ${
                              on ? 'bg-raise' : 'hover:bg-row-hover'
                            }`}
                          >
                            {on && (
                              <span
                                aria-hidden
                                className="absolute -left-[9px] top-1.5 bottom-1.5 w-[2.5px] rounded bg-accent animate-navglow"
                              />
                            )}
                            <span className="flex items-center gap-2">
                              <span
                                className={`min-w-0 flex-1 truncate text-[12.5px] ${
                                  on
                                    ? 'font-semibold text-accent-ink'
                                    : 'text-muted group-hover:text-fg'
                                }`}
                                title={fam.name}
                              >
                                {fam.name}
                              </span>
                              <span className="shrink-0 text-[10px] tabular-nums text-faint">
                                {itemCountByFam[fam.id] ?? 0}
                              </span>
                            </span>
                            {/* Cobertura: barra fina. Track siempre; el span sólo
                                si hay cobertura (cov>0). Color por nivel. */}
                            <span className="block h-[2px] overflow-hidden rounded-full bg-bar-track">
                              {cov > 0 && (
                                <span
                                  className={`block h-full rounded-full ${
                                    isHiCov ? 'bg-accent' : 'bg-warn'
                                  }`}
                                  style={{ width: `${Math.max(cov, 2)}%` }}
                                />
                              )}
                            </span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </aside>
  );
}

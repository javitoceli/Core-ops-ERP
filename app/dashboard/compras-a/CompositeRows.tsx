'use client';

import { useState, useEffect, Fragment } from 'react';
import type { UsdRateInfo } from '@/lib/usd-rate';
import { matchesQuery, normalizeForSearch } from '@/lib/textSearch';
import { TONE_BADGE_CLASS, compositeLabel, compositeTone } from '@/lib/priceMaturity';
import { fmtArsInt, COST_LABEL, Stack2Icon, EMPTY_COMPOSITE_INFO, RowCaret, rowToggleProps } from './helpers';
import { CompositeCascade } from './CompositeCascade';
import type { Fam, Item, Supplier, Unit, Price, CompositeInfo } from './types';

// ── CompositeListRow (Fase 2.E — B4/B7) ───────────────────────────────────────
// Fila de un compuesto en la lista de Compras A (layout de 7 columnas, igual que
// SearchSection / filtro Compuestos): ícono Stack2, estado/marca/precio readonly
// derivados de la receta default. SIN columna de acciones: la FILA es clickeable
// (caret) y despliega/colapsa la cascada de composiciones (mismo onToggle).
export function CompositeListRow({
  item, info, catMap, famMap, unitMap, pricesByItem, suppliers, units, usdRateInfo,
  expanded, onToggle,
}: {
  item: Item;
  info: CompositeInfo;
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  expanded: boolean;
  onToggle: () => void;
}) {
  // Fase 2.I (B5) — total del compuesto ACTIVO: se actualiza al instante cuando
  // la cascada recalcula (onTotalChange), sin router.refresh global. Resync con
  // props al navegar/refrescar.
  const [localTotal, setLocalTotal] = useState(info.total);
  useEffect(() => { setLocalTotal(info.total); }, [info.total]);
  return (
    <Fragment>
      <tr
        {...rowToggleProps(onToggle)}
        aria-expanded={expanded}
        data-testid="composite-catalog-row"
        className={`cursor-pointer transition-theme ${expanded ? 'bg-row-hover' : 'hover:bg-row-hover'}`}
      >
        <td className="px-3 py-2 text-fg">
          <span className="inline-flex items-center gap-1.5">
            <RowCaret open={expanded} />
            <Stack2Icon className="w-3.5 h-3.5 text-info shrink-0" />
            {item.designation}
          </span>
        </td>
        <td className="px-3 py-2 text-muted whitespace-nowrap">
          {catMap[item.category_id] ?? '—'}
          {item.family_id && famMap[item.family_id] && (
            <span className="text-faint"> · {famMap[item.family_id].name}</span>
          )}
        </td>
        <td className="px-3 py-2 text-muted whitespace-nowrap">
          {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
        </td>
        <td className="px-3 py-2">
          <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[compositeTone(info.compositeState)]}`}>
            {compositeLabel(info.compositeState)}
          </span>
        </td>
        <td className="px-3 py-2 text-muted whitespace-nowrap">{info.recipeName ?? '—'}</td>
        <td className="px-3 py-2 tabular-nums font-medium text-fg whitespace-nowrap">{fmtArsInt(localTotal)}</td>
        <td className="px-3 py-2 text-faint whitespace-nowrap">Compuesto</td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={7} className="px-4 py-3 bg-inset border-b border-line">
            <CompositeCascade
              info={info} pricesByItem={pricesByItem} suppliers={suppliers}
              units={units} unitMap={unitMap} usdRateInfo={usdRateInfo}
              onTotalChange={setLocalTotal}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

// Fase 2.I (B5) — fila de compuesto en ItemsSection (browse por familia). Es un
// componente (no inline en el map) para poder mantener el total local del
// compuesto activo y actualizarlo al instante desde la cascada (onTotalChange).
export function CompositeItemRow({
  item, info, expanded, onToggle, unitMap, pricesByItem, suppliers, units, usdRateInfo,
}: {
  item: Item;
  info: CompositeInfo;
  expanded: boolean;
  onToggle: () => void;
  unitMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
}) {
  const [localTotal, setLocalTotal] = useState(info.total);
  useEffect(() => { setLocalTotal(info.total); }, [info.total]);
  return (
    <Fragment>
      <tr
        {...rowToggleProps(onToggle)}
        aria-expanded={expanded}
        data-testid="composite-catalog-row"
        className={`cursor-pointer transition-theme ${expanded ? 'bg-row-hover' : 'hover:bg-row-hover'}`}
      >
        <td className="px-3 py-2 text-fg">
          <span className="inline-flex items-center gap-1.5">
            <RowCaret open={expanded} />
            <Stack2Icon className="w-3.5 h-3.5 text-info shrink-0" />
            {item.designation}
          </span>
        </td>
        <td className="px-3 py-2 text-muted whitespace-nowrap">
          {item.unit_id ? (unitMap[item.unit_id] ?? '—') : '—'}
        </td>
        <td className="px-3 py-2 text-muted whitespace-nowrap">{COST_LABEL[item.cost_type]}</td>
        <td className="px-3 py-2">
          <span className={`inline-block text-[10px] border rounded px-1.5 py-0.5 font-medium ${TONE_BADGE_CLASS[compositeTone(info.compositeState)]}`}>
            {compositeLabel(info.compositeState)}
          </span>
        </td>
        <td className="px-3 py-2 text-muted whitespace-nowrap">{info.recipeName ?? '—'}</td>
        <td className="px-3 py-2 tabular-nums font-medium text-fg whitespace-nowrap">{fmtArsInt(localTotal)}</td>
        <td className="px-3 py-2 text-faint whitespace-nowrap">Compuesto</td>
        <td className="px-3 py-2 text-faint">—</td>
      </tr>
      {expanded && (
        <tr>
          <td colSpan={8} className="px-4 py-3 bg-inset border-b border-line">
            <CompositeCascade
              info={info} pricesByItem={pricesByItem} suppliers={suppliers}
              units={units} unitMap={unitMap} usdRateInfo={usdRateInfo}
              onTotalChange={setLocalTotal}
            />
          </td>
        </tr>
      )}
    </Fragment>
  );
}

// ── CompositesFilterSection (Fase 2.E — B8) ───────────────────────────────────
// Vista "Compuestos" del buscador: lista TODOS los compuestos vivos del catálogo
// agrupados por categoría. Acceso autónomo de Compras a los compuestos (Vía 3),
// reusando la misma fila + cascada.
export function CompositesFilterSection({
  items, compositeInfoByItemId, catMap, famMap, unitMap, pricesByItem,
  suppliers, units, usdRateInfo, priceViewId, toggleView, q,
}: {
  items: Item[];
  compositeInfoByItemId: Record<string, CompositeInfo>;
  catMap: Record<string, string>;
  famMap: Record<string, Fam>;
  unitMap: Record<string, string>;
  pricesByItem: Record<string, Price[]>;
  suppliers: Supplier[];
  units: Unit[];
  usdRateInfo: UsdRateInfo;
  priceViewId: string | null;
  toggleView: (id: string) => void;
  // Fase 2.G (B6) — texto del buscador: filtra los compuestos manteniendo el
  // filtro "Compuestos" activo.
  q: string;
}) {
  const allComposites = items.filter((i) => i.kind === 'composite');
  if (allComposites.length === 0) {
    return <div className="p-8 text-center"><p className="text-sm text-faint italic">Sin compuestos en el catálogo.</p></div>;
  }
  // Fase 2.H (B11B) — filtro por tokens (designación / familia / categoría).
  // Motor único lib/textSearch (matchesQuery): query vacío → matchea todo.
  const composites = allComposites.filter((i) =>
    matchesQuery(
      `${i.designation} ${i.family_id ? (famMap[i.family_id]?.name ?? '') : ''} ${catMap[i.category_id] ?? ''}`,
      q,
    ));
  if (composites.length === 0) {
    return (
      <div className="p-8 text-center">
        <p className="text-sm text-faint italic">Sin compuestos que coincidan con «{q.trim()}».</p>
      </div>
    );
  }
  // Fase 2.H (B11C) — jerarquía CATEGORÍA > familia (no mezclar familias de
  // distintas categorías por orden alfabético). Compuestos sin familia → "Sin familia".
  type FamGroup = { key: string; famName: string; list: Item[] };
  type CatGroup = { key: string; catName: string; fams: Map<string, FamGroup> };
  const byCat = new Map<string, CatGroup>();
  for (const it of composites) {
    const catName = catMap[it.category_id] ?? 'Sin categoría';
    const cg = byCat.get(it.category_id) ?? { key: it.category_id, catName, fams: new Map<string, FamGroup>() };
    byCat.set(it.category_id, cg);
    const famKey = it.family_id ?? 'sin-familia';
    const famName = it.family_id ? (famMap[it.family_id]?.name ?? 'Sin familia') : 'Sin familia';
    const fg = cg.fams.get(famKey) ?? { key: famKey, famName, list: [] };
    cg.fams.set(famKey, fg);
    fg.list.push(it);
  }
  const catGroups = Array.from(byCat.values()).sort((a, b) => a.catName.localeCompare(b.catName));

  return (
    <div className="p-4 space-y-5">
      <p className="text-[10px] text-faint">
        {composites.length} compuesto{composites.length !== 1 ? 's' : ''}
        {normalizeForSearch(q).length > 0 ? ` para «${q.trim()}»` : ''} · estructura definida por Oficina Técnica · cargás precios de los componentes
      </p>
      {catGroups.map((cg) => {
        const fams = Array.from(cg.fams.values()).sort((a, b) => a.famName.localeCompare(b.famName));
        return (
          <div key={cg.key} className="space-y-2">
            <div className="flex items-center gap-1.5 border-b border-line pb-1">
              <Stack2Icon className="w-4 h-4 text-info" />
              <span className="text-xs font-semibold uppercase tracking-wider text-fg">{cg.catName}</span>
            </div>
            {fams.map((fg) => (
              <div key={fg.key} className="rounded-lg border border-line overflow-hidden bg-surface-2">
                <div className="bg-inset px-3 py-1.5 border-b border-line flex items-center gap-1.5">
                  <span className="text-[10px] font-semibold uppercase tracking-wider text-muted">{fg.famName}</span>
                  <span className="text-[10px] text-faint">{fg.list.length}</span>
                </div>
                <table className="w-full text-xs table-fixed">
                  {/* Anchos compartidos entre TODAS las tarjetas/familias: colgroup
                      idéntico + table-fixed → las columnas caen alineadas
                      verticalmente de una tarjeta a la siguiente (Designación
                      absorbe el sobrante), como una planilla. Mismo criterio que
                      SearchSection y la tabla de carga de precios.
                      Columnas: Designación (flex) · Categoría · Familia · Un. ·
                      Estado · Composición · Precio (ARS) · (tipo).
                      OJO: <colgroup> sólo admite <col> como hijos — sin espacios
                      ni comentarios en la misma línea (hydration error de React). */}
                  <colgroup>
                    <col className="w-auto" />
                    <col className="w-[180px]" />
                    <col className="w-[46px]" />
                    <col className="w-[118px]" />
                    <col className="w-[150px]" />
                    <col className="w-[120px]" />
                    <col className="w-[96px]" />
                  </colgroup>
                  <thead>
                    <tr className="bg-inset text-muted text-left">
                      <th className="px-3 py-1.5 font-medium">Designación</th>
                      <th className="px-3 py-1.5 font-medium whitespace-nowrap">Categoría · Familia</th>
                      <th className="px-3 py-1.5 font-medium">Un.</th>
                      <th className="px-3 py-1.5 font-medium">Estado</th>
                      <th className="px-3 py-1.5 font-medium">Composición</th>
                      <th className="px-3 py-1.5 font-medium whitespace-nowrap">Precio (ARS)</th>
                      <th className="px-3 py-1.5 font-medium"></th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-line">
                    {fg.list.map((item) => (
                      <CompositeListRow
                        key={item.id} item={item}
                        info={compositeInfoByItemId[item.id] ?? EMPTY_COMPOSITE_INFO}
                        catMap={catMap} famMap={famMap} unitMap={unitMap}
                        pricesByItem={pricesByItem} suppliers={suppliers} units={units}
                        usdRateInfo={usdRateInfo}
                        expanded={priceViewId === item.id} onToggle={() => toggleView(item.id)}
                      />
                    ))}
                  </tbody>
                </table>
              </div>
            ))}
          </div>
        );
      })}
    </div>
  );
}

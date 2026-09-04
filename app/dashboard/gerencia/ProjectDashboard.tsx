'use client';

import { useEffect, useMemo, useState } from 'react';
import type {
  ProjectRow, RevisionRow, LevelRow, TypologyRow,
  ItemRow, SectionRow, CategoryRow,
} from './types';

// ── Paleta por token (Design System §2/§8) ──────────────────────────────────
// Cada entrada identifica un segmento del precio en la tarjeta (punto de color
// + borde izquierdo en la cascada) y en el gráfico de composición. Las tarjetas
// son superficies neutras del tema: el color es una firma, no un relleno.
// `fill` es un valor CSS resuelto por token (funciona en los 3 temas).

type Pastel = { bg: string; border: string; chip: string; fill: string; label: string };

const CARD_BG = 'bg-surface-2';
const CARD_BORDER = 'border-line';

const PALETTE: Record<string, Pastel> = {
  // Par canónico app-wide: Material = acento (lima) · M.O. = teal --mdo.
  materials:    { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-accent',      fill: 'var(--accent)',      label: 'text-fg' },
  labor:        { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-mdo',         fill: 'var(--mdo)',         label: 'text-fg' },
  benMat:       { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-info',        fill: 'var(--info)',        label: 'text-fg' },
  benGen:       { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-info-violet', fill: 'var(--info-violet)', label: 'text-fg' },
};

// Ajustes ad-hoc — se asignan por índice. Tonos derivados de tokens (los
// mezclados con `--bg` bajan la intensidad sin salir de la capa de tokens).
const ADJ_COLORS: Pastel[] = [
  { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-warn',        fill: 'var(--warn)',        label: 'text-fg' },
  { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-accent-deep', fill: 'var(--accent-deep)', label: 'text-fg' },
  { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-bar-fill',    fill: 'var(--bar-fill)',    label: 'text-fg' },
  { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-info',        fill: 'color-mix(in srgb, var(--info) 55%, var(--bg))',        label: 'text-fg' },
  { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-info-violet', fill: 'color-mix(in srgb, var(--info-violet) 55%, var(--bg))', label: 'text-fg' },
  { bg: CARD_BG, border: CARD_BORDER, chip: 'bg-mdo',         fill: 'color-mix(in srgb, var(--mdo) 55%, var(--bg))',         label: 'text-fg' },
];

// ── Helpers ──────────────────────────────────────────────────────────────────

/** Formato ARS completo, sin decimales — uso por defecto en valores ejecutivos. */
function fmt(n: number): string { return '$ ' + Math.round(n).toLocaleString('es-AR'); }

/** Abreviado — solo para etiquetas muy compactas (chips, leyendas). */
function fmtTiny(n: number): string {
  if (!n) return '$ 0';
  if (n >= 1_000_000) return '$ ' + (n / 1_000_000).toFixed(1).replace('.', ',') + 'M';
  if (n >= 10_000)    return '$ ' + Math.round(n / 1_000) + 'k';
  return '$ ' + Math.round(n).toLocaleString('es-AR');
}

function pct(n: number): string {
  // Máximo 1 decimal, sin ceros innecesarios.
  const r = Math.round(n * 10) / 10;
  const fixed = Number.isInteger(r) ? r.toFixed(0) : r.toFixed(1).replace('.', ',');
  return fixed + '%';
}

/** Trunca a 1 decimal y devuelve número (para inputs/sliders). */
function clamp1dec(n: number, min: number, max: number): number {
  const v = Math.max(min, Math.min(max, n));
  return Math.round(v * 10) / 10;
}

// ── Tipos internos ───────────────────────────────────────────────────────────

type AdjustmentBase = 'materials' | 'labor' | 'direct';
type Adjustment = { id: string; name: string; pct: number; base?: AdjustmentBase };

const ADJ_BASE_LABEL: Record<AdjustmentBase, string> = {
  materials: 'Materiales',
  labor:     'Mano de Obra',
  direct:    'Total directo',
};

type LevelStats = {
  id: string; name: string; description: string | null;
  multiplier: number; order: number;
  materials: number; labor: number; total: number;
};

/** Lee el estado persistido en localStorage para una revisión. Usado como lazy
 *  initializer de useState (R9 — anti-flicker, sin useEffect de lectura post-montaje).
 *  Devuelve defaults si no hay window, no hay dato, o el JSON está corrupto. */
function readStoredGerenciaState(key: string): {
  benMatPct: number; benGenPct: number; adjustments: Adjustment[];
} {
  const fallback = { benMatPct: 25, benGenPct: 15, adjustments: [] as Adjustment[] };
  if (typeof window === 'undefined') return fallback;
  try {
    const raw = window.localStorage.getItem(key);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as {
      benMatPct?: number; benGenPct?: number;
      adjustments?: Array<{ id?: string; name?: string; pct?: number; base?: string }>;
    };
    return {
      benMatPct: typeof parsed.benMatPct === 'number' ? parsed.benMatPct : 25,
      benGenPct: typeof parsed.benGenPct === 'number' ? parsed.benGenPct : 15,
      adjustments: Array.isArray(parsed.adjustments)
        ? parsed.adjustments
            .filter((a) => a && typeof a.id === 'string')
            .map((a) => ({
              id: a.id as string,
              name: typeof a.name === 'string' ? a.name : 'Ajuste',
              pct:  typeof a.pct === 'number' ? clamp1dec(a.pct, 0, 100) : 0,
              base: (a.base === 'materials' || a.base === 'labor' ? a.base : 'direct') as AdjustmentBase,
            }))
        : [],
    };
  } catch {
    // localStorage corrupto — ignorar y usar defaults
    return fallback;
  }
}

// ── Component ────────────────────────────────────────────────────────────────

export default function ProjectDashboard(props: {
  project: ProjectRow;
  revision: RevisionRow;
  allRevisionsForProject: RevisionRow[];
  onSelectRevision: (id: string) => void;
  levels: LevelRow[];
  typologies: TypologyRow[];
  items: ItemRow[];
  sections: SectionRow[];
  categories: CategoryRow[];
}) {
  const {
    project, revision, allRevisionsForProject, onSelectRevision,
    levels, typologies, items, sections, categories,
  } = props;

  // ── State ────────────────────────────────────────────────────────────────
  // Defaults: 25% materiales (regla de negocio), 15% general.
  // Persistencia local por revisión (localStorage). No toca la DB porque
  // todavía no hay snapshot/cierre de revisión que guarde estos valores.
  const STORAGE_KEY = `gerencia:rev:${revision.id}:v2`;
  // Lazy init desde localStorage (R9, anti-flicker): este panel sólo monta
  // client-side (el padre lo renderiza recién al seleccionar proyecto+revisión,
  // con key={revision.id}), así que no hay SSR contra el que des-hidratar y leer
  // en el initializer evita el flicker default→stored del viejo useEffect de lectura.
  const [benMatPct, setBenMatPct] = useState<number>(() => readStoredGerenciaState(STORAGE_KEY).benMatPct);
  const [benGenPct, setBenGenPct] = useState<number>(() => readStoredGerenciaState(STORAGE_KEY).benGenPct);
  const [adjustments, setAdjustments] = useState<Adjustment[]>(() => readStoredGerenciaState(STORAGE_KEY).adjustments);
  const [selectedLevelId, setSelectedLevelId] = useState<string | null>(null);

  // Persistencia automática. El estado ya nace de localStorage (lazy init), así
  // que la primera escritura reescribe el mismo valor (idempotente).
  useEffect(() => {
    if (typeof window === 'undefined') return;
    try {
      window.localStorage.setItem(
        STORAGE_KEY,
        JSON.stringify({ benMatPct, benGenPct, adjustments }),
      );
    } catch {
      // cuota llena u otro error — no bloquea la UI
    }
  }, [STORAGE_KEY, benMatPct, benGenPct, adjustments]);

  // ── Pre-cómputo: secciones por categoría → cost_type/name/variosPct ──────
  const sectionByCat = useMemo(() => {
    const m = new Map<string, { costType: string; name: string; variosPct: number }>();
    const catName = new Map(categories.map((c) => [c.id, c.name] as const));
    for (const s of sections) {
      m.set(s.catalog_category_id, {
        costType: s.cost_type,
        name: catName.get(s.catalog_category_id) ?? 'Sin nombre',
        variosPct: Number(s.varios_pct ?? 0),
      });
    }
    return m;
  }, [sections, categories]);

  // Multiplicador agregado tipología → revisión
  const typoData = useMemo(() => {
    const lvlByTypo:   Record<string, LevelRow> = {};
    const totalMul:    Record<string, number>   = {};
    const lvlMap = new Map(levels.map((l) => [l.id, l] as const));
    for (const t of typologies) {
      const lvl = lvlMap.get(t.level_id);
      if (!lvl) continue;
      lvlByTypo[t.id] = lvl;
      totalMul[t.id]  = (t.multiplier ?? 1) * (lvl.multiplier ?? 1);
    }
    return { lvlByTypo, totalMul };
  }, [typologies, levels]);

  // Items que pertenecen a la revisión actual (vía typology → level → revision)
  const revisionItems = useMemo(() => {
    const lvlSet = new Set(levels.map((l) => l.id));
    const allowedTypos = new Set(typologies.filter((t) => lvlSet.has(t.level_id)).map((t) => t.id));
    return items.filter((it) => allowedTypos.has(it.typology_id));
  }, [items, levels, typologies]);

  // ── Totales de costo directo ─────────────────────────────────────────────
  // Materiales = items materiales aplicados + Varios (% por categoría material).
  // Composición por rubro suma items materiales + Varios de la misma categoría.
  const directTotals = useMemo(() => {
    let materials = 0, labor = 0;
    const byCategory: Record<string, number> = {};
    // subtotal aplicado por (typoId, subKey) — usado para el Varios después.
    const matSubByTypoSub = new Map<string, { catName: string; subKey: string; typoId: string; sub: number }>();

    for (const it of revisionItems) {
      const m   = typoData.totalMul[it.typology_id] ?? 1;
      const sub = (it.quantity_base ?? 0) * (it.unit_price ?? 0) * m;
      if (sub <= 0) continue;

      const sec = it.subcategory_key ? sectionByCat.get(it.subcategory_key) : undefined;

      let costType: 'material' | 'labor' = 'material';
      let catName = 'Otros';
      if (sec) {
        costType = sec.costType === 'labor' ? 'labor' : 'material';
        catName  = sec.name;
      } else {
        // Legacy: heurística sobre subcategory_key
        const key = (it.subcategory_key ?? '').toLowerCase();
        if (key === 'mano_de_obra' || key === 'mdo' || key.includes('obra')) {
          costType = 'labor'; catName = 'Mano de Obra';
        } else if (key) {
          catName = key.replace(/_/g, ' ').replace(/\b\w/g, (c) => c.toUpperCase());
        }
      }

      if (costType === 'labor') labor += sub;
      else                      materials += sub;

      // Composición por rubro = solo materiales
      if (costType === 'material') {
        byCategory[catName] = (byCategory[catName] ?? 0) + sub;
        // Acumular subtotal por (typo, subKey) para aplicar Varios después.
        const k = `${it.typology_id}|${it.subcategory_key ?? ''}`;
        const cur = matSubByTypoSub.get(k);
        if (cur) cur.sub += sub;
        else matSubByTypoSub.set(k, {
          catName, subKey: it.subcategory_key ?? '', typoId: it.typology_id, sub,
        });
      }
    }

    // Aplicar "Varios" por (typo × sección material): pct × subtotal aplicado.
    let variosTotal = 0;
    for (const v of matSubByTypoSub.values()) {
      const sec = v.subKey ? sectionByCat.get(v.subKey) : undefined;
      const pct = sec?.variosPct ?? 0;
      if (pct <= 0) continue;
      const amt = v.sub * pct;
      variosTotal += amt;
      materials   += amt;
      byCategory[v.catName] = (byCategory[v.catName] ?? 0) + amt;
    }

    return { materials, labor, total: materials + labor, byCategory, varios: variosTotal };
  }, [revisionItems, typoData, sectionByCat]);

  // ── Stats por nivel ──────────────────────────────────────────────────────
  const levelStats = useMemo<LevelStats[]>(() => {
    const acc: Record<string, LevelStats> = {};
    for (const l of levels) {
      acc[l.id] = {
        id: l.id, name: l.name, description: l.description,
        multiplier: l.multiplier ?? 1, order: l.display_order,
        materials: 0, labor: 0, total: 0,
      };
    }
    const typoToLvl: Record<string, string> = {};
    for (const t of typologies) typoToLvl[t.id] = t.level_id;

    // Acumulador para Varios: (lvlId, typoId, subKey) → subtotal material aplicado
    const matSubByLvl = new Map<string, { lvlId: string; subKey: string; sub: number }>();

    for (const it of revisionItems) {
      const lvlId = typoToLvl[it.typology_id];
      if (!lvlId || !acc[lvlId]) continue;
      const m   = typoData.totalMul[it.typology_id] ?? 1;
      const sub = (it.quantity_base ?? 0) * (it.unit_price ?? 0) * m;
      if (sub <= 0) continue;

      const sec = it.subcategory_key ? sectionByCat.get(it.subcategory_key) : undefined;
      const isLabor = sec
        ? sec.costType === 'labor'
        : (it.subcategory_key ?? '').toLowerCase().includes('obra');
      if (isLabor) acc[lvlId].labor     += sub;
      else         acc[lvlId].materials += sub;
      acc[lvlId].total += sub;
      if (!isLabor) {
        const k = `${lvlId}|${it.typology_id}|${it.subcategory_key ?? ''}`;
        const cur = matSubByLvl.get(k);
        if (cur) cur.sub += sub;
        else matSubByLvl.set(k, { lvlId, subKey: it.subcategory_key ?? '', sub });
      }
    }
    // Aplicar Varios por nivel
    for (const v of matSubByLvl.values()) {
      const sec = v.subKey ? sectionByCat.get(v.subKey) : undefined;
      const pct = sec?.variosPct ?? 0;
      if (pct <= 0) continue;
      const amt = v.sub * pct;
      acc[v.lvlId].materials += amt;
      acc[v.lvlId].total     += amt;
    }
    return Object.values(acc).sort((a, b) => a.order - b.order);
  }, [levels, typologies, revisionItems, typoData, sectionByCat]);

  const maxLevelTotal = Math.max(1, ...levelStats.map((l) => l.total));
  const selectedLevel = levelStats.find((l) => l.id === selectedLevelId) ?? null;

  // Composición del nivel seleccionado por categoría material
  const selectedLevelByCategory = useMemo(() => {
    if (!selectedLevel) return [] as { name: string; amount: number; pct: number }[];
    const typoToLvl: Record<string, string> = {};
    for (const t of typologies) typoToLvl[t.id] = t.level_id;
    const acc: Record<string, number> = {};
    const matSubByCat = new Map<string, { name: string; subKey: string; sub: number }>();
    for (const it of revisionItems) {
      if (typoToLvl[it.typology_id] !== selectedLevel.id) continue;
      const m   = typoData.totalMul[it.typology_id] ?? 1;
      const sub = (it.quantity_base ?? 0) * (it.unit_price ?? 0) * m;
      if (sub <= 0) continue;
      const sec = it.subcategory_key ? sectionByCat.get(it.subcategory_key) : undefined;
      const isLabor = sec
        ? sec.costType === 'labor'
        : (it.subcategory_key ?? '').toLowerCase().includes('obra');
      if (isLabor) continue;
      const name = sec?.name ?? 'Otros';
      acc[name] = (acc[name] ?? 0) + sub;
      const k = `${it.typology_id}|${it.subcategory_key ?? ''}`;
      const cur = matSubByCat.get(k);
      if (cur) cur.sub += sub;
      else matSubByCat.set(k, { name, subKey: it.subcategory_key ?? '', sub });
    }
    // Aplicar Varios por categoría material en este nivel
    for (const v of matSubByCat.values()) {
      const sec = v.subKey ? sectionByCat.get(v.subKey) : undefined;
      const pct = sec?.variosPct ?? 0;
      if (pct <= 0) continue;
      acc[v.name] = (acc[v.name] ?? 0) + v.sub * pct;
    }
    const total = Object.values(acc).reduce((s, v) => s + v, 0) || 1;
    return Object.entries(acc)
      .map(([name, amount]) => ({ name, amount, pct: (amount / total) * 100 }))
      .sort((a, b) => b.amount - a.amount);
  }, [selectedLevel, typologies, revisionItems, typoData, sectionByCat]);

  // ── Cálculos económicos ──────────────────────────────────────────────────
  // Beneficio Materiales: base = directTotals.materials (incluye Varios).
  // Beneficio General:    base = directTotals.total (mat + MdO).
  // Ajustes ad-hoc:       base elegida (materials | labor | direct).
  const benMatAmt = directTotals.materials * (benMatPct / 100);
  const benGenAmt = directTotals.total     * (benGenPct / 100);
  // R7: memoizar adjAmts (antes era un .map nuevo en cada render → al estar en
  // las deps del memo de priceSegments lo forzaba a recomputar siempre). Estable
  // mientras no cambien adjustments ni directTotals. Se inline el cálculo de base
  // (antes función adjBase, usada sólo acá) para no arrastrar deps inestables.
  const adjAmts = useMemo(
    () => adjustments.map((a) => {
      const base = a.base === 'materials' ? directTotals.materials
        : a.base === 'labor' ? directTotals.labor
        : directTotals.total;
      return base * (a.pct / 100);
    }),
    [adjustments, directTotals],
  );
  const adjTotal  = adjAmts.reduce((s, v) => s + v, 0);
  const finalPrice = directTotals.total + benMatAmt + benGenAmt + adjTotal;

  // Segmentos del gráfico de composición del precio
  const priceSegments = useMemo(() => {
    const segs: { id: string; label: string; amount: number; color: Pastel }[] = [
      { id: 'mat',    label: 'Materiales',           amount: directTotals.materials, color: PALETTE.materials },
      { id: 'lab',    label: 'Mano de Obra',         amount: directTotals.labor,     color: PALETTE.labor     },
      { id: 'benMat', label: 'Beneficio Materiales', amount: benMatAmt,              color: PALETTE.benMat    },
      { id: 'benGen', label: 'Beneficio General',    amount: benGenAmt,              color: PALETTE.benGen    },
    ];
    adjustments.forEach((a, i) => {
      segs.push({
        id: `adj-${a.id}`,
        label: a.name || 'Ajuste',
        amount: adjAmts[i],
        color: ADJ_COLORS[i % ADJ_COLORS.length],
      });
    });
    return segs.filter((s) => s.amount > 0);
  }, [directTotals, benMatAmt, benGenAmt, adjustments, adjAmts]);

  // ── Composición material — top rubros ───────────────────────────────────
  const materialsBreakdown = useMemo(() => {
    const total = directTotals.materials || 1;
    return Object.entries(directTotals.byCategory)
      .map(([name, amount]) => ({ name, amount, pct: (amount / total) * 100 }))
      .sort((a, b) => b.amount - a.amount)
      .slice(0, 8);
  }, [directTotals]);

  // ── Acciones ajustes ─────────────────────────────────────────────────────
  function addAdjustment() {
    setAdjustments((prev) => [
      ...prev,
      { id: crypto.randomUUID(), name: 'Nuevo ajuste', pct: 0, base: 'direct' },
    ]);
  }
  function updateAdj(id: string, patch: Partial<Adjustment>) {
    setAdjustments((prev) =>
      prev.map((a) => {
        if (a.id !== id) return a;
        const next = { ...a, ...patch };
        if (typeof patch.pct === 'number') next.pct = clamp1dec(patch.pct, 0, 100);
        return next;
      }),
    );
  }
  function removeAdj(id: string) {
    setAdjustments((prev) => prev.filter((a) => a.id !== id));
  }

  // ── Render ───────────────────────────────────────────────────────────────

  return (
    <div className="space-y-6">

      {/* ── Header del proyecto / selector de revisión ─────────────────── */}
      <div className="flex items-start justify-between gap-4 flex-wrap">
        <div className="min-w-0">
          <h1 className="text-ui-heading font-semibold text-fg leading-tight tracking-ui-tight">{project.name}</h1>
          <p className="text-ui-sm text-faint mt-0.5">
            {project.client && <>{project.client} · </>}
            {project.cotizante && <>Cotiza: {project.cotizante} · </>}
            {project.rubro && <>{project.rubro}</>}
          </p>
        </div>
        {allRevisionsForProject.length > 1 && (
          <select
            value={revision.id}
            onChange={(e) => onSelectRevision(e.target.value)}
            className="text-ui-sm rounded-input border border-line-2 bg-inset px-2 py-1 text-fg transition-theme focus:outline-none focus:border-accent"
          >
            {allRevisionsForProject.map((r) => (
              <option key={r.id} value={r.id}>
                Rev. {String(r.revision_number).padStart(2, '0')} — {r.status}
              </option>
            ))}
          </select>
        )}
      </div>

      {/* ── 1. Resumen general ──────────────────────────────────────────── */}
      <section className="grid grid-cols-2 md:grid-cols-3 2xl:grid-cols-[repeat(4,minmax(0,1fr))_1.4fr] gap-3">
        <SummaryCard label="Materiales"        value={fmt(directTotals.materials)} />
        <SummaryCard label="Mano de Obra"      value={fmt(directTotals.labor)} />
        <SummaryCard label="Total directo"     value={fmt(directTotals.total)} accent />
        <SummaryCard label="Precio cotización" value={fmt(finalPrice)} highlight />
        <QuickReadCard
          materials={directTotals.materials}
          labor={directTotals.labor}
          benMat={benMatAmt}
          benGen={benGenAmt}
          adj={adjTotal}
        />
      </section>

      {directTotals.total === 0 && (
        <div className="rounded-btn border border-warn bg-warn-soft px-4 py-2.5 text-ui-sm text-warn">
          Esta revisión todavía no tiene ítems con cantidad y precio cargados. Los importes se mostrarán cuando haya datos.
        </div>
      )}

      {/* ── 2. Decisión económica ──────────────────────────────────────── */}
      <section>
        <SectionTitle>Decisión económica</SectionTitle>
        <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-3">

          <BenefitCard
            label="Beneficio Materiales"
            description="% sobre materiales"
            pctValue={benMatPct}
            onChange={(v) => setBenMatPct(clamp1dec(v, 0, 100))}
            amount={benMatAmt}
            color={PALETTE.benMat}
            min={0} max={100} step={0.5}
          />
          <BenefitCard
            label="Beneficio General"
            description="% sobre total directo"
            pctValue={benGenPct}
            onChange={(v) => setBenGenPct(clamp1dec(v, 0, 100))}
            amount={benGenAmt}
            color={PALETTE.benGen}
            min={0} max={100} step={0.5}
          />

          {adjustments.map((a, i) => {
            const color = ADJ_COLORS[i % ADJ_COLORS.length];
            return (
              <AdjustmentCard
                key={a.id}
                value={a}
                amount={adjAmts[i]}
                color={color}
                onName={(name) => updateAdj(a.id, { name })}
                onPct={(p) => updateAdj(a.id, { pct: p })}
                onBase={(base) => updateAdj(a.id, { base })}
                onRemove={() => removeAdj(a.id)}
              />
            );
          })}

          <button
            onClick={addAdjustment}
            className="rounded-lg border border-dashed border-line-2 bg-surface-2 px-4 py-4 text-left hover:border-cta-border hover:bg-raise transition-theme min-h-[7.5rem] flex flex-col justify-center"
          >
            <span className="text-ui-sm font-medium text-fg"><span className="text-accent">+</span> Agregar ajuste</span>
            <span className="text-ui-label text-faint mt-1 leading-relaxed">
              Logística, complejidad, riesgo comercial, financiación…
            </span>
          </button>
        </div>
      </section>

      {/* ── 3. Gráfico de composición del precio cotizado ──────────────── */}
      <section>
        <SectionTitle right={<span className="text-ui-label text-faint tabular-nums">Total: {fmt(finalPrice)}</span>}>
          Composición del precio cotizado
        </SectionTitle>
        <PriceCompositionChart segments={priceSegments} total={finalPrice} />
      </section>

      {/* ── 5. Cascada de precio ───────────────────────────────────────── */}
      <section>
        <SectionTitle>Cascada de precio</SectionTitle>
        <div className="rounded-lg border border-line bg-surface-2 px-5 py-4">
          <Cascade
            rows={[
              { label: 'Total directo',          amount: directTotals.total, kind: 'base' },
              { label: 'Beneficio materiales',   amount: benMatAmt,          kind: 'add', sub: pct(benMatPct) + ' s/ materiales',     color: PALETTE.benMat },
              { label: 'Beneficio general',      amount: benGenAmt,          kind: 'add', sub: pct(benGenPct) + ' s/ total directo',  color: PALETTE.benGen },
              ...adjustments.map((a, i) => ({
                label: a.name || 'Ajuste',
                amount: adjAmts[i],
                kind: 'add' as const,
                sub: pct(a.pct) + ' s/ ' + ADJ_BASE_LABEL[a.base ?? 'direct'].toLowerCase(),
                color: ADJ_COLORS[i % ADJ_COLORS.length],
              })),
              { label: 'Precio final',           amount: finalPrice,         kind: 'final' },
            ]}
          />
        </div>
      </section>

      {/* ── 6. Composición total de materiales ─────────────────────────── */}
      <section>
        <SectionTitle right={
          <span className="text-ui-label text-faint">{materialsBreakdown.length} rubro{materialsBreakdown.length !== 1 ? 's' : ''}</span>
        }>
          Composición total de materiales
        </SectionTitle>
        {materialsBreakdown.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line bg-surface-2 px-4 py-6 text-center text-ui-sm text-faint italic">
            Sin materiales cargados.
          </p>
        ) : (
          <div className="rounded-lg border border-line bg-surface-2 px-5 py-4 space-y-2.5">
            {materialsBreakdown.map((m, i) => (
              <CategoryBar key={m.name} name={m.name} amount={m.amount} pct={m.pct} lead={i === 0} />
            ))}
          </div>
        )}
      </section>

      {/* ── 7 + 8. Niveles + nivel seleccionado ────────────────────────── */}
      <section>
        <SectionTitle right={
          <span className="text-ui-label text-faint">{levelStats.length} nivel{levelStats.length !== 1 ? 'es' : ''}</span>
        }>
          Niveles computados
        </SectionTitle>
        {levelStats.length === 0 ? (
          <p className="rounded-lg border border-dashed border-line bg-surface-2 px-4 py-6 text-center text-ui-sm text-faint italic">
            Sin niveles cargados en esta revisión.
          </p>
        ) : (
          <div className="grid grid-cols-1 lg:grid-cols-[1.3fr_1fr] gap-3">
            <div className="space-y-2">
              {levelStats.map((l) => {
                const active = selectedLevelId === l.id;
                return (
                  <button
                    key={l.id}
                    onClick={() => setSelectedLevelId(active ? null : l.id)}
                    className={[
                      'relative w-full text-left rounded-lg border px-4 py-3 transition-theme',
                      active ? 'border-line-2 bg-nav-on' : 'border-line bg-surface-2 hover:border-line-2 hover:bg-raise',
                    ].join(' ')}
                  >
                    {active && (
                      <span aria-hidden className="absolute left-0 top-2 bottom-2 w-[2.5px] rounded bg-accent animate-navglow" />
                    )}
                    <div className="flex items-start justify-between gap-3">
                      <div className="min-w-0 flex-1">
                        <div className={`text-ui-base font-medium leading-tight ${active ? 'text-accent-ink' : 'text-fg'}`}>{l.name}</div>
                        {l.description && (
                          <div className="text-ui-label text-muted mt-0.5 leading-relaxed line-clamp-2">
                            {l.description}
                          </div>
                        )}
                      </div>
                      <div className="text-right shrink-0">
                        <div className="text-ui-base font-semibold tabular-nums text-fg">{fmt(l.total)}</div>
                        <div className="text-ui-label text-faint mt-0.5 tabular-nums">×{l.multiplier}</div>
                      </div>
                    </div>
                    <div className="mt-2 grid grid-cols-2 gap-2 text-ui-label text-muted tabular-nums">
                      <span>
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-accent mr-1 align-middle" />
                        Mat. {fmt(l.materials)}
                      </span>
                      <span>
                        <span className="inline-block w-1.5 h-1.5 rounded-full bg-mdo mr-1 align-middle" />
                        MdO {fmt(l.labor)}
                      </span>
                    </div>
                    <div className="mt-2 h-1 rounded-full overflow-hidden bg-bar-track">
                      <div
                        className={`h-full ${active ? 'bg-accent' : 'bg-bar-fill'}`}
                        style={{ width: `${(l.total / maxLevelTotal) * 100}%` }}
                      />
                    </div>
                  </button>
                );
              })}
            </div>

            <div className="rounded-lg border border-line bg-surface-2 px-4 py-4">
              {selectedLevel ? (
                <>
                  <div className="text-ui-label text-faint uppercase tracking-label mb-1">Nivel seleccionado</div>
                  <div className="text-ui-body font-semibold text-fg leading-tight">{selectedLevel.name}</div>
                  <div className="mt-3 flex items-baseline gap-2">
                    <span className="text-xl font-semibold tabular-nums text-fg tracking-ui-tight">{fmt(selectedLevel.total)}</span>
                    <span className="text-ui-label text-faint">total nivel</span>
                  </div>
                  <div className="mt-4 space-y-2">
                    {selectedLevelByCategory.length === 0 ? (
                      <p className="text-ui-sm text-faint italic">Sin materiales en este nivel.</p>
                    ) : selectedLevelByCategory.map((c, i) => (
                      <CategoryBar key={c.name} name={c.name} amount={c.amount} pct={c.pct} compact lead={i === 0} />
                    ))}
                  </div>
                </>
              ) : (
                <div className="h-full flex items-center justify-center min-h-[10rem]">
                  <p className="text-ui-sm text-faint italic text-center px-4">
                    Seleccioná un nivel para ver su composición.
                  </p>
                </div>
              )}
            </div>
          </div>
        )}
      </section>

      {/* ── 9. Burbuja IA placeholder ──────────────────────────────────── */}
      <button
        title="Asistente IA — próximamente"
        className="fixed bottom-5 right-5 z-20 rounded-full bg-surface-2 border border-line-2 shadow-card hover:shadow-pop hover:bg-raise transition-theme w-11 h-11 flex items-center justify-center text-ui-body text-muted"
      >
        ✦
      </button>

      <p className="text-ui-label text-faint pt-2">
        Vista de Gerencia · ajustes y beneficios son simulación visual local. Datos directos en tiempo real.
      </p>
    </div>
  );
}

// ── Sub-componentes ──────────────────────────────────────────────────────────

function SectionTitle({ children, right }: { children: React.ReactNode; right?: React.ReactNode }) {
  return (
    <div className="flex items-baseline justify-between mb-2.5">
      <h2 className="text-ui-label font-semibold uppercase tracking-label text-muted">{children}</h2>
      {right}
    </div>
  );
}

function SummaryCard({
  label, value, accent, highlight,
}: { label: string; value: string; accent?: boolean; highlight?: boolean }) {
  return (
    <div className={[
      'rounded-lg border px-4 py-3.5',
      highlight ? 'bg-raise border-line-2' :
      accent    ? 'bg-surface-2 border-line-2' :
                  'bg-surface-2 border-line',
    ].join(' ')}>
      <p className="text-ui-label leading-none text-muted">{label}</p>
      <p className={`mt-1.5 text-base font-semibold leading-tight tabular-nums tracking-ui-tight ${highlight ? 'text-accent-ink' : 'text-fg'}`}>{value}</p>
    </div>
  );
}

function QuickReadCard({
  materials, labor, benMat, benGen, adj,
}: { materials: number; labor: number; benMat: number; benGen: number; adj: number }) {
  const total = materials + labor + benMat + benGen + adj;
  if (total === 0) {
    return (
      <div className="rounded-lg border border-line bg-surface-2 px-4 py-3.5 flex items-center">
        <p className="text-ui-label text-faint italic">Lectura visual — esperando datos.</p>
      </div>
    );
  }
  const segs = [
    { v: materials, c: PALETTE.materials.fill, label: 'Mat' },
    { v: labor,     c: PALETTE.labor.fill,     label: 'MdO' },
    { v: benMat,    c: PALETTE.benMat.fill,    label: 'BMat' },
    { v: benGen,    c: PALETTE.benGen.fill,    label: 'BGen' },
    { v: adj,       c: ADJ_COLORS[0].fill,     label: 'Aj' },
  ].filter((s) => s.v > 0);
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-4 py-3.5">
      <p className="text-ui-label text-muted leading-none mb-2">Lectura rápida</p>
      <div className="flex h-3 w-full rounded-full overflow-hidden bg-bar-track">
        {segs.map((s, i) => (
          <div key={i} style={{ width: `${(s.v / total) * 100}%`, backgroundColor: s.c }} title={`${s.label}: ${fmtTiny(s.v)}`} />
        ))}
      </div>
      <div className="mt-2 flex flex-wrap gap-x-3 gap-y-1 text-[9px] text-muted tabular-nums">
        {segs.map((s, i) => (
          <span key={i} className="inline-flex items-center gap-1">
            <span className="w-1.5 h-1.5 rounded-full" style={{ backgroundColor: s.c }} />
            {s.label} {((s.v / total) * 100).toFixed(0)}%
          </span>
        ))}
      </div>
    </div>
  );
}

function BenefitCard({
  label, description, pctValue, onChange, amount, color, min, max, step,
}: {
  label: string; description: string;
  pctValue: number; onChange: (v: number) => void;
  amount: number; color: Pastel;
  min: number; max: number; step: number;
}) {
  return (
    <div className={`rounded-lg border ${color.border} ${color.bg} px-4 py-3.5`}>
      <div className="flex items-baseline justify-between gap-2">
        <div className="min-w-0">
          <div className={`flex items-center gap-1.5 text-ui-sm font-semibold ${color.label}`}>
            <span aria-hidden className={`inline-block w-2 h-2 rounded-full shrink-0 ${color.chip}`} />
            {label}
          </div>
          <div className="text-[9px] text-muted mt-0.5">{description}</div>
        </div>
        <div className="flex items-center gap-1 shrink-0">
          <input
            type="number"
            min={min} max={max} step={step}
            value={pctValue}
            onChange={(e) => onChange(Number(e.target.value || 0))}
            className="w-14 text-right text-ui-base font-semibold tabular-nums text-fg bg-inset border border-line-2 rounded-input px-1.5 py-0.5 transition-theme focus:outline-none focus:border-accent cursor-text"
          />
          <span className="text-ui-sm font-medium text-muted">%</span>
        </div>
      </div>
      <input
        type="range"
        min={min} max={max} step={step}
        value={pctValue}
        onChange={(e) => onChange(Number(e.target.value))}
        className="w-full mt-2.5 accent-accent"
      />
      <div className="mt-1.5 text-ui-label text-muted tabular-nums">
        = <span className="text-fg">{fmt(amount)}</span>
      </div>
    </div>
  );
}

function AdjustmentCard({
  value, amount, color, onName, onPct, onBase, onRemove,
}: {
  value: Adjustment; amount: number; color: Pastel;
  onName: (n: string) => void; onPct: (p: number) => void;
  onBase: (b: AdjustmentBase) => void;
  onRemove: () => void;
}) {
  const base = value.base ?? 'direct';
  return (
    <div className={`relative rounded-lg border ${color.border} ${color.bg} px-4 py-3.5`}>
      <button
        onClick={onRemove}
        className="absolute top-2 right-2 text-faint hover:text-fg text-xs leading-none w-5 h-5 flex items-center justify-center rounded-chip hover:bg-raise transition-theme"
        title="Quitar ajuste"
      >
        ×
      </button>
      <div className="flex items-center gap-1.5 w-[calc(100%-1.5rem)]">
        <span aria-hidden className={`inline-block w-2 h-2 rounded-full shrink-0 ${color.chip}`} />
        <input
          type="text"
          value={value.name}
          onChange={(e) => onName(e.target.value)}
          placeholder="Nombre del ajuste"
          className={`min-w-0 flex-1 bg-transparent text-ui-sm font-semibold ${color.label} focus:outline-none placeholder:text-faint`}
        />
      </div>
      <div className="mt-1 flex items-center gap-1 text-[9px] text-muted">
        <span>% sobre</span>
        <select
          value={base}
          onChange={(e) => onBase(e.target.value as AdjustmentBase)}
          className="bg-inset border border-line-2 rounded-input px-1 py-0.5 text-[9px] text-fg transition-theme focus:outline-none focus:border-accent"
        >
          <option value="materials">{ADJ_BASE_LABEL.materials}</option>
          <option value="labor">{ADJ_BASE_LABEL.labor}</option>
          <option value="direct">{ADJ_BASE_LABEL.direct}</option>
        </select>
      </div>
      <div className="flex items-baseline justify-end gap-1 mt-2">
        <input
          type="number"
          value={value.pct}
          step={0.5} min={0} max={100}
          onChange={(e) => onPct(Number(e.target.value || 0))}
          className="w-14 text-right text-ui-base font-semibold tabular-nums text-fg bg-inset border border-line-2 rounded-input px-1.5 py-0.5 transition-theme focus:outline-none focus:border-accent cursor-text"
        />
        <span className="text-ui-sm font-medium text-muted">%</span>
      </div>
      <input
        type="range"
        min={0} max={100} step={0.5}
        value={value.pct}
        onChange={(e) => onPct(Number(e.target.value))}
        className="w-full mt-2 accent-accent"
      />
      <div className="mt-1.5 text-ui-label text-muted tabular-nums">
        = <span className="text-fg">{fmt(amount)}</span>
      </div>
    </div>
  );
}

function PriceCompositionChart({
  segments, total,
}: {
  segments: { id: string; label: string; amount: number; color: Pastel }[];
  total: number;
}) {
  if (total === 0) {
    return (
      <div className="rounded-lg border border-dashed border-line bg-surface-2 px-4 py-10 text-center text-ui-sm text-faint italic">
        Sin datos para graficar.
      </div>
    );
  }
  return (
    <div className="rounded-lg border border-line bg-surface-2 px-5 py-5">
      <div className="flex h-9 w-full rounded-input overflow-hidden bg-bar-track border border-line">
        {segments.map((s) => (
          <div
            key={s.id}
            style={{ width: `${(s.amount / total) * 100}%`, backgroundColor: s.color.fill }}
            title={`${s.label}: ${fmt(s.amount)} (${((s.amount / total) * 100).toFixed(1)}%)`}
            className="transition-[width] duration-300 ease-ease"
          />
        ))}
      </div>
      <div className="mt-4 grid grid-cols-2 md:grid-cols-3 lg:grid-cols-4 gap-x-4 gap-y-2">
        {segments.map((s) => {
          const p = (s.amount / total) * 100;
          return (
            <div key={s.id} className="flex items-center gap-2 min-w-0">
              <span className="shrink-0 w-2.5 h-2.5 rounded-chip" style={{ backgroundColor: s.color.fill }} />
              <div className="min-w-0 flex-1">
                <div className="text-ui-sm text-fg truncate">{s.label}</div>
                <div className="text-ui-label text-faint tabular-nums">{fmtTiny(s.amount)} · {p.toFixed(1)}%</div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
}

function Cascade({
  rows,
}: {
  rows: { label: string; amount: number; kind: 'base' | 'add' | 'final'; sub?: string; color?: Pastel }[];
}) {
  return (
    <div className="space-y-1.5">
      {rows.map((r, i) => {
        const isFinal = r.kind === 'final';
        const isBase  = r.kind === 'base';
        return (
          <div
            key={i}
            className={[
              'flex items-baseline justify-between gap-3 px-3 py-2 rounded-btn border-l-2',
              isFinal ? 'bg-raise border-accent' :
              isBase  ? 'bg-inset border-line-2' :
                        'border-transparent',
            ].join(' ')}
            // El segmento se identifica por su color de token en el borde
            // izquierdo (misma firma que la tarjeta y el gráfico).
            style={r.kind === 'add' && r.color ? { borderLeftColor: r.color.fill } : undefined}
          >
            <div className="min-w-0">
              <div className={[
                'text-ui-base',
                isFinal ? 'font-semibold text-fg' :
                isBase  ? 'font-semibold text-fg' :
                          'text-fg',
              ].join(' ')}>
                {r.kind === 'add' ? <span className="text-accent">+ </span> : ''}{r.label}
              </div>
              {r.sub && (
                <div className={`text-[9px] mt-0.5 ${isFinal ? 'text-faint' : 'text-muted'}`}>
                  {r.sub}
                </div>
              )}
            </div>
            <div className={[
              'tabular-nums text-ui-body text-fg',
              isFinal ? 'font-bold text-accent-ink' : 'font-medium',
            ].join(' ')}>
              {fmt(r.amount)}
            </div>
          </div>
        );
      })}
    </div>
  );
}

// Ranking por rubro (Design System §8): barras en cascada mayor→menor, el líder
// en acento y el resto en relleno neutro.
function CategoryBar({
  name, amount, pct, compact, lead,
}: { name: string; amount: number; pct: number; compact?: boolean; lead?: boolean }) {
  return (
    <div>
      <div className="flex items-baseline justify-between gap-2">
        <span className={`${compact ? 'text-ui-label' : 'text-ui-sm'} text-fg truncate min-w-0`}>{name}</span>
        <span className={`${compact ? 'text-[9px]' : 'text-ui-label'} tabular-nums shrink-0 ${lead ? 'text-accent-ink' : 'text-muted'}`}>
          {fmtTiny(amount)} · {pct.toFixed(1)}%
        </span>
      </div>
      <div className={`mt-1 ${compact ? 'h-1' : 'h-1.5'} rounded-full overflow-hidden bg-bar-track`}>
        <div className={`h-full ${lead ? 'bg-accent' : 'bg-bar-fill'}`} style={{ width: `${Math.max(2, pct)}%` }} />
      </div>
    </div>
  );
}

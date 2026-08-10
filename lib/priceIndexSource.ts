// ── lib/priceIndexSource.ts ───────────────────────────────────────────────────
// SERVER-ONLY. Carga AUTOMÁTICA de una serie mensual de índice desde la fuente
// oficial del organismo que la publica.
//
// El automático NO es dependencia dura: si la descarga falla o el código no
// tiene fuente configurada, la app sigue funcionando con el último valor
// cargado y avisa. Mismo criterio de degradación que lib/usd-rate
// (`available: false` + motivo legible), nunca una excepción que corte la UI.
//
// ── ICC · CAPÍTULO MATERIALES (INDEC) ────────────────────────────────────────
// Fuente: CSV de series históricas del ICC publicado por INDEC en
//   /ftp/cuadros/economia/indice_icc_general_capitulos.csv
// (enlazado desde indec.gob.ar → Nivel4-Tema-3-5-33, "Costo de la construcción").
//
// Formato real verificado el 2026-08-09:
//   periodo;nivel_general_aperturas;indice_icc
//   1/1/2022;nivel_general;100
//   1/1/2022;materiales;100
//   …
//   1/6/2026;materiales;1488,00796271999
// Separador `;`, decimal `,`, período `D/M/AAAA` con día siempre 1, base
// ene-2022 = 100, y una fila por capítulo (nivel_general · materiales ·
// mano_de_obra · gastos_generales). Control de columna: junio 2026 sobre mayo
// 2026 da +1,81 %, que es el +1,8 % que informa INDEC para Materiales.
//
// NO se usa `apis.datos.gob.ar` para el ICC: allí la sigla colisiona con el
// **Índice de Confianza del Consumidor** (dataset 380, con datos vigentes) y la
// única serie ICC-Materiales real está discontinuada desde 10/2015. Verificado
// y descartado; no volver a intentarlo por esa vía.

import 'server-only';
import { monthKey } from '@/lib/priceIndex';

/** URL por defecto del CSV del ICC. Sobreescribible por entorno sin recompilar. */
const ICC_CSV_URL = process.env.ICC_MATERIALES_CSV_URL
  ?? 'https://www.indec.gob.ar/ftp/cuadros/economia/indice_icc_general_capitulos.csv';

/** Fuente automática de un código: un CSV con una fila por (período, capítulo). */
export type AutoIndexSource = {
  code: string;
  /** null = automático no disponible para este código. */
  url: string | null;
  /** Columna que trae el período (`D/M/AAAA`). */
  periodColumn: string;
  /** Columna que trae el valor del índice (decimal con coma). */
  valueColumn: string;
  /** Columna y valor que aíslan el capítulo dentro del archivo. */
  filterColumn?: string;
  filterValue?: string;
  separator: string;
  /** Motivo legible cuando `url` es null. */
  unavailableReason?: string;
};

export const AUTO_INDEX_SOURCES: Record<string, AutoIndexSource> = {
  ICC_MATERIALES: {
    code: 'ICC_MATERIALES',
    url: ICC_CSV_URL,
    periodColumn: 'periodo',
    valueColumn: 'indice_icc',
    filterColumn: 'nivel_general_aperturas',
    filterValue: 'materiales',
    separator: ';',
  },
};

export type AutoIndexPoint = { periodMonth: string; value: number };

export type AutoIndexResult =
  | { available: false; reason: string }
  | { available: true; sourceRef: string; points: AutoIndexPoint[] };

/** `D/M/AAAA` (o `AAAA-MM-DD`) → 'AAAA-MM-01'. '' si no se puede interpretar. */
function parsePeriod(raw: string): string {
  const s = (raw ?? '').trim();
  const dmy = /^(\d{1,2})[/-](\d{1,2})[/-](\d{4})$/.exec(s);
  if (dmy) return `${dmy[3]}-${String(Number(dmy[2])).padStart(2, '0')}-01`;
  if (/^\d{4}-\d{2}/.test(s)) return monthKey(s);
  return '';
}

/** Decimal con coma (y punto de miles opcional) → number. NaN si no es número. */
function parseDecimal(raw: string): number {
  const s = (raw ?? '').trim().replace(/\./g, '').replace(',', '.');
  return s === '' ? NaN : Number(s);
}

/**
 * Trae la serie mensual de un código desde su fuente automática.
 * Devuelve `available: false` con motivo legible cuando no hay fuente, la
 * descarga falla o el archivo no es utilizable — nunca lanza.
 */
export async function fetchAutoIndexSeries(code: string): Promise<AutoIndexResult> {
  const src = AUTO_INDEX_SOURCES[code];
  if (!src || !src.url) {
    return {
      available: false,
      reason: src?.unavailableReason ?? 'Este índice no tiene fuente automática configurada.',
    };
  }

  try {
    // Cache 6 h: una serie mensual se publica una vez al mes.
    const res = await fetch(src.url, { next: { revalidate: 21_600 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const text = await res.text();
    const lines = text.split(/\r?\n/).filter((l) => l.trim() !== '');
    if (lines.length < 2) throw new Error('El archivo vino vacío');

    const header = lines[0].split(src.separator).map((h) => h.trim().toLowerCase());
    const iPeriod = header.indexOf(src.periodColumn);
    const iValue = header.indexOf(src.valueColumn);
    const iFilter = src.filterColumn ? header.indexOf(src.filterColumn) : -1;
    if (iPeriod < 0 || iValue < 0 || (src.filterColumn && iFilter < 0)) {
      throw new Error('El archivo cambió de formato (faltan columnas esperadas)');
    }

    // Última fila gana por mes: el archivo viene ordenado y sin duplicados, pero
    // si los hubiera, el dato más nuevo es el que vale.
    const byMonth = new Map<string, number>();
    for (const line of lines.slice(1)) {
      const cells = line.split(src.separator);
      if (src.filterValue && cells[iFilter]?.trim().toLowerCase() !== src.filterValue) continue;
      const periodMonth = parsePeriod(cells[iPeriod] ?? '');
      const value = parseDecimal(cells[iValue] ?? '');
      if (periodMonth && Number.isFinite(value) && value > 0) byMonth.set(periodMonth, value);
    }

    const points = Array.from(byMonth, ([periodMonth, value]) => ({ periodMonth, value }))
      .sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));
    if (points.length === 0) throw new Error('El archivo no trajo valores utilizables');

    return { available: true, sourceRef: src.url, points };
  } catch (e: unknown) {
    return {
      available: false,
      reason: `No se pudo leer la fuente automática: ${e instanceof Error ? e.message : 'error desconocido'}`,
    };
  }
}

// ── lib/priceIndex.ts ─────────────────────────────────────────────────────────
// FUENTE ÚNICA del coeficiente de indexación de la referencia CONGELADA de una
// solicitud de compra (Compras B · rediseño por tramos, T1). Módulo puro (sin
// React, sin server-only): lo consumen el cliente y el server.
//
//   referenciaVigente = precioCongelado × coeficiente
//   coeficiente       = índice(mes aplicado) / índice(mes base)
//
// El precio de referencia NO se toca nunca: la referencia vigente es una
// FUNCIÓN que se calcula al vuelo, jamás un valor que se persiste encima del
// congelado (MASTER_PLAN §8 — el snapshot declarado es inmutable).
//
// REGLAS DURAS (del modelo objetivo)
//   · Escalón MENSUAL. Sin progresión diaria, sin mes de gracia, sin
//     interpolar y —sobre todo— SIN EXTRAPOLAR: si el mes pedido no está
//     publicado se usa el último mes publicado ANTERIOR y se reporta el atraso.
//   · Sin mes base o sin dato del mes base ⇒ coeficiente 1,00 y se dice por
//     qué. Nunca se adivina un valor.
//   · Índice vencido NO bloquea ni congela nada: sólo avisa por meses de
//     atraso (mismo criterio de degradación que lib/usdRateLive con la tasa
//     viva: se muestra el último dato real con señal, no se inventa uno).
//
// EXCEPCIÓN DECLARADA — EL COEFICIENTE SÍ CORRE SOBRE ÍTEMS USD
//   lib/priceAging y MASTER_PLAN §3.4/§5 excluyen al USD del coeficiente de
//   proyección ("su peso ya se deriva del dólar oficial vivo — sería doble
//   ajuste"). Acá rige lo contrario, por decisión explícita del modelo
//   objetivo: la referencia USD ya quedó PESIFICADA al congelar
//   (ref_unit_price_ars con su ref_usd_rate) y el coeficiente corre sobre ese
//   peso congelado. PROHIBIDO reconvertir con dólar vivo y además aplicar el
//   coeficiente: eso sí sería doble ajuste. La moneda y la tasa original quedan
//   sólo como trazabilidad visible.
//
// SEPARACIÓN OBLIGATORIA CON projectionCoefficient (lib/priceAging)
//   Son DOS coeficientes distintos que NO se unifican:
//     · projectionCoefficient — envejece un precio del CATÁLOGO al ELEGIRLO
//       como referencia, ANTES/DURANTE el congelado (hoy 1.0, placeholder).
//     · coeficiente de índice (este archivo) — actualiza una referencia YA
//       CONGELADA, DESPUÉS del congelado.
//   Cerrar el pendiente del projectionCoefficient con este mismo índice
//   aplicaría el ajuste DOS VECES. No tocar uno desde el otro.

/** Origen del dato de un mes: traído de la fuente oficial u override manual. */
export type IndexSourceKind = 'auto' | 'manual';

/** Un punto de la serie: el valor del índice para un mes y un origen. */
export type PriceIndexPoint = {
  indexCode: string;
  /** 'YYYY-MM-01' — siempre día 1 (escalón mensual). */
  periodMonth: string;
  value: number;
  source: IndexSourceKind;
  publishedAt: string | null;
  note: string | null;
};

export type IndexCodeMeta = {
  code: string;
  label: string;
  publisher: string;
  /** Modo de carga PREVISTO por el modelo (no el modo activo de la solicitud). */
  loadMode: 'auto' | 'manual';
  /** Por qué el automático no está operativo, si corresponde. */
  autoNote?: string;
};

/** Códigos iniciales. Agregar uno no requiere migración (index_code es texto). */
export const INDEX_CODES: IndexCodeMeta[] = [
  {
    code: 'CAC_MATERIALES',
    label: 'CAC · Materiales',
    publisher: 'CAMARCO',
    loadMode: 'manual',
  },
  {
    code: 'ICC_MATERIALES',
    label: 'ICC · Materiales',
    publisher: 'INDEC',
    loadMode: 'auto',
    autoNote: 'Serie oficial del INDEC (CSV de series históricas del ICC, capítulo Materiales).',
  },
];

export const DEFAULT_INDEX_CODE = 'CAC_MATERIALES';
export const DEFAULT_INDEX_MODE: IndexSourceKind = 'manual';

/** URL default de CONSULTA del índice (botón de la tarjeta, D.6). La vigente
 *  por organización vive en org_index_settings.consult_url (mig 077): editable
 *  desde la UI, sin tocar código si la fuente cambia. */
export const DEFAULT_INDEX_CONSULT_URL = 'https://www.cifrasonline.com.ar/indice-cac/';

export function indexCodeMeta(code: string | null | undefined): IndexCodeMeta {
  const c = code ?? DEFAULT_INDEX_CODE;
  return INDEX_CODES.find((m) => m.code === c)
    ?? { code: c, label: c, publisher: '—', loadMode: 'manual' };
}

/** Etiqueta del MODO de indexación para display (§7 fuente única). */
export const INDEX_MODE_LABEL: Record<'auto' | 'manual', string> = {
  auto: 'automático',
  manual: 'manual',
};

/** Formato de display del coeficiente: ×1,0432 (es-AR, 4 decimales). §7 —
 *  fuente única del formato (los call-sites inline migran al tocarse). */
export function fmtCoefAr(c: number): string {
  return `×${c.toLocaleString('es-AR', { minimumFractionDigits: 4, maximumFractionDigits: 4 })}`;
}

// ── Aritmética de meses (sin Date parsing ambiguo ni corrimiento de zona) ────

/** Normaliza a 'YYYY-MM-01'. Acepta Date o 'YYYY-MM-DD' / 'YYYY-MM'. */
export function monthKey(input: Date | string): string {
  if (typeof input === 'string') {
    const m = /^(\d{4})-(\d{2})/.exec(input);
    if (!m) return '';
    return `${m[1]}-${m[2]}-01`;
  }
  const y = input.getFullYear();
  const mo = String(input.getMonth() + 1).padStart(2, '0');
  return `${y}-${mo}-01`;
}

/** Meses transcurridos de `from` a `to` (negativo si `to` es anterior). */
export function monthsBetween(from: string, to: string): number {
  const a = /^(\d{4})-(\d{2})/.exec(from);
  const b = /^(\d{4})-(\d{2})/.exec(to);
  if (!a || !b) return 0;
  return (Number(b[1]) - Number(a[1])) * 12 + (Number(b[2]) - Number(a[2]));
}

const MONTH_NAMES_AR = [
  'enero', 'febrero', 'marzo', 'abril', 'mayo', 'junio',
  'julio', 'agosto', 'septiembre', 'octubre', 'noviembre', 'diciembre',
];

/** Mes en formato argentino con nombre de mes: 'marzo 2026'. El usuario lee
 *  meses, no códigos ni coeficientes (pulido Compras B, punto 5). */
export function fmtMonthAr(month: string | null | undefined): string {
  if (!month) return '—';
  const m = /^(\d{4})-(\d{2})/.exec(month);
  if (!m) return '—';
  const idx = Number(m[2]) - 1;
  if (idx < 0 || idx > 11) return '—';
  return `${MONTH_NAMES_AR[idx]} ${m[1]}`;
}

/** Leyenda de actualización EN TEXTO (fuente única, punto 5): el usuario lee
 *  meses, no coeficientes — "actualizado · base marzo 2026 → agosto 2026".
 *  El coeficiente numérico va en tooltip (fmtCoefAr), nunca en la leyenda. */
export function indexUpdateLegend(
  baseMonth: string | null | undefined,
  appliedMonth: string | null | undefined,
): string {
  return `actualizado · base ${fmtMonthAr(baseMonth)} → ${fmtMonthAr(appliedMonth)}`;
}

/** Desplaza un mes en N meses (N puede ser negativo). */
export function addMonths(month: string, n: number): string {
  const m = /^(\d{4})-(\d{2})/.exec(month);
  if (!m) return month;
  const total = Number(m[1]) * 12 + (Number(m[2]) - 1) + n;
  const y = Math.floor(total / 12);
  const mo = String((total % 12) + 1).padStart(2, '0');
  return `${y}-${mo}-01`;
}

// ── Resolución de la serie ──────────────────────────────────────────────────

/** Puntos de un código, ordenados por mes ascendente. */
export function seriesFor(points: PriceIndexPoint[], code: string): PriceIndexPoint[] {
  return points
    .filter((p) => p.indexCode === code)
    .sort((a, b) => a.periodMonth.localeCompare(b.periodMonth));
}

/**
 * Punto exacto de un mes. `mode` decide cuál gobierna cuando el mes tiene los
 * dos orígenes cargados; si el preferido falta se usa el otro y se avisa
 * (`fellBackToOtherSource`) — es información, no un error.
 */
export function pointAt(
  series: PriceIndexPoint[],
  month: string,
  mode: IndexSourceKind,
): { point: PriceIndexPoint | null; alternate: PriceIndexPoint | null; fellBackToOtherSource: boolean } {
  const sameMonth = series.filter((p) => p.periodMonth === month);
  const preferred = sameMonth.find((p) => p.source === mode) ?? null;
  const other = sameMonth.find((p) => p.source !== mode) ?? null;
  if (preferred) return { point: preferred, alternate: other, fellBackToOtherSource: false };
  return { point: other, alternate: null, fellBackToOtherSource: other != null };
}

/** Último punto publicado con mes ≤ `month` (nunca extrapola hacia adelante). */
export function latestUpTo(
  series: PriceIndexPoint[],
  month: string,
  mode: IndexSourceKind,
): PriceIndexPoint | null {
  const upTo = series.filter((p) => p.periodMonth <= month);
  const preferred = upTo.filter((p) => p.source === mode);
  const pool = preferred.length > 0 ? preferred : upTo;
  return pool.length > 0 ? pool[pool.length - 1] : null;
}

/** Último punto publicado de la serie, sin tope de mes. */
export function latestPublished(
  series: PriceIndexPoint[],
  mode: IndexSourceKind,
): PriceIndexPoint | null {
  const preferred = series.filter((p) => p.source === mode);
  const pool = preferred.length > 0 ? preferred : series;
  return pool.length > 0 ? pool[pool.length - 1] : null;
}

export type IndexCoefficientStatus =
  /** Coeficiente calculado con dato del mes base y del mes aplicado. */
  | 'ok'
  /** Se usó el último mes publicado anterior al aplicado (índice atrasado). */
  | 'atrasado'
  /** La solicitud no tiene mes base ⇒ no hay indexación posible. */
  | 'sin_mes_base'
  /** No hay ningún valor cargado para el código. */
  | 'sin_serie'
  /** Hay serie, pero falta el valor del MES BASE (no se adivina). */
  | 'sin_base';

export type IndexCoefficient = {
  /** Multiplicador de la referencia congelada. 1 exacto cuando no se puede calcular. */
  coefficient: number;
  status: IndexCoefficientStatus;
  /** Código de índice EFECTIVAMENTE usado: numerador y denominador salen de esta
   *  única serie — invariante por contrato (CAC e ICC tienen bases distintas;
   *  un cociente que mezcle códigos daría un número plausible y falso). */
  code: string;
  baseMonth: string | null;
  appliedMonth: string;
  basePoint: PriceIndexPoint | null;
  /** Punto efectivamente usado como numerador (puede ser de un mes anterior). */
  appliedPoint: PriceIndexPoint | null;
  /** Valor del otro origen para el mes aplicado, si existe (para ver los dos números). */
  alternatePoint: PriceIndexPoint | null;
  /** Meses de atraso del dato aplicado respecto del mes pedido (0 = al día). */
  monthsBehind: number;
  /** El dato del MES APLICADO vino del otro origen porque el modo activo no lo tenía. */
  fellBackToOtherSource: boolean;
  /** Ídem para el MES BASE (antes no se calculaba: el denominador podía caer al
   *  otro origen sin que nada lo delatara). */
  baseFellBackToOtherSource: boolean;
  /** Base y aplicado salieron de ORÍGENES distintos (auto vs manual). Es señal,
   *  no bloqueo: un manual cargado para neutralizar la indexación dividido
   *  contra un auto produce un cociente que no significa nada. */
  mixedSource: boolean;
};

const IDENTITY = (
  code: string,
  appliedMonth: string,
  baseMonth: string | null,
  status: IndexCoefficientStatus,
  basePoint: PriceIndexPoint | null = null,
): IndexCoefficient => ({
  coefficient: 1,
  status,
  code,
  baseMonth,
  appliedMonth,
  basePoint,
  appliedPoint: null,
  alternatePoint: null,
  monthsBehind: 0,
  fellBackToOtherSource: false,
  baseFellBackToOtherSource: false,
  mixedSource: false,
});

/**
 * Coeficiente índice(mes aplicado) / índice(mes base).
 *
 * Degradación explícita, nunca silenciosa: cualquier caso que no se pueda
 * calcular devuelve coeficiente 1 con el `status` que dice por qué, para que la
 * UI lo muestre en lugar de inventar un número.
 */
export function resolveCoefficient(opts: {
  points: PriceIndexPoint[];
  code: string;
  baseMonth: string | null | undefined;
  appliedMonth: string;
  mode: IndexSourceKind;
}): IndexCoefficient {
  const { points, code, appliedMonth, mode } = opts;
  const baseMonth = opts.baseMonth ? monthKey(opts.baseMonth) : null;
  const applied = monthKey(appliedMonth);

  if (!baseMonth) return IDENTITY(code, applied, null, 'sin_mes_base');

  const series = seriesFor(points, code);
  if (series.length === 0) return IDENTITY(code, applied, baseMonth, 'sin_serie');

  const baseRes = pointAt(series, baseMonth, mode);
  const base = baseRes.point;
  if (!base) return IDENTITY(code, applied, baseMonth, 'sin_base');

  const exact = pointAt(series, applied, mode);
  const used = exact.point ?? latestUpTo(series, applied, mode);
  if (!used) return IDENTITY(code, applied, baseMonth, 'sin_base', base);

  // Invariante por contrato: numerador y denominador salen de la MISMA serie.
  // Hoy es cierto por construcción (seriesFor filtra por código una sola vez);
  // si alguna vez dejara de serlo, se degrada a 1 en vez de mezclar bases.
  if (base.indexCode !== code || used.indexCode !== code) {
    return IDENTITY(code, applied, baseMonth, 'sin_serie');
  }

  const monthsBehind = Math.max(0, monthsBetween(used.periodMonth, applied));
  const raw = used.value / base.value;
  // Redondeo a 6 decimales: mata el ruido de punto flotante sin mover el número.
  const coefficient = Math.round(raw * 1e6) / 1e6;

  return {
    coefficient,
    status: monthsBehind > 0 ? 'atrasado' : 'ok',
    code,
    baseMonth,
    appliedMonth: applied,
    basePoint: base,
    appliedPoint: used,
    alternatePoint: exact.alternate,
    monthsBehind,
    fellBackToOtherSource: exact.fellBackToOtherSource,
    baseFellBackToOtherSource: baseRes.fellBackToOtherSource,
    mixedSource: base.source !== used.source,
  };
}

/** Referencia vigente = precio congelado × coeficiente. Null se propaga como null. */
export function indexedRefArs(
  frozenArs: number | null | undefined,
  coefficient: number,
): number | null {
  if (frozenArs == null) return null;
  return frozenArs * coefficient;
}

/** Variación del coeficiente en porcentaje (+18,4 / −3,2). */
export function coefficientPct(coefficient: number): number {
  return (coefficient - 1) * 100;
}

/** ¿El coeficiente se CALCULÓ efectivamente? false en las degradaciones a 1
 *  (sin mes base / sin serie / sin dato del base): ahí NO se muestra "0%" —
 *  sería indistinguible de un índice al día sin variación. */
export function coefficientComputed(c: IndexCoefficient): boolean {
  return c.appliedPoint != null && c.basePoint != null;
}

/** Texto de la MEZCLA DE ORÍGENES (base y aplicado de fuentes distintas), o
 *  null si no hay mezcla. Señal, no bloqueo: el manual sigue conviviendo con
 *  el automático como override. */
export function mixedSourceLabel(c: IndexCoefficient): string | null {
  if (!c.mixedSource || !c.basePoint || !c.appliedPoint) return null;
  const t = (s: IndexSourceKind) => (s === 'auto' ? 'automático' : 'manual');
  return `base ${t(c.basePoint.source)} · aplicado ${t(c.appliedPoint.source)}`;
}

/** Texto corto y honesto del estado del índice, para chips y subtítulos. */
export function coefficientStatusLabel(c: IndexCoefficient): string {
  switch (c.status) {
    case 'ok':
      return 'Índice al día';
    case 'atrasado':
      return `Índice sin actualizar hace ${c.monthsBehind} ${c.monthsBehind === 1 ? 'mes' : 'meses'}`;
    case 'sin_mes_base':
      return 'Sin mes base — sin indexación';
    case 'sin_serie':
      return 'Sin serie cargada — sin indexación';
    case 'sin_base':
      return `Falta el índice del mes base ${fmtMonthAr(c.baseMonth)} — sin indexación`;
  }
}

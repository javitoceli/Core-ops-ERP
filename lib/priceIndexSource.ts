// ── lib/priceIndexSource.ts ───────────────────────────────────────────────────
// SERVER-ONLY. Carga AUTOMÁTICA de una serie mensual de índice desde la API
// oficial de series de tiempo del Estado argentino (apis.datos.gob.ar) —
// pública, sin autenticación, JSON.
//
// El automático NO es dependencia dura: si la fuente falla o el código no tiene
// serie configurada, la app sigue funcionando con el último valor cargado y
// avisa. Mismo criterio de degradación que lib/usd-rate (`available: false`).
//
// ── VERIFICACIÓN DEL ICC · CAPÍTULO MATERIALES (2026-08-09) ──────────────────
// Resultado: NO EXISTE serie mensual vigente del ICC (Índice del Costo de la
// Construcción) capítulo Materiales en apis.datos.gob.ar. Evidencia:
//   · `109.3_I1M_1993_A_19` — "ICC. Materiales. Base 1993. Mensual" es la única
//     serie ICC-Materiales publicada y está DISCONTINUADA: último dato 10/2015.
//   · Las series "ICC" con datos vigentes (dataset 380, hasta 07/2026)
//     pertenecen al **Índice de Confianza del Consumidor**, no al Costo de la
//     Construcción — colisión de sigla. Confirmado leyendo su metadata
//     (`distribution.title` = "Índice de Confianza del Consumidor").
//   · Barrido sobre ~260 series del catálogo con términos de construcción,
//     materiales y costo: lo único mensual vigente es ISAC (actividad física,
//     no precios). Ningún índice de PRECIOS de la construcción vigente.
// Consecuencia (según lo pedido): el automático nace DESACTIVADO —
// `seriesId: null`— y NO se inventa un id. El sistema opera con carga manual.
// El día que la serie exista, alcanza con completar el `seriesId` de abajo.

import 'server-only';
import { monthKey } from '@/lib/priceIndex';

const SERIES_API = 'https://apis.datos.gob.ar/series/api/series/';

export type AutoIndexSource = {
  code: string;
  /** Id de serie en apis.datos.gob.ar. null = automático no disponible. */
  seriesId: string | null;
  /** Motivo, cuando no hay serie. Se muestra al usuario tal cual. */
  unavailableReason?: string;
};

/** Fuentes automáticas declaradas por código de índice. */
export const AUTO_INDEX_SOURCES: Record<string, AutoIndexSource> = {
  ICC_MATERIALES: {
    code: 'ICC_MATERIALES',
    seriesId: null,
    unavailableReason:
      'El ICC capítulo Materiales no tiene serie mensual vigente en la API oficial (la publicada está discontinuada desde 10/2015). Cargalo a mano.',
  },
};

export type AutoIndexPoint = { periodMonth: string; value: number };

export type AutoIndexResult =
  | { available: false; reason: string }
  | { available: true; seriesId: string; points: AutoIndexPoint[] };

type SeriesApiResponse = {
  data?: Array<[string, number | null]>;
};

/**
 * Trae la serie mensual de un código desde la fuente automática configurada.
 * Devuelve `available: false` con motivo legible cuando no hay serie, la API
 * falla o la respuesta no es utilizable — nunca lanza.
 */
export async function fetchAutoIndexSeries(
  code: string,
  opts: { fromMonth?: string } = {},
): Promise<AutoIndexResult> {
  const src = AUTO_INDEX_SOURCES[code];
  if (!src || !src.seriesId) {
    return {
      available: false,
      reason: src?.unavailableReason ?? 'Este índice no tiene fuente automática configurada.',
    };
  }

  const params = new URLSearchParams({
    ids: src.seriesId,
    format: 'json',
    collapse: 'month',
    limit: '1000',
  });
  if (opts.fromMonth) params.set('start_date', opts.fromMonth.slice(0, 7));

  try {
    // Cache 6h: una serie mensual se publica una vez al mes.
    const res = await fetch(`${SERIES_API}?${params.toString()}`, {
      next: { revalidate: 21_600 },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const body = (await res.json()) as SeriesApiResponse;
    const rows = Array.isArray(body?.data) ? body.data : [];
    const points: AutoIndexPoint[] = [];
    for (const row of rows) {
      const period = typeof row?.[0] === 'string' ? monthKey(row[0]) : '';
      const value = typeof row?.[1] === 'number' ? row[1] : NaN;
      if (period && Number.isFinite(value) && value > 0) {
        points.push({ periodMonth: period, value });
      }
    }
    if (points.length === 0) throw new Error('La serie no devolvió valores utilizables');
    return { available: true, seriesId: src.seriesId, points };
  } catch (e: unknown) {
    return {
      available: false,
      reason: `No se pudo leer la fuente automática: ${e instanceof Error ? e.message : 'error desconocido'}`,
    };
  }
}

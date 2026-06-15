// Cotización oficial USD (referencia) — fetch server-side con cache.
//
// Fuente primaria: BCRA API directa (api.bcra.gob.ar/estadisticascambiarias).
// Devuelve el valor actual y permite pedir la serie histórica para el sparkline.
// Verificado: el `fetch` de Node acepta la cadena TLS del BCRA (2026-06).
//
// Fallback: si BCRA falla/timeout/parse inválido, se cae a dolarapi.com endpoint
// "oficial" (estable, JSON, sin auth). En ese caso la serie histórica no está
// disponible (dolarapi sólo expone el valor actual) → se devuelve [].
//
// No usar scraping HTML.

export type UsdRateInfo = {
  rate: number | null;
  date: string | null;       // fecha de la fuente (ISO / YYYY-MM-DD)
  source: string;            // etiqueta para mostrar al usuario
  available: boolean;
  error?: string;
};

const BCRA_USD =
  'https://api.bcra.gob.ar/estadisticascambiarias/v1.0/Cotizaciones/USD';

// fecha → 'YYYY-MM-DD' (UTC-agnóstico: usamos los componentes locales del Date).
function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Shape de la respuesta del BCRA (Cotizaciones USD).
type BcraItem = {
  fecha?: string;
  detalle?: Array<{ codigoMoneda?: string; tipoCotizacion?: number }>;
};
type BcraResults = { results?: BcraItem[] };

function bcraValue(item: BcraItem): number | null {
  const det = item?.detalle?.find((x) => x?.codigoMoneda === 'USD') ?? item?.detalle?.[0];
  const v = det?.tipoCotizacion;
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

async function fetchFromBcra(): Promise<UsdRateInfo | null> {
  try {
    const res = await fetch(BCRA_USD, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as BcraResults;
    const item = d?.results?.[0];
    const rate = item ? bcraValue(item) : null;
    if (rate == null) return null;
    return {
      rate: Math.round(rate * 100) / 100,
      date: typeof item?.fecha === 'string' ? item.fecha : null,
      source: 'oficial · BCRA',
      available: true,
    };
  } catch {
    // TLS / red / parse → caemos al fallback.
    return null;
  }
}

async function fetchFromDolarapi(): Promise<UsdRateInfo> {
  try {
    const res = await fetch('https://dolarapi.com/v1/dolares/oficial', {
      // Cache 1h: el dólar oficial cambia a lo sumo una vez al día.
      next: { revalidate: 3600 },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as {
      venta?: number; compra?: number; fechaActualizacion?: string;
    };
    const rate = typeof d?.venta === 'number' ? d.venta
               : (typeof d?.compra === 'number' ? d.compra : null);
    if (rate == null || !Number.isFinite(rate)) throw new Error('Sin valor');
    return {
      rate: Math.round(rate * 100) / 100,
      date: typeof d?.fechaActualizacion === 'string' ? d.fechaActualizacion : null,
      source: 'oficial · dolarapi',
      available: true,
    };
  } catch (e: unknown) {
    return {
      rate: null,
      date: null,
      source: 'oficial',
      available: false,
      error: e instanceof Error ? e.message : 'Error desconocido',
    };
  }
}

export async function fetchOfficialUsdRate(): Promise<UsdRateInfo> {
  // BCRA primero (verificado que Node acepta su TLS); si falla → dolarapi.
  const bcra = await fetchFromBcra();
  if (bcra) return bcra;
  return fetchFromDolarapi();
}

// Serie histórica del dólar oficial (BCRA) para el sparkline del gadget.
// Pide el rango [hoy-days, hoy], ordena ASCENDENTE por fecha y devuelve los
// valores. Si BCRA no está disponible o no hay datos → [] (el sparkline no
// dibuja; no se inventan puntos). dolarapi no expone serie, así que sin BCRA
// no hay histórico.
export async function fetchUsdRateHistory(days = 30): Promise<number[]> {
  try {
    const today = new Date();
    const from = new Date(today);
    from.setDate(from.getDate() - days);
    const url = `${BCRA_USD}?fechadesde=${ymd(from)}&fechahasta=${ymd(today)}`;
    const res = await fetch(url, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as BcraResults;
    const results = d?.results ?? [];
    if (results.length === 0) return [];
    // BCRA devuelve descendente por fecha (más reciente primero) → ordenar ASC.
    const sorted = [...results].sort((a, b) =>
      String(a?.fecha ?? '').localeCompare(String(b?.fecha ?? '')),
    );
    const values: number[] = [];
    for (const item of sorted) {
      const v = bcraValue(item);
      if (v != null) values.push(v);
    }
    return values;
  } catch {
    return [];
  }
}

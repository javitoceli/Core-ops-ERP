// Cotización del dólar OFICIAL VENTA (referencia para cotizar precios en USD) —
// fetch server-side con cache. Devuelve el valor actual y la serie histórica
// para el sparkline del gadget.
//
// Valor actual (primaria): dolarapi.com endpoint "oficial" → se toma `venta`.
// Valor actual (fallback): último punto de la serie de argentinadatos (`venta`).
// Si ambas fallan → available:false.
//
// Serie histórica: argentinadatos (cotizaciones/dolares/oficial), misma fuente
// del oficial venta → número grande y curva coinciden. Sin auth, sin scraping.

export type UsdRateInfo = {
  rate: number | null;
  date: string | null;       // fecha de la fuente (ISO / YYYY-MM-DD)
  source: string;            // etiqueta para mostrar al usuario
  available: boolean;
  error?: string;
};

const DOLARAPI_OFICIAL = 'https://dolarapi.com/v1/dolares/oficial';
const ARGDATOS_OFICIAL =
  'https://api.argentinadatos.com/v1/cotizaciones/dolares/oficial';

// fecha → 'YYYY-MM-DD' (UTC-agnóstico: usamos los componentes locales del Date).
function ymd(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

// Shape de cada punto de la serie de argentinadatos.
type ArgDatosPoint = {
  casa?: string;
  compra?: number;
  venta?: number;
  fecha?: string;
};

// dolarapi: valor actual del oficial → tomamos `venta`.
//
// SIN CACHE (bug 2026-08-25): con `next: { revalidate: 3600 }` el fetch-cache
// de Next sirve stale-while-revalidate — si la revalidación en background
// falla en silencio (server local de larga corrida, red caída en ese momento),
// la cotización queda CLAVADA días en un valor viejo y todos los ítems USD
// convierten contra un dólar vencido sin que se note. El valor ACTUAL se pide
// siempre en vivo con timeout corto; si falla, cae al último punto de la
// serie histórica (que sí se cachea 1h — para un gráfico la hora de atraso es
// irrelevante) y, si todo falla, available:false con aviso en la tarjeta.
async function fetchFromDolarapi(): Promise<UsdRateInfo | null> {
  try {
    const res = await fetch(DOLARAPI_OFICIAL, {
      cache: 'no-store',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = (await res.json()) as {
      venta?: number; compra?: number; fechaActualizacion?: string;
    };
    const rate = typeof d?.venta === 'number' && Number.isFinite(d.venta) ? d.venta : null;
    if (rate == null) return null;
    return {
      rate: Math.round(rate * 100) / 100,
      date: typeof d?.fechaActualizacion === 'string' ? d.fechaActualizacion : null,
      source: 'oficial · venta',
      available: true,
    };
  } catch {
    return null;
  }
}

// Fallback: último punto de la serie histórica de argentinadatos (`venta`).
// También sin cache: es el respaldo del VALOR ACTUAL (mismo riesgo de stale).
async function fetchFromArgDatos(): Promise<UsdRateInfo> {
  try {
    const res = await fetch(ARGDATOS_OFICIAL, { cache: 'no-store', signal: AbortSignal.timeout(6000) });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = (await res.json()) as ArgDatosPoint[];
    if (!Array.isArray(arr) || arr.length === 0) throw new Error('Serie vacía');
    // Ascendente por fecha → el último es el más reciente.
    const sorted = [...arr].sort((a, b) =>
      String(a?.fecha ?? '').localeCompare(String(b?.fecha ?? '')),
    );
    const lastPoint = sorted[sorted.length - 1];
    const rate =
      typeof lastPoint?.venta === 'number' && Number.isFinite(lastPoint.venta)
        ? lastPoint.venta
        : null;
    if (rate == null) throw new Error('Sin valor');
    return {
      rate: Math.round(rate * 100) / 100,
      date: typeof lastPoint?.fecha === 'string' ? lastPoint.fecha : null,
      source: 'oficial · venta',
      available: true,
    };
  } catch (e: unknown) {
    return {
      rate: null,
      date: null,
      source: 'oficial · venta',
      available: false,
      error: e instanceof Error ? e.message : 'Error desconocido',
    };
  }
}

export async function fetchOfficialUsdRate(): Promise<UsdRateInfo> {
  // dolarapi primero (valor actual directo); si falla → último punto de argentinadatos.
  const dolarapi = await fetchFromDolarapi();
  if (dolarapi) return dolarapi;
  return fetchFromArgDatos();
}

// Serie histórica del dólar oficial VENTA (argentinadatos) para el sparkline.
// Trae la serie completa, filtra los últimos `days` días, mapea `venta`, ordena
// ASCENDENTE por fecha y devuelve los valores. Si falla o no hay datos → [].
// El oficial venta es escalonado → la curva tendrá tramos planos (es correcto).
export type UsdRatePoint = { date: string; value: number };

/**
 * Serie histórica FECHADA del dólar oficial venta (argentinadatos). A
 * diferencia de `fetchUsdRateHistory` (números sueltos, sparkline de Compras
 * A), conserva la fecha de cada punto: es lo que necesita el gráfico de
 * evolución con selector de periodicidad (diario / semanal / mensual) de la
 * tarjeta de dólar de Compras B. Ventana por defecto ~13 meses para que la
 * vista mensual tenga con qué agregar. Si falla o no hay datos → [].
 */
export async function fetchUsdRateSeries(days = 400): Promise<UsdRatePoint[]> {
  try {
    const res = await fetch(ARGDATOS_OFICIAL, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = (await res.json()) as ArgDatosPoint[];
    if (!Array.isArray(arr) || arr.length === 0) return [];

    const from = new Date();
    from.setDate(from.getDate() - days);
    const fromYmd = ymd(from);

    const out: UsdRatePoint[] = [];
    for (const p of arr) {
      const f = typeof p?.fecha === 'string' ? p.fecha.slice(0, 10) : '';
      if (f === '' || f < fromYmd) continue;
      if (typeof p?.venta !== 'number' || !Number.isFinite(p.venta)) continue;
      out.push({ date: f, value: p.venta });
    }
    out.sort((a, b) => a.date.localeCompare(b.date));
    return out;
  } catch {
    return [];
  }
}

export async function fetchUsdRateHistory(days = 30): Promise<number[]> {
  try {
    const res = await fetch(ARGDATOS_OFICIAL, { next: { revalidate: 3600 } });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const arr = (await res.json()) as ArgDatosPoint[];
    if (!Array.isArray(arr) || arr.length === 0) return [];

    const today = new Date();
    const from = new Date(today);
    from.setDate(from.getDate() - days);
    const fromYmd = ymd(from);

    const recent = arr.filter((p) => {
      const f = typeof p?.fecha === 'string' ? p.fecha : '';
      return f !== '' && f >= fromYmd;
    });
    if (recent.length === 0) return [];

    const sorted = [...recent].sort((a, b) =>
      String(a?.fecha ?? '').localeCompare(String(b?.fecha ?? '')),
    );
    const values: number[] = [];
    for (const p of sorted) {
      if (typeof p?.venta === 'number' && Number.isFinite(p.venta)) values.push(p.venta);
    }
    return values;
  } catch {
    return [];
  }
}

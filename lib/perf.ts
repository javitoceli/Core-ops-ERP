// ============================================================================
// lib/perf.ts — instrumentación de tiempos para auditoría de performance.
//
// Diseñado para activarse SOLO cuando hace falta medir y para introducir
// el MÍNIMO overhead posible. En Next dev cada `console.log` server-side se
// forwardea al panel del browser, lo que cuesta 5-50ms por llamada. Por eso
// esta versión BUFFEREA los laps y emite UN solo `console.log` por scope al
// cierre.
//
// Activación:
//   - Server: poner PERF_LOG=1 en .env.local.
//   - Cliente: poner NEXT_PUBLIC_PERF_LOG=1 en .env.local.
//
// Uso:
//   const t = perfStart('compras-b:page');
//   t.lap('auth+org');
//   t.lap('queries');
//   t.end('items=2400');
//   // → "[perf] compras-b:page total=312.4ms [auth+org=84.2 queries=210.5] (items=2400)"
//
// Pensado para borrarse fácil: eliminar este archivo y limpiar imports
// no rompe nada — los call-sites simplemente quedan sin medir.
// ============================================================================

const ENABLED =
  // server-side
  (typeof process !== 'undefined' && process.env.PERF_LOG === '1') ||
  // client-side
  (typeof process !== 'undefined' && process.env.NEXT_PUBLIC_PERF_LOG === '1');

type PerfHandle = {
  /** Marca un punto intermedio respecto al último lap (o start). Bufferea. */
  lap: (label: string) => void;
  /** Cierra el bloque y emite UN solo console.log con todos los laps. */
  end: (note?: string) => number;
};

const NOOP: PerfHandle = { lap: () => {}, end: () => 0 };

export function perfStart(scope: string): PerfHandle {
  if (!ENABLED) return NOOP;
  const start = performance.now();
  let last = start;
  const laps: string[] = [];
  return {
    lap(label: string) {
      const now = performance.now();
      laps.push(`${label}=${(now - last).toFixed(1)}`);
      last = now;
    },
    end(note?: string) {
      const total = performance.now() - start;
      const lapsStr = laps.length > 0 ? ` [${laps.join(' ')}]` : '';
      const noteStr = note ? ` (${note})` : '';
      console.log(`[perf] ${scope} total=${total.toFixed(1)}ms${lapsStr}${noteStr}`);
      return total;
    },
  };
}

/**
 * Wrappea una promesa devolviendo su resultado y midiendo el tiempo.
 * Útil para rodear queries Supabase puntuales. 1 log por llamada.
 */
export async function perfMeasure<T>(scope: string, label: string, fn: () => Promise<T>): Promise<T> {
  if (!ENABLED) return fn();
  const t0 = performance.now();
  try {
    return await fn();
  } finally {
    const dt = performance.now() - t0;
    console.log(`[perf] ${scope} · ${label}: ${dt.toFixed(1)}ms`);
  }
}

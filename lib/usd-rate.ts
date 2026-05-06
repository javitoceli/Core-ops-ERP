// Cotización oficial USD (referencia) — fetch server-side con cache.
//
// Fuente actual: dolarapi.com endpoint "oficial" (publicada por BCRA, agregada
// por dolarapi). Es estable, JSON, sin auth.
//
// DEUDA: migrar a BCRA API directa (api.bcra.gob.ar/estadisticascambiarias)
// cuando se valide contrato/firma de TLS y se confirme estabilidad.
//
// No usar scraping HTML.

export type UsdRateInfo = {
  rate: number | null;
  date: string | null;       // fechaActualizacion ISO
  source: string;            // etiqueta para mostrar al usuario
  available: boolean;
  error?: string;
};

export async function fetchOfficialUsdRate(): Promise<UsdRateInfo> {
  try {
    const res = await fetch('https://dolarapi.com/v1/dolares/oficial', {
      // Cache 1h: el dólar oficial cambia a lo sumo una vez al día.
      next: { revalidate: 3600 },
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const d = await res.json() as {
      venta?: number; compra?: number; fechaActualizacion?: string;
    };
    const rate = typeof d?.venta === 'number' ? d.venta
               : (typeof d?.compra === 'number' ? d.compra : null);
    if (rate == null || !Number.isFinite(rate)) throw new Error('Sin valor');
    return {
      rate: Math.round(rate * 100) / 100,
      date: typeof d?.fechaActualizacion === 'string' ? d.fechaActualizacion : null,
      source: 'oficial · BCRA',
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

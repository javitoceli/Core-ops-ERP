// ── MiniSparkline ───────────────────────────────────────────────────────────
// Sparkline minimalista (sin ejes, sin tooltips) para acompañar un número grande
// — p. ej. la cotización del dólar en el gadget de Compras A. Porta `spark()` del
// mockup compras-a-carga-precios-v2 a un componente tokenizado.
//
// La curva es DATO (no decoración): la polilínea/área se expresan en SVG con
// `var(--accent)`. El resto del producto no se ve afectado.
//
// Contrato: recibe una serie de números. Con < 2 puntos NO dibuja (return null) →
// el caller muestra sólo el número grande. La serie histórica del dólar la cablea
// una tanda posterior; hasta entonces llega `[]` y este componente no renderiza.
export function MiniSparkline({ points }: { points: number[] }) {
  if (points.length < 2) return null;

  const W = 100;
  const H = 32;
  const max = Math.max(...points);
  const min = Math.min(...points);
  const span = max - min || 1; // anti-NaN: serie plana → denominador 1

  const coords = points.map((v, i) => {
    const x = (i / (points.length - 1)) * W;
    const y = H - ((v - min) / span) * H;
    return `${x.toFixed(1)},${y.toFixed(1)}`;
  });
  const line = coords.join(' ');
  const area = `0,${H} ${line} ${W},${H}`;

  return (
    <svg
      viewBox="0 0 100 32"
      preserveAspectRatio="none"
      className="mt-2.5 block h-[38px] w-full"
      role="img"
      aria-label="Tendencia"
    >
      <polygon
        points={area}
        fill="color-mix(in srgb, var(--accent) 14%, transparent)"
      />
      <polyline
        points={line}
        fill="none"
        stroke="var(--accent)"
        strokeWidth="1.6"
        vectorEffect="non-scaling-stroke"
      />
    </svg>
  );
}

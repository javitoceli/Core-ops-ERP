// ── components/ui/charts/SegmentedBar.tsx ────────────────────────────────────
// Barra segmentada 100% (repartición por estados/categorías). Data-driven:
// recibe segmentos { value, color, label } y reparte el ancho proporcional.
// Colores por token CSS (var(--…)) para respetar los 3 temas.

type Seg = { value: number; color: string; label?: string };

export default function SegmentedBar({
  segments,
  height = 12,
}: {
  segments: Seg[];
  height?: number;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0);
  const visible = segments.filter((s) => s.value > 0);
  return (
    <div
      className="flex w-full gap-[2px] overflow-hidden rounded-full bg-bar-track"
      style={{ height }}
      role="img"
      aria-label="Distribución porcentual"
    >
      {total > 0 &&
        visible.map((seg, i) => (
          <span
            key={i}
            title={seg.label}
            className="h-full"
            style={{ width: `${(seg.value / total) * 100}%`, background: seg.color }}
          />
        ))}
    </div>
  );
}

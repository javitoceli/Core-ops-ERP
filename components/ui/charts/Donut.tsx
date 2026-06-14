type Seg = { value: number; color: string; label: string };

export default function Donut({
  segments,
  size = 78,
  stroke = 6,
  centerTop,
  centerBottom,
}: {
  segments: Seg[];
  size?: number;
  stroke?: number;
  centerTop?: string;
  centerBottom?: string;
}) {
  const total = segments.reduce((s, x) => s + x.value, 0) || 1;
  const C = 100; // circunferencia normalizada (r = 15.915)
  let offset = 0;
  return (
    <svg width={size} height={size} viewBox="0 0 42 42" role="img" aria-label="Distribución">
      <circle
        cx="21" cy="21" r="15.915"
        fill="none"
        style={{ stroke: 'var(--bar-track)' }}
        strokeWidth={stroke}
      />
      {segments.map((seg, i) => {
        const len = (seg.value / total) * C;
        const el = (
          <circle
            key={i}
            cx="21" cy="21" r="15.915"
            fill="none"
            style={{ stroke: seg.color }}
            strokeWidth={stroke}
            strokeDasharray={`${len} ${C - len}`}
            strokeDashoffset={-offset}
            transform="rotate(-90 21 21)"
          />
        );
        offset += len;
        return el;
      })}
      {centerTop && (
        <text
          x="21" y="20.5"
          textAnchor="middle"
          style={{ fill: 'var(--text)' }}
          fontSize="7.5"
          fontWeight="700"
        >
          {centerTop}
        </text>
      )}
      {centerBottom && (
        <text
          x="21" y="26"
          textAnchor="middle"
          style={{ fill: 'var(--faint)' }}
          fontSize="3.2"
        >
          {centerBottom}
        </text>
      )}
    </svg>
  );
}

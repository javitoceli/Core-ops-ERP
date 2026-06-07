export default function GaugeSemi({
  value,
  color = 'var(--accent)',
  track = 'var(--bar-track)',
  centerLabel,
  size = 84,
}: {
  value: number;
  color?: string;
  track?: string;
  centerLabel?: string;
  size?: number;
}) {
  const pct = Math.max(0, Math.min(1, value));
  const len = Math.PI * 32; // longitud del arco (r=32)
  return (
    <svg
      width={size}
      height={size * 0.58}
      viewBox="0 0 80 46"
      role="img"
      aria-label="Proporción"
    >
      <path
        d="M8 42 A32 32 0 0 1 72 42"
        fill="none"
        stroke={track}
        strokeWidth="7"
        strokeLinecap="round"
      />
      <path
        d="M8 42 A32 32 0 0 1 72 42"
        fill="none"
        stroke={color}
        strokeWidth="7"
        strokeLinecap="round"
        strokeDasharray={`${len * pct} ${len}`}
      />
      {centerLabel && (
        <text
          x="40" y="38"
          textAnchor="middle"
          style={{ fill: 'var(--text)' }}
          fontSize="11"
          fontWeight="700"
        >
          {centerLabel}
        </text>
      )}
    </svg>
  );
}

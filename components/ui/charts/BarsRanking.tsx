type Bar = { label: string; value: number };

export default function BarsRanking({ bars }: { bars: Bar[] }) {
  const max = Math.max(1, ...bars.map((b) => b.value));
  const total = bars.reduce((s, b) => s + b.value, 0) || 1;
  const sorted = [...bars].sort((a, b) => b.value - a.value);
  return (
    <div className="flex flex-col gap-2">
      {sorted.map((b, i) => {
        const pct = Math.round((b.value / total) * 100);
        return (
          <div key={b.label}>
            <div className="mb-1 flex justify-between text-ui-sm">
              <span className={i === 0 ? 'text-fg' : 'text-muted'}>{b.label}</span>
              <span
                className={`tabular-nums ${i === 0 ? 'font-semibold text-accent-ink' : 'text-faint'}`}
              >
                {pct}%
              </span>
            </div>
            <div className="h-1 overflow-hidden rounded bg-bar-track">
              <div
                className="h-full rounded"
                style={{
                  width: `${Math.round((b.value / max) * 100)}%`,
                  background: i === 0 ? 'var(--accent)' : 'var(--bar-fill)',
                }}
              />
            </div>
          </div>
        );
      })}
    </div>
  );
}

export default function CatalogoLoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-5xl">
        <div className="h-5 w-32 rounded bg-raise mb-2" />
        <div className="h-3 w-24 rounded bg-raise mb-6" />
        <div className="border-b border-line mb-6">
          <div className="flex gap-6">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-3 w-20 rounded bg-raise mb-3" />
            ))}
          </div>
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 rounded bg-surface-2 border border-line" />
          ))}
        </div>
      </div>
    </div>
  );
}

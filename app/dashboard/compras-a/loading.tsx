export default function ComprasALoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-6xl">
        <div className="h-5 w-48 rounded bg-raise mb-2" />
        <div className="h-3 w-32 rounded bg-inset mb-6" />
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-3 space-y-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 rounded bg-surface-2 border border-line" />
            ))}
          </div>
          <div className="col-span-9 space-y-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 rounded bg-surface-2 border border-line" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

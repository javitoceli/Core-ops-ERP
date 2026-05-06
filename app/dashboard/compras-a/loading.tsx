export default function ComprasALoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-6xl">
        <div className="h-5 w-48 rounded bg-gray-200 mb-2" />
        <div className="h-3 w-32 rounded bg-gray-100 mb-6" />
        <div className="grid grid-cols-12 gap-4">
          <div className="col-span-3 space-y-2">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-9 rounded bg-white border border-gray-100" />
            ))}
          </div>
          <div className="col-span-9 space-y-2">
            {[0, 1, 2, 3, 4, 5].map((i) => (
              <div key={i} className="h-12 rounded bg-white border border-gray-100" />
            ))}
          </div>
        </div>
      </div>
    </div>
  );
}

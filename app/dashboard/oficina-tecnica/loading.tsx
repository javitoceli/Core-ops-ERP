export default function OficinaTecnicaLoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-4xl">
        <div className="mb-6 flex items-start justify-between gap-4">
          <div>
            <div className="h-5 w-32 rounded bg-gray-200" />
            <div className="mt-2 h-3 w-24 rounded bg-gray-100" />
          </div>
          <div className="h-8 w-32 rounded bg-gray-100" />
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-16 rounded-lg border border-gray-100 bg-white px-5 py-4">
              <div className="h-4 w-1/3 rounded bg-gray-100" />
              <div className="mt-2 h-3 w-1/4 rounded bg-gray-50" />
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

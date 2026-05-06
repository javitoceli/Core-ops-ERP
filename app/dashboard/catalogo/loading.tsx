export default function CatalogoLoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-5xl">
        <div className="h-5 w-32 rounded bg-gray-200 mb-2" />
        <div className="h-3 w-24 rounded bg-gray-100 mb-6" />
        <div className="border-b border-gray-200 mb-6">
          <div className="flex gap-6">
            {[0, 1, 2, 3, 4].map((i) => (
              <div key={i} className="h-3 w-20 rounded bg-gray-100 mb-3" />
            ))}
          </div>
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-12 rounded bg-white border border-gray-100" />
          ))}
        </div>
      </div>
    </div>
  );
}

export default function GerenciaLoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-6xl">
        <div className="h-5 w-32 rounded bg-gray-200 mb-2" />
        <div className="h-3 w-40 rounded bg-gray-100 mb-6" />
        <div className="grid grid-cols-3 gap-4 mb-6">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-24 rounded-lg bg-white border border-gray-100" />
          ))}
        </div>
        <div className="space-y-2">
          {[0, 1, 2, 3, 4].map((i) => (
            <div key={i} className="h-14 rounded bg-white border border-gray-100" />
          ))}
        </div>
      </div>
    </div>
  );
}

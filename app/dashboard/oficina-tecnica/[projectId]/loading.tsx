export default function ProjectDetailLoading() {
  return (
    <div className="px-6 py-8 animate-pulse">
      <div className="mx-auto max-w-4xl">
        <div className="h-3 w-32 rounded bg-gray-100 mb-6" />
        <div className="rounded-lg border border-gray-200 bg-white px-6 py-5 mb-8">
          <div className="h-6 w-2/3 rounded bg-gray-200" />
          <div className="mt-4 grid gap-4 sm:grid-cols-3">
            {[0, 1, 2].map((i) => (
              <div key={i}>
                <div className="h-2 w-12 rounded bg-gray-100" />
                <div className="mt-2 h-3 w-24 rounded bg-gray-100" />
              </div>
            ))}
          </div>
        </div>
        <div className="h-4 w-32 rounded bg-gray-200 mb-4" />
        <div className="space-y-2">
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-14 rounded-lg border border-gray-100 bg-white" />
          ))}
        </div>
      </div>
    </div>
  );
}

// Skeleton para Compras B. La página real carga 16 datasets — sin este
// skeleton la navegación queda en blanco 600-1500 ms en dev contra Supabase
// remoto. Con este skeleton la app responde inmediatamente.
export default function ComprasBLoading() {
  return (
    <div className="flex h-screen overflow-hidden bg-gray-50 animate-pulse">
      {/* columna áreas */}
      <aside className="w-56 shrink-0 bg-white border-r border-gray-200 px-3 py-4">
        <div className="h-3 w-20 rounded bg-gray-200 mb-4" />
        {[0, 1, 2, 3].map((i) => (
          <div key={i} className="h-10 rounded mb-1 bg-gray-50" />
        ))}
      </aside>
      {/* lista revisiones */}
      <aside className="w-96 shrink-0 bg-white border-r border-gray-200 px-4 py-4">
        <div className="h-3 w-32 rounded bg-gray-200 mb-4" />
        {[0, 1, 2, 3, 4].map((i) => (
          <div key={i} className="h-20 rounded mb-2 border border-gray-100 px-3 py-2">
            <div className="h-3 w-3/4 rounded bg-gray-100" />
            <div className="h-2 w-1/2 rounded bg-gray-50 mt-2" />
            <div className="h-2 w-1/3 rounded bg-gray-50 mt-1" />
          </div>
        ))}
      </aside>
      {/* panel central placeholder */}
      <main className="flex-1 bg-gray-50 px-6 py-10">
        <div className="h-4 w-48 rounded bg-gray-100 mb-6" />
        <div className="h-3 w-80 rounded bg-gray-100 mb-3" />
        <div className="h-3 w-64 rounded bg-gray-100" />
      </main>
    </div>
  );
}

// Skeleton específico del workspace de revisión. La página real ejecuta 9
// queries en paralelo y arma el estado completo (catalog + items + secciones).
// En dev contra Supabase remoto eso es 400-1500 ms; con este skeleton la
// transición se siente inmediata.
export default function RevisionWorkspaceLoading() {
  return (
    <div className="h-screen flex flex-col overflow-hidden bg-raise animate-pulse">
      {/* Header */}
      <header className="h-12 shrink-0 flex items-center gap-3 px-4 bg-surface border-b border-line">
        <div className="h-3 w-3 rounded bg-raise" />
        <div className="h-3 w-32 rounded bg-raise" />
        <div className="h-3 w-16 rounded bg-inset" />
      </header>
      {/* Body 3-panel */}
      <div className="flex flex-1 overflow-hidden">
        <aside className="w-56 shrink-0 bg-surface border-r border-line px-3 py-3">
          <div className="h-3 w-12 rounded bg-raise mb-4" />
          {[0, 1, 2, 3].map((i) => (
            <div key={i} className="h-9 rounded bg-inset mb-1" />
          ))}
        </aside>
        <aside className="w-52 shrink-0 bg-surface border-r border-line px-3 py-3">
          <div className="h-3 w-16 rounded bg-raise mb-4" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="h-9 rounded bg-inset mb-1" />
          ))}
        </aside>
        <main className="flex-1 px-6 py-5 bg-inset">
          <div className="h-3 w-72 rounded bg-raise mb-6" />
          <div className="space-y-2">
            {[0, 1, 2, 3].map((i) => (
              <div key={i} className="h-12 rounded border border-line bg-surface" />
            ))}
          </div>
        </main>
      </div>
    </div>
  );
}

import { ShoppingCart } from 'lucide-react';

// ── Inicio de Compras A ───────────────────────────────────────────────────────
// Landing del área (primer item del rail). Placeholder por ahora: el dashboard
// inicial del área se diseña en otra etapa. La pantalla de carga/visualización de
// precios vive en /dashboard/compras-a/precios (pestaña "Precios" del área).
export default function ComprasAInicioPage() {
  return (
    <div className="grid min-h-[60vh] place-items-center p-8">
      <div className="flex max-w-md flex-col items-center gap-4 rounded-card border border-line bg-surface-2 px-8 py-12 text-center">
        <span className="grid h-12 w-12 place-items-center rounded-btn bg-raise">
          <ShoppingCart size={22} strokeWidth={2} aria-hidden className="text-accent-ink" />
        </span>
        <div className="space-y-1">
          <h1 className="text-ui-heading font-semibold tracking-ui-tight text-fg">
            Inicio de Compras A
          </h1>
          <p className="text-ui-body text-muted">
            El panel de inicio del área está en construcción. Por ahora, usá la
            pestaña <span className="font-medium text-fg">Precios</span> para cargar
            y comparar precios de proveedores.
          </p>
        </div>
        <span className="text-ui-label uppercase tracking-label text-faint">Próximamente</span>
      </div>
    </div>
  );
}

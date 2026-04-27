type Feature = { title: string; description: string };

const FEATURES: Feature[] = [
  {
    title: 'Compras reales',
    description: 'Gestión de compras efectivas una vez que la obra fue aceptada y está en ejecución.',
  },
  {
    title: 'Consolidado de materiales',
    description: 'Resumen de materiales necesarios por obra, derivado del cómputo aprobado.',
  },
  {
    title: 'Órdenes de compra',
    description: 'Generación y seguimiento de órdenes de compra por proveedor.',
  },
  {
    title: 'Estado de entregas',
    description: 'Registro de recepciones parciales y totales en obra.',
  },
];

export default function ComprasBPage() {
  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">
        <span className="inline-block text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
          En desarrollo
        </span>

        <h1 className="mt-3 text-xl font-semibold text-gray-900">Compras B — Compras para Obra</h1>
        <p className="mt-1.5 text-sm text-gray-500 max-w-2xl">
          Gestión de compras reales para obras en ejecución. Separa la cotización (Compras A)
          del proceso de compra efectiva, con trazabilidad de órdenes y entregas.
        </p>

        <div className="mt-8 grid gap-3 sm:grid-cols-2">
          {FEATURES.map((f) => (
            <div key={f.title} className="rounded-lg border border-gray-200 bg-white p-4">
              <h3 className="text-sm font-medium text-gray-900">{f.title}</h3>
              <p className="mt-1 text-xs text-gray-500 leading-relaxed">{f.description}</p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}

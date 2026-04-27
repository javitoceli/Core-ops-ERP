type Feature = { title: string; description: string };

const FEATURES: Feature[] = [
  {
    title: 'Catálogo de ítems',
    description: 'Base de ítems organizados por categoría, subcategoría y familia. Agnóstico de rubro: configurable por el administrador sin tocar código.',
  },
  {
    title: 'Precios por proveedor',
    description: 'Hasta 3 opciones de proveedor y precio por ítem. El menor precio válido se selecciona automáticamente.',
  },
  {
    title: 'Precio forzado',
    description: 'Permite fijar manualmente un precio con justificación auditada: usuario, fecha y revisión donde se aplicó.',
  },
  {
    title: 'Unidades y marcas',
    description: 'Registro de unidad de medida, marca y fecha del precio para trazabilidad completa.',
  },
  {
    title: 'Ítems sin precio',
    description: 'Bandeja de ítems pendientes: sin precio, precio cero, múltiples fuentes o precio vencido.',
  },
  {
    title: 'Materiales menores',
    description: 'Porcentaje global de materiales menores configurable, con sobrescritura por subcategoría.',
  },
];

export default function ComprasAPage() {
  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">
        <span className="inline-block text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
          En desarrollo
        </span>

        <h1 className="mt-3 text-xl font-semibold text-gray-900">Compras A — Precios para Cotizar</h1>
        <p className="mt-1.5 text-sm text-gray-500 max-w-2xl">
          Catálogo de materiales y mano de obra con precios actualizados por proveedor.
          Alimenta el cómputo de Oficina Técnica para armar presupuestos con valores reales.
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

type Feature = { title: string; description: string };

const FEATURES: Feature[] = [
  {
    title: 'Resumen económico',
    description: 'Total materiales, mano de obra, costo directo y precio final por revisión de presupuesto.',
  },
  {
    title: 'Proporción materiales / MO',
    description: 'Indicador visual de la distribución entre materiales y mano de obra en cada proyecto.',
  },
  {
    title: 'Vista por nivel',
    description: 'Subtotales desglosados por nivel de obra con descripción y multiplicador.',
  },
  {
    title: 'Alertas automáticas',
    description: 'Ítems sin precio, precios forzados activos y materiales menores con sobrescritura local.',
  },
  {
    title: 'Estado de revisiones',
    description: 'Seguimiento de estado de cada revisión: en proceso, emitida, aceptada o rechazada.',
  },
  {
    title: 'Comparación entre revisiones',
    description: 'Diferencias entre revisiones de un mismo proyecto para evaluar variaciones de costo.',
  },
];

export default function GerenciaPage() {
  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-4xl">
        <span className="inline-block text-xs font-medium text-amber-700 bg-amber-50 border border-amber-200 rounded px-2 py-0.5">
          En desarrollo
        </span>

        <h1 className="mt-3 text-xl font-semibold text-gray-900">Gerencia</h1>
        <p className="mt-1.5 text-sm text-gray-500 max-w-2xl">
          Visión económica consolidada de proyectos y presupuestos. Sin necesidad de abrir
          cada archivo individual: todo el estado en una sola vista.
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

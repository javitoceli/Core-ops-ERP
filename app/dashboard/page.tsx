import Link from 'next/link';
import { DASHBOARD_AREAS, type DashboardArea } from '@/lib/constants';

export default function DashboardPage() {
  return (
    <div className="px-6 py-8">
      <div className="mx-auto max-w-5xl">
        <h1 className="text-xl font-semibold text-gray-900">Panel General</h1>
        <p className="mt-1 text-sm text-gray-500">
          Seleccioná un área para comenzar a trabajar.
        </p>

        <div className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {DASHBOARD_AREAS.map((area) => (
            <AreaCard key={area.id} {...area} />
          ))}
        </div>
      </div>
    </div>
  );
}

function AreaCard({ title, description, href, available }: DashboardArea) {
  const card = (
    <div
      className={[
        'rounded-lg border p-5 h-full transition-colors',
        available
          ? 'border-gray-200 bg-white hover:border-gray-300 hover:shadow-sm cursor-pointer'
          : 'border-gray-100 bg-gray-50 opacity-50 cursor-not-allowed',
      ].join(' ')}
    >
      <div className="flex items-start justify-between gap-2">
        <h2 className="text-sm font-semibold text-gray-900 leading-snug">{title}</h2>
        {available ? (
          <span className="shrink-0 text-[10px] font-medium text-emerald-700 bg-emerald-50 border border-emerald-200 rounded px-1.5 py-0.5">
            Disponible
          </span>
        ) : (
          <span className="shrink-0 text-[10px] font-medium text-gray-400 bg-gray-100 rounded px-1.5 py-0.5">
            Próximamente
          </span>
        )}
      </div>
      <p className="mt-2 text-xs text-gray-500 leading-relaxed">{description}</p>
    </div>
  );

  return available ? (
    <Link href={href} className="block">
      {card}
    </Link>
  ) : (
    card
  );
}

'use client';

import type { Cat } from './types';

// ── EmptySection ──────────────────────────────────────────────────────────────
export function EmptySection({ categories }: { categories: Cat[] }) {
  return (
    <div className="p-6">
      {categories.length === 0 ? (
        <div className="py-16 text-center">
          <p className="text-sm font-medium text-gray-700">Sin categorías en el catálogo</p>
          <p className="mt-1 text-xs text-gray-400">
            Creá categorías y familias en el módulo Catálogo antes de gestionar precios.
          </p>
          <a
            href="/dashboard/catalogo"
            className="mt-3 inline-block text-xs text-gray-900 underline underline-offset-2 hover:text-gray-600"
          >
            Ir a Catálogo →
          </a>
        </div>
      ) : (
        <>
          <p className="text-sm text-gray-500 mb-6">
            Seleccioná una categoría y familia para ver y gestionar sus precios.
          </p>
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
            Próximamente
          </p>
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3 max-w-2xl">
            {([
              {
                title: 'Precios pendientes por proyecto',
                desc:  'Ítems usados en cómputo sin precio cargado.',
              },
              {
                title: 'Materiales urgentes',
                desc:  'Precios vencidos o sin proveedor activo.',
              },
              {
                title: 'Solicitudes desde Oficina Técnica',
                desc:  'Pedidos de cotización pendientes de respuesta.',
              },
            ] as const).map((f) => (
              <div
                key={f.title}
                className="rounded-lg border border-dashed border-gray-200 bg-white p-4 opacity-60"
              >
                <p className="text-xs font-medium text-gray-600">{f.title}</p>
                <p className="mt-1 text-[10px] text-gray-400 leading-relaxed">{f.desc}</p>
                <span className="mt-2 inline-block text-[10px] text-gray-300 border border-gray-200 rounded px-1.5 py-0.5">
                  Próximamente
                </span>
              </div>
            ))}
          </div>
        </>
      )}
    </div>
  );
}

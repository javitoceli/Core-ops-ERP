'use client';

import { useState, useTransition } from 'react';
import { IN, BTN } from '@/lib/ui-classes';
import { createSupplier } from './actions';
import type { Supplier } from './types';

// ── SuppliersSection ──────────────────────────────────────────────────────────
export function SuppliersSection({ suppliers }: { suppliers: Supplier[] }) {
  const [error,   setError]  = useState<string | null>(null);
  const [pending, start]     = useTransition();

  function onSubmit(e: React.FormEvent<HTMLFormElement>) {
    e.preventDefault(); setError(null);
    const f = e.currentTarget;
    start(async () => {
      const r = await createSupplier(new FormData(f));
      if (r.error) setError(r.error); else f.reset();
    });
  }

  return (
    <div className="p-4 max-w-2xl space-y-4">
      <div className="rounded-lg border border-gray-200 overflow-hidden bg-white">
        <div className="px-3 py-2 bg-gray-50 border-b border-gray-100">
          <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400">
            Proveedores{suppliers.length > 0 ? ` — ${suppliers.length}` : ''}
          </p>
        </div>
        {suppliers.length === 0 ? (
          <p className="px-4 py-8 text-xs text-gray-400 italic text-center">
            Sin proveedores. Creá el primero.
          </p>
        ) : (
          <table className="w-full text-xs">
            <thead>
              <tr className="border-b border-gray-100 text-gray-500 text-left">
                <th className="px-3 py-2 font-medium">Nombre</th>
                <th className="px-3 py-2 font-medium">Contacto</th>
                <th className="px-3 py-2 font-medium">Estado</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-gray-100">
              {suppliers.map((s) => (
                <tr key={s.id} className="hover:bg-gray-50/60">
                  <td className="px-3 py-2 font-medium text-gray-800">{s.name}</td>
                  <td className="px-3 py-2 text-gray-500">{s.contact || '—'}</td>
                  <td className="px-3 py-2">
                    {s.active
                      ? <span className="text-[10px] text-emerald-700">Activo</span>
                      : <span className="text-[10px] text-gray-400">Inactivo</span>
                    }
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>

      <div className="rounded-lg border border-gray-200 bg-white p-4">
        <p className="text-[10px] font-semibold uppercase tracking-wider text-gray-400 mb-3">
          Nuevo proveedor
        </p>
        <form onSubmit={onSubmit} className="flex gap-2 items-end flex-wrap">
          <div className="flex-1 min-w-40">
            <label className="block text-[10px] text-gray-500 mb-1">Nombre *</label>
            <input name="name" required maxLength={200} placeholder="Ej: Distribuidora Norte SRL" className={IN} />
          </div>
          <div className="flex-1 min-w-40">
            <label className="block text-[10px] text-gray-500 mb-1">Contacto</label>
            <input name="contact" maxLength={200} placeholder="Email, teléfono…" className={IN} />
          </div>
          <button type="submit" disabled={pending} className={BTN}>
            {pending ? 'Guardando…' : 'Agregar'}
          </button>
        </form>
        {error && <p className="mt-2 text-[10px] text-red-600">{error}</p>}
      </div>
    </div>
  );
}

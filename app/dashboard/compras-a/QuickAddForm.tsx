'use client';

import { useState, useTransition } from 'react';
import type { CostType } from '@/types';
import { IN, SEL, BTN } from '@/lib/ui-classes';
import { createPurchaseItem } from './actions';
import { BTN_S } from './helpers';
import type { Unit, Item } from './types';

// ── QuickAddForm ──────────────────────────────────────────────────────────────
type QRow = { id: string; designation: string; unit_id: string; cost_type: string };

function freshRow(last?: QRow): QRow {
  return {
    id: Math.random().toString(36).slice(2),
    designation: '',
    unit_id:   last?.unit_id   ?? '',
    cost_type: last?.cost_type ?? 'material',
  };
}

export function QuickAddForm({
  catId, famId, units, onDone, onCreated,
}: {
  catId: string;
  famId: string;
  units: Unit[];
  onDone: () => void;
  // Reflejo local de cada ítem creado (sin router.refresh global).
  onCreated: (item: Item) => void;
}) {
  const [rows,    setRows]   = useState<QRow[]>([freshRow()]);
  const [error,   setError]  = useState<string | null>(null);
  const [pending, start]     = useTransition();

  function addRow() {
    setRows((rs) => [...rs, freshRow(rs[rs.length - 1])]);
  }
  function dupRow(idx: number) {
    setRows((rs) => {
      const copy = { ...rs[idx], id: Math.random().toString(36).slice(2), designation: '' };
      const next = [...rs];
      next.splice(idx + 1, 0, copy);
      return next;
    });
  }
  function removeRow(idx: number) {
    setRows((rs) => rs.filter((_, i) => i !== idx));
  }
  function updateRow(idx: number, field: keyof QRow, value: string) {
    setRows((rs) => rs.map((r, i) => (i === idx ? { ...r, [field]: value } : r)));
  }

  const validCount = rows.filter((r) => r.designation.trim()).length;

  function handleSave() {
    setError(null);
    if (validCount === 0) { setError('Ingresá al menos una designación'); return; }
    start(async () => {
      for (const row of rows.filter((r) => r.designation.trim())) {
        const fd = new FormData();
        fd.set('category_id', catId);
        fd.set('family_id',   famId);
        fd.set('designation', row.designation.trim());
        fd.set('unit_id',     row.unit_id);
        fd.set('cost_type',   row.cost_type);
        const r = await createPurchaseItem(fd);
        if ('error' in r && r.error) { setError(r.error); return; }
        // Reflejo local del ítem nuevo (sin router.refresh global).
        if ('item' in r && r.item) {
          onCreated({
            id: r.item.id,
            designation: r.item.designation,
            category_id: r.item.category_id,
            family_id: r.item.family_id,
            unit_id: r.item.unit_id,
            cost_type: r.item.cost_type as CostType,
            kind: r.item.kind,
          });
        }
      }
      setRows([freshRow()]);
      onDone();
    });
  }

  return (
    <div className="rounded-lg border border-line bg-surface-2 p-3">
      <p className="text-[10px] font-semibold uppercase tracking-wider text-faint mb-2">
        Nuevos ítems en esta familia
      </p>

      {/* Cabecera de columnas — anchos alineados EXACTO con los inputs de cada fila */}
      <div className="flex gap-1.5 mb-1 px-0.5">
        <span className="flex-1 min-w-40 text-[10px] text-faint">Designación *</span>
        <span className="w-20 shrink-0 text-[10px] text-faint">Unidad</span>
        <span className="w-36 shrink-0 text-[10px] text-faint">Tipo de costo</span>
        <span className="w-16 shrink-0" />
      </div>

      <div className="space-y-1.5 mb-2">
        {rows.map((row, idx) => (
          <div key={row.id} className="flex gap-1.5 items-center">
            <input
              value={row.designation}
              onChange={(e) => updateRow(idx, 'designation', e.target.value)}
              placeholder={`Ítem ${idx + 1}`}
              maxLength={300}
              className={`${IN} flex-1 min-w-40`}
            />
            <select
              value={row.unit_id}
              onChange={(e) => updateRow(idx, 'unit_id', e.target.value)}
              className={`${SEL} w-20 shrink-0`}
            >
              <option value="">—</option>
              {units.map((u) => (
                <option key={u.id} value={u.id}>{u.symbol}</option>
              ))}
            </select>
            <select
              value={row.cost_type}
              onChange={(e) => updateRow(idx, 'cost_type', e.target.value)}
              className={`${SEL} w-36 shrink-0`}
            >
              <option value="material">Material</option>
              <option value="labor">Mano de Obra</option>
              <option value="service">Servicio</option>
              <option value="equipment">Equipo</option>
              <option value="subcontract">Subcontrato</option>
            </select>
            <div className="flex w-16 shrink-0 gap-1.5">
              <button
                type="button"
                onClick={() => dupRow(idx)}
                title="Duplicar fila (hereda unidad y tipo)"
                className={BTN_S}
              >
                ⊕
              </button>
              {rows.length > 1 && (
                <button
                  type="button"
                  onClick={() => removeRow(idx)}
                  title="Eliminar fila"
                  className="rounded border border-neg-soft px-2 py-0.5 text-[10px] text-neg hover:bg-neg-soft transition-theme"
                >
                  ✕
                </button>
              )}
            </div>
          </div>
        ))}
      </div>

      <div className="flex items-center gap-2">
        <button type="button" onClick={addRow} className={BTN_S}>
          + Fila
        </button>
        <button
          type="button"
          onClick={handleSave}
          disabled={pending || validCount === 0}
          className={BTN}
        >
          {pending
            ? 'Guardando…'
            : `Guardar ${validCount > 0 ? `${validCount} ` : ''}ítem${validCount !== 1 ? 's' : ''}`}
        </button>
        <button type="button" onClick={onDone} className={BTN_S}>
          Cancelar
        </button>
      </div>
      {error && <p className="mt-1.5 text-[10px] text-neg">{error}</p>}
    </div>
  );
}

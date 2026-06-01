'use client';

import { createContext } from 'react';
import type { Price } from './types';

// ── Reflejo local de mutaciones de precio (sin router.refresh global) ─────────
// Un solo canal para que cargar/editar/borrar un precio actualice el estado local
// de `prices` en el componente raíz. Lo consumen las superficies que mutan precios
// (PriceAddForm, PriceEditForm, eliminar/desactivar) vía contexto, sin drillear
// callbacks por 6 niveles. El árbol de la cascada se recalcula con getRecipeCascade
// (1 round-trip); la lista de precios se re-deriva de este estado.
export type PriceMutation =
  | { kind: 'add'; price: Price }
  | { kind: 'update'; price: Price }
  | { kind: 'remove'; id: string };
export const PriceMutationContext = createContext<(m: PriceMutation) => void>(() => {});

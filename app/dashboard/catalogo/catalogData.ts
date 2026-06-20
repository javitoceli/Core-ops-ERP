// ── app/dashboard/catalogo/catalogData.ts ───────────────────────────────────
// Forma de datos que consume CatalogClient (el ABM de catálogo). Vive en un
// módulo de tipos plano (sin 'use server'/'use client') para poder importarse
// tanto desde la server action que la trae (catalogo/actions.fetchCatalogData)
// como desde quien monta el ABM (Compras A · Precios — gadget modal). Un
// 'use server' sólo puede exportar funciones async, por eso el tipo no vive ahí.

import type { CostType } from '@/types';

export type CatalogData = {
  categories: { id: string; name: string; active: boolean }[];
  subcategories: { id: string; category_id: string; name: string; active: boolean }[];
  families: { id: string; name: string; active: boolean }[];
  subfamilies: { id: string; subcategory_id: string; family_id: string }[];
  units: { id: string; symbol: string; name: string; active: boolean }[];
  presets: { id: string; name: string; active: boolean; created_at: string }[];
  presetSections: {
    id: string; template_id: string; category_id: string; cost_type: CostType; display_order: number;
  }[];
  isAdmin: boolean;
};

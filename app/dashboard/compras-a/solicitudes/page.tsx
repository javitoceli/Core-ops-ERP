import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchOfficialUsdRate } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { comparableArs } from '@/lib/priceCompare';
import {
  deriveCarrilStage, deriveCancelledStageAt, deriveObraEstado,
  type StageItem,
} from '@/lib/priceRequests';
import SolicitudesClient from './SolicitudesClient';
import type { ObraVM, CarrilVM, ItemVM } from './types';

// ── Compras A · Solicitudes (tablero de carriles) — server component ─────────
// Lado-Compras del flujo de solicitudes de precio (el lado-OT ya existe en
// RevisionRequestsTab). Trae los pedidos (todas las etapas, incl. cancelados),
// deriva la etapa de cada carril y el estado de cada obra (helpers PUROS de
// lib/priceRequests), resuelve el precio VIVO de los ítems cerrados y entrega
// las obras ACTIVAS al client (Historial llega en la sub-tanda 2). El precio NO
// se almacena: se lee del supplier_price que cerró el ítem (fuente única).

type RequestRow = {
  id: string;
  project_id: string;
  revision_id: string | null;
  request_type: 'revision' | 'composition';
  requested_by: string | null;
  status: 'open' | 'in_progress' | 'resolved' | 'cancelled';
  note: string | null;
  created_at: string;
  updated_at: string;
  resolved_at: string | null;
  target_date: string | null;
  is_urgent: boolean;
  compras_opened_at: string | null;
};
type ItemRow = {
  id: string;
  request_id: string;
  catalog_item_id: string | null;
  budget_item_id: string | null;
  designation_snapshot: string;
  category_name_snapshot: string | null;
  unit_symbol_snapshot: string | null;
  ot_note: string | null;
  status: 'open' | 'resolved' | 'cancelled';
  resolved_supplier_price_id: string | null;
  superseded_at: string | null;
  cancelled_at: string | null;
  asked_at: string | null;
  asked_supplier_id: string | null;
  asked_supplier_text: string | null;
  brand_snapshot: string | null;
  brand_locked_snapshot: boolean | null;
  recipe_id_snapshot: string | null;
};
type ProjectRow = {
  id: string; name: string; client: string | null;
  operating_area: string; cotizante: string | null; created_at: string;
};
type RevisionRow = { id: string; revision_number: number; name: string | null };
type SupplierRow = { id: string; name: string; contact: string | null; active: boolean };
type UnitRow = { id: string; symbol: string };
type PriceRow = { id: string; net_price: number | null; currency: string; usd_rate: number | null };

export default async function SolicitudesPage() {
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');

  const supabase = await createServerSupabaseClient();

  const [
    { data: requestsRaw },
    { data: itemsRaw },
    { data: projectsRaw },
    { data: revisionsRaw },
    { data: suppliersRaw },
    { data: unitsRaw },
    usdRateInfo,
  ] = await Promise.all([
    supabase
      .from('price_review_requests')
      .select('id, project_id, revision_id, request_type, requested_by, status, note, created_at, updated_at, resolved_at, target_date, is_urgent, compras_opened_at')
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    fetchAllRows(() =>
      supabase
        .from('price_request_items')
        .select('id, request_id, catalog_item_id, budget_item_id, designation_snapshot, category_name_snapshot, unit_symbol_snapshot, ot_note, status, resolved_supplier_price_id, superseded_at, cancelled_at, asked_at, asked_supplier_id, asked_supplier_text, brand_snapshot, brand_locked_snapshot, recipe_id_snapshot')
        .eq('organization_id', orgId),
    ),
    supabase
      .from('projects')
      .select('id, name, client, operating_area, cotizante, created_at')
      .eq('organization_id', orgId),
    supabase
      .from('budget_revisions')
      .select('id, revision_number, name')
      .eq('organization_id', orgId),
    supabase
      .from('suppliers')
      .select('id, name, contact, active')
      .eq('organization_id', orgId)
      .order('name'),
    supabase
      .from('catalog_units')
      .select('id, symbol')
      .eq('organization_id', orgId)
      .order('symbol'),
    fetchOfficialUsdRate(),
  ]);

  const requests = (requestsRaw ?? []) as RequestRow[];
  const items = (itemsRaw ?? []) as ItemRow[];
  const projects = (projectsRaw ?? []) as ProjectRow[];
  const revisions = (revisionsRaw ?? []) as RevisionRow[];
  const suppliers = (suppliersRaw ?? []) as SupplierRow[];
  const units = (unitsRaw ?? []) as UnitRow[];

  // Precio VIVO de los ítems cerrados: leer el supplier_price que los resolvió.
  const resolvedPriceIds = Array.from(
    new Set(
      items
        .filter((i) => i.status === 'resolved' && i.resolved_supplier_price_id)
        .map((i) => i.resolved_supplier_price_id as string),
    ),
  );
  const priceArsById = new Map<string, number>();
  if (resolvedPriceIds.length > 0) {
    const { data: spRows } = await supabase
      .from('supplier_prices')
      .select('id, net_price, currency, usd_rate')
      .in('id', resolvedPriceIds)
      .eq('organization_id', orgId);
    for (const sp of (spRows ?? []) as PriceRow[]) {
      const ars = comparableArs(sp);
      if (ars != null) priceArsById.set(sp.id, ars);
    }
  }

  const projectById = new Map(projects.map((p) => [p.id, p]));
  const revisionById = new Map(revisions.map((r) => [r.id, r]));

  const itemsByRequest = new Map<string, ItemRow[]>();
  for (const it of items) {
    const arr = itemsByRequest.get(it.request_id);
    if (arr) arr.push(it); else itemsByRequest.set(it.request_id, [it]);
  }

  function toItemVM(it: ItemRow): ItemVM {
    return {
      id: it.id,
      designation: it.designation_snapshot,
      categoryName: it.category_name_snapshot,
      unitSymbol: it.unit_symbol_snapshot,
      otNote: it.ot_note,
      status: it.status,
      superseded: !!it.superseded_at,
      resolvedPriceArs:
        it.status === 'resolved' && it.resolved_supplier_price_id
          ? priceArsById.get(it.resolved_supplier_price_id) ?? null
          : null,
      askedAt: it.asked_at,
      askedSupplierId: it.asked_supplier_id,
      askedSupplierText: it.asked_supplier_text,
      catalogItemId: it.catalog_item_id,
      budgetItemId: it.budget_item_id,
      recipeIdSnapshot: it.recipe_id_snapshot,
      brandSnapshot: it.brand_snapshot,
      brandLocked: !!it.brand_locked_snapshot,
      messageCount: 0, // sub-tanda 3
    };
  }

  function revisionLabel(revId: string | null): string | null {
    if (!revId) return null;
    const r = revisionById.get(revId);
    if (!r) return null;
    return r.name ? `Rev ${r.revision_number} — ${r.name}` : `Rev ${r.revision_number}`;
  }

  function toCarrilVM(req: RequestRow): CarrilVM {
    const its = itemsByRequest.get(req.id) ?? [];
    const stageItems: StageItem[] = its.map((i) => ({
      status: i.status,
      superseded_at: i.superseded_at,
      cancelled_at: i.cancelled_at,
      asked_at: i.asked_at,
    }));
    const stage = deriveCarrilStage(req, stageItems);
    return {
      requestId: req.id,
      requestType: req.request_type,
      revisionId: req.revision_id,
      revisionLabel: revisionLabel(req.revision_id),
      headerStatus: req.status,
      note: req.note,
      stage,
      cancelledAtStage: req.status === 'cancelled' ? deriveCancelledStageAt(req, stageItems) : null,
      isUrgent: req.is_urgent,
      targetDate: req.target_date,
      comprasOpenedAt: req.compras_opened_at,
      isNew: req.status === 'open' && !req.compras_opened_at,
      createdAt: req.created_at,
      items: its.filter((i) => !i.superseded_at).map(toItemVM),
    };
  }

  // Agrupar pedidos por proyecto.
  const requestsByProject = new Map<string, RequestRow[]>();
  for (const req of requests) {
    const arr = requestsByProject.get(req.project_id);
    if (arr) arr.push(req); else requestsByProject.set(req.project_id, [req]);
  }

  const obrasActivas: ObraVM[] = [];
  for (const [projectId, reqs] of requestsByProject) {
    const project = projectById.get(projectId);
    if (!project) continue;
    if (deriveObraEstado(reqs) !== 'activa') continue; // Historial → sub-tanda 2
    const carriles = reqs.map(toCarrilVM);
    const lastActivityAt = reqs.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), reqs[0].updated_at);
    obrasActivas.push({
      projectId,
      name: project.name,
      client: project.client,
      operatingArea: project.operating_area,
      cotizante: project.cotizante,
      createdAt: project.created_at,
      estado: 'activa',
      hasNovelty: carriles.some((c) => c.isNew),
      hasUrgent: carriles.some((c) => c.isUrgent),
      carriles,
      pedidoCount: reqs.length,
      lastActivityAt,
    });
  }
  // Orden: novedad primero, luego urgencia, luego actividad reciente.
  obrasActivas.sort((a, b) => {
    if (a.hasNovelty !== b.hasNovelty) return a.hasNovelty ? -1 : 1;
    if (a.hasUrgent !== b.hasUrgent) return a.hasUrgent ? -1 : 1;
    return b.lastActivityAt.localeCompare(a.lastActivityAt);
  });

  // Áreas presentes (para el filtro por área).
  const areas = Array.from(new Set(obrasActivas.map((o) => o.operatingArea))).sort();

  return (
    <SolicitudesClient
      obrasActivas={obrasActivas}
      areas={areas}
      suppliers={suppliers}
      units={units}
      usdRateInfo={usdRateInfo}
    />
  );
}

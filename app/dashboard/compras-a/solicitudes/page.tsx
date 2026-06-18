import { redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import { fetchOfficialUsdRate } from '@/lib/usd-rate';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { deriveObraEstado } from '@/lib/priceRequests';
import SolicitudesClient from './SolicitudesClient';
import type { ObraVM } from './types';
import {
  REQUEST_SELECT, ITEM_SELECT, MESSAGE_SELECT, resolvedPriceIdsOf, buildPriceArsMap,
  buildMessagesByItem, toCarrilVM, groupItemsByRequest,
  type RequestRow, type ItemRow, type ProjectRow, type RevisionRow, type PriceRow,
  type MessageRow,
} from './buildVM';

// ── Compras A · Solicitudes (tablero de carriles) — server component ─────────
// Lado-Compras del flujo de solicitudes de precio (el lado-OT ya existe en
// RevisionRequestsTab). Deriva la etapa de cada carril y el estado de cada obra
// (helpers PUROS de lib/priceRequests) y resuelve el precio VIVO de los ítems
// cerrados (sin almacén paralelo). Entrega las obras ACTIVAS con detalle completo
// y las de HISTORIAL como cabeceras (carga perezosa: el detalle se trae al abrir,
// vía la action fetchObraHistorialDetail).

type SupplierRow = { id: string; name: string; contact: string | null; active: boolean };
type UnitRow = { id: string; symbol: string };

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
    { data: messagesRaw },
    usdRateInfo,
  ] = await Promise.all([
    supabase
      .from('price_review_requests')
      .select(REQUEST_SELECT)
      .eq('organization_id', orgId)
      .order('created_at', { ascending: false }),
    fetchAllRows(() =>
      supabase.from('price_request_items').select(ITEM_SELECT).eq('organization_id', orgId),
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
    fetchAllRows(() =>
      supabase.from('price_request_item_messages').select(MESSAGE_SELECT).eq('organization_id', orgId),
    ),
    fetchOfficialUsdRate(),
  ]);

  const requests = (requestsRaw ?? []) as RequestRow[];
  const items = (itemsRaw ?? []) as ItemRow[];
  const projects = (projectsRaw ?? []) as ProjectRow[];
  const revisions = (revisionsRaw ?? []) as RevisionRow[];
  const suppliers = (suppliersRaw ?? []) as SupplierRow[];
  const units = (unitsRaw ?? []) as UnitRow[];
  const messagesByItem = buildMessagesByItem((messagesRaw ?? []) as MessageRow[]);

  // Precio VIVO de los ítems cerrados (sólo de obras Activas — Historial se trae al abrir).
  const projectById = new Map(projects.map((p) => [p.id, p]));
  const revisionById = new Map(revisions.map((r) => [r.id, r]));
  const itemsByRequest = groupItemsByRequest(items);

  const requestsByProject = new Map<string, RequestRow[]>();
  for (const req of requests) {
    const arr = requestsByProject.get(req.project_id);
    if (arr) arr.push(req); else requestsByProject.set(req.project_id, [req]);
  }

  // Set de ítems de obras Activas (para resolver sólo esos precios — carga perezosa
  // del Historial: sus precios se resuelven en la action al abrir).
  const activeItemRows: ItemRow[] = [];
  const activeProjectIds: string[] = [];
  const historialProjectIds: string[] = [];
  for (const [projectId, reqs] of requestsByProject) {
    if (!projectById.has(projectId)) continue;
    if (deriveObraEstado(reqs) === 'activa') {
      activeProjectIds.push(projectId);
      for (const r of reqs) activeItemRows.push(...(itemsByRequest.get(r.id) ?? []));
    } else {
      historialProjectIds.push(projectId);
    }
  }

  const priceArsById = new Map<string, number>();
  const resolvedIds = resolvedPriceIdsOf(activeItemRows);
  if (resolvedIds.length > 0) {
    const { data: spRows } = await supabase
      .from('supplier_prices')
      .select('id, net_price, currency, usd_rate')
      .in('id', resolvedIds)
      .eq('organization_id', orgId);
    for (const [k, v] of buildPriceArsMap((spRows ?? []) as PriceRow[])) priceArsById.set(k, v);
  }

  function lastActivity(reqs: RequestRow[]): string {
    return reqs.reduce((m, r) => (r.updated_at > m ? r.updated_at : m), reqs[0].updated_at);
  }

  const obrasActivas: ObraVM[] = activeProjectIds.map((projectId) => {
    const project = projectById.get(projectId)!;
    const reqs = requestsByProject.get(projectId)!;
    const carriles = reqs.map((r) => toCarrilVM(r, itemsByRequest, revisionById, priceArsById, messagesByItem));
    return {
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
      lastActivityAt: lastActivity(reqs),
    };
  });
  obrasActivas.sort((a, b) => {
    if (a.hasNovelty !== b.hasNovelty) return a.hasNovelty ? -1 : 1;
    if (a.hasUrgent !== b.hasUrgent) return a.hasUrgent ? -1 : 1;
    return b.lastActivityAt.localeCompare(a.lastActivityAt);
  });

  // Historial: SÓLO cabeceras (carga perezosa; el detalle se trae al abrir).
  const obrasHistorial: ObraVM[] = historialProjectIds.map((projectId) => {
    const project = projectById.get(projectId)!;
    const reqs = requestsByProject.get(projectId)!;
    return {
      projectId,
      name: project.name,
      client: project.client,
      operatingArea: project.operating_area,
      cotizante: project.cotizante,
      createdAt: project.created_at,
      estado: 'historial',
      hasNovelty: false,
      hasUrgent: false,
      carriles: [], // perezoso
      pedidoCount: reqs.length,
      lastActivityAt: lastActivity(reqs),
    };
  });
  obrasHistorial.sort((a, b) => b.lastActivityAt.localeCompare(a.lastActivityAt));

  const areas = Array.from(
    new Set([...obrasActivas, ...obrasHistorial].map((o) => o.operatingArea)),
  ).sort();

  return (
    <SolicitudesClient
      obrasActivas={obrasActivas}
      obrasHistorial={obrasHistorial}
      areas={areas}
      suppliers={suppliers}
      units={units}
      usdRateInfo={usdRateInfo}
    />
  );
}

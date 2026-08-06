import { notFound, redirect } from 'next/navigation';
import { createServerSupabaseClient, getCurrentUserOrg } from '@/lib/supabase/server';
import type { RevisionStatus } from '@/types';
import { type ComputeSection, defaultComputeSections } from '@/lib/constants';
import { fetchAllRows } from '@/lib/supabaseHelpers';
import { ATTACHMENTS_EMBED, COMPRAS_B_ATTACHMENTS_EMBED, signConsultaUrls } from '@/lib/consultaAttachments';
import { perfStart } from '@/lib/perf';
import { agedMaturity, DEFAULT_PRICE_AGING, type PriceAgingConfig } from '@/lib/priceAging';
import { getLiveUsdRate } from '@/lib/usdRateLive';
import type { PriceMaturity } from '@/lib/priceMaturity';
import type { PriceSource } from '@/types';
import RevisionWorkspace from './RevisionWorkspace';
import type { ManualItemRow, CatalogData } from './SubcategoryComputeSection';
import type { OtRequestRow, OtRequestItemRow, OtRequestMessageRow } from './PriceRequestPanel';
import type { ComprasBLineLite, ComprasBLineMessageRow } from './ComprasBThreadsPanel';

// ── Tipos locales (shape esperada de Supabase) ────────────────────────────────

type TypologyRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
};

type LevelRow = {
  id: string;
  name: string;
  description: string | null;
  multiplier: number;
  display_order: number;
  budget_typologies: TypologyRow[];
};

// ── Page ──────────────────────────────────────────────────────────────────────

export default async function RevisionComputePage({
  params,
}: {
  params: Promise<{ projectId: string; revisionId: string }>;
}) {
  const { projectId, revisionId } = await params;
  const t = perfStart(`revision:${revisionId.slice(0, 8)}`);
  const { user, orgId } = await getCurrentUserOrg();
  if (!user) redirect('/login');
  if (!orgId) redirect('/setup');
  t.lap('auth+org');

  const supabase = await createServerSupabaseClient();

  // Fold de revision + project + 7 queries de soporte en un único Promise.all
  // (antes eran 3 round-trips secuenciales). Ninguna depende de la otra:
  // todas conocen revisionId, projectId, orgId. El check de pertenencia se
  // hace tras await.
  const [
    { data: revision },
    { data: project },
    { data: levelsRaw },
    { data: revisionSectionsRaw },
    { data: categoriesRaw },
    { data: familiesRaw },
    { data: catalogItemsRaw },
    { data: unitsRaw },
    { data: bestPricesRaw },
    { data: suppliersRaw },
    { data: subFamiliesRaw },
    { data: subcatsRaw },
    { data: recipesRaw },
  ] = await Promise.all([
    supabase
      .from('budget_revisions')
      .select('id, revision_number, name, status, project_id, load_template_id, replaces_revision_id, replacement_reason, usd_rate_at_send')
      .eq('id', revisionId)
      .eq('organization_id', orgId)
      .maybeSingle(),
    supabase
      .from('projects')
      .select('id, name, client')
      .eq('id', projectId)
      .eq('organization_id', orgId)
      .maybeSingle(),
    supabase
      .from('budget_levels')
      .select('id, name, description, multiplier, display_order, budget_typologies(id, name, description, multiplier, display_order)')
      .eq('revision_id', revisionId)
      .order('display_order', { ascending: true }),
    // Secciones de cómputo propias de la revisión (ADR-016).
    // Las tarjetas se renderizan SIEMPRE desde acá, no desde la plantilla viva.
    supabase
      .from('budget_revision_compute_sections')
      .select('id, catalog_category_id, cost_type, display_order, varios_pct, catalog_categories(id, name)')
      .eq('revision_id', revisionId)
      .order('display_order', { ascending: true }),
    supabase
      .from('catalog_categories')
      .select('id, name')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('display_order', { ascending: true }),
    supabase
      .from('catalog_families')
      .select('id, name, kind, category_id')
      .eq('organization_id', orgId)
      .eq('active', true)
      .order('name', { ascending: true }),
    fetchAllRows(() =>
      supabase
        .from('catalog_items')
        .select('id, designation, family_id, unit_id, category_id, kind')
        .eq('organization_id', orgId)
        .order('designation', { ascending: true }),
    ),

    supabase
      .from('catalog_units')
      .select('id, symbol')
      .eq('organization_id', orgId),
    // Precios para autocomplete OT (V1.2.4 — expandido):
    //   · todos los oficiales activos → bestPrices (winner) + officialOptions
    //     (lista por catalog_item para que OT elija marca/proveedor/precio).
    //   · source='manual_ot' activos → fallback cuando aún no hay oficial.
    fetchAllRows(() =>
      supabase
        .from('supplier_prices')
        .select('id, catalog_item_id, supplier_id, brand, unit_price, discount_pct, net_price, currency, usd_rate, price_date, source, is_min_price, pack_size_label, pack_quantity, pack_unit_id')
        .eq('organization_id', orgId)
        .eq('active', true)
        .or('source.eq.oficial,source.eq.manual_ot'),
    ),
    // V1.2.4 — suppliers para mostrar nombre en selector de opciones oficiales.
    supabase
      .from('suppliers')
      .select('id, name')
      .eq('organization_id', orgId),
    // Junction familia↔subcategoría — necesaria para listar familias por categoría
    // sin depender de la presencia de ítems (regresión: familias sin ítems no aparecían).
    supabase
      .from('catalog_subcategory_families')
      .select('subcategory_id, family_id')
      .eq('organization_id', orgId),
    supabase
      .from('catalog_subcategories')
      .select('id, category_id')
      .eq('organization_id', orgId),
    // Fase 2.B: recetas de compuestos. Filtramos a no-borrador para que el
    // combobox del cómputo sólo muestre compuestos con receta publicada,
    // y para que RecipeSelectorInline liste opciones válidas.
    fetchAllRows<{
      id: string;
      composite_item_id: string;
      name: string;
      is_default: boolean;
      state: 'borrador' | 'pendiente' | 'listo';
    }>(() =>
      supabase
        .from('catalog_item_recipes')
        .select('id, composite_item_id, name, is_default, state, created_by_role')
        .eq('organization_id', orgId)
        .in('state', ['pendiente', 'listo']),
    ),
  ]);
  t.lap('parallel-queries(9)');

  if (!revision || revision.project_id !== projectId) notFound();
  if (!project) notFound();

  // Resolver número de revisión origen si esta es de reemplazo (banner).
  // Sigue siendo sequential porque depende de revision.replaces_revision_id;
  // pero solo dispara cuando hay reemplazo, así que es un costo eventual.
  let replacesRevisionNumber: number | null = null;
  if (revision.replaces_revision_id) {
    const { data: parent } = await supabase
      .from('budget_revisions')
      .select('revision_number')
      .eq('id', revision.replaces_revision_id)
      .maybeSingle();
    replacesRevisionNumber = parent?.revision_number ?? null;
  }

  const levels = (levelsRaw as LevelRow[] | null) ?? [];
  levels.forEach((lvl) => {
    lvl.budget_typologies?.sort((a, b) => a.display_order - b.display_order);
  });

  // Items manuales + solicitudes existentes para esta revisión (para detección de duplicados en Panel)
  const typologyIds = levels.flatMap((l) => l.budget_typologies.map((t) => t.id));
  let items: ManualItemRow[] = [];
  // Tanda 1 (Solicitudes) — cabecera del globo: además del gating de duplicados,
  // alimenta la pestaña "Solicitudes" del panel (fecha/hora, estado, nota,
  // target_date, línea de tiempo). Sin filtro de status → incluye resueltas y
  // canceladas (histórico atenuado). Query acotada a una revisión (no fetchAllRows).
  let existingRequests: OtRequestRow[] = [];
  // Ítems del globo: snapshots (identidad congelada al pedir, Master Plan §8) +
  // estado + impacto, para render de los globos. budget_item_id null = el ítem
  // ya no está en la cotización (on delete set null).
  let existingRequestItems: OtRequestItemRow[] = [];
  // Sub-tanda 4 — hilo de consulta por ítem (mig 052): mensajes de los ítems de
  // los pedidos de esta revisión, para que OT lea/responda inline en cada ítem.
  let existingRequestMessages: OtRequestMessageRow[] = [];
  if (typologyIds.length > 0) {
    const [{ data: itemsRaw }, { data: reqRaw }] = await Promise.all([
      supabase
        .from('budget_items')
        .select(
          'id, typology_id, subcategory_key, family_code, free_description, brand, unit_symbol, quantity_base, unit_price, notes, display_order, catalog_item_id, derived_from_catalog_item_id, derived_from_supplier_price_id, supplier_price_id, recipe_id'
        )
        .in('typology_id', typologyIds)
        .order('display_order', { ascending: true }),
      supabase
        .from('price_review_requests')
        .select('id, status, created_at, note, target_date, resolved_at, requested_by')
        .eq('organization_id', orgId)
        .eq('revision_id', revisionId)
        .order('created_at', { ascending: false }),
    ]);
    items = (itemsRaw as ManualItemRow[] | null) ?? [];
    existingRequests = (reqRaw ?? []) as typeof existingRequests;
    if (existingRequests.length > 0) {
      const { data: riRaw } = await supabase
        .from('price_request_items')
        .select('id, request_id, budget_item_id, status, recipe_id_snapshot, designation_snapshot, category_name_snapshot, estimated_impact_ars, current_source, current_price_ars, resolved_at, superseded_at, cancelled_at, draft_price, draft_currency, draft_at, draft_note')
        .in('request_id', existingRequests.map((r) => r.id));
      existingRequestItems = (riRaw ?? []) as typeof existingRequestItems;
      if (existingRequestItems.length > 0) {
        const { data: msgRaw } = await supabase
          .from('price_request_item_messages')
          .select(`id, request_item_id, author_role, body, created_at, ${ATTACHMENTS_EMBED}`)
          .eq('organization_id', orgId)
          .in('request_item_id', existingRequestItems.map((ri) => ri.id))
          .order('created_at', { ascending: true });
        // Adjuntos (mig 055): firmamos las URLs server-side para que OT VEA y abra
        // lo que adjuntó Compras (misma org → RLS is_org_member lo permite).
        type MsgRaw = Omit<OtRequestMessageRow, 'attachments'> & {
          attachments?: { id: string; file_name: string; mime_type: string; storage_path: string }[];
        };
        const rawRows = (msgRaw ?? []) as MsgRaw[];
        const signed = await signConsultaUrls(
          supabase, rawRows.flatMap((r) => (r.attachments ?? []).map((a) => a.storage_path)),
        );
        existingRequestMessages = rawRows.map((r) => ({
          id: r.id, request_item_id: r.request_item_id, author_role: r.author_role,
          body: r.body, created_at: r.created_at,
          attachments: (r.attachments ?? []).map((a) => ({
            id: a.id, name: a.file_name, mimeType: a.mime_type, url: signed.get(a.storage_path) ?? null,
          })),
        }));
      }
    }
  }
  t.lap(`budget_items(${items.length})`);

  // ── Tanda 3 Compras B (mig 062) — pestaña espejo del chat por línea ────────
  // Si la revisión tiene caso de compra (aceptada y abierta en Compras B), se
  // traen sus líneas + hilos para que OT lea/responda sin salir de la revisión.
  let comprasBCaseId: string | null = null;
  let comprasBLines: ComprasBLineLite[] = [];
  let comprasBMessages: ComprasBLineMessageRow[] = [];
  {
    const { data: pcCase } = await supabase
      .from('purchase_cases')
      .select('id')
      .eq('revision_id', revisionId)
      .eq('organization_id', orgId)
      .maybeSingle();
    if (pcCase) {
      comprasBCaseId = pcCase.id;
      const [{ data: pcLines }, { data: pcMsgs }] = await Promise.all([
        fetchAllRows<ComprasBLineLite & { case_id: string }>(() =>
          supabase
            .from('purchase_case_lines')
            .select('id, case_id, designation, category_name, qty_total, unit_symbol, brand, last_read_ot_at')
            .eq('organization_id', orgId)
            .eq('case_id', pcCase.id),
        ),
        fetchAllRows<ComprasBLineMessageRow>(() =>
          supabase
            .from('purchase_line_messages')
            .select(`id, line_id, author_role, body, created_at, ${COMPRAS_B_ATTACHMENTS_EMBED}`)
            .eq('organization_id', orgId)
            .eq('case_id', pcCase.id)
            .order('created_at', { ascending: true }),
        ),
      ]);
      comprasBLines = (pcLines ?? []) as ComprasBLineLite[];
      comprasBMessages = (pcMsgs ?? []) as ComprasBLineMessageRow[];
    }
  }

  // ── Build ComputeSections ────────────────────────────────────────────────────
  // Reglas (ADR-016):
  //  · Cada revisión tiene SUS PROPIAS secciones en budget_revision_compute_sections.
  //  · Si hay filas → render desde ahí (no desde load_template_subcategories).
  //  · Si no hay filas y los items tienen subcategory_key legacy → fallback hardcodeado.
  //  · Si no hay filas y no hay items legacy → estado vacío.
  //  · La plantilla queda como metadata histórica en revision.load_template_id.

  type RawRevSection = {
    id: string;
    catalog_category_id: string;
    cost_type: string;
    display_order: number;
    varios_pct: number | null;
    catalog_categories: { id: string; name: string } | { id: string; name: string }[] | null;
  };
  const revSections = (revisionSectionsRaw ?? []) as unknown as RawRevSection[];

  const LEGACY_KEYS = new Set([
    'canalizacion', 'cables', 'modulos', 'cajas_paso',
    'artefactos', 'tableros', 'pat', 'mano_de_obra',
  ]);
  const hasLegacyItems = items.some(
    (i) => i.subcategory_key && LEGACY_KEYS.has(i.subcategory_key),
  );

  let computeSections: ComputeSection[];
  let sectionsOrigin: 'owned' | 'legacy_fallback' | 'empty';

  if (revSections.length > 0) {
    computeSections = revSections.map((s) => {
      const cat = Array.isArray(s.catalog_categories)
        ? s.catalog_categories[0]
        : s.catalog_categories;
      return {
        key:               s.catalog_category_id,
        label:             cat?.name ?? s.catalog_category_id,
        costType:          s.cost_type as ComputeSection['costType'],
        catalogCategoryId: s.catalog_category_id,
        sectionId:         s.id,
        variosPct:         Number(s.varios_pct ?? 0),
      };
    });
    sectionsOrigin = 'owned';
  } else if (hasLegacyItems) {
    computeSections = defaultComputeSections();
    sectionsOrigin = 'legacy_fallback';
  } else {
    computeSections = [];
    sectionsOrigin = 'empty';
  }

  // ── Build CatalogData ──────────────────────────────────────────────────────
  const unitMap: Record<string, string> = {};
  for (const u of (unitsRaw ?? []) as { id: string; symbol: string }[]) {
    unitMap[u.id] = u.symbol;
  }

  // Config de caducidad por antigüedad (T1/T2/coeficiente) de la org. Fuente
  // autoritativa: org_price_aging_settings (mig 054). Fallback a defaults IEC si
  // no hay fila (o la tabla aún no existe). La madurez del precio se DERIVA
  // read-time con esta config (regla nueva: Actualizado/Proyectado compiten;
  // Desactualizado no).
  const { data: agingRow } = await supabase
    .from('org_price_aging_settings')
    .select('t1_days, t2_days, projection_coefficient')
    .eq('organization_id', orgId)
    .maybeSingle();
  const agingCfg: PriceAgingConfig = agingRow
    ? {
        t1Days: Number(agingRow.t1_days),
        t2Days: Number(agingRow.t2_days),
        projectionCoefficient: Number(agingRow.projection_coefficient),
      }
    : DEFAULT_PRICE_AGING;

  // 058 — tasa oficial VIVA para convertir opciones USD a pesos (y sync a
  // org_usd_rate: si cambió, el trigger DB re-deriva el ARS cacheado de los
  // ítems USD de revisiones editables antes de que esta página los lea).
  const liveUsd = await getLiveUsdRate(supabase, orgId);
  const liveUsdRate = liveUsd.available && liveUsd.rate && liveUsd.rate > 0 ? liveUsd.rate : null;

  // Index de precios para autocomplete: por catalog_item_id, preferimos
  // oficial (is_min_price=true) sobre manual_ot. Si solo hay manual_ot,
  // queda como fallback con source='manual_ot' para que el cliente lo marque
  // como "No validado". La madurez (source) se DERIVA por antigüedad: un oficial
  // viejo se muestra Proyectado o Desactualizado (read-time, no toca el dato).
  const bestPrices: CatalogData['bestPrices'] = {};
  type RawPrice = {
    id: string; catalog_item_id: string;
    supplier_id: string | null; brand: string | null;
    unit_price: number | null; discount_pct: number | null;
    net_price: number | null; currency: string; usd_rate: number | null;
    price_date: string; source: string | null; is_min_price: boolean | null;
    pack_size_label: string | null; pack_quantity: number | null;
    pack_unit_id: string | null;
  };
  for (const p of (bestPricesRaw ?? []) as RawPrice[]) {
    if (!p.catalog_item_id) continue;
    const existing = bestPrices[p.catalog_item_id];
    const isOficialWinner = !!p.is_min_price; // post-mig 020 ⇒ siempre source='oficial'
    // Reemplazamos solo si:
    //   · no había nada, OR
    //   · el nuevo es oficial (is_min_price=true) y el existente no.
    if (!existing || isOficialWinner) {
      bestPrices[p.catalog_item_id] = {
        id: p.id,
        net_price: p.net_price,
        brand: p.brand,
        currency: p.currency,
        usd_rate: p.usd_rate,
        price_date: p.price_date,
        // Madurez derivada read-time: oficial reciente→Actualizado, añejado→
        // Proyectado, viejo→Desactualizado; manual_ot/sugerido 1:1.
        // 058 — USD: 2 estados (Actualizado ≤T1+T2 → Desactualizado), sin coef.
        source: agedMaturity(p.source as PriceSource | null, p.price_date, agingCfg, undefined, p.currency),
      };
    }
  }

  // V1.2.4 — Opciones oficiales por catalog_item_id.
  // Permite que OT elija entre marcas/proveedores/precios oficiales activos
  // del mismo catalog_item sin caer en derivación falsa. Solo oficiales:
  // manual_ot no es opción válida (no garantizada por Compras).
  const suppliersMap: Record<string, string> = {};
  for (const s of (suppliersRaw ?? []) as Array<{ id: string; name: string }>) {
    suppliersMap[s.id] = s.name;
  }
  const officialOptionsByCatalogId: CatalogData['officialOptionsByCatalogId'] = {};
  for (const p of (bestPricesRaw ?? []) as RawPrice[]) {
    if (p.source !== 'oficial') continue;
    if (!p.catalog_item_id) continue;
    const net = Number(p.net_price ?? 0);
    // 058 — conversión con la tasa oficial viva (fallback snapshot de la fila).
    const effRate = p.currency === 'USD' ? (liveUsdRate ?? (p.usd_rate != null ? Number(p.usd_rate) : null)) : null;
    const netArs = p.currency === 'USD' && effRate
      ? net * effRate
      : net;
    const packQty = p.pack_quantity != null ? Number(p.pack_quantity) : null;
    // V2 base — precio por unidad BASE: si hay pack_quantity > 0, dividir;
    // si no, es el mismo neto. Este es el valor que se pinea al budget_item.
    const perBaseArs = packQty && packQty > 0 ? netArs / packQty : netArs;
    // V2.1 — pack_unit_id (FK catalog_units) resuelto a símbolo para display.
    // Fallback a pack_size_label si pack_unit_id no está set (legacy).
    const packUnitSymbol = p.pack_unit_id ? (unitMap[p.pack_unit_id] ?? null) : null;
    const opt = {
      id:             p.id,
      supplier_id:    p.supplier_id,
      supplier_name:  p.supplier_id ? (suppliersMap[p.supplier_id] ?? null) : null,
      brand:          p.brand,
      unit_price:     Number(p.unit_price ?? 0),
      discount_pct:   Number(p.discount_pct ?? 0),
      net_price:      net,
      currency:       p.currency,
      usd_rate:       p.usd_rate != null ? Number(p.usd_rate) : null,
      price_date:     p.price_date,
      net_price_ars:  netArs,        // ABSOLUTO (precio del pack completo)
      pack_size_label: p.pack_size_label,
      pack_unit_id:    p.pack_unit_id,
      pack_unit_symbol: packUnitSymbol,
      pack_quantity:   packQty,
      per_base_ars:   perBaseArs,    // precio por unidad base (para budget_items)
    };
    (officialOptionsByCatalogId[p.catalog_item_id] ??= []).push(opt);
  }
  // V2.2 — orden conservador, "base-unit-aware":
  //   1. Variantes cuya unidad de venta == unidad BASE del ítem primero.
  //   2. Dentro de cada tier, menor precio ABSOLUTO primero.
  // El default operativo es siempre la variante en unidad base más barata.
  // Otros formatos (rollo/bobina/caja) quedan listados pero no se autoeligen.
  // La estrategia de volumen queda para Compras B.
  type CatalogItemSlim = { id: string; unit_id: string | null };
  const itemUnitMap: Record<string, string | null> = {};
  for (const ci of (catalogItemsRaw ?? []) as CatalogItemSlim[]) {
    itemUnitMap[ci.id] = ci.unit_id ?? null;
  }
  function isBaseUnitOption(
    o: {
      pack_quantity: number | null;
      pack_unit_id?: string | null;
      pack_size_label: string | null;
    },
    itemUnitId: string | null,
  ): boolean {
    if ((o.pack_quantity ?? 0) > 1) return false;
    if (o.pack_unit_id) return o.pack_unit_id === itemUnitId;
    if (o.pack_size_label && o.pack_size_label.trim() !== '') return false;
    return true;
  }
  for (const [catalogId, opts] of Object.entries(officialOptionsByCatalogId)) {
    const itemUnitId = itemUnitMap[catalogId] ?? null;
    opts.sort((a, b) => {
      const aBase = isBaseUnitOption(a, itemUnitId);
      const bBase = isBaseUnitOption(b, itemUnitId);
      if (aBase !== bBase) return aBase ? -1 : 1;
      return a.net_price_ars - b.net_price_ars;
    });
  }

  // Construir mapping family_id → categoryIds[] desde la junction
  // (catalog_subcategory_families → catalog_subcategories.category_id) +
  // category_id directo de la propia familia (caso Varios).
  const subcatToCategory = new Map<string, string>();
  for (const sc of (subcatsRaw ?? []) as { id: string; category_id: string }[]) {
    subcatToCategory.set(sc.id, sc.category_id);
  }
  const familyCategoriesMap: Record<string, Set<string>> = {};
  for (const sf of (subFamiliesRaw ?? []) as { subcategory_id: string; family_id: string }[]) {
    const catId = subcatToCategory.get(sf.subcategory_id);
    if (!catId) continue;
    (familyCategoriesMap[sf.family_id] ??= new Set()).add(catId);
  }

  type RawFamily = { id: string; name: string; kind: 'normal' | 'varios' | null; category_id: string | null };
  const families: CatalogData['families'] = ((familiesRaw as RawFamily[] | null) ?? []).map((f) => {
    const set = familyCategoriesMap[f.id] ?? new Set<string>();
    if (f.category_id) set.add(f.category_id); // Varios: relación directa
    return {
      id: f.id,
      name: f.name,
      kind: (f.kind ?? 'normal') as 'normal' | 'varios',
      categoryIds: Array.from(set),
    };
  });

  // V1.2.3 — supplier_price_id → source para resolver correctamente derivadas
  // pinneadas vía cascada (budget_item.catalog_item_id=null pero
  // supplier_price_id apunta a un oficial). Primero sembramos desde
  // bestPricesRaw (ya cargado para autocomplete); luego, para pin ids que
  // no entraron en esa query (ej: oficiales no-min), un fetch chico extra.
  // Madurez derivada (incl. 'desactualizado') del pin, envejecida read-time por
  // su price_date — para que una derivada pinneada a un oficial viejo se muestre
  // Proyectado/Desactualizado igual que en bestPrices.
  const pinnedSourceById: Record<string, PriceMaturity> = {};
  for (const p of (bestPricesRaw ?? []) as Array<{ id: string; source: string | null; price_date: string; currency: string }>) {
    if (p.id) pinnedSourceById[p.id] = agedMaturity(p.source as PriceSource | null, p.price_date, agingCfg, undefined, p.currency);
  }
  const allPinIds = Array.from(new Set(
    items.map((i) => i.supplier_price_id).filter((x): x is string => !!x),
  ));
  const missingPinIds = allPinIds.filter((id) => !(id in pinnedSourceById));
  if (missingPinIds.length > 0) {
    const { data: extraPins } = await supabase
      .from('supplier_prices')
      .select('id, source, price_date, currency')
      .eq('organization_id', orgId)
      .in('id', missingPinIds);
    for (const p of (extraPins ?? []) as Array<{ id: string; source: string | null; price_date: string; currency: string }>) {
      pinnedSourceById[p.id] = agedMaturity(p.source as PriceSource | null, p.price_date, agingCfg, undefined, p.currency);
    }
  }

  // Fase 2.B — recetas publicadas (state IN ('pendiente','listo')) por compuesto.
  // El combobox del cómputo usa este lookup para filtrar compuestos sin
  // recetas publicadas y para mostrar el nombre de la default entre paréntesis
  // cuando hay >1. RecipeSelectorInline también lo consume.
  type RecipeLiteRaw = {
    id: string;
    composite_item_id: string;
    name: string;
    is_default: boolean;
    state: 'pendiente' | 'listo';
    created_by_role?: 'ot' | 'compras' | null;
  };
  const recipesByComposite: CatalogData['recipesByComposite'] = {};
  for (const r of (recipesRaw as RecipeLiteRaw[] | null) ?? []) {
    (recipesByComposite[r.composite_item_id] ??= []).push({
      id: r.id,
      name: r.name,
      is_default: r.is_default,
      state: r.state,
      created_by_role: r.created_by_role ?? 'ot',
    });
  }

  // Fase 2.B — precompute precios de receta en el server para alimentar el
  // tooltip y el badge de precio del cómputo. Solo recetas referenciadas:
  //   · todas las pinneadas en budget_items de esta revisión.
  //   · todas las publicadas de compuestos referenciados (para que el cambio
  //     de receta desde RecipeSelectorInline tenga el precio nuevo a mano).
  const pinnedRecipeIds = new Set<string>();
  const referencedComposites = new Set<string>();
  for (const it of items) {
    if (it.recipe_id) pinnedRecipeIds.add(it.recipe_id);
    if (it.catalog_item_id) referencedComposites.add(it.catalog_item_id);
  }
  // Fase 2.E (B6) — precomputar TODAS las recetas publicadas (no sólo las de
  // compuestos ya referenciados) para que la fila de carga del cómputo precargue
  // precio + marca (nombre de receta) de cualquier compuesto del combobox,
  // incluso uno todavía no agregado, y el cambio de receta sea en vivo.
  for (const r of (recipesRaw as RecipeLiteRaw[] | null) ?? []) {
    pinnedRecipeIds.add(r.id);
  }
  type RecipePriceRow = {
    total: number | string;
    components_resolved: unknown;
    missing_count: number;
    is_ready: boolean;
  };
  const recipePricesById: CatalogData['recipePricesById'] = {};

  // Fase 2.D — vista de snapshot. Cuando la revisión está enviada/aceptada,
  // las composiciones se leen del snapshot congelado (catalog_recipe_snapshots),
  // NO del catálogo vivo. Esto resiste cambios de precio posteriores.
  const SNAPSHOT_VIEW_STATUSES = ['enviada_cliente', 'aceptada_cliente'];
  const isSnapshotView = SNAPSHOT_VIEW_STATUSES.includes(revision.status as string);
  const snapshotMetaByRecipe: Record<string, { snapshotted_at: string }> = {};

  if (isSnapshotView) {
    const { data: snaps } = await supabase
      .from('catalog_recipe_snapshots')
      .select('recipe_id, components_json, total_unit_price, snapshotted_at')
      .eq('organization_id', orgId)
      .eq('revision_id', revisionId);
    for (const s of (snaps ?? []) as Array<{
      recipe_id: string;
      components_json: unknown;
      total_unit_price: number | string;
      snapshotted_at: string;
    }>) {
      const comps = Array.isArray(s.components_json) ? s.components_json : [];
      recipePricesById[s.recipe_id] = {
        total: Number(s.total_unit_price ?? 0),
        components_resolved: comps,
        missing_count: comps.filter((c: unknown) => (c as { missing?: boolean })?.missing).length,
        is_ready: true,
      };
      snapshotMetaByRecipe[s.recipe_id] = { snapshotted_at: s.snapshotted_at };
    }
  }

  // Recetas que aún no tienen snapshot (o vista normal): precio en vivo.
  // Mig 049 — TODO el set en UN round-trip vía compute_recipe_prices (delega en
  // _compute_recipe_impl → paridad exacta con compute_recipe_unit_price). Antes
  // era una RPC por receta (~40 por render con B6), el patrón O(N) que el
  // MASTER_PLAN §11 prohíbe reintroducir.
  const recipeIdsToCompute = Array.from(pinnedRecipeIds).filter((rid) => !recipePricesById[rid]);
  if (recipeIdsToCompute.length > 0) {
    const { data: batchRows } = await supabase.rpc('compute_recipe_prices', {
      p_recipe_ids: recipeIdsToCompute,
    });
    for (const row of (batchRows ?? []) as Array<RecipePriceRow & { recipe_id: string }>) {
      recipePricesById[row.recipe_id] = {
        total: Number(row.total ?? 0),
        components_resolved: Array.isArray(row.components_resolved)
          ? row.components_resolved
          : [],
        missing_count: Number(row.missing_count ?? 0),
        is_ready: !!row.is_ready,
      };
    }
  }

  // Fase 2.B — IDs relevantes para Realtime. El cliente suscribe a 3 tablas
  // y filtra eventos: refresh solo si tocan un id relevante para esta
  // revisión. Sin esto, cualquier cambio en supplier_prices/catalog_item_*
  // dispararía router.refresh() (ruidoso).
  const realtimeRecipeIds = Array.from(pinnedRecipeIds);
  const realtimeItemIdsSet = new Set<string>();
  for (const it of items) {
    if (it.catalog_item_id) realtimeItemIdsSet.add(it.catalog_item_id);
  }
  if (realtimeRecipeIds.length > 0) {
    const { data: compRows } = await supabase
      .from('catalog_item_components')
      .select('component_item_id, recipe_id')
      .in('recipe_id', realtimeRecipeIds);
    for (const c of (compRows ?? []) as { component_item_id: string }[]) {
      realtimeItemIdsSet.add(c.component_item_id);
    }
  }
  const realtimeCatalogItemIds = Array.from(realtimeItemIdsSet);

  const catalogData: CatalogData = {
    categories: (categoriesRaw as CatalogData['categories'] | null) ?? [],
    families,
    items:      (catalogItemsRaw as CatalogData['items'] | null) ?? [],
    unitMap,
    bestPrices,
    supplierPriceSourceById: pinnedSourceById,
    officialOptionsByCatalogId,
    recipesByComposite,
    recipePricesById,
    // Fase 2.D — meta de snapshot por receta (badge "Snapshot" + fecha) cuando
    // la revisión está enviada/aceptada y se lee del congelado.
    snapshotMetaByRecipe,
    isSnapshotView,
    // 058 — tasa oficial viva para conversiones USD de display en el cómputo.
    liveUsdRate,
  };

  t.end(`levels=${levels.length} typs=${typologyIds.length} items=${items.length}`);

  return (
    <RevisionWorkspace
      projectId={projectId}
      revisionId={revisionId}
      project={project}
      revision={{
        ...revision,
        status: revision.status as RevisionStatus,
        replaces_revision_id: revision.replaces_revision_id ?? null,
        replacement_reason: revision.replacement_reason ?? null,
        replaces_revision_number: replacesRevisionNumber,
      }}
      levels={levels}
      items={items}
      catalogData={catalogData}
      computeSections={computeSections}
      sectionsOrigin={sectionsOrigin}
      existingRequests={existingRequests}
      existingRequestItems={existingRequestItems}
      existingRequestMessages={existingRequestMessages}
      realtimeCatalogItemIds={realtimeCatalogItemIds}
      realtimeRecipeIds={realtimeRecipeIds}
      comprasBCaseId={comprasBCaseId}
      comprasBLines={comprasBLines}
      comprasBMessages={comprasBMessages}
    />
  );
}

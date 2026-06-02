'use server';

import { revalidatePath } from 'next/cache';
import { createServerSupabaseClient } from '@/lib/supabase/server';
import { getActionCtx } from '@/lib/auth/getActionCtx';
import type { ActionResult } from '@/lib/types/actions';

type Result = ActionResult<{ revisionId: string }>;

// ── Helpers ─────────────────────────────────────────────────────────────────

async function nextRevisionNumber(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  projectId: string,
): Promise<number> {
  const { data } = await supabase
    .from('budget_revisions')
    .select('revision_number')
    .eq('project_id', projectId)
    .order('revision_number', { ascending: false })
    .limit(1)
    .maybeSingle();
  return data ? data.revision_number + 1 : 0;
}

async function authorizeProject(
  supabase: Awaited<ReturnType<typeof createServerSupabaseClient>>,
  projectId: string,
  orgId: string,
): Promise<boolean> {
  const { data } = await supabase
    .from('projects')
    .select('id')
    .eq('id', projectId)
    .eq('organization_id', orgId)
    .maybeSingle();
  return !!data;
}

// ── createRevisionEmpty ────────────────────────────────────────────────────
// Crea una revisión sin plantilla y sin items. El workspace mostrará estado
// vacío hasta que el usuario agregue niveles/tipologías o duplique otra.

export async function createRevisionEmpty(
  projectId: string,
  formData: FormData,
): Promise<Result> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  if (!(await authorizeProject(supabase, projectId, orgId)))
    return { error: 'Proyecto no encontrado' };

  const name = (formData.get('name') as string)?.trim() || null;
  const nextNumber = await nextRevisionNumber(supabase, projectId);

  const { data: inserted, error } = await supabase
    .from('budget_revisions')
    .insert({
      organization_id: orgId,
      project_id: projectId,
      revision_number: nextNumber,
      name,
      load_template_id: null,
      created_by: user.id,
    })
    .select('id')
    .single();

  if (error) return { error: error.message };

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}`);
  return { success: true, revisionId: inserted.id };
}

// ── createRevisionFromTemplate ─────────────────────────────────────────────
// Crea una revisión vinculada a una plantilla. Las tarjetas del cómputo
// vendrán de load_template_subcategories cuando el usuario abra una tipología.

export async function createRevisionFromTemplate(
  projectId: string,
  formData: FormData,
): Promise<Result> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  if (!(await authorizeProject(supabase, projectId, orgId)))
    return { error: 'Proyecto no encontrado' };

  const templateId = (formData.get('template_id') as string)?.trim();
  if (!templateId) return { error: 'Plantilla requerida' };

  const { data: tpl } = await supabase
    .from('load_templates')
    .select('id')
    .eq('id', templateId)
    .eq('organization_id', orgId)
    .eq('active', true)
    .maybeSingle();
  if (!tpl) return { error: 'Plantilla no encontrada o inactiva' };

  const name = (formData.get('name') as string)?.trim() || null;
  const nextNumber = await nextRevisionNumber(supabase, projectId);

  const { data: inserted, error } = await supabase
    .from('budget_revisions')
    .insert({
      organization_id: orgId,
      project_id: projectId,
      revision_number: nextNumber,
      name,
      load_template_id: templateId,
      created_by: user.id,
    })
    .select('id')
    .single();

  if (error) return { error: error.message };

  // Copiar secciones del preset a la revisión (snapshot del molde inicial).
  // Desde acá la revisión es dueña de sus secciones — editar el preset NO
  // modificará esta revisión.
  const { data: tplSecs } = await supabase
    .from('load_template_subcategories')
    .select('id, category_id, cost_type, display_order')
    .eq('template_id', templateId)
    .not('category_id', 'is', null)
    .order('display_order');

  if (tplSecs && tplSecs.length > 0) {
    const sectionRows = tplSecs.map((s) => ({
      organization_id: orgId,
      revision_id: inserted.id,
      catalog_category_id: s.category_id as string,
      cost_type: s.cost_type,
      display_order: s.display_order,
      source_template_id: templateId,
      source_template_subcategory_id: s.id,
      // Default Varios: 15% material, 0% otros (regla vigente OT)
      varios_pct: s.cost_type === 'material' ? 0.15 : 0,
    }));
    const { error: secErr } = await supabase
      .from('budget_revision_compute_sections')
      .insert(sectionRows);
    if (secErr) return { error: secErr.message };
  }

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}`);
  return { success: true, revisionId: inserted.id };
}

// ── createRevisionDuplicate ────────────────────────────────────────────────
// Duplica una revisión existente: copia load_template_id, niveles, tipologías
// y todos los budget_items. No copia snapshots ni emisiones.

export async function createRevisionDuplicate(
  projectId: string,
  formData: FormData,
): Promise<Result> {
  const ctx = await getActionCtx();
  if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  if (!(await authorizeProject(supabase, projectId, orgId)))
    return { error: 'Proyecto no encontrado' };

  const sourceRevisionId = (formData.get('source_revision_id') as string)?.trim();
  if (!sourceRevisionId) return { error: 'Revisión fuente requerida' };

  // Verificar que la revisión fuente pertenece a este proyecto y org
  const { data: source } = await supabase
    .from('budget_revisions')
    .select('id, project_id, load_template_id')
    .eq('id', sourceRevisionId)
    .eq('organization_id', orgId)
    .eq('project_id', projectId)
    .maybeSingle();
  if (!source) return { error: 'Revisión fuente no encontrada' };

  const name = (formData.get('name') as string)?.trim() || null;
  const nextNumber = await nextRevisionNumber(supabase, projectId);

  // 1. Crear la nueva revisión con el template_id heredado
  const { data: newRev, error: revErr } = await supabase
    .from('budget_revisions')
    .insert({
      organization_id: orgId,
      project_id: projectId,
      revision_number: nextNumber,
      name,
      load_template_id: source.load_template_id,
      created_by: user.id,
    })
    .select('id')
    .single();
  if (revErr || !newRev) return { error: revErr?.message ?? 'Error al crear revisión' };

  // 2. Copiar secciones de cómputo de la revisión fuente (incluyendo varios_pct)
  const { data: srcSections } = await supabase
    .from('budget_revision_compute_sections')
    .select('catalog_category_id, cost_type, display_order, source_template_id, source_template_subcategory_id, varios_pct')
    .eq('revision_id', sourceRevisionId)
    .order('display_order');

  if (srcSections && srcSections.length > 0) {
    const sectionRows = srcSections.map((s) => {
      const srcPct = Number(s.varios_pct ?? 0);
      const variosPct =
        s.cost_type === 'material' && srcPct === 0 ? 0.15 : srcPct;
      return {
        organization_id: orgId,
        revision_id: newRev.id,
        catalog_category_id: s.catalog_category_id,
        cost_type: s.cost_type,
        display_order: s.display_order,
        source_template_id: s.source_template_id,
        source_template_subcategory_id: s.source_template_subcategory_id,
        varios_pct: variosPct,
      };
    });
    const { error: secErr } = await supabase
      .from('budget_revision_compute_sections')
      .insert(sectionRows);
    if (secErr) return { error: secErr.message };
  }

  // 3. Copiar niveles
  const { data: srcLevels } = await supabase
    .from('budget_levels')
    .select('id, name, description, multiplier, display_order')
    .eq('revision_id', sourceRevisionId)
    .order('display_order');

  // A8 — los inserts de niveles son independientes (solo dependen de newRev.id);
  // paralelizamos y construimos el map tras resolver, preservando el corte ante
  // el primer error en orden.
  const levelMap: Record<string, string> = {}; // oldLevelId → newLevelId
  const levelResults = await Promise.all(
    (srcLevels ?? []).map(async (lvl) => {
      const { data: newLvl, error: lvlErr } = await supabase
        .from('budget_levels')
        .insert({
          organization_id: orgId,
          revision_id: newRev.id,
          name: lvl.name,
          description: lvl.description,
          multiplier: lvl.multiplier,
          display_order: lvl.display_order,
        })
        .select('id')
        .single();
      return { oldId: lvl.id as string, newId: newLvl?.id as string | undefined, error: lvlErr };
    }),
  );
  for (const r of levelResults) {
    if (r.error || !r.newId) return { error: r.error?.message ?? 'Error al copiar nivel' };
    levelMap[r.oldId] = r.newId;
  }

  // 4. Copiar tipologías (mapeando level_id)
  const oldLevelIds = Object.keys(levelMap);
  const typMap: Record<string, string> = {};
  if (oldLevelIds.length > 0) {
    const { data: srcTyps } = await supabase
      .from('budget_typologies')
      .select('id, level_id, name, description, multiplier, display_order, template_id')
      .in('level_id', oldLevelIds)
      .order('display_order');

    // A8 — inserts de tipologías independientes (leen levelMap ya completo);
    // paralelizamos y poblamos typMap tras resolver, con el mismo corte ante error.
    const typResults = await Promise.all(
      (srcTyps ?? []).map(async (typ) => {
        const { data: newTyp, error: typErr } = await supabase
          .from('budget_typologies')
          .insert({
            organization_id: orgId,
            level_id: levelMap[typ.level_id],
            name: typ.name,
            description: typ.description,
            multiplier: typ.multiplier,
            display_order: typ.display_order,
            template_id: typ.template_id,
          })
          .select('id')
          .single();
        return { oldId: typ.id as string, newId: newTyp?.id as string | undefined, error: typErr };
      }),
    );
    for (const r of typResults) {
      if (r.error || !r.newId) return { error: r.error?.message ?? 'Error al copiar tipología' };
      typMap[r.oldId] = r.newId;
    }
  }

  // 5. Copiar budget_items (mapeando typology_id)
  const oldTypIds = Object.keys(typMap);
  if (oldTypIds.length > 0) {
    const { data: srcItems } = await supabase
      .from('budget_items')
      .select('typology_id, subcategory_id, subcategory_key, catalog_item_id, supplier_price_id, free_description, family_code, brand, unit_id, unit_symbol, quantity_base, unit_price, notes, display_order')
      .in('typology_id', oldTypIds)
      .order('display_order');

    if (srcItems && srcItems.length > 0) {
      const newItems = srcItems.map((it) => ({
        organization_id: orgId,
        typology_id: typMap[it.typology_id],
        subcategory_id: it.subcategory_id,
        subcategory_key: it.subcategory_key,
        catalog_item_id: it.catalog_item_id,
        supplier_price_id: it.supplier_price_id,
        free_description: it.free_description,
        family_code: it.family_code,
        brand: it.brand,
        unit_id: it.unit_id,
        unit_symbol: it.unit_symbol,
        quantity_base: it.quantity_base,
        unit_price: it.unit_price,
        notes: it.notes,
        display_order: it.display_order,
      }));

      const { error: itErr } = await supabase.from('budget_items').insert(newItems);
      if (itErr) return { error: itErr.message };
    }
  }

  revalidatePath(`/dashboard/oficina-tecnica/${projectId}`);
  return { success: true, revisionId: newRev.id };
}

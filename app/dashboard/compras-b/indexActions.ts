'use server';

// Server Actions de la SERIE DE ÍNDICE (rediseño por tramos, T1).
//
// Alcance deliberadamente chico: la serie es un dato de organización (una fila
// por código y mes) y se administra desde la tarjeta de índice de la solicitud,
// que es donde el usuario la mira. No hay panel de administración global (no
// existe hoy para ningún parámetro; construir uno excede el pedido).
//
// Nada de acá toca el snapshot congelado de Oficina Técnica: las acciones
// escriben en price_index_values (tabla nueva) y en cuatro columnas de
// purchase_cases que no participan de ninguna inmutabilidad.

import { getActionCtx } from '@/lib/auth/getActionCtx';
import { dbError } from '@/lib/dbError';
import { fetchAutoIndexSeries } from '@/lib/priceIndexSource';
import { monthKey, INDEX_CODES } from '@/lib/priceIndex';
import type { PriceIndexValueRow } from './types';

const MONTH_RE = /^\d{4}-\d{2}-01$/;
const CODE_RE = /^[A-Z0-9_]{2,40}$/;

function normalizeCode(code: string): string | null {
  const c = (code ?? '').trim().toUpperCase();
  return CODE_RE.test(c) ? c : null;
}

function normalizeMonth(month: string): string | null {
  const m = monthKey(month ?? '');
  return MONTH_RE.test(m) ? m : null;
}

/** Alta/edición MANUAL de un valor de la serie (override editable).
 *  Acepta cualquier valor > 0, incluido el que anula la indexación (mismo valor
 *  que el mes base ⇒ coeficiente 1,00). */
export async function savePriceIndexValue(input: {
  indexCode: string;
  periodMonth: string;
  value: number;
  note?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const code = normalizeCode(input.indexCode);
  if (!code) return { error: 'Código de índice inválido' };
  const month = normalizeMonth(input.periodMonth);
  if (!month) return { error: 'Mes inválido' };
  const value = Number(input.value);
  if (!Number.isFinite(value) || value <= 0) return { error: 'El valor del índice debe ser mayor que cero' };

  const { data, error } = await supabase
    .from('price_index_values')
    .upsert({
      organization_id: orgId,
      index_code: code,
      period_month: month,
      value,
      source: 'manual',
      note: input.note?.trim() || null,
      loaded_by: user.id,
      loaded_at: new Date().toISOString(),
    }, { onConflict: 'organization_id,index_code,period_month,source' })
    .select('id, index_code, period_month, value, source, source_ref, published_at, note, loaded_at')
    .single();
  if (error) return dbError('No se pudo guardar el valor del índice', error);
  return { success: true as const, row: data as PriceIndexValueRow };
}

/** Baja del override manual de un mes (el valor automático, si existe, queda). */
export async function deletePriceIndexValue(input: {
  indexCode: string;
  periodMonth: string;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const code = normalizeCode(input.indexCode);
  if (!code) return { error: 'Código de índice inválido' };
  const month = normalizeMonth(input.periodMonth);
  if (!month) return { error: 'Mes inválido' };

  const { error } = await supabase
    .from('price_index_values')
    .delete()
    .eq('organization_id', orgId)
    .eq('index_code', code)
    .eq('period_month', month)
    .eq('source', 'manual');
  if (error) return dbError('No se pudo borrar el valor del índice', error);
  return { success: true as const };
}

/** Trae la serie automática oficial y la persiste como filas `source='auto'`.
 *  Si el código no tiene fuente configurada (caso ICC, ver lib/priceIndexSource)
 *  o la API falla, devuelve el motivo y NO toca nada: la app sigue con lo
 *  cargado a mano. */
export async function refreshAutoIndexSeries(indexCode: string) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, user, orgId } = ctx;

  const code = normalizeCode(indexCode);
  if (!code) return { error: 'Código de índice inválido' };

  const result = await fetchAutoIndexSeries(code);
  if (!result.available) return { error: result.reason };

  const rows = result.points.map((p) => ({
    organization_id: orgId,
    index_code: code,
    period_month: p.periodMonth,
    value: p.value,
    source: 'auto' as const,
    source_ref: result.sourceRef,
    loaded_by: user.id,
    loaded_at: new Date().toISOString(),
  }));

  const { error } = await supabase
    .from('price_index_values')
    .upsert(rows, { onConflict: 'organization_id,index_code,period_month,source' });
  if (error) return dbError('No se pudo actualizar la serie automática', error);
  return { success: true as const, count: rows.length };
}

/** D.6 (mig 077) — URL de CONSULTA del índice, por organización. La usa el
 *  botón de la tarjeta de índice; editable desde la propia interfaz para que
 *  un cambio de fuente no requiera tocar código. NULL/vacío = volver al
 *  default en código (lib/priceIndex.DEFAULT_INDEX_CONSULT_URL). */
export async function saveIndexConsultUrl(url: string | null) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const trimmed = (url ?? '').trim();
  if (trimmed && !/^https?:\/\/.+/i.test(trimmed)) {
    return { error: 'El enlace debe empezar con http:// o https://' };
  }
  const { error } = await supabase
    .from('org_index_settings')
    .upsert({
      organization_id: orgId,
      consult_url: trimmed || null,
      updated_at: new Date().toISOString(),
    }, { onConflict: 'organization_id' });
  if (error) return dbError('No se pudo guardar el enlace de consulta', error);
  return { success: true as const, url: trimmed || null };
}

/** Ajustes de indexación de la SOLICITUD: qué código gobierna, con qué origen
 *  se lee la serie y —sólo si se edita explícitamente— cuál es el mes base.
 *  Cambiar cualquiera de los tres recalcula EN VIVO los tramos en cotización
 *  (su coeficiente no se persiste); los tramos SELLADOS no se tocan. Al cambiar
 *  el código devuelve cuántos tramos quedaron sellados bajo otro código (B.5:
 *  la UI confirma ANTES con su propio conteo; este es el dato server-side). */
export async function setCaseIndexSettings(caseId: string, patch: {
  indexCode?: string;
  indexMode?: 'auto' | 'manual';
  baseIndexMonth?: string | null;
  /** Mig 076 — mes APLICADO elegido en la tarjeta (null = mes corriente). */
  appliedIndexMonth?: string | null;
}) {
  const ctx = await getActionCtx(); if ('error' in ctx) return ctx;
  const { supabase, orgId } = ctx;

  const update: Record<string, string | null> = {};

  if (patch.indexCode !== undefined) {
    const code = normalizeCode(patch.indexCode);
    if (!code) return { error: 'Código de índice inválido' };
    if (!INDEX_CODES.some((m) => m.code === code)) return { error: 'Código de índice desconocido' };
    update.index_code = code;
  }
  if (patch.indexMode !== undefined) {
    if (patch.indexMode !== 'auto' && patch.indexMode !== 'manual') return { error: 'Modo inválido' };
    update.index_mode = patch.indexMode;
  }
  if (patch.baseIndexMonth !== undefined) {
    if (patch.baseIndexMonth === null) {
      update.base_index_month = null;
      update.base_index_month_source = null;
    } else {
      const month = normalizeMonth(patch.baseIndexMonth);
      if (!month) return { error: 'Mes base inválido' };
      update.base_index_month = month;
      // Editado a mano: deja de derivarse del envío de la cotización.
      update.base_index_month_source = 'manual';
    }
  }
  if (patch.appliedIndexMonth !== undefined) {
    if (patch.appliedIndexMonth === null) {
      update.applied_index_month = null;
    } else {
      const month = normalizeMonth(patch.appliedIndexMonth);
      if (!month) return { error: 'Mes aplicado inválido' };
      update.applied_index_month = month;
    }
  }
  if (Object.keys(update).length === 0) return { success: true as const, sealedCount: 0 };

  const { error } = await supabase
    .from('purchase_cases')
    .update(update)
    .eq('id', caseId)
    .eq('organization_id', orgId);
  if (error) return dbError('No se pudieron guardar los ajustes de indexación', error);

  // B.5 — tramos SELLADOS bajo un código distinto del que quedó activo. Los
  // vivos no cuentan: se recalculan solos y es lo esperado.
  let sealedCount = 0;
  if (update.index_code) {
    const { count } = await supabase
      .from('purchase_case_line_segments')
      .select('id', { count: 'exact', head: true })
      .eq('case_id', caseId).eq('organization_id', orgId)
      .not('index_coefficient', 'is', null)
      .neq('index_code', update.index_code);
    sealedCount = count ?? 0;
  }
  return { success: true as const, sealedCount };
}

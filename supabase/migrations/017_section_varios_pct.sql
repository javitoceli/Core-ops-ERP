-- ==========================================================================
-- 017_section_varios_pct.sql
-- IEC ERP — "Varios" automático por categoría de cómputo (sección).
--
-- Cambio: cada `budget_revision_compute_sections` lleva un porcentaje
-- "Varios" que se aplica al subtotal de la categoría dentro de cada
-- tipología. Esto materializa la regla de Oficina Técnica:
--   · Materiales → Varios default 15% (editable).
--   · Mano de Obra → Varios default 0% (no aplica habitualmente).
--
-- El cálculo Varios = subtotal_categoría × pct se hace en cliente; este
-- campo guarda solo el % por sección. El cómputo de cada tipología
-- replica el % a su propio subtotal (× multiplicadores tip/nivel).
-- ==========================================================================

alter table budget_revision_compute_sections
  add column if not exists varios_pct numeric(6,4) not null default 0;

-- Backfill: las secciones de cost_type='material' arrancan en 0.15.
-- 'labor' / 'service' / 'equipment' / 'subcontract' quedan en 0.
update budget_revision_compute_sections
   set varios_pct = 0.15
 where cost_type = 'material'
   and varios_pct = 0;

-- ==========================================================================
-- FIN 017_section_varios_pct.sql
-- ==========================================================================

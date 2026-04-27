-- ==========================================================================
-- 004_add_typology_description.sql
-- IEC Obras & Servicios — Agrega descripción opcional a tipologías.
--
-- budget_levels ya tenía description desde la migración 001.
-- budget_typologies lo incorpora aquí para simetría y uso en Gerencia.
-- ==========================================================================

alter table budget_typologies add column if not exists description text;

-- ==========================================================================
-- FIN 004_add_typology_description.sql
-- ==========================================================================

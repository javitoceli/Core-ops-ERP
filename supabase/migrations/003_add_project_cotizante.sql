-- ==========================================================================
-- 003_add_project_cotizante.sql
-- IEC Obras & Servicios — Agrega campo operativo cotizante a projects.
--
-- created_by (uuid) se mantiene como auditoría técnica del sistema.
-- cotizante (text) es el nombre visible/editable del autor de la cotización.
-- ==========================================================================

alter table projects add column if not exists cotizante text;

-- ==========================================================================
-- FIN 003_add_project_cotizante.sql
-- ==========================================================================

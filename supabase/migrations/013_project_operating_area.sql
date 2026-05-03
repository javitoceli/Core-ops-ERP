-- ==========================================================================
-- 013_project_operating_area.sql
-- IEC Obras & Servicios — Clasificación operativa explícita por proyecto.
--
-- Reemplaza la heurística por nombre que usa Gerencia para distinguir
-- Oficina Técnica Privada vs Pública. La clasificación pasa a ser un campo
-- real en `projects`, elegible por el usuario al crear el proyecto.
--
-- Valores iniciales del enum:
--   - oficina_tecnica_privada (default)
--   - oficina_tecnica_publica
--
-- Default 'oficina_tecnica_privada' para todos los registros existentes.
-- En el futuro se pueden agregar más áreas (compras_b, obras, archivo)
-- vía nuevas migraciones; el front ya las contempla en filtros derivados.
-- ==========================================================================

create type operating_area as enum (
  'oficina_tecnica_privada',
  'oficina_tecnica_publica'
);

alter table projects
  add column if not exists operating_area operating_area
  not null default 'oficina_tecnica_privada';

-- Índice ligero para filtrar por área desde Gerencia (lecturas dominantes)
create index if not exists projects_operating_area_idx
  on projects (organization_id, operating_area);

-- ==========================================================================
-- FIN 013_project_operating_area.sql
-- ==========================================================================

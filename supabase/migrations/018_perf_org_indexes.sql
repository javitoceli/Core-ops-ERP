-- ==========================================================================
-- 018_perf_org_indexes.sql
-- IEC Obras & Servicios — Auditoría de performance (V1).
--
-- Solo agrega índices. No cambia datos ni schema.
--
-- Motivación:
--   Las páginas server hacen `select(...).eq('organization_id', orgId)` sobre
--   varias tablas que tienen índices por FK (typology_id, case_id, etc.) pero
--   NO por organization_id. Con RLS activa la mayoría de queries terminan
--   filtrando por organization_id; sin índice el planner cae a seq scan.
--
--   Con datos chicos no se nota; con la app creciendo y datos reales esto
--   degrada la latencia de cada navegación a Compras B / Gerencia / OT.
--
-- Tablas alcanzadas:
--   · budget_items                      (filtrada en gerencia, compras-b)
--   · budget_levels                     (filtrada en compras-b, gerencia)
--   · budget_typologies                 (idem)
--   · budget_revision_compute_sections  (filtrada por revision_id pero el RLS chequea org)
--   · purchase_quote_options            (filtrada en compras-b, gerencia)
--   · purchase_item_selections          (idem)
--   · purchase_approved_items           (idem)
--   · purchase_consultations            (idem)
--
-- Idempotente: usa CREATE INDEX IF NOT EXISTS.
-- Sin riesgo: índices son additive y no se borran.
-- ==========================================================================

-- budget_*: tablas centrales del cómputo, escaneadas por gerencia/compras-b.
create index if not exists idx_bitems_org              on budget_items(organization_id);
create index if not exists idx_levels_org              on budget_levels(organization_id);
create index if not exists idx_typols_org              on budget_typologies(organization_id);
create index if not exists idx_brcs_org                on budget_revision_compute_sections(organization_id);

-- purchase_*: tablas escaneadas en cada carga de Compras B y Gerencia.
create index if not exists idx_pqo_org                 on purchase_quote_options(organization_id);
create index if not exists idx_pis_org                 on purchase_item_selections(organization_id);
create index if not exists idx_pai_org                 on purchase_approved_items(organization_id);
create index if not exists idx_pcons_org               on purchase_consultations(organization_id);

-- ==========================================================================
-- FIN 018_perf_org_indexes.sql
-- ==========================================================================

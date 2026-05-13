-- ==========================================================================
-- 022_drop_catalog_item_acceptance.sql
-- Core Ops ERP — Reversa quirúrgica de la migración 021.
--
-- Decisión de producto (post-prueba):
--   El flujo "Aceptar ítem" dejó de tener sentido operativo. La normalización
--   ocurre cuando Compras A carga un precio oficial vía `addSupplierPrice` —
--   ese acto convierte al ítem en "trabajado" sin necesidad de un flag aparte.
--
-- Cambios:
--   1. Drop index idx_cat_items_unaccepted (era used solo para "no aceptados").
--   2. Drop columns catalog_items.accepted_at / accepted_by.
--   La acción `acceptCatalogItem` y su UI ya no existen en el cliente.
--
-- Riesgo de pérdida de datos: existía la posibilidad de aceptaciones cargadas.
--   No es un dato económico ni de negocio: era trazabilidad operativa interna.
--   Se descarta voluntariamente para mantener el modelo limpio.
--
-- Reversibilidad: re-aplicar 021 si hiciera falta volver atrás.
-- ==========================================================================

drop index if exists idx_cat_items_unaccepted;

alter table catalog_items
  drop column if exists accepted_by;

alter table catalog_items
  drop column if exists accepted_at;

-- ==========================================================================
-- FIN 022_drop_catalog_item_acceptance.sql
-- ==========================================================================

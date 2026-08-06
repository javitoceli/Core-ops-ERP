-- ==========================================================================
-- 066_drop_purchase_execution.sql
-- Core Ops ERP — Compras B · Reestructura B5 (D4): limpieza de la capa de
-- "ejecución por bloques" de la mig 016, MUERTA desde la Tanda 1 del cierre
-- (su UI —ExecutionStage— se retiró entonces y ningún código la referencia;
-- el rol de ejecución lo cumplen los PEDIDOS de la mig 061 + aprobaciones 065).
--
-- ÚNICA migración DESTRUCTIVA del paquete de la reestructura — se ejecuta al
-- final, con todo lo demás validado (decisión D4 del usuario). Verificado
-- antes de aplicar: ambas tablas con 0 filas en local y remoto; sin
-- referencias en el código (grep purchase_execution → vacío).
--
-- Reverso: re-crear con la sección correspondiente de 016_compras_b_execution.sql.
-- ==========================================================================

drop table if exists purchase_execution_batch_items;
drop table if exists purchase_execution_batches;

drop type if exists purchase_execution_batch_item_status;
drop type if exists purchase_execution_batch_status;
drop type if exists purchase_execution_diff_level;

-- ==========================================================================
-- FIN 066_drop_purchase_execution.sql
-- ==========================================================================

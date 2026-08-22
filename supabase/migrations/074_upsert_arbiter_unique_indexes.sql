-- ==========================================================================
-- 074_upsert_arbiter_unique_indexes.sql
-- Core Ops ERP — Compras B · FIX BLOQUEANTE: los únicos por tramo de la mig
-- 069 eran índices PARCIALES y PostgREST no puede usarlos como árbitro de
-- ON CONFLICT.
-- ==========================================================================
-- PROBLEMA QUE RESUELVE
--   La mig 069 creó los únicos por tramo como índices parciales
--   (`... where segment_id is not null`). Postgres sólo infiere un índice
--   parcial como árbitro de ON CONFLICT si la sentencia repite el predicado
--   (`on conflict (cols) where segment_id is not null`), y PostgREST —la capa
--   que ejecuta los `.upsert()` de las server actions— NUNCA emite ese
--   predicado. Resultado: todo upsert de cotización o selección fallaba con
--   42P10 ("there is no unique or exclusion constraint matching the ON
--   CONFLICT specification"), el optimistic UI hacía rollback y la carga de
--   precios / selección de proveedor parecía "revertirse sola".
--
-- FIX
--   Reemplazar los tres índices parciales por índices únicos COMPLETOS con el
--   mismo nombre y las mismas columnas. La semántica de unicidad no cambia:
--   con NULLS DISTINCT (default), las filas con segment_id NULL (legacy V1.3)
--   siguen sin restringirse entre sí, igual que bajo el índice parcial. Lo
--   único que cambia es que el índice ahora es inferible por ON CONFLICT.
--
-- EL GUARDIÁN NO SE TOCA: sólo DDL de índices; ninguna fila se lee ni escribe.
-- Sin migración de datos: la unicidad ya se cumplía bajo los parciales.
--
-- Reverso:
--   drop index pqo_case_segment_slot_uq; drop index pis_case_segment_uq;
--   drop index pal_approval_segment_uq;
--   (recrearlos con `where segment_id is not null` — vuelve el bug 42P10.)
-- ==========================================================================

drop index if exists pqo_case_segment_slot_uq;
create unique index pqo_case_segment_slot_uq
  on purchase_quote_options(case_id, segment_id, slot);

drop index if exists pis_case_segment_uq;
create unique index pis_case_segment_uq
  on purchase_item_selections(case_id, segment_id);

-- No es blanco de ningún upsert hoy, pero se convierte igual: elimina la
-- clase de footgun completa (un upsert futuro sobre approval_lines fallaría
-- con el mismo 42P10 silencioso).
drop index if exists pal_approval_segment_uq;
create unique index pal_approval_segment_uq
  on purchase_approval_lines(approval_id, segment_id);

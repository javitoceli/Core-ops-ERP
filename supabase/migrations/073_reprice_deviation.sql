-- ==========================================================================
-- 073_reprice_deviation.sql
-- Core Ops ERP — Compras B · T7: reprecio como REGISTRO DE DESVÍO al pagar.
-- ==========================================================================
-- MODELO (T7)
--   El reprecio deja de ser herramienta de compra parcial (eso lo absorbió el
--   tramo, T6) y pasa a registrar el DESVÍO entre el precio APROBADO y el
--   EFECTIVAMENTE PAGADO (subió el proveedor, se cambió de proveedor a último
--   momento, lote mínimo, etc.). Sin este registro el resumen informaría plata
--   aprobada en lugar de plata real.
--
--   · `reprice_reason` / `reprice_reason_text`: motivo del desvío. DISPONIBLE
--     pero NUNCA obligatorio — el pago no se bloquea por falta de motivo.
--     Precedente de forma: par reason/reason_text de purchase_item_selections.
--   · `cancel_refunded`: al resolver un ítem como cancelado/devuelto se
--     pregunta UNA sola cosa — ¿hubo devolución del dinero?
--       true  → deja de sumar al costo real (la plata volvió);
--       false → sigue sumando (la plata se gastó, el material quedó);
--       null  → legacy/desconocido: sigue sumando (comportamiento previo).
--
--   El desvío NO afecta el desempeño de compra (que se mide sobre el precio
--   aprobado): se reporta como línea propia, separada, para Gerencia.
--
-- EL GUARDIÁN NO SE TOCA: columnas aditivas nullables en purchase_order_items
-- (registro post-aprobación; el snapshot aprobado y el sello del tramo siguen
-- inmutables — el desvío vive en el ítem del pedido, nunca reescribe el tramo).
--
-- Sin migración de datos: null en las tres columnas preserva el comportamiento
-- vigente del demo (sin motivo registrado; cancelados siguen sumando).
--
-- Reverso: alter table purchase_order_items
--            drop column reprice_reason, drop column reprice_reason_text,
--            drop column cancel_refunded;
--          drop type reprice_reason_code;
-- ==========================================================================

do $$ begin
  create type reprice_reason_code as enum (
    'aumento_proveedor',
    'cambio_proveedor',
    'otro'
  );
exception when duplicate_object then null; end $$;

alter table purchase_order_items
  add column if not exists reprice_reason reprice_reason_code,
  add column if not exists reprice_reason_text text,
  add column if not exists cancel_refunded boolean;

comment on column purchase_order_items.reprice_reason is
  'Motivo del desvío de pago (precio/proveedor real distinto del aprobado). Opcional SIEMPRE: el pago nunca se bloquea por falta de motivo. Lista corta para agrupar; el caso raro va en reprice_reason_text.';
comment on column purchase_order_items.reprice_reason_text is
  'Detalle libre del desvío de pago (ej. lote mínimo: se aprobaron 1000 m y la bobina era de 5000). Opcional.';
comment on column purchase_order_items.cancel_refunded is
  'Al resolver cancelado/devuelto: ¿hubo devolución del dinero? true = deja de sumar al costo real; false = sigue sumando (la plata se gastó); null = legacy/desconocido (sigue sumando).';

-- ==========================================================================
-- 071_quote_inheritance.sql
-- Core Ops ERP — Compras B · T4: herencia de proveedores entre tramos.
-- ==========================================================================
-- MODELO
--   Al abrir un tramo nuevo sobre una línea que ya tuvo tramos, se copian los
--   proveedores Y sus precios del tramo anterior en estado HEREDADO SIN
--   VALIDAR (`inherited_pending = true`). La SELECCIÓN de proveedor NO se
--   hereda: el tramo nuevo nace sin elegido (la decisión de compra es
--   justamente la decisión del tramo).
--
--   Un precio heredado NO cuenta como cotización válida hasta validarse por
--   una de dos vías equivalentes: confirmación explícita (limpia el flag sin
--   tocar el precio ni su fecha) o escritura de un precio nuevo encima (lo
--   convierte en cotización de este tramo). Mientras existan heredados sin
--   validar, el tramo no puede enviarse a aprobación (gate en la app).
--
--   `price_date` viaja INTACTO en la copia: la antigüedad visible ("cotizado
--   hace N meses") se cuenta desde que el precio se cargó en el tramo
--   anterior, no desde que se heredó ni desde la creación del tramo nuevo.
--
-- EL GUARDIÁN NO SE TOCA: sólo una columna aditiva en purchase_quote_options
-- (tabla de trabajo vivo, fuera de toda inmutabilidad).
--
-- Reverso: alter table purchase_quote_options drop column inherited_pending;
-- ==========================================================================

alter table purchase_quote_options
  add column if not exists inherited_pending boolean not null default false;

comment on column purchase_quote_options.inherited_pending is
  'true = precio HEREDADO del tramo anterior, aún sin validar: no cuenta como cotización válida y bloquea el envío del tramo a aprobación. Se limpia al confirmar la línea o al escribir un precio nuevo encima. price_date conserva la fecha de carga original.';

-- El gate del envío consulta los heredados pendientes de un caso.
create index if not exists idx_pqo_inherited_pending
  on purchase_quote_options(case_id)
  where inherited_pending;

-- ==========================================================================
-- 081 — La orden DEVUELTA retiene sus tramos + la orden CORRECCIÓN.
--
-- 1) RETENCIÓN. Hasta ahora, devolver una orden liberaba sus tramos al
--    instante: reaparecían en «2. Carga de precios» y «3. Estrategia»
--    mezclados con lo que se estaba armando en paralelo, sin que el usuario
--    hiciera nada. Ahora la orden devuelta RETIENE sus tramos (siguen
--    contando como EN CURSO en «1. Solicitud», no se pueden asignar ni
--    cotizar en ningún otro lado) y se liberan por UNA de dos vías
--    explícitas: «Retomar esta orden» o «Eliminar el registro».
--    `resumed_at` es el sello de la retomada: null = tramos retenidos;
--    con sello = ya se plasmaron en la mesa de trabajo y el botón de retomar
--    desaparece (no se puede retomar dos veces y pisar el trabajo hecho).
--    La retención no necesita tabla nueva: la registran las filas de
--    `purchase_approval_lines` de la orden devuelta.
--
-- 2) CORRECCIÓN. Con una devolución retomada activa, el envío puede salir
--    como orden NUEVA (sin vínculo) o como CORRECCIÓN de la devuelta:
--    `corrects_approval_id` deja esa relación registrada y Gerencia la ve al
--    revisar la orden entrante.
--
-- Naturaleza: dos columnas nullable + índice + backfill de compatibilidad.
-- Backfill: las órdenes devueltas que ya existen fueron devueltas bajo la
-- regla vieja — sus tramos YA están en la mesa de trabajo. Se las marca como
-- retomadas para que la regla nueva no los retenga retroactivamente.
-- Reversa: drop de ambas columnas.
-- ==========================================================================

alter table purchase_approvals
  add column if not exists resumed_at timestamptz;

alter table purchase_approvals
  add column if not exists corrects_approval_id uuid
    references purchase_approvals(id) on delete set null;

create index if not exists pa_corrects_idx
  on purchase_approvals(corrects_approval_id);

update purchase_approvals
set resumed_at = coalesce(requested_at, created_at)
where status = 'returned' and resumed_at is null;

comment on column purchase_approvals.resumed_at is
  'Sello de RETOMADA de una orden devuelta (mig 081). NULL = la orden retiene sus tramos (no están disponibles en los pasos 2 y 3); con sello = sus tramos ya se plasmaron en la mesa de trabajo y la orden queda como registro (no se retoma dos veces).';

comment on column purchase_approvals.corrects_approval_id is
  'Orden DEVUELTA que esta orden corrige (mig 081). NULL = orden independiente. Se setea al enviar eligiendo «corrección» sobre una devolución retomada; Gerencia lo ve al revisar.';

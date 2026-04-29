-- Migración 011 — Vincula budget_revisions a load_templates
--
-- Cada revisión nueva debe nacer con origen explícito:
--   · vacía          → load_template_id = NULL, sin items legacy
--   · desde plantilla → load_template_id apunta a una load_templates
--   · duplicada      → copia load_template_id de la revisión fuente
--
-- El workspace de OT lee este campo para decidir qué tarjetas renderizar.
-- Antes el código adivinaba "primera plantilla activa de la org" — incorrecto:
-- una org puede tener varias plantillas y cada revisión debe tener la suya.
--
-- Las revisiones legacy (creadas antes de esta migración) tienen
-- load_template_id = NULL. El workspace detecta items con subcategory_key
-- "string" (canalizacion, cables…) y aplica el fallback hardcodeado solo
-- en ese caso, marcando la revisión como legacy.

alter table budget_revisions
  add column if not exists load_template_id uuid
    references load_templates(id) on delete set null;

create index if not exists idx_revs_template
  on budget_revisions(load_template_id)
  where load_template_id is not null;

comment on column budget_revisions.load_template_id is
  'Plantilla de cómputo elegida al crear la revisión. NULL = vacía o legacy.';

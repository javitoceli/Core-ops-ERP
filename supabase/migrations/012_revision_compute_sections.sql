-- Migración 012 — Secciones de cómputo propiedad de la revisión
--
-- Antes (010-011): el workspace de OT renderizaba tarjetas leyendo
-- load_template_subcategories del template asignado a la revisión. Esto
-- creaba un acoplamiento vivo: editar el preset alteraba revisiones ya
-- creadas, lo cual rompe la inmutabilidad esperada de un presupuesto.
--
-- Ahora: cada revisión tiene SUS PROPIAS secciones de cómputo en
-- budget_revision_compute_sections. La plantilla queda como molde inicial
-- (origen), no como fuente viva.
--
-- Reglas (ADR-016):
--   · Crear revisión vacía → 0 secciones.
--   · Crear desde plantilla → copia load_template_subcategories como
--     filas en esta tabla. La revisión guarda load_template_id como
--     metadata histórica.
--   · Duplicar revisión → copia las secciones de la fuente.
--   · Agregar sección manualmente → INSERT en esta tabla.
--   · Editar el preset NO modifica revisiones ya creadas.

-- ── Tabla ─────────────────────────────────────────────────────────────────────

create table budget_revision_compute_sections (
  id uuid primary key default gen_random_uuid(),
  organization_id uuid not null references organizations(id) on delete cascade,
  revision_id uuid not null references budget_revisions(id) on delete cascade,
  catalog_category_id uuid not null references catalog_categories(id) on delete restrict,
  cost_type cost_type not null default 'material',
  display_order integer not null default 0,
  -- Origen histórico (para trazabilidad — no usado para render):
  source_template_id uuid references load_templates(id) on delete set null,
  source_template_subcategory_id uuid references load_template_subcategories(id) on delete set null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (revision_id, catalog_category_id)
);

create index idx_brcs_revision on budget_revision_compute_sections(revision_id);
create index idx_brcs_category on budget_revision_compute_sections(catalog_category_id);

create trigger trg_brcs_updated_at
  before update on budget_revision_compute_sections
  for each row execute function set_updated_at();

-- ── RLS ──────────────────────────────────────────────────────────────────────

alter table budget_revision_compute_sections enable row level security;

create policy brcs_member_all on budget_revision_compute_sections
  for all
  using (is_org_member(organization_id))
  with check (is_org_member(organization_id));

-- ── Bloqueo por revisión cerrada ─────────────────────────────────────────────
-- Extiende enforce_revision_lock() para incluir la nueva tabla.
-- (El cuerpo se reescribe completo agregando la rama elsif.)

create or replace function enforce_revision_lock()
returns trigger
language plpgsql
as $$
declare
  v_rev_id uuid;
  v_bypass text;
begin
  begin
    v_bypass := current_setting('app.bypass_revision_lock', true);
  exception when others then
    v_bypass := null;
  end;
  if v_bypass = 'on' then
    return coalesce(new, old);
  end if;

  if tg_table_name = 'budget_levels' then
    v_rev_id := coalesce(new.revision_id, old.revision_id);

  elsif tg_table_name = 'budget_typologies' then
    select bl.revision_id into v_rev_id
    from budget_levels bl
    where bl.id = coalesce(new.level_id, old.level_id);

  elsif tg_table_name = 'budget_items' then
    select bl.revision_id into v_rev_id
    from budget_typologies bt
    join budget_levels bl on bl.id = bt.level_id
    where bt.id = coalesce(new.typology_id, old.typology_id);

  elsif tg_table_name = 'price_snapshots' then
    v_rev_id := coalesce(new.revision_id, old.revision_id);

  elsif tg_table_name = 'budget_revision_compute_sections' then
    v_rev_id := coalesce(new.revision_id, old.revision_id);

  else
    return coalesce(new, old);
  end if;

  if v_rev_id is null then
    return coalesce(new, old);
  end if;

  if is_revision_locked(v_rev_id) then
    raise exception
      'Revisión % está cerrada: % bloqueado en %',
      v_rev_id, tg_op, tg_table_name
      using errcode = 'check_violation';
  end if;

  return coalesce(new, old);
end;
$$;

create trigger trg_brcs_revision_lock
  before update or delete on budget_revision_compute_sections
  for each row execute function enforce_revision_lock();

-- ── Backfill: revisiones existentes con load_template_id ─────────────────────
-- Idempotente: no inserta si ya hay sección para esa (revision, category).

insert into budget_revision_compute_sections (
  organization_id, revision_id, catalog_category_id, cost_type, display_order,
  source_template_id, source_template_subcategory_id
)
select
  br.organization_id,
  br.id,
  lts.category_id,
  lts.cost_type,
  lts.display_order,
  br.load_template_id,
  lts.id
from budget_revisions br
join load_template_subcategories lts on lts.template_id = br.load_template_id
where br.load_template_id is not null
  and lts.category_id is not null
on conflict (revision_id, catalog_category_id) do nothing;

-- ── 060: marca exigida en la planilla congelada de Compras B ────────────────
-- La línea llega con marca bloqueada desde la cotización cuando algún origen
-- componente proviene de una receta con brand_locked. En UI, cargar una marca
-- de reemplazo sobre una línea exigida es una acción consciente (candado+tono);
-- la autorización de OT llega con la Tanda 3.
-- Aditiva. Reverso: alter table public.purchase_case_lines drop column brand_locked;

alter table public.purchase_case_lines
  add column if not exists brand_locked boolean not null default false;

comment on column public.purchase_case_lines.brand_locked is
  'true si algún origen de la línea exige la marca (brand_locked del componente de receta). El reemplazo queda permitido pero señalizado.';

-- Backfill de líneas ya congeladas (pre-060): exige marca si algún origen
-- componente sale de un compuesto cuya receta bloquea la marca de este ítem.
-- Aproximación por (compuesto, ítem componente, marca) — las líneas nuevas lo
-- calculan exacto en el congelado (caseFreeze).
update public.purchase_case_lines l
set brand_locked = true
where l.brand is not null
  and l.catalog_item_id is not null
  and exists (
    select 1
    from public.purchase_case_line_origins o
    join public.catalog_item_recipes r
      on r.composite_item_id = o.composite_catalog_item_id
    join public.catalog_item_components c
      on c.recipe_id = r.id
     and c.component_item_id = l.catalog_item_id
    where o.line_id = l.id
      and o.origin_kind = 'component'
      and c.brand_locked
      and c.brand_text is not null
      and lower(trim(c.brand_text)) = lower(trim(l.brand))
  );

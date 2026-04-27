-- ==========================================================================
-- 002_bootstrap_setup.sql
-- IEC Obras & Servicios — Bootstrap inicial de organización.
--
-- Permite que un usuario autenticado cree su primera organización + perfil
-- + membresía como 'admin' en una sola transacción, esquivando RLS.
--
-- Idempotente: si el usuario ya pertenece a una organización, devuelve esa
-- organización en lugar de crear una nueva.
--
-- Las tablas organizations y organization_members no tienen políticas de
-- INSERT en 001_initial_schema.sql (por diseño: la creación de una org va
-- por flujo controlado). Esta función es la vía oficial para el setup.
--
-- Seguridad:
--   · SECURITY DEFINER + search_path fijo.
--   · auth.uid() resuelve a la sesión del JWT del cliente que llama vía RPC.
--   · EXECUTE solo para rol 'authenticated' (anon no puede invocar).
-- ==========================================================================

create or replace function bootstrap_user_setup(p_org_name text)
returns uuid
language plpgsql
security definer
set search_path = public
as $$
declare
  v_user_id uuid;
  v_user_email text;
  v_existing_org_id uuid;
  v_org_id uuid;
  v_clean_name text;
begin
  v_user_id := auth.uid();
  if v_user_id is null then
    raise exception 'Authentication required'
      using errcode = '42501';
  end if;

  v_clean_name := btrim(coalesce(p_org_name, ''));
  if v_clean_name = '' then
    raise exception 'Organization name is required'
      using errcode = '22023';
  end if;

  -- Idempotencia: si ya pertenece a una organización, devolverla.
  select organization_id into v_existing_org_id
  from organization_members
  where user_id = v_user_id
  limit 1;

  if v_existing_org_id is not null then
    return v_existing_org_id;
  end if;

  select email into v_user_email
  from auth.users
  where id = v_user_id;

  -- 1. Organización
  insert into organizations (name)
  values (v_clean_name)
  returning id into v_org_id;

  -- 2. Perfil (upsert por si ya existía sin membresía)
  insert into profiles (id, email)
  values (v_user_id, v_user_email)
  on conflict (id) do update
    set email = coalesce(excluded.email, profiles.email);

  -- 3. Membresía como admin
  insert into organization_members (organization_id, user_id, role)
  values (v_org_id, v_user_id, 'admin');

  return v_org_id;
end;
$$;

revoke execute on function bootstrap_user_setup(text) from public;
grant execute on function bootstrap_user_setup(text) to authenticated;

-- ==========================================================================
-- FIN 002_bootstrap_setup.sql
-- ==========================================================================

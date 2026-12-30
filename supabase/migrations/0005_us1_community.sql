-- 0005 — US1: alta de comunidad ampliada, importación atómica e invitaciones
-- Reglas: aislamiento por community_id (RLS), sumas de coeficientes = 100 %
-- y tokens de invitación guardados solo como hash SHA-256.

-- 1) Alta de comunidad por el usuario autenticado (ahora con configuración).
drop function if exists public.create_community_for_current_user(text, text);

create or replace function public.create_community_for_current_user(
  p_name text,
  p_contact_name text default null,
  p_province text default null,
  p_currency text default 'USD',
  p_due_day smallint default 5,
  p_late_fee_bps integer default 0,
  p_reserve_rate_bps integer default 100
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_currency text := upper(coalesce(nullif(trim(p_currency), ''), 'USD'));
  v_org_id uuid;
  v_community_id uuid;
  v_person_id uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_name is null or length(trim(p_name)) < 3 or length(trim(p_name)) > 120 then
    raise exception 'VALIDATION_ERROR: el nombre de la PH debe tener entre 3 y 120 caracteres'
      using errcode = '22023';
  end if;
  if v_currency not in ('USD', 'PAB') then
    raise exception 'VALIDATION_ERROR: moneda inválida (USD o PAB)' using errcode = '22023';
  end if;
  if p_due_day is null or p_due_day < 1 or p_due_day > 28 then
    raise exception 'VALIDATION_ERROR: el día de vencimiento debe estar entre 1 y 28'
      using errcode = '22023';
  end if;
  if p_late_fee_bps is null or p_late_fee_bps < 0 or p_late_fee_bps > 2000 then
    raise exception 'VALIDATION_ERROR: la mora no puede superar el 20 %% (Ley 284 de 2022)'
      using errcode = '22023';
  end if;
  if p_reserve_rate_bps is null or p_reserve_rate_bps < 100 or p_reserve_rate_bps > 5000 then
    raise exception 'VALIDATION_ERROR: el Fondo para Imprevistos debe ser al menos 1 %%'
      using errcode = '22023';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.organizations (name)
  values (trim(p_name) || ' · Administración')
  returning id into v_org_id;

  insert into public.communities (
    org_id, name, province, currency, due_day, late_fee_bps, reserve_rate_bps, status
  )
  values (
    v_org_id,
    trim(p_name),
    nullif(trim(coalesce(p_province, '')), ''),
    v_currency,
    p_due_day,
    p_late_fee_bps,
    p_reserve_rate_bps,
    'trial'
  )
  returning id into v_community_id;

  select id into v_person_id from public.people where auth_user_id = v_uid;
  if v_person_id is null then
    insert into public.people (auth_user_id, full_name, email)
    values (v_uid, coalesce(nullif(trim(p_contact_name), ''), v_email, 'Administrador'), v_email)
    returning id into v_person_id;
  end if;

  insert into public.memberships (community_id, person_id, role, status)
  values (v_community_id, v_person_id, 'org_admin', 'active');

  return v_community_id;
end;
$$;

revoke execute on function public.create_community_for_current_user(
  text, text, text, text, smallint, integer, integer
) from public, anon;
grant execute on function public.create_community_for_current_user(
  text, text, text, text, smallint, integer, integer
) to authenticated;

-- 2) Vista previa de invitación por token (público: solo datos mínimos y enmascarados).
create or replace function public.get_invitation_by_token(p_token text)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'community_name', c.name,
    'role', i.role,
    'email_hint', case
      when i.email is null then null
      else left(i.email, 1) || '•••' || substring(i.email from position('@' in i.email))
    end,
    'phone_hint', case
      when i.phone_e164 is null then null
      else '••••' || right(i.phone_e164, 4)
    end,
    'expires_at', i.expires_at,
    'valid', (i.accepted_at is null and i.expires_at > now())
  )
  from public.invitations i
  join public.communities c on c.id = i.community_id
  where length(coalesce(p_token, '')) between 20 and 128
    and i.token_hash = encode(sha256(convert_to(p_token, 'UTF8')), 'hex')
  limit 1
$$;

revoke execute on function public.get_invitation_by_token(text) from public;
grant execute on function public.get_invitation_by_token(text) to anon, authenticated;

-- 3) Aceptar invitación: valida token/expiración/correo, vincula persona, membresía
--    y relación unidad-persona. Requiere sesión y aceptación de términos (FR-003).
create or replace function public.accept_invitation(
  p_token text,
  p_full_name text default null,
  p_accept_terms boolean default false
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_meta_name text;
  v_hash text;
  v_inv public.invitations;
  v_person_id uuid;
  v_community_name text;
  v_display_name text;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_accept_terms is not true then
    raise exception 'INVITATION_TERMS_REQUIRED' using errcode = '22023';
  end if;

  select email, raw_user_meta_data ->> 'full_name'
    into v_email, v_meta_name
  from auth.users
  where id = v_uid;

  v_hash := encode(sha256(convert_to(coalesce(p_token, ''), 'UTF8')), 'hex');
  select * into v_inv from public.invitations where token_hash = v_hash;
  if v_inv.id is null then
    raise exception 'INVITATION_NOT_FOUND' using errcode = 'P0002';
  end if;
  if v_inv.accepted_at is not null then
    raise exception 'INVITATION_ALREADY_USED' using errcode = 'P0001';
  end if;
  if v_inv.expires_at <= now() then
    raise exception 'INVITATION_EXPIRED' using errcode = 'P0001';
  end if;
  if v_inv.email is not null and (v_email is null or lower(v_inv.email) <> lower(v_email)) then
    raise exception 'INVITATION_EMAIL_MISMATCH' using errcode = '42501';
  end if;

  select id into v_person_id from public.people where auth_user_id = v_uid;
  if v_person_id is null then
    if v_email is not null then
      select id into v_person_id
      from public.people
      where lower(email) = lower(v_email) and auth_user_id is null
      limit 1;
    end if;
  end if;

  v_display_name := coalesce(
    nullif(trim(coalesce(p_full_name, '')), ''),
    nullif(trim(coalesce(v_meta_name, '')), ''),
    nullif(trim(coalesce(v_email, '')), ''),
    'Residente'
  );

  if v_person_id is null then
    insert into public.people (auth_user_id, full_name, email)
    values (v_uid, v_display_name, v_email)
    returning id into v_person_id;
  else
    update public.people
    set auth_user_id = coalesce(auth_user_id, v_uid),
        full_name = case
          when nullif(trim(coalesce(p_full_name, '')), '') is not null then trim(p_full_name)
          else full_name
        end,
        email = coalesce(email, v_email)
    where id = v_person_id;
  end if;

  insert into public.memberships (community_id, person_id, role, status)
  values (v_inv.community_id, v_person_id, v_inv.role, 'active')
  on conflict (community_id, person_id, role) do update set status = 'active';

  if v_inv.unit_id is not null and v_inv.role::text in ('owner', 'tenant') then
    insert into public.unit_relations (community_id, unit_id, person_id, kind, share_bps)
    values (v_inv.community_id, v_inv.unit_id, v_person_id, v_inv.role::text, 10000)
    on conflict (unit_id, person_id, kind) do nothing;
  end if;

  update public.invitations set accepted_at = now() where id = v_inv.id;

  select name into v_community_name from public.communities where id = v_inv.community_id;

  return jsonb_build_object(
    'community_id', v_inv.community_id,
    'community_name', v_community_name,
    'role', v_inv.role
  );
end;
$$;

revoke execute on function public.accept_invitation(text, text, boolean) from public, anon;
grant execute on function public.accept_invitation(text, text, boolean) to authenticated;

-- 4) Importación atómica de estructura (torres, unidades, propietarios y relaciones).
--    Valida: rol admin/staff (o service_role), duplicados, rango y suma 100 %.
create or replace function public.import_community_rows(
  p_community_id uuid,
  p_rows jsonb,
  p_tolerance_bps integer default 0
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_row jsonb;
  v_tower_name text;
  v_code text;
  v_area numeric;
  v_coeff integer;
  v_owner text;
  v_email text;
  v_phone text;
  v_tower_id uuid;
  v_unit_id uuid;
  v_person_id uuid;
  v_existing_sum integer;
  v_new_sum integer := 0;
  v_towers_created integer := 0;
  v_units_created integer := 0;
  v_people_created integer := 0;
  v_owners_linked integer := 0;
  v_seen_codes text[] := array[]::text[];
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN: sin permiso para importar en esta comunidad' using errcode = '42501';
    end if;
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'IMPORT_INVALID: se requiere un arreglo de filas no vacío' using errcode = '22023';
  end if;
  if p_tolerance_bps is null or p_tolerance_bps < 0 or p_tolerance_bps > 500 then
    raise exception 'IMPORT_INVALID: tolerancia fuera de rango (0..500 bps)' using errcode = '22023';
  end if;

  select coalesce(sum(coefficient_bps), 0) into v_existing_sum
  from public.units where community_id = p_community_id;

  -- Primera pasada: validar filas, duplicados y suma resultante.
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_tower_name := trim(coalesce(v_row ->> 'tower', ''));
    v_code := upper(trim(coalesce(v_row ->> 'code', '')));

    if v_tower_name = '' or length(v_tower_name) > 80 then
      raise exception 'IMPORT_INVALID: torre inválida en fila % (%)', v_code, v_tower_name
        using errcode = '22023';
    end if;
    if v_code = '' or length(v_code) > 20 then
      raise exception 'IMPORT_INVALID: unidad inválida en fila %', v_tower_name using errcode = '22023';
    end if;
    if coalesce(v_row ->> 'coefficient_bps', '') !~ '^\d{1,5}$' then
      raise exception 'IMPORT_INVALID: coeficiente inválido para %', v_code using errcode = '22023';
    end if;
    v_coeff := (v_row ->> 'coefficient_bps')::integer;
    if v_coeff < 0 or v_coeff > 10000 then
      raise exception 'IMPORT_INVALID: coeficiente fuera de rango para %', v_code using errcode = '22023';
    end if;
    if v_code = any (v_seen_codes) then
      raise exception 'IMPORT_INVALID: unidad duplicada en el archivo: %', v_code using errcode = '22023';
    end if;
    if exists (
      select 1 from public.units u where u.community_id = p_community_id and u.code = v_code
    ) then
      raise exception 'IMPORT_CONFLICT: la unidad % ya existe en la comunidad', v_code
        using errcode = '23505';
    end if;

    v_seen_codes := array_append(v_seen_codes, v_code);
    v_new_sum := v_new_sum + v_coeff;
  end loop;

  if (v_existing_sum + v_new_sum) < (10000 - p_tolerance_bps)
    or (v_existing_sum + v_new_sum) > (10000 + p_tolerance_bps)
  then
    raise exception 'COEFFICIENT_SUM_INVALID: los coeficientes deben sumar 100 %% (suma resultante % bps)',
      v_existing_sum + v_new_sum
      using errcode = '23514';
  end if;

  -- Segunda pasada: insertar torres, unidades, personas y relaciones.
  for v_row in select * from jsonb_array_elements(p_rows) loop
    v_person_id := null;
    v_tower_id := null;

    v_tower_name := trim(v_row ->> 'tower');
    v_code := upper(trim(v_row ->> 'code'));
    v_coeff := (v_row ->> 'coefficient_bps')::integer;
    v_area := null;
    if nullif(v_row ->> 'area_m2', '') is not null then
      if (v_row ->> 'area_m2') !~ '^\d{1,6}(\.\d{1,2})?$' then
        raise exception 'IMPORT_INVALID: área inválida para %', v_code using errcode = '22023';
      end if;
      v_area := (v_row ->> 'area_m2')::numeric;
    end if;

    v_owner := nullif(trim(coalesce(v_row ->> 'owner_name', '')), '');
    v_email := lower(nullif(trim(coalesce(v_row ->> 'owner_email', '')), ''));
    v_phone := nullif(trim(coalesce(v_row ->> 'owner_phone', '')), '');

    select id into v_tower_id
    from public.towers
    where community_id = p_community_id and name = v_tower_name;

    if v_tower_id is null then
      insert into public.towers (community_id, name, sort_order)
      values (
        p_community_id,
        v_tower_name,
        coalesce((select max(t.sort_order) + 1 from public.towers t where t.community_id = p_community_id), 0)
      )
      returning id into v_tower_id;
      v_towers_created := v_towers_created + 1;
    end if;

    insert into public.units (community_id, tower_id, code, area_m2, coefficient_bps)
    values (p_community_id, v_tower_id, v_code, v_area, v_coeff)
    returning id into v_unit_id;
    v_units_created := v_units_created + 1;

    if v_email is not null or v_owner is not null or v_phone is not null then
      if v_email is not null then
        select id into v_person_id from public.people where lower(email) = v_email limit 1;
      end if;
      if v_person_id is null and v_email is null and v_phone is not null then
        select id into v_person_id from public.people where phone_e164 = v_phone limit 1;
      end if;
      if v_person_id is null then
        insert into public.people (full_name, email, phone_e164)
        values (coalesce(v_owner, v_email, v_phone, 'Propietario'), v_email, v_phone)
        returning id into v_person_id;
        v_people_created := v_people_created + 1;
      end if;

      insert into public.memberships (community_id, person_id, role, status)
      values (p_community_id, v_person_id, 'owner', 'active')
      on conflict (community_id, person_id, role) do nothing;

      insert into public.unit_relations (community_id, unit_id, person_id, kind, share_bps)
      values (p_community_id, v_unit_id, v_person_id, 'owner', 10000)
      on conflict (unit_id, person_id, kind) do nothing;

      v_owners_linked := v_owners_linked + 1;
    end if;
  end loop;

  return jsonb_build_object(
    'towers_created', v_towers_created,
    'units_created', v_units_created,
    'people_created', v_people_created,
    'owners_linked', v_owners_linked,
    'coefficient_sum_bps', v_existing_sum + v_new_sum
  );
end;
$$;

revoke execute on function public.import_community_rows(uuid, jsonb, integer) from public, anon;
grant execute on function public.import_community_rows(uuid, jsonb, integer) to authenticated, service_role;

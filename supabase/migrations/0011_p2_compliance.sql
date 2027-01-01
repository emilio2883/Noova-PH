-- 0011 — Cierre de brechas P2 (cumplimiento y configuración):
--   * Ley 81/2019: exportación y supresión de datos personales (solicitudes)
--   * FR-062: política de comisión del PSP por PH (fee_payer_default)
--   * FR-060: planes SaaS (free/pro/volume), prueba de 30 días y límite de unidades
--   * FR-049: horario de atención de los agentes por PH
--   * FR-011: vehículos y estacionamientos por unidad

-- ---------------------------------------------------------------------------
-- FR-062 · Política de comisión del PSP por defecto en la PH
-- ---------------------------------------------------------------------------
alter table public.communities
  add column if not exists fee_payer_default text not null default 'community'
    check (fee_payer_default in ('community', 'resident'));

-- ---------------------------------------------------------------------------
-- FR-060 · Planes SaaS + prueba de 30 días + límite de unidades del plan Free
-- ---------------------------------------------------------------------------
alter table public.communities
  add column if not exists plan text not null default 'pro'
    check (plan in ('free', 'pro', 'volume'));

update public.communities
  set trial_ends_at = now() + interval '30 days'
  where status = 'trial' and trial_ends_at is null;

alter table public.communities
  alter column trial_ends_at set default (now() + interval '30 days');

create or replace function public.community_subscription(p_community_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_c public.communities%rowtype;
  v_units integer;
  v_trial boolean;
  v_effective text;
  v_limit integer;
  v_fee bigint;
  v_days integer;
begin
  select * into v_c from public.communities where id = p_community_id;
  if not found then
    raise exception 'NOT_FOUND: comunidad no encontrada' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  select count(*) into v_units
    from public.units
    where community_id = p_community_id and status = 'active';

  v_trial := v_c.status = 'trial' and (v_c.trial_ends_at is null or v_c.trial_ends_at > now());
  if v_trial then
    v_effective := 'pro';
  else
    v_effective := v_c.plan;
  end if;
  v_limit := case
    when v_trial then null
    when v_c.plan = 'free' then 15
    else null
  end;
  v_fee := case
    when v_trial then 0
    when v_c.plan = 'free' then 0
    when v_c.plan = 'pro' then v_units * 120
    when v_c.plan = 'volume' then v_units * 90
    else 0
  end;
  v_days := case
    when v_trial and v_c.trial_ends_at is not null
      then greatest(0, ceil(extract(epoch from (v_c.trial_ends_at - now())) / 86400))::integer
    else null
  end;

  return jsonb_build_object(
    'community_id', p_community_id,
    'plan', v_c.plan,
    'effective_plan', v_effective,
    'status', v_c.status,
    'in_trial', v_trial,
    'trial_ends_at', v_c.trial_ends_at,
    'trial_days_left', v_days,
    'active_units', v_units,
    'unit_limit', v_limit,
    'monthly_fee_cents', v_fee,
    'currency', 'USD',
    'over_limit', (v_limit is not null and v_units > v_limit),
    'below_minimum_units', (v_c.plan = 'volume' and not v_trial and v_units < 100)
  );
end;
$$;

-- Límite de 15 unidades activas cuando la prueba expiró y el plan es Free.
create or replace function public.enforce_unit_plan_limit()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec record;
  v_c public.communities%rowtype;
  v_count integer;
begin
  for v_rec in select distinct community_id from new_units loop
    select * into v_c from public.communities where id = v_rec.community_id;
    continue when not found;
    if v_c.status = 'trial' and (v_c.trial_ends_at is null or v_c.trial_ends_at > now()) then
      continue;
    end if;
    if v_c.plan <> 'free' then
      continue;
    end if;
    select count(*) into v_count
      from public.units
      where community_id = v_rec.community_id and status = 'active';
    if v_count > 15 then
      raise exception 'DOMAIN_RULE: el plan Free permite hasta 15 unidades activas; actualiza el plan para agregar más'
        using errcode = '23514';
    end if;
  end loop;
  return null;
end;
$$;

drop trigger if exists units_enforce_plan_limit on public.units;
create trigger units_enforce_plan_limit
  after insert on public.units
  referencing new table as new_units
  for each statement execute function public.enforce_unit_plan_limit();

-- ---------------------------------------------------------------------------
-- FR-049 · Horario de atención de los agentes
-- ---------------------------------------------------------------------------
alter table public.community_ai_settings
  add column if not exists agent_hours_enabled boolean not null default false,
  add column if not exists agent_hours_start smallint not null default 0
    check (agent_hours_start between 0 and 23),
  add column if not exists agent_hours_end smallint not null default 24
    check (agent_hours_end between 1 and 24);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'community_ai_settings_hours_order'
  ) then
    alter table public.community_ai_settings
      add constraint community_ai_settings_hours_order check (agent_hours_end > agent_hours_start);
  end if;
end;
$$;

-- ---------------------------------------------------------------------------
-- FR-011 · Vehículos y estacionamientos
-- ---------------------------------------------------------------------------
create table public.vehicles (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  unit_id uuid,
  plate text not null check (length(trim(plate)) between 2 and 16),
  kind text not null default 'car' check (kind in ('car', 'motorcycle', 'bicycle', 'other')),
  color text,
  brand text,
  model text,
  parking_spot text,
  notes text,
  created_by_person_id uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (community_id, plate),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete cascade
);

create index vehicles_community_idx on public.vehicles (community_id, unit_id);

alter table public.vehicles enable row level security;

create policy vehicles_select_scoped on public.vehicles for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

create policy vehicles_write_staff on public.vehicles for all to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[])
  )
  with check (
    community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[])
  );

-- ---------------------------------------------------------------------------
-- Ley 81/2019 · Solicitudes de datos personales (exportación y supresión)
-- ---------------------------------------------------------------------------
create table public.data_subject_requests (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  kind text not null check (kind in ('export', 'erasure')),
  status text not null default 'pending' check (status in ('pending', 'completed', 'rejected')),
  note text,
  resolved_by_person_id uuid references public.people(id) on delete set null,
  resolved_at timestamptz,
  created_at timestamptz not null default now()
);

create index data_subject_requests_community_idx
  on public.data_subject_requests (community_id, status, created_at desc);
create index data_subject_requests_person_idx on public.data_subject_requests (person_id);

alter table public.data_subject_requests enable row level security;

create policy data_subject_requests_select_scoped on public.data_subject_requests
  for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or person_id = public.auth_person_id()
    )
  );

-- Exportación de los propios datos (derecho de acceso, Ley 81).
create or replace function public.export_my_data()
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_person uuid := public.auth_person_id();
  v_out jsonb;
begin
  if v_person is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;

  select jsonb_build_object(
    'generated_at', now(),
    'person', (
      select jsonb_build_object(
        'id', p.id, 'full_name', p.full_name, 'email', p.email, 'phone_e164', p.phone_e164,
        'locale', p.locale, 'whatsapp_opt_in_at', p.whatsapp_opt_in_at, 'created_at', p.created_at
      )
      from public.people p where p.id = v_person
    ),
    'memberships', coalesce((
      select jsonb_agg(jsonb_build_object(
        'community_id', m.community_id, 'community_name', c.name,
        'role', m.role, 'status', m.status, 'created_at', m.created_at
      ))
      from public.memberships m
      join public.communities c on c.id = m.community_id
      where m.person_id = v_person
    ), '[]'::jsonb),
    'unit_relations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'community_id', ur.community_id, 'unit_id', ur.unit_id, 'unit_code', u.code,
        'kind', ur.kind, 'created_at', ur.created_at
      ))
      from public.unit_relations ur
      join public.units u on u.id = ur.unit_id
      where ur.person_id = v_person
    ), '[]'::jsonb),
    'tickets', coalesce((
      select jsonb_agg(jsonb_build_object(
        'folio', t.folio, 'category', t.category, 'description', t.description,
        'status', t.status, 'created_at', t.created_at
      ))
      from public.tickets t where t.person_id = v_person
    ), '[]'::jsonb),
    'announcement_reads', (
      select count(*) from public.announcement_reads r where r.person_id = v_person
    ),
    'event_rsvps', coalesce((
      select jsonb_agg(jsonb_build_object(
        'event_id', r.event_id, 'response', r.response, 'updated_at', r.updated_at
      ))
      from public.event_rsvps r where r.person_id = v_person
    ), '[]'::jsonb),
    'notifications', (
      select count(*) from public.notifications n where n.person_id = v_person
    ),
    'data_requests', coalesce((
      select jsonb_agg(jsonb_build_object(
        'id', d.id, 'kind', d.kind, 'status', d.status, 'created_at', d.created_at
      ))
      from public.data_subject_requests d where d.person_id = v_person
    ), '[]'::jsonb)
  ) into v_out;

  return v_out;
end;
$$;

-- Solicitud de supresión (derecho de cancelación, Ley 81) — la resuelve administración.
create or replace function public.request_data_erasure(p_note text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_person uuid := public.auth_person_id();
  v_community uuid;
  v_existing public.data_subject_requests%rowtype;
  v_req public.data_subject_requests%rowtype;
begin
  if v_person is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  select m.community_id into v_community
    from public.memberships m
    where m.person_id = v_person and m.status = 'active'
    order by m.created_at
    limit 1;
  if v_community is null then
    raise exception 'VALIDATION_ERROR: no perteneces a ninguna comunidad' using errcode = '22023';
  end if;

  select * into v_existing
    from public.data_subject_requests
    where person_id = v_person and kind = 'erasure' and status = 'pending'
    order by created_at desc
    limit 1;
  if v_existing.id is not null then
    return jsonb_build_object(
      'request_id', v_existing.id, 'status', v_existing.status, 'already_requested', true
    );
  end if;

  insert into public.data_subject_requests (community_id, person_id, kind, note)
  values (v_community, v_person, 'erasure', nullif(trim(coalesce(p_note, '')), ''))
  returning * into v_req;

  -- Escritura directa en audit_log: write_audit exige rol staff/admin y aquí
  -- quien solicita es el propio titular (authenticated sin rol administrativo).
  insert into public.audit_log (
    community_id, actor_type, actor_id, action, entity_type, entity_id, after
  )
  values (
    v_community, 'user', coalesce(auth.uid()::text, v_person::text), 'privacy.erasure_requested',
    'data_subject_request', v_req.id::text, jsonb_build_object('status', v_req.status)
  );

  return jsonb_build_object(
    'request_id', v_req.id, 'status', v_req.status, 'already_requested', false
  );
end;
$$;

-- Resolución de la solicitud (admin/staff o service_role). Si es supresión y se
-- aprueba, anonimiza a la persona y revoca su vínculo con auth.users.
create or replace function public.resolve_data_request(
  p_request_id uuid,
  p_decision text,
  p_note text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_req public.data_subject_requests%rowtype;
  v_actor uuid;
begin
  select * into v_req from public.data_subject_requests where id = p_request_id for update;
  if not found then
    raise exception 'NOT_FOUND: solicitud no encontrada' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        v_req.community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN: solo administración puede resolver solicitudes de datos'
        using errcode = '42501';
    end if;
    v_actor := public.auth_person_id();
  end if;
  if p_decision not in ('completed', 'rejected') then
    raise exception 'VALIDATION_ERROR: decisión inválida (completed o rejected)' using errcode = '22023';
  end if;
  if v_req.status <> 'pending' then
    raise exception 'CONFLICT: la solicitud ya fue resuelta' using errcode = 'P0001';
  end if;

  if p_decision = 'completed' and v_req.kind = 'erasure' then
    update public.people
      set full_name = 'Titular suprimido', email = null, phone_e164 = null,
          whatsapp_opt_in_at = null, auth_user_id = null, updated_at = now()
      where id = v_req.person_id;
    update public.memberships
      set status = 'revoked'
      where person_id = v_req.person_id and status in ('active', 'invited');
  end if;

  update public.data_subject_requests
    set status = p_decision, note = coalesce(nullif(trim(coalesce(p_note, '')), ''), note),
        resolved_by_person_id = coalesce(v_actor, resolved_by_person_id), resolved_at = now()
    where id = p_request_id
    returning * into v_req;

  perform public.write_audit(jsonb_build_object(
    'community_id', v_req.community_id,
    'actor_type', case when auth.role() = 'service_role' then 'system' else 'user' end,
    'actor_id', coalesce(v_actor::text, 'service_role'),
    'action', 'privacy.request_resolved',
    'entity_type', 'data_subject_request',
    'entity_id', v_req.id::text,
    'after', jsonb_build_object('kind', v_req.kind, 'status', v_req.status)
  ));

  return jsonb_build_object(
    'request_id', v_req.id, 'kind', v_req.kind, 'status', v_req.status,
    'person_id', v_req.person_id, 'resolved_at', v_req.resolved_at
  );
end;
$$;

-- ---------------------------------------------------------------------------
-- Permisos de ejecución
-- ---------------------------------------------------------------------------
revoke execute on function public.community_subscription(uuid) from public, anon;
revoke execute on function public.export_my_data() from public, anon;
revoke execute on function public.request_data_erasure(text) from public, anon;
revoke execute on function public.resolve_data_request(uuid, text, text) from public, anon;

grant execute on function public.community_subscription(uuid) to authenticated, service_role;
grant execute on function public.export_my_data() to authenticated, service_role;
grant execute on function public.request_data_erasure(text) to authenticated, service_role;
grant execute on function public.resolve_data_request(uuid, text, text) to authenticated, service_role;

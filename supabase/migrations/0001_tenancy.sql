-- 0001 — Tenancy y estructura de la comunidad
-- Invariante Art. I: toda tabla de dominio lleva community_id y se protege con RLS.

create extension if not exists "pgcrypto";

create type public.member_role as enum (
  'org_admin',
  'admin',
  'staff',
  'board_member',
  'owner',
  'tenant',
  'security'
);

create type public.membership_status as enum ('invited', 'active', 'suspended', 'revoked');

create type public.unit_status as enum ('active', 'inactive');

create or replace function public.set_updated_at()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  new.updated_at = now();
  return new;
end;
$$;

create table public.organizations (
  id uuid primary key default gen_random_uuid(),
  name text not null check (length(trim(name)) > 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.communities (
  id uuid primary key default gen_random_uuid(),
  org_id uuid references public.organizations(id) on delete set null,
  name text not null check (length(trim(name)) > 0),
  legal_name text,
  ruc text,
  province text,
  currency char(3) not null default 'USD' check (currency in ('USD', 'PAB')),
  timezone text not null default 'America/Panama',
  due_day smallint not null default 5 check (due_day between 1 and 28),
  -- Ley 284 de 2022, art. 28: recargo máximo 20 % (2000 bps).
  late_fee_bps integer not null default 0 check (late_fee_bps between 0 and 2000),
  -- Ley 284 de 2022, art. 47: Fondo para Imprevistos mínimo 1 % (100 bps).
  reserve_rate_bps integer not null default 100 check (reserve_rate_bps between 100 and 5000),
  settings jsonb not null default '{}'::jsonb,
  status text not null default 'trial' check (status in ('trial', 'active', 'suspended', 'churned')),
  trial_ends_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create table public.towers (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  sort_order integer not null default 0,
  created_at timestamptz not null default now(),
  unique (community_id, name),
  unique (id, community_id)
);

create table public.units (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  tower_id uuid,
  code text not null check (length(trim(code)) > 0),
  floor smallint,
  area_m2 numeric(10, 2) check (area_m2 is null or area_m2 >= 0),
  coefficient_bps integer not null check (coefficient_bps between 0 and 10000),
  status public.unit_status not null default 'active',
  created_at timestamptz not null default now(),
  unique (community_id, code),
  unique (id, community_id),
  foreign key (tower_id, community_id) references public.towers(id, community_id) on delete set null (tower_id)
);

create index units_community_idx on public.units (community_id);
create index units_tower_idx on public.units (community_id, tower_id);

create table public.people (
  id uuid primary key default gen_random_uuid(),
  auth_user_id uuid unique references auth.users(id) on delete set null,
  full_name text not null check (length(trim(full_name)) > 0),
  email text,
  phone_e164 text,
  locale text not null default 'es-PA',
  whatsapp_opt_in_at timestamptz,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create unique index people_email_lower_idx on public.people (lower(email)) where email is not null;

create table public.memberships (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  role public.member_role not null,
  status public.membership_status not null default 'active',
  created_at timestamptz not null default now(),
  unique (community_id, person_id, role)
);

create index memberships_person_idx on public.memberships (person_id);
create index memberships_community_idx on public.memberships (community_id);

create table public.unit_relations (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  unit_id uuid not null,
  person_id uuid not null references public.people(id) on delete cascade,
  kind text not null check (kind in ('owner', 'tenant')),
  share_bps integer not null default 10000 check (share_bps between 1 and 10000),
  start_date date not null default current_date,
  end_date date,
  created_at timestamptz not null default now(),
  check (end_date is null or end_date >= start_date),
  unique (unit_id, person_id, kind),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete cascade
);

create index unit_relations_person_idx on public.unit_relations (person_id);
create index unit_relations_unit_idx on public.unit_relations (community_id, unit_id);

create table public.invitations (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  email text,
  phone_e164 text,
  role public.member_role not null,
  unit_id uuid,
  token_hash text not null unique,
  expires_at timestamptz not null,
  accepted_at timestamptz,
  created_by uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  check (email is not null or phone_e164 is not null),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete set null (unit_id)
);

create index invitations_community_idx on public.invitations (community_id);

create trigger organizations_set_updated_at
  before update on public.organizations
  for each row execute function public.set_updated_at();

create trigger communities_set_updated_at
  before update on public.communities
  for each row execute function public.set_updated_at();

create trigger people_set_updated_at
  before update on public.people
  for each row execute function public.set_updated_at();

-- Alta de comunidad por el propio usuario autenticado (onboarding).
-- Crea organización, PH, persona y membresía org_admin en una sola transacción.
create or replace function public.create_community_for_current_user(
  p_name text,
  p_contact_name text default null
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_email text;
  v_org_id uuid;
  v_community_id uuid;
  v_person_id uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if p_name is null or length(trim(p_name)) = 0 then
    raise exception 'COMMUNITY_NAME_REQUIRED' using errcode = '22023';
  end if;

  select email into v_email from auth.users where id = v_uid;

  insert into public.organizations (name)
  values (trim(p_name) || ' · Administración')
  returning id into v_org_id;

  insert into public.communities (org_id, name, status)
  values (v_org_id, trim(p_name), 'trial')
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

revoke execute on function public.create_community_for_current_user(text, text) from public, anon;
grant execute on function public.create_community_for_current_user(text, text) to authenticated;

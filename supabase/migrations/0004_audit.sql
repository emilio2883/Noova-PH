-- 0004 — Bitácora de auditoría append-only
-- Art. III y VIII: toda acción sensible de humanos y agentes queda registrada.

create table public.audit_log (
  id bigint generated always as identity primary key,
  community_id uuid not null references public.communities(id) on delete restrict,
  actor_type text not null check (actor_type in ('user', 'agent', 'system')),
  actor_id text not null check (length(trim(actor_id)) > 0),
  action text not null check (length(trim(action)) > 0),
  entity_type text not null check (length(trim(entity_type)) > 0),
  entity_id text not null check (length(trim(entity_id)) > 0),
  before jsonb,
  after jsonb,
  metadata jsonb not null default '{}'::jsonb,
  request_id text,
  created_at timestamptz not null default now()
);

create index audit_log_community_idx on public.audit_log (community_id, created_at desc);

create trigger audit_log_immutable
  before update or delete on public.audit_log
  for each row execute function public.forbid_mutation();

alter table public.audit_log enable row level security;

-- Solo admin, staff y junta directiva pueden consultar la bitácora de su PH.
create policy audit_log_select_privileged
  on public.audit_log for select to authenticated
  using (
    public.auth_has_role(
      community_id,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
  );

create or replace function public.write_audit(p_event jsonb)
returns bigint
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id bigint;
  v_community uuid;
begin
  v_community := (p_event ->> 'community_id')::uuid;
  if v_community is null then
    raise exception 'AUDIT_INVALID: community_id requerido' using errcode = '22023';
  end if;

  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        v_community,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  insert into public.audit_log (
    community_id, actor_type, actor_id, action, entity_type, entity_id,
    before, after, metadata, request_id, created_at
  )
  values (
    v_community,
    coalesce(p_event ->> 'actor_type', 'user'),
    coalesce(nullif(p_event ->> 'actor_id', ''), 'system'),
    p_event ->> 'action',
    p_event ->> 'entity_type',
    p_event ->> 'entity_id',
    p_event -> 'before',
    p_event -> 'after',
    coalesce(p_event -> 'metadata', '{}'::jsonb),
    p_event ->> 'request_id',
    coalesce((p_event ->> 'created_at')::timestamptz, now())
  )
  returning id into v_id;

  return v_id;
end;
$$;

revoke execute on function public.write_audit(jsonb) from public, anon;
grant execute on function public.write_audit(jsonb) to authenticated, service_role;

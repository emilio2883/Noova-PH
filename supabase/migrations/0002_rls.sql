-- 0002 — Row Level Security por community_id
-- Las funciones son security definer y viven en public con search_path vacío.
-- No se otorgan permisos de escritura directa a anon; los usuarios autenticados
-- solo operan dentro de las comunidades donde tienen membresía activa.

create or replace function public.auth_community_ids()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select m.community_id
  from public.memberships m
  join public.people p on p.id = m.person_id
  where p.auth_user_id = auth.uid()
    and m.status = 'active'
$$;

create or replace function public.auth_has_role(
  p_community_id uuid,
  p_roles public.member_role[]
)
returns boolean
language sql
stable
security definer
set search_path = ''
as $$
  select exists (
    select 1
    from public.memberships m
    join public.people p on p.id = m.person_id
    where p.auth_user_id = auth.uid()
      and m.status = 'active'
      and m.community_id = p_community_id
      and m.role = any (p_roles)
  )
$$;

create or replace function public.auth_unit_ids(p_community_id uuid)
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select u.id
  from public.units u
  where u.community_id = p_community_id
    and (
      public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or exists (
        select 1
        from public.unit_relations ur
        join public.people p on p.id = ur.person_id
        where ur.unit_id = u.id
          and ur.community_id = p_community_id
          and p.auth_user_id = auth.uid()
          and (ur.end_date is null or ur.end_date >= current_date)
      )
    )
$$;

create or replace function public.auth_person_ids_in_my_communities()
returns setof uuid
language sql
stable
security definer
set search_path = ''
as $$
  select distinct m.person_id
  from public.memberships m
  where m.community_id in (select public.auth_community_ids())
$$;

grant execute on function public.auth_community_ids() to authenticated, service_role;
grant execute on function public.auth_has_role(uuid, public.member_role[]) to authenticated, service_role;
grant execute on function public.auth_unit_ids(uuid) to authenticated, service_role;
grant execute on function public.auth_person_ids_in_my_communities() to authenticated, service_role;

-- RLS activo en todas las tablas de dominio.
alter table public.organizations enable row level security;
alter table public.communities enable row level security;
alter table public.towers enable row level security;
alter table public.units enable row level security;
alter table public.people enable row level security;
alter table public.memberships enable row level security;
alter table public.unit_relations enable row level security;
alter table public.invitations enable row level security;

-- organizations: visibles si el usuario pertenece a alguna de sus comunidades.
create policy organizations_select_member
  on public.organizations for select to authenticated
  using (
    exists (
      select 1 from public.communities c
      where c.org_id = organizations.id
        and c.id in (select public.auth_community_ids())
    )
  );

-- communities
create policy communities_select_member
  on public.communities for select to authenticated
  using (id in (select public.auth_community_ids()));

create policy communities_update_admin
  on public.communities for update to authenticated
  using (public.auth_has_role(id, array['org_admin', 'admin']::public.member_role[]))
  with check (public.auth_has_role(id, array['org_admin', 'admin']::public.member_role[]));

-- towers
create policy towers_select_member
  on public.towers for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy towers_insert_staff
  on public.towers for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy towers_update_staff
  on public.towers for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy towers_delete_staff
  on public.towers for delete to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- units: staff/junta ven todas; propietario/inquilino solo las suyas.
-- Nota: el chequeo de rol va directo (no vía auth_unit_ids) porque en un
-- INSERT ... RETURNING la función no ve la fila nueva dentro del mismo snapshot.
create policy units_select_scoped
  on public.units for select to authenticated
  using (
    public.auth_has_role(
      community_id,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
    or id in (select public.auth_unit_ids(community_id))
  );

create policy units_insert_staff
  on public.units for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy units_update_staff
  on public.units for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy units_delete_staff
  on public.units for delete to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- people: visibles para quienes comparten comunidad; cada quien edita su propio perfil.
create policy people_select_shared_community
  on public.people for select to authenticated
  using (id in (select public.auth_person_ids_in_my_communities()));

create policy people_update_self
  on public.people for update to authenticated
  using (auth_user_id = auth.uid())
  with check (auth_user_id = auth.uid());

-- memberships
create policy memberships_select_member
  on public.memberships for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy memberships_insert_admin
  on public.memberships for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

create policy memberships_update_admin
  on public.memberships for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

create policy memberships_delete_admin
  on public.memberships for delete to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

-- unit_relations
create policy unit_relations_select_member
  on public.unit_relations for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy unit_relations_insert_staff
  on public.unit_relations for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy unit_relations_update_staff
  on public.unit_relations for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy unit_relations_delete_staff
  on public.unit_relations for delete to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- invitations: solo administradores de la comunidad.
create policy invitations_select_admin
  on public.invitations for select to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

create policy invitations_insert_admin
  on public.invitations for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

create policy invitations_update_admin
  on public.invitations for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

create policy invitations_delete_admin
  on public.invitations for delete to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

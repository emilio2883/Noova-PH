-- 0012 — Cierre de brechas P2 (operación y experiencia):
--   * FR-040: suscripciones Web Push (VAPID) + notificación push al publicar
--   * FR-021: centro de costo en borradores de gasto
--   * FR-032: evidencia adjunta (Storage) de pagos manuales
--   * FR-030/FR-033/FR-025: soporte en BD para OFX, contracargos y QR (sin cambios de esquema)

-- ---------------------------------------------------------------------------
-- FR-040 · Web Push (VAPID)
-- ---------------------------------------------------------------------------
create table public.push_subscriptions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  endpoint text not null,
  p256dh text not null,
  auth text not null,
  user_agent text,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (person_id, endpoint)
);

create index push_subscriptions_person_idx on public.push_subscriptions (person_id);

alter table public.push_subscriptions enable row level security;

create policy push_subscriptions_own on public.push_subscriptions for all to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and person_id = public.auth_person_id()
  )
  with check (
    community_id in (select public.auth_community_ids())
    and person_id = public.auth_person_id()
  );

-- Al publicar un comunicado también se encola una notificación Web Push por
-- miembro (status pending; el despachador la marca sent/skipped/failed).
create or replace function public.publish_announcement(p_announcement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ann public.announcements%rowtype;
  v_person uuid;
  v_rec record;
begin
  select * into v_ann from public.announcements where id = p_announcement_id for update;
  if not found then
    raise exception 'NOT_FOUND: comunicado no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_ann.community_id, array['org_admin', 'admin']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo un administrador puede publicar comunicados' using errcode = '42501';
    end if;
    v_person := public.auth_person_id();
  end if;
  if v_ann.status = 'published' then
    return jsonb_build_object('announcement_id', v_ann.id, 'published_at', v_ann.published_at,
      'already_published', true);
  end if;
  update public.announcements
    set status = 'published', published_at = now(),
        published_by_person_id = coalesce(v_person, published_by_person_id)
    where id = p_announcement_id
    returning * into v_ann;

  for v_rec in
    select distinct p.id, p.phone_e164, p.whatsapp_opt_in_at
    from public.memberships m
    join public.people p on p.id = m.person_id
    where m.community_id = v_ann.community_id and m.status = 'active'
      and m.role in ('owner', 'tenant', 'security')
  loop
    insert into public.notifications (community_id, person_id, channel, kind, title, body,
        entity_type, entity_id, status)
    values (v_ann.community_id, v_rec.id, 'pwa', 'announcement',
      case when v_ann.priority = 'urgent' then 'URGENTE: ' else '' end || v_ann.title,
      left(v_ann.body, 240), 'announcement', v_ann.id::text, 'sent');
    insert into public.notifications (community_id, person_id, channel, kind, title, body,
        entity_type, entity_id, status)
    values (v_ann.community_id, v_rec.id, 'push', 'announcement',
      case when v_ann.priority = 'urgent' then 'URGENTE: ' else '' end || v_ann.title,
      left(v_ann.body, 240), 'announcement', v_ann.id::text, 'pending');
    if v_ann.priority = 'urgent' and v_rec.phone_e164 is not null and v_rec.whatsapp_opt_in_at is not null then
      insert into public.notifications (community_id, person_id, channel, kind, title, body,
          entity_type, entity_id, status)
      values (v_ann.community_id, v_rec.id, 'whatsapp', 'announcement',
        'URGENTE: ' || v_ann.title, left(v_ann.body, 400), 'announcement', v_ann.id::text, 'pending');
    end if;
  end loop;

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (v_ann.community_id, case when auth.uid() is null then 'system' else 'user' end,
    coalesce(auth.uid()::text, 'agent'), 'announcement.published', 'announcement', v_ann.id::text,
    jsonb_build_object('title', v_ann.title, 'priority', v_ann.priority),
    jsonb_build_object('source', 'admin'));

  return jsonb_build_object('announcement_id', v_ann.id, 'published_at', v_ann.published_at);
end;
$$;

-- ---------------------------------------------------------------------------
-- FR-021 · Centro de costo en borradores de gasto
-- ---------------------------------------------------------------------------
alter table public.expense_drafts
  add column if not exists cost_center text;

-- ---------------------------------------------------------------------------
-- FR-032 · Evidencia adjunta de pagos manuales (archivos en Storage)
-- ---------------------------------------------------------------------------
create table public.payment_evidence (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  payment_id uuid not null references public.payments(id) on delete cascade,
  file_path text not null,
  file_name text not null,
  uploaded_by_person_id uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now()
);

create index payment_evidence_payment_idx on public.payment_evidence (payment_id);

alter table public.payment_evidence enable row level security;

-- El residente ve la evidencia de los pagos de su unidad; staff/junta ven todo.
-- La escritura la hace el servidor (service role) al registrar el pago manual.
create policy payment_evidence_select_scoped on public.payment_evidence for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or exists (
        select 1 from public.payments p
        where p.id = payment_evidence.payment_id
          and p.community_id = payment_evidence.community_id
          and p.unit_id in (select public.auth_unit_ids(payment_evidence.community_id))
      )
    )
  );

-- Bucket privado de adjuntos: ruta `<community_id>/<categoría>/<archivo>`.
insert into storage.buckets (id, name, public, file_size_limit, allowed_mime_types)
values (
  'attachments', 'attachments', false, 10485760,
  array['application/pdf', 'image/png', 'image/jpeg', 'image/webp']
)
on conflict (id) do nothing;

create policy attachments_insert_member on storage.objects for insert to authenticated
  with check (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] in (select public.auth_community_ids()::text)
  );

create policy attachments_select_staff on storage.objects for select to authenticated
  using (
    bucket_id = 'attachments'
    and (storage.foldername(name))[1] in (select public.auth_community_ids()::text)
    and public.auth_has_role(
      ((storage.foldername(name))[1])::uuid,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
  );

create policy attachments_select_uploader on storage.objects for select to authenticated
  using (bucket_id = 'attachments' and owner = auth.uid());

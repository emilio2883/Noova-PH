-- 0010 — P2 (US7–US10): PQRS con SLA/encuesta, reservas con reglas y pago,
-- comunicados/eventos con acuse de lectura y asistencia, notificaciones y
-- facturación electrónica (PAC).

-- ---------------------------------------------------------------------------
-- US7 · PQRS: prioridad, responsable, historial y encuesta de satisfacción
-- ---------------------------------------------------------------------------
alter table public.tickets
  add column if not exists priority text not null default 'normal'
    check (priority in ('low', 'normal', 'high', 'urgent')),
  add column if not exists assigned_to_person_id uuid references public.people(id) on delete set null,
  add column if not exists resolved_at timestamptz,
  add column if not exists closed_at timestamptz,
  add column if not exists survey_sent_at timestamptz,
  add column if not exists survey_score integer check (survey_score between 1 and 5),
  add column if not exists survey_comment text,
  add column if not exists survey_responded_at timestamptz;

create table public.ticket_events (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  ticket_id uuid not null references public.tickets(id) on delete cascade,
  actor_person_id uuid references public.people(id) on delete set null,
  actor_type text not null default 'user' check (actor_type in ('user', 'agent', 'system')),
  kind text not null check (kind in ('created', 'assigned', 'status_changed', 'comment', 'survey_sent', 'survey_responded')),
  from_status text,
  to_status text,
  note text,
  created_at timestamptz not null default now()
);

create index ticket_events_ticket_idx on public.ticket_events (ticket_id, created_at);
create index tickets_assigned_idx on public.tickets (community_id, assigned_to_person_id);

-- ---------------------------------------------------------------------------
-- US8 · Reservas: reglas del área, cargo y política de cancelación
-- ---------------------------------------------------------------------------
alter table public.amenities
  add column if not exists advance_hours integer not null default 0 check (advance_hours >= 0),
  add column if not exists cancellation_hours integer not null default 24 check (cancellation_hours >= 0),
  add column if not exists max_hours integer not null default 4 check (max_hours between 1 and 12),
  add column if not exists refund_policy text not null default 'credit'
    check (refund_policy in ('credit', 'none')),
  add column if not exists refund_pct_bps integer not null default 10000
    check (refund_pct_bps between 0 and 10000);

alter table public.reservations
  add column if not exists charge_id uuid,
  add column if not exists confirmed_at timestamptz,
  add column if not exists cancelled_at timestamptz,
  add column if not exists refund_cents bigint not null default 0 check (refund_cents >= 0);

do $$
begin
  if not exists (
    select 1 from pg_constraint where conname = 'reservations_charge_fk'
  ) then
    alter table public.reservations
      add constraint reservations_charge_fk
      foreign key (charge_id, community_id) references public.charges(id, community_id) on delete restrict;
  end if;
end;
$$;

-- Cuenta de ingresos por reservas de áreas comunes (se crea también on-demand).
insert into public.ledger_accounts (community_id, code, name, type, is_reserve)
  select id, '4400', 'Ingresos por reservas de áreas comunes', 'income', false from public.communities
  on conflict (community_id, code) do nothing;

-- ---------------------------------------------------------------------------
-- US9 · Comunicados con acuse de lectura, eventos con RSVP y notificaciones
-- ---------------------------------------------------------------------------
alter table public.announcements
  add column if not exists priority text not null default 'normal'
    check (priority in ('normal', 'urgent')),
  add column if not exists published_by_person_id uuid references public.people(id) on delete set null;

create table public.announcement_reads (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  announcement_id uuid not null references public.announcements(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  read_at timestamptz not null default now(),
  unique (announcement_id, person_id)
);

create index announcement_reads_announcement_idx on public.announcement_reads (announcement_id);

create table public.events (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  description text not null default '',
  location text,
  starts_at timestamptz not null,
  ends_at timestamptz,
  status text not null default 'published' check (status in ('draft', 'published', 'cancelled')),
  requires_rsvp boolean not null default true,
  created_by_person_id uuid references public.people(id) on delete set null,
  published_at timestamptz default now(),
  created_at timestamptz not null default now()
);

create index events_community_idx on public.events (community_id, starts_at);

create table public.event_rsvps (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  event_id uuid not null references public.events(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  unit_id uuid,
  response text not null check (response in ('going', 'not_going')),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (event_id, person_id),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete set null
);

create table public.notifications (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  person_id uuid not null references public.people(id) on delete cascade,
  channel text not null check (channel in ('pwa', 'whatsapp', 'push', 'email')),
  kind text not null,
  title text not null,
  body text not null,
  entity_type text,
  entity_id text,
  status text not null default 'pending'
    check (status in ('pending', 'sent', 'skipped', 'failed', 'read')),
  error text,
  sent_at timestamptz,
  read_at timestamptz,
  created_at timestamptz not null default now()
);

create index notifications_community_idx on public.notifications (community_id, created_at desc);
create index notifications_pending_idx on public.notifications (community_id, channel, status);

-- ---------------------------------------------------------------------------
-- US10 · Facturación electrónica (SFEP/DGI vía PAC)
-- ---------------------------------------------------------------------------
create sequence if not exists public.fiscal_invoice_seq;

create table public.fiscal_settings (
  community_id uuid primary key references public.communities(id) on delete cascade,
  ruc text not null default '',
  legal_name text not null default '',
  itbms_bps integer not null default 0 check (itbms_bps between 0 and 2000),
  enabled boolean not null default false,
  pac_provider text not null default 'mock',
  updated_at timestamptz not null default now()
);

create table public.fiscal_invoices (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  unit_id uuid,
  charge_id uuid,
  doc_type text not null default 'invoice' check (doc_type in ('invoice', 'credit_note')),
  parent_invoice_id uuid references public.fiscal_invoices(id) on delete set null,
  invoice_number text not null,
  status text not null default 'draft'
    check (status in ('draft', 'sent', 'authorized', 'rejected', 'cancelled')),
  cufe text,
  receptor_name text,
  receptor_doc text,
  receptor_email text,
  subtotal_cents bigint not null default 0 check (subtotal_cents >= 0),
  tax_cents bigint not null default 0 check (tax_cents >= 0),
  total_cents bigint not null check (total_cents > 0),
  currency text not null default 'USD' check (currency in ('USD', 'PAB')),
  issued_at timestamptz not null default now(),
  authorized_at timestamptz,
  paid_at timestamptz,
  pac_provider text not null default 'mock',
  pac_response jsonb,
  xml text,
  error_message text,
  reason text,
  created_by_person_id uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (community_id, invoice_number),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete set null,
  foreign key (charge_id, community_id) references public.charges(id, community_id) on delete restrict
);

create unique index fiscal_invoices_one_invoice_per_charge
  on public.fiscal_invoices (community_id, charge_id) where doc_type = 'invoice';
create index fiscal_invoices_community_idx on public.fiscal_invoices (community_id, created_at desc);

-- ---------------------------------------------------------------------------
-- RPCs · PQRS
-- ---------------------------------------------------------------------------
create or replace function public.suggest_ticket_priority(p_category text, p_description text)
returns text
language sql
immutable
set search_path = ''
as $$
  select case
    when lower(coalesce(p_category, '')) in ('ascensor', 'electricidad', 'seguridad')
      or lower(coalesce(p_description, '')) ~ '(urgente|emergencia|fuga|sin luz|atrapad|incendio|inundaci)'
    then 'high'
    else 'normal'
  end
$$;

create or replace function public.sla_hours_for_priority(p_priority text)
returns integer
language sql
immutable
as $$
  select case p_priority when 'urgent' then 8 when 'high' then 24 when 'low' then 120 else 72 end
$$;

create or replace function public.create_ticket(
  p_community_id uuid,
  p_unit_id uuid,
  p_person_id uuid,
  p_category text,
  p_description text,
  p_media_url text default null,
  p_priority text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_folio text;
  v_id uuid;
  v_sla timestamptz;
  v_person uuid := coalesce(p_person_id, public.auth_person_id());
  v_unit uuid := p_unit_id;
  v_category text := coalesce(nullif(trim(coalesce(p_category, '')), ''), 'general');
  v_priority text;
begin
  if auth.role() is distinct from 'service_role' then
    if p_community_id not in (select public.auth_community_ids()) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if v_unit is not null
      and not public.auth_has_role(p_community_id, array['org_admin', 'admin', 'staff']::public.member_role[])
      and v_unit not in (select public.auth_unit_ids(p_community_id)) then
      raise exception 'FORBIDDEN: la unidad no te pertenece' using errcode = '42501';
    end if;
    if v_unit is null then
      select ur.unit_id into v_unit from public.unit_relations ur
        where ur.community_id = p_community_id and ur.person_id = v_person
        order by ur.created_at limit 1;
    end if;
  end if;
  if p_description is null or length(trim(p_description)) < 3 then
    raise exception 'VALIDATION_ERROR: descripción requerida' using errcode = '22023';
  end if;
  v_priority := coalesce(nullif(trim(coalesce(p_priority, '')), ''),
    public.suggest_ticket_priority(v_category, p_description));
  if v_priority not in ('low', 'normal', 'high', 'urgent') then
    raise exception 'VALIDATION_ERROR: prioridad inválida' using errcode = '22023';
  end if;
  v_sla := now() + make_interval(hours => public.sla_hours_for_priority(v_priority));
  v_folio := 'PQRS-' || to_char(now() at time zone 'America/Panama', 'YYYYMM') || '-'
    || lpad(nextval('public.ticket_folio_seq')::text, 5, '0');

  insert into public.tickets (community_id, unit_id, person_id, folio, category, description, media_url,
      priority, sla_due_at)
  values (p_community_id, v_unit, v_person, v_folio, v_category, left(trim(p_description), 1000),
      p_media_url, v_priority, v_sla)
  returning id into v_id;

  insert into public.ticket_events (community_id, ticket_id, actor_person_id, actor_type, kind, to_status, note)
  values (p_community_id, v_id, v_person, 'user', 'created', 'open', left(trim(p_description), 400));

  return jsonb_build_object('ticket_id', v_id, 'tracking_code', v_folio, 'folio', v_folio,
    'status', 'open', 'priority', v_priority, 'sla_due_at', v_sla, 'category', v_category);
end;
$$;

create or replace function public.ticket_change_status(
  p_ticket_id uuid,
  p_status text,
  p_note text default null,
  p_assign_to_me boolean default true
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.tickets%rowtype;
  v_person uuid;
  v_reporter uuid;
  v_old_status text;
begin
  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  if not found then
    raise exception 'NOT_FOUND: ticket no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_ticket.community_id, array['org_admin', 'admin', 'staff']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo administración o staff pueden gestionar tickets' using errcode = '42501';
    end if;
    v_person := public.auth_person_id();
  end if;
  if p_status not in ('open', 'in_progress', 'resolved', 'closed') then
    raise exception 'VALIDATION_ERROR: estado inválido' using errcode = '22023';
  end if;
  if (v_ticket.status = 'open' and p_status in ('in_progress', 'resolved'))
    or (v_ticket.status = 'in_progress' and p_status in ('open', 'resolved'))
    or (v_ticket.status = 'resolved' and p_status in ('in_progress', 'closed'))
    or (v_ticket.status = 'closed' and p_status in ('open',))
    or v_ticket.status = p_status
  then
    null;
  else
    raise exception 'CONFLICT: transición no permitida de % a %', v_ticket.status, p_status
      using errcode = 'P0001';
  end if;

  v_old_status := v_ticket.status;

  update public.tickets
    set status = p_status,
        assigned_to_person_id = case
          when p_assign_to_me and assigned_to_person_id is null then v_person
          else assigned_to_person_id end,
        resolved_at = case
          when p_status = 'resolved' then coalesce(resolved_at, now())
          when p_status in ('open', 'in_progress') then null
          else resolved_at end,
        closed_at = case
          when p_status = 'closed' then coalesce(closed_at, now())
          when p_status = 'open' then null
          else closed_at end
    where id = p_ticket_id
    returning * into v_ticket;

  insert into public.ticket_events (community_id, ticket_id, actor_person_id, actor_type, kind,
      from_status, to_status, note)
  values (v_ticket.community_id, p_ticket_id, v_person, case when v_person is null then 'system' else 'user' end,
      'status_changed', v_old_status, p_status, nullif(trim(coalesce(p_note, '')), ''));

  v_reporter := v_ticket.person_id;
  if v_reporter is not null then
    insert into public.notifications (community_id, person_id, channel, kind, title, body, entity_type, entity_id, status)
    values (v_ticket.community_id, v_reporter, 'pwa', 'ticket_status',
      'Tu ticket ' || v_ticket.folio || ' cambió de estado',
      'El ticket pasó a estado ' || p_status || coalesce(': ' || nullif(trim(coalesce(p_note, '')), ''), '.'),
      'ticket', v_ticket.id::text, 'sent');
  end if;

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (v_ticket.community_id, case when v_person is null then 'system' else 'user' end,
    coalesce(v_person::text, 'system'), 'ticket.status_changed', 'ticket', v_ticket.id::text,
    jsonb_build_object('status', p_status), jsonb_build_object('folio', v_ticket.folio, 'note', p_note));

  return jsonb_build_object('ticket_id', v_ticket.id, 'folio', v_ticket.folio, 'status', p_status,
    'assigned_to_person_id', v_ticket.assigned_to_person_id, 'resolved_at', v_ticket.resolved_at,
    'closed_at', v_ticket.closed_at);
end;
$$;

create or replace function public.submit_ticket_survey(
  p_ticket_id uuid,
  p_score integer,
  p_comment text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ticket public.tickets%rowtype;
  v_person uuid := public.auth_person_id();
begin
  select * into v_ticket from public.tickets where id = p_ticket_id for update;
  if not found then
    raise exception 'NOT_FOUND: ticket no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if v_person is distinct from v_ticket.person_id
      and (v_ticket.unit_id is null or v_ticket.unit_id not in (select public.auth_unit_ids(v_ticket.community_id))) then
      raise exception 'FORBIDDEN: solo quien reportó el ticket puede responder la encuesta' using errcode = '42501';
    end if;
  end if;
  if v_ticket.status <> 'closed' then
    raise exception 'CONFLICT: el ticket debe estar cerrado para encuestar' using errcode = 'P0001';
  end if;
  if v_ticket.survey_sent_at is null then
    raise exception 'CONFLICT: la encuesta aún no ha sido enviada' using errcode = 'P0001';
  end if;
  if v_ticket.survey_score is not null then
    raise exception 'CONFLICT: la encuesta ya fue respondida' using errcode = 'P0001';
  end if;
  if p_score is null or p_score < 1 or p_score > 5 then
    raise exception 'VALIDATION_ERROR: la puntuación debe estar entre 1 y 5' using errcode = '22023';
  end if;

  update public.tickets
    set survey_score = p_score,
        survey_comment = left(nullif(trim(coalesce(p_comment, '')), ''), 500),
        survey_responded_at = now()
    where id = p_ticket_id;

  insert into public.ticket_events (community_id, ticket_id, actor_person_id, actor_type, kind, note)
  values (v_ticket.community_id, p_ticket_id, v_person, 'user', 'survey_responded',
    'Puntuación ' || p_score::text || '/5');

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (v_ticket.community_id, 'user', coalesce(v_person::text, 'system'), 'ticket.survey_responded',
    'ticket', p_ticket_id::text, jsonb_build_object('score', p_score), jsonb_build_object('folio', v_ticket.folio));

  return jsonb_build_object('ticket_id', p_ticket_id, 'score', p_score);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs · Reservas
-- ---------------------------------------------------------------------------
create or replace function public.book_reservation(
  p_community_id uuid,
  p_amenity_id uuid,
  p_unit_id uuid,
  p_date date,
  p_start_time text,
  p_end_time text,
  p_person_id uuid default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_amenity public.amenities%rowtype;
  v_person uuid := coalesce(p_person_id, public.auth_person_id());
  v_unit uuid := p_unit_id;
  v_today date;
  v_start_min integer;
  v_end_min integer;
  v_is_staff boolean := false;
  v_reservation_id uuid;
  v_status text;
  v_fee bigint;
  v_charge_id uuid;
  v_txn uuid;
  v_income_acc uuid;
  v_folio text;
  v_reservation public.reservations%rowtype;
begin
  if auth.role() is distinct from 'service_role' then
    if p_community_id not in (select public.auth_community_ids()) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  select * into v_amenity from public.amenities
    where id = p_amenity_id and community_id = p_community_id;
  if not found then
    raise exception 'NOT_FOUND: área común no encontrada' using errcode = 'P0002';
  end if;

  v_is_staff := public.auth_has_role(p_community_id,
    array['org_admin', 'admin', 'staff']::public.member_role[]);
  if auth.role() is distinct from 'service_role' and not v_is_staff then
    if v_unit is null then
      select ur.unit_id into v_unit from public.unit_relations ur
        where ur.community_id = p_community_id and ur.person_id = v_person
        order by ur.created_at limit 1;
    end if;
    if v_unit is null or v_unit not in (select public.auth_unit_ids(p_community_id)) then
      raise exception 'FORBIDDEN: la unidad no te pertenece' using errcode = '42501';
    end if;
  elsif v_unit is null then
    select ur.unit_id into v_unit from public.unit_relations ur
      where ur.community_id = p_community_id and ur.person_id = v_person
      order by ur.created_at limit 1;
  end if;

  v_today := (now() at time zone 'America/Panama')::date;
  if p_date < v_today then
    raise exception 'VALIDATION_ERROR: no se puede reservar en el pasado' using errcode = '22023';
  end if;
  if p_start_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' or p_end_time !~ '^([01][0-9]|2[0-3]):[0-5][0-9]$' then
    raise exception 'VALIDATION_ERROR: formato de hora inválido (HH:MM)' using errcode = '22023';
  end if;
  v_start_min := substring(p_start_time, 1, 2)::integer * 60 + substring(p_start_time, 4, 2)::integer;
  v_end_min := substring(p_end_time, 1, 2)::integer * 60 + substring(p_end_time, 4, 2)::integer;
  if v_end_min <= v_start_min then
    raise exception 'VALIDATION_ERROR: la hora de fin debe ser mayor a la de inicio' using errcode = '22023';
  end if;
  if v_end_min - v_start_min > v_amenity.max_hours * 60 then
    raise exception 'VALIDATION_ERROR: la reserva supera el máximo de % horas', v_amenity.max_hours
      using errcode = '22023';
  end if;
  if v_start_min < v_amenity.open_hour * 60 or v_end_min > v_amenity.close_hour * 60 then
    raise exception 'VALIDATION_ERROR: fuera del horario de %:00 a %:00', v_amenity.open_hour, v_amenity.close_hour
      using errcode = '22023';
  end if;
  if ((p_date + p_start_time::time) at time zone 'America/Panama')
      < now() + make_interval(hours => v_amenity.advance_hours) then
    raise exception 'VALIDATION_ERROR: se requiere % de anticipación', v_amenity.advance_hours
      using errcode = '22023';
  end if;

  if v_unit is not null and exists (
    select 1 from public.charges c
    where c.community_id = p_community_id and c.unit_id = v_unit
      and c.status in ('open', 'partial') and c.due_date < v_today
      and c.amount_cents - coalesce((
        select sum(pa.amount_cents) from public.payment_allocations pa
        where pa.charge_id = c.id and pa.community_id = c.community_id
      ), 0) > 0
  ) then
    raise exception 'DOMAIN_RULE: la unidad tiene cargos vencidos; ponte al día para reservar'
      using errcode = '23514';
  end if;

  if exists (
    select 1 from public.reservations r
    where r.community_id = p_community_id and r.amenity_id = p_amenity_id
      and r.reservation_date = p_date and r.status <> 'cancelled'
      and r.start_time < p_end_time and r.end_time > p_start_time
  ) then
    raise exception 'DOMAIN_RULE: el área no está disponible en ese horario' using errcode = '23514';
  end if;

  v_fee := v_amenity.fee_cents;
  if v_fee > 0 and v_unit is null then
    raise exception 'VALIDATION_ERROR: se requiere una unidad para reservas con tarifa' using errcode = '22023';
  end if;
  v_status := case when v_fee > 0 then 'pending_payment' else 'confirmed' end;

  insert into public.reservations (community_id, amenity_id, unit_id, person_id, reservation_date,
      start_time, end_time, status, total_cents, confirmed_at)
  values (p_community_id, p_amenity_id, v_unit, v_person, p_date, p_start_time, p_end_time, v_status,
      v_fee, case when v_status = 'confirmed' then now() else null end)
  returning * into v_reservation;
  v_reservation_id := v_reservation.id;

  if v_fee > 0 then
    v_folio := 'C-' || to_char(v_today, 'YYYYMM') || '-'
      || lpad(nextval('public.charge_folio_seq')::text, 5, '0');
    insert into public.charges (community_id, unit_id, folio, kind, description, amount_cents, due_date,
        status, source_key)
    values (p_community_id, v_unit, v_folio, 'service',
      left('Reserva ' || v_amenity.name || ' ' || p_date::text || ' ' || p_start_time, 200),
      v_fee, v_today, 'open', 'reservation:' || v_reservation_id::text)
    returning id into v_charge_id;

    v_income_acc := public.ledger_account_id(p_community_id, '4400');
    if v_income_acc is null then
      insert into public.ledger_accounts (community_id, code, name, type, is_reserve)
      values (p_community_id, '4400', 'Ingresos por reservas de áreas comunes', 'income', false)
      on conflict (community_id, code) do nothing;
      v_income_acc := public.ledger_account_id(p_community_id, '4400');
    end if;

    insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
    values (p_community_id, 'charge', 'reservation_charge:' || v_reservation_id::text, auth.uid(),
      jsonb_build_object('reservation_id', v_reservation_id, 'amenity', v_amenity.name))
    returning id into v_txn;
    insert into public.ledger_entries (transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo)
    values
      (v_txn, p_community_id, public.ledger_account_id(p_community_id, '1100'), v_unit, v_fee, 0,
        left('Reserva ' || v_amenity.name || ' ' || p_date::text, 200)),
      (v_txn, p_community_id, v_income_acc, null, 0, v_fee, 'Ingreso por reserva');

    update public.reservations set charge_id = v_charge_id where id = v_reservation_id;
  end if;

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (p_community_id, case when v_person is null then 'system' else 'user' end,
    coalesce(v_person::text, 'system'), 'reservation.created', 'reservation', v_reservation_id::text,
    jsonb_build_object('status', v_status, 'total_cents', v_fee),
    jsonb_build_object('amenity', v_amenity.name, 'date', p_date, 'start', p_start_time, 'end', p_end_time));

  return jsonb_build_object('reservation_id', v_reservation_id, 'status', v_status,
    'total_cents', v_fee, 'charge_id', v_charge_id, 'amenity_name', v_amenity.name,
    'date', p_date, 'start_time', p_start_time, 'end_time', p_end_time);
end;
$$;

create or replace function public.cancel_reservation(p_reservation_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_res public.reservations%rowtype;
  v_amenity public.amenities%rowtype;
  v_charge public.charges%rowtype;
  v_person uuid;
  v_start_ts timestamptz;
  v_paid bigint := 0;
  v_unpaid bigint := 0;
  v_refund bigint := 0;
  v_txn uuid;
  v_credit_acc uuid;
begin
  select * into v_res from public.reservations where id = p_reservation_id for update;
  if not found then
    raise exception 'NOT_FOUND: reserva no encontrada' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_res.community_id, array['org_admin', 'admin', 'staff']::public.member_role[])
      and (v_res.unit_id is null or v_res.unit_id not in (select public.auth_unit_ids(v_res.community_id))) then
      raise exception 'FORBIDDEN: la reserva no te pertenece' using errcode = '42501';
    end if;
    v_person := public.auth_person_id();
  end if;
  if v_res.status not in ('confirmed', 'pending_payment') then
    raise exception 'CONFLICT: la reserva no se puede cancelar en su estado actual' using errcode = 'P0001';
  end if;

  select * into v_amenity from public.amenities where id = v_res.amenity_id and community_id = v_res.community_id;
  v_start_ts := (v_res.reservation_date + v_res.start_time::time) at time zone 'America/Panama';
  if now() > v_start_ts - make_interval(hours => v_amenity.cancellation_hours) then
    raise exception 'DOMAIN_RULE: fuera del plazo de cancelación (% h antes)', v_amenity.cancellation_hours
      using errcode = '23514';
  end if;

  if v_res.charge_id is not null then
    select * into v_charge from public.charges where id = v_res.charge_id for update;
    select coalesce(sum(pa.amount_cents), 0) into v_paid
      from public.payment_allocations pa
      join public.payments p on p.id = pa.payment_id and p.community_id = pa.community_id
      where pa.charge_id = v_charge.id and pa.community_id = v_charge.community_id
        and p.status = 'succeeded';
    v_unpaid := greatest(v_charge.amount_cents - v_paid, 0);
    select id into v_credit_acc from public.ledger_accounts
      where community_id = v_charge.community_id and code = '4400';

    if v_unpaid > 0 then
      insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
      values (v_charge.community_id, 'credit_note', 'reservation_void:' || v_res.id::text, auth.uid(),
        jsonb_build_object('reservation_id', v_res.id))
      returning id into v_txn;
      insert into public.ledger_entries (transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo)
      values
        (v_txn, v_charge.community_id, v_credit_acc, null, v_unpaid, 0, 'Anulación cargo reserva'),
        (v_txn, v_charge.community_id, public.ledger_account_id(v_charge.community_id, '1100'), v_res.unit_id, 0, v_unpaid, 'Anulación reserva');
      update public.charges set status = 'void' where id = v_charge.id;
    end if;

    if v_paid > 0 and v_amenity.refund_policy = 'credit' then
      v_refund := (v_paid * v_amenity.refund_pct_bps) / 10000;
      if v_refund > 0 then
        insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
        values (v_charge.community_id, 'credit_note', 'reservation_refund:' || v_res.id::text, auth.uid(),
          jsonb_build_object('reservation_id', v_res.id, 'refund_cents', v_refund))
        returning id into v_txn;
        insert into public.ledger_entries (transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo)
        values
          (v_txn, v_charge.community_id, v_credit_acc, null, v_refund, 0, 'Devolución reserva'),
          (v_txn, v_charge.community_id, public.ledger_account_id(v_charge.community_id, '1100'), v_res.unit_id, 0, v_refund, 'Saldo a favor por cancelación de reserva');
      end if;
    end if;
  end if;

  update public.reservations
    set status = 'cancelled', cancelled_at = now(), refund_cents = v_refund
    where id = v_res.id;

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (v_res.community_id, case when v_person is null then 'system' else 'user' end,
    coalesce(v_person::text, 'system'), 'reservation.cancelled', 'reservation', v_res.id::text,
    jsonb_build_object('refund_cents', v_refund, 'charge_voided', v_unpaid > 0),
    jsonb_build_object('amenity', v_amenity.name, 'date', v_res.reservation_date));

  return jsonb_build_object('reservation_id', v_res.id, 'status', 'cancelled', 'refund_cents', v_refund,
    'charge_voided', v_unpaid > 0);
end;
$$;

create or replace function public.sync_reservation_payments(p_community_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec record;
  v_count integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(p_community_id, array['org_admin', 'admin', 'staff']::public.member_role[]) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  for v_rec in
    select r.id, r.community_id, r.amenity_id
    from public.reservations r
    join public.charges c on c.id = r.charge_id and c.community_id = r.community_id
    where r.community_id = p_community_id and r.status = 'pending_payment' and c.status = 'paid'
    for update of r
  loop
    update public.reservations set status = 'confirmed', confirmed_at = now() where id = v_rec.id;
    insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after)
    values (p_community_id, 'system', 'payment-sync', 'reservation.confirmed', 'reservation', v_rec.id::text,
      jsonb_build_object('status', 'confirmed'));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs · Comunicados y eventos
-- ---------------------------------------------------------------------------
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

create or replace function public.mark_announcement_read(p_announcement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ann public.announcements%rowtype;
  v_person uuid := public.auth_person_id();
  v_read_at timestamptz;
  v_existing timestamptz;
begin
  select * into v_ann from public.announcements where id = p_announcement_id;
  if not found then
    raise exception 'NOT_FOUND: comunicado no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if v_ann.community_id not in (select public.auth_community_ids()) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if v_ann.status <> 'published' then
    raise exception 'CONFLICT: el comunicado no está publicado' using errcode = 'P0001';
  end if;
  select read_at into v_existing from public.announcement_reads
    where announcement_id = p_announcement_id and person_id = v_person;
  if v_existing is not null then
    return jsonb_build_object('announcement_id', p_announcement_id, 'read_at', v_existing, 'already_read', true);
  end if;
  insert into public.announcement_reads (community_id, announcement_id, person_id)
  values (v_ann.community_id, p_announcement_id, v_person)
  on conflict (announcement_id, person_id) do nothing
  returning read_at into v_read_at;
  if v_read_at is null then
    select read_at into v_read_at from public.announcement_reads
      where announcement_id = p_announcement_id and person_id = v_person;
    return jsonb_build_object('announcement_id', p_announcement_id, 'read_at', v_read_at, 'already_read', true);
  end if;
  return jsonb_build_object('announcement_id', p_announcement_id, 'read_at', v_read_at, 'already_read', false);
end;
$$;

create or replace function public.announcement_read_stats(p_announcement_id uuid)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_ann public.announcements%rowtype;
  v_total integer;
  v_readers integer;
  v_read_units integer;
  v_towers jsonb;
begin
  select * into v_ann from public.announcements where id = p_announcement_id;
  if not found then
    raise exception 'NOT_FOUND: comunicado no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_ann.community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  select count(*) into v_total from public.units
    where community_id = v_ann.community_id and status = 'active';
  select count(*) into v_readers from public.announcement_reads
    where announcement_id = p_announcement_id;
  select count(distinct u.id) into v_read_units
    from public.announcement_reads r
    join public.unit_relations ur on ur.person_id = r.person_id and ur.community_id = r.community_id
    join public.units u on u.id = ur.unit_id and u.community_id = r.community_id
    where r.announcement_id = p_announcement_id;

  select coalesce(jsonb_agg(jsonb_build_object(
      'tower', t.name,
      'units', coalesce(agg.units, 0),
      'read_units', coalesce(agg.read_units, 0),
      'pct_bps', case when coalesce(agg.units, 0) > 0
        then round(agg.read_units::numeric * 10000 / agg.units)::integer else 0 end
    ) order by t.name), '[]'::jsonb)
    into v_towers
  from (
    select u.tower_id, count(*) as units,
      count(*) filter (where exists (
        select 1 from public.announcement_reads r
        join public.unit_relations ur on ur.person_id = r.person_id and ur.community_id = r.community_id
        where r.announcement_id = p_announcement_id and ur.unit_id = u.id
      )) as read_units
    from public.units u
    where u.community_id = v_ann.community_id and u.status = 'active'
    group by u.tower_id
  ) agg
  left join public.towers t on t.id = agg.tower_id and t.community_id = v_ann.community_id;

  return jsonb_build_object(
    'announcement_id', p_announcement_id,
    'total_units', v_total,
    'readers', v_readers,
    'read_units', v_read_units,
    'read_pct_bps', case when v_total > 0 then round(v_read_units::numeric * 10000 / v_total)::integer else 0 end,
    'by_tower', v_towers
  );
end;
$$;

create or replace function public.rsvp_event(p_event_id uuid, p_response text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_event public.events%rowtype;
  v_person uuid := public.auth_person_id();
  v_unit uuid;
  v_rsvp_id uuid;
begin
  select * into v_event from public.events where id = p_event_id;
  if not found then
    raise exception 'NOT_FOUND: evento no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if v_event.community_id not in (select public.auth_community_ids()) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if v_event.status <> 'published' then
    raise exception 'CONFLICT: el evento no está publicado' using errcode = 'P0001';
  end if;
  if p_response not in ('going', 'not_going') then
    raise exception 'VALIDATION_ERROR: respuesta inválida' using errcode = '22023';
  end if;
  select ur.unit_id into v_unit from public.unit_relations ur
    where ur.community_id = v_event.community_id and ur.person_id = v_person
    order by ur.created_at limit 1;

  insert into public.event_rsvps (community_id, event_id, person_id, unit_id, response)
  values (v_event.community_id, p_event_id, v_person, v_unit, p_response)
  on conflict (event_id, person_id)
  do update set response = excluded.response, unit_id = excluded.unit_id, updated_at = now()
  returning id into v_rsvp_id;

  return jsonb_build_object('event_id', p_event_id, 'rsvp_id', v_rsvp_id, 'response', p_response);
end;
$$;

-- ---------------------------------------------------------------------------
-- RPCs · Facturación electrónica
-- ---------------------------------------------------------------------------
create or replace function public.next_fiscal_number()
returns text
language sql
security definer
set search_path = ''
as $$
  select 'FE-' || lpad(nextval('public.fiscal_invoice_seq')::text, 8, '0')
$$;

create or replace function public.sync_fiscal_invoice_payments(p_community_id uuid)
returns integer
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rec record;
  v_count integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(p_community_id, array['org_admin', 'admin', 'staff']::public.member_role[]) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  for v_rec in
    update public.fiscal_invoices fi
      set paid_at = now()
      from public.charges c
      where fi.community_id = p_community_id and fi.doc_type = 'invoice'
        and fi.status = 'authorized' and fi.paid_at is null
        and c.id = fi.charge_id and c.community_id = fi.community_id and c.status = 'paid'
      returning fi.id, fi.invoice_number
  loop
    insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after)
    values (p_community_id, 'system', 'payment-sync', 'fiscal.invoice_paid', 'fiscal_invoice',
      v_rec.id::text, jsonb_build_object('invoice_number', v_rec.invoice_number));
    v_count := v_count + 1;
  end loop;
  return v_count;
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS de las tablas nuevas / extendidas
-- ---------------------------------------------------------------------------
alter table public.ticket_events enable row level security;
alter table public.announcement_reads enable row level security;
alter table public.events enable row level security;
alter table public.event_rsvps enable row level security;
alter table public.notifications enable row level security;
alter table public.fiscal_settings enable row level security;
alter table public.fiscal_invoices enable row level security;

create policy ticket_events_select_scoped on public.ticket_events for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or exists (
        select 1 from public.tickets t
        where t.id = ticket_events.ticket_id
          and t.community_id = ticket_events.community_id
          and (t.person_id = public.auth_person_id()
            or t.unit_id in (select public.auth_unit_ids(ticket_events.community_id)))
      )
    )
  );

create policy announcement_reads_select_scoped on public.announcement_reads for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or person_id = public.auth_person_id()
    )
  );

create policy events_select_scoped on public.events for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      status = 'published'
      or public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
    )
  );
create policy events_write_staff on public.events for all to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy event_rsvps_select_scoped on public.event_rsvps for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or person_id = public.auth_person_id()
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

create policy notifications_select_scoped on public.notifications for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or person_id = public.auth_person_id()
    )
  );
create policy notifications_update_own on public.notifications for update to authenticated
  using (person_id = public.auth_person_id())
  with check (person_id = public.auth_person_id());

create policy fiscal_settings_select_staff on public.fiscal_settings for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy fiscal_settings_write_admin on public.fiscal_settings for all to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]))
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin']::public.member_role[]));

create policy fiscal_invoices_select_scoped on public.fiscal_invoices for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

-- Comunicados: los borradores solo staff/junta; publicados todos (política 0009 se mantiene).

-- Permisos de ejecución de las RPC nuevas
revoke execute on function public.create_ticket(uuid, uuid, uuid, text, text, text, text) from public, anon;
revoke execute on function public.ticket_change_status(uuid, text, text, boolean) from public, anon;
revoke execute on function public.submit_ticket_survey(uuid, integer, text) from public, anon;
revoke execute on function public.book_reservation(uuid, uuid, uuid, date, text, text, uuid) from public, anon;
revoke execute on function public.cancel_reservation(uuid) from public, anon;
revoke execute on function public.sync_reservation_payments(uuid) from public, anon;
revoke execute on function public.mark_announcement_read(uuid) from public, anon;
revoke execute on function public.announcement_read_stats(uuid) from public, anon;
revoke execute on function public.rsvp_event(uuid, text) from public, anon;
revoke execute on function public.next_fiscal_number() from public, anon;
revoke execute on function public.sync_fiscal_invoice_payments(uuid) from public, anon;

grant execute on function public.create_ticket(uuid, uuid, uuid, text, text, text, text) to authenticated, service_role;
grant execute on function public.ticket_change_status(uuid, text, text, boolean) to authenticated, service_role;
grant execute on function public.submit_ticket_survey(uuid, integer, text) to authenticated, service_role;
grant execute on function public.book_reservation(uuid, uuid, uuid, date, text, text, uuid) to authenticated, service_role;
grant execute on function public.cancel_reservation(uuid) to authenticated, service_role;
grant execute on function public.sync_reservation_payments(uuid) to authenticated, service_role;
grant execute on function public.mark_announcement_read(uuid) to authenticated, service_role;
grant execute on function public.announcement_read_stats(uuid) to authenticated, service_role;
grant execute on function public.rsvp_event(uuid, text) to authenticated, service_role;
grant execute on function public.next_fiscal_number() to authenticated, service_role;
grant execute on function public.sync_fiscal_invoice_payments(uuid) to authenticated, service_role;

-- 0009 — US5/US6: runtime de agentes (conversaciones, acciones con aprobación,
-- conocimiento con pgvector, uso/créditos de IA) + soporte mínimo de PQRS,
-- reservas de áreas comunes y comunicados que consumen las herramientas.

create extension if not exists vector with schema extensions;

-- Persona del usuario autenticado (helper para autoría en acciones de agente).
create or replace function public.auth_person_id()
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.people where auth_user_id = auth.uid() limit 1
$$;

revoke execute on function public.auth_person_id() from public, anon;
grant execute on function public.auth_person_id() to authenticated, service_role;

create sequence if not exists public.ticket_folio_seq;

-- ---------------------------------------------------------------------------
-- Conversaciones y mensajes
-- ---------------------------------------------------------------------------
create table public.conversations (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  channel text not null check (channel in ('whatsapp', 'pwa', 'admin_web')),
  person_id uuid references public.people(id) on delete set null,
  phone_e164 text,
  status text not null default 'open' check (status in ('open', 'handoff', 'closed')),
  verified_at timestamptz,
  verification_code_hash text,
  verification_expires_at timestamptz,
  verification_attempts integer not null default 0,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now()
);

create index conversations_community_idx on public.conversations (community_id, created_at desc);
create index conversations_phone_idx on public.conversations (community_id, phone_e164);

create table public.messages (
  id uuid primary key default gen_random_uuid(),
  conversation_id uuid not null references public.conversations(id) on delete cascade,
  community_id uuid not null references public.communities(id) on delete cascade,
  role text not null check (role in ('user', 'assistant', 'tool', 'system')),
  content text,
  tool_name text,
  tool_calls jsonb,
  created_at timestamptz not null default now()
);

create index messages_conversation_idx on public.messages (conversation_id, created_at);

-- ---------------------------------------------------------------------------
-- Acciones propuestas por agentes (aprobación humana de un solo uso, 15 min)
-- ---------------------------------------------------------------------------
create table public.agent_actions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  tool_name text not null check (length(trim(tool_name)) > 0),
  risk text not null check (risk in ('money', 'publish')),
  args jsonb not null default '{}'::jsonb,
  summary text not null,
  status text not null default 'pending_approval'
    check (status in ('pending_approval', 'approved', 'rejected', 'executed', 'failed', 'expired')),
  requested_by_person_id uuid references public.people(id) on delete set null,
  requested_by_role text,
  model text,
  prompt_version text,
  decided_by_person_id uuid references public.people(id) on delete set null,
  decided_at timestamptz,
  expires_at timestamptz not null,
  result jsonb,
  error text,
  created_at timestamptz not null default now()
);

create index agent_actions_community_idx on public.agent_actions (community_id, created_at desc);
create index agent_actions_status_idx on public.agent_actions (community_id, status);

-- ---------------------------------------------------------------------------
-- Conocimiento de la PH (RAG) con índice vectorial (pgvector, 64 dims hash)
-- ---------------------------------------------------------------------------
create table public.knowledge_documents (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  version text not null default '1' check (length(trim(version)) > 0),
  page_count integer not null default 1 check (page_count >= 1),
  created_by_person_id uuid references public.people(id) on delete set null,
  created_at timestamptz not null default now(),
  unique (id, community_id),
  unique (community_id, title, version)
);

create table public.knowledge_chunks (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  document_id uuid not null,
  page integer not null default 1 check (page >= 1),
  chunk_index integer not null default 0 check (chunk_index >= 0),
  content text not null check (length(trim(content)) > 0),
  embedding extensions.vector(64) not null,
  created_at timestamptz not null default now(),
  foreign key (document_id, community_id)
    references public.knowledge_documents(id, community_id) on delete cascade
);

create index knowledge_chunks_community_idx on public.knowledge_chunks (community_id);
create index knowledge_chunks_embedding_idx
  on public.knowledge_chunks using hnsw (embedding extensions.vector_cosine_ops);

create table public.knowledge_gaps (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  question text not null check (length(trim(question)) > 0),
  created_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Medición de IA y ajustes por PH (pausa / crédito mensual)
-- ---------------------------------------------------------------------------
create table public.ai_usage (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  agent text not null check (length(trim(agent)) > 0),
  model text not null,
  prompt_version text,
  prompt_tokens integer not null default 0 check (prompt_tokens >= 0),
  completion_tokens integer not null default 0 check (completion_tokens >= 0),
  cost_micros bigint not null default 0 check (cost_micros >= 0),
  credits_cents integer not null default 0 check (credits_cents >= 0),
  latency_ms integer not null default 0 check (latency_ms >= 0),
  created_at timestamptz not null default now()
);

create index ai_usage_community_idx on public.ai_usage (community_id, created_at desc);

create table public.community_ai_settings (
  community_id uuid primary key references public.communities(id) on delete cascade,
  paused boolean not null default false,
  monthly_credit_cents integer not null default 1500 check (monthly_credit_cents >= 0),
  updated_at timestamptz not null default now()
);

-- ---------------------------------------------------------------------------
-- Handoffs, borradores de gasto, PQRS, reservas y comunicados (US5/US6)
-- ---------------------------------------------------------------------------
create table public.handoffs (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  conversation_id uuid references public.conversations(id) on delete set null,
  person_id uuid references public.people(id) on delete set null,
  reason text not null,
  summary text not null,
  status text not null default 'open' check (status in ('open', 'closed')),
  created_at timestamptz not null default now(),
  closed_at timestamptz
);

create index handoffs_community_idx on public.handoffs (community_id, created_at desc);

create table public.expense_drafts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  status text not null default 'draft' check (status in ('draft', 'posted', 'rejected')),
  vendor text not null,
  expense_date date not null,
  amount_cents bigint not null check (amount_cents > 0),
  tax_cents bigint not null default 0 check (tax_cents >= 0),
  currency text not null default 'USD' check (currency in ('USD', 'PAB')),
  category text not null default 'General',
  confidence_pct integer not null default 0 check (confidence_pct between 0 and 100),
  source_text text,
  media_url text,
  created_by_person_id uuid references public.people(id) on delete set null,
  posted_transaction_id uuid,
  decided_by_person_id uuid references public.people(id) on delete set null,
  decided_at timestamptz,
  created_at timestamptz not null default now()
);

create index expense_drafts_community_idx on public.expense_drafts (community_id, created_at desc);

create table public.tickets (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  unit_id uuid,
  person_id uuid references public.people(id) on delete set null,
  folio text not null check (length(trim(folio)) > 0),
  category text not null default 'general',
  description text not null check (length(trim(description)) > 0),
  media_url text,
  status text not null default 'open' check (status in ('open', 'in_progress', 'resolved', 'closed')),
  sla_due_at timestamptz,
  created_at timestamptz not null default now(),
  unique (community_id, folio),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete set null
);

create table public.amenities (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  name text not null check (length(trim(name)) > 0),
  capacity integer not null default 20 check (capacity > 0),
  fee_cents bigint not null default 0 check (fee_cents >= 0),
  open_hour integer not null default 8 check (open_hour between 0 and 23),
  close_hour integer not null default 22 check (close_hour between 1 and 24),
  created_at timestamptz not null default now(),
  unique (id, community_id),
  unique (community_id, name)
);

create table public.reservations (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  amenity_id uuid not null,
  unit_id uuid,
  person_id uuid references public.people(id) on delete set null,
  reservation_date date not null,
  start_time text not null check (start_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  end_time text not null check (end_time ~ '^([01][0-9]|2[0-3]):[0-5][0-9]$'),
  status text not null default 'confirmed'
    check (status in ('confirmed', 'pending_payment', 'cancelled')),
  total_cents bigint not null default 0 check (total_cents >= 0),
  created_at timestamptz not null default now(),
  check (end_time > start_time),
  unique (amenity_id, reservation_date, start_time),
  foreign key (amenity_id, community_id) references public.amenities(id, community_id) on delete cascade,
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete set null
);

create index reservations_amenity_date_idx on public.reservations (community_id, amenity_id, reservation_date);

create table public.announcements (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete cascade,
  title text not null check (length(trim(title)) > 0),
  body text not null check (length(trim(body)) > 0),
  status text not null default 'draft' check (status in ('draft', 'published')),
  created_by_person_id uuid references public.people(id) on delete set null,
  published_at timestamptz,
  created_at timestamptz not null default now()
);

create index announcements_community_idx on public.announcements (community_id, created_at desc);

-- Valores por defecto de agentes para cada PH (nuevas y existentes).
create or replace function public.seed_community_agent_defaults()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.community_ai_settings (community_id) values (new.id) on conflict do nothing;
  insert into public.amenities (community_id, name) values (new.id, 'Salón de eventos')
    on conflict (community_id, name) do nothing;
  return new;
end;
$$;

drop trigger if exists communities_seed_agent_defaults on public.communities;
create trigger communities_seed_agent_defaults
  after insert on public.communities
  for each row execute function public.seed_community_agent_defaults();

insert into public.community_ai_settings (community_id)
  select id from public.communities on conflict do nothing;
insert into public.amenities (community_id, name)
  select id, 'Salón de eventos' from public.communities on conflict (community_id, name) do nothing;

-- ---------------------------------------------------------------------------
-- RPCs de aprobación y ejecución
-- ---------------------------------------------------------------------------
create or replace function public.approve_agent_action(p_action_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action public.agent_actions%rowtype;
  v_person uuid;
begin
  select * into v_action from public.agent_actions where id = p_action_id for update;
  if not found then
    raise exception 'NOT_FOUND: acción no encontrada' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_action.community_id, array['org_admin', 'admin']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo un administrador puede aprobar esta acción' using errcode = '42501';
    end if;
    v_person := public.auth_person_id();
  end if;
  if v_action.status = 'approved' then
    return jsonb_build_object('id', v_action.id, 'status', v_action.status, 'community_id', v_action.community_id,
      'tool_name', v_action.tool_name, 'args', v_action.args, 'summary', v_action.summary,
      'conversation_id', v_action.conversation_id, 'requested_by_person_id', v_action.requested_by_person_id,
      'decided_by_person_id', v_action.decided_by_person_id, 'decided_at', v_action.decided_at,
      'expires_at', v_action.expires_at, 'result', v_action.result, 'error', v_action.error,
      'created_at', v_action.created_at, 'risk', v_action.risk);
  end if;
  if v_action.status <> 'pending_approval' then
    raise exception 'CONFLICT: la acción ya fue decidida' using errcode = 'P0001';
  end if;
  if v_action.expires_at <= now() then
    update public.agent_actions set status = 'expired', decided_at = now()
      where id = p_action_id returning * into v_action;
    return jsonb_build_object(
    'id', v_action.id, 'status', v_action.status, 'community_id', v_action.community_id,
    'tool_name', v_action.tool_name, 'args', v_action.args, 'summary', v_action.summary,
    'conversation_id', v_action.conversation_id, 'requested_by_person_id', v_action.requested_by_person_id,
    'decided_by_person_id', v_action.decided_by_person_id, 'decided_at', v_action.decided_at,
    'expires_at', v_action.expires_at, 'result', v_action.result, 'error', v_action.error,
    'created_at', v_action.created_at, 'risk', v_action.risk,
    'expired', true);
  end if;
  update public.agent_actions
    set status = 'approved', decided_by_person_id = v_person, decided_at = now()
    where id = p_action_id
    returning * into v_action;
  return jsonb_build_object('id', v_action.id, 'status', v_action.status, 'community_id', v_action.community_id,
    'tool_name', v_action.tool_name, 'args', v_action.args, 'summary', v_action.summary,
    'conversation_id', v_action.conversation_id, 'requested_by_person_id', v_action.requested_by_person_id,
    'decided_by_person_id', v_action.decided_by_person_id, 'decided_at', v_action.decided_at,
    'expires_at', v_action.expires_at, 'result', v_action.result, 'error', v_action.error,
    'created_at', v_action.created_at, 'risk', v_action.risk);
end;
$$;

create or replace function public.reject_agent_action(p_action_id uuid, p_reason text default null)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action public.agent_actions%rowtype;
  v_person uuid;
begin
  select * into v_action from public.agent_actions where id = p_action_id for update;
  if not found then
    raise exception 'NOT_FOUND: acción no encontrada' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_action.community_id, array['org_admin', 'admin']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo un administrador puede rechazar esta acción' using errcode = '42501';
    end if;
    v_person := public.auth_person_id();
  end if;
  if v_action.status <> 'pending_approval' then
    raise exception 'CONFLICT: la acción ya fue decidida' using errcode = 'P0001';
  end if;
  update public.agent_actions
    set status = 'rejected', decided_by_person_id = v_person, decided_at = now(),
        error = coalesce(nullif(trim(coalesce(p_reason, '')), ''), 'Rechazada por el aprobador')
    where id = p_action_id
    returning * into v_action;
  return jsonb_build_object('id', v_action.id, 'status', v_action.status, 'community_id', v_action.community_id,
    'tool_name', v_action.tool_name, 'args', v_action.args, 'summary', v_action.summary,
    'decided_by_person_id', v_action.decided_by_person_id, 'decided_at', v_action.decided_at,
    'error', v_action.error, 'expires_at', v_action.expires_at, 'result', v_action.result,
    'conversation_id', v_action.conversation_id, 'requested_by_person_id', v_action.requested_by_person_id,
    'created_at', v_action.created_at, 'risk', v_action.risk);
end;
$$;

create or replace function public.complete_agent_action(
  p_action_id uuid,
  p_result jsonb default '{}'::jsonb,
  p_error text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_action public.agent_actions%rowtype;
begin
  select * into v_action from public.agent_actions where id = p_action_id for update;
  if not found then
    raise exception 'NOT_FOUND: acción no encontrada' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_action.community_id, array['org_admin', 'admin']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo un administrador puede cerrar esta acción' using errcode = '42501';
    end if;
  end if;
  if v_action.status in ('executed', 'failed') then
    return jsonb_build_object('id', v_action.id, 'status', v_action.status, 'result', v_action.result, 'error', v_action.error);
  end if;
  if v_action.status <> 'approved' then
    raise exception 'CONFLICT: la acción no está aprobada' using errcode = 'P0001';
  end if;
  update public.agent_actions
    set status = case when p_error is null then 'executed' else 'failed' end,
        result = coalesce(p_result, '{}'::jsonb),
        error = p_error
    where id = p_action_id
    returning * into v_action;
  return jsonb_build_object('id', v_action.id, 'status', v_action.status, 'result', v_action.result, 'error', v_action.error);
end;
$$;

-- Registra el gasto de un borrador en el libro mayor (D 5000 / C 1010), idempotente.
create or replace function public.post_expense_from_draft(p_draft_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_draft public.expense_drafts%rowtype;
  v_txn uuid;
  v_existing uuid;
  v_expense_acc uuid;
  v_bank_acc uuid;
  v_person uuid;
  v_key text;
begin
  select * into v_draft from public.expense_drafts where id = p_draft_id for update;
  if not found then
    raise exception 'NOT_FOUND: borrador no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_draft.community_id, array['org_admin', 'admin']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo un administrador puede confirmar gastos' using errcode = '42501';
    end if;
    v_person := public.auth_person_id();
  end if;
  if v_draft.status = 'posted' and v_draft.posted_transaction_id is not null then
    return jsonb_build_object('draft_id', v_draft.id, 'transaction_id', v_draft.posted_transaction_id,
      'already_posted', true);
  end if;
  if v_draft.status <> 'draft' then
    raise exception 'CONFLICT: el borrador no está pendiente' using errcode = 'P0001';
  end if;
  if v_draft.amount_cents <= 0 then
    raise exception 'VALIDATION_ERROR: monto inválido' using errcode = '22023';
  end if;

  select id into v_expense_acc from public.ledger_accounts
    where community_id = v_draft.community_id and code = '5000';
  select id into v_bank_acc from public.ledger_accounts
    where community_id = v_draft.community_id and code = '1010';
  if v_expense_acc is null or v_bank_acc is null then
    raise exception 'VALIDATION_ERROR: plan de cuentas incompleto' using errcode = '22023';
  end if;

  v_key := 'expense_draft:' || v_draft.id::text;
  select id into v_existing from public.ledger_transactions
    where community_id = v_draft.community_id and idempotency_key = v_key;
  if v_existing is null then
    insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
    values (v_draft.community_id, 'expense', v_key, auth.uid(),
      jsonb_build_object('expense_draft_id', v_draft.id, 'vendor', v_draft.vendor, 'category', v_draft.category))
    returning id into v_txn;
    insert into public.ledger_entries (transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo)
    values
      (v_txn, v_draft.community_id, v_expense_acc, null, v_draft.amount_cents, 0,
        left(coalesce(v_draft.vendor, 'Gasto') || ' · ' || coalesce(v_draft.category, 'General'), 200)),
      (v_txn, v_draft.community_id, v_bank_acc, null, 0, v_draft.amount_cents,
        'Pago ' || coalesce(v_draft.vendor, 'gasto'));
  else
    v_txn := v_existing;
  end if;

  update public.expense_drafts
    set status = 'posted', posted_transaction_id = v_txn,
        decided_by_person_id = coalesce(v_person, decided_by_person_id), decided_at = now()
    where id = v_draft.id;

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (v_draft.community_id, case when auth.uid() is null then 'system' else 'user' end,
    coalesce(auth.uid()::text, 'agent'), 'expense.posted', 'expense_draft', v_draft.id::text,
    jsonb_build_object('transaction_id', v_txn, 'amount_cents', v_draft.amount_cents, 'vendor', v_draft.vendor),
    jsonb_build_object('draft_id', v_draft.id, 'source', 'agent_approval'));

  return jsonb_build_object('draft_id', v_draft.id, 'transaction_id', v_txn);
end;
$$;

create or replace function public.publish_announcement(p_announcement_id uuid)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_ann public.announcements%rowtype;
begin
  select * into v_ann from public.announcements where id = p_announcement_id for update;
  if not found then
    raise exception 'NOT_FOUND: comunicado no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if not public.auth_has_role(v_ann.community_id, array['org_admin', 'admin']::public.member_role[]) then
      raise exception 'FORBIDDEN: solo un administrador puede publicar comunicados' using errcode = '42501';
    end if;
  end if;
  if v_ann.status = 'published' then
    return jsonb_build_object('announcement_id', v_ann.id, 'published_at', v_ann.published_at, 'already_published', true);
  end if;
  update public.announcements set status = 'published', published_at = now()
    where id = p_announcement_id returning * into v_ann;

  insert into public.audit_log (community_id, actor_type, actor_id, action, entity_type, entity_id, after, metadata)
  values (v_ann.community_id, case when auth.uid() is null then 'system' else 'user' end,
    coalesce(auth.uid()::text, 'agent'), 'announcement.published', 'announcement', v_ann.id::text,
    jsonb_build_object('title', v_ann.title), jsonb_build_object('source', 'agent_approval'));

  return jsonb_build_object('announcement_id', v_ann.id, 'published_at', v_ann.published_at);
end;
$$;

-- Búsqueda semántica filtrada por community_id (pgvector + coseno).
create or replace function public.search_knowledge_chunks(
  p_community_id uuid,
  p_embedding text,
  p_limit integer default 3
)
returns table (
  id uuid,
  document_id uuid,
  document_title text,
  version text,
  page integer,
  content text,
  distance double precision
)
language plpgsql
stable
security definer
set search_path = ''
as $$
begin
  if auth.role() is distinct from 'service_role' then
    if p_community_id is null or p_community_id not in (select public.auth_community_ids()) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  return query
  select kc.id,
         kc.document_id,
         kd.title,
         kd.version,
         kc.page,
         kc.content,
         (kc.embedding operator(extensions.<=>) (p_embedding::extensions.vector(64)))::double precision as distance
  from public.knowledge_chunks kc
  join public.knowledge_documents kd
    on kd.id = kc.document_id and kd.community_id = kc.community_id
  where kc.community_id = p_community_id
  order by kc.embedding operator(extensions.<=>) (p_embedding::extensions.vector(64))
  limit greatest(1, least(coalesce(p_limit, 3), 10));
end;
$$;

-- Crea un ticket PQRS con folio y SLA (usado por la herramienta create_ticket).
create or replace function public.agent_create_ticket(
  p_community_id uuid,
  p_unit_id uuid,
  p_person_id uuid,
  p_category text,
  p_description text,
  p_media_url text default null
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
  v_category text := coalesce(nullif(trim(coalesce(p_category, '')), ''), 'general');
begin
  if auth.role() is distinct from 'service_role' then
    if p_community_id not in (select public.auth_community_ids()) then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
    if p_unit_id is not null
      and not public.auth_has_role(p_community_id, array['org_admin', 'admin', 'staff']::public.member_role[])
      and p_unit_id not in (select public.auth_unit_ids(p_community_id)) then
      raise exception 'FORBIDDEN: la unidad no te pertenece' using errcode = '42501';
    end if;
  end if;
  if p_description is null or length(trim(p_description)) < 3 then
    raise exception 'VALIDATION_ERROR: descripción requerida' using errcode = '22023';
  end if;
  v_folio := 'PQRS-' || to_char(now() at time zone 'America/Panama', 'YYYYMM') || '-'
    || lpad(nextval('public.ticket_folio_seq')::text, 5, '0');
  v_sla := now() + case when v_category in ('ascensor', 'electricidad') then interval '24 hours' else interval '72 hours' end;

  insert into public.tickets (community_id, unit_id, person_id, folio, category, description, media_url, sla_due_at)
  values (p_community_id, p_unit_id, v_person, v_folio, v_category, left(trim(p_description), 1000), p_media_url, v_sla)
  returning id into v_id;

  return jsonb_build_object('ticket_id', v_id, 'tracking_code', v_folio, 'folio', v_folio,
    'status', 'open', 'sla_due_at', v_sla, 'category', v_category);
end;
$$;

-- ---------------------------------------------------------------------------
-- RLS — aislamiento por community_id (Art. I). Escrituras vía service_role/RPC.
-- ---------------------------------------------------------------------------
alter table public.conversations enable row level security;
alter table public.messages enable row level security;
alter table public.agent_actions enable row level security;
alter table public.knowledge_documents enable row level security;
alter table public.knowledge_chunks enable row level security;
alter table public.knowledge_gaps enable row level security;
alter table public.ai_usage enable row level security;
alter table public.community_ai_settings enable row level security;
alter table public.handoffs enable row level security;
alter table public.expense_drafts enable row level security;
alter table public.tickets enable row level security;
alter table public.amenities enable row level security;
alter table public.reservations enable row level security;
alter table public.announcements enable row level security;

-- Staff y junta leen todo lo de su PH.
create policy conversations_select_staff on public.conversations for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy messages_select_staff on public.messages for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy agent_actions_select_staff on public.agent_actions for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy ai_usage_select_staff on public.ai_usage for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy handoffs_select_staff on public.handoffs for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy handoffs_update_staff on public.handoffs for update to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));
create policy expense_drafts_select_staff on public.expense_drafts for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));
create policy knowledge_gaps_select_staff on public.knowledge_gaps for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy knowledge_gaps_insert_staff on public.knowledge_gaps for insert to authenticated
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- Conocimiento: staff/junta leen; admin/staff gestionan documentos y fragmentos.
create policy knowledge_documents_select_staff on public.knowledge_documents for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy knowledge_documents_write_staff on public.knowledge_documents for all to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));
create policy knowledge_chunks_select_staff on public.knowledge_chunks for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]));
create policy knowledge_chunks_write_staff on public.knowledge_chunks for all to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- Ajustes de IA: todos los miembros leen; admin/staff actualizan.
create policy community_ai_settings_select on public.community_ai_settings for select to authenticated
  using (community_id in (select public.auth_community_ids()));
create policy community_ai_settings_update on public.community_ai_settings for update to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- PQRS: staff/junta ven todo; el residente ve sus propios tickets (persona o unidad).
create policy tickets_select_scoped on public.tickets for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or person_id = public.auth_person_id()
      or unit_id in (select public.auth_unit_ids(community_id))
    ));

-- Áreas comunes: todos los miembros las leen; admin/staff las gestionan.
create policy amenities_select_member on public.amenities for select to authenticated
  using (community_id in (select public.auth_community_ids()));
create policy amenities_write_staff on public.amenities for all to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- Reservas: staff/junta ven todo; el residente ve las de su unidad o persona.
create policy reservations_select_scoped on public.reservations for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
      or person_id = public.auth_person_id()
      or unit_id in (select public.auth_unit_ids(community_id))
    ));

-- Comunicados: borradores solo staff/junta; publicados todos los miembros.
create policy announcements_select_scoped on public.announcements for select to authenticated
  using (community_id in (select public.auth_community_ids())
    and (
      status = 'published'
      or public.auth_has_role(community_id, array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[])
    ));
create policy announcements_write_staff on public.announcements for all to authenticated
  using (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (community_id in (select public.auth_community_ids())
    and public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

-- Permisos de ejecución
revoke execute on function public.approve_agent_action(uuid) from public, anon;
revoke execute on function public.reject_agent_action(uuid, text) from public, anon;
revoke execute on function public.complete_agent_action(uuid, jsonb, text) from public, anon;
revoke execute on function public.post_expense_from_draft(uuid) from public, anon;
revoke execute on function public.publish_announcement(uuid) from public, anon;
revoke execute on function public.search_knowledge_chunks(uuid, text, integer) from public, anon;
revoke execute on function public.agent_create_ticket(uuid, uuid, uuid, text, text, text) from public, anon;

grant execute on function public.approve_agent_action(uuid) to authenticated, service_role;
grant execute on function public.reject_agent_action(uuid, text) to authenticated, service_role;
grant execute on function public.complete_agent_action(uuid, jsonb, text) to authenticated, service_role;
grant execute on function public.post_expense_from_draft(uuid) to authenticated, service_role;
grant execute on function public.publish_announcement(uuid) to authenticated, service_role;
grant execute on function public.search_knowledge_chunks(uuid, text, integer) to authenticated, service_role;
grant execute on function public.agent_create_ticket(uuid, uuid, uuid, text, text, text) to authenticated, service_role;

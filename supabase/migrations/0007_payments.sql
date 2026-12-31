-- 0007 — US3: pagos en línea, webhooks PSP idempotentes, aplicación FIFO, recibos y conciliación
-- Reglas: dinero en centavos, un pago = un asiento balanceado, webhook duplicado = un solo pago.
-- Nota: la migración de pagos es 0007 porque 0006 ya se usó para facturación (US2).

create sequence if not exists public.receipt_folio_seq;

-- Cuenta de comisiones de PSP en el plan por defecto (idempotente).
create or replace function public.ensure_default_ledger_accounts(p_community_id uuid)
returns void
language plpgsql
security definer
set search_path = ''
as $$
begin
  insert into public.ledger_accounts (community_id, code, name, type, is_reserve)
  values
    (p_community_id, '1100', 'Cartera de unidades', 'asset', false),
    (p_community_id, '1010', 'Banco', 'asset', false),
    (p_community_id, '4000', 'Cuotas ordinarias', 'income', false),
    (p_community_id, '4010', 'Fondo para Imprevistos', 'income', true),
    (p_community_id, '4200', 'Cuotas extraordinarias', 'income', false),
    (p_community_id, '4300', 'Multas y recargos', 'income', false),
    (p_community_id, '5000', 'Gastos operativos', 'expense', false),
    (p_community_id, '5100', 'Comisiones de PSP', 'expense', false)
  on conflict (community_id, code) do nothing;
end;
$$;

revoke execute on function public.ensure_default_ledger_accounts(uuid) from public, anon, authenticated;

create table public.payment_intents (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  unit_id uuid not null,
  person_id uuid,
  provider text not null check (provider in ('yappy', 'paguelofacil', 'tilopay', 'ach', 'mock')),
  method text not null check (method in ('yappy', 'ach', 'card')),
  amount_cents bigint not null check (amount_cents > 0),
  fee_cents bigint not null default 0 check (fee_cents >= 0),
  fee_payer text not null default 'community' check (fee_payer in ('resident', 'community')),
  charge_cents bigint not null check (charge_cents > 0),
  net_cents bigint not null check (net_cents >= 0),
  currency text not null check (currency in ('USD', 'PAB')),
  status text not null default 'pending'
    check (status in ('pending', 'processing', 'succeeded', 'failed', 'expired', 'cancelled')),
  provider_ref text,
  checkout_url text,
  qr_data text,
  idempotency_key text not null,
  expires_at timestamptz not null,
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (community_id, idempotency_key),
  unique (id, community_id),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete restrict
);

create index payment_intents_unit_idx on public.payment_intents (community_id, unit_id, created_at desc);

create table public.payments (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  unit_id uuid not null,
  intent_id uuid,
  provider text not null check (provider in ('yappy', 'paguelofacil', 'tilopay', 'ach', 'mock', 'manual')),
  method text not null check (method in ('yappy', 'ach', 'card', 'cash', 'transfer')),
  provider_ref text not null check (length(trim(provider_ref)) > 0),
  amount_cents bigint not null check (amount_cents > 0),
  fee_cents bigint not null default 0 check (fee_cents >= 0),
  net_cents bigint not null check (net_cents >= 0),
  fee_payer text not null default 'community' check (fee_payer in ('resident', 'community')),
  charge_cents bigint not null check (charge_cents > 0),
  currency text not null check (currency in ('USD', 'PAB')),
  status text not null default 'succeeded' check (status in ('succeeded', 'refunded', 'chargeback')),
  paid_at timestamptz not null default now(),
  credit_cents bigint not null default 0 check (credit_cents >= 0),
  receipt_folio text not null,
  idempotency_key text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (community_id, idempotency_key),
  unique (community_id, provider_ref),
  unique (intent_id),
  unique (id, community_id),
  unique (community_id, receipt_folio),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete restrict,
  foreign key (intent_id, community_id) references public.payment_intents(id, community_id) on delete restrict
);

create index payments_unit_idx on public.payments (community_id, unit_id, paid_at desc);

create table public.payment_allocations (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null,
  payment_id uuid not null,
  charge_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  created_at timestamptz not null default now(),
  unique (payment_id, charge_id),
  foreign key (payment_id, community_id) references public.payments(id, community_id) on delete restrict,
  foreign key (charge_id, community_id) references public.charges(id, community_id) on delete restrict
);

create index payment_allocations_charge_idx on public.payment_allocations (charge_id);

create table public.psp_events (
  id uuid primary key default gen_random_uuid(),
  provider text not null,
  event_id text not null,
  type text not null default 'unknown',
  raw_body text not null,
  status text not null default 'received'
    check (status in ('received', 'processed', 'failed', 'amount_mismatch', 'ignored', 'duplicate')),
  error text,
  community_id uuid,
  processed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (provider, event_id)
);

create table public.receipts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  payment_id uuid not null,
  folio text not null,
  unit_id uuid not null,
  amount_cents bigint not null check (amount_cents > 0),
  method text not null,
  issued_at timestamptz not null default now(),
  metadata jsonb not null default '{}'::jsonb,
  unique (payment_id),
  unique (community_id, folio),
  foreign key (payment_id, community_id) references public.payments(id, community_id) on delete restrict,
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete restrict
);

create table public.bank_statements (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  file_name text not null default 'extracto.csv',
  row_count integer not null default 0,
  imported_by uuid,
  created_at timestamptz not null default now(),
  unique (id, community_id)
);

create table public.bank_transactions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  statement_id uuid not null,
  date date not null,
  description text not null check (length(trim(description)) > 0),
  amount_cents bigint not null check (amount_cents <> 0),
  reference text,
  match_status text not null default 'unmatched'
    check (match_status in ('unmatched', 'proposed', 'confirmed', 'ignored')),
  matched_payment_id uuid,
  confidence integer,
  reconciled_at timestamptz,
  reconciled_by uuid,
  created_at timestamptz not null default now(),
  foreign key (statement_id, community_id) references public.bank_statements(id, community_id) on delete cascade,
  foreign key (matched_payment_id, community_id) references public.payments(id, community_id) on delete restrict
);

create index bank_transactions_statement_idx on public.bank_transactions (statement_id);

-- Resumen de un pago (interno: solo lo llaman las RPC definer).
create or replace function public.payment_summary_json(p_payment_id uuid, p_replayed boolean)
returns jsonb
language sql
stable
security definer
set search_path = ''
as $$
  select jsonb_build_object(
    'payment_id', p.id,
    'status', p.status,
    'replayed', p_replayed,
    'unit_id', p.unit_id,
    'amount_cents', p.amount_cents,
    'fee_cents', p.fee_cents,
    'net_cents', p.net_cents,
    'charge_cents', p.charge_cents,
    'credit_cents', p.credit_cents,
    'receipt_id', r.id,
    'receipt_folio', p.receipt_folio,
    'unit_balance_cents', coalesce((
      select sum(e.debit_cents - e.credit_cents)
      from public.ledger_entries e
      where e.community_id = p.community_id and e.unit_id = p.unit_id
    ), 0),
    'allocations', coalesce((
      select jsonb_agg(jsonb_build_object(
        'charge_id', a.charge_id,
        'folio', c.folio,
        'description', c.description,
        'amount_cents', a.amount_cents
      ) order by a.created_at)
      from public.payment_allocations a
      join public.charges c on c.id = a.charge_id and c.community_id = a.community_id
      where a.payment_id = p.id
    ), '[]'::jsonb),
    'payment', to_jsonb(p) - 'idempotency_key'
  )
  from public.payments p
  left join public.receipts r on r.payment_id = p.id
  where p.id = p_payment_id
$$;

revoke execute on function public.payment_summary_json(uuid, boolean) from public, anon, authenticated;

-- 1) Crear intento de pago (idempotente por PH + idempotency_key).
create or replace function public.create_payment_intent(
  p_id uuid,
  p_community_id uuid,
  p_unit_id uuid,
  p_provider text,
  p_method text,
  p_amount_cents bigint,
  p_fee_cents bigint,
  p_fee_payer text,
  p_charge_cents bigint,
  p_net_cents bigint,
  p_currency text,
  p_provider_ref text,
  p_checkout_url text,
  p_qr_data text,
  p_idempotency_key text,
  p_expires_at timestamptz
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_uid uuid := auth.uid();
  v_existing public.payment_intents;
  v_person uuid;
begin
  if v_uid is null then
    raise exception 'AUTH_REQUIRED' using errcode = '42501';
  end if;
  if not public.auth_has_role(
      p_community_id,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
    and p_unit_id not in (select public.auth_unit_ids(p_community_id))
  then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_provider is null or p_provider not in ('yappy', 'paguelofacil', 'tilopay', 'ach', 'mock') then
    raise exception 'VALIDATION_ERROR: proveedor de pago inválido' using errcode = '22023';
  end if;
  if p_method is null or p_method not in ('yappy', 'ach', 'card') then
    raise exception 'VALIDATION_ERROR: método de pago inválido' using errcode = '22023';
  end if;
  if p_amount_cents is null or p_amount_cents <= 0 or p_charge_cents is null or p_charge_cents <= 0 then
    raise exception 'VALIDATION_ERROR: monto del intento inválido' using errcode = '22023';
  end if;
  if p_fee_payer is null or p_fee_payer not in ('community', 'resident') then
    raise exception 'VALIDATION_ERROR: fee_payer inválido' using errcode = '22023';
  end if;
  if p_currency is null or p_currency not in ('USD', 'PAB') then
    raise exception 'VALIDATION_ERROR: moneda inválida' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_idempotency_key, ''))) = 0 then
    raise exception 'VALIDATION_ERROR: idempotency_key requerido' using errcode = '22023';
  end if;
  if not exists (
    select 1 from public.units u where u.id = p_unit_id and u.community_id = p_community_id
  ) then
    raise exception 'NOT_FOUND: unidad no encontrada' using errcode = 'P0002';
  end if;

  select id into v_person from public.people where auth_user_id = v_uid;

  insert into public.payment_intents (
    id, community_id, unit_id, person_id, provider, method, amount_cents, fee_cents, fee_payer,
    charge_cents, net_cents, currency, status, provider_ref, checkout_url, qr_data,
    idempotency_key, expires_at
  )
  values (
    p_id, p_community_id, p_unit_id, v_person, p_provider, p_method, p_amount_cents, p_fee_cents,
    p_fee_payer, p_charge_cents, p_net_cents, p_currency, 'pending', p_provider_ref, p_checkout_url,
    p_qr_data, p_idempotency_key, p_expires_at
  )
  on conflict do nothing;

  select * into v_existing
  from public.payment_intents
  where community_id = p_community_id and idempotency_key = p_idempotency_key;

  return jsonb_build_object(
    'intent', to_jsonb(v_existing) - 'idempotency_key',
    'replayed', v_existing.id <> p_id
  );
end;
$$;

revoke execute on function public.create_payment_intent(
  uuid, uuid, uuid, text, text, bigint, bigint, text, bigint, bigint, text, text, text, text, text, timestamptz
) from public, anon;
grant execute on function public.create_payment_intent(
  uuid, uuid, uuid, text, text, bigint, bigint, text, bigint, bigint, text, text, text, text, text, timestamptz
) to authenticated;

-- 2) Aplicar pago: idempotente por clave y por referencia del PSP; aplicación FIFO
--    a los cargos más antiguos; asiento balanceado; recibo; auditoría.
create or replace function public.apply_payment(
  p_community_id uuid,
  p_intent_id uuid,
  p_unit_id uuid,
  p_provider text,
  p_method text,
  p_provider_ref text,
  p_amount_cents bigint,
  p_idempotency_key text,
  p_paid_at timestamptz default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.payment_intents;
  v_payment public.payments;
  v_unit_id uuid;
  v_currency text;
  v_fee bigint;
  v_net bigint;
  v_fee_payer text;
  v_charge bigint;
  v_amount bigint;
  v_left bigint;
  v_folio text;
  v_charge_row public.charges;
  v_paid bigint;
  v_take bigint;
  v_alloc jsonb := '[]'::jsonb;
  v_acct_bank uuid;
  v_acct_cartera uuid;
  v_acct_fee uuid;
  v_txn uuid;
  v_receipt_id uuid;
  v_paid_at timestamptz := coalesce(p_paid_at, now());
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  if length(trim(coalesce(p_idempotency_key, ''))) = 0 then
    raise exception 'VALIDATION_ERROR: idempotency_key requerido' using errcode = '22023';
  end if;
  if length(trim(coalesce(p_provider_ref, ''))) = 0 then
    raise exception 'VALIDATION_ERROR: referencia del PSP requerida' using errcode = '22023';
  end if;

  -- Idempotencia: misma clave o misma referencia del PSP → devolver el pago existente.
  select * into v_payment
  from public.payments
  where community_id = p_community_id and idempotency_key = p_idempotency_key;
  if v_payment.id is null then
    select * into v_payment
    from public.payments
    where community_id = p_community_id and provider_ref = p_provider_ref;
  end if;
  if v_payment.id is not null then
    return public.payment_summary_json(v_payment.id, true);
  end if;

  if p_intent_id is not null then
    select * into v_intent
    from public.payment_intents
    where id = p_intent_id and community_id = p_community_id
    for update;
    if v_intent.id is null then
      raise exception 'NOT_FOUND: intento de pago no encontrado' using errcode = 'P0002';
    end if;
    if v_intent.status = 'succeeded' then
      select * into v_payment from public.payments where intent_id = p_intent_id;
      if v_payment.id is not null then
        return public.payment_summary_json(v_payment.id, true);
      end if;
      raise exception 'CONFLICT: el intento ya fue pagado' using errcode = 'P0001';
    end if;
    if v_intent.status in ('expired', 'cancelled') then
      raise exception 'CONFLICT: el intento está %', v_intent.status using errcode = 'P0001';
    end if;
    if p_provider is distinct from v_intent.provider then
      raise exception 'VALIDATION_ERROR: el proveedor no coincide con el intento' using errcode = '22023';
    end if;
    if p_amount_cents is distinct from v_intent.charge_cents then
      raise exception 'AMOUNT_MISMATCH: el monto recibido (%) no coincide con el intento (%)',
        p_amount_cents, v_intent.charge_cents
        using errcode = '22023';
    end if;
    v_unit_id := v_intent.unit_id;
    v_currency := v_intent.currency;
    v_amount := v_intent.amount_cents;
    v_fee := v_intent.fee_cents;
    v_net := v_intent.net_cents;
    v_fee_payer := v_intent.fee_payer;
    v_charge := v_intent.charge_cents;
  else
    if p_provider is distinct from 'manual' or p_method is null or p_method not in ('cash', 'transfer') then
      raise exception 'VALIDATION_ERROR: pago sin intento solo para efectivo o transferencia'
        using errcode = '22023';
    end if;
    if p_unit_id is null or not exists (
      select 1 from public.units u
      where u.id = p_unit_id and u.community_id = p_community_id and u.status = 'active'
    ) then
      raise exception 'NOT_FOUND: unidad no encontrada' using errcode = 'P0002';
    end if;
    if p_amount_cents is null or p_amount_cents <= 0 then
      raise exception 'VALIDATION_ERROR: monto del pago inválido' using errcode = '22023';
    end if;
    select currency into v_currency from public.communities where id = p_community_id;
    v_unit_id := p_unit_id;
    v_amount := p_amount_cents;
    v_fee := 0;
    v_net := p_amount_cents;
    v_fee_payer := 'community';
    v_charge := p_amount_cents;
  end if;

  perform public.ensure_default_ledger_accounts(p_community_id);
  v_acct_bank := public.ledger_account_id(p_community_id, '1010');
  v_acct_cartera := public.ledger_account_id(p_community_id, '1100');
  v_acct_fee := public.ledger_account_id(p_community_id, '5100');

  v_folio := 'REC-'
    || to_char(v_paid_at at time zone 'America/Panama', 'YYYYMM')
    || '-' || lpad(nextval('public.receipt_folio_seq')::text, 5, '0');

  insert into public.payments (
    community_id, unit_id, intent_id, provider, method, provider_ref, amount_cents, fee_cents,
    net_cents, fee_payer, charge_cents, currency, status, paid_at, receipt_folio,
    idempotency_key, created_by
  )
  values (
    p_community_id, v_unit_id, p_intent_id, p_provider, p_method, p_provider_ref, v_amount,
    v_fee, v_net, v_fee_payer, v_charge, v_currency, 'succeeded', v_paid_at, v_folio,
    p_idempotency_key, auth.uid()
  )
  returning * into v_payment;

  -- Aplicación FIFO: cargos más antiguos primero (vencimiento, alta, id).
  v_left := v_amount;
  for v_charge_row in
    select c.*
    from public.charges c
    where c.community_id = p_community_id
      and c.unit_id = v_unit_id
      and c.status in ('open', 'partial')
    order by c.due_date, c.created_at, c.id
    for update
  loop
    exit when v_left <= 0;
    select coalesce(sum(a.amount_cents), 0)
      into v_paid
    from public.payment_allocations a
    where a.community_id = p_community_id and a.charge_id = v_charge_row.id;
    v_take := least(v_charge_row.amount_cents - v_paid, v_left);
    if v_take <= 0 then
      continue;
    end if;
    insert into public.payment_allocations (community_id, payment_id, charge_id, amount_cents)
    values (p_community_id, v_payment.id, v_charge_row.id, v_take);
    update public.charges
    set status = case
      when v_paid + v_take >= v_charge_row.amount_cents then 'paid'
      else 'partial'
    end
    where id = v_charge_row.id;
    v_alloc := v_alloc || jsonb_build_object(
      'charge_id', v_charge_row.id,
      'folio', v_charge_row.folio,
      'description', v_charge_row.description,
      'amount_cents', v_take
    );
    v_left := v_left - v_take;
  end loop;

  update public.payments set credit_cents = v_left where id = v_payment.id;

  -- Asiento del pago (doble entrada balanceada).
  insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
  values (
    p_community_id, 'payment', p_idempotency_key, auth.uid(),
    jsonb_build_object(
      'payment_id', v_payment.id, 'intent_id', p_intent_id, 'unit_id', v_unit_id,
      'provider', p_provider, 'method', p_method, 'receipt_folio', v_folio
    )
  )
  returning id into v_txn;

  if v_fee_payer = 'community' and v_fee > 0 then
    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values
      (v_txn, p_community_id, v_acct_bank, null, v_net, 0, 'Pago ' || v_folio),
      (v_txn, p_community_id, v_acct_fee, null, v_fee, 0, 'Comisión PSP ' || v_folio),
      (v_txn, p_community_id, v_acct_cartera, v_unit_id, 0, v_amount, 'Pago ' || v_folio);
  else
    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values
      (v_txn, p_community_id, v_acct_bank, null, v_net, 0, 'Pago ' || v_folio),
      (v_txn, p_community_id, v_acct_cartera, v_unit_id, 0, v_amount, 'Pago ' || v_folio);
  end if;

  insert into public.receipts (
    community_id, payment_id, folio, unit_id, amount_cents, method, issued_at, metadata
  )
  values (
    p_community_id, v_payment.id, v_folio, v_unit_id, v_charge, p_method, v_paid_at,
    jsonb_build_object(
      'amount_applied_cents', v_amount, 'fee_cents', v_fee, 'fee_payer', v_fee_payer,
      'net_cents', v_net, 'currency', v_currency
    )
  )
  returning id into v_receipt_id;

  if p_intent_id is not null then
    update public.payment_intents
    set status = 'succeeded', provider_ref = p_provider_ref, updated_at = now()
    where id = p_intent_id;
  end if;

  perform public.write_audit(jsonb_build_object(
    'community_id', p_community_id,
    'actor_type', case when auth.role() = 'service_role' then 'system' else 'user' end,
    'actor_id', coalesce(auth.uid()::text, 'psp:' || p_provider),
    'action', 'payment.succeeded',
    'entity_type', 'payment',
    'entity_id', v_payment.id::text,
    'after', jsonb_build_object(
      'amount_cents', v_amount, 'fee_cents', v_fee, 'net_cents', v_net,
      'method', p_method, 'unit_id', v_unit_id, 'receipt_folio', v_folio,
      'credit_cents', v_left
    )
  ));

  return public.payment_summary_json(v_payment.id, false);
end;
$$;

revoke execute on function public.apply_payment(uuid, uuid, uuid, text, text, text, bigint, text, timestamptz)
  from public, anon;
grant execute on function public.apply_payment(uuid, uuid, uuid, text, text, text, bigint, text, timestamptz)
  to authenticated, service_role;

-- 3) Marcar intento como fallido/expirado (solo webhook vía service_role).
create or replace function public.mark_payment_intent(p_intent_id uuid, p_status text)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_intent public.payment_intents;
begin
  if auth.role() is distinct from 'service_role' then
    raise exception 'FORBIDDEN' using errcode = '42501';
  end if;
  if p_status is null or p_status not in ('failed', 'expired', 'cancelled') then
    raise exception 'VALIDATION_ERROR: estado de intento inválido' using errcode = '22023';
  end if;
  select * into v_intent from public.payment_intents where id = p_intent_id for update;
  if v_intent.id is null then
    return jsonb_build_object('updated', false);
  end if;
  if v_intent.status in ('pending', 'processing') then
    update public.payment_intents set status = p_status, updated_at = now() where id = p_intent_id;
    return jsonb_build_object(
      'updated', true, 'status', p_status, 'community_id', v_intent.community_id
    );
  end if;
  return jsonb_build_object(
    'updated', false, 'status', v_intent.status, 'community_id', v_intent.community_id
  );
end;
$$;

revoke execute on function public.mark_payment_intent(uuid, text) from public, anon, authenticated;
grant execute on function public.mark_payment_intent(uuid, text) to service_role;

-- 4) Reembolso / contracargo: asiento de reversión, estado del pago y de los cargos.
create or replace function public.refund_payment(
  p_payment_id uuid,
  p_reason text default null,
  p_refund_ref text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_payment public.payments;
  v_txn uuid;
  v_acct_bank uuid;
  v_acct_cartera uuid;
  v_acct_fee uuid;
  v_alloc record;
  v_paid bigint;
  v_key text;
begin
  select * into v_payment from public.payments where id = p_payment_id for update;
  if v_payment.id is null then
    raise exception 'NOT_FOUND: pago no encontrado' using errcode = 'P0002';
  end if;
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        v_payment.community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;
  if v_payment.status <> 'succeeded' then
    raise exception 'CONFLICT: el pago no está vigente (estado %)', v_payment.status using errcode = 'P0001';
  end if;

  perform public.ensure_default_ledger_accounts(v_payment.community_id);
  v_acct_bank := public.ledger_account_id(v_payment.community_id, '1010');
  v_acct_cartera := public.ledger_account_id(v_payment.community_id, '1100');
  v_acct_fee := public.ledger_account_id(v_payment.community_id, '5100');
  v_key := 'refund:' || v_payment.id;

  insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
  values (
    v_payment.community_id, 'credit_note', v_key, auth.uid(),
    jsonb_build_object(
      'payment_id', v_payment.id, 'reason', p_reason, 'refund_ref', p_refund_ref, 'type', 'refund'
    )
  )
  returning id into v_txn;

  if v_payment.fee_payer = 'community' and v_payment.fee_cents > 0 then
    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values
      (v_txn, v_payment.community_id, v_acct_cartera, v_payment.unit_id, v_payment.amount_cents, 0,
       'Reembolso ' || v_payment.receipt_folio),
      (v_txn, v_payment.community_id, v_acct_bank, null, 0, v_payment.net_cents,
       'Reembolso ' || v_payment.receipt_folio),
      (v_txn, v_payment.community_id, v_acct_fee, null, 0, v_payment.fee_cents,
       'Reverso comisión PSP ' || v_payment.receipt_folio);
  else
    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values
      (v_txn, v_payment.community_id, v_acct_cartera, v_payment.unit_id, v_payment.amount_cents, 0,
       'Reembolso ' || v_payment.receipt_folio),
      (v_txn, v_payment.community_id, v_acct_bank, null, 0, v_payment.net_cents,
       'Reembolso ' || v_payment.receipt_folio);
  end if;

  -- Recalcular estado de los cargos afectados con los pagos que siguen vigentes.
  for v_alloc in
    select a.charge_id
    from public.payment_allocations a
    where a.payment_id = p_payment_id
  loop
    select coalesce(sum(a.amount_cents), 0)
      into v_paid
    from public.payment_allocations a
    join public.payments p on p.id = a.payment_id and p.community_id = a.community_id
    where a.charge_id = v_alloc.charge_id
      and p.id <> p_payment_id
      and p.status = 'succeeded';
    update public.charges c
    set status = case
      when v_paid <= 0 then 'open'
      when v_paid >= c.amount_cents then 'paid'
      else 'partial'
    end
    where c.id = v_alloc.charge_id;
  end loop;

  update public.payments set status = 'refunded' where id = p_payment_id;

  perform public.write_audit(jsonb_build_object(
    'community_id', v_payment.community_id,
    'actor_type', case when auth.role() = 'service_role' then 'system' else 'user' end,
    'actor_id', coalesce(auth.uid()::text, 'psp'),
    'action', 'payment.refunded',
    'entity_type', 'payment',
    'entity_id', v_payment.id::text,
    'after', jsonb_build_object(
      'reason', p_reason, 'refund_ref', p_refund_ref, 'amount_cents', v_payment.amount_cents,
      'reversal_transaction_id', v_txn
    )
  ));

  return jsonb_build_object(
    'payment_id', p_payment_id,
    'status', 'refunded',
    'reversal_transaction_id', v_txn,
    'refund_ref', p_refund_ref,
    'amount_cents', v_payment.amount_cents
  );
end;
$$;

revoke execute on function public.refund_payment(uuid, text, text) from public, anon;
grant execute on function public.refund_payment(uuid, text, text) to authenticated, service_role;

-- 5) Importar extracto bancario (filas ya parseadas y validadas en TS).
create or replace function public.import_bank_statement(
  p_community_id uuid,
  p_file_name text,
  p_rows jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_stmt uuid;
  v_row jsonb;
  v_out jsonb := '[]'::jsonb;
  v_tx_id uuid;
  v_count integer := 0;
  v_amount bigint;
  v_desc text;
  v_ref text;
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  if p_rows is null or jsonb_typeof(p_rows) <> 'array' or jsonb_array_length(p_rows) = 0 then
    raise exception 'VALIDATION_ERROR: el extracto no tiene movimientos' using errcode = '22023';
  end if;

  insert into public.bank_statements (community_id, file_name, row_count, imported_by)
  values (
    p_community_id,
    coalesce(nullif(trim(coalesce(p_file_name, '')), ''), 'extracto.csv'),
    jsonb_array_length(p_rows),
    auth.uid()
  )
  returning id into v_stmt;

  for v_row in select * from jsonb_array_elements(p_rows) loop
    if coalesce(v_row ->> 'amount_cents', '') !~ '^-?\d{1,14}$'
      or (v_row ->> 'amount_cents')::bigint = 0
    then
      raise exception 'VALIDATION_ERROR: monto inválido en el extracto' using errcode = '22023';
    end if;
    if coalesce(v_row ->> 'date', '') !~ '^\d{4}-\d{2}-\d{2}$' then
      raise exception 'VALIDATION_ERROR: fecha inválida en el extracto' using errcode = '22023';
    end if;
    v_desc := trim(coalesce(v_row ->> 'description', ''));
    if length(v_desc) < 2 then
      raise exception 'VALIDATION_ERROR: descripción inválida en el extracto' using errcode = '22023';
    end if;
    v_amount := (v_row ->> 'amount_cents')::bigint;
    v_ref := nullif(trim(coalesce(v_row ->> 'reference', '')), '');

    insert into public.bank_transactions (
      community_id, statement_id, date, description, amount_cents, reference
    )
    values (p_community_id, v_stmt, (v_row ->> 'date')::date, v_desc, v_amount, v_ref)
    returning id into v_tx_id;

    v_out := v_out || jsonb_build_object(
      'id', v_tx_id, 'date', v_row ->> 'date', 'description', v_desc,
      'amount_cents', v_amount, 'reference', v_ref
    );
    v_count := v_count + 1;
  end loop;

  update public.bank_statements set row_count = v_count where id = v_stmt;

  return jsonb_build_object(
    'statement_id', v_stmt, 'file_name', coalesce(nullif(trim(coalesce(p_file_name, '')), ''), 'extracto.csv'),
    'rows_imported', v_count, 'transactions', v_out
  );
end;
$$;

revoke execute on function public.import_bank_statement(uuid, text, jsonb) from public, anon;
grant execute on function public.import_bank_statement(uuid, text, jsonb) to authenticated, service_role;

-- 6) Confirmar conciliación banco ↔ pago (revisión humana, montos deben cuadrar).
create or replace function public.confirm_reconciliation(
  p_community_id uuid,
  p_bank_transaction_id uuid,
  p_payment_id uuid
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_tx public.bank_transactions;
  v_payment public.payments;
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN' using errcode = '42501';
    end if;
  end if;

  select * into v_tx
  from public.bank_transactions
  where id = p_bank_transaction_id and community_id = p_community_id
  for update;
  if v_tx.id is null then
    raise exception 'NOT_FOUND: movimiento bancario no encontrado' using errcode = 'P0002';
  end if;
  if v_tx.match_status = 'confirmed' then
    raise exception 'CONFLICT: el movimiento ya está conciliado' using errcode = 'P0001';
  end if;

  select * into v_payment
  from public.payments
  where id = p_payment_id and community_id = p_community_id;
  if v_payment.id is null then
    raise exception 'NOT_FOUND: pago no encontrado' using errcode = 'P0002';
  end if;
  if v_payment.status <> 'succeeded' then
    raise exception 'CONFLICT: el pago no está vigente' using errcode = 'P0001';
  end if;
  if v_tx.amount_cents <> v_payment.net_cents then
    raise exception 'VALIDATION_ERROR: el monto del banco (%) no coincide con el neto del pago (%)',
      v_tx.amount_cents, v_payment.net_cents
      using errcode = '22023';
  end if;

  update public.bank_transactions
  set match_status = 'confirmed',
      matched_payment_id = p_payment_id,
      confidence = 100,
      reconciled_at = now(),
      reconciled_by = auth.uid()
  where id = p_bank_transaction_id;

  return jsonb_build_object(
    'transaction_id', p_bank_transaction_id,
    'payment_id', p_payment_id,
    'status', 'confirmed',
    'reconciled_at', now()
  );
end;
$$;

revoke execute on function public.confirm_reconciliation(uuid, uuid, uuid) from public, anon;
grant execute on function public.confirm_reconciliation(uuid, uuid, uuid) to authenticated, service_role;

-- RLS
alter table public.payment_intents enable row level security;
alter table public.payments enable row level security;
alter table public.payment_allocations enable row level security;
alter table public.psp_events enable row level security;
alter table public.receipts enable row level security;
alter table public.bank_statements enable row level security;
alter table public.bank_transactions enable row level security;

create policy payment_intents_select_scoped
  on public.payment_intents for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(
        community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

create policy payments_select_scoped
  on public.payments for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(
        community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

create policy payment_allocations_select_scoped
  on public.payment_allocations for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(
        community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or exists (
        select 1 from public.payments p
        where p.id = payment_allocations.payment_id
          and p.unit_id in (select public.auth_unit_ids(payment_allocations.community_id))
      )
    )
  );

create policy receipts_select_scoped
  on public.receipts for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(
        community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

create policy bank_statements_select_privileged
  on public.bank_statements for select to authenticated
  using (
    public.auth_has_role(
      community_id,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
  );

create policy bank_transactions_select_privileged
  on public.bank_transactions for select to authenticated
  using (
    public.auth_has_role(
      community_id,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
  );

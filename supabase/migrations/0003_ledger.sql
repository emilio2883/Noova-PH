-- 0003 — Libro mayor de doble entrada, idempotencia y saldos derivados
-- Art. II: montos en centavos enteros, asientos inmutables y saldos que concilian.

create table public.ledger_accounts (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  code text not null check (length(trim(code)) > 0),
  name text not null check (length(trim(name)) > 0),
  type text not null check (type in ('asset', 'liability', 'equity', 'income', 'expense')),
  unit_id uuid,
  is_reserve boolean not null default false,
  created_at timestamptz not null default now(),
  unique (community_id, code),
  unique (id, community_id),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete restrict
);

create table public.ledger_transactions (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  kind text not null check (
    kind in ('charge', 'payment', 'expense', 'credit_note', 'late_fee', 'adjustment', 'transfer', 'payout')
  ),
  idempotency_key text not null check (length(trim(idempotency_key)) > 0),
  created_by uuid,
  metadata jsonb not null default '{}'::jsonb,
  created_at timestamptz not null default now(),
  unique (community_id, idempotency_key),
  unique (id, community_id)
);

create table public.ledger_entries (
  id uuid primary key default gen_random_uuid(),
  transaction_id uuid not null,
  community_id uuid not null,
  account_id uuid not null,
  unit_id uuid,
  debit_cents bigint not null default 0 check (debit_cents >= 0),
  credit_cents bigint not null default 0 check (credit_cents >= 0),
  memo text,
  created_at timestamptz not null default now(),
  check (
    (debit_cents > 0 and credit_cents = 0)
    or (credit_cents > 0 and debit_cents = 0)
  ),
  foreign key (transaction_id, community_id)
    references public.ledger_transactions(id, community_id) on delete restrict,
  foreign key (account_id, community_id)
    references public.ledger_accounts(id, community_id) on delete restrict,
  foreign key (unit_id, community_id)
    references public.units(id, community_id) on delete restrict
);

create index ledger_entries_transaction_idx on public.ledger_entries (transaction_id);
create index ledger_entries_unit_idx on public.ledger_entries (community_id, unit_id, created_at);
create index ledger_transactions_community_idx on public.ledger_transactions (community_id, created_at desc);

-- Inmutabilidad: los asientos y transacciones no se editan ni se borran.
create or replace function public.forbid_mutation()
returns trigger
language plpgsql
set search_path = ''
as $$
begin
  raise exception '% es inmutable (append-only)', tg_table_name using errcode = '42501';
end;
$$;

create trigger ledger_transactions_immutable
  before update or delete on public.ledger_transactions
  for each row execute function public.forbid_mutation();

create trigger ledger_entries_immutable
  before update or delete on public.ledger_entries
  for each row execute function public.forbid_mutation();

create trigger ledger_accounts_no_delete
  before delete on public.ledger_accounts
  for each row execute function public.forbid_mutation();

-- Cada transacción debe quedar balanceada (débitos = créditos > 0). Se verifica
-- al final de la transacción SQL para permitir insertar los asientos en lote.
create or replace function public.assert_ledger_transaction_balanced()
returns trigger
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_debits bigint;
  v_credits bigint;
begin
  select coalesce(sum(debit_cents), 0), coalesce(sum(credit_cents), 0)
    into v_debits, v_credits
  from public.ledger_entries
  where transaction_id = new.transaction_id;

  if v_debits <> v_credits or v_debits = 0 then
    raise exception 'LEDGER_UNBALANCED: transacción % (débitos %, créditos %)',
      new.transaction_id, v_debits, v_credits
      using errcode = '23514';
  end if;
  return null;
end;
$$;

create constraint trigger ledger_entries_balanced
  after insert on public.ledger_entries
  deferrable initially deferred
  for each row execute function public.assert_ledger_transaction_balanced();

-- RPC para publicar una transacción balanceada. Idempotente por
-- (community_id, idempotency_key). Solo authenticated o service_role.
create or replace function public.post_ledger_transaction(
  p_community_id uuid,
  p_kind text,
  p_idempotency_key text,
  p_entries jsonb,
  p_metadata jsonb default '{}'::jsonb
)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_existing uuid;
  v_txn uuid;
  v_entry jsonb;
  v_account uuid;
  v_unit uuid;
  v_debit bigint;
  v_credit bigint;
  v_debits bigint := 0;
  v_credits bigint := 0;
  v_count integer := 0;
begin
  if auth.role() is distinct from 'service_role' then
    if auth.uid() is null
      or not public.auth_has_role(
        p_community_id,
        array['org_admin', 'admin', 'staff']::public.member_role[]
      )
    then
      raise exception 'FORBIDDEN: sin permiso para escribir en el libro mayor de esta comunidad'
        using errcode = '42501';
    end if;
  end if;

  if p_idempotency_key is null or length(trim(p_idempotency_key)) = 0 then
    raise exception 'LEDGER_INVALID: idempotency_key requerido' using errcode = '22023';
  end if;

  select id into v_existing
  from public.ledger_transactions
  where community_id = p_community_id and idempotency_key = p_idempotency_key;
  if v_existing is not null then
    return v_existing;
  end if;

  if p_entries is null or jsonb_typeof(p_entries) <> 'array' or jsonb_array_length(p_entries) < 2 then
    raise exception 'LEDGER_INVALID: se requieren al menos dos asientos' using errcode = '22023';
  end if;

  insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
  values (p_community_id, p_kind, p_idempotency_key, auth.uid(), coalesce(p_metadata, '{}'::jsonb))
  returning id into v_txn;

  for v_entry in select * from jsonb_array_elements(p_entries) loop
    v_debit := coalesce((v_entry ->> 'debit_cents')::bigint, 0);
    v_credit := coalesce((v_entry ->> 'credit_cents')::bigint, 0);
    v_account := (v_entry ->> 'account_id')::uuid;
    v_unit := nullif(v_entry ->> 'unit_id', '')::uuid;

    if v_debit < 0 or v_credit < 0 or (v_debit > 0 and v_credit > 0) or (v_debit = 0 and v_credit = 0) then
      raise exception 'LEDGER_INVALID: asiento inválido %', v_entry using errcode = '22023';
    end if;

    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values (v_txn, p_community_id, v_account, v_unit, v_debit, v_credit, nullif(v_entry ->> 'memo', ''));

    v_debits := v_debits + v_debit;
    v_credits := v_credits + v_credit;
    v_count := v_count + 1;
  end loop;

  if v_count < 2 or v_debits <> v_credits or v_debits = 0 then
    raise exception 'LEDGER_UNBALANCED: débitos % créditos %', v_debits, v_credits using errcode = '23514';
  end if;

  return v_txn;
end;
$$;

revoke execute on function public.post_ledger_transaction(uuid, text, text, jsonb, jsonb) from public, anon;
grant execute on function public.post_ledger_transaction(uuid, text, text, jsonb, jsonb) to authenticated, service_role;

-- RLS: lectura según membresía y alcance de unidad; escritura solo por RPC/service_role.
alter table public.ledger_accounts enable row level security;
alter table public.ledger_transactions enable row level security;
alter table public.ledger_entries enable row level security;

create policy ledger_accounts_select_member
  on public.ledger_accounts for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy ledger_transactions_select_member
  on public.ledger_transactions for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy ledger_entries_select_scoped
  on public.ledger_entries for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (unit_id is null or unit_id in (select public.auth_unit_ids(community_id)))
  );

create or replace view public.unit_balances
with (security_invoker = true)
as
select
  community_id,
  unit_id,
  sum(debit_cents - credit_cents)::bigint as balance_cents
from public.ledger_entries
where unit_id is not null
group by community_id, unit_id;

revoke all on public.unit_balances from public, anon;
grant select on public.unit_balances to authenticated, service_role;

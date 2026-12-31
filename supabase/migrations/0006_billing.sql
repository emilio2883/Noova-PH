-- 0006 — US2: facturación mensual, cargos, mora, presupuesto y fondo
-- Reglas: dinero en centavos, asientos inmutables, idempotencia por período y
-- tope legal de mora (2000 bps) / fondo mínimo (100 bps) — Ley 284 de 2022.

create sequence if not exists public.charge_folio_seq;

create table public.billing_periods (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  period char(7) not null check (period ~ '^\d{4}-(0[1-9]|1[0-2])$'),
  status text not null default 'draft' check (status in ('draft', 'issued', 'closed')),
  due_date date not null,
  issued_at timestamptz,
  closed_at timestamptz,
  created_at timestamptz not null default now(),
  unique (community_id, period),
  unique (id, community_id)
);

create table public.charges (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  unit_id uuid not null,
  period_id uuid,
  folio text not null check (length(trim(folio)) > 0),
  kind text not null check (kind in ('ordinary', 'extraordinary', 'reserve', 'fine', 'service', 'other')),
  description text not null check (length(trim(description)) > 0),
  amount_cents bigint not null check (amount_cents > 0),
  due_date date not null,
  status text not null default 'open' check (status in ('open', 'partial', 'paid', 'void')),
  source_key text not null check (length(trim(source_key)) > 0),
  created_at timestamptz not null default now(),
  unique (community_id, folio),
  unique (community_id, source_key),
  unique (id, community_id),
  foreign key (unit_id, community_id) references public.units(id, community_id) on delete restrict,
  foreign key (period_id, community_id) references public.billing_periods(id, community_id) on delete restrict
);

create index charges_period_idx on public.charges (community_id, period_id, unit_id, status);
create index charges_unit_idx on public.charges (community_id, unit_id, status, due_date);

create table public.charge_items (
  id uuid primary key default gen_random_uuid(),
  charge_id uuid not null,
  community_id uuid not null,
  concept text not null check (length(trim(concept)) > 0),
  kind text not null check (kind in ('ordinary', 'reserve', 'extraordinary', 'fine', 'service', 'other')),
  amount_cents bigint not null check (amount_cents >= 0),
  quantity numeric(12, 2) not null default 1 check (quantity > 0),
  unit_price_cents bigint check (unit_price_cents is null or unit_price_cents >= 0),
  created_at timestamptz not null default now(),
  foreign key (charge_id, community_id) references public.charges(id, community_id) on delete restrict
);

create index charge_items_charge_idx on public.charge_items (charge_id);

create table public.late_fee_runs (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  run_date date not null,
  period_id uuid,
  total_cents bigint not null default 0 check (total_cents >= 0),
  fees_created integer not null default 0 check (fees_created >= 0),
  idempotency_key text not null,
  created_by uuid,
  created_at timestamptz not null default now(),
  unique (community_id, idempotency_key)
);

create table public.budgets (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  year integer not null check (year between 2020 and 2100),
  status text not null default 'draft' check (status in ('draft', 'approved')),
  reserve_annual_cents bigint not null default 0 check (reserve_annual_cents >= 0),
  created_at timestamptz not null default now(),
  updated_at timestamptz not null default now(),
  unique (community_id, year),
  unique (id, community_id)
);

create table public.budget_lines (
  id uuid primary key default gen_random_uuid(),
  budget_id uuid not null,
  community_id uuid not null,
  category text not null check (length(trim(category)) > 0),
  kind text not null check (kind in ('income', 'reserve', 'expense')),
  annual_cents bigint not null check (annual_cents >= 0),
  monthly_cents bigint not null check (monthly_cents >= 0),
  created_at timestamptz not null default now(),
  foreign key (budget_id, community_id) references public.budgets(id, community_id) on delete cascade
);

create index budget_lines_budget_idx on public.budget_lines (budget_id);

create table public.funds (
  id uuid primary key default gen_random_uuid(),
  community_id uuid not null references public.communities(id) on delete restrict,
  kind text not null default 'reserve' check (kind in ('reserve')),
  target_cents bigint not null default 0 check (target_cents >= 0),
  ledger_account_id uuid,
  created_at timestamptz not null default now(),
  unique (community_id, kind)
);

create trigger budgets_set_updated_at
  before update on public.budgets
  for each row execute function public.set_updated_at();

-- Plan de cuentas por defecto (idempotente). Sin grant directo: solo uso interno.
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
    (p_community_id, '5000', 'Gastos operativos', 'expense', false)
  on conflict (community_id, code) do nothing;
end;
$$;

create or replace function public.ledger_account_id(p_community_id uuid, p_code text)
returns uuid
language sql
stable
security definer
set search_path = ''
as $$
  select id from public.ledger_accounts
  where community_id = p_community_id and code = p_code
  limit 1
$$;

revoke execute on function public.ensure_default_ledger_accounts(uuid) from public, anon, authenticated;
revoke execute on function public.ledger_account_id(uuid, text) from public, anon, authenticated;

-- Al crear una comunidad se crea también su plan de cuentas.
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

  perform public.ensure_default_ledger_accounts(v_community_id);

  return v_community_id;
end;
$$;

revoke execute on function public.create_community_for_current_user(
  text, text, text, text, smallint, integer, integer
) from public, anon;
grant execute on function public.create_community_for_current_user(
  text, text, text, text, smallint, integer, integer
) to authenticated;

-- 1) Crear período en borrador (idempotente por PH + período).
create or replace function public.create_billing_period(p_community_id uuid, p_period text)
returns uuid
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_id uuid;
  v_due_day smallint;
  v_due_date date;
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
  if p_period is null or p_period !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'VALIDATION_ERROR: período inválido (YYYY-MM)' using errcode = '22023';
  end if;

  select due_day into v_due_day from public.communities where id = p_community_id;
  if v_due_day is null then
    raise exception 'NOT_FOUND: comunidad no encontrada' using errcode = 'P0002';
  end if;
  v_due_date := make_date(
    substring(p_period, 1, 4)::integer,
    substring(p_period, 6, 2)::integer,
    v_due_day
  );

  insert into public.billing_periods (community_id, period, due_date)
  values (p_community_id, p_period, v_due_date)
  on conflict (community_id, period) do nothing;

  select id into v_id from public.billing_periods
  where community_id = p_community_id and period = p_period;
  return v_id;
end;
$$;

revoke execute on function public.create_billing_period(uuid, text) from public, anon;
grant execute on function public.create_billing_period(uuid, text) to authenticated, service_role;

-- 2) Emitir la facturación del período: crea cargos + líneas + asientos en una
--    transacción. Idempotente: un período ya emitido devuelve el resumen sin duplicar.
create or replace function public.issue_billing_period(
  p_community_id uuid,
  p_period_id uuid,
  p_ordinary_total_cents bigint,
  p_reserve_total_cents bigint,
  p_lines jsonb,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_period public.billing_periods;
  v_community public.communities;
  v_line jsonb;
  v_unit public.units;
  v_unit_id uuid;
  v_share_ord bigint;
  v_share_res bigint;
  v_min bigint;
  v_max bigint;
  v_charge_id uuid;
  v_txn_id uuid;
  v_folio text;
  v_count integer := 0;
  v_created integer := 0;
  v_sum_ord bigint := 0;
  v_sum_res bigint := 0;
  v_seen uuid[] := array[]::uuid[];
  v_acct_cash uuid;
  v_acct_ord uuid;
  v_acct_res uuid;
  v_reserve_bps integer;
  v_units_count integer;
  v_units_sum integer;
  v_existing jsonb;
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

  select * into v_period
  from public.billing_periods
  where id = p_period_id and community_id = p_community_id
  for update;
  if v_period.id is null then
    raise exception 'NOT_FOUND: período no encontrado' using errcode = 'P0002';
  end if;

  if v_period.status = 'issued' then
    select jsonb_build_object(
      'period_id', v_period.id,
      'period', trim(v_period.period),
      'charges_created', (
        select count(*) from public.charges c
        where c.period_id = v_period.id and c.community_id = p_community_id and c.kind = 'ordinary'
      ),
      'total_cents', (
        select coalesce(sum(c.amount_cents), 0) from public.charges c
        where c.period_id = v_period.id and c.community_id = p_community_id and c.kind = 'ordinary'
      ),
      'ordinary_total_cents', (
        select coalesce(sum(ci.amount_cents), 0)
        from public.charge_items ci
        join public.charges c on c.id = ci.charge_id and c.community_id = ci.community_id
        where c.period_id = v_period.id and c.community_id = p_community_id and ci.kind = 'ordinary'
      ),
      'reserve_total_cents', (
        select coalesce(sum(ci.amount_cents), 0)
        from public.charge_items ci
        join public.charges c on c.id = ci.charge_id and c.community_id = ci.community_id
        where c.period_id = v_period.id and c.community_id = p_community_id and ci.kind = 'reserve'
      ),
      'replayed', true
    ) into v_existing;
    return v_existing;
  end if;
  if v_period.status = 'closed' then
    raise exception 'CONFLICT: el período está cerrado' using errcode = 'P0001';
  end if;

  select * into v_community from public.communities where id = p_community_id;
  v_reserve_bps := greatest(coalesce(v_community.reserve_rate_bps, 100), 100);

  if p_ordinary_total_cents is null or p_ordinary_total_cents <= 0 then
    raise exception 'VALIDATION_ERROR: el monto ordinario debe ser mayor a cero' using errcode = '22023';
  end if;
  if p_reserve_total_cents is null or p_reserve_total_cents < 0 then
    raise exception 'VALIDATION_ERROR: el fondo no puede ser negativo' using errcode = '22023';
  end if;
  if p_reserve_total_cents < ((p_ordinary_total_cents * v_reserve_bps) / 10000) then
    raise exception 'VALIDATION_ERROR: el Fondo para Imprevistos no cumple la tasa mínima de la PH'
      using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'VALIDATION_ERROR: se requieren líneas de facturación' using errcode = '22023';
  end if;

  select count(*), coalesce(sum(coefficient_bps), 0)
    into v_units_count, v_units_sum
  from public.units
  where community_id = p_community_id and status = 'active';
  if v_units_count = 0 or v_units_sum <> 10000 then
    raise exception 'COEFFICIENT_SUM_INVALID: los coeficientes deben sumar 100 %% (suma % bps)',
      v_units_sum
      using errcode = '23514';
  end if;

  perform public.ensure_default_ledger_accounts(p_community_id);
  v_acct_cash := public.ledger_account_id(p_community_id, '1100');
  v_acct_ord := public.ledger_account_id(p_community_id, '4000');
  v_acct_res := public.ledger_account_id(p_community_id, '4010');

  -- Primera pasada: validar líneas, proporcionalidad y totales.
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_unit_id := (v_line ->> 'unit_id')::uuid;
    if v_unit_id = any (v_seen) then
      raise exception 'VALIDATION_ERROR: unidad duplicada en las líneas' using errcode = '22023';
    end if;
    v_seen := array_append(v_seen, v_unit_id);

    select * into v_unit
    from public.units
    where id = v_unit_id and community_id = p_community_id and status = 'active';
    if v_unit.id is null then
      raise exception 'VALIDATION_ERROR: unidad % no pertenece a la comunidad', v_unit_id
        using errcode = '22023';
    end if;

    if coalesce(v_line ->> 'ordinary_cents', '') !~ '^\d{1,12}$'
      or coalesce(v_line ->> 'reserve_cents', '') !~ '^\d{1,12}$'
    then
      raise exception 'VALIDATION_ERROR: montos inválidos en las líneas' using errcode = '22023';
    end if;
    v_share_ord := (v_line ->> 'ordinary_cents')::bigint;
    v_share_res := (v_line ->> 'reserve_cents')::bigint;

    v_min := (p_ordinary_total_cents * v_unit.coefficient_bps) / 10000;
    v_max := (p_ordinary_total_cents * v_unit.coefficient_bps + 9999) / 10000;
    if v_share_ord < v_min or v_share_ord > v_max then
      raise exception 'VALIDATION_ERROR: reparto ordinario no proporcional para %', v_unit.code
        using errcode = '22023';
    end if;
    v_min := (p_reserve_total_cents * v_unit.coefficient_bps) / 10000;
    v_max := (p_reserve_total_cents * v_unit.coefficient_bps + 9999) / 10000;
    if v_share_res < v_min or v_share_res > v_max then
      raise exception 'VALIDATION_ERROR: reparto de fondo no proporcional para %', v_unit.code
        using errcode = '22023';
    end if;

    v_sum_ord := v_sum_ord + v_share_ord;
    v_sum_res := v_sum_res + v_share_res;
    v_count := v_count + 1;
  end loop;

  if v_count <> v_units_count then
    raise exception 'VALIDATION_ERROR: faltan unidades activas en la facturación (% de %)',
      v_count, v_units_count
      using errcode = '22023';
  end if;
  if v_sum_ord <> p_ordinary_total_cents or v_sum_res <> p_reserve_total_cents then
    raise exception 'VALIDATION_ERROR: los montos no cuadran con el total del período'
      using errcode = '22023';
  end if;

  -- Segunda pasada: persistir cargos, líneas y asientos.
  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_unit_id := (v_line ->> 'unit_id')::uuid;
    v_share_ord := (v_line ->> 'ordinary_cents')::bigint;
    v_share_res := (v_line ->> 'reserve_cents')::bigint;

    if v_share_ord + v_share_res = 0 then
      continue;
    end if;

    v_folio := 'C-' || replace(trim(v_period.period), '-', '') || '-'
      || lpad(nextval('public.charge_folio_seq')::text, 5, '0');

    insert into public.charges (
      community_id, unit_id, period_id, folio, kind, description, amount_cents, due_date, status, source_key
    )
    values (
      p_community_id,
      v_unit_id,
      v_period.id,
      v_folio,
      'ordinary',
      'Cuota ordinaria ' || trim(v_period.period),
      v_share_ord + v_share_res,
      v_period.due_date,
      'open',
      'period:' || trim(v_period.period) || ':' || v_unit_id
    )
    returning id into v_charge_id;

    insert into public.charge_items (charge_id, community_id, concept, kind, amount_cents)
    values (v_charge_id, p_community_id, 'Cuota ordinaria', 'ordinary', v_share_ord);
    if v_share_res > 0 then
      insert into public.charge_items (charge_id, community_id, concept, kind, amount_cents)
      values (v_charge_id, p_community_id, 'Fondo para Imprevistos', 'reserve', v_share_res);
    end if;

    insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
    values (
      p_community_id,
      'charge',
      'billing:' || trim(v_period.period) || ':unit:' || v_unit_id,
      auth.uid(),
      jsonb_build_object(
        'period_id', v_period.id,
        'period', trim(v_period.period),
        'charge_id', v_charge_id,
        'unit_id', v_unit_id
      )
    )
    returning id into v_txn_id;

    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values
      (v_txn_id, p_community_id, v_acct_cash, v_unit_id, v_share_ord + v_share_res, 0,
       'Cuota ordinaria ' || trim(v_period.period)),
      (v_txn_id, p_community_id, v_acct_ord, null, 0, v_share_ord,
       'Ingreso cuota ordinaria ' || trim(v_period.period));
    if v_share_res > 0 then
      insert into public.ledger_entries (
        transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
      )
      values
        (v_txn_id, p_community_id, v_acct_res, null, 0, v_share_res,
         'Fondo para Imprevistos ' || trim(v_period.period));
    end if;

    v_created := v_created + 1;
  end loop;

  update public.billing_periods
  set status = 'issued', issued_at = now()
  where id = v_period.id;

  return jsonb_build_object(
    'period_id', v_period.id,
    'period', trim(v_period.period),
    'charges_created', v_created,
    'total_cents', v_sum_ord + v_sum_res,
    'ordinary_total_cents', v_sum_ord,
    'reserve_total_cents', v_sum_res,
    'replayed', false
  );
end;
$$;

revoke execute on function public.issue_billing_period(uuid, uuid, bigint, bigint, jsonb, text) from public, anon;
grant execute on function public.issue_billing_period(uuid, uuid, bigint, bigint, jsonb, text) to authenticated, service_role;

-- 3) Cargo manual (extraordinaria, multa, servicio u otro) para una o todas las unidades.
create or replace function public.create_manual_charges(
  p_community_id uuid,
  p_kind text,
  p_description text,
  p_due_date date,
  p_total_cents bigint,
  p_lines jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_line jsonb;
  v_unit public.units;
  v_unit_id uuid;
  v_amount bigint;
  v_min bigint;
  v_max bigint;
  v_count integer := 0;
  v_sum bigint := 0;
  v_out jsonb := '[]'::jsonb;
  v_charge_id uuid;
  v_txn_id uuid;
  v_folio text;
  v_acct_cash uuid;
  v_acct_income uuid;
  v_income_code text;
  v_units_count integer;
  v_due date := coalesce(p_due_date, current_date);
  v_coeff integer;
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

  if p_kind is null or p_kind not in ('extraordinary', 'fine', 'service', 'other') then
    raise exception 'VALIDATION_ERROR: tipo de cargo inválido' using errcode = '22023';
  end if;
  if p_description is null or length(trim(p_description)) < 3 or length(trim(p_description)) > 160 then
    raise exception 'VALIDATION_ERROR: descripción del cargo inválida' using errcode = '22023';
  end if;
  if p_total_cents is null or p_total_cents <= 0 then
    raise exception 'VALIDATION_ERROR: el monto del cargo debe ser mayor a cero' using errcode = '22023';
  end if;
  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'VALIDATION_ERROR: se requieren líneas del cargo' using errcode = '22023';
  end if;

  select count(*) into v_units_count
  from public.units where community_id = p_community_id and status = 'active';

  for v_line in select * from jsonb_array_elements(p_lines) loop
    if coalesce(v_line ->> 'amount_cents', '') !~ '^\d{1,12}$' then
      raise exception 'VALIDATION_ERROR: monto inválido en el cargo' using errcode = '22023';
    end if;
    v_amount := (v_line ->> 'amount_cents')::bigint;
    if v_amount <= 0 then
      raise exception 'VALIDATION_ERROR: monto inválido en el cargo' using errcode = '22023';
    end if;
    v_unit_id := (v_line ->> 'unit_id')::uuid;
    select * into v_unit
    from public.units
    where id = v_unit_id and community_id = p_community_id and status = 'active';
    if v_unit.id is null then
      raise exception 'VALIDATION_ERROR: unidad % no pertenece a la comunidad', v_unit_id
        using errcode = '22023';
    end if;
    v_sum := v_sum + v_amount;
    v_count := v_count + 1;
  end loop;

  if v_sum <> p_total_cents then
    raise exception 'VALIDATION_ERROR: los montos de las líneas no suman el total del cargo'
      using errcode = '22023';
  end if;
  if v_count > 1 then
    if v_count <> v_units_count then
      raise exception 'VALIDATION_ERROR: el cargo debe repartirse sobre todas las unidades activas'
        using errcode = '22023';
    end if;
    for v_line in select * from jsonb_array_elements(p_lines) loop
      v_unit_id := (v_line ->> 'unit_id')::uuid;
      v_amount := (v_line ->> 'amount_cents')::bigint;
      select coefficient_bps into v_coeff
      from public.units
      where id = v_unit_id and community_id = p_community_id;
      v_min := (p_total_cents * v_coeff) / 10000;
      v_max := (p_total_cents * v_coeff + 9999) / 10000;
      if v_amount < v_min or v_amount > v_max then
        raise exception 'VALIDATION_ERROR: reparto del cargo no proporcional al coeficiente'
          using errcode = '22023';
      end if;
    end loop;
  end if;

  perform public.ensure_default_ledger_accounts(p_community_id);
  v_acct_cash := public.ledger_account_id(p_community_id, '1100');
  v_income_code := case p_kind
    when 'extraordinary' then '4200'
    when 'fine' then '4300'
    else '4000'
  end;
  v_acct_income := public.ledger_account_id(p_community_id, v_income_code);

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_unit_id := (v_line ->> 'unit_id')::uuid;
    v_amount := (v_line ->> 'amount_cents')::bigint;

    v_folio := 'C-' || to_char(v_due, 'YYYYMM') || '-'
      || lpad(nextval('public.charge_folio_seq')::text, 5, '0');

    insert into public.charges (
      community_id, unit_id, period_id, folio, kind, description, amount_cents, due_date, status, source_key
    )
    values (
      p_community_id,
      v_unit_id,
      null,
      v_folio,
      p_kind,
      trim(p_description),
      v_amount,
      v_due,
      'open',
      'manual:' || gen_random_uuid()::text
    )
    returning id into v_charge_id;

    insert into public.charge_items (charge_id, community_id, concept, kind, amount_cents)
    values (v_charge_id, p_community_id, trim(p_description), p_kind, v_amount);

    insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
    values (
      p_community_id,
      'charge',
      'manual:' || v_charge_id,
      auth.uid(),
      jsonb_build_object('charge_id', v_charge_id, 'unit_id', v_unit_id, 'manual', true, 'manual_kind', p_kind)
    )
    returning id into v_txn_id;

    insert into public.ledger_entries (
      transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
    )
    values
      (v_txn_id, p_community_id, v_acct_cash, v_unit_id, v_amount, 0, trim(p_description)),
      (v_txn_id, p_community_id, v_acct_income, null, 0, v_amount, trim(p_description));

    v_out := v_out || jsonb_build_object(
      'charge_id', v_charge_id,
      'unit_id', v_unit_id,
      'amount_cents', v_amount,
      'folio', v_folio
    );
  end loop;

  return jsonb_build_object('charges_created', v_count, 'total_cents', v_sum, 'charges', v_out);
end;
$$;

revoke execute on function public.create_manual_charges(uuid, text, text, date, bigint, jsonb) from public, anon;
grant execute on function public.create_manual_charges(uuid, text, text, date, bigint, jsonb) to authenticated, service_role;

-- 4) Corrida de recargos por mora: cargos vencidos, tope 2000 bps, idempotente por clave.
create or replace function public.run_late_fees(
  p_community_id uuid,
  p_cutoff_date date default null,
  p_idempotency_key text default null
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_bps integer;
  v_cutoff date := coalesce(p_cutoff_date, current_date);
  v_key text := coalesce(
    nullif(trim(coalesce(p_idempotency_key, '')), ''),
    'cutoff:' || to_char(coalesce(p_cutoff_date, current_date), 'YYYY-MM-DD')
  );
  v_run public.late_fee_runs;
  v_charge public.charges;
  v_fee bigint;
  v_total bigint := 0;
  v_fees integer := 0;
  v_folio text;
  v_new_id uuid;
  v_txn uuid;
  v_run_id uuid;
  v_acct_cash uuid;
  v_acct_late uuid;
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

  select * into v_run
  from public.late_fee_runs
  where community_id = p_community_id and idempotency_key = v_key;
  if v_run.id is not null then
    return jsonb_build_object(
      'run_id', v_run.id,
      'cutoff_date', v_run.run_date,
      'fees_created', v_run.fees_created,
      'total_cents', v_run.total_cents,
      'replayed', true
    );
  end if;

  select greatest(least(coalesce(late_fee_bps, 0), 2000), 0)
    into v_bps
  from public.communities
  where id = p_community_id;
  if v_bps is null then
    raise exception 'NOT_FOUND: comunidad no encontrada' using errcode = 'P0002';
  end if;

  if v_bps > 0 then
    perform public.ensure_default_ledger_accounts(p_community_id);
    v_acct_cash := public.ledger_account_id(p_community_id, '1100');
    v_acct_late := public.ledger_account_id(p_community_id, '4300');

    for v_charge in
      select c.*
      from public.charges c
      where c.community_id = p_community_id
        and c.status in ('open', 'partial')
        and c.kind in ('ordinary', 'extraordinary', 'service', 'other')
        and c.due_date < v_cutoff
        and not exists (
          select 1 from public.charges f
          where f.community_id = c.community_id
            and f.source_key = 'latefee:' || c.id
        )
      order by c.due_date, c.created_at
    loop
      v_fee := (v_charge.amount_cents * v_bps + 5000) / 10000;
      if v_fee > 0 then
        v_folio := 'R-' || to_char(v_cutoff, 'YYYYMM') || '-'
          || lpad(nextval('public.charge_folio_seq')::text, 5, '0');

        insert into public.charges (
          community_id, unit_id, period_id, folio, kind, description, amount_cents, due_date, status, source_key
        )
        values (
          p_community_id,
          v_charge.unit_id,
          v_charge.period_id,
          v_folio,
          'fine',
          'Recargo por mora — ' || v_charge.description,
          v_fee,
          v_cutoff,
          'open',
          'latefee:' || v_charge.id
        )
        returning id into v_new_id;

        insert into public.charge_items (charge_id, community_id, concept, kind, amount_cents)
        values (v_new_id, p_community_id, 'Recargo por mora', 'fine', v_fee);

        insert into public.ledger_transactions (community_id, kind, idempotency_key, created_by, metadata)
        values (
          p_community_id,
          'late_fee',
          'latefee:' || v_charge.id,
          auth.uid(),
          jsonb_build_object(
            'charge_id', v_new_id,
            'source_charge_id', v_charge.id,
            'unit_id', v_charge.unit_id,
            'cutoff_date', v_cutoff
          )
        )
        returning id into v_txn;

        insert into public.ledger_entries (
          transaction_id, community_id, account_id, unit_id, debit_cents, credit_cents, memo
        )
        values
          (v_txn, p_community_id, v_acct_cash, v_charge.unit_id, v_fee, 0, 'Recargo por mora'),
          (v_txn, p_community_id, v_acct_late, null, 0, v_fee, 'Ingreso recargo por mora');

        v_total := v_total + v_fee;
        v_fees := v_fees + 1;
      end if;
    end loop;
  end if;

  insert into public.late_fee_runs (
    community_id, run_date, total_cents, fees_created, idempotency_key, created_by
  )
  values (p_community_id, v_cutoff, v_total, v_fees, v_key, auth.uid())
  on conflict (community_id, idempotency_key) do nothing
  returning id into v_run_id;

  if v_run_id is null then
    select id into v_run_id
    from public.late_fee_runs
    where community_id = p_community_id and idempotency_key = v_key;
  end if;

  return jsonb_build_object(
    'run_id', v_run_id,
    'cutoff_date', v_cutoff,
    'fees_created', v_fees,
    'total_cents', v_total,
    'replayed', false
  );
end;
$$;

revoke execute on function public.run_late_fees(uuid, date, text) from public, anon;
grant execute on function public.run_late_fees(uuid, date, text) to authenticated, service_role;

-- 5) Presupuesto anual + Fondo para Imprevistos (≥ 1 % de los ingresos anuales).
create or replace function public.upsert_budget(
  p_community_id uuid,
  p_year integer,
  p_reserve_annual_cents bigint,
  p_lines jsonb
)
returns jsonb
language plpgsql
security definer
set search_path = ''
as $$
declare
  v_rate integer;
  v_income bigint := 0;
  v_required bigint;
  v_budget_id uuid;
  v_line jsonb;
  v_kind text;
  v_annual bigint;
  v_count integer := 0;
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

  if p_year is null or p_year < 2020 or p_year > 2100 then
    raise exception 'VALIDATION_ERROR: año de presupuesto inválido' using errcode = '22023';
  end if;
  select greatest(coalesce(reserve_rate_bps, 100), 100)
    into v_rate
  from public.communities
  where id = p_community_id;
  if v_rate is null then
    raise exception 'NOT_FOUND: comunidad no encontrada' using errcode = 'P0002';
  end if;

  if p_lines is null or jsonb_typeof(p_lines) <> 'array' or jsonb_array_length(p_lines) = 0 then
    raise exception 'VALIDATION_ERROR: el presupuesto requiere al menos una línea' using errcode = '22023';
  end if;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    v_kind := v_line ->> 'kind';
    if v_kind is null or v_kind not in ('income', 'reserve', 'expense') then
      raise exception 'VALIDATION_ERROR: tipo de línea de presupuesto inválido' using errcode = '22023';
    end if;
    if coalesce(v_line ->> 'annual_cents', '') !~ '^\d{1,14}$' then
      raise exception 'VALIDATION_ERROR: monto anual inválido en el presupuesto' using errcode = '22023';
    end if;
    if length(trim(coalesce(v_line ->> 'category', ''))) < 2 then
      raise exception 'VALIDATION_ERROR: categoría de presupuesto inválida' using errcode = '22023';
    end if;
    v_annual := (v_line ->> 'annual_cents')::bigint;
    if v_kind = 'income' then
      v_income := v_income + v_annual;
    end if;
  end loop;

  v_required := (v_income * v_rate + 9999) / 10000;
  if coalesce(p_reserve_annual_cents, 0) < v_required then
    raise exception 'VALIDATION_ERROR: el Fondo para Imprevistos debe ser al menos el % %% de los ingresos anuales (% centavos requeridos)',
      (v_rate / 100), v_required
      using errcode = '22023';
  end if;

  insert into public.budgets (community_id, year, reserve_annual_cents, status)
  values (p_community_id, p_year, p_reserve_annual_cents, 'draft')
  on conflict (community_id, year) do update
    set reserve_annual_cents = excluded.reserve_annual_cents,
        updated_at = now()
  returning id into v_budget_id;

  delete from public.budget_lines
  where budget_id = v_budget_id and community_id = p_community_id;

  for v_line in select * from jsonb_array_elements(p_lines) loop
    insert into public.budget_lines (
      budget_id, community_id, category, kind, annual_cents, monthly_cents
    )
    values (
      v_budget_id,
      p_community_id,
      trim(v_line ->> 'category'),
      v_line ->> 'kind',
      (v_line ->> 'annual_cents')::bigint,
      round(((v_line ->> 'annual_cents')::bigint)::numeric / 12)::bigint
    );
    v_count := v_count + 1;
  end loop;

  insert into public.funds (community_id, kind, target_cents, ledger_account_id)
  values (p_community_id, 'reserve', p_reserve_annual_cents, public.ledger_account_id(p_community_id, '4010'))
  on conflict (community_id, kind) do update
    set target_cents = excluded.target_cents,
        ledger_account_id = excluded.ledger_account_id;

  return jsonb_build_object(
    'budget_id', v_budget_id,
    'year', p_year,
    'reserve_annual_cents', p_reserve_annual_cents,
    'required_reserve_cents', v_required,
    'lines_count', v_count
  );
end;
$$;

revoke execute on function public.upsert_budget(uuid, integer, bigint, jsonb) from public, anon;
grant execute on function public.upsert_budget(uuid, integer, bigint, jsonb) to authenticated, service_role;

-- RLS
alter table public.billing_periods enable row level security;
alter table public.charges enable row level security;
alter table public.charge_items enable row level security;
alter table public.late_fee_runs enable row level security;
alter table public.budgets enable row level security;
alter table public.budget_lines enable row level security;
alter table public.funds enable row level security;

create policy billing_periods_select_member
  on public.billing_periods for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy billing_periods_insert_staff
  on public.billing_periods for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy billing_periods_update_staff
  on public.billing_periods for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy charges_select_scoped
  on public.charges for select to authenticated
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

create policy charges_insert_staff
  on public.charges for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy charges_update_staff
  on public.charges for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy charge_items_select_scoped
  on public.charge_items for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(
        community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or exists (
        select 1 from public.charges c
        where c.id = charge_items.charge_id
          and c.unit_id in (select public.auth_unit_ids(charge_items.community_id))
      )
    )
  );

create policy charge_items_insert_staff
  on public.charge_items for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy charge_items_update_staff
  on public.charge_items for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy late_fee_runs_select_privileged
  on public.late_fee_runs for select to authenticated
  using (
    public.auth_has_role(
      community_id,
      array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
    )
  );

create policy budgets_select_member
  on public.budgets for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy budgets_insert_staff
  on public.budgets for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy budgets_update_staff
  on public.budgets for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy budget_lines_select_member
  on public.budget_lines for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy budget_lines_insert_staff
  on public.budget_lines for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy budget_lines_update_staff
  on public.budget_lines for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy funds_select_member
  on public.funds for select to authenticated
  using (community_id in (select public.auth_community_ids()));

create policy funds_insert_staff
  on public.funds for insert to authenticated
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

create policy funds_update_staff
  on public.funds for update to authenticated
  using (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]))
  with check (public.auth_has_role(community_id, array['org_admin', 'admin', 'staff']::public.member_role[]));

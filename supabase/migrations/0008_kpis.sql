-- 0008 — US4: panel de salud financiera (KPIs derivados del libro mayor)
-- Vista `community_kpis` (hoy) + RPC `community_kpis` con fecha de corte y mes,
-- y lectura completa del libro mayor para staff/junta (necesaria para el panel).

-- La junta directiva y el staff ven todos los asientos de su PH; propietarios e
-- inquilinos siguen viendo solo los de su unidad (y los comunitarios sin unidad).
drop policy if exists ledger_entries_select_scoped on public.ledger_entries;
create policy ledger_entries_select_scoped
  on public.ledger_entries for select to authenticated
  using (
    community_id in (select public.auth_community_ids())
    and (
      public.auth_has_role(
        community_id,
        array['org_admin', 'admin', 'staff', 'board_member']::public.member_role[]
      )
      or unit_id is null
      or unit_id in (select public.auth_unit_ids(community_id))
    )
  );

create index if not exists ledger_entries_community_created_idx
  on public.ledger_entries (community_id, created_at);
create index if not exists charges_community_status_idx
  on public.charges (community_id, status, due_date);

-- Vista de KPIs "al día de hoy" (America/Panama). security_invoker: respeta RLS.
create or replace view public.community_kpis
with (security_invoker = true)
as
with bounds as (
  select (now() at time zone 'America/Panama')::date as as_of
),
ledger as (
  select
    le.community_id,
    le.transaction_id,
    le.unit_id,
    le.debit_cents,
    le.credit_cents,
    la.code,
    la.type,
    lt.kind as txn_kind,
    (le.created_at at time zone 'America/Panama')::date as entry_date
  from public.ledger_entries le
  join public.ledger_transactions lt
    on lt.id = le.transaction_id and lt.community_id = le.community_id
  join public.ledger_accounts la
    on la.id = le.account_id and la.community_id = le.community_id
),
open_charges as (
  select
    c.community_id,
    c.unit_id,
    c.due_date,
    greatest(
      c.amount_cents - coalesce((
        select sum(pa.amount_cents)
        from public.payment_allocations pa
        where pa.charge_id = c.id and pa.community_id = c.community_id
      ), 0),
      0
    ) as remaining_cents
  from public.charges c
  where c.status in ('open', 'partial')
),
month_ledger as (
  select l.*
  from ledger l, bounds b
  where l.entry_date <= b.as_of
    and to_char(l.entry_date, 'YYYY-MM') = to_char(b.as_of, 'YYYY-MM')
),
up_to as (
  select l.*
  from ledger l, bounds b
  where l.entry_date <= b.as_of
),
delinquent_units as (
  select distinct oc.community_id, oc.unit_id
  from open_charges oc, bounds b
  where oc.remaining_cents > 0 and oc.due_date < b.as_of
)
select
  c.id as community_id,
  b.as_of as as_of,
  to_char(b.as_of, 'YYYY-MM') as month,
  coalesce((
    select sum(ml.credit_cents - ml.debit_cents)
    from month_ledger ml
    where ml.community_id = c.id and ml.code = '1100'
      and ml.txn_kind in ('payment', 'credit_note')
  ), 0)::bigint as collection_month_cents,
  coalesce((
    select count(distinct ml.transaction_id)
    from month_ledger ml
    where ml.community_id = c.id and ml.code = '1100'
      and ml.txn_kind in ('payment', 'credit_note')
  ), 0)::integer as collection_count,
  coalesce((
    select sum(ml.debit_cents - ml.credit_cents)
    from month_ledger ml
    where ml.community_id = c.id and ml.type = 'expense'
  ), 0)::bigint as expenses_month_cents,
  coalesce((
    select sum(u.debit_cents - u.credit_cents)
    from up_to u
    where u.community_id = c.id and u.type = 'asset' and u.code <> '1100'
  ), 0)::bigint as cash_cents,
  coalesce((
    select sum(u.credit_cents - u.debit_cents)
    from up_to u
    where u.community_id = c.id and u.code = '4010'
  ), 0)::bigint as reserve_balance_cents,
  coalesce((
    select sum(u.debit_cents - u.credit_cents)
    from up_to u
    where u.community_id = c.id and u.code = '1100'
  ), 0)::bigint as receivables_ledger_cents,
  coalesce((
    select sum(oc.remaining_cents)
    from open_charges oc
    where oc.community_id = c.id and oc.remaining_cents > 0
  ), 0)::bigint as open_receivables_cents,
  coalesce((
    select sum(oc.remaining_cents)
    from open_charges oc, bounds b
    where oc.community_id = c.id and oc.remaining_cents > 0 and oc.due_date < b.as_of
  ), 0)::bigint as overdue_cents,
  coalesce((
    select sum(case when bal < 0 then -bal else 0 end)
    from (
      select u.unit_id, sum(u.debit_cents - u.credit_cents) as bal
      from up_to u
      where u.community_id = c.id and u.unit_id is not null
      group by u.unit_id
    ) balances
  ), 0)::bigint as credit_balance_cents,
  coalesce((
    select count(*) from public.units un
    where un.community_id = c.id and un.status = 'active'
  ), 0)::integer as units_total,
  coalesce((
    select count(*) from delinquent_units du
    join public.units un
      on un.id = du.unit_id and un.community_id = du.community_id and un.status = 'active'
    where du.community_id = c.id
  ), 0)::integer as units_delinquent,
  case
    when coalesce((
      select sum(oc.remaining_cents)
      from open_charges oc
      where oc.community_id = c.id and oc.remaining_cents > 0
    ), 0) > 0 then round(
      coalesce((
        select sum(oc.remaining_cents)
        from open_charges oc, bounds b
        where oc.community_id = c.id and oc.remaining_cents > 0 and oc.due_date < b.as_of
      ), 0)::numeric * 10000
      / coalesce((
        select sum(oc.remaining_cents)
        from open_charges oc
        where oc.community_id = c.id and oc.remaining_cents > 0
      ), 0)
    )::integer
    else 0
  end as delinquency_rate_bps
from public.communities c
cross join bounds b;

revoke all on public.community_kpis from public, anon;
grant select on public.community_kpis to authenticated, service_role;

-- RPC con fecha de corte y mes arbitrarios (mismos números que computeKpis en TS).
create or replace function public.community_kpis(
  p_community_id uuid,
  p_month text default null,
  p_as_of date default null
)
returns jsonb
language plpgsql
stable
security definer
set search_path = ''
as $$
declare
  v_as_of date := coalesce(p_as_of, (now() at time zone 'America/Panama')::date);
  v_month text := coalesce(nullif(trim(coalesce(p_month, '')), ''), to_char(v_as_of, 'YYYY-MM'));
  v_start date;
  v_end date;
  v_collection bigint;
  v_collection_count integer;
  v_expenses bigint;
  v_expenses_count integer;
  v_cash bigint;
  v_reserve bigint;
  v_receivables bigint;
  v_credit bigint;
  v_open bigint;
  v_overdue bigint;
  v_overdue_count integer;
  v_units_total integer;
  v_units_delinq integer;
begin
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
  if not exists (select 1 from public.communities where id = p_community_id) then
    raise exception 'NOT_FOUND: comunidad no encontrada' using errcode = 'P0002';
  end if;
  if v_month !~ '^\d{4}-(0[1-9]|1[0-2])$' then
    raise exception 'VALIDATION_ERROR: período inválido (YYYY-MM)' using errcode = '22023';
  end if;
  v_start := make_date(substring(v_month, 1, 4)::integer, substring(v_month, 6, 2)::integer, 1);
  v_end := (v_start + interval '1 month - 1 day')::date;

  select coalesce(sum(le.credit_cents - le.debit_cents), 0), count(distinct le.transaction_id)
    into v_collection, v_collection_count
  from public.ledger_entries le
  join public.ledger_transactions lt
    on lt.id = le.transaction_id and lt.community_id = le.community_id
  join public.ledger_accounts la
    on la.id = le.account_id and la.community_id = le.community_id
  where le.community_id = p_community_id
    and la.code = '1100'
    and lt.kind in ('payment', 'credit_note')
    and (le.created_at at time zone 'America/Panama')::date between v_start and least(v_end, v_as_of);

  select coalesce(sum(le.debit_cents - le.credit_cents), 0), count(distinct le.transaction_id)
    into v_expenses, v_expenses_count
  from public.ledger_entries le
  join public.ledger_transactions lt
    on lt.id = le.transaction_id and lt.community_id = le.community_id
  join public.ledger_accounts la
    on la.id = le.account_id and la.community_id = le.community_id
  where le.community_id = p_community_id
    and la.type = 'expense'
    and (le.created_at at time zone 'America/Panama')::date between v_start and least(v_end, v_as_of);

  select
    coalesce(sum(case when la.type = 'asset' and la.code <> '1100' then le.debit_cents - le.credit_cents else 0 end), 0),
    coalesce(sum(case when la.code = '4010' then le.credit_cents - le.debit_cents else 0 end), 0),
    coalesce(sum(case when la.code = '1100' then le.debit_cents - le.credit_cents else 0 end), 0)
    into v_cash, v_reserve, v_receivables
  from public.ledger_entries le
  join public.ledger_accounts la
    on la.id = le.account_id and la.community_id = le.community_id
  where le.community_id = p_community_id
    and (le.created_at at time zone 'America/Panama')::date <= v_as_of;

  with open_charges as (
    select
      c.unit_id,
      c.due_date,
      greatest(
        c.amount_cents - coalesce((
          select sum(pa.amount_cents)
          from public.payment_allocations pa
          where pa.charge_id = c.id and pa.community_id = c.community_id
        ), 0),
        0
      ) as remaining_cents
    from public.charges c
    where c.community_id = p_community_id and c.status in ('open', 'partial')
  )
  select
    coalesce(sum(remaining_cents), 0),
    coalesce(sum(case when due_date < v_as_of then remaining_cents else 0 end), 0),
    count(case when due_date < v_as_of then 1 end)
    into v_open, v_overdue, v_overdue_count
  from open_charges
  where remaining_cents > 0;

  select count(*) into v_units_total
  from public.units
  where community_id = p_community_id and status = 'active';

  select count(distinct un.id) into v_units_delinq
  from (
    select c.unit_id, c.due_date,
      greatest(
        c.amount_cents - coalesce((
          select sum(pa.amount_cents)
          from public.payment_allocations pa
          where pa.charge_id = c.id and pa.community_id = c.community_id
        ), 0),
        0
      ) as remaining_cents
    from public.charges c
    where c.community_id = p_community_id and c.status in ('open', 'partial')
  ) oc
  join public.units un
    on un.id = oc.unit_id and un.community_id = p_community_id and un.status = 'active'
  where oc.remaining_cents > 0 and oc.due_date < v_as_of;

  select coalesce(sum(case when bal < 0 then -bal else 0 end), 0)
    into v_credit
  from (
    select le.unit_id, sum(le.debit_cents - le.credit_cents) as bal
    from public.ledger_entries le
    where le.community_id = p_community_id
      and le.unit_id is not null
      and (le.created_at at time zone 'America/Panama')::date <= v_as_of
    group by le.unit_id
  ) balances;

  return jsonb_build_object(
    'community_id', p_community_id,
    'as_of', v_as_of,
    'month', v_month,
    'collection_cents', v_collection,
    'collection_count', v_collection_count,
    'expenses_cents', v_expenses,
    'expenses_count', v_expenses_count,
    'cash_cents', v_cash,
    'reserve_balance_cents', v_reserve,
    'receivables_ledger_cents', v_receivables,
    'credit_balance_cents', v_credit,
    'open_receivables_cents', v_open,
    'overdue_cents', v_overdue,
    'overdue_charges', v_overdue_count,
    'delinquency_rate_bps',
      case when v_open > 0 then round(v_overdue::numeric * 10000 / v_open)::integer else 0 end,
    'units_total', v_units_total,
    'units_delinquent', v_units_delinq,
    'units_up_to_date', greatest(v_units_total - v_units_delinq, 0)
  );
end;
$$;

revoke execute on function public.community_kpis(uuid, text, date) from public, anon;
grant execute on function public.community_kpis(uuid, text, date) to authenticated, service_role;

import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { todayInPanama } from '@/modules/billing/late-fees';
import { isAdminRole } from '@/modules/communities/members';
import {
  FinanceManager,
  type FinanceBudget,
  type FinanceCharge,
  type FinancePeriod,
  type FinanceUnit,
} from './finance-manager';
import { FeePolicyCard } from './fee-policy-card';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

type CommunityRow = {
  id: string;
  name: string;
  currency: string;
  due_day: number;
  late_fee_bps: number;
  reserve_rate_bps: number;
  fee_payer_default: string;
};

type PeriodDbRow = { id: string; period: string; status: string; due_date: string; issued_at: string | null };

type ChargeDbRow = {
  id: string;
  folio: string;
  kind: string;
  description: string;
  amount_cents: number | string;
  due_date: string;
  status: string;
  units: { code: string } | null;
};

type BudgetDbRow = {
  id: string;
  year: number;
  reserve_annual_cents: number | string;
  budget_lines: Array<{
    category: string;
    kind: string;
    annual_cents: number | string;
    monthly_cents: number | string;
  }>;
};

export default async function FinancePage({
  params,
}: {
  params: Promise<{ community: string }>;
}) {
  const { community } = await params;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Finanzas y facturación</h1>
        <p className="mt-2 text-sm text-muted">
          Modo demostración: Supabase no está configurado en este entorno. Levanta la base local con
          <span className="font-mono"> npm run db:start && npm run db:reset </span>
          y configura <span className="font-mono">.env.local</span> para facturar una PH real.
        </p>
      </div>
    );
  }

  if (!UUID_RE.test(community)) notFound();

  const supabase = await createSupabaseServerClient();
  if (!supabase) notFound();

  const {
    data: { user },
  } = await supabase.auth.getUser();
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/finanzas`)}`);

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();

  const { data: communityData } = await supabase
    .from('communities')
    .select('id, name, currency, due_day, late_fee_bps, reserve_rate_bps, fee_payer_default')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();
  const communityRow = communityData as unknown as CommunityRow;

  const today = todayInPanama();
  const defaultPeriod = today.slice(0, 7);
  const defaultYear = Number(today.slice(0, 4));

  const [periodsResult, chargeTotalsResult, unitsResult, budgetResult] = await Promise.all([
    supabase
      .from('billing_periods')
      .select('id, period, status, due_date, issued_at')
      .eq('community_id', community)
      .order('period', { ascending: false })
      .limit(24),
    supabase
      .from('charges')
      .select('period_id, amount_cents')
      .eq('community_id', community)
      .not('period_id', 'is', null),
    supabase
      .from('units')
      .select('id, code, coefficient_bps')
      .eq('community_id', community)
      .eq('status', 'active')
      .order('code'),
    supabase
      .from('budgets')
      .select('id, year, reserve_annual_cents, budget_lines(category, kind, annual_cents, monthly_cents)')
      .eq('community_id', community)
      .eq('year', defaultYear)
      .maybeSingle(),
  ]);

  const totalsByPeriod = new Map<string, { count: number; totalCents: number }>();
  for (const row of (chargeTotalsResult.data ?? []) as Array<{
    period_id: string | null;
    amount_cents: number | string;
  }>) {
    if (!row.period_id) continue;
    const current = totalsByPeriod.get(row.period_id) ?? { count: 0, totalCents: 0 };
    totalsByPeriod.set(row.period_id, {
      count: current.count + 1,
      totalCents: current.totalCents + Number(row.amount_cents),
    });
  }

  const periods: FinancePeriod[] = ((periodsResult.data ?? []) as PeriodDbRow[]).map((row) => ({
    id: row.id,
    period: row.period.trim(),
    status: row.status,
    due_date: row.due_date,
    issued_at: row.issued_at,
    charges_count: totalsByPeriod.get(row.id)?.count ?? 0,
    total_cents: totalsByPeriod.get(row.id)?.totalCents ?? 0,
  }));

  let latestPeriod: { id: string; period: string } | null = null;
  let latestCharges: FinanceCharge[] = [];
  const firstPeriod = periods[0];
  if (firstPeriod) {
    latestPeriod = { id: firstPeriod.id, period: firstPeriod.period };
    const { data: chargeRows } = await supabase
      .from('charges')
      .select('id, folio, kind, description, amount_cents, due_date, status, units(code)')
      .eq('community_id', community)
      .eq('period_id', firstPeriod.id)
      .order('folio')
      .limit(120);
    latestCharges = ((chargeRows ?? []) as unknown as ChargeDbRow[]).map((row) => ({
      id: row.id,
      folio: row.folio,
      kind: row.kind,
      description: row.description,
      amount_cents: Number(row.amount_cents),
      due_date: row.due_date,
      status: row.status,
      unit_code: row.units?.code ?? null,
    }));
  }

  const units: FinanceUnit[] = ((unitsResult.data ?? []) as Array<{
    id: string;
    code: string;
    coefficient_bps: number;
  }>).map((unit) => ({
    id: unit.id,
    code: unit.code,
    coefficient_bps: Number(unit.coefficient_bps),
  }));

  const budgetRow = budgetResult.data as unknown as BudgetDbRow | null;
  const budget: FinanceBudget = budgetRow
    ? {
        id: budgetRow.id,
        year: budgetRow.year,
        reserve_annual_cents: Number(budgetRow.reserve_annual_cents),
        lines: (budgetRow.budget_lines ?? []).map((line) => ({
          category: line.category,
          kind: line.kind,
          annual_cents: Number(line.annual_cents),
          monthly_cents: Number(line.monthly_cents),
        })),
      }
    : null;

  return (
    <>
    <FinanceManager
      communityId={community}
      communityName={communityRow.name}
      currency={communityRow.currency === 'PAB' ? 'PAB' : 'USD'}
      dueDay={Number(communityRow.due_day)}
      lateFeeBps={Number(communityRow.late_fee_bps)}
      reserveRateBps={Number(communityRow.reserve_rate_bps)}
      canEdit={isAdminRole(role)}
      defaultPeriod={defaultPeriod}
      defaultYear={defaultYear}
      periods={periods}
      latestPeriod={latestPeriod}
      latestCharges={latestCharges}
      units={units}
      budget={budget}
    />
    <FeePolicyCard
      communityId={community}
      value={communityRow.fee_payer_default === 'resident' ? 'resident' : 'community'}
      canEdit={isAdminRole(role)}
    />
    </>
  );
}

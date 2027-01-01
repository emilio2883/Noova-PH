import Link from 'next/link';
import { notFound, redirect } from 'next/navigation';
import { getCommunityRole } from '@/lib/api/community-access';
import { loadKpiInput, kpiRpcToSet, type KpiRpcRow } from '@/lib/api/kpi-data';
import { formatCents, type Currency } from '@/lib/money';
import { isSupabaseConfigured } from '@/lib/supabase/env';
import { createSupabaseServerClient } from '@/lib/supabase/server';
import { todayInPanama } from '@/modules/billing/late-fees';
import {
  KPI_KEYS,
  assertCutoffDate,
  assertPeriod,
  budgetExecution,
  computeKpis,
  delinquencyByTower,
  drillRows,
  incomeVsExpenses,
  type KpiInput,
  type KpiKey,
  type KpiSet,
} from '@/modules/ledger/reports';

export const dynamic = 'force-dynamic';

const UUID_RE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const ALLOWED_ROLES = ['org_admin', 'admin', 'staff', 'board_member'];

const KPI_LABELS: Record<KpiKey, string> = {
  collection: 'Recaudación del mes',
  expenses: 'Gastos del mes',
  cash: 'Saldo de caja',
  overdue: 'Cartera vencida',
  up_to_date: 'Unidades al día',
};

const MONTHS_SHORT = ['ene', 'feb', 'mar', 'abr', 'may', 'jun', 'jul', 'ago', 'sep', 'oct', 'nov', 'dic'];

function monthLabel(month: string): string {
  const [year, m] = month.split('-');
  const index = Number(m) - 1;
  return `${MONTHS_SHORT[index] ?? m} ${year}`;
}

export default async function DashboardPage({
  params,
  searchParams,
}: {
  params: Promise<{ community: string }>;
  searchParams: Promise<{ month?: string; as_of?: string; kpi?: string }>;
}) {
  const { community } = await params;
  const query = await searchParams;

  if (!isSupabaseConfigured()) {
    return (
      <div className="mx-auto max-w-3xl">
        <h1 className="font-serif text-3xl tracking-tight">Dashboard</h1>
        <p className="mt-2 text-sm text-muted">
          Modo demostración: Supabase no está configurado en este entorno. Levanta la base local con
          <span className="font-mono"> npm run db:start && npm run db:reset </span>
          para ver los KPIs derivados del libro mayor.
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
  if (!user) redirect(`/login?next=${encodeURIComponent(`/admin/${community}/dashboard`)}`);

  const role = await getCommunityRole(supabase, user.id, community);
  if (!role) notFound();
  if (!ALLOWED_ROLES.includes(role)) redirect(`/mi-espacio/${community}`);

  const { data: communityData } = await supabase
    .from('communities')
    .select('name, currency')
    .eq('id', community)
    .maybeSingle();
  if (!communityData) notFound();
  const communityRow = communityData as unknown as { name: string; currency: string };
  const currency: Currency = communityRow.currency === 'PAB' ? 'PAB' : 'USD';

  const today = todayInPanama();
  let asOf = (query.as_of ?? '').trim() || today;
  let month = (query.month ?? '').trim() || asOf.slice(0, 7);
  try {
    assertCutoffDate(asOf);
    assertPeriod(month);
  } catch {
    asOf = today;
    month = today.slice(0, 7);
  }

  const { data: subscriptionData } = await supabase.rpc('community_subscription', {
    p_community_id: community,
  });
  const subscription =
    (subscriptionData as unknown as {
      plan: string;
      effective_plan: string;
      in_trial: boolean;
      trial_days_left: number | null;
      active_units: number;
      unit_limit: number | null;
      monthly_fee_cents: number | string;
      over_limit: boolean;
      below_minimum_units: boolean;
    } | null) ?? null;

  const rpcResult = await supabase.rpc('community_kpis', {
    p_community_id: community,
    p_month: month,
    p_as_of: asOf,
  });

  let input: KpiInput | null = null;
  try {
    input = await loadKpiInput(supabase, community, month, asOf, currency);
  } catch {
    input = null;
  }

  let kpis: KpiSet | null = null;
  if (!rpcResult.error && rpcResult.data) {
    kpis = kpiRpcToSet(rpcResult.data as unknown as KpiRpcRow, currency);
  } else if (input) {
    kpis = computeKpis(input);
  }

  const requestedKpi =
    typeof query.kpi === 'string' && (KPI_KEYS as readonly string[]).includes(query.kpi)
      ? (query.kpi as KpiKey)
      : null;
  const drill = requestedKpi && input ? drillRows(requestedKpi, input) : [];
  const towers = input ? delinquencyByTower(input.charges, input.units, asOf) : [];
  const series = input ? incomeVsExpenses(input.entries, 6) : [];

  const budgetYear = Number(asOf.slice(0, 4));
  const { data: budgetData } = await supabase
    .from('budgets')
    .select('year, reserve_annual_cents, budget_lines(kind, annual_cents)')
    .eq('community_id', community)
    .eq('year', budgetYear)
    .maybeSingle();
  const budgetRow = budgetData as unknown as {
    year: number;
    reserve_annual_cents: number | string;
    budget_lines: Array<{ kind: string; annual_cents: number | string }>;
  } | null;
  const budgetRows =
    budgetRow && input
      ? budgetExecution(
          {
            year: budgetRow.year,
            reserveAnnualCents: Number(budgetRow.reserve_annual_cents),
            lines: (budgetRow.budget_lines ?? []).map((line) => ({
              kind: line.kind,
              annualCents: Number(line.annual_cents),
            })),
          },
          input.entries,
          asOf,
        )
      : [];

  const qs = (extra: Record<string, string>): string => {
    const params = new URLSearchParams({ month, as_of: asOf, ...extra });
    return `?${params.toString()}`;
  };

  const cards: Array<{
    key: string;
    href: string;
    label: string;
    value: string;
    hint: string;
  }> = [
    {
      key: 'collection',
      href: qs({ kpi: 'collection' }),
      label: KPI_LABELS.collection,
      value: kpis ? formatCents(kpis.collectionCents, currency) : '—',
      hint: kpis ? `${kpis.collectionCount} transacciones en ${monthLabel(month)}` : '',
    },
    {
      key: 'delinquency',
      href: qs({ kpi: 'overdue' }),
      label: '% de morosidad',
      value: kpis ? `${(kpis.delinquencyRateBps / 100).toFixed(2)} %` : '—',
      hint: kpis
        ? `Vencido ${formatCents(kpis.overdueCents, currency)} de ${formatCents(kpis.openReceivablesCents, currency)}`
        : '',
    },
    {
      key: 'units',
      href: qs({ kpi: 'up_to_date' }),
      label: 'Unidades al día',
      value: kpis ? `${kpis.unitsUpToDate} / ${kpis.unitsTotal}` : '—',
      hint: kpis ? `${kpis.unitsDelinquent} unidades con cargos vencidos` : '',
    },
    {
      key: 'expenses',
      href: qs({ kpi: 'expenses' }),
      label: KPI_LABELS.expenses,
      value: kpis ? formatCents(kpis.expensesCents, currency) : '—',
      hint: kpis ? `${kpis.expensesCount} asientos de gasto` : '',
    },
    {
      key: 'cash',
      href: qs({ kpi: 'cash' }),
      label: KPI_LABELS.cash,
      value: kpis ? formatCents(kpis.cashCents, currency) : '—',
      hint: 'Cuentas de activo distintas de cartera',
    },
    {
      key: 'reserve',
      href: qs({ kpi: 'cash' }),
      label: 'Fondo para Imprevistos',
      value: kpis ? formatCents(kpis.reserveBalanceCents, currency) : '—',
      hint: 'Acumulado en la cuenta 4010 (Ley 284)',
    },
  ];

  return (
    <div className="mx-auto max-w-5xl">
      <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">
        {communityRow.name} · Panel financiero
      </p>
      <h1 className="mt-2 font-serif text-3xl tracking-tight">Dashboard</h1>
      <p className="mt-2 text-sm text-muted">
        Todos los números se derivan del libro mayor. Fecha de corte:{' '}
        <span className="font-semibold text-foreground" data-testid="kpi-as-of-label">
          {kpis?.asOf ?? asOf}
        </span>{' '}
        · Período consultado: <span className="font-mono text-xs">{month}</span>
      </p>

      <form
        method="get"
        className="mt-4 flex flex-wrap items-end gap-3 rounded-lg border border-line bg-surface/40 px-4 py-3"
      >
        <div>
          <label htmlFor="as_of" className="block text-xs uppercase tracking-wide text-muted">
            Fecha de corte
          </label>
          <input
            id="as_of"
            name="as_of"
            type="date"
            defaultValue={asOf}
            data-testid="kpi-as-of-input"
            className="mt-1 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
        <div>
          <label htmlFor="month" className="block text-xs uppercase tracking-wide text-muted">
            Período (YYYY-MM)
          </label>
          <input
            id="month"
            name="month"
            type="text"
            defaultValue={month}
            data-testid="kpi-month-input"
            className="mt-1 w-28 rounded-md border border-line bg-surface px-2.5 py-1.5 text-sm text-foreground"
          />
        </div>
        <button
          type="submit"
          data-testid="kpi-apply"
          className="rounded-md border border-line px-3 py-1.5 text-sm font-semibold text-foreground hover:bg-primary/10"
        >
          Aplicar corte
        </button>
        <div className="ml-auto flex flex-wrap gap-4 text-sm">
          <Link href={`/admin/${community}/junta`} className="font-semibold text-primary hover:underline">
            Vista de junta →
          </Link>
          <Link href={`/admin/${community}/auditoria`} className="font-semibold text-primary hover:underline">
            Auditoría →
          </Link>
        </div>
      </form>

      <ul className="mt-6 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
        {cards.map((card) => (
          <li key={card.key} className="rounded-lg border border-line bg-surface/60 hover:border-primary/50">
            <a href={card.href} className="block px-4 py-4" data-testid={`kpi-card-${card.key}`}>
              <span className="block font-mono text-[10px] uppercase tracking-[0.1em] text-muted">
                {card.label}
              </span>
              <span className="mt-2 block text-3xl font-bold tabular-nums tracking-tight">{card.value}</span>
              <span className="mt-1 block text-xs text-muted">{card.hint}</span>
            </a>
          </li>
        ))}
      </ul>

      {subscription ? (
        <section
          className="mt-4 rounded-lg border border-line bg-surface/40 px-4 py-3 text-sm"
          data-testid="subscription-card"
        >
          <p className="font-mono text-[10px] uppercase tracking-[0.12em] text-primary">Suscripción SaaS</p>
          <p className="mt-1 text-foreground">
            Plan <span className="font-semibold" data-testid="subscription-plan">{subscription.plan}</span>
            {subscription.in_trial ? (
              <>
                {' '}· prueba gratuita ({subscription.trial_days_left ?? 0} días restantes, funciones Pro)
              </>
            ) : null}
            {' '}· unidades activas:{' '}
            <span className="font-semibold tabular-nums" data-testid="subscription-units">
              {subscription.active_units}
            </span>
            {subscription.unit_limit !== null ? <> / límite {subscription.unit_limit}</> : null}
            {' '}· tarifa mensual:{' '}
            <span className="font-semibold tabular-nums" data-testid="subscription-fee">
              {formatCents(Number(subscription.monthly_fee_cents), 'USD')}
            </span>
          </p>
          {subscription.over_limit ? (
            <p className="mt-1 text-xs font-semibold text-coral" data-testid="subscription-over-limit">
              La PH supera el límite del plan Free; actualiza el plan para agregar o reactivar unidades.
            </p>
          ) : null}
          {subscription.below_minimum_units ? (
            <p className="mt-1 text-xs text-warn">
              El plan Volumen requiere al menos 100 unidades activas.
            </p>
          ) : null}
        </section>
      ) : null}

      {requestedKpi ? (
        <section
          className="mt-8 rounded-lg border border-line bg-surface/40 px-4 py-4"
          data-testid="kpi-drilldown"
        >
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="font-serif text-xl tracking-tight">
                {KPI_LABELS[requestedKpi]} · movimientos
              </h2>
              <p className="text-xs text-muted">
                {drill.length} movimientos al corte {asOf} · período {month}
              </p>
            </div>
            <a
              href={`/api/communities/${community}/kpis/${requestedKpi}/export?month=${month}&as_of=${asOf}`}
              data-testid="kpi-export"
              className="rounded-md bg-primary px-3 py-1.5 text-sm font-semibold text-primary-foreground hover:opacity-90"
            >
              Exportar CSV
            </a>
          </div>
          {drill.length === 0 ? (
            <p className="mt-3 text-sm text-muted">
              Sin movimientos para este KPI en el corte seleccionado.
            </p>
          ) : (
            <div className="mt-3 overflow-x-auto rounded-lg border border-line" tabIndex={0}>
              <table className="w-full text-left text-sm">
                <thead className="bg-surface/70 text-xs uppercase tracking-wide text-muted">
                  <tr>
                    <th className="px-3 py-2">Fecha</th>
                    <th className="px-3 py-2">Referencia</th>
                    <th className="px-3 py-2">Descripción</th>
                    <th className="px-3 py-2">Unidad</th>
                    <th className="px-3 py-2 text-right">Monto</th>
                  </tr>
                </thead>
                <tbody>
                  {drill.slice(0, 200).map((row, index) => (
                    <tr key={`${row.reference}-${index}`} className="border-t border-line/70">
                      <td className="px-3 py-2 font-mono text-xs">{row.date}</td>
                      <td className="px-3 py-2 font-mono text-xs">{row.reference}</td>
                      <td className="px-3 py-2">{row.description}</td>
                      <td className="px-3 py-2">{row.unitCode ?? '—'}</td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {formatCents(row.amountCents, currency)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </section>
      ) : (
        <p className="mt-4 text-sm text-muted">
          Haz clic en cualquiera de los KPIs para ver la lista de movimientos que lo componen y
          exportarla a CSV.
        </p>
      )}

      <div className="mt-8 grid gap-4 lg:grid-cols-2">
        <section className="rounded-lg border border-line px-4 py-4">
          <h2 className="font-serif text-lg tracking-tight">Morosidad por torre</h2>
          {towers.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Sin torres o unidades activas.</p>
          ) : (
            <table className="mt-3 w-full text-left text-sm" data-testid="tower-delinquency">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-1">Torre</th>
                  <th className="py-1 text-right">Unidades</th>
                  <th className="py-1 text-right">Morosas</th>
                  <th className="py-1 text-right">Vencido</th>
                </tr>
              </thead>
              <tbody>
                {towers.map((tower) => (
                  <tr key={tower.towerName} className="border-t border-line/70">
                    <td className="py-1.5">{tower.towerName}</td>
                    <td className="py-1.5 text-right tabular-nums">{tower.units}</td>
                    <td className="py-1.5 text-right tabular-nums">{tower.overdueUnits}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {formatCents(tower.overdueCents, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>

        <section className="rounded-lg border border-line px-4 py-4">
          <h2 className="font-serif text-lg tracking-tight">Ingresos vs. egresos</h2>
          {series.length === 0 ? (
            <p className="mt-2 text-sm text-muted">Aún no hay movimientos en el libro mayor.</p>
          ) : (
            <table className="mt-3 w-full text-left text-sm" data-testid="income-expense">
              <thead className="text-xs uppercase tracking-wide text-muted">
                <tr>
                  <th className="py-1">Mes</th>
                  <th className="py-1 text-right">Ingresos</th>
                  <th className="py-1 text-right">Gastos</th>
                  <th className="py-1 text-right">Neto</th>
                </tr>
              </thead>
              <tbody>
                {series.map((row) => (
                  <tr key={row.month} className="border-t border-line/70">
                    <td className="py-1.5 font-mono text-xs">{row.month}</td>
                    <td className="py-1.5 text-right tabular-nums">
                      {formatCents(row.incomeCents, currency)}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">
                      {formatCents(row.expenseCents, currency)}
                    </td>
                    <td className="py-1.5 text-right tabular-nums">
                      {formatCents(row.netCents, currency)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </section>
      </div>

      {budgetRows.length > 0 ? (
        <section className="mt-4 rounded-lg border border-line px-4 py-4">
          <h2 className="font-serif text-lg tracking-tight">
            Ejecución presupuestaria {budgetYear}
          </h2>
          <table className="mt-3 w-full text-left text-sm" data-testid="budget-execution">
            <thead className="text-xs uppercase tracking-wide text-muted">
              <tr>
                <th className="py-1">Rubro</th>
                <th className="py-1 text-right">Presupuesto anual</th>
                <th className="py-1 text-right">Presupuestado al corte</th>
                <th className="py-1 text-right">Ejecutado (libro mayor)</th>
                <th className="py-1 text-right">Variación</th>
                <th className="py-1 text-right">% ejecución</th>
              </tr>
            </thead>
            <tbody>
              {budgetRows.map((row) => (
                <tr key={row.kind} className="border-t border-line/70">
                  <td className="py-1.5">
                    {row.kind === 'income'
                      ? 'Ingresos'
                      : row.kind === 'reserve'
                        ? 'Fondo para Imprevistos'
                        : 'Gastos'}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatCents(row.budgetedAnnualCents, currency)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatCents(row.budgetedToDateCents, currency)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatCents(row.actualCents, currency)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {formatCents(row.varianceCents, currency)}
                  </td>
                  <td className="py-1.5 text-right tabular-nums">
                    {(row.executionBps / 100).toFixed(2)} %
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </section>
      ) : null}

      <div className="mt-6 flex flex-wrap gap-4 text-sm">
        <Link href={`/admin/${community}/finanzas`} className="font-semibold text-primary hover:underline">
          Finanzas y facturación →
        </Link>
        <Link href={`/admin/${community}/conciliacion`} className="font-semibold text-primary hover:underline">
          Conciliación bancaria →
        </Link>
        <Link href={`/admin/${community}/estructura`} className="font-semibold text-primary hover:underline">
          Estructura →
        </Link>
        <Link href={`/admin/${community}/personas`} className="font-semibold text-primary hover:underline">
          Personas e invitaciones →
        </Link>
      </div>
    </div>
  );
}

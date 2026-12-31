import type { SupabaseClient } from '@supabase/supabase-js';
import type { Currency } from '@/lib/money';
import { dateInPanama } from '@/modules/billing/statement';
import type {
  AccountType,
  KpiInput,
  KpiSet,
  LedgerEntryLite,
  OpenChargeLite,
  UnitLite,
} from '@/modules/ledger/reports';

export interface KpiRpcRow {
  community_id: string;
  as_of: string;
  month: string;
  collection_cents: number;
  collection_count: number;
  expenses_cents: number;
  expenses_count: number;
  cash_cents: number;
  reserve_balance_cents: number;
  receivables_ledger_cents: number;
  credit_balance_cents: number;
  open_receivables_cents: number;
  overdue_cents: number;
  overdue_charges: number;
  delinquency_rate_bps: number;
  units_total: number;
  units_delinquent: number;
  units_up_to_date: number;
}

export function kpiRpcToSet(row: KpiRpcRow, currency: Currency): KpiSet {
  return {
    asOf: row.as_of,
    month: row.month,
    currency,
    collectionCents: Number(row.collection_cents),
    collectionCount: Number(row.collection_count),
    expensesCents: Number(row.expenses_cents),
    expensesCount: Number(row.expenses_count),
    cashCents: Number(row.cash_cents),
    reserveBalanceCents: Number(row.reserve_balance_cents),
    receivablesLedgerCents: Number(row.receivables_ledger_cents),
    creditBalanceCents: Number(row.credit_balance_cents),
    openReceivablesCents: Number(row.open_receivables_cents),
    overdueCents: Number(row.overdue_cents),
    overdueCharges: Number(row.overdue_charges),
    delinquencyRateBps: Number(row.delinquency_rate_bps),
    unitsTotal: Number(row.units_total),
    unitsDelinquent: Number(row.units_delinquent),
    unitsUpToDate: Number(row.units_up_to_date),
  };
}

type EntryRow = {
  id: string;
  transaction_id: string;
  unit_id: string | null;
  debit_cents: number | string;
  credit_cents: number | string;
  memo: string | null;
  created_at: string;
  ledger_accounts: { code: string; type: string; name: string } | null;
  ledger_transactions: { kind: string } | null;
  units: { code: string } | null;
};

type ChargeRow = {
  id: string;
  unit_id: string;
  folio: string;
  description: string;
  due_date: string;
  amount_cents: number | string;
  status: string;
  units: { code: string; tower: { name: string } | null } | null;
  payment_allocations: Array<{ amount_cents: number | string }>;
};

type UnitRow = {
  id: string;
  code: string;
  status: string;
  tower: { name: string } | null;
};

/**
 * Carga las entradas del libro mayor, cargos abiertos y unidades para el panel
 * y los reportes. Usa RLS: staff/junta ven todo su libro; no se usa en páginas
 * de propietarios (que van a /mi-espacio).
 */
export async function loadKpiInput(
  supabase: SupabaseClient,
  communityId: string,
  month: string,
  asOf: string,
  currency: Currency,
): Promise<KpiInput> {
  const [entriesResult, chargesResult, unitsResult] = await Promise.all([
    supabase
      .from('ledger_entries')
      .select(
        'id, transaction_id, unit_id, debit_cents, credit_cents, memo, created_at, ledger_accounts(code, type, name), ledger_transactions(kind), units(code)',
      )
      .eq('community_id', communityId)
      .order('created_at', { ascending: true })
      .limit(20000),
    supabase
      .from('charges')
      .select(
        'id, unit_id, folio, description, due_date, amount_cents, status, units(code, tower:towers(name)), payment_allocations(amount_cents)',
      )
      .eq('community_id', communityId)
      .in('status', ['open', 'partial'])
      .limit(5000),
    supabase
      .from('units')
      .select('id, code, status, tower:towers(name)')
      .eq('community_id', communityId)
      .order('code')
      .limit(5000),
  ]);
  if (entriesResult.error) throw entriesResult.error;
  if (chargesResult.error) throw chargesResult.error;
  if (unitsResult.error) throw unitsResult.error;

  const entries: LedgerEntryLite[] = ((entriesResult.data ?? []) as unknown as EntryRow[])
    .filter((row) => row.ledger_accounts !== null)
    .map((row) => ({
      id: row.id,
      transactionId: row.transaction_id,
      txnKind: row.ledger_transactions?.kind ?? 'charge',
      accountCode: row.ledger_accounts?.code ?? '',
      accountType: (row.ledger_accounts?.type ?? 'asset') as AccountType,
      accountName: row.ledger_accounts?.name ?? '',
      unitId: row.unit_id,
      unitCode: row.units?.code ?? null,
      debitCents: Number(row.debit_cents),
      creditCents: Number(row.credit_cents),
      date: dateInPanama(row.created_at),
      memo: row.memo,
    }));

  const charges: OpenChargeLite[] = ((chargesResult.data ?? []) as unknown as ChargeRow[]).map(
    (row) => ({
      id: row.id,
      unitId: row.unit_id,
      unitCode: row.units?.code ?? '—',
      towerName: row.units?.tower?.name ?? null,
      folio: row.folio,
      description: row.description,
      dueDate: row.due_date,
      amountCents: Number(row.amount_cents),
      paidCents: (row.payment_allocations ?? []).reduce(
        (sum, allocation) => sum + Number(allocation.amount_cents),
        0,
      ),
      status: row.status,
    }),
  );

  const units: UnitLite[] = ((unitsResult.data ?? []) as unknown as UnitRow[]).map((row) => ({
    id: row.id,
    code: row.code,
    towerName: row.tower?.name ?? null,
    active: row.status === 'active',
  }));

  return { month, asOf, currency, entries, charges, units };
}

/**
 * Panel y reportes (US4 / FR-034..FR-037): KPIs derivados del libro mayor y de
 * los cargos abiertos (que a su vez son asientos), con drill-down y CSV.
 * Funciones puras: mismas entradas → mismos números que la vista `community_kpis`.
 */
import { DomainValidationError } from '@/lib/errors';
import type { Currency } from '@/lib/money';

export type KpiKey = 'collection' | 'expenses' | 'cash' | 'overdue' | 'up_to_date';
export const KPI_KEYS: readonly KpiKey[] = ['collection', 'expenses', 'cash', 'overdue', 'up_to_date'];

export type AccountType = 'asset' | 'liability' | 'equity' | 'income' | 'expense';

export interface LedgerEntryLite {
  id: string;
  transactionId: string;
  txnKind: string;
  accountCode: string;
  accountType: AccountType;
  accountName: string;
  unitId: string | null;
  unitCode: string | null;
  debitCents: number;
  creditCents: number;
  /** Fecha calendario en America/Panama (YYYY-MM-DD). */
  date: string;
  memo: string | null;
}

export interface OpenChargeLite {
  id: string;
  unitId: string;
  unitCode: string;
  towerName: string | null;
  folio: string;
  description: string;
  dueDate: string;
  amountCents: number;
  paidCents: number;
  status: string;
}

export interface UnitLite {
  id: string;
  code: string;
  towerName: string | null;
  active: boolean;
}

export interface KpiSet {
  asOf: string;
  month: string;
  currency: Currency;
  collectionCents: number;
  collectionCount: number;
  expensesCents: number;
  expensesCount: number;
  cashCents: number;
  reserveBalanceCents: number;
  receivablesLedgerCents: number;
  creditBalanceCents: number;
  openReceivablesCents: number;
  overdueCents: number;
  overdueCharges: number;
  delinquencyRateBps: number;
  unitsTotal: number;
  unitsDelinquent: number;
  unitsUpToDate: number;
}

const PERIOD_RE = /^\d{4}-(0[1-9]|1[0-2])$/;
const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

export function assertPeriod(month: string): void {
  if (!PERIOD_RE.test(month)) {
    throw new DomainValidationError('month', 'El período debe tener el formato YYYY-MM');
  }
}

export function assertCutoffDate(asOf: string, field = 'as_of'): void {
  if (!DATE_RE.test(asOf)) {
    throw new DomainValidationError(field, 'La fecha de corte debe tener el formato YYYY-MM-DD');
  }
}

export function chargeRemaining(charge: OpenChargeLite): number {
  return Math.max(0, charge.amountCents - charge.paidCents);
}

export function isOverdue(charge: OpenChargeLite, asOf: string): boolean {
  return chargeRemaining(charge) > 0 && charge.dueDate < asOf;
}

export interface KpiInput {
  month: string;
  asOf: string;
  currency: Currency;
  entries: readonly LedgerEntryLite[];
  charges: readonly OpenChargeLite[];
  units: readonly UnitLite[];
}

export function computeKpis(input: KpiInput): KpiSet {
  const { month, asOf } = input;
  assertPeriod(month);
  assertCutoffDate(asOf);
  const upTo = input.entries.filter((entry) => entry.date <= asOf);
  const inMonth = upTo.filter((entry) => entry.date.slice(0, 7) === month);

  let collectionCents = 0;
  const collectionTxns = new Set<string>();
  let expensesCents = 0;
  const expenseTxns = new Set<string>();
  for (const entry of inMonth) {
    if (entry.accountCode === '1100' && (entry.txnKind === 'payment' || entry.txnKind === 'credit_note')) {
      collectionCents += entry.creditCents - entry.debitCents;
      collectionTxns.add(entry.transactionId);
    }
    if (entry.accountType === 'expense') {
      expensesCents += entry.debitCents - entry.creditCents;
      expenseTxns.add(entry.transactionId);
    }
  }

  let cashCents = 0;
  let reserveBalanceCents = 0;
  let receivablesLedgerCents = 0;
  const unitBalances = new Map<string, number>();
  for (const entry of upTo) {
    if (entry.accountType === 'asset' && entry.accountCode !== '1100') {
      cashCents += entry.debitCents - entry.creditCents;
    }
    if (entry.accountCode === '4010') {
      reserveBalanceCents += entry.creditCents - entry.debitCents;
    }
    if (entry.accountCode === '1100') {
      receivablesLedgerCents += entry.debitCents - entry.creditCents;
    }
    if (entry.unitId) {
      unitBalances.set(entry.unitId, (unitBalances.get(entry.unitId) ?? 0) + entry.debitCents - entry.creditCents);
    }
  }
  let creditBalanceCents = 0;
  for (const balance of unitBalances.values()) {
    if (balance < 0) creditBalanceCents += -balance;
  }

  let openReceivablesCents = 0;
  let overdueCents = 0;
  let overdueCharges = 0;
  const overdueUnitIds = new Set<string>();
  for (const charge of input.charges) {
    const amount = chargeRemaining(charge);
    if (amount <= 0) continue;
    openReceivablesCents += amount;
    if (charge.dueDate < asOf) {
      overdueCents += amount;
      overdueCharges += 1;
      overdueUnitIds.add(charge.unitId);
    }
  }

  const activeUnits = input.units.filter((unit) => unit.active);
  const unitsTotal = activeUnits.length;
  const unitsDelinquent = activeUnits.filter((unit) => overdueUnitIds.has(unit.id)).length;
  const delinquencyRateBps =
    openReceivablesCents > 0 ? Math.round((overdueCents * 10_000) / openReceivablesCents) : 0;

  return {
    asOf,
    month,
    currency: input.currency,
    collectionCents,
    collectionCount: collectionTxns.size,
    expensesCents,
    expensesCount: expenseTxns.size,
    cashCents,
    reserveBalanceCents,
    receivablesLedgerCents,
    creditBalanceCents,
    openReceivablesCents,
    overdueCents,
    overdueCharges,
    delinquencyRateBps,
    unitsTotal,
    unitsDelinquent,
    unitsUpToDate: Math.max(0, unitsTotal - unitsDelinquent),
  };
}

export interface DrillRow {
  date: string;
  reference: string;
  description: string;
  unitCode: string | null;
  amountCents: number;
}

const TXN_LABELS: Record<string, string> = {
  payment: 'Pago recibido',
  credit_note: 'Reembolso / nota de crédito',
};

/** Movimientos del KPI "recaudación del mes": transacciones sobre la cartera (1100). */
export function drillCollection(
  entries: readonly LedgerEntryLite[],
  month: string,
  asOf: string,
): DrillRow[] {
  assertPeriod(month);
  assertCutoffDate(asOf);
  const grouped = new Map<string, DrillRow>();
  for (const entry of entries) {
    if (entry.date > asOf || entry.date.slice(0, 7) !== month) continue;
    if (entry.accountCode !== '1100') continue;
    if (entry.txnKind !== 'payment' && entry.txnKind !== 'credit_note') continue;
    const net = entry.creditCents - entry.debitCents;
    const current = grouped.get(entry.transactionId);
    if (current) {
      current.amountCents += net;
      if (!current.unitCode && entry.unitCode) current.unitCode = entry.unitCode;
      continue;
    }
    grouped.set(entry.transactionId, {
      date: entry.date,
      reference: entry.transactionId.slice(0, 8),
      description: entry.memo ?? TXN_LABELS[entry.txnKind] ?? entry.txnKind,
      unitCode: entry.unitCode,
      amountCents: net,
    });
  }
  return [...grouped.values()].sort((a, b) => a.date.localeCompare(b.date));
}

/** Movimientos del KPI "gastos del mes": asientos de cuentas de gasto. */
export function drillExpenses(
  entries: readonly LedgerEntryLite[],
  month: string,
  asOf: string,
): DrillRow[] {
  assertPeriod(month);
  assertCutoffDate(asOf);
  return entries
    .filter(
      (entry) =>
        entry.accountType === 'expense' && entry.date <= asOf && entry.date.slice(0, 7) === month,
    )
    .map((entry) => ({
      date: entry.date,
      reference: entry.transactionId.slice(0, 8),
      description: `${entry.accountName}${entry.memo ? ` · ${entry.memo}` : ''}`,
      unitCode: entry.unitCode,
      amountCents: entry.debitCents - entry.creditCents,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Movimientos del KPI "saldo de caja": cuentas de activo distintas de cartera. */
export function drillCash(entries: readonly LedgerEntryLite[], asOf: string): DrillRow[] {
  assertCutoffDate(asOf);
  return entries
    .filter(
      (entry) => entry.accountType === 'asset' && entry.accountCode !== '1100' && entry.date <= asOf,
    )
    .map((entry) => ({
      date: entry.date,
      reference: entry.transactionId.slice(0, 8),
      description: `${entry.accountName}${entry.memo ? ` · ${entry.memo}` : ''}`,
      unitCode: entry.unitCode,
      amountCents: entry.debitCents - entry.creditCents,
    }))
    .sort((a, b) => a.date.localeCompare(b.date));
}

/** Cargos vencidos con saldo pendiente al corte. */
export function drillOverdue(charges: readonly OpenChargeLite[], asOf: string): DrillRow[] {
  assertCutoffDate(asOf);
  return charges
    .filter((charge) => isOverdue(charge, asOf))
    .map((charge) => ({
      date: charge.dueDate,
      reference: charge.folio,
      description: charge.description,
      unitCode: charge.unitCode,
      amountCents: chargeRemaining(charge),
    }))
    .sort((a, b) => a.date.localeCompare(b.date) || a.reference.localeCompare(b.reference));
}

/** Saldo y estado (al día / morosa / a favor) por unidad activa al corte. */
export function drillUnits(
  units: readonly UnitLite[],
  entries: readonly LedgerEntryLite[],
  charges: readonly OpenChargeLite[],
  asOf: string,
): DrillRow[] {
  assertCutoffDate(asOf);
  const balances = new Map<string, number>();
  for (const entry of entries) {
    if (entry.unitId && entry.date <= asOf) {
      balances.set(entry.unitId, (balances.get(entry.unitId) ?? 0) + entry.debitCents - entry.creditCents);
    }
  }
  const overdueByUnit = new Map<string, number>();
  for (const charge of charges) {
    if (isOverdue(charge, asOf)) {
      overdueByUnit.set(charge.unitId, (overdueByUnit.get(charge.unitId) ?? 0) + chargeRemaining(charge));
    }
  }
  return units
    .filter((unit) => unit.active)
    .map((unit) => {
      const balance = balances.get(unit.id) ?? 0;
      const overdue = overdueByUnit.get(unit.id) ?? 0;
      const status = overdue > 0 ? 'Morosa' : balance < 0 ? 'A favor' : 'Al día';
      return {
        date: asOf,
        reference: unit.code,
        description: status,
        unitCode: unit.code,
        amountCents: balance,
      };
    })
    .sort((a, b) => (a.unitCode ?? '').localeCompare(b.unitCode ?? ''));
}

export function drillRows(
  kpi: KpiKey,
  input: KpiInput,
): DrillRow[] {
  switch (kpi) {
    case 'collection':
      return drillCollection(input.entries, input.month, input.asOf);
    case 'expenses':
      return drillExpenses(input.entries, input.month, input.asOf);
    case 'cash':
      return drillCash(input.entries, input.asOf);
    case 'overdue':
      return drillOverdue(input.charges, input.asOf);
    case 'up_to_date':
      return drillUnits(input.units, input.entries, input.charges, input.asOf);
  }
}

export function signedDecimalString(cents: number): string {
  const sign = cents < 0 ? '-' : '';
  const abs = Math.abs(cents);
  return `${sign}${Math.floor(abs / 100)}.${String(abs % 100).padStart(2, '0')}`;
}

export function buildCsv(
  headers: readonly string[],
  rows: ReadonlyArray<ReadonlyArray<string | number | null>>,
): string {
  const escape = (value: string | number | null | undefined): string => {
    if (value === null || value === undefined) return '';
    const text = String(value);
    return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
  };
  return (
    [headers.map(escape).join(','), ...rows.map((row) => row.map(escape).join(','))].join('\r\n') +
    '\r\n'
  );
}

export const KPI_CSV_HEADERS = ['Fecha', 'Referencia', 'Descripción', 'Unidad', 'Monto'] as const;

export function kpiCsv(kpi: KpiKey, input: KpiInput): string {
  const rows = drillRows(kpi, input);
  return buildCsv(
    KPI_CSV_HEADERS,
    rows.map((row) => [
      row.date,
      row.reference,
      row.description,
      row.unitCode ?? '',
      signedDecimalString(row.amountCents),
    ]),
  );
}

export interface TowerDelinquency {
  towerName: string;
  units: number;
  overdueUnits: number;
  overdueCents: number;
}

/** Reporte FR-037: morosidad por torre al corte. */
export function delinquencyByTower(
  charges: readonly OpenChargeLite[],
  units: readonly UnitLite[],
  asOf: string,
): TowerDelinquency[] {
  assertCutoffDate(asOf);
  const overdueByUnit = new Map<string, number>();
  for (const charge of charges) {
    if (isOverdue(charge, asOf)) {
      overdueByUnit.set(charge.unitId, (overdueByUnit.get(charge.unitId) ?? 0) + chargeRemaining(charge));
    }
  }
  const towers = new Map<string, TowerDelinquency>();
  for (const unit of units) {
    if (!unit.active) continue;
    const name = unit.towerName ?? 'Sin torre';
    const current = towers.get(name) ?? { towerName: name, units: 0, overdueUnits: 0, overdueCents: 0 };
    current.units += 1;
    const overdue = overdueByUnit.get(unit.id) ?? 0;
    if (overdue > 0) {
      current.overdueUnits += 1;
      current.overdueCents += overdue;
    }
    towers.set(name, current);
  }
  return [...towers.values()].sort((a, b) => a.towerName.localeCompare(b.towerName));
}

export interface MonthIncomeExpense {
  month: string;
  incomeCents: number;
  expenseCents: number;
  netCents: number;
}

/** Reporte FR-037: ingresos vs. egresos por mes (últimos `maxMonths` con datos). */
export function incomeVsExpenses(
  entries: readonly LedgerEntryLite[],
  maxMonths = 6,
): MonthIncomeExpense[] {
  const byMonth = new Map<string, MonthIncomeExpense>();
  for (const entry of entries) {
    const month = entry.date.slice(0, 7);
    const current = byMonth.get(month) ?? { month, incomeCents: 0, expenseCents: 0, netCents: 0 };
    if (entry.accountType === 'income') current.incomeCents += entry.creditCents - entry.debitCents;
    if (entry.accountType === 'expense') current.expenseCents += entry.debitCents - entry.creditCents;
    byMonth.set(month, current);
  }
  return [...byMonth.values()]
    .map((row) => ({ ...row, netCents: row.incomeCents - row.expenseCents }))
    .sort((a, b) => a.month.localeCompare(b.month))
    .slice(-maxMonths);
}

export interface BudgetExecutionRow {
  kind: 'income' | 'reserve' | 'expense';
  budgetedAnnualCents: number;
  budgetedToDateCents: number;
  actualCents: number;
  varianceCents: number;
  executionBps: number;
}

/** Reporte FR-037: ejecución presupuestaria (presupuesto anual vs. libro mayor). */
export function budgetExecution(
  budget: {
    year: number;
    reserveAnnualCents: number;
    lines: ReadonlyArray<{ kind: string; annualCents: number }>;
  },
  entries: readonly LedgerEntryLite[],
  asOf: string,
): BudgetExecutionRow[] {
  assertCutoffDate(asOf);
  const year = Number(asOf.slice(0, 4));
  const monthNumber = Number(asOf.slice(5, 7));
  const monthsElapsed = year > budget.year ? 12 : year === budget.year ? monthNumber : 0;

  const budgetByKind = { income: 0, reserve: budget.reserveAnnualCents, expense: 0 };
  for (const line of budget.lines) {
    if (line.kind === 'income') budgetByKind.income += line.annualCents;
    if (line.kind === 'expense') budgetByKind.expense += line.annualCents;
  }

  const actual = { income: 0, reserve: 0, expense: 0 };
  for (const entry of entries) {
    if (entry.date.slice(0, 4) !== String(budget.year) || entry.date > asOf) continue;
    if (entry.accountType === 'income') {
      if (entry.accountCode === '4010') actual.reserve += entry.creditCents - entry.debitCents;
      else actual.income += entry.creditCents - entry.debitCents;
    }
    if (entry.accountType === 'expense') actual.expense += entry.debitCents - entry.creditCents;
  }

  const kinds: Array<'income' | 'reserve' | 'expense'> = ['income', 'reserve', 'expense'];
  return kinds.map((kind) => {
    const budgetedAnnualCents = budgetByKind[kind];
    const budgetedToDateCents = Math.round((budgetedAnnualCents * monthsElapsed) / 12);
    const actualCents = actual[kind];
    return {
      kind,
      budgetedAnnualCents,
      budgetedToDateCents,
      actualCents,
      varianceCents: actualCents - budgetedToDateCents,
      executionBps: budgetedToDateCents > 0 ? Math.round((actualCents * 10_000) / budgetedToDateCents) : 0,
    };
  });
}

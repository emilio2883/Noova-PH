import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import {
  KPI_KEYS,
  budgetExecution,
  buildCsv,
  computeKpis,
  delinquencyByTower,
  drillCash,
  drillCollection,
  drillExpenses,
  drillOverdue,
  drillRows,
  drillUnits,
  incomeVsExpenses,
  kpiCsv,
  signedDecimalString,
  type KpiInput,
  type LedgerEntryLite,
  type OpenChargeLite,
  type UnitLite,
} from '@/modules/ledger/reports';

const UNITS: UnitLite[] = [
  { id: 'u1', code: 'A-101', towerName: 'Torre A', active: true },
  { id: 'u2', code: 'A-102', towerName: 'Torre A', active: true },
  { id: 'u3', code: 'B-101', towerName: 'Torre B', active: true },
  { id: 'u4', code: 'B-102', towerName: 'Torre B', active: true },
  { id: 'u5', code: 'Z-001', towerName: null, active: false },
];

function entry(overrides: Partial<LedgerEntryLite> & { id: string; transactionId: string }): LedgerEntryLite {
  return {
    txnKind: 'charge',
    accountCode: '1100',
    accountType: 'asset',
    accountName: 'Cartera de unidades',
    unitId: null,
    unitCode: null,
    debitCents: 0,
    creditCents: 0,
    date: '2026-01-10',
    memo: null,
    ...overrides,
  };
}

// Libro mayor de enero 2026: cargos por 101 000, pagos por 85 300 (uno con exceso),
// gasto de comisión de 758.
const ENTRIES: LedgerEntryLite[] = [
  entry({ id: 'e1', transactionId: 't-charge-1', unitId: 'u1', unitCode: 'A-101', debitCents: 30_300, memo: 'Cuota ordinaria 2026-01' }),
  entry({ id: 'e2', transactionId: 't-charge-1', accountCode: '4000', accountType: 'income', accountName: 'Cuotas ordinarias', creditCents: 30_000 }),
  entry({ id: 'e3', transactionId: 't-charge-1', accountCode: '4010', accountType: 'income', accountName: 'Fondo para Imprevistos', creditCents: 300 }),
  entry({ id: 'e4', transactionId: 't-charge-2', unitId: 'u2', unitCode: 'A-102', debitCents: 20_200, memo: 'Cuota ordinaria 2026-01' }),
  entry({ id: 'e5', transactionId: 't-charge-2', accountCode: '4000', accountType: 'income', accountName: 'Cuotas ordinarias', creditCents: 20_000 }),
  entry({ id: 'e6', transactionId: 't-charge-2', accountCode: '4010', accountType: 'income', accountName: 'Fondo para Imprevistos', creditCents: 200 }),
  entry({ id: 'e7', transactionId: 't-charge-3', unitId: 'u3', unitCode: 'B-101', debitCents: 40_400, memo: 'Cuota ordinaria 2026-01' }),
  entry({ id: 'e8', transactionId: 't-charge-3', accountCode: '4000', accountType: 'income', accountName: 'Cuotas ordinarias', creditCents: 40_000 }),
  entry({ id: 'e9', transactionId: 't-charge-3', accountCode: '4010', accountType: 'income', accountName: 'Fondo para Imprevistos', creditCents: 400 }),
  entry({ id: 'e10', transactionId: 't-charge-4', unitId: 'u4', unitCode: 'B-102', debitCents: 10_100, memo: 'Cuota ordinaria 2026-01' }),
  entry({ id: 'e11', transactionId: 't-charge-4', accountCode: '4000', accountType: 'income', accountName: 'Cuotas ordinarias', creditCents: 10_000 }),
  entry({ id: 'e12', transactionId: 't-charge-4', accountCode: '4010', accountType: 'income', accountName: 'Fondo para Imprevistos', creditCents: 100 }),
  // Pago online de A-101: banco 29 542 + comisión 758; cartera 30 300
  entry({ id: 'e13', transactionId: 't-pay-1', txnKind: 'payment', accountCode: '1010', accountType: 'asset', accountName: 'Banco', debitCents: 29_542, date: '2026-01-12', memo: 'Pago REC-202601-00001' }),
  entry({ id: 'e14', transactionId: 't-pay-1', txnKind: 'payment', accountCode: '5100', accountType: 'expense', accountName: 'Comisiones de PSP', debitCents: 758, date: '2026-01-12', memo: 'Comisión PSP REC-202601-00001' }),
  entry({ id: 'e15', transactionId: 't-pay-1', txnKind: 'payment', unitId: 'u1', unitCode: 'A-101', accountCode: '1100', creditCents: 30_300, date: '2026-01-12', memo: 'Pago REC-202601-00001' }),
  // Pago manual de B-101 por 50 000 (deja 9 600 a favor)
  entry({ id: 'e16', transactionId: 't-pay-2', txnKind: 'payment', accountCode: '1010', accountType: 'asset', accountName: 'Banco', debitCents: 50_000, date: '2026-01-20', memo: 'Pago REC-202601-00002' }),
  entry({ id: 'e17', transactionId: 't-pay-2', txnKind: 'payment', unitId: 'u3', unitCode: 'B-101', accountCode: '1100', creditCents: 50_000, date: '2026-01-20', memo: 'Pago REC-202601-00002' }),
  // Pago manual parcial de A-102 por 5 000
  entry({ id: 'e18', transactionId: 't-pay-3', txnKind: 'payment', accountCode: '1010', accountType: 'asset', accountName: 'Banco', debitCents: 5_000, date: '2026-01-25', memo: 'Pago REC-202601-00003' }),
  entry({ id: 'e19', transactionId: 't-pay-3', txnKind: 'payment', unitId: 'u2', unitCode: 'A-102', accountCode: '1100', creditCents: 5_000, date: '2026-01-25', memo: 'Pago REC-202601-00003' }),
  // Febrero: gasto operativo de 3 000 y un pago de 10 100 de B-102 (después del corte de enero)
  entry({ id: 'e20', transactionId: 't-exp-1', txnKind: 'expense', accountCode: '5000', accountType: 'expense', accountName: 'Gastos operativos', debitCents: 3_000, date: '2026-02-03', memo: 'Vigilancia' }),
  entry({ id: 'e21', transactionId: 't-pay-4', txnKind: 'payment', accountCode: '1010', accountType: 'asset', accountName: 'Banco', debitCents: 10_100, date: '2026-02-05', memo: 'Pago REC-202602-00001' }),
  entry({ id: 'e22', transactionId: 't-pay-4', txnKind: 'payment', unitId: 'u4', unitCode: 'B-102', accountCode: '1100', creditCents: 10_100, date: '2026-02-05', memo: 'Pago REC-202602-00001' }),
];

const CHARGES: OpenChargeLite[] = [
  { id: 'c1', unitId: 'u1', unitCode: 'A-101', towerName: 'Torre A', folio: 'C-1', description: 'Cuota ordinaria 2026-01', dueDate: '2026-01-10', amountCents: 30_300, paidCents: 30_300, status: 'paid' },
  { id: 'c2', unitId: 'u2', unitCode: 'A-102', towerName: 'Torre A', folio: 'C-2', description: 'Cuota ordinaria 2026-01', dueDate: '2026-01-10', amountCents: 20_200, paidCents: 5_000, status: 'partial' },
  { id: 'c3', unitId: 'u3', unitCode: 'B-101', towerName: 'Torre B', folio: 'C-3', description: 'Cuota ordinaria 2026-01', dueDate: '2026-01-10', amountCents: 40_400, paidCents: 40_400, status: 'paid' },
  { id: 'c4', unitId: 'u4', unitCode: 'B-102', towerName: 'Torre B', folio: 'C-4', description: 'Cuota ordinaria 2026-01', dueDate: '2026-01-10', amountCents: 10_100, paidCents: 0, status: 'open' },
];

describe('reports — KPIs derivados del libro mayor', () => {
  const input: KpiInput = {
    month: '2026-01',
    asOf: '2026-01-31',
    currency: 'USD',
    entries: ENTRIES,
    charges: CHARGES,
    units: UNITS,
  };

  it('calcula recaudación, gastos, caja, fondo y cartera al corte', () => {
    const kpis = computeKpis(input);
    expect(kpis).toMatchObject({
      asOf: '2026-01-31',
      month: '2026-01',
      collectionCents: 85_300,
      collectionCount: 3,
      expensesCents: 758,
      expensesCount: 1,
      cashCents: 84_542,
      reserveBalanceCents: 1_000,
      receivablesLedgerCents: 15_700,
      creditBalanceCents: 9_600,
      openReceivablesCents: 25_300,
      overdueCents: 25_300,
      overdueCharges: 2,
      delinquencyRateBps: 10_000,
      unitsTotal: 4,
      unitsDelinquent: 2,
      unitsUpToDate: 2,
    });
    // Invariante: cartera del libro mayor + saldos a favor = cargos abiertos.
    expect(kpis.receivablesLedgerCents + kpis.creditBalanceCents).toBe(kpis.openReceivablesCents);
    // Invariante: caja + cartera = ingresos − gastos.
    const income = ENTRIES.filter((e) => e.accountType === 'income').reduce((s, e) => s + e.creditCents - e.debitCents, 0);
    const expense = ENTRIES.filter((e) => e.accountType === 'expense' && e.date <= kpis.asOf).reduce((s, e) => s + e.debitCents - e.creditCents, 0);
    expect(kpis.cashCents + kpis.receivablesLedgerCents).toBe(income - expense);
  });

  it('respeta la fecha de corte y el mes consultado', () => {
    const february = computeKpis({
      ...input,
      month: '2026-02',
      asOf: '2026-02-28',
      charges: CHARGES.map((charge) =>
        charge.id === 'c4'
          ? { ...charge, paidCents: 10_100, status: 'paid' }
          : charge,
      ),
    });
    expect(february).toMatchObject({
      collectionCents: 10_100,
      collectionCount: 1,
      expensesCents: 3_000,
      expensesCount: 1,
      cashCents: 94_642,
      openReceivablesCents: 15_200,
      overdueCents: 15_200,
      unitsDelinquent: 1,
      unitsUpToDate: 3,
    });

    const midJanuary = computeKpis({ ...input, asOf: '2026-01-15' });
    expect(midJanuary.collectionCents).toBe(30_300);
    expect(midJanuary.cashCents).toBe(29_542);
    expect(midJanuary.expensesCents).toBe(758);
    expect(midJanuary.creditBalanceCents).toBe(0);
  });

  it('sin cargos abiertos la morosidad es 0 %', () => {
    const clean = computeKpis({ ...input, charges: [] });
    expect(clean).toMatchObject({ openReceivablesCents: 0, overdueCents: 0, delinquencyRateBps: 0 });
  });

  it('valida período y fecha de corte', () => {
    expect(() => computeKpis({ ...input, month: '2026-13' })).toThrow(DomainValidationError);
    expect(() => computeKpis({ ...input, asOf: '31/01/2026' })).toThrow(DomainValidationError);
    expect(() => computeKpis({ ...input, asOf: '2026-01-31 ' })).toThrow(DomainValidationError);
  });
});

describe('reports — drill-down y CSV', () => {
  const input: KpiInput = {
    month: '2026-01',
    asOf: '2026-01-31',
    currency: 'USD',
    entries: ENTRIES,
    charges: CHARGES,
    units: UNITS,
  };

  it('drill de recaudación agrupa por transacción y trae unidad y folio', () => {
    const rows = drillCollection(ENTRIES, '2026-01', '2026-01-31');
    expect(rows).toHaveLength(3);
    expect(rows[0]).toMatchObject({
      date: '2026-01-12',
      unitCode: 'A-101',
      description: 'Pago REC-202601-00001',
      amountCents: 30_300,
    });
    expect(rows.map((row) => row.amountCents)).toEqual([30_300, 50_000, 5_000]);
    expect(drillCollection(ENTRIES, '2026-02', '2026-02-28')[0]?.amountCents).toBe(10_100);
    expect(drillCollection(ENTRIES, '2026-01', '2026-01-15')).toHaveLength(1);
  });

  it('drill de gastos y de caja listan asientos con cuenta y memo', () => {
    const expenses = drillExpenses(ENTRIES, '2026-01', '2026-01-31');
    expect(expenses).toHaveLength(1);
    expect(expenses[0]).toMatchObject({
      date: '2026-01-12',
      description: 'Comisiones de PSP · Comisión PSP REC-202601-00001',
      amountCents: 758,
    });
    const cash = drillCash(ENTRIES, '2026-01-31');
    expect(cash).toHaveLength(3);
    expect(cash.map((row) => row.amountCents)).toEqual([29_542, 50_000, 5_000]);
    expect(drillCash(ENTRIES, '2026-02-28')).toHaveLength(4);
  });

  it('drill de cartera vencida y de unidades', () => {
    const overdue = drillOverdue(CHARGES, '2026-01-31');
    expect(overdue.map((row) => row.unitCode)).toEqual(['A-102', 'B-102']);
    expect(overdue.map((row) => row.amountCents)).toEqual([15_200,10_100]);

    const units = drillUnits(UNITS, ENTRIES, CHARGES, '2026-01-31');
    expect(units).toHaveLength(4); // excluye la inactiva
    expect(units.find((row) => row.unitCode === 'A-101')).toMatchObject({ description: 'Al día', amountCents: 0 });
    expect(units.find((row) => row.unitCode === 'A-102')).toMatchObject({ description: 'Morosa', amountCents: 15_200 });
    expect(units.find((row) => row.unitCode === 'B-101')).toMatchObject({ description: 'A favor', amountCents: -9_600 });
    expect(units.find((row) => row.unitCode === 'B-102')).toMatchObject({ description: 'Morosa', amountCents: 10_100 });
  });

  it('drillRows despacha cada KPI y exporta CSV escapado', () => {
    expect(drillRows('collection', input)).toHaveLength(3);
    expect(drillRows('expenses', input)).toHaveLength(1);
    expect(drillRows('cash', input)).toHaveLength(3);
    expect(drillRows('overdue', input)).toHaveLength(2);
    expect(drillRows('up_to_date', input)).toHaveLength(4);
    expect(KPI_KEYS).toHaveLength(5);

    const csv = kpiCsv('overdue', input);
    const lines = csv.trim().split('\r\n');
    expect(lines[0]).toBe('Fecha,Referencia,Descripción,Unidad,Monto');
    expect(lines[1]).toBe('2026-01-10,C-2,Cuota ordinaria 2026-01,A-102,152.00');
    expect(lines[2]).toBe('2026-01-10,C-4,Cuota ordinaria 2026-01,B-102,101.00');

    expect(signedDecimalString(-9_600)).toBe('-96.00');
    expect(signedDecimalString(5)).toBe('0.05');
    expect(buildCsv(['a', 'b'], [['con, coma", y "comillas"', null]])).toBe(
      'a,b\r\n"con, coma"", y ""comillas""",\r\n',
    );
  });
});

describe('reports — morosidad por torre, ingresos vs egresos y presupuesto', () => {
  it('agrupa la morosidad por torre', () => {
    const towers = delinquencyByTower(CHARGES, UNITS, '2026-01-31');
    expect(towers).toEqual([
      { towerName: 'Torre A', units: 2, overdueUnits: 1, overdueCents: 15_200 },
      { towerName: 'Torre B', units: 2, overdueUnits: 1, overdueCents: 10_100 },
    ]);
    expect(delinquencyByTower(CHARGES, UNITS, '2026-01-01')).toEqual([
      { towerName: 'Torre A', units: 2, overdueUnits: 0, overdueCents: 0 },
      { towerName: 'Torre B', units: 2, overdueUnits: 0, overdueCents: 0 },
    ]);
  });

  it('serie mensual de ingresos vs egresos', () => {
    const series = incomeVsExpenses(ENTRIES);
    expect(series).toEqual([
      { month: '2026-01', incomeCents: 101_000, expenseCents: 758, netCents: 100_242 },
      { month: '2026-02', incomeCents: 0, expenseCents: 3_000, netCents: -3_000 },
    ]);
    expect(incomeVsExpenses(ENTRIES, 1).map((row) => row.month)).toEqual(['2026-02']);
  });

  it('ejecución presupuestaria contra el libro mayor', () => {
    const rows = budgetExecution(
      {
        year: 2026,
        reserveAnnualCents: 12_000,
        lines: [
          { kind: 'income', annualCents: 1_200_000 },
          { kind: 'expense', annualCents: 600_000 },
          { kind: 'reserve', annualCents: 12_000 },
        ],
      },
      ENTRIES,
      '2026-01-31',
    );
    const income = rows.find((row) => row.kind === 'income');
    expect(income).toMatchObject({
      budgetedAnnualCents: 1_200_000,
      budgetedToDateCents: 100_000,
      actualCents: 100_000,
      varianceCents: 0,
      executionBps: 10_000,
    });
    const expense = rows.find((row) => row.kind === 'expense');
    expect(expense).toMatchObject({ budgetedToDateCents: 50_000, actualCents: 758, executionBps: 152 });
    const reserve = rows.find((row) => row.kind === 'reserve');
    expect(reserve).toMatchObject({ budgetedToDateCents: 1_000, actualCents: 1_000 });

    const endOfYear = budgetExecution(
      { year: 2026, reserveAnnualCents: 12_000, lines: [{ kind: 'income', annualCents: 1_200_000 }] },
      ENTRIES,
      '2027-03-15',
    );
    expect(endOfYear.find((row) => row.kind === 'income')).toMatchObject({
      budgetedToDateCents: 1_200_000,
      actualCents: 100_000,
      varianceCents: -1_100_000,
    });
  });
});

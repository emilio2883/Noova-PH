import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import {
  buildLateFeePlan,
  cappedLateFeeBps,
  computeLateFeeCents,
  daysBetween,
  daysOverdue,
  lateFeePlanTotalCents,
  todayInPanama,
} from '@/modules/billing/late-fees';
import {
  buildUnitStatement,
  dateInPanama,
  defaultStatementRange,
  validateStatementRange,
  type StatementChargeInput,
  type StatementEntryInput,
} from '@/modules/billing/statement';

describe('late fees — cálculo con tope legal', () => {
  it('calcula la fecha de hoy en America/Panama', () => {
    // 2026-01-04 02:00 UTC = 2026-01-03 21:00 en Panamá (UTC-5)
    expect(todayInPanama(new Date('2026-01-04T02:00:00.000Z'))).toBe('2026-01-03');
    expect(todayInPanama(new Date('2026-01-04T06:00:00.000Z'))).toBe('2026-01-04');
  });

  it('cuenta días vencidos y rechaza fechas inválidas', () => {
    expect(daysBetween('2026-01-05', '2026-02-04')).toBe(30);
    expect(daysOverdue('2026-01-05', '2026-01-05')).toBe(0);
    expect(daysOverdue('2026-01-05', '2026-01-01')).toBe(0);
    expect(() => daysBetween('2026-02-30', '2026-03-01')).toThrow(DomainValidationError);
    expect(() => daysBetween('05/01/2026', '2026-03-01')).toThrow(DomainValidationError);
  });

  it('aplica el porcentaje con tope de 2000 bps y redondeo half-up', () => {
    expect(cappedLateFeeBps(1_500)).toBe(1_500);
    expect(cappedLateFeeBps(2_500)).toBe(2_000);
    expect(computeLateFeeCents(18_500, 1_000)).toBe(1_850);
    expect(computeLateFeeCents(18_500, 2_500)).toBe(3_700);
    expect(computeLateFeeCents(100, 333)).toBe(3);
    expect(computeLateFeeCents(150, 333)).toBe(5);
    expect(computeLateFeeCents(18_500, 0)).toBe(0);
    expect(computeLateFeeCents(0, 2_000)).toBe(0);
    expect(computeLateFeeCents(18_500, 1_000, { daysOverdue: 0, prorate: true })).toBe(0);
  });

  it('prorratea por días cuando la PH lo configura', () => {
    expect(computeLateFeeCents(10_000, 2_000, { prorate: true, daysOverdue: 15 })).toBe(1_000);
    expect(computeLateFeeCents(10_000, 2_000, { prorate: true, daysOverdue: 30 })).toBe(2_000);
    expect(computeLateFeeCents(10_000, 2_000, { prorate: true, daysOverdue: 60 })).toBe(4_000);
    expect(() =>
      computeLateFeeCents(10_000, 2_000, { prorate: true, daysOverdue: 10, baseDays: 0 }),
    ).toThrow(DomainValidationError);
  });

  it('rechaza entradas inválidas', () => {
    expect(() => computeLateFeeCents(-1, 1_000)).toThrow(DomainValidationError);
    expect(() => computeLateFeeCents(10, -10)).toThrow(DomainValidationError);
    expect(() =>
      computeLateFeeCents(10, 1_000, { prorate: true, daysOverdue: 10, baseDays: 0 }),
    ).toThrow(DomainValidationError);
  });

  it('arma el plan solo con cargos vencidos, abiertos y no recargados', () => {
    const plan = buildLateFeePlan(
      [
        { id: 'c1', unitId: 'u1', amountCents: 20_000, dueDate: '2026-01-05', kind: 'ordinary', status: 'open' },
        { id: 'c2', unitId: 'u2', amountCents: 10_000, dueDate: '2026-01-05', kind: 'ordinary', status: 'partial' },
        { id: 'c3', unitId: 'u3', amountCents: 10_000, dueDate: '2026-02-15', kind: 'ordinary', status: 'open' },
        { id: 'c4', unitId: 'u1', amountCents: 5_000, dueDate: '2026-01-05', kind: 'fine', status: 'open' },
        { id: 'c5', unitId: 'u1', amountCents: 5_000, dueDate: '2026-01-05', kind: 'service', status: 'paid' },
        { id: 'c6', unitId: 'u1', amountCents: 5_000, dueDate: '2026-01-05', kind: 'extraordinary', status: 'open', alreadyCharged: true },
      ],
      { lateFeeBps: 1_000, cutoffDate: '2026-02-10' },
    );
    expect(plan).toEqual([
      { chargeId: 'c1', unitId: 'u1', amountCents: 20_000, daysOverdue: 36, feeCents: 2_000 },
      { chargeId: 'c2', unitId: 'u2', amountCents: 10_000, daysOverdue: 36, feeCents: 1_000 },
    ]);
    expect(lateFeePlanTotalCents(plan)).toBe(3_000);
    expect(buildLateFeePlan([], { lateFeeBps: 1_000, cutoffDate: '2026-02-10' })).toEqual([]);
    expect(
      buildLateFeePlan(
        [{ id: 'c1', unitId: 'u1', amountCents: 20_000, dueDate: '2026-01-05', kind: 'ordinary', status: 'open' }],
        { lateFeeBps: 0, cutoffDate: '2026-02-10' },
      ),
    ).toEqual([]);
  });
});

describe('statement — estado de cuenta por unidad', () => {
  const charges: StatementChargeInput[] = [
    { id: 'ch1', folio: 'C-202601-00001', description: 'Cuota ordinaria 2026-01', kind: 'ordinary', amountCents: 18_500, dueDate: '2026-01-05', status: 'open' },
    { id: 'ch2', folio: 'C-202601-00002', description: 'Recargo por mora 2026-01', kind: 'fine', amountCents: 1_850, dueDate: '2026-02-10', status: 'open' },
  ];
  const entries: StatementEntryInput[] = [
    {
      id: 'e0', transactionId: 't0', debitCents: 10_000, creditCents: 0, memo: null,
      createdAt: '2025-12-10T14:00:00.000Z', transactionKind: 'charge',
      transactionMetadata: { charge_id: 'ch0' },
    },
    {
      id: 'e1', transactionId: 't1', debitCents: 18_500, creditCents: 0, memo: 'Cuota',
      createdAt: '2026-01-02T15:00:00.000Z', transactionKind: 'charge',
      transactionMetadata: { charge_id: 'ch1' },
    },
    {
      id: 'e2', transactionId: 't1', debitCents: 500, creditCents: 0, memo: 'Fondo',
      createdAt: '2026-01-02T15:00:00.000Z', transactionKind: 'charge',
      transactionMetadata: { charge_id: 'ch1' },
    },
    {
      id: 'e3', transactionId: 't2', debitCents: 1_850, creditCents: 0, memo: null,
      createdAt: '2026-02-10T16:00:00.000Z', transactionKind: 'late_fee',
      transactionMetadata: { charge_id: 'ch2' },
    },
    {
      id: 'e4', transactionId: 't3', debitCents: 0, creditCents: 5_000, memo: null,
      createdAt: '2026-02-12T16:00:00.000Z', transactionKind: 'payment',
      transactionMetadata: {},
    },
    {
      id: 'e5', transactionId: 't4', debitCents: 0, creditCents: 0, memo: 'ajuste nulo',
      createdAt: '2026-02-13T16:00:00.000Z', transactionKind: 'adjustment',
      transactionMetadata: {},
    },
    {
      id: 'e6', transactionId: 't5', debitCents: 9_999, creditCents: 0, memo: null,
      createdAt: '2026-03-01T16:00:00.000Z', transactionKind: 'charge',
      transactionMetadata: {},
    },
  ];

  it('calcula saldo inicial, movimientos y saldo final', () => {
    const statement = buildUnitStatement({
      unitId: 'u1',
      unitCode: 'A-101',
      communityName: 'PH Demo',
      currency: 'USD',
      from: '2026-01-01',
      to: '2026-02-28',
      entries,
      charges,
    });

    expect(statement.openingBalanceCents).toBe(10_000);
    expect(statement.lines).toHaveLength(3);
    expect(statement.lines[0]).toMatchObject({
      date: '2026-01-02',
      description: 'Cuota ordinaria 2026-01',
      reference: 'C-202601-00001',
      amountCents: 19_000,
      balanceCents: 29_000,
    });
    expect(statement.lines[1]).toMatchObject({ amountCents: 1_850, balanceCents: 30_850 });
    expect(statement.lines[2]).toMatchObject({
      date: '2026-02-12',
      description: 'Pago',
      kind: 'payment',
      reference: null,
      amountCents: -5_000,
      balanceCents: 25_850,
    });
    expect(statement.totalChargesCents).toBe(20_850);
    expect(statement.totalCreditsCents).toBe(5_000);
    expect(statement.closingBalanceCents).toBe(25_850);
  });

  it('excluye movimientos posteriores al corte y respeta el rango', () => {
    const statement = buildUnitStatement({
      unitId: 'u1',
      unitCode: 'A-101',
      communityName: 'PH Demo',
      currency: 'PAB',
      from: '2026-02-01',
      to: '2026-02-28',
      entries,
      charges,
    });
    expect(statement.openingBalanceCents).toBe(29_000);
    expect(statement.lines.map((line) => line.transactionId)).toEqual(['t2', 't3']);
    expect(statement.closingBalanceCents).toBe(25_850);
  });

  it('convierte timestamps a fecha de Panamá', () => {
    expect(dateInPanama('2026-01-04T02:00:00.000Z')).toBe('2026-01-03');
    expect(defaultStatementRange('2026-12-30')).toEqual({ from: '2026-01-01', to: '2026-12-30' });
  });

  it('valida el rango de fechas', () => {
    expect(validateStatementRange('2026-01-01', '2026-01-31')).toEqual({ from: '2026-01-01', to: '2026-01-31' });
    expect(() => validateStatementRange('2026-02-01', '2026-01-01')).toThrow(DomainValidationError);
    expect(() => validateStatementRange('2026-13-01', '2026-12-31')).toThrow(DomainValidationError);
  });

  it('devuelve un estado vacío consistente cuando no hay movimientos', () => {
    const statement = buildUnitStatement({
      unitId: 'u9',
      unitCode: 'Z-999',
      communityName: 'PH Demo',
      currency: 'USD',
      from: '2026-01-01',
      to: '2026-12-31',
      entries: [],
      charges: [],
    });
    expect(statement).toMatchObject({
      openingBalanceCents: 0,
      closingBalanceCents: 0,
      totalChargesCents: 0,
      totalCreditsCents: 0,
      lines: [],
    });
  });
});

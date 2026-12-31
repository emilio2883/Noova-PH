import { describe, expect, it } from 'vitest';
import { DomainValidationError } from '@/lib/errors';
import {
  DEFAULT_ACCOUNTS,
  allocateManualCharge,
  allocateOrdinary,
  allocationTotals,
  effectiveLateFeeRateBps,
  effectiveReserveRateBps,
  isValidPeriod,
  manualChargeIncomeAccount,
  periodInfo,
  reserveTotalFor,
  validateManualChargeInput,
} from '@/modules/billing/billing';
import {
  monthlyFromAnnual,
  requiredReserveCents,
  validateBudgetInput,
} from '@/modules/billing/budget';

const UNITS = [
  { id: 'u1', coefficientBps: 4_000 },
  { id: 'u2', coefficientBps: 3_000 },
  { id: 'u3', coefficientBps: 2_000 },
  { id: 'u4', coefficientBps: 1_000 },
];

describe('billing — períodos y tasas', () => {
  it('valida el período YYYY-MM y calcula el vencimiento', () => {
    expect(isValidPeriod('2026-01')).toBe(true);
    expect(isValidPeriod('2026-13')).toBe(false);
    expect(isValidPeriod('2026-1')).toBe(false);
    expect(isValidPeriod('26-01')).toBe(false);
    expect(periodInfo('2026-03', 5)).toEqual({
      period: '2026-03',
      year: 2026,
      month: 3,
      dueDate: '2026-03-05',
    });
    expect(periodInfo('2026-12', 28).dueDate).toBe('2026-12-28');
    expect(() => periodInfo('2026-00', 5)).toThrow(DomainValidationError);
    expect(() => periodInfo('2026-01', 0)).toThrow(DomainValidationError);
    expect(() => periodInfo('2026-01', 29)).toThrow(DomainValidationError);
  });

  it('aplica la tasa mínima de fondo (1 %) y el tope legal de mora (20 %)', () => {
    expect(effectiveReserveRateBps(0)).toBe(100);
    expect(effectiveReserveRateBps(150)).toBe(150);
    expect(() => effectiveReserveRateBps(-1)).toThrow(DomainValidationError);
    expect(() => effectiveReserveRateBps(5_001)).toThrow(DomainValidationError);

    expect(effectiveLateFeeRateBps(1_500)).toBe(1_500);
    expect(effectiveLateFeeRateBps(2_500)).toBe(2_000);
    expect(() => effectiveLateFeeRateBps(-5)).toThrow(DomainValidationError);

    expect(reserveTotalFor(50_000, 100)).toBe(500);
    expect(reserveTotalFor(50_000, 150)).toBe(750);
    expect(reserveTotalFor(50_000, 0)).toBe(500);
    expect(reserveTotalFor(0, 100)).toBe(0);
  });
});

describe('billing — reparto por coeficiente', () => {
  it('reparte cuota ordinaria y fondo sin perder centavos', () => {
    const allocations = allocateOrdinary(100_000, UNITS, 100);
    expect(allocations.map((line) => line.ordinaryCents)).toEqual([40_000, 30_000, 20_000, 10_000]);
    expect(allocations.map((line) => line.reserveCents)).toEqual([400, 300, 200, 100]);
    expect(allocations.map((line) => line.totalCents)).toEqual([40_400, 30_300, 20_200, 10_100]);
    expect(allocationTotals(allocations)).toEqual({
      ordinaryTotalCents: 100_000,
      reserveTotalCents: 1_000,
      totalCents: 101_000,
    });
  });

  it('usa el mayor residuo cuando el reparto no es exacto', () => {
    const units = [
      { id: 'a', coefficientBps: 3_333 },
      { id: 'b', coefficientBps: 3_333 },
      { id: 'c', coefficientBps: 3_334 },
    ];
    const allocations = allocateOrdinary(10_001, units, 100);
    expect(allocations.map((line) => line.ordinaryCents)).toEqual([3_333, 3_333, 3_335]);
    expect(allocations.reduce((sum, line) => sum + line.ordinaryCents, 0)).toBe(10_001);
    const reserveTotal = allocations.reduce((sum, line) => sum + line.reserveCents, 0);
    expect(reserveTotal).toBe(100);
  });

  it('rechaza unidades inválidas o coeficientes que no suman 100 %', () => {
    expect(() => allocateOrdinary(100_000, [], 100)).toThrow(/no tiene unidades/);
    expect(() =>
      allocateOrdinary(100_000, [{ id: 'u1', coefficientBps: 5_000 }], 100),
    ).toThrow(DomainValidationError);
    expect(() => allocateOrdinary(-1, UNITS, 100)).toThrow(DomainValidationError);
    expect(() => allocateOrdinary(10.5, UNITS, 100)).toThrow(DomainValidationError);
    expect(() =>
      allocateOrdinary(100_000, [{ id: 'u1', coefficientBps: 10_001 }], 100),
    ).toThrow(DomainValidationError);
  });

  it('reparte cargos manuales entre todas las unidades', () => {
    expect(allocateManualCharge(10_000, [
      { id: 'a', coefficientBps: 5_000 },
      { id: 'b', coefficientBps: 5_000 },
    ])).toEqual([
      { unitId: 'a', amountCents: 5_000 },
      { unitId: 'b', amountCents: 5_000 },
    ]);
    expect(allocateManualCharge(100, [
      { id: 'a', coefficientBps: 3_333 },
      { id: 'b', coefficientBps: 3_333 },
      { id: 'c', coefficientBps: 3_334 },
    ])).toEqual([
      { unitId: 'a', amountCents: 33 },
      { unitId: 'b', amountCents: 33 },
      { unitId: 'c', amountCents: 34 },
    ]);
    expect(allocateManualCharge(1, [
      { id: 'a', coefficientBps: 5_000 },
      { id: 'b', coefficientBps: 5_000 },
    ])).toEqual([{ unitId: 'a', amountCents: 1 }]);
    expect(() => allocateManualCharge(0, UNITS)).toThrow(DomainValidationError);
    expect(() =>
      allocateManualCharge(1_000, [{ id: 'a', coefficientBps: 1_000 }]),
    ).toThrow(DomainValidationError);
  });

  it('valida el cargo manual y su cuenta contable', () => {
    expect(
      validateManualChargeInput({
        kind: 'extraordinary',
        description: '  Reparación de ascensor  ',
        amountCents: 45_000,
        unitId: ' u1 ',
      }),
    ).toEqual({
      kind: 'extraordinary',
      description: 'Reparación de ascensor',
      amountCents: 45_000,
      unitId: 'u1',
    });
    expect(
      validateManualChargeInput({ kind: 'service', description: 'Cerrajería', amountCents: 100 }),
    ).toMatchObject({ kind: 'service', unitId: null });

    expect(() =>
      validateManualChargeInput({ kind: 'ordinary', description: 'X', amountCents: 100 }),
    ).toThrow(/Tipo de cargo inválido/);
    expect(() =>
      validateManualChargeInput({ kind: 'fine', description: 'ab', amountCents: 100 }),
    ).toThrow(/descripción/);
    expect(() =>
      validateManualChargeInput({ kind: 'fine', description: 'Multa', amountCents: 0 }),
    ).toThrow(/monto/);
    expect(() =>
      validateManualChargeInput({ kind: 'fine', description: 'Multa', amountCents: 10.5 }),
    ).toThrow(/monto/);

    expect(manualChargeIncomeAccount('extraordinary')).toBe(DEFAULT_ACCOUNTS.extraordinaryIncome);
    expect(manualChargeIncomeAccount('fine')).toBe(DEFAULT_ACCOUNTS.lateFeeIncome);
    expect(manualChargeIncomeAccount('service')).toBe(DEFAULT_ACCOUNTS.ordinaryIncome);
    expect(manualChargeIncomeAccount('other')).toBe(DEFAULT_ACCOUNTS.ordinaryIncome);
  });
});

describe('billing — presupuesto anual y fondo', () => {
  it('convierte anual a mensual con redondeo half-up', () => {
    expect(monthlyFromAnnual(1_200)).toBe(100);
    expect(monthlyFromAnnual(1_201)).toBe(100);
    expect(monthlyFromAnnual(1_206)).toBe(101);
    expect(monthlyFromAnnual(0)).toBe(0);
  });

  it('exige el fondo mínimo del 1 % de los ingresos (techo)', () => {
    expect(requiredReserveCents(100_000, 100)).toBe(1_000);
    expect(requiredReserveCents(150_000, 150)).toBe(2_250);
    expect(requiredReserveCents(10_001, 100)).toBe(101);
    expect(requiredReserveCents(10_001, 0)).toBe(101);
    expect(() => requiredReserveCents(-1, 100)).toThrow(DomainValidationError);
  });

  it('valida el presupuesto completo y normaliza líneas', () => {
    const budget = validateBudgetInput({
      year: 2026,
      reserveAnnualCents: 12_000,
      reserveRateBps: 100,
      lines: [
        { category: 'Cuotas ordinarias', kind: 'income', annualCents: 1_200_000 },
        { category: 'Fondo para Imprevistos', kind: 'reserve', annualCents: 12_000 },
        { category: 'Vigilancia', kind: 'expense', annualCents: 600_000 },
      ],
    });
    expect(budget).toMatchObject({
      year: 2026,
      requiredReserveCents: 12_000,
      effectiveRateBps: 100,
      totalIncomeCents: 1_200_000,
      totalExpenseCents: 600_000,
      reserveAnnualCents: 12_000,
    });
    expect(budget.lines[0]).toEqual({
      category: 'Cuotas ordinarias',
      kind: 'income',
      annualCents: 1_200_000,
      monthlyCents: 100_000,
    });
  });

  it('rechaza presupuestos inválidos o con fondo insuficiente', () => {
    const base = {
      year: 2026,
      reserveAnnualCents: 12_000,
      reserveRateBps: 100,
      lines: [{ category: 'Cuotas ordinarias', kind: 'income', annualCents: 1_200_000 }],
    };
    expect(() => validateBudgetInput({ ...base, reserveAnnualCents: 11_999 })).toThrow(/1 %/);
    expect(() => validateBudgetInput({ ...base, year: 2019 })).toThrow(DomainValidationError);
    expect(() => validateBudgetInput({ ...base, lines: [] })).toThrow(/al menos una línea/);
    expect(() =>
      validateBudgetInput({
        ...base,
        lines: [
          { category: 'Cuotas', kind: 'income', annualCents: 100_000 },
          { category: 'cuotas', kind: 'income', annualCents: 100_000 },
        ],
      }),
    ).toThrow(/duplicada/);
    expect(() =>
      validateBudgetInput({
        ...base,
        lines: [{ category: 'Cuotas', kind: 'other', annualCents: 100_000 }],
      }),
    ).toThrow(/Tipo de línea inválido/);
    expect(() =>
      validateBudgetInput({
        ...base,
        lines: [{ category: 'Cuotas', kind: 'income', annualCents: -1 }],
      }),
    ).toThrow(/Monto anual inválido/);
    expect(() =>
      validateBudgetInput({
        ...base,
        lines: [{ category: 'X', kind: 'income', annualCents: 100 }],
      }),
    ).toThrow(/entre 2 y 80/);
  });
});

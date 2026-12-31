/**
 * Dominio de facturación (US2): períodos, reparto de la cuota ordinaria por
 * coeficiente y Fondo para Imprevistos (Ley 284 de 2022, mínimo 1 %).
 * Funciones puras: sin Supabase, sin reloj implícito.
 */
import { DomainValidationError } from '@/lib/errors';
import { allocateByWeights, applyBps } from '@/lib/money';
import {
  COEFFICIENT_TOTAL_BPS,
  MAX_LATE_FEE_BPS,
  MAX_RESERVE_RATE_BPS,
  MIN_RESERVE_RATE_BPS,
} from '@/modules/communities/communities';

export const PERIOD_RE = /^(\d{4})-(0[1-9]|1[0-2])$/;

export function isValidPeriod(period: string): boolean {
  return PERIOD_RE.test(period);
}

export interface PeriodInfo {
  period: string;
  year: number;
  month: number;
  dueDate: string;
}

/** Valida `YYYY-MM` y calcula la fecha de vencimiento (día 1–28, sin meses cortos). */
export function periodInfo(period: string, dueDay: number): PeriodInfo {
  const match = PERIOD_RE.exec(period);
  if (!match) {
    throw new DomainValidationError('period', 'El período debe tener el formato YYYY-MM');
  }
  if (!Number.isInteger(dueDay) || dueDay < 1 || dueDay > 28) {
    throw new DomainValidationError('dueDay', 'El día de vencimiento debe estar entre 1 y 28');
  }
  const year = Number(match[1]);
  const month = Number(match[2]);
  const dueDate = `${year}-${String(month).padStart(2, '0')}-${String(dueDay).padStart(2, '0')}`;
  return { period, year, month, dueDate };
}

export function effectiveReserveRateBps(reserveRateBps: number): number {
  if (
    !Number.isInteger(reserveRateBps) ||
    reserveRateBps < 0 ||
    reserveRateBps > MAX_RESERVE_RATE_BPS
  ) {
    throw new DomainValidationError(
      'reserveRateBps',
      `La tasa del Fondo para Imprevistos debe estar entre 0 y ${MAX_RESERVE_RATE_BPS} bps`,
    );
  }
  return Math.max(reserveRateBps, MIN_RESERVE_RATE_BPS);
}

export function effectiveLateFeeRateBps(lateFeeBps: number): number {
  if (!Number.isInteger(lateFeeBps) || lateFeeBps < 0) {
    throw new DomainValidationError('lateFeeBps', 'La mora debe ser un entero en bps');
  }
  return Math.min(lateFeeBps, MAX_LATE_FEE_BPS);
}

/** Total del Fondo para Imprevistos de un período (tasa efectiva ≥ 100 bps). */
export function reserveTotalFor(ordinaryTotalCents: number, reserveRateBps: number): number {
  if (!Number.isSafeInteger(ordinaryTotalCents) || ordinaryTotalCents < 0) {
    throw new DomainValidationError('ordinaryTotalCents', 'El monto ordinario debe ser un entero no negativo');
  }
  return applyBps(ordinaryTotalCents, effectiveReserveRateBps(reserveRateBps));
}

export interface BillingUnitInput {
  id: string;
  coefficientBps: number;
}

export interface UnitAllocation {
  unitId: string;
  coefficientBps: number;
  ordinaryCents: number;
  reserveCents: number;
  totalCents: number;
}

function assertUnitsBillable(units: readonly BillingUnitInput[]): number[] {
  if (units.length === 0) {
    throw new DomainValidationError('units', 'La comunidad no tiene unidades para facturar');
  }
  const weights = units.map((unit) => {
    if (
      !Number.isInteger(unit.coefficientBps) ||
      unit.coefficientBps < 0 ||
      unit.coefficientBps > COEFFICIENT_TOTAL_BPS
    ) {
      throw new DomainValidationError('coefficientBps', 'Coeficiente de unidad inválido');
    }
    return unit.coefficientBps;
  });
  const sum = weights.reduce((total, weight) => total + weight, 0);
  if (sum !== COEFFICIENT_TOTAL_BPS) {
    throw new DomainValidationError(
      'coefficientBps',
      `Los coeficientes deben sumar 100 % (${COEFFICIENT_TOTAL_BPS} bps); suma actual ${sum} bps`,
    );
  }
  return weights;
}

/**
 * Reparte la cuota ordinaria y el fondo entre las unidades según coeficiente.
 * Usa mayor residuo en ambos repartos: Σ partes = total exacto, sin perder centavos.
 */
export function allocateOrdinary(
  ordinaryTotalCents: number,
  units: readonly BillingUnitInput[],
  reserveRateBps: number,
): UnitAllocation[] {
  if (!Number.isSafeInteger(ordinaryTotalCents) || ordinaryTotalCents < 0) {
    throw new DomainValidationError('ordinaryTotalCents', 'El monto ordinario debe ser un entero no negativo');
  }
  const weights = assertUnitsBillable(units);
  const ordinaryParts = allocateByWeights(ordinaryTotalCents, weights);
  const reserveTotal = applyBps(ordinaryTotalCents, effectiveReserveRateBps(reserveRateBps));
  const reserveParts = allocateByWeights(reserveTotal, weights);

  return units.map((unit, index) => {
    const ordinaryCents = ordinaryParts[index] ?? 0;
    const reserveCents = reserveParts[index] ?? 0;
    return {
      unitId: unit.id,
      coefficientBps: unit.coefficientBps,
      ordinaryCents,
      reserveCents,
      totalCents: ordinaryCents + reserveCents,
    };
  });
}

export function allocationTotals(allocations: readonly UnitAllocation[]): {
  ordinaryTotalCents: number;
  reserveTotalCents: number;
  totalCents: number;
} {
  return allocations.reduce(
    (acc, line) => ({
      ordinaryTotalCents: acc.ordinaryTotalCents + line.ordinaryCents,
      reserveTotalCents: acc.reserveTotalCents + line.reserveCents,
      totalCents: acc.totalCents + line.totalCents,
    }),
    { ordinaryTotalCents: 0, reserveTotalCents: 0, totalCents: 0 },
  );
}

/** Códigos de cuenta del plan contable por defecto que usa la facturación. */
export const DEFAULT_ACCOUNTS = {
  cash: '1100',
  bank: '1010',
  ordinaryIncome: '4000',
  reserveFund: '4010',
  extraordinaryIncome: '4200',
  lateFeeIncome: '4300',
  expenses: '5000',
} as const;

export type ManualChargeKind = 'extraordinary' | 'fine' | 'service' | 'other';

export const MANUAL_CHARGE_KINDS: readonly ManualChargeKind[] = [
  'extraordinary',
  'fine',
  'service',
  'other',
];

export function manualChargeIncomeAccount(kind: ManualChargeKind): string {
  if (kind === 'extraordinary') return DEFAULT_ACCOUNTS.extraordinaryIncome;
  if (kind === 'fine') return DEFAULT_ACCOUNTS.lateFeeIncome;
  return DEFAULT_ACCOUNTS.ordinaryIncome;
}

export interface ManualChargeInput {
  kind: string;
  description: string;
  amountCents: number;
  unitId?: string | null;
  dueDate?: string | null;
}

export function validateManualChargeInput(input: ManualChargeInput): {
  kind: ManualChargeKind;
  description: string;
  amountCents: number;
  unitId: string | null;
} {
  if (!MANUAL_CHARGE_KINDS.includes(input.kind as ManualChargeKind)) {
    throw new DomainValidationError(
      'kind',
      'Tipo de cargo inválido (extraordinary, fine, service u other)',
    );
  }
  const description = (input.description ?? '').trim();
  if (description.length < 3 || description.length > 160) {
    throw new DomainValidationError('description', 'La descripción debe tener entre 3 y 160 caracteres');
  }
  if (!Number.isSafeInteger(input.amountCents) || input.amountCents <= 0) {
    throw new DomainValidationError('amountCents', 'El monto del cargo debe ser un entero positivo en centavos');
  }
  return {
    kind: input.kind as ManualChargeKind,
    description,
    amountCents: input.amountCents,
    unitId: input.unitId?.trim() || null,
  };
}

/** Reparte un cargo manual entre todas las unidades por coeficiente. */
export function allocateManualCharge(
  totalCents: number,
  units: readonly BillingUnitInput[],
): Array<{ unitId: string; amountCents: number }> {
  if (!Number.isSafeInteger(totalCents) || totalCents <= 0) {
    throw new DomainValidationError('amountCents', 'El monto del cargo debe ser un entero positivo en centavos');
  }
  const weights = assertUnitsBillable(units);
  const parts = allocateByWeights(totalCents, weights);
  return units
    .map((unit, index) => ({ unitId: unit.id, amountCents: parts[index] ?? 0 }))
    .filter((line) => line.amountCents > 0);
}

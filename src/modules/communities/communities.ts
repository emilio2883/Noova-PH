/**
 * Dominio de comunidades (US1): configuración de la PH, torres, unidades y
 * validación de coeficientes. Reglas legales: Ley 284 de 2022 (mora ≤ 20 %,
 * Fondo para Imprevistos ≥ 1 %). Todo es puro y testeable sin base de datos.
 */

export const CURRENCIES = ['USD', 'PAB'] as const;
export type CommunityCurrency = (typeof CURRENCIES)[number];

export const COEFFICIENT_TOTAL_BPS = 10_000;
export const MAX_LATE_FEE_BPS = 2_000;
export const MIN_RESERVE_RATE_BPS = 100;
export const MAX_RESERVE_RATE_BPS = 5_000;
export const MIN_DUE_DAY = 1;
export const MAX_DUE_DAY = 28;
export const MAX_COEFFICIENT_TOLERANCE_BPS = 500;

export class DomainValidationError extends Error {
  readonly field: string;

  constructor(field: string, message: string) {
    super(message);
    this.name = 'DomainValidationError';
    this.field = field;
  }
}

export interface CommunityConfigInput {
  name: string;
  legalName?: string | null;
  ruc?: string | null;
  province?: string | null;
  currency?: string | null;
  dueDay?: number | null;
  lateFeeBps?: number | null;
  reserveRateBps?: number | null;
}

export interface CommunityConfig {
  name: string;
  legalName: string | null;
  ruc: string | null;
  province: string | null;
  currency: CommunityCurrency;
  dueDay: number;
  lateFeeBps: number;
  reserveRateBps: number;
}

function optionalText(field: string, value: string | null | undefined, max: number): string | null {
  if (value === null || value === undefined) return null;
  const trimmed = value.trim();
  if (trimmed.length === 0) return null;
  if (trimmed.length > max) {
    throw new DomainValidationError(field, `El campo no puede exceder ${max} caracteres`);
  }
  return trimmed;
}

export function validateCommunityConfig(input: CommunityConfigInput): CommunityConfig {
  const name = (input.name ?? '').trim();
  if (name.length < 3 || name.length > 120) {
    throw new DomainValidationError('name', 'El nombre de la PH debe tener entre 3 y 120 caracteres');
  }

  const currency = (input.currency ?? 'USD').trim().toUpperCase();
  if (!CURRENCIES.includes(currency as CommunityCurrency)) {
    throw new DomainValidationError('currency', 'La moneda debe ser USD o PAB');
  }

  const dueDay = input.dueDay ?? 5;
  if (!Number.isInteger(dueDay) || dueDay < MIN_DUE_DAY || dueDay > MAX_DUE_DAY) {
    throw new DomainValidationError('dueDay', 'El día de vencimiento debe estar entre 1 y 28');
  }

  const lateFeeBps = input.lateFeeBps ?? 0;
  if (!Number.isInteger(lateFeeBps) || lateFeeBps < 0 || lateFeeBps > MAX_LATE_FEE_BPS) {
    throw new DomainValidationError('lateFeeBps', 'La mora no puede superar el 20 % (Ley 284 de 2022)');
  }

  const reserveRateBps = input.reserveRateBps ?? MIN_RESERVE_RATE_BPS;
  if (
    !Number.isInteger(reserveRateBps) ||
    reserveRateBps < MIN_RESERVE_RATE_BPS ||
    reserveRateBps > MAX_RESERVE_RATE_BPS
  ) {
    throw new DomainValidationError(
      'reserveRateBps',
      'El Fondo para Imprevistos debe ser al menos 1 % (Ley 284 de 2022)',
    );
  }

  return {
    name,
    legalName: optionalText('legalName', input.legalName, 160),
    ruc: optionalText('ruc', input.ruc, 40),
    province: optionalText('province', input.province, 80),
    currency: currency as CommunityCurrency,
    dueDay,
    lateFeeBps,
    reserveRateBps,
  };
}

export function validateTowerName(name: string | null | undefined): string {
  const trimmed = (name ?? '').trim();
  if (trimmed.length < 1 || trimmed.length > 80) {
    throw new DomainValidationError('name', 'El nombre de la torre debe tener entre 1 y 80 caracteres');
  }
  return trimmed;
}

export interface UnitInput {
  code: string;
  towerId?: string | null;
  floor?: number | null;
  areaM2?: number | null;
  coefficientBps: number;
}

export interface NormalizedUnitInput {
  code: string;
  towerId: string | null;
  floor: number | null;
  areaM2: number | null;
  coefficientBps: number;
}

export function normalizeUnitCode(code: string | null | undefined): string {
  return (code ?? '').trim().toUpperCase();
}

export function validateUnitInput(input: UnitInput): NormalizedUnitInput {
  const code = normalizeUnitCode(input.code);
  if (code.length < 1 || code.length > 20) {
    throw new DomainValidationError('code', 'El código de unidad debe tener entre 1 y 20 caracteres');
  }

  const coefficientBps = input.coefficientBps;
  if (
    !Number.isInteger(coefficientBps) ||
    coefficientBps < 0 ||
    coefficientBps > COEFFICIENT_TOTAL_BPS
  ) {
    throw new DomainValidationError(
      'coefficientBps',
      'El coeficiente debe ser un entero entre 0 y 10000 bps',
    );
  }

  const floor = input.floor ?? null;
  if (floor !== null && !Number.isInteger(floor)) {
    throw new DomainValidationError('floor', 'El piso debe ser un número entero');
  }

  const areaM2 = input.areaM2 ?? null;
  if (
    areaM2 !== null &&
    (!Number.isFinite(areaM2) ||
      areaM2 < 0 ||
      areaM2 > 1_000_000 ||
      Math.abs(Math.round(areaM2 * 100) - areaM2 * 100) > 1e-6)
  ) {
    throw new DomainValidationError('areaM2', 'El área debe ser positiva y con hasta 2 decimales');
  }

  return { code, towerId: input.towerId ?? null, floor, areaM2, coefficientBps };
}

export interface CoefficientSummary {
  sumBps: number;
  totalBps: number;
  missingBps: number;
  ok: boolean;
}

/** Resumen de coeficientes: `missingBps` positivo = falta por asignar; negativo = excede. */
export function coefficientSummary(
  units: readonly { coefficientBps: number }[],
  toleranceBps = 0,
): CoefficientSummary {
  if (
    !Number.isInteger(toleranceBps) ||
    toleranceBps < 0 ||
    toleranceBps > MAX_COEFFICIENT_TOLERANCE_BPS
  ) {
    throw new DomainValidationError('toleranceBps', 'La tolerancia debe estar entre 0 y 500 bps');
  }
  const sumBps = units.reduce((sum, unit) => sum + unit.coefficientBps, 0);
  const missingBps = COEFFICIENT_TOTAL_BPS - sumBps;
  return {
    sumBps,
    totalBps: COEFFICIENT_TOTAL_BPS,
    missingBps,
    ok: Math.abs(missingBps) <= toleranceBps,
  };
}

export function assertCoefficientTotal(
  units: readonly { coefficientBps: number }[],
  toleranceBps = 0,
): void {
  if (units.length === 0) {
    throw new DomainValidationError('units', 'La comunidad aún no tiene unidades');
  }
  const summary = coefficientSummary(units, toleranceBps);
  if (!summary.ok) {
    throw new DomainValidationError(
      'coefficientBps',
      `Los coeficientes deben sumar 100 % (${COEFFICIENT_TOTAL_BPS} bps); suma actual ${summary.sumBps} bps`,
    );
  }
}

/** Al agregar una unidad manualmente no se puede exceder el 100 % acumulado. */
export function canAddCoefficient(currentSumBps: number, addedBps: number): boolean {
  return currentSumBps >= 0 && addedBps >= 0 && currentSumBps + addedBps <= COEFFICIENT_TOTAL_BPS;
}

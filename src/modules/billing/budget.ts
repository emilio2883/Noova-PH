/**
 * Presupuesto anual (US2 / FR-016, FR-022): líneas por categoría y regla legal
 * del Fondo para Imprevistos (≥ 1 % de los ingresos anuales, Ley 284 de 2022).
 */
import { DomainValidationError } from '@/lib/errors';
import { MIN_RESERVE_RATE_BPS } from '@/modules/communities/communities';

export const BUDGET_LINE_KINDS = ['income', 'reserve', 'expense'] as const;
export type BudgetLineKind = (typeof BUDGET_LINE_KINDS)[number];

export const MIN_BUDGET_YEAR = 2020;
export const MAX_BUDGET_YEAR = 2100;

export interface BudgetLineInput {
  category: string;
  kind: string;
  annualCents: number;
}

export interface BudgetInput {
  year: number;
  reserveAnnualCents: number;
  reserveRateBps: number;
  lines: readonly BudgetLineInput[];
}

export interface NormalizedBudgetLine {
  category: string;
  kind: BudgetLineKind;
  annualCents: number;
  monthlyCents: number;
}

export interface NormalizedBudget {
  year: number;
  reserveAnnualCents: number;
  requiredReserveCents: number;
  effectiveRateBps: number;
  totalIncomeCents: number;
  totalExpenseCents: number;
  lines: NormalizedBudgetLine[];
}

/** Redondeo half-up del anual a mensual (12 meses). */
export function monthlyFromAnnual(annualCents: number): number {
  return Math.floor((annualCents + 6) / 12);
}

/** Fondo mínimo exigido: techo(ingresos × tasa efectiva / 10000), tasa ≥ 100 bps. */
export function requiredReserveCents(totalIncomeCents: number, reserveRateBps: number): number {
  if (!Number.isSafeInteger(totalIncomeCents) || totalIncomeCents < 0) {
    throw new DomainValidationError('lines', 'Los ingresos anuales deben ser un entero no negativo');
  }
  const rate = Number.isInteger(reserveRateBps)
    ? Math.max(reserveRateBps, MIN_RESERVE_RATE_BPS)
    : MIN_RESERVE_RATE_BPS;
  return Math.floor((totalIncomeCents * rate + 9_999) / 10_000);
}

export function validateBudgetInput(input: BudgetInput): NormalizedBudget {
  if (
    !Number.isInteger(input.year) ||
    input.year < MIN_BUDGET_YEAR ||
    input.year > MAX_BUDGET_YEAR
  ) {
    throw new DomainValidationError('year', 'El año del presupuesto es inválido');
  }
  if (!Number.isSafeInteger(input.reserveAnnualCents) || input.reserveAnnualCents < 0) {
    throw new DomainValidationError('reserveAnnualCents', 'El fondo anual debe ser un entero no negativo');
  }
  if (input.lines.length === 0) {
    throw new DomainValidationError('lines', 'El presupuesto requiere al menos una línea');
  }

  const effectiveRateBps = Number.isInteger(input.reserveRateBps)
    ? Math.max(input.reserveRateBps, MIN_RESERVE_RATE_BPS)
    : MIN_RESERVE_RATE_BPS;

  const seen = new Set<string>();
  const lines: NormalizedBudgetLine[] = [];
  let totalIncomeCents = 0;
  let totalExpenseCents = 0;

  for (const raw of input.lines) {
    const category = (raw.category ?? '').trim();
    if (category.length < 2 || category.length > 80) {
      throw new DomainValidationError('lines', 'Cada categoría debe tener entre 2 y 80 caracteres');
    }
    if (!BUDGET_LINE_KINDS.includes(raw.kind as BudgetLineKind)) {
      throw new DomainValidationError('lines', `Tipo de línea inválido: ${raw.kind}`);
    }
    if (!Number.isSafeInteger(raw.annualCents) || raw.annualCents < 0) {
      throw new DomainValidationError('lines', `Monto anual inválido para "${category}"`);
    }
    const key = `${raw.kind}:${category.toLowerCase()}`;
    if (seen.has(key)) {
      throw new DomainValidationError('lines', `Categoría duplicada: "${category}"`);
    }
    seen.add(key);

    const kind = raw.kind as BudgetLineKind;
    if (kind === 'income') totalIncomeCents += raw.annualCents;
    if (kind === 'expense') totalExpenseCents += raw.annualCents;
    lines.push({
      category,
      kind,
      annualCents: raw.annualCents,
      monthlyCents: monthlyFromAnnual(raw.annualCents),
    });
  }

  const required = requiredReserveCents(totalIncomeCents, effectiveRateBps);
  if (input.reserveAnnualCents < required) {
    throw new DomainValidationError(
      'reserveAnnualCents',
      `El Fondo para Imprevistos debe ser al menos el ${effectiveRateBps / 100} % de los ingresos anuales (${(required / 100).toFixed(2)})`,
    );
  }

  return {
    year: input.year,
    reserveAnnualCents: input.reserveAnnualCents,
    requiredReserveCents: required,
    effectiveRateBps,
    totalIncomeCents,
    totalExpenseCents,
    lines,
  };
}

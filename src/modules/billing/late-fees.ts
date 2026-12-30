/**
 * Recargos por mora (US2): fecha de corte en America/Panama, tope legal del
 * 20 % (Ley 284 de 2022, art. 28) y cálculo en centavos enteros.
 */
import { DomainValidationError } from '@/lib/errors';
import { MAX_LATE_FEE_BPS } from '@/modules/communities/communities';

export const PANAMA_TIMEZONE = 'America/Panama';
export const LATE_FEE_BASE_DAYS = 30;
export const LATE_FEE_CHARGEABLE_KINDS: readonly string[] = [
  'ordinary',
  'extraordinary',
  'service',
  'other',
];
export const LATE_FEE_OPEN_STATUSES: readonly string[] = ['open', 'partial'];

const DATE_RE = /^\d{4}-\d{2}-\d{2}$/;

/** Fecha calendario (YYYY-MM-DD) en la zona horaria de Panamá. */
export function todayInPanama(now: Date = new Date()): string {
  return new Intl.DateTimeFormat('en-CA', {
    timeZone: PANAMA_TIMEZONE,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).format(now);
}

export function assertIsoDate(value: string, field = 'date'): string {
  if (!DATE_RE.test(value)) {
    throw new DomainValidationError(field, 'La fecha debe tener el formato YYYY-MM-DD');
  }
  const parsed = new Date(`${value}T00:00:00Z`);
  if (Number.isNaN(parsed.getTime()) || parsed.toISOString().slice(0, 10) !== value) {
    throw new DomainValidationError(field, `Fecha inválida: ${value}`);
  }
  return value;
}

export function daysBetween(fromDate: string, toDate: string): number {
  assertIsoDate(fromDate, 'from');
  assertIsoDate(toDate, 'to');
  return Math.round(
    (Date.parse(`${toDate}T00:00:00Z`) - Date.parse(`${fromDate}T00:00:00Z`)) / 86_400_000,
  );
}

export function daysOverdue(dueDate: string, cutoffDate: string): number {
  return Math.max(0, daysBetween(dueDate, cutoffDate));
}

/** Tope duro: nunca más de 2000 bps (20 %). */
export function cappedLateFeeBps(lateFeeBps: number): number {
  if (!Number.isInteger(lateFeeBps) || lateFeeBps < 0) {
    throw new DomainValidationError('lateFeeBps', 'La mora debe ser un entero en bps');
  }
  return Math.min(lateFeeBps, MAX_LATE_FEE_BPS);
}

export interface LateFeeOptions {
  /** Días vencidos (solo se usan si `prorate` es true). */
  daysOverdue?: number;
  /** Si la PH configura prorrateo por día; por defecto cargo único del % completo. */
  prorate?: boolean;
  /** Base de días para el prorrateo (30 por defecto). */
  baseDays?: number;
}

/**
 * Recargo en centavos sobre un monto vencido.
 * - Sin prorrateo: `amount × bps / 10000` redondeado half-up (cargo único).
 * - Con prorrateo: `amount × bps × días / (10000 × baseDías)`.
 * - Monto 0, bps 0 o días vencidos 0 → 0. El tope de 20 % aplica siempre.
 */
export function computeLateFeeCents(
  amountCents: number,
  lateFeeBps: number,
  options: LateFeeOptions = {},
): number {
  if (!Number.isSafeInteger(amountCents) || amountCents < 0) {
    throw new DomainValidationError('amountCents', 'Monto inválido para recargo');
  }
  const bps = cappedLateFeeBps(lateFeeBps);
  if (bps === 0 || amountCents === 0) return 0;

  const { prorate = false, daysOverdue: days = 1, baseDays = LATE_FEE_BASE_DAYS } = options;
  if (!prorate) {
    return Math.floor((amountCents * bps + 5_000) / 10_000);
  }
  if (!Number.isInteger(days) || days <= 0) return 0;
  if (!Number.isInteger(baseDays) || baseDays <= 0) {
    throw new DomainValidationError('baseDays', 'La base de días del prorrateo debe ser positiva');
  }
  return Math.floor((amountCents * bps * days + 5_000 * baseDays) / (10_000 * baseDays));
}

export interface LateFeeChargeInput {
  id: string;
  unitId: string;
  amountCents: number;
  dueDate: string;
  kind: string;
  status: string;
  alreadyCharged?: boolean;
}

export interface LateFeeLine {
  chargeId: string;
  unitId: string;
  amountCents: number;
  daysOverdue: number;
  feeCents: number;
}

export interface LateFeePlanOptions {
  lateFeeBps: number;
  cutoffDate: string;
  prorate?: boolean;
  baseDays?: number;
}

/** Plan de recargos: cargos abiertos/parciales vencidos antes de la fecha de corte. */
export function buildLateFeePlan(
  charges: readonly LateFeeChargeInput[],
  options: LateFeePlanOptions,
): LateFeeLine[] {
  const bps = cappedLateFeeBps(options.lateFeeBps);
  assertIsoDate(options.cutoffDate, 'cutoffDate');
  if (bps === 0) return [];

  const lines: LateFeeLine[] = [];
  for (const charge of charges) {
    if (charge.alreadyCharged) continue;
    if (!LATE_FEE_OPEN_STATUSES.includes(charge.status)) continue;
    if (!LATE_FEE_CHARGEABLE_KINDS.includes(charge.kind)) continue;
    const days = daysOverdue(charge.dueDate, options.cutoffDate);
    if (days <= 0) continue;
    const feeCents = computeLateFeeCents(charge.amountCents, bps, {
      daysOverdue: days,
      prorate: options.prorate,
      baseDays: options.baseDays,
    });
    if (feeCents <= 0) continue;
    lines.push({
      chargeId: charge.id,
      unitId: charge.unitId,
      amountCents: charge.amountCents,
      daysOverdue: days,
      feeCents,
    });
  }
  return lines;
}

export function lateFeePlanTotalCents(lines: readonly LateFeeLine[]): number {
  return lines.reduce((total, line) => total + line.feeCents, 0);
}

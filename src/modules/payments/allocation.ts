/**
 * Aplicación de pagos FIFO (US3 / T037): los cargos más antiguos primero
 * (vencimiento, luego creación); el excedente queda como saldo a favor.
 */
import { DomainValidationError } from '@/lib/errors';

export interface OpenCharge {
  id: string;
  dueDate: string;
  createdAt: string;
  amountCents: number;
  paidCents: number;
  status: string;
}

export interface AllocationLine {
  chargeId: string;
  amountCents: number;
}

export interface AllocationResult {
  allocations: AllocationLine[];
  appliedCents: number;
  /** Excedente que queda como saldo a favor de la unidad. */
  creditCents: number;
}

const OPEN_STATUSES = ['open', 'partial'];

export function chargeRemainingCents(charge: OpenCharge): number {
  return Math.max(0, charge.amountCents - charge.paidCents);
}

export function outstandingCents(charges: readonly OpenCharge[]): number {
  return sortChargesFifo(charges).reduce((total, charge) => total + chargeRemainingCents(charge), 0);
}

/** Ordena cargos abiertos/parciales: más antiguos primero (vencimiento, alta, id). */
export function sortChargesFifo(charges: readonly OpenCharge[]): OpenCharge[] {
  return charges
    .filter((charge) => OPEN_STATUSES.includes(charge.status) && chargeRemainingCents(charge) > 0)
    .sort(
      (a, b) =>
        a.dueDate.localeCompare(b.dueDate) ||
        a.createdAt.localeCompare(b.createdAt) ||
        a.id.localeCompare(b.id),
    );
}

export function allocatePaymentFifo(
  paymentCents: number,
  charges: readonly OpenCharge[],
): AllocationResult {
  if (!Number.isSafeInteger(paymentCents) || paymentCents <= 0) {
    throw new DomainValidationError('amountCents', 'El monto del pago debe ser un entero positivo en centavos');
  }
  const ordered = sortChargesFifo(charges);
  const allocations: AllocationLine[] = [];
  let left = paymentCents;
  for (const charge of ordered) {
    if (left <= 0) break;
    const remaining = chargeRemainingCents(charge);
    const take = Math.min(remaining, left);
    if (take <= 0) continue;
    allocations.push({ chargeId: charge.id, amountCents: take });
    left -= take;
  }
  return {
    allocations,
    appliedCents: paymentCents - left,
    creditCents: left,
  };
}

/** Estado del cargo después de acumular pagos (la suma pagada nunca excede el monto). */
export function chargeStatusFor(amountCents: number, paidCents: number): 'open' | 'partial' | 'paid' {
  if (paidCents <= 0) return 'open';
  if (paidCents >= amountCents) return 'paid';
  return 'partial';
}

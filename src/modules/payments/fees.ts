/**
 * Comisiones de PSP y métodos en línea (US3 / FR-026, D3).
 * La comisión se calcula en centavos y se muestra en el checkout.
 */
import { DomainValidationError } from '@/lib/errors';
import { applyBps } from '@/lib/money';
import type { ProviderId } from '@/modules/payments/providers/types';

export const ONLINE_METHODS = ['yappy', 'ach', 'card'] as const;
export type OnlineMethod = (typeof ONLINE_METHODS)[number];

export const FEE_PAYERS = ['community', 'resident'] as const;
export type FeePayer = (typeof FEE_PAYERS)[number];

export const METHOD_LABELS: Record<OnlineMethod, string> = {
  yappy: 'Yappy',
  ach: 'ACH',
  card: 'Tarjeta',
};

/** Comisión en bps por proveedor y método (referencial de mercado panameño). */
export const PROVIDER_FEE_BPS: Record<ProviderId, Partial<Record<OnlineMethod, number>>> = {
  mock: { yappy: 250, ach: 100, card: 290 },
  yappy: { yappy: 250 },
  paguelofacil: { card: 290, ach: 150 },
  tilopay: { card: 290, ach: 150 },
  ach: { ach: 100 },
};

export const DEFAULT_PROVIDER_BY_METHOD: Record<OnlineMethod, ProviderId> = {
  yappy: 'yappy',
  card: 'paguelofacil',
  ach: 'paguelofacil',
};

export function validateOnlineMethod(value: string): OnlineMethod {
  if (!ONLINE_METHODS.includes(value as OnlineMethod)) {
    throw new DomainValidationError('method', 'Método de pago inválido (yappy, ach o card)');
  }
  return value as OnlineMethod;
}

export function validateFeePayer(value: unknown): FeePayer {
  if (value === undefined || value === null || value === '') return 'community';
  if (!FEE_PAYERS.includes(value as FeePayer)) {
    throw new DomainValidationError('fee_payer', 'Quién paga la comisión debe ser community o resident');
  }
  return value as FeePayer;
}

/** FR-062: sin preferencia explícita en el intento aplica la política de la PH. */
export function resolveFeePayer(requested: unknown, communityDefault: FeePayer): FeePayer {
  if (requested === undefined || requested === null || requested === '') return communityDefault;
  return validateFeePayer(requested);
}

export function feeBpsFor(provider: ProviderId, method: OnlineMethod): number {
  const bps = PROVIDER_FEE_BPS[provider]?.[method];
  if (bps === undefined) {
    throw new DomainValidationError(
      'method',
      `El proveedor ${provider} no soporta el método ${method}`,
    );
  }
  return bps;
}

export interface FeeBreakdown {
  amountCents: number;
  feeCents: number;
  /** Total que paga el residente en el checkout. */
  chargeCents: number;
  /** Neto que recibe la comunidad en su banco. */
  netCents: number;
  feePayer: FeePayer;
  feeBps: number;
}

/**
 * - `community`: el residente paga el monto de la deuda y la PH absorbe la comisión
 *   (neto = monto − comisión).
 * - `resident`: el residente paga monto + comisión y la PH recibe el monto completo.
 */
export function computeFee(amountCents: number, feeBps: number, feePayer: FeePayer): FeeBreakdown {
  if (!Number.isSafeInteger(amountCents) || amountCents <= 0) {
    throw new DomainValidationError('amountCents', 'El monto a pagar debe ser un entero positivo en centavos');
  }
  if (!Number.isInteger(feeBps) || feeBps < 0 || feeBps > 5_000) {
    throw new DomainValidationError('feeBps', 'La comisión del proveedor es inválida');
  }
  if (!FEE_PAYERS.includes(feePayer)) {
    throw new DomainValidationError('fee_payer', 'Quién paga la comisión debe ser community o resident');
  }
  const feeCents = applyBps(amountCents, feeBps);
  if (feePayer === 'community' && feeCents >= amountCents) {
    throw new DomainValidationError('amountCents', 'El monto es demasiado bajo para cubrir la comisión');
  }
  return {
    amountCents,
    feeCents,
    chargeCents: feePayer === 'resident' ? amountCents + feeCents : amountCents,
    netCents: feePayer === 'resident' ? amountCents : amountCents - feeCents,
    feePayer,
    feeBps,
  };
}

/** Comisión de un intento según proveedor y método. */
export function feeForProvider(
  provider: ProviderId,
  method: OnlineMethod,
  amountCents: number,
  feePayer: FeePayer,
): FeeBreakdown {
  return computeFee(amountCents, feeBpsFor(provider, method), feePayer);
}

import { randomUUID } from 'node:crypto';
import type { SupabaseClient } from '@supabase/supabase-js';
import type { Currency } from '@/lib/money';
import { feeForProvider, type FeePayer, type OnlineMethod } from '@/modules/payments/fees';
import { resolveProvider } from '@/modules/payments/providers/registry';
import { ProviderNotConfiguredError } from '@/modules/payments/providers/types';

export class CheckoutUnavailableError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'CheckoutUnavailableError';
  }
}

export interface CheckoutRequest {
  communityId: string;
  unitId: string;
  amountCents: number;
  currency: Currency;
  description: string;
  appUrl: string;
  providerId?: string | null;
  feePayer?: FeePayer;
  idempotencyKey: string;
}

export interface CheckoutResult {
  intentId: string;
  checkoutUrl: string;
  amountCents: number;
  feeCents: number;
  provider: string;
  method: OnlineMethod;
}

/**
 * Crea una intención de pago con el PSP configurado por un monto exacto
 * (usado por la reserva de áreas comunes con tarifa, FR-045).
 * `db` debe ser un cliente con sesión de usuario: la RPC `create_payment_intent`
 * exige `auth.uid()` (con service role responde AUTH_REQUIRED).
 */
export async function createCheckoutForAmount(
  service: SupabaseClient,
  input: CheckoutRequest,
): Promise<CheckoutResult> {
  let provider;
  try {
    provider = resolveProvider(input.providerId ?? null, { appUrl: input.appUrl });
  } catch (error) {
    if (error instanceof ProviderNotConfiguredError) {
      throw new CheckoutUnavailableError(error.message);
    }
    throw error;
  }
  const method: OnlineMethod = provider.id === 'paguelofacil' ? 'card' : 'yappy';
  const feePayer: FeePayer = input.feePayer ?? 'resident';
  const fee = feeForProvider(provider.id, method, input.amountCents, feePayer);
  const intentId = randomUUID();
  const providerResult = await provider.createIntent({
    intentId,
    communityId: input.communityId,
    unitId: input.unitId,
    amountCents: input.amountCents,
    currency: input.currency,
    description: input.description,
    method,
    feePayer,
    returnUrl: `${input.appUrl}/pagar/${intentId}`,
    customerEmail: null,
  });
  const created = await service.rpc('create_payment_intent', {
    p_id: intentId,
    p_community_id: input.communityId,
    p_unit_id: input.unitId,
    p_provider: provider.id,
    p_method: method,
    p_amount_cents: input.amountCents,
    p_fee_cents: providerResult.feeCents ?? fee.feeCents,
    p_fee_payer: feePayer,
    p_charge_cents: providerResult.chargeCents ?? fee.chargeCents,
    p_net_cents: providerResult.netCents ?? fee.netCents,
    p_currency: input.currency,
    p_provider_ref: providerResult.providerRef,
    p_checkout_url: providerResult.checkoutUrl,
    p_qr_data: providerResult.qrData,
    p_idempotency_key: input.idempotencyKey,
    p_expires_at: providerResult.expiresAt ?? new Date(Date.now() + 30 * 60_000).toISOString(),
  });
  if (created.error) throw new Error(created.error.message);
  return {
    intentId,
    checkoutUrl: providerResult.checkoutUrl ?? `${input.appUrl}/pagar/${intentId}`,
    amountCents: input.amountCents,
    feeCents: Number(providerResult.feeCents ?? fee.feeCents),
    provider: provider.id,
    method,
  };
}

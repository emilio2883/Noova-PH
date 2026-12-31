/**
 * Adaptador de pasarela de tarjetas/ACH (T034): PagueloFácil (candidato local;
 * Tilopay usa el mismo contrato). Tests con fixtures vía `fetchImpl`.
 */
import { computeFee, feeBpsFor, type OnlineMethod } from '@/modules/payments/fees';
import {
  defaultFetch,
  centsToDecimalString,
  hmacHex,
  providerAmountToCents,
  verifyHmacHex,
} from '@/modules/payments/providers/shared';
import {
  WebhookSignatureError,
  type CreateIntentInput,
  type EnvLike,
  type FetchLike,
  type NormalizedEventType,
  type NormalizedPayment,
  type NormalizedPspEvent,
  type PaymentIntentResult,
  type PaymentProvider,
  type RefundResult,
  type WebhookRequest,
} from '@/modules/payments/providers/types';

export interface PagueloFacilConfig {
  merchantId: string;
  secret: string;
  apiUrl: string;
  fetchImpl?: FetchLike;
}

export function paguelofacilConfigFromEnv(
  env: EnvLike = process.env,
): PagueloFacilConfig | null {
  const merchantId = env.PAGUELOFACIL_MERCHANT_ID;
  const secret = env.PAGUELOFACIL_SECRET;
  const apiUrl = env.PAGUELOFACIL_API_URL;
  if (!merchantId || !secret || !apiUrl) return null;
  return { merchantId, secret, apiUrl: apiUrl.replace(/\/$/, '') };
}

const PF_TTL_MINUTES = 30;

export class PagueloFacilProvider implements PaymentProvider {
  readonly id = 'paguelofacil' as const;

  constructor(private readonly config: PagueloFacilConfig) {}

  private get fetchImpl(): FetchLike {
    return this.config.fetchImpl ?? defaultFetch;
  }

  async createIntent(input: CreateIntentInput): Promise<PaymentIntentResult> {
    const method: OnlineMethod = input.method === 'ach' ? 'ach' : 'card';
    const fee = computeFee(input.amountCents, feeBpsFor('paguelofacil', method), input.feePayer);
    const body = JSON.stringify({
      merchant_id: this.config.merchantId,
      order_id: input.intentId,
      amount: centsToDecimalString(fee.chargeCents),
      currency: input.currency,
      method,
      description: input.description,
      return_url: input.returnUrl,
      customer_email: input.customerEmail,
    });
    const response = await this.fetchImpl(`${this.config.apiUrl}/checkout/sessions`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-merchant-id': this.config.merchantId,
        'x-pf-signature': hmacHex(this.config.secret, body),
      },
      body,
    });
    if (!response.ok) {
      throw new Error(`PagueloFácil rechazó el intento de pago (HTTP ${response.status})`);
    }
    const data = (await response.json()) as Record<string, unknown>;
    if (typeof data.session_id !== 'string' || typeof data.checkout_url !== 'string') {
      throw new Error('Respuesta inválida de PagueloFácil');
    }
    return {
      provider: 'paguelofacil',
      providerRef: data.session_id,
      checkoutUrl: data.checkout_url,
      qrData: typeof data.qr_data === 'string' ? data.qr_data : null,
      feeCents: fee.feeCents,
      netCents: fee.netCents,
      chargeCents: fee.chargeCents,
      expiresAt:
        typeof data.expires_at === 'string'
          ? data.expires_at
          : new Date(Date.now() + PF_TTL_MINUTES * 60_000).toISOString(),
    };
  }

  async parseWebhook(req: WebhookRequest): Promise<NormalizedPspEvent> {
    const signature = req.headers['x-pf-signature'] ?? '';
    if (!verifyHmacHex(signature, this.config.secret, req.rawBody)) {
      throw new WebhookSignatureError();
    }
    let payload: Record<string, unknown>;
    try {
      payload = JSON.parse(req.rawBody) as Record<string, unknown>;
    } catch {
      throw new WebhookSignatureError('Cuerpo del webhook inválido');
    }
    const eventId = String(payload.event_id ?? payload.id ?? '').trim();
    if (eventId === '') throw new WebhookSignatureError('Evento sin event_id');

    const status = String(payload.status ?? '').toLowerCase();
    const typeMap: Record<string, NormalizedEventType> = {
      approved: 'payment.succeeded',
      aprobada: 'payment.succeeded',
      declined: 'payment.failed',
      rechazada: 'payment.failed',
      expired: 'payment.expired',
      expirada: 'payment.expired',
      refunded: 'refund.succeeded',
      chargeback: 'chargeback.created',
    };
    const type = typeMap[status] ?? 'unknown';

    let payment: NormalizedPayment | null = null;
    const txRef = payload.transaction_id ?? payload.reference;
    if (txRef !== undefined && payload.amount !== undefined) {
      payment = {
        providerRef: String(txRef),
        intentId: typeof payload.order_id === 'string' ? payload.order_id : null,
        amountCents: providerAmountToCents(payload.amount as string | number),
        feeCents: payload.fee !== undefined ? providerAmountToCents(payload.fee as string | number) : 0,
        currency: String(payload.currency ?? 'USD'),
        method: (payload.method === 'ach' ? 'ach' : 'card') as NormalizedPayment['method'],
        paidAt: typeof payload.paid_at === 'string' ? payload.paid_at : new Date().toISOString(),
      };
    }
    return { provider: 'paguelofacil', eventId, type, payment, raw: payload };
  }

  async refund(paymentRef: string, amountCents: number): Promise<RefundResult> {
    const body = JSON.stringify({ amount: centsToDecimalString(amountCents) });
    const response = await this.fetchImpl(
      `${this.config.apiUrl}/transactions/${encodeURIComponent(paymentRef)}/refunds`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-merchant-id': this.config.merchantId,
          'x-pf-signature': hmacHex(this.config.secret, body),
        },
        body,
      },
    );
    if (!response.ok) {
      throw new Error(`PagueloFácil rechazó el reembolso (HTTP ${response.status})`);
    }
    const data = (await response.json()) as Record<string, unknown>;
    const statusRaw = String(data.status ?? '').toLowerCase();
    const status: RefundResult['status'] =
      statusRaw === 'ok' || statusRaw === 'succeeded' || statusRaw === 'approved'
        ? 'succeeded'
        : statusRaw === 'pending'
          ? 'pending'
          : 'failed';
    return {
      providerRef: paymentRef,
      refundRef: String(data.refund_id ?? `pf_rf_${paymentRef}`),
      amountCents,
      status,
    };
  }
}

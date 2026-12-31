/**
 * Adaptador Yappy Comercial (T033). Implementa `PaymentProvider` detrás de la
 * misma interfaz que el resto de PSP; los tests usan fixtures con `fetchImpl`
 * inyectado (no hay llamadas reales en la suite).
 */
import { computeFee, feeBpsFor } from '@/modules/payments/fees';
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

export interface YappyConfig {
  merchantId: string;
  secret: string;
  apiUrl: string;
  fetchImpl?: FetchLike;
}

export function yappyConfigFromEnv(env: EnvLike = process.env): YappyConfig | null {
  const merchantId = env.YAPPY_MERCHANT_ID;
  const secret = env.YAPPY_SECRET;
  const apiUrl = env.YAPPY_API_URL;
  if (!merchantId || !secret || !apiUrl) return null;
  return { merchantId, secret, apiUrl: apiUrl.replace(/\/$/, '') };
}

const YAPPY_TTL_MINUTES = 30;

export class YappyProvider implements PaymentProvider {
  readonly id = 'yappy' as const;

  constructor(private readonly config: YappyConfig) {}

  private get fetchImpl(): FetchLike {
    return this.config.fetchImpl ?? defaultFetch;
  }

  async createIntent(input: CreateIntentInput): Promise<PaymentIntentResult> {
    const fee = computeFee(input.amountCents, feeBpsFor('yappy', 'yappy'), input.feePayer);
    const body = JSON.stringify({
      merchant_id: this.config.merchantId,
      order_id: input.intentId,
      amount: centsToDecimalString(fee.chargeCents),
      currency: input.currency,
      description: input.description,
      return_url: input.returnUrl,
      customer_email: input.customerEmail,
    });
    const response = await this.fetchImpl(`${this.config.apiUrl}/payments`, {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-merchant-id': this.config.merchantId,
        'x-yappy-signature': hmacHex(this.config.secret, body),
      },
      body,
    });
    if (!response.ok) {
      throw new Error(`Yappy rechazó el intento de pago (HTTP ${response.status})`);
    }
    const data = (await response.json()) as Record<string, unknown>;
    if (typeof data.payment_id !== 'string' || typeof data.checkout_url !== 'string') {
      throw new Error('Respuesta inválida de Yappy');
    }
    return {
      provider: 'yappy',
      providerRef: data.payment_id,
      checkoutUrl: data.checkout_url,
      qrData: typeof data.qr_data === 'string' ? data.qr_data : null,
      feeCents: fee.feeCents,
      netCents: fee.netCents,
      chargeCents: fee.chargeCents,
      expiresAt:
        typeof data.expires_at === 'string'
          ? data.expires_at
          : new Date(Date.now() + YAPPY_TTL_MINUTES * 60_000).toISOString(),
    };
  }

  async parseWebhook(req: WebhookRequest): Promise<NormalizedPspEvent> {
    const signature = req.headers['x-yappy-signature'] ?? '';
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

    const status = String(payload.status ?? '').toUpperCase();
    const typeMap: Record<string, NormalizedEventType> = {
      E: 'payment.succeeded',
      F: 'payment.failed',
      X: 'payment.expired',
      R: 'refund.succeeded',
    };
    const type = typeMap[status] ?? 'unknown';

    let payment: NormalizedPayment | null = null;
    if (payload.payment_id !== undefined && payload.amount !== undefined) {
      payment = {
        providerRef: String(payload.payment_id),
        intentId: typeof payload.order_id === 'string' ? payload.order_id : null,
        amountCents: providerAmountToCents(payload.amount as string | number),
        feeCents: payload.fee !== undefined ? providerAmountToCents(payload.fee as string | number) : 0,
        currency: String(payload.currency ?? 'USD'),
        method: 'yappy',
        paidAt: typeof payload.paid_at === 'string' ? payload.paid_at : new Date().toISOString(),
      };
    }
    return { provider: 'yappy', eventId, type, payment, raw: payload };
  }

  async refund(paymentRef: string, amountCents: number): Promise<RefundResult> {
    const body = JSON.stringify({ amount: centsToDecimalString(amountCents) });
    const response = await this.fetchImpl(
      `${this.config.apiUrl}/payments/${encodeURIComponent(paymentRef)}/refunds`,
      {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-merchant-id': this.config.merchantId,
          'x-yappy-signature': hmacHex(this.config.secret, body),
        },
        body,
      },
    );
    if (!response.ok) {
      throw new Error(`Yappy rechazó el reembolso (HTTP ${response.status})`);
    }
    const data = (await response.json()) as Record<string, unknown>;
    const statusRaw = String(data.status ?? '').toLowerCase();
    const status: RefundResult['status'] =
      statusRaw === 'ok' || statusRaw === 'succeeded'
        ? 'succeeded'
        : statusRaw === 'pending'
          ? 'pending'
          : 'failed';
    return {
      providerRef: paymentRef,
      refundRef: String(data.refund_id ?? `yappy_rf_${paymentRef}`),
      amountCents,
      status,
    };
  }
}
